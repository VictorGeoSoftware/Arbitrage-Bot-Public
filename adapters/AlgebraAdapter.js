/**
 * Algebra Protocol Adapter (Camelot V3)
 * 
 * Handles Algebra-based DEXes like Camelot V3:
 * - Dynamic fees based on volatility (not fixed fee tiers)
 * - Single pool per pair (no fee tier selection)
 * - Uses globalState() instead of slot0()
 * - Different quoter interface
 * 
 * Key differences from Uniswap V3:
 * - Factory uses poolByPair(token0, token1) instead of getPool(token0, token1, fee)
 * - Pool uses globalState() which includes dynamic fee
 * - No fee tiers - fee is calculated dynamically per swap
 */

const BaseDexAdapter = require('./BaseDexAdapter')
const { ethers } = require('ethers')
const Big = require('big.js')

// Algebra Pool ABI
const IAlgebraPool = [
  "function globalState() external view returns (uint160 price, int24 tick, uint16 fee, uint16 timepointIndex, uint8 communityFeeToken0, uint8 communityFeeToken1, bool unlocked)",
  "function liquidity() external view returns (uint128)",
  "function token0() external view returns (address)",
  "function token1() external view returns (address)",
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 price, uint128 liquidity, int24 tick)"
]

// Algebra Factory ABI
const IAlgebraFactory = [
  "function poolByPair(address tokenA, address tokenB) external view returns (address pool)"
]

// Algebra Quoter ABI
const IAlgebraQuoter = [
  "function quoteExactInputSingle(address tokenIn, address tokenOut, uint256 amountIn, uint160 limitSqrtPrice) external returns (uint256 amountOut, uint16 fee)"
]

// Algebra Router ABI
const IAlgebraRouter = [
  "function exactInputSingle((address tokenIn, address tokenOut, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 limitSqrtPrice)) external payable returns (uint256 amountOut)"
]

// Default fee (used when pool not available)
const DEFAULT_FEE = 300 // 0.03%

// Default liquidity threshold
const DEFAULT_MIN_LIQUIDITY = BigInt('100000000000')

class AlgebraAdapter extends BaseDexAdapter {
  constructor(config, provider) {
    super(config, provider)
    
    this.type = 'algebra'
    this.factory = null
    this.router = null
    this.quoter = null
    this.poolCache = new Map()
    this.timeoutMs = config.timeoutMs || 2000
  }

  /**
   * Initialize the adapter
   */
  async initialize() {
    if (this.initialized) return
    
    try {
      if (this.config.contracts.ALGEBRA_FACTORY || this.config.contracts.FACTORY_V3) {
        this.factory = new ethers.Contract(
          this.config.contracts.ALGEBRA_FACTORY || this.config.contracts.FACTORY_V3,
          IAlgebraFactory,
          this.provider
        )
      }
      
      if (this.config.contracts.ALGEBRA_ROUTER || this.config.contracts.ROUTER_V3) {
        this.router = new ethers.Contract(
          this.config.contracts.ALGEBRA_ROUTER || this.config.contracts.ROUTER_V3,
          IAlgebraRouter,
          this.provider
        )
      }
      
      if (this.config.contracts.ALGEBRA_QUOTER || this.config.contracts.QUOTER_V3) {
        this.quoter = new ethers.Contract(
          this.config.contracts.ALGEBRA_QUOTER || this.config.contracts.QUOTER_V3,
          IAlgebraQuoter,
          this.provider
        )
      }
      
      this.initialized = true
      console.log(`✅ [${this.name}] Algebra adapter initialized`)
    } catch (error) {
      console.error(`❌ [${this.name}] Failed to initialize: ${error.message}`)
      throw error
    }
  }

  /**
   * Get pool contract for a token pair
   * Algebra uses poolByPair - no fee tiers
   */
  async getPool(token0, token1) {
    const cacheKey = this._getPoolCacheKey(token0, token1)
    
    if (this.poolCache.has(cacheKey)) {
      return this.poolCache.get(cacheKey)
    }
    
    if (!this.factory) {
      throw new Error(`[${this.name}] Factory not initialized`)
    }
    
    try {
      const poolAddress = await this._withTimeout(
        this.factory.poolByPair(token0.address, token1.address),
        'poolByPair'
      )
      
      if (!poolAddress || poolAddress === ethers.ZeroAddress) {
        return null
      }
      
      const pool = this._createPoolContract(poolAddress)
      this.poolCache.set(cacheKey, pool)
      return pool
    } catch (error) {
      console.error(`[${this.name}] getPool error: ${error.message}`)
      return null
    }
  }

  /**
   * Calculate price from pool using globalState
   * Returns price as: amount of token1 per 1 token0 (token0/token1 price)
   */
  async getPrice(pool, token0, token1, options = {}) {
    const poolAddress = pool.target || pool.address
    
    try {
      // Algebra uses globalState instead of slot0
      const [globalState, liquidityValue, poolToken0Address] = await Promise.all([
        this._withTimeout(pool.globalState(), 'globalState'),
        this._withTimeout(pool.liquidity(), 'liquidity'),
        this._withTimeout(pool.token0(), 'token0')
      ])
      
      const sqrtPriceX96 = Big(globalState.price.toString())
      const liquidity = Big(liquidityValue.toString())
      const dynamicFee = Number(globalState.fee) // Fee in hundredths of bip (convert from BigInt)
      
      // Check minimum liquidity
      const minLiquidity = options.minLiquidity 
        ? Big(options.minLiquidity.toString())
        : Big(DEFAULT_MIN_LIQUIDITY.toString())
      
      if (liquidity.lt(minLiquidity)) {
        throw new Error(`Insufficient liquidity: ${liquidity.toFixed(0)} < ${minLiquidity.toFixed(0)}`)
      }

      // BLOCK FEE TIER 100 (0.01%) - "Black Thursday" Protection
      if (dynamicFee < 500) {
        throw new Error(`[Black Thursday] Skipping Camelot pool with low fee: ${dynamicFee} (< 500/0.05%)`)
      }
      
      // Determine if the caller's token0 matches the pool's token0
      const callerToken0IsPoolToken0 = token0.address.toLowerCase() === poolToken0Address.toLowerCase()
      
      // Get decimals based on pool's token ordering
      const poolToken0Decimals = callerToken0IsPoolToken0 ? Number(token0.decimals) : Number(token1.decimals)
      const poolToken1Decimals = callerToken0IsPoolToken0 ? Number(token1.decimals) : Number(token0.decimals)
      
      // Calculate raw price: (sqrtPriceX96^2) / 2^192
      // This gives pool_token1 / pool_token0 (in raw units)
      const numerator = sqrtPriceX96.times(sqrtPriceX96)
      const denominator = Big(2).pow(192)
      let rawPrice = numerator.div(denominator)
      
      // Adjust for decimals: multiply by 10^(poolToken0Decimals) / 10^(poolToken1Decimals)
      // This normalizes to: amount of poolToken1 per 1 poolToken0
      rawPrice = rawPrice.times(Big(10).pow(poolToken0Decimals)).div(Big(10).pow(poolToken1Decimals))
      
      // Now rawPrice = poolToken1 per poolToken0
      // We want: caller's token1 per caller's token0
      let price
      if (callerToken0IsPoolToken0) {
        // Caller's token0 = pool's token0, so we want poolToken1/poolToken0 = rawPrice
        price = rawPrice
      } else {
        // Caller's token0 = pool's token1, so we want poolToken0/poolToken1 = 1/rawPrice
        price = Big(1).div(rawPrice)
      }
      
      return {
        price: price.toString(),
        priceReverse: Big(1).div(price).toString(),
        liquidity: liquidity.toString(),
        poolAddress,
        metadata: {
          sqrtPriceX96: globalState.price.toString(),
          tick: globalState.tick,
          dynamicFee: dynamicFee,
          feePercent: (dynamicFee / 10000).toFixed(4) + '%',
          callerToken0IsPoolToken0
        }
      }
    } catch (error) {
      throw new Error(`[${this.name}] getPrice failed: ${error.message}`)
    }
  }

  /**
   * Get quote using Algebra quoter
   */
  async getQuote(tokenIn, tokenOut, amountIn, options = {}) {
    if (!this.quoter) {
      throw new Error(`[${this.name}] Quoter not available`)
    }
    
    try {
      const result = await this._withTimeout(
        this.quoter.quoteExactInputSingle.staticCall(
          tokenIn.address,
          tokenOut.address,
          amountIn,
          0 // limitSqrtPrice
        ),
        'quoteExactInputSingle'
      )
      
      const amountOut = result.amountOut || result[0]
      const fee = result.fee || result[1]
      
      // BLOCK FEE TIER 100 (0.01%) - "Black Thursday" Protection
      if (Number(fee) < 500) {
        throw new Error(`[Black Thursday] Skipping Camelot quote with low fee: ${fee} (< 500/0.05%)`)
      }
      
      // Calculate price impact
      const priceImpact = this._calculatePriceImpact(amountIn, amountOut, tokenIn, tokenOut)
      
      return {
        amountOut,
        amountIn,
        fee,
        priceImpact,
        route: {
          dex: this.name,
          type: 'algebra',
          tokenIn: tokenIn.address,
          tokenOut: tokenOut.address
        }
      }
    } catch (error) {
      throw new Error(`[${this.name}] getQuote failed: ${error.message}`)
    }
  }

  /**
   * Check pool liquidity
   * 
   * For Algebra pools, available liquidity depends on which token we're trading:
   * - L / sqrt(P) gives available token0 (pool's token0)
   * - L * sqrt(P) gives available token1 (pool's token1)
   * 
   * We must check if caller's token0 matches pool's token0 to use correct formula.
   */
  async checkLiquidity(pool, tradeAmount, token0, token1, options = {}) {
    try {
      const [globalState, liquidityValue, poolToken0Address] = await Promise.all([
        this._withTimeout(pool.globalState(), 'globalState'),
        this._withTimeout(pool.liquidity(), 'liquidity'),
        this._withTimeout(pool.token0(), 'token0')
      ])
      
      const liquidity = Big(liquidityValue.toString())
      const sqrtPriceX96 = Big(globalState.price.toString())
      const sqrtPrice = sqrtPriceX96.div(Big(2).pow(96))
      
      if (sqrtPrice.eq(0)) {
        return {
          sufficient: false,
          reason: 'Pool has zero price (uninitialized)',
          available: '0',
          utilizationPercent: 0
        }
      }
      
      // Determine if caller's token0 matches pool's token0
      const callerToken0IsPoolToken0 = token0.address.toLowerCase() === poolToken0Address.toLowerCase()
      const token0Decimals = Number(token0.decimals)
      
      // Calculate available liquidity based on which token we're trading
      // L / sqrt(P) = available pool token0
      // L * sqrt(P) = available pool token1
      let estimatedAvailable
      if (callerToken0IsPoolToken0) {
        // Caller's token0 is pool's token0: use L / sqrt(P)
        estimatedAvailable = liquidity.div(sqrtPrice)
      } else {
        // Caller's token0 is pool's token1: use L * sqrt(P)
        estimatedAvailable = liquidity.times(sqrtPrice)
      }
      
      // Convert to human-readable units using caller's token0 decimals
      const adjustedAvailable = estimatedAvailable.div(Big(10).pow(token0Decimals))
      const tradeAmountBig = Big(tradeAmount.toString()).div(Big(10).pow(token0Decimals))
      
      const utilizationPercent = tradeAmountBig.div(adjustedAvailable).times(100)
      const maxUtilization = options.maxUtilization || 30
      
      if (utilizationPercent.gt(maxUtilization)) {
        return {
          sufficient: false,
          reason: `Trade would use ${utilizationPercent.toFixed(1)}% of pool depth (max ${maxUtilization}%)`,
          available: adjustedAvailable.toFixed(4),
          utilizationPercent: parseFloat(utilizationPercent.toFixed(1))
        }
      }
      
      return {
        sufficient: true,
        available: adjustedAvailable.toFixed(4),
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
   * Get dynamic fee from pool
   * Algebra fees are in hundredths of a bip (1e-6), same scale as V3 fees
   * Example: fee=100 means 0.01%, fee=500 means 0.05%
   * This matches V3 where fee/10000 = percentage
   */
  async getFee(pool = null) {
    if (pool) {
      try {
        const globalState = await this._withTimeout(pool.globalState(), 'globalState')
        return Number(globalState.fee)
      } catch {
        // Fall through to default
      }
    }
    
    return DEFAULT_FEE
  }

  getRouter() {
    return this.router
  }

  getQuoter() {
    return this.quoter
  }

  getSupportedFeatures() {
    const features = ['concentrated-liquidity', 'dynamic-fees', 'swap-events', 'multicall']
    
    if (this.quoter) {
      features.push('quotes')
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
    const iface = new ethers.Interface(IAlgebraPool)
    
    return [
      {
        target: poolAddress,
        callData: iface.encodeFunctionData('globalState', []),
        method: 'globalState',
        poolId: poolAddress
      },
      {
        target: poolAddress,
        callData: iface.encodeFunctionData('liquidity', []),
        method: 'liquidity',
        poolId: poolAddress
      },
      {
        target: poolAddress,
        callData: iface.encodeFunctionData('token0', []),
        method: 'token0',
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
    const iface = new ethers.Interface(IAlgebraPool)
    
    try {
      // Decode results
      const globalState = iface.decodeFunctionResult('globalState', results.globalState)
      const liquidityValue = iface.decodeFunctionResult('liquidity', results.liquidity)[0]
      const poolToken0Address = iface.decodeFunctionResult('token0', results.token0)[0]
      
      const sqrtPriceX96 = Big(globalState.price.toString())
      const liquidity = Big(liquidityValue.toString())
      const dynamicFee = Number(globalState.fee)
      
      // Check minimum liquidity
      const minLiquidity = options.minLiquidity 
        ? Big(options.minLiquidity.toString())
        : Big(DEFAULT_MIN_LIQUIDITY.toString())
      
      if (liquidity.lt(minLiquidity)) {
        throw new Error(`Insufficient liquidity: ${liquidity.toFixed(0)} < ${minLiquidity.toFixed(0)}`)
      }

      // BLOCK FEE TIER 100 (0.01%) - "Black Thursday" Protection
      if (dynamicFee < 500) {
        throw new Error(`[Black Thursday] Skipping Camelot pool with low fee: ${dynamicFee} (< 500/0.05%)`)
      }
      
      // Determine if the caller's token0 matches the pool's token0
      const callerToken0IsPoolToken0 = token0.address.toLowerCase() === poolToken0Address.toLowerCase()
      
      // Get decimals based on pool's token ordering
      const poolToken0Decimals = callerToken0IsPoolToken0 ? Number(token0.decimals) : Number(token1.decimals)
      const poolToken1Decimals = callerToken0IsPoolToken0 ? Number(token1.decimals) : Number(token0.decimals)
      
      // Calculate raw price: (sqrtPriceX96^2) / 2^192
      const numerator = sqrtPriceX96.times(sqrtPriceX96)
      const denominator = Big(2).pow(192)
      let rawPrice = numerator.div(denominator)
      
      // Adjust for decimals
      rawPrice = rawPrice.times(Big(10).pow(poolToken0Decimals)).div(Big(10).pow(poolToken1Decimals))
      
      // Calculate final price
      let price
      if (callerToken0IsPoolToken0) {
        price = rawPrice
      } else {
        price = Big(1).div(rawPrice)
      }
      
      return {
        price: price.toString(),
        priceReverse: Big(1).div(price).toString(),
        liquidity: liquidity.toString(),
        poolAddress,
        metadata: {
          sqrtPriceX96: globalState.price.toString(),
          tick: globalState.tick,
          dynamicFee: dynamicFee,
          feePercent: (dynamicFee / 10000).toFixed(4) + '%',
          callerToken0IsPoolToken0
        }
      }
    } catch (error) {
      if (error.message.includes('Insufficient liquidity')) {
        throw error
      }
      throw new Error(`[${this.name}] processMulticallResults failed: ${error.message}`)
    }
  }

  getPoolAbi() {
    return IAlgebraPool
  }

  subscribeToSwaps(pool, callback) {
    pool.on('Swap', (...args) => {
      callback({
        dex: this.name,
        pool: pool.target || pool.address,
        args
      })
    })
  }

  unsubscribeFromSwaps(pool) {
    pool.off('Swap')
  }

  getStats() {
    return {
      ...super.getStats(),
      poolsCached: this.poolCache.size,
      hasQuoter: !!this.quoter,
      hasRouter: !!this.router,
      hasDynamicFees: true
    }
  }

  // Private methods

  _createPoolContract(address) {
    return new ethers.Contract(address, IAlgebraPool, this.provider)
  }

  _getPoolCacheKey(token0, token1) {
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
    
    const ratio = normalizedOut.div(normalizedIn)
    const impact = Big(1).minus(ratio).times(100).abs()
    
    return parseFloat(impact.toFixed(4))
  }
}

module.exports = AlgebraAdapter
