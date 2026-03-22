/**
 * Unit Tests for AnalyticsService
 * 
 * Tests CRUD operations, query methods, and edge cases.
 * Uses a test database for isolation.
 * 
 * Run with: npm test
 */

const { describe, it, before, after } = require('node:test')
const assert = require('node:assert')
const path = require('path')
const fs = require('fs')
const { AnalyticsService } = require('../../services/AnalyticsService')

// Test database path (will be deleted after tests)
const TEST_DB_PATH = path.join(__dirname, 'test-analytics.db')

// Helper to clean up test database
const cleanupTestDb = () => {
  try {
    if (fs.existsSync(TEST_DB_PATH)) fs.unlinkSync(TEST_DB_PATH)
    if (fs.existsSync(TEST_DB_PATH + '-wal')) fs.unlinkSync(TEST_DB_PATH + '-wal')
    if (fs.existsSync(TEST_DB_PATH + '-shm')) fs.unlinkSync(TEST_DB_PATH + '-shm')
  } catch (e) {
    // Ignore cleanup errors
  }
}

// Create fresh analytics instance
const createAnalytics = () => {
  cleanupTestDb()
  const analytics = new AnalyticsService({
    dbPath: TEST_DB_PATH,
    batchSize: 5,
    flushInterval: 100000
  })
  analytics.initialize()
  return analytics
}

describe('AnalyticsService', () => {
  
  describe('Initialization', () => {
    it('should initialize successfully', () => {
      const analytics = createAnalytics()
      assert.strictEqual(analytics.initialized, true)
      analytics.close()
      cleanupTestDb()
    })

    it('should create all tables', () => {
      const analytics = createAnalytics()
      const tables = analytics.db.prepare(`
        SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
      `).all()
      
      const tableNames = tables.map(t => t.name)
      assert.ok(tableNames.includes('funnel_events'))
      assert.ok(tableNames.includes('opportunities'))
      assert.ok(tableNames.includes('executions'))
      assert.ok(tableNames.includes('rejections'))
      assert.ok(tableNames.includes('price_snapshots'))
      assert.ok(tableNames.includes('config_snapshots'))
      assert.ok(tableNames.includes('system_events'))
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Funnel Events', () => {
    it('should log funnel event', () => {
      const analytics = createAnalytics()
      
      analytics.logFunnelEvent({
        pair: 'WETH/ARB',
        stage: 'OPPORTUNITY',
        passed: true,
        spreadPercent: 0.15,
        buyDex: 'uniswap-v3',
        sellDex: 'sushiswap-v3'
      })

      const events = analytics.db.prepare('SELECT * FROM funnel_events').all()
      assert.strictEqual(events.length, 1)
      assert.strictEqual(events[0].pair, 'WETH/ARB')
      assert.strictEqual(events[0].stage, 'OPPORTUNITY')
      assert.strictEqual(events[0].passed, 1)
      assert.ok(Math.abs(events[0].spread_percent - 0.15) < 0.001)
      
      analytics.close()
      cleanupTestDb()
    })

    it('should log rejection with reason', () => {
      const analytics = createAnalytics()
      
      analytics.logFunnelEvent({
        pair: 'WETH/USDC',
        stage: 'THRESHOLD',
        passed: false,
        spreadPercent: 0.08,
        thresholdPercent: 0.12,
        rejectionReason: 'Spread 0.08% < threshold 0.12%',
        rejectionCategory: 'THRESHOLD'
      })

      const events = analytics.db.prepare('SELECT * FROM funnel_events').all()
      assert.strictEqual(events[0].passed, 0)
      assert.strictEqual(events[0].rejection_reason, 'Spread 0.08% < threshold 0.12%')
      assert.strictEqual(events[0].rejection_category, 'THRESHOLD')
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Opportunities', () => {
    it('should log opportunity', () => {
      const analytics = createAnalytics()
      
      analytics.logOpportunity({
        pair: 'WETH/ARB',
        spreadPercent: 0.25,
        buyDex: 'uniswap-v3',
        sellDex: 'camelot-v3',
        buyPrice: '0.000234',
        sellPrice: '0.000235',
        buyFeeBps: 500,
        sellFeeBps: 3000,
        outcome: 'EXECUTED',
        finalStage: 'EXECUTION'
      })

      const opportunities = analytics.db.prepare('SELECT * FROM opportunities').all()
      assert.strictEqual(opportunities.length, 1)
      assert.ok(Math.abs(opportunities[0].spread_percent - 0.25) < 0.001)
      assert.strictEqual(opportunities[0].outcome, 'EXECUTED')
      
      analytics.close()
      cleanupTestDb()
    })

    it('should query opportunities with filters', () => {
      const analytics = createAnalytics()
      
      analytics.logOpportunity({
        pair: 'WETH/ARB',
        spreadPercent: 0.25,
        buyDex: 'uniswap-v3',
        sellDex: 'sushiswap-v3',
        buyPrice: '0.000234',
        sellPrice: '0.000235',
        outcome: 'EXECUTED'
      })
      
      analytics.logOpportunity({
        pair: 'WETH/USDC',
        spreadPercent: 0.10,
        buyDex: 'uniswap-v3',
        sellDex: 'camelot-v3',
        buyPrice: '1800.00',
        sellPrice: '1801.80',
        outcome: 'REJECTED',
        finalStage: 'THRESHOLD'
      })

      // Query all
      const all = analytics.getOpportunities()
      assert.strictEqual(all.length, 2)

      // Query by pair
      const wethArb = analytics.getOpportunities({ pair: 'WETH/ARB' })
      assert.strictEqual(wethArb.length, 1)
      assert.strictEqual(wethArb[0].pair, 'WETH/ARB')

      // Query by outcome
      const rejected = analytics.getOpportunities({ outcome: 'REJECTED' })
      assert.strictEqual(rejected.length, 1)
      assert.strictEqual(rejected[0].outcome, 'REJECTED')
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Executions', () => {
    it('should log successful execution', () => {
      const analytics = createAnalytics()
      
      analytics.logExecution({
        pair: 'WETH/ARB',
        mode: 'SHADOW',
        buyDex: 'uniswap-v3',
        sellDex: 'sushiswap-v3',
        buyFeeBps: 500,
        sellFeeBps: 3000,
        flashLoanAmount: '0.5',
        flashLoanToken: 'WETH',
        success: true,
        estimatedProfit: '0.001',
        estimatedProfitPercent: 0.2,
        gasEstimate: 350000,
        gasCostEth: '0.0001'
      })

      const executions = analytics.db.prepare('SELECT * FROM executions').all()
      assert.strictEqual(executions.length, 1)
      assert.strictEqual(executions[0].success, 1)
      assert.strictEqual(executions[0].mode, 'SHADOW')
      assert.ok(Math.abs(executions[0].estimated_profit_percent - 0.2) < 0.001)
      
      analytics.close()
      cleanupTestDb()
    })

    it('should log failed execution with error details', () => {
      const analytics = createAnalytics()
      
      analytics.logExecution({
        pair: 'WETH/ARB',
        mode: 'SHADOW',
        buyDex: 'uniswap-v3',
        sellDex: 'sushiswap-v3',
        flashLoanAmount: '0.5',
        flashLoanToken: 'WETH',
        success: false,
        failedStage: 'QUOTER',
        errorMessage: 'Too little received',
        errorCode: 'CALL_EXCEPTION'
      })

      const executions = analytics.db.prepare('SELECT * FROM executions').all()
      assert.strictEqual(executions[0].success, 0)
      assert.strictEqual(executions[0].failed_stage, 'QUOTER')
      assert.strictEqual(executions[0].error_message, 'Too little received')
      
      analytics.close()
      cleanupTestDb()
    })

    it('should query executions by success status', () => {
      const analytics = createAnalytics()
      
      analytics.logExecution({
        pair: 'WETH/ARB',
        mode: 'SHADOW',
        buyDex: 'uniswap-v3',
        sellDex: 'sushiswap-v3',
        flashLoanAmount: '0.5',
        flashLoanToken: 'WETH',
        success: true
      })
      
      analytics.logExecution({
        pair: 'WETH/USDC',
        mode: 'SHADOW',
        buyDex: 'uniswap-v3',
        sellDex: 'camelot-v3',
        flashLoanAmount: '0.3',
        flashLoanToken: 'WETH',
        success: false,
        failedStage: 'LIQUIDITY'
      })

      const successful = analytics.getExecutions({ success: true })
      assert.strictEqual(successful.length, 1)
      assert.strictEqual(successful[0].pair, 'WETH/ARB')

      const failed = analytics.getExecutions({ success: false })
      assert.strictEqual(failed.length, 1)
      assert.strictEqual(failed[0].pair, 'WETH/USDC')
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Rejections', () => {
    it('should log rejection with config context', () => {
      const analytics = createAnalytics()
      
      analytics.logRejection({
        pair: 'WETH/ARB',
        stage: 'THRESHOLD',
        category: 'THRESHOLD',
        spreadPercent: 0.08,
        thresholdPercent: 0.12,
        shortfallPercent: 0.04,
        reason: 'Spread 0.08% < threshold 0.12%',
        configPriceDiff: 0.05,
        configSlippage: 0.5,
        gasMultiplier: 1.5,
        pairMultiplier: 1.2
      })

      const rejections = analytics.db.prepare('SELECT * FROM rejections').all()
      assert.strictEqual(rejections.length, 1)
      assert.ok(Math.abs(rejections[0].shortfall_percent - 0.04) < 0.001)
      assert.ok(Math.abs(rejections[0].gas_multiplier - 1.5) < 0.001)
      
      analytics.close()
      cleanupTestDb()
    })

    it('should get rejection statistics', () => {
      const analytics = createAnalytics()
      
      analytics.logRejection({
        pair: 'WETH/ARB',
        stage: 'THRESHOLD',
        category: 'THRESHOLD',
        spreadPercent: 0.08,
        thresholdPercent: 0.12,
        reason: 'Below threshold'
      })
      
      analytics.logRejection({
        pair: 'WETH/ARB',
        stage: 'THRESHOLD',
        category: 'THRESHOLD',
        spreadPercent: 0.09,
        thresholdPercent: 0.12,
        reason: 'Below threshold'
      })
      
      analytics.logRejection({
        pair: 'WETH/USDC',
        stage: 'LIQUIDITY',
        category: 'LIQUIDITY',
        reason: 'Insufficient liquidity'
      })

      const stats = analytics.getRejectionStats({ since: 0 })
      assert.strictEqual(stats.length, 2) // Two categories
      
      const thresholdStats = stats.find(s => s.category === 'THRESHOLD')
      assert.strictEqual(thresholdStats.count, 2)
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Price Snapshots (Buffered)', () => {
    it('should buffer price snapshots', () => {
      const analytics = createAnalytics()
      
      analytics.logPriceSnapshot({
        pair: 'WETH/ARB',
        dex: 'uniswap-v3',
        price: '0.000234',
        feeBps: 500
      })

      // Should be in buffer, not in DB yet
      const inDb = analytics.db.prepare('SELECT * FROM price_snapshots').all()
      assert.strictEqual(inDb.length, 0)
      assert.strictEqual(analytics.buffers.priceSnapshots.length, 1)
      
      analytics.close()
      cleanupTestDb()
    })

    it('should flush buffer when batch size reached', () => {
      const analytics = createAnalytics()
      
      // Log batch size number of snapshots (5)
      for (let i = 0; i < 5; i++) {
        analytics.logPriceSnapshot({
          pair: 'WETH/ARB',
          dex: `dex-${i}`,
          price: `0.00023${i}`
        })
      }

      // Should have flushed to DB
      const inDb = analytics.db.prepare('SELECT * FROM price_snapshots').all()
      assert.strictEqual(inDb.length, 5)
      assert.strictEqual(analytics.buffers.priceSnapshots.length, 0)
      
      analytics.close()
      cleanupTestDb()
    })

    it('should flush buffer on manual flush', () => {
      const analytics = createAnalytics()
      
      analytics.logPriceSnapshot({
        pair: 'WETH/ARB',
        dex: 'uniswap-v3',
        price: '0.000234'
      })

      analytics.flushBuffers()

      const inDb = analytics.db.prepare('SELECT * FROM price_snapshots').all()
      assert.strictEqual(inDb.length, 1)
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Config Snapshots', () => {
    it('should log config snapshot', () => {
      const analytics = createAnalytics()
      
      analytics.logConfigSnapshot({
        trigger: 'STARTUP',
        priceDifference: 0.05,
        slippageTolerance: 0.5,
        minProfitAfterSlippage: 0.1,
        gasLimit: 600000,
        tradingEnabled: true,
        gasTier: 'normal',
        gasMultiplier: 1.0
      })

      const snapshots = analytics.db.prepare('SELECT * FROM config_snapshots').all()
      assert.strictEqual(snapshots.length, 1)
      assert.strictEqual(snapshots[0].trigger, 'STARTUP')
      assert.strictEqual(snapshots[0].trading_enabled, 1)
      
      analytics.close()
      cleanupTestDb()
    })

    it('should store pair overrides as JSON', () => {
      const analytics = createAnalytics()
      
      analytics.logConfigSnapshot({
        trigger: 'ASSISTANT_UPDATE',
        tradingEnabled: true,
        pairOverrides: {
          'WETH/ARB': { slippageMultiplier: 1.2 },
          'WETH/USDC': { slippageMultiplier: 0.8 }
        }
      })

      const snapshots = analytics.db.prepare('SELECT * FROM config_snapshots').all()
      const overrides = JSON.parse(snapshots[0].pair_overrides)
      assert.strictEqual(overrides['WETH/ARB'].slippageMultiplier, 1.2)
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('System Events', () => {
    it('should log system event', () => {
      const analytics = createAnalytics()
      
      analytics.logSystemEvent({
        eventType: 'STARTUP',
        severity: 'INFO',
        source: 'Bot',
        message: 'Arbitrage bot started'
      })

      const events = analytics.db.prepare('SELECT * FROM system_events').all()
      assert.strictEqual(events.length, 1)
      assert.strictEqual(events[0].event_type, 'STARTUP')
      assert.strictEqual(events[0].severity, 'INFO')
      
      analytics.close()
      cleanupTestDb()
    })

    it('should log error with stack trace', () => {
      const analytics = createAnalytics()
      const error = new Error('Test error')
      
      analytics.logSystemEvent({
        eventType: 'ERROR',
        severity: 'ERROR',
        source: 'FlashLoanExecutor',
        message: error.message,
        errorStack: error.stack,
        errorCode: 'TEST_ERROR'
      })

      const events = analytics.db.prepare('SELECT * FROM system_events').all()
      assert.ok(events[0].error_stack.includes('Test error'))
      assert.strictEqual(events[0].error_code, 'TEST_ERROR')
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Dashboard Summary', () => {
    it('should return complete dashboard summary', () => {
      const analytics = createAnalytics()
      
      analytics.logOpportunity({
        pair: 'WETH/ARB',
        spreadPercent: 0.25,
        buyDex: 'uniswap-v3',
        sellDex: 'sushiswap-v3',
        buyPrice: '0.000234',
        sellPrice: '0.000235',
        outcome: 'EXECUTED'
      })
      
      analytics.logOpportunity({
        pair: 'WETH/USDC',
        spreadPercent: 0.10,
        buyDex: 'uniswap-v3',
        sellDex: 'camelot-v3',
        buyPrice: '1800.00',
        sellPrice: '1801.80',
        outcome: 'REJECTED'
      })

      analytics.logExecution({
        pair: 'WETH/ARB',
        mode: 'SHADOW',
        buyDex: 'uniswap-v3',
        sellDex: 'sushiswap-v3',
        flashLoanAmount: '0.5',
        flashLoanToken: 'WETH',
        success: true
      })

      analytics.logRejection({
        pair: 'WETH/USDC',
        stage: 'THRESHOLD',
        category: 'THRESHOLD',
        reason: 'Below threshold'
      })

      const summary = analytics.getDashboardSummary({ since: 0 })
      
      assert.strictEqual(summary.opportunities.total, 2)
      assert.strictEqual(summary.opportunities.executed, 1)
      assert.strictEqual(summary.opportunities.rejected, 1)
      assert.strictEqual(summary.executions.total, 1)
      assert.strictEqual(summary.executions.successful, 1)
      assert.strictEqual(summary.topRejections.length, 1)
      assert.strictEqual(summary.topRejections[0].category, 'THRESHOLD')
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Cleanup', () => {
    it('should delete old records', () => {
      const analytics = createAnalytics()
      
      // Insert old record (simulate by directly inserting with old timestamp)
      const oldTimestamp = Date.now() - (10 * 24 * 60 * 60 * 1000) // 10 days ago
      
      analytics.db.prepare(`
        INSERT INTO funnel_events (timestamp, pair, stage, passed)
        VALUES (?, 'OLD/PAIR', 'TEST', 1)
      `).run(oldTimestamp)

      // Insert recent record
      analytics.logFunnelEvent({
        pair: 'NEW/PAIR',
        stage: 'TEST',
        passed: true
      })

      // Cleanup records older than 7 days
      const deleted = analytics.cleanup(7 * 24 * 60 * 60 * 1000)
      assert.ok(deleted > 0)

      // Verify old record is gone, new record remains
      const remaining = analytics.db.prepare('SELECT * FROM funnel_events').all()
      assert.strictEqual(remaining.length, 1)
      assert.strictEqual(remaining[0].pair, 'NEW/PAIR')
      
      analytics.close()
      cleanupTestDb()
    })
  })

  describe('Statistics', () => {
    it('should track insert count', () => {
      const analytics = createAnalytics()
      
      analytics.logFunnelEvent({ pair: 'TEST', stage: 'TEST', passed: true })
      analytics.logFunnelEvent({ pair: 'TEST', stage: 'TEST', passed: true })
      
      const stats = analytics.getStats()
      assert.strictEqual(stats.inserts, 2)
      
      analytics.close()
      cleanupTestDb()
    })

    it('should track query count', () => {
      const analytics = createAnalytics()
      
      analytics.getOpportunities()
      analytics.getExecutions()
      
      const stats = analytics.getStats()
      assert.strictEqual(stats.queries, 2)
      
      analytics.close()
      cleanupTestDb()
    })
  })
})
