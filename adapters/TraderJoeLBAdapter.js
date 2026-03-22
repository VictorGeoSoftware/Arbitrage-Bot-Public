/**
 * Trader Joe Liquidity Book Adapter
 * 
 * Handles Trader Joe V2.1 Liquidity Book DEX:
 * - Uses discrete price bins instead of continuous curves
 * - Each bin has a fixed price, liquidity distributed across bins
 * - binStep determines price increment between bins (e.g., 15 = 0.15%)
 * 
 * Key differences from V2/V3:
 * - Zero slippage within a bin
 * - More capital efficient than V2
 * - Simpler than V3 tick math
 * - Requires binStep parameter for swaps
 */

const BaseDexAdapter = require('./BaseDexAdapter')
const { ethers } = require('ethers')
const Big = require('big.js')

// LB Pair ABI (V2.1)
const ILBPair = [
  "function getReserves() external view returns (uint128 reserveX, uint128 reserveY)",
  "function getActiveId() external view returns (uint24 activeId)",
  "function getBinStep() external view returns (uint16 binStep)",
  "function getTokenX() external view returns (address)",
  "function getTokenY() external view returns (address)",
  "function getPriceFromId(uint24 id) external view returns (uint256 price)",
  "event Swap(address indexed sender, address indexed to, uint24 id, bytes32 amountsIn, bytes32 amountsOut, uint24 volatilityAccumulator, bytes32 totalFees, bytes32 protocolFees)"
]

// LB Factory ABI (V2.1)
const ILBFactory = [
  "function getLBPairInformation(address tokenX, address tokenY, uint256 binStep) external view returns (address lbPair, uint256 binStep_, uint256 createdByOwner, uint256 ignoredForRouting)",
  "function getAllLBPairs(address tokenX, address tokenY) external view returns (tuple(uint16 binStep, address LBPair, bool createdByOwner, bool ignoredForRouting)[] memory)"
]

// LB Router ABI (V2.1)
const ILBRouter = [
  "function getSwapOut(address lbPair, uint128 amountIn, bool swapForY) external view returns (uint128 amountInLeft, uint128 amountOut, uint128 fee)",
  "function getSwapIn(address lbPair, uint128 amountOut, bool swapForY) external view returns (uint128 amountIn, uint128 amountInLeft, uint128 fee)"
]

// LB Quoter ABI
const ILBQuoter = [
  "function findBestPathFromAmountIn(address[] calldata route, uint128 amountIn) external view returns (tuple(address[] route, address[] pairs, uint256[] binSteps, uint128[] amounts, uint128[] virtualAmountsWithoutSlippage, uint128[] fees) memory quote)"
]

// Default bin steps to try (common values on Trader Joe)
const DEFAULT_BIN_STEPS = [15, 20, 25, 10, 1]

// Default liquidity threshold
const DEFAULT_MIN_LIQUIDITY = BigInt('1000000000000000000') // 1e18

class TraderJoeLBAdapter extends BaseDexAdapter {
  constructor(config, provider) {
    super(config, provider)
    
    this.type = 'liquidity-book'
    this.factory = null
    this.router = null
    this.quoter = null
    this.pairCache = new Map()
    this.binSteps = config.binSteps || DEFAULT_BIN_STEPS
    this.defaultBinStep = config.binStep || 15
    this.timeoutMs = config.timeoutMs || 2000
  }

  /**
   * Initialize the adapter
   */
  async initialize() {
    if (this.initialized) return
    
    try {
      // Create contract instances
      if (this.config.contracts.LB_FACTORY) {
        this.factory = new ethers.Contract(
          this.config.contracts.LB_FACTORY,
          ILBFactory,
          this.provider
        )
      }
      
      if (this.config.contracts.LB_ROUTER) {
        this.router = new ethers.Contract(
          this.config.contracts.LB_ROUTER,
          ILBRouter,
          this.provider
        )
      }
      
      if (this.config.contracts.LB_QUOTER) {
        this.quoter = new ethers.Contract(
          this.config.contracts.LB_QUOTER,
          ILBQuoter,
          this.provider
        )
      }
      
      this.initialized = true
      console.log(`✅ [${this.name}] LB Adapter initialized`)
    } catch (error) {
      console.error(`❌ [${this.name}] Failed to initialize: ${error.message}`)
      throw error
    }
  }

  /**
   * Get LB pair contract for a token pair
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token  
   * @param {Object} pairConfig - Optional pair config with preferredBinSteps
   */
  async getPool(token0, token1, pairConfig = null) {
    // Use pair-specific bin steps if provided, otherwise use adapter defaults
    const binStepsToTry = pairConfig?.preferredBinSteps || this.binSteps
    const cacheKey = this._getPairCacheKey(token0, token1) + `-${binStepsToTry.join(',')}`
    
    if (this.pairCache.has(cacheKey)) {
      return this.pairCache.get(cacheKey)
    }
    
    if (!this.factory) {
      throw new Error(`[${this.name}] Factory not initialized`)
    }

    const [tokenX, tokenY] = token0.address.toLowerCase() < token1.address.toLowerCase()
      ? [token0, token1]
      : [token1, token0]
    
    // Try bin steps in order of preference
    for (const binStep of binStepsToTry) {
      try {
        const pairInfo = await this._withTimeout(
          this.factory.getLBPairInformation(tokenX.address, tokenY.address, binStep),
          'getLBPairInformation'
        )
        
        const pairAddress = pairInfo[0] || pairInfo.lbPair
        
        if (pairAddress && pairAddress !== ethers.ZeroAddress) {
          const code = await this._withTimeout(
            this.provider.getCode(pairAddress),
            'getCode'
          )
          if (!code || code === '0x') {
            continue
          }

          const pair = this._createPairContract(pairAddress)

          try {
            await this._withTimeout(pair.getTokenX(), 'getTokenX')
            await this._withTimeout(pair.getTokenY(), 'getTokenY')
          } catch {
            continue
          }

          pair._binStep = binStep // Store the working bin step
          pair._tokenX = tokenX.address
          pair._tokenY = tokenY.address
          this.pairCache.set(cacheKey, pair)
          
          if (pairConfig?.preferredBinSteps) {
            console.log(`🎯 [${this.name}] Using bin step ${binStep} for ${pairConfig.name || 'pair'}`)
          }
          
          return pair
        }
      } catch (error) {
        // Try next bin step
        continue
      }
    }
    
    return null
  }

  /**
   * Calculate price from LB pair
   * Returns price as: amount of token1 per 1 token0 (token0/token1 price)
   */
  async getPrice(pair, token0, token1, options = {}) {
    const pairAddress = pair.target || pair.address
    
    try {
      // Get active bin ID and reserves
      const [activeId, reserves, tokenXAddress] = await Promise.all([
        this._withTimeout(pair.getActiveId(), 'getActiveId'),
        this._withTimeout(pair.getReserves(), 'getReserves'),
        this._withTimeout(pair.getTokenX(), 'getTokenX')
      ])
      
      const reserveX = Big(reserves[0].toString())
      const reserveY = Big(reserves[1].toString())
      
      // Check minimum liquidity
      const minLiquidity = options.minLiquidity 
        ? Big(options.minLiquidity.toString())
        : Big(DEFAULT_MIN_LIQUIDITY.toString())
      
      const liquidityProxy = reserveX.plus(reserveY)
      
      if (liquidityProxy.lt(minLiquidity)) {
        throw new Error(`Insufficient liquidity: ${liquidityProxy.toFixed(0)} < ${minLiquidity.toFixed(0)}`)
      }
      
      // Determine if caller's token0 matches pair's tokenX
      const callerToken0IsTokenX = token0.address.toLowerCase() === tokenXAddress.toLowerCase()
      
      // Get decimals
      const tokenXDecimals = callerToken0IsTokenX ? Number(token0.decimals) : Number(token1.decimals)
      const tokenYDecimals = callerToken0IsTokenX ? Number(token1.decimals) : Number(token0.decimals)
      
      // Calculate price from active bin ID
      // In LB, price = (1 + binStep/10000)^(activeId - 2^23)
      const binStep = pair._binStep || this.defaultBinStep
      const priceExponent = Number(activeId) - Math.pow(2, 23)
      const binMultiplier = 1 + binStep / 10000
      let rawPrice = Big(Math.pow(binMultiplier, priceExponent))
      
      // Adjust for decimals
      rawPrice = rawPrice.times(Big(10).pow(tokenXDecimals)).div(Big(10).pow(tokenYDecimals))
      
      // Convert to caller's token ordering
      let price
      if (callerToken0IsTokenX) {
        price = rawPrice
      } else {
        price = Big(1).div(rawPrice)
      }
      
      return {
        price: price.toString(),
        priceReverse: Big(1).div(price).toString(),
        liquidity: liquidityProxy.toString(),
        poolAddress: pairAddress,
        metadata: {
          activeId: Number(activeId),
          binStep: binStep,
          reserveX: reserves[0].toString(),
          reserveY: reserves[1].toString(),
          callerToken0IsTokenX
        }
      }
    } catch (error) {
      throw new Error(`[${this.name}] getPrice failed: ${error.message}`)
    }
  }

  /**
   * Get quote for a swap using router
   */
  async getQuote(tokenIn, tokenOut, amountIn, options = {}) {
    // First try to get the pair to determine swap direction
    const pair = await this.getPool(tokenIn, tokenOut)
    
    if (!pair) {
      throw new Error(`[${this.name}] No LB pair found for ${tokenIn.symbol}/${tokenOut.symbol}`)
    }
    
    try {
      const tokenXAddress = await pair.getTokenX()
      const swapForY = tokenIn.address.toLowerCase() === tokenXAddress.toLowerCase()
      
      // Use router's getSwapOut for quote
      if (this.router) {
        const result = await this._withTimeout(
          this.router.getSwapOut(pair.target || pair.address, amountIn, swapForY),
          'getSwapOut'
        )
        
        const amountOut = result[1] || result.amountOut
        const fee = result[2] || result.fee
        
        // Calculate price impact
        const priceImpact = this._calculatePriceImpact(amountIn, amountOut, tokenIn, tokenOut)
        
        return {
          amountOut,
          amountIn,
          priceImpact,
          fee: fee.toString(),
          route: {
            dex: this.name,
            binStep: pair._binStep,
            tokenIn: tokenIn.address,
            tokenOut: tokenOut.address,
            swapForY
          }
        }
      }
      
      throw new Error(`[${this.name}] Router not available for quotes`)
    } catch (error) {
      throw new Error(`[${this.name}] getQuote failed: ${error.message}`)
    }
  }

  /**
   * Check pair liquidity
   */
  async checkLiquidity(pair, tradeAmount, token0, token1, options = {}) {
    try {
      const [reserves, tokenXAddress] = await Promise.all([
        this._withTimeout(pair.getReserves(), 'getReserves'),
        this._withTimeout(pair.getTokenX(), 'getTokenX')
      ])
      
      const reserveX = Big(reserves[0].toString())
      const reserveY = Big(reserves[1].toString())
      
      // Determine which reserve corresponds to token0
      const callerToken0IsTokenX = token0.address.toLowerCase() === tokenXAddress.toLowerCase()
      const relevantReserve = callerToken0IsTokenX ? reserveX : reserveY
      
      // Calculate utilization
      const tradeAmountBig = Big(tradeAmount.toString())
      const utilizationPercent = tradeAmountBig.div(relevantReserve).times(100)
      const maxUtilization = options.maxUtilization || 30
      
      if (utilizationPercent.gt(maxUtilization)) {
        return {
          sufficient: false,
          reason: `Trade would use ${utilizationPercent.toFixed(1)}% of reserve (max ${maxUtilization}%)`,
          available: relevantReserve.toFixed(0),
          utilizationPercent: parseFloat(utilizationPercent.toFixed(1))
        }
      }
      
      return {
        sufficient: true,
        available: relevantReserve.toFixed(0),
        utilizationPercent: parseFloat(utilizationPercent.toFixed(1))
      }
    } catch (error) {
      return {
        sufficient: true,
        reason: `Check failed: ${error.message}`
      }
    }
  }

  /**
   * Get router contract
   */
  getRouter() {
    return this.router
  }

  /**
   * Get bin step for a pair
   */
  async getBinStep(pair = null) {
    if (pair && pair._binStep) {
      return pair._binStep
    }
    
    if (pair) {
      try {
        return await this._withTimeout(pair.getBinStep(), 'getBinStep')
      } catch {
        // Fall through to default
      }
    }
    
    return this.defaultBinStep
  }

  /**
   * Get fee for a pair (calculated from bin step)
   * LB fee = baseFee + variableFee (depends on volatility)
   * For simplicity, we estimate fee as binStep * 10 (in basis points)
   */
  async getFee(pair = null) {
    const binStep = await this.getBinStep(pair)
    // Approximate fee: binStep * 10 basis points
    // e.g., binStep 15 = ~150 bps = 1.5%
    return binStep * 10
  }

  /**
   * Get supported features
   */
  getSupportedFeatures() {
    const features = ['liquidity-book', 'bin-based', 'swap-events', 'multicall']
    
    if (this.router) {
      features.push('quotes')
    }
    
    if (this.quoter) {
      features.push('path-finding')
    }
    
    return features
  }

  /**
   * Get calls for multicall execution
   * @param {Object} pool - Pool contract
   * @returns {Array} Array of call objects
   */
  getMulticallCalls(pool) {
    const poolAddress = pool.target || pool.address
    const iface = new ethers.Interface(ILBPair)
    
    return [
      {
        target: poolAddress,
        callData: iface.encodeFunctionData('getActiveId', []),
        method: 'getActiveId',
        poolId: poolAddress
      },
      {
        target: poolAddress,
        callData: iface.encodeFunctionData('getReserves', []),
        method: 'getReserves',
        poolId: poolAddress
      },
      {
        target: poolAddress,
        callData: iface.encodeFunctionData('getTokenX', []),
        method: 'getTokenX',
        poolId: poolAddress
      }
    ]
  }

  /**
   * Process multicall results to generate price
   * @param {Object} pool - Pool contract
   * @param {Object} results - Key-value map of results {method: result}
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Options
   */
  processMulticallResults(pool, results, token0, token1, options = {}) {
    const poolAddress = pool.target || pool.address
    const iface = new ethers.Interface(ILBPair)
    
    try {
      // Decode results
      const activeId = iface.decodeFunctionResult('getActiveId', results.getActiveId)[0]
      const reserves = iface.decodeFunctionResult('getReserves', results.getReserves)
      const tokenXAddress = iface.decodeFunctionResult('getTokenX', results.getTokenX)[0]
      
      const reserveX = Big(reserves[0].toString())
      const reserveY = Big(reserves[1].toString())
      
      // Check minimum liquidity
      const minLiquidity = options.minLiquidity 
        ? Big(options.minLiquidity.toString())
        : Big(DEFAULT_MIN_LIQUIDITY.toString())
      
      const liquidityProxy = reserveX.plus(reserveY)
      
      if (liquidityProxy.lt(minLiquidity)) {
        throw new Error(`Insufficient liquidity: ${liquidityProxy.toFixed(0)} < ${minLiquidity.toFixed(0)}`)
      }
      
      // Determine if caller's token0 matches pair's tokenX
      const callerToken0IsTokenX = token0.address.toLowerCase() === tokenXAddress.toLowerCase()
      
      // Get decimals
      const tokenXDecimals = callerToken0IsTokenX ? Number(token0.decimals) : Number(token1.decimals)
      const tokenYDecimals = callerToken0IsTokenX ? Number(token1.decimals) : Number(token0.decimals)
      
      // Calculate price from active bin ID
      // In LB, price = (1 + binStep/10000)^(activeId - 2^23)
      const binStep = pool._binStep || this.defaultBinStep
      const priceExponent = Number(activeId) - Math.pow(2, 23)
      const binMultiplier = 1 + binStep / 10000
      let rawPrice = Big(Math.pow(binMultiplier, priceExponent))
      
      // Adjust for decimals
      rawPrice = rawPrice.times(Big(10).pow(tokenXDecimals)).div(Big(10).pow(tokenYDecimals))
      
      // Convert to caller's token ordering
      let price
      if (callerToken0IsTokenX) {
        price = rawPrice
      } else {
        price = Big(1).div(rawPrice)
      }
      
      return {
        price: price.toString(),
        priceReverse: Big(1).div(price).toString(),
        liquidity: liquidityProxy.toString(),
        poolAddress: poolAddress,
        metadata: {
          activeId: Number(activeId),
          binStep: binStep,
          reserveX: reserves[0].toString(),
          reserveY: reserves[1].toString(),
          callerToken0IsTokenX
        }
      }
    } catch (error) {
      if (error.message.includes('Insufficient liquidity')) {
        throw error
      }
      throw new Error(`[${this.name}] processMulticallResults failed: ${error.message}`)
    }
  }

  /**
   * Get pair ABI
   */
  getPoolAbi() {
    return ILBPair
  }

  /**
   * Subscribe to swap events
   */
  subscribeToSwaps(pair, callback) {
    pair.on('Swap', (...args) => {
      callback({
        dex: this.name,
        pool: pair.target || pair.address,
        args
      })
    })
  }

  /**
   * Unsubscribe from swap events
   */
  unsubscribeFromSwaps(pair) {
    pair.off('Swap')
  }

  /**
   * Get adapter stats
   */
  getStats() {
    return {
      ...super.getStats(),
      pairsCached: this.pairCache.size,
      hasRouter: !!this.router,
      hasQuoter: !!this.quoter,
      binSteps: this.binSteps
    }
  }

  // Private methods

  _createPairContract(address) {
    return new ethers.Contract(address, ILBPair, this.provider)
  }

  _getPairCacheKey(token0, token1) {
    const addresses = [token0.address.toLowerCase(), token1.address.toLowerCase()].sort()
    return `${this.name}-${addresses[0]}-${addresses[1]}`
  }

  async _withTimeout(promise, operation) {
    return Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`${operation} timed out`)), this.timeoutMs)
      )
    ])
  }

  _calculatePriceImpact(amountIn, amountOut, tokenIn, tokenOut) {
    const inDecimals = Number(tokenIn.decimals)
    const outDecimals = Number(tokenOut.decimals)
    
    const normalizedIn = Big(amountIn.toString()).div(Big(10).pow(inDecimals))
    const normalizedOut = Big(amountOut.toString()).div(Big(10).pow(outDecimals))
    
    // For LB, price impact is minimal within bins
    // This is a simplified calculation
    const ratio = normalizedOut.div(normalizedIn)
    const impact = Big(1).minus(ratio).times(100).abs()
    
    return parseFloat(impact.toFixed(4))
  }
}

module.exports = TraderJoeLBAdapter
