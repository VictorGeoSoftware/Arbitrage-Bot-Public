/**
 * Graceful Shutdown Handler for Arbitrage Bot
 * 
 * Handles process termination signals and ensures clean shutdown:
 * - Waits for ongoing arbitrage to complete
 * - Removes event listeners from pools
 * - Logs shutdown statistics
 * - Disconnects provider
 */

const config = require('../config.json')
const shadowTradeLogger = require('./shadowTradeLogger')

class ShutdownHandler {
  constructor() {
    this.isShuttingDown = false
    this.activePools = {
      uniswap: null,
      pancakeswap: null,
      ramses: null
    }
    this.provider = null
    this.isExecutingRef = null // Reference to isExecuting flag
  }

  /**
   * Initialize the shutdown handler
   * @param {Object} options - Configuration options
   * @param {Object} options.pools - Pool contracts { uniswap, pancakeswap, ramses }
   * @param {Object} options.provider - Ethers provider
   * @param {Object} options.isExecutingRef - Reference to isExecuting flag { get, set }
   * @param {Object} options.wsManager - WebSocket manager instance (optional)
   * @param {Object} options.discoveryClient - Token Hunter client instance (optional)
   */
  initialize({ pools, provider, isExecutingRef, wsManager, discoveryClient }) {
    this.activePools = {
      uniswap: pools.UNISWAP || null,
      pancakeswap: pools.PANCAKESWAP || null,
      sushiswap: pools.SUSHISWAP || null
    }
    this.provider = provider
    this.isExecutingRef = isExecutingRef
    this.wsManager = wsManager || null
    this.discoveryClient = discoveryClient || null
    
    // Register signal handlers
    this.registerSignalHandlers()
    
    console.log('🛡️  Graceful shutdown handler initialized')
  }

  /**
   * Register process signal handlers
   */
  registerSignalHandlers() {
    // Handle termination signals
    process.on('SIGTERM', () => this.gracefulShutdown('SIGTERM'))
    process.on('SIGINT', () => this.gracefulShutdown('SIGINT'))
    process.on('SIGHUP', () => this.gracefulShutdown('SIGHUP'))

    // Handle uncaught errors
    process.on('uncaughtException', (error) => {
      console.error('💥 Uncaught Exception:', error)
      this.gracefulShutdown('uncaughtException')
    })

    process.on('unhandledRejection', (reason, promise) => {
      console.error('💥 Unhandled Promise Rejection:', reason)
      this.gracefulShutdown('unhandledRejection')
    })
  }

  /**
   * Main graceful shutdown function
   * @param {string} signal - The signal that triggered shutdown
   */
  async gracefulShutdown(signal) {
    if (this.isShuttingDown) {
      console.log('⚠️  Shutdown already in progress...')
      return
    }
    
    this.isShuttingDown = true
    
    console.log(`\n${'═'.repeat(80)}`)
    console.log(`🛑 Received ${signal} - Initiating graceful shutdown...`)
    console.log('═'.repeat(80))
    
    try {
      // Step 1: Wait for ongoing arbitrage
      await this.waitForArbitrage()
      
      // Step 2: Remove event listeners
      await this.cleanupPoolListeners()
      
      // Step 3: Disconnect from Token Hunter
      await this.disconnectDiscoveryClient()
      
      // Step 4: Log shutdown statistics
      await this.logShutdownStats()
      
      // Step 5: Disconnect provider
      await this.disconnectProvider()
      
      console.log(`\n${'═'.repeat(80)}`)
      console.log('✅ Graceful shutdown complete!')
      console.log(`📊 Shadow trades logged to: ${config.PROJECT_SETTINGS.shadowLogPath}`)
      console.log(`📅 Timestamp: ${new Date().toISOString()}`)
      console.log('═'.repeat(80) + '\n')
      
      process.exit(0)
      
    } catch (error) {
      console.error('❌ Error during shutdown:', error.message)
      console.log('⚠️  Forcing shutdown...')
      process.exit(1)
    }
  }

  /**
   * Wait for ongoing arbitrage to complete
   */
  async waitForArbitrage() {
    if (!this.isExecutingRef || !this.isExecutingRef.get()) {
      console.log('✅ No ongoing arbitrage')
      return
    }
    
    console.log('⏳ Waiting for ongoing arbitrage to complete...')
    
    let waitCount = 0
    const maxWait = 30 // Maximum 30 seconds
    
    while (this.isExecutingRef.get() && waitCount < maxWait) {
      await new Promise(resolve => setTimeout(resolve, 1000))
      waitCount++
      
      if (waitCount % 5 === 0) {
        console.log(`   Still waiting... (${waitCount}s / ${maxWait}s)`)
      }
    }
    
    if (this.isExecutingRef.get()) {
      console.log(`⚠️  Arbitrage still running after ${maxWait}s, forcing shutdown...`)
    } else {
      console.log('✅ Arbitrage completed successfully')
    }
  }

  /**
   * Remove all event listeners from pool contracts
   */
  async cleanupPoolListeners() {
    console.log('🔌 Removing event listeners from pools...')
    
    const pools = [
      { name: 'Uniswap V3', pool: this.activePools.uniswap },
      { name: 'PancakeSwap V3', pool: this.activePools.pancakeswap },
      { name: 'SushiSwap V3', pool: this.activePools.sushiswap }
    ]
    
    for (const { name, pool } of pools) {
      if (pool) {
        try {
          pool.removeAllListeners('Swap')
          console.log(`   ✅ ${name} listeners removed`)
        } catch (error) {
          console.log(`   ⚠️  ${name} cleanup error: ${error.message}`)
        }
      }
    }
  }

  /**
   * Disconnect from Token Hunter Discovery Service
   */
  async disconnectDiscoveryClient() {
    if (!this.discoveryClient) {
      return
    }
    
    try {
      if (typeof this.discoveryClient.disconnect === 'function') {
        this.discoveryClient.disconnect()
        console.log('🕵️ Disconnected from Token Hunter')
      }
    } catch (error) {
      console.log(`   ⚠️  Token Hunter disconnect error: ${error.message}`)
    }
  }

  /**
   * Log shutdown statistics and summary
   */
  async logShutdownStats() {
    console.log('📝 Generating shutdown summary...')
    
    try {
      // Print today's shadow trade summary
      await shadowTradeLogger.printSummary(1)
    } catch (error) {
      console.log(`   ⚠️  Couldn't print summary: ${error.message}`)
    }
  }

  /**
   * Disconnect the provider if possible
   */
  async disconnectProvider() {
    // Use WebSocket manager if available for proper shutdown
    if (this.wsManager) {
      try {
        await this.wsManager.shutdown()
        return
      } catch (error) {
        console.log(`   ⚠️  WebSocket manager shutdown error: ${error.message}`)
      }
    }
    
    // Fallback to direct provider disconnect
    if (!this.provider) {
      return
    }
    
    try {
      // Check if provider has destroy method
      if (typeof this.provider.destroy === 'function') {
        await this.provider.destroy()
        console.log('🔌 Provider disconnected')
      } else if (typeof this.provider.removeAllListeners === 'function') {
        // Fallback: remove all listeners if destroy not available
        this.provider.removeAllListeners()
        console.log('🔌 Provider listeners removed')
      }
    } catch (error) {
      console.log(`   ⚠️  Provider disconnect error: ${error.message}`)
    }
  }

  /**
   * Force immediate shutdown (emergency use only)
   */
  forceShutdown(reason = 'Manual force shutdown') {
    console.log(`\n⚠️  FORCE SHUTDOWN: ${reason}`)
    process.exit(1)
  }
}

// Export singleton instance
module.exports = new ShutdownHandler()
