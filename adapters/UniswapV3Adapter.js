/**
 * Uniswap V3 Adapter
 * 
 * Handles all Uniswap V3-compatible DEXes:
 * - Uniswap V3
 * - PancakeSwap V3
 * - SushiSwap V3
 * - Ramses V2 (Uniswap V3 fork)
 * 
 * These DEXes use concentrated liquidity with:
 * - sqrtPriceX96 for price representation
 * - Tick-based liquidity ranges
 * - Standard V3 pool interface (slot0, liquidity, etc.)
 */

const BaseDexAdapter = require('./BaseDexAdapter')
const { ethers } = require('ethers')
const Big = require('big.js')

// Standard Uniswap V3 Pool ABI
const IUniswapV3Pool = [
  "function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() external view returns (uint128)",
  "function token0() external view returns (address)",
  "function token1() external view returns (address)",
  "function fee() external view returns (uint24)",
  "event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)"
]

// V3 Factory ABI
const IUniswapV3Factory = [
  "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)"
]

// V3 Quoter ABIs - V1 returns single value, V2 returns tuple
const IQuoterV1 = [
  "function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut)"
]

const IQuoterV2 = [
  "function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)"
]

const IQuoterV2Struct = [
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)"
]

// V3 Router ABI
const ISwapRouter = [
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)"
]

// Load config for default fee tiers
const config = require('../config.json')

// Default fee tiers - loaded from config.json (single source of truth)
// RESTRICTED: Only 500/3000 to minimize RPC usage
const DEFAULT_FEE_TIERS = config.PROJECT_SETTINGS?.DEFAULT_FEE_TIERS || [500, 3000]

// Default liquidity threshold
const DEFAULT_MIN_LIQUIDITY = BigInt('100000000000') // 100B units

const MIN_SQRT_RATIO = 4295128739n
const MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342n

class UniswapV3Adapter extends BaseDexAdapter {
  constructor(config, provider) {
    super(config, provider)
    
    this.type = 'uniswap-v3'
    this.factory = null
    this.router = null
    this.quoter = null
    this.quoterV1 = null  // Fallback quoter with V1 ABI
    this.quoterV2Struct = null
    this.quoterVersion = null  // 1 or 2, detected at initialization
    this.poolCache = new Map()
    this.feeTiers = config.feeTiers || DEFAULT_FEE_TIERS
    this.defaultFee = config.fee || 3000
    this.timeoutMs = config.timeoutMs || 2000
  }

  /**
   * Initialize the adapter
   */
  async initialize() {
    if (this.initialized) return
    
    try {
      // Create contract instances
      if (this.config.contracts.FACTORY_V3) {
        this.factory = new ethers.Contract(
          this.config.contracts.FACTORY_V3,
          IUniswapV3Factory,
          this.provider
        )
      }
      
      if (this.config.contracts.ROUTER_V3) {
        this.router = new ethers.Contract(
          this.config.contracts.ROUTER_V3,
          ISwapRouter,
          this.provider
        )
      }
      
      if (this.config.contracts.QUOTER_V3) {
        // Create both V1 and V2 quoter instances - we'll detect which one works
        this.quoter = new ethers.Contract(
          this.config.contracts.QUOTER_V3,
          IQuoterV2,
          this.provider
        )
        this.quoterV1 = new ethers.Contract(
          this.config.contracts.QUOTER_V3,
          IQuoterV1,
          this.provider
        )
        this.quoterV2Struct = new ethers.Contract(
          this.config.contracts.QUOTER_V3,
          IQuoterV2Struct,
          this.provider
        )
        
        // Detect quoter version at initialization
        await this._detectQuoterVersion()
      }
      
      this.initialized = true
      const quoterInfo = this.quoterVersion ? `QuoterV${this.quoterVersion}` : 'no quoter'
      console.log(`✅ [${this.name}] Adapter initialized (${quoterInfo})`)
    } catch (error) {
      console.error(`❌ [${this.name}] Failed to initialize: ${error.message}`)
      throw error
    }
  }

  /**
   * Get pool contract for a token pair
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token  
   * @param {Object} pairConfig - Optional pair config with preferredFeeTiers
   */
  async getPool(token0, token1, pairConfig = null) {
    // Use pair-specific fee tiers if provided, otherwise use adapter defaults
    const feeTiersToTry = pairConfig?.preferredFeeTiers || this.feeTiers
    const cacheKey = this._getPoolCacheKey(token0, token1) + `-${feeTiersToTry.join(',')}`
    
    if (this.poolCache.has(cacheKey)) {
      return this.poolCache.get(cacheKey)
    }
    
    if (!this.factory) {
      throw new Error(`[${this.name}] Factory not initialized`)
    }
    
    // Try fee tiers in order of preference
    for (const fee of feeTiersToTry) {
      try {
        const poolAddress = await this._withTimeout(
          this.factory.getPool(token0.address, token1.address, fee),
          'getPool'
        )
        
        if (poolAddress && poolAddress !== ethers.ZeroAddress) {
          const pool = this._createPoolContract(poolAddress)
          pool._fee = fee // Store the working fee
          this.poolCache.set(cacheKey, pool)
          
          if (pairConfig?.preferredFeeTiers) {
            console.log(`🎯 [${this.name}] Using preferred fee tier ${fee/10000}% for ${pairConfig.name || 'pair'}`)
          }
          
          return pool
        }
      } catch (error) {
        // Try next fee tier
        continue
      }
    }
    
    return null
  }

  /**
   * Get ALL pools for a token pair across all fee tiers
   * Returns multiple pools per DEX for expanded arbitrage search space
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} pairConfig - Optional pair config with preferredFeeTiers
   * @returns {Promise<Array<{pool: Object, fee: number}>>} Array of pool objects with their fees
   */
  async getAllPools(token0, token1, pairConfig = null) {
    const feeTiersToTry = pairConfig?.preferredFeeTiers || this.feeTiers
    const pools = []
    
    if (!this.factory) {
      throw new Error(`[${this.name}] Factory not initialized`)
    }
    
    // Query all fee tiers in parallel for efficiency
    const poolPromises = feeTiersToTry.map(async (fee) => {
      try {
        const poolAddress = await this._withTimeout(
          this.factory.getPool(token0.address, token1.address, fee),
          'getPool'
        )
        
        if (poolAddress && poolAddress !== ethers.ZeroAddress) {
          const pool = this._createPoolContract(poolAddress)
          pool._fee = fee
          return { pool, fee, address: poolAddress }
        }
      } catch (error) {
        // Pool doesn't exist for this fee tier
        return null
      }
      return null
    })
    
    const results = await Promise.all(poolPromises)
    
    // Filter out null results and return valid pools
    for (const result of results) {
      if (result) {
        pools.push(result)
      }
    }
    
    if (pools.length > 0) {
      console.log(`📊 [${this.name}] Found ${pools.length} pools: [${pools.map(p => p.fee/10000 + '%').join(', ')}]`)
    }
    
    return pools
  }

  /**
   * Calculate price from pool
   * Returns price as: amount of token1 per 1 token0 (token0/token1 price)
   */
  async getPrice(pool, token0, token1, options = {}) {
    const poolAddress = pool.target || pool.address
    
    try {
      // Get slot0, liquidity, and pool's token0 address
      const [slot0, liquidityValue, poolToken0Address] = await Promise.all([
        this._withTimeout(pool.slot0(), 'slot0'),
        this._withTimeout(pool.liquidity(), 'liquidity'),
        this._withTimeout(pool.token0(), 'token0')
      ])
      
      const sqrtPriceX96 = Big(slot0[0].toString())
      const liquidity = Big(liquidityValue.toString())
      
      // Check minimum liquidity
      const minLiquidity = options.minLiquidity 
        ? Big(options.minLiquidity.toString())
        : Big(DEFAULT_MIN_LIQUIDITY.toString())
      
      if (liquidity.lt(minLiquidity)) {
        throw new Error(`Insufficient liquidity: ${liquidity.toFixed(0)} < ${minLiquidity.toFixed(0)}`)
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
          sqrtPriceX96: slot0[0].toString(),
          tick: slot0[1],
          fee: pool._fee || this.defaultFee,
          callerToken0IsPoolToken0
        }
      }
    } catch (error) {
      throw new Error(`[${this.name}] getPrice failed: ${error.message}`)
    }
  }

  /**
   * Get quote for a swap
   * Uses the detected quoter version (V1 or V2) to avoid ABI mismatch errors
   */
  async getQuote(tokenIn, tokenOut, amountIn, options = {}) {
    if (!this.quoter && !this.quoterV1) {
      throw new Error(`[${this.name}] Quoter not available`)
    }
    
    const fee = options.fee || this.defaultFee
    const usingDefaultLimit = options.sqrtPriceLimitX96 === undefined || options.sqrtPriceLimitX96 === null
    const sqrtPriceLimitX96 = options.sqrtPriceLimitX96 ?? this._getDefaultSqrtPriceLimitX96(tokenIn, tokenOut)
    
    try {
      let amountOut

      if (this.quoterVersion === '2struct') {
        const result = await this._withTimeout(
          this.quoterV2Struct.quoteExactInputSingle.staticCall(
            [tokenIn.address, tokenOut.address, amountIn, fee, sqrtPriceLimitX96]
          ),
          'quoteExactInputSingle'
        )
        amountOut = result[0] || result
      } else
      
      // Use the appropriate quoter based on detected version
      if (this.quoterVersion === 1) {
        // QuoterV1 returns single uint256
        amountOut = await this._withTimeout(
          this.quoterV1.quoteExactInputSingle.staticCall(
            tokenIn.address,
            tokenOut.address,
            fee,
            amountIn,
            sqrtPriceLimitX96
          ),
          'quoteExactInputSingle'
        )
      } else {
        // QuoterV2 returns tuple, try V2 first with fallback to V1
        try {
          const result = await this._withTimeout(
            this.quoter.quoteExactInputSingle.staticCall(
              tokenIn.address,
              tokenOut.address,
              fee,
              amountIn,
              sqrtPriceLimitX96
            ),
            'quoteExactInputSingle'
          )
          amountOut = result[0] || result
        } catch (v2Error) {
          // If V2 fails with decode error, try V1 as fallback
          if (v2Error.message.includes('could not decode') || v2Error.code === 'BAD_DATA') {
            console.log(`⚠️ [${this.name}] QuoterV2 decode failed, falling back to V1`)
            this.quoterVersion = 1  // Update for future calls
            amountOut = await this._withTimeout(
              this.quoterV1.quoteExactInputSingle.staticCall(
                tokenIn.address,
                tokenOut.address,
                fee,
                amountIn,
                sqrtPriceLimitX96
              ),
              'quoteExactInputSingle'
            )
          } else if (this.quoterV2Struct) {
            // Some forks use QuoterV2 struct-based ABI (can revert with empty data on legacy signature)
            try {
              const result = await this._withTimeout(
                this.quoterV2Struct.quoteExactInputSingle.staticCall(
                  [tokenIn.address, tokenOut.address, amountIn, fee, sqrtPriceLimitX96]
                ),
                'quoteExactInputSingle'
              )
              this.quoterVersion = '2struct'
              amountOut = result[0] || result
            } catch {
              throw v2Error
            }
          } else {
            throw v2Error
          }
        }
      }
      
      // Calculate price impact
      const priceImpact = this._calculatePriceImpact(amountIn, amountOut, tokenIn, tokenOut)
      
      return {
        amountOut,
        amountIn,
        priceImpact,
        route: {
          dex: this.name,
          fee,
          tokenIn: tokenIn.address,
          tokenOut: tokenOut.address
        }
      }
    } catch (error) {
      const reason = (error?.reason || error?.shortMessage || error?.message || '').toString()
      const isSPL = reason.includes('SPL')
      const isUnexpected = reason.includes('Unexpected error')

      const retryStage = Number(options.__quoteRetryStage || 0)
      if (usingDefaultLimit && (isSPL || isUnexpected) && retryStage < 2) {
        const a = (tokenIn?.address || '').toLowerCase()
        const b = (tokenOut?.address || '').toLowerCase()
        const primary = a && b && a < b ? (MIN_SQRT_RATIO + 1n) : (MAX_SQRT_RATIO - 1n)
        const secondary = primary === (MIN_SQRT_RATIO + 1n) ? (MAX_SQRT_RATIO - 1n) : (MIN_SQRT_RATIO + 1n)
        const retryLimit = retryStage === 0 ? primary : secondary

        return this.getQuote(tokenIn, tokenOut, amountIn, {
          ...options,
          fee,
          sqrtPriceLimitX96: retryLimit,
          __quoteRetryStage: retryStage + 1
        })
      }

      throw new Error(`[${this.name}] getQuote failed: ${error.message}`)
    }
  }

  /**
   * Check pool liquidity
   * 
   * For V3 pools, available liquidity depends on which token we're trading:
   * - L / sqrt(P) gives available token0 (pool's token0)
   * - L * sqrt(P) gives available token1 (pool's token1)
   * 
   * We must check if caller's token0 matches pool's token0 to use correct formula.
   */
  async checkLiquidity(pool, tradeAmount, token0, token1, options = {}) {
    try {
      const [slot0, liquidityValue, poolToken0Address] = await Promise.all([
        this._withTimeout(pool.slot0(), 'slot0'),
        this._withTimeout(pool.liquidity(), 'liquidity'),
        this._withTimeout(pool.token0(), 'token0')
      ])
      
      const liquidity = Big(liquidityValue.toString())
      const sqrtPriceX96 = Big(slot0[0].toString())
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
      
      // Calculate utilization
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
      // If check fails, allow the trade (will fail at quoter if needed)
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
   * Get quoter contract
   */
  getQuoter() {
    return this.quoter
  }

  /**
   * Get fee for a pool
   */
  async getFee(pool = null) {
    if (pool && pool._fee) {
      return pool._fee
    }
    
    if (pool) {
      try {
        return await this._withTimeout(pool.fee(), 'fee')
      } catch {
        // Fall through to default
      }
    }
    
    return this.defaultFee
  }

  /**
   * Get supported features
   */
  getSupportedFeatures() {
    const features = ['concentrated-liquidity', 'multi-fee-tiers', 'swap-events', 'multicall']
    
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
    const iface = new ethers.Interface(IUniswapV3Pool)
    
    return [
      {
        target: poolAddress,
        callData: iface.encodeFunctionData('slot0', []),
        method: 'slot0',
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
    const iface = new ethers.Interface(IUniswapV3Pool)
    
    try {
      // Decode results
      const slot0 = iface.decodeFunctionResult('slot0', results.slot0)
      const liquidityValue = iface.decodeFunctionResult('liquidity', results.liquidity)[0]
      const poolToken0Address = iface.decodeFunctionResult('token0', results.token0)[0]
      
      const sqrtPriceX96 = Big(slot0[0].toString())
      const liquidity = Big(liquidityValue.toString())
      
      // Check minimum liquidity
      const minLiquidity = options.minLiquidity 
        ? Big(options.minLiquidity.toString())
        : Big(DEFAULT_MIN_LIQUIDITY.toString())
      
      if (liquidity.lt(minLiquidity)) {
        // Return null or throw? getPrice throws. Let's return null to indicate invalid price.
        // But DexManager expects a price object.
        // If we throw, DexManager catches it.
        throw new Error(`Insufficient liquidity: ${liquidity.toFixed(0)} < ${minLiquidity.toFixed(0)}`)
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
          sqrtPriceX96: slot0[0].toString(),
          tick: slot0[1],
          fee: pool._fee || this.defaultFee,
          callerToken0IsPoolToken0
        }
      }
    } catch (error) {
      // Allow rethrow for insufficient liquidity, wrap others
      if (error.message.includes('Insufficient liquidity')) {
        throw error
      }
      throw new Error(`[${this.name}] processMulticallResults failed: ${error.message}`)
    }
  }

  /**
   * Get pool ABI
   */
  getPoolAbi() {
    return IUniswapV3Pool
  }

  /**
   * Subscribe to swap events
   */
  subscribeToSwaps(pool, callback) {
    pool.on('Swap', (...args) => {
      callback({
        dex: this.name,
        pool: pool.target || pool.address,
        args
      })
    })
  }

  /**
   * Unsubscribe from swap events
   */
  unsubscribeFromSwaps(pool) {
    pool.off('Swap')
  }

  /**
   * Get adapter stats
   */
  getStats() {
    return {
      ...super.getStats(),
      poolsCached: this.poolCache.size,
      hasQuoter: !!this.quoter || !!this.quoterV1,
      quoterVersion: this.quoterVersion,
      hasRouter: !!this.router,
      feeTiers: this.feeTiers
    }
  }

  // Private methods

  _createPoolContract(address) {
    return new ethers.Contract(address, IUniswapV3Pool, this.provider)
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
    // Simple price impact calculation
    // In reality, this would compare to the current pool price
    const inDecimals = Number(tokenIn.decimals)
    const outDecimals = Number(tokenOut.decimals)
    
    const normalizedIn = Big(amountIn.toString()).div(Big(10).pow(inDecimals))
    const normalizedOut = Big(amountOut.toString()).div(Big(10).pow(outDecimals))
    
    // Assume 1:1 is ideal, calculate deviation
    const ratio = normalizedOut.div(normalizedIn)
    const impact = Big(1).minus(ratio).times(100).abs()
    
    return parseFloat(impact.toFixed(4))
  }

  _getDefaultSqrtPriceLimitX96(tokenIn, tokenOut) {
    return 0n
  }

  /**
   * Detect quoter version at initialization time
   * This runs once per adapter and has zero runtime performance impact
   * @private
   */
  async _detectQuoterVersion() {
    // Use WETH address for test (common on all networks)
    const testTokens = this.config.testTokens || {
      tokenIn: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',  // WETH on Arbitrum
      tokenOut: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9'  // USDT on Arbitrum
    }
    const testAmount = ethers.parseUnits('0.001', 18)  // Small test amount
    const testFee = 500  // 0.05% fee tier (common)
    const testLimit = this._getDefaultSqrtPriceLimitX96(
      { address: testTokens.tokenIn },
      { address: testTokens.tokenOut }
    )
    
    try {
      // Try QuoterV2 first
      const result = await this._withTimeout(
        this.quoter.quoteExactInputSingle.staticCall(
          testTokens.tokenIn,
          testTokens.tokenOut,
          testFee,
          testAmount,
          testLimit
        ),
        'detectQuoterVersion'
      )
      
      // If we get here without error and result has multiple values, it's V2
      if (result && (Array.isArray(result) || result[1] !== undefined)) {
        this.quoterVersion = 2
        console.log(`🔍 [${this.name}] Detected QuoterV2`)
        return
      }
      
      // Single value returned - could be V1 or V2 with single return
      this.quoterVersion = 2
      console.log(`🔍 [${this.name}] Detected QuoterV2 (single value response)`)
      
    } catch (error) {
      // Positional V2 failed - try struct-based V2 (used by PancakeSwap V3)
      if (this.quoterV2Struct) {
        try {
          await this._withTimeout(
            this.quoterV2Struct.quoteExactInputSingle.staticCall(
              [testTokens.tokenIn, testTokens.tokenOut, testAmount, testFee, testLimit]
            ),
            'detectQuoterVersion-2struct'
          )
          this.quoterVersion = '2struct'
          console.log(`🔍 [${this.name}] Detected QuoterV2 (struct ABI)`)
          return
        } catch (structError) {
          // Struct also failed, continue to V1 detection
          console.log(`🔍 [${this.name}] Struct-based quoter failed: ${structError.message?.slice(0, 50)}...`)
        }
      }

      // Try V1 as last resort
      try {
        await this._withTimeout(
          this.quoterV1.quoteExactInputSingle.staticCall(
            testTokens.tokenIn,
            testTokens.tokenOut,
            testFee,
            testAmount,
            testLimit
          ),
          'detectQuoterVersion-V1'
        )
        
        this.quoterVersion = 1
        console.log(`🔍 [${this.name}] Detected QuoterV1`)
        return
      } catch (v1Error) {
        // All quoter versions failed - might be pool doesn't exist for test tokens
        // Default to V2 with runtime fallback
        console.log(`⚠️ [${this.name}] Could not detect quoter version (test pool may not exist), defaulting to V2 with fallback`)
        this.quoterVersion = 2
      }
    }
  }
}

module.exports = UniswapV3Adapter
