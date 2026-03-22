#!/usr/bin/env node
/**
 * Test Liquidity Ratio Check
 * 
 * Simulates the bot's liquidity ratio validation to verify that
 * low-liquidity routes are rejected before reaching the quoter.
 * 
 * Usage:
 *   node scripts/test-liquidity-ratio.js --block 416129482 --pair WBTC/WETH
 */

const { ethers } = require('ethers')
const config = require('../config.json')

// Pool ABIs
const POOL_ABI = [
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)'
]

const ALGEBRA_POOL_ABI = [
  'function globalState() view returns (uint160 price, int24 tick, uint16 fee, uint16 timepointIndex, uint16 communityFeeToken0, uint16 communityFeeToken1, bool unlocked)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)'
]

const FACTORY_ABI = [
  'function getPool(address tokenA, address tokenB, uint24 fee) view returns (address)'
]

const ALGEBRA_FACTORY_ABI = [
  'function poolByPair(address tokenA, address tokenB) view returns (address)'
]

// DEX configurations
const DEX_CONFIG = {
  'PancakeSwap V3': {
    factory: '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865',
    type: 'uniswapV3'
  },
  'Camelot V3': {
    factory: '0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B',
    type: 'algebra'
  },
  'Uniswap V3': {
    factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    type: 'uniswapV3'
  }
}

async function main() {
  const args = process.argv.slice(2)
  
  const blockIndex = args.indexOf('--block')
  const pairIndex = args.indexOf('--pair')
  
  const blockNumber = blockIndex >= 0 ? parseInt(args[blockIndex + 1]) : 'latest'
  const pairName = pairIndex >= 0 ? args[pairIndex + 1] : 'WBTC/WETH'
  
  // Find pair config
  const pairConfig = config.TRADING_PAIRS.find(p => p.name === pairName)
  if (!pairConfig) {
    console.error(`Pair ${pairName} not found in config`)
    process.exit(1)
  }
  
  const token0Address = pairConfig.token0
  const token1Address = pairConfig.token1
  
  console.log('\n' + '═'.repeat(70))
  console.log('🧪 LIQUIDITY RATIO CHECK TEST')
  console.log('═'.repeat(70))
  console.log(`📊 Pair: ${pairName}`)
  console.log(`📦 Block: ${blockNumber}`)
  console.log('═'.repeat(70))
  
  // Connect to Arbitrum
  const rpcUrl = process.env.ARBITRUM_RPC || 'https://arb1.arbitrum.io/rpc'
  const provider = new ethers.JsonRpcProvider(rpcUrl)
  
  // Test with the specific failure case: PancakeSwap V3 (buy) vs Camelot V3 (sell)
  const buyDex = 'PancakeSwap V3'
  const sellDex = 'Camelot V3'
  const buyFeeBps = 500
  const sellFeeBps = 90
  
  const buyDexConfig = DEX_CONFIG[buyDex]
  const sellDexConfig = DEX_CONFIG[sellDex]
  
  // Get pool addresses
  let buyPoolAddress, sellPoolAddress
  
  if (buyDexConfig.type === 'algebra') {
    const factory = new ethers.Contract(buyDexConfig.factory, ALGEBRA_FACTORY_ABI, provider)
    buyPoolAddress = await factory.poolByPair(token0Address, token1Address, { blockTag: blockNumber })
  } else {
    const factory = new ethers.Contract(buyDexConfig.factory, FACTORY_ABI, provider)
    buyPoolAddress = await factory.getPool(token0Address, token1Address, buyFeeBps, { blockTag: blockNumber })
  }
  
  if (sellDexConfig.type === 'algebra') {
    const factory = new ethers.Contract(sellDexConfig.factory, ALGEBRA_FACTORY_ABI, provider)
    sellPoolAddress = await factory.poolByPair(token0Address, token1Address, { blockTag: blockNumber })
  } else {
    const factory = new ethers.Contract(sellDexConfig.factory, FACTORY_ABI, provider)
    sellPoolAddress = await factory.getPool(token0Address, token1Address, sellFeeBps, { blockTag: blockNumber })
  }
  
  console.log(`\n🏊 Pools:`)
  console.log(`   ${buyDex} (buy): ${buyPoolAddress}`)
  console.log(`   ${sellDex} (sell): ${sellPoolAddress}`)
  
  // Get liquidity and price from both pools (same as bot's quickLiquidityCheck)
  let buyLiquidity, sellLiquidity, buySqrtPrice, sellSqrtPrice
  
  if (buyDexConfig.type === 'algebra') {
    const pool = new ethers.Contract(buyPoolAddress, ALGEBRA_POOL_ABI, provider)
    const [globalState, liq] = await Promise.all([
      pool.globalState({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber })
    ])
    buySqrtPrice = globalState.price
    buyLiquidity = liq
  } else {
    const pool = new ethers.Contract(buyPoolAddress, POOL_ABI, provider)
    const [slot0, liq] = await Promise.all([
      pool.slot0({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber })
    ])
    buySqrtPrice = slot0.sqrtPriceX96
    buyLiquidity = liq
  }
  
  if (sellDexConfig.type === 'algebra') {
    const pool = new ethers.Contract(sellPoolAddress, ALGEBRA_POOL_ABI, provider)
    const [globalState, liq] = await Promise.all([
      pool.globalState({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber })
    ])
    sellSqrtPrice = globalState.price
    sellLiquidity = liq
  } else {
    const pool = new ethers.Contract(sellPoolAddress, POOL_ABI, provider)
    const [slot0, liq] = await Promise.all([
      pool.slot0({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber })
    ])
    sellSqrtPrice = slot0.sqrtPriceX96
    sellLiquidity = liq
  }
  
  console.log(`\n📊 Raw Liquidity:`)
  console.log(`   ${buyDex}: ${buyLiquidity.toString()}`)
  console.log(`   ${sellDex}: ${sellLiquidity.toString()}`)
  
  // Calculate estimated depth (same formula as bot's quickLiquidityCheck)
  // estimatedDepth = liquidity / sqrtPrice / 10^decimals
  const token0Decimals = 8 // WBTC
  const Q96 = 2n ** 96n
  
  const buyDepth = Number(buyLiquidity) / (Number(buySqrtPrice) / Number(Q96)) / (10 ** token0Decimals)
  const sellDepth = Number(sellLiquidity) / (Number(sellSqrtPrice) / Number(Q96)) / (10 ** token0Decimals)
  
  console.log(`\n📊 Estimated Depth (token0 terms):`)
  console.log(`   ${buyDex}: ${buyDepth.toFixed(6)} WBTC`)
  console.log(`   ${sellDex}: ${sellDepth.toFixed(6)} WBTC`)
  
  // Calculate liquidity ratio using estimated depth (what the bot uses)
  const liquidityRatio = Math.min(buyDepth, sellDepth) / Math.max(buyDepth, sellDepth)
  
  console.log(`\n📈 Liquidity Analysis:`)
  console.log(`   Ratio: ${(liquidityRatio * 100).toFixed(2)}%`)
  console.log(`   Smaller pool: ${buyDepth < sellDepth ? buyDex : sellDex}`)
  console.log(`   Larger pool: ${buyDepth >= sellDepth ? buyDex : sellDex}`)
  
  // Simulate the bot's liquidity ratio check
  const minLiquidityRatio = pairConfig?.minLiquidityRatio || 0.15 // 15% default (updated)
  
  console.log(`\n🔍 Bot Validation (minLiquidityRatio: ${(minLiquidityRatio * 100).toFixed(0)}%):`)
  
  if (liquidityRatio < minLiquidityRatio) {
    const lowerPool = buyDepth < sellDepth ? buyDex : sellDex
    console.log(`   ❌ WOULD BE REJECTED`)
    console.log(`   Reason: Liquidity imbalance - ${lowerPool} has ${(liquidityRatio * 100).toFixed(1)}% of other pool's liquidity`)
    console.log(`   Stage: LIQUIDITY (before quoter)`)
  } else {
    console.log(`   ✅ WOULD PASS liquidity ratio check`)
    console.log(`   Would proceed to route validation and quoter...`)
  }
  
  console.log('\n' + '═'.repeat(70))
  console.log('📋 CONCLUSION:')
  if (liquidityRatio < minLiquidityRatio) {
    console.log('   The new liquidity ratio check WOULD HAVE prevented this failure!')
    console.log('   The opportunity would be rejected at LIQUIDITY stage, not EXECUTION.')
  } else {
    console.log('   The liquidity ratio check would NOT catch this case.')
    console.log('   Consider adjusting minLiquidityRatio or investigating other causes.')
  }
  console.log('═'.repeat(70))
}

main().catch(console.error)
