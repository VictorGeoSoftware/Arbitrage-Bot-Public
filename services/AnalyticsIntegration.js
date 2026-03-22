/**
 * AnalyticsIntegration - Facade for analytics logging throughout the bot
 * 
 * This module provides a clean, testable interface for logging analytics events.
 * It follows SOLID principles:
 * - Single Responsibility: Only handles analytics event dispatching
 * - Open/Closed: New event types can be added without modifying existing code
 * - Dependency Inversion: Depends on abstractions (can inject mock services)
 * 
 * @module services/AnalyticsIntegration
 */

/**
 * @typedef {Object} ExecutionData
 * @property {string} pair - Trading pair name
 * @property {string} mode - 'SHADOW' | 'LIVE' | 'LOCAL'
 * @property {string} buyDex - Buy DEX name
 * @property {string} sellDex - Sell DEX name
 * @property {number} [buyFeeBps] - Buy fee in basis points
 * @property {number} [sellFeeBps] - Sell fee in basis points
 * @property {string} flashLoanAmount - Flash loan amount as string
 * @property {string} flashLoanToken - Flash loan token symbol
 * @property {boolean} success - Whether execution succeeded
 * @property {string} [failedStage] - Stage where failure occurred
 * @property {string} [estimatedProfit] - Estimated profit
 * @property {number} [estimatedProfitPercent] - Profit as percentage
 * @property {number} [profitAfterSlippagePercent] - Profit after slippage
 * @property {number} [gasEstimate] - Gas estimate
 * @property {string} [gasCostEth] - Gas cost in ETH
 * @property {string} [errorMessage] - Error message if failed
 * @property {string} [errorReason] - Error reason if failed
 * @property {string} [errorCode] - Error code if failed
 * @property {string} [revertData] - Revert data if failed
 * @property {number} [pool1UtilizationPercent] - Pool 1 utilization
 * @property {number} [pool2UtilizationPercent] - Pool 2 utilization
 * @property {string} [txHash] - Transaction hash if executed
 */

/**
 * @typedef {Object} OpportunityData
 * @property {string} pair - Trading pair name
 * @property {number} spreadPercent - Spread percentage
 * @property {string} buyDex - Buy DEX name
 * @property {string} sellDex - Sell DEX name
 * @property {string} buyPrice - Buy price
 * @property {string} sellPrice - Sell price
 * @property {number} [buyFeeBps] - Buy fee in basis points
 * @property {number} [sellFeeBps] - Sell fee in basis points
 * @property {string} outcome - 'EXECUTED' | 'REJECTED' | 'TIMEOUT'
 * @property {string} [finalStage] - Last stage reached
 */

/**
 * @typedef {Object} PriceSnapshotData
 * @property {string} pair - Trading pair name
 * @property {string} dex - DEX name
 * @property {string} price - Price value
 * @property {string} [liquidity] - Pool liquidity
 * @property {number} [feeBps] - Fee in basis points
 * @property {boolean} [fromCache] - Whether from cache
 * @property {boolean} [preFlightPassed] - Pre-flight check result
 */

/**
 * @typedef {Object} ConfigSnapshotData
 * @property {string} trigger - What triggered the snapshot
 * @property {number} [priceDifference] - PRICE_DIFFERENCE setting
 * @property {number} [slippageTolerance] - SLIPPAGE_TOLERANCE setting
 * @property {number} [minProfitAfterSlippage] - MIN_PROFIT_AFTER_SLIPPAGE
 * @property {number} [gasLimit] - GAS_LIMIT
 * @property {number} [flashLoanMaxUtilization] - Max utilization
 * @property {boolean} [tradingEnabled] - Trading enabled state
 * @property {boolean} [circuitBreakerActive] - Circuit breaker state
 * @property {string} [gasTier] - Gas tier
 * @property {number} [gasMultiplier] - Gas multiplier
 * @property {string} [regime] - Market regime
 * @property {number} [positionLimitMultiplier] - Position limit multiplier
 * @property {Object} [pairOverrides] - Per-pair overrides
 */

/**
 * @typedef {Object} SystemEventData
 * @property {string} eventType - Event type
 * @property {string} severity - 'INFO' | 'WARN' | 'ERROR'
 * @property {string} [source] - Event source
 * @property {string} message - Event message
 * @property {string} [errorStack] - Error stack trace
 * @property {string} [errorCode] - Error code
 * @property {Object} [context] - Additional context
 */

class AnalyticsIntegration {
  /**
   * Create an AnalyticsIntegration instance
   * @param {Object} options - Configuration options
   * @param {Object} [options.analyticsService] - Analytics service instance (for DI)
   * @param {boolean} [options.enabled=true] - Whether analytics is enabled
   * @param {boolean} [options.silent=false] - Suppress error logging
   */
  constructor(options = {}) {
    this._analyticsService = options.analyticsService || null
    this._enabled = options.enabled !== false
    this._silent = options.silent || false
    this._initialized = false
  }

  /**
   * Get the analytics service (lazy initialization)
   * @returns {Object|null} Analytics service or null
   * @private
   */
  _getService() {
    if (!this._enabled) return null
    
    if (!this._analyticsService) {
      try {
        this._analyticsService = require('./AnalyticsService')
        if (!this._analyticsService.initialized) {
          this._analyticsService.initialize()
        }
        this._initialized = true
      } catch (e) {
        if (!this._silent) {
          console.warn('[AnalyticsIntegration] Service not available:', e.message)
        }
        return null
      }
    }
    
    return this._analyticsService
  }

  /**
   * Check if analytics is available
   * @returns {boolean}
   */
  isAvailable() {
    return this._getService() !== null
  }

  /**
   * Log an execution attempt (shadow or live)
   * @param {ExecutionData} data - Execution data
   */
  logExecution(data) {
    const service = this._getService()
    if (!service) return
    
    try {
      service.logExecution({
        timestamp: Date.now(),
        pair: data.pair,
        mode: data.mode,
        buyDex: data.buyDex,
        sellDex: data.sellDex,
        buyFeeBps: data.buyFeeBps,
        sellFeeBps: data.sellFeeBps,
        flashLoanAmount: data.flashLoanAmount,
        flashLoanToken: data.flashLoanToken,
        success: data.success,
        failedStage: data.failedStage,
        estimatedProfit: data.estimatedProfit,
        estimatedProfitPercent: data.estimatedProfitPercent,
        profitAfterSlippagePercent: data.profitAfterSlippagePercent,
        gasEstimate: data.gasEstimate,
        gasCostEth: data.gasCostEth,
        errorMessage: data.errorMessage,
        errorReason: data.errorReason,
        errorCode: data.errorCode,
        revertData: data.revertData,
        pool1UtilizationPercent: data.pool1UtilizationPercent,
        pool2UtilizationPercent: data.pool2UtilizationPercent,
        txHash: data.txHash
      })
    } catch (e) {
      this._handleError('logExecution', e)
    }
  }

  /**
   * Log an opportunity (detected spread)
   * @param {OpportunityData} data - Opportunity data
   */
  logOpportunity(data) {
    const service = this._getService()
    if (!service) return
    
    try {
      service.logOpportunity({
        timestamp: Date.now(),
        pair: data.pair,
        spreadPercent: data.spreadPercent,
        buyDex: data.buyDex,
        sellDex: data.sellDex,
        buyPrice: data.buyPrice,
        sellPrice: data.sellPrice,
        buyFeeBps: data.buyFeeBps,
        sellFeeBps: data.sellFeeBps,
        outcome: data.outcome,
        finalStage: data.finalStage
      })
    } catch (e) {
      this._handleError('logOpportunity', e)
    }
  }

  /**
   * Log a price snapshot
   * @param {PriceSnapshotData} data - Price snapshot data
   */
  logPriceSnapshot(data) {
    const service = this._getService()
    if (!service) return
    
    try {
      service.logPriceSnapshot({
        timestamp: Date.now(),
        pair: data.pair,
        dex: data.dex,
        price: data.price,
        liquidity: data.liquidity,
        feeBps: data.feeBps,
        fromCache: data.fromCache,
        preFlightPassed: data.preFlightPassed
      })
    } catch (e) {
      this._handleError('logPriceSnapshot', e)
    }
  }

  /**
   * Log a config snapshot
   * @param {ConfigSnapshotData} data - Config snapshot data
   */
  logConfigSnapshot(data) {
    const service = this._getService()
    if (!service) return
    
    try {
      service.logConfigSnapshot({
        timestamp: Date.now(),
        trigger: data.trigger,
        priceDifference: data.priceDifference,
        slippageTolerance: data.slippageTolerance,
        minProfitAfterSlippage: data.minProfitAfterSlippage,
        gasLimit: data.gasLimit,
        gasPrice: data.gasPrice,
        flashLoanMaxUtilization: data.flashLoanMaxUtilization,
        tradingEnabled: data.tradingEnabled,
        circuitBreakerActive: data.circuitBreakerActive,
        gasTier: data.gasTier,
        gasMultiplier: data.gasMultiplier,
        regime: data.regime,
        positionLimitMultiplier: data.positionLimitMultiplier,
        pairOverrides: data.pairOverrides
      })
    } catch (e) {
      this._handleError('logConfigSnapshot', e)
    }
  }

  /**
   * Log a system event
   * @param {SystemEventData} data - System event data
   */
  logSystemEvent(data) {
    const service = this._getService()
    if (!service) return
    
    try {
      service.logSystemEvent({
        timestamp: Date.now(),
        eventType: data.eventType,
        severity: data.severity,
        source: data.source,
        message: data.message,
        errorStack: data.errorStack,
        errorCode: data.errorCode,
        context: data.context
      })
    } catch (e) {
      this._handleError('logSystemEvent', e)
    }
  }

  // ============ Convenience Methods ============

  /**
   * Log bot startup
   * @param {Object} context - Startup context
   */
  logStartup(context = {}) {
    this.logSystemEvent({
      eventType: 'STARTUP',
      severity: 'INFO',
      source: 'Bot',
      message: 'Arbitrage bot started',
      context
    })
  }

  /**
   * Log bot shutdown
   * @param {string} reason - Shutdown reason
   * @param {Object} context - Shutdown context
   */
  logShutdown(reason = 'Normal shutdown', context = {}) {
    this.logSystemEvent({
      eventType: 'SHUTDOWN',
      severity: 'INFO',
      source: 'Bot',
      message: reason,
      context
    })
  }

  /**
   * Log an error
   * @param {string} source - Error source
   * @param {Error} error - Error object
   * @param {Object} context - Additional context
   */
  logError(source, error, context = {}) {
    this.logSystemEvent({
      eventType: 'ERROR',
      severity: 'ERROR',
      source,
      message: error.message,
      errorStack: error.stack,
      errorCode: error.code,
      context
    })
  }

  /**
   * Log a warning
   * @param {string} source - Warning source
   * @param {string} message - Warning message
   * @param {Object} context - Additional context
   */
  logWarning(source, message, context = {}) {
    this.logSystemEvent({
      eventType: 'WARNING',
      severity: 'WARN',
      source,
      message,
      context
    })
  }

  /**
   * Log a connection event
   * @param {string} service - Service name
   * @param {boolean} connected - Connection state
   * @param {Object} context - Additional context
   */
  logConnection(service, connected, context = {}) {
    this.logSystemEvent({
      eventType: connected ? 'CONNECTED' : 'DISCONNECTED',
      severity: 'INFO',
      source: service,
      message: `${service} ${connected ? 'connected' : 'disconnected'}`,
      context
    })
  }

  /**
   * Log a successful execution
   * @param {Object} params - Execution parameters
   */
  logSuccessfulExecution(params) {
    this.logExecution({
      ...params,
      success: true
    })
  }

  /**
   * Log a failed execution
   * @param {Object} params - Execution parameters
   * @param {string} failedStage - Stage where failure occurred
   * @param {Error|Object} error - Error details
   */
  logFailedExecution(params, failedStage, error) {
    this.logExecution({
      ...params,
      success: false,
      failedStage,
      errorMessage: error.message || String(error),
      errorReason: error.reason,
      errorCode: error.code,
      revertData: error.data
    })
  }

  /**
   * Handle internal errors
   * @param {string} method - Method name
   * @param {Error} error - Error object
   * @private
   */
  _handleError(method, error) {
    if (!this._silent) {
      console.error(`[AnalyticsIntegration] Error in ${method}:`, error.message)
    }
  }

  /**
   * Flush any buffered data
   */
  flush() {
    const service = this._getService()
    if (service && typeof service.flushBuffers === 'function') {
      service.flushBuffers()
    }
  }

  /**
   * Close the analytics connection
   */
  close() {
    const service = this._getService()
    if (service && typeof service.close === 'function') {
      service.close()
    }
  }
}

// Export singleton instance for convenience
const analyticsIntegration = new AnalyticsIntegration()

module.exports = analyticsIntegration
module.exports.AnalyticsIntegration = AnalyticsIntegration
