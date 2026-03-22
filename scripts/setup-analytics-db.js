#!/usr/bin/env node

/**
 * Setup Analytics Database
 * 
 * This script initializes the SQLite database and creates all required tables.
 * Run this before starting the bot for the first time, or to reset the database.
 * 
 * Usage:
 *   node scripts/setup-analytics-db.js [--reset]
 * 
 * Options:
 *   --reset    Drop all tables and recreate (WARNING: deletes all data)
 */

const path = require('path')
const fs = require('fs')
const Database = require('better-sqlite3')

const DB_PATH = path.join(__dirname, '../analytics.db')
const FAILED_OPP_PATH = path.join(__dirname, '../failedOpportunities')

// Parse command line args
const args = process.argv.slice(2)
const shouldReset = args.includes('--reset')

console.log('═'.repeat(60))
console.log('📊 Analytics Database Setup')
console.log('═'.repeat(60))
console.log(`Database path: ${DB_PATH}`)
console.log(`Reset mode: ${shouldReset ? 'YES (will delete all data!)' : 'No'}`)
console.log('')

// Confirm reset
if (shouldReset) {
  console.log('⚠️  WARNING: This will delete all existing analytics data!')
  console.log('   Press Ctrl+C within 5 seconds to cancel...')
  
  // Simple sync wait (for CLI script)
  const start = Date.now()
  while (Date.now() - start < 5000) {
    // Wait
  }
  console.log('')
}

try {
  // Check if database exists
  const dbExists = fs.existsSync(DB_PATH)
  
  if (dbExists && shouldReset) {
    console.log('🗑️  Deleting existing database...')
    fs.unlinkSync(DB_PATH)
    
    // Also delete WAL and SHM files if they exist
    if (fs.existsSync(DB_PATH + '-wal')) fs.unlinkSync(DB_PATH + '-wal')
    if (fs.existsSync(DB_PATH + '-shm')) fs.unlinkSync(DB_PATH + '-shm')
  }
  
  // Create/open database
  console.log('📁 Opening database...')
  const db = new Database(DB_PATH)
  
  // Enable WAL mode
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  
  // Create tables
  console.log('📋 Creating tables...')
  
  // 1. Funnel Events
  db.exec(`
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
  console.log('   ✅ funnel_events')

  // 2. Opportunities
  db.exec(`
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
  console.log('   ✅ opportunities')

  // 3. Executions
  db.exec(`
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
  console.log('   ✅ executions')

  // 4. Rejections
  db.exec(`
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
  console.log('   ✅ rejections')

  // 5. Price Snapshots
  db.exec(`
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
  console.log('   ✅ price_snapshots')

  // 6. Config Snapshots
  db.exec(`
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
  console.log('   ✅ config_snapshots')

  // 7. System Events
  db.exec(`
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
  console.log('   ✅ system_events')

  // Create indexes
  console.log('\n📇 Creating indexes...')
  
  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_funnel_pair_time ON funnel_events(pair, timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_funnel_stage ON funnel_events(stage, passed)',
    'CREATE INDEX IF NOT EXISTS idx_opp_pair_time ON opportunities(pair, timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_opp_spread ON opportunities(spread_percent DESC)',
    'CREATE INDEX IF NOT EXISTS idx_exec_pair_time ON executions(pair, timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_exec_success ON executions(success, failed_stage)',
    'CREATE INDEX IF NOT EXISTS idx_rej_category ON rejections(category, timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_rej_pair ON rejections(pair, timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_price_pair_dex_time ON price_snapshots(pair, dex, timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_config_time ON config_snapshots(timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_sys_type_time ON system_events(event_type, timestamp)',
    'CREATE INDEX IF NOT EXISTS idx_sys_severity ON system_events(severity, timestamp)'
  ]
  
  for (const idx of indexes) {
    db.exec(idx)
  }
  console.log(`   ✅ Created ${indexes.length} indexes`)

  // Create failedOpportunities directory
  console.log('\n📁 Creating failedOpportunities directory...')
  if (!fs.existsSync(FAILED_OPP_PATH)) {
    fs.mkdirSync(FAILED_OPP_PATH, { recursive: true })
    console.log(`   ✅ Created ${FAILED_OPP_PATH}`)
  } else {
    console.log(`   ℹ️  Already exists: ${FAILED_OPP_PATH}`)
  }

  // Get table info
  console.log('\n📊 Database Statistics:')
  const tables = db.prepare(`
    SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'
  `).all()
  
  for (const table of tables) {
    const count = db.prepare(`SELECT COUNT(*) as count FROM ${table.name}`).get()
    console.log(`   ${table.name}: ${count.count} rows`)
  }

  // Close database
  db.close()

  console.log('\n' + '═'.repeat(60))
  console.log('✅ Analytics database setup complete!')
  console.log('═'.repeat(60))
  console.log('')
  console.log('Next steps:')
  console.log('  1. The bot will automatically use the analytics database')
  console.log('  2. View data via API endpoints at http://localhost:3000/api/analytics/*')
  console.log('  3. Or query directly: sqlite3 analytics.db')
  console.log('')

} catch (error) {
  console.error('\n❌ Setup failed:', error.message)
  console.error(error.stack)
  process.exit(1)
}
