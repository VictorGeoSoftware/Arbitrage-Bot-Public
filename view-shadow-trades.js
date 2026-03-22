/**
 * Shadow Trade Statistics Viewer
 * 
 * Analyzes shadow trade logs and displays profitability metrics including USD values
 * 
 * Usage:
 *   node view-shadow-trades.js              - Show last 24 hours
 *   node view-shadow-trades.js summary      - Show summary statistics
 *   node view-shadow-trades.js list [days]  - List trades from last N days
 *   node view-shadow-trades.js profitable   - Show only profitable trades
 */

const fs = require('fs')
const path = require('path')
const https = require('https')

const SHADOW_TRADES_DIR = './shadow-trades/'

// Fetch current ETH/USD price from CoinGecko
async function getEthUsdPrice() {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.coingecko.com',
      path: '/api/v3/simple/price?ids=ethereum&vs_currencies=usd',
      method: 'GET',
      headers: { 'Accept': 'application/json' }
    }

    const req = https.request(options, (res) => {
      let data = ''
      res.on('data', chunk => { data += chunk })
      res.on('end', () => {
        try {
          const json = JSON.parse(data)
          resolve(json.ethereum.usd)
        } catch (e) {
          console.warn('⚠️  Could not fetch ETH price, using fallback: $2,000')
          resolve(2000) // Fallback price
        }
      })
    })

    req.on('error', (e) => {
      console.warn('⚠️  Network error fetching ETH price, using fallback: $2,000')
      resolve(2000) // Fallback price
    })

    req.setTimeout(5000, () => {
      req.destroy()
      console.warn('⚠️  Timeout fetching ETH price, using fallback: $2,000')
      resolve(2000)
    })

    req.end()
  })
}

// Load shadow trades from JSONL files
function loadShadowTrades(days = 1) {
  const trades = []
  const now = new Date()

  for (let i = 0; i < days; i++) {
    const date = new Date(now)
    date.setDate(date.getDate() - i)
    const dateStr = date.toISOString().split('T')[0]
    const filepath = path.join(SHADOW_TRADES_DIR, `daily-${dateStr}.jsonl`)

    if (fs.existsSync(filepath)) {
      const content = fs.readFileSync(filepath, 'utf8')
      const lines = content.trim().split('\n').filter(line => line)

      for (const line of lines) {
        try {
          const trade = JSON.parse(line)
          trades.push(trade)
        } catch (e) {
          console.warn(`⚠️  Error parsing trade: ${e.message}`)
        }
      }
    }
  }

  return trades.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
}

// Calculate USD profit for a trade
function calculateUsdProfit(trade, ethUsdPrice) {
  if (!trade.profitability) {
    return null
  }

  const profit = parseFloat(trade.profitability.estimatedProfit || 0)
  const gasCostEth = parseFloat(trade.profitability.estimatedGasCostETH || 0)
  
  // For WETH profits, convert directly
  // For other tokens, this is an approximation (would need token/USD price)
  const profitUsd = profit * ethUsdPrice // Assuming profit token is WETH
  const gasCostUsd = gasCostEth * ethUsdPrice
  const netProfitUsd = profitUsd - gasCostUsd

  return {
    profitToken: profit,
    profitUsd: profitUsd,
    gasCostEth: gasCostEth,
    gasCostUsd: gasCostUsd,
    netProfitUsd: netProfitUsd,
    isProfitable: netProfitUsd > 0
  }
}

// Format trade for display
function formatTrade(trade, index, ethUsdPrice) {
  const date = new Date(trade.timestamp).toLocaleString()
  const usdProfit = calculateUsdProfit(trade, ethUsdPrice)

  let profitInfo = '   💰 Profit: Not calculated'
  if (usdProfit) {
    const profitColor = usdProfit.isProfitable ? '✅' : '❌'
    const slippageInfo = trade.profitability?.slippageTolerance 
      ? `   📉 Slippage Tolerance: ${trade.profitability.slippageTolerance}% | Profit After Slippage: ${trade.profitability.profitAfterSlippage}%\n`
      : ''
    profitInfo = `
   ${profitColor} Gross Profit: ${usdProfit.profitToken.toFixed(6)} ${trade.profitability.profitToken} ($${usdProfit.profitUsd.toFixed(2)})
   ⛽ Gas Cost: ${usdProfit.gasCostEth.toFixed(6)} ETH ($${usdProfit.gasCostUsd.toFixed(2)})
   💵 Net Profit: $${usdProfit.netProfitUsd.toFixed(2)} ${usdProfit.isProfitable ? '✅' : '❌'}
${slippageInfo}`
  }

  return `
${'─'.repeat(80)}
📊 Trade #${index + 1} (ID: ${trade.id.substring(0, 20)}...)
   ⏰ Time: ${date}
   🔄 Strategy: ${trade.strategy || 'Unknown'}
   💱 Trading Pair: ${trade.tradingPair || 'N/A'}
   ✅ Validated: ${trade.validated ? 'YES' : 'NO'}
   
   📍 Route:
      Buy from:  ${trade.route?.buy?.dex || 'N/A'} (Fee: ${trade.route?.buy?.feePct || 'N/A'})
      Sell to:   ${trade.route?.sell?.dex || 'N/A'} (Fee: ${trade.route?.sell?.feePct || 'N/A'})
   
   💰 Flash Loan: ${trade.flashLoanAmount || 'N/A'} ${trade.flashLoanToken || ''}
${profitInfo}
${'─'.repeat(80)}`
}

// Generate summary statistics
async function generateSummary(trades, ethUsdPrice) {
  const stats = {
    total: trades.length,
    validated: 0,
    failed: 0,
    profitable: 0,
    unprofitable: 0,
    totalProfitUsd: 0,
    totalGasCostUsd: 0,
    totalNetProfitUsd: 0,
    avgNetProfitUsd: 0,
    bestTradeUsd: 0,
    worstTradeUsd: 0,
    dexStats: {},
    pairStats: {}
  }

  for (const trade of trades) {
    if (trade.validated) {
      stats.validated++
    } else {
      stats.failed++
    }

    const usdProfit = calculateUsdProfit(trade, ethUsdPrice)
    if (usdProfit) {
      stats.totalProfitUsd += usdProfit.profitUsd
      stats.totalGasCostUsd += usdProfit.gasCostUsd
      stats.totalNetProfitUsd += usdProfit.netProfitUsd

      if (usdProfit.isProfitable) {
        stats.profitable++
      } else {
        stats.unprofitable++
      }

      if (usdProfit.netProfitUsd > stats.bestTradeUsd) {
        stats.bestTradeUsd = usdProfit.netProfitUsd
      }
      if (usdProfit.netProfitUsd < stats.worstTradeUsd) {
        stats.worstTradeUsd = usdProfit.netProfitUsd
      }

      // DEX statistics
      const buyDex = trade.route?.buy?.dex
      const sellDex = trade.route?.sell?.dex
      
      if (buyDex) {
        if (!stats.dexStats[buyDex]) stats.dexStats[buyDex] = { buyCount: 0, sellCount: 0, totalProfit: 0 }
        stats.dexStats[buyDex].buyCount++
        stats.dexStats[buyDex].totalProfit += usdProfit.netProfitUsd
      }
      
      if (sellDex) {
        if (!stats.dexStats[sellDex]) stats.dexStats[sellDex] = { buyCount: 0, sellCount: 0, totalProfit: 0 }
        stats.dexStats[sellDex].sellCount++
      }

      // Trading pair statistics
      const pairName = trade.tradingPair || 'Unknown'
      if (!stats.pairStats[pairName]) {
        stats.pairStats[pairName] = {
          count: 0,
          profitable: 0,
          totalProfit: 0,
          avgProfit: 0,
          bestProfit: 0,
          dexCombos: {}
        }
      }
      
      stats.pairStats[pairName].count++
      if (usdProfit.isProfitable) stats.pairStats[pairName].profitable++
      stats.pairStats[pairName].totalProfit += usdProfit.netProfitUsd
      if (usdProfit.netProfitUsd > stats.pairStats[pairName].bestProfit) {
        stats.pairStats[pairName].bestProfit = usdProfit.netProfitUsd
      }

      // Track DEX combination for this pair
      if (buyDex && sellDex) {
        const comboKey = `${buyDex} → ${sellDex}`
        if (!stats.pairStats[pairName].dexCombos[comboKey]) {
          stats.pairStats[pairName].dexCombos[comboKey] = { count: 0, profit: 0 }
        }
        stats.pairStats[pairName].dexCombos[comboKey].count++
        stats.pairStats[pairName].dexCombos[comboKey].profit += usdProfit.netProfitUsd
      }
    }
  }

  // Calculate average profits for each pair
  Object.values(stats.pairStats).forEach(pairStat => {
    if (pairStat.count > 0) {
      pairStat.avgProfit = pairStat.totalProfit / pairStat.count
    }
  })

  if (stats.validated > 0) {
    stats.avgNetProfitUsd = stats.totalNetProfitUsd / stats.validated
  }

  return stats
}

// Display summary
function displaySummary(stats, days, ethUsdPrice) {
  console.log('\n' + '═'.repeat(80))
  console.log(`📊 SHADOW TRADE ANALYSIS (Last ${days} day${days > 1 ? 's' : ''})`)
  console.log('═'.repeat(80))
  console.log(`💱 ETH/USD Price: $${ethUsdPrice.toFixed(2)}`)
  console.log(`\n📈 TRADE SUMMARY:`)
  console.log(`   Total Trades: ${stats.total}`)
  console.log(`   ✅ Validated: ${stats.validated} (${(stats.validated/stats.total*100).toFixed(1)}%)`)
  console.log(`   ❌ Failed: ${stats.failed} (${(stats.failed/stats.total*100).toFixed(1)}%)`)
  
  if (stats.validated > 0) {
    console.log(`\n💰 PROFITABILITY:`)
    console.log(`   Profitable Trades: ${stats.profitable} (${(stats.profitable/stats.validated*100).toFixed(1)}%)`)
    console.log(`   Unprofitable Trades: ${stats.unprofitable} (${(stats.unprofitable/stats.validated*100).toFixed(1)}%)`)
    console.log(`\n💵 USD METRICS:`)
    console.log(`   Total Gross Profit: $${stats.totalProfitUsd.toFixed(2)}`)
    console.log(`   Total Gas Costs: $${stats.totalGasCostUsd.toFixed(2)}`)
    console.log(`   Total Net Profit: $${stats.totalNetProfitUsd.toFixed(2)} ${stats.totalNetProfitUsd > 0 ? '✅' : '❌'}`)
    console.log(`   Average Net/Trade: $${stats.avgNetProfitUsd.toFixed(2)}`)
    console.log(`   Best Trade: $${stats.bestTradeUsd.toFixed(2)}`)
    console.log(`   Worst Trade: $${stats.worstTradeUsd.toFixed(2)}`)

    if (Object.keys(stats.pairStats).length > 0) {
      console.log(`\n💱 TRADING PAIR STATISTICS:`)
      Object.entries(stats.pairStats)
        .sort((a, b) => b[1].totalProfit - a[1].totalProfit)
        .forEach(([pair, stat]) => {
          console.log(`   ${pair}:`)
          console.log(`      Trades: ${stat.count} (${stat.profitable} profitable)`)
          console.log(`      Total Profit: $${stat.totalProfit.toFixed(2)}`)
          console.log(`      Avg Profit: $${stat.avgProfit.toFixed(2)}`)
          console.log(`      Best Trade: $${stat.bestProfit.toFixed(2)}`)
          
          // Show top DEX combos for this pair
          const topCombos = Object.entries(stat.dexCombos)
            .sort((a, b) => b[1].profit - a[1].profit)
            .slice(0, 3)
          
          if (topCombos.length > 0) {
            console.log(`      Top DEX Routes:`)
            topCombos.forEach(([combo, data]) => {
              console.log(`         ${combo}: ${data.count}x ($${data.profit.toFixed(2)})`)
            })
          }
        })
    }

    if (Object.keys(stats.dexStats).length > 0) {
      console.log(`\n🏪 DEX STATISTICS:`)
      Object.entries(stats.dexStats)
        .sort((a, b) => b[1].totalProfit - a[1].totalProfit)
        .forEach(([dex, stat]) => {
          console.log(`   ${dex}:`)
          console.log(`      Buys: ${stat.buyCount}, Sells: ${stat.sellCount}`)
          console.log(`      Total Contribution: $${stat.totalProfit.toFixed(2)}`)
        })
    }

    // Projections
    console.log(`\n📊 PROJECTIONS (if this continues):`)
    const avgPerTrade = stats.totalNetProfitUsd / stats.validated
    const tradesPerDay = stats.validated / days
    console.log(`   Avg trades/day: ${tradesPerDay.toFixed(1)}`)
    console.log(`   Daily profit: $${(avgPerTrade * tradesPerDay).toFixed(2)}`)
    console.log(`   Weekly profit: $${(avgPerTrade * tradesPerDay * 7).toFixed(2)}`)
    console.log(`   Monthly profit: $${(avgPerTrade * tradesPerDay * 30).toFixed(2)}`)
  }

  console.log('═'.repeat(80) + '\n')
}

// Main CLI
async function main() {
  const args = process.argv.slice(2)
  const command = args[0] || 'summary'

  console.log('🔍 SHADOW TRADE ANALYZER')
  console.log('Fetching ETH price...')
  
  const ethUsdPrice = await getEthUsdPrice()
  console.log(`✅ ETH/USD: $${ethUsdPrice.toFixed(2)}\n`)

  switch (command) {
    case 'list':
      const days = parseInt(args[1]) || 1
      const trades = loadShadowTrades(days)
      
      console.log(`📋 Last ${trades.length} trades (from ${days} day${days > 1 ? 's' : ''}):\n`)
      
      if (trades.length === 0) {
        console.log('❌ No shadow trades found.')
        console.log('💡 Run the bot in shadow mode to generate trades.')
        break
      }

      const limit = parseInt(args[2]) || 20
      trades.slice(0, limit).forEach((trade, index) => {
        console.log(formatTrade(trade, index, ethUsdPrice))
      })
      break

    case 'profitable':
      const allTrades = loadShadowTrades(parseInt(args[1]) || 7)
      const profitableTrades = allTrades.filter(trade => {
        const usdProfit = calculateUsdProfit(trade, ethUsdPrice)
        return usdProfit && usdProfit.isProfitable
      })

      console.log(`💰 Profitable trades (${profitableTrades.length} found):\n`)
      
      profitableTrades
        .sort((a, b) => {
          const profitA = calculateUsdProfit(a, ethUsdPrice).netProfitUsd
          const profitB = calculateUsdProfit(b, ethUsdPrice).netProfitUsd
          return profitB - profitA
        })
        .slice(0, 10)
        .forEach((trade, index) => {
          console.log(formatTrade(trade, index, ethUsdPrice))
        })
      break

    case 'summary':
    default:
      const summaryDays = parseInt(args[1]) || 1
      const summaryTrades = loadShadowTrades(summaryDays)
      
      if (summaryTrades.length === 0) {
        console.log('❌ No shadow trades found.')
        console.log('💡 Run the bot with: npm run start:v3')
        console.log(`   Make sure shadowMode: true in config.json`)
        break
      }

      const stats = await generateSummary(summaryTrades, ethUsdPrice)
      displaySummary(stats, summaryDays, ethUsdPrice)

      // Quick recommendations
      if (stats.totalNetProfitUsd > 0) {
        console.log('✅ RECOMMENDATION: Bot shows positive profitability!')
        console.log('   Consider enabling production mode after 48+ hours of testing.')
      } else {
        console.log('⚠️  RECOMMENDATION: Bot is not yet profitable.')
        console.log('   Reasons to investigate:')
        console.log('   - Gas costs too high relative to profit')
        console.log('   - Price differences too small')
        console.log('   - Adjust PRICE_DIFFERENCE threshold in config.json')
      }
      break

    case 'help':
      console.log('📖 USAGE:')
      console.log('   node view-shadow-trades.js summary [days]    - Show summary (default: 1 day)')
      console.log('   node view-shadow-trades.js list [days]       - List all trades')
      console.log('   node view-shadow-trades.js profitable [days] - Show only profitable trades')
      console.log('   node view-shadow-trades.js help              - Show this help')
      console.log('\nEXAMPLES:')
      console.log('   node view-shadow-trades.js summary 7         - 7-day summary')
      console.log('   node view-shadow-trades.js list 3            - List trades from last 3 days')
      console.log('   node view-shadow-trades.js profitable 7      - Profitable trades from last week')
      break
  }
}

main().catch(console.error)
