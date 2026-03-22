const ethers = require('ethers')
const dexRegistry = require('../dex-registry.json')
const { IUniswapV3Pool, IPancakeswapV3Pool, ISushiSwapV3Pool } = require('./abi')

// V3 Router ABI
const ISwapRouter = [
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)"
]

// V3 Factory ABI
const IUniswapV3Factory = [
  "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)"
]

// V3 Quoter ABI
const IQuoterV2 = [
  "function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut)"
]

// Map ABI types to actual ABIs
const ABI_MAP = {
  'IUniswapV3Pool': IUniswapV3Pool,
  'IPancakeswapV3Pool': IPancakeswapV3Pool,
  'ISushiSwapV3Pool': ISushiSwapV3Pool
}

/**
 * Check if a DEX config has valid V3 contracts
 * @param {Object} dexConfig - DEX configuration
 * @returns {Object} Validation result with isValid and contracts
 */
function validateV3Contracts(dexConfig) {
  const contracts = dexConfig.contracts || {}
  const { FACTORY_V3, ROUTER_V3, QUOTER_V3 } = contracts
  
  return {
    isValid: Boolean(FACTORY_V3 && ROUTER_V3 && QUOTER_V3),
    contracts: { FACTORY_V3, ROUTER_V3, QUOTER_V3 }
  }
}

/**
 * Check if a DEX is compatible with the legacy V3 loader
 * Only Uniswap V3-style DEXes are compatible
 * @param {Object} dexConfig - DEX configuration
 * @returns {boolean}
 */
function isV3Compatible(dexConfig) {
  return dexConfig.adapterType === 'uniswap-v3'
}

/**
 * Load all enabled V3-compatible DEXes from registry
 * Non-V3 DEXes (Liquidity Book, Algebra) are handled by the adapter system
 * @param {ethers.Provider} provider - The ethers provider
 * @returns {Object} Object with DEX configurations
 */
function loadDexes(provider) {
  const dexes = {}
  
  for (const [key, dexConfig] of Object.entries(dexRegistry)) {
    // Skip disabled DEXes
    if (!dexConfig.enabled) {
      console.log(`⏭️  Skipping disabled DEX: ${dexConfig.name}`)
      continue
    }
    
    // Skip non-V3 DEXes (handled by adapter system)
    if (!isV3Compatible(dexConfig)) {
      console.log(`⏭️  ${dexConfig.name} (${dexConfig.adapterType}) → adapter system`)
      continue
    }
    
    // Validate required contracts
    const validation = validateV3Contracts(dexConfig)
    if (!validation.isValid) {
      console.log(`⚠️  Skipping ${dexConfig.name}: Missing V3 contracts`)
      continue
    }
    
    const { FACTORY_V3, ROUTER_V3, QUOTER_V3 } = validation.contracts
    
    dexes[key] = {
      name: dexConfig.name,
      factory: new ethers.Contract(FACTORY_V3, IUniswapV3Factory, provider),
      router: new ethers.Contract(ROUTER_V3, ISwapRouter, provider),
      quoter: new ethers.Contract(QUOTER_V3, IQuoterV2, provider),
      abi: ABI_MAP[dexConfig.abiType],
      fee: dexConfig.fee
    }
  }
  
  console.log(`✅ Loaded ${Object.keys(dexes).length} V3-compatible DEXes`)
  
  return dexes
}

/**
 * Get enabled DEX names (all types)
 * @returns {Array<string>} Array of enabled DEX keys
 */
function getEnabledDexNames() {
  return Object.keys(dexRegistry).filter(key => dexRegistry[key].enabled)
}

/**
 * Get enabled V3-compatible DEX names only
 * These are DEXes loaded by loadDexes() into V3_DEXES
 * @returns {Array<string>} Array of enabled V3-compatible DEX keys
 */
function getEnabledV3DexNames() {
  return Object.keys(dexRegistry).filter(key => 
    dexRegistry[key].enabled && isV3Compatible(dexRegistry[key])
  )
}

/**
 * Get all DEX names (enabled or disabled)
 * @returns {Array<string>} Array of all DEX keys
 */
function getAllDexNames() {
  return Object.keys(dexRegistry)
}

/**
 * Get DEX configuration by key
 * @param {string} dexKey - The DEX key (e.g., 'UNISWAP')
 * @returns {Object|null} DEX configuration or null if not found
 */
function getDexConfig(dexKey) {
  return dexRegistry[dexKey] || null
}

/**
 * Check if a DEX is enabled
 * @param {string} dexKey - The DEX key
 * @returns {boolean} True if enabled, false otherwise
 */
function isDexEnabled(dexKey) {
  const config = dexRegistry[dexKey]
  return config ? config.enabled : false
}

module.exports = {
  loadDexes,
  getEnabledDexNames,
  getEnabledV3DexNames,
  getAllDexNames,
  getDexConfig,
  isDexEnabled,
  dexRegistry,
  // Exported for testing
  validateV3Contracts,
  isV3Compatible
}
