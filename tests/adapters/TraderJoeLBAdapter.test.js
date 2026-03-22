/**
 * Unit tests for TraderJoeLBAdapter
 * 
 * Tests cover:
 * - Adapter initialization
 * - Pool discovery with bin steps
 * - Price calculation from active bin
 * - Quote functionality
 * - Liquidity checks
 * - Event subscription
 */

const { describe, it, beforeEach, mock } = require('node:test')
const assert = require('node:assert')

// Mock ethers before requiring the adapter
const mockProvider = {
  getNetwork: async () => ({ chainId: 42161n })
}

const mockPairContract = {
  target: '0xMockLBPairAddress',
  getReserves: async () => [
    BigInt('1000000000000000000000'), // 1000 tokenX
    BigInt('2000000000000000000000')  // 2000 tokenY
  ],
  getActiveId: async () => 8388608, // 2^23 = neutral price
  getBinStep: async () => 15,
  getTokenX: async () => '0xTokenXAddress',
  getTokenY: async () => '0xTokenYAddress',
  on: () => {},
  off: () => {}
}

const mockFactoryContract = {
  getLBPairInformation: async (tokenX, tokenY, binStep) => [
    '0xMockLBPairAddress', // lbPair
    binStep,              // binStep
    0,                    // createdByOwner
    0                     // ignoredForRouting
  ]
}

const mockRouterContract = {
  getSwapOut: async (lbPair, amountIn, swapForY) => [
    BigInt('0'),                        // amountInLeft
    BigInt('1900000000000000000000'),   // amountOut
    BigInt('5000000000000000000')       // fee
  ]
}

// Mock ethers
const mockEthers = {
  Contract: function(address, abi, provider) {
    if (abi.some(fn => fn.includes('getLBPairInformation'))) {
      return mockFactoryContract
    }
    if (abi.some(fn => fn.includes('getSwapOut'))) {
      return mockRouterContract
    }
    return mockPairContract
  },
  ZeroAddress: '0x0000000000000000000000000000000000000000'
}

// Replace ethers in require cache
require.cache[require.resolve('ethers')] = {
  exports: { ethers: mockEthers }
}

const TraderJoeLBAdapter = require('../../adapters/TraderJoeLBAdapter')

describe('TraderJoeLBAdapter', () => {
  let adapter
  let mockConfig

  beforeEach(() => {
    mockConfig = {
      name: 'Test LB DEX',
      contracts: {
        LB_FACTORY: '0xMockFactory',
        LB_ROUTER: '0xMockRouter',
        LB_QUOTER: '0xMockQuoter'
      },
      binStep: 15,
      binSteps: [15, 20, 25]
    }
    adapter = new TraderJoeLBAdapter(mockConfig, mockProvider)
  })

  describe('constructor', () => {
    it('should create instance with correct type', () => {
      assert.strictEqual(adapter.type, 'liquidity-book')
    })

    it('should set name from config', () => {
      assert.strictEqual(adapter.name, 'Test LB DEX')
    })

    it('should set default bin step if not provided', () => {
      const adapterNoBinStep = new TraderJoeLBAdapter({
        name: 'No BinStep DEX',
        contracts: {}
      }, mockProvider)
      assert.strictEqual(adapterNoBinStep.defaultBinStep, 15)
    })

    it('should use custom bin step from config', () => {
      const customConfig = {
        name: 'Custom BinStep DEX',
        contracts: {},
        binStep: 20
      }
      const customAdapter = new TraderJoeLBAdapter(customConfig, mockProvider)
      assert.strictEqual(customAdapter.defaultBinStep, 20)
    })

    it('should use custom bin steps array from config', () => {
      assert.deepStrictEqual(adapter.binSteps, [15, 20, 25])
    })

    it('should not be initialized before calling initialize()', () => {
      assert.strictEqual(adapter.initialized, false)
    })
  })

  describe('initialize', () => {
    it('should set initialized to true', async () => {
      await adapter.initialize()
      assert.strictEqual(adapter.initialized, true)
    })

    it('should create factory contract', async () => {
      await adapter.initialize()
      assert.ok(adapter.factory)
    })

    it('should create router contract', async () => {
      await adapter.initialize()
      assert.ok(adapter.router)
    })

    it('should not reinitialize if already initialized', async () => {
      await adapter.initialize()
      const factory1 = adapter.factory
      await adapter.initialize()
      assert.strictEqual(adapter.factory, factory1)
    })
  })

  describe('getPool', () => {
    const mockTokenX = { address: '0xTokenXAddress', symbol: 'TKX', decimals: 18 }
    const mockTokenY = { address: '0xTokenYAddress', symbol: 'TKY', decimals: 18 }

    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return pair contract for valid token pair', async () => {
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      assert.ok(pair)
      assert.strictEqual(pair.target, '0xMockLBPairAddress')
    })

    it('should cache pair contracts', async () => {
      const pair1 = await adapter.getPool(mockTokenX, mockTokenY)
      const pair2 = await adapter.getPool(mockTokenX, mockTokenY)
      assert.strictEqual(pair1, pair2)
    })

    it('should store bin step on pair contract', async () => {
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      assert.strictEqual(pair._binStep, 15)
    })
  })

  describe('getPrice', () => {
    const mockTokenX = { address: '0xTokenXAddress', symbol: 'TKX', decimals: 18 }
    const mockTokenY = { address: '0xTokenYAddress', symbol: 'TKY', decimals: 18 }

    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return price data from active bin', async () => {
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      const priceData = await adapter.getPrice(pair, mockTokenX, mockTokenY)
      
      assert.ok(priceData.price)
      assert.ok(priceData.priceReverse)
      assert.ok(priceData.liquidity)
      assert.strictEqual(priceData.poolAddress, '0xMockLBPairAddress')
    })

    it('should include metadata with activeId and binStep', async () => {
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      const priceData = await adapter.getPrice(pair, mockTokenX, mockTokenY)
      
      assert.ok(priceData.metadata)
      assert.ok('activeId' in priceData.metadata)
      assert.ok('binStep' in priceData.metadata)
      assert.ok('reserveX' in priceData.metadata)
      assert.ok('reserveY' in priceData.metadata)
    })

    it('should calculate price near 1 for neutral bin', async () => {
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      const priceData = await adapter.getPrice(pair, mockTokenX, mockTokenY)
      
      // With activeId = 2^23 (neutral), price should be approximately 1
      const price = parseFloat(priceData.price)
      assert.ok(price > 0.9 && price < 1.1, `Price ${price} should be approximately 1`)
    })
  })

  describe('getQuote', () => {
    const mockTokenIn = { address: '0xTokenXAddress', symbol: 'TKX', decimals: 18 }
    const mockTokenOut = { address: '0xTokenYAddress', symbol: 'TKY', decimals: 18 }

    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return quote with amountOut', async () => {
      const amountIn = BigInt('1000000000000000000') // 1 token
      const quote = await adapter.getQuote(mockTokenIn, mockTokenOut, amountIn)
      
      assert.ok(quote.amountOut)
      assert.strictEqual(quote.amountIn, amountIn)
    })

    it('should include route information with binStep', async () => {
      const amountIn = BigInt('1000000000000000000')
      const quote = await adapter.getQuote(mockTokenIn, mockTokenOut, amountIn)
      
      assert.ok(quote.route)
      assert.strictEqual(quote.route.dex, 'Test LB DEX')
      assert.ok('binStep' in quote.route)
    })

    it('should include fee information', async () => {
      const amountIn = BigInt('1000000000000000000')
      const quote = await adapter.getQuote(mockTokenIn, mockTokenOut, amountIn)
      
      assert.ok(quote.fee)
    })

    it('should include price impact', async () => {
      const amountIn = BigInt('1000000000000000000')
      const quote = await adapter.getQuote(mockTokenIn, mockTokenOut, amountIn)
      
      assert.ok(typeof quote.priceImpact === 'number')
    })
  })

  describe('checkLiquidity', () => {
    const mockTokenX = { address: '0xTokenXAddress', symbol: 'TKX', decimals: 18 }
    const mockTokenY = { address: '0xTokenYAddress', symbol: 'TKY', decimals: 18 }

    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return sufficient for small trades', async () => {
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      const tradeAmount = BigInt('10000000000000000000') // 10 tokens (1% of reserve)
      
      const result = await adapter.checkLiquidity(pair, tradeAmount, mockTokenX, mockTokenY)
      assert.strictEqual(result.sufficient, true)
    })

    it('should return insufficient for large trades', async () => {
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      const tradeAmount = BigInt('500000000000000000000') // 500 tokens (50% of reserve)
      
      const result = await adapter.checkLiquidity(pair, tradeAmount, mockTokenX, mockTokenY)
      assert.strictEqual(result.sufficient, false)
    })

    it('should include utilization percentage', async () => {
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      const tradeAmount = BigInt('100000000000000000000') // 100 tokens
      
      const result = await adapter.checkLiquidity(pair, tradeAmount, mockTokenX, mockTokenY)
      assert.ok(typeof result.utilizationPercent === 'number')
    })
  })

  describe('getBinStep', () => {
    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return configured bin step', async () => {
      const binStep = await adapter.getBinStep()
      assert.strictEqual(binStep, 15)
    })

    it('should return pair bin step if available', async () => {
      const mockTokenX = { address: '0xTokenXAddress', symbol: 'TKX', decimals: 18 }
      const mockTokenY = { address: '0xTokenYAddress', symbol: 'TKY', decimals: 18 }
      const pair = await adapter.getPool(mockTokenX, mockTokenY)
      
      const binStep = await adapter.getBinStep(pair)
      assert.strictEqual(binStep, 15)
    })
  })

  describe('getFee', () => {
    it('should return estimated fee based on bin step', async () => {
      const fee = await adapter.getFee()
      // Fee = binStep * 10 = 15 * 10 = 150 bps
      assert.strictEqual(fee, 150)
    })
  })

  describe('getSupportedFeatures', () => {
    it('should include liquidity-book', () => {
      const features = adapter.getSupportedFeatures()
      assert.ok(features.includes('liquidity-book'))
    })

    it('should include bin-based', () => {
      const features = adapter.getSupportedFeatures()
      assert.ok(features.includes('bin-based'))
    })

    it('should include quotes when router is available', async () => {
      await adapter.initialize()
      const features = adapter.getSupportedFeatures()
      assert.ok(features.includes('quotes'))
    })
  })

  describe('getRouter', () => {
    it('should return null before initialization', () => {
      assert.strictEqual(adapter.getRouter(), null)
    })

    it('should return router after initialization', async () => {
      await adapter.initialize()
      assert.ok(adapter.getRouter())
    })
  })

  describe('getStats', () => {
    it('should return stats object', () => {
      const stats = adapter.getStats()
      assert.ok(stats)
      assert.strictEqual(stats.name, 'Test LB DEX')
      assert.strictEqual(stats.type, 'liquidity-book')
    })

    it('should include pairs cached count', async () => {
      await adapter.initialize()
      const stats = adapter.getStats()
      assert.ok('pairsCached' in stats)
    })

    it('should include bin steps', () => {
      const stats = adapter.getStats()
      assert.deepStrictEqual(stats.binSteps, [15, 20, 25])
    })
  })

  describe('subscribeToSwaps', () => {
    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should not throw when subscribing', async () => {
      const pair = await adapter.getPool(
        { address: '0xTokenXAddress', symbol: 'TKX', decimals: 18 },
        { address: '0xTokenYAddress', symbol: 'TKY', decimals: 18 }
      )
      
      assert.doesNotThrow(() => {
        adapter.subscribeToSwaps(pair, () => {})
      })
    })
  })

  describe('unsubscribeFromSwaps', () => {
    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should not throw when unsubscribing', async () => {
      const pair = await adapter.getPool(
        { address: '0xTokenXAddress', symbol: 'TKX', decimals: 18 },
        { address: '0xTokenYAddress', symbol: 'TKY', decimals: 18 }
      )
      
      assert.doesNotThrow(() => {
        adapter.unsubscribeFromSwaps(pair)
      })
    })
  })
})
