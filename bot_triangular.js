/**
 * Triangular Arbitrage Bot
 * 
 * Separate entrypoint for triangular (3+ leg) arbitrage opportunities.
 * Reuses existing infrastructure: DexManager, adapters, FlashLoanExecutor, analytics.
 * 
 * Run with: node bot_triangular.js
 * Or via PM2: pm2 start bot_triangular.js --name "triangular-bot"
 */

// Early logging before any imports
console.log('[Triangular] Bot starting...')
console.log('[Triangular] Node version:', process.version)
console.log('[Triangular] Working directory:', process.cwd())

try {
  require("dotenv").config()
  console.log('[Triangular] dotenv loaded')
} catch (e) {
  console.error('[Triangular] Failed to load dotenv:', e.message)
}

// Skip server.js - the main bot handles the API server on port 5000
// Triangular bot runs headless without its own HTTP server
console.log('[Triangular] Skipping server helper (using main bot API server)')

console.log('[Triangular] Loading core modules...')

const ethers = require("ethers")
const dynamicConfig = require('./helpers/DynamicConfig')
const config = dynamicConfig.getConfig()

console.log('[Triangular] Config loaded, TRIANGULAR.ENABLED:', config.TRIANGULAR?.ENABLED)

const { getTokenAndContract } = require('./helpers/helpers')
const initialization = require('./helpers/initialization')
const { createAdaptersFromRegistry } = require('./adapters')
const DexManager = require('./services/DexManager')
const LoggerService = require('./services/LoggerService')

console.log('[Triangular] All core modules loaded successfully')

const FlashLoanExecutor = require('./helpers/FlashLoanExecutor')
const FlashLoanService = require('./services/FlashLoanService')
const EventCoordinator = require('./services/EventCoordinator')
const TriangularArbitrageService = require('./services/TriangularArbitrageService')
const shutdownHandler = require('./helpers/ShutdownHandler')
const analyticsIntegration = require('./services/AnalyticsIntegration')

console.log('[Triangular] All services loaded successfully')

const logger = new LoggerService({
  level: process.env.LOG_LEVEL || 'INFO',
  prefix: '[Triangular]',
  minimalMode: process.env.QUIET_MODE === 'true',
  logToAnalytics: process.env.LOG_TO_ANALYTICS === 'true'
})

const getProvider = () => initialization.provider
const getArbitrage = () => initialization.arbitrage
const wsManager = initialization.wsManager
const initializeProvider = initialization.initializeProvider

let dexAdapters = null
let dexManager = null
let flashLoanService = null
let flashLoanExecutor = null
let triangularService = null
let eventCoordinator = null

let isExecuting = false
const isExecutingRef = {
  get: () => isExecuting,
  set: (value) => { isExecuting = value }
}

/**
 * Get triangular configuration with defaults
 */
function getTriangularConfig() {
  const triangularConfig = config.TRIANGULAR || {}
  
  return {
    enabled: triangularConfig.ENABLED !== false,
    scanIntervalMs: triangularConfig.SCAN_INTERVAL_MS || 5000,
    baseTokens: triangularConfig.BASE_TOKENS || ['WETH'],
    intermediateTokens: triangularConfig.INTERMEDIATE_TOKENS || [],
    maxTrianglesPerScan: triangularConfig.MAX_TRIANGLES_PER_SCAN || 50,
    minProfitThreshold: triangularConfig.MIN_PROFIT_THRESHOLD || 0.1,
    flashLoanAmount: triangularConfig.FLASH_LOAN_AMOUNT || '1.0',
    shadowMode: triangularConfig.SHADOW_MODE !== false,
    maxConcurrentScans: triangularConfig.MAX_CONCURRENT_SCANS || 1
  }
}

/**
 * Load token objects from symbols
 */
async function loadTokens(symbols, provider) {
  const tokens = []
  const commonTokens = config.COMMON_TOKENS || {}
  
  for (const symbol of symbols) {
    const address = commonTokens[symbol]
    if (!address) {
      logger.warn(`Token ${symbol} not found in COMMON_TOKENS, skipping`)
      continue
    }
    
    try {
      const { token0: token } = await getTokenAndContract(address, address, provider)
      tokens.push(token)
      logger.detail(`Loaded token: ${token.symbol} (${token.address})`)
    } catch (e) {
      logger.warn(`Failed to load token ${symbol}: ${e.message}`)
    }
  }
  
  return tokens
}

/**
 * Execute a single scan cycle
 */
async function scanForOpportunities() {
  if (isExecuting) {
    logger.detail('Scan skipped - execution in progress')
    return
  }
  
  const triangularConfig = getTriangularConfig()
  
  try {
    const flashAmount = ethers.parseEther(triangularConfig.flashLoanAmount)
    
    // Find opportunities
    const opportunities = await triangularService.findOpportunities(flashAmount)
    
    if (opportunities.length === 0) {
      logger.detail('No profitable triangles found')
      return
    }
    
    // Process best opportunity
    const best = opportunities[0]
    const pathStr = best.triangle.path.map(t => t.symbol).join(' → ')
    
    logger.opportunity(`Best: ${pathStr} | Profit: ${best.profitPercentage.toFixed(3)}%`)
    
    // Build executable route
    const executableRoute = triangularService.buildExecutableRoute(best)
    
    if (triangularConfig.shadowMode) {
      // Shadow mode: validate only
      isExecuting = true
      
      try {
        const result = await flashLoanExecutor.validateMultiLegArbitrage({
          route: executableRoute,
          account: getProvider().getSigner ? await getProvider().getSigner() : getArbitrage().runner,
          pairConfig: null
        })
        
        if (result.success) {
          logger.success(`SHADOW VALIDATED: ${pathStr} | Profit: ${result.profitFormatted} ${executableRoute.flashToken.symbol}`)
          
          analyticsIntegration.logExecution({
            pair: pathStr,
            mode: 'SHADOW',
            routeType: '3-leg',
            success: true,
            estimatedProfit: result.profitFormatted,
            estimatedProfitPercent: result.profitPercentage
          })
        } else {
          logger.detail(`Shadow validation failed: ${result.reason}`)
        }
      } finally {
        isExecuting = false
      }
    } else {
      // Live mode: execute trade
      isExecuting = true
      
      try {
        logger.execution(`EXECUTING: ${pathStr}`)
        
        const result = await flashLoanExecutor.executeMultiLegArbitrage({
          route: executableRoute,
          account: getProvider().getSigner ? await getProvider().getSigner() : getArbitrage().runner,
          pairConfig: null
        })
        
        if (result.success) {
          logger.success(`TRADE EXECUTED: ${result.txHash}`)
        } else {
          logger.error(`Trade failed: ${result.error}`)
        }
      } finally {
        isExecuting = false
      }
    }
    
  } catch (e) {
    logger.error(`Scan error: ${e.message}`)
    isExecuting = false
  }
}

/**
 * Main entry point
 */
async function main() {
  const triangularConfig = getTriangularConfig()
  
  logger.separator()
  logger.info('╔══════════════════════════════════════════╗')
  logger.info('║     TRIANGULAR ARBITRAGE BOT v1.0        ║')
  logger.info('╚══════════════════════════════════════════╝')
  logger.separator()
  
  // Log startup
  analyticsIntegration.logStartup({
    version: '1.0.0',
    botType: 'triangular',
    network: 'arbitrum',
    shadowMode: triangularConfig.shadowMode
  })
  
  if (!triangularConfig.enabled) {
    logger.warn('Triangular arbitrage is DISABLED in config')
    logger.info('Set TRIANGULAR.ENABLED = true in config.json to enable')
    return
  }
  
  // Initialize provider
  logger.info('Initializing provider...')
  await initializeProvider()
  const provider = getProvider()
  logger.success('Provider ready')
  
  // Initialize DEX adapters
  logger.info('Initializing DEX adapters...')
  const dexRegistry = require('./dex-registry.json')
  dexAdapters = await createAdaptersFromRegistry(dexRegistry, provider)
  logger.success(`Initialized ${Object.keys(dexAdapters).length} DEX adapters`)
  
  // Initialize DexManager
  dexManager = new DexManager({
    provider,
    logger,
    priceCacheTTL: 2000
  })
  await dexManager.initialize(dexAdapters)
  logger.success(`DexManager ready with ${dexManager.getDexKeys().length} DEXes`)
  
  // Initialize FlashLoanService
  flashLoanService = new FlashLoanService(provider, config)
  await flashLoanService.initialize()
  logger.success('FlashLoanService ready')
  
  // Initialize FlashLoanExecutor
  const arbitrage = getArbitrage()
  flashLoanExecutor = new FlashLoanExecutor(
    arbitrage,
    config.PROJECT_SETTINGS?.GAS_LIMIT || 500000,
    { pairName: 'Triangular' }
  )
  logger.success('FlashLoanExecutor ready')
  
  // Initialize EventCoordinator
  eventCoordinator = new EventCoordinator({
    debounceDelay: 100,
    timeoutDuration: 10000,
    enableQueuing: true
  })
  
  // Load tokens
  logger.info('Loading tokens...')
  const baseTokens = await loadTokens(triangularConfig.baseTokens, provider)
  const intermediateTokens = await loadTokens(triangularConfig.intermediateTokens, provider)
  
  if (baseTokens.length === 0) {
    logger.error('No base tokens loaded. Check TRIANGULAR.BASE_TOKENS config.')
    return
  }
  
  if (intermediateTokens.length < 2) {
    logger.error('Need at least 2 intermediate tokens for triangular arbitrage.')
    logger.info('Add tokens to TRIANGULAR.INTERMEDIATE_TOKENS in config.json')
    return
  }
  
  logger.success(`Loaded ${baseTokens.length} base tokens, ${intermediateTokens.length} intermediate tokens`)
  
  // Initialize TriangularArbitrageService
  triangularService = new TriangularArbitrageService({
    dexManager,
    baseTokens,
    intermediateTokens,
    maxTrianglesPerScan: triangularConfig.maxTrianglesPerScan,
    minProfitThreshold: triangularConfig.minProfitThreshold
  })
  
  // Calculate triangle count
  const triangleCount = triangularService.enumerateTriangles().length
  logger.info(`Enumerated ${triangleCount} possible triangles`)
  
  // Print configuration
  logger.separator()
  logger.info('Configuration:')
  logger.info(`  Mode: ${triangularConfig.shadowMode ? 'SHADOW' : 'LIVE'}`)
  logger.info(`  Scan Interval: ${triangularConfig.scanIntervalMs}ms`)
  logger.info(`  Flash Loan Amount: ${triangularConfig.flashLoanAmount} ETH`)
  logger.info(`  Min Profit Threshold: ${triangularConfig.minProfitThreshold}%`)
  logger.info(`  Max Triangles/Scan: ${triangularConfig.maxTrianglesPerScan}`)
  logger.separator()
  
  // Initialize shutdown handler
  shutdownHandler.initialize({
    pools: {},
    provider: getProvider(),
    isExecutingRef: isExecutingRef,
    wsManager: wsManager
  })
  
  // Start scanning loop
  logger.success('Starting triangular arbitrage scanner...')
  
  const scanLoop = async () => {
    while (true) {
      try {
        await scanForOpportunities()
      } catch (e) {
        logger.error(`Scan loop error: ${e.message}`)
      }
      
      await new Promise(resolve => setTimeout(resolve, triangularConfig.scanIntervalMs))
    }
  }
  
  // Run scan loop
  scanLoop().catch(e => {
    logger.error(`Fatal error: ${e.message}`)
    process.exit(1)
  })
}

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  logger.error(`Uncaught exception: ${error.message}`)
  console.error(error.stack)
})

process.on('unhandledRejection', (reason, promise) => {
  logger.error(`Unhandled rejection: ${reason}`)
})

// Start the bot
main().catch((error) => {
  logger.error(`Startup failed: ${error.message}`)
  console.error(error.stack)
  process.exit(1)
})
