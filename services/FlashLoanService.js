const ethers = require('ethers')
const FlashLoanMonitor = require('../helpers/FlashLoanMonitor')
const dynamicConfig = require('../helpers/DynamicConfig')

/**
 * FlashLoanService - Centralized flash loan calculation and monitoring
 * 
 * Responsibilities:
 * - Calculate optimal flash loan amounts
 * - Monitor vault availability
 * - Provide estimated amounts for early checks
 * - Validate flash loan feasibility
 * - Use Assistant's recommended amounts when available
 * 
 * Benefits:
 * - Single source of truth for flash loan logic
 * - Fixes calculation timing issues
 * - Reusable across trading pairs
 * - Efficient caching and monitoring
 * - Dynamic adjustment based on Assistant analysis
 */
class FlashLoanService {
  constructor(provider, config) {
    this.provider = provider
    this.config = config
    this.monitor = null
    this.availabilityCache = new Map()
    this.estimatedAmountCache = new Map()
    
    // Configuration
    this.defaultAmount = config.PROJECT_SETTINGS.DEFAULT_FLASH_LOAN_AMOUNT || '2'
    this.minAmount = config.PROJECT_SETTINGS.MIN_FLASH_LOAN_AMOUNT || '0.1'
    this.maxAmount = config.PROJECT_SETTINGS.MAX_FLASH_LOAN_AMOUNT || '15'
    
    // Track Assistant recommendations usage
    this.assistantRecommendationsUsed = 0
    this.defaultAmountsUsed = 0
  }
  
  /**
   * Initialize the flash loan monitor
   */
  async initialize() {
    console.log('🔧 Initializing FlashLoanService...')
    this.monitor = new FlashLoanMonitor(this.provider)
    console.log('✅ FlashLoanService initialized\n')
  }
  
  /**
   * Get estimated flash loan amount for early checks (e.g., price validation)
   * This is used before we know the exact price difference
   * 
   * Priority order:
   * 1. Assistant's recommended amount for this pair
   * 2. Pair-specific default from config
   * 3. Global default
   * 
   * @param {Object} token - Token object with decimals
   * @param {Object} pairConfig - Optional pair configuration with defaultFlashLoanAmount
   * @param {string} pairName - Optional pair name for Assistant lookup
   * @returns {BigInt} Estimated flash loan amount in token units
   */
  getEstimatedAmount(token, pairConfig = null, pairName = null) {
    const cacheKey = `estimated-${token.symbol}-${pairName || 'default'}`
    
    // Check cache first (1 minute TTL)
    const cached = this.estimatedAmountCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < 60000) {
      return cached.amount
    }
    
    let amountStr = this.defaultAmount
    let source = 'global-default'
    
    // Priority 1: Use pair-specific default from config (Assistant overrides disabled)
    if (pairConfig?.defaultFlashLoanAmount) {
      amountStr = pairConfig.defaultFlashLoanAmount.toString()
      source = 'pair-config'
      this.defaultAmountsUsed++
    } else {
      this.defaultAmountsUsed++
    }
    
    const amount = ethers.parseUnits(amountStr, token.decimals)
    
    // Log source for debugging (only on cache miss)
    if (pairName) {
      console.log(`💰 [FlashLoan] ${pairName}: ${amountStr} ${token.symbol} (${source})`)
    }
    
    // Cache it
    this.estimatedAmountCache.set(cacheKey, {
      amount,
      source,
      timestamp: Date.now()
    })
    
    return amount
  }
  
  /**
   * Calculate optimal flash loan amount based on price difference and DEX limits
   * This is the actual calculation used for trade execution
   * 
   * Priority order:
   * 1. Low-liquidity mode (if applicable)
   * 2. Assistant's recommended amount (if available and confident)
   * 3. Monitor's calculated optimal amount
   * 
   * @param {Object} token - Token object with decimals
   * @param {number} priceDifference - Price difference percentage
   * @param {Array<string>} dexNames - DEX names in the route
   * @param {BigInt} poolLiquidity - Optional pool liquidity for low-liquidity mode
   * @param {Object} pairConfig - Optional pair configuration
   * @param {string} pairName - Optional pair name for Assistant lookup
   * @returns {Promise<BigInt>} Optimal flash loan amount
   */
  async calculateOptimalAmount(token, priceDifference, dexNames = [], poolLiquidity = null, pairConfig = null, pairName = null) {
    if (!this.monitor) {
      throw new Error('FlashLoanService not initialized. Call initialize() first.')
    }
    
    console.log(`💡 Calculating optimal flash loan amount for ${token.symbol}...`)
    console.log(`   Price difference: ${priceDifference.toFixed(3)}%`)
    console.log(`   DEX route: ${dexNames.join(' → ')}`)
    if (poolLiquidity) {
      console.log(`   Pool depth (min): ${ethers.formatUnits(poolLiquidity, token.decimals)} ${token.symbol}`)
    }
    
    let amount = null
    let source = 'monitor'
    
    // Priority 1: Check if low-liquidity mode should be enabled
    if (poolLiquidity && this.shouldUseLowLiquidityMode(poolLiquidity, token, pairConfig)) {
      console.log(`🔻 LOW LIQUIDITY MODE activated`)
      amount = this.calculateLowLiquidityAmount(token, poolLiquidity, pairConfig)
      source = 'low-liquidity'
    }
    
    // Priority 2: Delegate to monitor
    // Monitor now uses pair-config bounds first (default/max), then vault/DEX safeguards.
    if (!amount) {
      amount = await this.monitor.calculateOptimalAmount(token, priceDifference, dexNames, pairConfig)
    }
    
    // ═══════════════════════════════════════════════════════════════════════
    // POOL DEPTH CAP — Prevent price impact from exceeding the spread
    // Cap flash loan at 20% of the smallest pool's estimated depth.
    // V3 concentrated liquidity amplifies price impact on thin pools;
    // using >20% of active liquidity can move the price several percent.
    // ═══════════════════════════════════════════════════════════════════════
    if (poolLiquidity && poolLiquidity > 0n) {
      const MAX_POOL_DEPTH_PERCENT = 20n
      const maxPoolAmount = (poolLiquidity * MAX_POOL_DEPTH_PERCENT) / 100n
      if (amount > maxPoolAmount) {
        console.log(`   ⚠️  Capped by pool depth: ${ethers.formatUnits(maxPoolAmount, token.decimals)} ${token.symbol} (20% of ${ethers.formatUnits(poolLiquidity, token.decimals)})`)
        amount = maxPoolAmount
        source += '+depth-capped'
      }
    }
    
    // Also enforce pair-specific max if configured
    if (pairConfig?.maxFlashLoanAmount) {
      const pairMax = ethers.parseUnits(pairConfig.maxFlashLoanAmount.toString(), token.decimals)
      if (amount > pairMax) {
        console.log(`   ⚠️  Capped by pair max: ${pairConfig.maxFlashLoanAmount} ${token.symbol}`)
        amount = pairMax
      }
    }
    
    // Enforce minimum to ensure gas profitability
    const minAmount = ethers.parseUnits(this.minAmount, token.decimals)
    if (amount < minAmount) {
      console.log(`   ⚠️  Below minimum (${this.minAmount} ${token.symbol}), using minimum`)
      amount = minAmount
    }
    
    console.log(`   Optimal amount: ${ethers.formatUnits(amount, token.decimals)} ${token.symbol} (source: ${source})\n`)
    
    return amount
  }
  
  /**
   * Check if low-liquidity mode should be used
   * 
   * @param {BigInt} poolLiquidity - Pool liquidity
   * @param {Object} token - Token object
   * @param {Object} pairConfig - Pair configuration
   * @returns {boolean} True if low-liquidity mode should be used
   */
  shouldUseLowLiquidityMode(poolLiquidity, token, pairConfig = null) {
    const lowLiqEnabled = this.config.PROJECT_SETTINGS.LOW_LIQUIDITY_MODE_ENABLED !== false
    const pairForcesLowLiq = pairConfig?.lowLiquidityMode === true
    
    if (!lowLiqEnabled && !pairForcesLowLiq) {
      return false
    }
    
    const threshold = pairConfig?.lowLiquidityThreshold || 
                     this.config.PROJECT_SETTINGS.LOW_LIQUIDITY_THRESHOLD || '1.0'
    const thresholdWei = ethers.parseUnits(threshold, token.decimals)
    
    return poolLiquidity < thresholdWei
  }
  
  /**
   * Calculate flash loan amount for low-liquidity pools
   * 
   * @param {Object} token - Token object
   * @param {BigInt} poolLiquidity - Pool liquidity
   * @param {Object} pairConfig - Pair configuration
   * @returns {BigInt} Flash loan amount
   */
  calculateLowLiquidityAmount(token, poolLiquidity, pairConfig = null) {
    const multiplier = pairConfig?.lowLiquidityMultiplier || 
                      this.config.PROJECT_SETTINGS.LOW_LIQUIDITY_MULTIPLIER || 0.05
    
    // Use a percentage of pool liquidity
    const amount = poolLiquidity * BigInt(Math.floor(multiplier * 100)) / 100n
    
    console.log(`   Pool liquidity: ${ethers.formatUnits(poolLiquidity, token.decimals)} ${token.symbol}`)
    console.log(`   Using ${(multiplier * 100).toFixed(1)}% of pool: ${ethers.formatUnits(amount, token.decimals)} ${token.symbol}\n`)
    
    return amount
  }
  
  /**
   * Validate that a flash loan amount is feasible
   * 
   * @param {Object} token - Token object
   * @param {BigInt} amount - Flash loan amount to validate
   * @returns {Promise<Object>} Validation result
   */
  async validateAmount(token, amount) {
    if (!this.monitor) {
      throw new Error('FlashLoanService not initialized. Call initialize() first.')
    }
    
    return await this.monitor.validateFlashLoanAmount(token, amount)
  }
  
  /**
   * Check flash loan availability for a token
   * 
   * @param {Object} token - Token object
   * @returns {Promise<Object>} Availability data
   */
  async checkAvailability(token) {
    if (!this.monitor) {
      throw new Error('FlashLoanService not initialized. Call initialize() first.')
    }
    
    const cacheKey = `availability-${token.symbol}`
    
    // Check cache first (30 second TTL)
    const cached = this.availabilityCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < 30000) {
      console.log(`📦 Using cached availability for ${token.symbol}`)
      return cached.data
    }
    
    // Fetch fresh data
    const availability = await this.monitor.getFlashLoanAvailability(token)
    
    // Cache it
    this.availabilityCache.set(cacheKey, {
      data: availability,
      timestamp: Date.now()
    })
    
    return availability
  }
  
  /**
   * Monitor multiple tokens for flash loan availability
   * 
   * @param {Array<Object>} tokens - Array of token objects
   * @returns {Promise<void>}
   */
  async monitorTokens(tokens) {
    if (!this.monitor) {
      throw new Error('FlashLoanService not initialized. Call initialize() first.')
    }
    
    await this.monitor.monitorMultipleTokens(tokens)
  }
  
  /**
   * Get cached availability for a token (no RPC call)
   * 
   * @param {Object} token - Token object
   * @returns {Object|null} Cached availability or null
   */
  getCachedAvailability(token) {
    const cacheKey = `availability-${token.symbol}`
    const cached = this.availabilityCache.get(cacheKey)
    
    if (cached && Date.now() - cached.timestamp < 30000) {
      return cached.data
    }
    
    return null
  }
  
  /**
   * Clear all caches
   */
  clearCache() {
    this.availabilityCache.clear()
    this.estimatedAmountCache.clear()
    console.log('🧹 FlashLoanService cache cleared')
  }
  
  /**
   * Determine if an arbitrage opportunity is profitable after costs
   * 
   * This consolidates the profitability logic from bot_v3.js
   * 
   * @param {Object} params - Profitability parameters
   * @param {number} params.priceDifference - Price difference percentage
   * @param {number} params.slippageTolerance - Base slippage tolerance percentage
   * @param {number} params.slippageMultiplier - Optional multiplier for slippage
   * @param {number} params.flashLoanFee - Flash loan fee percentage
   * @param {number} params.minProfitAfterCosts - Minimum required profit after costs
   * @param {Object} params.token - Token object with decimals
   * @param {Array} params.exchangePath - Array of DEX objects in the route
   * @param {Object} params.pairConfig - Pair configuration
   * @param {BigInt} params.poolLiquidity - Optional pool liquidity
   * @param {string} params.pairName - Optional pair name
   * @returns {Promise<Object>} Profitability result
   */
  async determineProfitability(params) {
    const {
      priceDifference,
      slippageTolerance = 0.5,
      slippageMultiplier = 1.0,
      flashLoanFee = 0.0,
      minProfitAfterCosts = 0.1,
      token,
      exchangePath,
      pairConfig = {},
      poolLiquidity = null,
      pairName = null
    } = params

    // Apply slippage multiplier
    const effectiveSlippage = slippageTolerance * slippageMultiplier
    
    // Calculate estimated profit after costs
    const estimatedProfitPercent = priceDifference - effectiveSlippage - flashLoanFee
    
    // Check if profit margin is sufficient
    if (estimatedProfitPercent < minProfitAfterCosts) {
      return {
        isProfitable: false,
        amount: 0n,
        reason: `Profit margin too thin after costs (${estimatedProfitPercent.toFixed(3)}% < ${minProfitAfterCosts}%)`,
        estimatedProfitPercent,
        effectiveSlippage,
        flashLoanFee
      }
    }
    
    // Calculate optimal flash loan amount
    const dexNames = exchangePath.map(ex => 
      ex.name.replace(/\s+V\d+/i, '').replace(/\s+/g, '').toUpperCase()
    )
    
    const amount = await this.calculateOptimalAmount(
      token,
      priceDifference,
      dexNames,
      poolLiquidity,
      pairConfig,
      pairName
    )
    
    // Validate the amount
    const validation = await this.validateAmount(token, amount)
    
    if (!validation.isValid) {
      return {
        isProfitable: false,
        amount: 0n,
        reason: validation.message,
        estimatedProfitPercent
      }
    }
    
    return {
      isProfitable: true,
      amount,
      estimatedProfitPercent,
      effectiveSlippage,
      flashLoanFee,
      validation
    }
  }

  /**
   * Get service statistics
   * 
   * @returns {Object} Service stats
   */
  getStats() {
    return {
      availabilityCacheSize: this.availabilityCache.size,
      estimatedAmountCacheSize: this.estimatedAmountCache.size,
      defaultAmount: this.defaultAmount,
      minAmount: this.minAmount,
      maxAmount: this.maxAmount,
      assistantRecommendationsUsed: this.assistantRecommendationsUsed,
      defaultAmountsUsed: this.defaultAmountsUsed,
      assistantUsageRate: this.assistantRecommendationsUsed + this.defaultAmountsUsed > 0
        ? (this.assistantRecommendationsUsed / (this.assistantRecommendationsUsed + this.defaultAmountsUsed) * 100).toFixed(1) + '%'
        : '0%'
    }
  }
}

module.exports = FlashLoanService
