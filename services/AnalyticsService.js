/**
 * AnalyticsService - Centralized analytics data collection and querying
 * 
 * Stores all arbitrage bot telemetry in SQLite for:
 * - Funnel analysis (where opportunities are lost)
 * - Execution tracking (shadow and live trades)
 * - Price history
 * - Config impact analysis
 * - System events
 * 
 * @module services/AnalyticsService
 */

const Database = require('better-sqlite3')
const path = require('path')
const fs = require('fs')
const EventEmitter = require('events')

class AnalyticsService extends EventEmitter {
  constructor(options = {}) {
    super()
    
    this.dbPath = options.dbPath || path.join(__dirname, '../analytics.db')
    this.db = null
    this.initialized = false
    
    // Batch insert buffers for performance
    this.buffers = {
      funnelEvents: [],
      priceSnapshots: []
    }
    this.batchSize = options.batchSize || 50
    this.flushInterval = options.flushInterval || 5000 // 5 seconds
    
    // Stats
    this.stats = {
      inserts: 0,
      queries: 0,
      errors: 0,
      duplicatesSkipped: 0
    }
    
    // Deduplication cache for opportunities (prevents logging same opportunity multiple times)
    // Key: "pair-buyDex-sellDex-spreadRounded" -> timestamp of last log
    this.opportunityDedupeCache = new Map()
    this.dedupeCooldownMs = options.dedupeCooldownMs || 5000 // 5 second cooldown
  }

  /**
   * Initialize the database and create tables
   */
  initialize() {
    if (this.initialized) return
    
    try {
      this.db = new Database(this.dbPath)
      
      // Enable WAL mode for better concurrent performance
      this.db.pragma('journal_mode = WAL')
      this.db.pragma('synchronous = NORMAL')
      
      this._createTables()
      this._createIndexes()
      this._prepareStatements()
      
      // Start batch flush interval
      this._startFlushInterval()
      
      this.initialized = true
      console.log(`[AnalyticsService] Initialized database at ${this.dbPath}`)
      
    } catch (error) {
      console.error(`[AnalyticsService] Failed to initialize: ${error.message}`)
      this.stats.errors++
      throw error
    }
  }

  /**
   * Create all database tables
   * @private
   */
  _createTables() {
    // 1. Funnel Events - Core funnel tracking
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS funnel_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        pair TEXT NOT NULL,
        stage TEXT NOT NULL,
        passed INTEGER NOT NULL,
        
        spread_percent REAL,
        threshold_percent REAL,
        buy_dex TEXT,
        sell_dex TEXT,
        buy_price TEXT,
        sell_price TEXT,
        flash_loan_amount TEXT,
        
        rejection_reason TEXT,
        rejection_category TEXT,
        
        duration_ms INTEGER
      )
    `)

    // 2. Opportunities - Detected spreads
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS opportunities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        pair TEXT NOT NULL,
        
        spread_percent REAL NOT NULL,
        buy_dex TEXT NOT NULL,
        sell_dex TEXT NOT NULL,
        buy_price TEXT NOT NULL,
        sell_price TEXT NOT NULL,
        buy_fee_bps INTEGER,
        sell_fee_bps INTEGER,
        
        outcome TEXT NOT NULL,
        final_stage TEXT
      )
    `)

    // 3. Executions - Trade attempts (shadow & real)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS executions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        pair TEXT NOT NULL,
        mode TEXT NOT NULL,
        
        buy_dex TEXT NOT NULL,
        sell_dex TEXT NOT NULL,
        buy_fee_bps INTEGER,
        sell_fee_bps INTEGER,
        
        flash_loan_amount TEXT NOT NULL,
        flash_loan_token TEXT NOT NULL,
        
        success INTEGER NOT NULL,
        failed_stage TEXT,
        
        estimated_profit TEXT,
        estimated_profit_percent REAL,
        profit_after_slippage_percent REAL,
        
        gas_estimate INTEGER,
        gas_cost_eth TEXT,
        
        error_message TEXT,
        error_reason TEXT,
        error_code TEXT,
        revert_data TEXT,
        
        pool1_utilization_percent REAL,
        pool2_utilization_percent REAL,
        
        tx_hash TEXT
      )
    `)

    // 4. Rejections - Detailed rejection tracking
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS rejections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        pair TEXT NOT NULL,
        stage TEXT NOT NULL,
        category TEXT NOT NULL,
        
        spread_percent REAL,
        threshold_percent REAL,
        shortfall_percent REAL,
        
        reason TEXT NOT NULL,
        
        config_price_diff REAL,
        config_slippage REAL,
        config_min_profit REAL,
        gas_multiplier REAL,
        pair_multiplier REAL
      )
    `)

    // 5. Price Snapshots - Price history
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS price_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        pair TEXT NOT NULL,
        dex TEXT NOT NULL,
        
        price TEXT NOT NULL,
        liquidity TEXT,
        fee_bps INTEGER,
        
        from_cache INTEGER DEFAULT 0,
        pre_flight_passed INTEGER
      )
    `)

    // 6. Config Snapshots - Config state at decision points
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS config_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        trigger TEXT NOT NULL,
        
        price_difference REAL,
        slippage_tolerance REAL,
        min_profit_after_slippage REAL,
        gas_limit INTEGER,
        gas_price REAL,
        flash_loan_max_utilization INTEGER,
        
        trading_enabled INTEGER,
        circuit_breaker_active INTEGER,
        gas_tier TEXT,
        gas_multiplier REAL,
        regime TEXT,
        position_limit_multiplier REAL,
        
        pair_overrides TEXT
      )
    `)

    // 7. System Events - Bot lifecycle & errors
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS system_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        severity TEXT NOT NULL,
        
        source TEXT,
        message TEXT NOT NULL,
        
        error_stack TEXT,
        error_code TEXT,
        
        context TEXT
      )
    `)
  }

  /**
   * Create database indexes for query performance
   * @private
   */
  _createIndexes() {
    // Funnel events indexes
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_funnel_pair_time ON funnel_events(pair, timestamp)`)
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_funnel_stage ON funnel_events(stage, passed)`)
    
    // Opportunities indexes
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_opp_pair_time ON opportunities(pair, timestamp)`)
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_opp_spread ON opportunities(spread_percent DESC)`)
    
    // Executions indexes
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_exec_pair_time ON executions(pair, timestamp)`)
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_exec_success ON executions(success, failed_stage)`)
    
    // Rejections indexes
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_rej_category ON rejections(category, timestamp)`)
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_rej_pair ON rejections(pair, timestamp)`)
    
    // Price snapshots indexes
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_price_pair_dex_time ON price_snapshots(pair, dex, timestamp)`)
    
    // Config snapshots indexes
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_config_time ON config_snapshots(timestamp)`)
    
    // System events indexes
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_sys_type_time ON system_events(event_type, timestamp)`)
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_sys_severity ON system_events(severity, timestamp)`)
  }

  /**
   * Prepare frequently used SQL statements for performance
   * @private
   */
  _prepareStatements() {
    this.stmts = {
      insertFunnelEvent: this.db.prepare(`
        INSERT INTO funnel_events (
          timestamp, pair, stage, passed, spread_percent, threshold_percent,
          buy_dex, sell_dex, buy_price, sell_price, flash_loan_amount,
          rejection_reason, rejection_category, duration_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      
      insertOpportunity: this.db.prepare(`
        INSERT INTO opportunities (
          timestamp, pair, spread_percent, buy_dex, sell_dex,
          buy_price, sell_price, buy_fee_bps, sell_fee_bps, outcome, final_stage
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      
      insertExecution: this.db.prepare(`
        INSERT INTO executions (
          timestamp, pair, mode, buy_dex, sell_dex, buy_fee_bps, sell_fee_bps,
          flash_loan_amount, flash_loan_token, success, failed_stage,
          estimated_profit, estimated_profit_percent, profit_after_slippage_percent,
          gas_estimate, gas_cost_eth, error_message, error_reason, error_code,
          revert_data, pool1_utilization_percent, pool2_utilization_percent, tx_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      
      insertRejection: this.db.prepare(`
        INSERT INTO rejections (
          timestamp, pair, stage, category, spread_percent, threshold_percent,
          shortfall_percent, reason, config_price_diff, config_slippage,
          config_min_profit, gas_multiplier, pair_multiplier
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      
      insertPriceSnapshot: this.db.prepare(`
        INSERT INTO price_snapshots (
          timestamp, pair, dex, price, liquidity, fee_bps, from_cache, pre_flight_passed
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `),
      
      insertConfigSnapshot: this.db.prepare(`
        INSERT INTO config_snapshots (
          timestamp, trigger, price_difference, slippage_tolerance,
          min_profit_after_slippage, gas_limit, gas_price, flash_loan_max_utilization,
          trading_enabled, circuit_breaker_active, gas_tier, gas_multiplier,
          regime, position_limit_multiplier, pair_overrides
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      
      insertSystemEvent: this.db.prepare(`
        INSERT INTO system_events (
          timestamp, event_type, severity, source, message, error_stack, error_code, context
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
    }
  }

  /**
   * Start periodic buffer flush
   * @private
   */
  _startFlushInterval() {
    this.flushTimer = setInterval(() => {
      this.flushBuffers()
    }, this.flushInterval)
  }

  /**
   * Clean old entries from deduplication cache
   * @private
   */
  _cleanDedupeCache() {
    const now = Date.now()
    const expiry = this.dedupeCooldownMs * 2 // Keep entries for 2x cooldown period
    
    for (const [key, timestamp] of this.opportunityDedupeCache.entries()) {
      if (now - timestamp > expiry) {
        this.opportunityDedupeCache.delete(key)
      }
    }
  }

  // ============ INSERT METHODS ============

  /**
   * Log a funnel event
   * @param {Object} data - Funnel event data
   */
  logFunnelEvent(data) {
    if (!this.initialized) return
    
    try {
      this.stmts.insertFunnelEvent.run(
        data.timestamp || Date.now(),
        data.pair,
        data.stage,
        data.passed ? 1 : 0,
        data.spreadPercent || null,
        data.thresholdPercent || null,
        data.buyDex || null,
        data.sellDex || null,
        data.buyPrice || null,
        data.sellPrice || null,
        data.flashLoanAmount || null,
        data.rejectionReason || null,
        data.rejectionCategory || null,
        data.durationMs || null
      )
      this.stats.inserts++
      this.emit('funnel_event', data)
    } catch (error) {
      console.error(`[AnalyticsService] Failed to log funnel event: ${error.message}`)
      this.stats.errors++
    }
  }

  /**
   * Log an opportunity
   * @param {Object} data - Opportunity data
   */
  logOpportunity(data) {
    if (!this.initialized) return
    
    try {
      // Deduplication: Skip if same opportunity was logged recently
      const spreadRounded = Math.round((data.spreadPercent || 0) * 100) / 100 // Round to 2 decimals
      const dedupeKey = `${data.pair}-${data.buyDex}-${data.sellDex}-${spreadRounded}`
      const lastLogged = this.opportunityDedupeCache.get(dedupeKey)
      const now = Date.now()
      
      if (lastLogged && (now - lastLogged) < this.dedupeCooldownMs) {
        this.stats.duplicatesSkipped++
        return // Skip duplicate
      }
      
      // Update cache
      this.opportunityDedupeCache.set(dedupeKey, now)
      
      // Clean old entries periodically (every 100 inserts)
      if (this.stats.inserts % 100 === 0) {
        this._cleanDedupeCache()
      }
      
      this.stmts.insertOpportunity.run(
        data.timestamp || Date.now(),
        data.pair,
        data.spreadPercent,
        data.buyDex,
        data.sellDex,
        data.buyPrice,
        data.sellPrice,
        data.buyFeeBps || null,
        data.sellFeeBps || null,
        data.outcome,
        data.finalStage || null
      )
      this.stats.inserts++
      this.emit('opportunity', data)
    } catch (error) {
      console.error(`[AnalyticsService] Failed to log opportunity: ${error.message}`)
      this.stats.errors++
    }
  }

  /**
   * Log an execution attempt
   * @param {Object} data - Execution data
   */
  logExecution(data) {
    if (!this.initialized) return
    
    try {
      this.stmts.insertExecution.run(
        data.timestamp || Date.now(),
        data.pair,
        data.mode,
        data.buyDex,
        data.sellDex,
        data.buyFeeBps || null,
        data.sellFeeBps || null,
        data.flashLoanAmount,
        data.flashLoanToken,
        data.success ? 1 : 0,
        data.failedStage || null,
        data.estimatedProfit || null,
        data.estimatedProfitPercent || null,
        data.profitAfterSlippagePercent || null,
        data.gasEstimate || null,
        data.gasCostEth || null,
        data.errorMessage || null,
        data.errorReason || null,
        data.errorCode || null,
        data.revertData || null,
        data.pool1UtilizationPercent || null,
        data.pool2UtilizationPercent || null,
        data.txHash || null
      )
      this.stats.inserts++
      this.emit('execution', data)
    } catch (error) {
      console.error(`[AnalyticsService] Failed to log execution: ${error.message}`)
      this.stats.errors++
    }
  }

  /**
   * Log a rejection
   * @param {Object} data - Rejection data
   */
  logRejection(data) {
    if (!this.initialized) return
    
    try {
      this.stmts.insertRejection.run(
        data.timestamp || Date.now(),
        data.pair,
        data.stage,
        data.category,
        data.spreadPercent || null,
        data.thresholdPercent || null,
        data.shortfallPercent || null,
        data.reason,
        data.configPriceDiff || null,
        data.configSlippage || null,
        data.configMinProfit || null,
        data.gasMultiplier || null,
        data.pairMultiplier || null
      )
      this.stats.inserts++
      this.emit('rejection', data)
    } catch (error) {
      console.error(`[AnalyticsService] Failed to log rejection: ${error.message}`)
      this.stats.errors++
    }
  }

  /**
   * Log a price snapshot (buffered for performance)
   * @param {Object} data - Price snapshot data
   */
  logPriceSnapshot(data) {
    if (!this.initialized) return
    
    this.buffers.priceSnapshots.push(data)
    
    if (this.buffers.priceSnapshots.length >= this.batchSize) {
      this._flushPriceSnapshots()
    }
  }

  /**
   * Log a config snapshot
   * @param {Object} data - Config snapshot data
   */
  logConfigSnapshot(data) {
    if (!this.initialized) return
    
    try {
      this.stmts.insertConfigSnapshot.run(
        data.timestamp || Date.now(),
        data.trigger,
        data.priceDifference || null,
        data.slippageTolerance || null,
        data.minProfitAfterSlippage || null,
        data.gasLimit || null,
        data.gasPrice || null,
        data.flashLoanMaxUtilization || null,
        data.tradingEnabled ? 1 : 0,
        data.circuitBreakerActive ? 1 : 0,
        data.gasTier || null,
        data.gasMultiplier || null,
        data.regime || null,
        data.positionLimitMultiplier || null,
        data.pairOverrides ? JSON.stringify(data.pairOverrides) : null
      )
      this.stats.inserts++
    } catch (error) {
      console.error(`[AnalyticsService] Failed to log config snapshot: ${error.message}`)
      this.stats.errors++
    }
  }

  /**
   * Log a system event
   * @param {Object} data - System event data
   */
  logSystemEvent(data) {
    if (!this.initialized) return
    
    try {
      this.stmts.insertSystemEvent.run(
        data.timestamp || Date.now(),
        data.eventType,
        data.severity,
        data.source || null,
        data.message,
        data.errorStack || null,
        data.errorCode || null,
        data.context ? JSON.stringify(data.context) : null
      )
      this.stats.inserts++
      this.emit('system_event', data)
    } catch (error) {
      console.error(`[AnalyticsService] Failed to log system event: ${error.message}`)
      this.stats.errors++
    }
  }

  // ============ QUERY METHODS ============

  /**
   * Get funnel statistics
   * @param {Object} options - Query options
   * @returns {Object} Funnel statistics
   */
  getFunnelStats(options = {}) {
    if (!this.initialized) return null
    
    const since = options.since || Date.now() - 24 * 60 * 60 * 1000 // Default: last 24h
    const pair = options.pair || null
    
    try {
      let query = `
        SELECT 
          stage,
          SUM(CASE WHEN passed = 1 THEN 1 ELSE 0 END) as passed,
          SUM(CASE WHEN passed = 0 THEN 1 ELSE 0 END) as rejected,
          COUNT(*) as total,
          AVG(spread_percent) as avg_spread,
          AVG(threshold_percent) as avg_threshold
        FROM funnel_events
        WHERE timestamp >= ?
      `
      const params = [since]
      
      if (pair) {
        query += ` AND pair = ?`
        params.push(pair)
      }
      
      query += ` GROUP BY stage ORDER BY total DESC`
      
      const result = this.db.prepare(query).all(...params)
      this.stats.queries++
      return result
    } catch (error) {
      console.error(`[AnalyticsService] Query error: ${error.message}`)
      this.stats.errors++
      return null
    }
  }

  /**
   * Get opportunities list
   * @param {Object} options - Query options
   * @returns {Array} Opportunities
   */
  getOpportunities(options = {}) {
    if (!this.initialized) return []
    
    const limit = options.limit || 100
    const offset = options.offset || 0
    const since = options.since || null
    const pair = options.pair || null
    const outcome = options.outcome || null
    
    try {
      // Query opportunities from funnel_events, determining outcome by checking
      // if there's a successful EXECUTION event for the same pair within a time window
      // An opportunity is EXECUTED if it has a corresponding EXECUTION stage with passed=1
      // An opportunity is REJECTED if it was rejected at any stage (passed=0)
      // Otherwise it's DETECTED (found but not yet processed or no execution attempted)
      let query = `
        WITH opportunity_outcomes AS (
          SELECT 
            o.id,
            o.timestamp,
            o.pair,
            o.spread_percent,
            o.buy_dex,
            o.sell_dex,
            o.buy_price,
            o.sell_price,
            o.stage as final_stage,
            o.rejection_reason,
            o.rejection_category,
            CASE 
              WHEN EXISTS (
                SELECT 1 FROM funnel_events e 
                WHERE e.pair = o.pair 
                  AND e.stage = 'EXECUTION' 
                  AND e.passed = 1 
                  AND e.timestamp >= o.timestamp 
                  AND e.timestamp <= o.timestamp + 5000
              ) THEN 'EXECUTED'
              WHEN o.passed = 0 THEN 'REJECTED'
              ELSE 'DETECTED'
            END as outcome
          FROM funnel_events o
          WHERE o.stage = 'OPPORTUNITY' AND o.passed = 1
        )
        SELECT 
          id,
          timestamp,
          COALESCE(pair, 'Unknown') as pair,
          COALESCE(spread_percent, 0) as spread_percent,
          COALESCE(buy_dex, 'Unknown') as buy_dex,
          COALESCE(sell_dex, 'Unknown') as sell_dex,
          COALESCE(buy_price, '0') as buy_price,
          COALESCE(sell_price, '0') as sell_price,
          outcome,
          COALESCE(final_stage, 'OPPORTUNITY') as final_stage,
          rejection_reason,
          rejection_category
        FROM opportunity_outcomes
        WHERE 1=1
      `
      const params = []
      
      if (since) {
        query += ` AND timestamp >= ?`
        params.push(since)
      }
      if (pair) {
        query += ` AND pair = ?`
        params.push(pair)
      }
      if (outcome) {
        query += ` AND outcome = ?`
        params.push(outcome)
      }
      
      query += ` ORDER BY timestamp DESC LIMIT ? OFFSET ?`
      params.push(limit, offset)
      
      let result = this.db.prepare(query).all(...params)
      this.stats.queries++
      
      // If no results from funnel_events, fallback to opportunities table
      if (result.length === 0) {
        let fallbackQuery = `
          SELECT 
            id,
            timestamp,
            COALESCE(pair, 'Unknown') as pair,
            COALESCE(spread_percent, 0) as spread_percent,
            COALESCE(buy_dex, 'Unknown') as buy_dex,
            COALESCE(sell_dex, 'Unknown') as sell_dex,
            COALESCE(buy_price, '0') as buy_price,
            COALESCE(sell_price, '0') as sell_price,
            COALESCE(outcome, 'DETECTED') as outcome,
            final_stage
          FROM opportunities WHERE 1=1
        `
        const fallbackParams = []
        
        if (since) {
          fallbackQuery += ` AND timestamp >= ?`
          fallbackParams.push(since)
        }
        if (pair) {
          fallbackQuery += ` AND pair = ?`
          fallbackParams.push(pair)
        }
        if (outcome) {
          fallbackQuery += ` AND outcome = ?`
          fallbackParams.push(outcome)
        }
        
        fallbackQuery += ` ORDER BY timestamp DESC LIMIT ? OFFSET ?`
        fallbackParams.push(limit, offset)
        
        result = this.db.prepare(fallbackQuery).all(...fallbackParams)
        this.stats.queries++
      }
      
      return result
    } catch (error) {
      console.error(`[AnalyticsService] Query error: ${error.message}`)
      this.stats.errors++
      return []
    }
  }

  /**
   * Get rejection breakdown
   * @param {Object} options - Query options
   * @returns {Array} Rejection statistics
   */
  getRejectionStats(options = {}) {
    if (!this.initialized) return []
    
    const since = options.since || Date.now() - 24 * 60 * 60 * 1000
    const category = options.category || null
    const limit = options.limit || 100
    
    try {
      // Primary source: funnel_events where passed=0
      let funnelQuery = `
        SELECT 
          rowid as id,
          COALESCE(rejection_category, stage) as category,
          stage,
          pair,
          timestamp,
          COALESCE(spread_percent, 0) as spread_percent,
          COALESCE(threshold_percent, 0) as threshold_percent,
          rejection_reason as reason
        FROM funnel_events
        WHERE passed = 0 AND timestamp >= ?
      `
      const params = [since]
      
      if (category) {
        funnelQuery += ` AND (rejection_category = ? OR stage = ?)`
        params.push(category, category)
      }
      
      funnelQuery += ` ORDER BY timestamp DESC LIMIT ?`
      params.push(limit)
      
      let result = this.db.prepare(funnelQuery).all(...params)
      this.stats.queries++
      
      // If no funnel data, fallback to rejections table
      if (result.length === 0) {
        let fallbackQuery = `
          SELECT 
            id,
            category,
            stage,
            pair,
            timestamp,
            COALESCE(spread_percent, 0) as spread_percent,
            COALESCE(threshold_percent, 0) as threshold_percent,
            COALESCE(shortfall_percent, 0) as shortfall_percent,
            reason
          FROM rejections
          WHERE timestamp >= ?
        `
        const fallbackParams = [since]
        
        if (category) {
          fallbackQuery += ` AND category = ?`
          fallbackParams.push(category)
        }
        
        fallbackQuery += ` ORDER BY timestamp DESC LIMIT ?`
        fallbackParams.push(limit)
        
        result = this.db.prepare(fallbackQuery).all(...fallbackParams)
        this.stats.queries++
      }
      
      return result
    } catch (error) {
      console.error(`[AnalyticsService] Query error: ${error.message}`)
      this.stats.errors++
      return []
    }
  }

  /**
   * Get execution history
   * @param {Object} options - Query options
   * @returns {Array} Executions
   */
  getExecutions(options = {}) {
    if (!this.initialized) return []
    
    const limit = options.limit || 100
    const offset = options.offset || 0
    const since = options.since || null
    const success = options.success // undefined = all, true/false = filter
    const mode = options.mode || null // 'SHADOW' or 'LIVE'
    
    try {
      let query = `SELECT * FROM executions WHERE 1=1`
      const params = []
      
      if (since) {
        query += ` AND timestamp >= ?`
        params.push(since)
      }
      if (success !== undefined) {
        query += ` AND success = ?`
        params.push(success ? 1 : 0)
      }
      if (mode) {
        query += ` AND mode = ?`
        params.push(mode)
      }
      
      query += ` ORDER BY timestamp DESC LIMIT ? OFFSET ?`
      params.push(limit, offset)
      
      const result = this.db.prepare(query).all(...params)
      this.stats.queries++
      return result
    } catch (error) {
      console.error(`[AnalyticsService] Query error: ${error.message}`)
      this.stats.errors++
      return []
    }
  }

  /**
   * Get per-pair summary
   * @param {Object} options - Query options
   * @returns {Array} Per-pair statistics
   */
  getPairSummary(options = {}) {
    if (!this.initialized) return []
    
    const since = options.since || Date.now() - 24 * 60 * 60 * 1000
    
    try {
      // Query from funnel_events table (primary source)
      // Track opportunities, executions (successful), and failed executions separately
      const query = `
        SELECT 
          COALESCE(pair, 'Unknown') as pair,
          SUM(CASE WHEN stage = 'OPPORTUNITY' AND passed = 1 THEN 1 ELSE 0 END) as total_opportunities,
          SUM(CASE WHEN stage = 'EXECUTION' THEN 1 ELSE 0 END) as total_executions,
          SUM(CASE WHEN stage = 'EXECUTION' AND passed = 1 THEN 1 ELSE 0 END) as successful_executions,
          SUM(CASE WHEN stage = 'EXECUTION' AND passed = 0 THEN 1 ELSE 0 END) as failed_executions,
          COALESCE(AVG(spread_percent), 0) as avg_spread,
          COALESCE(MAX(spread_percent), 0) as max_spread
        FROM funnel_events
        WHERE timestamp >= ?
        GROUP BY pair
        ORDER BY total_opportunities DESC
      `
      
      let result = this.db.prepare(query).all(since)
      this.stats.queries++
      
      // Fallback to opportunities table if no funnel data
      if (result.length === 0) {
        const fallbackQuery = `
          SELECT 
            COALESCE(pair, 'Unknown') as pair,
            COUNT(*) as total_opportunities,
            SUM(CASE WHEN outcome = 'EXECUTED' THEN 1 ELSE 0 END) as total_executions,
            SUM(CASE WHEN outcome = 'EXECUTED' THEN 1 ELSE 0 END) as successful_executions,
            0 as failed_executions,
            COALESCE(AVG(spread_percent), 0) as avg_spread,
            COALESCE(MAX(spread_percent), 0) as max_spread
          FROM opportunities
          WHERE timestamp >= ?
          GROUP BY pair
          ORDER BY total_opportunities DESC
        `
        result = this.db.prepare(fallbackQuery).all(since)
        this.stats.queries++
      }
      
      return result
    } catch (error) {
      console.error(`[AnalyticsService] Query error: ${error.message}`)
      this.stats.errors++
      return []
    }
  }

  /**
   * Get per-DEX summary
   * @param {Object} options - Query options
   * @returns {Array} Per-DEX statistics
   */
  getDexSummary(options = {}) {
    if (!this.initialized) return []
    
    const since = options.since || Date.now() - 24 * 60 * 60 * 1000
    
    try {
      // Query DEX stats from funnel_events (buy_dex and sell_dex columns)
      const query = `
        SELECT 
          COALESCE(dex, 'Unknown') as dex,
          COALESCE(SUM(as_buy), 0) as as_source_buy,
          COALESCE(SUM(as_sell), 0) as as_target_sell,
          COUNT(*) as total_appearances,
          COALESCE(SUM(success), 0) as successful_trades
        FROM (
          SELECT 
            buy_dex as dex,
            1 as as_buy,
            0 as as_sell,
            CASE WHEN stage = 'EXECUTION' AND passed = 1 THEN 1 ELSE 0 END as success
          FROM funnel_events
          WHERE buy_dex IS NOT NULL AND buy_dex != '' AND timestamp >= ?
          UNION ALL
          SELECT 
            sell_dex as dex,
            0 as as_buy,
            1 as as_sell,
            CASE WHEN stage = 'EXECUTION' AND passed = 1 THEN 1 ELSE 0 END as success
          FROM funnel_events
          WHERE sell_dex IS NOT NULL AND sell_dex != '' AND timestamp >= ?
        )
        WHERE dex IS NOT NULL AND dex != ''
        GROUP BY dex
        ORDER BY total_appearances DESC
      `
      
      let result = this.db.prepare(query).all(since, since)
      this.stats.queries++
      
      // Fallback to price_snapshots if no funnel data
      if (result.length === 0) {
        const fallbackQuery = `
          SELECT 
            COALESCE(dex, 'Unknown') as dex,
            COUNT(*) as total_appearances,
            0 as as_source_buy,
            0 as as_target_sell,
            0 as successful_trades
          FROM price_snapshots
          WHERE timestamp >= ? AND dex IS NOT NULL AND dex != ''
          GROUP BY dex
          ORDER BY total_appearances DESC
        `
        result = this.db.prepare(fallbackQuery).all(since)
        this.stats.queries++
      }
      
      return result
    } catch (error) {
      console.error(`[AnalyticsService] Query error: ${error.message}`)
      this.stats.errors++
      return []
    }
  }

  /**
   * Get dashboard summary (all key metrics)
   * @param {Object} options - Query options
   * @returns {Object} Dashboard summary
   */
  getDashboardSummary(options = {}) {
    if (!this.initialized) return null
    
    const since = options.since || Date.now() - 24 * 60 * 60 * 1000
    
    try {
      // Get total funnel events count
      const funnelCount = this.db.prepare(`
        SELECT COUNT(*) as count FROM funnel_events WHERE timestamp >= ?
      `).get(since)
      
      // Get opportunity counts from funnel_events table
      // OPPORTUNITY stage with passed=1 means an opportunity was detected
      // Rejections are counted from stages where passed=0
      const opportunityFromFunnel = this.db.prepare(`
        SELECT 
          SUM(CASE WHEN stage = 'OPPORTUNITY' AND passed = 1 THEN 1 ELSE 0 END) as detected,
          SUM(CASE WHEN stage = 'EXECUTION' AND passed = 1 THEN 1 ELSE 0 END) as executed,
          SUM(CASE WHEN passed = 0 THEN 1 ELSE 0 END) as rejected
        FROM funnel_events WHERE timestamp >= ?
      `).get(since)
      
      // Also check the opportunities table for any direct entries (fallback)
      const opportunityCount = this.db.prepare(`
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN outcome = 'EXECUTED' THEN 1 ELSE 0 END) as executed,
          SUM(CASE WHEN outcome = 'REJECTED' THEN 1 ELSE 0 END) as rejected
        FROM opportunities WHERE timestamp >= ?
      `).get(since)
      
      // Prefer funnel data if available, otherwise use opportunities table
      const totalOpportunities = (opportunityFromFunnel?.detected || 0) || (opportunityCount?.total || 0)
      const executedOpportunities = (opportunityFromFunnel?.executed || 0) || (opportunityCount?.executed || 0)
      const rejectedOpportunities = (opportunityFromFunnel?.rejected || 0) || (opportunityCount?.rejected || 0)
      
      const executionCount = this.db.prepare(`
        SELECT 
          COUNT(*) as total,
          SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as successful,
          SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as failed
        FROM executions WHERE timestamp >= ?
      `).get(since)
      
      const topRejections = this.db.prepare(`
        SELECT category, COUNT(*) as count
        FROM rejections WHERE timestamp >= ?
        GROUP BY category ORDER BY count DESC LIMIT 5
      `).all(since)
      
      this.stats.queries += 5
      
      return {
        period: {
          since,
          until: Date.now()
        },
        funnel: {
          totalEvents: funnelCount?.count || 0
        },
        opportunities: {
          total: totalOpportunities,
          executed: executedOpportunities,
          rejected: rejectedOpportunities,
          executionRate: totalOpportunities > 0 
            ? ((executedOpportunities / totalOpportunities) * 100).toFixed(2) + '%'
            : '0%'
        },
        executions: {
          total: executionCount?.total || 0,
          successful: executionCount?.successful || 0,
          failed: executionCount?.failed || 0,
          successRate: executionCount?.total > 0
            ? ((executionCount.successful / executionCount.total) * 100).toFixed(2) + '%'
            : '0%'
        },
        topRejections
      }
    } catch (error) {
      console.error(`[AnalyticsService] Query error: ${error.message}`)
      this.stats.errors++
      return null
    }
  }

  // ============ BUFFER MANAGEMENT ============

  /**
   * Flush price snapshots buffer
   * @private
   */
  _flushPriceSnapshots() {
    if (this.buffers.priceSnapshots.length === 0) return
    
    const insertMany = this.db.transaction((snapshots) => {
      for (const data of snapshots) {
        this.stmts.insertPriceSnapshot.run(
          data.timestamp || Date.now(),
          data.pair,
          data.dex,
          data.price,
          data.liquidity || null,
          data.feeBps || null,
          data.fromCache ? 1 : 0,
          data.preFlightPassed !== undefined ? (data.preFlightPassed ? 1 : 0) : null
        )
      }
    })
    
    try {
      insertMany(this.buffers.priceSnapshots)
      this.stats.inserts += this.buffers.priceSnapshots.length
      this.buffers.priceSnapshots = []
    } catch (error) {
      console.error(`[AnalyticsService] Failed to flush price snapshots: ${error.message}`)
      this.stats.errors++
    }
  }

  /**
   * Flush all buffers
   */
  flushBuffers() {
    this._flushPriceSnapshots()
  }

  // ============ UTILITY METHODS ============

  /**
   * Get service statistics
   * @returns {Object} Service stats
   */
  getStats() {
    return {
      ...this.stats,
      initialized: this.initialized,
      dbPath: this.dbPath,
      bufferSizes: {
        priceSnapshots: this.buffers.priceSnapshots.length
      }
    }
  }

  /**
   * Vacuum the database (reclaim space)
   */
  vacuum() {
    if (!this.initialized) return
    
    try {
      this.db.exec('VACUUM')
      console.log('[AnalyticsService] Database vacuumed')
    } catch (error) {
      console.error(`[AnalyticsService] Vacuum failed: ${error.message}`)
    }
  }

  /**
   * Delete old data
   * @param {number} olderThanMs - Delete data older than this (default: 7 days)
   */
  cleanup(olderThanMs = 7 * 24 * 60 * 60 * 1000) {
    if (!this.initialized) return
    
    const cutoff = Date.now() - olderThanMs
    
    try {
      const tables = [
        'funnel_events', 'opportunities', 'executions', 
        'rejections', 'price_snapshots', 'config_snapshots', 'system_events'
      ]
      
      let totalDeleted = 0
      for (const table of tables) {
        const result = this.db.prepare(`DELETE FROM ${table} WHERE timestamp < ?`).run(cutoff)
        totalDeleted += result.changes
      }
      
      console.log(`[AnalyticsService] Cleaned up ${totalDeleted} old records`)
      return totalDeleted
    } catch (error) {
      console.error(`[AnalyticsService] Cleanup failed: ${error.message}`)
      this.stats.errors++
      return 0
    }
  }

  /**
   * Close the database connection
   */
  close() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer)
    }
    
    this.flushBuffers()
    
    if (this.db) {
      this.db.close()
      this.initialized = false
      console.log('[AnalyticsService] Database closed')
    }
  }
}

// Export singleton instance
const analyticsService = new AnalyticsService()

module.exports = analyticsService
module.exports.AnalyticsService = AnalyticsService
