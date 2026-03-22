/**
 * Unit tests for UniswapV2Adapter
 * 
 * Tests cover:
 * - Adapter initialization
 * - Pool discovery
 * - Price calculation from reserves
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
  target: '0xMockPairAddress',
  getReserves: async () => [
    BigInt('1000000000000000000000'), // 1000 token0
    BigInt('2000000000000000000000'), // 2000 token1
    Math.floor(Date.now() / 1000)
  ],
  token0: async () => '0xToken0Address',
  token1: async () => '0xToken1Address',
  on: () => {},
  off: () => {}
}

const mockFactoryContract = {
  getPair: async (tokenA, tokenB) => '0xMockPairAddress'
}

const mockRouterContract = {
  getAmountsOut: async (amountIn, path) => [
    amountIn,
    BigInt('1900000000000000000000') // Simulated output
  ]
}

// Mock ethers
const mockEthers = {
  Contract: function(address, abi, provider) {
    if (abi.some(fn => fn.includes('getPair'))) {
      return mockFactoryContract
    }
    if (abi.some(fn => fn.includes('getAmountsOut'))) {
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

const UniswapV2Adapter = require('../../adapters/UniswapV2Adapter')

describe('UniswapV2Adapter', () => {
  let adapter
  let mockConfig

  beforeEach(() => {
    mockConfig = {
      name: 'Test V2 DEX',
      contracts: {
        FACTORY_V2: '0xMockFactory',
        ROUTER_V2: '0xMockRouter'
      },
      fee: 3000
    }
    adapter = new UniswapV2Adapter(mockConfig, mockProvider)
  })

  describe('constructor', () => {
    it('should create instance with correct type', () => {
      assert.strictEqual(adapter.type, 'uniswap-v2')
    })

    it('should set name from config', () => {
      assert.strictEqual(adapter.name, 'Test V2 DEX')
    })

    it('should set default fee if not provided', () => {
      const adapterNoFee = new UniswapV2Adapter({
        name: 'No Fee DEX',
        contracts: {}
      }, mockProvider)
      assert.strictEqual(adapterNoFee.fee, 3000)
    })

    it('should use custom fee from config', () => {
      const customConfig = {
        name: 'Custom Fee DEX',
        contracts: {},
        fee: 2500
      }
      const customAdapter = new UniswapV2Adapter(customConfig, mockProvider)
      assert.strictEqual(customAdapter.fee, 2500)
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
    const mockToken0 = { address: '0xToken0Address', symbol: 'TK0', decimals: 18 }
    const mockToken1 = { address: '0xToken1Address', symbol: 'TK1', decimals: 18 }

    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return pair contract for valid token pair', async () => {
      const pair = await adapter.getPool(mockToken0, mockToken1)
      assert.ok(pair)
      assert.strictEqual(pair.target, '0xMockPairAddress')
    })

    it('should cache pair contracts', async () => {
      const pair1 = await adapter.getPool(mockToken0, mockToken1)
      const pair2 = await adapter.getPool(mockToken0, mockToken1)
      assert.strictEqual(pair1, pair2)
    })

    it('should store fee on pair contract', async () => {
      const pair = await adapter.getPool(mockToken0, mockToken1)
      assert.strictEqual(pair._fee, 3000)
    })
  })

  describe('getPrice', () => {
    const mockToken0 = { address: '0xToken0Address', symbol: 'TK0', decimals: 18 }
    const mockToken1 = { address: '0xToken1Address', symbol: 'TK1', decimals: 18 }

    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return price data from reserves', async () => {
      const pair = await adapter.getPool(mockToken0, mockToken1)
      const priceData = await adapter.getPrice(pair, mockToken0, mockToken1)
      
      assert.ok(priceData.price)
      assert.ok(priceData.priceReverse)
      assert.ok(priceData.liquidity)
      assert.strictEqual(priceData.poolAddress, '0xMockPairAddress')
    })

    it('should include metadata with reserves', async () => {
      const pair = await adapter.getPool(mockToken0, mockToken1)
      const priceData = await adapter.getPrice(pair, mockToken0, mockToken1)
      
      assert.ok(priceData.metadata)
      assert.ok(priceData.metadata.reserve0)
      assert.ok(priceData.metadata.reserve1)
      assert.strictEqual(priceData.metadata.fee, 3000)
    })

    it('should calculate correct price ratio', async () => {
      const pair = await adapter.getPool(mockToken0, mockToken1)
      const priceData = await adapter.getPrice(pair, mockToken0, mockToken1)
      
      // With reserves 1000:2000, price should be 2 (2000/1000)
      const price = parseFloat(priceData.price)
      assert.ok(price > 1.9 && price < 2.1, `Price ${price} should be approximately 2`)
    })
  })

  describe('getQuote', () => {
    const mockTokenIn = { address: '0xToken0Address', symbol: 'TK0', decimals: 18 }
    const mockTokenOut = { address: '0xToken1Address', symbol: 'TK1', decimals: 18 }

    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return quote with amountOut', async () => {
      const amountIn = BigInt('1000000000000000000') // 1 token
      const quote = await adapter.getQuote(mockTokenIn, mockTokenOut, amountIn)
      
      assert.ok(quote.amountOut)
      assert.strictEqual(quote.amountIn, amountIn)
    })

    it('should include route information', async () => {
      const amountIn = BigInt('1000000000000000000')
      const quote = await adapter.getQuote(mockTokenIn, mockTokenOut, amountIn)
      
      assert.ok(quote.route)
      assert.strictEqual(quote.route.dex, 'Test V2 DEX')
      assert.strictEqual(quote.route.fee, 3000)
    })

    it('should include price impact', async () => {
      const amountIn = BigInt('1000000000000000000')
      const quote = await adapter.getQuote(mockTokenIn, mockTokenOut, amountIn)
      
      assert.ok(typeof quote.priceImpact === 'number')
    })
  })

  describe('checkLiquidity', () => {
    const mockToken0 = { address: '0xToken0Address', symbol: 'TK0', decimals: 18 }
    const mockToken1 = { address: '0xToken1Address', symbol: 'TK1', decimals: 18 }

    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should return sufficient for small trades', async () => {
      const pair = await adapter.getPool(mockToken0, mockToken1)
      const tradeAmount = BigInt('10000000000000000000') // 10 tokens (1% of reserve)
      
      const result = await adapter.checkLiquidity(pair, tradeAmount, mockToken0, mockToken1)
      assert.strictEqual(result.sufficient, true)
    })

    it('should return insufficient for large trades', async () => {
      const pair = await adapter.getPool(mockToken0, mockToken1)
      const tradeAmount = BigInt('500000000000000000000') // 500 tokens (50% of reserve)
      
      const result = await adapter.checkLiquidity(pair, tradeAmount, mockToken0, mockToken1)
      assert.strictEqual(result.sufficient, false)
    })

    it('should include utilization percentage', async () => {
      const pair = await adapter.getPool(mockToken0, mockToken1)
      const tradeAmount = BigInt('100000000000000000000') // 100 tokens
      
      const result = await adapter.checkLiquidity(pair, tradeAmount, mockToken0, mockToken1)
      assert.ok(typeof result.utilizationPercent === 'number')
    })
  })

  describe('getFee', () => {
    it('should return configured fee', async () => {
      const fee = await adapter.getFee()
      assert.strictEqual(fee, 3000)
    })
  })

  describe('getSupportedFeatures', () => {
    it('should include constant-product', () => {
      const features = adapter.getSupportedFeatures()
      assert.ok(features.includes('constant-product'))
    })

    it('should include path-routing', () => {
      const features = adapter.getSupportedFeatures()
      assert.ok(features.includes('path-routing'))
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
      assert.strictEqual(stats.name, 'Test V2 DEX')
      assert.strictEqual(stats.type, 'uniswap-v2')
    })

    it('should include pairs cached count', async () => {
      await adapter.initialize()
      const stats = adapter.getStats()
      assert.ok('pairsCached' in stats)
    })
  })

  describe('subscribeToSwaps', () => {
    beforeEach(async () => {
      await adapter.initialize()
    })

    it('should not throw when subscribing', async () => {
      const pair = await adapter.getPool(
        { address: '0xToken0Address', symbol: 'TK0', decimals: 18 },
        { address: '0xToken1Address', symbol: 'TK1', decimals: 18 }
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
        { address: '0xToken0Address', symbol: 'TK0', decimals: 18 },
        { address: '0xToken1Address', symbol: 'TK1', decimals: 18 }
      )
      
      assert.doesNotThrow(() => {
        adapter.unsubscribeFromSwaps(pair)
      })
    })
  })
})
