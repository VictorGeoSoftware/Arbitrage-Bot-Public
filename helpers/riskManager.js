/**
 * Risk Manager
 * 
 * Manages risk limits per trading pair:
 * - Daily loss limits
 * - Consecutive loss tracking
 * - Position sizing based on risk
 * - Pair-level circuit breakers
 */

const EventEmitter = require('events')
const fs = require('fs')
const path = require('path')

// Default configuration
const DEFAULT_CONFIG = {
  // Default max daily loss per pair in ETH
  defaultMaxDailyLoss: 0.5,
  // Default max consecutive losses before pausing
  defaultMaxConsecutiveLosses: 3,
  // Reset time for daily limits (UTC hour)
  dailyResetHour: 0,
  // Persist state to disk
  persistState: true,
  // State file path
  stateFilePath: path.join(__dirname, '../data/risk-state.json')
}

class RiskManager extends EventEmitter {
  constructor(config = {}) {
    super()
    this.config = { ...DEFAULT_CONFIG, ...config }
    
    // Per-pair risk state
    this.pairState = new Map()
    
    // Per-pair risk limits (can be customized per pair)
    this.pairLimits = new Map()
    
    // Last reset date
    this.lastResetDate = null
    
    // Load persisted state
    this._loadState()
    
    // Check for daily reset
    this._checkDailyReset()
  }

  /**
   * Set risk limits for a specific pair
   * @param {string} pairName - Trading pair name
   * @param {Object} limits - Risk limits
   */
  setPairLimits(pairName, limits) {
    this.pairLimits.set(pairName, {
      maxDailyLoss: limits.maxDailyLoss || this.config.defaultMaxDailyLoss,
      maxConsecutiveLosses: limits.maxConsecutiveLosses || this.config.defaultMaxConsecutiveLosses
    })
    console.log(`⚠️ [Risk] ${pairName}: Limits set - maxDailyLoss: ${limits.maxDailyLoss || this.config.defaultMaxDailyLoss} ETH, maxConsecutiveLosses: ${limits.maxConsecutiveLosses || this.config.defaultMaxConsecutiveLosses}`)
  }

  /**
   * Get risk limits for a pair
   * @param {string} pairName - Trading pair name
   * @returns {Object} Risk limits
   */
  getPairLimits(pairName) {
    return this.pairLimits.get(pairName) || {
      maxDailyLoss: this.config.defaultMaxDailyLoss,
      maxConsecutiveLosses: this.config.defaultMaxConsecutiveLosses
    }
  }

  /**
   * Record a trade result
   * @param {string} pairName - Trading pair name
   * @param {number} profitLoss - Profit/loss in ETH (negative for loss)
   * @param {Object} tradeDetails - Optional trade details
   * @returns {Object} { allowed, reason }
   */
  recordTrade(pairName, profitLoss, tradeDetails = {}) {
    this._checkDailyReset()
    
    const state = this._getOrCreateState(pairName)
    const limits = this.getPairLimits(pairName)
    
    // Update state
    state.dailyPnL += profitLoss
    state.totalTrades++
    state.lastTradeTime = Date.now()
    
    if (profitLoss < 0) {
      state.consecutiveLosses++
      state.dailyLosses++
      state.totalLosses++
    } else {
      state.consecutiveLosses = 0
      state.dailyWins++
      state.totalWins++
    }
    
    // Check limits
    const limitCheck = this._checkLimits(pairName, state, limits)
    
    if (!limitCheck.allowed) {
      state.paused = true
      state.pauseReason = limitCheck.reason
      state.pausedAt = Date.now()
      
      console.log(`🛑 [Risk] ${pairName}: PAUSED - ${limitCheck.reason}`)
      this.emit('pair-paused', { pairName, reason: limitCheck.reason, state })
    }
    
    this.pairState.set(pairName, state)
    this._persistState()
    
    return limitCheck
  }

  /**
   * Check if trading is allowed for a pair
   * @param {string} pairName - Trading pair name
   * @returns {Object} { allowed, reason }
   */
  canTrade(pairName) {
    this._checkDailyReset()
    
    const state = this.pairState.get(pairName)
    
    if (!state) {
      return { allowed: true, reason: 'No risk state yet' }
    }
    
    if (state.paused) {
      return { allowed: false, reason: state.pauseReason || 'Pair is paused' }
    }
    
    const limits = this.getPairLimits(pairName)
    return this._checkLimits(pairName, state, limits)
  }

  /**
   * Resume trading for a paused pair
   * @param {string} pairName - Trading pair name
   * @param {boolean} resetConsecutive - Whether to reset consecutive loss counter
   */
  resumePair(pairName, resetConsecutive = true) {
    const state = this.pairState.get(pairName)
    
    if (!state) {
      return
    }
    
    state.paused = false
    state.pauseReason = null
    state.pausedAt = null
    
    if (resetConsecutive) {
      state.consecutiveLosses = 0
    }
    
    this.pairState.set(pairName, state)
    this._persistState()
    
    console.log(`✅ [Risk] ${pairName}: RESUMED`)
    this.emit('pair-resumed', { pairName })
  }

  /**
   * Get risk state for a pair
   * @param {string} pairName - Trading pair name
   * @returns {Object} Risk state
   */
  getPairState(pairName) {
    return this.pairState.get(pairName) || this._createEmptyState()
  }

  /**
   * Get all pair states
   * @returns {Object} All pair states
   */
  getAllStates() {
    const result = {}
    for (const [pairName, state] of this.pairState) {
      result[pairName] = {
        ...state,
        limits: this.getPairLimits(pairName)
      }
    }
    return result
  }

  /**
   * Get summary statistics
   * @returns {Object} Summary stats
   */
  getSummary() {
    let totalPairs = 0
    let pausedPairs = 0
    let totalDailyPnL = 0
    let totalTrades = 0
    
    for (const [, state] of this.pairState) {
      totalPairs++
      if (state.paused) pausedPairs++
      totalDailyPnL += state.dailyPnL
      totalTrades += state.totalTrades
    }
    
    return {
      totalPairs,
      pausedPairs,
      activePairs: totalPairs - pausedPairs,
      totalDailyPnL: totalDailyPnL.toFixed(6),
      totalTrades,
      lastResetDate: this.lastResetDate
    }
  }

  /**
   * Reset state for a pair
   * @param {string} pairName - Trading pair name
   */
  resetPair(pairName) {
    this.pairState.delete(pairName)
    this._persistState()
    console.log(`🔄 [Risk] ${pairName}: State reset`)
  }

  /**
   * Reset all states
   */
  resetAll() {
    this.pairState.clear()
    this.lastResetDate = this._getDateString()
    this._persistState()
    console.log('🔄 [Risk] All states reset')
  }

  // Private methods

  _getOrCreateState(pairName) {
    if (!this.pairState.has(pairName)) {
      return this._createEmptyState()
    }
    return this.pairState.get(pairName)
  }

  _createEmptyState() {
    return {
      dailyPnL: 0,
      consecutiveLosses: 0,
      dailyWins: 0,
      dailyLosses: 0,
      totalTrades: 0,
      totalWins: 0,
      totalLosses: 0,
      paused: false,
      pauseReason: null,
      pausedAt: null,
      lastTradeTime: null
    }
  }

  _checkLimits(pairName, state, limits) {
    // Check daily loss limit
    if (state.dailyPnL < -limits.maxDailyLoss) {
      return {
        allowed: false,
        reason: `Daily loss limit exceeded: ${state.dailyPnL.toFixed(4)} ETH (limit: -${limits.maxDailyLoss} ETH)`
      }
    }
    
    // Check consecutive losses
    if (state.consecutiveLosses >= limits.maxConsecutiveLosses) {
      return {
        allowed: false,
        reason: `Max consecutive losses: ${state.consecutiveLosses} (limit: ${limits.maxConsecutiveLosses})`
      }
    }
    
    return { allowed: true, reason: 'Within risk limits' }
  }

  _checkDailyReset() {
    const today = this._getDateString()
    
    if (this.lastResetDate !== today) {
      console.log(`📅 [Risk] Daily reset: ${this.lastResetDate} → ${today}`)
      
      // Reset daily counters for all pairs
      for (const [pairName, state] of this.pairState) {
        state.dailyPnL = 0
        state.dailyWins = 0
        state.dailyLosses = 0
        
        // Optionally unpause pairs that were paused due to daily limits
        if (state.paused && state.pauseReason?.includes('Daily loss limit')) {
          state.paused = false
          state.pauseReason = null
          state.pausedAt = null
          console.log(`✅ [Risk] ${pairName}: Auto-resumed after daily reset`)
        }
        
        this.pairState.set(pairName, state)
      }
      
      this.lastResetDate = today
      this._persistState()
      this.emit('daily-reset', { date: today })
    }
  }

  _getDateString() {
    const now = new Date()
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`
  }

  _persistState() {
    if (!this.config.persistState) return
    
    try {
      const dir = path.dirname(this.config.stateFilePath)
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true })
      }
      
      const data = {
        lastResetDate: this.lastResetDate,
        pairState: Object.fromEntries(this.pairState),
        pairLimits: Object.fromEntries(this.pairLimits),
        savedAt: new Date().toISOString()
      }
      
      fs.writeFileSync(this.config.stateFilePath, JSON.stringify(data, null, 2))
    } catch (error) {
      console.error(`[Risk] Failed to persist state: ${error.message}`)
    }
  }

  _loadState() {
    if (!this.config.persistState) return
    
    try {
      if (fs.existsSync(this.config.stateFilePath)) {
        const data = JSON.parse(fs.readFileSync(this.config.stateFilePath, 'utf8'))
        
        this.lastResetDate = data.lastResetDate
        this.pairState = new Map(Object.entries(data.pairState || {}))
        this.pairLimits = new Map(Object.entries(data.pairLimits || {}))
        
        console.log(`[Risk] Loaded state from ${this.config.stateFilePath}`)
      }
    } catch (error) {
      console.error(`[Risk] Failed to load state: ${error.message}`)
    }
  }
}

// Singleton instance
let instance = null

/**
 * Get the singleton risk manager instance
 * @param {Object} config - Optional configuration
 * @returns {RiskManager}
 */
function getRiskManager(config = {}) {
  if (!instance) {
    instance = new RiskManager(config)
  }
  return instance
}

module.exports = {
  RiskManager,
  getRiskManager
}
