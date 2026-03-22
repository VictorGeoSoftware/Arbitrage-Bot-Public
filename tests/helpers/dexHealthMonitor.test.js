const { describe, it, beforeEach } = require('node:test')
const assert = require('node:assert')

const { DexHealthMonitor } = require('../../helpers/dexHealthMonitor')

describe('DexHealthMonitor', () => {
  let monitor
  
  beforeEach(() => {
    monitor = new DexHealthMonitor({
      statsWindowMs: 60000, // 1 minute for testing
      errorRateThreshold: 0.3,
      responseTimeThreshold: 2000,
      minSamples: 5,
      circuitBreakerCooldownMs: 5000,
      maxConsecutiveErrors: 3
    })
  })

  describe('recordSuccess', () => {
    it('should record successful calls', () => {
      monitor.recordSuccess('Uniswap', 100)
      monitor.recordSuccess('Uniswap', 150)
      
      const health = monitor.getHealth('Uniswap')
      
      assert.strictEqual(health.totalCalls, 2)
      assert.strictEqual(health.successCount, 2)
      assert.strictEqual(health.errorCount, 0)
      assert.strictEqual(health.errorRate, 0)
    })

    it('should calculate average response time', () => {
      monitor.recordSuccess('Uniswap', 100)
      monitor.recordSuccess('Uniswap', 200)
      monitor.recordSuccess('Uniswap', 300)
      
      const health = monitor.getHealth('Uniswap')
      
      assert.strictEqual(health.avgResponseTime, 200)
    })

    it('should reset consecutive errors on success', () => {
      monitor.recordError('Uniswap', 'timeout')
      monitor.recordError('Uniswap', 'timeout')
      monitor.recordSuccess('Uniswap', 100)
      
      const health = monitor.getHealth('Uniswap')
      
      assert.strictEqual(health.consecutiveErrors, 0)
    })
  })

  describe('recordError', () => {
    it('should record failed calls', () => {
      monitor.recordError('Uniswap', 'timeout')
      monitor.recordError('Uniswap', 'rpc_error')
      
      const health = monitor.getHealth('Uniswap')
      
      assert.strictEqual(health.totalCalls, 2)
      assert.strictEqual(health.errorCount, 2)
      assert.strictEqual(health.errorRate, 1)
    })

    it('should track consecutive errors', () => {
      monitor.recordError('Uniswap', 'timeout')
      monitor.recordError('Uniswap', 'timeout')
      
      const health = monitor.getHealth('Uniswap')
      
      assert.strictEqual(health.consecutiveErrors, 2)
    })

    it('should trip circuit breaker after max consecutive errors', () => {
      monitor.recordError('Uniswap', 'timeout')
      monitor.recordError('Uniswap', 'timeout')
      monitor.recordError('Uniswap', 'timeout') // 3rd error trips breaker
      
      const healthCheck = monitor.isDexHealthy('Uniswap')
      
      assert.strictEqual(healthCheck.healthy, false)
      assert.strictEqual(healthCheck.available, false)
      assert.strictEqual(healthCheck.circuitBreakerActive, true)
    })
  })

  describe('isDexHealthy', () => {
    it('should return healthy for new DEX', () => {
      const result = monitor.isDexHealthy('NewDex')
      
      assert.strictEqual(result.healthy, true)
      assert.strictEqual(result.available, true)
    })

    it('should return unhealthy for high error rate', () => {
      // Need minSamples (5) calls
      monitor.recordError('Uniswap', 'error')
      monitor.recordError('Uniswap', 'error')
      monitor.recordSuccess('Uniswap', 100)
      monitor.recordSuccess('Uniswap', 100)
      monitor.recordSuccess('Uniswap', 100)
      
      // Reset consecutive errors to avoid circuit breaker
      monitor.recordSuccess('Uniswap', 100)
      
      // Add more errors to exceed threshold
      monitor.recordError('Uniswap', 'error')
      monitor.recordError('Uniswap', 'error')
      
      const health = monitor.getHealth('Uniswap')
      // 4 errors out of 8 = 50% error rate > 30% threshold
      
      const result = monitor.isDexHealthy('Uniswap')
      
      assert.strictEqual(result.healthy, false)
      assert.strictEqual(result.available, true) // Still available, just unhealthy
    })

    it('should return unhealthy for slow response times', () => {
      // Record slow responses
      for (let i = 0; i < 5; i++) {
        monitor.recordSuccess('SlowDex', 3000) // 3 seconds
      }
      
      const result = monitor.isDexHealthy('SlowDex')
      
      assert.strictEqual(result.healthy, false)
      assert.ok(result.reason.includes('Slow response'))
    })
  })

  describe('circuit breaker', () => {
    it('should block calls when circuit breaker is active', () => {
      // Trip the circuit breaker
      monitor.recordError('Uniswap', 'error')
      monitor.recordError('Uniswap', 'error')
      monitor.recordError('Uniswap', 'error')
      
      const result = monitor.isDexHealthy('Uniswap')
      
      assert.strictEqual(result.available, false)
      assert.ok(result.reason.includes('Circuit breaker active'))
    })

    it('should reset circuit breaker on success', () => {
      // Trip the circuit breaker
      monitor.recordError('Uniswap', 'error')
      monitor.recordError('Uniswap', 'error')
      monitor.recordError('Uniswap', 'error')
      
      // Record success
      monitor.recordSuccess('Uniswap', 100)
      
      const result = monitor.isDexHealthy('Uniswap')
      
      assert.strictEqual(result.circuitBreakerActive, undefined)
    })
  })

  describe('getAllHealth', () => {
    it('should return health for all tracked DEXes', () => {
      monitor.recordSuccess('Uniswap', 100)
      monitor.recordSuccess('Sushiswap', 150)
      monitor.recordError('Camelot', 'error')
      
      const allHealth = monitor.getAllHealth()
      
      assert.ok('Uniswap' in allHealth)
      assert.ok('Sushiswap' in allHealth)
      assert.ok('Camelot' in allHealth)
    })
  })

  describe('getSummary', () => {
    it('should return summary statistics', () => {
      monitor.recordSuccess('Uniswap', 100)
      monitor.recordSuccess('Sushiswap', 150)
      
      // Trip circuit breaker on Camelot
      monitor.recordError('Camelot', 'error')
      monitor.recordError('Camelot', 'error')
      monitor.recordError('Camelot', 'error')
      
      const summary = monitor.getSummary()
      
      assert.strictEqual(summary.totalDexes, 3)
      assert.strictEqual(summary.circuitBreakerCount, 1)
    })
  })

  describe('resetDex', () => {
    it('should reset stats for a specific DEX', () => {
      monitor.recordSuccess('Uniswap', 100)
      monitor.recordError('Uniswap', 'error')
      
      monitor.resetDex('Uniswap')
      
      const health = monitor.getHealth('Uniswap')
      
      assert.strictEqual(health.totalCalls, 0)
    })
  })
})
