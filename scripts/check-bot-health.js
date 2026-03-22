require("dotenv").config()
const ethers = require('ethers')

/**
 * Health Check Script for Arbitrage Bot
 * 
 * Verifies WebSocket connection to Alchemy/RPC provider
 * Usage: node scripts/check-bot-health.js
 * Exit code: 0 = healthy, 1 = unhealthy
 */

async function checkHealth() {
  console.log('🏥 Arbitrage Bot Health Check\n')
  
  try {
    let provider
    
    if (process.env.ALCHEMY_API_KEY) {
      console.log('📡 Testing Alchemy WebSocket connection...')
      provider = new ethers.WebSocketProvider(`wss://arb-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`)
    } else {
      console.log('📡 Testing public RPC connection...')
      provider = new ethers.JsonRpcProvider('https://arb1.arbitrum.io/rpc')
    }
    
    // Test connection by fetching block number
    const startTime = Date.now()
    const blockNumber = await provider.getBlockNumber()
    const latency = Date.now() - startTime
    
    console.log(`✅ Connection successful!`)
    console.log(`   Current block: ${blockNumber}`)
    console.log(`   Response time: ${latency}ms`)
    
    // Test a second request to verify sustained connection
    const network = await provider.getNetwork()
    console.log(`   Network: ${network.name} (Chain ID: ${network.chainId})`)
    
    // Clean up
    if (provider.websocket) {
      await provider.destroy()
      console.log(`🔌 WebSocket closed cleanly\n`)
    }
    
    console.log('✅ Health check passed!\n')
    process.exit(0)
    
  } catch (error) {
    console.error(`❌ Health check failed!`)
    console.error(`   Error: ${error.message}`)
    
    if (error.code) {
      console.error(`   Code: ${error.code}`)
    }
    
    console.log('')
    process.exit(1)
  }
}

checkHealth()
