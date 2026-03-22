const ethers = require('ethers')
const Big = require('big.js')
const config = require('../config.json')

const LIQUIDITY_THRESHOLD = config.PROJECT_SETTINGS.LIQUIDITY_THRESHOLD || 100000000000
const DYNAMIC_LIQUIDITY_ENABLED = config.PROJECT_SETTINGS.DYNAMIC_LIQUIDITY_ENABLED !== false
const DYNAMIC_LIQUIDITY_MULTIPLIER = config.PROJECT_SETTINGS.DYNAMIC_LIQUIDITY_MULTIPLIER || 10
const LOW_LIQUIDITY_MODE_ENABLED = config.PROJECT_SETTINGS.LOW_LIQUIDITY_MODE_ENABLED !== false
const LOW_LIQUIDITY_THRESHOLD = config.PROJECT_SETTINGS.LOW_LIQUIDITY_THRESHOLD || '1.0'
const LOW_LIQUIDITY_MULTIPLIER = config.PROJECT_SETTINGS.LOW_LIQUIDITY_MULTIPLIER || 0.05
const LOW_LIQUIDITY_MIN_PROFIT = config.PROJECT_SETTINGS.LOW_LIQUIDITY_MIN_PROFIT || 2.0
const TIMEOUT_MS = config.PROJECT_SETTINGS.TIMEOUT_MS || 2000

// Default fee tiers - loaded from config.json (single source of truth)
// RESTRICTED: Only 500/3000 to minimize RPC usage
const DEFAULT_FEE_TIERS = config.PROJECT_SETTINGS.DEFAULT_FEE_TIERS || [500, 3000]

// Quiet mode configuration
const QUIET_MODE_ENABLED = config.PROJECT_SETTINGS.QUIET_MODE_ENABLED !== false
const QUIET_MODE_THRESHOLD = config.PROJECT_SETTINGS.QUIET_MODE_THRESHOLD || 3 // failures before quiet
const QUIET_MODE_RESET_INTERVAL = config.PROJECT_SETTINGS.QUIET_MODE_RESET_INTERVAL || 300000 // 5 min

// Adaptive liquidity configuration
const ADAPTIVE_LIQUIDITY_ENABLED = config.PROJECT_SETTINGS.ADAPTIVE_LIQUIDITY_ENABLED !== false
const ADAPTIVE_LIQUIDITY_WINDOW = config.PROJECT_SETTINGS.ADAPTIVE_LIQUIDITY_WINDOW || 600000 // 10 min
const ADAPTIVE_LIQUIDITY_ERROR_THRESHOLD = config.PROJECT_SETTINGS.ADAPTIVE_LIQUIDITY_ERROR_THRESHOLD || 5
const ADAPTIVE_LIQUIDITY_REDUCTION_FACTOR = config.PROJECT_SETTINGS.ADAPTIVE_LIQUIDITY_REDUCTION_FACTOR || 0.5
const ADAPTIVE_LIQUIDITY_MIN_MULTIPLIER = config.PROJECT_SETTINGS.ADAPTIVE_LIQUIDITY_MIN_MULTIPLIER || 0.1

// Track liquidity failures per pool for quiet mode
const poolFailureTracker = new Map()

// Track liquidity errors per pair for adaptive multiplier
const pairLiquidityErrors = new Map()

/**
 * Track a liquidity failure for a pool
 * @param {string} poolAddress - Pool address
 * @returns {Object} { count, isQuiet, shouldLog }
 */
function trackPoolFailure(poolAddress) {
  const now = Date.now()
  const key = poolAddress.toLowerCase()
  
  let tracker = poolFailureTracker.get(key)
  if (!tracker || now - tracker.lastFailure > QUIET_MODE_RESET_INTERVAL) {
    // Reset if first failure or interval passed
    tracker = { count: 1, lastFailure: now, quietSince: null }
  } else {
    tracker.count++
    tracker.lastFailure = now
  }
  
  // Enter quiet mode after threshold failures
  const isQuiet = QUIET_MODE_ENABLED && tracker.count >= QUIET_MODE_THRESHOLD
  if (isQuiet && !tracker.quietSince) {
    tracker.quietSince = now
  }
  
  poolFailureTracker.set(key, tracker)
  
  return {
    count: tracker.count,
    isQuiet,
    shouldLog: !isQuiet || tracker.count === QUIET_MODE_THRESHOLD // Log on transition to quiet
  }
}

/**
 * Reset failure tracking for a pool (call on successful price fetch)
 * @param {string} poolAddress - Pool address
 */
function resetPoolFailure(poolAddress) {
  const key = poolAddress.toLowerCase()
  if (poolFailureTracker.has(key)) {
    const tracker = poolFailureTracker.get(key)
    if (tracker.quietSince) {
      const quietDuration = ((Date.now() - tracker.quietSince) / 1000).toFixed(0)
      console.log(`🔊 [v3Helper] Pool ${key.slice(0, 10)}... recovered after ${quietDuration}s quiet mode`)
    }
    poolFailureTracker.delete(key)
  }
}

/**
 * Get quiet mode statistics
 * @returns {Object} Stats about pools in quiet mode
 */
function getQuietModeStats() {
  const now = Date.now()
  let quietPools = 0
  let totalTracked = poolFailureTracker.size
  
  for (const [, tracker] of poolFailureTracker) {
    if (tracker.quietSince) quietPools++
  }
  
  return {
    totalTracked,
    quietPools,
    threshold: QUIET_MODE_THRESHOLD,
    resetIntervalMs: QUIET_MODE_RESET_INTERVAL
  }
}

/**
 * Track a liquidity error for a trading pair
 * Used for adaptive flash loan amount adjustment
 * @param {string} pairName - Trading pair name (e.g., "ARB/WETH")
 * @param {string} errorType - Type of error ('insufficient_liquidity', 'high_slippage', etc.)
 * @returns {Object} { errorCount, suggestedMultiplier, shouldReduce }
 */
function trackPairLiquidityError(pairName, errorType = 'insufficient_liquidity') {
  if (!ADAPTIVE_LIQUIDITY_ENABLED) {
    return { errorCount: 0, suggestedMultiplier: 1.0, shouldReduce: false }
  }
  
  const now = Date.now()
  let tracker = pairLiquidityErrors.get(pairName)
  
  if (!tracker) {
    tracker = {
      errors: [],
      currentMultiplier: 1.0,
      lastReduction: null,
      successStreak: 0
    }
  }
  
  // Add new error with timestamp
  tracker.errors.push({ timestamp: now, type: errorType })
  
  // Remove errors outside the window
  tracker.errors = tracker.errors.filter(e => now - e.timestamp < ADAPTIVE_LIQUIDITY_WINDOW)
  
  // Reset success streak on error
  tracker.successStreak = 0
  
  // Check if we should reduce the multiplier
  const errorCount = tracker.errors.length
  const shouldReduce = errorCount >= ADAPTIVE_LIQUIDITY_ERROR_THRESHOLD
  
  if (shouldReduce && tracker.currentMultiplier > ADAPTIVE_LIQUIDITY_MIN_MULTIPLIER) {
    const oldMultiplier = tracker.currentMultiplier
    tracker.currentMultiplier = Math.max(
      tracker.currentMultiplier * ADAPTIVE_LIQUIDITY_REDUCTION_FACTOR,
      ADAPTIVE_LIQUIDITY_MIN_MULTIPLIER
    )
    tracker.lastReduction = now
    
    console.log(`📉 [Adaptive] ${pairName}: Reducing flash loan multiplier ${oldMultiplier.toFixed(2)} → ${tracker.currentMultiplier.toFixed(2)} (${errorCount} errors in ${ADAPTIVE_LIQUIDITY_WINDOW / 60000}min)`)
  }
  
  pairLiquidityErrors.set(pairName, tracker)
  
  return {
    errorCount,
    suggestedMultiplier: tracker.currentMultiplier,
    shouldReduce,
    windowMinutes: ADAPTIVE_LIQUIDITY_WINDOW / 60000
  }
}

/**
 * Record a successful trade for a pair (resets/improves multiplier)
 * @param {string} pairName - Trading pair name
 * @returns {Object} { newMultiplier, recovered }
 */
function recordPairSuccess(pairName) {
  if (!ADAPTIVE_LIQUIDITY_ENABLED) {
    return { newMultiplier: 1.0, recovered: false }
  }
  
  let tracker = pairLiquidityErrors.get(pairName)
  
  if (!tracker) {
    return { newMultiplier: 1.0, recovered: false }
  }
  
  tracker.successStreak++
  
  // After 3 consecutive successes, start recovering the multiplier
  if (tracker.successStreak >= 3 && tracker.currentMultiplier < 1.0) {
    const oldMultiplier = tracker.currentMultiplier
    // Recover by 25% each time
    tracker.currentMultiplier = Math.min(tracker.currentMultiplier * 1.25, 1.0)
    
    const recovered = tracker.currentMultiplier === 1.0
    if (recovered) {
      console.log(`📈 [Adaptive] ${pairName}: Fully recovered to 1.0x multiplier`)
      // Clear error history on full recovery
      tracker.errors = []
    } else {
      console.log(`📈 [Adaptive] ${pairName}: Recovering multiplier ${oldMultiplier.toFixed(2)} → ${tracker.currentMultiplier.toFixed(2)}`)
    }
    
    tracker.successStreak = 0 // Reset streak after recovery step
    pairLiquidityErrors.set(pairName, tracker)
    
    return { newMultiplier: tracker.currentMultiplier, recovered }
  }
  
  return { newMultiplier: tracker.currentMultiplier, recovered: false }
}

/**
 * Get the current adaptive multiplier for a pair
 * @param {string} pairName - Trading pair name
 * @returns {number} Current multiplier (1.0 = 100%, 0.5 = 50%)
 */
function getAdaptiveMultiplier(pairName) {
  if (!ADAPTIVE_LIQUIDITY_ENABLED) {
    return 1.0
  }
  
  const tracker = pairLiquidityErrors.get(pairName)
  return tracker ? tracker.currentMultiplier : 1.0
}

/**
 * Get adaptive liquidity statistics
 * @returns {Object} Stats about adaptive liquidity adjustments
 */
function getAdaptiveLiquidityStats() {
  const stats = {
    enabled: ADAPTIVE_LIQUIDITY_ENABLED,
    pairsTracked: pairLiquidityErrors.size,
    pairsReduced: 0,
    pairDetails: {}
  }
  
  for (const [pairName, tracker] of pairLiquidityErrors) {
    if (tracker.currentMultiplier < 1.0) {
      stats.pairsReduced++
    }
    stats.pairDetails[pairName] = {
      multiplier: tracker.currentMultiplier,
      recentErrors: tracker.errors.length,
      successStreak: tracker.successStreak
    }
  }
  
  return stats
}

/**
 * Reset adaptive tracking for a pair
 * @param {string} pairName - Trading pair name
 */
function resetAdaptiveTracking(pairName) {
  pairLiquidityErrors.delete(pairName)
}

// Helper function for timeout
async function withTimeout(promise, timeoutMs = TIMEOUT_MS, operation = 'operation') {
  return Promise.race([
    promise,
    new Promise((_, reject) => 
      setTimeout(() => reject(new Error(`${operation} timed out after ${timeoutMs}ms`)), timeoutMs)
    )
  ])
}

/**
 * Detect if pool has low liquidity
 * @param {BigInt} poolLiquidity - Pool liquidity in token units
 * @param {Object} token - Token object with decimals
 * @param {Object} pairConfig - Optional pair configuration
 * @returns {boolean} True if low liquidity
 */
function isLowLiquidity(poolLiquidity, token, pairConfig = null) {
  if (!LOW_LIQUIDITY_MODE_ENABLED && !pairConfig?.lowLiquidityMode) {
    return false
  }
  
  const threshold = pairConfig?.lowLiquidityThreshold || LOW_LIQUIDITY_THRESHOLD
  const thresholdWei = ethers.parseUnits(threshold, token.decimals)
  
  return poolLiquidity < thresholdWei
}

/**
 * Get low-liquidity configuration
 * @param {Object} pairConfig - Pair configuration
 * @returns {Object} Low-liquidity config
 */
function getLowLiquidityConfig(pairConfig = null) {
  return {
    enabled: pairConfig?.lowLiquidityMode || LOW_LIQUIDITY_MODE_ENABLED,
    multiplier: pairConfig?.lowLiquidityMultiplier || LOW_LIQUIDITY_MULTIPLIER,
    minProfit: pairConfig?.lowLiquidityMinProfit || LOW_LIQUIDITY_MIN_PROFIT
  }
}

/**
 * V3-specific price calculation using sqrtPriceX96 from slot0
 * @param {ethers.Contract} pool - V3 pool contract
 * @param {Object} token0 - First token object with address and decimals
 * @param {Object} token1 - Second token object with address and decimals
 * @param {Object} pairConfig - Optional pair configuration with custom thresholds
 * @param {string|null} tradeAmount - Optional trade amount in token units for dynamic threshold
 * @returns {string} Price as ARB/WETH (token1/token0)
 */
async function calculateV3Price(pool, token0, token1, pairConfig = null, tradeAmount = null) {
  const poolAddress = pool.target || pool.address
  
  try {
    const slot0 = await withTimeout(pool.slot0(), 1000, 'slot0')
    const sqrtPriceX96 = Big(slot0[0].toString())
    
    // Fetch actual liquidity from the pool (slot0[1] is tick, not liquidity!)
    const liquidityValue = await withTimeout(pool.liquidity(), 1000, 'liquidity')
    const liquidity = Big(liquidityValue.toString())
    
    // Calculate threshold: dynamic (based on trade amount) or static (from config)
    let threshold
    let thresholdType = 'static'
    
    if (DYNAMIC_LIQUIDITY_ENABLED && tradeAmount) {
      // Dynamic: liquidity must be DYNAMIC_LIQUIDITY_MULTIPLIER times the trade amount
      const tradeAmountBig = Big(tradeAmount)
      threshold = tradeAmountBig.times(DYNAMIC_LIQUIDITY_MULTIPLIER)
      thresholdType = 'dynamic'
    } else {
      // Static: use pair-specific threshold or fall back to global
      threshold = Big(pairConfig?.liquidityThreshold || LIQUIDITY_THRESHOLD)
    }
    
    if (liquidity.lt(threshold)) {
      const liquidityFormatted = liquidity.toFixed(2)
      const thresholdFormatted = threshold.toFixed(2)
      
      // Track failure and check if we should log
      const failureInfo = trackPoolFailure(poolAddress)
      
      if (failureInfo.shouldLog) {
        if (failureInfo.isQuiet) {
          console.log(`🔇 [v3Helper] Pool ${poolAddress.slice(0, 10)}... entering quiet mode (${failureInfo.count} failures)`)
        } else {
          console.error(`❌ Insufficient pool liquidity (${thresholdType}): ${liquidityFormatted} < ${thresholdFormatted}`)
        }
      }
      
      throw new Error(`Insufficient pool liquidity (${thresholdType}): ${liquidityFormatted} < ${thresholdFormatted} (${DYNAMIC_LIQUIDITY_MULTIPLIER}x trade)`)
    }

    // Success - reset failure tracking
    resetPoolFailure(poolAddress)

    // price = (sqrtPriceX96^2) / 2^192
    const numerator = sqrtPriceX96.times(sqrtPriceX96)
    const denominator = Big(2).pow(192)
    let price = numerator.div(denominator)

    // Adjust for decimals (token0 / token1)
    const token0Decimals = Number(token0.decimals)
    const token1Decimals = Number(token1.decimals)
    price = price.times(Big(10).pow(token0Decimals)).div(Big(10).pow(token1Decimals))

    // Check token order and invert to get ARB/WETH
    const poolToken0 = await withTimeout(pool.token0(), 1000, 'token0')
    
    // V3 price is token0/token1, but we want token1/token0 (ARB/WETH)
    price = Big(1).div(price)
    
    return price.toString()
  } catch (error) {
    console.error(`❌ calculateV3Price error:`, error.message)
    throw error
  }
}

/**
 * Get V3 pool contract for given DEX and token pair with dynamic fee detection
 * @param {Object} dex - DEX object with factory, abi, and fee
 * @param {Object} token0 - First token object
 * @param {Object} token1 - Second token object
 * @param {ethers.Provider} provider - Ethereum provider
 * @param {Object} pairConfig - Optional pair config with preferredFeeTiers
 * @returns {ethers.Contract|null} Pool contract or null if doesn't exist
 */
async function getV3PoolContract(dex, token0, token1, provider, pairConfig = null) {
  try {
    console.log(`🏭 [POOL-1] getV3PoolContract started for ${dex.name}`)
    
    // Use pair-specific fee tiers if provided, otherwise use global defaults from config
    const feeTiers = pairConfig?.preferredFeeTiers || DEFAULT_FEE_TIERS
    let poolAddress = null
    let workingFee = null
    
    if (pairConfig?.preferredFeeTiers) {
      console.log(`🎯 [POOL] Using pair-specific fee tiers for ${pairConfig.name}: [${feeTiers.map(f => f/10000 + '%').join(', ')}]`)
    }
    
    for (const fee of feeTiers) {
      try {
        console.log(`🏭 [POOL-2] Trying fee tier ${fee} (${fee/10000}%)...`)
        poolAddress = await withTimeout(
          dex.factory.getPool(token0.address, token1.address, fee),
          TIMEOUT_MS,
          'getPool'
        )
        
        if (poolAddress && poolAddress !== ethers.ZeroAddress) {
          workingFee = fee
          console.log(`🏭 [POOL-3] Found pool with fee ${fee}: ${poolAddress}`)
          break
        }
      } catch (error) {
        console.log(`🏭 [POOL-4] Fee tier ${fee} failed: ${error.message}`)
      }
    }
    
    if (!poolAddress || poolAddress === ethers.ZeroAddress) {
      console.log(`🏭 [POOL-5] No pool found for any fee tier`)
      return null
    }
    
    console.log(`🏭 [POOL-6] Creating contract instance with fee ${workingFee}...`)
    const contract = new ethers.Contract(poolAddress, dex.abi, provider)
    
    // Update the dex fee to the working fee
    dex.fee = workingFee
    console.log(`🏭 [POOL-7] getV3PoolContract completed successfully with fee ${workingFee}`)
    
    return contract
  } catch (error) {
    console.error(`❌ getV3PoolContract error:`, error.message)
    console.error(`🏭 [POOL-ERROR] getV3PoolContract failed for ${dex.name}`)
    return null
  }
}

/**
 * Quick early liquidity check to filter out phantom opportunities
 * This is a lightweight check that runs BEFORE route profitability analysis
 * to avoid wasting time on pools with no real liquidity
 * 
 * @param {Object} pool - Pool object with contract
 * @param {Object} token0 - Token0 object with decimals
 * @param {number} minDepthETH - Minimum pool depth in ETH/token0 terms (default 0.01)
 * @returns {Promise<Object>} Quick liquidity check result
 */
async function quickLiquidityCheck(pool, token0, minDepthETH = 0.01) {
  try {
    // Handle different pool types (UnifiedPool object vs direct contract)
    const poolContract = pool?.contract || pool
    const dexName = pool?.dexName || 'Unknown'
    const adapterType = pool?.adapter?.type || pool?.dexType || ''
    
    // Check if this is a V2 pool (uses getReserves instead of liquidity)
    const isV2Pool = adapterType === 'uniswap-v2' || 
                     (poolContract && typeof poolContract.getReserves === 'function' && typeof poolContract.liquidity !== 'function')
    
    if (isV2Pool && poolContract && typeof poolContract.getReserves === 'function') {
      console.log(`⚡ [Early Liq] Checking ${dexName} V2 pool depth (min: ${minDepthETH} ${token0?.symbol || 'tokens'})...`)
      
      try {
        const [reserves, pairToken0Address] = await Promise.all([
          withTimeout(poolContract.getReserves(), 500, 'getReserves'),
          withTimeout(poolContract.token0(), 500, 'token0')
        ])
        
        const reserve0 = Big(reserves[0].toString())
        const reserve1 = Big(reserves[1].toString())
        
        // Determine which reserve corresponds to our token0
        const callerToken0IsPairToken0 = token0.address.toLowerCase() === pairToken0Address.toLowerCase()
        const token0Reserve = callerToken0IsPairToken0 ? reserve0 : reserve1
        
        // Convert to human-readable units
        const token0Decimals = Number(token0.decimals || 18)
        const estimatedDepth = parseFloat(token0Reserve.div(Big(10).pow(token0Decimals)).toFixed(6))
        
        if (estimatedDepth < minDepthETH) {
          console.log(`⚡ [Early Liq] ❌ ${dexName} REJECTED - depth ${estimatedDepth.toFixed(4)} < ${minDepthETH} ${token0?.symbol || 'tokens'}`)
          return {
            sufficient: false,
            reason: `Pool depth too shallow: ${estimatedDepth.toFixed(4)} < ${minDepthETH} ${token0.symbol || 'tokens'}`,
            estimatedDepth,
            minRequired: minDepthETH
          }
        }
        
        console.log(`⚡ [Early Liq] ✅ ${dexName} OK - depth ~${estimatedDepth.toFixed(4)} ${token0?.symbol || 'tokens'}`)
        return {
          sufficient: true,
          estimatedDepth,
          minRequired: minDepthETH
        }
      } catch (e) {
        console.log(`⚡ [Early Liq] ${dexName} V2 - Unable to read reserves: ${e.message}`)
        return { sufficient: true, skipped: true, reason: 'Unable to read V2 reserves' }
      }
    }
    
    // V3/Algebra pool check
    if (!poolContract || typeof poolContract.liquidity !== 'function') {
      console.log(`⚡ [Early Liq] Skipping ${dexName} - no valid pool contract`)
      return { sufficient: true, skipped: true, reason: 'No valid pool contract' }
    }
    
    console.log(`⚡ [Early Liq] Checking ${dexName} pool depth (min: ${minDepthETH} ${token0?.symbol || 'tokens'})...`)
    
    // Try slot0 first (Uniswap V3), fall back to globalState (Algebra)
    let sqrtPriceX96, liquidity
    try {
      const [slot0Result, liquidityResult] = await Promise.all([
        withTimeout(poolContract.slot0(), 500, 'slot0'),
        withTimeout(poolContract.liquidity(), 500, 'liquidity')
      ])
      sqrtPriceX96 = Big(slot0Result[0].toString())
      liquidity = Big(liquidityResult.toString())
    } catch (e) {
      // Try Algebra's globalState
      try {
        const [globalStateResult, liquidityResult] = await Promise.all([
          withTimeout(poolContract.globalState(), 500, 'globalState'),
          withTimeout(poolContract.liquidity(), 500, 'liquidity')
        ])
        sqrtPriceX96 = Big(globalStateResult[0].toString())
        liquidity = Big(liquidityResult.toString())
      } catch (e2) {
        // Can't check - allow to proceed (will fail at detailed check if needed)
        console.log(`⚡ [Early Liq] ${dexName} - Unable to read pool state, skipping check`)
        return { sufficient: true, skipped: true, reason: 'Unable to read pool state' }
      }
    }
    
    // Quick estimate of available depth
    const sqrtPrice = sqrtPriceX96.div(Big(2).pow(96))
    if (sqrtPrice.eq(0)) {
      return { sufficient: false, reason: 'Pool has zero price (uninitialized)', estimatedDepth: 0 }
    }
    
    const token0Decimals = Number(token0.decimals || 18)
    const estimatedToken0Available = liquidity.div(sqrtPrice).div(Big(10).pow(token0Decimals))
    const estimatedDepth = parseFloat(estimatedToken0Available.toFixed(6))
    
    if (estimatedDepth < minDepthETH) {
      console.log(`⚡ [Early Liq] ❌ ${dexName} REJECTED - depth ${estimatedDepth.toFixed(4)} < ${minDepthETH} ${token0?.symbol || 'tokens'}`)
      return {
        sufficient: false,
        reason: `Pool depth too shallow: ${estimatedDepth.toFixed(4)} < ${minDepthETH} ${token0.symbol || 'tokens'}`,
        estimatedDepth,
        minRequired: minDepthETH
      }
    }
    
    console.log(`⚡ [Early Liq] ✅ ${dexName} OK - depth ~${estimatedDepth.toFixed(4)} ${token0?.symbol || 'tokens'}`)
    return {
      sufficient: true,
      estimatedDepth,
      minRequired: minDepthETH
    }
  } catch (error) {
    // On error, allow to proceed (will fail at detailed check if needed)
    console.log(`⚡ [Early Liq] ⚠️ Check failed: ${error.message}`)
    return { sufficient: true, skipped: true, reason: `Check failed: ${error.message}` }
  }
}

/**
 * Check if pool has sufficient liquidity for a trade amount
 * Uses pool liquidity and current price to estimate available depth
 * 
 * For V3 pools, available liquidity depends on which token we're trading:
 * - L / sqrt(P) gives available token0 (pool's token0)
 * - L * sqrt(P) gives available token1 (pool's token1)
 * 
 * @param {ethers.Contract} pool - V3 pool contract
 * @param {BigInt} tradeAmount - Desired trade amount in token0 terms
 * @param {Object} token0 - Token0 object with decimals and address
 * @param {Object} token1 - Token1 object with decimals and address
 * @param {Object} pairConfig - Optional pair configuration with custom thresholds
 * @param {string|null} flashLoanAmount - Optional flash loan amount for dynamic threshold calculation
 * @returns {Promise<Object>} Liquidity check result
 */
async function checkPoolLiquidityForTrade(pool, tradeAmount, token0, token1, pairConfig = null, flashLoanAmount = null) {
  try {
    const [slot0, liquidity, poolToken0Address] = await Promise.all([
      withTimeout(pool.slot0(), 1000, 'slot0'),
      withTimeout(pool.liquidity(), 1000, 'liquidity'),
      withTimeout(pool.token0(), 1000, 'token0')
    ])
    
    const liquidityBig = Big(liquidity.toString())
    const sqrtPriceX96 = Big(slot0[0].toString())
    
    // Ensure decimals are Numbers (not BigInt)
    const token0Decimals = Number(token0.decimals)
    
    // Calculate threshold: dynamic (based on flash loan amount) or static (from config)
    let threshold
    let thresholdType = 'static'
    
    if (DYNAMIC_LIQUIDITY_ENABLED && flashLoanAmount) {
      // Dynamic: liquidity must be DYNAMIC_LIQUIDITY_MULTIPLIER times the flash loan amount
      const flashLoanBig = Big(flashLoanAmount)
      threshold = flashLoanBig.times(DYNAMIC_LIQUIDITY_MULTIPLIER)
      thresholdType = 'dynamic'
    } else {
      // Static: use pair-specific threshold or fall back to global
      threshold = Big(pairConfig?.liquidityThreshold || LIQUIDITY_THRESHOLD)
    }
    
    if (liquidityBig.lt(threshold)) {
      return {
        sufficient: false,
        reason: `Below minimum liquidity threshold (${thresholdType}: ${DYNAMIC_LIQUIDITY_MULTIPLIER}x)`,
        liquidity: liquidity.toString(),
        liquidityFormatted: liquidityBig.toFixed(2),
        threshold: threshold.toFixed(2),
        thresholdType: thresholdType,
        multiplier: DYNAMIC_LIQUIDITY_MULTIPLIER
      }
    }
    
    // Calculate sqrt(P) from sqrtPriceX96
    const sqrtPrice = sqrtPriceX96.div(Big(2).pow(96))
    
    if (sqrtPrice.eq(0)) {
      return {
        sufficient: false,
        reason: 'Pool has zero price (uninitialized)',
        liquidity: liquidity.toString(),
        estimatedAvailable: '0',
        utilizationPercent: '0'
      }
    }
    
    // Determine if caller's token0 matches pool's token0
    const callerToken0IsPoolToken0 = token0.address.toLowerCase() === poolToken0Address.toLowerCase()
    
    // Calculate available liquidity based on which token we're trading
    // L / sqrt(P) = available pool token0
    // L * sqrt(P) = available pool token1
    let estimatedAvailable
    if (callerToken0IsPoolToken0) {
      // Caller's token0 is pool's token0: use L / sqrt(P)
      estimatedAvailable = liquidityBig.div(sqrtPrice)
    } else {
      // Caller's token0 is pool's token1: use L * sqrt(P)
      estimatedAvailable = liquidityBig.times(sqrtPrice)
    }
    
    // Convert to human-readable units using caller's token0 decimals
    const adjustedAvailable = estimatedAvailable.div(Big(10).pow(token0Decimals))
    const tradeAmountBig = Big(tradeAmount.toString()).div(Big(10).pow(token0Decimals))
    
    // Check if trade amount exceeds max utilization (use pair-specific or default)
    const utilizationPercent = tradeAmountBig.div(adjustedAvailable).times(100)
    const maxUtilization = pairConfig?.maxPoolUtilization || 30 // Default: max 30% of pool depth
    
    if (utilizationPercent.gt(maxUtilization)) {
      return {
        sufficient: false,
        reason: `Trade would use ${utilizationPercent.toFixed(1)}% of pool depth (max ${maxUtilization}%)`,
        liquidity: liquidity.toString(),
        estimatedAvailable: adjustedAvailable.toFixed(4),
        tradeAmount: tradeAmountBig.toFixed(4),
        utilizationPercent: utilizationPercent.toFixed(1),
        maxUtilization: maxUtilization
      }
    }
    
    return {
      sufficient: true,
      liquidity: liquidity.toString(),
      estimatedAvailable: adjustedAvailable.toFixed(4),
      tradeAmount: tradeAmountBig.toFixed(4),
      utilizationPercent: utilizationPercent.toFixed(1),
      maxUtilization: maxUtilization
    }
    
  } catch (error) {
    // If we can't check, assume it's okay (fail later at quoter if needed)
    console.warn(`⚠️  Pool liquidity check failed: ${error.message}`)
    console.warn(`   Stack: ${error.stack}`)
    return {
      sufficient: true,
      reason: 'Unable to verify - will attempt quoter validation',
      error: error.message
    }
  }
}

module.exports = {
  calculateV3Price,
  getV3PoolContract,
  checkPoolLiquidityForTrade,
  quickLiquidityCheck,
  isLowLiquidity,
  getLowLiquidityConfig,
  // Fee tier config (single source of truth)
  DEFAULT_FEE_TIERS,
  // Quiet mode exports
  trackPoolFailure,
  resetPoolFailure,
  getQuietModeStats,
  // Adaptive liquidity exports
  trackPairLiquidityError,
  recordPairSuccess,
  getAdaptiveMultiplier,
  getAdaptiveLiquidityStats,
  resetAdaptiveTracking
}
