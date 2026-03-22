// -- HANDLE INITIAL SETUP -- //
require("dotenv").config()
require('./helpers/server')

const Big = require('big.js')
const ethers = require("ethers")
// Replace direct require with DynamicConfig
const dynamicConfig = require('./helpers/DynamicConfig')
const assistantClient = require('./services/AssistantClient')
const discoveryClient = require('./services/DiscoveryClient')

// Initial load of config
let config = dynamicConfig.getConfig()

// Import V3-specific helpers
const { getTokenAndContract } = require('./helpers/helpers')
const { calculateV3Price, getV3PoolContract, quickLiquidityCheck } = require('./helpers/v3Helper')
const initialization = require('./helpers/initialization')

// Import new adapter system
const { createAdaptersFromRegistry } = require('./adapters')
const UnifiedPriceService = require('./services/UnifiedPriceService')
const DexManager = require('./services/DexManager')
const LoggerService = require('./services/LoggerService')

// Create logger instance with minimal mode support
const logger = new LoggerService({ 
  level: process.env.LOG_LEVEL || 'INFO',
  prefix: '[Bot]',
  minimalMode: process.env.QUIET_MODE === 'true',
  logToAnalytics: process.env.LOG_TO_ANALYTICS === 'true'
})

// Get provider and arbitrage via getters (not destructured)
const getProvider = () => initialization.provider
const getArbitrage = () => initialization.arbitrage
const wsManager = initialization.wsManager
const initializeProvider = initialization.initializeProvider

// Import flash loan executor and monitor
const FlashLoanExecutor = require('./helpers/FlashLoanExecutor')
const FlashLoanMonitor = require('./helpers/FlashLoanMonitor')
const dexConfigLoader = require('./helpers/dexConfigLoader')
const { loadDexes, getEnabledDexNames, getEnabledV3DexNames } = require('./helpers/dexLoader')
const { validateTradingPair, logRouteProfitabilityAnalysis } = require('./helpers/RouteValidator')

// Import new services
const FlashLoanService = require('./services/FlashLoanService')
const PriceMonitorService = require('./services/PriceMonitorService')
const EventCoordinator = require('./services/EventCoordinator')
const FeeTierService = require('./services/FeeTierService')

// Import shadow trading helpers
const shadowTradeLogger = require('./helpers/shadowTradeLogger')

// Import shutdown handler
const shutdownHandler = require('./helpers/ShutdownHandler')

// Import funnel tracker for monitoring rejection points
const funnelTracker = require('./services/ArbitrageFunnelTracker')

// Import analytics integration for system event logging
const analyticsIntegration = require('./services/AnalyticsIntegration')

// -- CONFIGURE V3 DEXES -- //
// Note: V3_DEXES will be initialized in main() after provider is ready
let V3_DEXES = null

// New adapter-based DEX system
let dexAdapters = null
let unifiedPriceService = null
let dexManager = null

// -- CONFIGURATION VALUES HERE -- //
// Define getters for dynamic values instead of static constants
const getArbFor = () => config.TOKENS.ARB_FOR
const getArbAgainst = () => config.TOKENS.ARB_AGAINST
const getGlobalPriceDiff = () => config.PROJECT_SETTINGS.PRICE_DIFFERENCE
const getGasLimit = () => config.PROJECT_SETTINGS.GAS_LIMIT
const getIsLocal = () => config.PROJECT_SETTINGS.isLocal
const getEnableMultiPair = () => config.PROJECT_SETTINGS.ENABLE_MULTI_PAIR || false

// Service instances (replaces scattered global state)
let flashLoanService = null // Centralized flash loan management
let priceMonitorService = null // Centralized price monitoring
let eventCoordinator = null // Centralized event coordination
let feeTierService = null

// Track pairs that are currently being initialized to avoid duplicate work
const initializingPairs = new Set()

// Legacy single-pair support
let isExecuting = false

// Create reference object for isExecuting (so shutdown handler can access it)
const isExecutingRef = {
  get: () => isExecuting,
  set: (value) => { isExecuting = value }
}

// Callback for Assistant updates
const onAssistantUpdate = (newOverlay) => {
  logger.config('Applying dynamic config update from Assistant')
  dynamicConfig.updateOverlay(newOverlay)
  
  // Refresh local reference
  config = dynamicConfig.getConfig()
  
  // Log key state from Assistant
  const metadata = newOverlay.metadata || {}
  const global = newOverlay.global || {}

  // Compact summary for heartbeat (always shown)
  const tradingStatus = global.TRADING_ENABLED !== false ? 'ON' : 'PAUSED'
  const regime = (metadata.regime || 'unknown').toUpperCase()
  logger.heartbeat(`Config: ${regime} | Trading: ${tradingStatus}`)

  // Detailed info (hidden in quiet mode)
  logger.detail(`Liquidity Tier: ${metadata.liquidityTier || 'unknown'}`)
  logger.detail(`Position Limit: ${((global.POSITION_LIMIT_MULTIPLIER || 1) * 100).toFixed(0)}%`)

  if (global.TRADING_ENABLED === false) {
    logger.warn(`Trading paused: ${global.TRADING_PAUSE_REASON || 'Unknown'}`)
  }

  if (metadata.flashLoan) {
    logger.detail(`Flash Loan Avg: ${metadata.flashLoan.averageRecommendedAmount?.toFixed(4) || '?'} ETH (${metadata.flashLoan.pairsWithRecommendations || 0} pairs)`)
  }

  if (metadata.dailyPnL) {
    logger.detail(`Daily P&L: ${metadata.dailyPnL.net} ETH (${metadata.dailyPnL.trades} trades)`)
  }

  if (newOverlay.pairs) {
    const assistantPairs = Object.keys(newOverlay.pairs)
    const monitoredPairs = dynamicConfig.getMonitoredPairs()
    const monitoredNames = monitoredPairs.map(pair => pair.name)
    
    // Normalize both lists for comparison
    const normalizedAssistant = assistantPairs.map(p => dynamicConfig.getNormalizedPairKey(p))
    const normalizedMonitored = monitoredNames.map(p => dynamicConfig.getNormalizedPairKey(p))
    const missingPairs = normalizedAssistant.filter(p => !normalizedMonitored.includes(p))
    
    logger.info(`Assistant pairs: ${assistantPairs.length} | Monitored: ${monitoredNames.length}${missingPairs.length ? ` | Missing: ${missingPairs.join(', ')}` : ''}`)
    
    // Auto-initialize newly enabled assistant pairs in multi-pair mode
    if (getEnableMultiPair()) {
      assistantPairs.forEach(pairName => {
        const pairData = newOverlay.pairs[pairName]
        const normalized = dynamicConfig.getNormalizedPairKey(pairName)
        const isMissing = !normalizedMonitored.includes(normalized)
        if (!isMissing || pairData?.enabled !== true || initializingPairs.has(normalized)) return
        
        const pairConfig = dynamicConfig.getPairConfig(pairName)
        if (!pairConfig) return
        
        initializingPairs.add(normalized)
        logger.info(`[Bot] 🔌 Initializing assistant pair: ${pairName}`)
        initializeTradingPair(pairConfig)
          .catch(err => {
            logger.error(`[${pairName}] Failed to initialize assistant pair: ${err.message}`)
          })
          .finally(() => {
            initializingPairs.delete(normalized)
          })
      })

      // Unsubscribe pairs that were disabled by Assistant
      monitoredPairs.forEach(pair => {
        const overlayData = newOverlay.pairs[pair.name]
        if (!overlayData || overlayData.enabled !== false) return
        const pairConfig = dynamicConfig.getPairConfig(pair.name)
        if (!pairConfig) return

        logger.info(`[Bot] 📴 Unsubscribing disabled assistant pair: ${pair.name}`)
        ;(async () => {
          try {
            const provider = getProvider()
            const { token0, token1 } = await getTokenAndContract(pairConfig.token0, pairConfig.token1, provider)
            dexManager.unsubscribeFromSwaps(token0, token1)
            dynamicConfig.removeMonitoredPair(pair.name)
            logger.info(`[Bot] ✅ Unsubscribed ${pair.name}`)
          } catch (err) {
            logger.error(`[${pair.name}] Failed to unsubscribe: ${err.message}`)
          }
        })()
      })
    }
    
    // Log monitored pairs array contents for debugging
    if (monitoredPairs.length > 0) {
      console.log(`[Bot] 📊 Monitored Pairs Array (${monitoredPairs.length}):`)
      monitoredPairs.forEach(pair => {
        console.log(`  - ${pair.name}: token0=${pair.token0}, token1=${pair.token1}, enabled=${pair.enabled !== false}, pools=${pair.subscriptionCount || 0}, flashLoan=${pair.flashLoan?.amount || 'N/A'}ETH`)
      })
    } else {
      console.log(`[Bot] ⚠️ Monitored Pairs Array is EMPTY - pairs not initialized yet`)
    }
  }

  // Log Market Intelligence (4.1, 4.2)
  if (metadata.marketIntelligence) {
    const { arbitrumStatus, priceDeviations } = metadata.marketIntelligence
    if (arbitrumStatus && !arbitrumStatus.sequencerUptime) {
      logger.warn(`Arbitrum Sequencer LAG: ${arbitrumStatus.blockLatency || 0}s`)
    }
    if (priceDeviations) {
      const deviations = Object.entries(priceDeviations).map(([k, v]) => `${k}:${v}%`).join(', ')
      logger.detail(`Price Validation: ${deviations}`)
    }
  }
}

// Callback when connected to Assistant
const onAssistantConnect = () => {
  logger.network('Connected to Assistant - Liquidity Monitoring active')
}

const logMonitoredPairsSummary = (context) => {
  const monitoredPairs = dynamicConfig.getMonitoredPairs()
  const monitoredNames = monitoredPairs.map(pair => pair.name)
  logger.heartbeat(`${context}: Monitoring ${monitoredPairs.length} pairs${monitoredNames.length ? ` (${monitoredNames.join(', ')})` : ''}`)
}

const main = async () => {
  // Log bot startup to analytics
  analyticsIntegration.logStartup({
    version: '3.0.0',
    network: 'arbitrum',
    simulationMode: config.PROJECT_SETTINGS?.SIMULATION_MODE,
    shadowTradingMode: config.PROJECT_SETTINGS?.SHADOW_TRADING_MODE
  })
  
  // Connect to Arbitrage Assistant
  if (config.PROJECT_SETTINGS?.ENABLE_ASSISTANT !== false) {
    assistantClient.connect(onAssistantUpdate, onAssistantConnect)
  } else {
    logger.config('Assistant disabled - skipping connection')
  }

  // Connect to Token Hunter (Dynamic Pair Discovery)
  const enableDiscovery = process.env.ENABLE_DYNAMIC_DISCOVERY !== 'false'
  if (enableDiscovery) {
    discoveryClient.connect({
      onNewPair: async (tradingPair, rawData) => {
        // Add to dynamic config
        const result = dynamicConfig.addTradingPair(tradingPair)
        
        if (result.added) {
          logger.event(`New pair discovered: ${tradingPair.name} ($${tradingPair.liquidityUSD?.toLocaleString() || 'N/A'})`)
          
          // Initialize the new pair if bot is already running
          if (V3_DEXES) {
            await initializeTradingPair(tradingPair)
          }
        } else {
          logger.detail(`Discovery skipped ${tradingPair.name}: ${result.reason}`)
        }
      },
      onConnect: () => {
        logger.network('Connected to Token Hunter - Dynamic Pair Discovery active')
      },
      onDisconnect: () => {
        logger.warn('Disconnected from Token Hunter')
      }
    })
  } else {
    logger.detail('Dynamic Pair Discovery disabled')
  }

  // Setup data-driven listeners
  dynamicConfig.on('change:global', ({ key, oldValue, newValue }) => {
    logger.config(`Global '${key}' changed: ${oldValue} → ${newValue}`)
  })

  dynamicConfig.on('change:pair', ({ pairName, changes }) => {
    if (changes.enabled) {
       const status = changes.enabled.newValue ? 'ENABLED' : 'DISABLED'
       logger.event(`Pair ${pairName} is now ${status}`)
    }
  })

  // Listen for fee tier updates from Assistant - triggers pool re-discovery
  dynamicConfig.on('feeTiers:updated', async ({ pairName, oldFeeTiers, newFeeTiers, confidence, reason }) => {
    logger.event(`🎯 [${pairName}] Fee tiers updated: [${newFeeTiers.map(f => f/10000 + '%').join(', ')}] (${reason})`)
    
    // Only re-discover if DexManager is initialized and pair is enabled
    if (!dexManager) {
      logger.detail(`[${pairName}] DexManager not ready, skipping re-discovery`)
      return
    }
    
    const pairConfig = dynamicConfig.getPairConfig(pairName)
    if (!pairConfig || !pairConfig.enabled) {
      logger.detail(`[${pairName}] Pair disabled, skipping re-discovery`)
      return
    }
    
    try {
      // Clear cached pools for this pair to force re-discovery with new fee tier order
      dexManager.clearCache()
      
      // Re-initialize the pair with updated fee tiers
      logger.info(`[${pairName}] Re-discovering pools with optimized fee tiers...`)
      await initializeTradingPair(pairConfig)
      
      logger.success(`[${pairName}] Pool re-discovery complete with new fee tier order`)
    } catch (error) {
      logger.error(`[${pairName}] Failed to re-discover pools: ${error.message}`)
    }
  })

  // Wait for provider to be fully initialized
  logger.detail('Waiting for provider initialization...')
  await initializeProvider()
  const provider = getProvider()
  logger.network('Provider ready')
  
  // Initialize V3 DEX contracts with the ready provider (legacy)
  V3_DEXES = loadDexes(provider)
  logger.success('Legacy V3 DEX contracts initialized')
  
  // Initialize new adapter-based DEX system
  logger.info('Initializing DEX adapters...')
  const dexRegistry = require('./dex-registry.json')
  dexAdapters = await createAdaptersFromRegistry(dexRegistry, provider)
  logger.success(`Initialized ${Object.keys(dexAdapters).length} DEX adapters`)
  
  // Log adapter details
  for (const [dexKey, adapter] of Object.entries(dexAdapters)) {
    logger.dex(adapter.name, `Type: ${adapter.type}, Features: ${adapter.getSupportedFeatures().slice(0, 3).join(', ')}`)
  }
  
  // Print DEX configuration summary
  dexConfigLoader.printSummary()
  
  // Print dynamic liquidity threshold configuration
  const dynamicLiqEnabled = config.PROJECT_SETTINGS.DYNAMIC_LIQUIDITY_ENABLED !== false
  const dynamicLiqMultiplier = config.PROJECT_SETTINGS.DYNAMIC_LIQUIDITY_MULTIPLIER || 10
  logger.separator()
  logger.liquidity('Liquidity Threshold Configuration')
  logger.separator()
  logger.info(`Mode: ${dynamicLiqEnabled ? 'DYNAMIC' : 'STATIC'}`)
  if (dynamicLiqEnabled) {
    logger.info(`Multiplier: ${dynamicLiqMultiplier}x flash loan amount`)
  }
  logger.separator()
  
  // Initialize services
  logger.info('Initializing services...')
  
  flashLoanService = new FlashLoanService(provider, config)
  await flashLoanService.initialize()
  
  // Initialize DexManager - the unified interface for all DEX operations
  dexManager = new DexManager({
    provider,
    logger,
    priceCacheTTL: 5000  // Increased from 2s to 5s — reduces RPC for rapid swap events
  })
  await dexManager.initialize(dexAdapters)
  logger.success(`DexManager initialized with ${dexManager.getDexKeys().length} DEXes`)

  // Initialize FeeTierService (Real-time monitor)
  feeTierService = new FeeTierService(dexManager, provider)
  await feeTierService.start()
  logger.success('FeeTierService initialized - Real-time liquidity monitoring active')
  
  // Initialize UnifiedPriceService with adapters (kept for backward compatibility)
  unifiedPriceService = new UnifiedPriceService({
    cacheTTL: 5000,  // Increased from 2s to 5s to match DexManager (reduces RPC)
    preFlightEnabled: config.PROJECT_SETTINGS?.PRE_FLIGHT_LIQUIDITY_CHECK !== false
  })
  
  // Register all adapters with UnifiedPriceService
  for (const [dexKey, adapter] of Object.entries(dexAdapters)) {
    unifiedPriceService.registerAdapter(dexKey, adapter)
  }
  
  // Keep legacy PriceMonitorService for backward compatibility
  priceMonitorService = new PriceMonitorService(config)
  
  eventCoordinator = new EventCoordinator({
    debounceDelay: 500,  // Increased from 100ms to batch rapid swap events (reduces RPC usage ~3-5x)
    timeoutDuration: 10000,
    enableQueuing: true
  })
  
  logger.success('All services initialized')
  
  if (getEnableMultiPair() && config.TRADING_PAIRS && config.TRADING_PAIRS.length > 0) {
    dynamicConfig.clearMonitoredPairs()
    const enabledPairs = config.TRADING_PAIRS.filter(p => p.enabled).length
    logger.heartbeat(`Multi-Pair Bot Starting - Monitoring ${enabledPairs} pairs`)
    
    // Log all trading pairs from config
    console.log(`[Bot] 📋 Trading Pairs from Config (${config.TRADING_PAIRS.length} total, ${enabledPairs} enabled):`)
    config.TRADING_PAIRS.forEach(p => {
      console.log(`  - ${p.name}: enabled=${p.enabled !== false}, minDiff=${p.minPriceDifference}%, flashLoan=${p.defaultFlashLoanAmount}ETH, feeTiers=[${p.preferredFeeTiers?.join(',')}]`)
    })
    
    // Initialize each trading pair
    for (const pairConfig of config.TRADING_PAIRS) {
      if (!pairConfig.enabled) {
        logger.detail(`Skipping disabled pair: ${pairConfig.name}`)
        continue
      }
      
      await initializeTradingPair(pairConfig)
    }
    
    logger.success(`All pairs initialized - monitoring for opportunities`)
  } else {
    dynamicConfig.clearMonitoredPairs()
    // Legacy single-pair mode
    logger.heartbeat('Running in single-pair mode (WETH/ARB)')
    const { token0, token1 } = await getTokenAndContract(getArbFor(), getArbAgainst(), provider)
    await initializeTradingPair({
      name: `${token0.symbol}/${token1.symbol}`,
      enabled: true,
      token0: getArbFor(),
      token1: getArbAgainst(),
      minPriceDifference: getGlobalPriceDiff()
    })
  }
  
  // Initialize graceful shutdown handler
  shutdownHandler.initialize({
    pools: {}, // Will be populated with all pairs
    provider: getProvider(),
    isExecutingRef: isExecutingRef,
    wsManager: wsManager,
    discoveryClient: discoveryClient // Add discovery client for cleanup
  })
  
  // Setup WebSocket reconnection handlers
  wsManager.on('disconnected', (reason) => {
    logger.warn(`WebSocket disconnected: ${reason} - Reconnecting...`)
  })
  
  wsManager.on('connected', async (newProvider) => {
    logger.network('WebSocket reconnected - Re-initializing pairs')
    await reinitializeAllPairs()
  })
  
  wsManager.on('failed', (error) => {
    logger.error(`WebSocket reconnection failed permanently: ${error.message}`)
    process.exit(1)
  })
}

const initializeTradingPair = async (pairConfig) => {
  const provider = getProvider()
  
  // Validate tokens against whitelist/blacklist
  const tokenValidation = validateTradingPair(pairConfig.token0, pairConfig.token1)
  if (!tokenValidation.allowed) {
    logger.warn(`${pairConfig.name}: ${tokenValidation.reason} - Skipping`)
    return
  }
  
  const { token0, token1 } = await getTokenAndContract(pairConfig.token0, pairConfig.token1, provider)
  
  const pairKey = `${token0.symbol}-${token1.symbol}`
  
  // Check flash loan availability for this pair's tokens
  await flashLoanService.monitorTokens([token0, token1])
  
  logger.info(`Discovering pools for ${pairConfig.name}...`)
  
  // Get optimized fee tiers from Assistant (if available)
  const feeTierRec = dynamicConfig.getOptimizedFeeTiers(pairConfig.name)
  const enhancedPairConfig = {
    ...pairConfig,
    preferredFeeTiers: feeTierRec.feeTiers
  }
  
  if (feeTierRec.source === 'assistant') {
    logger.info(`🎯 [${pairConfig.name}] Using optimized fee tiers: [${feeTierRec.feeTiers.map(f => f/10000 + '%').join(', ')}] (${feeTierRec.reason})`)
  }
  
  // Use DexManager to discover pools across ALL DEXes (Uniswap, PancakeSwap, Camelot)
  // Using discoverAllPools ensures we find multiple fee tiers per DEX
  const unifiedPools = await dexManager.discoverAllPools(token0, token1, enhancedPairConfig)
  
  if (unifiedPools.size < 2) {
    logger.warn(`${pairConfig.name}: Need 2+ pools, found ${unifiedPools.size}`)
    dynamicConfig.removeMonitoredPair(pairConfig.name)
    return
  }
  
  // Log discovered pools
  for (const [poolKey, pool] of unifiedPools) {
    logger.dex(pool.dexName, `Pool found (${(pool.fee / 10000).toFixed(2)}% fee) [${pool.dexType}]`)
  }
  
  logger.success(`${pairConfig.name}: ${unifiedPools.size} pools ready across all DEXes (Multi-Fee Enabled)`)

  // Initial price check using DexManager
  const prices = await dexManager.getPrices(token0, token1)
  if (prices.size > 0) {
    logger.price(pairConfig.name, `Got prices from ${prices.size} DEXes`)
  }

  // Subscribe to swap events on ALL pools via DexManager
  // Pass enhancedPairConfig to ensure we only subscribe to preferred fee tiers (e.g. 500, 3000)
  // avoiding unnecessary RPC calls to 0.01% (100) pools if not configured
  const subscriptionCount = await dexManager.subscribeToSwaps(token0, token1, (swapEvent) => {
    logger.event(`[${pairConfig.name}] ${swapEvent.dexName} swap`)
    // Trigger arbitrage check with unified pools
    eventHandlerUnified(unifiedPools, token0, token1, pairKey, pairConfig)
  }, enhancedPairConfig)

  const baseThreshold = pairConfig.minPriceDifference || getGlobalPriceDiff()
  const configuredMinSpread = typeof pairConfig.minSpread === 'number' ? pairConfig.minSpread : null
  const minPoolDepth = pairConfig.minPoolDepth || config.PROJECT_SETTINGS.MIN_POOL_DEPTH || 0.01
  const flashLoanRec = dynamicConfig.getFlashLoanRecommendation(pairConfig.name)
  const enableIntraDexArbitrage = config.PROJECT_SETTINGS.ENABLE_INTRA_DEX_ARBITRAGE || false

  dynamicConfig.setMonitoredPair({
    name: pairConfig.name,
    token0: token0.symbol,
    token1: token1.symbol,
    minPriceDifference: baseThreshold,
    minSpread: configuredMinSpread,
    minPoolDepth,
    preferredFeeTiers: feeTierRec.feeTiers,
    flashLoan: {
      amount: flashLoanRec.amount,
      source: flashLoanRec.source,
      confidence: flashLoanRec.confidence
    },
    enableIntraDexArbitrage,
    subscriptionCount
  })

  logger.detail(`[${pairConfig.name}] Tracking params: minDiff ${baseThreshold}%, minSpread ${configuredMinSpread ?? 'n/a'}%, minPoolDepth ${minPoolDepth}, flashLoan ${flashLoanRec.amount} ETH (${flashLoanRec.source}), feeTiers [${feeTierRec.feeTiers.map(f => f / 10000 + '%').join(', ')}], intraDex ${enableIntraDexArbitrage}`)
  logMonitoredPairsSummary('Live tracking')

  logger.success(`${pairConfig.name}: Monitoring ${subscriptionCount} DEXes for swaps`)
}

/**
 * Re-initialize all trading pairs after WebSocket reconnection
 */
const reinitializeAllPairs = async () => {
  logger.detail('Re-initializing trading pairs after reconnection...')
  dynamicConfig.clearMonitoredPairs()
  
  // Reinitialize V3 DEX contracts with new provider
  const provider = getProvider()
  V3_DEXES = loadDexes(provider)
  logger.detail('V3 DEX contracts reinitialized')
  
  // Reset event coordinator
  if (eventCoordinator) {
    eventCoordinator.reset()
  }
  
  if (getEnableMultiPair() && config.TRADING_PAIRS && config.TRADING_PAIRS.length > 0) {
    for (const pairConfig of config.TRADING_PAIRS) {
      if (!pairConfig.enabled) {
        continue
      }
      
      await initializeTradingPair(pairConfig)
    }
  } else {
    const provider = getProvider()
    const { token0, token1 } = await getTokenAndContract(getArbFor(), getArbAgainst(), provider)
    await initializeTradingPair({
      name: `${token0.symbol}/${token1.symbol}`,
      enabled: true,
      token0: getArbFor(),
      token1: getArbAgainst(),
      minPriceDifference: getGlobalPriceDiff()
    })
  }
  
  logger.success('All pairs re-initialized successfully')
}

/**
 * Unified event handler that works with DexManager's UnifiedPool format
 * This is the new handler that supports ALL DEX types (Uniswap V3, Algebra/Camelot, etc.)
 */
const eventHandlerUnified = async (_unifiedPools, _token0, _token1, _pairKey = 'unified', _initialPairConfig = {}) => {
  // ALWAYS fetch the latest config for this pair to ensure we use up-to-date thresholds
  const currentPairConfig = dynamicConfig.getPairConfig(_initialPairConfig.name) || _initialPairConfig
  
  // Check if trading is allowed (circuit breaker, daily limits, etc.)
  const tradingAllowed = dynamicConfig.isTradingAllowed()
  if (!tradingAllowed.allowed) {
    logger.warn(`Trading paused: ${tradingAllowed.reason}`)
    return
  }

  // Check if pair was disabled in base config
  if (currentPairConfig.enabled === false) {
    logger.warn(`[${currentPairConfig.name}] Pair disabled in config`)
    return
  }

  const pairName = currentPairConfig.name || `${_token0.symbol}/${_token1.symbol}`

  // Check if pair was disabled by Assistant (from failure analysis)
  const pairEnabled = dynamicConfig.isPairEnabled(pairName)
  if (!pairEnabled.enabled) {
    logger.warn(`[${pairName}] Pair disabled by Assistant: ${pairEnabled.reason}`)
    return
  }
  
  // Use EventCoordinator for automatic debouncing, locking, and timeout
  await eventCoordinator.handleEvent(_pairKey, async () => {
    try {
      await processArbitrageUnified(_unifiedPools, _token0, _token1, pairName, currentPairConfig)
    } catch (error) {
      logger.error(`[${pairName}] Event handler error: ${error.message}`)
      logger.debug(`Error Type: ${error.constructor.name}`)
    }
  })
}

/**
 * Process arbitrage using unified pools from DexManager
 * This is the new arbitrage processor that works with ALL DEX types
 */
const processArbitrageUnified = async (_unifiedPools, _token0, _token1, _pairName = 'Unknown', _pairConfig = {}) => {
  // Get Assistant's flash loan recommendation for this pair
  const flashLoanRec = dynamicConfig.getFlashLoanRecommendation(_pairName)
  const positionMultiplier = dynamicConfig.getPositionLimitMultiplier()

  // Apply position limit multiplier to flash loan amount
  let recommendedAmount = flashLoanRec.amount
  if (positionMultiplier < 1.0) {
    const adjustedAmount = recommendedAmount * positionMultiplier
    logger.info(`[${_pairName}] Position limit: ${(positionMultiplier * 100).toFixed(0)}% → Flash loan: ${adjustedAmount.toFixed(4)} ETH`)
    recommendedAmount = adjustedAmount
  }

  // Apply liquidity cap if available (from pair config)
  if (_pairConfig.maxLiquidityCap) {
    const maxCap = parseFloat(_pairConfig.maxLiquidityCap)
    if (recommendedAmount > maxCap) {
      logger.info(`[${_pairName}] Liquidity cap: ${recommendedAmount.toFixed(4)} → ${maxCap.toFixed(4)} ETH`)
      recommendedAmount = maxCap
    }
  }

  // Create enhanced pair config with flash loan recommendation
  const enhancedPairConfig = {
    ..._pairConfig,
    name: _pairName,
    defaultFlashLoanAmount: recommendedAmount.toString(),
    flashLoanSource: flashLoanRec.source,
    flashLoanConfidence: flashLoanRec.confidence
  }

  // Get estimated flash loan amount (instant, no RPC call)
  const estimatedFlashLoanAmount = flashLoanService.getEstimatedAmount(_token0, enhancedPairConfig)

  // Pre-compute per-pair threshold BEFORE opportunity discovery so the minSpread filter
  // can adapt when Assistant lowers a pair below the previous hardcoded 0.05%.
  const baseThreshold = _pairConfig.minPriceDifference || getGlobalPriceDiff()
  const gasMultiplier = dynamicConfig.getMinProfitMultiplier()
  let minThreshold = baseThreshold

  if (gasMultiplier > 1.0) {
    minThreshold *= gasMultiplier
  }

  const configuredMinSpread = typeof _pairConfig.minSpread === 'number' ? _pairConfig.minSpread : null
  const minSpread = configuredMinSpread !== null
    ? Math.min(configuredMinSpread, minThreshold)
    : minThreshold

  // Use DexManager to find arbitrage opportunity
  // Check config flag for intra-DEX arbitrage (same DEX, different fee tiers)
  const enableIntraDexArbitrage = config.PROJECT_SETTINGS.ENABLE_INTRA_DEX_ARBITRAGE || false
  const opportunity = await dexManager.findAllArbitrageOpportunities(_token0, _token1, {
    minSpread,
    tradeAmount: estimatedFlashLoanAmount,
    enableIntraDexArbitrage,
    minPoolDepth: _pairConfig.minPoolDepth || config.PROJECT_SETTINGS.MIN_POOL_DEPTH || 0.01,
    pairConfig: _pairConfig
  })

  // Track price check
  funnelTracker.trackPriceCheck(_pairName)

  if (!opportunity) {
    funnelTracker.trackNoOpportunity(_pairName, 'No spread found between DEXes')
    logger.debug(`[${_pairName}] No arbitrage opportunity found`)
    return
  }

  const { buyPool, sellPool, buyPrice, sellPrice, spreadPercent } = opportunity

  // Fetch block number when opportunity is found (needed for fork replay of failed opportunities)
  let currentBlockNumber = null
  try {
    currentBlockNumber = await getProvider().getBlockNumber()
  } catch (e) {
    // Non-critical — block number is for diagnostics only
  }

  // Set opportunity context EARLY for failure logging at any subsequent stage
  // This ensures THRESHOLD, ROUTE, LIQUIDITY rejections all have full context
  funnelTracker.setOpportunityContext({
    pair: { name: _pairName, token0: _token0, token1: _token1 },
    opportunity: {
      spreadPercent,
      buyDex: buyPool.dexName,
      sellDex: sellPool.dexName,
      buyPrice: buyPrice?.toString(),
      sellPrice: sellPrice?.toString(),
      buyFeeBps: buyPool.fee,
      sellFeeBps: sellPool.fee
    },
    thresholds: {
      base: baseThreshold,
      applied: minThreshold,
      gasMultiplier
    },
    config: {
      global: {
        PRICE_DIFFERENCE: config.PROJECT_SETTINGS.PRICE_DIFFERENCE,
        SLIPPAGE_TOLERANCE: config.PROJECT_SETTINGS.SLIPPAGE_TOLERANCE,
        MIN_PROFIT_AFTER_SLIPPAGE: config.PROJECT_SETTINGS.MIN_PROFIT_AFTER_SLIPPAGE,
        GAS_LIMIT: config.PROJECT_SETTINGS.GAS_LIMIT
      },
      pair: _pairConfig,
      assistant: dynamicConfig.getAssistantState()
    },
    flashLoan: {
      estimatedAmount: estimatedFlashLoanAmount?.toString(),
      recommendation: dynamicConfig.getFlashLoanRecommendation(_pairName)
    },
    blockNumber: currentBlockNumber
  })

  // Track opportunity found (include fee tier info)
  funnelTracker.trackOpportunityFound({
    pairName: _pairName,
    spreadPercent,
    buyDex: buyPool.dexName,
    sellDex: sellPool.dexName,
    buyPrice,
    sellPrice,
    buyFeeBps: buyPool.fee,
    sellFeeBps: sellPool.fee,
    isIntraDex: buyPool.dexName === sellPool.dexName
  })

  // Extract fee tier info for logging
  const buyFeeTier = buyPool.fee ? (buyPool.fee / 10000).toFixed(2) + '%' : 'N/A'
  const sellFeeTier = sellPool.fee ? (sellPool.fee / 10000).toFixed(2) + '%' : 'N/A'
  const isIntraDex = buyPool.dexName === sellPool.dexName

  logger.trade(`[${_pairName}] Potential Arbitrage${isIntraDex ? ' (Intra-DEX)' : ''}:`)
  logger.info(`  Buy  → ${buyPool.dexName} @ ${buyFeeTier} fee (${buyPrice} ${_token0.symbol}/${_token1.symbol})`)
  logger.info(`  Sell → ${sellPool.dexName} @ ${sellFeeTier} fee (${sellPrice} ${_token0.symbol}/${_token1.symbol})`)
  logger.info(`  Spread: ${spreadPercent.toFixed(4)}%`)

  if (gasMultiplier > 1.0) {
    logger.gas(`[${_pairName}] Gas multiplier ${gasMultiplier}x → threshold ${minThreshold.toFixed(2)}%`)
  }

  if (spreadPercent < minThreshold) {
    funnelTracker.trackThresholdRejection({
      pairName: _pairName,
      spreadPercent,
      threshold: minThreshold,
      baseThreshold,
      gasMultiplier,
      // Include opportunity data for failed snapshot logging
      buyDex: buyPool.dexName,
      sellDex: sellPool.dexName,
      buyPrice: buyPrice?.toString(),
      sellPrice: sellPrice?.toString(),
      buyFeeBps: buyPool.fee,
      sellFeeBps: sellPool.fee
    })
    logger.info(`[${_pairName}] Below threshold (${spreadPercent.toFixed(2)}% < ${minThreshold.toFixed(2)}%)`)
    funnelTracker.clearOpportunityContext(_pairName)
    return
  }

  // Track threshold passed
  funnelTracker.trackThresholdPassed(_pairName)

  // ═══════════════════════════════════════════════════════════════════════════
  // EARLY FEE CHECK - Reject if spread can't possibly cover DEX fees (no RPC needed)
  // ═══════════════════════════════════════════════════════════════════════════
  const buyFeeBps = buyPool.fee || 0
  const sellFeeBps = sellPool.fee || 0
  // ⚠️ IMPORTANT: Uniswap V3 fees are stored in MILLIONTHS, not basis points!
  //    - 500   = 0.05% (5 bps)   - NOT 5%
  //    - 3000  = 0.30% (30 bps)  - NOT 30%
  //    - 10000 = 1.00% (100 bps) - NOT 100%
  // To convert to percent: divide by 10000 (i.e., fee / 1_000_000 * 100)
  // Using wrong divisor (e.g., /100) will make fees appear 100x larger, filtering ALL opportunities!
  const combinedFeePercent = (buyFeeBps + sellFeeBps) / 10000
  
  // Only apply this check if we have valid fee data from both pools
  if (buyFeeBps > 0 && sellFeeBps > 0 && spreadPercent < combinedFeePercent) {
    funnelTracker.trackFeeRejection?.({
      pairName: _pairName,
      spreadPercent,
      combinedFeePercent,
      buyDex: buyPool.dexName,
      sellDex: sellPool.dexName,
      buyPrice: buyPrice?.toString(),
      sellPrice: sellPrice?.toString(),
      buyFeeBps,
      sellFeeBps,
      reason: `Spread ${spreadPercent.toFixed(3)}% < combined fees ${combinedFeePercent.toFixed(3)}%`
    })
    logger.info(`[${_pairName}] ⚡ Early reject: spread ${spreadPercent.toFixed(3)}% < fees ${combinedFeePercent.toFixed(3)}% (${buyPool.dexName} ${(buyFeeBps/10000).toFixed(2)}% + ${sellPool.dexName} ${(sellFeeBps/10000).toFixed(2)}%)`)
    funnelTracker.clearOpportunityContext(_pairName)
    return
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // EARLY LIQUIDITY CHECK - Reuse pre-computed data from findAllArbitrageOpportunities
  // (liquidity was already validated inside DexManager — no duplicate RPC calls needed)
  // ═══════════════════════════════════════════════════════════════════════════
  const buyLiqCheck = opportunity.buyLiqCheck || { sufficient: true, skipped: true, reason: 'Pre-validated by DexManager' }
  const sellLiqCheck = opportunity.sellLiqCheck || { sufficient: true, skipped: true, reason: 'Pre-validated by DexManager' }
  
  // Log successful early check with depth info
  if (buyLiqCheck.estimatedDepth || sellLiqCheck.estimatedDepth) {
    logger.debug(`[${_pairName}] ✅ Early liquidity OK (cached) - Buy: ~${buyLiqCheck.estimatedDepth?.toFixed(4) || '?'} ${_token0.symbol}, Sell: ~${sellLiqCheck.estimatedDepth?.toFixed(4) || '?'} ${_token0.symbol}`)
  }
  
  // Check liquidity ratio between pools - large imbalance causes price impact
  // If one pool has significantly less liquidity, price impact will eat the spread
  const buyLiquidity = buyLiqCheck.estimatedDepth || 0
  const sellLiquidity = sellLiqCheck.estimatedDepth || 0
  
  // DEBUG: Log actual liquidity values to diagnose ratio calculation
  const buyFeePercent = buyPool.fee ? (buyPool.fee / 10000).toFixed(2) + '%' : 'N/A'
  const sellFeePercent = sellPool.fee ? (sellPool.fee / 10000).toFixed(2) + '%' : 'N/A'
  logger.info(`[${_pairName}] 🔍 Liquidity debug - Buy (${buyPool.dexName} ${buyFeePercent}): ${buyLiquidity}, Sell (${sellPool.dexName} ${sellFeePercent}): ${sellLiquidity}`)
  
  if (buyLiquidity > 0 && sellLiquidity > 0) {
    const liquidityRatio = Math.min(buyLiquidity, sellLiquidity) / Math.max(buyLiquidity, sellLiquidity)
    // Default: 5% minimum ratio (lowered from 15% to allow cross-DEX arb with natural liquidity variance)
    // For intra-DEX arb (same DEX, different fee tiers), use stricter 10% threshold
    const isIntraDex = buyPool.dexName === sellPool.dexName
    const defaultRatio = isIntraDex ? 0.10 : 0.05
    const minLiquidityRatio = _pairConfig?.minLiquidityRatio || defaultRatio
    
    // Skip ratio check for high spreads - they can absorb more price impact
    const highSpreadThreshold = 1.0  // 1% spread
    const skipRatioCheck = spreadPercent >= highSpreadThreshold
    
    if (!skipRatioCheck && liquidityRatio < minLiquidityRatio) {
      const lowerPool = buyLiquidity < sellLiquidity ? buyPool.dexName : sellPool.dexName
      const higherPool = buyLiquidity >= sellLiquidity ? buyPool.dexName : sellPool.dexName
      funnelTracker.trackLiquidityRejection?.({
        pairName: _pairName,
        dexName: lowerPool,
        reason: `Liquidity imbalance: ratio ${(liquidityRatio * 100).toFixed(1)}% < ${(minLiquidityRatio * 100).toFixed(0)}% minimum`,
        spreadPercent,
        buyDex: buyPool.dexName,
        sellDex: sellPool.dexName,
        buyPrice: buyPrice?.toString(),
        sellPrice: sellPrice?.toString(),
        buyFeeBps: buyPool.fee,
        sellFeeBps: sellPool.fee
      })
      logger.warn(`[${_pairName}] ⚠️ Liquidity imbalance: ${lowerPool} (${buyLiquidity < sellLiquidity ? buyLiquidity.toFixed(4) : sellLiquidity.toFixed(4)}) vs ${higherPool} (${buyLiquidity >= sellLiquidity ? buyLiquidity.toFixed(4) : sellLiquidity.toFixed(4)}) = ${(liquidityRatio * 100).toFixed(1)}% < ${(minLiquidityRatio * 100).toFixed(0)}%`)
      funnelTracker.clearOpportunityContext(_pairName)
      return
    }
  }

  // Build exchange path from unified pools for execution
  // FlashLoanExecutor uses adapter.type to determine RouterType (V2, V3, LB)
  // and pool._binStep for Liquidity Book swaps
  //
  // IMPORTANT: The order is [sellPool, buyPool] because:
  // 1. We borrow token0 (WETH) via flash loan
  // 2. FIRST: Swap token0→token1 on sellPool (HIGHER price = get MORE token1)
  // 3. THEN: Swap token1→token0 on buyPool (LOWER price = need LESS token1 per token0)
  // 4. Repay flash loan + keep profit
  //
  // Price interpretation: "price" = token1 per token0 (e.g., ARB per WETH)
  // - sellPool has HIGHER price (14647) → 1 WETH gets 14647 ARB (MORE)
  // - buyPool has LOWER price (14631) → need only 14631 ARB to get 1 WETH back (LESS)
  const exchangePath = [
    { 
      name: sellPool.dexName, 
      fee: sellPool.fee,
      router: dexManager.getRouter(sellPool),
      quoter: sellPool.adapter.getQuoter(),
      adapter: sellPool.adapter,
      pool: sellPool.contract
    },
    { 
      name: buyPool.dexName, 
      fee: buyPool.fee,
      router: dexManager.getRouter(buyPool),
      quoter: buyPool.adapter.getQuoter(),
      adapter: buyPool.adapter,
      pool: buyPool.contract
    }
  ]

  // Debug: Verify exchange path order (sell first to get more token1, then buy token0 back)
  logger.debug(`[${_pairName}] Exchange path: ${exchangePath[0].name} (sell @ ${sellPrice}) → ${exchangePath[1].name} (buy @ ${buyPrice})`)

  // Validate route profitability with actual fee structure
  const routeValidation = logRouteProfitabilityAnalysis(spreadPercent, exchangePath, _token0.symbol, _pairConfig)
  if (!routeValidation.isProfitable) {
    funnelTracker.trackRouteRejection({
      pairName: _pairName,
      spreadPercent,
      totalCosts: routeValidation.thresholds?.totalCosts || 0,
      absoluteMinimum: routeValidation.absoluteMinimum || 0,
      breakdown: routeValidation.thresholds?.breakdown,
      buyDex: buyPool.dexName,
      sellDex: sellPool.dexName,
      buyPrice: buyPrice?.toString(),
      sellPrice: sellPrice?.toString(),
      buyFeeBps: buyPool.fee,
      sellFeeBps: sellPool.fee
    })
    logger.warn(`[${_pairName}] Route rejected: Insufficient margin after fees`)
    funnelTracker.clearOpportunityContext(_pairName)
    return
  }

  // Track route validation passed
  funnelTracker.trackRoutePassed(_pairName)

  // Determine profitability with detailed analysis
  let poolLiquidityWei = null
  if (buyLiquidity > 0 && sellLiquidity > 0) {
    const minDepth = Math.min(buyLiquidity, sellLiquidity)
    const precision = Math.min(6, Number(_token0.decimals || 18))
    const depthStr = minDepth.toFixed(precision)
    try {
      poolLiquidityWei = ethers.parseUnits(depthStr, _token0.decimals)
    } catch (e) {
      poolLiquidityWei = null
    }
  }

  const profitabilityResult = await determineV3Profitability(exchangePath, _token0, _token1, spreadPercent, _pairConfig, poolLiquidityWei, sellPrice)
  
  if (!profitabilityResult || !profitabilityResult.isProfitable) {
    funnelTracker.trackProfitabilityRejection({
      pairName: _pairName,
      priceDiff: spreadPercent,
      reason: profitabilityResult?.reason || 'Profitability check failed',
      estimatedProfit: profitabilityResult || null,
      gasEstimate: (profitabilityResult?.estimatedGasCost || profitabilityResult?.gasCostBuffer) ? {
        gasEstimate: null,
        estimatedGasCost: profitabilityResult?.estimatedGasCost || null,
        gasCostBuffer: profitabilityResult?.gasCostBuffer || null
      } : null,
      quoterResult: profitabilityResult?.quoterResult || null
    })
    logger.info(`[${_pairName}] Not profitable after analysis`)
    funnelTracker.clearOpportunityContext(_pairName)
    return
  }

  // Track profitability passed
  funnelTracker.trackProfitabilityPassed(_pairName)

  const { amount, enhancedPairConfig: finalPairConfig = _pairConfig } = profitabilityResult
  
  // Update context with final flash loan amount and exchange path before execution
  // (context was already set earlier, this enriches it with execution-specific data)
  funnelTracker.setOpportunityContext({
    pair: { name: _pairName, token0: _token0, token1: _token1 },
    opportunity: {
      spreadPercent,
      buyDex: buyPool.dexName,
      sellDex: sellPool.dexName,
      buyPrice: buyPrice?.toString(),
      sellPrice: sellPrice?.toString(),
      buyFeeBps: buyPool.fee,
      sellFeeBps: sellPool.fee
    },
    thresholds: {
      base: baseThreshold,
      applied: minThreshold,
      gasMultiplier,
      pairMultiplier: 1.0
    },
    config: {
      global: {
        PRICE_DIFFERENCE: config.PROJECT_SETTINGS.PRICE_DIFFERENCE,
        SLIPPAGE_TOLERANCE: config.PROJECT_SETTINGS.SLIPPAGE_TOLERANCE,
        MIN_PROFIT_AFTER_SLIPPAGE: config.PROJECT_SETTINGS.MIN_PROFIT_AFTER_SLIPPAGE,
        GAS_LIMIT: config.PROJECT_SETTINGS.GAS_LIMIT
      },
      pair: finalPairConfig,
      assistant: dynamicConfig.getAssistantState()
    },
    flashLoan: {
      amount: amount?.toString(),
      recommendation: dynamicConfig.getFlashLoanRecommendation(_pairName)
    },
    exchangePath: exchangePath.map(e => ({ name: e.name, fee: e.fee })),
    blockNumber: currentBlockNumber
  })

  // Check execution cooldown — skip if this pair recently failed callStatic/execution
  const cooldownKey = `${_pairName}:${exchangePath[0].name}:${exchangePath[1].name}`
  const lastFailure = executionCooldowns.get(cooldownKey)
  if (lastFailure && Date.now() - lastFailure < EXECUTION_COOLDOWN_MS) {
    const remainingSec = ((EXECUTION_COOLDOWN_MS - (Date.now() - lastFailure)) / 1000).toFixed(0)
    logger.debug(`[${_pairName}] Execution cooldown active (${remainingSec}s remaining) — skipping`)
    funnelTracker.clearOpportunityContext(_pairName)
    return
  }

  const executionResult = await executeV3Trade(exchangePath, _token0, _token1, amount, _pairName, finalPairConfig)
  
  // Set cooldown on failed execution to prevent burst re-checks
  if (executionResult && !executionResult.success) {
    executionCooldowns.set(cooldownKey, Date.now())
  }

  // Clear context after trade attempt
  funnelTracker.clearOpportunityContext(_pairName)
}

// Cache for recent quotes to avoid repeated calls
const quoteCache = new Map()

// Execution cooldown: after a callStatic/execution failure, skip re-attempts for this pair
// Prevents burst of 20+ identical callStatic RPCs within seconds on the same dead opportunity
const executionCooldowns = new Map()
const EXECUTION_COOLDOWN_MS = 30_000 // 30 seconds after a failed execution

const determineV3Profitability = async (_exchangePath, _token0, _token1, _priceDiff, _pairConfig = {}, _poolLiquidity = null, _currentPrice = null) => {
  logger.detail('Profitability Analysis...')
  logger.detail('New liquidity calculation included!')
  try {
    // Create account signer
    const provider = getProvider()
    const account = new ethers.Wallet(process.env.PRIVATE_KEY, provider)
    
    // Check slippage impact and flash loan fees before proceeding
    // Apply per-pair slippage multiplier from failure analysis (smart recovery)
    const pairName = _pairConfig.name || 'Unknown'
    // Use pair-specific slippage, fallback to global only if not set
    const baseSlippage = _pairConfig.slippageTolerance || config.PROJECT_SETTINGS.SLIPPAGE_TOLERANCE || 0.5
    const slippageMultiplier = dynamicConfig.getPairSlippageMultiplier(pairName)
    const slippageTolerance = baseSlippage * slippageMultiplier
    
    if (slippageMultiplier > 1.0) {
      logger.detail(`[${pairName}] Slippage multiplier ${slippageMultiplier.toFixed(2)}x: ${baseSlippage}% → ${slippageTolerance.toFixed(2)}%`)
    }
    
    // Use pair-specific minProfitAfterSlippage, fallback to global
    const minProfitAfterSlippage = _pairConfig.minProfitAfterSlippage || config.PROJECT_SETTINGS.MIN_PROFIT_AFTER_SLIPPAGE || 0.1
    const flashLoanFee = config.PROJECT_SETTINGS.BALANCER_FLASH_LOAN_FEE || 0.0
    const estimatedProfitAfterCosts = _priceDiff - slippageTolerance - flashLoanFee
    
    // Compact profit analysis (shown in minimal mode)
    logger.opportunity(`[${pairName}] Spread: ${_priceDiff.toFixed(3)}% → Est. profit: ${estimatedProfitAfterCosts.toFixed(3)}% (min: ${minProfitAfterSlippage}%)`)
    
    if (estimatedProfitAfterCosts < minProfitAfterSlippage) {
      logger.detail(`Profit margin too thin: ${estimatedProfitAfterCosts.toFixed(3)}% < ${minProfitAfterSlippage}%`)
      return { isProfitable: false, amount: 0, reason: 'Insufficient profit after costs' }
    }
    
    logger.detail('Profit margin acceptable')
    
    // In shadow mode, skip balance check since flash loans don't require upfront capital
    if (!config.PROJECT_SETTINGS.shadowMode) {
      // Check actual token balance first (only in production mode)
      const tokenBalance = await _token0.contract.balanceOf(account.address)
      const balanceFormatted = ethers.formatUnits(tokenBalance, _token0.decimals)
      logger.detail(`Current ${_token0.symbol} balance: ${balanceFormatted}`)
    }
    
    // Check cache first - include pair name and price diff to avoid stale results
    const cacheKey = `${pairName}-${_exchangePath[0].name}-${_exchangePath[1].name}-${_priceDiff.toFixed(3)}-${_currentPrice}`
    const cachedResult = quoteCache.get(cacheKey)
    
    // Reduce cache time to 2 seconds
    if (cachedResult && Date.now() - cachedResult.timestamp < 2000) {
      logger.detail(`Using cached result: ${cachedResult.result.isProfitable ? 'profitable' : 'not profitable'}`)
      return cachedResult.result
    }

    // Get current prices from checkV3Prices that was just called
    const priceGapThreshold = getGlobalPriceDiff() || 0.3
    
    // Quick gas check
    const ethBalance = await provider.getBalance(account.address)
    const gasRequired = ethers.parseEther('0.001') // Reduced to 0.001 ETH for Arbitrum (lower costs)
    
    if (ethBalance < gasRequired && !config.PROJECT_SETTINGS.shadowMode) {
      logger.warn(`Insufficient ETH balance for gas (need 0.001 ETH)`)
      const result = { isProfitable: false, amount: 0, reason: 'Insufficient gas' }
      quoteCache.set(cacheKey, { result, timestamp: Date.now() })
      return result
    }

    // Calculate optimal flash loan amount dynamically
    logger.detail('Calculating dynamic flash loan amount...')
    
    // Extract DEX names from the exchange path for DEX-specific limits
    const dexNames = _exchangePath.map(ex => {
      // Extract clean DEX name (e.g., "SushiSwap V3" -> "SUSHISWAP")
      return ex.name.replace(/\s+V\d+/i, '').replace(/\s+/g, '').toUpperCase()
    })
    
    const flashLoanAmount = await flashLoanService.calculateOptimalAmount(
      _token0, 
      _priceDiff || 0.5, 
      dexNames, 
      _poolLiquidity,
      _pairConfig,
      pairName
    )
    
    // Validate the flash loan amount is feasible
    const validation = await flashLoanService.validateAmount(_token0, flashLoanAmount)
    logger.detail(`Flash loan validation: ${validation.isValid ? 'OK' : 'FAILED'} - ${validation.message}`)
    
    logger.detail(`Final flash loan: ${ethers.formatUnits(flashLoanAmount, _token0.decimals)} ${_token0.symbol}`)

    let gasLimitBigInt = null
    try {
      gasLimitBigInt = BigInt(getGasLimit()?.toString() || config.PROJECT_SETTINGS.GAS_LIMIT?.toString() || '0')
    } catch (e) {
      gasLimitBigInt = null
    }

    let estimatedGasCost = null
    let gasCostBuffer = null
    try {
      const feeData = await provider.getFeeData()
      const gasPriceWei = feeData.gasPrice || feeData.maxFeePerGas
      if (gasLimitBigInt && gasLimitBigInt > 0n && gasPriceWei) {
        estimatedGasCost = gasLimitBigInt * gasPriceWei
        gasCostBuffer = (estimatedGasCost * 12n) / 10n
      }
    } catch (e) {
      estimatedGasCost = null
      gasCostBuffer = null
    }

    if (gasCostBuffer) {
      const fee1Percent = (_exchangePath[0].fee || 3000) / 10000
      const fee2Percent = (_exchangePath[1].fee || 3000) / 10000
      const estimatedNetProfitPercent = _priceDiff - fee1Percent - fee2Percent - slippageTolerance - flashLoanFee
      const estimatedNetProfitBps = BigInt(Math.floor(estimatedNetProfitPercent * 100))
      const estimatedProfitWei = estimatedNetProfitBps > 0n
        ? (flashLoanAmount * estimatedNetProfitBps) / 10000n
        : 0n

      // -----------------------------------------------------------------------
      // UNIT CONVERSION FIX: Normalize profit to ETH terms for gas comparison
      // -----------------------------------------------------------------------
      // Default to direct comparison (assumes token0 is WETH or similar value)
      let profitInEthWei = estimatedProfitWei
      
      // If we have a price and token is NOT WETH (assumed 18 decimals ~ ETH value), convert it
      // Note: We check if decimals != 18 OR symbol != WETH to be safe
      if (_currentPrice && (_token0.decimals !== 18 || _token0.symbol !== 'WETH')) {
        try {
          const profitUnits = new Big(estimatedProfitWei.toString())
          const price = new Big(_currentPrice.toString())
                
          // FIX: Convert BigInt to Number for Big.js
          const decimalsVal = Number(_token0.decimals)
                
          // normalizedProfit = profitWei / 10^decimals
          const normalizedProfit = profitUnits.div(new Big(10).pow(decimalsVal))
                
          // profitInEth = normalizedProfit * price (in ETH)
          const profitInEth = normalizedProfit.times(price)
          // profitInEthWei = profitInEth * 10^18
          const profitInEthWeiBig = profitInEth.times(new Big(10).pow(18))
                
          profitInEthWei = BigInt(profitInEthWeiBig.toFixed(0))
                
          logger.info(`[Unit Conversion Fix Active] ${_token0.symbol} Profit: ${ethers.formatUnits(estimatedProfitWei, _token0.decimals)} → ETH Value: ${ethers.formatEther(profitInEthWei)} (Price: ${_currentPrice})`)
        } catch (err) {
          logger.warn(`Unit conversion failed: ${err.message} - falling back to direct comparison`)
        }
      }

      if (profitInEthWei <= gasCostBuffer) {
        return {
          isProfitable: false,
          amount: 0,
          reason: 'Estimated profit does not exceed gas cost',
          estimatedGasCost: estimatedGasCost?.toString?.() || estimatedGasCost,
          gasCostBuffer: gasCostBuffer.toString(),
          estimatedProfitWei: estimatedProfitWei.toString(),
          estimatedNetProfitPercent: estimatedNetProfitPercent.toFixed(6)
        }
      }
    }
    
    const result = { 
      isProfitable: true, 
      amount: flashLoanAmount,
      gasBalance: ethers.formatEther(ethBalance),
      estimatedProfitAfterSlippage: estimatedProfitAfterCosts.toFixed(3),
      estimatedGasCost: estimatedGasCost?.toString?.() || estimatedGasCost,
      gasCostBuffer: gasCostBuffer?.toString?.() || gasCostBuffer
    }
    
    // Cache the result
    quoteCache.set(cacheKey, { result, timestamp: Date.now() })
    
    return result

  } catch (error) {
    logger.error(`Profitability Error: ${error.message}`)
    logger.detail(`Error Type: ${error.constructor.name}, Path: ${_exchangePath[0].name} -> ${_exchangePath[1].name}`)
    return { isProfitable: false, amount: 0 }
  }
}

const executeV3Trade = async (_exchangePath, _token0, _token1, _amount, _pairName = 'Unknown', _pairConfig = {}) => {
  logger.execution(`[${_pairName}] Attempting V3 Arbitrage...`)

  // Create Signer
  const provider = getProvider()
  const account = new ethers.Wallet(process.env.PRIVATE_KEY, provider)

  // Fetch token balances before
  const tokenBalanceBefore = await _token0.contract.balanceOf(account.address)
  const ethBalanceBefore = await provider.getBalance(account.address)

  logger.detail(`Balances: ${_token0.symbol}=${ethers.formatUnits(tokenBalanceBefore, _token0.decimals)}, ETH=${ethers.formatUnits(ethBalanceBefore, 18)}`)

  if (getIsLocal()) {
    // Simulation mode for local fork testing
    logger.detail(`SIMULATION MODE - Would flash loan ${ethers.formatUnits(_amount, _token0.decimals)} ${_token0.symbol}`)
    return
  }

  // SHADOW TRADING MODE - Validate flash loan trades with callStatic
  const SHADOW_MODE = config.PROJECT_SETTINGS.shadowMode || false
  
  if (SHADOW_MODE) {
    logger.execution(`SHADOW MODE - Validating flash loan arbitrage`)
    
    // Check if arbitrage contract is deployed
    const arbitrage = getArbitrage()
    if (!arbitrage) {
      logger.error('Arbitrage contract not initialized. Set isDeployed=true in config.json')
      return { success: false, error: 'Contract not deployed' }
    }
    
    const flashLoanExecutor = new FlashLoanExecutor(arbitrage, getGasLimit(), { pairName: _pairName })
    
    const validationResult = await flashLoanExecutor.validateFlashLoanArbitrage({
      exchangePath: _exchangePath,
      token0: _token0,
      token1: _token1,
      amount: _amount,
      account: account,
      pairConfig: _pairConfig
    })
    
    // Track stages that passed based on validation result
    const stagesPassed = validationResult.stagesPassed || {}
    
    // Track funnel progression based on stages passed
    if (stagesPassed.flashLoan) {
      funnelTracker.trackFlashLoanPassed?.(_pairName)
    }
    if (stagesPassed.liquidity) {
      funnelTracker.trackLiquidityPassed?.(_pairName)
    }
    if (stagesPassed.quoter) {
      funnelTracker.trackQuoterPassed?.(_pairName)
    }
    
    // Log shadow trade with profit data
    if (validationResult.success) {
      // Track successful execution
      funnelTracker.trackExecution({
        pairName: _pairName,
        success: true,
        profit: validationResult.profitFormatted,
        isShadow: true
      })

      const tradeId = await shadowTradeLogger.logValidatedFlashLoan({
        exchangePath: _exchangePath,
        token0: _token0,
        token1: _token1,
        amount: _amount,
        validated: true,
        pairName: _pairName,
        profitData: {
          profit: validationResult.profitFormatted || '0',
          token: validationResult.token || _token0.symbol,
          gasEstimate: validationResult.gasEstimate || '0',
          estimatedGasCost: validationResult.estimatedGasCost || '0',
          slippageTolerance: validationResult.slippageTolerance || config.PROJECT_SETTINGS.SLIPPAGE_TOLERANCE || 0.5,
          profitAfterSlippage: validationResult.profitAfterSlippage || '0'
        }
      })
      
      // Log success (always shown)
      const profitInfo = validationResult.profitFormatted ? ` | Profit: ${validationResult.profitFormatted} ${validationResult.token}` : ''
      logger.success(`SHADOW VALIDATED: ${_pairName}${profitInfo} | Trade: ${tradeId}`)

      // 📢 SEND FEEDBACK: SUCCESS (include fee tier info for Assistant learning)
      assistantClient.sendExecutionReport({
        pair: _pairName,
        action: 'SHADOW_TRADE',
        success: true,
        details: {
            profit: validationResult.profitFormatted,
            gas: validationResult.estimatedGasCost,
            buyDex: _exchangePath[1]?.name,
            sellDex: _exchangePath[0]?.name,
            buyFeeBps: _exchangePath[1]?.fee,
            sellFeeBps: _exchangePath[0]?.fee,
            isIntraDex: _exchangePath[0]?.name === _exchangePath[1]?.name
        }
      })

    } else {
      // Track failed execution - use failedStage from validation result if available
      const failureReason = validationResult.reason || validationResult.error || 'Unknown'
      const failedStage = validationResult.failedStage
      
      // Route to appropriate tracker based on failed stage
      if (failedStage === 'liquidity' || failureReason.includes('liquidity') || failureReason.includes('Liquidity')) {
        funnelTracker.trackLiquidityRejection({
          pairName: _pairName,
          dexName: _exchangePath[0]?.name || 'Unknown',
          reason: failureReason
        })
      } else if (failedStage === 'gas_profitability') {
        funnelTracker.trackProfitabilityRejection({
          pairName: _pairName,
          reason: failureReason,
          estimatedProfit: validationResult.estimatedProfit || null,
          gasEstimate: validationResult.gasEstimate ? {
            gasEstimate: validationResult.gasEstimate,
            estimatedGasCost: validationResult.estimatedGasCost || null,
            gasCostBuffer: validationResult.gasCostBuffer || null
          } : null,
          quoterResult: validationResult.quoterResult || null
        })
      } else if (failedStage === 'profitability' || failureReason.includes('Profit after slippage buffer')) {
        funnelTracker.trackProfitabilityRejection({
          pairName: _pairName,
          reason: failureReason
        })
      } else if (failedStage === 'quoter' || failureReason.includes('Quoter') || failureReason.includes('quoter') || failureReason.includes('simulation')) {
        funnelTracker.trackQuoterRejection({
          pairName: _pairName,
          dexName: _exchangePath[0]?.name,
          error: failureReason
        })
      } else {
        // Failed at callStatic or unknown stage - track as execution failure
        funnelTracker.trackExecution({
          pairName: _pairName,
          success: false,
          reason: failureReason,
          isShadow: true,
          errorDetails: validationResult
        })
      }

      // Log failure (always shown)
      logger.warn(`SHADOW FAILED: ${_pairName} | ${validationResult.reason || validationResult.error}`)

      // 📢 SEND FEEDBACK: FAILURE (include fee tier info for Assistant learning)
      assistantClient.sendExecutionReport({
        pair: _pairName,
        action: 'SHADOW_TRADE',
        success: false,
        reason: validationResult.reason || validationResult.error || 'Validation failed',
        details: {
            buyDex: _exchangePath[1]?.name,
            sellDex: _exchangePath[0]?.name,
            buyFeeBps: _exchangePath[1]?.fee,
            sellFeeBps: _exchangePath[0]?.fee,
            isIntraDex: _exchangePath[0]?.name === _exchangePath[1]?.name,
            failedStage: validationResult.failedStage
        }
      })
    }
    
    return validationResult
  }

  // PRODUCTION MODE - Execute real flash loan arbitrage
  logger.execution(`PRODUCTION: ${ethers.formatUnits(_amount, _token0.decimals)} ${_token0.symbol} via ${_exchangePath[0].name} → ${_exchangePath[1].name}`)

  // Check if arbitrage contract is deployed
  const arbitrage = getArbitrage()
  if (!arbitrage) {
    logger.error('Arbitrage contract not initialized. Set isDeployed=true in config.json')
    return { success: false, error: 'Contract not deployed' }
  }

  const flashLoanExecutor = new FlashLoanExecutor(arbitrage, getGasLimit(), { pairName: _pairName })
  
  const executionResult = await flashLoanExecutor.executeFlashLoanArbitrage({
    exchangePath: _exchangePath,
    token0: _token0,
    token1: _token1,
    amount: _amount,
    account: account,
    pairConfig: _pairConfig
  })

  if (!executionResult.success) {
    // Track failed production execution — route to proper tracker based on stage
    const failureReason = executionResult.reason || executionResult.error || 'Unknown'
    const failedStage = executionResult.failedStage

    if (failedStage === 'quoter' || failureReason.includes('Quoter') || failureReason.includes('quoter')) {
      funnelTracker.trackQuoterRejection({
        pairName: _pairName,
        dexName: _exchangePath[0]?.name,
        error: failureReason
      })
    } else if (failedStage === 'gas_profitability') {
      funnelTracker.trackProfitabilityRejection({
        pairName: _pairName,
        reason: failureReason,
        estimatedProfit: executionResult.estimatedProfit || null,
        quoterResult: executionResult.quoterResult || null
      })
    } else {
      funnelTracker.trackExecution({
        pairName: _pairName,
        success: false,
        reason: failureReason,
        isShadow: false,
        errorDetails: executionResult
      })
    }

    // Send feedback to Assistant for learning
    assistantClient.sendExecutionReport({
      pair: _pairName,
      action: 'LIVE_TRADE',
      success: false,
      reason: failureReason,
      details: {
        buyDex: _exchangePath[1]?.name,
        sellDex: _exchangePath[0]?.name,
        buyFeeBps: _exchangePath[1]?.fee,
        sellFeeBps: _exchangePath[0]?.fee,
        isIntraDex: _exchangePath[0]?.name === _exchangePath[1]?.name,
        failedStage
      }
    })

    return executionResult
  }

  // Track successful production execution
  funnelTracker.trackExecution({
    pairName: _pairName,
    success: true,
    isShadow: false
  })

  logger.success('Flash Loan Arbitrage Complete!')

  // Fetch token balances after
  const tokenBalanceAfter = await _token0.contract.balanceOf(account.address)
  const ethBalanceAfter = await provider.getBalance(account.address)

  const tokenBalanceDifference = tokenBalanceAfter - tokenBalanceBefore
  const ethBalanceDifference = ethBalanceBefore - ethBalanceAfter

  const data = {
    'ETH Balance Before': ethers.formatUnits(ethBalanceBefore, 18),
    'ETH Balance After': ethers.formatUnits(ethBalanceAfter, 18),
    'ETH Spent (gas)': ethers.formatUnits(ethBalanceDifference.toString(), 18),
    '-': {},
    [`${_token0.symbol} Balance BEFORE`]: ethers.formatUnits(tokenBalanceBefore, _token0.decimals),
    [`${_token0.symbol} Balance AFTER`]: ethers.formatUnits(tokenBalanceAfter, _token0.decimals),
    [`${_token0.symbol} Gained/Lost`]: ethers.formatUnits(tokenBalanceDifference.toString(), _token0.decimals)
  }

  logger.detail('Trade result:')
  logger.table(data)
  logger.detail('executeV3Trade completed')
}

// Start the V3 bot
main().catch((error) => {
  logger.error(`V3 Bot Error: ${error.message}`)
  
  // Log fatal error to analytics
  analyticsIntegration.logError('Bot', error, { fatal: true })
  analyticsIntegration.logShutdown('Fatal error', { error: error.message })
  analyticsIntegration.flush()
  
  process.exitCode = 1
})

// Handle graceful shutdown
process.on('SIGINT', () => {
  logger.event('Received SIGINT, shutting down gracefully...')
  analyticsIntegration.logShutdown('SIGINT received')
  analyticsIntegration.close()
})

process.on('SIGTERM', () => {
  logger.event('Received SIGTERM, shutting down gracefully...')
  analyticsIntegration.logShutdown('SIGTERM received')
  analyticsIntegration.close()
})
