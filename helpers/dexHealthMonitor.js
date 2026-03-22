/**
 * DEX Health Monitor
 * 
 * Tracks the health and reliability of each DEX:
 * - Response times
 * - Error rates
 * - Availability
 * - Circuit breaker for unhealthy DEXes
 */

const EventEmitter = require('events')

// Default configuration
const DEFAULT_CONFIG = {
  // Time window for calculating stats (5 minutes)
  statsWindowMs: 300000,
  // Error rate threshold to mark DEX as unhealthy (30%)
  errorRateThreshold: 0.3,
  // Response time threshold to mark DEX as slow (2 seconds)
  responseTimeThreshold: 2000,
  // Minimum samples before making health decisions
  minSamples: 10,
  // Circuit breaker: time to wait before retrying unhealthy DEX (1 minute)
  circuitBreakerCooldownMs: 60000,
  // Maximum consecutive errors before circuit breaker trips
  maxConsecutiveErrors: 5
}

class DexHealthMonitor extends EventEmitter {
  constructor(config = {}) {
    super()
    this.config = { ...DEFAULT_CONFIG, ...config }
    this.dexStats = new Map()
    this.circuitBreakers = new Map()
  }

  /**
   * Record a successful DEX call
   * @param {string} dexName - DEX name
   * @param {number} responseTimeMs - Response time in milliseconds
   */
  recordSuccess(dexName, responseTimeMs) {
    const stats = this._getOrCreateStats(dexName)
    const now = Date.now()
    
    stats.calls.push({
      timestamp: now,
      success: true,
      responseTimeMs
    })
    
    stats.consecutiveErrors = 0
    stats.lastSuccess = now
    
    // Prune old entries
    this._pruneOldEntries(stats)
    
    // Reset circuit breaker on success
    if (this.circuitBreakers.has(dexName)) {
      console.log(`🔌 [DexHealth] ${dexName}: Circuit breaker reset after success`)
      this.circuitBreakers.delete(dexName)
      this.emit('circuit-breaker-reset', { dexName })
    }
    
    this.dexStats.set(dexName, stats)
  }

  /**
   * Record a failed DEX call
   * @param {string} dexName - DEX name
   * @param {string} errorType - Type of error
   * @param {number} responseTimeMs - Response time before failure (optional)
   */
  recordError(dexName, errorType = 'unknown', responseTimeMs = null) {
    const stats = this._getOrCreateStats(dexName)
    const now = Date.now()
    
    stats.calls.push({
      timestamp: now,
      success: false,
      errorType,
      responseTimeMs
    })
    
    stats.consecutiveErrors++
    stats.lastError = now
    stats.lastErrorType = errorType
    
    // Prune old entries
    this._pruneOldEntries(stats)
    
    // Check if circuit breaker should trip
    if (stats.consecutiveErrors >= this.config.maxConsecutiveErrors) {
      this._tripCircuitBreaker(dexName, `${stats.consecutiveErrors} consecutive errors`)
    }
    
    this.dexStats.set(dexName, stats)
  }

  /**
   * Check if a DEX is healthy and available
   * @param {string} dexName - DEX name
   * @returns {Object} { healthy, available, reason }
   */
  isDexHealthy(dexName) {
    // Check circuit breaker first
    const breaker = this.circuitBreakers.get(dexName)
    if (breaker) {
      const elapsed = Date.now() - breaker.trippedAt
      if (elapsed < this.config.circuitBreakerCooldownMs) {
        return {
          healthy: false,
          available: false,
          reason: `Circuit breaker active (${Math.ceil((this.config.circuitBreakerCooldownMs - elapsed) / 1000)}s remaining)`,
          circuitBreakerActive: true
        }
      } else {
        // Cooldown expired, allow one attempt
        return {
          healthy: false,
          available: true,
          reason: 'Circuit breaker cooldown expired, allowing retry',
          circuitBreakerActive: true,
          retryAllowed: true
        }
      }
    }
    
    const stats = this.dexStats.get(dexName)
    if (!stats || stats.calls.length < this.config.minSamples) {
      return {
        healthy: true,
        available: true,
        reason: 'Insufficient data for health assessment'
      }
    }
    
    const health = this.getHealth(dexName)
    
    if (health.errorRate > this.config.errorRateThreshold) {
      return {
        healthy: false,
        available: true,
        reason: `High error rate: ${(health.errorRate * 100).toFixed(1)}%`,
        errorRate: health.errorRate
      }
    }
    
    if (health.avgResponseTime > this.config.responseTimeThreshold) {
      return {
        healthy: false,
        available: true,
        reason: `Slow response time: ${health.avgResponseTime.toFixed(0)}ms`,
        avgResponseTime: health.avgResponseTime
      }
    }
    
    return {
      healthy: true,
      available: true,
      reason: 'DEX is healthy'
    }
  }

  /**
   * Get detailed health metrics for a DEX
   * @param {string} dexName - DEX name
   * @returns {Object} Health metrics
   */
  getHealth(dexName) {
    const stats = this.dexStats.get(dexName)
    
    if (!stats || stats.calls.length === 0) {
      return {
        dexName,
        totalCalls: 0,
        successCount: 0,
        errorCount: 0,
        errorRate: 0,
        avgResponseTime: 0,
        consecutiveErrors: 0,
        lastSuccess: null,
        lastError: null
      }
    }
    
    const successCalls = stats.calls.filter(c => c.success)
    const errorCalls = stats.calls.filter(c => !c.success)
    
    const responseTimes = successCalls
      .filter(c => c.responseTimeMs !== null)
      .map(c => c.responseTimeMs)
    
    const avgResponseTime = responseTimes.length > 0
      ? responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length
      : 0
    
    return {
      dexName,
      totalCalls: stats.calls.length,
      successCount: successCalls.length,
      errorCount: errorCalls.length,
      errorRate: stats.calls.length > 0 ? errorCalls.length / stats.calls.length : 0,
      avgResponseTime,
      consecutiveErrors: stats.consecutiveErrors,
      lastSuccess: stats.lastSuccess,
      lastError: stats.lastError,
      lastErrorType: stats.lastErrorType
    }
  }

  /**
   * Get health status for all tracked DEXes
   * @returns {Object} Health status by DEX name
   */
  getAllHealth() {
    const result = {}
    
    for (const dexName of this.dexStats.keys()) {
      result[dexName] = {
        ...this.getHealth(dexName),
        ...this.isDexHealthy(dexName)
      }
    }
    
    return result
  }

  /**
   * Get summary statistics
   * @returns {Object} Summary stats
   */
  getSummary() {
    const allHealth = this.getAllHealth()
    const dexNames = Object.keys(allHealth)
    
    let healthyCount = 0
    let unhealthyCount = 0
    let circuitBreakerCount = 0
    
    for (const health of Object.values(allHealth)) {
      if (health.healthy) {
        healthyCount++
      } else {
        unhealthyCount++
      }
      if (health.circuitBreakerActive) {
        circuitBreakerCount++
      }
    }
    
    return {
      totalDexes: dexNames.length,
      healthyCount,
      unhealthyCount,
      circuitBreakerCount,
      dexes: allHealth
    }
  }

  /**
   * Reset stats for a DEX
   * @param {string} dexName - DEX name
   */
  resetDex(dexName) {
    this.dexStats.delete(dexName)
    this.circuitBreakers.delete(dexName)
    console.log(`🔄 [DexHealth] ${dexName}: Stats reset`)
  }

  /**
   * Reset all stats
   */
  resetAll() {
    this.dexStats.clear()
    this.circuitBreakers.clear()
    console.log('🔄 [DexHealth] All stats reset')
  }

  // Private methods

  _getOrCreateStats(dexName) {
    if (!this.dexStats.has(dexName)) {
      return {
        calls: [],
        consecutiveErrors: 0,
        lastSuccess: null,
        lastError: null,
        lastErrorType: null
      }
    }
    return this.dexStats.get(dexName)
  }

  _pruneOldEntries(stats) {
    const cutoff = Date.now() - this.config.statsWindowMs
    stats.calls = stats.calls.filter(c => c.timestamp > cutoff)
  }

  _tripCircuitBreaker(dexName, reason) {
    if (!this.circuitBreakers.has(dexName)) {
      console.log(`⚡ [DexHealth] ${dexName}: Circuit breaker TRIPPED (${reason})`)
      this.circuitBreakers.set(dexName, {
        trippedAt: Date.now(),
        reason
      })
      this.emit('circuit-breaker-tripped', { dexName, reason })
    }
  }
}

// Singleton instance
let instance = null

/**
 * Get the singleton DEX health monitor instance
 * @param {Object} config - Optional configuration
 * @returns {DexHealthMonitor}
 */
function getDexHealthMonitor(config = {}) {
  if (!instance) {
    instance = new DexHealthMonitor(config)
  }
  return instance
}

module.exports = {
  DexHealthMonitor,
  getDexHealthMonitor
}
