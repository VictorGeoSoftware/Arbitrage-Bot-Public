/**
 * DEX Adapter Factory
 * 
 * Creates the appropriate adapter based on DEX type.
 * Supports:
 * - Uniswap V3 and forks (Ramses, PancakeSwap, SushiSwap)
 * - Uniswap V2 and forks (SushiSwap V2, Fraxswap)
 * - Algebra Protocol (Camelot)
 * - Trader Joe Liquidity Book (V2.1)
 * - Solidly/ve(3,3) (Chronos, Velodrome, Thena)
 */

const UniswapV3Adapter = require('./UniswapV3Adapter')
const UniswapV2Adapter = require('./UniswapV2Adapter')
const AlgebraAdapter = require('./AlgebraAdapter')
const TraderJoeLBAdapter = require('./TraderJoeLBAdapter')
const SolidlyAdapter = require('./SolidlyAdapter')

// Map of DEX types to adapter classes
const ADAPTER_MAP = {
  'uniswap-v3': UniswapV3Adapter,
  'uniswap-v2': UniswapV2Adapter,
  'algebra': AlgebraAdapter,
  'liquidity-book': TraderJoeLBAdapter,
  'solidly': SolidlyAdapter
}

// Default type detection based on config
function detectAdapterType(config) {
  // Explicit type in config
  if (config.adapterType) {
    return config.adapterType
  }
  
  // Detect from contract names
  if (config.contracts) {
    // Check for Liquidity Book (Trader Joe)
    if (config.contracts.LB_FACTORY || config.contracts.LB_ROUTER) {
      return 'liquidity-book'
    }
    // Check for Algebra (Camelot)
    if (config.contracts.ALGEBRA_FACTORY || config.contracts.ALGEBRA_QUOTER) {
      return 'algebra'
    }
    // Check for Solidly/ve(3,3) - must check before V2 since it also uses FACTORY_V2
    if (config.adapterType === 'solidly') {
      return 'solidly'
    }
    // Check for V2 (has FACTORY_V2 or ROUTER_V2)
    if (config.contracts.FACTORY_V2 || config.contracts.ROUTER_V2) {
      return 'uniswap-v2'
    }
    // Check for V3
    if (config.contracts.FACTORY_V3 || config.contracts.QUOTER_V3) {
      return 'uniswap-v3'
    }
  }
  
  // Detect from abiType
  if (config.abiType) {
    if (config.abiType.includes('LB') || config.abiType.includes('LiquidityBook')) {
      return 'liquidity-book'
    }
    if (config.abiType.includes('Algebra')) {
      return 'algebra'
    }
    if (config.abiType.includes('Solidly')) {
      return 'solidly'
    }
    if (config.abiType.includes('V2')) {
      return 'uniswap-v2'
    }
    if (config.abiType.includes('V3') || config.abiType.includes('Uniswap')) {
      return 'uniswap-v3'
    }
  }
  
  // Default to Uniswap V3
  return 'uniswap-v3'
}

/**
 * Create a DEX adapter
 * @param {Object} config - DEX configuration
 * @param {Object} provider - Ethers provider
 * @returns {BaseDexAdapter} Adapter instance
 */
function createAdapter(config, provider) {
  const adapterType = detectAdapterType(config)
  
  const AdapterClass = ADAPTER_MAP[adapterType]
  
  if (!AdapterClass) {
    throw new Error(`Unknown adapter type: ${adapterType}. Supported: ${Object.keys(ADAPTER_MAP).join(', ')}`)
  }
  
  return new AdapterClass(config, provider)
}

/**
 * Create adapters for all enabled DEXes in a registry
 * @param {Object} registry - DEX registry object
 * @param {Object} provider - Ethers provider
 * @returns {Object} Map of DEX name to adapter
 */
async function createAdaptersFromRegistry(registry, provider) {
  const adapters = {}
  
  for (const [dexKey, dexConfig] of Object.entries(registry)) {
    if (!dexConfig.enabled) {
      console.log(`⏭️  Skipping disabled DEX: ${dexConfig.name}`)
      continue
    }
    
    try {
      const adapter = createAdapter(dexConfig, provider)
      await adapter.initialize()
      adapters[dexKey] = adapter
      console.log(`✅ Created ${adapter.type} adapter for ${dexConfig.name}`)
    } catch (error) {
      console.error(`❌ Failed to create adapter for ${dexConfig.name}: ${error.message}`)
    }
  }
  
  return adapters
}

/**
 * Get supported adapter types
 * @returns {string[]}
 */
function getSupportedTypes() {
  return Object.keys(ADAPTER_MAP)
}

/**
 * Check if an adapter type is supported
 * @param {string} type - Adapter type
 * @returns {boolean}
 */
function isTypeSupported(type) {
  return type in ADAPTER_MAP
}

module.exports = {
  createAdapter,
  createAdaptersFromRegistry,
  detectAdapterType,
  getSupportedTypes,
  isTypeSupported,
  ADAPTER_MAP
}
