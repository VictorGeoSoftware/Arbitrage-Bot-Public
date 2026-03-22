const fs = require('fs')
const path = require('path')
const dynamicConfig = require('./DynamicConfig')

/**
 * DEX Configuration Loader
 * 
 * Loads DEX-specific overrides from dex-overrides.json
 * Falls back to default config values if no override exists
 */
class DexConfigLoader {
  constructor() {
    this.overrides = null
    this.loadOverrides()
  }

  /**
   * Load DEX overrides from file
   */
  loadOverrides() {
    try {
      const overridesPath = path.join(__dirname, '..', 'dex-overrides.json')
      
      if (fs.existsSync(overridesPath)) {
        const data = fs.readFileSync(overridesPath, 'utf8')
        this.overrides = JSON.parse(data)
        console.log('📋 DEX-specific overrides loaded')
      } else {
        console.log('⚠️  No dex-overrides.json found, using defaults')
        this.overrides = {}
      }
    } catch (error) {
      console.error(`❌ Error loading DEX overrides: ${error.message}`)
      this.overrides = {}
    }
  }

  /**
   * Get configuration for a specific DEX
   * @param {string} dexName - Name of the DEX (e.g., 'SUSHISWAP', 'UNISWAP')
   * @returns {Object} Configuration object with DEX-specific or default values
   */
  getDexConfig(dexName) {
    const normalizedName = dexName.toUpperCase().replace(/\s+/g, '')
    const dexOverride = this.overrides[normalizedName]
    const config = dynamicConfig.getConfig()
    
    // Start with global defaults
    const defaultConfig = {
      MIN_FLASH_LOAN_AMOUNT: config.PROJECT_SETTINGS.MIN_FLASH_LOAN_AMOUNT || "1",
      DEFAULT_FLASH_LOAN_AMOUNT: config.PROJECT_SETTINGS.DEFAULT_FLASH_LOAN_AMOUNT || "10",
      MAX_FLASH_LOAN_AMOUNT: config.PROJECT_SETTINGS.MAX_FLASH_LOAN_AMOUNT || "50",
      SLIPPAGE_TOLERANCE: config.PROJECT_SETTINGS.SLIPPAGE_TOLERANCE || 0.5,
      MIN_PROFIT_AFTER_SLIPPAGE: config.PROJECT_SETTINGS.MIN_PROFIT_AFTER_SLIPPAGE || 0.1,
      FLASH_LOAN_MAX_UTILIZATION: config.PROJECT_SETTINGS.FLASH_LOAN_MAX_UTILIZATION || 85,
      BALANCER_FLASH_LOAN_FEE: config.PROJECT_SETTINGS.BALANCER_FLASH_LOAN_FEE || 0.0
    }
    
    // Merge with DEX-specific overrides if they exist
    if (dexOverride && dexOverride.enabled) {
      return {
        ...defaultConfig,
        ...dexOverride,
        dexName: normalizedName,
        hasOverride: true
      }
    }
    
    return {
      ...defaultConfig,
      dexName: normalizedName,
      hasOverride: false
    }
  }

  /**
   * Get flash loan amount for a specific DEX and price difference
   * @param {string} dexName - Name of the DEX
   * @param {number} priceDifference - Price difference percentage
   * @returns {string} Flash loan amount as string
   */
  getFlashLoanAmount(dexName, priceDifference) {
    const dexConfig = this.getDexConfig(dexName)
    
    // Scale based on price difference within DEX limits
    let amount = parseFloat(dexConfig.DEFAULT_FLASH_LOAN_AMOUNT)
    
    if (priceDifference >= 2.0) {
      amount *= 2.0
    } else if (priceDifference >= 1.0) {
      amount *= 1.5
    } else if (priceDifference < 0.5) {
      amount *= 0.5
    }
    
    // Clamp to DEX limits
    const min = parseFloat(dexConfig.MIN_FLASH_LOAN_AMOUNT)
    const max = parseFloat(dexConfig.MAX_FLASH_LOAN_AMOUNT)
    amount = Math.max(min, Math.min(max, amount))
    
    return amount.toString()
  }

  /**
   * Get configuration for a trade route (uses the DEX with lowest limits)
   * @param {Array<string>} dexNames - Array of DEX names in the route
   * @returns {Object} Conservative config based on most restrictive DEX
   */
  getRouteConfig(dexNames) {
    const configs = dexNames.map(name => this.getDexConfig(name))
    
    // Find most restrictive limits
    const minAmount = Math.min(...configs.map(c => parseFloat(c.MIN_FLASH_LOAN_AMOUNT)))
    const defaultAmount = Math.min(...configs.map(c => parseFloat(c.DEFAULT_FLASH_LOAN_AMOUNT)))
    const maxAmount = Math.min(...configs.map(c => parseFloat(c.MAX_FLASH_LOAN_AMOUNT)))
    const maxSlippage = Math.max(...configs.map(c => c.SLIPPAGE_TOLERANCE))
    const minProfit = Math.max(...configs.map(c => c.MIN_PROFIT_AFTER_SLIPPAGE))
    
    return {
      MIN_FLASH_LOAN_AMOUNT: minAmount.toString(),
      DEFAULT_FLASH_LOAN_AMOUNT: defaultAmount.toString(),
      MAX_FLASH_LOAN_AMOUNT: maxAmount.toString(),
      SLIPPAGE_TOLERANCE: maxSlippage,
      MIN_PROFIT_AFTER_SLIPPAGE: minProfit,
      dexRoute: dexNames.join(' → '),
      restrictiveDex: configs.reduce((min, c) => 
        parseFloat(c.DEFAULT_FLASH_LOAN_AMOUNT) < parseFloat(min.DEFAULT_FLASH_LOAN_AMOUNT) ? c : min
      ).dexName
    }
  }

  /**
   * Print loaded configuration summary
   */
  printSummary() {
    console.log('\n📊 DEX Configuration Summary:')
    console.log('─'.repeat(80))
    
    // Dynamically load DEX names from the registry
    const dexRegistry = require('../dex-registry.json')
    const dexNames = Object.keys(dexRegistry).filter(key => dexRegistry[key].enabled)
    
    for (const dexName of dexNames) {
      const config = this.getDexConfig(dexName)
      const status = config.hasOverride ? '✅ Override' : '📋 Default'
      console.log(`${status} ${dexName.padEnd(15)} | Min: ${config.MIN_FLASH_LOAN_AMOUNT.padEnd(5)} Default: ${config.DEFAULT_FLASH_LOAN_AMOUNT.padEnd(5)} Max: ${config.MAX_FLASH_LOAN_AMOUNT}`)
    }
    
    console.log('─'.repeat(80) + '\n')
  }
}

// Export singleton instance
module.exports = new DexConfigLoader()
