const ethers = require('ethers')
const config = require('../config.json')
const { checkPoolLiquidityForTrade } = require('./v3Helper')
const LoggerService = require('../services/LoggerService')

// Create logger for FlashLoanExecutor
const logger = new LoggerService({
  prefix: '[FlashLoan]',
  level: process.env.LOG_LEVEL || 'INFO',
  minimalMode: process.env.QUIET_MODE === 'true',
  logToAnalytics: process.env.LOG_TO_ANALYTICS === 'true'
})

// Analytics integration (lazy loaded)
let analyticsIntegration = null
const getAnalytics = () => {
  if (!analyticsIntegration) {
    try {
      analyticsIntegration = require('../services/AnalyticsIntegration')
    } catch (e) {
      // Analytics not available
    }
  }
  return analyticsIntegration
}

// Known panic codes for Solidity
const PANIC_CODES = {
  0x00: 'Generic compiler panic',
  0x01: 'Assert failed',
  0x11: 'Arithmetic overflow/underflow',
  0x12: 'Division by zero',
  0x21: 'Invalid enum value',
  0x22: 'Storage encoding error',
  0x31: 'Empty array pop',
  0x32: 'Array out of bounds',
  0x41: 'Memory allocation overflow',
  0x51: 'Zero internal function call'
}

/**
 * RouterType enum values - must match contract's RouterType enum
 */
const RouterType = {
  UNISWAP_V3: 0,
  UNISWAP_V2: 1,
  LIQUIDITY_BOOK: 2,
  UNISWAP_V4: 3,
  CURVE: 4,
  BALANCER: 5
}

/**
 * Map adapter types to RouterType enum values
 */
const ADAPTER_TO_ROUTER_TYPE = {
  'uniswap-v3': RouterType.UNISWAP_V3,
  'algebra': RouterType.UNISWAP_V3,  // Algebra uses same V3 interface
  'uniswap-v2': RouterType.UNISWAP_V2,
  'liquidity-book': RouterType.LIQUIDITY_BOOK
}

/**
 * FlashLoanExecutor - Handles flash loan based arbitrage execution for multi-DEX
 * Supports V2, V3, and Liquidity Book routers via the multi-router Arbitrage contract
 */
class FlashLoanExecutor {
  /**
   * @param {Object} arbitrageContract - Arbitrage contract instance
   * @param {number} gasLimit - Gas limit for transactions
   * @param {Object} [options] - Additional options
   * @param {string} [options.pairName] - Trading pair name for logging
   */
  constructor(arbitrageContract, gasLimit, options = {}) {
    this.arbitrageContract = arbitrageContract
    this.gasLimit = gasLimit
    this.pairName = options.pairName || 'Unknown'
  }

  /**
   * Decode revert error data into human-readable format
   * @param {Error} error - The error object from ethers
   * @returns {Object} Decoded error information
   */
  _decodeRevertError(error) {
    const errorInfo = {
      message: error.message,
      reason: error.reason || null,
      code: error.code || null,
      data: error.data || null,
      decodedError: null,
      revertString: null,
      panicCode: null,
      failedAt: null
    }

    // Try to decode custom contract errors
    if (error.data && this.arbitrageContract?.interface) {
      try {
        const decodedError = this.arbitrageContract.interface.parseError(error.data)
        if (decodedError) {
          errorInfo.decodedError = {
            name: decodedError.name,
            args: decodedError.args.map(arg => arg.toString())
          }
        }
      } catch (decodeErr) {
        // Not a custom error or couldn't decode
      }
    }

    // Try to decode standard Error(string) revert
    if (error.data && error.data.startsWith('0x08c379a0')) {
      try {
        const reason = ethers.AbiCoder.defaultAbiCoder().decode(
          ['string'],
          '0x' + error.data.slice(10)
        )[0]
        errorInfo.revertString = reason
      } catch (e) {}
    }

    // Try to decode Panic(uint256)
    if (error.data && error.data.startsWith('0x4e487b71')) {
      try {
        const panicCode = ethers.AbiCoder.defaultAbiCoder().decode(
          ['uint256'],
          '0x' + error.data.slice(10)
        )[0]
        errorInfo.panicCode = {
          code: `0x${Number(panicCode).toString(16)}`,
          meaning: PANIC_CODES[Number(panicCode)] || 'Unknown panic'
        }
      } catch (e) {}
    }

    // Check for nested error info (common in ethers v6)
    if (error.info?.error) {
      errorInfo.innerError = error.info.error.message || String(error.info.error)
    }

    // Extract transaction details if available
    if (error.transaction) {
      errorInfo.transaction = {
        to: error.transaction.to,
        data: error.transaction.data?.slice(0, 66) + '...'
      }
    }

    return errorInfo
  }

  /**
   * Log detailed revert error information
   * @param {Object} errorInfo - Decoded error information
   * @param {string} context - Context string for the error
   */
  _logRevertDetails(errorInfo, context = 'Execution') {
    // Build a compact error summary for the main log
    const reason = errorInfo.revertString || errorInfo.panicCode?.meaning || errorInfo.reason || 'Unknown'
    logger.error(`${context} REVERTED: ${reason}`)
    
    // Detailed info goes to analytics/detail log (hidden in quiet mode)
    if (errorInfo.revertString) {
      logger.detail(`Revert Reason: "${errorInfo.revertString}"`)
    }
    
    if (errorInfo.panicCode) {
      logger.detail(`Panic Code: ${errorInfo.panicCode.code} - ${errorInfo.panicCode.meaning}`)
    }
    
    if (errorInfo.decodedError) {
      logger.detail(`Custom Error: ${errorInfo.decodedError.name} Args: ${JSON.stringify(errorInfo.decodedError.args)}`)
    }
    
    if (errorInfo.code) {
      logger.detail(`Error Code: ${errorInfo.code}`)
    }
    
    if (errorInfo.data) {
      logger.detail(`Raw Data: ${errorInfo.data.slice(0, 66)}${errorInfo.data.length > 66 ? '...' : ''}`)
    }
    
    // Provide likely cause as a detail
    let cause = 'Unknown cause'
    if (errorInfo.revertString?.includes('STF') || errorInfo.message?.includes('STF')) {
      cause = 'STF - Token transfer issue'
    } else if (errorInfo.revertString?.includes('TF') || errorInfo.message?.includes('TF')) {
      cause = 'TF - Insufficient output, slippage exceeded'
    } else if (errorInfo.panicCode?.code === '0x11') {
      cause = 'Arithmetic overflow - output below minimum'
    } else if (errorInfo.revertString?.includes('Too little received')) {
      cause = 'Price impact too high'
    } else {
      cause = 'Flash loan repayment failed or price moved'
    }
    logger.detail(`Likely cause: ${cause}`)
  }

  /**
   * Get RouterType enum value for a DEX
   * @param {Object} dex - DEX config with adapter or adapterType
   * @returns {number} RouterType enum value
   */
  _getRouterType(dex) {
    // Get adapter type from adapter instance or config
    const adapterType = dex.adapter?.type || dex.adapterType || 'uniswap-v3'
    const routerType = ADAPTER_TO_ROUTER_TYPE[adapterType]
    
    if (routerType === undefined) {
      logger.warn(`Unknown adapter type: ${adapterType}, defaulting to UNISWAP_V3`)
      return RouterType.UNISWAP_V3
    }
    
    return routerType
  }

  /**
   * Get bin step for a DEX (only relevant for Liquidity Book)
   * @param {Object} dex - DEX config
   * @returns {number} Bin step (0 for non-LB DEXes)
   */
  _getBinStep(dex) {
    const routerType = this._getRouterType(dex)
    
    if (routerType === RouterType.LIQUIDITY_BOOK) {
      // Get bin step from pool metadata, dex config, or default
      return dex.pool?._binStep || dex.binStep || 15
    }
    
    return 0 // Non-LB DEXes don't use bin steps
  }

  /**
   * Optimize fee tiers for each leg based on actual quoter output for the given trade size.
   *
   * The opportunity detector selects fee tiers by best theoretical net spread (spread - fees),
   * but ignores price impact. A deeper pool at a higher fee tier can give better actual output
   * than a thin pool at a lower fee tier. This method tests alternatives and picks the best.
   *
   * Mutates exchangePath in place if a better fee tier is found.
   *
   * @param {Array} exchangePath - [sellDex, buyDex] exchange path
   * @param {Object} token0 - Base token (flash loan token)
   * @param {Object} token1 - Quote token
   * @param {BigInt} amount - Flash loan amount (trade size for leg 1)
   * @param {Object} pairConfig - Pair configuration with preferredFeeTiers
   * @returns {Promise<Object>} { optimized: boolean, changes: string[], amountOut1: BigInt|null }
   */
  async _optimizeFeeTiers(exchangePath, token0, token1, amount, pairConfig = null) {
    const changes = []
    let bestAmountOut1 = null

    try {
      // ── Leg 1: token0 → token1 on exchangePath[0] (sell DEX) ──
      const leg1 = exchangePath[0]
      const adapter1 = leg1.adapter
      const currentFee1 = leg1.fee || 3000

      if (adapter1 && typeof adapter1.getAllPools === 'function' && typeof adapter1.getQuote === 'function') {
        try {
          const allPools1 = await adapter1.getAllPools(token0, token1, pairConfig)

          if (allPools1.length > 1) {
            logger.detail(`[FeeTierOpt] Leg 1 (${leg1.name}): Testing ${allPools1.length} fee tiers for ${ethers.formatUnits(amount, token0.decimals)} ${token0.symbol}...`)

            let bestFee1 = currentFee1
            let bestPool1 = leg1.pool

            for (const { pool, fee } of allPools1) {
              try {
                const quote = await adapter1.getQuote(token0, token1, amount, { fee })
                const outFormatted = parseFloat(ethers.formatUnits(quote.amountOut, token1.decimals))
                logger.detail(`[FeeTierOpt]   ${fee / 10000}%: ${outFormatted.toFixed(6)} ${token1.symbol}`)

                if (bestAmountOut1 === null || quote.amountOut > bestAmountOut1) {
                  bestAmountOut1 = quote.amountOut
                  bestFee1 = fee
                  bestPool1 = pool
                }
              } catch (e) {
                logger.detail(`[FeeTierOpt]   ${fee / 10000}%: quote failed (${e.message})`)
              }
            }

            if (bestFee1 !== currentFee1) {
              logger.info(`[FeeTierOpt] ⚡ Leg 1: Switching ${leg1.name} from ${currentFee1 / 10000}% → ${bestFee1 / 10000}% (better output)`)
              leg1.fee = bestFee1
              leg1.pool = bestPool1
              changes.push(`Leg 1: ${leg1.name} ${currentFee1 / 10000}% → ${bestFee1 / 10000}%`)
            }
          }
        } catch (e) {
          logger.detail(`[FeeTierOpt] Leg 1 pool discovery failed: ${e.message}`)
        }
      }

      // If we didn't get amountOut1 from multi-tier testing, quote with current fee
      if (bestAmountOut1 === null) {
        try {
          if (adapter1 && typeof adapter1.getQuote === 'function') {
            const quote = await adapter1.getQuote(token0, token1, amount, { fee: currentFee1 })
            bestAmountOut1 = quote.amountOut
          }
        } catch (e) {
          logger.detail(`[FeeTierOpt] Leg 1 fallback quote failed: ${e.message}`)
          return { optimized: false, changes, amountOut1: null }
        }
      }

      if (!bestAmountOut1) {
        return { optimized: false, changes, amountOut1: null }
      }

      // ── Leg 2: token1 → token0 on exchangePath[1] (buy DEX) ──
      const leg2 = exchangePath[1]
      const adapter2 = leg2.adapter
      const currentFee2 = leg2.fee || 3000

      if (adapter2 && typeof adapter2.getAllPools === 'function' && typeof adapter2.getQuote === 'function') {
        try {
          const allPools2 = await adapter2.getAllPools(token0, token1, pairConfig)

          if (allPools2.length > 1) {
            const intermediateFormatted = parseFloat(ethers.formatUnits(bestAmountOut1, token1.decimals))
            logger.detail(`[FeeTierOpt] Leg 2 (${leg2.name}): Testing ${allPools2.length} fee tiers for ${intermediateFormatted.toFixed(4)} ${token1.symbol}...`)

            let bestOutput2 = null
            let bestFee2 = currentFee2
            let bestPool2 = leg2.pool

            for (const { pool, fee } of allPools2) {
              try {
                const quote = await adapter2.getQuote(token1, token0, bestAmountOut1, { fee })
                const outFormatted = parseFloat(ethers.formatUnits(quote.amountOut, token0.decimals))
                logger.detail(`[FeeTierOpt]   ${fee / 10000}%: ${outFormatted.toFixed(6)} ${token0.symbol}`)

                if (bestOutput2 === null || quote.amountOut > bestOutput2) {
                  bestOutput2 = quote.amountOut
                  bestFee2 = fee
                  bestPool2 = pool
                }
              } catch (e) {
                logger.detail(`[FeeTierOpt]   ${fee / 10000}%: quote failed (${e.message})`)
              }
            }

            if (bestFee2 !== currentFee2) {
              logger.info(`[FeeTierOpt] ⚡ Leg 2: Switching ${leg2.name} from ${currentFee2 / 10000}% → ${bestFee2 / 10000}% (better output)`)
              leg2.fee = bestFee2
              leg2.pool = bestPool2
              changes.push(`Leg 2: ${leg2.name} ${currentFee2 / 10000}% → ${bestFee2 / 10000}%`)
            }
          }
        } catch (e) {
          logger.detail(`[FeeTierOpt] Leg 2 pool discovery failed: ${e.message}`)
        }
      }

      if (changes.length > 0) {
        logger.info(`[FeeTierOpt] ✅ Optimized ${changes.length} leg(s): ${changes.join(', ')}`)
      } else {
        logger.detail(`[FeeTierOpt] Current fee tiers are optimal for this trade size`)
      }

      return { optimized: changes.length > 0, changes, amountOut1: bestAmountOut1 }
    } catch (e) {
      logger.detail(`[FeeTierOpt] Optimization failed: ${e.message}`)
      return { optimized: false, changes, amountOut1: null }
    }
  }

  /**
   * Execute flash loan arbitrage
   * @param {Object} params - Execution parameters
   * @param {Array} params.exchangePath - Array of DEX configs [buyDex, sellDex]
   * @param {Object} params.token0 - Input/output token (e.g., WETH)
   * @param {Object} params.token1 - Intermediate token (e.g., ARB)
   * @param {BigInt} params.amount - Flash loan amount
   * @param {Object} params.account - Wallet signer
   * @param {Object} params.pairConfig - Optional pair configuration
   * @returns {Promise<Object>} Execution result
   */
  async executeFlashLoanArbitrage({ exchangePath, token0, token1, amount, account, pairConfig = null }) {
    // Essential execution log (always shown)
    logger.execution(`FLASH LOAN: ${ethers.formatUnits(amount, token0.decimals)} ${token0.symbol} via ${exchangePath[0].name} → ${exchangePath[1].name}`)

    try {
      // ═══════════════════════════════════════════════════════════════════════
      // FEE TIER OPTIMIZATION — Test alternative fee tiers for each leg
      // Picks the fee tier that gives the best actual output (via quoter)
      // for the given trade size, accounting for price impact on thin pools.
      // ═══════════════════════════════════════════════════════════════════════
      await this._optimizeFeeTiers(exchangePath, token0, token1, amount, pairConfig)

      // Build parameters for the multi-router Arbitrage contract
      const routerPath = [
        await exchangePath[0].router.getAddress(),
        await exchangePath[1].router.getAddress()
      ]

      // Get router types for each DEX
      const routerTypes = [
        this._getRouterType(exchangePath[0]),
        this._getRouterType(exchangePath[1])
      ]

      const tokenPath = [token0.address, token1.address]
      
      // Fees array (for V3/Algebra) or fixed fees (for V2)
      const fees = [
        exchangePath[0].fee || 3000,
        exchangePath[1].fee || 3000
      ]
      
      // Bin steps array (for Liquidity Book, 0 for others)
      const binSteps = [
        this._getBinStep(exchangePath[0]),
        this._getBinStep(exchangePath[1])
      ]
      
      // CRITICAL FIX: Force slippageBps to 0
      // The contract subtracts slippage from the repayment amount (amountToRepay * (1 - slippage)).
      // This allows the final swap to return LESS than the loan amount, leading to insolvency.
      // By sending 0, we force the swap to return AT LEAST amountToRepay.
      const slippageBps = 0

      // Detailed parameters (hidden in quiet mode)
      logger.detail(`Router 1: ${routerPath[0]} (Type: ${routerTypes[0]}, Fee: ${fees[0] / 10000}%, BinStep: ${binSteps[0]})`)
      logger.detail(`Router 2: ${routerPath[1]} (Type: ${routerTypes[1]}, Fee: ${fees[1] / 10000}%, BinStep: ${binSteps[1]})`)
      logger.detail(`Token Path: ${token0.symbol} → ${token1.symbol} → ${token0.symbol}`)
      logger.detail(`Slippage: ${(slippageBps / 100).toFixed(2)}%`)

      // ═══════════════════════════════════════════════════════════════════════
      // QUOTER PRE-VALIDATION — Simulate swaps before callStatic
      // Catches price impact, insufficient output, and unprofitable trades
      // with clear diagnostics instead of a bare require(false)
      // ═══════════════════════════════════════════════════════════════════════
      logger.detail(`Running quoter pre-validation...`)
      try {
        const adapter1 = exchangePath[0].adapter
        const adapter2 = exchangePath[1].adapter
        const fee1 = fees[0]
        const fee2 = fees[1]

        // Quote leg 1: token0 → token1 (sell on first DEX)
        let amountOut1
        if (adapter1 && typeof adapter1.getQuote === 'function') {
          const quote1 = await adapter1.getQuote(token0, token1, amount, { fee: fee1 })
          amountOut1 = quote1.amountOut
        } else {
          const quoter1 = exchangePath[0].quoter
          const quote1Result = await quoter1.quoteExactInputSingle.staticCall(
            token0.address, token1.address, fee1, amount, 0
          )
          amountOut1 = quote1Result[0] || quote1Result
        }

        const amountFormatted = parseFloat(ethers.formatUnits(amount, token0.decimals))
        const amountOut1Formatted = parseFloat(ethers.formatUnits(amountOut1, token1.decimals))
        logger.detail(`Quote leg 1: ${amountFormatted} ${token0.symbol} → ${amountOut1Formatted.toFixed(4)} ${token1.symbol} (${exchangePath[0].name})`)

        // Quote leg 2: token1 → token0 (buy back on second DEX)
        let finalAmount
        if (adapter2 && typeof adapter2.getQuote === 'function') {
          const quote2 = await adapter2.getQuote(token1, token0, amountOut1, { fee: fee2 })
          finalAmount = quote2.amountOut
        } else {
          const quoter2 = exchangePath[1].quoter
          const quote2Result = await quoter2.quoteExactInputSingle.staticCall(
            token1.address, token0.address, fee2, amountOut1, 0
          )
          finalAmount = quote2Result[0] || quote2Result
        }

        const finalFormatted = parseFloat(ethers.formatUnits(finalAmount, token0.decimals))
        logger.detail(`Quote leg 2: ${amountOut1Formatted.toFixed(4)} ${token1.symbol} → ${finalFormatted.toFixed(6)} ${token0.symbol} (${exchangePath[1].name})`)

        // Check if trade returns enough to repay flash loan
        const flashLoanFee = config.PROJECT_SETTINGS?.BALANCER_FLASH_LOAN_FEE || 0.0
        const feeAmount = (amount * BigInt(Math.floor(flashLoanFee * 100))) / 10000n
        const estimatedProfit = finalAmount - amount - feeAmount
        const profitFormatted = ethers.formatUnits(estimatedProfit, token0.decimals)

        if (estimatedProfit <= 0n) {
          logger.warn(`Quoter: UNPROFITABLE — output ${finalFormatted.toFixed(6)} < input ${amountFormatted} ${token0.symbol} (loss: ${profitFormatted})`)

          const analytics = getAnalytics()
          if (analytics) {
            analytics.logFailedExecution({
              pair: this.pairName, mode: 'LIVE',
              buyDex: exchangePath[1].name, sellDex: exchangePath[0].name,
              buyFeeBps: exchangePath[1].fee, sellFeeBps: exchangePath[0].fee,
              flashLoanAmount: ethers.formatUnits(amount, token0.decimals),
              flashLoanToken: token0.symbol
            }, 'QUOTER_UNPROFITABLE', new Error(`Estimated loss: ${profitFormatted} ${token0.symbol}`))
          }

          return {
            success: false,
            failedStage: 'quoter',
            error: `Quoter: trade unprofitable (${profitFormatted} ${token0.symbol})`,
            reason: `Output ${finalFormatted.toFixed(6)} < input ${amountFormatted} ${token0.symbol} after fees`,
            quoterResult: { amountIn: amount.toString(), amountOut1: amountOut1.toString(), finalAmount: finalAmount.toString() }
          }
        }

        // Check gas profitability
        const gasPriceData = await account.provider.getFeeData()
        const gasPriceWei = gasPriceData.gasPrice || gasPriceData.maxFeePerGas
        const estimatedGasCost = BigInt(this.gasLimit) * gasPriceWei
        const gasCostBuffer = (estimatedGasCost * 12n) / 10n // 20% safety buffer

        if (estimatedProfit <= gasCostBuffer) {
          logger.warn(`Quoter: profit ${profitFormatted} ${token0.symbol} <= gas ${ethers.formatEther(gasCostBuffer)} ETH — skipping`)

          return {
            success: false,
            failedStage: 'gas_profitability',
            error: `Profit below gas cost: ${profitFormatted} ${token0.symbol} <= ${ethers.formatEther(gasCostBuffer)} ETH gas`,
            reason: `Net unprofitable after gas costs`,
            quoterResult: { amountIn: amount.toString(), amountOut1: amountOut1.toString(), finalAmount: finalAmount.toString() },
            estimatedProfit: profitFormatted,
            estimatedGasCost: ethers.formatEther(estimatedGasCost)
          }
        }

        const profitPercent = (Number(estimatedProfit) * 100 / Number(amount)).toFixed(3)
        logger.info(`Quoter OK: +${profitFormatted} ${token0.symbol} (${profitPercent}%) > gas ${ethers.formatEther(estimatedGasCost)} ETH`)

      } catch (quoterError) {
        // Quoter failure = trade would likely fail on-chain too
        logger.warn(`Quoter pre-validation failed: ${quoterError.message}`)

        const analytics = getAnalytics()
        if (analytics) {
          analytics.logFailedExecution({
            pair: this.pairName, mode: 'LIVE',
            buyDex: exchangePath[1].name, sellDex: exchangePath[0].name,
            buyFeeBps: exchangePath[1].fee, sellFeeBps: exchangePath[0].fee,
            flashLoanAmount: ethers.formatUnits(amount, token0.decimals),
            flashLoanToken: token0.symbol
          }, 'QUOTER_FAILED', quoterError)
        }

        return {
          success: false,
          failedStage: 'quoter',
          error: `Quoter simulation failed: ${quoterError.message}`,
          reason: quoterError.message
        }
      }

      // Pre-validate with callStatic before sending real transaction
      // This catches edge cases the quoter might miss (contract-level checks)
      logger.detail(`Pre-validating with callStatic...`)
      try {
        await this.arbitrageContract.connect(account).executeTrade.staticCall(
          routerPath,
          routerTypes,
          tokenPath,
          fees,
          binSteps,
          amount,
          slippageBps
        )
        logger.detail(`callStatic passed - proceeding with execution`)
      } catch (staticError) {
        const errorInfo = this._decodeRevertError(staticError)
        this._logRevertDetails(errorInfo, 'Pre-validation (callStatic)')

        const analytics = getAnalytics()
        if (analytics) {
          analytics.logFailedExecution({
            pair: this.pairName,
            mode: 'LIVE',
            buyDex: exchangePath[1].name,
            sellDex: exchangePath[0].name,
            buyFeeBps: exchangePath[1].fee,
            sellFeeBps: exchangePath[0].fee,
            flashLoanAmount: ethers.formatUnits(amount, token0.decimals),
            flashLoanToken: token0.symbol
          }, 'CALLSTATIC_PRECHECK', staticError)
        }

        return {
          success: false,
          failedStage: 'callstatic',
          error: `Pre-validation failed: ${errorInfo.revertString || staticError.reason || staticError.message}`,
          reason: errorInfo.revertString || staticError.reason || 'callStatic reverted (quoter passed but on-chain simulation failed — likely price moved between checks)'
        }
      }

      // Execute the flash loan arbitrage with new multi-router interface
      logger.detail(`Calling Arbitrage.executeTrade()...`)
      const tx = await this.arbitrageContract.connect(account).executeTrade(
        routerPath,
        routerTypes,
        tokenPath,
        fees,
        binSteps,
        amount,
        slippageBps,
        {
          gasLimit: this.gasLimit
        }
      )

      logger.execution(`TX sent: ${tx.hash}`)

      const receipt = await tx.wait()

      // Success is always shown
      logger.success(`TX confirmed! Block: ${receipt.blockNumber}, Gas: ${receipt.gasUsed.toString()}`)

      // Log successful execution to analytics
      const analytics = getAnalytics()
      if (analytics) {
        analytics.logExecution({
          pair: this.pairName,
          mode: 'LIVE',
          buyDex: exchangePath[1].name,
          sellDex: exchangePath[0].name,
          buyFeeBps: exchangePath[1].fee,
          sellFeeBps: exchangePath[0].fee,
          flashLoanAmount: ethers.formatUnits(amount, token0.decimals),
          flashLoanToken: token0.symbol,
          success: true,
          gasEstimate: Number(receipt.gasUsed),
          gasCostEth: ethers.formatEther(receipt.gasUsed * (receipt.gasPrice || 0n)),
          txHash: tx.hash
        })
      }

      return {
        success: true,
        txHash: tx.hash,
        receipt: receipt,
        gasUsed: receipt.gasUsed
      }

    } catch (error) {
      // ═══════════════════════════════════════════════════════════════════════
      // FIX: ethers v6 CALL_EXCEPTION handling
      // When tx.wait() finds receipt.status === 0, ethers v6 throws a special
      // error with { code: 'CALL_EXCEPTION', receipt, transaction } properties.
      // The error.message is the full assertion string, but error itself may be
      // an object that serializes to [object Object] in analytics/funnel tracker.
      // Extract all useful fields explicitly.
      // ═══════════════════════════════════════════════════════════════════════
      const errorMessage = typeof error?.message === 'string' ? error.message : String(error)
      const errorCode = error?.code || null
      const errorReason = error?.reason || null
      const errorData = error?.data || null
      const receipt = error?.receipt || null

      logger.error(`Flash Loan Execution Failed: ${errorMessage.slice(0, 200)}`)
      
      // Detect Out of Gas
      if (receipt && receipt.gasUsed) {
        const used = BigInt(receipt.gasUsed)
        const limit = BigInt(this.gasLimit)
        if (used * 100n / limit > 95n) {
          logger.warn(`⚠️  Possible OUT OF GAS: Used ${used} of ${limit} limit (${used * 100n / limit}%)`)
        }
      }

      if (errorReason) logger.detail(`Reason: ${errorReason}`)
      if (errorData) logger.detail(`Data: ${errorData}`)
      if (errorCode) logger.detail(`Code: ${errorCode}`)
      if (receipt) {
        logger.detail(`Receipt: status=${receipt.status}, gasUsed=${receipt.gasUsed}, block=${receipt.blockNumber}, hash=${receipt.hash}`)
      }
      
      // Log critical transaction params for debugging
      logger.detail(`DEBUG Params: Path=[${exchangePath.map(e => e.name).join('->')}], Amount=${amount.toString()}, Token=${token0.symbol}`)

      // Build a clean error object for analytics (avoids [object Object] serialization)
      const cleanError = {
        message: errorMessage.slice(0, 500),
        code: errorCode,
        reason: errorReason,
        data: errorData
      }

      // Log failed execution to analytics
      const analytics = getAnalytics()
      if (analytics) {
        analytics.logFailedExecution({
          pair: this.pairName,
          mode: 'LIVE',
          buyDex: exchangePath[1].name,
          sellDex: exchangePath[0].name,
          buyFeeBps: exchangePath[1].fee,
          sellFeeBps: exchangePath[0].fee,
          flashLoanAmount: ethers.formatUnits(amount, token0.decimals),
          flashLoanToken: token0.symbol
        }, 'EXECUTION', cleanError)
      }

      return {
        success: false,
        error: errorMessage.slice(0, 500),
        reason: errorReason || (errorCode === 'CALL_EXCEPTION' ? 'Transaction reverted on-chain (price moved between callStatic and mining)' : null),
        code: errorCode,
        receipt: receipt ? {
          status: receipt.status,
          gasUsed: receipt.gasUsed?.toString(),
          gasPrice: receipt.gasPrice?.toString(),
          blockNumber: receipt.blockNumber,
          hash: receipt.hash
        } : null
      }
    }
  }

  /**
   * Validate flash loan execution using callStatic (for shadow mode)
   * @param {Object} params - Validation parameters
   * @param {Object} params.pairConfig - Optional pair configuration
   * @returns {Promise<Object>} Validation result with profit estimation
   */
  async validateFlashLoanArbitrage({ exchangePath, token0, token1, amount, account, pairConfig = null }) {
    // Shadow validation log (shown in minimal mode as it's an execution attempt)
    logger.execution(`SHADOW: Validating ${ethers.formatUnits(amount, token0.decimals)} ${token0.symbol} via ${exchangePath[0].name} → ${exchangePath[1].name}`)

    try {
      // ═══════════════════════════════════════════════════════════════════════
      // FEE TIER OPTIMIZATION — Test alternative fee tiers for each leg
      // Picks the fee tier that gives the best actual output (via quoter)
      // for the given trade size, accounting for price impact on thin pools.
      // ═══════════════════════════════════════════════════════════════════════
      await this._optimizeFeeTiers(exchangePath, token0, token1, amount, pairConfig)

      const routerPath = [
        await exchangePath[0].router.getAddress(),
        await exchangePath[1].router.getAddress()
      ]

      // Get router types for each DEX
      const routerTypes = [
        this._getRouterType(exchangePath[0]),
        this._getRouterType(exchangePath[1])
      ]

      const tokenPath = [token0.address, token1.address]
      
      // Fees array
      const fees = [
        exchangePath[0].fee || 3000,
        exchangePath[1].fee || 3000
      ]

      const fee1 = fees[0]
      const fee2 = fees[1]
      
      // Bin steps array
      const binSteps = [
        this._getBinStep(exchangePath[0]),
        this._getBinStep(exchangePath[1])
      ]
      
      const slippageBps = this._calculateSlippageBps(pairConfig)
      
      // Get slippage settings (use pair-specific or global)
      const slippageTolerance = pairConfig?.slippageTolerance || config.PROJECT_SETTINGS?.SLIPPAGE_TOLERANCE || 0.5
      const minProfitAfterSlippage = pairConfig?.minProfitAfterSlippage || config.PROJECT_SETTINGS?.MIN_PROFIT_AFTER_SLIPPAGE || 0.1

      // Detailed validation parameters (hidden in quiet mode)
      logger.detail(`Router 1: ${routerPath[0]} (Type: ${routerTypes[0]}, Fee: ${fees[0] / 10000}%, BinStep: ${binSteps[0]})`)
      logger.detail(`Router 2: ${routerPath[1]} (Type: ${routerTypes[1]}, Fee: ${fees[1] / 10000}%, BinStep: ${binSteps[1]})`)
      logger.detail(`Slippage Tolerance: ${slippageTolerance}%`)

      // Estimate gas first
      const gasEstimate = await this.estimateGas({ exchangePath, token0, token1, amount, account, pairConfig })
      const gasPriceData = await account.provider.getFeeData()
      const gasPriceWei = gasPriceData.gasPrice || gasPriceData.maxFeePerGas
      const estimatedGasCost = gasEstimate * gasPriceWei

      logger.detail(`Gas Estimate: ${gasEstimate.toString()}, Cost: ${ethers.formatEther(estimatedGasCost)} ETH`)
      
      // Gas price ceiling check - reject if gas is too expensive
      const maxGasPriceGwei = config.PROJECT_SETTINGS.MAX_GAS_PRICE_GWEI || 1.0
      const gasPriceGwei = Number(gasPriceWei) / 1e9
      if (gasPriceGwei > maxGasPriceGwei) {
        logger.warn(`⛽ Gas price too high: ${gasPriceGwei.toFixed(4)} gwei > ${maxGasPriceGwei} gwei max`)
        return {
          success: false,
          reason: `Gas price too high: ${gasPriceGwei.toFixed(4)} gwei > ${maxGasPriceGwei} gwei max`,
          stage: 'GAS_PRICE',
          gasPriceGwei,
          maxGasPriceGwei
        }
      }
      logger.detail(`⛽ Gas price OK: ${gasPriceGwei.toFixed(4)} gwei <= ${maxGasPriceGwei} gwei max`)

      // Initialize stage tracking early so all return paths include it
      const stagesPassed = { flashLoan: true, liquidity: false, quoter: false }

      // Cache quote step 1 so we can reuse it for both liquidity pre-check and full profitability calc
      let cachedAmountOut1 = null

      // PRE-CHECK: Validate pool liquidity BEFORE expensive quoter calls
      logger.detail(`Pre-validation: Checking pool liquidity...`)
      
      // Check liquidity on both pools if pool contracts are available
      const pool1 = exchangePath[0].pool
      const pool2 = exchangePath[1].pool
      const adapter1 = exchangePath[0].adapter
      const adapter2 = exchangePath[1].adapter
      
      if (pool1 && pool2) {
        try {
          // Important: First leg trades token0 -> token1, second leg trades token1 -> token0
          // For first pool: we're buying token1 with token0
          // For second pool: we're selling token1 for token0
          // Pass flash loan amount for dynamic liquidity threshold calculation
          const flashLoanAmountStr = ethers.formatUnits(amount, token0.decimals)
          
          // Use adapter's checkLiquidity if available (handles protocol differences like Algebra vs Uniswap)
          let liquidity1
          if (adapter1 && typeof adapter1.checkLiquidity === 'function') {
            liquidity1 = await adapter1.checkLiquidity(pool1, amount, token0, token1, { maxUtilization: 30 })
          } else {
            liquidity1 = await checkPoolLiquidityForTrade(pool1, amount, token0, token1, pairConfig, flashLoanAmountStr)
          }

          if (!liquidity1.sufficient) {
            logger.detail(`${exchangePath[0].name} liquidity failed: ${liquidity1.reason} (${liquidity1.utilizationPercent || 'N/A'}% util)`)
            return {
              success: false,
              validated: false,
              failedStage: 'liquidity',
              stagesPassed,
              error: 'Insufficient pool liquidity',
              reason: `${exchangePath[0].name}: ${liquidity1.reason}`,
              gasEstimate: gasEstimate?.toString?.() || gasEstimate,
              estimatedGasCost: estimatedGasCost?.toString?.() || estimatedGasCost,
              profit: '0',
              profitFormatted: '0'
            }
          }

          const quoter1 = exchangePath[0].quoter
          const canQuote1 = quoter1 || (adapter1 && typeof adapter1.getQuote === 'function')
          if (canQuote1) {
            try {
              if (adapter1 && typeof adapter1.getQuote === 'function') {
                const quote1 = await adapter1.getQuote(token0, token1, amount, { fee: fee1 })
                cachedAmountOut1 = quote1.amountOut
              } else {
                const quote1Result = await quoter1.quoteExactInputSingle.staticCall(
                  token0.address,
                  token1.address,
                  fee1,
                  amount,
                  0
                )
                cachedAmountOut1 = quote1Result[0] || quote1Result
              }
            } catch (e) {
              cachedAmountOut1 = null
            }
          }

          let liquidity2 = { sufficient: true, utilizationPercent: 'N/A', skipped: true, reason: 'Skipped second-leg liquidity precheck' }
          if (cachedAmountOut1) {
            const amountOut1Str = ethers.formatUnits(cachedAmountOut1, token1.decimals)
            if (adapter2 && typeof adapter2.checkLiquidity === 'function') {
              liquidity2 = await adapter2.checkLiquidity(pool2, cachedAmountOut1, token1, token0, { maxUtilization: 30 })
            } else {
              liquidity2 = await checkPoolLiquidityForTrade(pool2, cachedAmountOut1, token1, token0, pairConfig, amountOut1Str)
            }
          }

          if (!liquidity2.sufficient) {
            logger.detail(`${exchangePath[1].name} liquidity failed: ${liquidity2.reason} (${liquidity2.utilizationPercent || 'N/A'}% util)`)
            return {
              success: false,
              validated: false,
              failedStage: 'liquidity',
              stagesPassed,
              error: 'Insufficient pool liquidity',
              reason: `${exchangePath[1].name}: ${liquidity2.reason}`,
              gasEstimate: gasEstimate?.toString?.() || gasEstimate,
              estimatedGasCost: estimatedGasCost?.toString?.() || estimatedGasCost,
              quoterResult: cachedAmountOut1 ? {
                amountIn: amount.toString(),
                amountOut1: cachedAmountOut1.toString()
              } : null,
              profit: '0',
              profitFormatted: '0'
            }
          }

          logger.detail(`Liquidity OK: ${exchangePath[0].name} ${liquidity1.utilizationPercent || 'N/A'}%, ${exchangePath[1].name} ${liquidity2.utilizationPercent || 'N/A'}%`)
        } catch (liquidityError) {
          logger.warn(`Liquidity pre-check failed: ${liquidityError.message}`)
          logger.detail(`Continuing with quoter validation...`)
        }
      } else {
        logger.detail(`Pool contracts not available, skipping pre-validation`)
      }
      
      // Mark liquidity check as passed
      stagesPassed.liquidity = true

      // Calculate expected profit using quoters
      let estimatedProfit = 0n
      let profitFormatted = '0'
      let quoterSuccess = false
      
      try {
        // Quote first swap: token0 -> token1
        const quoter1 = exchangePath[0].quoter
        const quoter2 = exchangePath[1].quoter
        const adapter1 = exchangePath[0].adapter
        const adapter2 = exchangePath[1].adapter
        
        logger.info(`Validating route: ${exchangePath[0].name} (fee: ${fee1}) -> ${exchangePath[1].name} (fee: ${fee2})`)
        logger.info(`Trade direction: ${token0.symbol} -> ${token1.symbol} -> ${token0.symbol}`)
        logger.info(`Adapter types: ${adapter1?.type || 'none'} -> ${adapter2?.type || 'none'}`)
        logger.info(`Pool addresses: ${exchangePath[0].pool?.target || exchangePath[0].pool?.address || 'N/A'} -> ${exchangePath[1].pool?.target || exchangePath[1].pool?.address || 'N/A'}`)
        
        // Check if we can get quotes - either via quoter contract OR via adapter.getQuote()
        // V2 DEXes don't have quoters but their adapters implement getQuote() using router.getAmountsOut()
        const canQuote1 = quoter1 || (adapter1 && typeof adapter1.getQuote === 'function')
        const canQuote2 = quoter2 || (adapter2 && typeof adapter2.getQuote === 'function')
        
        if (!canQuote1 || !canQuote2) {
          logger.detail(`Cannot get quotes: ${exchangePath[0].name}=${canQuote1}, ${exchangePath[1].name}=${canQuote2}`)
          
          return {
            success: false,
            validated: false,
            failedStage: 'quoter',
            stagesPassed,
            error: 'Missing quote capability',
            reason: 'One or both DEXs cannot provide quotes (no quoter or adapter)',
            profit: '0',
            profitFormatted: '0'
          }
        }
        
        if (canQuote1 && canQuote2) {
          
          let amountOut1
          
          // Use adapter's getQuote if available (handles protocol differences like Algebra vs Uniswap)
          if (cachedAmountOut1) {
            amountOut1 = cachedAmountOut1
          } else if (adapter1 && typeof adapter1.getQuote === 'function') {
            const quote1 = await adapter1.getQuote(token0, token1, amount, { fee: fee1 })
            amountOut1 = quote1.amountOut
            cachedAmountOut1 = amountOut1
          } else {
            // Fallback to direct quoter call (Uniswap V3 style)
            const quote1Result = await quoter1.quoteExactInputSingle.staticCall(
              token0.address,  // tokenIn
              token1.address,  // tokenOut
              fee1,            // fee
              amount,          // amountIn
              0                // sqrtPriceLimitX96
            )
            amountOut1 = quote1Result[0] || quote1Result
            cachedAmountOut1 = amountOut1
          }
          
          // Calculate effective price from quoter result (token1 per token0)
          const amountFormatted = parseFloat(ethers.formatUnits(amount, token0.decimals))
          const amountOut1Formatted = parseFloat(ethers.formatUnits(amountOut1, token1.decimals))
          const effectivePrice1 = amountOut1Formatted / amountFormatted
          logger.info(`Quote Step 1: ${amountFormatted} ${token0.symbol} -> ${amountOut1Formatted} ${token1.symbol} (on ${exchangePath[0].name}, fee: ${fee1}, effective price: ${effectivePrice1.toFixed(6)})`)
          
          let finalAmount
          
          // Use adapter's getQuote if available
          if (adapter2 && typeof adapter2.getQuote === 'function') {
            const quote2 = await adapter2.getQuote(token1, token0, amountOut1, { fee: fee2 })
            finalAmount = quote2.amountOut
          } else {
            // Fallback to direct quoter call (Uniswap V3 style)
            const quote2Result = await quoter2.quoteExactInputSingle.staticCall(
              token1.address,  // tokenIn
              token0.address,  // tokenOut
              fee2,            // fee
              amountOut1,      // amountIn
              0                // sqrtPriceLimitX96
            )
            finalAmount = quote2Result[0] || quote2Result
          }
          
          // Calculate effective price from quoter result
          const finalAmountFormatted = parseFloat(ethers.formatUnits(finalAmount, token0.decimals))
          const effectivePrice2 = amountOut1Formatted / finalAmountFormatted
          logger.info(`Quote Step 2: ${amountOut1Formatted} ${token1.symbol} -> ${finalAmountFormatted} ${token0.symbol} (on ${exchangePath[1].name}, fee: ${fee2}, effective price: ${effectivePrice2.toFixed(6)})`)
          
          // Profit = final amount - flash loan amount - flash loan fee
          const flashLoanFee = config.PROJECT_SETTINGS?.BALANCER_FLASH_LOAN_FEE || 0.0
          const feeAmount = (amount * BigInt(Math.floor(flashLoanFee * 100))) / 10000n
          estimatedProfit = finalAmount - amount - feeAmount
          profitFormatted = ethers.formatUnits(estimatedProfit, token0.decimals)
          
          // Calculate profit percentage
          const profitPercentage = Number(estimatedProfit * 10000n / amount) / 100
          
          // Apply slippage tolerance as a safety margin (multiplicative, not subtractive)
          // The quoter already reflects actual pool state, so slippage is a buffer for price movement
          // between quote and execution, not a guaranteed cost.
          // profitAfterSlippage = profit * (1 - slippage/100) represents worst-case scenario
          const slippageFactor = 1 - (slippageTolerance / 100)
          const profitAfterSlippage = profitPercentage * slippageFactor
          
          // Log profit estimation (shown in minimal mode as it's important)
          logger.opportunity(`Profit: ${profitFormatted} ${token0.symbol} (${profitPercentage.toFixed(3)}%, worst-case: ${profitAfterSlippage.toFixed(3)}%)`)
          
          // NEW: Check if profit exceeds gas cost (net profitability check)
          // This prevents executing trades where gas > profit
          const profitInWei = estimatedProfit > 0n ? estimatedProfit : 0n
          const gasCostBuffer = estimatedGasCost * 12n / 10n // 20% buffer for gas price fluctuation
          
          if (profitInWei <= gasCostBuffer) {
            const netLoss = ethers.formatEther(gasCostBuffer - profitInWei)
            logger.detail(`Net unprofitable: profit ${profitFormatted} ${token0.symbol} <= gas ${ethers.formatEther(gasCostBuffer)} ETH (net loss: ~${netLoss} ETH)`)
            return {
              success: false,
              validated: false,
              failedStage: 'gas_profitability',
              stagesPassed,
              error: 'Profit does not exceed gas cost',
              reason: `Net unprofitable: ${profitFormatted} ${token0.symbol} profit <= ${ethers.formatEther(gasCostBuffer)} ETH gas (with 20% buffer)`,
              gasEstimate: gasEstimate?.toString?.() || gasEstimate,
              estimatedGasCost: estimatedGasCost?.toString?.() || estimatedGasCost,
              gasCostBuffer: gasCostBuffer?.toString?.() || gasCostBuffer,
              quoterResult: {
                amountIn: amount.toString(),
                amountOut1: amountOut1.toString(),
                finalAmount: finalAmount.toString(),
                effectivePrice1: effectivePrice1.toFixed(12),
                effectivePrice2: effectivePrice2.toFixed(12)
              },
              estimatedProfit: {
                estimatedProfitWei: estimatedProfit.toString(),
                profitPercentage: profitPercentage,
                profitAfterSlippage: profitAfterSlippage,
                slippageTolerance: slippageTolerance,
                minProfitAfterSlippage: minProfitAfterSlippage
              },
              profit: '0',
              profitFormatted: '0'
            }
          }
          
          logger.detail(`Net profitable: ${profitFormatted} ${token0.symbol} > ${ethers.formatEther(estimatedGasCost)} ETH gas`)
          
          // Check if still profitable after slippage buffer
          if (profitAfterSlippage < minProfitAfterSlippage) {
            logger.detail(`Profit too thin: ${profitAfterSlippage.toFixed(3)}% < ${minProfitAfterSlippage}% required`)
            return {
              success: false,
              validated: false,
              failedStage: 'profitability',
              stagesPassed,
              error: 'Insufficient profit after slippage buffer',
              reason: `Profit after slippage buffer (${profitAfterSlippage.toFixed(3)}%) below minimum (${minProfitAfterSlippage}%)`,
              profit: '0',
              profitFormatted: '0'
            }
          }
          
          quoterSuccess = true
          stagesPassed.quoter = true
        }
      } catch (quoteError) {
        logger.detail(`Quoter validation failed: ${quoteError.message}`)
        
        // Try to determine which leg failed
        let failedLeg = 'unknown'
        try {
          // Test first leg independently using the same mechanism as the main path
          if (adapter1 && typeof adapter1.getQuote === 'function') {
            await adapter1.getQuote(token0, token1, amount, { fee: fee1 })
          } else {
            const quoter1 = exchangePath[0].quoter
            await quoter1.quoteExactInputSingle.staticCall(
              token0.address, token1.address, fee1, amount, 0
            )
          }
          failedLeg = 'second'
        } catch (e) {
          failedLeg = 'first'
        }
        
        logger.detail(`Quoter failed at ${failedLeg} leg`)
        
        return {
          success: false,
          validated: false,
          failedStage: 'quoter',
          stagesPassed,
          error: 'Quoter validation failed',
          reason: `Quoter simulation failed: ${quoteError.message}`,
          profit: '0',
          profitFormatted: '0'
        }
      }
      
      // If we get here, quoter validation passed
      logger.detail(`Quoter validation passed, running callStatic...`)

      // Final validation: Call with callStatic to validate without executing
      await this.arbitrageContract.connect(account).executeTrade.staticCall(
        routerPath,
        routerTypes,
        tokenPath,
        fees,
        binSteps,
        amount,
        slippageBps
      )

      // Success message (always shown)
      logger.success(`SHADOW VALIDATED: ${profitFormatted} ${token0.symbol} profit`)
      
      // Calculate profitAfterSlippage if we have profit data
      let profitAfterSlippagePercent = null
      let profitPercentage = 0
      if (estimatedProfit > 0n) {
        profitPercentage = Number(estimatedProfit * 10000n / amount) / 100
        // Use multiplicative slippage factor for consistency
        const slippageFactor = 1 - (slippageTolerance / 100)
        profitAfterSlippagePercent = (profitPercentage * slippageFactor).toFixed(3)
      }

      // Log successful shadow validation to analytics
      const analytics = getAnalytics()
      if (analytics) {
        analytics.logExecution({
          pair: this.pairName,
          mode: 'SHADOW',
          buyDex: exchangePath[1].name,
          sellDex: exchangePath[0].name,
          buyFeeBps: exchangePath[1].fee,
          sellFeeBps: exchangePath[0].fee,
          flashLoanAmount: ethers.formatUnits(amount, token0.decimals),
          flashLoanToken: token0.symbol,
          success: true,
          estimatedProfit: profitFormatted,
          estimatedProfitPercent: profitPercentage,
          profitAfterSlippagePercent: parseFloat(profitAfterSlippagePercent),
          gasEstimate: Number(gasEstimate),
          gasCostEth: ethers.formatEther(estimatedGasCost)
        })
      }

      return {
        success: true,
        validated: true,
        stagesPassed,
        profit: estimatedProfit,
        profitFormatted: profitFormatted,
        gasEstimate: gasEstimate.toString(),
        estimatedGasCost: ethers.formatEther(estimatedGasCost),
        token: token0.symbol,
        slippageTolerance: slippageTolerance,
        profitAfterSlippage: profitAfterSlippagePercent
      }

    } catch (error) {
      // Decode and log detailed revert information
      const errorInfo = this._decodeRevertError(error)
      this._logRevertDetails(errorInfo, 'Shadow Validation')

      // Determine the best reason string for tracking
      const reason = errorInfo.revertString || 
                     errorInfo.decodedError?.name ||
                     (errorInfo.panicCode ? `Panic: ${errorInfo.panicCode.meaning}` : null) ||
                     error.reason || 
                     error.message

      // Log failed shadow validation to analytics
      const analytics = getAnalytics()
      if (analytics) {
        analytics.logFailedExecution({
          pair: this.pairName,
          mode: 'SHADOW',
          buyDex: exchangePath[1].name,
          sellDex: exchangePath[0].name,
          buyFeeBps: exchangePath[1].fee,
          sellFeeBps: exchangePath[0].fee,
          flashLoanAmount: ethers.formatUnits(amount, token0.decimals),
          flashLoanToken: token0.symbol
        }, 'CALLSTATIC', {
          message: error.message,
          reason: reason,
          code: error.code,
          data: error.data
        })
      }

      return {
        success: false,
        validated: false,
        failedStage: 'callStatic',
        stagesPassed: { flashLoan: true, liquidity: true, quoter: true },
        error: error.message,
        reason: reason,
        errorDetails: errorInfo,
        profit: '0',
        profitFormatted: '0'
      }
    }
  }

  /**
   * Estimate gas for flash loan execution
   * @param {Object} params - Execution parameters
   * @returns {Promise<BigInt>} Estimated gas
   */
  async estimateGas({ exchangePath, token0, token1, amount, account, pairConfig = null }) {
    try {
      const routerPath = [
        await exchangePath[0].router.getAddress(),
        await exchangePath[1].router.getAddress()
      ]

      // Get router types for each DEX
      const routerTypes = [
        this._getRouterType(exchangePath[0]),
        this._getRouterType(exchangePath[1])
      ]

      const tokenPath = [token0.address, token1.address]
      
      // Fees array
      const fees = [
        exchangePath[0].fee || 3000,
        exchangePath[1].fee || 3000
      ]
      
      // Bin steps array
      const binSteps = [
        this._getBinStep(exchangePath[0]),
        this._getBinStep(exchangePath[1])
      ]
      
      const slippageBps = this._calculateSlippageBps(pairConfig)
      
      const gasEstimate = await this.arbitrageContract.connect(account).executeTrade.estimateGas(
        routerPath,
        routerTypes,
        tokenPath,
        fees,
        binSteps,
        amount,
        slippageBps
      )

      return gasEstimate

    } catch (error) {
      logger.detail(`Gas estimation failed: ${error.message}`)
      // Return default gas limit if estimation fails
      return BigInt(this.gasLimit)
    }
  }

  /**
   * Calculate slippage in basis points from pair config
   * @param {Object} pairConfig - Optional pair configuration
   * @returns {number} Slippage in basis points (e.g., 50 = 0.5%)
   * @private
   */
  _calculateSlippageBps(pairConfig) {
    // Get slippage tolerance from pair config or global config
    const slippagePct = pairConfig?.slippageTolerance || 
                        config.PROJECT_SETTINGS?.SLIPPAGE_TOLERANCE || 
                        0.5
    
    // Convert to basis points (0.5% = 50 bps, 1.0% = 100 bps)
    return Math.floor(slippagePct * 100)
  }

  // ============ N-Leg (Multi-Hop) Support ============

  /**
   * Build parameter arrays for N-leg executeTradeMulti call
   * @param {Array} legs - Array of leg objects with router, adapter, fee, pool, tokenIn, tokenOut
   * @returns {Promise<Object>} Parameter object with routerPath, routerTypes, tokenPath, fees, binSteps
   * @private
   */
  async _buildMultiLegParams(legs) {
    const numLegs = legs.length
    
    // Build parallel arrays
    const routerPath = []
    const routerTypes = []
    const fees = []
    const binSteps = []
    const tokenPath = []

    for (let i = 0; i < numLegs; i++) {
      const leg = legs[i]
      
      // Router address
      const routerAddr = typeof leg.router.getAddress === 'function' 
        ? await leg.router.getAddress() 
        : leg.router.address || leg.router
      routerPath.push(routerAddr)
      
      // Router type
      routerTypes.push(this._getRouterType(leg))
      
      // Fee
      fees.push(leg.fee || 3000)
      
      // Bin step
      binSteps.push(this._getBinStep(leg))
      
      // Token path: add tokenIn for each leg
      if (i === 0) {
        tokenPath.push(leg.tokenIn.address)
      }
      tokenPath.push(leg.tokenOut.address)
    }

    return {
      routerPath,
      routerTypes,
      tokenPath,
      fees,
      binSteps
    }
  }

  /**
   * Execute N-leg (triangular+) arbitrage using flash loan
   * @param {Object} params - Execution parameters
   * @param {Object} params.route - Route object with legs array and flashToken
   * @param {Array} params.route.legs - Array of leg objects
   * @param {Object} params.route.flashToken - Token to flash loan
   * @param {BigInt} params.route.amount - Flash loan amount
   * @param {Object} params.account - Wallet signer
   * @param {Object} params.pairConfig - Optional pair configuration
   * @returns {Promise<Object>} Execution result
   */
  async executeMultiLegArbitrage({ route, account, pairConfig = null }) {
    const { legs, flashToken, amount } = route
    const numLegs = legs.length
    
    // Build route description for logging
    const routeDesc = legs.map(l => l.dexName || 'DEX').join(' → ')
    logger.execution(`FLASH LOAN (${numLegs}-leg): ${ethers.formatUnits(amount, flashToken.decimals)} ${flashToken.symbol} via ${routeDesc}`)

    try {
      // Build parameter arrays
      const params = await this._buildMultiLegParams(legs)
      const slippageBps = this._calculateSlippageBps(pairConfig)

      // Log details
      logger.detail(`Token Path: ${params.tokenPath.join(' → ')}`)
      logger.detail(`Router Types: ${params.routerTypes.join(', ')}`)
      logger.detail(`Fees: ${params.fees.join(', ')}`)
      logger.detail(`Slippage: ${(slippageBps / 100).toFixed(2)}%`)

      // Execute the N-leg flash loan arbitrage
      logger.detail(`Calling Arbitrage.executeTradeMulti()...`)
      const tx = await this.arbitrageContract.connect(account).executeTradeMulti(
        params.routerPath,
        params.routerTypes,
        params.tokenPath,
        params.fees,
        params.binSteps,
        amount,
        slippageBps,
        {
          gasLimit: this.gasLimit
        }
      )

      logger.execution(`TX sent: ${tx.hash}`)

      const receipt = await tx.wait()

      logger.success(`TX confirmed! Block: ${receipt.blockNumber}, Gas: ${receipt.gasUsed.toString()}`)

      // Log to analytics
      const analytics = getAnalytics()
      if (analytics) {
        analytics.logExecution({
          pair: this.pairName,
          mode: 'LIVE',
          routeType: `${numLegs}-leg`,
          route: routeDesc,
          flashLoanAmount: ethers.formatUnits(amount, flashToken.decimals),
          flashLoanToken: flashToken.symbol,
          success: true,
          gasEstimate: Number(receipt.gasUsed),
          gasCostEth: ethers.formatEther(receipt.gasUsed * (receipt.gasPrice || 0n)),
          txHash: tx.hash
        })
      }

      return {
        success: true,
        txHash: tx.hash,
        receipt: receipt,
        gasUsed: receipt.gasUsed
      }

    } catch (error) {
      logger.error(`Multi-Leg Execution Failed: ${error.message}`)
      if (error.reason) {
        logger.detail(`Reason: ${error.reason}`)
      }

      const analytics = getAnalytics()
      if (analytics) {
        analytics.logFailedExecution({
          pair: this.pairName,
          mode: 'LIVE',
          routeType: `${numLegs}-leg`,
          route: routeDesc,
          flashLoanAmount: ethers.formatUnits(amount, flashToken.decimals),
          flashLoanToken: flashToken.symbol
        }, 'EXECUTION', error)
      }

      return {
        success: false,
        error: error.message,
        reason: error.reason
      }
    }
  }

  /**
   * Validate N-leg arbitrage using callStatic (for shadow mode)
   * @param {Object} params - Validation parameters
   * @param {Object} params.route - Route object with legs array and flashToken
   * @param {Object} params.account - Wallet signer
   * @param {Object} params.pairConfig - Optional pair configuration
   * @returns {Promise<Object>} Validation result with profit estimation
   */
  async validateMultiLegArbitrage({ route, account, pairConfig = null }) {
    const { legs, flashToken, amount } = route
    const numLegs = legs.length
    
    const routeDesc = legs.map(l => l.dexName || 'DEX').join(' → ')
    logger.execution(`SHADOW (${numLegs}-leg): Validating ${ethers.formatUnits(amount, flashToken.decimals)} ${flashToken.symbol} via ${routeDesc}`)

    try {
      const params = await this._buildMultiLegParams(legs)
      const slippageBps = this._calculateSlippageBps(pairConfig)
      
      const slippageTolerance = pairConfig?.slippageTolerance || config.PROJECT_SETTINGS?.SLIPPAGE_TOLERANCE || 0.5
      const minProfitAfterSlippage = pairConfig?.minProfitAfterSlippage || config.PROJECT_SETTINGS?.MIN_PROFIT_AFTER_SLIPPAGE || 0.1

      // Initialize stage tracking
      const stagesPassed = { flashLoan: true, liquidity: false, quoter: false }

      // Estimate gas
      let gasEstimate
      try {
        gasEstimate = await this.arbitrageContract.connect(account).executeTradeMulti.estimateGas(
          params.routerPath,
          params.routerTypes,
          params.tokenPath,
          params.fees,
          params.binSteps,
          amount,
          slippageBps
        )
      } catch (e) {
        gasEstimate = BigInt(this.gasLimit)
      }
      
      const gasPriceData = await account.provider.getFeeData()
      const gasPriceWei = gasPriceData.gasPrice || gasPriceData.maxFeePerGas
      const estimatedGasCost = gasEstimate * gasPriceWei

      logger.detail(`Gas Estimate: ${gasEstimate.toString()}, Cost: ${ethers.formatEther(estimatedGasCost)} ETH`)
      
      // Gas price ceiling check - reject if gas is too expensive
      const maxGasPriceGwei = config.PROJECT_SETTINGS.MAX_GAS_PRICE_GWEI || 1.0
      const gasPriceGwei = Number(gasPriceWei) / 1e9
      if (gasPriceGwei > maxGasPriceGwei) {
        logger.warn(`⛽ Gas price too high: ${gasPriceGwei.toFixed(4)} gwei > ${maxGasPriceGwei} gwei max`)
        return {
          success: false,
          reason: `Gas price too high: ${gasPriceGwei.toFixed(4)} gwei > ${maxGasPriceGwei} gwei max`,
          stage: 'GAS_PRICE',
          gasPriceGwei,
          maxGasPriceGwei
        }
      }
      logger.detail(`⛽ Gas price OK: ${gasPriceGwei.toFixed(4)} gwei <= ${maxGasPriceGwei} gwei max`)

      // PRE-CHECK: Validate liquidity on each leg
      logger.detail(`Pre-validation: Checking liquidity on ${numLegs} legs...`)
      
      for (let i = 0; i < numLegs; i++) {
        const leg = legs[i]
        const adapter = leg.adapter
        const pool = leg.pool
        
        if (pool && adapter && typeof adapter.checkLiquidity === 'function') {
          try {
            // Estimate amount for this leg (use flash amount for first, estimate for others)
            const checkAmount = i === 0 ? amount : (amount * 90n) / 100n
            const liquidity = await adapter.checkLiquidity(pool, checkAmount, leg.tokenIn, leg.tokenOut, { maxUtilization: 30 })
            
            if (!liquidity.sufficient) {
              logger.detail(`Leg ${i + 1} (${leg.dexName || 'DEX'}) liquidity failed: ${liquidity.reason}`)
              return {
                success: false,
                validated: false,
                failedStage: 'liquidity',
                failedLeg: i,
                stagesPassed,
                error: 'Insufficient pool liquidity',
                reason: `Leg ${i + 1}: ${liquidity.reason}`,
                profit: '0',
                profitFormatted: '0'
              }
            }
          } catch (e) {
            logger.detail(`Leg ${i + 1} liquidity check failed: ${e.message}`)
          }
        }
      }
      
      stagesPassed.liquidity = true

      // Quote chain: simulate each leg sequentially
      logger.detail(`Quoting ${numLegs}-leg route...`)
      
      let currentAmount = amount
      const quoteResults = []
      
      for (let i = 0; i < numLegs; i++) {
        const leg = legs[i]
        const adapter = leg.adapter
        
        if (adapter && typeof adapter.getQuote === 'function') {
          try {
            const quote = await adapter.getQuote(leg.tokenIn, leg.tokenOut, currentAmount, { fee: leg.fee })
            quoteResults.push({
              leg: i,
              amountIn: currentAmount,
              amountOut: quote.amountOut,
              dex: leg.dexName || 'DEX'
            })
            
            const inFormatted = parseFloat(ethers.formatUnits(currentAmount, leg.tokenIn.decimals))
            const outFormatted = parseFloat(ethers.formatUnits(quote.amountOut, leg.tokenOut.decimals))
            logger.info(`Quote Leg ${i + 1}: ${inFormatted.toFixed(6)} ${leg.tokenIn.symbol} -> ${outFormatted.toFixed(6)} ${leg.tokenOut.symbol} (${leg.dexName || 'DEX'})`)
            
            currentAmount = quote.amountOut
          } catch (e) {
            logger.detail(`Leg ${i + 1} quote failed: ${e.message}`)
            return {
              success: false,
              validated: false,
              failedStage: 'quoter',
              failedLeg: i,
              stagesPassed,
              error: 'Quote failed',
              reason: `Leg ${i + 1} quote failed: ${e.message}`,
              profit: '0',
              profitFormatted: '0'
            }
          }
        } else {
          logger.detail(`Leg ${i + 1} has no quote capability`)
          return {
            success: false,
            validated: false,
            failedStage: 'quoter',
            failedLeg: i,
            stagesPassed,
            error: 'Missing quote capability',
            reason: `Leg ${i + 1} adapter cannot provide quotes`,
            profit: '0',
            profitFormatted: '0'
          }
        }
      }
      
      stagesPassed.quoter = true

      // Calculate profit
      const finalAmount = currentAmount
      const flashLoanFee = config.PROJECT_SETTINGS?.BALANCER_FLASH_LOAN_FEE || 0.0
      const feeAmount = (amount * BigInt(Math.floor(flashLoanFee * 100))) / 10000n
      const estimatedProfit = finalAmount - amount - feeAmount
      const profitFormatted = ethers.formatUnits(estimatedProfit, flashToken.decimals)
      
      const profitPercentage = Number(estimatedProfit * 10000n / amount) / 100
      const slippageFactor = 1 - (slippageTolerance / 100)
      const profitAfterSlippage = profitPercentage * slippageFactor
      
      logger.opportunity(`Profit: ${profitFormatted} ${flashToken.symbol} (${profitPercentage.toFixed(3)}%, worst-case: ${profitAfterSlippage.toFixed(3)}%)`)
      
      // Check profitability
      if (profitAfterSlippage < minProfitAfterSlippage) {
        logger.detail(`Profit too thin: ${profitAfterSlippage.toFixed(3)}% < ${minProfitAfterSlippage}% required`)
        return {
          success: false,
          validated: false,
          failedStage: 'profitability',
          stagesPassed,
          error: 'Insufficient profit after slippage buffer',
          reason: `Profit after slippage buffer (${profitAfterSlippage.toFixed(3)}%) below minimum (${minProfitAfterSlippage}%)`,
          profit: '0',
          profitFormatted: '0'
        }
      }

      // Final validation: callStatic
      logger.detail(`Running callStatic validation...`)
      
      await this.arbitrageContract.connect(account).executeTradeMulti.staticCall(
        params.routerPath,
        params.routerTypes,
        params.tokenPath,
        params.fees,
        params.binSteps,
        amount,
        slippageBps
      )

      logger.success(`SHADOW VALIDATED (${numLegs}-leg): ${profitFormatted} ${flashToken.symbol} profit`)

      // Log to analytics
      const analytics = getAnalytics()
      if (analytics) {
        analytics.logExecution({
          pair: this.pairName,
          mode: 'SHADOW',
          routeType: `${numLegs}-leg`,
          route: routeDesc,
          flashLoanAmount: ethers.formatUnits(amount, flashToken.decimals),
          flashLoanToken: flashToken.symbol,
          success: true,
          estimatedProfit: profitFormatted,
          estimatedProfitPercent: profitPercentage,
          profitAfterSlippagePercent: profitAfterSlippage,
          gasEstimate: Number(gasEstimate),
          gasCostEth: ethers.formatEther(estimatedGasCost)
        })
      }

      return {
        success: true,
        validated: true,
        stagesPassed,
        profit: estimatedProfit,
        profitFormatted: profitFormatted,
        profitPercentage: profitPercentage,
        profitAfterSlippage: profitAfterSlippage.toFixed(3),
        quoteResults,
        gasEstimate: gasEstimate.toString(),
        estimatedGasCost: ethers.formatEther(estimatedGasCost),
        token: flashToken.symbol,
        slippageTolerance: slippageTolerance
      }

    } catch (error) {
      const errorInfo = this._decodeRevertError(error)
      this._logRevertDetails(errorInfo, 'Shadow Validation (Multi-Leg)')

      const reason = errorInfo.revertString || 
                     errorInfo.decodedError?.name ||
                     (errorInfo.panicCode ? `Panic: ${errorInfo.panicCode.meaning}` : null) ||
                     error.reason || 
                     error.message

      const analytics = getAnalytics()
      if (analytics) {
        analytics.logFailedExecution({
          pair: this.pairName,
          mode: 'SHADOW',
          routeType: `${numLegs}-leg`,
          route: routeDesc,
          flashLoanAmount: ethers.formatUnits(amount, flashToken.decimals),
          flashLoanToken: flashToken.symbol
        }, 'CALLSTATIC', {
          message: error.message,
          reason: reason,
          code: error.code,
          data: error.data
        })
      }

      return {
        success: false,
        validated: false,
        failedStage: 'callStatic',
        stagesPassed: { flashLoan: true, liquidity: true, quoter: true },
        error: error.message,
        reason: reason,
        errorDetails: errorInfo,
        profit: '0',
        profitFormatted: '0'
      }
    }
  }
}

module.exports = FlashLoanExecutor
