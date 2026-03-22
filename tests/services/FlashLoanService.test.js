const { describe, it, beforeEach } = require('node:test')
const assert = require('node:assert')

// Mock config
const mockConfig = {
  PROJECT_SETTINGS: {
    DEFAULT_FLASH_LOAN_AMOUNT: '2',
    MAX_FLASH_LOAN_AMOUNT: '15',
    MIN_FLASH_LOAN_AMOUNT: '0.1'
  },
  TRADING_PAIRS: []
}

// Mock DynamicConfig
const mockDynamicConfig = {
  getFlashLoanRecommendation: (pairName) => {
    if (pairName === 'ARB/WETH') {
      return {
        amount: 0.5,
        max: 10,
        confidence: 'high',
        reason: 'Based on historical data',
        source: 'assistant'
      }
    }
    if (pairName === 'WETH/USDC') {
      return {
        amount: 1.0,
        max: 15,
        confidence: 'medium',
        reason: 'Default recommendation',
        source: 'assistant'
      }
    }
    return {
      amount: 2,
      max: 15,
      confidence: 'low',
      reason: 'No pair-specific data',
      source: 'default'
    }
  }
}

// Mock the DynamicConfig require
require.cache[require.resolve('../../helpers/DynamicConfig')] = {
  exports: mockDynamicConfig
}

// Mock FlashLoanMonitor
class MockFlashLoanMonitor {
  async calculateOptimalAmount(token, priceDifference, dexNames) {
    // Return a simple calculation for testing
    const baseAmount = 1.0
    const multiplier = Math.min(priceDifference / 0.5, 5)
    return BigInt(Math.floor(baseAmount * multiplier * 10 ** token.decimals))
  }
  
  async validateFlashLoanAmount(token, amount) {
    // Simple validation - just check amount is positive
    return {
      isValid: amount > 0n,
      message: amount > 0n ? 'Valid amount' : 'Amount must be positive'
    }
  }
  
  async monitorMultipleTokens(tokens) {
    // No-op for testing
  }
}

require.cache[require.resolve('../../helpers/FlashLoanMonitor')] = {
  exports: MockFlashLoanMonitor
}

const FlashLoanService = require('../../services/FlashLoanService')

describe('FlashLoanService', () => {
  let service
  const mockProvider = {}
  const mockToken = { symbol: 'WETH', decimals: 18 }
  
  beforeEach(() => {
    service = new FlashLoanService(mockProvider, mockConfig)
  })

  describe('getEstimatedAmount', () => {
    it('should use Assistant recommendation when available', () => {
      const amount = service.getEstimatedAmount(mockToken, null, 'ARB/WETH')
      
      // 0.5 ETH in wei
      const expected = BigInt('500000000000000000')
      assert.strictEqual(amount, expected)
    })

    it('should use pair config when no Assistant recommendation', () => {
      const pairConfig = { defaultFlashLoanAmount: '3' }
      const amount = service.getEstimatedAmount(mockToken, pairConfig, 'UNKNOWN/PAIR')
      
      // 3 ETH in wei
      const expected = BigInt('3000000000000000000')
      assert.strictEqual(amount, expected)
    })

    it('should use global default when no other source', () => {
      const amount = service.getEstimatedAmount(mockToken, null, null)
      
      // 2 ETH in wei (from mockConfig)
      const expected = BigInt('2000000000000000000')
      assert.strictEqual(amount, expected)
    })

    it('should cache results for 1 minute', () => {
      // First call
      service.getEstimatedAmount(mockToken, null, 'ARB/WETH')
      
      // Second call should use cache
      const beforeStats = service.assistantRecommendationsUsed
      service.getEstimatedAmount(mockToken, null, 'ARB/WETH')
      
      // Should not increment (cached)
      assert.strictEqual(service.assistantRecommendationsUsed, beforeStats)
    })

    it('should track Assistant recommendation usage', () => {
      service.estimatedAmountCache.clear() // Clear cache
      
      const initialCount = service.assistantRecommendationsUsed
      service.getEstimatedAmount(mockToken, null, 'ARB/WETH')
      
      assert.strictEqual(service.assistantRecommendationsUsed, initialCount + 1)
    })
  })

  describe('calculateOptimalAmount', () => {
    beforeEach(async () => {
      await service.initialize()
    })

    it('should use high-confidence Assistant recommendation', async () => {
      const amount = await service.calculateOptimalAmount(
        mockToken,
        1.5, // price difference
        ['Uniswap', 'Sushiswap'],
        null, // no pool liquidity
        null, // no pair config
        'ARB/WETH' // pair with high confidence rec
      )
      
      // Should use Assistant's 0.5 ETH recommendation
      const expected = BigInt('500000000000000000')
      assert.strictEqual(amount, expected)
    })

    it('should use monitor calculation for medium confidence', async () => {
      const amount = await service.calculateOptimalAmount(
        mockToken,
        1.5,
        ['Uniswap', 'Sushiswap'],
        null,
        null,
        'WETH/USDC' // medium confidence - should use monitor
      )
      
      // Should use monitor's calculation, not Assistant's 1.0
      // Monitor returns: baseAmount * min(priceDiff/0.5, 5) = 1 * min(3, 5) = 3 ETH
      const expected = BigInt('3000000000000000000')
      assert.strictEqual(amount, expected)
    })

    it('should throw if not initialized', async () => {
      const uninitializedService = new FlashLoanService(mockProvider, mockConfig)
      
      await assert.rejects(
        () => uninitializedService.calculateOptimalAmount(mockToken, 1.0, []),
        /not initialized/
      )
    })
  })

  describe('determineProfitability', () => {
    beforeEach(async () => {
      await service.initialize()
    })

    it('should return profitable for sufficient margin', async () => {
      const result = await service.determineProfitability({
        priceDifference: 1.5,
        slippageTolerance: 0.5,
        flashLoanFee: 0.0,
        minProfitAfterCosts: 0.1,
        token: mockToken,
        exchangePath: [{ name: 'Uniswap' }, { name: 'Sushiswap' }],
        pairConfig: {}
      })
      
      assert.strictEqual(result.isProfitable, true)
      assert.ok(result.amount > 0n)
    })

    it('should return not profitable for thin margin', async () => {
      const result = await service.determineProfitability({
        priceDifference: 0.3,
        slippageTolerance: 0.5,
        flashLoanFee: 0.0,
        minProfitAfterCosts: 0.1,
        token: mockToken,
        exchangePath: [{ name: 'Uniswap' }, { name: 'Sushiswap' }],
        pairConfig: {}
      })
      
      assert.strictEqual(result.isProfitable, false)
      assert.ok(result.reason.includes('margin') || result.reason.includes('costs'))
    })

    it('should include estimated profit in result', async () => {
      const result = await service.determineProfitability({
        priceDifference: 2.0,
        slippageTolerance: 0.5,
        flashLoanFee: 0.0,
        minProfitAfterCosts: 0.1,
        token: mockToken,
        exchangePath: [{ name: 'Uniswap' }, { name: 'Sushiswap' }],
        pairConfig: {}
      })
      
      assert.ok('estimatedProfitPercent' in result)
    })

    it('should apply slippage multiplier from pair config', async () => {
      const result = await service.determineProfitability({
        priceDifference: 1.0,
        slippageTolerance: 0.5,
        slippageMultiplier: 2.0, // Double slippage
        flashLoanFee: 0.0,
        minProfitAfterCosts: 0.1,
        token: mockToken,
        exchangePath: [{ name: 'Uniswap' }, { name: 'Sushiswap' }],
        pairConfig: {}
      })
      
      // With 2x slippage (1.0%), 1.0% price diff should not be profitable
      assert.strictEqual(result.isProfitable, false)
    })
  })

  describe('getStats', () => {
    it('should return usage statistics', () => {
      service.assistantRecommendationsUsed = 10
      service.defaultAmountsUsed = 40
      
      const stats = service.getStats()
      
      assert.strictEqual(stats.assistantRecommendationsUsed, 10)
      assert.strictEqual(stats.defaultAmountsUsed, 40)
      assert.strictEqual(stats.assistantUsageRate, '20.0%')
    })

    it('should handle zero usage', () => {
      service.assistantRecommendationsUsed = 0
      service.defaultAmountsUsed = 0
      
      const stats = service.getStats()
      
      assert.strictEqual(stats.assistantUsageRate, '0%')
    })
  })
})
