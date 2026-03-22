/**
 * Unit tests for dexLoader.js
 * 
 * Tests the DEX loading functionality including:
 * - V3 contract validation
 * - V3 compatibility checking
 * - DEX loading with proper filtering
 */

const { describe, it, beforeEach, mock } = require('node:test')
const assert = require('node:assert')

// Mock ethers before requiring dexLoader
const mockContract = {
  target: '0x1234567890123456789012345678901234567890'
}

const mockEthers = {
  Contract: function(address, abi, provider) {
    if (!address) {
      throw new Error('invalid value for Contract target')
    }
    return { ...mockContract, address }
  }
}

// Store original require
const originalRequire = require

// We need to test the pure functions without mocking the module
// So we'll import after setting up mocks

describe('dexLoader', () => {
  
  describe('validateV3Contracts', () => {
    // Import the function directly for testing
    const { validateV3Contracts } = require('../../helpers/dexLoader')
    
    it('should return valid for complete V3 contracts', () => {
      const dexConfig = {
        contracts: {
          FACTORY_V3: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
          ROUTER_V3: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
          QUOTER_V3: '0xb27308f9F90D607463bb33eA1BeBb41C27CE5AB6'
        }
      }
      
      const result = validateV3Contracts(dexConfig)
      
      assert.strictEqual(result.isValid, true)
      assert.strictEqual(result.contracts.FACTORY_V3, dexConfig.contracts.FACTORY_V3)
      assert.strictEqual(result.contracts.ROUTER_V3, dexConfig.contracts.ROUTER_V3)
      assert.strictEqual(result.contracts.QUOTER_V3, dexConfig.contracts.QUOTER_V3)
    })
    
    it('should return invalid when FACTORY_V3 is missing', () => {
      const dexConfig = {
        contracts: {
          ROUTER_V3: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
          QUOTER_V3: '0xb27308f9F90D607463bb33eA1BeBb41C27CE5AB6'
        }
      }
      
      const result = validateV3Contracts(dexConfig)
      
      assert.strictEqual(result.isValid, false)
    })
    
    it('should return invalid when ROUTER_V3 is missing', () => {
      const dexConfig = {
        contracts: {
          FACTORY_V3: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
          QUOTER_V3: '0xb27308f9F90D607463bb33eA1BeBb41C27CE5AB6'
        }
      }
      
      const result = validateV3Contracts(dexConfig)
      
      assert.strictEqual(result.isValid, false)
    })
    
    it('should return invalid when QUOTER_V3 is missing', () => {
      const dexConfig = {
        contracts: {
          FACTORY_V3: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
          ROUTER_V3: '0xE592427A0AEce92De3Edee1F18E0157C05861564'
        }
      }
      
      const result = validateV3Contracts(dexConfig)
      
      assert.strictEqual(result.isValid, false)
    })
    
    it('should return invalid when QUOTER_V3 is empty string', () => {
      const dexConfig = {
        contracts: {
          FACTORY_V3: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
          ROUTER_V3: '0xE592427A0AEce92De3Edee1F18E0157C05861564',
          QUOTER_V3: ''
        }
      }
      
      const result = validateV3Contracts(dexConfig)
      
      assert.strictEqual(result.isValid, false)
    })
    
    it('should return invalid when contracts object is missing', () => {
      const dexConfig = {}
      
      const result = validateV3Contracts(dexConfig)
      
      assert.strictEqual(result.isValid, false)
    })
    
    it('should handle Algebra contracts (not V3)', () => {
      const dexConfig = {
        contracts: {
          ALGEBRA_FACTORY: '0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B',
          ALGEBRA_ROUTER: '0x1F721E2E82F6676FCE4eA07A5958cF098D339e18',
          ALGEBRA_QUOTER: '0x0Fc73040b26E9bC8514fA028D998E73A254Fa76E'
        }
      }
      
      const result = validateV3Contracts(dexConfig)
      
      assert.strictEqual(result.isValid, false, 'Algebra contracts should not be valid V3 contracts')
    })
  })
  
  describe('isV3Compatible', () => {
    const { isV3Compatible } = require('../../helpers/dexLoader')
    
    it('should return true for uniswap-v3 adapter type', () => {
      const dexConfig = { adapterType: 'uniswap-v3' }
      
      assert.strictEqual(isV3Compatible(dexConfig), true)
    })
    
    it('should return false for algebra adapter type', () => {
      const dexConfig = { adapterType: 'algebra' }
      
      assert.strictEqual(isV3Compatible(dexConfig), false)
    })
    
    it('should return false for undefined adapter type', () => {
      const dexConfig = {}
      
      assert.strictEqual(isV3Compatible(dexConfig), false)
    })
    
    it('should return false for null adapter type', () => {
      const dexConfig = { adapterType: null }
      
      assert.strictEqual(isV3Compatible(dexConfig), false)
    })
  })
  
  describe('getEnabledDexNames', () => {
    const { getEnabledDexNames, dexRegistry } = require('../../helpers/dexLoader')
    
    it('should return array of enabled DEX keys', () => {
      const enabledDexes = getEnabledDexNames()
      
      assert.ok(Array.isArray(enabledDexes), 'Should return an array')
      
      // Verify all returned DEXes are enabled
      for (const dexKey of enabledDexes) {
        assert.strictEqual(dexRegistry[dexKey].enabled, true, `${dexKey} should be enabled`)
      }
    })
    
    it('should not include disabled DEXes', () => {
      const enabledDexes = getEnabledDexNames()
      
      // Find disabled DEXes in registry
      const disabledDexes = Object.keys(dexRegistry).filter(key => !dexRegistry[key].enabled)
      
      for (const disabledDex of disabledDexes) {
        assert.ok(!enabledDexes.includes(disabledDex), `${disabledDex} should not be in enabled list`)
      }
    })
    
    it('should include all enabled DEXes including non-V3', () => {
      const enabledDexes = getEnabledDexNames()
      
      // Should include Camelot if enabled
      if (dexRegistry.CAMELOT?.enabled) {
        assert.ok(enabledDexes.includes('CAMELOT'), 'Should include CAMELOT')
      }
    })
  })
  
  describe('getEnabledV3DexNames', () => {
    const { getEnabledV3DexNames, dexRegistry, isV3Compatible } = require('../../helpers/dexLoader')
    
    it('should return array of enabled V3-compatible DEX keys only', () => {
      const v3Dexes = getEnabledV3DexNames()
      
      assert.ok(Array.isArray(v3Dexes), 'Should return an array')
      
      // Verify all returned DEXes are enabled AND V3-compatible
      for (const dexKey of v3Dexes) {
        assert.strictEqual(dexRegistry[dexKey].enabled, true, `${dexKey} should be enabled`)
        assert.strictEqual(isV3Compatible(dexRegistry[dexKey]), true, `${dexKey} should be V3-compatible`)
      }
    })
    
    it('should NOT include Camelot (algebra)', () => {
      const v3Dexes = getEnabledV3DexNames()
      
      assert.ok(!v3Dexes.includes('CAMELOT'), 'Should NOT include CAMELOT')
    })
    
    it('should include Uniswap if enabled', () => {
      const v3Dexes = getEnabledV3DexNames()
      
      if (dexRegistry.UNISWAP?.enabled) {
        assert.ok(v3Dexes.includes('UNISWAP'), 'Should include UNISWAP')
      }
    })
    
    it('should include PancakeSwap if enabled', () => {
      const v3Dexes = getEnabledV3DexNames()
      
      if (dexRegistry.PANCAKESWAP?.enabled) {
        assert.ok(v3Dexes.includes('PANCAKESWAP'), 'Should include PANCAKESWAP')
      }
    })
  })
  
  describe('getDexConfig', () => {
    const { getDexConfig } = require('../../helpers/dexLoader')
    
    it('should return config for existing DEX', () => {
      const config = getDexConfig('UNISWAP')
      
      assert.ok(config, 'Should return config for UNISWAP')
      assert.strictEqual(config.name, 'Uniswap V3')
    })
    
    it('should return null for non-existent DEX', () => {
      const config = getDexConfig('NONEXISTENT')
      
      assert.strictEqual(config, null)
    })
  })
  
  describe('isDexEnabled', () => {
    const { isDexEnabled } = require('../../helpers/dexLoader')
    
    it('should return true for enabled DEX', () => {
      assert.strictEqual(isDexEnabled('UNISWAP'), true)
    })
    
    it('should return false for disabled DEX', () => {
      assert.strictEqual(isDexEnabled('SUSHISWAP'), false)
    })
    
    it('should return false for non-existent DEX', () => {
      assert.strictEqual(isDexEnabled('NONEXISTENT'), false)
    })
  })
  
  describe('dexRegistry integration', () => {
    const { dexRegistry, isV3Compatible, validateV3Contracts } = require('../../helpers/dexLoader')
    
    it('should have Camelot configured as algebra', () => {
      const camelot = dexRegistry.CAMELOT
      
      assert.ok(camelot, 'CAMELOT should exist in registry')
      assert.strictEqual(camelot.adapterType, 'algebra')
      assert.strictEqual(isV3Compatible(camelot), false)
    })
    
    it('should have Uniswap configured as uniswap-v3 with valid contracts', () => {
      const uniswap = dexRegistry.UNISWAP
      
      assert.ok(uniswap, 'UNISWAP should exist in registry')
      assert.strictEqual(uniswap.adapterType, 'uniswap-v3')
      assert.strictEqual(isV3Compatible(uniswap), true)
      
      const validation = validateV3Contracts(uniswap)
      assert.strictEqual(validation.isValid, true)
    })
    
    it('should have PancakeSwap configured as uniswap-v3 with valid contracts', () => {
      const pancake = dexRegistry.PANCAKESWAP
      
      assert.ok(pancake, 'PANCAKESWAP should exist in registry')
      assert.strictEqual(pancake.adapterType, 'uniswap-v3')
      assert.strictEqual(isV3Compatible(pancake), true)
      
      const validation = validateV3Contracts(pancake)
      assert.strictEqual(validation.isValid, true)
    })
    
    it('Camelot should NOT have valid V3 contracts', () => {
      const camelot = dexRegistry.CAMELOT
      const validation = validateV3Contracts(camelot)
      
      assert.strictEqual(validation.isValid, false, 'Camelot uses Algebra contracts, not V3')
    })
  })
})
