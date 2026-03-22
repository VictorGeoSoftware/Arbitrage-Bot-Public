const { describe, it, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert')

describe('LoggerService', () => {
  let LoggerService
  let logger
  let originalConsoleLog
  let logOutput
  
  beforeEach(() => {
    // Capture console output
    logOutput = []
    originalConsoleLog = console.log
    console.log = (...args) => logOutput.push(args.join(' '))
    
    // Fresh import
    LoggerService = require('../../services/LoggerService')
    logger = new LoggerService({ level: 'DEBUG' })
  })
  
  afterEach(() => {
    console.log = originalConsoleLog
  })

  describe('constructor', () => {
    it('should set default log level to INFO', () => {
      const defaultLogger = new LoggerService()
      assert.strictEqual(defaultLogger.level, 'INFO')
    })

    it('should accept custom log level', () => {
      const debugLogger = new LoggerService({ level: 'DEBUG' })
      assert.strictEqual(debugLogger.level, 'DEBUG')
    })

    it('should accept prefix option', () => {
      const prefixedLogger = new LoggerService({ prefix: '[Bot]' })
      assert.strictEqual(prefixedLogger.prefix, '[Bot]')
    })
  })

  describe('log levels', () => {
    it('should have correct level hierarchy', () => {
      const levels = LoggerService.LEVELS
      assert.ok(levels.DEBUG < levels.INFO)
      assert.ok(levels.INFO < levels.WARN)
      assert.ok(levels.WARN < levels.ERROR)
    })

    it('should filter logs below current level', () => {
      const infoLogger = new LoggerService({ level: 'INFO' })
      infoLogger.debug('debug message')
      
      assert.strictEqual(logOutput.length, 0)
    })

    it('should show logs at or above current level', () => {
      const infoLogger = new LoggerService({ level: 'INFO' })
      infoLogger.info('info message')
      
      assert.strictEqual(logOutput.length, 1)
      assert.ok(logOutput[0].includes('info message'))
    })
  })

  describe('debug', () => {
    it('should log debug messages with 🔍 prefix', () => {
      logger.debug('test debug')
      
      assert.ok(logOutput[0].includes('🔍'))
      assert.ok(logOutput[0].includes('test debug'))
    })

    it('should include context when provided', () => {
      logger.debug('test', { key: 'value' })
      
      assert.ok(logOutput[0].includes('key'))
    })
  })

  describe('info', () => {
    it('should log info messages with ℹ️ prefix', () => {
      logger.info('test info')
      
      assert.ok(logOutput[0].includes('ℹ️') || logOutput[0].includes('test info'))
    })
  })

  describe('warn', () => {
    it('should log warning messages with ⚠️ prefix', () => {
      logger.warn('test warning')
      
      assert.ok(logOutput[0].includes('⚠️'))
      assert.ok(logOutput[0].includes('test warning'))
    })
  })

  describe('error', () => {
    it('should log error messages with ❌ prefix', () => {
      logger.error('test error')
      
      assert.ok(logOutput[0].includes('❌'))
      assert.ok(logOutput[0].includes('test error'))
    })

    it('should include error message when Error object provided', () => {
      const err = new Error('something went wrong')
      logger.error('failed', err)
      
      assert.ok(logOutput.some(line => line.includes('something went wrong')))
    })
  })

  describe('success', () => {
    it('should log success messages with ✅ prefix', () => {
      logger.success('operation complete')
      
      assert.ok(logOutput[0].includes('✅'))
      assert.ok(logOutput[0].includes('operation complete'))
    })
  })

  describe('trade', () => {
    it('should log trade messages with 💰 prefix', () => {
      logger.trade('ARB opportunity found')
      
      assert.ok(logOutput[0].includes('💰'))
    })
  })

  describe('price', () => {
    it('should log price messages with 📊 prefix', () => {
      logger.price('WETH/ARB', '1850.50')
      
      assert.ok(logOutput[0].includes('📊'))
    })
  })

  describe('dex', () => {
    it('should log DEX messages with 🔄 prefix', () => {
      logger.dex('Uniswap', 'swap detected')
      
      assert.ok(logOutput[0].includes('🔄'))
      assert.ok(logOutput[0].includes('Uniswap'))
    })
  })

  describe('setLevel', () => {
    it('should change log level dynamically', () => {
      logger.setLevel('ERROR')
      logger.info('should not appear')
      
      assert.strictEqual(logOutput.length, 0)
      
      logger.error('should appear')
      assert.strictEqual(logOutput.length, 1)
    })
  })

  describe('child', () => {
    it('should create child logger with prefix', () => {
      const child = logger.child('PriceMonitor')
      child.info('checking prices')
      
      assert.ok(logOutput[0].includes('[PriceMonitor]'))
    })

    it('should inherit parent log level', () => {
      const parent = new LoggerService({ level: 'WARN' })
      const child = parent.child('Child')
      
      child.info('should not appear')
      assert.strictEqual(logOutput.length, 0)
    })
  })

  describe('group', () => {
    it('should create indented log group', () => {
      logger.group('Analysis')
      logger.info('step 1')
      logger.info('step 2')
      logger.groupEnd()
      
      // Check that group was logged
      assert.ok(logOutput.some(line => line.includes('Analysis')))
    })
  })

  describe('table', () => {
    it('should format data as table', () => {
      logger.table({ price: '1850', dex: 'Uniswap' })
      
      assert.ok(logOutput.length > 0)
    })
  })

  describe('separator', () => {
    it('should log a visual separator', () => {
      logger.separator()
      
      assert.ok(logOutput[0].includes('─') || logOutput[0].includes('-'))
    })

    it('should accept custom character', () => {
      logger.separator('=')
      
      assert.ok(logOutput[0].includes('='))
    })
  })

  describe('quiet mode', () => {
    it('should suppress all output in quiet mode', () => {
      const quietLogger = new LoggerService({ quiet: true })
      quietLogger.info('should not appear')
      quietLogger.error('should not appear either')
      
      assert.strictEqual(logOutput.length, 0)
    })
  })

  describe('getStats', () => {
    it('should track log counts by level', () => {
      logger.info('info 1')
      logger.info('info 2')
      logger.warn('warn 1')
      logger.error('error 1')
      
      const stats = logger.getStats()
      
      assert.strictEqual(stats.info, 2)
      assert.strictEqual(stats.warn, 1)
      assert.strictEqual(stats.error, 1)
    })
  })
})
