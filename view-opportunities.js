// -- OPPORTUNITY VIEWER & ANALYZER -- //
const fs = require('fs')
const path = require('path')

const OPPORTUNITIES_FILE = './opportunities.json'

// Load opportunities
const loadOpportunities = () => {
  try {
    if (!fs.existsSync(OPPORTUNITIES_FILE)) {
      console.log('❌ No opportunities file found. Run the monitor first.')
      return { opportunities: [] }
    }
    
    const data = fs.readFileSync(OPPORTUNITIES_FILE, 'utf8')
    return JSON.parse(data)
  } catch (error) {
    console.log('Error loading opportunities:', error.message)
    return { opportunities: [] }
  }
}

// Format opportunity for display
const formatOpportunity = (opp, index) => {
  const date = new Date(opp.timestamp).toLocaleString()
  const token0Symbol = opp.tokenPair.token0.symbol
  const token1Symbol = opp.tokenPair.token1.symbol
  
  return `
📊 Opportunity #${index + 1} (ID: ${opp.id})
   ⏰ Time: ${date}
   📦 Block: ${opp.blockNumber || 'N/A'}
   💱 Pair: ${token0Symbol}/${token1Symbol}
   🔄 Direction: ${opp.profitDirection}
   📈 Price Difference: ${opp.priceDifference.toFixed(4)}%
   🏪 Buy from: ${opp.exchanges.buyFrom} (Price: ${opp.prices[opp.exchanges.buyFrom]})
   🏪 Sell to: ${opp.exchanges.sellTo} (Price: ${opp.prices[opp.exchanges.sellTo]})
   💧 Liquidity: ${opp.exchanges.buyFrom}: ${opp.liquidity[opp.exchanges.buyFrom]}, ${opp.exchanges.sellTo}: ${opp.liquidity[opp.exchanges.sellTo]}
   ⛽ Pool Fee: ${opp.poolFee}
   🌐 Network: ${opp.network}
   📍 Token Addresses:
      ${token0Symbol}: ${opp.tokenPair.token0.address}
      ${token1Symbol}: ${opp.tokenPair.token1.address}
${'─'.repeat(80)}`
}

// Get detailed statistics
const getDetailedStats = (opportunities) => {
  if (opportunities.length === 0) {
    return {
      total: 0,
      timeRange: null,
      exchangeStats: {},
      priceRanges: {},
      hourlyDistribution: {}
    }
  }
  
  const now = new Date()
  const timestamps = opportunities.map(opp => new Date(opp.timestamp))
  const oldest = new Date(Math.min(...timestamps))
  const newest = new Date(Math.max(...timestamps))
  
  // Exchange statistics
  const exchangeStats = {}
  opportunities.forEach(opp => {
    const buyExchange = opp.exchanges.buyFrom
    const sellExchange = opp.exchanges.sellTo
    
    if (!exchangeStats[buyExchange]) exchangeStats[buyExchange] = { buyCount: 0, sellCount: 0, totalProfit: 0 }
    if (!exchangeStats[sellExchange]) exchangeStats[sellExchange] = { buyCount: 0, sellCount: 0, totalProfit: 0 }
    
    exchangeStats[buyExchange].buyCount++
    exchangeStats[sellExchange].sellCount++
    exchangeStats[buyExchange].totalProfit += opp.priceDifference
    exchangeStats[sellExchange].totalProfit += opp.priceDifference
  })
  
  // Price difference ranges
  const priceRanges = {
    '0-1%': 0,
    '1-2%': 0,
    '2-5%': 0,
    '5%+': 0
  }
  
  opportunities.forEach(opp => {
    const diff = opp.priceDifference
    if (diff < 1) priceRanges['0-1%']++
    else if (diff < 2) priceRanges['1-2%']++
    else if (diff < 5) priceRanges['2-5%']++
    else priceRanges['5%+']++
  })
  
  // Hourly distribution
  const hourlyDistribution = {}
  opportunities.forEach(opp => {
    const hour = new Date(opp.timestamp).getHours()
    hourlyDistribution[hour] = (hourlyDistribution[hour] || 0) + 1
  })
  
  return {
    total: opportunities.length,
    timeRange: `${oldest.toLocaleString()} - ${newest.toLocaleString()}`,
    avgPriceDifference: (opportunities.reduce((sum, opp) => sum + opp.priceDifference, 0) / opportunities.length).toFixed(4),
    maxPriceDifference: Math.max(...opportunities.map(opp => opp.priceDifference)).toFixed(4),
    exchangeStats,
    priceRanges,
    hourlyDistribution
  }
}

// Filter opportunities
const filterOpportunities = (opportunities, filters = {}) => {
  return opportunities.filter(opp => {
    // Filter by minimum price difference
    if (filters.minPriceDiff && opp.priceDifference < filters.minPriceDiff) return false
    
    // Filter by exchange
    if (filters.exchange && 
        !opp.exchanges.buyFrom.includes(filters.exchange) && 
        !opp.exchanges.sellTo.includes(filters.exchange)) return false
    
    // Filter by time range (hours ago)
    if (filters.hoursAgo) {
      const cutoff = new Date(Date.now() - filters.hoursAgo * 60 * 60 * 1000)
      if (new Date(opp.timestamp) < cutoff) return false
    }
    
    return true
  })
}

// Export opportunity for manual execution
const exportOpportunityForExecution = (opportunity) => {
  const executionData = {
    id: opportunity.id,
    timestamp: opportunity.timestamp,
    tokenPair: opportunity.tokenPair,
    execution: {
      step1: {
        action: 'BUY',
        exchange: opportunity.exchanges.buyFrom,
        token: opportunity.tokenPair.token0.symbol,
        price: opportunity.prices[opportunity.exchanges.buyFrom],
        tokenAddress: opportunity.tokenPair.token0.address
      },
      step2: {
        action: 'SELL',
        exchange: opportunity.exchanges.sellTo,
        token: opportunity.tokenPair.token0.symbol,
        price: opportunity.prices[opportunity.exchanges.sellTo],
        tokenAddress: opportunity.tokenPair.token0.address
      },
      expectedProfit: `${opportunity.priceDifference.toFixed(4)}%`,
      poolFee: opportunity.poolFee,
      gasEstimate: opportunity.estimatedGas
    },
    warnings: [
      'Verify current prices before execution',
      'Check liquidity levels',
      'Consider slippage and gas costs',
      'Ensure sufficient balance for trade'
    ]
  }
  
  return executionData
}

// Main CLI interface
const main = () => {
  const args = process.argv.slice(2)
  const command = args[0] || 'list'
  
  const data = loadOpportunities()
  const opportunities = data.opportunities
  
  console.log('🔍 ARBITRAGE OPPORTUNITY VIEWER')
  console.log('═'.repeat(50))
  
  switch (command) {
    case 'list':
    case 'ls':
      const limit = parseInt(args[1]) || 10
      console.log(`📋 Showing last ${Math.min(limit, opportunities.length)} opportunities:\n`)
      
      opportunities.slice(0, limit).forEach((opp, index) => {
        console.log(formatOpportunity(opp, index))
      })
      break
      
    case 'stats':
      const stats = getDetailedStats(opportunities)
      console.log(`📊 DETAILED STATISTICS`)
      console.log(`   Total Opportunities: ${stats.total}`)
      if (stats.total > 0) {
        console.log(`   Time Range: ${stats.timeRange}`)
        console.log(`   Average Price Difference: ${stats.avgPriceDifference}%`)
        console.log(`   Maximum Price Difference: ${stats.maxPriceDifference}%`)
        
        console.log(`\n🏪 Exchange Statistics:`)
        Object.entries(stats.exchangeStats).forEach(([exchange, stat]) => {
          console.log(`   ${exchange}: ${stat.buyCount} buys, ${stat.sellCount} sells`)
        })
        
        console.log(`\n📈 Price Difference Distribution:`)
        Object.entries(stats.priceRanges).forEach(([range, count]) => {
          console.log(`   ${range}: ${count} opportunities`)
        })
        
        console.log(`\n⏰ Hourly Distribution:`)
        for (let hour = 0; hour < 24; hour++) {
          const count = stats.hourlyDistribution[hour] || 0
          if (count > 0) {
            console.log(`   ${hour.toString().padStart(2, '0')}:00 - ${count} opportunities`)
          }
        }
      }
      break
      
    case 'filter':
      const minPriceDiff = parseFloat(args[1])
      const exchange = args[2]
      const hoursAgo = parseInt(args[3])
      
      const filters = {}
      if (minPriceDiff) filters.minPriceDiff = minPriceDiff
      if (exchange) filters.exchange = exchange
      if (hoursAgo) filters.hoursAgo = hoursAgo
      
      const filtered = filterOpportunities(opportunities, filters)
      console.log(`🔍 Filtered Results (${filtered.length} opportunities):\n`)
      
      filtered.slice(0, 20).forEach((opp, index) => {
        console.log(formatOpportunity(opp, index))
      })
      break
      
    case 'export':
      const oppId = args[1]
      if (!oppId) {
        console.log('❌ Please provide opportunity ID: node view-opportunities.js export <ID>')
        break
      }
      
      const opportunity = opportunities.find(opp => opp.id === oppId)
      if (!opportunity) {
        console.log(`❌ Opportunity with ID ${oppId} not found`)
        break
      }
      
      const executionData = exportOpportunityForExecution(opportunity)
      const filename = `execution-${oppId}.json`
      
      fs.writeFileSync(filename, JSON.stringify(executionData, null, 2))
      console.log(`💾 Execution data exported to: ${filename}`)
      console.log(`\n📋 Quick Summary:`)
      console.log(`   Buy ${opportunity.tokenPair.token0.symbol} on ${opportunity.exchanges.buyFrom}`)
      console.log(`   Sell ${opportunity.tokenPair.token0.symbol} on ${opportunity.exchanges.sellTo}`)
      console.log(`   Expected Profit: ${opportunity.priceDifference.toFixed(4)}%`)
      break
      
    case 'best':
      const count = parseInt(args[1]) || 5
      const bestOpps = opportunities
        .sort((a, b) => b.priceDifference - a.priceDifference)
        .slice(0, count)
      
      console.log(`🏆 Top ${count} Best Opportunities:\n`)
      bestOpps.forEach((opp, index) => {
        console.log(formatOpportunity(opp, index))
      })
      break
      
    case 'help':
    default:
      console.log(`📖 USAGE:`)
      console.log(`   node view-opportunities.js list [limit]     - List recent opportunities`)
      console.log(`   node view-opportunities.js stats            - Show detailed statistics`)
      console.log(`   node view-opportunities.js filter <min%> [exchange] [hours] - Filter opportunities`)
      console.log(`   node view-opportunities.js export <ID>     - Export opportunity for execution`)
      console.log(`   node view-opportunities.js best [count]    - Show best opportunities`)
      console.log(`   node view-opportunities.js help            - Show this help`)
      console.log(`\nExamples:`)
      console.log(`   node view-opportunities.js list 20`)
      console.log(`   node view-opportunities.js filter 2.0 Uniswap 24`)
      console.log(`   node view-opportunities.js export abc123def456`)
      break
  }
  
  if (opportunities.length === 0) {
    console.log('\n💡 No opportunities found yet. Start the monitor with: node monitor_v3.js')
  }
}

main()
