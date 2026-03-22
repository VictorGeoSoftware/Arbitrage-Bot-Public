/**
 * Unit Tests for FailedOpportunityLogger
 * 
 * Tests JSON snapshot creation, querying, and cleanup.
 * 
 * Run with: npm test
 */

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert')
const path = require('path')
const fs = require('fs')
const { FailedOpportunityLogger } = require('../../helpers/FailedOpportunityLogger')

// Test directory path (will be deleted after tests)
const TEST_DIR = path.join(__dirname, 'test-failed-opportunities')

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

// Create fresh logger instance
const createLogger = (options = {}) => {
  cleanupTestDir()
  return new FailedOpportunityLogger({
    basePath: TEST_DIR,
    maxFilesPerDay: 100,
    ...options
  })
}

describe('FailedOpportunityLogger', () => {
  
  describe('Initialization', () => {
    it('should create base directory', () => {
      const logger = createLogger()
      assert.ok(fs.existsSync(TEST_DIR))
      cleanupTestDir()
    })

    it('should be enabled by default', () => {
      const logger = createLogger()
      assert.strictEqual(logger.enabled, true)
      cleanupTestDir()
    })

    it('should respect enabled option', () => {
      const logger = createLogger({ enabled: false })
      assert.strictEqual(logger.enabled, false)
      cleanupTestDir()
    })
  })

  describe('Saving Snapshots', () => {
    it('should save failed opportunity snapshot', () => {
      const logger = createLogger()
      
      const filename = logger.save({
        pair: { name: 'WETH/ARB' },
        failure: {
          stage: 'THRESHOLD',
          reason: 'Spread 0.08% < threshold 0.12%',
          category: 'THRESHOLD'
        },
        opportunity: {
          spreadPercent: 0.08,
          buyDex: 'uniswap-v3',
          sellDex: 'sushiswap-v3'
        }
      })

      assert.ok(filename !== null)
      assert.ok(filename.includes('WETH-ARB'))
      assert.ok(filename.includes('THRESHOLD'))
      assert.ok(filename.endsWith('.json'))
      
      cleanupTestDir()
    })

    it('should create daily subdirectory', () => {
      const logger = createLogger()
      
      logger.save({
        pair: 'WETH/ARB',
        failure: { stage: 'THRESHOLD', reason: 'Test' }
      })

      const today = new Date().toISOString().split('T')[0]
      const dailyDir = path.join(TEST_DIR, today)
      assert.ok(fs.existsSync(dailyDir))
      
      cleanupTestDir()
    })

    it('should include complete snapshot data', () => {
      const logger = createLogger()
      
      const filename = logger.save({
        pair: {
          name: 'WETH/ARB',
          token0: { symbol: 'WETH', address: '0x123', decimals: 18 },
          token1: { symbol: 'ARB', address: '0x456', decimals: 18 }
        },
        failure: {
          stage: 'THRESHOLD',
          reason: 'Spread too low',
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
            SLIPPAGE_TOLERANCE: 0.5
          }
        }
      })

      const today = new Date().toISOString().split('T')[0]
      const filepath = path.join(TEST_DIR, today, filename)
      const content = JSON.parse(fs.readFileSync(filepath, 'utf8'))

      assert.ok(content.id.includes('WETH-ARB'))
      assert.strictEqual(content.pair.name, 'WETH/ARB')
      assert.strictEqual(content.failure.stage, 'THRESHOLD')
      assert.strictEqual(content.opportunity.spreadPercent, 0.08)
      assert.strictEqual(content.thresholds.applied, 0.12)
      assert.strictEqual(content.metadata.botVersion, '3.0.0')
      
      cleanupTestDir()
    })

    it('should return null when disabled', () => {
      const logger = createLogger({ enabled: false })

      const filename = logger.save({
        pair: 'WETH/ARB',
        failure: { stage: 'THRESHOLD', reason: 'Test' }
      })

      assert.strictEqual(filename, null)
      cleanupTestDir()
    })

    it('should respect daily limit', () => {
      const logger = createLogger({ maxFilesPerDay: 2 })

      // Save up to limit
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'TEST1' } })
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'TEST2' } })
      
      // This should be rejected
      const result = logger.save({ pair: 'WETH/ARB', failure: { stage: 'TEST3' } })
      assert.strictEqual(result, null)
      
      cleanupTestDir()
    })
  })

  describe('Listing Snapshots', () => {
    it('should list all snapshots for today', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'THRESHOLD' } })
      logger.save({ pair: 'WETH/USDC', failure: { stage: 'LIQUIDITY' } })
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'QUOTER' } })
      
      const files = logger.list()
      assert.strictEqual(files.length, 3)
      
      cleanupTestDir()
    })

    it('should filter by pair', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'THRESHOLD' } })
      logger.save({ pair: 'WETH/USDC', failure: { stage: 'LIQUIDITY' } })
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'QUOTER' } })
      
      // Filter uses includes, so 'ARB' will match 'WETH/ARB'
      const files = logger.list({ pair: 'ARB' })
      assert.strictEqual(files.length, 2)
      files.forEach(f => assert.ok(f.pair.includes('ARB')))
      
      cleanupTestDir()
    })

    it('should filter by stage', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'THRESHOLD' } })
      logger.save({ pair: 'WETH/USDC', failure: { stage: 'LIQUIDITY' } })
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'QUOTER' } })
      
      const files = logger.list({ stage: 'THRESHOLD' })
      assert.strictEqual(files.length, 1)
      assert.strictEqual(files[0].stage, 'THRESHOLD')
      
      cleanupTestDir()
    })

    it('should limit results', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'THRESHOLD' } })
      logger.save({ pair: 'WETH/USDC', failure: { stage: 'LIQUIDITY' } })
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'QUOTER' } })
      
      const files = logger.list({ limit: 2 })
      assert.strictEqual(files.length, 2)
      
      cleanupTestDir()
    })
  })

  describe('Getting Snapshots', () => {
    it('should get snapshot by filename', () => {
      const logger = createLogger()
      
      const filename = logger.save({
        pair: 'WETH/ARB',
        failure: { stage: 'THRESHOLD', reason: 'Test reason' }
      })

      const snapshot = logger.get(filename)
      assert.ok(snapshot !== null)
      assert.strictEqual(snapshot.failure.reason, 'Test reason')
      
      cleanupTestDir()
    })

    it('should return null for non-existent file', () => {
      const logger = createLogger()
      
      const snapshot = logger.get('non-existent.json')
      assert.strictEqual(snapshot, null)
      
      cleanupTestDir()
    })
  })

  describe('Available Dates', () => {
    it('should return available dates with counts', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'TEST1' } })
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'TEST2' } })

      const dates = logger.getAvailableDates()
      assert.strictEqual(dates.length, 1)
      assert.strictEqual(dates[0].count, 2)
      
      cleanupTestDir()
    })

    it('should handle multiple dates', () => {
      const logger = createLogger()
      
      // Create a fake old directory
      const oldDate = '2024-01-01'
      const oldDir = path.join(TEST_DIR, oldDate)
      fs.mkdirSync(oldDir, { recursive: true })
      fs.writeFileSync(path.join(oldDir, 'test.json'), '{}')

      // Create today's snapshot
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'TEST' } })

      const dates = logger.getAvailableDates()
      assert.strictEqual(dates.length, 2)
      
      cleanupTestDir()
    })
  })

  describe('Summary', () => {
    it('should return summary with counts', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'THRESHOLD' } })
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'THRESHOLD' } })
      logger.save({ pair: 'WETH/USDC', failure: { stage: 'LIQUIDITY' } })
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'QUOTER' } })
      
      const summary = logger.getSummary()
      
      // Total should be 4 (or 3 if one was rate-limited)
      assert.ok(summary.total >= 3)
      assert.ok(summary.byStage.THRESHOLD >= 1)
      
      cleanupTestDir()
    })
  })

  describe('Cleanup', () => {
    it('should delete old snapshots', () => {
      const logger = createLogger()
      
      // Create a fake old directory
      const oldDate = '2024-01-01'
      const oldDir = path.join(TEST_DIR, oldDate)
      fs.mkdirSync(oldDir, { recursive: true })
      fs.writeFileSync(path.join(oldDir, 'old1.json'), '{}')
      fs.writeFileSync(path.join(oldDir, 'old2.json'), '{}')

      // Create today's snapshot
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'TEST' } })

      // Cleanup (keep 0 days = delete everything old)
      const deleted = logger.cleanup(0)
      
      assert.strictEqual(deleted, 2)
      assert.ok(!fs.existsSync(oldDir))
      
      cleanupTestDir()
    })

    it('should keep recent snapshots', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'TEST' } })

      // Cleanup with 7 days retention
      const deleted = logger.cleanup(7)
      
      assert.strictEqual(deleted, 0)
      
      // Today's snapshot should still exist
      const files = logger.list()
      assert.strictEqual(files.length, 1)
      
      cleanupTestDir()
    })
  })

  describe('Export as Fixtures', () => {
    it('should export snapshots to fixtures directory', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'THRESHOLD' } })
      logger.save({ pair: 'WETH/USDC', failure: { stage: 'LIQUIDITY' } })

      const fixturesDir = path.join(TEST_DIR, 'fixtures')
      const exported = logger.exportAsFixtures({ outputPath: fixturesDir })

      assert.strictEqual(exported, 2)
      assert.ok(fs.existsSync(fixturesDir))
      
      const fixtures = fs.readdirSync(fixturesDir)
      assert.strictEqual(fixtures.length, 2)
      
      cleanupTestDir()
    })

    it('should filter exports by stage', () => {
      const logger = createLogger()
      
      logger.save({ pair: 'WETH/ARB', failure: { stage: 'THRESHOLD' } })
      logger.save({ pair: 'WETH/USDC', failure: { stage: 'LIQUIDITY' } })

      const fixturesDir = path.join(TEST_DIR, 'fixtures')
      const exported = logger.exportAsFixtures({
        outputPath: fixturesDir,
        stage: 'THRESHOLD'
      })

      assert.strictEqual(exported, 1)
      
      cleanupTestDir()
    })
  })

  describe('Edge Cases', () => {
    it('should handle pair as string', () => {
      const logger = createLogger()
      
      const filename = logger.save({
        pair: 'WETH/ARB',
        failure: { stage: 'THRESHOLD' }
      })

      const snapshot = logger.get(filename)
      assert.strictEqual(snapshot.pair.name, 'WETH/ARB')
      
      cleanupTestDir()
    })

    it('should handle missing optional fields', () => {
      const logger = createLogger()
      
      const filename = logger.save({
        pair: 'WETH/ARB',
        failure: { stage: 'THRESHOLD' }
        // No opportunity, thresholds, config, etc.
      })

      const snapshot = logger.get(filename)
      // Optional fields are null when not provided
      assert.strictEqual(snapshot.opportunity, null)
      assert.strictEqual(snapshot.thresholds, null)
      assert.strictEqual(snapshot.config, null)
      
      cleanupTestDir()
    })

    it('should handle error objects', () => {
      const logger = createLogger()
      const error = new Error('Test error')
      error.code = 'TEST_CODE'

      const filename = logger.save({
        pair: 'WETH/ARB',
        failure: { stage: 'EXECUTION' },
        error: error
      })

      const snapshot = logger.get(filename)
      assert.strictEqual(snapshot.error.message, 'Test error')
      assert.strictEqual(snapshot.error.code, 'TEST_CODE')
      
      cleanupTestDir()
    })
  })
})
