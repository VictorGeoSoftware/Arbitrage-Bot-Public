/**
 * LoggerService - Centralized logging with levels and formatting
 * 
 * Features:
 * - Log levels: DEBUG, INFO, WARN, ERROR
 * - Emoji prefixes for visual scanning
 * - Child loggers with prefixes
 * - Quiet mode for tests
 * - Minimal mode for production (heartbeat only)
 * - Analytics routing (logs to DB instead of console)
 * - Stats tracking
 * - Grouped/indented output
 * 
 * Environment Variables:
 * - LOG_LEVEL: DEBUG, INFO, WARN, ERROR, SILENT
 * - QUIET_MODE: true/false - Only show essential heartbeat logs
 * - LOG_TO_ANALYTICS: true/false - Route detailed logs to analytics DB
 */

// Log level hierarchy
const LEVELS = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
  SILENT: 4
}

// Message categories for filtering in quiet mode
const CATEGORIES = {
  HEARTBEAT: 'heartbeat',   // Essential status - always shown
  OPPORTUNITY: 'opportunity', // Opportunity detection - shown in quiet mode
  EXECUTION: 'execution',   // Trade execution - shown in quiet mode
  DETAIL: 'detail',         // Detailed info - hidden in quiet mode
  DEBUG: 'debug'            // Debug info - hidden in quiet mode
}

// Emoji prefixes for each type
const PREFIXES = {
  debug: '🔍',
  info: 'ℹ️ ',
  warn: '⚠️ ',
  error: '❌',
  success: '✅',
  trade: '💰',
  price: '📊',
  dex: '🔄',
  flash: '⚡',
  gas: '⛽',
  liquidity: '💧',
  event: '🔔',
  config: '⚙️',
  network: '📡',
  cache: '📦',
  time: '⏱️'
}

class LoggerService {
  static LEVELS = LEVELS
  static CATEGORIES = CATEGORIES

  constructor(options = {}) {
    this.level = options.level || 'INFO'
    this.prefix = options.prefix || ''
    this.quiet = options.quiet || false
    this.minimalMode = options.minimalMode || process.env.QUIET_MODE === 'true'
    this.logToAnalytics = options.logToAnalytics || process.env.LOG_TO_ANALYTICS === 'true'
    this.indentLevel = 0
    this.stats = {
      debug: 0,
      info: 0,
      warn: 0,
      error: 0,
      suppressed: 0
    }
    
    // Analytics integration (lazy loaded)
    this._analytics = null
  }

  /**
   * Get analytics integration (lazy load)
   * @private
   */
  _getAnalytics() {
    if (this._analytics === null && this.logToAnalytics) {
      try {
        this._analytics = require('./AnalyticsIntegration')
      } catch (e) {
        this._analytics = false // Mark as unavailable
      }
    }
    return this._analytics || null
  }

  /**
   * Check if a message at given level should be logged to console
   * @param {string} level - Log level
   * @param {string} category - Message category
   */
  _shouldLog(level, category = CATEGORIES.DETAIL) {
    if (this.quiet) return false
    if (LEVELS[level] < LEVELS[this.level]) return false
    
    // In minimal mode, only show heartbeat, opportunity, execution, and errors
    if (this.minimalMode) {
      if (category === CATEGORIES.DETAIL || category === CATEGORIES.DEBUG) {
        this.stats.suppressed++
        return false
      }
    }
    
    return true
  }

  /**
   * Format and output a log message
   * @param {string} level - Log level
   * @param {string} emoji - Emoji prefix
   * @param {string} message - Log message
   * @param {Object} context - Additional context
   * @param {string} category - Message category for filtering
   */
  _log(level, emoji, message, context = null, category = CATEGORIES.DETAIL) {
    // Always track stats
    if (this.stats[level.toLowerCase()] !== undefined) {
      this.stats[level.toLowerCase()]++
    }
    
    // Route to analytics if enabled (for detailed logs)
    if (this.logToAnalytics && category === CATEGORIES.DETAIL) {
      const analytics = this._getAnalytics()
      if (analytics) {
        analytics.logSystemEvent({
          eventType: 'LOG',
          severity: level,
          source: this.prefix || 'Logger',
          message: message,
          context: context instanceof Error ? { error: context.message } : context
        })
      }
    }
    
    // Check if should output to console
    if (!this._shouldLog(level, category)) return

    const indent = '  '.repeat(this.indentLevel)
    const prefix = this.prefix ? `${this.prefix} ` : ''
    let output = `${indent}${emoji} ${prefix}${message}`

    if (context) {
      if (context instanceof Error) {
        output += `\n${indent}   ${context.message}`
        if (context.stack) {
          output += `\n${indent}   ${context.stack.split('\n').slice(1, 3).join('\n' + indent + '   ')}`
        }
      } else if (typeof context === 'object') {
        const contextStr = Object.entries(context)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')
        output += ` (${contextStr})`
      } else {
        output += ` ${context}`
      }
    }

    console.log(output)
  }

  // Core log methods
  debug(message, context) {
    this._log('DEBUG', PREFIXES.debug, message, context, CATEGORIES.DEBUG)
  }

  info(message, context) {
    this._log('INFO', PREFIXES.info, message, context, CATEGORIES.DETAIL)
  }
  
  /**
   * Log a heartbeat message (always shown, even in minimal mode)
   * Use for essential status updates like "Bot running", "Connected", etc.
   */
  heartbeat(message, context) {
    this._log('INFO', '💓', message, context, CATEGORIES.HEARTBEAT)
  }
  
  /**
   * Log an opportunity detection (shown in minimal mode)
   */
  opportunity(message, context) {
    this._log('INFO', '🎯', message, context, CATEGORIES.OPPORTUNITY)
  }
  
  /**
   * Log an execution event (shown in minimal mode)
   */
  execution(message, context) {
    this._log('INFO', '🚀', message, context, CATEGORIES.EXECUTION)
  }
  
  /**
   * Log detailed info (hidden in minimal mode, routed to analytics)
   */
  detail(message, context) {
    this._log('INFO', '📝', message, context, CATEGORIES.DETAIL)
  }

  warn(message, context) {
    this._log('WARN', PREFIXES.warn, message, context, CATEGORIES.HEARTBEAT) // Always show warnings
  }

  error(message, context) {
    this._log('ERROR', PREFIXES.error, message, context, CATEGORIES.HEARTBEAT) // Always show errors
  }

  // Semantic log methods
  success(message, context) {
    this._log('INFO', PREFIXES.success, message, context, CATEGORIES.EXECUTION) // Success is important
  }

  trade(message, context) {
    this._log('INFO', PREFIXES.trade, message, context, CATEGORIES.EXECUTION) // Trades are important
  }

  price(pair, price, context) {
    const msg = `${pair}: ${price}`
    this._log('INFO', PREFIXES.price, msg, context, CATEGORIES.DETAIL) // Price details hidden in minimal
  }

  dex(dexName, message, context) {
    const msg = `[${dexName}] ${message}`
    this._log('INFO', PREFIXES.dex, msg, context, CATEGORIES.DETAIL) // DEX details hidden in minimal
  }

  flash(message, context) {
    this._log('INFO', PREFIXES.flash, message, context, CATEGORIES.EXECUTION) // Flash loan execution important
  }

  gas(message, context) {
    this._log('INFO', PREFIXES.gas, message, context, CATEGORIES.DETAIL) // Gas details hidden in minimal
  }

  liquidity(message, context) {
    this._log('INFO', PREFIXES.liquidity, message, context, CATEGORIES.DETAIL) // Liquidity details hidden
  }

  event(message, context) {
    this._log('INFO', PREFIXES.event, message, context, CATEGORIES.HEARTBEAT) // Events are important
  }

  config(message, context) {
    this._log('INFO', PREFIXES.config, message, context, CATEGORIES.HEARTBEAT) // Config changes important
  }

  network(message, context) {
    this._log('INFO', PREFIXES.network, message, context, CATEGORIES.HEARTBEAT) // Network status important
  }

  cache(message, context) {
    this._log('DEBUG', PREFIXES.cache, message, context, CATEGORIES.DEBUG) // Cache is debug
  }

  time(label, durationMs) {
    this._log('DEBUG', PREFIXES.time, `${label}: ${durationMs}ms`, null, CATEGORIES.DEBUG) // Timing is debug
  }

  /**
   * Set log level dynamically
   */
  setLevel(level) {
    if (LEVELS[level] !== undefined) {
      this.level = level
    }
  }

  /**
   * Create a child logger with a prefix
   */
  child(name) {
    const childPrefix = this.prefix ? `${this.prefix}[${name}]` : `[${name}]`
    const child = new LoggerService({
      level: this.level,
      prefix: childPrefix,
      quiet: this.quiet,
      minimalMode: this.minimalMode,
      logToAnalytics: this.logToAnalytics
    })
    return child
  }
  
  /**
   * Enable/disable minimal mode dynamically
   */
  setMinimalMode(enabled) {
    this.minimalMode = enabled
  }
  
  /**
   * Get count of suppressed messages
   */
  getSuppressedCount() {
    return this.stats.suppressed
  }

  /**
   * Start a log group (indented)
   */
  group(label) {
    if (!this._shouldLog('INFO')) return
    console.log(`${'  '.repeat(this.indentLevel)}┌─ ${label}`)
    this.indentLevel++
  }

  /**
   * End a log group
   */
  groupEnd() {
    if (this.indentLevel > 0) {
      this.indentLevel--
    }
    if (!this._shouldLog('INFO')) return
    console.log(`${'  '.repeat(this.indentLevel)}└─`)
  }

  /**
   * Log data as a table
   */
  table(data) {
    if (!this._shouldLog('INFO')) return
    
    if (typeof data === 'object' && !Array.isArray(data)) {
      const entries = Object.entries(data)
      const maxKeyLen = Math.max(...entries.map(([k]) => k.length))
      
      entries.forEach(([key, value]) => {
        const paddedKey = key.padEnd(maxKeyLen)
        console.log(`${'  '.repeat(this.indentLevel)}  ${paddedKey} : ${value}`)
      })
    } else {
      console.table(data)
    }
  }

  /**
   * Log a visual separator
   */
  separator(char = '─', length = 60) {
    if (!this._shouldLog('INFO')) return
    console.log(char.repeat(length))
  }

  /**
   * Log a header/title
   */
  header(title) {
    if (!this._shouldLog('INFO')) return
    this.separator()
    console.log(title)
    this.separator()
  }

  /**
   * Get logging statistics
   */
  getStats() {
    return { ...this.stats }
  }

  /**
   * Reset statistics
   */
  resetStats() {
    this.stats = { debug: 0, info: 0, warn: 0, error: 0, suppressed: 0 }
  }
}

// Export singleton for convenience
const defaultLogger = new LoggerService({
  level: process.env.LOG_LEVEL || 'INFO',
  minimalMode: process.env.QUIET_MODE === 'true',
  logToAnalytics: process.env.LOG_TO_ANALYTICS === 'true'
})

module.exports = LoggerService
module.exports.default = defaultLogger
module.exports.LEVELS = LEVELS
module.exports.CATEGORIES = CATEGORIES
