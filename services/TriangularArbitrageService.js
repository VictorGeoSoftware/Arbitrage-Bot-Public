const ethers = require('ethers')
const config = require('../config.json')
const LoggerService = require('./LoggerService')

const logger = new LoggerService({
  prefix: '[Triangular]',
  level: process.env.LOG_LEVEL || 'INFO',
  minimalMode: process.env.QUIET_MODE === 'true'
})

/**
 * TriangularArbitrageService - Finds and evaluates triangular arbitrage opportunities
 * 
 * Responsibilities (Single Responsibility Principle):
 * - Enumerate possible triangular cycles from token sets
 * - Find best routes for each triangle using DexManager
 * - Evaluate profitability of routes
 * - Return executable route structures for FlashLoanExecutor
 * 
 * Dependencies (Dependency Inversion):
 * - Depends on DexManager abstraction for pool discovery and quotes
 * - Does not depend on concrete DEX implementations
 */
class TriangularArbitrageService {
  /**
   * @param {Object} options - Configuration options
   * @param {Object} options.dexManager - DexManager instance for pool discovery
   * @param {Array} options.baseTokens - Tokens to use as flash loan base (e.g., [WETH])
   * @param {Array} options.intermediateTokens - Tokens to use as intermediate hops
   * @param {number} options.maxTrianglesPerScan - Max triangles to evaluate per scan
   * @param {number} options.minProfitThreshold - Minimum profit % to consider
   */
  constructor(options = {}) {
    this.dexManager = options.dexManager
    this.baseTokens = options.baseTokens || []
    this.intermediateTokens = options.intermediateTokens || []
    this.maxTrianglesPerScan = options.maxTrianglesPerScan || 
      config.TRIANGULAR?.MAX_TRIANGLES_PER_SCAN || 100
    this.minProfitThreshold = options.minProfitThreshold || 
      config.TRIANGULAR?.MIN_PROFIT_THRESHOLD || 0.1
    
    // Cache for discovered pools to avoid repeated lookups
    this._poolCache = new Map()
    this._poolCacheTTL = 60000 // 1 minute

    this._scanOffset = 0
    this._badPoolCache = new Map()
    this._badPoolTTL = 120000
    this._quoteErrorLogCache = new Map()
    this._quoteErrorLogTTL = 60000

    this._poolInitCache = new Map()
    this._poolInitTTL = 300000

    this._badTriangleCache = new Map()
    this._badTriangleTTL = 600000
    this._veryNegativeProfitCutoff = -20
  }

  /**
   * Enumerate all possible triangular cycles from the token set
   * @returns {Array} Array of triangle objects
   */
  enumerateTriangles() {
    const triangles = []
    
    for (const baseToken of this.baseTokens) {
      // Generate all pairs of intermediate tokens
      for (let i = 0; i < this.intermediateTokens.length; i++) {
        for (let j = i + 1; j < this.intermediateTokens.length; j++) {
          const midToken1 = this.intermediateTokens[i]
          const midToken2 = this.intermediateTokens[j]
          
          // Forward direction: base -> mid1 -> mid2 -> base
          triangles.push({
            baseToken,
            midToken1,
            midToken2,
            path: [baseToken, midToken1, midToken2, baseToken],
            direction: 'forward'
          })
          
          // Reverse direction: base -> mid2 -> mid1 -> base
          triangles.push({
            baseToken,
            midToken1: midToken2,
            midToken2: midToken1,
            path: [baseToken, midToken2, midToken1, baseToken],
            direction: 'reverse'
          })
        }
      }
    }
    
    logger.detail(`Enumerated ${triangles.length} triangles from ${this.baseTokens.length} base tokens and ${this.intermediateTokens.length} intermediate tokens`)
    
    return triangles
  }

  /**
   * Find the best route (pools) for a given triangle
   * @param {Object} triangle - Triangle object with path
   * @param {BigInt} amount - Flash loan amount
   * @returns {Promise<Object|null>} Best route or null if no valid route
   */
  async findBestRoute(triangle, amount) {
    const { path } = triangle
    const legs = []

    let currentAmountEstimate = amount
    
    // For each hop in the path, find the best pool
    for (let i = 0; i < path.length - 1; i++) {
      const tokenIn = path[i]
      const tokenOut = path[i + 1]
      
      try {
        // Get all available pools for this pair
        const pools = await this._getPoolsForPair(tokenIn, tokenOut)
        
        if (!pools || pools.length === 0) {
          logger.detail(`No pools found for ${tokenIn.symbol} -> ${tokenOut.symbol}`)
          return null
        }
        
        // Find best pool by simulating quote
        let bestPool = null
        let bestOutput = 0n
        
        for (const poolInfo of pools) {
          try {
            if (this._isBadPool(poolInfo, tokenIn, tokenOut)) {
              continue
            }

            if (await this._shouldSkipPoolBeforeQuote(poolInfo)) {
              this._markBadPool(poolInfo, tokenIn, tokenOut)
              continue
            }

            if (poolInfo.adapter && typeof poolInfo.adapter.getQuote === 'function') {
              const quote = await poolInfo.adapter.getQuote(
                tokenIn, 
                tokenOut, 
                currentAmountEstimate, 
                { fee: poolInfo.fee }
              )
              
              if (quote.amountOut > bestOutput) {
                bestOutput = quote.amountOut
                bestPool = poolInfo
              }
            }
          } catch (e) {
            // Skip pools that fail to quote
            this._markBadPool(poolInfo, tokenIn, tokenOut, e)
            const errKey = this._getQuoteErrorKey(poolInfo, tokenIn, tokenOut, e)
            if (this._shouldLogQuoteError(errKey)) {
              logger.detail(`Quote failed for ${poolInfo.dex}: ${e.message}`)
            }
          }
        }
        
        if (!bestPool) {
          logger.detail(`No valid pool found for leg ${i + 1}: ${tokenIn.symbol} -> ${tokenOut.symbol}`)
          return null
        }
        
        legs.push({
          tokenIn,
          tokenOut,
          router: bestPool.router,
          adapter: bestPool.adapter,
          pool: bestPool.pool,
          fee: bestPool.fee || 3000,
          dexName: bestPool.dex || bestPool.name || 'Unknown',
          binStep: bestPool.binStep || 0,
          estimatedAmountIn: currentAmountEstimate,
          estimatedAmountOut: bestOutput
        })

        currentAmountEstimate = bestOutput
        
      } catch (e) {
        logger.detail(`Error finding pools for ${tokenIn.symbol} -> ${tokenOut.symbol}: ${e.message}`)
        return null
      }
    }
    
    return {
      triangle,
      legs,
      flashToken: path[0],
      amount
    }
  }

  /**
   * Get pools for a token pair (with caching)
   * @private
   */
  async _getPoolsForPair(tokenA, tokenB) {
    const cacheKey = this._getPairCacheKey(tokenA, tokenB)
    
    // Check cache
    const cached = this._poolCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < this._poolCacheTTL) {
      return cached.pools
    }
    
    // Discover pools - returns Map<string, UnifiedPool>
    const poolsMap = await this.dexManager.discoverAllPools(tokenA, tokenB)
    
    // Convert Map to array format expected by findBestRoute
    // UnifiedPool has: address, dexKey, dexName, dexType, token0, token1, fee, contract, adapter, metadata
    const pools = []
    if (poolsMap && poolsMap.size > 0) {
      for (const [poolKey, unifiedPool] of poolsMap) {
        pools.push({
          dex: unifiedPool.dexName,
          pool: unifiedPool.contract,
          fee: unifiedPool.fee,
          adapter: unifiedPool.adapter,
          router: unifiedPool.adapter?.router || unifiedPool.adapter,
          binStep: unifiedPool.metadata?.binStep || 0
        })
      }
    }
    
    // Cache result
    this._poolCache.set(cacheKey, {
      pools,
      timestamp: Date.now()
    })
    
    return pools
  }

  /**
   * Evaluate a route by simulating quotes through all legs
   * @param {Object} route - Route object with legs
   * @returns {Promise<Object>} Evaluation result with profit info
   */
  async evaluateRoute(route) {
    const { legs, flashToken, amount } = route
    
    let currentAmount = amount
    const legResults = []
    
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i]
      
      try {
        let amountOut
        if (leg.estimatedAmountIn === currentAmount && leg.estimatedAmountOut !== undefined && leg.estimatedAmountOut !== null) {
          amountOut = leg.estimatedAmountOut
        } else {
          const quote = await leg.adapter.getQuote(
            leg.tokenIn,
            leg.tokenOut,
            currentAmount,
            { fee: leg.fee }
          )
          amountOut = quote.amountOut
        }
        
        legResults.push({
          leg: i,
          amountIn: currentAmount,
          amountOut,
          dex: leg.dexName
        })
        
        currentAmount = amountOut
      } catch (e) {
        return {
          success: false,
          error: `Leg ${i + 1} quote failed: ${e.message}`,
          failedLeg: i
        }
      }
    }
    
    const finalAmount = currentAmount
    const profit = finalAmount - amount
    const profitPercentage = Number(profit * 10000n / amount) / 100
    
    return {
      success: true,
      finalAmount,
      profit,
      profitPercentage,
      legResults,
      isProfitable: profitPercentage > this.minProfitThreshold
    }
  }

  /**
   * Find all profitable triangular opportunities
   * @param {BigInt} amount - Flash loan amount to test
   * @returns {Promise<Array>} Array of profitable opportunities sorted by profit
   */
  async findOpportunities(amount) {
    const triangles = this.enumerateTriangles()
    const opportunities = []
    
    // Limit triangles to evaluate
    const trianglesToEvaluate = this._selectTrianglesForScan(triangles)
    
    logger.info(`Scanning ${trianglesToEvaluate.length} triangles for opportunities...`)
    
    for (const triangle of trianglesToEvaluate) {
      try {
        if (this._isBadTriangle(triangle)) {
          continue
        }

        // Find best route for this triangle
        const route = await this.findBestRoute(triangle, amount)
        
        if (!route) {
          continue
        }
        
        // Evaluate profitability
        const evaluation = await this.evaluateRoute(route)
        const pathStr = triangle.path.map(t => t.symbol).join(' -> ')
        
        if (evaluation.success) {
          if (evaluation.profitPercentage <= this._veryNegativeProfitCutoff) {
            this._markBadTriangle(triangle)
          }
          if (evaluation.isProfitable) {
            opportunities.push({
              triangle,
              route,
              amount,
              profit: evaluation.profit,
              profitPercentage: evaluation.profitPercentage,
              legResults: evaluation.legResults
            })
            
            logger.opportunity(`Found: ${pathStr} | Profit: ${evaluation.profitPercentage.toFixed(3)}%`)
          } else {
            // Log unprofitable routes at detail level to see what's happening
            logger.detail(`Route ${pathStr} | Profit: ${evaluation.profitPercentage.toFixed(3)}% (below ${this.minProfitThreshold}% threshold)`)
          }
        } else {
          logger.detail(`Route ${pathStr} evaluation failed: ${evaluation.error}`)
        }
      } catch (e) {
        logger.detail(`Error evaluating triangle: ${e.message}`)
      }
    }
    
    // Sort by profit descending
    opportunities.sort((a, b) => {
      if (b.profit > a.profit) return 1
      if (b.profit < a.profit) return -1
      return 0
    })
    
    logger.info(`Found ${opportunities.length} profitable opportunities`)
    
    return opportunities
  }

  _getTriangleKey(triangle) {
    const path = triangle?.path || []
    return path.map(t => (t.address || '').toLowerCase()).join('>')
  }

  _isBadTriangle(triangle) {
    const key = this._getTriangleKey(triangle)
    const ts = this._badTriangleCache.get(key)
    if (!ts) return false
    if (Date.now() - ts > this._badTriangleTTL) {
      this._badTriangleCache.delete(key)
      return false
    }
    return true
  }

  _markBadTriangle(triangle) {
    const key = this._getTriangleKey(triangle)
    this._badTriangleCache.set(key, Date.now())
  }

  _getPairCacheKey(tokenA, tokenB) {
    const a = (tokenA.address || '').toLowerCase()
    const b = (tokenB.address || '').toLowerCase()
    return a < b ? `${a}:${b}` : `${b}:${a}`
  }

  _selectTrianglesForScan(triangles) {
    if (!triangles || triangles.length === 0) return []
    const max = Math.min(this.maxTrianglesPerScan, triangles.length)
    const start = this._scanOffset % triangles.length
    const out = []
    for (let i = 0; i < max; i++) {
      out.push(triangles[(start + i) % triangles.length])
    }
    this._scanOffset = (start + out.length) % triangles.length
    return out
  }

  _getPoolAddress(poolInfo) {
    return poolInfo?.pool?.target || poolInfo?.pool?.address || ''
  }

  _getBadPoolKey(poolInfo, tokenIn, tokenOut) {
    const addr = (this._getPoolAddress(poolInfo) || '').toLowerCase()
    const dex = (poolInfo?.dex || '').toString()
    const fee = poolInfo?.fee ?? ''
    const binStep = poolInfo?.binStep ?? ''
    const pair = this._getPairCacheKey(tokenIn, tokenOut)
    return `${dex}:${addr}:${fee}:${binStep}:${pair}`
  }

  _isBadPool(poolInfo, tokenIn, tokenOut) {
    const key = this._getBadPoolKey(poolInfo, tokenIn, tokenOut)
    const ts = this._badPoolCache.get(key)
    if (!ts) return false
    if (Date.now() - ts > this._badPoolTTL) {
      this._badPoolCache.delete(key)
      return false
    }
    return true
  }

  async _shouldSkipPoolBeforeQuote(poolInfo) {
    const adapterType = poolInfo?.adapter?.type
    if (adapterType !== 'uniswap-v3') return false

    const pool = poolInfo?.pool
    if (!pool || typeof pool.slot0 !== 'function') return false

    const poolAddr = (this._getPoolAddress(poolInfo) || '').toLowerCase()
    if (!poolAddr) return false

    const cached = this._poolInitCache.get(poolAddr)
    if (cached && Date.now() - cached.timestamp < this._poolInitTTL) {
      return cached.skip
    }

    try {
      const slot0 = await pool.slot0()
      const sqrtPriceX96 = slot0?.[0] ?? slot0?.sqrtPriceX96
      const skip = !sqrtPriceX96 || BigInt(sqrtPriceX96.toString()) === 0n
      this._poolInitCache.set(poolAddr, { skip, timestamp: Date.now() })
      return skip
    } catch {
      this._poolInitCache.set(poolAddr, { skip: true, timestamp: Date.now() })
      return true
    }
  }

  _markBadPool(poolInfo, tokenIn, tokenOut) {
    const key = this._getBadPoolKey(poolInfo, tokenIn, tokenOut)
    this._badPoolCache.set(key, Date.now())
  }

  _getQuoteErrorKey(poolInfo, tokenIn, tokenOut, err) {
    const dex = (poolInfo?.dex || '').toString()
    const addr = (this._getPoolAddress(poolInfo) || '').toLowerCase()
    const pair = this._getPairCacheKey(tokenIn, tokenOut)
    const msg = (err?.reason || err?.message || '').toString().slice(0, 120)
    return `${dex}:${addr}:${pair}:${msg}`
  }

  _shouldLogQuoteError(key) {
    const now = Date.now()
    const last = this._quoteErrorLogCache.get(key)
    if (last && now - last < this._quoteErrorLogTTL) return false
    this._quoteErrorLogCache.set(key, now)
    return true
  }

  /**
   * Build an executable route structure for FlashLoanExecutor
   * @param {Object} opportunity - Opportunity from findOpportunities
   * @returns {Object} Route structure compatible with FlashLoanExecutor.executeMultiLegArbitrage
   */
  buildExecutableRoute(opportunity) {
    const { route, amount } = opportunity
    
    return {
      legs: route.legs.map(leg => ({
        tokenIn: leg.tokenIn,
        tokenOut: leg.tokenOut,
        router: leg.router,
        adapter: leg.adapter,
        pool: leg.pool,
        fee: leg.fee,
        dexName: leg.dexName,
        binStep: leg.binStep || 0
      })),
      flashToken: route.flashToken,
      amount
    }
  }

  /**
   * Clear the pool cache
   */
  clearCache() {
    this._poolCache.clear()
    logger.detail('Pool cache cleared')
  }

  /**
   * Update token sets
   * @param {Object} options - New token configuration
   */
  updateTokens({ baseTokens, intermediateTokens }) {
    if (baseTokens) {
      this.baseTokens = baseTokens
    }
    if (intermediateTokens) {
      this.intermediateTokens = intermediateTokens
    }
    this.clearCache()
    logger.info(`Updated tokens: ${this.baseTokens.length} base, ${this.intermediateTokens.length} intermediate`)
  }
}

module.exports = TriangularArbitrageService
