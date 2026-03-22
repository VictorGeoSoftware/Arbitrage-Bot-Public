const { describe, it, beforeEach } = require('node:test')
const assert = require('node:assert')

/**
 * Tests for AlgebraAdapter (Camelot V3)
 * 
 * Algebra Protocol differences from Uniswap V3:
 * - Dynamic fees based on volatility (not fixed fee tiers)
 * - Single pool per pair (no fee tier selection)
 * - globalState() instead of slot0() for some data
 * - Different quoter interface
 */

// Mock Algebra Pool contract
const mockAlgebraPool = {
  target: '0xAlgebraPool',
  // Algebra uses globalState instead of slot0
  globalState: async () => ({
    price: BigInt('79228162514264337593543950336'), // sqrtPriceX96 = 1
    tick: 0,
    fee: 300, // Dynamic fee in hundredths of bip (0.03%)
    timepointIndex: 0,
    communityFeeToken0: 0,
    communityFeeToken1: 0,
    unlocked: true
  }),
  liquidity: async () => BigInt('1000000000000000000000'),
  token0: async () => '0xToken0Address',
  token1: async () => '0xToken1Address',
  // Algebra pools don't have a fee() function - fee is dynamic
  on: (event, callback) => {},
  off: (event, callback) => {}
}

const mockAlgebraFactory = {
  // Algebra factory uses poolByPair instead of getPool
  poolByPair: async (token0, token1) => '0xAlgebraPool'
}

const mockAlgebraQuoter = {
  // Algebra quoter has different interface
  quoteExactInputSingle: {
    staticCall: async (tokenIn, tokenOut, amountIn, limitSqrtPrice) => {
      // Return 99% of input (simulating 1% slippage)
      return {
        amountOut: amountIn * 99n / 100n,
        fee: 300 // Dynamic fee
      }
    }
  }
}

const mockProvider = {
  getCode: async (address) => '0x1234'
}

const mockConfig = {
  name: 'Camelot V3',
  adapterType: 'algebra',
  contracts: {
    ALGEBRA_FACTORY: '0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B',
    ALGEBRA_ROUTER: '0x1F721E2E82F6676FCE4eA07A5958cF098D339e18',
    ALGEBRA_QUOTER: '0x0Fc73040b26E9bC8514fA028D998E73A254Fa76E'
  }
}

const mockToken0 = {
  address: '0xToken0Address',
  symbol: 'WETH',
  decimals: 18
}

const mockToken1 = {
  address: '0xToken1Address',
  symbol: 'ARB',
  decimals: 18
}

describe('AlgebraAdapter', () => {
  let AlgebraAdapter
  let adapter
  
  beforeEach(async () => {
    AlgebraAdapter = require('../../adapters/AlgebraAdapter')
    adapter = new AlgebraAdapter(mockConfig, mockProvider)
    
    // Mock internal contracts
    adapter.factory = mockAlgebraFactory
    adapter.quoter = mockAlgebraQuoter
    adapter.initialized = true
  })

  describe('constructor', () => {
    it('should set correct type', () => {
      assert.strictEqual(adapter.type, 'algebra')
    })

    it('should set name from config', () => {
      assert.strictEqual(adapter.name, 'Camelot V3')
    })
  })

  describe('getPool', () => {
    it('should return pool using poolByPair', async () => {
      adapter._createPoolContract = (address) => mockAlgebraPool
      
      const pool = await adapter.getPool(mockToken0, mockToken1)
      
      assert.ok(pool)
      assert.strictEqual(pool.target, '0xAlgebraPool')
    })

    it('should return null if no pool found', async () => {
      adapter.factory = {
        poolByPair: async () => '0x0000000000000000000000000000000000000000'
      }
      
      const pool = await adapter.getPool(mockToken0, mockToken1)
      
      assert.strictEqual(pool, null)
    })

    it('should cache pool contracts', async () => {
      adapter._createPoolContract = (address) => mockAlgebraPool
      
      const pool1 = await adapter.getPool(mockToken0, mockToken1)
      const pool2 = await adapter.getPool(mockToken0, mockToken1)
      
      assert.strictEqual(pool1, pool2)
    })
  })

  describe('getPrice', () => {
    it('should calculate price from globalState', async () => {
      const result = await adapter.getPrice(mockAlgebraPool, mockToken0, mockToken1)
      
      assert.ok(result.price)
      assert.ok(parseFloat(result.price) > 0)
    })

    it('should include dynamic fee in metadata', async () => {
      const result = await adapter.getPrice(mockAlgebraPool, mockToken0, mockToken1)
      
      assert.ok(result.metadata)
      assert.ok('dynamicFee' in result.metadata)
      assert.strictEqual(result.metadata.dynamicFee, 300)
    })

    it('should include liquidity in result', async () => {
      const result = await adapter.getPrice(mockAlgebraPool, mockToken0, mockToken1)
      
      assert.ok(result.liquidity)
    })
  })

  describe('getQuote', () => {
    it('should return quote from Algebra quoter', async () => {
      const amountIn = BigInt('1000000000000000000')
      
      const result = await adapter.getQuote(mockToken0, mockToken1, amountIn)
      
      assert.ok(result.amountOut)
      assert.strictEqual(result.amountIn, amountIn)
    })

    it('should include dynamic fee in quote', async () => {
      const amountIn = BigInt('1000000000000000000')
      
      const result = await adapter.getQuote(mockToken0, mockToken1, amountIn)
      
      assert.ok('fee' in result)
    })

    it('should throw if quoter not available', async () => {
      adapter.quoter = null
      
      await assert.rejects(
        () => adapter.getQuote(mockToken0, mockToken1, BigInt('1000')),
        /quoter.*not.*available/i
      )
    })
  })

  describe('getFee', () => {
    it('should return dynamic fee from pool globalState', async () => {
      const fee = await adapter.getFee(mockAlgebraPool)
      
      assert.strictEqual(fee, 300)
    })

    it('should return default fee if pool not provided', async () => {
      const fee = await adapter.getFee()
      
      // Default should be a reasonable value
      assert.ok(fee > 0)
    })
  })

  describe('getSupportedFeatures', () => {
    it('should include dynamic-fees feature', () => {
      const features = adapter.getSupportedFeatures()
      
      assert.ok(features.includes('dynamic-fees'))
    })

    it('should include concentrated-liquidity feature', () => {
      const features = adapter.getSupportedFeatures()
      
      assert.ok(features.includes('concentrated-liquidity'))
    })

    it('should NOT include multi-fee-tiers (single pool per pair)', () => {
      const features = adapter.getSupportedFeatures()
      
      assert.ok(!features.includes('multi-fee-tiers'))
    })
  })

  describe('checkLiquidity', () => {
    it('should check liquidity similar to V3', async () => {
      const tradeAmount = BigInt('100000000000000000')
      
      const result = await adapter.checkLiquidity(
        mockAlgebraPool,
        tradeAmount,
        mockToken0,
        mockToken1
      )
      
      assert.strictEqual(result.sufficient, true)
    })
  })

  describe('getStats', () => {
    it('should return adapter statistics', () => {
      const stats = adapter.getStats()
      
      assert.strictEqual(stats.name, 'Camelot V3')
      assert.strictEqual(stats.type, 'algebra')
      assert.ok('hasDynamicFees' in stats)
      assert.strictEqual(stats.hasDynamicFees, true)
    })
  })
})
