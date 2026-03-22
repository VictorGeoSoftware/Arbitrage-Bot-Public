/**
 * EventCoordinator - Centralized event handling and concurrency control
 * 
 * Responsibilities:
 * - Prevent race conditions with execution locks
 * - Debounce rapid events
 * - Queue events when locked
 * - Timeout protection
 * 
 * Benefits:
 * - No race conditions
 * - Clean concurrency control
 * - Event queuing
 * - Centralized lock management
 */
class EventCoordinator {
  constructor(config = {}) {
    this.locks = new Map()
    this.debounceTimers = new Map()
    this.eventQueue = new Map()
    
    // Configuration
    this.debounceDelay = config.debounceDelay || 100 // ms
    this.timeoutDuration = config.timeoutDuration || 10000 // 10 seconds
    this.enableQueuing = config.enableQueuing !== false // Default: true
    
    // Statistics
    this.stats = {
      eventsHandled: 0,
      eventsQueued: 0,
      eventsSkipped: 0,
      timeouts: 0,
      errors: 0
    }
  }
  
  /**
   * Handle an event with debouncing and locking
   * 
   * @param {string} key - Unique key for the event (e.g., pair name)
   * @param {Function} handler - Async function to execute
   * @param {Object} options - Optional configuration
   * @returns {Promise<void>}
   */
  async handleEvent(key, handler, options = {}) {
    const debounceDelay = options.debounceDelay || this.debounceDelay
    const timeoutDuration = options.timeoutDuration || this.timeoutDuration
    
    // Clear any pending debounce for this key
    const currentTimer = this.debounceTimers.get(key)
    if (currentTimer) {
      clearTimeout(currentTimer)
    }
    
    // Debounce - wait for events to settle
    const newTimer = setTimeout(async () => {
      await this._executeWithLock(key, handler, timeoutDuration)
    }, debounceDelay)
    
    this.debounceTimers.set(key, newTimer)
  }
  
  /**
   * Execute handler with lock protection (private)
   * 
   * @param {string} key - Lock key
   * @param {Function} handler - Handler function
   * @param {number} timeoutDuration - Timeout in ms
   * @returns {Promise<void>}
   */
  async _executeWithLock(key, handler, timeoutDuration) {
    // Check if locked
    if (this.isLocked(key)) {
      console.log(`⚠️  [${key}] Already processing`)
      
      if (this.enableQueuing) {
        this._queueEvent(key, handler)
        this.stats.eventsQueued++
      } else {
        this.stats.eventsSkipped++
      }
      
      return
    }
    
    // Acquire lock
    this.lock(key)
    
    try {
      // Create timeout promise
      const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Operation timeout')), timeoutDuration)
      )
      
      // Race between handler and timeout
      await Promise.race([
        handler(),
        timeoutPromise
      ])
      
      this.stats.eventsHandled++
      
    } catch (error) {
      if (error.message === 'Operation timeout') {
        console.error(`⏱️  [${key}] Operation timed out after ${timeoutDuration}ms`)
        this.stats.timeouts++
      } else {
        console.error(`❌ [${key}] Event handler error: ${error.message}`)
        this.stats.errors++
      }
    } finally {
      // Always release lock
      this.unlock(key)
      
      // Process queued events
      if (this.enableQueuing) {
        await this._processQueue(key)
      }
      
      console.log(`\n[${key}] Waiting for next event...\n`)
    }
  }
  
  /**
   * Check if a key is locked
   * 
   * @param {string} key - Lock key
   * @returns {boolean} True if locked
   */
  isLocked(key) {
    return this.locks.get(key) === true
  }
  
  /**
   * Acquire lock for a key
   * 
   * @param {string} key - Lock key
   */
  lock(key) {
    this.locks.set(key, true)
  }
  
  /**
   * Release lock for a key
   * 
   * @param {string} key - Lock key
   */
  unlock(key) {
    this.locks.set(key, false)
  }
  
  /**
   * Queue an event for later execution (private)
   * 
   * @param {string} key - Queue key
   * @param {Function} handler - Handler function
   */
  _queueEvent(key, handler) {
    if (!this.eventQueue.has(key)) {
      this.eventQueue.set(key, [])
    }
    
    const queue = this.eventQueue.get(key)
    
    // Only keep the most recent event (no need to process old ones)
    if (queue.length > 0) {
      queue.length = 0 // Clear queue
    }
    
    queue.push(handler)
    console.log(`📥 [${key}] Event queued (queue size: ${queue.length})`)
  }
  
  /**
   * Process queued events (private)
   * 
   * @param {string} key - Queue key
   * @returns {Promise<void>}
   */
  async _processQueue(key) {
    const queue = this.eventQueue.get(key)
    
    if (!queue || queue.length === 0) {
      return
    }
    
    console.log(`📤 [${key}] Processing ${queue.length} queued event(s)`)
    
    // Process the most recent event
    const handler = queue.pop()
    
    // Clear the rest (they're outdated)
    queue.length = 0
    
    // Execute it (this will acquire lock again)
    await this._executeWithLock(key, handler, this.timeoutDuration)
  }
  
  /**
   * Clear debounce timer for a key
   * 
   * @param {string} key - Timer key
   */
  clearDebounce(key) {
    const timer = this.debounceTimers.get(key)
    if (timer) {
      clearTimeout(timer)
      this.debounceTimers.delete(key)
    }
  }
  
  /**
   * Clear all debounce timers
   */
  clearAllDebounces() {
    for (const [key, timer] of this.debounceTimers) {
      clearTimeout(timer)
    }
    this.debounceTimers.clear()
    console.log('🧹 All debounce timers cleared')
  }
  
  /**
   * Clear all locks (use with caution!)
   */
  clearAllLocks() {
    this.locks.clear()
    console.log('🔓 All locks cleared')
  }
  
  /**
   * Clear queue for a key
   * 
   * @param {string} key - Queue key
   */
  clearQueue(key) {
    this.eventQueue.delete(key)
  }
  
  /**
   * Clear all queues
   */
  clearAllQueues() {
    this.eventQueue.clear()
    console.log('🧹 All event queues cleared')
  }
  
  /**
   * Reset the coordinator (clear everything)
   */
  reset() {
    this.clearAllDebounces()
    this.clearAllLocks()
    this.clearAllQueues()
    console.log('🔄 EventCoordinator reset')
  }
  
  /**
   * Get statistics
   * 
   * @returns {Object} Statistics
   */
  getStats() {
    return {
      ...this.stats,
      activeLocks: Array.from(this.locks.entries()).filter(([_, locked]) => locked).length,
      activeDebounces: this.debounceTimers.size,
      queuedEvents: Array.from(this.eventQueue.values()).reduce((sum, queue) => sum + queue.length, 0)
    }
  }
  
  /**
   * Reset statistics
   */
  resetStats() {
    this.stats = {
      eventsHandled: 0,
      eventsQueued: 0,
      eventsSkipped: 0,
      timeouts: 0,
      errors: 0
    }
    console.log('📊 Statistics reset')
  }
  
  /**
   * Print statistics
   */
  printStats() {
    const stats = this.getStats()
    console.log('\n📊 EventCoordinator Statistics:')
    console.log('─'.repeat(50))
    console.log(`Events handled: ${stats.eventsHandled}`)
    console.log(`Events queued: ${stats.eventsQueued}`)
    console.log(`Events skipped: ${stats.eventsSkipped}`)
    console.log(`Timeouts: ${stats.timeouts}`)
    console.log(`Errors: ${stats.errors}`)
    console.log(`Active locks: ${stats.activeLocks}`)
    console.log(`Active debounces: ${stats.activeDebounces}`)
    console.log(`Queued events: ${stats.queuedEvents}`)
    console.log('─'.repeat(50) + '\n')
  }
}

module.exports = EventCoordinator
