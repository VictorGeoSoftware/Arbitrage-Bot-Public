/**
 * @fileoverview Arbitrage Funnel Tracker
 * @description Tracks rejection points in the arbitrage lifecycle to identify bottlenecks
 * 
 * Funnel Stages (in order):
 * 1. PRICE_CHECK      - Initial price comparison across DEXes
 * 2. OPPORTUNITY      - Spread found between DEXes
 * 3. THRESHOLD        - Spread vs minimum threshold check
 * 4. ROUTE_VALIDATION - Fee structure profitability check
 * 5. PROFITABILITY    - Slippage + costs analysis
 * 6. FLASH_LOAN       - Flash loan amount validation
 * 7. LIQUIDITY        - Pool liquidity check
 * 8. QUOTER           - Swap simulation via quoter
 * 9. EXECUTION        - Final execution or shadow validation
 */

// Analytics integration - lazy loaded to avoid circular dependencies
let analyticsService = null
let failedOpportunityLogger = null

const getAnalyticsService = () => {
  if (!analyticsService) {
    try {
      analyticsService = require('./AnalyticsService')
      if (!analyticsService.initialized) {
        analyticsService.initialize()
      }
    } catch (e) {
      // Analytics not available, continue without it
    }
  }
  return analyticsService
}

const getFailedOpportunityLogger = () => {
  if (!failedOpportunityLogger) {
    try {
      failedOpportunityLogger = require('../helpers/FailedOpportunityLogger')
    } catch (e) {
      // Logger not available, continue without it
    }
  }
  return failedOpportunityLogger
}

class ArbitrageFunnelTracker {
  constructor(options = {}) {
    this.logIntervalMs = options.logIntervalMs || 5 * 60 * 1000 // 5 minutes default
    this.startTime = Date.now()
    
    // Funnel counters
    this.funnel = {
      priceChecks: 0,           // Total price check cycles
      opportunitiesFound: 0,     // Spreads detected
      passedThreshold: 0,        // Above min threshold
      passedRouteValidation: 0,  // Route profitable after fees
      passedProfitability: 0,    // Profitable after slippage
      passedFlashLoan: 0,        // Flash loan validated
      passedLiquidity: 0,        // Pool liquidity sufficient
      passedQuoter: 0,           // Quoter simulation passed
      executed: 0,               // Actually executed (or shadow validated)
      executionSuccess: 0,       // Successful executions
      executionFailed: 0         // Failed executions
    }
    
    // Rejection reasons with counts
    this.rejections = {
      noSpread: 0,
      belowThreshold: 0,
      routeUnprofitable: 0,
      profitabilityFailed: 0,
      flashLoanFailed: 0,
      liquidityInsufficient: 0,
      quoterFailed: 0,
      executionReverted: 0
    }
    
    // Detailed rejection reasons (for debugging)
    this.detailedReasons = new Map() // reason string -> count
    
    // Track spreads seen (to understand market conditions)
    this.spreadStats = {
      count: 0,
      sum: 0,
      max: 0,
      min: Infinity,
      distribution: {
        'under_0.1': 0,
        '0.1_to_0.3': 0,
        '0.3_to_0.5': 0,
        '0.5_to_1.0': 0,
        'over_1.0': 0
      }
    }
    
    // Track thresholds being applied
    this.thresholdStats = {
      count: 0,
      sum: 0,
      max: 0,
      min: Infinity
    }
    
    // Per-pair stats
    this.pairStats = new Map() // pairName -> { checks, opportunities, rejections, ... }
    
    // Per-DEX stats
    this.dexStats = new Map() // dexName -> { priceQuotes, quoterCalls, failures }
    
    // Recent events for live monitoring (circular buffer)
    this.recentEvents = []
    this.maxRecentEvents = 100
    
    // Start periodic logging
    this.intervalId = null
    if (options.autoLog !== false) {
      this.startPeriodicLogging()
    }
    
    // Current opportunity context for failed opportunity logging
    this.currentOpportunityContext = null

    // Keep per-pair context to avoid cross-pair concurrency overwriting `currentOpportunityContext`
    // (events can be processed in parallel for different pairs).
    this.opportunityContextByPair = new Map()
  }
  
  /**
   * Set context for current opportunity being processed
   * This context is used when logging failed opportunities
   * @param {Object} context - Opportunity context
   */
  setOpportunityContext(context) {
    this.currentOpportunityContext = context

    const pairName = context?.pair?.name || context?.pairName
    if (pairName) {
      this.opportunityContextByPair.set(pairName, context)
    }
  }
  
  /**
   * Clear current opportunity context
   */
  clearOpportunityContext(pairName = null) {
    if (pairName) {
      this.opportunityContextByPair.delete(pairName)
      if (this.currentOpportunityContext?.pair?.name === pairName) {
        this.currentOpportunityContext = null
      }
      return
    }

    this.currentOpportunityContext = null
  }

  /**
   * Track a price check cycle
   * @param {string} pairName - Trading pair name
   * @param {number} dexCount - Number of DEXes checked
   */
  trackPriceCheck(pairName, dexCount = 0) {
    this.funnel.priceChecks++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).priceChecks++
  }

  /**
   * Track when an opportunity (spread) is found
   * @param {Object} data - Opportunity data
   */
  trackOpportunityFound(data) {
    const { pairName, spreadPercent, buyDex, sellDex, buyPrice, sellPrice, buyFeeBps, sellFeeBps } = data
    
    this.funnel.opportunitiesFound++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).opportunitiesFound++
    
    // Track spread statistics
    this.spreadStats.count++
    this.spreadStats.sum += spreadPercent
    this.spreadStats.max = Math.max(this.spreadStats.max, spreadPercent)
    this.spreadStats.min = Math.min(this.spreadStats.min, spreadPercent)
    
    // Distribution
    if (spreadPercent < 0.1) this.spreadStats.distribution['under_0.1']++
    else if (spreadPercent < 0.3) this.spreadStats.distribution['0.1_to_0.3']++
    else if (spreadPercent < 0.5) this.spreadStats.distribution['0.3_to_0.5']++
    else if (spreadPercent < 1.0) this.spreadStats.distribution['0.5_to_1.0']++
    else this.spreadStats.distribution['over_1.0']++
    
    // Track DEX involvement
    this._ensureDexStats(buyDex)
    this._ensureDexStats(sellDex)
    this.dexStats.get(buyDex).buyOpportunities++
    this.dexStats.get(sellDex).sellOpportunities++
    
    this._addRecentEvent({
      type: 'OPPORTUNITY',
      pairName,
      spreadPercent,
      buyDex,
      sellDex,
      timestamp: Date.now()
    })
    
    // Log to analytics DB
    const analytics = getAnalyticsService()
    if (analytics) {
      analytics.logFunnelEvent({
        pair: pairName,
        stage: 'OPPORTUNITY',
        passed: true,
        spreadPercent,
        buyDex,
        sellDex,
        buyPrice: buyPrice?.toString(),
        sellPrice: sellPrice?.toString()
      })
    }
  }

  /**
   * Track rejection at threshold check
   * @param {Object} data - Rejection data
   */
  trackThresholdRejection(data) {
    const { pairName, spreadPercent, threshold, baseThreshold, gasMultiplier, pairMultiplier, config, buyDex, sellDex, buyPrice, sellPrice, buyFeeBps, sellFeeBps } = data
    
    this.rejections.belowThreshold++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).thresholdRejections++
    
    // Track threshold stats
    this.thresholdStats.count++
    this.thresholdStats.sum += threshold
    this.thresholdStats.max = Math.max(this.thresholdStats.max, threshold)
    this.thresholdStats.min = Math.min(this.thresholdStats.min, threshold)
    
    const reason = `Spread ${spreadPercent.toFixed(3)}% < threshold ${threshold.toFixed(3)}%`
    this._incrementDetailedReason('THRESHOLD', reason)
    
    // Track if multipliers are the cause
    if (gasMultiplier > 1.0 || pairMultiplier > 1.0) {
      const multiplierReason = `Multipliers applied: gas=${gasMultiplier.toFixed(2)}x, pair=${pairMultiplier.toFixed(2)}x`
      this._incrementDetailedReason('THRESHOLD_MULTIPLIER', multiplierReason)
    }
    
    this._addRecentEvent({
      type: 'REJECTED_THRESHOLD',
      pairName,
      spreadPercent,
      threshold,
      gap: threshold - spreadPercent,
      timestamp: Date.now()
    })
    
    // Log to analytics DB
    const analytics = getAnalyticsService()
    if (analytics) {
      analytics.logFunnelEvent({
        pair: pairName,
        stage: 'THRESHOLD',
        passed: false,
        spreadPercent,
        thresholdPercent: threshold,
        buyDex: buyDex || null,
        sellDex: sellDex || null,
        buyPrice: buyPrice?.toString?.() || buyPrice || null,
        sellPrice: sellPrice?.toString?.() || sellPrice || null,
        rejectionReason: reason,
        rejectionCategory: 'THRESHOLD'
      })
      
      analytics.logRejection({
        pair: pairName,
        stage: 'THRESHOLD',
        category: 'THRESHOLD',
        spreadPercent,
        thresholdPercent: threshold,
        shortfallPercent: threshold - spreadPercent,
        reason,
        gasMultiplier: gasMultiplier || 1.0,
        pairMultiplier: pairMultiplier || 1.0,
        configPriceDiff: config?.PRICE_DIFFERENCE,
        configSlippage: config?.SLIPPAGE_TOLERANCE,
        configMinProfit: config?.MIN_PROFIT_AFTER_SLIPPAGE
      })
    }
    
    // Log failed opportunity JSON
    this._logFailedOpportunity('THRESHOLD', pairName, {
      spreadPercent,
      threshold,
      baseThreshold,
      gasMultiplier,
      pairMultiplier,
      reason,
      buyDex,
      sellDex,
      buyPrice,
      sellPrice,
      buyFeeBps,
      sellFeeBps
    })
  }

  /**
   * Track when threshold check passes
   */
  trackThresholdPassed(pairName) {
    this.funnel.passedThreshold++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).passedThreshold++
  }

  /**
   * Track rejection due to spread being less than combined DEX fees
   * This is a separate category from threshold rejection to avoid polluting threshold stats
   * @param {Object} data - Rejection data
   */
  trackFeeRejection(data) {
    const { pairName, spreadPercent, combinedFeePercent, buyDex, sellDex, buyPrice, sellPrice, buyFeeBps, sellFeeBps, reason } = data
    
    this.rejections.belowThreshold++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).thresholdRejections++
    
    const fullReason = reason || `Spread ${spreadPercent.toFixed(3)}% < combined fees ${combinedFeePercent.toFixed(3)}%`
    this._incrementDetailedReason('FEE_CHECK', fullReason)
    
    this._addRecentEvent({
      type: 'REJECTED_FEE_CHECK',
      pairName,
      spreadPercent,
      combinedFeePercent,
      buyDex,
      sellDex,
      timestamp: Date.now()
    })
    
    // Log to analytics DB
    const analytics = getAnalyticsService()
    if (analytics) {
      analytics.logFunnelEvent({
        pair: pairName,
        stage: 'FEE_CHECK',
        passed: false,
        spreadPercent,
        thresholdPercent: combinedFeePercent,
        buyDex: buyDex || null,
        sellDex: sellDex || null,
        buyPrice: buyPrice?.toString?.() || buyPrice || null,
        sellPrice: sellPrice?.toString?.() || sellPrice || null,
        rejectionReason: fullReason,
        rejectionCategory: 'FEE_CHECK'
      })
      
      analytics.logRejection({
        pair: pairName,
        stage: 'FEE_CHECK',
        category: 'FEE_CHECK',
        spreadPercent,
        thresholdPercent: combinedFeePercent,
        shortfallPercent: combinedFeePercent - spreadPercent,
        reason: fullReason,
        buyFeeBps,
        sellFeeBps
      })
    }
    
    // Log failed opportunity JSON
    this._logFailedOpportunity('FEE_CHECK', pairName, {
      spreadPercent,
      combinedFeePercent,
      reason: fullReason,
      buyDex,
      sellDex,
      buyPrice,
      sellPrice,
      buyFeeBps,
      sellFeeBps
    })
  }

  /**
   * Track rejection at route validation
   * @param {Object} data - Rejection data
   */
  trackRouteRejection(data) {
    const { pairName, spreadPercent, totalCosts, absoluteMinimum, breakdown, buyDex, sellDex, buyPrice, sellPrice, buyFeeBps, sellFeeBps } = data
    
    this.rejections.routeUnprofitable++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).routeRejections++
    
    const reason = `Spread ${spreadPercent.toFixed(3)}% < min required ${absoluteMinimum.toFixed(3)}% (costs: ${totalCosts.toFixed(3)}%)`
    this._incrementDetailedReason('ROUTE', reason)
    
    // Track fee breakdown
    if (breakdown) {
      this._incrementDetailedReason('ROUTE_FEES', `DEX fees: ${breakdown.dex1}, ${breakdown.dex2}`)
    }
    
    this._addRecentEvent({
      type: 'REJECTED_ROUTE',
      pairName,
      spreadPercent,
      absoluteMinimum,
      shortfall: absoluteMinimum - spreadPercent,
      timestamp: Date.now()
    })
    
    // Log to analytics DB
    const analytics = getAnalyticsService()
    if (analytics) {
      analytics.logFunnelEvent({
        pair: pairName,
        stage: 'ROUTE',
        passed: false,
        spreadPercent,
        thresholdPercent: absoluteMinimum,
        buyDex: buyDex || null,
        sellDex: sellDex || null,
        buyPrice: buyPrice?.toString?.() || buyPrice || null,
        sellPrice: sellPrice?.toString?.() || sellPrice || null,
        rejectionReason: reason,
        rejectionCategory: 'ROUTE'
      })
      
      analytics.logRejection({
        pair: pairName,
        stage: 'ROUTE',
        category: 'ROUTE',
        spreadPercent,
        thresholdPercent: absoluteMinimum,
        shortfallPercent: absoluteMinimum - spreadPercent,
        reason
      })
    }
    
    // Log failed opportunity JSON
    this._logFailedOpportunity('ROUTE', pairName, {
      spreadPercent,
      totalCosts,
      absoluteMinimum,
      breakdown,
      reason,
      buyDex,
      sellDex,
      buyPrice,
      sellPrice,
      buyFeeBps,
      sellFeeBps
    })
  }

  /**
   * Track when route validation passes
   */
  trackRoutePassed(pairName) {
    this.funnel.passedRouteValidation++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).passedRoute++
  }

  /**
   * Track rejection at profitability analysis
   * @param {Object} data - Rejection data
   */
  trackProfitabilityRejection(data) {
    const {
      pairName,
      priceDiff,
      slippage,
      flashLoanFee,
      estimatedProfit,
      minRequired,
      reason,
      gasEstimate,
      estimatedGasCost,
      gasCostBuffer,
      quoterResult
    } = data
    
    this.rejections.profitabilityFailed++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).profitabilityRejections++
    
    let profitDisplay = 'N/A'
    if (typeof estimatedProfit === 'number' && !isNaN(estimatedProfit)) {
      profitDisplay = estimatedProfit.toFixed(3)
    } else if (typeof estimatedProfit === 'string') {
      profitDisplay = estimatedProfit
    } else if (estimatedProfit && typeof estimatedProfit === 'object') {
      if (typeof estimatedProfit.estimatedNetProfitPercent === 'string') {
        profitDisplay = estimatedProfit.estimatedNetProfitPercent
      } else if (typeof estimatedProfit.estimatedNetProfitPercent === 'number' && !isNaN(estimatedProfit.estimatedNetProfitPercent)) {
        profitDisplay = estimatedProfit.estimatedNetProfitPercent.toFixed(6)
      }
    }

    const detailedReason = reason ||
      `Profit ${profitDisplay}% < min ${minRequired}% (slippage: ${slippage}%)`
    this._incrementDetailedReason('PROFITABILITY', detailedReason)
    
    this._addRecentEvent({
      type: 'REJECTED_PROFITABILITY',
      pairName,
      priceDiff,
      estimatedProfit,
      minRequired,
      reason: detailedReason,
      timestamp: Date.now()
    })

    this._logFailedOpportunity('PROFITABILITY', pairName, {
      spreadPercent: priceDiff,
      reason: detailedReason,
      gasEstimate: gasEstimate || (estimatedGasCost || gasCostBuffer ? {
        gasEstimate: null,
        estimatedGasCost,
        gasCostBuffer
      } : null),
      estimatedProfit,
      quoterResult
    })
  }

  /**
   * Track when profitability check passes
   */
  trackProfitabilityPassed(pairName) {
    this.funnel.passedProfitability++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).passedProfitability++
  }

  /**
   * Track rejection at flash loan validation
   * @param {Object} data - Rejection data
   */
  trackFlashLoanRejection(data) {
    const { pairName, reason, requestedAmount, availableAmount } = data
    
    this.rejections.flashLoanFailed++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).flashLoanRejections++
    
    this._incrementDetailedReason('FLASH_LOAN', reason)
    
    this._addRecentEvent({
      type: 'REJECTED_FLASH_LOAN',
      pairName,
      reason,
      timestamp: Date.now()
    })
  }

  /**
   * Track when flash loan validation passes
   */
  trackFlashLoanPassed(pairName) {
    this.funnel.passedFlashLoan++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).passedFlashLoan++
  }

  /**
   * Track rejection at liquidity check
   * @param {Object} data - Rejection data
   */
  trackLiquidityRejection(data) {
    const { pairName, dexName, reason, utilizationPercent, tradeAmount, spreadPercent, buyDex, sellDex, buyPrice, sellPrice } = data
    
    this.rejections.liquidityInsufficient++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).liquidityRejections++
    
    this._ensureDexStats(dexName)
    this.dexStats.get(dexName).liquidityRejections++
    
    const fullReason = `${dexName}: ${reason}`
    this._incrementDetailedReason('LIQUIDITY', fullReason)
    
    this._addRecentEvent({
      type: 'REJECTED_LIQUIDITY',
      pairName,
      dexName,
      reason,
      utilizationPercent,
      timestamp: Date.now()
    })
    
    // Log to analytics DB
    const analytics = getAnalyticsService()
    if (analytics) {
      analytics.logFunnelEvent({
        pair: pairName,
        stage: 'LIQUIDITY',
        passed: false,
        spreadPercent: spreadPercent || null,
        buyDex: buyDex || null,
        sellDex: sellDex || null,
        buyPrice: buyPrice?.toString?.() || buyPrice || null,
        sellPrice: sellPrice?.toString?.() || sellPrice || null,
        rejectionReason: fullReason,
        rejectionCategory: 'LIQUIDITY'
      })
      
      analytics.logRejection({
        pair: pairName,
        stage: 'LIQUIDITY',
        category: 'LIQUIDITY',
        reason: fullReason
      })
    }
    
    // Log failed opportunity JSON
    this._logFailedOpportunity('LIQUIDITY', pairName, {
      dexName,
      reason,
      utilizationPercent,
      tradeAmount,
      spreadPercent,
      buyDex,
      sellDex,
      buyPrice,
      sellPrice
    })
  }

  /**
   * Track when liquidity check passes
   */
  trackLiquidityPassed(pairName) {
    this.funnel.passedLiquidity++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).passedLiquidity++
  }

  /**
   * Track rejection at quoter validation
   * @param {Object} data - Rejection data
   */
  trackQuoterRejection(data) {
    const { pairName, dexName, error, failedLeg } = data
    
    this.rejections.quoterFailed++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).quoterRejections++
    
    if (dexName) {
      this._ensureDexStats(dexName)
      this.dexStats.get(dexName).quoterFailures++
    }
    
    const reason = `${failedLeg || 'unknown'} leg: ${error}`
    this._incrementDetailedReason('QUOTER', reason)
    
    this._addRecentEvent({
      type: 'REJECTED_QUOTER',
      pairName,
      dexName,
      error,
      failedLeg,
      timestamp: Date.now()
    })
    
    // Log to analytics DB
    const analytics = getAnalyticsService()
    if (analytics) {
      analytics.logFunnelEvent({
        pair: pairName,
        stage: 'QUOTER',
        passed: false,
        rejectionReason: reason,
        rejectionCategory: 'QUOTER'
      })
      
      analytics.logRejection({
        pair: pairName,
        stage: 'QUOTER',
        category: 'QUOTER',
        reason
      })
    }
    
    // Log failed opportunity JSON
    this._logFailedOpportunity('QUOTER', pairName, {
      dexName,
      error,
      failedLeg,
      reason
    })
  }

  /**
   * Track when quoter validation passes
   */
  trackQuoterPassed(pairName) {
    this.funnel.passedQuoter++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).passedQuoter++
  }

  /**
   * Track execution attempt
   * @param {Object} data - Execution data
   */
  trackExecution(data) {
    const { pairName, success, profit, reason, isShadow, errorDetails } = data
    
    this.funnel.executed++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).executions++
    
    if (success) {
      this.funnel.executionSuccess++
      this.pairStats.get(pairName).executionSuccess++
    } else {
      this.funnel.executionFailed++
      this.rejections.executionReverted++
      this.pairStats.get(pairName).executionFailed++
      this._incrementDetailedReason('EXECUTION', reason || 'Unknown error')
    }
    
    this._addRecentEvent({
      type: success ? 'EXECUTION_SUCCESS' : 'EXECUTION_FAILED',
      pairName,
      profit,
      reason,
      isShadow,
      timestamp: Date.now()
    })
    
    // Log to analytics DB
    const analytics = getAnalyticsService()
    if (analytics) {
      analytics.logFunnelEvent({
        pair: pairName,
        stage: 'EXECUTION',
        passed: success,
        rejectionReason: success ? null : reason,
        rejectionCategory: success ? null : 'EXECUTION'
      })
      
      if (!success) {
        analytics.logRejection({
          pair: pairName,
          stage: 'EXECUTION',
          category: 'EXECUTION',
          reason: reason || 'Unknown error'
        })
      }
    }

    if (!success) {
      // Log failed opportunity JSON for execution failures (independent of analytics availability)
      this._logFailedOpportunity('EXECUTION', pairName, {
        reason,
        isShadow,
        errorDetails,
        gasEstimate: errorDetails?.gasEstimate ? {
          gasEstimate: errorDetails.gasEstimate,
          estimatedGasCost: errorDetails.estimatedGasCost,
          gasCostBuffer: errorDetails.gasCostBuffer
        } : null,
        estimatedProfit: errorDetails?.estimatedProfit || null,
        quoterResult: errorDetails?.quoterResult || null,
        callStaticResult: errorDetails?.callStaticResult || null
      })
    }
  }

  /**
   * Track when no opportunity is found (no spread)
   */
  trackNoOpportunity(pairName, reason = 'No spread found') {
    this.rejections.noSpread++
    this._ensurePairStats(pairName)
    this.pairStats.get(pairName).noOpportunity++
    this._incrementDetailedReason('NO_SPREAD', reason)
  }

  // ============ Statistics & Reporting ============

  /**
   * Get funnel statistics
   * @returns {Object} Funnel stats
   */
  getStats() {
    const runtime = (Date.now() - this.startTime) / 1000 / 60 // minutes
    
    return {
      runtime: `${runtime.toFixed(1)} minutes`,
      funnel: { ...this.funnel },
      rejections: { ...this.rejections },
      conversionRates: this._calculateConversionRates(),
      spreadStats: this._getSpreadStats(),
      thresholdStats: this._getThresholdStats(),
      topRejectionReasons: this._getTopReasons(10),
      perPairSummary: this._getPerPairSummary(),
      perDexSummary: this._getPerDexSummary()
    }
  }

  /**
   * Log funnel statistics to console
   */
  logStats() {
    const stats = this.getStats()
    const f = stats.funnel
    const r = stats.rejections
    const c = stats.conversionRates
    
    console.log(`\n${'═'.repeat(80)}`)
    console.log(`📊 ARBITRAGE FUNNEL REPORT (${stats.runtime})`)
    console.log('═'.repeat(80))
    
    // Funnel visualization
    console.log(`\n📈 FUNNEL STAGES:`)
    console.log(`   Price Checks:        ${f.priceChecks.toLocaleString()}`)
    console.log(`   ├─ Opportunities:    ${f.opportunitiesFound.toLocaleString()} (${c.opportunityRate}%)`)
    console.log(`   │  ├─ Passed Threshold:    ${f.passedThreshold.toLocaleString()} (${c.thresholdRate}%)`)
    console.log(`   │  │  ├─ Passed Route:     ${f.passedRouteValidation.toLocaleString()} (${c.routeRate}%)`)
    console.log(`   │  │  │  ├─ Passed Profit: ${f.passedProfitability.toLocaleString()} (${c.profitRate}%)`)
    console.log(`   │  │  │  │  ├─ Passed Liq: ${f.passedLiquidity.toLocaleString()} (${c.liquidityRate}%)`)
    console.log(`   │  │  │  │  │  ├─ Passed Q:${f.passedQuoter.toLocaleString()} (${c.quoterRate}%)`)
    console.log(`   │  │  │  │  │  │  └─ Exec: ${f.executed.toLocaleString()} ✅${f.executionSuccess} ❌${f.executionFailed}`)
    
    // Rejection breakdown
    console.log(`\n❌ REJECTION BREAKDOWN:`)
    console.log(`   No spread found:     ${r.noSpread.toLocaleString()}`)
    console.log(`   Below threshold:     ${r.belowThreshold.toLocaleString()} ⚠️`)
    console.log(`   Route unprofitable:  ${r.routeUnprofitable.toLocaleString()}`)
    console.log(`   Profitability fail:  ${r.profitabilityFailed.toLocaleString()}`)
    console.log(`   Flash loan fail:     ${r.flashLoanFailed.toLocaleString()}`)
    console.log(`   Liquidity fail:      ${r.liquidityInsufficient.toLocaleString()}`)
    console.log(`   Quoter fail:         ${r.quoterFailed.toLocaleString()}`)
    console.log(`   Execution revert:    ${r.executionReverted.toLocaleString()}`)
    
    // Spread statistics
    if (stats.spreadStats.count > 0) {
      const s = stats.spreadStats
      console.log(`\n📉 SPREAD STATISTICS:`)
      console.log(`   Average: ${s.average}%  |  Min: ${s.min}%  |  Max: ${s.max}%`)
      console.log(`   Distribution:`)
      console.log(`     < 0.1%:    ${s.distribution['under_0.1']}`)
      console.log(`     0.1-0.3%:  ${s.distribution['0.1_to_0.3']}`)
      console.log(`     0.3-0.5%:  ${s.distribution['0.3_to_0.5']}`)
      console.log(`     0.5-1.0%:  ${s.distribution['0.5_to_1.0']}`)
      console.log(`     > 1.0%:    ${s.distribution['over_1.0']}`)
    }
    
    // Threshold statistics
    if (stats.thresholdStats.count > 0) {
      const t = stats.thresholdStats
      console.log(`\n🎯 THRESHOLD STATISTICS:`)
      console.log(`   Average: ${t.average}%  |  Min: ${t.min}%  |  Max: ${t.max}%`)
    }
    
    // Top rejection reasons
    console.log(`\n🔍 TOP REJECTION REASONS:`)
    stats.topRejectionReasons.forEach(([reason, count], i) => {
      console.log(`   ${i + 1}. [${count}x] ${reason}`)
    })
    
    // Bottleneck identification
    console.log(`\n🚨 BOTTLENECK ANALYSIS:`)
    const bottleneck = this._identifyBottleneck()
    console.log(`   Primary bottleneck: ${bottleneck.stage}`)
    console.log(`   Impact: ${bottleneck.impact}% of opportunities lost here`)
    console.log(`   Recommendation: ${bottleneck.recommendation}`)
    
    console.log('═'.repeat(80) + '\n')
  }

  /**
   * Start periodic logging
   */
  startPeriodicLogging() {
    if (this.intervalId) {
      clearInterval(this.intervalId)
    }
    
    this.intervalId = setInterval(() => {
      this.logStats()
    }, this.logIntervalMs)
    
    console.log(`[FunnelTracker] Started periodic logging every ${this.logIntervalMs / 1000}s`)
  }

  /**
   * Stop periodic logging
   */
  stopPeriodicLogging() {
    if (this.intervalId) {
      clearInterval(this.intervalId)
      this.intervalId = null
    }
  }

  /**
   * Reset all statistics
   */
  reset() {
    this.startTime = Date.now()
    
    Object.keys(this.funnel).forEach(k => this.funnel[k] = 0)
    Object.keys(this.rejections).forEach(k => this.rejections[k] = 0)
    
    this.detailedReasons.clear()
    this.pairStats.clear()
    this.dexStats.clear()
    this.recentEvents = []
    
    this.spreadStats = {
      count: 0, sum: 0, max: 0, min: Infinity,
      distribution: { 'under_0.1': 0, '0.1_to_0.3': 0, '0.3_to_0.5': 0, '0.5_to_1.0': 0, 'over_1.0': 0 }
    }
    
    this.thresholdStats = { count: 0, sum: 0, max: 0, min: Infinity }
  }

  // ============ Private Helpers ============

  /**
   * Log a failed opportunity to JSON file
   * @param {string} stage - Failure stage
   * @param {string} pairName - Trading pair name
   * @param {Object} failureData - Stage-specific failure data
   * @private
   */
  _logFailedOpportunity(stage, pairName, failureData) {
    const logger = getFailedOpportunityLogger()
    if (!logger) return
    
    try {
      const context = this.opportunityContextByPair.get(pairName) || this.currentOpportunityContext || {}
      
      logger.save({
        pair: context.pair || { name: pairName },
        failure: {
          stage,
          reason: failureData.reason || `Failed at ${stage}`,
          category: stage
        },
        opportunity: {
          spreadPercent: failureData.spreadPercent || context.opportunity?.spreadPercent,
          buyDex: failureData.buyDex || context.buyDex || context.opportunity?.buyDex,
          sellDex: failureData.sellDex || context.sellDex || context.opportunity?.sellDex,
          buyPrice: failureData.buyPrice || context.buyPrice || context.opportunity?.buyPrice,
          sellPrice: failureData.sellPrice || context.sellPrice || context.opportunity?.sellPrice,
          buyFeeBps: failureData.buyFeeBps || context.opportunity?.buyFeeBps,
          sellFeeBps: failureData.sellFeeBps || context.opportunity?.sellFeeBps
        },
        prices: context.prices || {},
        thresholds: {
          applied: failureData.threshold || failureData.absoluteMinimum || context.thresholds?.applied,
          base: failureData.baseThreshold || context.thresholds?.base,
          gasMultiplier: failureData.gasMultiplier || context.thresholds?.gasMultiplier || 1,
          pairMultiplier: failureData.pairMultiplier || context.thresholds?.pairMultiplier || 1,
          totalCosts: failureData.totalCosts,
          absoluteMinimum: failureData.absoluteMinimum,
          breakdown: failureData.breakdown
        },
        config: context.config || {},
        flashLoan: context.flashLoan || {},
        execution: {
          liquidityCheck: stage === 'LIQUIDITY' ? {
            dexName: failureData.dexName,
            reason: failureData.reason,
            utilizationPercent: failureData.utilizationPercent
          } : null,
          quoterResult: (failureData.quoterResult || (stage === 'QUOTER' ? {
            error: failureData.error,
            failedLeg: failureData.failedLeg
          } : null)) || null,
          callStaticResult: failureData.callStaticResult || null,
          gasEstimate: failureData.gasEstimate || null,
          estimatedProfit: failureData.estimatedProfit || null
        },
        pools: context.pools || null,
        error: failureData.errorDetails || null,
        blockNumber: context.blockNumber || null
      })
    } catch (e) {
      // Silently fail - don't break the bot for logging issues
    }
  }

  _ensurePairStats(pairName) {
    if (!this.pairStats.has(pairName)) {
      this.pairStats.set(pairName, {
        priceChecks: 0,
        opportunitiesFound: 0,
        noOpportunity: 0,
        thresholdRejections: 0,
        passedThreshold: 0,
        routeRejections: 0,
        passedRoute: 0,
        profitabilityRejections: 0,
        passedProfitability: 0,
        flashLoanRejections: 0,
        passedFlashLoan: 0,
        liquidityRejections: 0,
        passedLiquidity: 0,
        quoterRejections: 0,
        passedQuoter: 0,
        executions: 0,
        executionSuccess: 0,
        executionFailed: 0
      })
    }
  }

  _ensureDexStats(dexName) {
    if (!this.dexStats.has(dexName)) {
      this.dexStats.set(dexName, {
        buyOpportunities: 0,
        sellOpportunities: 0,
        liquidityRejections: 0,
        quoterFailures: 0
      })
    }
  }

  _incrementDetailedReason(category, reason) {
    const key = `[${category}] ${reason}`
    this.detailedReasons.set(key, (this.detailedReasons.get(key) || 0) + 1)
  }

  _addRecentEvent(event) {
    this.recentEvents.push(event)
    if (this.recentEvents.length > this.maxRecentEvents) {
      this.recentEvents.shift()
    }
  }

  _calculateConversionRates() {
    const f = this.funnel
    const pct = (num, denom) => denom > 0 ? ((num / denom) * 100).toFixed(1) : '0.0'
    
    return {
      opportunityRate: pct(f.opportunitiesFound, f.priceChecks),
      thresholdRate: pct(f.passedThreshold, f.opportunitiesFound),
      routeRate: pct(f.passedRouteValidation, f.passedThreshold),
      profitRate: pct(f.passedProfitability, f.passedRouteValidation),
      liquidityRate: pct(f.passedLiquidity, f.passedProfitability),
      quoterRate: pct(f.passedQuoter, f.passedLiquidity),
      executionRate: pct(f.executed, f.passedQuoter),
      overallRate: pct(f.executionSuccess, f.opportunitiesFound)
    }
  }

  _getSpreadStats() {
    const s = this.spreadStats
    return {
      count: s.count,
      average: s.count > 0 ? (s.sum / s.count).toFixed(3) : '0',
      min: s.min === Infinity ? '0' : s.min.toFixed(3),
      max: s.max.toFixed(3),
      distribution: { ...s.distribution }
    }
  }

  _getThresholdStats() {
    const t = this.thresholdStats
    return {
      count: t.count,
      average: t.count > 0 ? (t.sum / t.count).toFixed(3) : '0',
      min: t.min === Infinity ? '0' : t.min.toFixed(3),
      max: t.max.toFixed(3)
    }
  }

  _getTopReasons(limit = 10) {
    return [...this.detailedReasons.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
  }

  _getPerPairSummary() {
    const summary = {}
    for (const [pair, stats] of this.pairStats) {
      summary[pair] = {
        opportunities: stats.opportunitiesFound,
        executed: stats.executions,
        successRate: stats.executions > 0 
          ? ((stats.executionSuccess / stats.executions) * 100).toFixed(1) + '%'
          : 'N/A',
        mainRejection: this._getPairMainRejection(stats)
      }
    }
    return summary
  }

  _getPairMainRejection(stats) {
    const rejections = [
      ['threshold', stats.thresholdRejections],
      ['route', stats.routeRejections],
      ['profitability', stats.profitabilityRejections],
      ['liquidity', stats.liquidityRejections],
      ['quoter', stats.quoterRejections]
    ]
    const sorted = rejections.sort((a, b) => b[1] - a[1])
    return sorted[0][1] > 0 ? sorted[0][0] : 'none'
  }

  _getPerDexSummary() {
    const summary = {}
    for (const [dex, stats] of this.dexStats) {
      summary[dex] = {
        buyOpportunities: stats.buyOpportunities,
        sellOpportunities: stats.sellOpportunities,
        liquidityRejections: stats.liquidityRejections,
        quoterFailures: stats.quoterFailures
      }
    }
    return summary
  }

  _identifyBottleneck() {
    const f = this.funnel
    const r = this.rejections
    
    // Calculate drop-off at each stage
    const stages = [
      { 
        stage: 'THRESHOLD', 
        lost: r.belowThreshold, 
        total: f.opportunitiesFound,
        recommendation: 'Lower PRICE_DIFFERENCE threshold or check gas/pair multipliers'
      },
      { 
        stage: 'ROUTE_VALIDATION', 
        lost: r.routeUnprofitable, 
        total: f.passedThreshold,
        recommendation: 'DEX fees + slippage exceed spreads. Consider lower-fee pools or reduce slippage buffer'
      },
      { 
        stage: 'PROFITABILITY', 
        lost: r.profitabilityFailed, 
        total: f.passedRouteValidation,
        recommendation: 'Reduce SLIPPAGE_TOLERANCE or MIN_PROFIT_AFTER_SLIPPAGE'
      },
      { 
        stage: 'LIQUIDITY', 
        lost: r.liquidityInsufficient, 
        total: f.passedProfitability,
        recommendation: 'Reduce flash loan amounts or increase maxPoolUtilization'
      },
      { 
        stage: 'QUOTER', 
        lost: r.quoterFailed, 
        total: f.passedLiquidity,
        recommendation: 'Pools may lack concentrated liquidity at current tick. Check pool health'
      }
    ]
    
    // Find stage with highest impact
    let maxImpact = 0
    let bottleneck = stages[0]
    
    for (const stage of stages) {
      const impact = stage.total > 0 ? (stage.lost / stage.total) * 100 : 0
      if (impact > maxImpact) {
        maxImpact = impact
        bottleneck = stage
      }
    }
    
    return {
      stage: bottleneck.stage,
      impact: maxImpact.toFixed(1),
      recommendation: bottleneck.recommendation
    }
  }
}

// Export singleton instance
const funnelTracker = new ArbitrageFunnelTracker()

module.exports = funnelTracker
module.exports.ArbitrageFunnelTracker = ArbitrageFunnelTracker
