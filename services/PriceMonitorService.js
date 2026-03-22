const Big = require('big.js')
const { calculateV3Price, trackPairLiquidityError, getAdaptiveMultiplier } = require('../helpers/v3Helper')

// Analytics integration (lazy loaded)
let analyticsIntegration = null
const getAnalytics = () => {
  if (!analyticsIntegration) {
    try {
      analyticsIntegration = require('./AnalyticsIntegration')
    } catch (e) {
      // Analytics not available
    }
  }
  return analyticsIntegration
}

/**
 * PriceMonitorService - Centralized price monitoring and calculation
 * 
 * Responsibilities:
 * - Fetch prices from multiple DEXes in parallel
 * - Cache prices with TTL
 * - Find arbitrage opportunities (min/max spread)
 * - Calculate price differences
 * 
 * Benefits:
 * - Parallel execution (faster)
 * - Centralized caching
 * - Reusable price logic
 * - Performance optimization
 */
class PriceMonitorService {
  /**
   * @param {Object} config - Configuration object
   * @param {Object} [options] - Additional options
   * @param {boolean} [options.logPrices=true] - Whether to log prices to analytics
   */
  constructor(config, options = {}) {
    this.config = config
    this.priceCache = new Map()
    this.liquidityCache = new Map()
    this.cacheTTL = 2000 // 2 seconds default TTL
    this.liquidityCacheTTL = 5000 // 5 seconds for liquidity cache
    this.preFlightEnabled = config.PROJECT_SETTINGS?.PRE_FLIGHT_LIQUIDITY_CHECK !== false
    this.minLiquidityThreshold = Big(config.PROJECT_SETTINGS?.LIQUIDITY_THRESHOLD || 100000000000)
    
    // Analytics options
    this.logPrices = options.logPrices !== false
    
    // Stats
    this.preFlightSkips = 0
    this.preFlightPasses = 0
  }
  
  /**
   * Pre-flight liquidity check for a pool
   * Checks if pool has sufficient liquidity before attempting price calculation
   * 
   * @param {Object} pool - Pool contract
   * @param {string} dexName - DEX name
   * @param {string} pairName - Pair name for tracking
   * @returns {Promise<Object>} { sufficient, liquidity, reason }
   */
  async preFlightLiquidityCheck(pool, dexName, pairName = null) {
    if (!this.preFlightEnabled) {
      return { sufficient: true, reason: 'Pre-flight disabled' }
    }
    
    const poolAddress = pool.target || pool.address
    const cacheKey = `liquidity-${poolAddress}`
    
    // Check cache first
    const cached = this.liquidityCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < this.liquidityCacheTTL) {
      return cached.result
    }
    
    try {
      const liquidity = await pool.liquidity()
      const liquidityBig = Big(liquidity.toString())
      
      const sufficient = liquidityBig.gte(this.minLiquidityThreshold)
      
      const result = {
        sufficient,
        liquidity: liquidity.toString(),
        liquidityFormatted: liquidityBig.toFixed(0),
        threshold: this.minLiquidityThreshold.toFixed(0),
        reason: sufficient ? 'Liquidity OK' : 'Below minimum threshold'
      }
      
      // Cache the result
      this.liquidityCache.set(cacheKey, {
        result,
        timestamp: Date.now()
      })
      
      if (!sufficient) {
        this.preFlightSkips++
        // Track for adaptive multiplier
        if (pairName) {
          trackPairLiquidityError(pairName, 'pre_flight_fail')
        }
      } else {
        this.preFlightPasses++
      }
      
      return result
    } catch (error) {
      // If we can't check, allow the attempt
      return { sufficient: true, reason: `Check failed: ${error.message}` }
    }
  }
  
  /**
   * Get prices from all DEXes in parallel with pre-flight checks
   * 
   * @param {Object} pools - Pool contracts by DEX name
   * @param {Object} dexes - DEX configurations
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} pairConfig - Pair configuration
   * @param {BigInt|null} estimatedFlashLoanAmount - Estimated flash loan for dynamic threshold
   * @param {string|null} pairName - Pair name for tracking
   * @returns {Promise<Object>} Prices by DEX name
   */
  async getPricesParallel(pools, dexes, token0, token1, pairConfig = null, estimatedFlashLoanAmount = null, pairName = null) {
    console.log(`📊 Fetching prices in parallel for ${token0.symbol}/${token1.symbol}...`)
    
    const prices = {}
    const tradeAmount = estimatedFlashLoanAmount ? estimatedFlashLoanAmount.toString() : null
    
    // Create array of price check promises for parallel execution
    const pricePromises = Object.entries(dexes).map(async ([dexName, dexConfig]) => {
      if (!pools[dexName]) {
        console.log(`❌ ${dexConfig.name}: Pool not found`)
        return { dexName, price: null, error: 'Pool not found' }
      }
      
      try {
        // Pre-flight liquidity check
        if (this.preFlightEnabled) {
          const preFlightResult = await this.preFlightLiquidityCheck(pools[dexName], dexName, pairName)
          if (!preFlightResult.sufficient) {
            console.log(`⏭️  ${dexConfig.name}: Skipped (${preFlightResult.reason})`)
            return { dexName, price: null, error: preFlightResult.reason, skipped: true }
          }
        }
        
        // Check cache first
        const cacheKey = this._getCacheKey(dexName, token0, token1, tradeAmount)
        const cached = this._getCachedPrice(cacheKey)
        
        if (cached) {
          console.log(`📦 ${dexConfig.name}: Using cached price`)
          return { dexName, price: cached, error: null }
        }
        
        // Fetch price
        const price = await calculateV3Price(pools[dexName], token0, token1, pairConfig, tradeAmount)
        
        // Cache it
        this._setCachedPrice(cacheKey, price, this.cacheTTL)
        
        console.log(`✅ ${dexConfig.name}: ${price} ${token0.symbol}/${token1.symbol}`)
        return { dexName, price, error: null }
      } catch (error) {
        // Track liquidity errors for adaptive multiplier
        if (error.message.includes('liquidity') && pairName) {
          trackPairLiquidityError(pairName, 'insufficient_liquidity')
        }
        console.log(`❌ ${dexConfig.name}: ${error.message}`)
        return { dexName, price: null, error: error.message }
      }
    })
    
    // Execute all price checks in parallel
    const results = await Promise.all(pricePromises)
    
    // Populate prices object with successful results
    let skippedCount = 0
    const pairLabel = pairName || `${token0.symbol}/${token1.symbol}`
    
    for (const result of results) {
      if (result.price !== null) {
        prices[result.dexName] = Big(result.price)
        
        // Log price snapshot to analytics (buffered for performance)
        if (this.logPrices) {
          const analytics = getAnalytics()
          if (analytics) {
            analytics.logPriceSnapshot({
              pair: pairLabel,
              dex: result.dexName,
              price: result.price.toString(),
              feeBps: dexes[result.dexName]?.fee,
              fromCache: result.fromCache || false,
              preFlightPassed: !result.skipped
            })
          }
        }
      }
      if (result.skipped) {
        skippedCount++
      }
    }
    
    const fetchedCount = Object.keys(prices).length
    if (skippedCount > 0) {
      console.log(`📊 Fetched ${fetchedCount} prices, skipped ${skippedCount} (pre-flight)\n`)
    } else {
      console.log(`📊 Successfully fetched ${fetchedCount} prices\n`)
    }
    
    return prices
  }
  
  /**
   * Get price from a single DEX
   * 
   * @param {Object} pool - Pool contract
   * @param {string} dexName - DEX name
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} pairConfig - Pair configuration
   * @param {BigInt|null} estimatedFlashLoanAmount - Estimated flash loan
   * @returns {Promise<string|null>} Price or null if error
   */
  async getPrice(pool, dexName, token0, token1, pairConfig = null, estimatedFlashLoanAmount = null) {
    const tradeAmount = estimatedFlashLoanAmount ? estimatedFlashLoanAmount.toString() : null
    
    try {
      // Check cache first
      const cacheKey = this._getCacheKey(dexName, token0, token1, tradeAmount)
      const cached = this._getCachedPrice(cacheKey)
      
      if (cached) {
        return cached
      }
      
      // Fetch price
      const price = await calculateV3Price(pool, token0, token1, pairConfig, tradeAmount)
      
      // Cache it
      this._setCachedPrice(cacheKey, price, this.cacheTTL)
      
      return price
    } catch (error) {
      console.error(`❌ Error fetching price from ${dexName}: ${error.message}`)
      return null
    }
  }
  
  /**
   * Find arbitrage opportunity from prices
   * Returns the DEXes with min and max prices
   * 
   * @param {Object} prices - Prices by DEX name (Big.js objects)
   * @returns {Object|null} Opportunity or null
   */
  findArbitrageOpportunity(prices) {
    const dexes = Object.keys(prices)
    
    if (dexes.length < 2) {
      return null
    }
    
    let minDex = dexes[0]
    let maxDex = dexes[0]
    let minPrice = prices[minDex]
    let maxPrice = prices[maxDex]
    
    for (const dex of dexes) {
      if (prices[dex].lt(minPrice)) {
        minPrice = prices[dex]
        minDex = dex
      }
      if (prices[dex].gt(maxPrice)) {
        maxPrice = prices[dex]
        maxDex = dex
      }
    }
    
    // Ensure we have different DEXes
    if (minDex === maxDex) {
      return null
    }
    
    return {
      buyDex: minDex,
      sellDex: maxDex,
      buyPrice: minPrice,
      sellPrice: maxPrice,
      priceDifference: this.calculatePriceDifference(minPrice, maxPrice)
    }
  }
  
  /**
   * Calculate price difference percentage
   * 
   * @param {Big} minPrice - Lower price
   * @param {Big} maxPrice - Higher price
   * @returns {number} Price difference as percentage
   */
  calculatePriceDifference(minPrice, maxPrice) {
    const diff = maxPrice.minus(minPrice)
    const percentage = diff.div(minPrice).times(100)
    return parseFloat(percentage.toFixed(4))
  }
  
  /**
   * Get cached price (private)
   * 
   * @param {string} key - Cache key
   * @returns {string|null} Cached price or null
   */
  _getCachedPrice(key) {
    const cached = this.priceCache.get(key)
    
    if (cached && Date.now() - cached.timestamp < cached.ttl) {
      return cached.price
    }
    
    // Remove expired cache
    if (cached) {
      this.priceCache.delete(key)
    }
    
    return null
  }
  
  /**
   * Set cached price (private)
   * 
   * @param {string} key - Cache key
   * @param {string} price - Price to cache
   * @param {number} ttl - Time to live in ms
   */
  _setCachedPrice(key, price, ttl) {
    this.priceCache.set(key, {
      price,
      timestamp: Date.now(),
      ttl
    })
  }
  
  /**
   * Generate cache key (private)
   * 
   * @param {string} dexName - DEX name
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {string|null} tradeAmount - Trade amount
   * @returns {string} Cache key
   */
  _getCacheKey(dexName, token0, token1, tradeAmount) {
    const amountPart = tradeAmount ? `-${tradeAmount}` : ''
    return `${dexName}-${token0.symbol}-${token1.symbol}${amountPart}`
  }
  
  /**
   * Clear all price caches
   */
  clearCache() {
    this.priceCache.clear()
    console.log('🧹 PriceMonitorService cache cleared')
  }
  
  /**
   * Clear cache for specific pair
   * 
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   */
  clearPairCache(token0, token1) {
    const keysToDelete = []
    
    for (const [key, _] of this.priceCache) {
      if (key.includes(`${token0.symbol}-${token1.symbol}`)) {
        keysToDelete.push(key)
      }
    }
    
    keysToDelete.forEach(key => this.priceCache.delete(key))
    console.log(`🧹 Cleared ${keysToDelete.length} cached prices for ${token0.symbol}/${token1.symbol}`)
  }
  
  /**
   * Set cache TTL
   * 
   * @param {number} ttl - Time to live in milliseconds
   */
  setCacheTTL(ttl) {
    this.cacheTTL = ttl
    console.log(`⏱️  Price cache TTL set to ${ttl}ms`)
  }
  
  /**
   * Get service statistics
   * 
   * @returns {Object} Service stats
   */
  getStats() {
    return {
      cacheSize: this.priceCache.size,
      liquidityCacheSize: this.liquidityCache.size,
      cacheTTL: this.cacheTTL,
      preFlightEnabled: this.preFlightEnabled,
      preFlightSkips: this.preFlightSkips,
      preFlightPasses: this.preFlightPasses,
      preFlightSkipRate: this.preFlightSkips + this.preFlightPasses > 0
        ? ((this.preFlightSkips / (this.preFlightSkips + this.preFlightPasses)) * 100).toFixed(1) + '%'
        : '0%'
    }
  }
  
  /**
   * Clear liquidity cache
   */
  clearLiquidityCache() {
    this.liquidityCache.clear()
    console.log('🧹 PriceMonitorService liquidity cache cleared')
  }
}

module.exports = PriceMonitorService
