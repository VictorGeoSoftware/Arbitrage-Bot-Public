/**
 * Unit tests for FlashLoanExecutor
 * 
 * Tests cover:
 * - RouterType mapping from adapter types
 * - BinStep extraction for Liquidity Book
 * - Parameter building for multi-router contract
 */

const { describe, it, beforeEach } = require('node:test')
const assert = require('node:assert')

// Mock the dependencies before requiring FlashLoanExecutor
const mockConfig = {
  PROJECT_SETTINGS: {
    SLIPPAGE_TOLERANCE: 0.5,
    MIN_PROFIT_AFTER_SLIPPAGE: 0.1,
    BALANCER_FLASH_LOAN_FEE: 0
  }
}

// Mock config.json
require.cache[require.resolve('../../config.json')] = {
  exports: mockConfig
}

// Mock LoggerService
const mockLogger = {
  execution: () => {},
  detail: () => {},
  success: () => {},
  error: () => {},
  warn: () => {},
  opportunity: () => {}
}

class MockLoggerService {
  constructor() {
    return mockLogger
  }
}

require.cache[require.resolve('../../services/LoggerService')] = {
  exports: MockLoggerService
}

// Mock v3Helper
require.cache[require.resolve('../../helpers/v3Helper')] = {
  exports: {
    checkPoolLiquidityForTrade: async () => ({ sufficient: true })
  }
}

const FlashLoanExecutor = require('../../helpers/FlashLoanExecutor')

describe('FlashLoanExecutor', () => {
  let executor
  let mockContract

  beforeEach(() => {
    mockContract = {
      interface: {
        parseError: () => null
      },
      connect: () => ({
        executeTrade: {
          staticCall: async () => {},
          estimateGas: async () => BigInt(500000)
        }
      })
    }
    
    executor = new FlashLoanExecutor(mockContract, 500000)
  })

  describe('_getRouterType', () => {
    it('should return UNISWAP_V3 (0) for uniswap-v3 adapter', () => {
      const dex = { adapter: { type: 'uniswap-v3' } }
      assert.strictEqual(executor._getRouterType(dex), 0)
    })

    it('should return UNISWAP_V3 (0) for algebra adapter (same interface)', () => {
      const dex = { adapter: { type: 'algebra' } }
      assert.strictEqual(executor._getRouterType(dex), 0)
    })

    it('should return UNISWAP_V2 (1) for uniswap-v2 adapter', () => {
      const dex = { adapter: { type: 'uniswap-v2' } }
      assert.strictEqual(executor._getRouterType(dex), 1)
    })

    it('should return LIQUIDITY_BOOK (2) for liquidity-book adapter', () => {
      const dex = { adapter: { type: 'liquidity-book' } }
      assert.strictEqual(executor._getRouterType(dex), 2)
    })

    it('should use adapterType if adapter.type is not available', () => {
      const dex = { adapterType: 'uniswap-v2' }
      assert.strictEqual(executor._getRouterType(dex), 1)
    })

    it('should default to UNISWAP_V3 for unknown adapter types', () => {
      const dex = { adapter: { type: 'unknown-type' } }
      assert.strictEqual(executor._getRouterType(dex), 0)
    })

    it('should default to UNISWAP_V3 when no adapter info is available', () => {
      const dex = {}
      assert.strictEqual(executor._getRouterType(dex), 0)
    })
  })

  describe('_getBinStep', () => {
    it('should return 0 for V3 DEXes', () => {
      const dex = { adapter: { type: 'uniswap-v3' } }
      assert.strictEqual(executor._getBinStep(dex), 0)
    })

    it('should return 0 for V2 DEXes', () => {
      const dex = { adapter: { type: 'uniswap-v2' } }
      assert.strictEqual(executor._getBinStep(dex), 0)
    })

    it('should return 0 for Algebra DEXes', () => {
      const dex = { adapter: { type: 'algebra' } }
      assert.strictEqual(executor._getBinStep(dex), 0)
    })

    it('should return pool._binStep for Liquidity Book DEXes', () => {
      const dex = {
        adapter: { type: 'liquidity-book' },
        pool: { _binStep: 20 }
      }
      assert.strictEqual(executor._getBinStep(dex), 20)
    })

    it('should return dex.binStep if pool._binStep not available for LB', () => {
      const dex = {
        adapter: { type: 'liquidity-book' },
        binStep: 25
      }
      assert.strictEqual(executor._getBinStep(dex), 25)
    })

    it('should return default 15 for LB if no binStep available', () => {
      const dex = {
        adapter: { type: 'liquidity-book' }
      }
      assert.strictEqual(executor._getBinStep(dex), 15)
    })
  })

  describe('_calculateSlippageBps', () => {
    it('should return slippage in basis points from pair config', () => {
      const pairConfig = { slippageTolerance: 1.0 } // 1%
      assert.strictEqual(executor._calculateSlippageBps(pairConfig), 100)
    })

    it('should use global config when pair config not provided', () => {
      // mockConfig has SLIPPAGE_TOLERANCE: 0.5
      assert.strictEqual(executor._calculateSlippageBps(null), 50)
    })

    it('should handle decimal slippage values', () => {
      const pairConfig = { slippageTolerance: 0.25 } // 0.25%
      assert.strictEqual(executor._calculateSlippageBps(pairConfig), 25)
    })
  })

  describe('RouterType enum values', () => {
    it('should have correct enum values matching contract', () => {
      // These must match the contract's RouterType enum
      const v3Dex = { adapter: { type: 'uniswap-v3' } }
      const v2Dex = { adapter: { type: 'uniswap-v2' } }
      const lbDex = { adapter: { type: 'liquidity-book' } }
      
      assert.strictEqual(executor._getRouterType(v3Dex), 0, 'UNISWAP_V3 should be 0')
      assert.strictEqual(executor._getRouterType(v2Dex), 1, 'UNISWAP_V2 should be 1')
      assert.strictEqual(executor._getRouterType(lbDex), 2, 'LIQUIDITY_BOOK should be 2')
    })
  })

  describe('Mixed DEX arbitrage scenarios', () => {
    it('should handle V3 -> V2 arbitrage', () => {
      const buyDex = { adapter: { type: 'uniswap-v3' }, fee: 3000 }
      const sellDex = { adapter: { type: 'uniswap-v2' }, fee: 3000 }
      
      assert.strictEqual(executor._getRouterType(buyDex), 0)
      assert.strictEqual(executor._getRouterType(sellDex), 1)
      assert.strictEqual(executor._getBinStep(buyDex), 0)
      assert.strictEqual(executor._getBinStep(sellDex), 0)
    })

    it('should handle V3 -> LB arbitrage', () => {
      const buyDex = { adapter: { type: 'uniswap-v3' }, fee: 500 }
      const sellDex = { 
        adapter: { type: 'liquidity-book' }, 
        pool: { _binStep: 15 }
      }
      
      assert.strictEqual(executor._getRouterType(buyDex), 0)
      assert.strictEqual(executor._getRouterType(sellDex), 2)
      assert.strictEqual(executor._getBinStep(buyDex), 0)
      assert.strictEqual(executor._getBinStep(sellDex), 15)
    })

    it('should handle V2 -> LB arbitrage', () => {
      const buyDex = { adapter: { type: 'uniswap-v2' }, fee: 3000 }
      const sellDex = { 
        adapter: { type: 'liquidity-book' }, 
        pool: { _binStep: 20 }
      }
      
      assert.strictEqual(executor._getRouterType(buyDex), 1)
      assert.strictEqual(executor._getRouterType(sellDex), 2)
      assert.strictEqual(executor._getBinStep(buyDex), 0)
      assert.strictEqual(executor._getBinStep(sellDex), 20)
    })

    it('should handle Algebra -> V2 arbitrage', () => {
      const buyDex = { adapter: { type: 'algebra' }, fee: 500 }
      const sellDex = { adapter: { type: 'uniswap-v2' }, fee: 3000 }
      
      // Algebra uses V3 interface
      assert.strictEqual(executor._getRouterType(buyDex), 0)
      assert.strictEqual(executor._getRouterType(sellDex), 1)
    })
  })
})
