const { describe, it, beforeEach, mock } = require('node:test')
const assert = require('node:assert')

// Mock ethers
const mockPool = {
  target: '0xPoolAddress',
  slot0: async () => [BigInt('79228162514264337593543950336'), 0, 0, 0, 0, 0, true], // sqrtPriceX96 = 1
  liquidity: async () => BigInt('1000000000000000000000'), // 1000 tokens
  token0: async () => '0xToken0Address',
  fee: async () => 3000,
  on: (event, callback) => {},
  off: (event, callback) => {}
}

const mockFactory = {
  getPool: async (token0, token1, fee) => '0xPoolAddress'
}

const mockQuoter = {
  quoteExactInputSingle: {
    staticCall: async (tokenIn, tokenOut, fee, amountIn, sqrtPriceLimitX96) => {
      // Return 99% of input (simulating 1% slippage)
      return [amountIn * 99n / 100n]
    }
  }
}

const mockRouter = {
  getAddress: async () => '0xRouterAddress'
}

const mockProvider = {
  getCode: async (address) => '0x1234' // Non-empty = contract exists
}

// Mock config
const mockConfig = {
  name: 'Uniswap V3',
  contracts: {
    FACTORY_V3: '0xFactoryAddress',
    ROUTER_V3: '0xRouterAddress',
    QUOTER_V3: '0xQuoterAddress'
  },
  fee: 3000,
  abiType: 'IUniswapV3Pool'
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

describe('UniswapV3Adapter', () => {
  let UniswapV3Adapter
  let adapter
  
  beforeEach(async () => {
    // Import fresh instance
    UniswapV3Adapter = require('../../adapters/UniswapV3Adapter')
    adapter = new UniswapV3Adapter(mockConfig, mockProvider)
    
    // Mock internal contracts
    adapter.factory = mockFactory
    adapter.router = mockRouter
    adapter.quoter = mockQuoter
    adapter.initialized = true
  })

  describe('constructor', () => {
    it('should set correct type', () => {
      assert.strictEqual(adapter.type, 'uniswap-v3')
    })

    it('should set name from config', () => {
      assert.strictEqual(adapter.name, 'Uniswap V3')
    })

    it('should not be initialized by default', () => {
      const freshAdapter = new UniswapV3Adapter(mockConfig, mockProvider)
      assert.strictEqual(freshAdapter.initialized, false)
    })
  })

  describe('getPool', () => {
    it('should return pool contract for valid pair', async () => {
      // Mock the pool creation
      adapter._createPoolContract = (address) => mockPool
      
      const pool = await adapter.getPool(mockToken0, mockToken1)
      
      assert.ok(pool)
      assert.strictEqual(pool.target, '0xPoolAddress')
    })

    it('should try multiple fee tiers', async () => {
      let triedFees = []
      adapter.factory = {
        getPool: async (t0, t1, fee) => {
          triedFees.push(fee)
          if (fee === 500) return '0xPoolAddress'
          return '0x0000000000000000000000000000000000000000'
        }
      }
      adapter._createPoolContract = (address) => mockPool
      
      await adapter.getPool(mockToken0, mockToken1)
      
      assert.ok(triedFees.includes(3000))
      assert.ok(triedFees.includes(500))
    })

    it('should return null if no pool found', async () => {
      adapter.factory = {
        getPool: async () => '0x0000000000000000000000000000000000000000'
      }
      
      const pool = await adapter.getPool(mockToken0, mockToken1)
      
      assert.strictEqual(pool, null)
    })

    it('should cache pool contracts', async () => {
      adapter._createPoolContract = (address) => mockPool
      
      const pool1 = await adapter.getPool(mockToken0, mockToken1)
      const pool2 = await adapter.getPool(mockToken0, mockToken1)
      
      assert.strictEqual(pool1, pool2)
    })
  })

  describe('getPrice', () => {
    it('should calculate price from sqrtPriceX96', async () => {
      const result = await adapter.getPrice(mockPool, mockToken0, mockToken1)
      
      assert.ok(result.price)
      assert.ok(parseFloat(result.price) > 0)
    })

    it('should include liquidity in result', async () => {
      const result = await adapter.getPrice(mockPool, mockToken0, mockToken1)
      
      assert.ok(result.liquidity)
    })

    it('should include pool address in result', async () => {
      const result = await adapter.getPrice(mockPool, mockToken0, mockToken1)
      
      assert.strictEqual(result.poolAddress, '0xPoolAddress')
    })

    it('should throw on insufficient liquidity', async () => {
      const lowLiquidityPool = {
        ...mockPool,
        liquidity: async () => BigInt('100') // Very low
      }
      
      await assert.rejects(
        () => adapter.getPrice(lowLiquidityPool, mockToken0, mockToken1, { 
          minLiquidity: BigInt('1000000000000000000')
        }),
        /insufficient.*liquidity/i
      )
    })
  })

  describe('getQuote', () => {
    it('should return quote from quoter contract', async () => {
      const amountIn = BigInt('1000000000000000000') // 1 token
      
      const result = await adapter.getQuote(mockToken0, mockToken1, amountIn)
      
      assert.ok(result.amountOut)
      assert.strictEqual(result.amountIn, amountIn)
    })

    it('should calculate price impact', async () => {
      const amountIn = BigInt('1000000000000000000')
      
      const result = await adapter.getQuote(mockToken0, mockToken1, amountIn)
      
      assert.ok('priceImpact' in result)
    })

    it('should throw if quoter not available', async () => {
      adapter.quoter = null
      
      await assert.rejects(
        () => adapter.getQuote(mockToken0, mockToken1, BigInt('1000')),
        /quoter.*not.*available/i
      )
    })
  })

  describe('checkLiquidity', () => {
    it('should return sufficient for adequate liquidity', async () => {
      const tradeAmount = BigInt('100000000000000000') // 0.1 token
      
      const result = await adapter.checkLiquidity(
        mockPool, 
        tradeAmount, 
        mockToken0, 
        mockToken1
      )
      
      assert.strictEqual(result.sufficient, true)
    })

    it('should return insufficient for large trades', async () => {
      const hugeTradeAmount = BigInt('100000000000000000000000') // 100,000 tokens
      
      const result = await adapter.checkLiquidity(
        mockPool, 
        hugeTradeAmount, 
        mockToken0, 
        mockToken1,
        { maxUtilization: 30 }
      )
      
      assert.strictEqual(result.sufficient, false)
      assert.ok(result.reason)
    })

    it('should include utilization percentage', async () => {
      const tradeAmount = BigInt('100000000000000000')
      
      const result = await adapter.checkLiquidity(
        mockPool, 
        tradeAmount, 
        mockToken0, 
        mockToken1
      )
      
      assert.ok('utilizationPercent' in result)
    })
  })

  describe('getFee', () => {
    it('should return fee from pool', async () => {
      const fee = await adapter.getFee(mockPool)
      
      assert.strictEqual(fee, 3000)
    })

    it('should return default fee if no pool', async () => {
      const fee = await adapter.getFee()
      
      assert.strictEqual(fee, mockConfig.fee)
    })
  })

  describe('getSupportedFeatures', () => {
    it('should include quotes feature', () => {
      const features = adapter.getSupportedFeatures()
      
      assert.ok(features.includes('quotes'))
    })

    it('should include concentrated-liquidity feature', () => {
      const features = adapter.getSupportedFeatures()
      
      assert.ok(features.includes('concentrated-liquidity'))
    })
  })

  describe('subscribeToSwaps', () => {
    it('should attach event listener to pool', () => {
      let eventAttached = false
      const testPool = {
        ...mockPool,
        on: (event, callback) => {
          if (event === 'Swap') eventAttached = true
        }
      }
      
      adapter.subscribeToSwaps(testPool, () => {})
      
      assert.strictEqual(eventAttached, true)
    })
  })

  describe('getStats', () => {
    it('should return adapter statistics', () => {
      const stats = adapter.getStats()
      
      assert.strictEqual(stats.name, 'Uniswap V3')
      assert.strictEqual(stats.type, 'uniswap-v3')
      assert.strictEqual(stats.initialized, true)
    })
  })
})
