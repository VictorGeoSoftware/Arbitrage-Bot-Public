const { describe, it, beforeEach, mock } = require('node:test')
const assert = require('node:assert')

// We need to mock the config file before requiring DynamicConfig
const mockConfig = {
  PROJECT_SETTINGS: {
    DEFAULT_FLASH_LOAN_AMOUNT: '2',
    MAX_FLASH_LOAN_AMOUNT: '15',
    MIN_FLASH_LOAN_AMOUNT: '0.1'
  },
  TRADING_PAIRS: [
    {
      name: 'ARB/WETH',
      token0: '0xtoken0',
      token1: '0xtoken1',
      enabled: true,
      slippageTolerance: 0.5,
      minPriceDifference: 0.5
    },
    {
      name: 'WETH/USDC',
      token0: '0xweth',
      token1: '0xusdc',
      enabled: true,
      slippageTolerance: 0.3,
      minPriceDifference: 0.4
    }
  ]
}

// Mock fs.readFileSync to return our mock config
const fs = require('fs')
const originalReadFileSync = fs.readFileSync
fs.readFileSync = (path, encoding) => {
  if (path.includes('config.json')) {
    return JSON.stringify(mockConfig)
  }
  return originalReadFileSync(path, encoding)
}

// Now require DynamicConfig (it will use our mocked config)
const dynamicConfig = require('../../helpers/DynamicConfig')

describe('DynamicConfig', () => {
  beforeEach(() => {
    // Reset to base config before each test
    dynamicConfig.loadBaseConfig()
    dynamicConfig.effectiveConfig = JSON.parse(JSON.stringify(dynamicConfig.baseConfig))
    dynamicConfig.pairFlashLoanRecs.clear()
    dynamicConfig.pairInfo.clear()
  })

  describe('applyPairOverlay', () => {
    // NOTE: slippageMultiplier and minPriceDifferenceMultiplier tests removed
    // Bot now uses static config values - dynamic adjustments have been removed

    it('should disable pair with pause reason', () => {
      const overlay = {
        enabled: false,
        pauseReason: 'High failure rate'
      }
      
      dynamicConfig.applyPairOverlay('ARB/WETH', overlay)
      
      const pair = dynamicConfig.getPairConfig('ARB/WETH')
      assert.strictEqual(pair.enabled, false)
      assert.strictEqual(pair.pauseReason, 'High failure rate')
    })

    it('should re-enable pair and remove pause reason', () => {
      // First disable
      dynamicConfig.applyPairOverlay('ARB/WETH', { enabled: false, pauseReason: 'Test' })
      
      // Then re-enable
      dynamicConfig.applyPairOverlay('ARB/WETH', { enabled: true })
      
      const pair = dynamicConfig.getPairConfig('ARB/WETH')
      assert.strictEqual(pair.enabled, true)
      assert.strictEqual(pair.pauseReason, undefined)
    })

    it('should not throw for non-existent pair', () => {
      const overlay = { enabled: false }
      
      // Should not throw
      dynamicConfig.applyPairOverlay('FAKE/PAIR', overlay)
      
      // Original pairs should be unchanged
      const pair = dynamicConfig.getPairConfig('ARB/WETH')
      assert.strictEqual(pair.enabled, true)
    })

    it('should emit pair:overlay-applied event when disabling', (t, done) => {
      dynamicConfig.once('pair:overlay-applied', (data) => {
        assert.strictEqual(data.pairName, 'ARB/WETH')
        assert.ok(data.changes.enabled)
        done()
      })
      
      dynamicConfig.applyPairOverlay('ARB/WETH', { enabled: false, pauseReason: 'Test' })
    })
  })

  describe('getFlashLoanRecommendation', () => {
    it('should return assistant recommendation when available', () => {
      dynamicConfig.pairFlashLoanRecs.set('ARB/WETH', {
        recommendedAmount: 0.5,
        maxAmount: 10,
        confidence: 'high',
        reason: 'Based on historical data'
      })
      
      const rec = dynamicConfig.getFlashLoanRecommendation('ARB/WETH')
      
      assert.strictEqual(rec.amount, 0.5)
      assert.strictEqual(rec.source, 'assistant')
      assert.strictEqual(rec.confidence, 'high')
    })

    it('should return default when no assistant recommendation', () => {
      const rec = dynamicConfig.getFlashLoanRecommendation('ARB/WETH')
      
      assert.strictEqual(rec.source, 'default')
      assert.strictEqual(rec.confidence, 'low')
    })
  })

  describe('getPairInfo', () => {
    it('should return stored info', () => {
      dynamicConfig.pairInfo.set('ARB/WETH', {
        enabled: true,
        pauseReason: null,
        stats: { successRate: '80%' },
        poolHealth: { healthy: true }
      })
      
      const info = dynamicConfig.getPairInfo('ARB/WETH')
      
      assert.strictEqual(info.enabled, true)
      assert.strictEqual(info.stats.successRate, '80%')
    })

    it('should return defaults for unknown pair', () => {
      const info = dynamicConfig.getPairInfo('UNKNOWN/PAIR')
      
      assert.strictEqual(info.enabled, true)
      assert.strictEqual(info.pauseReason, null)
      assert.strictEqual(info.stats, null)
    })
  })

  describe('updateOverlay with pairs', () => {
    it('should process per-pair overlays from Assistant', () => {
      // Reset config first
      dynamicConfig.loadBaseConfig()
      dynamicConfig.effectiveConfig = JSON.parse(JSON.stringify(dynamicConfig.baseConfig))
      
      const overlay = {
        pairs: {
          'ARB/WETH': {
            recommendedFlashLoanAmount: '0.75',
            flashLoanConfidence: 'high',
            stats: { successRate: '85%' }
          },
          'WETH/USDC': {
            enabled: false,
            pauseReason: 'Low volume'
          }
        }
      }
      
      dynamicConfig.updateOverlay(overlay)
      
      // Check ARB/WETH - slippage should NOT change (static config)
      const arbPair = dynamicConfig.getPairConfig('ARB/WETH')
      assert.strictEqual(arbPair.slippageTolerance, 0.5) // Unchanged from base config
      
      // Check flash loan rec was stored
      const rec = dynamicConfig.getFlashLoanRecommendation('ARB/WETH')
      assert.strictEqual(rec.source, 'assistant')
      assert.strictEqual(rec.confidence, 'high')
      
      // Check pair info was stored
      const info = dynamicConfig.getPairInfo('ARB/WETH')
      assert.strictEqual(info.stats.successRate, '85%')
      
      // Check WETH/USDC was disabled
      const usdcPair = dynamicConfig.getPairConfig('WETH/USDC')
      assert.strictEqual(usdcPair.enabled, false)
    })
  })
})
