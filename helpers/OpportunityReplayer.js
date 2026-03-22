/**
 * OpportunityReplayer - Replay failed opportunities for testing and validation
 * 
 * This utility allows replaying failed opportunity snapshots to:
 * 1. Test fixes for specific failure scenarios
 * 2. Validate that threshold/config changes would have allowed the trade
 * 3. Analyze patterns in failed opportunities
 * 4. Create regression tests from real failure cases
 * 
 * Usage:
 *   const replayer = new OpportunityReplayer()
 *   const result = await replayer.replay(snapshot, { overrideConfig: {...} })
 */

const path = require('path')
const fs = require('fs')

class OpportunityReplayer {
  constructor(options = {}) {
    this.failedOpportunityLogger = options.failedOpportunityLogger || null
    this.dynamicConfig = options.dynamicConfig || null
    this.verbose = options.verbose || false
  }

  /**
   * Replay a failed opportunity snapshot
   * 
   * @param {Object} snapshot - The failed opportunity snapshot
   * @param {Object} options - Replay options
   * @param {Object} options.overrideConfig - Config overrides to test
   * @param {Object} options.overrideThresholds - Threshold overrides to test
   * @param {boolean} options.dryRun - If true, only simulate without actual validation
   * @returns {Object} Replay result with analysis
   */
  async replay(snapshot, options = {}) {
    const startTime = Date.now()
    
    // Validate snapshot structure
    const validation = this.validateSnapshot(snapshot)
    if (!validation.valid) {
      return {
        success: false,
        error: 'Invalid snapshot',
        details: validation.errors,
        duration: Date.now() - startTime
      }
    }

    // Extract key data from snapshot
    const {
      pair,
      failure,
      opportunity,
      thresholds,
      config,
      prices,
      flashLoan,
      execution
    } = snapshot

    // Apply overrides
    const effectiveConfig = this._mergeConfig(config, options.overrideConfig)
    const effectiveThresholds = this._mergeThresholds(thresholds, options.overrideThresholds)

    // Analyze what would happen with current/overridden settings
    const analysis = this._analyzeOpportunity({
      pair,
      failure,
      opportunity,
      thresholds: effectiveThresholds,
      config: effectiveConfig,
      prices,
      flashLoan,
      execution
    })

    // Determine if the trade would pass now
    const wouldPass = this._evaluateWouldPass(analysis, failure)

    return {
      success: true,
      snapshotId: snapshot.id,
      originalFailure: {
        stage: failure.stage,
        reason: failure.reason,
        category: failure.category
      },
      analysis,
      wouldPassNow: wouldPass.pass,
      wouldPassReason: wouldPass.reason,
      configChangesNeeded: wouldPass.pass ? null : this._suggestConfigChanges(analysis, failure),
      duration: Date.now() - startTime
    }
  }

  /**
   * Replay multiple snapshots and aggregate results
   * 
   * @param {Array} snapshots - Array of snapshots to replay
   * @param {Object} options - Replay options
   * @returns {Object} Aggregated replay results
   */
  async replayBatch(snapshots, options = {}) {
    const results = []
    const summary = {
      total: snapshots.length,
      wouldPassNow: 0,
      stillFailing: 0,
      byStage: {},
      byPair: {}
    }

    for (const snapshot of snapshots) {
      const result = await this.replay(snapshot, options)
      results.push(result)

      if (result.success) {
        if (result.wouldPassNow) {
          summary.wouldPassNow++
        } else {
          summary.stillFailing++
        }

        // Track by stage
        const stage = result.originalFailure.stage
        summary.byStage[stage] = summary.byStage[stage] || { total: 0, wouldPass: 0 }
        summary.byStage[stage].total++
        if (result.wouldPassNow) summary.byStage[stage].wouldPass++

        // Track by pair
        const pairName = snapshot.pair?.name || 'Unknown'
        summary.byPair[pairName] = summary.byPair[pairName] || { total: 0, wouldPass: 0 }
        summary.byPair[pairName].total++
        if (result.wouldPassNow) summary.byPair[pairName].wouldPass++
      }
    }

    return { results, summary }
  }

  /**
   * Load and replay snapshots from a date
   * 
   * @param {string} date - Date string (YYYY-MM-DD)
   * @param {Object} options - Replay options including filters
   * @returns {Object} Replay results
   */
  async replayFromDate(date, options = {}) {
    if (!this.failedOpportunityLogger) {
      throw new Error('FailedOpportunityLogger not configured')
    }

    const files = this.failedOpportunityLogger.list({
      date,
      pair: options.filterPair,
      stage: options.filterStage,
      limit: options.limit
    })

    const snapshots = files
      .map(f => this.failedOpportunityLogger.get(f.filename, date))
      .filter(s => s !== null)

    return this.replayBatch(snapshots, options)
  }

  /**
   * Validate snapshot structure
   * 
   * @param {Object} snapshot - Snapshot to validate
   * @returns {Object} Validation result
   */
  validateSnapshot(snapshot) {
    const errors = []

    if (!snapshot) {
      errors.push('Snapshot is null or undefined')
      return { valid: false, errors }
    }

    if (!snapshot.id) {
      errors.push('Missing snapshot ID')
    }

    if (!snapshot.pair) {
      errors.push('Missing pair data')
    }

    if (!snapshot.failure) {
      errors.push('Missing failure data')
    } else {
      if (!snapshot.failure.stage) {
        errors.push('Missing failure stage')
      }
    }

    return {
      valid: errors.length === 0,
      errors
    }
  }

  /**
   * Analyze opportunity with given parameters
   * @private
   */
  _analyzeOpportunity({ pair, failure, opportunity, thresholds, config, prices, flashLoan, execution }) {
    const analysis = {
      pair: pair?.name || 'Unknown',
      originalSpread: opportunity?.spreadPercent || null,
      
      // Threshold analysis
      thresholdAnalysis: {
        appliedThreshold: thresholds?.applied || null,
        baseThreshold: thresholds?.base || null,
        gasMultiplier: thresholds?.gasMultiplier || 1.0,
        pairMultiplier: thresholds?.pairMultiplier || 1.0,
        spreadVsThreshold: null,
        margin: null
      },
      
      // Profitability analysis
      profitabilityAnalysis: {
        estimatedProfit: null,
        slippageTolerance: config?.global?.SLIPPAGE_TOLERANCE || 0.5,
        minProfitRequired: config?.global?.MIN_PROFIT_AFTER_SLIPPAGE || 0.1,
        flashLoanFee: config?.global?.BALANCER_FLASH_LOAN_FEE || 0,
        profitAfterCosts: null
      },
      
      // Liquidity analysis
      liquidityAnalysis: {
        flashLoanAmount: flashLoan?.amount || null,
        poolUtilization: execution?.liquidityCheck?.utilizationPercent || null,
        maxUtilization: 30 // Default max utilization
      },
      
      // Execution analysis
      executionAnalysis: {
        quoterPassed: execution?.quoterResult?.success || null,
        callStaticPassed: execution?.callStaticResult?.success || null,
        gasEstimate: execution?.gasEstimate || null
      }
    }

    // Calculate spread vs threshold
    if (analysis.originalSpread !== null && analysis.thresholdAnalysis.appliedThreshold !== null) {
      analysis.thresholdAnalysis.spreadVsThreshold = 
        analysis.originalSpread - analysis.thresholdAnalysis.appliedThreshold
      analysis.thresholdAnalysis.margin = 
        (analysis.thresholdAnalysis.spreadVsThreshold / analysis.thresholdAnalysis.appliedThreshold * 100).toFixed(2)
    }

    // Calculate profit after costs
    if (analysis.originalSpread !== null) {
      const { slippageTolerance, flashLoanFee } = analysis.profitabilityAnalysis
      analysis.profitabilityAnalysis.profitAfterCosts = 
        analysis.originalSpread - slippageTolerance - flashLoanFee
    }

    return analysis
  }

  /**
   * Evaluate if the opportunity would pass with current analysis
   * @private
   */
  _evaluateWouldPass(analysis, failure) {
    const stage = failure.stage?.toUpperCase()

    switch (stage) {
      case 'THRESHOLD':
        // Would pass if spread > threshold
        if (analysis.thresholdAnalysis.spreadVsThreshold !== null) {
          const wouldPass = analysis.thresholdAnalysis.spreadVsThreshold > 0
          return {
            pass: wouldPass,
            reason: wouldPass 
              ? `Spread (${analysis.originalSpread}%) now exceeds threshold (${analysis.thresholdAnalysis.appliedThreshold}%)`
              : `Spread (${analysis.originalSpread}%) still below threshold (${analysis.thresholdAnalysis.appliedThreshold}%)`
          }
        }
        break

      case 'PROFITABILITY':
        // Would pass if profit after costs > min required
        if (analysis.profitabilityAnalysis.profitAfterCosts !== null) {
          const wouldPass = analysis.profitabilityAnalysis.profitAfterCosts >= 
                           analysis.profitabilityAnalysis.minProfitRequired
          return {
            pass: wouldPass,
            reason: wouldPass
              ? `Profit after costs (${analysis.profitabilityAnalysis.profitAfterCosts.toFixed(3)}%) meets minimum (${analysis.profitabilityAnalysis.minProfitRequired}%)`
              : `Profit after costs (${analysis.profitabilityAnalysis.profitAfterCosts.toFixed(3)}%) below minimum (${analysis.profitabilityAnalysis.minProfitRequired}%)`
          }
        }
        break

      case 'LIQUIDITY':
        // Would pass if utilization < max
        if (analysis.liquidityAnalysis.poolUtilization !== null) {
          const wouldPass = analysis.liquidityAnalysis.poolUtilization < 
                           analysis.liquidityAnalysis.maxUtilization
          return {
            pass: wouldPass,
            reason: wouldPass
              ? `Pool utilization (${analysis.liquidityAnalysis.poolUtilization}%) within limit (${analysis.liquidityAnalysis.maxUtilization}%)`
              : `Pool utilization (${analysis.liquidityAnalysis.poolUtilization}%) exceeds limit (${analysis.liquidityAnalysis.maxUtilization}%)`
          }
        }
        break

      case 'QUOTER':
      case 'EXECUTION':
        // These require actual on-chain validation, can't determine from snapshot alone
        return {
          pass: false,
          reason: `${stage} failures require on-chain validation to determine if they would pass now`
        }
    }

    return {
      pass: false,
      reason: 'Unable to determine - insufficient data in snapshot'
    }
  }

  /**
   * Suggest config changes that would allow the trade to pass
   * @private
   */
  _suggestConfigChanges(analysis, failure) {
    const suggestions = []
    const stage = failure.stage?.toUpperCase()

    switch (stage) {
      case 'THRESHOLD':
        if (analysis.thresholdAnalysis.spreadVsThreshold !== null && 
            analysis.thresholdAnalysis.spreadVsThreshold < 0) {
          const currentThreshold = analysis.thresholdAnalysis.appliedThreshold
          const spread = analysis.originalSpread
          const suggestedThreshold = (spread * 0.9).toFixed(3) // 10% below spread
          
          suggestions.push({
            setting: 'PRICE_DIFFERENCE',
            currentValue: currentThreshold,
            suggestedValue: parseFloat(suggestedThreshold),
            reason: `Lower threshold to ${suggestedThreshold}% to capture ${spread}% spreads`
          })
        }
        break

      case 'PROFITABILITY':
        if (analysis.profitabilityAnalysis.profitAfterCosts !== null &&
            analysis.profitabilityAnalysis.profitAfterCosts < analysis.profitabilityAnalysis.minProfitRequired) {
          const currentMin = analysis.profitabilityAnalysis.minProfitRequired
          const profitAfterCosts = analysis.profitabilityAnalysis.profitAfterCosts
          
          if (profitAfterCosts > 0) {
            suggestions.push({
              setting: 'MIN_PROFIT_AFTER_SLIPPAGE',
              currentValue: currentMin,
              suggestedValue: parseFloat((profitAfterCosts * 0.9).toFixed(3)),
              reason: `Lower minimum profit requirement to capture this opportunity`
            })
          }
          
          suggestions.push({
            setting: 'SLIPPAGE_TOLERANCE',
            currentValue: analysis.profitabilityAnalysis.slippageTolerance,
            suggestedValue: parseFloat((analysis.profitabilityAnalysis.slippageTolerance * 0.8).toFixed(3)),
            reason: `Reduce slippage tolerance to improve profit margin`
          })
        }
        break

      case 'LIQUIDITY':
        if (analysis.liquidityAnalysis.poolUtilization !== null &&
            analysis.liquidityAnalysis.poolUtilization >= analysis.liquidityAnalysis.maxUtilization) {
          suggestions.push({
            setting: 'FLASH_LOAN_MAX_UTILIZATION',
            currentValue: analysis.liquidityAnalysis.maxUtilization,
            suggestedValue: Math.ceil(analysis.liquidityAnalysis.poolUtilization * 1.1),
            reason: `Increase max utilization to allow this trade size`
          })
          
          suggestions.push({
            setting: 'flashLoanAmount',
            currentValue: analysis.liquidityAnalysis.flashLoanAmount,
            suggestedValue: 'Reduce flash loan amount',
            reason: `Use smaller trade size to stay within liquidity limits`
          })
        }
        break
    }

    return suggestions.length > 0 ? suggestions : null
  }

  /**
   * Merge config with overrides
   * @private
   */
  _mergeConfig(original, overrides) {
    if (!overrides) return original
    
    return {
      global: {
        ...(original?.global || {}),
        ...(overrides.global || {})
      },
      pair: {
        ...(original?.pair || {}),
        ...(overrides.pair || {})
      },
      assistant: {
        ...(original?.assistant || {}),
        ...(overrides.assistant || {})
      }
    }
  }

  /**
   * Merge thresholds with overrides
   * @private
   */
  _mergeThresholds(original, overrides) {
    if (!overrides) return original
    
    return {
      ...(original || {}),
      ...overrides
    }
  }

  /**
   * Create a test fixture from a snapshot
   * 
   * @param {Object} snapshot - The snapshot to convert
   * @param {string} testName - Name for the test
   * @returns {Object} Test fixture object
   */
  createTestFixture(snapshot, testName) {
    return {
      name: testName,
      description: `Replay test for ${snapshot.pair?.name || 'Unknown'} - ${snapshot.failure?.stage || 'Unknown'} failure`,
      createdFrom: snapshot.id,
      createdAt: new Date().toISOString(),
      
      input: {
        pair: snapshot.pair,
        opportunity: snapshot.opportunity,
        prices: snapshot.prices,
        thresholds: snapshot.thresholds,
        config: snapshot.config,
        flashLoan: snapshot.flashLoan
      },
      
      expectedFailure: {
        stage: snapshot.failure?.stage,
        reason: snapshot.failure?.reason,
        category: snapshot.failure?.category
      },
      
      metadata: snapshot.metadata
    }
  }

  /**
   * Export snapshots as test fixtures
   * 
   * @param {Array} snapshots - Snapshots to export
   * @param {string} outputPath - Path to write fixtures
   * @returns {number} Number of fixtures exported
   */
  exportAsFixtures(snapshots, outputPath) {
    if (!fs.existsSync(outputPath)) {
      fs.mkdirSync(outputPath, { recursive: true })
    }

    let count = 0
    for (const snapshot of snapshots) {
      const fixture = this.createTestFixture(
        snapshot,
        `replay_${snapshot.pair?.name?.replace(/\//g, '_') || 'unknown'}_${snapshot.failure?.stage || 'unknown'}_${count + 1}`
      )
      
      const filename = `${fixture.name}.json`
      fs.writeFileSync(
        path.join(outputPath, filename),
        JSON.stringify(fixture, null, 2)
      )
      count++
    }

    return count
  }
}

module.exports = { OpportunityReplayer }
