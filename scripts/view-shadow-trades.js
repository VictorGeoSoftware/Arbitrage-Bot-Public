/**
 * Shadow Trade Analytics Viewer
 * 
 * View and analyze shadow trade logs to build confidence before live trading.
 * Shows validation success rates, profitability stats, and detailed trade info.
 */

const fs = require('fs')
const path = require('path')
const shadowTradeLogger = require('../helpers/shadowTradeLogger')

// Colors
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
}

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`)
}

async function viewShadowTrades(days = 7, detailed = false) {
  log('\n' + '█'.repeat(80), 'cyan')
  log('  SHADOW TRADE ANALYTICS', 'bright')
  log('█'.repeat(80) + '\n', 'cyan')
  
  // Get summary stats
  const stats = await shadowTradeLogger.getSummaryStats(days)
  
  log(`📊 Summary (Last ${days} day${days > 1 ? 's' : ''})`, 'cyan')
  log('─'.repeat(80), 'cyan')
  log(`Total Trades:          ${stats.totalTrades}`, 'cyan')
  log(`✅ Validation Success:  ${stats.successful} (${stats.successRate}%)`, stats.successful > 0 ? 'green' : 'reset')
  log(`❌ Validation Failed:   ${stats.failed}`, stats.failed > 0 ? 'red' : 'reset')
  log(`💰 Profitable:          ${stats.profitable} (${stats.profitabilityRate}%)`, stats.profitable > 0 ? 'green' : 'reset')
  log(`📉 Unprofitable:        ${stats.unprofitable}`, 'reset')
  
  if (stats.totalTrades === 0) {
    log('\n⚠️  No shadow trades found in the specified period', 'yellow')
    log('Run your bot with shadowMode=true to start collecting data\n', 'yellow')
    return
  }
  
  // Read recent trades for detailed view
  if (detailed) {
    log('\n' + '─'.repeat(80), 'cyan')
    log('📝 Recent Trades (Last 10)', 'cyan')
    log('─'.repeat(80) + '\n', 'cyan')
    
    const logPath = shadowTradeLogger.logPath
    const files = fs.readdirSync(logPath)
      .filter(f => f.startsWith('shadow-') && f.endsWith('.json'))
      .sort((a, b) => {
        const timeA = parseInt(a.split('-')[1])
        const timeB = parseInt(b.split('-')[1])
        return timeB - timeA // Newest first
      })
      .slice(0, 10)
    
    for (const file of files) {
      const filepath = path.join(logPath, file)
      const trade = JSON.parse(fs.readFileSync(filepath, 'utf8'))
      
      const timestamp = new Date(trade.timestamp).toLocaleString()
      const tokenPair = `${trade.opportunity.token0.symbol}/${trade.opportunity.token1.symbol}`
      const route = `${trade.opportunity.exchangePath[0]} → ${trade.opportunity.exchangePath[1]}`
      
      log(`\n🔹 ${trade.id}`, 'bright')
      log(`   Time: ${timestamp}`, 'reset')
      log(`   Pair: ${tokenPair}`, 'reset')
      log(`   Route: ${route}`, 'reset')
      log(`   Validation: ${trade.validationStatus === 'passed' ? '✅ PASSED' : '❌ FAILED'}`, 
        trade.validationStatus === 'passed' ? 'green' : 'red')
      
      if (trade.profitability) {
        const profitable = trade.profitability.profitableAfterGas
        log(`   Profitable: ${profitable ? '✅ YES' : '❌ NO'}`, profitable ? 'green' : 'red')
        log(`   ROI: ${trade.profitability.roi}%`, profitable ? 'green' : 'red')
        log(`   Net Profit: ${trade.profitability.netProfit}`, profitable ? 'green' : 'red')
      }
      
      if (trade.wouldExecute) {
        log(`   ⚠️  Would execute in production!`, 'yellow')
      }
    }
  }
  
  // Recommendations
  log('\n' + '─'.repeat(80), 'cyan')
  log('💡 Recommendations', 'cyan')
  log('─'.repeat(80), 'cyan')
  
  if (stats.totalTrades < 50) {
    log('⚠️  Collect more data (target: 50+ shadow trades)', 'yellow')
  } else {
    log('✅ Sufficient data collected', 'green')
  }
  
  if (parseFloat(stats.successRate) < 80) {
    log('⚠️  Low validation success rate - investigate failures', 'yellow')
  } else {
    log('✅ Good validation success rate', 'green')
  }
  
  if (parseFloat(stats.profitabilityRate) < 20) {
    log('⚠️  Low profitability rate - adjust thresholds or wait for better opportunities', 'yellow')
  } else if (parseFloat(stats.profitabilityRate) >= 50) {
    log('✅ Strong profitability rate', 'green')
  } else {
    log('⚙️  Moderate profitability rate', 'reset')
  }
  
  if (stats.totalTrades >= 50 && parseFloat(stats.successRate) >= 80 && parseFloat(stats.profitabilityRate) >= 30) {
    log('\n🚀 READY FOR PRODUCTION', 'green')
    log('   Your shadow trades show consistent profitability and high success rates.', 'green')
    log('   Consider enabling live trading with a small funded wallet.', 'green')
    log('\n   To enable production mode:', 'cyan')
    log('   1. Set shadowMode=false in config.json', 'cyan')
    log('   2. Set isLocal=false in config.json', 'cyan')
    log('   3. Fund your wallet with a small amount (0.1-0.5 ETH)', 'cyan')
    log('   4. Monitor closely for the first few trades', 'cyan')
  } else {
    log('\n📊 KEEP COLLECTING DATA', 'yellow')
    log('   Continue running in shadow mode to build more confidence.', 'yellow')
  }
  
  log('\n' + '█'.repeat(80), 'cyan')
  log('  END OF REPORT', 'bright')
  log('█'.repeat(80) + '\n', 'cyan')
}

// Parse command line args
const args = process.argv.slice(2)
const days = args.includes('--days') ? parseInt(args[args.indexOf('--days') + 1]) : 7
const detailed = args.includes('--detailed') || args.includes('-d')

viewShadowTrades(days, detailed).catch(error => {
  console.error('Error viewing shadow trades:', error)
  process.exitCode = 1
})
