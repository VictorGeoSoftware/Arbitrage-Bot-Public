/**
 * Uniswap V2 Adapter
 * 
 * Handles all Uniswap V2-compatible DEXes:
 * - Uniswap V2
 * - SushiSwap V2
 * - Fraxswap
 * - Other V2 forks
 * 
 * These DEXes use constant product AMM (x*y=k) with:
 * - Full-range liquidity (no concentrated liquidity)
 * - Fixed 0.3% fee (configurable per fork)
 * - Simple path-based routing
 * - Reserve-based price calculation
 */

const BaseDexAdapter = require('./BaseDexAdapter')
const { ethers } = require('ethers')
const Big = require('big.js')

// Standard Uniswap V2 Pair ABI
const IUniswapV2Pair = [
  "function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() external view returns (address)",
  "function token1() external view returns (address)",
  "event Swap(address indexed sender, uint amount0In, uint amount1In, uint amount0Out, uint amount1Out, address indexed to)"
]

// V2 Factory ABI
const IUniswapV2Factory = [
  "function getPair(address tokenA, address tokenB) external view returns (address pair)"
]

// V2 Router ABI
const IUniswapV2Router02 = [
  "function getAmountsOut(uint amountIn, address[] memory path) external view returns (uint[] memory amounts)",
  "function getAmountsIn(uint amountOut, address[] memory path) external view returns (uint[] memory amounts)",
  "function swapExactTokensForTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)",
  "function factory() external view returns (address)",
  "function WETH() external view returns (address)"
]

// Default V2 fee: 0.3% expressed as 3000 (same scale as V3 fee tiers)
// This means fee/10000 = 0.3% (e.g., 3000/10000 = 0.3%)
// V3 uses: 100 = 0.01%, 500 = 0.05%, 3000 = 0.3%, 10000 = 1%
const DEFAULT_V2_FEE = 3000 // 0.3% fee (standard for V2 DEXes)

// Default liquidity threshold (in USD terms, roughly)
const DEFAULT_MIN_LIQUIDITY = BigInt('1000000000000000000') // 1e18 (1 token unit as baseline)

class UniswapV2Adapter extends BaseDexAdapter {
  constructor(config, provider) {
    super(config, provider)
    
    this.type = 'uniswap-v2'
    this.factory = null
    this.router = null
    this.pairCache = new Map()
    this.fee = config.fee || DEFAULT_V2_FEE
    this.timeoutMs = config.timeoutMs || 2000
  }

  /**
   * Initialize the adapter
   */
  async initialize() {
    if (this.initialized) return
    
    try {
      // Create contract instances
      if (this.config.contracts.FACTORY_V2) {
        this.factory = new ethers.Contract(
          this.config.contracts.FACTORY_V2,
          IUniswapV2Factory,
          this.provider
        )
      }
      
      if (this.config.contracts.ROUTER_V2) {
        this.router = new ethers.Contract(
          this.config.contracts.ROUTER_V2,
          IUniswapV2Router02,
          this.provider
        )
      }
      
      this.initialized = true
      console.log(`✅ [${this.name}] V2 Adapter initialized`)
    } catch (error) {
      console.error(`❌ [${this.name}] Failed to initialize: ${error.message}`)
      throw error
    }
  }

  /**
   * Get pair contract for a token pair
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token  
   * @param {Object} pairConfig - Optional pair config (unused in V2, kept for interface consistency)
   */
  async getPool(token0, token1, pairConfig = null) {
    const cacheKey = this._getPairCacheKey(token0, token1)
    
    if (this.pairCache.has(cacheKey)) {
      return this.pairCache.get(cacheKey)
    }
    
    if (!this.factory) {
      throw new Error(`[${this.name}] Factory not initialized`)
    }
    
    try {
      const pairAddress = await this._withTimeout(
        this.factory.getPair(token0.address, token1.address),
        'getPair'
      )
      
      if (pairAddress && pairAddress !== ethers.ZeroAddress) {
        const pair = this._createPairContract(pairAddress)
        pair._fee = this.fee // Store the fee for consistency with V3
        this.pairCache.set(cacheKey, pair)
        return pair
      }
    } catch (error) {
      console.error(`[${this.name}] Error getting pair: ${error.message}`)
    }
    
    return null
  }

  /**
   * Calculate price from pair reserves
   * Returns price as: amount of token1 per 1 token0 (token0/token1 price)
   */
  async getPrice(pair, token0, token1, options = {}) {
    const pairAddress = pair.target || pair.address
    
    try {
      // Get reserves and token0 address from pair
      const [reserves, pairToken0Address] = await Promise.all([
        this._withTimeout(pair.getReserves(), 'getReserves'),
        this._withTimeout(pair.token0(), 'token0')
      ])
      
      const reserve0 = Big(reserves[0].toString())
      const reserve1 = Big(reserves[1].toString())
      
      // Check minimum liquidity
      const minLiquidity = options.minLiquidity 
        ? Big(options.minLiquidity.toString())
        : Big(DEFAULT_MIN_LIQUIDITY.toString())
      
      // Use geometric mean of reserves as liquidity proxy
      const liquidityProxy = reserve0.times(reserve1).sqrt()
      
      if (liquidityProxy.lt(minLiquidity)) {
        throw new Error(`Insufficient liquidity: ${liquidityProxy.toFixed(0)} < ${minLiquidity.toFixed(0)}`)
      }
      
      // Determine if the caller's token0 matches the pair's token0
      const callerToken0IsPairToken0 = token0.address.toLowerCase() === pairToken0Address.toLowerCase()
      
      // Get decimals based on pair's token ordering
      const pairToken0Decimals = callerToken0IsPairToken0 ? Number(token0.decimals) : Number(token1.decimals)
      const pairToken1Decimals = callerToken0IsPairToken0 ? Number(token1.decimals) : Number(token0.decimals)
      
      // Calculate raw price from reserves: reserve1 / reserve0
      // This gives: pairToken1 per pairToken0 (in raw units)
      let rawPrice = reserve1.div(reserve0)
      
      // Adjust for decimals
      rawPrice = rawPrice.times(Big(10).pow(pairToken0Decimals)).div(Big(10).pow(pairToken1Decimals))
      
      // Convert to caller's token ordering
      let price
      if (callerToken0IsPairToken0) {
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
          reserve0: reserves[0].toString(),
          reserve1: reserves[1].toString(),
          fee: this.fee,
          callerToken0IsPairToken0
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
    if (!this.router) {
      throw new Error(`[${this.name}] Router not available`)
    }
    
    try {
      const path = [tokenIn.address, tokenOut.address]
      
      const amounts = await this._withTimeout(
        this.router.getAmountsOut(amountIn, path),
        'getAmountsOut'
      )
      
      const amountOut = amounts[amounts.length - 1]
      
      // Calculate price impact
      const priceImpact = this._calculatePriceImpact(amountIn, amountOut, tokenIn, tokenOut)
      
      return {
        amountOut,
        amountIn,
        priceImpact,
        route: {
          dex: this.name,
          fee: this.fee,
          tokenIn: tokenIn.address,
          tokenOut: tokenOut.address,
          path
        }
      }
    } catch (error) {
      throw new Error(`[${this.name}] getQuote failed: ${error.message}`)
    }
  }

  /**
   * Check pair liquidity
   */
  async checkLiquidity(pair, tradeAmount, token0, token1, options = {}) {
    try {
      const [reserves, pairToken0Address] = await Promise.all([
        this._withTimeout(pair.getReserves(), 'getReserves'),
        this._withTimeout(pair.token0(), 'token0')
      ])
      
      const reserve0 = Big(reserves[0].toString())
      const reserve1 = Big(reserves[1].toString())
      
      // Determine which reserve corresponds to token0
      const callerToken0IsPairToken0 = token0.address.toLowerCase() === pairToken0Address.toLowerCase()
      const relevantReserve = callerToken0IsPairToken0 ? reserve0 : reserve1
      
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
   * Get quoter contract (V2 doesn't have a quoter - uses router instead)
   * @returns {null} V2 uses router.getAmountsOut() for quotes
   */
  getQuoter() {
    return null
  }

  /**
   * Get fee for a pair (fixed in V2)
   */
  async getFee(pair = null) {
    return this.fee
  }

  /**
   * Get supported features
   */
  getSupportedFeatures() {
    const features = ['constant-product', 'path-routing', 'swap-events', 'multicall']
    
    if (this.router) {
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
    const iface = new ethers.Interface(IUniswapV2Pair)
    
    return [
      {
        target: poolAddress,
        callData: iface.encodeFunctionData('getReserves', []),
        method: 'getReserves',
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
    const iface = new ethers.Interface(IUniswapV2Pair)
    
    try {
      // Decode results
      const reserves = iface.decodeFunctionResult('getReserves', results.getReserves)
      const pairToken0Address = iface.decodeFunctionResult('token0', results.token0)[0]
      
      const reserve0 = Big(reserves[0].toString())
      const reserve1 = Big(reserves[1].toString())
      
      // Check minimum liquidity
      const minLiquidity = options.minLiquidity 
        ? Big(options.minLiquidity.toString())
        : Big(DEFAULT_MIN_LIQUIDITY.toString())
      
      // Use geometric mean of reserves as liquidity proxy
      const liquidityProxy = reserve0.times(reserve1).sqrt()
      
      if (liquidityProxy.lt(minLiquidity)) {
        throw new Error(`Insufficient liquidity: ${liquidityProxy.toFixed(0)} < ${minLiquidity.toFixed(0)}`)
      }
      
      // Determine if the caller's token0 matches the pair's token0
      const callerToken0IsPairToken0 = token0.address.toLowerCase() === pairToken0Address.toLowerCase()
      
      // Get decimals based on pair's token ordering
      const pairToken0Decimals = callerToken0IsPairToken0 ? Number(token0.decimals) : Number(token1.decimals)
      const pairToken1Decimals = callerToken0IsPairToken0 ? Number(token1.decimals) : Number(token0.decimals)
      
      // Calculate raw price from reserves: reserve1 / reserve0
      // This gives: pairToken1 per pairToken0 (in raw units)
      let rawPrice = reserve1.div(reserve0)
      
      // Adjust for decimals
      rawPrice = rawPrice.times(Big(10).pow(pairToken0Decimals)).div(Big(10).pow(pairToken1Decimals))
      
      // Convert to caller's token ordering
      let price
      if (callerToken0IsPairToken0) {
        price = rawPrice
      } else {
        price = Big(1).div(rawPrice)
      }
      
      return {
        price: price.toString(),
        priceReverse: Big(1).div(price).toString(),
        liquidity: liquidityProxy.toString(),
        poolAddress,
        metadata: {
          reserve0: reserves[0].toString(),
          reserve1: reserves[1].toString(),
          fee: this.fee,
          callerToken0IsPairToken0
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
    return IUniswapV2Pair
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
      fee: this.fee
    }
  }

  // Private methods

  _createPairContract(address) {
    return new ethers.Contract(address, IUniswapV2Pair, this.provider)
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
    
    // For V2, price impact is inherent in the constant product formula
    // This is a simplified calculation
    const ratio = normalizedOut.div(normalizedIn)
    const impact = Big(1).minus(ratio).times(100).abs()
    
    return parseFloat(impact.toFixed(4))
  }
}

module.exports = UniswapV2Adapter
