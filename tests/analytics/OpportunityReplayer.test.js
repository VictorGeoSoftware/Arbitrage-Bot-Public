/**
 * Unit Tests for OpportunityReplayer
 * 
 * Tests replay functionality, analysis, and fixture generation.
 * 
 * Run with: npm test
 */

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert')
const path = require('path')
const fs = require('fs')
const { OpportunityReplayer } = require('../../helpers/OpportunityReplayer')
const { FailedOpportunityLogger } = require('../../helpers/FailedOpportunityLogger')

// Test directory for fixtures
const TEST_DIR = path.join(__dirname, 'test-replay-fixtures')

// Helper to clean up test directory
const cleanupTestDir = () => {
  try {
    if (fs.existsSync(TEST_DIR)) {
      fs.rmSync(TEST_DIR, { recursive: true })
    }
  } catch (e) {
    // Ignore cleanup errors
  }
}

// Sample snapshots for testing
const createThresholdFailureSnapshot = () => ({
  id: 'WETH-ARB_1701234567890_THRESHOLD',
  timestamp: 1701234567890,
  timestampISO: '2024-01-01T12:00:00.000Z',
  pair: {
    name: 'WETH/ARB',
    token0: { symbol: 'WETH', address: '0x123', decimals: 18 },
    token1: { symbol: 'ARB', address: '0x456', decimals: 18 }
  },
  failure: {
    stage: 'THRESHOLD',
    reason: 'Spread 0.08% < threshold 0.12%',
    category: 'THRESHOLD'
  },
  opportunity: {
    spreadPercent: 0.08,
    buyDex: 'uniswap-v3',
    sellDex: 'sushiswap-v3',
    buyPrice: '0.000234',
    sellPrice: '0.000235'
  },
  thresholds: {
    applied: 0.12,
    base: 0.05,
    gasMultiplier: 1.5,
    pairMultiplier: 1.2
  },
  config: {
    global: {
      PRICE_DIFFERENCE: 0.05,
      SLIPPAGE_TOLERANCE: 0.5,
      MIN_PROFIT_AFTER_SLIPPAGE: 0.1
    }
  },
  prices: {
    'uniswap-v3': '0.000234',
    'sushiswap-v3': '0.000235'
  },
  metadata: {
    botVersion: '3.0.0',
    network: 'arbitrum'
  }
})

const createProfitabilityFailureSnapshot = () => ({
  id: 'WETH-USDC_1701234567890_PROFITABILITY',
  timestamp: 1701234567890,
  timestampISO: '2024-01-01T12:00:00.000Z',
  pair: {
    name: 'WETH/USDC',
    token0: { symbol: 'WETH', address: '0x123', decimals: 18 },
    token1: { symbol: 'USDC', address: '0x789', decimals: 6 }
  },
  failure: {
    stage: 'PROFITABILITY',
    reason: 'Profit after slippage (0.05%) below minimum (0.1%)',
    category: 'PROFITABILITY'
  },
  opportunity: {
    spreadPercent: 0.55,
    buyDex: 'uniswap-v3',
    sellDex: 'camelot-v3'
  },
  thresholds: {
    applied: 0.15,
    base: 0.05
  },
  config: {
    global: {
      PRICE_DIFFERENCE: 0.05,
      SLIPPAGE_TOLERANCE: 0.5,
      MIN_PROFIT_AFTER_SLIPPAGE: 0.1,
      BALANCER_FLASH_LOAN_FEE: 0
    }
  },
  metadata: {
    botVersion: '3.0.0',
    network: 'arbitrum'
  }
})

const createLiquidityFailureSnapshot = () => ({
  id: 'WETH-ARB_1701234567890_LIQUIDITY',
  timestamp: 1701234567890,
  timestampISO: '2024-01-01T12:00:00.000Z',
  pair: {
    name: 'WETH/ARB'
  },
  failure: {
    stage: 'LIQUIDITY',
    reason: 'Pool utilization 45% exceeds max 30%',
    category: 'LIQUIDITY'
  },
  opportunity: {
    spreadPercent: 0.25
  },
  flashLoan: {
    amount: '1.5'
  },
  execution: {
    liquidityCheck: {
      utilizationPercent: 45
    }
  },
  metadata: {
    botVersion: '3.0.0',
    network: 'arbitrum'
  }
})

describe('OpportunityReplayer', () => {
  
  describe('Initialization', () => {
    it('should create replayer instance', () => {
      const replayer = new OpportunityReplayer()
      assert.ok(replayer)
    })

    it('should accept options', () => {
      const replayer = new OpportunityReplayer({ verbose: true })
      assert.strictEqual(replayer.verbose, true)
    })
  })

  describe('Snapshot Validation', () => {
    it('should validate valid snapshot', () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createThresholdFailureSnapshot()
      
      const result = replayer.validateSnapshot(snapshot)
      assert.strictEqual(result.valid, true)
      assert.strictEqual(result.errors.length, 0)
    })

    it('should reject null snapshot', () => {
      const replayer = new OpportunityReplayer()
      
      const result = replayer.validateSnapshot(null)
      assert.strictEqual(result.valid, false)
      assert.ok(result.errors.includes('Snapshot is null or undefined'))
    })

    it('should reject snapshot without id', () => {
      const replayer = new OpportunityReplayer()
      const snapshot = { pair: { name: 'TEST' }, failure: { stage: 'TEST' } }
      
      const result = replayer.validateSnapshot(snapshot)
      assert.strictEqual(result.valid, false)
      assert.ok(result.errors.includes('Missing snapshot ID'))
    })

    it('should reject snapshot without pair', () => {
      const replayer = new OpportunityReplayer()
      const snapshot = { id: 'test', failure: { stage: 'TEST' } }
      
      const result = replayer.validateSnapshot(snapshot)
      assert.strictEqual(result.valid, false)
      assert.ok(result.errors.includes('Missing pair data'))
    })

    it('should reject snapshot without failure', () => {
      const replayer = new OpportunityReplayer()
      const snapshot = { id: 'test', pair: { name: 'TEST' } }
      
      const result = replayer.validateSnapshot(snapshot)
      assert.strictEqual(result.valid, false)
      assert.ok(result.errors.includes('Missing failure data'))
    })
  })

  describe('Replay - Threshold Failures', () => {
    it('should analyze threshold failure correctly', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createThresholdFailureSnapshot()
      
      const result = await replayer.replay(snapshot)
      
      assert.strictEqual(result.success, true)
      assert.strictEqual(result.originalFailure.stage, 'THRESHOLD')
      assert.strictEqual(result.analysis.originalSpread, 0.08)
      assert.strictEqual(result.analysis.thresholdAnalysis.appliedThreshold, 0.12)
    })

    it('should determine threshold failure would still fail', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createThresholdFailureSnapshot()
      
      const result = await replayer.replay(snapshot)
      
      // Spread 0.08% < threshold 0.12%, should still fail
      assert.strictEqual(result.wouldPassNow, false)
      assert.ok(result.wouldPassReason.includes('still below threshold'))
    })

    it('should determine threshold failure would pass with lower threshold', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createThresholdFailureSnapshot()
      
      // Override threshold to be lower than spread
      const result = await replayer.replay(snapshot, {
        overrideThresholds: { applied: 0.05 }
      })
      
      // Spread 0.08% > threshold 0.05%, should pass now
      assert.strictEqual(result.wouldPassNow, true)
      assert.ok(result.wouldPassReason.includes('exceeds threshold'))
    })

    it('should suggest config changes for threshold failure', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createThresholdFailureSnapshot()
      
      const result = await replayer.replay(snapshot)
      
      assert.ok(result.configChangesNeeded)
      assert.ok(result.configChangesNeeded.length > 0)
      
      const priceDiffSuggestion = result.configChangesNeeded.find(s => s.setting === 'PRICE_DIFFERENCE')
      assert.ok(priceDiffSuggestion)
      assert.ok(priceDiffSuggestion.suggestedValue < snapshot.thresholds.applied)
    })
  })

  describe('Replay - Profitability Failures', () => {
    it('should analyze profitability failure correctly', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createProfitabilityFailureSnapshot()
      
      const result = await replayer.replay(snapshot)
      
      assert.strictEqual(result.success, true)
      assert.strictEqual(result.originalFailure.stage, 'PROFITABILITY')
      assert.strictEqual(result.analysis.originalSpread, 0.55)
      assert.strictEqual(result.analysis.profitabilityAnalysis.slippageTolerance, 0.5)
    })

    it('should calculate profit after costs', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createProfitabilityFailureSnapshot()
      
      const result = await replayer.replay(snapshot)
      
      // Profit after costs = 0.55 - 0.5 - 0 = 0.05
      assert.ok(Math.abs(result.analysis.profitabilityAnalysis.profitAfterCosts - 0.05) < 0.001)
    })

    it('should determine profitability failure would pass with lower slippage', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createProfitabilityFailureSnapshot()
      
      // Override slippage to be lower
      const result = await replayer.replay(snapshot, {
        overrideConfig: {
          global: { SLIPPAGE_TOLERANCE: 0.3, MIN_PROFIT_AFTER_SLIPPAGE: 0.1 }
        }
      })
      
      // Profit after costs = 0.55 - 0.3 - 0 = 0.25, which > 0.1 min
      assert.strictEqual(result.wouldPassNow, true)
    })
  })

  describe('Replay - Liquidity Failures', () => {
    it('should analyze liquidity failure correctly', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createLiquidityFailureSnapshot()
      
      const result = await replayer.replay(snapshot)
      
      assert.strictEqual(result.success, true)
      assert.strictEqual(result.originalFailure.stage, 'LIQUIDITY')
      assert.strictEqual(result.analysis.liquidityAnalysis.poolUtilization, 45)
    })

    it('should determine liquidity failure would still fail', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createLiquidityFailureSnapshot()
      
      const result = await replayer.replay(snapshot)
      
      // Utilization 45% > max 30%, should still fail
      assert.strictEqual(result.wouldPassNow, false)
      assert.ok(result.wouldPassReason.includes('exceeds limit'))
    })

    it('should suggest increasing max utilization', async () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createLiquidityFailureSnapshot()
      
      const result = await replayer.replay(snapshot)
      
      assert.ok(result.configChangesNeeded)
      const utilizationSuggestion = result.configChangesNeeded.find(
        s => s.setting === 'FLASH_LOAN_MAX_UTILIZATION'
      )
      assert.ok(utilizationSuggestion)
      assert.ok(utilizationSuggestion.suggestedValue > 45)
    })
  })

  describe('Batch Replay', () => {
    it('should replay multiple snapshots', async () => {
      const replayer = new OpportunityReplayer()
      const snapshots = [
        createThresholdFailureSnapshot(),
        createProfitabilityFailureSnapshot(),
        createLiquidityFailureSnapshot()
      ]
      
      const { results, summary } = await replayer.replayBatch(snapshots)
      
      assert.strictEqual(results.length, 3)
      assert.strictEqual(summary.total, 3)
      assert.strictEqual(summary.stillFailing, 3) // All should still fail with original config
    })

    it('should aggregate by stage', async () => {
      const replayer = new OpportunityReplayer()
      const snapshots = [
        createThresholdFailureSnapshot(),
        createThresholdFailureSnapshot(),
        createProfitabilityFailureSnapshot()
      ]
      
      const { summary } = await replayer.replayBatch(snapshots)
      
      assert.strictEqual(summary.byStage.THRESHOLD.total, 2)
      assert.strictEqual(summary.byStage.PROFITABILITY.total, 1)
    })

    it('should aggregate by pair', async () => {
      const replayer = new OpportunityReplayer()
      const snapshots = [
        createThresholdFailureSnapshot(),
        createProfitabilityFailureSnapshot()
      ]
      
      const { summary } = await replayer.replayBatch(snapshots)
      
      assert.strictEqual(summary.byPair['WETH/ARB'].total, 1)
      assert.strictEqual(summary.byPair['WETH/USDC'].total, 1)
    })
  })

  describe('Test Fixture Generation', () => {
    before(() => {
      cleanupTestDir()
    })

    after(() => {
      cleanupTestDir()
    })

    it('should create test fixture from snapshot', () => {
      const replayer = new OpportunityReplayer()
      const snapshot = createThresholdFailureSnapshot()
      
      const fixture = replayer.createTestFixture(snapshot, 'test_threshold_failure')
      
      assert.strictEqual(fixture.name, 'test_threshold_failure')
      assert.ok(fixture.description.includes('WETH/ARB'))
      assert.ok(fixture.description.includes('THRESHOLD'))
      assert.strictEqual(fixture.createdFrom, snapshot.id)
      assert.ok(fixture.input.pair)
      assert.ok(fixture.expectedFailure.stage)
    })

    it('should export snapshots as fixtures', () => {
      const replayer = new OpportunityReplayer()
      const snapshots = [
        createThresholdFailureSnapshot(),
        createProfitabilityFailureSnapshot()
      ]
      
      const count = replayer.exportAsFixtures(snapshots, TEST_DIR)
      
      assert.strictEqual(count, 2)
      assert.ok(fs.existsSync(TEST_DIR))
      
      const files = fs.readdirSync(TEST_DIR)
      assert.strictEqual(files.length, 2)
      assert.ok(files.every(f => f.endsWith('.json')))
    })

    it('should create valid JSON fixtures', () => {
      const replayer = new OpportunityReplayer()
      const snapshots = [createThresholdFailureSnapshot()]
      
      replayer.exportAsFixtures(snapshots, TEST_DIR)
      
      const files = fs.readdirSync(TEST_DIR)
      const content = fs.readFileSync(path.join(TEST_DIR, files[0]), 'utf8')
      const fixture = JSON.parse(content)
      
      assert.ok(fixture.name)
      assert.ok(fixture.input)
      assert.ok(fixture.expectedFailure)
    })
  })

  describe('Integration with FailedOpportunityLogger', () => {
    const loggerDir = path.join(__dirname, 'test-logger-integration')
    let logger

    before(() => {
      cleanupTestDir()
      if (fs.existsSync(loggerDir)) {
        fs.rmSync(loggerDir, { recursive: true })
      }
      
      logger = new FailedOpportunityLogger({
        basePath: loggerDir,
        maxFilesPerDay: 100
      })
    })

    after(() => {
      cleanupTestDir()
      if (fs.existsSync(loggerDir)) {
        fs.rmSync(loggerDir, { recursive: true })
      }
    })

    it('should replay from FailedOpportunityLogger', async () => {
      // Save some snapshots
      logger.save({
        pair: 'WETH/ARB',
        failure: { stage: 'THRESHOLD', reason: 'Test' },
        opportunity: { spreadPercent: 0.08 },
        thresholds: { applied: 0.12 }
      })
      
      logger.save({
        pair: 'WETH/USDC',
        failure: { stage: 'LIQUIDITY', reason: 'Test' }
      })

      const replayer = new OpportunityReplayer({
        failedOpportunityLogger: logger
      })

      const today = new Date().toISOString().split('T')[0]
      const { results, summary } = await replayer.replayFromDate(today)

      assert.strictEqual(summary.total, 2)
      assert.ok(results.length === 2)
    })

    it('should filter by stage when replaying', async () => {
      const replayer = new OpportunityReplayer({
        failedOpportunityLogger: logger
      })

      const today = new Date().toISOString().split('T')[0]
      const { summary } = await replayer.replayFromDate(today, {
        filterStage: 'THRESHOLD'
      })

      assert.strictEqual(summary.total, 1)
    })
  })
})
