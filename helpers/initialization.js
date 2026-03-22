require("dotenv").config()
const ethers = require('ethers')
const WebSocketManager = require('./WebSocketManager')

/**
 * This file initializes contracts for V3 arbitrage trading.
 * V2 DEX support has been removed.
 */

const config = require('../config.json')

// Create WebSocket manager instance
const wsManager = new WebSocketManager(config)

// Initialize provider
let provider
let providerInitPromise

const initializeProvider = async () => {
  if (!providerInitPromise) {
    providerInitPromise = wsManager.initialize()
  }
  provider = await providerInitPromise
  return provider
}

// Start initialization immediately
initializeProvider().catch(err => {
  console.error('❌ Failed to initialize provider:', err)
  process.exit(1)
})

// -- SETUP ARBITRAGE CONTRACT -- //
let arbitrage

const initializeArbitrageContract = async () => {
  if (!config.PROJECT_SETTINGS.isDeployed) {
    return null
  }

  // Wait for provider to be ready
  if (!provider) {
    await initializeProvider()
  }

  const { abi } = require('../artifacts/contracts/Arbitrage.sol/Arbitrage.json')
  arbitrage = new ethers.Contract(config.PROJECT_SETTINGS.ARBITRAGE_ADDRESS, abi, provider)
  return arbitrage
}

// Initialize contract
initializeArbitrageContract().catch(err => {
  console.error('❌ Failed to initialize arbitrage contract:', err)
})

module.exports = {
  get provider() {
    return provider
  },
  get arbitrage() {
    return arbitrage
  },
  wsManager,
  initializeProvider,
  initializeArbitrageContract
}