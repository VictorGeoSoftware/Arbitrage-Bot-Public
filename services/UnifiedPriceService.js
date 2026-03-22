/**
 * UnifiedPriceService
 * 
 * A unified service for fetching prices from multiple DEX types
 * using the adapter pattern. Works with any DEX adapter that
 * implements the BaseDexAdapter interface.
 * 
 * Features:
 * - Parallel price fetching from all registered adapters
 * - Pre-flight liquidity checks
 * - Price caching with TTL
 * - Arbitrage opportunity detection across different DEX types
 */

const Big = require('big.js')

class UnifiedPriceService {
  constructor(config = {}) {
    this.adapters = new Map()
    this.poolCache = new Map()
    this.priceCache = new Map()
    this.cacheTTL = config.cacheTTL || 2000
    this.preFlightEnabled = config.preFlightEnabled !== false
    
    // Stats
    this.stats = {
      pricesFetched: 0,
      cacheHits: 0,
      cacheMisses: 0,
      preFlightSkips: 0
    }
  }

  /**
   * Register a DEX adapter
   * @param {string} dexKey - Unique key for the DEX
   * @param {BaseDexAdapter} adapter - Initialized adapter instance
   */
  registerAdapter(dexKey, adapter) {
    if (!adapter.initialized) {
      throw new Error(`Adapter ${adapter.name} is not initialized`)
    }
    
    this.adapters.set(dexKey, adapter)
    console.log(`📊 [UnifiedPrice] Registered adapter: ${adapter.name} (${adapter.type})`)
  }

  /**
   * Check if an adapter is registered
   * @param {string} dexKey - DEX key
   * @returns {boolean}
   */
  hasAdapter(dexKey) {
    return this.adapters.has(dexKey)
  }

  /**
   * Get prices from all registered DEXes
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Additional options
   * @returns {Promise<Object>} Prices by DEX key
   */
  async getPricesFromAllDexes(token0, token1, options = {}) {
    const prices = {}
    const pairKey = this._getPairKey(token0, token1)
    
    // Create promises for parallel execution
    const pricePromises = Array.from(this.adapters.entries()).map(
      async ([dexKey, adapter]) => {
        try {
          // Check cache first
          const cacheKey = `${dexKey}-${pairKey}`
          const cached = this._getCachedPrice(cacheKey)
          
          if (cached) {
            this.stats.cacheHits++
            return { dexKey, result: cached, cached: true }
          }
          
          this.stats.cacheMisses++
          
          // Get pool
          const pool = await this._getPool(adapter, dexKey, token0, token1)
          if (!pool) {
            return { dexKey, result: null, error: 'Pool not found' }
          }
          
          // Pre-flight liquidity check
          if (this.preFlightEnabled) {
            const liquidityCheck = await adapter.checkLiquidity(
              pool, 
              options.tradeAmount || BigInt('1000000000000000000'),
              token0,
              token1,
              options
            )
            
            if (!liquidityCheck.sufficient) {
              this.stats.preFlightSkips++
              return { dexKey, result: null, error: liquidityCheck.reason, skipped: true }
            }
          }
          
          // Get price
          const priceResult = await adapter.getPrice(pool, token0, token1, options)
          
          // Add adapter info
          const enrichedResult = {
            ...priceResult,
            adapterType: adapter.type,
            dexName: adapter.name
          }
          
          // Cache the result
          this._setCachedPrice(cacheKey, enrichedResult)
          this.stats.pricesFetched++
          
          return { dexKey, result: enrichedResult }
        } catch (error) {
          return { dexKey, result: null, error: error.message }
        }
      }
    )
    
    // Execute all in parallel
    const results = await Promise.all(pricePromises)
    
    // Collect successful results
    for (const { dexKey, result, error, skipped } of results) {
      if (result) {
        prices[dexKey] = result
      } else if (error && !skipped) {
        console.log(`❌ [UnifiedPrice] ${dexKey}: ${error}`)
      }
    }
    
    return prices
  }

  /**
   * Find arbitrage opportunity between DEXes
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Additional options
   * @returns {Promise<Object|null>} Opportunity or null
   */
  async findArbitrageOpportunity(token0, token1, options = {}) {
    const prices = await this.getPricesFromAllDexes(token0, token1, options)
    const dexKeys = Object.keys(prices)
    
    if (dexKeys.length < 2) {
      return null
    }
    
    let minDex = dexKeys[0]
    let maxDex = dexKeys[0]
    let minPrice = Big(prices[minDex].price)
    let maxPrice = Big(prices[maxDex].price)
    
    for (const dexKey of dexKeys) {
      const price = Big(prices[dexKey].price)
      
      if (price.lt(minPrice)) {
        minPrice = price
        minDex = dexKey
      }
      if (price.gt(maxPrice)) {
        maxPrice = price
        maxDex = dexKey
      }
    }
    
    if (minDex === maxDex) {
      return null
    }
    
    const priceDiff = maxPrice.minus(minPrice)
    const priceDiffPercent = priceDiff.div(minPrice).times(100)
    
    return {
      buyDex: minDex,
      sellDex: maxDex,
      buyPrice: minPrice.toString(),
      sellPrice: maxPrice.toString(),
      priceDifference: parseFloat(priceDiffPercent.toFixed(4)),
      buyDexType: prices[minDex].adapterType,
      sellDexType: prices[maxDex].adapterType,
      buyDexName: prices[minDex].dexName,
      sellDexName: prices[maxDex].dexName
    }
  }

  /**
   * Get quotes from all DEXes
   * @param {Object} tokenIn - Input token
   * @param {Object} tokenOut - Output token
   * @param {BigInt} amountIn - Input amount
   * @returns {Promise<Object>} Quotes by DEX key
   */
  async getQuotes(tokenIn, tokenOut, amountIn) {
    const quotes = {}
    
    const quotePromises = Array.from(this.adapters.entries()).map(
      async ([dexKey, adapter]) => {
        try {
          const quote = await adapter.getQuote(tokenIn, tokenOut, amountIn)
          return { dexKey, quote }
        } catch (error) {
          return { dexKey, quote: null, error: error.message }
        }
      }
    )
    
    const results = await Promise.all(quotePromises)
    
    for (const { dexKey, quote } of results) {
      if (quote) {
        quotes[dexKey] = quote
      }
    }
    
    return quotes
  }

  /**
   * Get service statistics
   * @returns {Object}
   */
  getStats() {
    return {
      adaptersRegistered: this.adapters.size,
      cacheSize: this.priceCache.size,
      poolsCached: this.poolCache.size,
      ...this.stats
    }
  }

  /**
   * Clear all caches
   */
  clearCache() {
    this.priceCache.clear()
    this.poolCache.clear()
    console.log('🧹 [UnifiedPrice] Caches cleared')
  }

  /**
   * Get registered adapter names
   * @returns {string[]}
   */
  getAdapterNames() {
    return Array.from(this.adapters.keys())
  }

  // Private methods

  async _getPool(adapter, dexKey, token0, token1) {
    const cacheKey = `pool-${dexKey}-${this._getPairKey(token0, token1)}`
    
    if (this.poolCache.has(cacheKey)) {
      return this.poolCache.get(cacheKey)
    }
    
    const pool = await adapter.getPool(token0, token1)
    
    if (pool) {
      this.poolCache.set(cacheKey, pool)
    }
    
    return pool
  }

  _getPairKey(token0, token1) {
    const addresses = [token0.address.toLowerCase(), token1.address.toLowerCase()].sort()
    return `${addresses[0]}-${addresses[1]}`
  }

  _getCachedPrice(key) {
    const cached = this.priceCache.get(key)
    
    if (cached && Date.now() - cached.timestamp < this.cacheTTL) {
      return cached.data
    }
    
    if (cached) {
      this.priceCache.delete(key)
    }
    
    return null
  }

  _setCachedPrice(key, data) {
    this.priceCache.set(key, {
      data,
      timestamp: Date.now()
    })
  }
}

module.exports = UnifiedPriceService
