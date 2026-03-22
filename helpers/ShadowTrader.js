const ethers = require("ethers")
const shadowTradeLogger = require('./shadowTradeLogger')
const { buildExactInputSingleCalldata, buildV3SwapParams } = require('./calldataBuilder')

/**
 * ShadowTrader - Handles shadow trading validation for V3 arbitrage
 * Validates trades using callStatic without executing them on-chain
 */
class ShadowTrader {
  constructor(gasLimit, gasPrice) {
    this.gasLimit = gasLimit
    this.gasPrice = gasPrice
  }

  /**
   * Validates a two-hop arbitrage trade without executing
   * @param {Object} params - Trade parameters
   * @param {Object} params.exchangePath - Array of exchange configs [buy, sell]
   * @param {Object} params.token0 - Input token (e.g., WETH)
   * @param {Object} params.token1 - Intermediate token (e.g., ARB)
   * @param {BigInt} params.amount - Amount to trade
   * @param {string} params.accountAddress - Wallet address
   * @returns {Promise<Object>} Validation results
   */
  async validateTrade({ exchangePath, token0, token1, amount, accountAddress }) {
    console.log(`\n${'═'.repeat(80)}`)
    console.log(`👥 SHADOW TRADING MODE - Validating without execution`)
    console.log('═'.repeat(80))
    
    try {
      const deadline = Math.floor(Date.now() / 1000) + (60 * 10)
      
      // Validate HOP 1
      const hop1Result = await this._validateHop1({
        exchangePath,
        token0,
        token1,
        amount,
        accountAddress,
        deadline
      })
      
      // Only proceed to HOP 2 if HOP 1 succeeded
      let hop2Result = null
      if (hop1Result.success) {
        hop2Result = await this._validateHop2({
          exchangePath,
          token0,
          token1,
          hop1Output: hop1Result.output,
          accountAddress,
          deadline
        })
      }
      
      // Calculate profitability
      const allValidationsPassed = hop1Result.success && hop2Result?.success
      const profitability = allValidationsPassed 
        ? this._calculateProfitability(amount, hop2Result.output, token0)
        : null
      
      // Log profitability if all validations passed
      if (allValidationsPassed) {
        this._displayProfitability(amount, hop2Result.output, profitability, token0)
      }
      
      // Log the shadow trade
      const tradeId = await this._logShadowTrade({
        exchangePath,
        token0,
        token1,
        hop1Result,
        hop2Result,
        profitability,
        allValidationsPassed
      })
      
      // Display final results
      this._displayResults(allValidationsPassed, profitability, tradeId)
      
      return {
        success: allValidationsPassed,
        profitable: profitability?.profitableAfterGas || false,
        tradeId,
        profitability
      }
      
    } catch (error) {
      console.log(`\n❌ Shadow trade validation error: ${error.message}`)
      return {
        success: false,
        profitable: false,
        error: error.message
      }
    }
  }

  /**
   * Validates the first hop of the arbitrage (buy)
   * @private
   */
  async _validateHop1({ exchangePath, token0, token1, amount, accountAddress, deadline }) {
    // Build params and calldata for HOP 1
    const params1 = buildV3SwapParams({
      tokenIn: token0.address,
      tokenOut: token1.address,
      fee: exchangePath[0].fee,
      recipient: accountAddress,
      amountIn: amount,
      deadline: deadline
    })
    
    const calldata1 = buildExactInputSingleCalldata(params1)
    
    console.log(`\n🔹 HOP 1: ${exchangePath[0].name}`)
    console.log(`   ${token0.symbol} → ${token1.symbol}`)
    console.log(`   Amount In: ${ethers.formatUnits(amount, token0.decimals)} ${token0.symbol}`)
    console.log(`   Fee: ${params1.fee / 10000}%`)
    console.log(`   Calldata: ${calldata1.calldata.slice(0, 66)}...`)
    
    // Validate HOP 1 with callStatic
    let output, success = false, error = null
    try {
      console.log(`   🔍 Running callStatic validation...`)
      output = await exchangePath[0].router.exactInputSingle.staticCall(params1)
      success = true
      console.log(`   ✅ Validation passed`)
      console.log(`   Expected output: ${ethers.formatUnits(output, token1.decimals)} ${token1.symbol}`)
    } catch (err) {
      error = err
      console.log(`   ❌ Validation failed: ${err.reason || err.message}`)
    }
    
    return {
      success,
      output,
      error,
      params: params1,
      calldata: calldata1,
      routerAddress: await exchangePath[0].router.getAddress()
    }
  }

  /**
   * Validates the second hop of the arbitrage (sell)
   * @private
   */
  async _validateHop2({ exchangePath, token0, token1, hop1Output, accountAddress, deadline }) {
    // Build params and calldata for HOP 2
    const params2 = buildV3SwapParams({
      tokenIn: token1.address,
      tokenOut: token0.address,
      fee: exchangePath[1].fee,
      recipient: accountAddress,
      amountIn: hop1Output,
      deadline: deadline
    })
    
    const calldata2 = buildExactInputSingleCalldata(params2)
    
    console.log(`\n🔹 HOP 2: ${exchangePath[1].name}`)
    console.log(`   ${token1.symbol} → ${token0.symbol}`)
    console.log(`   Amount In: ${ethers.formatUnits(hop1Output, token1.decimals)} ${token1.symbol}`)
    console.log(`   Fee: ${params2.fee / 10000}%`)
    console.log(`   Calldata: ${calldata2.calldata.slice(0, 66)}...`)
    
    // Validate HOP 2 with callStatic
    let output, success = false, error = null
    try {
      console.log(`   🔍 Running callStatic validation...`)
      output = await exchangePath[1].router.exactInputSingle.staticCall(params2)
      success = true
      console.log(`   ✅ Validation passed`)
      console.log(`   Expected output: ${ethers.formatUnits(output, token0.decimals)} ${token0.symbol}`)
    } catch (err) {
      error = err
      console.log(`   ❌ Validation failed: ${err.reason || err.message}`)
    }
    
    return {
      success,
      output,
      error,
      params: params2,
      calldata: calldata2,
      routerAddress: await exchangePath[1].router.getAddress()
    }
  }

  /**
   * Calculates profitability including gas costs
   * @private
   */
  _calculateProfitability(amountIn, amountOut, token0) {
    const grossProfit = amountOut - amountIn
    const estimatedGas = BigInt(this.gasLimit) * 2n // Rough estimate for both hops
    const gasCost = estimatedGas * BigInt(Math.floor(this.gasPrice * 1e9)) // Convert to wei
    const netProfit = grossProfit - gasCost
    
    return shadowTradeLogger.logProfitability(amountIn, amountOut, estimatedGas, gasCost, netProfit)
  }

  /**
   * Displays profitability analysis in the console
   * @private
   */
  _displayProfitability(amountIn, amountOut, profitability, token0) {
    const grossProfit = amountOut - amountIn
    const estimatedGas = BigInt(this.gasLimit) * 2n
    const gasCost = estimatedGas * BigInt(Math.floor(this.gasPrice * 1e9))
    const netProfit = grossProfit - gasCost
    
    console.log(`\n💰 PROFITABILITY ANALYSIS`)
    console.log(`   Input:        ${ethers.formatUnits(amountIn, token0.decimals)} ${token0.symbol}`)
    console.log(`   Output:       ${ethers.formatUnits(amountOut, token0.decimals)} ${token0.symbol}`)
    console.log(`   Gross Profit: ${ethers.formatUnits(grossProfit, token0.decimals)} ${token0.symbol}`)
    console.log(`   Est. Gas:     ${estimatedGas.toString()}`)
    console.log(`   Gas Cost:     ${ethers.formatUnits(gasCost, token0.decimals)} ${token0.symbol}`)
    console.log(`   Net Profit:   ${ethers.formatUnits(netProfit, token0.decimals)} ${token0.symbol}`)
    console.log(`   ROI:          ${profitability.roi}%`)
    console.log(`   Profitable:   ${profitability.profitableAfterGas ? '✅ YES' : '❌ NO'}`)
  }

  /**
   * Logs the shadow trade to persistent storage
   * @private
   */
  async _logShadowTrade({ exchangePath, token0, token1, hop1Result, hop2Result, profitability, allValidationsPassed }) {
    const tradeId = await shadowTradeLogger.logShadowTrade({
      opportunity: {
        token0: { symbol: token0.symbol, address: token0.address },
        token1: { symbol: token1.symbol, address: token1.address },
        exchangePath: [exchangePath[0].name, exchangePath[1].name]
      },
      calldata: [
        shadowTradeLogger.logCalldata(1, hop1Result.routerAddress, hop1Result.calldata.calldata, hop1Result.params),
        hop2Result ? shadowTradeLogger.logCalldata(2, hop2Result.routerAddress, hop2Result.calldata.calldata, hop2Result.params) : null
      ].filter(Boolean),
      callStaticResults: [
        shadowTradeLogger.logCallStaticResult(1, hop1Result.success, hop1Result.output, hop1Result.error),
        hop2Result ? shadowTradeLogger.logCallStaticResult(2, hop2Result.success, hop2Result.output, hop2Result.error) : null
      ].filter(Boolean),
      profitability,
      validationStatus: allValidationsPassed ? 'passed' : 'failed',
      wouldExecute: allValidationsPassed && profitability?.profitableAfterGas
    })
    
    return tradeId
  }

  /**
   * Displays final validation results
   * @private
   */
  _displayResults(allValidationsPassed, profitability, tradeId) {
    console.log(`\n${'═'.repeat(80)}`)
    if (allValidationsPassed && profitability?.profitableAfterGas) {
      console.log(`✅ SHADOW TRADE VALIDATION: PASSED & PROFITABLE`)
      console.log(`💡 This trade would be executed in production mode`)
    } else if (allValidationsPassed) {
      console.log(`⚠️  SHADOW TRADE VALIDATION: PASSED BUT UNPROFITABLE`)
    } else {
      console.log(`❌ SHADOW TRADE VALIDATION: FAILED`)
    }
    console.log(`📝 Trade logged: ${tradeId}`)
    console.log('═'.repeat(80) + '\n')
  }
}

module.exports = ShadowTrader
