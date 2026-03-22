const ethers = require('ethers')
const config = require('../config.json')
const dexConfigLoader = require('./dexConfigLoader')

/**
 * FlashLoanMonitor - Monitors and calculates optimal flash loan amounts
 * 
 * Queries the Balancer Vault for available token liquidity and provides
 * dynamic flash loan amount calculations based on real-time pool balances.
 * 
 * Features:
 * - Real-time Balancer Vault balance querying
 * - Dynamic flash loan amount calculation based on price differences
 * - Caching to reduce RPC calls
 * - Safety caps to prevent vault drainage
 * - Validation and monitoring capabilities
 */
class FlashLoanMonitor {
  constructor(provider) {
    this.provider = provider
    
    // Balancer Vault address on Arbitrum (same across all networks)
    this.VAULT_ADDRESS = '0xBA12222222228d8Ba445958a75a0704d566BF2C8'
    
    // Balancer Vault ABI - minimal interface for what we need
    const VAULT_ABI = [
      "function getProtocolFeesCollector() external view returns (address)",
      "function flashLoan(address recipient, address[] memory tokens, uint256[] memory amounts, bytes memory userData) external"
    ]
    
    // ERC20 ABI for balance checking
    const ERC20_ABI = [
      "function balanceOf(address) view returns (uint256)",
      "function symbol() view returns (string)",
      "function decimals() view returns (uint8)"
    ]
    
    this.vaultContract = new ethers.Contract(this.VAULT_ADDRESS, VAULT_ABI, provider)
    this.ERC20_ABI = ERC20_ABI
    
    // Cache for flash loan availability to reduce RPC calls
    this.availabilityCache = new Map()
    this.CACHE_DURATION_MS = 30000 // 30 seconds cache
    
    // Configuration from config.json or defaults
    this.MAX_UTILIZATION_PERCENT = config.PROJECT_SETTINGS.FLASH_LOAN_MAX_UTILIZATION || 80
    this.MIN_FLASH_LOAN_AMOUNT = config.PROJECT_SETTINGS.MIN_FLASH_LOAN_AMOUNT || "10"
    this.DEFAULT_FLASH_LOAN_AMOUNT = config.PROJECT_SETTINGS.DEFAULT_FLASH_LOAN_AMOUNT || "50"
    
    console.log(`📊 FlashLoanMonitor initialized`)
    console.log(`   Vault: ${this.VAULT_ADDRESS}`)
    console.log(`   Max utilization: ${this.MAX_UTILIZATION_PERCENT}%`)
    console.log(`   Default amount: ${this.DEFAULT_FLASH_LOAN_AMOUNT} tokens\n`)
  }

  /**
   * Get available flash loan amount for a specific token
   * @param {Object} token - Token object with address, symbol, decimals
   * @returns {Promise<Object>} Flash loan availability data
   */
  async getAvailableFlashLoanAmount(token) {
    try {
      // Check cache first
      const cacheKey = `${token.address.toLowerCase()}`
      const cached = this.availabilityCache.get(cacheKey)
      
      if (cached && Date.now() - cached.timestamp < this.CACHE_DURATION_MS) {
        console.log(`📦 Using cached flash loan availability for ${token.symbol}`)
        return cached.data
      }

      console.log(`🔍 Querying Balancer Vault for ${token.symbol} liquidity...`)
      
      // Query the Balancer Vault's balance of the token
      const tokenContract = new ethers.Contract(token.address, this.ERC20_ABI, this.provider)
      const vaultBalance = await tokenContract.balanceOf(this.VAULT_ADDRESS)
      
      const vaultBalanceFormatted = ethers.formatUnits(vaultBalance, token.decimals)
      
      console.log(`   Vault balance: ${vaultBalanceFormatted} ${token.symbol}`)
      
      // Calculate maximum safe flash loan amount (use X% of vault balance)
      const maxSafeAmount = (vaultBalance * BigInt(this.MAX_UTILIZATION_PERCENT)) / 100n
      const maxSafeFormatted = ethers.formatUnits(maxSafeAmount, token.decimals)
      
      // Calculate recommended amount (start with default or percentage of max)
      const defaultAmount = ethers.parseUnits(this.DEFAULT_FLASH_LOAN_AMOUNT, token.decimals)
      const recommendedAmount = maxSafeAmount > defaultAmount ? defaultAmount : maxSafeAmount
      
      const result = {
        token: token.symbol,
        tokenAddress: token.address,
        vaultBalance: vaultBalance,
        vaultBalanceFormatted: vaultBalanceFormatted,
        maxSafeAmount: maxSafeAmount,
        maxSafeFormatted: maxSafeFormatted,
        recommendedAmount: recommendedAmount,
        recommendedFormatted: ethers.formatUnits(recommendedAmount, token.decimals),
        utilizationPercent: this.MAX_UTILIZATION_PERCENT,
        timestamp: Date.now()
      }
      
      // Cache the result
      this.availabilityCache.set(cacheKey, {
        data: result,
        timestamp: Date.now()
      })
      
      console.log(`   Max safe amount (${this.MAX_UTILIZATION_PERCENT}%): ${maxSafeFormatted} ${token.symbol}`)
      console.log(`   Recommended amount: ${result.recommendedFormatted} ${token.symbol}\n`)
      
      return result
      
    } catch (error) {
      console.error(`❌ Error querying flash loan availability for ${token.symbol}: ${error.message}`)
      
      // Return fallback values
      const fallbackAmount = ethers.parseUnits(this.DEFAULT_FLASH_LOAN_AMOUNT, token.decimals)
      return {
        token: token.symbol,
        tokenAddress: token.address,
        vaultBalance: 0n,
        vaultBalanceFormatted: '0',
        maxSafeAmount: fallbackAmount,
        maxSafeFormatted: this.DEFAULT_FLASH_LOAN_AMOUNT,
        recommendedAmount: fallbackAmount,
        recommendedFormatted: this.DEFAULT_FLASH_LOAN_AMOUNT,
        utilizationPercent: this.MAX_UTILIZATION_PERCENT,
        timestamp: Date.now(),
        error: error.message,
        fallback: true
      }
    }
  }

  /**
   * Calculate optimal flash loan amount based on arbitrage opportunity
   * Uses pair-config bounds (default/max) and scales smoothly within that range.
   *
   * @param {Object} token - Token object
   * @param {number} priceDifference - Price difference percentage between DEXes
   * @param {Array<string>} dexNames - Optional: DEX names in the route for DEX-specific limits
   * @param {Object|null} pairConfig - Optional pair configuration (default/max/minPriceDifference)
   * @returns {Promise<BigInt>} Optimal flash loan amount
   */
  async calculateOptimalAmount(token, priceDifference, dexNames = null, pairConfig = null) {
    const availability = await this.getAvailableFlashLoanAmount(token)
    
    // Get DEX-specific limits if provided
    let dexConfig = null
    if (dexNames && dexNames.length > 0) {
      dexConfig = dexConfigLoader.getRouteConfig(dexNames)
      console.log(`🎯 Using DEX-specific limits: ${dexConfig.dexRoute}`)
      console.log(`   Most restrictive: ${dexConfig.restrictiveDex}`)
    }
    
    // Route defaults (DEX-aware fallback)
    const routeDefault = dexConfig
      ? ethers.parseUnits(dexConfig.DEFAULT_FLASH_LOAN_AMOUNT, token.decimals)
      : availability.recommendedAmount
    
    const routeMax = dexConfig
      ? ethers.parseUnits(dexConfig.MAX_FLASH_LOAN_AMOUNT, token.decimals)
      : availability.maxSafeAmount

    // Pair-config bounds are authoritative when available.
    let baseAmount = pairConfig?.defaultFlashLoanAmount
      ? ethers.parseUnits(pairConfig.defaultFlashLoanAmount.toString(), token.decimals)
      : routeDefault

    let maxAmount = pairConfig?.maxFlashLoanAmount
      ? ethers.parseUnits(pairConfig.maxFlashLoanAmount.toString(), token.decimals)
      : routeMax

    if (maxAmount > routeMax) {
      maxAmount = routeMax
    }

    if (baseAmount > maxAmount) {
      baseAmount = maxAmount
    }

    // Smooth scaling from base -> max as spread exceeds minPriceDifference.
    const baseThreshold = pairConfig?.minPriceDifference || 0.5
    const scalingWindow = Math.max(baseThreshold, 0.2)
    const progressRaw = (priceDifference - baseThreshold) / scalingWindow
    const progress = Math.max(0, Math.min(1, progressRaw))
    const progressBps = BigInt(Math.floor(progress * 10000))
    const range = maxAmount - baseAmount
    const scaledAmount = baseAmount + (range * progressBps) / 10000n
    
    // Enforce minimum flash loan amount to ensure gas profitability
    // At 0.1 ETH and 0.3% spread = 0.0003 ETH profit, which is ~10x gas cost on Arbitrum
    const minProfitableAmount = ethers.parseUnits('0.1', token.decimals)
    const effectiveAmount = scaledAmount > minProfitableAmount ? scaledAmount : minProfitableAmount
    
    // Cap at minimum of: pair/route max and vault capacity
    let optimalAmount = effectiveAmount
    
    if (optimalAmount > maxAmount) {
      console.log(`   ⚠️  Capped by pair/route max: ${ethers.formatUnits(maxAmount, token.decimals)} ${token.symbol}`)
      optimalAmount = maxAmount
    }
    
    if (optimalAmount > availability.maxSafeAmount) {
      console.log(`   ⚠️  Capped by Balancer vault: ${ethers.formatUnits(availability.maxSafeAmount, token.decimals)} ${token.symbol}`)
      optimalAmount = availability.maxSafeAmount
    }
    
    console.log(`📊 Optimal flash loan calculation:`)
    console.log(`   Price difference: ${priceDifference.toFixed(2)}%`)
    console.log(`   Base amount: ${ethers.formatUnits(baseAmount, token.decimals)} ${token.symbol}`)
    console.log(`   Max amount: ${ethers.formatUnits(maxAmount, token.decimals)} ${token.symbol}`)
    console.log(`   Threshold: ${baseThreshold.toFixed(2)}% (+${scalingWindow.toFixed(2)}% window)`)
    console.log(`   Scale progress: ${(progress * 100).toFixed(1)}%`)
    console.log(`   Optimal amount: ${ethers.formatUnits(optimalAmount, token.decimals)} ${token.symbol}`)
    
    // Calculate potential profit
    const potentialProfit = Number(ethers.formatUnits(optimalAmount, token.decimals)) * (priceDifference / 100)
    console.log(`   💰 Potential profit: ~${potentialProfit.toFixed(4)} ${token.symbol}\n`)
    
    return optimalAmount
  }

  /**
   * Monitor flash loan availability for multiple tokens
   * Useful for startup diagnostics and periodic checks
   * 
   * @param {Array<Object>} tokens - Array of token objects
   * @returns {Promise<Object>} Availability data for all tokens
   */
  async monitorMultipleTokens(tokens) {
    console.log(`\n${'═'.repeat(80)}`)
    console.log(`📊 FLASH LOAN AVAILABILITY MONITOR`)
    console.log('═'.repeat(80))
    
    const results = {}
    
    for (const token of tokens) {
      const availability = await this.getAvailableFlashLoanAmount(token)
      results[token.symbol] = availability
    }
    
    // Print summary table
    console.log(`\n📋 Flash Loan Availability Summary:`)
    console.log('─'.repeat(80))
    
    for (const [symbol, data] of Object.entries(results)) {
      const status = data.fallback ? '⚠️  FALLBACK' : '✅ AVAILABLE'
      console.log(`${status} ${symbol.padEnd(8)} | Vault: ${data.vaultBalanceFormatted.padEnd(15)} | Recommended: ${data.recommendedFormatted}`)
    }
    
    console.log('═'.repeat(80) + '\n')
    
    return results
  }

  /**
   * Validate if a flash loan amount is feasible
   * Should be called before attempting execution
   * 
   * @param {Object} token - Token object
   * @param {BigInt} requestedAmount - Requested flash loan amount
   * @returns {Promise<Object>} Validation result
   */
  async validateFlashLoanAmount(token, requestedAmount) {
    const availability = await this.getAvailableFlashLoanAmount(token)
    
    const isValid = requestedAmount <= availability.maxSafeAmount
    const utilizationPercent = availability.vaultBalance > 0n 
      ? Number((requestedAmount * 10000n) / availability.vaultBalance) / 100
      : 0
    
    return {
      isValid,
      requestedAmount,
      requestedFormatted: ethers.formatUnits(requestedAmount, token.decimals),
      maxSafeAmount: availability.maxSafeAmount,
      maxSafeFormatted: availability.maxSafeFormatted,
      vaultBalance: availability.vaultBalance,
      vaultBalanceFormatted: availability.vaultBalanceFormatted,
      utilizationPercent: utilizationPercent.toFixed(2),
      recommendation: isValid ? 'APPROVED' : 'REDUCE_AMOUNT',
      message: isValid 
        ? `Flash loan of ${ethers.formatUnits(requestedAmount, token.decimals)} ${token.symbol} is feasible (${utilizationPercent.toFixed(2)}% utilization)`
        : `Requested amount exceeds safe limit. Max: ${availability.maxSafeFormatted} ${token.symbol}`
    }
  }

  /**
   * Clear the availability cache (useful for testing or force refresh)
   */
  clearCache() {
    this.availabilityCache.clear()
    console.log(`🗑️  Flash loan availability cache cleared`)
  }

  /**
   * Get cache statistics for monitoring
   * @returns {Object} Cache stats
   */
  getCacheStats() {
    const now = Date.now()
    let validEntries = 0
    let expiredEntries = 0
    
    for (const [key, value] of this.availabilityCache.entries()) {
      if (now - value.timestamp < this.CACHE_DURATION_MS) {
        validEntries++
      } else {
        expiredEntries++
      }
    }
    
    return {
      totalEntries: this.availabilityCache.size,
      validEntries,
      expiredEntries,
      cacheDurationMs: this.CACHE_DURATION_MS
    }
  }
}

module.exports = FlashLoanMonitor
