const EventEmitter = require('events');
const dynamicConfig = require('../helpers/DynamicConfig');

/**
 * FeeTierService - Real-time Fee Tier & Liquidity Monitoring
 * 
 * Responsibilities:
 * 1. Periodically scan all enabled pairs for available pools across all DEXes
 * 2. Monitor liquidity distribution across fee tiers (0.01%, 0.05%, 0.3%, 1%)
 * 3. Update DynamicConfig with the most liquid fee tiers
 * 4. Enable "Low Fee" routes by detecting when 0.01%/0.05% pools have sufficient liquidity
 */
class FeeTierService extends EventEmitter {
  constructor(dexManager, provider) {
    super();
    this.dexManager = dexManager;
    this.provider = provider;
    this.isMonitoring = false;
    this.scanInterval = null;
    this.SCAN_INTERVAL_MS = 10 * 60 * 1000; // Scan every 10 minutes
    this.stats = {
      scansCompleted: 0,
      tiersUpdated: 0,
      lastScanTime: null
    };
  }

  /**
   * Initialize and start the service
   */
  async start() {
    if (this.isMonitoring) return;
    
    console.log('🔍 [FeeTierService] Starting liquidity monitor...');
    this.isMonitoring = true;
    
    // Run initial scan immediately
    await this.scanAllPairs();
    
    // Schedule periodic scans
    this.scanInterval = setInterval(() => {
      this.scanAllPairs();
    }, this.SCAN_INTERVAL_MS);
  }

  /**
   * Stop the service
   */
  stop() {
    if (this.scanInterval) {
      clearInterval(this.scanInterval);
      this.scanInterval = null;
    }
    this.isMonitoring = false;
    console.log('🛑 [FeeTierService] Stopped.');
  }

  /**
   * Scan all enabled pairs in config
   */
  async scanAllPairs() {
    const config = dynamicConfig.getConfig();
    const pairs = config.TRADING_PAIRS || [];
    const enabledPairs = pairs.filter(p => p.enabled);

    console.log(`\n📊 [FeeTierService] Scanning liquidity for ${enabledPairs.length} pairs...`);

    for (const pair of enabledPairs) {
      try {
        await this.analyzePairLiquidity(pair);
      } catch (error) {
        console.error(`❌ [FeeTierService] Failed to analyze ${pair.name}: ${error.message}`);
      }
    }

    this.stats.scansCompleted++;
    this.stats.lastScanTime = Date.now();
    console.log(`✅ [FeeTierService] Scan complete. Stats:`, this.stats);
  }

  /**
   * Analyze liquidity for a single pair across all DEXes/Tiers
   * @param {Object} pairConfig 
   */
  async analyzePairLiquidity(pairConfig) {
    // 1. Discover pools across relevant fee tiers (excluding 0.01% / tier 100 — too thin for flash loans)
    // Use pair's configured tiers or a broad default that skips tier 100
    const discoveryConfig = { ...pairConfig, preferredFeeTiers: pairConfig.preferredFeeTiers || [500, 3000, 10000] };
    
    const token0 = { address: pairConfig.token0, symbol: pairConfig.name.split('/')[0] }; // Approx symbol
    const token1 = { address: pairConfig.token1, symbol: pairConfig.name.split('/')[1] };

    // Use discoverAllPools to get everything
    const poolsMap = await this.dexManager.discoverAllPools(token0, token1, discoveryConfig);
    
    if (poolsMap.size === 0) return;

    const pools = Array.from(poolsMap.values());
    const liquidityStats = [];

    // 2. Check liquidity for each pool
    for (const pool of pools) {
      try {
        const liquidity = await pool.contract.liquidity();
        const liquidityBig = BigInt(liquidity.toString());
        
        if (liquidityBig > 0n) {
          liquidityStats.push({
            dex: pool.dexName,
            fee: pool.fee,
            feePercent: pool.fee / 10000,
            liquidity: liquidityBig,
            address: pool.address
          });
        }
      } catch (e) {
        // Ignore failed reads
      }
    }

    // 3. Rank fee tiers by liquidity
    // Group by fee tier across all DEXes
    const feeTierLiquidity = {};
    for (const stat of liquidityStats) {
      if (!feeTierLiquidity[stat.fee]) {
        feeTierLiquidity[stat.fee] = 0n;
      }
      feeTierLiquidity[stat.fee] += stat.liquidity;
    }

    // Sort tiers by total liquidity
    const sortedTiers = Object.entries(feeTierLiquidity)
      .sort(([, liqA], [, liqB]) => {
        if (liqA > liqB) return -1;
        if (liqA < liqB) return 1;
        return 0;
      })
      .map(([fee]) => parseInt(fee));

    if (sortedTiers.length === 0) return;

    // 4. Update DynamicConfig with new optimized tiers
    // We prioritize the most liquid tiers, but also ensure 0.05% and 0.01% are included if they have *some* liquidity
    
    // Exclude 0.01% (100) fee tier - too thin/toxic for flash loans
    // Only include 0.05% (500) and higher
    const filteredTiers = sortedTiers.filter(f => f >= 500);
    
    // Strategy: Prefer by liquidity (already sorted)
    const optimizedOrder = filteredTiers;
    
    // Log the update
    const currentOptimized = dynamicConfig.getOptimizedFeeTiers(pairConfig.name);
    const hasChanged = JSON.stringify(currentOptimized.feeTiers) !== JSON.stringify(optimizedOrder);

    if (hasChanged) {
      console.log(`🎯 [FeeTierService] Updated ${pairConfig.name} fee priority: [${optimizedOrder.map(f => f/10000 + '%').join(', ')}]`);
      
      // Store in DynamicConfig as a locked override
      dynamicConfig.setLocalFeeTiers(pairConfig.name, optimizedOrder);
      
      this.stats.tiersUpdated++;
    }
  }
}

module.exports = FeeTierService;
