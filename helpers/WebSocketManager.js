require("dotenv").config()
const ethers = require('ethers')
const EventEmitter = require('events')

/**
 * WebSocket Connection Manager with Automatic Reconnection
 * 
 * Handles WebSocket provider lifecycle:
 * - Monitors connection health
 * - Automatic reconnection on disconnect
 * - Event emission for reconnection handling
 * - Keep-alive heartbeat mechanism
 */
class WebSocketManager extends EventEmitter {
  constructor(config) {
    super()
    this.config = config
    this.provider = null
    this.wsUrl = null
    this.reconnectAttempts = 0
    this.maxReconnectAttempts = 10
    this.reconnectDelay = 5000 // 5 seconds
    this.heartbeatInterval = 60000 // 60 seconds (reduced from 30s to save RPC calls)
    this.heartbeatTimer = null
    this.isConnecting = false
    this.isShuttingDown = false
  }

  /**
   * Initialize WebSocket provider with reconnection logic
   */
  async initialize() {
    console.log('🔌 Initializing WebSocket connection...')
    
    // Determine WebSocket URL
    if (this.config.PROJECT_SETTINGS.isLocal) {
      this.wsUrl = `ws://127.0.0.1:8545/`
    } else if (process.env.ALCHEMY_API_KEY) {
      this.wsUrl = `wss://arb-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`
    } else {
      console.log('⚠️  No ALCHEMY_API_KEY found - using HTTP provider (no auto-reconnect)')
      this.provider = new ethers.JsonRpcProvider('https://arb1.arbitrum.io/rpc')
      return this.provider
    }

    return this.connect()
  }

  /**
   * Establish WebSocket connection
   */
  async connect() {
    if (this.isConnecting || this.isShuttingDown) {
      return this.provider
    }

    this.isConnecting = true

    try {
      // Create new WebSocket provider
      this.provider = new ethers.WebSocketProvider(this.wsUrl)
      
      // Wait for provider to be ready
      await this.provider.ready
      
      console.log('✅ WebSocket connected successfully')
      this.reconnectAttempts = 0
      this.isConnecting = false

      // Setup event handlers
      this.setupProviderHandlers()

      // Start heartbeat
      this.startHeartbeat()

      // Emit connection event
      this.emit('connected', this.provider)

      return this.provider

    } catch (error) {
      console.error('❌ WebSocket connection failed:', error.message)
      this.isConnecting = false
      
      // Attempt reconnection
      await this.handleReconnect('Connection failed')
      
      return this.provider
    }
  }

  /**
   * Setup provider event handlers
   */
  setupProviderHandlers() {
    // Handle WebSocket errors
    this.provider.websocket.on('error', (error) => {
      console.error('🔴 WebSocket error:', error.message)
      this.handleReconnect('WebSocket error')
    })

    // Handle WebSocket close
    this.provider.websocket.on('close', (code, reason) => {
      console.warn(`⚠️  WebSocket closed (code: ${code}, reason: ${reason || 'No reason'})`)
      this.stopHeartbeat()
      
      if (!this.isShuttingDown) {
        this.handleReconnect('Connection closed')
      }
    })

    // Handle provider errors
    this.provider.on('error', (error) => {
      console.error('🔴 Provider error:', error.message)
    })

    // Handle network changes
    this.provider.on('network', (newNetwork, oldNetwork) => {
      if (oldNetwork) {
        console.log(`🔄 Network changed from ${oldNetwork.chainId} to ${newNetwork.chainId}`)
      }
    })
  }

  /**
   * Handle reconnection logic
   */
  async handleReconnect(reason) {
    if (this.isShuttingDown || this.isConnecting) {
      return
    }

    this.stopHeartbeat()

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.error(`❌ Max reconnection attempts (${this.maxReconnectAttempts}) reached. Giving up.`)
      this.emit('failed', new Error('Max reconnection attempts reached'))
      process.exit(1)
      return
    }

    this.reconnectAttempts++
    const delay = this.reconnectDelay * Math.min(this.reconnectAttempts, 5) // Exponential backoff (max 5x)

    console.log(`\n${'─'.repeat(80)}`)
    console.log(`🔄 Reconnection attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts}`)
    console.log(`   Reason: ${reason}`)
    console.log(`   Waiting ${delay/1000}s before reconnecting...`)
    console.log('─'.repeat(80))

    // Emit disconnect event
    this.emit('disconnected', reason)

    // Clean up old provider
    if (this.provider) {
      try {
        await this.provider.destroy()
      } catch (err) {
        console.log('   Note: Provider cleanup had minor issues (expected)')
      }
      this.provider = null
    }

    // Wait before reconnecting
    await new Promise(resolve => setTimeout(resolve, delay))

    // Attempt to reconnect
    await this.connect()
  }

  /**
   * Start heartbeat mechanism
   */
  startHeartbeat() {
    this.stopHeartbeat()

    this.heartbeatTimer = setInterval(async () => {
      try {
        // Send a lightweight request to check connection
        const blockNumber = await this.provider.getBlockNumber()
        // console.log(`💓 Heartbeat: Block ${blockNumber}`)
      } catch (error) {
        console.error('💔 Heartbeat failed:', error.message)
        this.handleReconnect('Heartbeat failure')
      }
    }, this.heartbeatInterval)

    console.log(`💓 Heartbeat started (interval: ${this.heartbeatInterval/1000}s)`)
  }

  /**
   * Stop heartbeat mechanism
   */
  stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  /**
   * Get current provider
   */
  getProvider() {
    return this.provider
  }

  /**
   * Check if connected
   */
  isConnected() {
    return this.provider && !this.isConnecting
  }

  /**
   * Graceful shutdown
   */
  async shutdown() {
    console.log('🔌 Shutting down WebSocket manager...')
    this.isShuttingDown = true
    
    this.stopHeartbeat()

    if (this.provider) {
      try {
        await this.provider.destroy()
        console.log('✅ WebSocket connection closed')
      } catch (error) {
        console.log('⚠️  WebSocket cleanup error:', error.message)
      }
    }
  }
}

module.exports = WebSocketManager
