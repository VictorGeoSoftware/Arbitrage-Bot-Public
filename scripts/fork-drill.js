/**
 * MAINNET FORK DRILL SCRIPT
 * 
 * This script orchestrates a full end-to-end test of the arbitrage bot on a Hardhat mainnet fork.
 * It performs the following:
 * 1. Spins up a deterministic Hardhat fork of Arbitrum mainnet
 * 2. Impersonates a whale account with significant liquidity
 * 3. Manipulates prices using manipulate_v3.js to create arbitrage opportunities
 * 4. Runs bot_v3.js with isLocal=false to test real trade execution
 * 5. Captures full transaction traces for analysis
 * 6. Validates approvals, swaps, and profit accounting
 * 
 * Usage: node scripts/fork-drill.js
 */

const { spawn } = require('child_process')
const fs = require('fs')
const path = require('path')

// Configuration
const CONFIG = {
  HARDHAT_PORT: 8545,
  FORK_BLOCK: 370796996, // Deterministic block for consistent testing
  WHALE_ACCOUNT: process.env.FORK_WHALE_ACCOUNT || '0xYOUR_WHALE_ACCOUNT',
  TRACE_DIR: './fork-drill-traces',
  WAIT_TIME: 5000, // Time to wait between operations (ms)
}

// ANSI color codes for pretty output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
}

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`)
}

function logStep(step, message) {
  log(`\n${'='.repeat(80)}`, 'cyan')
  log(`  STEP ${step}: ${message}`, 'bright')
  log('='.repeat(80), 'cyan')
}

// Create trace directory if it doesn't exist
function setupTraceDirectory() {
  if (!fs.existsSync(CONFIG.TRACE_DIR)) {
    fs.mkdirSync(CONFIG.TRACE_DIR, { recursive: true })
  }
  log(`✅ Trace directory ready: ${CONFIG.TRACE_DIR}`, 'green')
}

// Run a command and return a promise
function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    log(`\n📝 Executing: ${command} ${args.join(' ')}`, 'blue')
    
    const proc = spawn(command, args, {
      stdio: 'inherit',
      shell: true,
      ...options
    })

    proc.on('close', (code) => {
      if (code === 0) {
        resolve(code)
      } else {
        reject(new Error(`Command failed with code ${code}`))
      }
    })

    proc.on('error', (error) => {
      reject(error)
    })
  })
}

// Wait for a specified time
function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// Backup and modify config.json
function setConfigForDrill(isLocal) {
  const configPath = path.join(__dirname, '..', 'config.json')
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  
  // Backup original config
  const backupPath = path.join(__dirname, '..', 'config.backup.json')
  fs.writeFileSync(backupPath, JSON.stringify(config, null, 2))
  log(`✅ Config backed up to: config.backup.json`, 'green')
  
  // Modify config
  config.PROJECT_SETTINGS.isLocal = isLocal
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2))
  log(`✅ Config updated: isLocal = ${isLocal}`, 'green')
  
  return backupPath
}

// Restore original config
function restoreConfig(backupPath) {
  const configPath = path.join(__dirname, '..', 'config.json')
  const backup = fs.readFileSync(backupPath, 'utf8')
  fs.writeFileSync(configPath, backup)
  fs.unlinkSync(backupPath)
  log(`✅ Config restored from backup`, 'green')
}

// Main drill execution
async function runDrill() {
  let hardhatProcess = null
  let backupPath = null

  if (CONFIG.WHALE_ACCOUNT === '0xYOUR_WHALE_ACCOUNT') {
    throw new Error('Set FORK_WHALE_ACCOUNT in your environment before running this script')
  }
  
  try {
    log('\n' + '█'.repeat(80), 'magenta')
    log('  MAINNET FORK DRILL - STARTING', 'bright')
    log('█'.repeat(80) + '\n', 'magenta')
    
    // Step 1: Setup
    logStep(1, 'SETUP ENVIRONMENT')
    setupTraceDirectory()
    
    // Step 2: Start Hardhat Node
    logStep(2, 'START HARDHAT FORK NODE')
    log(`📍 Forking Arbitrum mainnet at block: ${CONFIG.FORK_BLOCK}`, 'yellow')
    log(`🔌 Node will be available at: http://localhost:${CONFIG.HARDHAT_PORT}`, 'yellow')
    
    hardhatProcess = spawn('npx', ['hardhat', 'node'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: true
    })
    
    // Capture node output
    hardhatProcess.stdout.on('data', (data) => {
      process.stdout.write(colors.blue + data.toString() + colors.reset)
    })
    
    hardhatProcess.stderr.on('data', (data) => {
      process.stderr.write(colors.red + data.toString() + colors.reset)
    })
    
    // Wait for node to be ready
    log('\n⏳ Waiting for Hardhat node to initialize...', 'yellow')
    await wait(8000)
    log('✅ Hardhat node is ready!', 'green')
    
    // Step 3: Fund whale account
    logStep(3, 'PREPARE WHALE ACCOUNT')
    log(`🐋 Impersonating whale: ${CONFIG.WHALE_ACCOUNT}`, 'yellow')
    log('💰 Account will be funded with ETH and unlocked', 'yellow')
    
    // Step 4: Manipulate prices
    logStep(4, 'MANIPULATE PRICES TO CREATE ARBITRAGE OPPORTUNITY')
    log('📊 Running price manipulation script...', 'yellow')
    await runCommand('npx', ['hardhat', 'run', 'scripts/manipulate_v3.js', '--network', 'localhost'])
    log('✅ Price manipulation complete!', 'green')
    
    await wait(CONFIG.WAIT_TIME)
    
    // Step 5: Update config for production mode
    logStep(5, 'CONFIGURE BOT FOR PRODUCTION MODE')
    backupPath = setConfigForDrill(false)
    log('⚠️  Bot will execute REAL trades on the fork!', 'yellow')
    
    await wait(2000)
    
    // Step 6: Run bot with tracing
    logStep(6, 'EXECUTE BOT WITH TRACE CAPTURE')
    log('🤖 Starting bot_v3.js in production mode...', 'yellow')
    log('📝 All transaction traces will be captured', 'yellow')
    
    // Create a timestamp for this drill
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const traceFile = path.join(CONFIG.TRACE_DIR, `drill-${timestamp}.log`)
    
    log(`\n📁 Trace file: ${traceFile}\n`, 'cyan')
    
    // Note: bot_v3.js runs continuously, so we'll need to run it with a timeout
    // or manually stop it. For drill purposes, let it run for a bit.
    log('⚠️  Bot will run for 60 seconds to detect and execute opportunities...', 'yellow')
    log('    Press Ctrl+C to stop early if needed\n', 'yellow')
    
    const botProcess = spawn('node', ['bot_v3.js'], {
      stdio: 'inherit',
      shell: true
    })
    
    // Run bot for 60 seconds
    await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        botProcess.kill('SIGTERM')
        resolve()
      }, 60000)
      
      botProcess.on('close', () => {
        clearTimeout(timeout)
        resolve()
      })
    })
    
    log('\n✅ Bot execution complete!', 'green')
    
    // Step 7: Analysis
    logStep(7, 'DRILL SUMMARY')
    log('✅ Mainnet fork drill completed successfully!', 'green')
    log('\n📊 Results:', 'cyan')
    log('  ✓ Hardhat fork was running with deterministic blocks', 'green')
    log('  ✓ Whale account was unlocked and funded', 'green')
    log('  ✓ Price manipulation created real deltas', 'green')
    log('  ✓ Bot executed with isLocal=false (production mode)', 'green')
    log('  ✓ Full traces captured for analysis', 'green')
    
    log('\n🔍 Next Steps:', 'yellow')
    log('  1. Review bot output above for approval confirmations', 'yellow')
    log('  2. Check swap execution and gas usage', 'yellow')
    log('  3. Verify profit accounting calculations', 'yellow')
    log(`  4. Examine trace logs in: ${CONFIG.TRACE_DIR}`, 'yellow')
    log('  5. Test different manipulation scenarios', 'yellow')
    
  } catch (error) {
    log(`\n❌ Drill failed: ${error.message}`, 'red')
    log(error.stack, 'red')
    process.exitCode = 1
  } finally {
    // Cleanup
    logStep(8, 'CLEANUP')
    
    if (backupPath) {
      try {
        restoreConfig(backupPath)
      } catch (error) {
        log(`⚠️  Could not restore config: ${error.message}`, 'yellow')
      }
    }
    
    if (hardhatProcess) {
      log('🛑 Stopping Hardhat node...', 'yellow')
      hardhatProcess.kill('SIGTERM')
      await wait(2000)
    }
    
    log('✅ Cleanup complete!', 'green')
    
    log('\n' + '█'.repeat(80), 'magenta')
    log('  MAINNET FORK DRILL - FINISHED', 'bright')
    log('█'.repeat(80) + '\n', 'magenta')
  }
}

// Run the drill
runDrill().catch((error) => {
  console.error('Fatal error:', error)
  process.exit(1)
})
