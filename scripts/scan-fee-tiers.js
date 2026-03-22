const ethers = require('ethers');
const config = require('../config.json');
const dexRegistry = require('../dex-registry.json');
const { createAdaptersFromRegistry } = require('../adapters');

// Minimal initialization to get providers and adapters
async function main() {
  console.log('🔍 Starting Fee Tier Scanner...');
  
  // Connect to Arbitrum
  const provider = new ethers.JsonRpcProvider(process.env.RPC_URL || 'https://arb1.arbitrum.io/rpc');
  
  // Initialize Adapters
  console.log('🔌 Initializing DEX Adapters...');
  const adapters = await createAdaptersFromRegistry(dexRegistry, provider);
  console.log(`✅ initialized ${Object.keys(adapters).length} adapters`);

  // Define pairs to scan
  const pairsToScan = [
    { name: 'WETH/ARB', token0: config.COMMON_TOKENS.WETH, token1: config.COMMON_TOKENS.ARB },
    { name: 'WETH/USDC', token0: config.COMMON_TOKENS.WETH, token1: config.COMMON_TOKENS.USDC },
    { name: 'WETH/USDT', token0: config.COMMON_TOKENS.WETH, token1: config.COMMON_TOKENS.USDT },
    { name: 'WBTC/WETH', token0: config.COMMON_TOKENS.WBTC, token1: config.COMMON_TOKENS.WETH }
  ];

  const FEE_TIERS = [100, 500, 3000, 10000]; // 0.01%, 0.05%, 0.3%, 1%

  for (const pair of pairsToScan) {
    console.log(`\n📊 Scanning ${pair.name}...`);
    console.log('='.repeat(60));
    
    const token0 = { address: pair.token0, decimals: 18 }; // Decimals approx for sorting
    const token1 = { address: pair.token1, decimals: 18 };

    const results = [];

    for (const [dexKey, adapter] of Object.entries(adapters)) {
      // Only check Uniswap V3 forks for fee tiers
      if (adapter.type !== 'uniswap-v3') continue;

      for (const fee of FEE_TIERS) {
        try {
          // Use adapter's factory to check if pool exists
          const poolContract = await adapter.getPool(
            { address: pair.token0 }, 
            { address: pair.token1 }, 
            { preferredFeeTiers: [fee] } // Force check this fee
          );

          if (poolContract) {
            // Fetch liquidity
            let liquidity = '0';
            try {
              liquidity = await poolContract.liquidity();
            } catch (e) {
              liquidity = 'Error';
            }

            if (liquidity.toString() !== '0') {
              results.push({
                dex: adapter.name,
                fee: fee,
                feePercent: (fee / 10000) + '%',
                liquidity: BigInt(liquidity),
                address: poolContract.target || poolContract.address
              });
            }
          }
        } catch (e) {
          // console.log(`Error checking ${dexKey} ${fee}: ${e.message}`);
        }
      }
    }

    // Sort by liquidity descending
    results.sort((a, b) => {
      if (a.liquidity > b.liquidity) return -1;
      if (a.liquidity < b.liquidity) return 1;
      return 0;
    });

    if (results.length === 0) {
      console.log('❌ No pools found.');
    } else {
      console.log(`${'DEX'.padEnd(15)} | ${'Fee'.padEnd(8)} | ${'Liquidity'.padEnd(20)} | ${'Address'}`);
      console.log('-'.repeat(60));
      for (const res of results) {
        console.log(
          `${res.dex.padEnd(15)} | ${res.feePercent.padEnd(8)} | ${res.liquidity.toString().padEnd(20)} | ${res.address}`
        );
      }
      
      // Recommendation
      if (results.length > 0) {
        const bestPool = results[0];
        console.log(`\n💡 Recommendation for ${pair.name}:`);
        console.log(`   Best Liquidity: ${bestPool.dex} @ ${bestPool.feePercent}`);
        
        // Check if 0.01% or 0.05% exists
        const lowFeePools = results.filter(r => r.fee <= 500);
        if (lowFeePools.length > 0) {
          console.log(`   ✅ Low fee pools available! (${lowFeePools.length} pools <= 0.05%)`);
        } else {
          console.log(`   ⚠️ Only high fee pools found.`);
        }
      }
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
