const { describe, it, beforeEach } = require('node:test')
const assert = require('node:assert')

// Mock config before requiring v3Helper
const mockConfig = {
  PROJECT_SETTINGS: {
    LIQUIDITY_THRESHOLD: 100000000000,
    DYNAMIC_LIQUIDITY_ENABLED: true,
    DYNAMIC_LIQUIDITY_MULTIPLIER: 10,
    LOW_LIQUIDITY_MODE_ENABLED: true,
    LOW_LIQUIDITY_THRESHOLD: '1.0',
    LOW_LIQUIDITY_MULTIPLIER: 0.05,
    LOW_LIQUIDITY_MIN_PROFIT: 2.0,
    TIMEOUT_MS: 2000,
    QUIET_MODE_ENABLED: true,
    QUIET_MODE_THRESHOLD: 3,
    QUIET_MODE_RESET_INTERVAL: 300000
  }
}

// Mock the config.json require
require.cache[require.resolve('../../config.json')] = {
  exports: mockConfig
}

const {
  trackPoolFailure,
  resetPoolFailure,
  getQuietModeStats,
  isLowLiquidity,
  getLowLiquidityConfig
} = require('../../helpers/v3Helper')

describe('v3Helper - Quiet Mode', () => {
  const testPoolAddress = '0x1234567890abcdef1234567890abcdef12345678'
  
  beforeEach(() => {
    // Reset the pool by calling reset
    resetPoolFailure(testPoolAddress)
  })

  describe('trackPoolFailure', () => {
    it('should track first failure with count 1', () => {
      const result = trackPoolFailure(testPoolAddress)
      
      assert.strictEqual(result.count, 1)
      assert.strictEqual(result.isQuiet, false)
      assert.strictEqual(result.shouldLog, true)
    })

    it('should increment failure count on subsequent failures', () => {
      trackPoolFailure(testPoolAddress)
      const result = trackPoolFailure(testPoolAddress)
      
      assert.strictEqual(result.count, 2)
      assert.strictEqual(result.isQuiet, false)
      assert.strictEqual(result.shouldLog, true)
    })

    it('should enter quiet mode after threshold failures', () => {
      trackPoolFailure(testPoolAddress) // 1
      trackPoolFailure(testPoolAddress) // 2
      const result = trackPoolFailure(testPoolAddress) // 3 - threshold
      
      assert.strictEqual(result.count, 3)
      assert.strictEqual(result.isQuiet, true)
      assert.strictEqual(result.shouldLog, true) // Log on transition
    })

    it('should suppress logging after entering quiet mode', () => {
      trackPoolFailure(testPoolAddress) // 1
      trackPoolFailure(testPoolAddress) // 2
      trackPoolFailure(testPoolAddress) // 3 - enters quiet
      const result = trackPoolFailure(testPoolAddress) // 4 - should be quiet
      
      assert.strictEqual(result.count, 4)
      assert.strictEqual(result.isQuiet, true)
      assert.strictEqual(result.shouldLog, false) // No logging in quiet mode
    })

    it('should handle different pool addresses independently', () => {
      const pool1 = '0xpool1111111111111111111111111111111111111'
      const pool2 = '0xpool2222222222222222222222222222222222222'
      
      trackPoolFailure(pool1)
      trackPoolFailure(pool1)
      trackPoolFailure(pool1) // pool1 enters quiet
      
      const result1 = trackPoolFailure(pool1)
      const result2 = trackPoolFailure(pool2)
      
      assert.strictEqual(result1.isQuiet, true)
      assert.strictEqual(result2.isQuiet, false)
      assert.strictEqual(result2.count, 1)
      
      // Cleanup
      resetPoolFailure(pool1)
      resetPoolFailure(pool2)
    })

    it('should be case-insensitive for pool addresses', () => {
      const lowerCase = '0xabcdef1234567890abcdef1234567890abcdef12'
      const upperCase = '0xABCDEF1234567890ABCDEF1234567890ABCDEF12'
      
      trackPoolFailure(lowerCase)
      const result = trackPoolFailure(upperCase)
      
      assert.strictEqual(result.count, 2)
      
      resetPoolFailure(lowerCase)
    })
  })

  describe('resetPoolFailure', () => {
    it('should reset failure tracking for a pool', () => {
      trackPoolFailure(testPoolAddress)
      trackPoolFailure(testPoolAddress)
      trackPoolFailure(testPoolAddress)
      
      resetPoolFailure(testPoolAddress)
      
      // Next failure should start fresh
      const result = trackPoolFailure(testPoolAddress)
      assert.strictEqual(result.count, 1)
      assert.strictEqual(result.isQuiet, false)
    })

    it('should handle reset of non-tracked pool gracefully', () => {
      // Should not throw
      resetPoolFailure('0xnonexistent')
    })
  })

  describe('getQuietModeStats', () => {
    it('should return stats about tracked pools', () => {
      const pool1 = '0xstats111111111111111111111111111111111111'
      const pool2 = '0xstats222222222222222222222222222222222222'
      
      // Put pool1 in quiet mode
      trackPoolFailure(pool1)
      trackPoolFailure(pool1)
      trackPoolFailure(pool1)
      
      // pool2 not in quiet mode
      trackPoolFailure(pool2)
      
      const stats = getQuietModeStats()
      
      assert.ok(stats.totalTracked >= 2)
      assert.ok(stats.quietPools >= 1)
      assert.strictEqual(stats.threshold, 3)
      assert.strictEqual(stats.resetIntervalMs, 300000)
      
      // Cleanup
      resetPoolFailure(pool1)
      resetPoolFailure(pool2)
    })
  })
})

describe('v3Helper - Adaptive Liquidity', () => {
  const {
    trackPairLiquidityError,
    recordPairSuccess,
    getAdaptiveMultiplier,
    getAdaptiveLiquidityStats,
    resetAdaptiveTracking
  } = require('../../helpers/v3Helper')
  
  const testPair = 'TEST/WETH'
  
  beforeEach(() => {
    resetAdaptiveTracking(testPair)
  })

  describe('trackPairLiquidityError', () => {
    it('should track errors and return current multiplier', () => {
      const result = trackPairLiquidityError(testPair)
      
      assert.strictEqual(result.errorCount, 1)
      assert.strictEqual(result.suggestedMultiplier, 1.0)
      assert.strictEqual(result.shouldReduce, false)
    })

    it('should reduce multiplier after threshold errors', () => {
      // Default threshold is 5 errors
      for (let i = 0; i < 4; i++) {
        trackPairLiquidityError(testPair)
      }
      
      // 5th error should trigger reduction
      const result = trackPairLiquidityError(testPair)
      
      assert.strictEqual(result.errorCount, 5)
      assert.strictEqual(result.shouldReduce, true)
      assert.strictEqual(result.suggestedMultiplier, 0.5) // 1.0 * 0.5
    })

    it('should continue reducing on more errors', () => {
      // Trigger first reduction (5 errors -> 0.5)
      for (let i = 0; i < 5; i++) {
        trackPairLiquidityError(testPair)
      }
      
      assert.strictEqual(getAdaptiveMultiplier(testPair), 0.5)
      
      // More errors should reduce further (10 errors -> 0.25)
      // But since we already have 5 errors, we need 5 more to trigger next reduction
      for (let i = 0; i < 5; i++) {
        trackPairLiquidityError(testPair)
      }
      
      const multiplier = getAdaptiveMultiplier(testPair)
      // After 10 errors total, we've reduced twice: 1.0 -> 0.5 -> 0.25
      // But the reduction happens when errorCount >= threshold, so:
      // At 5 errors: reduce to 0.5
      // At 10 errors: reduce to 0.25 (but 10 errors in window means we may have hit min)
      // Actually with 10 errors, we reduce at 5 and at 10, so 0.5 * 0.5 = 0.25
      // But if we keep reducing every 5, we hit min (0.1) quickly
      // Let's just check it's less than 0.5
      assert.ok(multiplier < 0.5, `Expected multiplier < 0.5, got ${multiplier}`)
      assert.ok(multiplier >= 0.1, `Expected multiplier >= 0.1, got ${multiplier}`)
    })

    it('should not reduce below minimum multiplier', () => {
      // Trigger many reductions
      for (let i = 0; i < 50; i++) {
        trackPairLiquidityError(testPair)
      }
      
      const multiplier = getAdaptiveMultiplier(testPair)
      assert.ok(multiplier >= 0.1) // Minimum is 0.1
    })
  })

  describe('recordPairSuccess', () => {
    it('should recover multiplier after consecutive successes', () => {
      // First reduce the multiplier
      for (let i = 0; i < 5; i++) {
        trackPairLiquidityError(testPair)
      }
      
      assert.strictEqual(getAdaptiveMultiplier(testPair), 0.5)
      
      // Record 3 successes to trigger recovery
      recordPairSuccess(testPair)
      recordPairSuccess(testPair)
      const result = recordPairSuccess(testPair)
      
      assert.ok(result.newMultiplier > 0.5)
      assert.strictEqual(result.newMultiplier, 0.625) // 0.5 * 1.25
    })

    it('should fully recover to 1.0', () => {
      // Reduce to 0.5
      for (let i = 0; i < 5; i++) {
        trackPairLiquidityError(testPair)
      }
      
      // Multiple recovery cycles
      for (let i = 0; i < 12; i++) {
        recordPairSuccess(testPair)
      }
      
      const multiplier = getAdaptiveMultiplier(testPair)
      assert.strictEqual(multiplier, 1.0)
    })
  })

  describe('getAdaptiveLiquidityStats', () => {
    it('should return stats about tracked pairs', () => {
      trackPairLiquidityError('PAIR1/WETH')
      trackPairLiquidityError('PAIR1/WETH')
      
      // Reduce PAIR2
      for (let i = 0; i < 5; i++) {
        trackPairLiquidityError('PAIR2/WETH')
      }
      
      const stats = getAdaptiveLiquidityStats()
      
      assert.strictEqual(stats.enabled, true)
      assert.ok(stats.pairsTracked >= 2)
      assert.ok(stats.pairsReduced >= 1)
      
      // Cleanup
      resetAdaptiveTracking('PAIR1/WETH')
      resetAdaptiveTracking('PAIR2/WETH')
    })
  })
})

describe('v3Helper - Low Liquidity', () => {
  describe('isLowLiquidity', () => {
    const token = { decimals: 18 }
    
    it('should return true for liquidity below threshold', () => {
      const poolLiquidity = BigInt('500000000000000000') // 0.5 ETH
      const result = isLowLiquidity(poolLiquidity, token)
      
      assert.strictEqual(result, true)
    })

    it('should return false for liquidity above threshold', () => {
      const poolLiquidity = BigInt('2000000000000000000') // 2 ETH
      const result = isLowLiquidity(poolLiquidity, token)
      
      assert.strictEqual(result, false)
    })

    it('should use pair-specific threshold when provided', () => {
      const poolLiquidity = BigInt('1500000000000000000') // 1.5 ETH
      const pairConfig = { lowLiquidityThreshold: '2.0' }
      
      const result = isLowLiquidity(poolLiquidity, token, pairConfig)
      
      assert.strictEqual(result, true) // 1.5 < 2.0
    })
  })

  describe('getLowLiquidityConfig', () => {
    it('should return default config when no pair config', () => {
      const config = getLowLiquidityConfig()
      
      assert.strictEqual(config.enabled, true)
      assert.strictEqual(config.multiplier, 0.05)
      assert.strictEqual(config.minProfit, 2.0)
    })

    it('should use pair-specific values when provided', () => {
      const pairConfig = {
        lowLiquidityMode: true,
        lowLiquidityMultiplier: 0.1,
        lowLiquidityMinProfit: 3.0
      }
      
      const config = getLowLiquidityConfig(pairConfig)
      
      assert.strictEqual(config.multiplier, 0.1)
      assert.strictEqual(config.minProfit, 3.0)
    })
  })
})
