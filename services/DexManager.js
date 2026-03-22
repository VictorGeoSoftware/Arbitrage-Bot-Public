/**
 * DexManager - Unified DEX Management Service
 * 
 * This is the SINGLE entry point for all DEX operations in the bot.
 * It abstracts away the differences between DEX types (Uniswap V3, Liquidity Book, Algebra)
 * and provides a consistent interface for:
 * - Pool discovery
 * - Price fetching
 * - Swap event subscription
 * - Arbitrage opportunity detection
 * 
 * The bot should NEVER interact with adapters or V3_DEXES directly.
 * All DEX operations go through DexManager.
 */

const EventEmitter = require('events')
const { ethers } = require('ethers')
const {
  createUnifiedPool,
  createUnifiedPrice,
  createUnifiedOpportunity,
  createSwapEvent,
  isUnifiedPool,
  DEX_TYPES
} = require('../types/dex')
const { getDexConfig } = require('../helpers/dexLoader')
const { quickLiquidityCheck } = require('../helpers/v3Helper')

const MULTICALL_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11'
const MULTICALL_ABI = [
  'function aggregate3(tuple(address target, bool allowFailure, bytes callData)[] calls) payable returns (tuple(bool success, bytes returnData)[] returnData)'
]

class DexManager extends EventEmitter {
  /**
   * @param {Object} options
   * @param {Object} options.provider - Ethers provider
   * @param {Object} options.logger - Logger instance (optional)
   */
  constructor(options = {}) {
    super()
    
    this.provider = options.provider
    this.logger = options.logger || console
    
    // Registry of all DEX adapters by key
    this.adapters = new Map()
    
    // Cache of discovered pools by pair key
    this.poolCache = new Map()
    
    // Active swap subscriptions
    this.subscriptions = new Map()
    
    // Price cache with TTL
    this.priceCache = new Map()
    this.priceCacheTTL = options.priceCacheTTL || 2000 // 2 seconds
    
    // Statistics
    this.stats = {
      poolsDiscovered: 0,
      pricesFetched: 0,
      swapEventsReceived: 0,
      opportunitiesFound: 0
    }
    
    this.initialized = false
  }

  /**
   * Initialize the DexManager with adapters
   * @param {Object} adapters - Map of dexKey -> adapter instances
   */
  async initialize(adapters) {
    this.logger.info?.('[DexManager] Initializing...')
    
    for (const [dexKey, adapter] of Object.entries(adapters)) {
      if (!adapter.initialized) {
        await adapter.initialize()
      }
      this.adapters.set(dexKey, adapter)
      this.logger.info?.(`[DexManager] Registered adapter: ${dexKey} (${adapter.type})`)
    }
    
    this.initialized = true
    this.logger.info?.(`[DexManager] Initialized with ${this.adapters.size} adapters`)
  }

  /**
   * Get all registered DEX keys
   * @returns {string[]}
   */
  getDexKeys() {
    return Array.from(this.adapters.keys())
  }

  /**
   * Get adapter by DEX key
   * @param {string} dexKey
   * @returns {Object|null}
   */
  getAdapter(dexKey) {
    return this.adapters.get(dexKey) || null
  }

  /**
   * Discover all pools for a token pair across all DEXes
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} pairConfig - Optional pair config with optimized fee tiers
   * @returns {Promise<Map<string, UnifiedPool>>} Map of dexKey -> UnifiedPool
   */
  async discoverPools(token0, token1, pairConfig = null) {
    const pairKey = this._getPairKey(token0, token1)
    
    // Check cache first (but only if no pairConfig with custom fee tiers)
    // When pairConfig has optimized fee tiers, we want to re-discover with the new order
    const hasOptimizedTiers = pairConfig?.preferredFeeTiers?.length > 0
    if (!hasOptimizedTiers && this.poolCache.has(pairKey)) {
      return this.poolCache.get(pairKey)
    }
    
    const pools = new Map()
    const discoveryPromises = []
    
    for (const [dexKey, adapter] of this.adapters) {
      discoveryPromises.push(
        this._discoverPoolFromAdapter(dexKey, adapter, token0, token1, pairConfig)
          .then(pool => {
            if (pool) {
              pools.set(dexKey, pool)
            }
          })
          .catch(error => {
            this.logger.warn?.(`[DexManager] Pool discovery failed for ${dexKey}: ${error.message}`)
          })
      )
    }
    
    await Promise.all(discoveryPromises)
    
    // Cache the results
    this.poolCache.set(pairKey, pools)
    this.stats.poolsDiscovered += pools.size
    
    this.logger.info?.(`[DexManager] Discovered ${pools.size} pools for ${token0.symbol}/${token1.symbol}`)
    
    return pools
  }

  /**
   * Discover ALL pools for a token pair across all DEXes and fee tiers
   * Returns multiple pools per DEX for expanded arbitrage search space
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} pairConfig - Optional pair config with optimized fee tiers
   * @returns {Promise<Map<string, UnifiedPool>>} Map of dexKey-fee -> UnifiedPool
   */
  async discoverAllPools(token0, token1, pairConfig = null) {
    const pairKey = this._getPairKey(token0, token1)
    const allPoolsCacheKey = `${pairKey}:all`
    
    // Check cache (bypass if optimized tiers provided)
    const hasOptimizedTiers = pairConfig?.preferredFeeTiers?.length > 0
    if (!hasOptimizedTiers && this.poolCache.has(allPoolsCacheKey)) {
      return this.poolCache.get(allPoolsCacheKey)
    }
    
    const pools = new Map()
    const discoveryPromises = []
    
    for (const [dexKey, adapter] of this.adapters) {
      discoveryPromises.push(
        this._discoverAllPoolsFromAdapter(dexKey, adapter, token0, token1, pairConfig)
          .then(adapterPools => {
            for (const poolData of adapterPools) {
              // Use dexKey-fee as the map key for unique identification
              const poolKey = `${dexKey}-${poolData.fee}`
              pools.set(poolKey, poolData.unifiedPool)
            }
          })
          .catch(error => {
            this.logger.warn?.(`[DexManager] Multi-pool discovery failed for ${dexKey}: ${error.message}`)
          })
      )
    }
    
    await Promise.all(discoveryPromises)
    
    // Cache the results
    this.poolCache.set(allPoolsCacheKey, pools)
    this.stats.poolsDiscovered += pools.size
    
    this.logger.info?.(`[DexManager] Discovered ${pools.size} total pools for ${token0.symbol}/${token1.symbol} (multi-fee)`)
    return pools
  }

  /**
   * Discover ALL pools from a single adapter across all fee tiers
   * @param {string} dexKey - DEX identifier
   * @param {Object} adapter - DEX adapter instance
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} pairConfig - Optional pair config
   * @returns {Promise<Array<{unifiedPool: UnifiedPool, fee: number}>>}
   * @private
   */
  async _discoverAllPoolsFromAdapter(dexKey, adapter, token0, token1, pairConfig = null) {
    const results = []
    
    // Get DEX config for minPoolLiquidity threshold
    const dexConfig = getDexConfig(dexKey)
    const minPoolLiquidity = dexConfig?.minPoolLiquidity || 0 // In token0 terms (e.g., ETH)
    
    // Check if adapter supports getAllPools (multi-fee discovery)
    if (typeof adapter.getAllPools === 'function') {
      try {
        const adapterPools = await adapter.getAllPools(token0, token1, pairConfig)
        
        for (const { pool, fee, address } of adapterPools) {
          // Always try to fetch liquidity for Smart Filtering
          let liquidityBig = 0n
          try {
            const liquidity = await pool.liquidity()
            liquidityBig = BigInt(liquidity.toString())
          } catch (e) {
            // ignore
          }

          // Check minPoolLiquidity threshold if configured
          if (minPoolLiquidity > 0) {
            try {
              // Quick liquidity estimate (similar to quickLiquidityCheck)
              let sqrtPriceX96
              try {
                const slot0 = await pool.slot0()
                sqrtPriceX96 = BigInt(slot0[0].toString())
              } catch {
                const globalState = await pool.globalState()
                sqrtPriceX96 = BigInt(globalState[0].toString())
              }
              
              if (sqrtPriceX96 > 0n) {
                const Q96 = BigInt(2) ** BigInt(96)
                const token0Decimals = BigInt(token0.decimals || 18)
                const scaleFactor = BigInt(10) ** token0Decimals
                // estimatedDepth ≈ liquidity / sqrtPrice / 10^decimals
                const estimatedDepth = Number(liquidityBig * Q96 / sqrtPriceX96) / Number(scaleFactor)
                
                if (estimatedDepth < minPoolLiquidity) {
                  this.logger.debug?.(`[DexManager] Skipping ${adapter.name} pool (${(fee/10000).toFixed(2)}% fee): liquidity ${estimatedDepth.toFixed(4)} < ${minPoolLiquidity} ${token0.symbol || 'tokens'}`)
                  continue // Skip this pool
                }
              }
            } catch (e) {
              // If we can't check liquidity, skip the pool to be safe
              this.logger.debug?.(`[DexManager] Skipping ${adapter.name} pool: unable to check liquidity - ${e.message}`)
              continue
            }
          }
          
          const unifiedPool = createUnifiedPool({
            address: address || pool.target || pool.address,
            dexKey,
            dexName: adapter.name,
            dexType: adapter.type,
            token0,
            token1,
            fee,
            contract: pool,
            adapter,
            metadata: {
              feePercent: (fee / 10000).toFixed(2) + '%'
            }
          })
          
          results.push({ unifiedPool, fee, liquidity: liquidityBig })
        }
      } catch (error) {
        this.logger.debug?.(`[DexManager] getAllPools failed for ${dexKey}: ${error.message}`)
      }
    } else {
      // Fallback to single pool discovery for adapters without getAllPools
      const singlePool = await this._discoverPoolFromAdapter(dexKey, adapter, token0, token1, pairConfig)
      if (singlePool) {
        let liquidityBig = 0n
        if (singlePool.contract) {
          try {
            const liquidity = await singlePool.contract.liquidity()
            liquidityBig = BigInt(liquidity.toString())
          } catch (e) {
            // ignore
          }
        }

        // Also check minPoolLiquidity for single pool discovery
        if (minPoolLiquidity > 0 && singlePool.contract) {
          try {
            let sqrtPriceX96
            try {
              const slot0 = await singlePool.contract.slot0()
              sqrtPriceX96 = BigInt(slot0[0].toString())
            } catch {
              const globalState = await singlePool.contract.globalState()
              sqrtPriceX96 = BigInt(globalState[0].toString())
            }
            
            if (sqrtPriceX96 > 0n) {
              const Q96 = BigInt(2) ** BigInt(96)
              const token0Decimals = BigInt(token0.decimals || 18)
              const scaleFactor = BigInt(10) ** token0Decimals
              const estimatedDepth = Number(liquidityBig * Q96 / sqrtPriceX96) / Number(scaleFactor)
              
              if (estimatedDepth < minPoolLiquidity) {
                this.logger.debug?.(`[DexManager] Skipping ${adapter.name} pool: liquidity ${estimatedDepth.toFixed(4)} < ${minPoolLiquidity} ${token0.symbol || 'tokens'}`)
                return results // Return empty
              }
            }
          } catch (e) {
            this.logger.debug?.(`[DexManager] Skipping ${adapter.name} pool: unable to check liquidity - ${e.message}`)
            return results // Return empty
          }
        }
        results.push({ unifiedPool: singlePool, fee: singlePool.fee, liquidity: liquidityBig })
      }
    }
    
    return results
  }

  /**
   * Discover pool from a single adapter
   * @param {string} dexKey - DEX identifier
   * @param {Object} adapter - DEX adapter instance
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} pairConfig - Optional pair config with preferredFeeTiers
   * @private
   */
  async _discoverPoolFromAdapter(dexKey, adapter, token0, token1, pairConfig = null) {
    try {
      // Pass pairConfig to adapter so it can use optimized fee tier order
      const pool = await adapter.getPool(token0, token1, pairConfig)
      
      if (!pool) {
        return null
      }
      
      // Get fee for this pool
      let fee = 3000 // default
      try {
        fee = await adapter.getFee(pool)
      } catch (e) {
        // Use default fee
      }
      
      // Create unified pool structure
      return createUnifiedPool({
        address: pool.target || pool.address,
        dexKey,
        dexName: adapter.name,
        dexType: adapter.type,
        token0,
        token1,
        fee,
        contract: pool,
        adapter,
        metadata: {
          // Adapter-specific metadata can be added here
        }
      })
    } catch (error) {
      this.logger.debug?.(`[DexManager] No pool found on ${dexKey}: ${error.message}`)
      return null
    }
  }

  /**
   * Get prices from all DEXes for a token pair
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Options (tradeAmount, etc.)
   * @returns {Promise<Map<string, UnifiedPrice>>} Map of dexKey -> UnifiedPrice
   */
  async getPrices(token0, token1, options = {}) {
    const pairKey = this._getPairKey(token0, token1)
    
    // Check cache
    const cacheKey = `${pairKey}:${options.tradeAmount || 'default'}`
    const cached = this.priceCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < this.priceCacheTTL) {
      return cached.prices
    }
    
    // Ensure pools are discovered
    const pools = await this.discoverPools(token0, token1)
    
    if (pools.size === 0) {
      return new Map()
    }
    
    // Use batched fetching (supports Multicall)
    const prices = await this._fetchPricesBatched(pools, token0, token1, options)
    
    // Cache results
    this.priceCache.set(cacheKey, { prices, timestamp: Date.now() })
    this.stats.pricesFetched += prices.size
    
    return prices
  }

  /**
   * Get prices from ALL pools across all DEXes and fee tiers
   * Enables intra-DEX arbitrage detection (same DEX, different fee tiers)
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Options (tradeAmount, pairConfig, etc.)
   * @returns {Promise<Map<string, UnifiedPrice>>} Map of dexKey-fee -> UnifiedPrice
   */
  async getAllPrices(token0, token1, options = {}) {
    const pairKey = this._getPairKey(token0, token1)
    
    // Check cache
    const cacheKey = `${pairKey}:all:${options.tradeAmount || 'default'}`
    const cached = this.priceCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < this.priceCacheTTL) {
      return cached.prices
    }
    
    // Discover ALL pools across all fee tiers
    const pools = await this.discoverAllPools(token0, token1, options.pairConfig)
    
    if (pools.size === 0) {
      return new Map()
    }
    
    // Use batched fetching (supports Multicall)
    const prices = await this._fetchPricesBatched(pools, token0, token1, options)
    
    // Cache results
    this.priceCache.set(cacheKey, { prices, timestamp: Date.now() })
    this.stats.pricesFetched += prices.size
    
    this.logger.debug?.(`[DexManager] Fetched ${prices.size} prices across all fee tiers`)
    
    return prices
  }

  /**
   * Fetch prices efficiently using Multicall where possible
   * @private
   */
  async _fetchPricesBatched(pools, token0, token1, options) {
    const prices = new Map()
    const legacyPromises = []
    
    const multicallPools = []
    const multicallCalls = [] // flat list for contract
    const callMap = [] // map index to { poolKey, method }

    // 1. Prepare batch
    for (const [poolKey, pool] of pools) {
        if (pool.adapter.supportsFeature('multicall')) {
            try {
                const calls = pool.adapter.getMulticallCalls(pool.contract)
                for (const call of calls) {
                    multicallCalls.push({
                        target: call.target,
                        allowFailure: true,
                        callData: call.callData
                    })
                    callMap.push({ poolKey, method: call.method })
                }
                multicallPools.push(poolKey)
            } catch (e) {
                // Fallback if preparation fails
                this.logger.debug?.(`[DexManager] Multicall prep failed for ${poolKey}, fallback to legacy`)
                legacyPromises.push(this._getPriceFromPool(pool, token0, token1, options).then(res => res && prices.set(poolKey, res)).catch(() => {}))
            }
        } else {
            legacyPromises.push(this._getPriceFromPool(pool, token0, token1, options).then(res => res && prices.set(poolKey, res)).catch(() => {}))
        }
    }

    // 2. Execute Multicall
    if (multicallCalls.length > 0) {
        try {
            const multicall = new ethers.Contract(MULTICALL_ADDRESS, MULTICALL_ABI, this.provider)
            const results = await multicall.aggregate3.staticCall(multicallCalls)
            
            // 3. Group results by pool
            const poolResults = new Map() // poolKey -> { method: returnData }
            
            results.forEach((res, idx) => {
                const { poolKey, method } = callMap[idx]
                if (!poolResults.has(poolKey)) poolResults.set(poolKey, {})
                
                if (res.success) {
                    poolResults.get(poolKey)[method] = res.returnData
                }
            })
            
            // 4. Process results per pool
            for (const poolKey of multicallPools) {
                const pool = pools.get(poolKey)
                const methodResults = poolResults.get(poolKey)
                
                if (!methodResults || Object.keys(methodResults).length === 0) {
                     // All calls failed?
                     continue
                }

                try {
                    const priceData = pool.adapter.processMulticallResults(
                        pool.contract, 
                        methodResults, 
                        token0, 
                        token1, 
                        options
                    )
                    
                    if (priceData) {
                        prices.set(poolKey, createUnifiedPrice({
                             dexKey: pool.dexKey,
                             dexName: pool.dexName,
                             dexType: pool.dexType,
                             price: priceData.price,
                             priceReverse: priceData.priceReverse,
                             liquidity: priceData.liquidity,
                             pool,
                             metadata: priceData.metadata
                        }))
                    }
                } catch (e) {
                    // Only log if it's not a liquidity error (common in sparse pools)
                    if (!e.message.includes('Insufficient liquidity')) {
                        this.logger.debug?.(`[DexManager] Multicall process failed for ${poolKey}: ${e.message}`)
                    }
                }
            }
        } catch (e) {
             this.logger.warn?.(`[DexManager] Multicall batch failed: ${e.message}, falling back to individual calls`)
             // Fallback: push all multicallPools to legacyPromises
             for (const poolKey of multicallPools) {
                 const pool = pools.get(poolKey)
                 legacyPromises.push(this._getPriceFromPool(pool, token0, token1, options).then(res => res && prices.set(poolKey, res)).catch(() => {}))
             }
        }
    }

    // 5. Await legacy
    await Promise.all(legacyPromises)
    
    return prices
  }

  /**
   * Get price from a single pool
   * @private
   */
  async _getPriceFromPool(pool, token0, token1, options) {
    try {
      const priceResult = await pool.adapter.getPrice(pool.contract, token0, token1, options)
      
      if (!priceResult || !priceResult.price) {
        return null
      }
      
      return createUnifiedPrice({
        dexKey: pool.dexKey,
        dexName: pool.dexName,
        dexType: pool.dexType,
        price: priceResult.price,
        priceReverse: priceResult.priceReverse,
        liquidity: priceResult.liquidity || '0',
        pool,
        metadata: priceResult.metadata || {}
      })
    } catch (error) {
      throw error
    }
  }

  /**
   * Subscribe to swap events on all pools for a token pair
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Function} callback - Callback function(SwapEvent)
   * @param {Object} pairConfig - Optional pair config to filter fee tiers
   * @returns {Promise<number>} Number of pools subscribed to
   */
  async subscribeToSwaps(token0, token1, callback, pairConfig = null) {
    // Use discoverAllPools to ensure we subscribe to ALL fee tiers (enabling Intra-DEX arb)
    // Pass pairConfig to filter tiers if specified
    const pools = await this.discoverAllPools(token0, token1, pairConfig)
    const pairKey = this._getPairKey(token0, token1)
    
    // Unsubscribe from existing subscriptions for this pair
    this.unsubscribeFromSwaps(token0, token1)
    
    const subscriptions = []
    
    for (const [dexKey, pool] of pools) {
      try {
        const wrappedCallback = (eventData) => {
          this.stats.swapEventsReceived++
          
          const swapEvent = createSwapEvent({
            dexKey: pool.dexKey,
            dexName: pool.dexName,
            dexType: pool.dexType,
            pool,
            args: eventData
          })
          
          // Emit on DexManager for centralized handling
          this.emit('swap', swapEvent)
          
          // Call the provided callback
          callback(swapEvent)
        }
        
        pool.adapter.subscribeToSwaps(pool.contract, wrappedCallback)
        subscriptions.push({ dexKey, pool })
        
        this.logger.info?.(`[DexManager] Subscribed to swaps on ${pool.dexName}`)
      } catch (error) {
        this.logger.warn?.(`[DexManager] Failed to subscribe to ${dexKey}: ${error.message}`)
      }
    }
    
    this.subscriptions.set(pairKey, subscriptions)
    
    return subscriptions.length
  }

  /**
   * Unsubscribe from swap events for a token pair
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   */
  unsubscribeFromSwaps(token0, token1) {
    const pairKey = this._getPairKey(token0, token1)
    const subscriptions = this.subscriptions.get(pairKey)
    
    if (!subscriptions) {
      return
    }
    
    for (const { dexKey, pool } of subscriptions) {
      try {
        pool.adapter.unsubscribeFromSwaps(pool.contract)
      } catch (error) {
        this.logger.debug?.(`[DexManager] Failed to unsubscribe from ${dexKey}: ${error.message}`)
      }
    }
    
    this.subscriptions.delete(pairKey)
  }

  /**
   * Find arbitrage opportunity between pools
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Options (minSpread, tradeAmount)
   * @returns {Promise<UnifiedOpportunity|null>}
   */
  async findArbitrageOpportunity(token0, token1, options = {}) {
    const minSpread = options.minSpread || 0.1 // 0.1% minimum
    const maxReasonableSpread = options.maxReasonableSpread || 50 // 50% max - anything higher is likely a bug
    
    const prices = await this.getPrices(token0, token1, options)
    
    if (prices.size < 2) {
      return null
    }
    
    // Debug: Log all prices for comparison
    this.logger.info?.(`[DexManager] Price comparison for ${token0.symbol}/${token1.symbol}:`)
    for (const [dexKey, price] of prices) {
      this.logger.info?.(`  ${dexKey} (${price.dexType}): ${price.price}`)
    }
    
    // Filter out obviously wrong prices using median-based outlier detection
    const priceEntries = Array.from(prices.entries())
    const priceValues = priceEntries.map(([, p]) => parseFloat(p.price)).filter(p => p > 0 && isFinite(p))
    
    if (priceValues.length < 2) {
      return null
    }
    
    // Calculate median price
    const sortedPrices = [...priceValues].sort((a, b) => a - b)
    const medianPrice = sortedPrices.length % 2 === 0
      ? (sortedPrices[sortedPrices.length / 2 - 1] + sortedPrices[sortedPrices.length / 2]) / 2
      : sortedPrices[Math.floor(sortedPrices.length / 2)]
    
    // Filter prices that are within 3x of median (reasonable range for arbitrage)
    const validPrices = new Map()
    for (const [dexKey, price] of prices) {
      const priceNum = parseFloat(price.price)
      const ratio = priceNum / medianPrice
      
      if (ratio >= 0.33 && ratio <= 3.0) {
        validPrices.set(dexKey, price)
      } else {
        this.logger.warn?.(`[DexManager] ⚠️ Filtering outlier price from ${dexKey}: ${priceNum} (median: ${medianPrice.toFixed(6)}, ratio: ${ratio.toFixed(2)}x)`)
      }
    }
    
    if (validPrices.size < 2) {
      this.logger.warn?.(`[DexManager] Not enough valid prices after filtering outliers`)
      return null
    }
    
    // Fee-aware opportunity selection:
    // Instead of always choosing absolute min/max price (which can over-select high-fee venues like V2),
    // evaluate all buy/sell combinations and maximize net spread after fees.
    let bestBuy = null
    let bestSell = null
    let bestSpread = -Infinity
    let bestNetSpread = -Infinity
    
    const validEntries = Array.from(validPrices.values())
    for (let i = 0; i < validEntries.length; i++) {
      const buy = validEntries[i]
      const buyPriceNum = parseFloat(buy.price)
      if (!isFinite(buyPriceNum) || buyPriceNum <= 0) continue
      
      for (let j = 0; j < validEntries.length; j++) {
        if (i === j) continue
        const sell = validEntries[j]
        
        // Must be different pools; same pool = no arbitrage
        if (buy.pool.address === sell.pool.address) continue
        
        const sellPriceNum = parseFloat(sell.price)
        if (!isFinite(sellPriceNum) || sellPriceNum <= 0) continue
        
        const spread = ((sellPriceNum - buyPriceNum) / buyPriceNum) * 100
        
        // Sanity check: reject unreasonably high spreads (likely price calculation bugs)
        if (spread > maxReasonableSpread) continue
        if (spread < minSpread) continue
        
        // ⚠️ IMPORTANT: Uniswap V3 fees are in MILLIONTHS, not basis points!
        //    500 = 0.05%, 3000 = 0.30%, 10000 = 1.00%
        //    Divide by 10000 to get percent. Using /100 would be 100x too high!
        const buyFeePct = (buy.pool.fee || 0) / 10000
        const sellFeePct = (sell.pool.fee || 0) / 10000
        const netSpread = spread - buyFeePct - sellFeePct
        
        // Early filter: skip if fees wipe out the spread
        if (netSpread < minSpread) continue

        // Early liquidity validation on both legs to avoid picking dry pools
        const buyLiq = await quickLiquidityCheck(buy.pool, token0, minPoolDepth)
        if (!buyLiq.sufficient && !buyLiq.skipped) {
          this.logger.debug?.(`[DexManager] Liquidity fail (buy ${buy.dexName}): ${buyLiq.reason}`)
          continue
        }
        const sellLiq = await quickLiquidityCheck(sell.pool, token0, minPoolDepth)
        if (!sellLiq.sufficient && !sellLiq.skipped) {
          this.logger.debug?.(`[DexManager] Liquidity fail (sell ${sell.dexName}): ${sellLiq.reason}`)
          continue
        }
        
        if (netSpread > bestNetSpread) {
          bestNetSpread = netSpread
          bestSpread = spread
          bestBuy = buy
          bestSell = sell
        }
      }
    }
    
    if (!bestBuy || !bestSell) {
      return null
    }
    
    // If fees wipe out the entire spread, treat as no opportunity.
    if (bestNetSpread <= 0) {
      return null
    }
    
    this.stats.opportunitiesFound++
    
    return createUnifiedOpportunity({
      buyPool: bestBuy.pool,
      sellPool: bestSell.pool,
      buyPrice: bestBuy.price,
      sellPrice: bestSell.price
    })
  }

  /**
   * Find arbitrage opportunity across ALL pools (including same-DEX different fee tiers)
   * This enables intra-DEX arbitrage (e.g., Uniswap 0.05% vs Uniswap 0.3%)
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Options (minSpread, tradeAmount, pairConfig)
   * @returns {Promise<UnifiedOpportunity|null>}
   */
  async findAllArbitrageOpportunities(token0, token1, options = {}) {
    const minSpread = options.minSpread || 0.1
    const maxReasonableSpread = options.maxReasonableSpread || 50
    const enableIntraDex = options.enableIntraDexArbitrage !== undefined 
      ? options.enableIntraDexArbitrage 
      : true // Default to true for backward compatibility
    const minPoolDepth = options.minPoolDepth || options.pairConfig?.minPoolDepth || 0.01
    // Liquidity ratio thresholds - reject if one pool has much less liquidity than the other
    // This prevents high price impact from imbalanced pools
    const isIntraDexDefault = false // Will be checked per-pair in the loop
    const defaultCrossRatio = 0.05  // 5% minimum for cross-DEX (different DEXes)
    const defaultIntraRatio = 0.10  // 10% minimum for intra-DEX (same DEX, different fee tiers)
    const minLiquidityRatio = options.pairConfig?.minLiquidityRatio || null // Allow pair-specific override
    
    // Get prices from ALL pools across all fee tiers
    const prices = await this.getAllPrices(token0, token1, options)
    
    if (prices.size < 2) {
      return null
    }
    
    // Debug: Log all prices for comparison
    this.logger.info?.(`[DexManager] Multi-fee price comparison for ${token0.symbol}/${token1.symbol}:`)
    for (const [poolKey, price] of prices) {
      const feePercent = price.pool.fee ? (price.pool.fee / 10000).toFixed(2) + '%' : 'N/A'
      this.logger.info?.(`  ${poolKey} (${feePercent}): ${price.price}`)
    }
    
    // Filter out obviously wrong prices using median-based outlier detection
    const priceEntries = Array.from(prices.entries())
    const priceValues = priceEntries.map(([, p]) => parseFloat(p.price)).filter(p => p > 0 && isFinite(p))
    
    if (priceValues.length < 2) {
      return null
    }
    
    // Calculate median price
    const sortedPrices = [...priceValues].sort((a, b) => a - b)
    const medianPrice = sortedPrices.length % 2 === 0
      ? (sortedPrices[sortedPrices.length / 2 - 1] + sortedPrices[sortedPrices.length / 2]) / 2
      : sortedPrices[Math.floor(sortedPrices.length / 2)]
    
    // Filter prices within reasonable range
    const validPrices = new Map()
    for (const [poolKey, price] of prices) {
      const priceNum = parseFloat(price.price)
      const ratio = priceNum / medianPrice
      
      if (ratio >= 0.33 && ratio <= 3.0) {
        validPrices.set(poolKey, price)
      } else {
        this.logger.warn?.(`[DexManager] ⚠️ Filtering outlier: ${poolKey} @ ${priceNum}`)
      }
    }
    
    if (validPrices.size < 2) {
      return null
    }
    
    // Fee-aware selection across ALL pools (including same DEX different fee tiers)
    let bestBuy = null
    let bestSell = null
    let bestSpread = -Infinity
    let bestNetSpread = -Infinity
    
    const validEntries = Array.from(validPrices.values())
    for (let i = 0; i < validEntries.length; i++) {
      const buy = validEntries[i]
      const buyPriceNum = parseFloat(buy.price)
      if (!isFinite(buyPriceNum) || buyPriceNum <= 0) continue
      
      for (let j = 0; j < validEntries.length; j++) {
        if (i === j) continue
        const sell = validEntries[j]
        
        if (buy.pool.address === sell.pool.address) continue
        
        // Skip intra-DEX opportunities if disabled (same DEX, different fee tiers)
        if (!enableIntraDex && buy.dexName === sell.dexName) continue
        
        const sellPriceNum = parseFloat(sell.price)
        if (!isFinite(sellPriceNum) || sellPriceNum <= 0) continue
        
        const spread = ((sellPriceNum - buyPriceNum) / buyPriceNum) * 100
        if (spread > maxReasonableSpread) continue
        if (spread < minSpread) continue
        
        // ⚠️ IMPORTANT: Uniswap V3 fees are in MILLIONTHS, not basis points!
        //    500 = 0.05%, 3000 = 0.30%, 10000 = 1.00%
        //    Divide by 10000 to get percent. Using /100 would be 100x too high!
        const buyFeePct = (buy.pool.fee || 0) / 10000
        const sellFeePct = (sell.pool.fee || 0) / 10000
        const netSpread = spread - buyFeePct - sellFeePct
        
        // Early filter: skip if fees wipe out the spread
        if (netSpread < minSpread) continue

        // Early liquidity validation on both legs before selecting this candidate
        // Only check when this candidate beats current best net spread to keep RPC overhead low
        if (netSpread <= bestNetSpread) continue
        const [buyLiq, sellLiq] = await Promise.all([
          quickLiquidityCheck(buy.pool, token0, minPoolDepth),
          quickLiquidityCheck(sell.pool, token0, minPoolDepth)
        ])
        const buyOk = buyLiq.sufficient || buyLiq.skipped
        const sellOk = sellLiq.sufficient || sellLiq.skipped
        if (!buyOk) {
          this.logger.debug?.(`[DexManager] Skipping candidate (buy liq): ${buy.pool.dexName} ${buy.pool.fee / 10000}% - ${buyLiq.reason || 'insufficient liquidity'}`)
          continue
        }
        if (!sellOk) {
          this.logger.debug?.(`[DexManager] Skipping candidate (sell liq): ${sell.pool.dexName} ${sell.pool.fee / 10000}% - ${sellLiq.reason || 'insufficient liquidity'}`)
          continue
        }
        
        // Early liquidity RATIO check - reject imbalanced pools that would cause high price impact
        // Only check if both pools returned valid depth estimates (not skipped)
        if (!buyLiq.skipped && !sellLiq.skipped && buyLiq.estimatedDepth > 0 && sellLiq.estimatedDepth > 0) {
          const buyDepth = buyLiq.estimatedDepth
          const sellDepth = sellLiq.estimatedDepth
          const liquidityRatio = Math.min(buyDepth, sellDepth) / Math.max(buyDepth, sellDepth)
          
          // Use stricter threshold for intra-DEX (same DEX, different fee tiers)
          const isIntraDex = buy.dexName === sell.dexName
          const ratioThreshold = minLiquidityRatio || (isIntraDex ? defaultIntraRatio : defaultCrossRatio)
          
          if (liquidityRatio < ratioThreshold) {
            const lowerPool = buyDepth < sellDepth ? buy.dexName : sell.dexName
            const higherPool = buyDepth >= sellDepth ? buy.dexName : sell.dexName
            this.logger.debug?.(`[DexManager] Skipping candidate (liq ratio): ${lowerPool} (${buyDepth < sellDepth ? buyDepth.toFixed(4) : sellDepth.toFixed(4)}) vs ${higherPool} (${buyDepth >= sellDepth ? buyDepth.toFixed(4) : sellDepth.toFixed(4)}) = ${(liquidityRatio * 100).toFixed(1)}% < ${(ratioThreshold * 100).toFixed(0)}%`)
            continue
          }
        }
        
        if (netSpread > bestNetSpread) {
          bestNetSpread = netSpread
          bestSpread = spread
          bestBuy = buy
          bestSell = sell
          // Cache liquidity data so callers can skip redundant RPC checks
          bestBuy._liqCheck = buyLiq
          bestSell._liqCheck = sellLiq
        }
      }
    }
    
    if (!bestBuy || !bestSell) {
      return null
    }
    if (bestNetSpread <= 0) {
      return null
    }
    
    // Log if this is an intra-DEX opportunity
    if (bestBuy.dexName === bestSell.dexName) {
      const buyFee = (bestBuy.pool.fee / 10000).toFixed(2)
      const sellFee = (bestSell.pool.fee / 10000).toFixed(2)
      this.logger.info?.(`[DexManager] 🎯 Intra-DEX opportunity: ${bestBuy.dexName} ${buyFee}% → ${sellFee}% (${bestSpread.toFixed(3)}%)`)
    }
    
    this.stats.opportunitiesFound++
    
    const opp = createUnifiedOpportunity({
      buyPool: bestBuy.pool,
      sellPool: bestSell.pool,
      buyPrice: bestBuy.price,
      sellPrice: bestSell.price
    })
    // Attach pre-computed liquidity checks to avoid duplicate RPC calls downstream
    opp.buyLiqCheck = bestBuy._liqCheck || null
    opp.sellLiqCheck = bestSell._liqCheck || null
    return opp
  }

  /**
   * Get a quote for a swap
   * @param {UnifiedPool} pool - Pool to get quote from
   * @param {Object} tokenIn - Input token
   * @param {Object} tokenOut - Output token
   * @param {bigint} amountIn - Input amount
   * @returns {Promise<UnifiedQuote>}
   */
  async getQuote(pool, tokenIn, tokenOut, amountIn) {
    if (!isUnifiedPool(pool)) {
      throw new Error('Invalid pool: must be a UnifiedPool')
    }
    
    const quote = await pool.adapter.getQuote(tokenIn, tokenOut, amountIn, { pool: pool.contract })
    
    return {
      dexKey: pool.dexKey,
      dexName: pool.dexName,
      amountIn,
      amountOut: quote.amountOut,
      priceImpact: quote.priceImpact || 0,
      pool,
      route: quote.route
    }
  }

  /**
   * Get router for executing swaps on a pool
   * @param {UnifiedPool} pool
   * @returns {Object} Router contract
   */
  getRouter(pool) {
    if (!isUnifiedPool(pool)) {
      throw new Error('Invalid pool: must be a UnifiedPool')
    }
    
    return pool.adapter.getRouter()
  }

  /**
   * Clear all caches
   */
  clearCache() {
    this.poolCache.clear()
    this.priceCache.clear()
  }

  /**
   * Get statistics
   * @returns {Object}
   */
  getStats() {
    return {
      ...this.stats,
      adaptersRegistered: this.adapters.size,
      poolsCached: this.poolCache.size,
      activeSubscriptions: this.subscriptions.size
    }
  }

  /**
   * Generate pair key for caching
   * @private
   */
  _getPairKey(token0, token1) {
    const addr0 = (token0.address || token0.contract?.target || '').toLowerCase()
    const addr1 = (token1.address || token1.contract?.target || '').toLowerCase()
    return addr0 < addr1 ? `${addr0}:${addr1}` : `${addr1}:${addr0}`
  }
}

module.exports = DexManager
