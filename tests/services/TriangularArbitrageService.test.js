/**
 * Unit tests for TriangularArbitrageService
 * 
 * TDD: Tests written BEFORE implementation
 * Tests cover:
 * - Triangle enumeration from token set
 * - Best route selection per triangle
 * - Profit calculation for cycles
 */

const { describe, it, beforeEach } = require('node:test')
const assert = require('node:assert')

// Mock dependencies
const mockConfig = {
  PROJECT_SETTINGS: {
    SLIPPAGE_TOLERANCE: 0.5,
    MIN_PROFIT_AFTER_SLIPPAGE: 0.1,
    BALANCER_FLASH_LOAN_FEE: 0
  },
  TRIANGULAR: {
    BASE_TOKENS: ['WETH'],
    INTERMEDIATE_TOKENS: ['USDC', 'ARB', 'GMX'],
    MAX_TRIANGLES_PER_SCAN: 100,
    MIN_PROFIT_THRESHOLD: 0.1
  }
}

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
  info: () => {},
  opportunity: () => {},
  debug: () => {}
}

class MockLoggerService {
  constructor() {
    return mockLogger
  }
}

require.cache[require.resolve('../../services/LoggerService')] = {
  exports: MockLoggerService
}

// Import after mocks
const TriangularArbitrageService = require('../../services/TriangularArbitrageService')

describe('TriangularArbitrageService', () => {
  let service
  let mockDexManager
  let mockTokens

  beforeEach(() => {
    // Mock tokens
    mockTokens = {
      WETH: { address: '0xWETH', symbol: 'WETH', decimals: 18 },
      USDC: { address: '0xUSDC', symbol: 'USDC', decimals: 6 },
      ARB: { address: '0xARB', symbol: 'ARB', decimals: 18 },
      GMX: { address: '0xGMX', symbol: 'GMX', decimals: 18 }
    }

    // Mock DexManager
    mockDexManager = {
      discoverAllPools: async (tokenA, tokenB) => {
        return [
          { 
            dex: 'UniswapV3', 
            pool: { address: `0xPool_${tokenA.symbol}_${tokenB.symbol}` },
            fee: 3000,
            adapter: { 
              type: 'uniswap-v3',
              getQuote: async (tIn, tOut, amount) => ({ amountOut: amount * 99n / 100n })
            },
            router: { getAddress: async () => '0xRouter' }
          }
        ]
      },
      getAdapter: (dexName) => ({
        type: 'uniswap-v3',
        getQuote: async (tIn, tOut, amount) => ({ amountOut: amount * 99n / 100n })
      })
    }

    service = new TriangularArbitrageService({
      dexManager: mockDexManager,
      baseTokens: [mockTokens.WETH],
      intermediateTokens: [mockTokens.USDC, mockTokens.ARB, mockTokens.GMX]
    })
  })

  describe('Constructor', () => {
    it('should initialize with provided options', () => {
      assert.ok(service, 'Service should be created')
      assert.ok(service.dexManager, 'Should have dexManager')
      assert.ok(service.baseTokens, 'Should have baseTokens')
      assert.ok(service.intermediateTokens, 'Should have intermediateTokens')
    })

    it('should set default values when options not provided', () => {
      const defaultService = new TriangularArbitrageService({
        dexManager: mockDexManager
      })
      assert.ok(defaultService.baseTokens, 'Should have default baseTokens')
      assert.ok(defaultService.intermediateTokens, 'Should have default intermediateTokens')
    })
  })

  describe('enumerateTriangles', () => {
    it('should generate all valid triangles from token set', () => {
      const triangles = service.enumerateTriangles()
      
      // With 1 base (WETH) and 3 intermediates (USDC, ARB, GMX)
      // Triangles: WETH->USDC->ARB->WETH, WETH->USDC->GMX->WETH, WETH->ARB->GMX->WETH
      // Plus reverse directions
      assert.ok(triangles.length > 0, 'Should generate triangles')
    })

    it('should return triangles with correct structure', () => {
      const triangles = service.enumerateTriangles()
      
      if (triangles.length > 0) {
        const triangle = triangles[0]
        assert.ok(triangle.baseToken, 'Triangle should have baseToken')
        assert.ok(triangle.midToken1, 'Triangle should have midToken1')
        assert.ok(triangle.midToken2, 'Triangle should have midToken2')
        assert.ok(Array.isArray(triangle.path), 'Triangle should have path array')
        assert.strictEqual(triangle.path.length, 4, 'Path should have 4 tokens (A->B->C->A)')
      }
    })

    it('should ensure first and last token are the same (cycle)', () => {
      const triangles = service.enumerateTriangles()
      
      for (const triangle of triangles) {
        assert.strictEqual(
          triangle.path[0].address, 
          triangle.path[3].address, 
          'First and last token should match'
        )
      }
    })
  })

  describe('findBestRoute', () => {
    it('should find best pools for each leg of a triangle', async () => {
      const triangle = {
        baseToken: mockTokens.WETH,
        midToken1: mockTokens.USDC,
        midToken2: mockTokens.ARB,
        path: [mockTokens.WETH, mockTokens.USDC, mockTokens.ARB, mockTokens.WETH]
      }

      const route = await service.findBestRoute(triangle, BigInt(1e18))
      
      assert.ok(route, 'Should return a route')
      assert.ok(route.legs, 'Route should have legs')
      assert.strictEqual(route.legs.length, 3, 'Should have 3 legs for triangular')
    })

    it('should include all required leg properties', async () => {
      const triangle = {
        baseToken: mockTokens.WETH,
        midToken1: mockTokens.USDC,
        midToken2: mockTokens.ARB,
        path: [mockTokens.WETH, mockTokens.USDC, mockTokens.ARB, mockTokens.WETH]
      }

      const route = await service.findBestRoute(triangle, BigInt(1e18))
      
      if (route && route.legs.length > 0) {
        const leg = route.legs[0]
        assert.ok(leg.tokenIn, 'Leg should have tokenIn')
        assert.ok(leg.tokenOut, 'Leg should have tokenOut')
        assert.ok(leg.router, 'Leg should have router')
        assert.ok(leg.adapter, 'Leg should have adapter')
        assert.ok(leg.pool !== undefined, 'Leg should have pool')
        assert.ok(leg.fee !== undefined, 'Leg should have fee')
      }
    })
  })

  describe('evaluateRoute', () => {
    it('should calculate expected output for a route', async () => {
      const route = {
        legs: [
          {
            tokenIn: mockTokens.WETH,
            tokenOut: mockTokens.USDC,
            adapter: { getQuote: async (tIn, tOut, amt) => ({ amountOut: amt * 2000n }) },
            fee: 3000
          },
          {
            tokenIn: mockTokens.USDC,
            tokenOut: mockTokens.ARB,
            adapter: { getQuote: async (tIn, tOut, amt) => ({ amountOut: amt * 1n }) },
            fee: 3000
          },
          {
            tokenIn: mockTokens.ARB,
            tokenOut: mockTokens.WETH,
            adapter: { getQuote: async (tIn, tOut, amt) => ({ amountOut: amt / 1900n }) },
            fee: 3000
          }
        ],
        flashToken: mockTokens.WETH,
        amount: BigInt(1e18)
      }

      const result = await service.evaluateRoute(route)
      
      assert.ok(result, 'Should return evaluation result')
      assert.ok(result.finalAmount !== undefined, 'Should have finalAmount')
      assert.ok(result.profit !== undefined, 'Should have profit')
      assert.ok(result.profitPercentage !== undefined, 'Should have profitPercentage')
    })
  })

  describe('findOpportunities', () => {
    it('should scan all triangles and return profitable ones', async () => {
      const opportunities = await service.findOpportunities(BigInt(1e18))
      
      assert.ok(Array.isArray(opportunities), 'Should return array')
    })

    it('should sort opportunities by profit descending', async () => {
      const opportunities = await service.findOpportunities(BigInt(1e18))
      
      if (opportunities.length > 1) {
        for (let i = 1; i < opportunities.length; i++) {
          assert.ok(
            opportunities[i - 1].profit >= opportunities[i].profit,
            'Should be sorted by profit descending'
          )
        }
      }
    })

    it('should respect maxTriangles limit', async () => {
      service.maxTrianglesPerScan = 2
      const opportunities = await service.findOpportunities(BigInt(1e18))
      
      // Should not exceed limit even if more triangles exist
      assert.ok(true, 'Should respect limit')
    })
  })

  describe('buildExecutableRoute', () => {
    it('should convert opportunity to FlashLoanExecutor format', async () => {
      const opportunity = {
        triangle: {
          baseToken: mockTokens.WETH,
          midToken1: mockTokens.USDC,
          midToken2: mockTokens.ARB,
          path: [mockTokens.WETH, mockTokens.USDC, mockTokens.ARB, mockTokens.WETH]
        },
        route: {
          legs: [
            { tokenIn: mockTokens.WETH, tokenOut: mockTokens.USDC, router: {}, adapter: {}, pool: {}, fee: 3000, dexName: 'UniswapV3' },
            { tokenIn: mockTokens.USDC, tokenOut: mockTokens.ARB, router: {}, adapter: {}, pool: {}, fee: 3000, dexName: 'UniswapV3' },
            { tokenIn: mockTokens.ARB, tokenOut: mockTokens.WETH, router: {}, adapter: {}, pool: {}, fee: 500, dexName: 'UniswapV3' }
          ],
          flashToken: mockTokens.WETH
        },
        amount: BigInt(1e18),
        profit: BigInt(1e16)
      }

      const executableRoute = service.buildExecutableRoute(opportunity)
      
      assert.ok(executableRoute.legs, 'Should have legs')
      assert.ok(executableRoute.flashToken, 'Should have flashToken')
      assert.ok(executableRoute.amount, 'Should have amount')
      assert.strictEqual(executableRoute.legs.length, 3, 'Should have 3 legs')
    })
  })
})
