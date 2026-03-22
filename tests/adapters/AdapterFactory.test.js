const { describe, it, beforeEach } = require('node:test')
const assert = require('node:assert')

const {
  createAdapter,
  createAdaptersFromRegistry,
  detectAdapterType,
  getSupportedTypes,
  isTypeSupported
} = require('../../adapters/AdapterFactory')

const mockProvider = {
  getCode: async () => '0x1234'
}

describe('AdapterFactory', () => {
  describe('detectAdapterType', () => {
    it('should detect uniswap-v3 from explicit adapterType', () => {
      const config = { adapterType: 'uniswap-v3' }
      assert.strictEqual(detectAdapterType(config), 'uniswap-v3')
    })

    it('should detect algebra from explicit adapterType', () => {
      const config = { adapterType: 'algebra' }
      assert.strictEqual(detectAdapterType(config), 'algebra')
    })

    it('should detect uniswap-v3 from contract names', () => {
      const config = {
        contracts: {
          FACTORY_V3: '0x123',
          QUOTER_V3: '0x456'
        }
      }
      assert.strictEqual(detectAdapterType(config), 'uniswap-v3')
    })

    it('should detect algebra from contract names', () => {
      const config = {
        contracts: {
          ALGEBRA_FACTORY: '0x123',
          ALGEBRA_QUOTER: '0x456'
        }
      }
      assert.strictEqual(detectAdapterType(config), 'algebra')
    })

    it('should detect from abiType', () => {
      const v3Config = { abiType: 'IUniswapV3Pool' }
      const algebraConfig = { abiType: 'IAlgebraPool' }
      
      assert.strictEqual(detectAdapterType(v3Config), 'uniswap-v3')
      assert.strictEqual(detectAdapterType(algebraConfig), 'algebra')
    })

    it('should default to uniswap-v3', () => {
      const config = {}
      assert.strictEqual(detectAdapterType(config), 'uniswap-v3')
    })
  })

  describe('createAdapter', () => {
    it('should create UniswapV3Adapter for uniswap-v3 type', () => {
      const config = {
        name: 'Test DEX',
        adapterType: 'uniswap-v3',
        contracts: {
          FACTORY_V3: '0x123',
          ROUTER_V3: '0x456',
          QUOTER_V3: '0x789'
        }
      }
      
      const adapter = createAdapter(config, mockProvider)
      
      assert.strictEqual(adapter.type, 'uniswap-v3')
      assert.strictEqual(adapter.name, 'Test DEX')
    })

    it('should create AlgebraAdapter for algebra type', () => {
      const config = {
        name: 'Camelot V3',
        adapterType: 'algebra',
        contracts: {
          ALGEBRA_FACTORY: '0x123',
          ALGEBRA_ROUTER: '0x456',
          ALGEBRA_QUOTER: '0x789'
        }
      }
      
      const adapter = createAdapter(config, mockProvider)
      
      assert.strictEqual(adapter.type, 'algebra')
      assert.strictEqual(adapter.name, 'Camelot V3')
    })

    it('should throw for unknown adapter type', () => {
      const config = { adapterType: 'unknown-type' }
      
      assert.throws(
        () => createAdapter(config, mockProvider),
        /unknown adapter type/i
      )
    })
  })

  describe('createAdaptersFromRegistry', () => {
    it('should create adapters for enabled DEXes only', async () => {
      const registry = {
        UNISWAP: {
          enabled: true,
          name: 'Uniswap V3',
          adapterType: 'uniswap-v3',
          contracts: { FACTORY_V3: '0x1', ROUTER_V3: '0x2', QUOTER_V3: '0x3' }
        },
        DISABLED_DEX: {
          enabled: false,
          name: 'Disabled DEX',
          adapterType: 'uniswap-v3',
          contracts: { FACTORY_V3: '0x4' }
        },
        CAMELOT: {
          enabled: true,
          name: 'Camelot V3',
          adapterType: 'algebra',
          contracts: { ALGEBRA_FACTORY: '0x5', ALGEBRA_ROUTER: '0x6', ALGEBRA_QUOTER: '0x7' }
        }
      }
      
      const adapters = await createAdaptersFromRegistry(registry, mockProvider)
      
      assert.ok('UNISWAP' in adapters)
      assert.ok('CAMELOT' in adapters)
      assert.ok(!('DISABLED_DEX' in adapters))
      assert.strictEqual(Object.keys(adapters).length, 2)
    })

    it('should initialize all created adapters', async () => {
      const registry = {
        UNISWAP: {
          enabled: true,
          name: 'Uniswap V3',
          adapterType: 'uniswap-v3',
          contracts: { FACTORY_V3: '0x1', ROUTER_V3: '0x2', QUOTER_V3: '0x3' }
        }
      }
      
      const adapters = await createAdaptersFromRegistry(registry, mockProvider)
      
      assert.strictEqual(adapters.UNISWAP.initialized, true)
    })
  })

  describe('getSupportedTypes', () => {
    it('should return array of supported types', () => {
      const types = getSupportedTypes()
      
      assert.ok(Array.isArray(types))
      assert.ok(types.includes('uniswap-v3'))
      assert.ok(types.includes('algebra'))
    })
  })

  describe('isTypeSupported', () => {
    it('should return true for supported types', () => {
      assert.strictEqual(isTypeSupported('uniswap-v3'), true)
      assert.strictEqual(isTypeSupported('algebra'), true)
    })

    it('should return false for unsupported types', () => {
      assert.strictEqual(isTypeSupported('unknown'), false)
      assert.strictEqual(isTypeSupported('curve'), false) // Not implemented yet
      assert.strictEqual(isTypeSupported('balancer'), false) // Not implemented yet
    })

    it('should return true for liquidity-book (Phase 3)', () => {
      assert.strictEqual(isTypeSupported('liquidity-book'), true)
    })
  })
})

describe('AdapterFactory - Registry Integration', () => {
  it('should work with actual dex-registry.json structure', async () => {
    // Simulate the actual registry structure
    const registry = {
      UNISWAP: {
        enabled: true,
        name: 'Uniswap V3',
        adapterType: 'uniswap-v3',
        contracts: {
          FACTORY_V3: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
          ROUTER_V3: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
          QUOTER_V3: '0xb27308f9F90D607463bb33eA1BeBb41C27CE5AB6'
        },
        fee: 3000,
        abiType: 'IUniswapV3Pool'
      },
      CAMELOT: {
        enabled: true,
        name: 'Camelot V3',
        adapterType: 'algebra',
        contracts: {
          ALGEBRA_FACTORY: '0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B',
          ALGEBRA_ROUTER: '0x1F721E2E82F6676FCE4eA07A5958cF098D339e18',
          ALGEBRA_QUOTER: '0x0Fc73040b26E9bC8514fA028D998E73A254Fa76E'
        },
        abiType: 'IAlgebraPool'
      }
    }
    
    const adapters = await createAdaptersFromRegistry(registry, mockProvider)
    
    // Verify Uniswap adapter
    assert.strictEqual(adapters.UNISWAP.type, 'uniswap-v3')
    assert.strictEqual(adapters.UNISWAP.defaultFee, 3000)
    assert.ok(adapters.UNISWAP.supportsFeature('concentrated-liquidity'))
    
    // Verify Camelot adapter
    assert.strictEqual(adapters.CAMELOT.type, 'algebra')
    assert.ok(adapters.CAMELOT.supportsFeature('dynamic-fees'))
  })
})
