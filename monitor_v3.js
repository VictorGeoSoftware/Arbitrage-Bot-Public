// -- ARBITRAGE OPPORTUNITY MONITOR (V3-ONLY) -- //
require("dotenv").config()

const fs = require('fs')
const ethers = require("ethers")
const config = require('./config.json')

// Re-use provider from initialization (already handles local/mainnet)
const { provider } = require('./helpers/initialization')

// V3 ABIs
const { IUniswapV3Pool, IPancakeswapV3Pool } = require('./helpers/abi')

// V3 Helper functions
const { calculateV3Price, getV3PoolContract } = require('./helpers/v3Helper')

// Minimal UniswapV3Factory ABI
const IUniswapV3Factory = [
  "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)"
]

// ────────────────────────────────────────────────────────────────
// CONFIGURATION VALUES
// ----------------------------------------------------------------
const UNITS = config.PROJECT_SETTINGS.PRICE_UNITS
const PRICE_DIFFERENCE = config.PROJECT_SETTINGS.PRICE_DIFFERENCE
// Different DEXs use different fee tiers for ARB/WETH
const DEX_FEE_TIERS = {
  'Uniswap V3': [500, 3000, 10000],     // 0.05%, 0.3%, 1%
  'PancakeSwap V3': [500, 3000, 10000],  // 0.05%, 0.3%, 1%
  'Ramses Exchange': [500, 3000, 10000]  // 0.05%, 0.3%, 1%
}

// Monitoring settings
const MONITORING_INTERVAL = 30000 // 30 seconds
const OPPORTUNITIES_FILE = './opportunities_v3.json'
const MAX_OPPORTUNITIES = 1000 // Maximum opportunities to store

// ----------------------------------------------------------------
// MULTI-PAIR MONITORING CONFIGURATION
// ----------------------------------------------------------------
const MONITORED_PAIRS = [
  {
    token0: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", // WETH
    token1: "0x912CE59144191C1204E64559FE8253a0e49E6548", // ARB
    symbol0: "WETH",
    symbol1: "ARB"
  },
  {
    token0: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", // WETH
    token1: "0x905dfcd5649217c42684f23958568e533c711aa3", // USDC
    symbol0: "WETH",
    symbol1: "USDC"
  },
  {
    token0: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", // WETH
    token1: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", // USDT
    symbol0: "WETH",
    symbol1: "USDT"
  },
  {
    token0: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", // WETH
    token1: "0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a", // GMX
    symbol0: "WETH",
    symbol1: "GMX"
  },
  {
    token0: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", // WETH
    token1: "0x18c11FD286C5EC11c3b683Caa813B77f5163A122", // GNS
    symbol0: "WETH",
    symbol1: "GNS"
  }
]

let isMonitoring = false
let monitoringInterval

// ----------------------------------------------------------------
// Dex initialisation helper
// ----------------------------------------------------------------
function initDexes () {
  const dexes = []

  if (config.UNISWAP?.FACTORY_V3) {
    // Create multiple pool instances for each fee tier
    DEX_FEE_TIERS['Uniswap V3'].forEach(fee => {
      dexes.push({
        name: `Uniswap V3-${fee}`,
        dexName: 'Uniswap V3',
        factory: new ethers.Contract(config.UNISWAP.FACTORY_V3, IUniswapV3Factory, provider),
        abi: IUniswapV3Pool,
        fee: fee
      })
    })
  }

  if (config.PANCAKESWAP?.FACTORY_V3) {
    DEX_FEE_TIERS['PancakeSwap V3'].forEach(fee => {
      dexes.push({
        name: `PancakeSwap V3-${fee}`,
        dexName: 'PancakeSwap V3',
        factory: new ethers.Contract(config.PANCAKESWAP.FACTORY_V3, IUniswapV3Factory, provider),
        abi: IPancakeswapV3Pool,
        fee: fee
      })
    })
  }

  if (config.RAMSES?.FACTORY_V3) {
    DEX_FEE_TIERS['Ramses Exchange'].forEach(fee => {
      dexes.push({
        name: `Ramses Exchange-${fee}`,
        dexName: 'Ramses Exchange',
        factory: new ethers.Contract(config.RAMSES.FACTORY_V3, IUniswapV3Factory, provider),
        abi: IUniswapV3Pool,
        fee: fee
      })
    })
  }

  return dexes
}

// ----------------------------------------------------------------
// Storage helpers
// ----------------------------------------------------------------
const initializeStorage = () => {
  if (!fs.existsSync(OPPORTUNITIES_FILE)) {
    fs.writeFileSync(OPPORTUNITIES_FILE, JSON.stringify({ opportunities: [] }, null, 2))
  }
}

const loadOpportunities = () => {
  try {
    const data = fs.readFileSync(OPPORTUNITIES_FILE, 'utf8')
    return JSON.parse(data)
  } catch (error) {
    console.log('Error loading opportunities:', error.message)
    return { opportunities: [] }
  }
}

const saveOpportunity = (opportunity) => {
  try {
    const data = loadOpportunities()

    // Add timestamp and unique ID
    opportunity.id = Date.now() + Math.random().toString(36).substr(2, 9)
    opportunity.timestamp = new Date().toISOString()

    // Convert BigInt values to strings for JSON serialization
    const sanitizedOpportunity = JSON.parse(JSON.stringify(opportunity, (key, value) =>
      typeof value === 'bigint' ? value.toString() : value
    ))

    // Add to beginning of array (newest first)
    data.opportunities.unshift(sanitizedOpportunity)

    // Keep only the most recent opportunities
    if (data.opportunities.length > MAX_OPPORTUNITIES) {
      data.opportunities = data.opportunities.slice(0, MAX_OPPORTUNITIES)
    }

    fs.writeFileSync(OPPORTUNITIES_FILE, JSON.stringify(data, null, 2))
    console.log(`💾 Opportunity saved: ${opportunity.id}`)

    return opportunity.id
  } catch (error) {
    console.log('Error saving opportunity:', error.message)
    return null
  }
}

// ----------------------------------------------------------------
// V3 Helpers
// ----------------------------------------------------------------
// Use V3 helper functions
async function getPoolContract (dex, token0, token1) {
  return await getV3PoolContract(dex, token0, token1, provider)
}

async function calculatePrice (pool, token0, token1) {
  return await calculateV3Price(pool, token0, token1)
}

// ----------------------------------------------------------------
// Statistics helper
// ----------------------------------------------------------------
const getOpportunityStats = () => {
  const data = loadOpportunities()
  const opportunities = data.opportunities
  if (opportunities.length === 0) {
    return { total: 0, avgPriceDifference: 0, bestOpportunity: null, recentCount: 0 }
  }
  const now = new Date()
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000)

  const recent = opportunities.filter(o => new Date(o.timestamp) > oneHourAgo)
  const avg = opportunities.reduce((sum, o) => sum + o.priceDifference, 0) / opportunities.length
  const best = opportunities.reduce((best, cur) => cur.priceDifference > (best?.priceDifference || 0) ? cur : best, null)
  return { total: opportunities.length, avgPriceDifference: avg.toFixed(4), bestOpportunity: best, recentCount: recent.length }
}

// ----------------------------------------------------------------
// MAIN LOGIC
// ----------------------------------------------------------------
async function monitorPair(pair, dexes) {
  console.log(`\n🔍 Monitoring ${pair.symbol0}/${pair.symbol1} pair...`)
  
  const token0 = {
    address: pair.token0,
    symbol: pair.symbol0,
    decimals: 18 // Default for WETH, GMX, GNS etc.
  }
  
  const token1 = {
    address: pair.token1,
    symbol: pair.symbol1,
    decimals: pair.symbol1 === 'USDC' || pair.symbol1 === 'USDT' ? 6 : 18
  }

  // Get pool contracts for this pair
  const dexPools = []
  for (const dex of dexes) {
    try {
      const pool = await getPoolContract(dex, token0, token1)
      if (pool && pool !== ethers.ZeroAddress) {
        dexPools.push({ dex, pool })
        console.log(`✅ ${dex.name} pool found: ${pool}`)
      }
    } catch (error) {
      console.log(`❌ ${dex.name} pool not found for ${pair.symbol0}/${pair.symbol1}`)
    }
  }

  if (dexPools.length === 0) {
    console.log(`⚠️  No pools found for ${pair.symbol0}/${pair.symbol1}`)
    return
  }

  // Check opportunities for this pair
  await checkForOpportunities(dexPools, token0, token1)
}

async function main () {
  console.log('🔍 Starting Multi-Pair Arbitrage Opportunity Monitor (V3-only)...')
  console.log(`Monitoring ${MONITORED_PAIRS.length} token pairs...`)

  initializeStorage()

  const dexes = initDexes()
  console.log(`Initialized ${dexes.length} DEX instances across all fee tiers`)

  if (dexes.length === 0) {
    console.log('❌ No DEXs configured. Please check config.json')
    return
  }

  isMonitoring = true

  // Monitor all pairs initially
  for (const pair of MONITORED_PAIRS) {
    await monitorPair(pair, dexes)
  }

  // Set up continuous monitoring
  monitoringInterval = setInterval(async () => {
    for (const pair of MONITORED_PAIRS) {
      await monitorPair(pair, dexes)
    }
  }, MONITORING_INTERVAL)

  console.log(`\n🔄 Monitoring ${MONITORED_PAIRS.length} pairs every ${MONITORING_INTERVAL/1000}s...`)
  console.log('Press Ctrl+C to stop monitoring')
}

async function checkForOpportunities (dexPools, token0, token1) {
  if (!isMonitoring) return

  try {
    const currentTime = new Date().toLocaleTimeString()
    console.log(`\n🔄 Checking opportunities at ${currentTime}`)

    const currentBlock = await provider.getBlockNumber()
    console.log(`📦 Block: ${currentBlock}`)

    const prices = {}

    for (const { dex, pool } of dexPools) {
      try {
        const price = await calculatePrice(pool, token0, token1)
        prices[dex.name] = parseFloat(price)
        console.log(`📈 ${dex.name}: ${parseFloat(price).toFixed(UNITS)} ${token0.symbol}/${token1.symbol}`)
      } catch (err) {
        console.log(`❌ Error getting price from ${dex.name}: ${err.message}`)
      }
    }

    // Compare prices pairwise
    const dexNames = Object.keys(prices)
    if (dexNames.length >= 2) {
      for (let i = 0; i < dexNames.length; i++) {
        for (let j = i + 1; j < dexNames.length; j++) {
          const dex1 = dexNames[i]
          const dex2 = dexNames[j]
          const price1 = prices[dex1]
          const price2 = prices[dex2]
          if (!price1 || !price2) continue

          const priceDifference = Math.abs((price1 - price2) / Math.min(price1, price2) * 100)

          if (priceDifference >= PRICE_DIFFERENCE) {
            const opportunity = {
              tokenPair: {
                token0: { address: token0.address, symbol: token0.symbol, decimals: token0.decimals },
                token1: { address: token1.address, symbol: token1.symbol, decimals: token1.decimals }
              },
              exchanges: {
                buyFrom: price1 < price2 ? dex1 : dex2,
                sellTo: price1 < price2 ? dex2 : dex1
              },
              prices: { [dex1]: price1, [dex2]: price2 },
              priceDifference,
              network: 'Arbitrum',
              profitDirection: price1 < price2 ? `Buy ${token0.symbol} on ${dex1}, Sell on ${dex2}` : `Buy ${token0.symbol} on ${dex2}, Sell on ${dex1}`,
              estimatedGas: { limit: config.PROJECT_SETTINGS.GAS_LIMIT },
              blockNumber: currentBlock
            }

            console.log(`\n🎯 OPPORTUNITY FOUND!`)
            console.log(`   Price difference: ${priceDifference.toFixed(4)}%`)
            console.log(`   ${opportunity.profitDirection}`)
            console.log(`   Block: ${currentBlock}`)

            const id = saveOpportunity(opportunity)
            if (id) console.log(`   Saved as ID: ${id}`)
          }
        }
      }
    }

    const stats = getOpportunityStats()
    console.log(`\n📊 Stats: ${stats.total} total, ${stats.recentCount} in last hour, avg: ${stats.avgPriceDifference}%`)
  } catch (err) {
    console.log('❌ Error checking opportunities:', err.message)
  }
}

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Stopping V3 monitor...')
  isMonitoring = false
  if (monitoringInterval) clearInterval(monitoringInterval)

  const stats = getOpportunityStats()
  console.log(`\n📈 Final Stats:`)
  console.log(`   Total opportunities found: ${stats.total}`)
  console.log(`   Average price difference: ${stats.avgPriceDifference}%`)
  if (stats.bestOpportunity) {
    console.log(`   Best opportunity: ${stats.bestOpportunity.priceDifference.toFixed(4)}% (${stats.bestOpportunity.exchanges.buyFrom} → ${stats.bestOpportunity.exchanges.sellTo})`)
  }
  console.log(`\n💾 Opportunities saved to: ${OPPORTUNITIES_FILE}`)
  process.exit(0)
})

main().catch(console.error)
