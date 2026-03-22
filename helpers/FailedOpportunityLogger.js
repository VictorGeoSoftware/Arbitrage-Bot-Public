/**
 * FailedOpportunityLogger - Saves detailed JSON snapshots of failed opportunities
 * 
 * These snapshots can be used for:
 * - Debugging why specific opportunities failed
 * - Creating unit tests to replay failures
 * - Analyzing patterns in rejections
 * 
 * @module helpers/FailedOpportunityLogger
 */

const fs = require('fs')
const path = require('path')

class FailedOpportunityLogger {
  constructor(options = {}) {
    this.basePath = options.basePath || path.join(__dirname, '../failedOpportunities')
    this.maxFilesPerDay = options.maxFilesPerDay || 1000
    this.enabled = options.enabled !== false
    
    // Track files created today
    this.todayCount = 0
    this.currentDate = this._getDateString()
    
    // Ensure base directory exists
    this._ensureDirectory(this.basePath)
  }

  /**
   * Get current date as YYYY-MM-DD string
   * @private
   */
  _getDateString(date = new Date()) {
    return date.toISOString().split('T')[0]
  }

  /**
   * Ensure directory exists
   * @private
   */
  _ensureDirectory(dirPath) {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true })
    }
  }

  /**
   * Generate unique filename for a failed opportunity
   * @private
   */
  _generateFilename(pair, stage) {
    const timestamp = Date.now()
    const pairSafe = pair.replace(/\//g, '-')
    return `${pairSafe}_${timestamp}_${stage}.json`
  }

  /**
   * Reset daily counter if date changed
   * @private
   */
  _checkDateRollover() {
    const today = this._getDateString()
    if (today !== this.currentDate) {
      this.currentDate = today
      this.todayCount = 0
    }
  }

  /**
   * Save a failed opportunity snapshot
   * 
   * @param {Object} data - Failed opportunity data
   * @param {string} data.pair - Trading pair name
   * @param {Object} data.failure - Failure details
   * @param {Object} data.opportunity - Opportunity details
   * @param {Object} data.prices - Price data from all DEXes
   * @param {Object} data.thresholds - Applied thresholds
   * @param {Object} data.config - Config state at failure time
   * @param {Object} data.execution - Execution attempt details (if any)
   * @param {Object} data.pools - Pool information
   * @param {Object} data.error - Error details (if any)
   * @returns {string|null} Filename if saved, null if skipped
   */
  save(data) {
    if (!this.enabled) return null
    
    this._checkDateRollover()
    
    // Check daily limit
    if (this.todayCount >= this.maxFilesPerDay) {
      return null
    }
    
    try {
      // Create daily subdirectory
      const dailyDir = path.join(this.basePath, this.currentDate)
      this._ensureDirectory(dailyDir)
      
      // Generate filename
      const filename = this._generateFilename(
        data.pair?.name || data.pair || 'UNKNOWN',
        data.failure?.stage || 'UNKNOWN'
      )
      const filepath = path.join(dailyDir, filename)
      
      // Build complete snapshot
      const snapshot = this._buildSnapshot(data)
      
      // Write file
      fs.writeFileSync(
        filepath,
        JSON.stringify(snapshot, (_key, value) => (typeof value === 'bigint' ? value.toString() : value), 2)
      )
      
      this.todayCount++
      
      return filename
      
    } catch (error) {
      console.error(`[FailedOpportunityLogger] Failed to save: ${error.message}`)
      return null
    }
  }

  /**
   * Build complete snapshot object
   * @private
   */
  _buildSnapshot(data) {
    const timestamp = Date.now()
    const pairName = data.pair?.name || data.pair || 'UNKNOWN'
    const stage = data.failure?.stage || 'UNKNOWN'
    
    return {
      id: `${pairName.replace(/\//g, '-')}_${timestamp}_${stage}`,
      timestamp,
      timestampISO: new Date(timestamp).toISOString(),
      
      pair: this._normalizePair(data.pair),
      
      failure: {
        stage: data.failure?.stage || null,
        reason: data.failure?.reason || null,
        category: data.failure?.category || data.failure?.stage || null
      },
      
      opportunity: this._normalizeOpportunity(data.opportunity),
      
      prices: data.prices || {},
      
      thresholds: this._normalizeThresholds(data.thresholds),
      
      config: this._normalizeConfig(data.config),
      
      flashLoan: data.flashLoan || null,
      
      execution: this._normalizeExecution(data.execution),
      
      pools: data.pools || null,
      
      error: this._normalizeError(data.error),
      
      metadata: {
        botVersion: '3.0.0',
        network: 'arbitrum',
        blockNumber: data.blockNumber || null
      }
    }
  }

  /**
   * Normalize pair data
   * @private
   */
  _normalizePair(pair) {
    if (!pair) return null
    
    if (typeof pair === 'string') {
      return { name: pair }
    }
    
    return {
      name: pair.name || null,
      token0: pair.token0 ? {
        symbol: pair.token0.symbol || null,
        address: pair.token0.address || null,
        decimals: pair.token0.decimals || null
      } : null,
      token1: pair.token1 ? {
        symbol: pair.token1.symbol || null,
        address: pair.token1.address || null,
        decimals: pair.token1.decimals || null
      } : null
    }
  }

  /**
   * Normalize opportunity data
   * @private
   */
  _normalizeOpportunity(opp) {
    if (!opp) return null
    
    // Use camelCase field names to match frontend expectations
    return {
      spreadPercent: opp.spreadPercent || opp.spread_percent || opp.spread || null,
      buyDex: opp.buyDex || opp.buy_dex || null,
      sellDex: opp.sellDex || opp.sell_dex || null,
      buyPrice: opp.buyPrice?.toString() || opp.buy_price?.toString() || null,
      sellPrice: opp.sellPrice?.toString() || opp.sell_price?.toString() || null,
      buyFeeBps: opp.buyFeeBps || opp.buy_fee_bps || opp.buyFee || null,
      sellFeeBps: opp.sellFeeBps || opp.sell_fee_bps || opp.sellFee || null
    }
  }

  /**
   * Normalize thresholds data
   * @private
   */
  _normalizeThresholds(thresholds) {
    if (!thresholds) return null
    
    return {
      applied: thresholds.applied || thresholds.threshold || null,
      base: thresholds.base || null,
      gasMultiplier: thresholds.gasMultiplier || null,
      pairMultiplier: thresholds.pairMultiplier || null,
      calculation: thresholds.calculation || null,
      totalCosts: thresholds.totalCosts || null,
      absoluteMinimum: thresholds.absoluteMinimum || null,
      breakdown: thresholds.breakdown || null
    }
  }

  /**
   * Normalize config data
   * @private
   */
  _normalizeConfig(config) {
    if (!config) return null
    
    return {
      global: config.global ? {
        PRICE_DIFFERENCE: config.global.PRICE_DIFFERENCE || null,
        SLIPPAGE_TOLERANCE: config.global.SLIPPAGE_TOLERANCE || null,
        MIN_PROFIT_AFTER_SLIPPAGE: config.global.MIN_PROFIT_AFTER_SLIPPAGE || null,
        GAS_LIMIT: config.global.GAS_LIMIT || null,
        FLASH_LOAN_MAX_UTILIZATION: config.global.FLASH_LOAN_MAX_UTILIZATION || null
      } : null,
      pair: config.pair || null,
      assistant: config.assistant ? {
        regime: config.assistant.regime || null,
        gasTier: config.assistant.gasTier || null,
        gasMultiplier: config.assistant.gasMultiplier || null,
        tradingEnabled: config.assistant.tradingEnabled,
        positionLimitMultiplier: config.assistant.positionLimitMultiplier || null
      } : null
    }
  }

  /**
   * Normalize execution data
   * @private
   */
  _normalizeExecution(execution) {
    if (!execution) return null
    
    return {
      routeValidation: execution.routeValidation || null,
      liquidityCheck: execution.liquidityCheck || null,
      quoterResult: execution.quoterResult || null,
      callStaticResult: execution.callStaticResult || null,
      gasEstimate: execution.gasEstimate || null,
      estimatedProfit: execution.estimatedProfit || null
    }
  }

  /**
   * Normalize error data
   * @private
   */
  _normalizeError(error) {
    if (!error) return null
    
    if (error instanceof Error) {
      return {
        message: error.message,
        code: error.code || null,
        stack: error.stack || null
      }
    }
    
    return {
      message: error.message || String(error),
      code: error.code || null,
      data: error.data || null,
      reason: error.reason || null,
      decodedReason: error.decodedReason || null
    }
  }

  /**
   * Get list of failed opportunity files
   * 
   * @param {Object} options - Query options
   * @param {string} options.date - Date string (YYYY-MM-DD), default: today
   * @param {string} options.pair - Filter by pair name
   * @param {string} options.stage - Filter by failure stage
   * @param {number} options.limit - Max files to return
   * @returns {Array} List of file info objects
   */
  list(options = {}) {
    const date = options.date || this._getDateString()
    const dailyDir = path.join(this.basePath, date)

    try {
      const fileInfos = []

      if (fs.existsSync(dailyDir)) {
        for (const filename of fs.readdirSync(dailyDir)) {
          if (!filename.endsWith('.json')) continue
          const parts = filename.replace('.json', '').split('_')
          fileInfos.push({
            filename,
            pair: parts[0]?.replace(/-/g, '/'),
            timestamp: parseInt(parts[1]) || 0,
            stage: parts[2] || 'UNKNOWN',
            path: path.join(dailyDir, filename)
          })
        }
      }

      if (fs.existsSync(this.basePath)) {
        for (const filename of fs.readdirSync(this.basePath)) {
          if (!filename.endsWith('.json')) continue
          const fullPath = path.join(this.basePath, filename)
          try {
            if (!fs.statSync(fullPath).isFile()) continue
          } catch {
            continue
          }

          const parts = filename.replace('.json', '').split('_')
          fileInfos.push({
            filename,
            pair: parts[0]?.replace(/-/g, '/'),
            timestamp: parseInt(parts[1]) || 0,
            stage: parts[2] || 'UNKNOWN',
            path: fullPath
          })
        }
      }

      let files = fileInfos.sort((a, b) => b.timestamp - a.timestamp)
      
      // Apply filters
      if (options.pair) {
        const pairFilter = options.pair.replace(/\//g, '-').toLowerCase()
        files = files.filter(f => f.pair.toLowerCase().includes(pairFilter))
      }
      
      if (options.stage) {
        files = files.filter(f => f.stage === options.stage)
      }
      
      if (options.limit) {
        files = files.slice(0, options.limit)
      }
      
      return files
      
    } catch (error) {
      console.error(`[FailedOpportunityLogger] Failed to list files: ${error.message}`)
      return []
    }
  }

  /**
   * Get a specific failed opportunity by filename or path
   * 
   * @param {string} filenameOrPath - Filename or full path
   * @param {string} date - Date string if only filename provided
   * @returns {Object|null} Parsed snapshot or null
   */
  get(filenameOrPath, date = null) {
    try {
      let filepath = filenameOrPath
      
      // If just filename, construct full path
      if (!filenameOrPath.includes('/')) {
        const dateDir = date || this._getDateString()
        const datedPath = path.join(this.basePath, dateDir, filenameOrPath)
        filepath = fs.existsSync(datedPath) ? datedPath : path.join(this.basePath, filenameOrPath)
      }
      
      if (!fs.existsSync(filepath)) {
        return null
      }
      
      const content = fs.readFileSync(filepath, 'utf8')
      return JSON.parse(content)
      
    } catch (error) {
      console.error(`[FailedOpportunityLogger] Failed to read file: ${error.message}`)
      return null
    }
  }

  /**
   * Get available dates with failure counts
   * 
   * @returns {Array} List of { date, count } objects
   */
  getAvailableDates() {
    try {
      if (!fs.existsSync(this.basePath)) {
        return []
      }

      const countsByDate = new Map()

      for (const name of fs.readdirSync(this.basePath)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(name)) continue
        const dailyDir = path.join(this.basePath, name)
        try {
          const count = fs.readdirSync(dailyDir).filter(f => f.endsWith('.json')).length
          countsByDate.set(name, (countsByDate.get(name) || 0) + count)
        } catch {
          // ignore
        }
      }

      for (const filename of fs.readdirSync(this.basePath)) {
        if (!filename.endsWith('.json')) continue
        const fullPath = path.join(this.basePath, filename)
        try {
          if (!fs.statSync(fullPath).isFile()) continue
        } catch {
          continue
        }

        const parts = filename.replace('.json', '').split('_')
        const ts = parseInt(parts[1])
        if (!isFinite(ts) || ts <= 0) continue
        const date = this._getDateString(new Date(ts))
        countsByDate.set(date, (countsByDate.get(date) || 0) + 1)
      }

      return Array.from(countsByDate.entries())
        .map(([date, count]) => ({ date, count }))
        .sort((a, b) => b.date.localeCompare(a.date))
      
    } catch (error) {
      console.error(`[FailedOpportunityLogger] Failed to get dates: ${error.message}`)
      return []
    }
  }

  /**
   * Get summary statistics for a date
   * 
   * @param {string} date - Date string (YYYY-MM-DD)
   * @returns {Object} Summary statistics
   */
  getSummary(date = null) {
    const targetDate = date || this._getDateString()
    const files = this.list({ date: targetDate })
    
    const summary = {
      date: targetDate,
      total: files.length,
      byStage: {},
      byPair: {}
    }
    
    for (const file of files) {
      // Count by stage
      summary.byStage[file.stage] = (summary.byStage[file.stage] || 0) + 1
      
      // Count by pair
      summary.byPair[file.pair] = (summary.byPair[file.pair] || 0) + 1
    }
    
    return summary
  }

  /**
   * Delete old failure snapshots
   * 
   * @param {number} daysToKeep - Number of days to keep (default: 7)
   * @returns {number} Number of files deleted
   */
  cleanup(daysToKeep = 7) {
    try {
      if (!fs.existsSync(this.basePath)) {
        return 0
      }
      
      const cutoffDate = new Date()
      cutoffDate.setDate(cutoffDate.getDate() - daysToKeep)
      const cutoffString = this._getDateString(cutoffDate)
      
      let deletedCount = 0
      
      const dates = fs.readdirSync(this.basePath)
        .filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name))
      
      for (const date of dates) {
        if (date < cutoffString) {
          const dailyDir = path.join(this.basePath, date)
          const files = fs.readdirSync(dailyDir)
          
          for (const file of files) {
            fs.unlinkSync(path.join(dailyDir, file))
            deletedCount++
          }
          
          fs.rmdirSync(dailyDir)
        }
      }

      const rootFiles = fs.readdirSync(this.basePath)
        .filter(name => name.endsWith('.json'))

      for (const filename of rootFiles) {
        const fullPath = path.join(this.basePath, filename)
        try {
          if (!fs.statSync(fullPath).isFile()) continue
        } catch {
          continue
        }

        const parts = filename.replace('.json', '').split('_')
        const ts = parseInt(parts[1])
        if (!isFinite(ts) || ts <= 0) continue

        const date = this._getDateString(new Date(ts))
        if (date < cutoffString) {
          fs.unlinkSync(fullPath)
          deletedCount++
        }
      }
      
      console.log(`[FailedOpportunityLogger] Cleaned up ${deletedCount} old snapshots`)
      return deletedCount
      
    } catch (error) {
      console.error(`[FailedOpportunityLogger] Cleanup failed: ${error.message}`)
      return 0
    }
  }

  /**
   * Export failures as test fixtures
   * 
   * @param {Object} options - Export options
   * @param {string} options.outputPath - Output directory
   * @param {string} options.date - Date to export
   * @param {string} options.stage - Filter by stage
   * @returns {number} Number of fixtures exported
   */
  exportAsFixtures(options = {}) {
    const outputPath = options.outputPath || path.join(__dirname, '../tests/fixtures/failures')
    const files = this.list(options)
    
    this._ensureDirectory(outputPath)
    
    let exported = 0
    
    for (const file of files) {
      const snapshot = this.get(file.path)
      if (snapshot) {
        const fixturePath = path.join(outputPath, file.filename)
        fs.writeFileSync(fixturePath, JSON.stringify(snapshot, null, 2))
        exported++
      }
    }
    
    console.log(`[FailedOpportunityLogger] Exported ${exported} fixtures to ${outputPath}`)
    return exported
  }
}

// Export singleton instance
const failedOpportunityLogger = new FailedOpportunityLogger()

module.exports = failedOpportunityLogger
module.exports.FailedOpportunityLogger = FailedOpportunityLogger
