/**
 * Shadow Trade Logger
 * 
 * Logs shadow trading activity for analysis without executing real trades.
 * Tracks calldata, callStatic results, profitability estimates, and gas costs.
 */

const fs = require('fs')
const path = require('path')
const config = require('../config.json')

class ShadowTradeLogger {
  constructor() {
    this.logPath = config.PROJECT_SETTINGS.shadowLogPath || './shadow-trades/'
    this.ensureLogDirectory()
  }

  ensureLogDirectory() {
    if (!fs.existsSync(this.logPath)) {
      fs.mkdirSync(this.logPath, { recursive: true })
      console.log(`📁 Created shadow trade log directory: ${this.logPath}`)
    }
  }

  /**
   * Log a shadow trade execution
   */
  async logShadowTrade(tradeData) {
    const timestamp = new Date().toISOString()
    const tradeId = `shadow-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`

    const logEntry = {
      id: tradeId,
      timestamp,
      type: 'shadow_trade',
      ...tradeData,
      metadata: {
        network: 'arbitrum',
        mode: 'shadow',
        version: '1.0.0'
      }
    }

    // Write to individual file
    const filename = `${tradeId}.json`
    const filepath = path.join(this.logPath, filename)
    fs.writeFileSync(filepath, JSON.stringify(logEntry, null, 2))

    // Append to daily log
    const date = new Date().toISOString().split('T')[0]
    const dailyLogPath = path.join(this.logPath, `daily-${date}.jsonl`)
    fs.appendFileSync(dailyLogPath, JSON.stringify(logEntry) + '\n')

    console.log(`\n📝 Shadow trade logged: ${tradeId}`)
    
    return tradeId
  }

  /**
   * Log calldata for a swap
   */
  logCalldata(hopNumber, router, calldata, params) {
    return {
      hop: hopNumber,
      router: router,
      calldata: calldata,
      params: {
        tokenIn: params.tokenIn,
        tokenOut: params.tokenOut,
        fee: params.fee,
        amountIn: params.amountIn.toString(),
        amountOutMinimum: params.amountOutMinimum.toString(),
        deadline: params.deadline
      }
    }
  }

  /**
   * Log callStatic result
   */
  logCallStaticResult(hopNumber, success, result, error = null) {
    return {
      hop: hopNumber,
      success,
      result: result ? {
        amountOut: result.toString(),
        gasEstimate: result.gasEstimate?.toString()
      } : null,
      error: error ? {
        message: error.message,
        reason: error.reason,
        code: error.code
      } : null
    }
  }

  /**
   * Log profitability analysis
   */
  logProfitability(inputAmount, outputAmount, gasEstimate, gasCost, netProfit) {
    return {
      inputAmount: inputAmount.toString(),
      outputAmount: outputAmount.toString(),
      grossProfit: (outputAmount - inputAmount).toString(),
      gasEstimate: gasEstimate.toString(),
      gasCost: gasCost.toString(),
      netProfit: netProfit.toString(),
      profitableAfterGas: netProfit > 0n,
      roi: Number(((outputAmount - inputAmount) * 10000n / inputAmount)) / 100 // percentage with 2 decimals
    }
  }

  /**
   * Log validated flash loan arbitrage with profit data
   */
  async logValidatedFlashLoan({ exchangePath, token0, token1, amount, validated, profitData, pairName }) {
    const ethers = require('ethers')
    
    const tradeData = {
      strategy: 'flash_loan_arbitrage',
      validated,
      tradingPair: pairName || `${token0.symbol}/${token1.symbol}`,
      flashLoanAmount: ethers.formatUnits(amount, token0.decimals),
      flashLoanToken: token0.symbol,
      route: {
        buy: {
          dex: exchangePath[0].name,
          fee: exchangePath[0].fee,
          feePct: `${exchangePath[0].fee / 10000}%`
        },
        sell: {
          dex: exchangePath[1].name,
          fee: exchangePath[1].fee,
          feePct: `${exchangePath[1].fee / 10000}%`
        }
      },
      tokens: {
        input: token0.symbol,
        intermediate: token1.symbol,
        output: token0.symbol
      },
      addresses: {
        token0: token0.address,
        token1: token1.address,
        router1: await exchangePath[0].router.getAddress(),
        router2: await exchangePath[1].router.getAddress()
      },
      profitability: profitData ? {
        estimatedProfit: profitData.profit,
        profitToken: profitData.token,
        gasEstimate: profitData.gasEstimate,
        estimatedGasCost: profitData.estimatedGasCost,
        estimatedGasCostETH: profitData.estimatedGasCost,
        slippageTolerance: profitData.slippageTolerance,
        profitAfterSlippage: profitData.profitAfterSlippage
      } : null
    }

    return await this.logShadowTrade(tradeData)
  }

  /**
   * Generate summary statistics from shadow trades
   */
  async getSummaryStats(days = 1) {
    const stats = {
      totalTrades: 0,
      successful: 0,
      failed: 0,
      profitable: 0,
      unprofitable: 0,
      totalGrossProfit: 0n,
      totalNetProfit: 0n,
      avgRoi: 0,
      successRate: 0,
      profitabilityRate: 0
    }

    // Read logs from the last N days
    const now = new Date()
    const daysToCheck = []
    
    for (let i = 0; i < days; i++) {
      const date = new Date(now)
      date.setDate(date.getDate() - i)
      daysToCheck.push(date.toISOString().split('T')[0])
    }

    for (const date of daysToCheck) {
      const dailyLogPath = path.join(this.logPath, `daily-${date}.jsonl`)
      
      if (fs.existsSync(dailyLogPath)) {
        const content = fs.readFileSync(dailyLogPath, 'utf8')
        const lines = content.trim().split('\n').filter(line => line)
        
        for (const line of lines) {
          try {
            const trade = JSON.parse(line)
            stats.totalTrades++
            
            if (trade.callStaticResults?.every(r => r.success)) {
              stats.successful++
            } else {
              stats.failed++
            }
            
            if (trade.profitability?.profitableAfterGas) {
              stats.profitable++
              stats.totalGrossProfit += BigInt(trade.profitability.grossProfit)
              stats.totalNetProfit += BigInt(trade.profitability.netProfit)
            } else {
              stats.unprofitable++
            }
          } catch (e) {
            console.error('Error parsing shadow trade log:', e.message)
          }
        }
      }
    }

    if (stats.totalTrades > 0) {
      stats.successRate = (stats.successful / stats.totalTrades * 100).toFixed(2)
      stats.profitabilityRate = (stats.profitable / stats.totalTrades * 100).toFixed(2)
    }

    return stats
  }

  /**
   * Print summary to console
   */
  async printSummary(days = 1) {
    const stats = await this.getSummaryStats(days)
    
    console.log('\n' + '═'.repeat(80))
    console.log(`📊 SHADOW TRADE SUMMARY (Last ${days} day${days > 1 ? 's' : ''})`)
    console.log('═'.repeat(80))
    console.log(`Total Trades:        ${stats.totalTrades}`)
    console.log(`✅ Successful:       ${stats.successful} (${stats.successRate}%)`)
    console.log(`❌ Failed:           ${stats.failed}`)
    console.log(`💰 Profitable:       ${stats.profitable} (${stats.profitabilityRate}%)`)
    console.log(`📉 Unprofitable:     ${stats.unprofitable}`)
    console.log('═'.repeat(80) + '\n')
    
    return stats
  }
}

module.exports = new ShadowTradeLogger()
