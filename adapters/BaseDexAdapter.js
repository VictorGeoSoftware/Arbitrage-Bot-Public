/**
 * Base DEX Adapter Interface
 * 
 * All DEX adapters must implement this interface to ensure consistent
 * behavior across different AMM implementations (Uniswap V3, Liquidity Book, Algebra, etc.)
 * 
 * This abstraction allows the bot to work with any DEX without knowing
 * the underlying implementation details.
 */

const EventEmitter = require('events')

/**
 * @typedef {Object} PriceResult
 * @property {string} price - The calculated price
 * @property {string} liquidity - Available liquidity
 * @property {string} poolAddress - Pool/pair address
 * @property {Object} metadata - DEX-specific metadata
 */

/**
 * @typedef {Object} QuoteResult
 * @property {BigInt} amountOut - Expected output amount
 * @property {BigInt} amountIn - Input amount
 * @property {number} priceImpact - Price impact percentage
 * @property {Object} route - Route information
 */

/**
 * @typedef {Object} LiquidityCheckResult
 * @property {boolean} sufficient - Whether liquidity is sufficient
 * @property {string} reason - Reason if insufficient
 * @property {string} available - Available liquidity
 * @property {number} utilizationPercent - Utilization percentage
 */

class BaseDexAdapter extends EventEmitter {
  /**
   * @param {Object} config - DEX configuration
   * @param {Object} provider - Ethers provider
   */
  constructor(config, provider) {
    super()
    
    if (new.target === BaseDexAdapter) {
      throw new Error('BaseDexAdapter is abstract and cannot be instantiated directly')
    }
    
    this.config = config
    this.provider = provider
    this.name = config.name || 'Unknown DEX'
    this.type = 'base' // Override in subclasses: 'uniswap-v3', 'algebra'
    this.initialized = false
  }

  /**
   * Initialize the adapter (load contracts, etc.)
   * @returns {Promise<void>}
   */
  async initialize() {
    throw new Error('initialize() must be implemented by subclass')
  }

  /**
   * Get the pool/pair contract for a token pair
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @returns {Promise<Object|null>} Pool contract or null
   */
  async getPool(token0, token1) {
    throw new Error('getPool() must be implemented by subclass')
  }

  /**
   * Calculate the current price for a token pair
   * @param {Object} pool - Pool contract
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Additional options (tradeAmount, pairConfig, etc.)
   * @returns {Promise<PriceResult>}
   */
  async getPrice(pool, token0, token1, options = {}) {
    throw new Error('getPrice() must be implemented by subclass')
  }

  /**
   * Get a quote for a swap
   * @param {Object} tokenIn - Input token
   * @param {Object} tokenOut - Output token
   * @param {BigInt} amountIn - Input amount
   * @param {Object} options - Additional options
   * @returns {Promise<QuoteResult>}
   */
  async getQuote(tokenIn, tokenOut, amountIn, options = {}) {
    throw new Error('getQuote() must be implemented by subclass')
  }

  /**
   * Check if pool has sufficient liquidity for a trade
   * @param {Object} pool - Pool contract
   * @param {BigInt} tradeAmount - Trade amount
   * @param {Object} token0 - First token
   * @param {Object} token1 - Second token
   * @param {Object} options - Additional options
   * @returns {Promise<LiquidityCheckResult>}
   */
  async checkLiquidity(pool, tradeAmount, token0, token1, options = {}) {
    throw new Error('checkLiquidity() must be implemented by subclass')
  }

  /**
   * Get the router contract for swaps
   * @returns {Object} Router contract
   */
  getRouter() {
    throw new Error('getRouter() must be implemented by subclass')
  }

  /**
   * Get the quoter contract
   * @returns {Object|null} Quoter contract or null if not available
   */
  getQuoter() {
    throw new Error('getQuoter() must be implemented by subclass')
  }

  /**
   * Get the fee for a pool
   * @param {Object} pool - Pool contract (optional)
   * @returns {Promise<number>} Fee in basis points
   */
  async getFee(pool = null) {
    throw new Error('getFee() must be implemented by subclass')
  }

  /**
   * Get adapter statistics
   * @returns {Object} Stats object
   */
  getStats() {
    return {
      name: this.name,
      type: this.type,
      initialized: this.initialized
    }
  }

  /**
   * Check if this adapter supports a specific feature
   * @param {string} feature - Feature name ('quotes', 'flashloans', 'multicall', etc.)
   * @returns {boolean}
   */
  supportsFeature(feature) {
    const supportedFeatures = this.getSupportedFeatures()
    return supportedFeatures.includes(feature)
  }

  /**
   * Get list of supported features
   * @returns {string[]}
   */
  getSupportedFeatures() {
    return [] // Override in subclasses
  }

  /**
   * Get the ABI for pool contracts
   * @returns {Array}
   */
  getPoolAbi() {
    throw new Error('getPoolAbi() must be implemented by subclass')
  }

  /**
   * Subscribe to swap events on a pool
   * @param {Object} pool - Pool contract
   * @param {Function} callback - Callback function
   * @returns {void}
   */
  subscribeToSwaps(pool, callback) {
    throw new Error('subscribeToSwaps() must be implemented by subclass')
  }

  /**
   * Unsubscribe from swap events
   * @param {Object} pool - Pool contract
   * @returns {void}
   */
  unsubscribeFromSwaps(pool) {
    throw new Error('unsubscribeFromSwaps() must be implemented by subclass')
  }
}

module.exports = BaseDexAdapter
