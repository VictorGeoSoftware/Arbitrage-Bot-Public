/**
 * Unified DEX Type Definitions
 * 
 * These structures provide a consistent interface for all DEX operations,
 * abstracting away the differences between Uniswap V2, V3, Algebra, and Liquidity Book.
 * 
 * All adapters and services must use these structures for interoperability.
 */

/**
 * @typedef {Object} TokenInfo
 * @property {string} address - Token contract address
 * @property {string} symbol - Token symbol (e.g., 'WETH')
 * @property {number} decimals - Token decimals
 * @property {string} [name] - Optional full token name
 */

/**
 * @typedef {'uniswap-v3' | 'uniswap-v2' | 'algebra' | 'liquidity-book'} DexType
 */

/**
 * @typedef {Object} UnifiedPool
 * @property {string} address - Pool/pair contract address
 * @property {string} dexKey - Registry key (e.g., 'UNISWAP', 'CAMELOT')
 * @property {string} dexName - Display name (e.g., 'Uniswap V3')
 * @property {DexType} dexType - Adapter type for routing
 * @property {TokenInfo} token0 - First token
 * @property {TokenInfo} token1 - Second token
 * @property {number} fee - Fee in basis points (normalized)
 * @property {Object} contract - Ethers contract instance
 * @property {Object} adapter - Reference to the adapter that created this pool
 * @property {Object} [metadata] - DEX-specific metadata (binStep, tick, etc.)
 */

/**
 * @typedef {Object} UnifiedPrice
 * @property {string} dexKey - Registry key
 * @property {string} dexName - Display name
 * @property {DexType} dexType - Adapter type
 * @property {string} price - Price as string (token0/token1)
 * @property {string} priceReverse - Reverse price (token1/token0)
 * @property {string} liquidity - Available liquidity in wei
 * @property {UnifiedPool} pool - Pool reference
 * @property {number} timestamp - Price fetch timestamp
 * @property {Object} [metadata] - DEX-specific data (sqrtPriceX96, binId, etc.)
 */

/**
 * @typedef {Object} UnifiedQuote
 * @property {string} dexKey - Registry key
 * @property {string} dexName - Display name
 * @property {bigint} amountIn - Input amount
 * @property {bigint} amountOut - Expected output amount
 * @property {number} priceImpact - Price impact percentage
 * @property {UnifiedPool} pool - Pool used for quote
 * @property {Object} [route] - Route information for multi-hop
 */

/**
 * @typedef {Object} UnifiedOpportunity
 * @property {UnifiedPool} buyPool - Pool to buy from (lower price)
 * @property {UnifiedPool} sellPool - Pool to sell to (higher price)
 * @property {string} buyPrice - Buy price
 * @property {string} sellPrice - Sell price
 * @property {number} spreadPercent - Price spread percentage
 * @property {bigint} [estimatedProfit] - Estimated profit in wei
 * @property {number} timestamp - Detection timestamp
 */

/**
 * @typedef {Object} SwapEvent
 * @property {string} dexKey - Registry key
 * @property {string} dexName - Display name
 * @property {DexType} dexType - Adapter type
 * @property {UnifiedPool} pool - Pool that emitted the event
 * @property {Object} args - Raw event arguments
 * @property {number} timestamp - Event timestamp
 */

/**
 * Factory functions to create unified structures
 */

/**
 * Create a UnifiedPool from adapter data
 * @param {Object} params
 * @returns {UnifiedPool}
 */
function createUnifiedPool({
  address,
  dexKey,
  dexName,
  dexType,
  token0,
  token1,
  fee,
  contract,
  adapter,
  metadata = {}
}) {
  return {
    address,
    dexKey,
    dexName,
    dexType,
    token0: normalizeToken(token0),
    token1: normalizeToken(token1),
    fee: normalizeFee(fee, dexType),
    contract,
    adapter,
    metadata
  }
}

/**
 * Create a UnifiedPrice from adapter data
 * @param {Object} params
 * @returns {UnifiedPrice}
 */
function createUnifiedPrice({
  dexKey,
  dexName,
  dexType,
  price,
  priceReverse = null,
  liquidity,
  pool,
  metadata = {}
}) {
  return {
    dexKey,
    dexName,
    dexType,
    price: String(price),
    priceReverse: priceReverse ? String(priceReverse) : String(1 / parseFloat(price)),
    liquidity: String(liquidity),
    pool,
    timestamp: Date.now(),
    metadata
  }
}

/**
 * Create a UnifiedOpportunity from price comparison
 * @param {Object} params
 * @returns {UnifiedOpportunity}
 */
function createUnifiedOpportunity({
  buyPool,
  sellPool,
  buyPrice,
  sellPrice,
  estimatedProfit = null
}) {
  const spread = ((parseFloat(sellPrice) - parseFloat(buyPrice)) / parseFloat(buyPrice)) * 100
  
  return {
    buyPool,
    sellPool,
    buyPrice: String(buyPrice),
    sellPrice: String(sellPrice),
    spreadPercent: spread,
    estimatedProfit,
    timestamp: Date.now()
  }
}

/**
 * Create a SwapEvent from adapter event
 * @param {Object} params
 * @returns {SwapEvent}
 */
function createSwapEvent({
  dexKey,
  dexName,
  dexType,
  pool,
  args
}) {
  return {
    dexKey,
    dexName,
    dexType,
    pool,
    args,
    timestamp: Date.now()
  }
}

/**
 * Normalize token info to consistent format
 * @param {Object} token
 * @returns {TokenInfo}
 */
function normalizeToken(token) {
  return {
    address: token.address || token.contract?.target || '',
    symbol: token.symbol || 'UNKNOWN',
    decimals: token.decimals || 18,
    name: token.name || token.symbol || 'Unknown Token'
  }
}

/**
 * Normalize fee to basis points
 * Different DEXes express fees differently:
 * - Uniswap V3: basis points (3000 = 0.3%)
 * - Uniswap V2: fixed 0.3% (3000 basis points)
 * - Algebra: dynamic, returned as basis points
 * 
 * @param {number} fee - Raw fee value
 * @param {DexType} dexType - DEX type
 * @returns {number} Fee in basis points
 */
function normalizeFee(fee, dexType) {
  if (typeof fee !== 'number' || isNaN(fee)) {
    // V2 has fixed 0.3% fee
    if (dexType === 'uniswap-v2') {
      return 3000
    }
    return 3000 // Default to 0.3%
  }
  
  // All types use basis points for consistency
  return fee
}

/**
 * Check if a pool object is a valid UnifiedPool
 * @param {Object} pool
 * @returns {boolean}
 */
function isUnifiedPool(pool) {
  return Boolean(
    pool &&
    typeof pool.address === 'string' &&
    typeof pool.dexKey === 'string' &&
    typeof pool.dexType === 'string' &&
    pool.adapter !== undefined
  )
}

/**
 * Check if a price object is a valid UnifiedPrice
 * @param {Object} price
 * @returns {boolean}
 */
function isUnifiedPrice(price) {
  return Boolean(
    price &&
    typeof price.dexKey === 'string' &&
    typeof price.price === 'string' &&
    price.pool !== undefined
  )
}

/**
 * DEX type constants
 */
const DEX_TYPES = {
  UNISWAP_V3: 'uniswap-v3',
  UNISWAP_V2: 'uniswap-v2',
  ALGEBRA: 'algebra',
  LIQUIDITY_BOOK: 'liquidity-book'
}

module.exports = {
  // Factory functions
  createUnifiedPool,
  createUnifiedPrice,
  createUnifiedOpportunity,
  createSwapEvent,
  
  // Utility functions
  normalizeToken,
  normalizeFee,
  isUnifiedPool,
  isUnifiedPrice,
  
  // Constants
  DEX_TYPES
}
