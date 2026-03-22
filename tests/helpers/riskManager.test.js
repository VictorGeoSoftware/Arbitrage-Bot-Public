const { describe, it, beforeEach } = require('node:test')
const assert = require('node:assert')

const { RiskManager } = require('../../helpers/riskManager')

describe('RiskManager', () => {
  let riskManager
  
  beforeEach(() => {
    riskManager = new RiskManager({
      defaultMaxDailyLoss: 0.5,
      defaultMaxConsecutiveLosses: 3,
      persistState: false // Disable persistence for tests
    })
  })

  describe('setPairLimits', () => {
    it('should set custom limits for a pair', () => {
      riskManager.setPairLimits('ARB/WETH', {
        maxDailyLoss: 1.0,
        maxConsecutiveLosses: 5
      })
      
      const limits = riskManager.getPairLimits('ARB/WETH')
      
      assert.strictEqual(limits.maxDailyLoss, 1.0)
      assert.strictEqual(limits.maxConsecutiveLosses, 5)
    })

    it('should use defaults for unset pairs', () => {
      const limits = riskManager.getPairLimits('UNKNOWN/PAIR')
      
      assert.strictEqual(limits.maxDailyLoss, 0.5)
      assert.strictEqual(limits.maxConsecutiveLosses, 3)
    })
  })

  describe('recordTrade', () => {
    it('should track profitable trades', () => {
      riskManager.recordTrade('ARB/WETH', 0.1)
      
      const state = riskManager.getPairState('ARB/WETH')
      
      assert.strictEqual(state.dailyPnL, 0.1)
      assert.strictEqual(state.totalTrades, 1)
      assert.strictEqual(state.totalWins, 1)
      assert.strictEqual(state.consecutiveLosses, 0)
    })

    it('should track losing trades', () => {
      riskManager.recordTrade('ARB/WETH', -0.05)
      
      const state = riskManager.getPairState('ARB/WETH')
      
      assert.strictEqual(state.dailyPnL, -0.05)
      assert.strictEqual(state.totalLosses, 1)
      assert.strictEqual(state.consecutiveLosses, 1)
    })

    it('should reset consecutive losses on win', () => {
      riskManager.recordTrade('ARB/WETH', -0.05)
      riskManager.recordTrade('ARB/WETH', -0.05)
      riskManager.recordTrade('ARB/WETH', 0.1)
      
      const state = riskManager.getPairState('ARB/WETH')
      
      assert.strictEqual(state.consecutiveLosses, 0)
    })
  })

  describe('canTrade', () => {
    it('should allow trading for new pairs', () => {
      const result = riskManager.canTrade('NEW/PAIR')
      
      assert.strictEqual(result.allowed, true)
    })

    it('should block trading after max consecutive losses', () => {
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1) // 3rd loss
      
      const result = riskManager.canTrade('ARB/WETH')
      
      assert.strictEqual(result.allowed, false)
      assert.ok(result.reason.includes('consecutive losses'))
    })

    it('should block trading after daily loss limit exceeded', () => {
      riskManager.recordTrade('ARB/WETH', -0.3)
      riskManager.recordTrade('ARB/WETH', -0.3) // Total: -0.6, limit is -0.5
      
      const result = riskManager.canTrade('ARB/WETH')
      
      assert.strictEqual(result.allowed, false)
      assert.ok(result.reason.includes('Daily loss limit'))
    })

    it('should respect custom pair limits', () => {
      riskManager.setPairLimits('ARB/WETH', {
        maxDailyLoss: 1.0,
        maxConsecutiveLosses: 5
      })
      
      // This would exceed default limits but not custom
      riskManager.recordTrade('ARB/WETH', -0.3)
      riskManager.recordTrade('ARB/WETH', -0.3)
      riskManager.recordTrade('ARB/WETH', -0.3)
      
      const result = riskManager.canTrade('ARB/WETH')
      
      assert.strictEqual(result.allowed, true)
    })
  })

  describe('resumePair', () => {
    it('should resume a paused pair', () => {
      // Pause the pair
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
      
      assert.strictEqual(riskManager.canTrade('ARB/WETH').allowed, false)
      
      // Resume
      riskManager.resumePair('ARB/WETH')
      
      assert.strictEqual(riskManager.canTrade('ARB/WETH').allowed, true)
    })

    it('should reset consecutive losses when resuming', () => {
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
      
      riskManager.resumePair('ARB/WETH', true)
      
      const state = riskManager.getPairState('ARB/WETH')
      assert.strictEqual(state.consecutiveLosses, 0)
    })
  })

  describe('getAllStates', () => {
    it('should return all pair states', () => {
      riskManager.recordTrade('ARB/WETH', 0.1)
      riskManager.recordTrade('WETH/USDC', -0.05)
      
      const states = riskManager.getAllStates()
      
      assert.ok('ARB/WETH' in states)
      assert.ok('WETH/USDC' in states)
      assert.strictEqual(states['ARB/WETH'].dailyPnL, 0.1)
      assert.strictEqual(states['WETH/USDC'].dailyPnL, -0.05)
    })
  })

  describe('getSummary', () => {
    it('should return summary statistics', () => {
      riskManager.recordTrade('ARB/WETH', 0.1)
      riskManager.recordTrade('WETH/USDC', -0.05)
      
      // Pause one pair
      riskManager.recordTrade('PEPE/WETH', -0.1)
      riskManager.recordTrade('PEPE/WETH', -0.1)
      riskManager.recordTrade('PEPE/WETH', -0.1)
      
      const summary = riskManager.getSummary()
      
      assert.strictEqual(summary.totalPairs, 3)
      assert.strictEqual(summary.pausedPairs, 1)
      assert.strictEqual(summary.activePairs, 2)
      assert.strictEqual(summary.totalTrades, 5)
    })
  })

  describe('resetPair', () => {
    it('should reset state for a specific pair', () => {
      riskManager.recordTrade('ARB/WETH', 0.1)
      riskManager.recordTrade('ARB/WETH', 0.1)
      
      riskManager.resetPair('ARB/WETH')
      
      const state = riskManager.getPairState('ARB/WETH')
      assert.strictEqual(state.totalTrades, 0)
      assert.strictEqual(state.dailyPnL, 0)
    })
  })

  describe('events', () => {
    it('should emit pair-paused event', (t, done) => {
      riskManager.once('pair-paused', (data) => {
        assert.strictEqual(data.pairName, 'ARB/WETH')
        assert.ok(data.reason.includes('consecutive losses'))
        done()
      })
      
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
    })

    it('should emit pair-resumed event', (t, done) => {
      // First pause
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
      riskManager.recordTrade('ARB/WETH', -0.1)
      
      riskManager.once('pair-resumed', (data) => {
        assert.strictEqual(data.pairName, 'ARB/WETH')
        done()
      })
      
      riskManager.resumePair('ARB/WETH')
    })
  })
})
