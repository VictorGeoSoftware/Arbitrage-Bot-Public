/**
 * Solidly/ve(3,3) Adapter
 * 
 * Handles Solidly-based DEXes like Chronos, Velodrome, Thena, etc.
 * 
 * Key differences from Uniswap V2:
 * - Factory uses getPair(address,address,bool) where bool = stable/volatile
 * - Supports both stable (curve-style) and volatile (uniswap-style) pairs
 * - Different fee structure per pair
 * - Router uses routes[] instead of path[]
 */

const BaseDexAdapter = require('./BaseDexAdapter')
const { ethers } = require('ethers')
const Big = require('big.js')

// Solidly Pair ABI (same as V2 for basic operations)
const ISolidlyPair = [
  "function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)",
  "function token0() external view returns (address)",
  "function token1() external view returns (address)",
  "function stable() external view returns (bool)",
  "event Swap(address indexed sender, uint amount0In, uint amount1In, uint amount0Out, uint amount1Out, address indexed to)"
]

// Solidly Factory ABI - uses getPair with stable boolean
const ISolidlyFactory = [
  "function getPair(address tokenA, address tokenB, bool stable) external view returns (address pair)",
  "function allPairsLength() external view returns (uint)"
]

// Solidly Router ABI
const ISolidlyRouter = [
  "function getAmountOut(uint amountIn, address tokenIn, address tokenOut) external view returns (uint amount, bool stable)",
  "function getAmountsOut(uint amountIn, (address from, address to, bool stable)[] memory routes) external view returns (uint[] memory amounts)",
  "function swapExactTokensForTokens(uint amountIn, uint amountOutMin, (address from, address to, bool stable)[] calldata routes, address to, uint deadline) external returns (uint[] memory amounts)",
  "function pairFor(address tokenA, address tokenB, bool stable) external view returns (address pair)"
]

// Default fee for volatile pairs (0.3%)
const DEFAULT_VOLATILE_FEE = 3000
// Default fee for stable pairs (0.05% typically)
const DEFAULT_STABLE_FEE = 500

class SolidlyAdapter extends BaseDexAdapter {
  constructor(config, provider) {
    super(config, provider)
    
    this.type = 'solidly'
    this.factory = null
    this.router = null
    this.pairCache = new Map()
    this.volatileFee = config.volatileFee || DEFAULT_VOLATILE_FEE
    this.stableFee = config.stableFee || DEFAULT_STABLE_FEE
    this.timeoutMs = config.timeoutMs || 2000
  }

  /**
   * Initialize the adapter
   */
  async initialize() {
    if (this.initialized) return
    
    try {
      if (this.config.contracts.FACTORY_V2) {
        this.factory = new ethers.Contract(
          this.config.contracts.FACTORY_V2,
          ISolidlyFactory,
          this.provider
        )
      }
      
      if (this.config.contracts.ROUTER_V2) {
        this.router = new ethers.Contract(
          this.config.contracts.ROUTER_V2,
          ISolidlyRouter,
          this.provider
        )
      }
      
      this.initialized = true
      console.log(`✅ [${this.name}] Solidly adapter initialized`)
    } catch (error) {
      console.error(`❌ [${this.name}] Failed to initialize: ${error.message}`)
      throw error
    }
  }

  /**
   * Get pair contract for a token pair
   * For arbitrage, we only use VOLATILE pairs (constant-product AMM).
   * Stable pairs use a different curve (x³y+xy³=k) designed for stablecoins,
   * which produces incorrect prices when used with volatile assets.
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
      // Only use volatile pairs for arbitrage
      // Stable pairs use a different AMM curve (x³y+xy³=k) that doesn't work
      // with our constant-product price calculation
      const volatilePairAddress = await this._withTimeout(
        this.factory.getPair(token0.address, token1.address, false),
        'getPair(volatile)'
      )
      
      if (volatilePairAddress && volatilePairAddress !== ethers.ZeroAddress) {
        const pair = this._createPairContract(volatilePairAddress)
        try {
          // Verify pair has liquidity
          const reserves = await this._withTimeout(pair.getReserves(), 'getReserves')
          const liquidity = Big(reserves[0].toString()).times(Big(reserves[1].toString())).sqrt()
          
          if (liquidity.gt(0)) {
            pair._stable = false
            pair._fee = this.volatileFee
            this.pairCache.set(cacheKey, pair)
            return pair
          }
        } catch (e) {
          // Pair exists but may be empty
        }
      }
    } catch (error) {
      console.error(`[${this.name}] Error getting pair: ${error.message}`)
    }
    
    return null
  }

  /**
   * Get ALL pools for multi-pool discovery
   * Only returns VOLATILE pairs - stable pairs use a different AMM curve
   * that produces incorrect prices for non-stablecoin pairs.
   */
  async getAllPools(token0, token1, pairConfig = null) {
    const pools = []
    
    if (!this.factory) {
      return pools
    }
    
    try {
      // Only use volatile pairs for arbitrage
      // Stable pairs use curve-style AMM (x³y+xy³=k) which doesn't work
      // with constant-product price calculations
      const volatilePairAddress = await this._withTimeout(
        this.factory.getPair(token0.address, token1.address, false),
        'getPair(volatile)'
      )
      
      if (volatilePairAddress && volatilePairAddress !== ethers.ZeroAddress) {
        const pair = this._createPairContract(volatilePairAddress)
        pair._stable = false
        pair._fee = this.volatileFee
        pools.push({
          pool: pair,
          fee: this.volatileFee,
          address: volatilePairAddress,
          stable: false
        })
      }
    } catch (error) {
      console.error(`[${this.name}] getAllPools error: ${error.message}`)
    }
    
    return pools
  }

  /**
   * Calculate price from pair reserves
   */
  async getPrice(pair, token0, token1, options = {}) {
    const pairAddress = pair.target || pair.address
    
    try {
      const [reserves, pairToken0Address] = await Promise.all([
        this._withTimeout(pair.getReserves(), 'getReserves'),
        this._withTimeout(pair.token0(), 'token0')
      ])
      
      const reserve0 = Big(reserves[0].toString())
      const reserve1 = Big(reserves[1].toString())
      
      // Use geometric mean of reserves as liquidity proxy
      const liquidityProxy = reserve0.times(reserve1).sqrt()
      
      // Determine if the caller's token0 matches the pair's token0
      const callerToken0IsPairToken0 = token0.address.toLowerCase() === pairToken0Address.toLowerCase()
      
      // Get decimals based on pair's token ordering
      const pairToken0Decimals = callerToken0IsPairToken0 ? Number(token0.decimals) : Number(token1.decimals)
      const pairToken1Decimals = callerToken0IsPairToken0 ? Number(token1.decimals) : Number(token0.decimals)
      
      // Calculate raw price from reserves
      let rawPrice = reserve1.div(reserve0)
      rawPrice = rawPrice.times(Big(10).pow(pairToken0Decimals)).div(Big(10).pow(pairToken1Decimals))
      
      // Convert to caller's token ordering
      let price
      if (callerToken0IsPairToken0) {
        price = rawPrice
      } else {
        price = Big(1).div(rawPrice)
      }
      
      const fee = pair._fee || this.volatileFee
      
      return {
        price: price.toString(),
        priceReverse: Big(1).div(price).toString(),
        liquidity: liquidityProxy.toString(),
        poolAddress: pairAddress,
        metadata: {
          reserve0: reserves[0].toString(),
          reserve1: reserves[1].toString(),
          fee: fee,
          stable: pair._stable || false,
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
      // Use getAmountOut which returns amount and stable flag
      const result = await this._withTimeout(
        this.router.getAmountOut(amountIn, tokenIn.address, tokenOut.address),
        'getAmountOut'
      )
      
      const amountOut = result[0] || result.amount
      const stable = result[1] || result.stable
      
      return {
        amountOut,
        amountIn,
        priceImpact: 0, // Would need more complex calculation for Solidly
        route: {
          dex: this.name,
          fee: stable ? this.stableFee : this.volatileFee,
          tokenIn: tokenIn.address,
          tokenOut: tokenOut.address,
          stable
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
      
      const callerToken0IsPairToken0 = token0.address.toLowerCase() === pairToken0Address.toLowerCase()
      const relevantReserve = callerToken0IsPairToken0 ? reserve0 : reserve1
      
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

  getRouter() {
    return this.router
  }

  getQuoter() {
    return null // Solidly uses router for quotes
  }

  async getFee(pair = null) {
    if (pair && pair._fee) {
      return pair._fee
    }
    if (pair && pair._stable) {
      return this.stableFee
    }
    return this.volatileFee
  }

  getSupportedFeatures() {
    const features = ['constant-product', 'stable-swap', 've33', 'swap-events', 'multicall']
    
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
    const iface = new ethers.Interface(ISolidlyPair)
    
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
    const iface = new ethers.Interface(ISolidlyPair)
    
    try {
      // Decode results
      const reserves = iface.decodeFunctionResult('getReserves', results.getReserves)
      const pairToken0Address = iface.decodeFunctionResult('token0', results.token0)[0]
      
      const reserve0 = Big(reserves[0].toString())
      const reserve1 = Big(reserves[1].toString())
      
      // Use geometric mean of reserves as liquidity proxy
      const liquidityProxy = reserve0.times(reserve1).sqrt()
      
      // Determine if the caller's token0 matches the pair's token0
      const callerToken0IsPairToken0 = token0.address.toLowerCase() === pairToken0Address.toLowerCase()
      
      // Get decimals based on pair's token ordering
      const pairToken0Decimals = callerToken0IsPairToken0 ? Number(token0.decimals) : Number(token1.decimals)
      const pairToken1Decimals = callerToken0IsPairToken0 ? Number(token1.decimals) : Number(token0.decimals)
      
      // Calculate raw price from reserves
      let rawPrice = reserve1.div(reserve0)
      rawPrice = rawPrice.times(Big(10).pow(pairToken0Decimals)).div(Big(10).pow(pairToken1Decimals))
      
      // Convert to caller's token ordering
      let price
      if (callerToken0IsPairToken0) {
        price = rawPrice
      } else {
        price = Big(1).div(rawPrice)
      }
      
      const fee = pool._fee || this.volatileFee
      
      return {
        price: price.toString(),
        priceReverse: Big(1).div(price).toString(),
        liquidity: liquidityProxy.toString(),
        poolAddress,
        metadata: {
          reserve0: reserves[0].toString(),
          reserve1: reserves[1].toString(),
          fee: fee,
          stable: pool._stable || false,
          callerToken0IsPairToken0
        }
      }
    } catch (error) {
      throw new Error(`[${this.name}] processMulticallResults failed: ${error.message}`)
    }
  }

  getPoolAbi() {
    return ISolidlyPair
  }

  subscribeToSwaps(pair, callback) {
    pair.on('Swap', (...args) => {
      callback({
        dex: this.name,
        pool: pair.target || pair.address,
        args
      })
    })
  }

  unsubscribeFromSwaps(pair) {
    pair.off('Swap')
  }

  getStats() {
    return {
      ...super.getStats(),
      pairsCached: this.pairCache.size,
      hasRouter: !!this.router,
      volatileFee: this.volatileFee,
      stableFee: this.stableFee
    }
  }

  // Private methods

  _createPairContract(address) {
    return new ethers.Contract(address, ISolidlyPair, this.provider)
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
}

module.exports = SolidlyAdapter
