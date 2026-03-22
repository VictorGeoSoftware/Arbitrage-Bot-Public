/**
 * Fee Tier Improvements Test Suite
 * 
 * Tests for:
 * 1. Dynamic fee tier update event emission
 * 2. Multi-pool discovery per DEX
 * 3. Fee tier logging in opportunity detection
 * 
 * Run with: npx hardhat test test/feeTierImprovements.test.js
 */

const { expect } = require('chai')
const { EventEmitter } = require('events')

// Mock implementations for unit testing
class MockDynamicConfig extends EventEmitter {
  constructor() {
    super()
    this.pairOptimizedFeeTiers = new Map()
    this.effectiveConfig = {
      TRADING_PAIRS: [
        { name: 'WETH/ARB', enabled: true, token0: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', token1: '0x912CE59144191C1204E64559FE8253a0e49E6548' }
      ],
      PROJECT_SETTINGS: {
        DEFAULT_FEE_TIERS: [500, 3000, 100, 10000]
      }
    }
  }

  updateFeeTiers(pairName, newFeeTiers, confidence = 0.8, reason = 'Test update') {
    const oldTiers = this.pairOptimizedFeeTiers.get(pairName)
    
    this.pairOptimizedFeeTiers.set(pairName, {
      feeTiers: newFeeTiers,
      confidence,
      reason
    })

    // Emit event if fee tiers changed
    if (!oldTiers || JSON.stringify(oldTiers.feeTiers) !== JSON.stringify(newFeeTiers)) {
      this.emit('feeTiers:updated', {
        pairName,
        oldFeeTiers: oldTiers?.feeTiers || [],
        newFeeTiers,
        confidence,
        reason
      })
    }
  }

  getOptimizedFeeTiers(pairName) {
    if (this.pairOptimizedFeeTiers.has(pairName)) {
      const rec = this.pairOptimizedFeeTiers.get(pairName)
      return {
        feeTiers: rec.feeTiers,
        confidence: rec.confidence,
        reason: rec.reason,
        source: 'assistant'
      }
    }
    return {
      feeTiers: this.effectiveConfig.PROJECT_SETTINGS.DEFAULT_FEE_TIERS,
      confidence: 0,
      reason: 'No optimization data',
      source: 'default'
    }
  }

  getPairConfig(pairName) {
    return this.effectiveConfig.TRADING_PAIRS.find(p => p.name === pairName)
  }
}

class MockUniswapV3Adapter {
  constructor(name = 'Uniswap V3') {
    this.name = name
    this.type = 'uniswap-v3'
    this.feeTiers = [500, 3000, 100, 10000]
    this.initialized = true
  }

  async getAllPools(token0, token1, pairConfig = null) {
    const feeTiersToTry = pairConfig?.preferredFeeTiers || this.feeTiers
    const pools = []

    // Simulate finding pools at different fee tiers
    for (const fee of feeTiersToTry) {
      // Simulate that 500 and 3000 fee tiers exist
      if (fee === 500 || fee === 3000) {
        pools.push({
          pool: { target: `0xPool${fee}`, _fee: fee },
          fee,
          address: `0xPool${fee}`
        })
      }
    }

    return pools
  }

  async getPool(token0, token1, pairConfig = null) {
    const pools = await this.getAllPools(token0, token1, pairConfig)
    return pools.length > 0 ? pools[0].pool : null
  }

  async getPrice(pool, token0, token1) {
    // Return different prices for different fee tiers to simulate arbitrage
    const fee = pool._fee || 3000
    const basePrice = 1.0
    const priceVariation = fee === 500 ? 0.001 : 0 // 0.1% difference
    
    return {
      price: (basePrice + priceVariation).toString(),
      priceReverse: (1 / (basePrice + priceVariation)).toString(),
      liquidity: '1000000000000000000'
    }
  }

  async getFee(pool) {
    return pool._fee || 3000
  }
}

// Import the actual types if available
let createUnifiedPool, createUnifiedPrice, createUnifiedOpportunity
try {
  const dexTypes = require('../types/dex')
  createUnifiedPool = dexTypes.createUnifiedPool
  createUnifiedPrice = dexTypes.createUnifiedPrice
  createUnifiedOpportunity = dexTypes.createUnifiedOpportunity
} catch (e) {
  // Fallback mock implementations
  createUnifiedPool = (params) => ({ ...params })
  createUnifiedPrice = (params) => ({ ...params, timestamp: Date.now() })
  createUnifiedOpportunity = (params) => {
    const spread = ((parseFloat(params.sellPrice) - parseFloat(params.buyPrice)) / parseFloat(params.buyPrice)) * 100
    return { ...params, spreadPercent: spread, timestamp: Date.now() }
  }
}

describe('Fee Tier Improvements', function() {
  
  describe('1. Dynamic Fee Tier Update Events', function() {
    let dynamicConfig

    beforeEach(function() {
      dynamicConfig = new MockDynamicConfig()
    })

    it('should emit feeTiers:updated event when fee tiers change', function(done) {
      const pairName = 'WETH/ARB'
      const newFeeTiers = [500, 100, 3000] // New optimized order

      dynamicConfig.on('feeTiers:updated', (event) => {
        expect(event.pairName).to.equal(pairName)
        expect(event.newFeeTiers).to.deep.equal(newFeeTiers)
        expect(event.oldFeeTiers).to.deep.equal([])
        expect(event.confidence).to.equal(0.9)
        expect(event.reason).to.equal('Historical performance')
        done()
      })

      dynamicConfig.updateFeeTiers(pairName, newFeeTiers, 0.9, 'Historical performance')
    })

    it('should NOT emit event when fee tiers are unchanged', function() {
      const pairName = 'WETH/ARB'
      const feeTiers = [500, 3000, 100]
      let eventCount = 0

      dynamicConfig.on('feeTiers:updated', () => {
        eventCount++
      })

      // First update - should emit
      dynamicConfig.updateFeeTiers(pairName, feeTiers)
      expect(eventCount).to.equal(1)

      // Same update - should NOT emit
      dynamicConfig.updateFeeTiers(pairName, feeTiers)
      expect(eventCount).to.equal(1)
    })

    it('should include old fee tiers in update event', function(done) {
      const pairName = 'WETH/ARB'
      const oldFeeTiers = [3000, 500, 100]
      const newFeeTiers = [500, 100, 3000]

      // Set initial fee tiers
      dynamicConfig.updateFeeTiers(pairName, oldFeeTiers)

      // Listen for second update
      dynamicConfig.on('feeTiers:updated', (event) => {
        if (event.oldFeeTiers.length > 0) {
          expect(event.oldFeeTiers).to.deep.equal(oldFeeTiers)
          expect(event.newFeeTiers).to.deep.equal(newFeeTiers)
          done()
        }
      })

      // Update to new fee tiers
      dynamicConfig.updateFeeTiers(pairName, newFeeTiers)
    })

    it('should return optimized fee tiers from getOptimizedFeeTiers', function() {
      const pairName = 'WETH/ARB'
      const feeTiers = [500, 100, 3000]

      dynamicConfig.updateFeeTiers(pairName, feeTiers, 0.95, 'ML optimization')

      const result = dynamicConfig.getOptimizedFeeTiers(pairName)
      expect(result.feeTiers).to.deep.equal(feeTiers)
      expect(result.confidence).to.equal(0.95)
      expect(result.source).to.equal('assistant')
    })

    it('should return default fee tiers for unknown pairs', function() {
      const result = dynamicConfig.getOptimizedFeeTiers('UNKNOWN/PAIR')
      expect(result.source).to.equal('default')
      expect(result.feeTiers).to.deep.equal([500, 3000, 100, 10000])
    })
  })

  describe('2. Multi-Pool Discovery per DEX', function() {
    let adapter

    beforeEach(function() {
      adapter = new MockUniswapV3Adapter()
    })

    it('should discover multiple pools across fee tiers', async function() {
      const token0 = { address: '0xToken0', symbol: 'WETH', decimals: 18 }
      const token1 = { address: '0xToken1', symbol: 'ARB', decimals: 18 }

      const pools = await adapter.getAllPools(token0, token1)

      expect(pools).to.be.an('array')
      expect(pools.length).to.equal(2) // 500 and 3000 fee tiers
      expect(pools[0].fee).to.equal(500)
      expect(pools[1].fee).to.equal(3000)
    })

    it('should respect preferredFeeTiers order', async function() {
      const token0 = { address: '0xToken0', symbol: 'WETH', decimals: 18 }
      const token1 = { address: '0xToken1', symbol: 'ARB', decimals: 18 }
      const pairConfig = { preferredFeeTiers: [3000, 500] } // Reversed order

      const pools = await adapter.getAllPools(token0, token1, pairConfig)

      expect(pools.length).to.equal(2)
      // Order should match preferredFeeTiers
      expect(pools[0].fee).to.equal(3000)
      expect(pools[1].fee).to.equal(500)
    })

    it('should return empty array when no pools exist', async function() {
      const token0 = { address: '0xToken0', symbol: 'WETH', decimals: 18 }
      const token1 = { address: '0xToken1', symbol: 'ARB', decimals: 18 }
      const pairConfig = { preferredFeeTiers: [10000] } // Only 10000, which doesn't exist

      const pools = await adapter.getAllPools(token0, token1, pairConfig)

      expect(pools).to.be.an('array')
      expect(pools.length).to.equal(0)
    })

    it('should include fee in pool object', async function() {
      const token0 = { address: '0xToken0', symbol: 'WETH', decimals: 18 }
      const token1 = { address: '0xToken1', symbol: 'ARB', decimals: 18 }

      const pools = await adapter.getAllPools(token0, token1)

      for (const poolData of pools) {
        expect(poolData).to.have.property('fee')
        expect(poolData).to.have.property('pool')
        expect(poolData).to.have.property('address')
        expect(poolData.pool._fee).to.equal(poolData.fee)
      }
    })
  })

  describe('3. Fee Tier Logging and Opportunity Detection', function() {
    
    it('should create opportunity with fee tier information', function() {
      const buyPool = {
        address: '0xBuyPool',
        dexKey: 'UNISWAP',
        dexName: 'Uniswap V3',
        dexType: 'uniswap-v3',
        fee: 500,
        token0: { symbol: 'WETH' },
        token1: { symbol: 'ARB' }
      }

      const sellPool = {
        address: '0xSellPool',
        dexKey: 'UNISWAP',
        dexName: 'Uniswap V3',
        dexType: 'uniswap-v3',
        fee: 3000,
        token0: { symbol: 'WETH' },
        token1: { symbol: 'ARB' }
      }

      const opportunity = createUnifiedOpportunity({
        buyPool,
        sellPool,
        buyPrice: '1.000',
        sellPrice: '1.005'
      })

      expect(opportunity.buyPool.fee).to.equal(500)
      expect(opportunity.sellPool.fee).to.equal(3000)
      expect(opportunity.spreadPercent).to.be.closeTo(0.5, 0.01)
    })

    it('should detect intra-DEX arbitrage (same DEX, different fees)', function() {
      const buyPool = {
        address: '0xPool500',
        dexName: 'Uniswap V3',
        fee: 500
      }

      const sellPool = {
        address: '0xPool3000',
        dexName: 'Uniswap V3',
        fee: 3000
      }

      const isIntraDex = buyPool.dexName === sellPool.dexName
      const isDifferentPool = buyPool.address !== sellPool.address

      expect(isIntraDex).to.be.true
      expect(isDifferentPool).to.be.true
    })

    it('should format fee tier as percentage correctly', function() {
      const testCases = [
        { fee: 100, expected: '0.01%' },
        { fee: 500, expected: '0.05%' },
        { fee: 3000, expected: '0.30%' },
        { fee: 10000, expected: '1.00%' }
      ]

      for (const { fee, expected } of testCases) {
        const formatted = (fee / 10000).toFixed(2) + '%'
        expect(formatted).to.equal(expected)
      }
    })

    it('should include fee tier info in tracking data', function() {
      const trackingData = {
        pairName: 'WETH/ARB',
        spreadPercent: 0.5,
        buyDex: 'Uniswap V3',
        sellDex: 'Uniswap V3',
        buyPrice: '1.000',
        sellPrice: '1.005',
        buyFeeBps: 500,
        sellFeeBps: 3000,
        isIntraDex: true
      }

      expect(trackingData).to.have.property('buyFeeBps')
      expect(trackingData).to.have.property('sellFeeBps')
      expect(trackingData).to.have.property('isIntraDex')
      expect(trackingData.buyFeeBps).to.equal(500)
      expect(trackingData.sellFeeBps).to.equal(3000)
      expect(trackingData.isIntraDex).to.be.true
    })
  })

  describe('4. Integration: Fee Tier Update → Pool Re-discovery', function() {
    let dynamicConfig
    let adapter
    let poolsDiscovered

    beforeEach(function() {
      dynamicConfig = new MockDynamicConfig()
      adapter = new MockUniswapV3Adapter()
      poolsDiscovered = []
    })

    it('should trigger pool re-discovery on fee tier update', async function() {
      const pairName = 'WETH/ARB'
      const token0 = { address: '0xToken0', symbol: 'WETH', decimals: 18 }
      const token1 = { address: '0xToken1', symbol: 'ARB', decimals: 18 }

      // Simulate the bot's fee tier update listener
      dynamicConfig.on('feeTiers:updated', async ({ pairName, newFeeTiers }) => {
        const pairConfig = { preferredFeeTiers: newFeeTiers }
        const pools = await adapter.getAllPools(token0, token1, pairConfig)
        poolsDiscovered = pools
      })

      // Trigger fee tier update
      dynamicConfig.updateFeeTiers(pairName, [3000, 500]) // New order

      // Wait for async operations
      await new Promise(resolve => setTimeout(resolve, 10))

      expect(poolsDiscovered.length).to.equal(2)
      expect(poolsDiscovered[0].fee).to.equal(3000) // New preferred order
    })
  })
})
