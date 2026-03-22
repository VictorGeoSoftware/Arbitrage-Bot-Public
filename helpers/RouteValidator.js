const dynamicConfig = require('./DynamicConfig')

/**
 * Validate if a token is allowed for trading based on whitelist/blacklist
 * @param {string} tokenAddress - Token address to validate
 * @returns {Object} Validation result
 */
function validateToken(tokenAddress) {
  const config = dynamicConfig.getConfig()
  const filter = config.TOKEN_FILTER
  
  // If filter is disabled, allow all tokens
  if (!filter || !filter.enabled) {
    return { allowed: true, reason: 'Token filter disabled' }
  }
  
  const normalizedAddress = tokenAddress.toLowerCase()
  
  // Whitelist mode: only allow tokens in the whitelist
  if (filter.mode === 'whitelist') {
    const isWhitelisted = filter.whitelist.some(addr => addr.toLowerCase() === normalizedAddress)
    return {
      allowed: isWhitelisted,
      reason: isWhitelisted 
        ? 'Token is whitelisted' 
        : `Token ${tokenAddress} not in whitelist - rejecting trade`
    }
  }
  
  // Blacklist mode: allow all except blacklisted tokens
  if (filter.mode === 'blacklist') {
    const isBlacklisted = filter.blacklist.some(addr => addr.toLowerCase() === normalizedAddress)
    return {
      allowed: !isBlacklisted,
      reason: isBlacklisted 
        ? `Token ${tokenAddress} is blacklisted - rejecting trade`
        : 'Token not blacklisted'
    }
  }
  
  // Default: allow if mode is not recognized
  return { allowed: true, reason: 'Unknown filter mode - allowing by default' }
}

/**
 * Validate if a trading pair is allowed based on token filters
 * @param {string} token0 - First token address
 * @param {string} token1 - Second token address
 * @returns {Object} Validation result
 */
function validateTradingPair(token0, token1) {
  const token0Validation = validateToken(token0)
  const token1Validation = validateToken(token1)
  
  if (!token0Validation.allowed) {
    return {
      allowed: false,
      reason: `Token0 rejected: ${token0Validation.reason}`
    }
  }
  
  if (!token1Validation.allowed) {
    return {
      allowed: false,
      reason: `Token1 rejected: ${token1Validation.reason}`
    }
  }
  
  return {
    allowed: true,
    reason: 'Both tokens validated successfully'
  }
}

/**
 * Calculate minimum required price difference for a route to be profitable
 * @param {Object} exchangePath - Array of [buyDex, sellDex]
 * @param {string} token0Symbol - Base token symbol for logging
 * @param {Object} pairConfig - Optional pair-specific configuration
 * @returns {Object} Validation thresholds
 */
function calculateMinimumPriceDifference(exchangePath, token0Symbol = 'WETH', pairConfig = null) {
  const config = dynamicConfig.getConfig()
  // Get pair-specific settings or fallback to global
  const slippageTolerance = pairConfig?.slippageTolerance || config.PROJECT_SETTINGS.SLIPPAGE_TOLERANCE || 0.5
  const flashLoanFee = config.PROJECT_SETTINGS.BALANCER_FLASH_LOAN_FEE || 0.0
  const minProfitAfterSlippage = pairConfig?.minProfitAfterSlippage || config.PROJECT_SETTINGS.MIN_PROFIT_AFTER_SLIPPAGE || 0.2
  
  // Extract actual fees from the exchange path (fees are in basis points: 500 = 0.05%)
  const fee1Percent = (exchangePath[0].fee || 3000) / 10000 // Convert to percentage
  const fee2Percent = (exchangePath[1].fee || 3000) / 10000
  
  // Add price impact buffer for V2 DEXes (they use constant product formula which has higher impact)
  // V2 getPrice() returns mid-market price, but actual execution has ~1-2% price impact
  const isV2Route = exchangePath.some(ex => 
    ex.name?.toLowerCase().includes('v2') || 
    ex.adapter?.type === 'uniswap-v2'
  )
  const priceImpactBuffer = isV2Route ? 1.5 : 0  // 1.5% buffer for V2 routes
  
  // Calculate total costs
  const totalDexFees = fee1Percent + fee2Percent
  const totalCosts = totalDexFees + slippageTolerance + flashLoanFee + priceImpactBuffer
  const absoluteMinimum = totalCosts + minProfitAfterSlippage
  
  return {
    totalDexFees,
    slippageTolerance,
    flashLoanFee,
    priceImpactBuffer,
    minProfitTarget: minProfitAfterSlippage,
    totalCosts,
    absoluteMinimum,
    breakdown: {
      dex1: `${exchangePath[0].name}: ${fee1Percent}%`,
      dex2: `${exchangePath[1].name}: ${fee2Percent}%`,
      slippage: `${slippageTolerance}%`,
      flashLoan: `${flashLoanFee}%`,
      priceImpact: priceImpactBuffer > 0 ? `${priceImpactBuffer}% (V2 route)` : '0%',
      targetProfit: `${minProfitAfterSlippage}%`
    }
  }
}

/**
 * Validate if a price difference is sufficient for the given route
 * @param {number} priceDiff - Observed price difference percentage
 * @param {Object} exchangePath - Array of [buyDex, sellDex]
 * @param {string} token0Symbol - Base token symbol
 * @param {Object} pairConfig - Optional pair-specific configuration
 * @returns {Object} Validation result with details
 */
function validatePriceDifference(priceDiff, exchangePath, token0Symbol = 'WETH', pairConfig = null) {
  const thresholds = calculateMinimumPriceDifference(exchangePath, token0Symbol, pairConfig)
  
  const isProfitable = priceDiff >= thresholds.absoluteMinimum
  const margin = priceDiff - thresholds.absoluteMinimum
  
  return {
    isProfitable,
    priceDiff,
    absoluteMinimum: thresholds.absoluteMinimum,
    margin,
    marginPercent: ((margin / thresholds.absoluteMinimum) * 100).toFixed(2),
    thresholds,
    recommendation: isProfitable 
      ? `✅ PROCEED - ${margin.toFixed(3)}% margin above minimum`
      : `❌ REJECT - Need ${Math.abs(margin).toFixed(3)}% more price difference`
  }
}

/**
 * Log detailed route profitability analysis
 * @param {number} priceDiff - Observed price difference percentage
 * @param {Object} exchangePath - Array of [buyDex, sellDex]
 * @param {string} token0Symbol - Base token symbol
 * @param {Object} pairConfig - Optional pair-specific configuration
 */
function logRouteProfitabilityAnalysis(priceDiff, exchangePath, token0Symbol = 'WETH', pairConfig = null) {
  const validation = validatePriceDifference(priceDiff, exchangePath, token0Symbol, pairConfig)
  const t = validation.thresholds
  
  console.log(`\n${'═'.repeat(80)}`)
  console.log(`💰 ROUTE PROFITABILITY ANALYSIS`)
  console.log('═'.repeat(80))
  console.log(`📍 Route: ${exchangePath[0].name} → ${exchangePath[1].name}`)
  console.log(`📊 Observed Price Difference: ${priceDiff.toFixed(3)}%\n`)
  
  console.log(`📉 Cost Breakdown:`)
  console.log(`   ${t.breakdown.dex1}`)
  console.log(`   ${t.breakdown.dex2}`)
  console.log(`   Slippage buffer: ${t.breakdown.slippage}`)
  console.log(`   Flash loan fee: ${t.breakdown.flashLoan}`)
  if (t.priceImpactBuffer > 0) {
    console.log(`   Price impact buffer: ${t.breakdown.priceImpact}`)
  }
  console.log(`   ─────────────────────────`)
  console.log(`   Total Costs: ${t.totalCosts.toFixed(3)}%\n`)
  
  console.log(`🎯 Profit Requirements:`)
  console.log(`   Minimum profit target: ${t.minProfitTarget}%`)
  console.log(`   ─────────────────────────`)
  console.log(`   ABSOLUTE MINIMUM: ${t.absoluteMinimum.toFixed(3)}%\n`)
  
  if (validation.isProfitable) {
    console.log(`✅ PROFITABLE ROUTE`)
    console.log(`   Margin above minimum: ${validation.margin.toFixed(3)}% (${validation.marginPercent}%)`)
    console.log(`   Estimated net profit: ~${validation.margin.toFixed(3)}%`)
  } else {
    console.log(`❌ UNPROFITABLE ROUTE`)
    console.log(`   Shortfall: ${Math.abs(validation.margin).toFixed(3)}%`)
    console.log(`   Current: ${priceDiff.toFixed(3)}% vs Required: ${t.absoluteMinimum.toFixed(3)}%`)
  }
  
  console.log('═'.repeat(80))
  console.log(validation.recommendation)
  console.log('═'.repeat(80) + '\n')
  
  return validation
}

module.exports = {
  validateToken,
  validateTradingPair,
  calculateMinimumPriceDifference,
  validatePriceDifference,
  logRouteProfitabilityAnalysis
}
