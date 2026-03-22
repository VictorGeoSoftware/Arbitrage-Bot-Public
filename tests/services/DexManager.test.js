/**
 * Unit tests for services/DexManager.js
 * Tests the unified DEX management service
 */

const { describe, it, beforeEach, mock } = require('node:test')
const assert = require('node:assert')

const DexManager = require('../../services/DexManager')
const { isUnifiedPool, isUnifiedPrice } = require('../../types/dex')

describe('DexManager', () => {
  
  // Mock adapter factory
  function createMockAdapter(name, type, options = {}) {
    const pools = options.pools || new Map()
    const prices = options.prices || {}
    
    return {
      name,
      type,
      initialized: true,
      
      async initialize() {
        this.initialized = true
      },
      
      async getPool(token0, token1) {
        const key = `${token0.address}:${token1.address}`
        return pools.get(key) || null
      },
      
      async getPrice(pool, token0, token1, opts) {
        return prices[pool.target] || { price: '1000', liquidity: '1000000' }
      },
      
      async getFee(pool) {
        return options.fee || 3000
      },
      
      async getQuote(tokenIn, tokenOut, amountIn, opts) {
        return {
          amountOut: amountIn * 99n / 100n,
          priceImpact: 0.1
        }
      },
      
      getRouter() {
        return { address: '0xrouter' }
      },
      
      subscribeToSwaps(pool, callback) {
        pool._swapCallback = callback
      },
      
      unsubscribeFromSwaps(pool) {
        delete pool._swapCallback
      }
    }
  }
  
  // Mock tokens
  const mockToken0 = {
    address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    symbol: 'WETH',
    decimals: 18
  }
  
  const mockToken1 = {
    address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
    symbol: 'USDT',
    decimals: 6
  }
  
  describe('constructor', () => {
    it('should create instance with default options', () => {
      const manager = new DexManager()
      
      assert.strictEqual(manager.initialized, false)
      assert.strictEqual(manager.adapters.size, 0)
      assert.strictEqual(manager.priceCacheTTL, 2000)
    })
    
    it('should accept custom options', () => {
      const manager = new DexManager({
        priceCacheTTL: 5000,
        logger: console
      })
      
      assert.strictEqual(manager.priceCacheTTL, 5000)
    })
  })
  
  describe('initialize', () => {
    it('should register adapters', async () => {
      const manager = new DexManager()
      const mockAdapters = {
        UNISWAP: createMockAdapter('Uniswap V3', 'uniswap-v3'),
        CAMELOT: createMockAdapter('Camelot V3', 'algebra')
      }
      
      await manager.initialize(mockAdapters)
      
      assert.strictEqual(manager.initialized, true)
      assert.strictEqual(manager.adapters.size, 2)
      assert.ok(manager.adapters.has('UNISWAP'))
      assert.ok(manager.adapters.has('CAMELOT'))
    })
    
    it('should initialize uninitialized adapters', async () => {
      const manager = new DexManager()
      const adapter = createMockAdapter('Test', 'uniswap-v3')
      adapter.initialized = false
      
      let initCalled = false
      adapter.initialize = async () => { initCalled = true; adapter.initialized = true }
      
      await manager.initialize({ TEST: adapter })
      
      assert.strictEqual(initCalled, true)
    })
  })
  
  describe('getDexKeys', () => {
    it('should return all registered DEX keys', async () => {
      const manager = new DexManager()
      await manager.initialize({
        UNISWAP: createMockAdapter('Uniswap', 'uniswap-v3'),
        PANCAKESWAP: createMockAdapter('PancakeSwap', 'uniswap-v3'),
        CAMELOT: createMockAdapter('Camelot V3', 'algebra')
      })
      
      const keys = manager.getDexKeys()
      
      assert.deepStrictEqual(keys.sort(), ['CAMELOT', 'PANCAKESWAP', 'UNISWAP'])
    })
  })
  
  describe('getAdapter', () => {
    it('should return adapter by key', async () => {
      const manager = new DexManager()
      const uniAdapter = createMockAdapter('Uniswap', 'uniswap-v3')
      await manager.initialize({ UNISWAP: uniAdapter })
      
      const adapter = manager.getAdapter('UNISWAP')
      
      assert.strictEqual(adapter, uniAdapter)
    })
    
    it('should return null for unknown key', async () => {
      const manager = new DexManager()
      await manager.initialize({})
      
      const adapter = manager.getAdapter('UNKNOWN')
      
      assert.strictEqual(adapter, null)
    })
  })
  
  describe('discoverPools', () => {
    it('should discover pools from all adapters', async () => {
      const manager = new DexManager()
      
      const uniPool = { target: '0xUniPool' }
      const tjPool = { target: '0xTJPool' }
      
      const uniAdapter = createMockAdapter('Uniswap V3', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, uniPool]])
      })
      const camelotAdapter = createMockAdapter('Camelot V3', 'algebra', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, tjPool]]),
        fee: 3000
      })
      
      await manager.initialize({ UNISWAP: uniAdapter, CAMELOT: camelotAdapter })
      
      const pools = await manager.discoverPools(mockToken0, mockToken1)
      
      assert.strictEqual(pools.size, 2)
      assert.ok(pools.has('UNISWAP'))
      assert.ok(pools.has('CAMELOT'))
      
      // Verify UnifiedPool structure
      const uniUnifiedPool = pools.get('UNISWAP')
      assert.ok(isUnifiedPool(uniUnifiedPool))
      assert.strictEqual(uniUnifiedPool.dexKey, 'UNISWAP')
      assert.strictEqual(uniUnifiedPool.dexName, 'Uniswap V3')
      assert.strictEqual(uniUnifiedPool.dexType, 'uniswap-v3')
    })
    
    it('should cache discovered pools', async () => {
      const manager = new DexManager()
      
      let callCount = 0
      const adapter = createMockAdapter('Test', 'uniswap-v3')
      adapter.getPool = async () => { callCount++; return { target: '0xpool' } }
      
      await manager.initialize({ TEST: adapter })
      
      await manager.discoverPools(mockToken0, mockToken1)
      await manager.discoverPools(mockToken0, mockToken1)
      
      assert.strictEqual(callCount, 1) // Only called once due to caching
    })
    
    it('should handle adapter errors gracefully', async () => {
      const manager = new DexManager()
      
      const goodAdapter = createMockAdapter('Good', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xgood' }]])
      })
      const badAdapter = createMockAdapter('Bad', 'uniswap-v3')
      badAdapter.getPool = async () => { throw new Error('Network error') }
      
      await manager.initialize({ GOOD: goodAdapter, BAD: badAdapter })
      
      const pools = await manager.discoverPools(mockToken0, mockToken1)
      
      assert.strictEqual(pools.size, 1)
      assert.ok(pools.has('GOOD'))
    })
    
    it('should skip adapters that return no pool', async () => {
      const manager = new DexManager()
      
      const hasPool = createMockAdapter('HasPool', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xpool' }]])
      })
      const noPool = createMockAdapter('NoPool', 'uniswap-v3')
      
      await manager.initialize({ HAS: hasPool, NO: noPool })
      
      const pools = await manager.discoverPools(mockToken0, mockToken1)
      
      assert.strictEqual(pools.size, 1)
      assert.ok(pools.has('HAS'))
    })
  })
  
  describe('getPrices', () => {
    it('should get prices from all pools', async () => {
      const manager = new DexManager()
      
      const uniAdapter = createMockAdapter('Uniswap V3', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xUniPool' }]]),
        prices: { '0xUniPool': { price: '1850.00', liquidity: '1000000' } }
      })
      const camelotAdapter = createMockAdapter('Camelot V3', 'algebra', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xCamelotPool' }]]),
        prices: { '0xCamelotPool': { price: '1852.00', liquidity: '500000' } },
        fee: 3000
      })
      
      await manager.initialize({ UNISWAP: uniAdapter, CAMELOT: camelotAdapter })
      
      const prices = await manager.getPrices(mockToken0, mockToken1)
      
      assert.strictEqual(prices.size, 2)
      
      const uniPrice = prices.get('UNISWAP')
      assert.ok(isUnifiedPrice(uniPrice))
      assert.strictEqual(uniPrice.price, '1850.00')
      assert.strictEqual(uniPrice.dexKey, 'UNISWAP')
      
      const camelotPrice = prices.get('CAMELOT')
      assert.strictEqual(camelotPrice.price, '1852.00')
    })
    
    it('should cache prices with TTL', async () => {
      const manager = new DexManager({ priceCacheTTL: 100 })
      
      let callCount = 0
      const adapter = createMockAdapter('Test', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xpool' }]])
      })
      adapter.getPrice = async () => { callCount++; return { price: '1000', liquidity: '1000' } }
      
      await manager.initialize({ TEST: adapter })
      
      await manager.getPrices(mockToken0, mockToken1)
      await manager.getPrices(mockToken0, mockToken1)
      
      assert.strictEqual(callCount, 1) // Cached
      
      // Wait for cache to expire
      await new Promise(resolve => setTimeout(resolve, 150))
      
      await manager.getPrices(mockToken0, mockToken1)
      assert.strictEqual(callCount, 2) // Cache expired
    })
  })
  
  describe('findArbitrageOpportunity', () => {
    it('should find opportunity when spread exists', async () => {
      const manager = new DexManager()
      
      const uniAdapter = createMockAdapter('Uniswap V3', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xUni' }]]),
        prices: { '0xUni': { price: '1850.00', liquidity: '1000000' } }
      })
      const camelotAdapter = createMockAdapter('Camelot V3', 'algebra', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xCamelot' }]]),
        prices: { '0xCamelot': { price: '1860.00', liquidity: '500000' } },
        fee: 3000
      })
      
      await manager.initialize({ UNISWAP: uniAdapter, CAMELOT: camelotAdapter })
      
      const opportunity = await manager.findArbitrageOpportunity(mockToken0, mockToken1, {
        minSpread: 0.1
      })
      
      assert.ok(opportunity)
      assert.strictEqual(opportunity.buyPool.dexKey, 'UNISWAP')
      assert.strictEqual(opportunity.sellPool.dexKey, 'CAMELOT')
      assert.strictEqual(opportunity.buyPrice, '1850.00')
      assert.strictEqual(opportunity.sellPrice, '1860.00')
      assert.ok(opportunity.spreadPercent > 0.5) // ~0.54%
    })
    
    it('should return null when spread is below minimum', async () => {
      const manager = new DexManager()
      
      const uniAdapter = createMockAdapter('Uniswap V3', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xUni' }]]),
        prices: { '0xUni': { price: '1850.00', liquidity: '1000000' } }
      })
      const camelotAdapter = createMockAdapter('Camelot V3', 'algebra', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xCamelot' }]]),
        prices: { '0xCamelot': { price: '1850.10', liquidity: '500000' } },
        fee: 3000
      })
      
      await manager.initialize({ UNISWAP: uniAdapter, CAMELOT: camelotAdapter })
      
      const opportunity = await manager.findArbitrageOpportunity(mockToken0, mockToken1, {
        minSpread: 0.1 // 0.1% minimum
      })
      
      assert.strictEqual(opportunity, null)
    })
    
    it('should return null with less than 2 pools', async () => {
      const manager = new DexManager()
      
      const adapter = createMockAdapter('Test', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xpool' }]])
      })
      
      await manager.initialize({ TEST: adapter })
      
      const opportunity = await manager.findArbitrageOpportunity(mockToken0, mockToken1)
      
      assert.strictEqual(opportunity, null)
    })
  })
  
  describe('subscribeToSwaps', () => {
    it('should subscribe to swaps on all pools', async () => {
      const manager = new DexManager()
      
      const pool1 = { target: '0xpool1' }
      const pool2 = { target: '0xpool2' }
      
      const adapter1 = createMockAdapter('DEX1', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, pool1]])
      })
      const adapter2 = createMockAdapter('DEX2', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, pool2]])
      })
      
      await manager.initialize({ DEX1: adapter1, DEX2: adapter2 })
      
      const events = []
      const count = await manager.subscribeToSwaps(mockToken0, mockToken1, (event) => {
        events.push(event)
      })
      
      assert.strictEqual(count, 2)
      
      // Simulate swap events
      pool1._swapCallback({ amount: 100n })
      pool2._swapCallback({ amount: 200n })
      
      assert.strictEqual(events.length, 2)
      assert.strictEqual(events[0].dexKey, 'DEX1')
      assert.strictEqual(events[1].dexKey, 'DEX2')
    })
    
    it('should emit swap event on manager', async () => {
      const manager = new DexManager()
      
      const pool = { target: '0xpool' }
      const adapter = createMockAdapter('Test', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, pool]])
      })
      
      await manager.initialize({ TEST: adapter })
      
      const managerEvents = []
      manager.on('swap', (event) => managerEvents.push(event))
      
      await manager.subscribeToSwaps(mockToken0, mockToken1, () => {})
      
      pool._swapCallback({ amount: 100n })
      
      assert.strictEqual(managerEvents.length, 1)
      assert.strictEqual(managerEvents[0].dexKey, 'TEST')
    })
  })
  
  describe('unsubscribeFromSwaps', () => {
    it('should unsubscribe from all pools', async () => {
      const manager = new DexManager()
      
      const pool = { target: '0xpool' }
      const adapter = createMockAdapter('Test', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, pool]])
      })
      
      await manager.initialize({ TEST: adapter })
      
      await manager.subscribeToSwaps(mockToken0, mockToken1, () => {})
      assert.ok(pool._swapCallback)
      
      manager.unsubscribeFromSwaps(mockToken0, mockToken1)
      assert.strictEqual(pool._swapCallback, undefined)
    })
  })
  
  describe('getQuote', () => {
    it('should get quote from pool adapter', async () => {
      const manager = new DexManager()
      
      const pool = { target: '0xpool' }
      const adapter = createMockAdapter('Test', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, pool]])
      })
      
      await manager.initialize({ TEST: adapter })
      
      const pools = await manager.discoverPools(mockToken0, mockToken1)
      const unifiedPool = pools.get('TEST')
      
      const quote = await manager.getQuote(unifiedPool, mockToken0, mockToken1, 1000n)
      
      assert.strictEqual(quote.dexKey, 'TEST')
      assert.strictEqual(quote.amountIn, 1000n)
      assert.ok(quote.amountOut > 0n)
    })
    
    it('should throw for invalid pool', async () => {
      const manager = new DexManager()
      await manager.initialize({})
      
      await assert.rejects(
        () => manager.getQuote({ invalid: true }, mockToken0, mockToken1, 1000n),
        /Invalid pool/
      )
    })
  })
  
  describe('getRouter', () => {
    it('should return router from pool adapter', async () => {
      const manager = new DexManager()
      
      const pool = { target: '0xpool' }
      const adapter = createMockAdapter('Test', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, pool]])
      })
      
      await manager.initialize({ TEST: adapter })
      
      const pools = await manager.discoverPools(mockToken0, mockToken1)
      const unifiedPool = pools.get('TEST')
      
      const router = manager.getRouter(unifiedPool)
      
      assert.ok(router)
      assert.strictEqual(router.address, '0xrouter')
    })
  })
  
  describe('clearCache', () => {
    it('should clear all caches', async () => {
      const manager = new DexManager()
      
      const adapter = createMockAdapter('Test', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xpool' }]])
      })
      
      await manager.initialize({ TEST: adapter })
      
      await manager.discoverPools(mockToken0, mockToken1)
      await manager.getPrices(mockToken0, mockToken1)
      
      assert.strictEqual(manager.poolCache.size, 1)
      assert.strictEqual(manager.priceCache.size, 1)
      
      manager.clearCache()
      
      assert.strictEqual(manager.poolCache.size, 0)
      assert.strictEqual(manager.priceCache.size, 0)
    })
  })
  
  describe('getStats', () => {
    it('should return statistics', async () => {
      const manager = new DexManager()
      
      const adapter = createMockAdapter('Test', 'uniswap-v3', {
        pools: new Map([[`${mockToken0.address}:${mockToken1.address}`, { target: '0xpool' }]])
      })
      
      await manager.initialize({ TEST: adapter })
      
      await manager.discoverPools(mockToken0, mockToken1)
      await manager.getPrices(mockToken0, mockToken1)
      
      const stats = manager.getStats()
      
      assert.strictEqual(stats.adaptersRegistered, 1)
      assert.strictEqual(stats.poolsDiscovered, 1)
      assert.strictEqual(stats.pricesFetched, 1)
      assert.strictEqual(stats.poolsCached, 1)
    })
  })
})
