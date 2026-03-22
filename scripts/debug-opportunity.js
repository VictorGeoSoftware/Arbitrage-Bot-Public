#!/usr/bin/env node
/**
 * Debug Opportunity Script
 * 
 * Reproduces a failed opportunity at a specific block number to diagnose issues.
 * Uses Arbitrum archive node to query historical state.
 * 
 * Usage:
 *   node scripts/debug-opportunity.js --block 416117432 --pair WETH/ARB
 *   node scripts/debug-opportunity.js --file ./failed-opportunities/WETH-ARB_1767106625759_EXECUTION.json
 */

const { ethers } = require('ethers')
const fs = require('fs')
const path = require('path')

// Load config
const config = require('../config.json')

// DEX configurations
const DEX_CONFIG = {
  'PancakeSwap V3': {
    factory: '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865',
    quoter: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997',
    type: 'uniswapV3'
  },
  'Camelot V3': {
    factory: '0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B',
    quoter: '0x0Fc73040b26E9bC8514fA028D998E73A254Fa76E',
    type: 'algebra'
  },
  'Uniswap V3': {
    factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    quoter: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
    type: 'uniswapV3'
  }
}

// ABIs
const POOL_ABI = [
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)'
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

const QUOTER_V2_ABI = [
  'function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)'
]

const ALGEBRA_QUOTER_ABI = [
  'function quoteExactInputSingle(address tokenIn, address tokenOut, uint256 amountIn, uint160 limitSqrtPrice) view returns (uint256 amountOut, uint16 fee)'
]

const ERC20_ABI = [
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)'
]

async function main() {
  const args = process.argv.slice(2)
  
  let blockNumber, pairName, buyDex, sellDex, buyFeeBps, sellFeeBps, flashLoanAmount
  let token0Address, token1Address
  
  // Parse arguments
  if (args.includes('--file')) {
    const fileIndex = args.indexOf('--file')
    const filePath = args[fileIndex + 1]
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    
    blockNumber = data.metadata?.blockNumber
    pairName = data.pair?.name
    buyDex = data.opportunity?.buyDex
    sellDex = data.opportunity?.sellDex
    buyFeeBps = data.opportunity?.buyFeeBps
    sellFeeBps = data.opportunity?.sellFeeBps
    flashLoanAmount = data.flashLoan?.amount
    token0Address = data.pair?.token0?.address
    token1Address = data.pair?.token1?.address
    
    console.log('\n📁 Loaded from file:', filePath)
  } else {
    // Manual parameters
    const blockIndex = args.indexOf('--block')
    const pairIndex = args.indexOf('--pair')
    const buyDexIndex = args.indexOf('--buy-dex')
    const sellDexIndex = args.indexOf('--sell-dex')
    const buyFeeIndex = args.indexOf('--buy-fee')
    const sellFeeIndex = args.indexOf('--sell-fee')
    const amountIndex = args.indexOf('--amount')
    
    blockNumber = blockIndex >= 0 ? parseInt(args[blockIndex + 1]) : null
    pairName = pairIndex >= 0 ? args[pairIndex + 1] : 'WETH/ARB'
    
    // DEX and fee settings from command line or defaults
    buyDex = buyDexIndex >= 0 ? args[buyDexIndex + 1] : 'PancakeSwap V3'
    sellDex = sellDexIndex >= 0 ? args[sellDexIndex + 1] : 'Camelot V3'
    buyFeeBps = buyFeeIndex >= 0 ? parseInt(args[buyFeeIndex + 1]) : 500
    sellFeeBps = sellFeeIndex >= 0 ? parseInt(args[sellFeeIndex + 1]) : 90
    flashLoanAmount = amountIndex >= 0 ? args[amountIndex + 1] : '1000000'
    
    // Find pair config
    const pairConfig = config.TRADING_PAIRS.find(p => p.name === pairName)
    if (pairConfig) {
      token0Address = pairConfig.token0
      token1Address = pairConfig.token1
    } else {
      console.error(`Pair ${pairName} not found in config`)
      process.exit(1)
    }
  }
  
  // If no block number, use 'latest'
  if (!blockNumber) {
    blockNumber = 'latest'
    console.log('No block number specified, using latest block')
  }
  
  console.log('\n' + '═'.repeat(70))
  console.log('🔍 DEBUG OPPORTUNITY REPRODUCTION')
  console.log('═'.repeat(70))
  console.log(`📊 Pair: ${pairName}`)
  console.log(`📦 Block: ${blockNumber}`)
  console.log(`💱 Route: ${buyDex} (buy) → ${sellDex} (sell)`)
  console.log(`💰 Flash Loan: ${ethers.formatEther(flashLoanAmount)} WETH`)
  console.log('═'.repeat(70))
  
  // Connect to Arbitrum with archive access
  const rpcUrl = process.env.ARBITRUM_RPC || 'https://arb1.arbitrum.io/rpc'
  const provider = new ethers.JsonRpcProvider(rpcUrl)
  
  // Check if we can access historical state
  try {
    const historicalBlock = await provider.getBlock(blockNumber)
    if (!historicalBlock) {
      console.error(`\n❌ Cannot access block ${blockNumber}. You may need an archive node.`)
      console.log('   Try setting ARBITRUM_RPC to an archive node like Alchemy or QuickNode')
      process.exit(1)
    }
    console.log(`\n✅ Block ${blockNumber} accessible (${new Date(historicalBlock.timestamp * 1000).toISOString()})`)
  } catch (e) {
    console.error(`\n❌ Error accessing block: ${e.message}`)
    process.exit(1)
  }
  
  // Get token info
  const token0 = new ethers.Contract(token0Address, ERC20_ABI, provider)
  const token1 = new ethers.Contract(token1Address, ERC20_ABI, provider)
  
  const [symbol0, decimals0, symbol1, decimals1] = await Promise.all([
    token0.symbol(),
    token0.decimals(),
    token1.symbol(),
    token1.decimals()
  ])
  
  console.log(`\n📍 Tokens:`)
  console.log(`   ${symbol0}: ${token0Address} (${decimals0} decimals)`)
  console.log(`   ${symbol1}: ${token1Address} (${decimals1} decimals)`)
  
  // Get pool addresses
  const buyDexConfig = DEX_CONFIG[buyDex]
  const sellDexConfig = DEX_CONFIG[sellDex]
  
  if (!buyDexConfig || !sellDexConfig) {
    console.error(`\n❌ Unknown DEX: ${buyDex} or ${sellDex}`)
    process.exit(1)
  }
  
  // Get buy pool
  let buyPoolAddress
  if (buyDexConfig.type === 'algebra') {
    const factory = new ethers.Contract(buyDexConfig.factory, ALGEBRA_FACTORY_ABI, provider)
    buyPoolAddress = await factory.poolByPair(token0Address, token1Address, { blockTag: blockNumber })
  } else {
    const factory = new ethers.Contract(buyDexConfig.factory, FACTORY_ABI, provider)
    buyPoolAddress = await factory.getPool(token0Address, token1Address, buyFeeBps, { blockTag: blockNumber })
  }
  
  // Get sell pool
  let sellPoolAddress
  if (sellDexConfig.type === 'algebra') {
    const factory = new ethers.Contract(sellDexConfig.factory, ALGEBRA_FACTORY_ABI, provider)
    sellPoolAddress = await factory.poolByPair(token0Address, token1Address, { blockTag: blockNumber })
  } else {
    const factory = new ethers.Contract(sellDexConfig.factory, FACTORY_ABI, provider)
    sellPoolAddress = await factory.getPool(token0Address, token1Address, sellFeeBps, { blockTag: blockNumber })
  }
  
  console.log(`\n🏊 Pools:`)
  console.log(`   ${buyDex}: ${buyPoolAddress}`)
  console.log(`   ${sellDex}: ${sellPoolAddress}`)
  
  // Get pool states at the block
  console.log(`\n📊 Pool States at Block ${blockNumber}:`)
  
  // Buy pool state
  if (buyDexConfig.type === 'algebra') {
    const pool = new ethers.Contract(buyPoolAddress, ALGEBRA_POOL_ABI, provider)
    const [globalState, liquidity, poolToken0] = await Promise.all([
      pool.globalState({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber }),
      pool.token0({ blockTag: blockNumber })
    ])
    
    const sqrtPriceX96 = globalState.price
    const fee = globalState.fee
    const price = calculatePrice(sqrtPriceX96, decimals0, decimals1, token0Address, poolToken0)
    
    console.log(`\n   ${buyDex} (Buy):`)
    console.log(`     sqrtPriceX96: ${sqrtPriceX96.toString()}`)
    console.log(`     Fee: ${fee} (${Number(fee)/100}%)`)
    console.log(`     Liquidity: ${liquidity.toString()}`)
    console.log(`     Price: ${price.toFixed(6)} ${symbol1}/${symbol0}`)
  } else {
    const pool = new ethers.Contract(buyPoolAddress, POOL_ABI, provider)
    const [slot0, liquidity, poolToken0, poolFee] = await Promise.all([
      pool.slot0({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber }),
      pool.token0({ blockTag: blockNumber }),
      pool.fee({ blockTag: blockNumber })
    ])
    
    const sqrtPriceX96 = slot0.sqrtPriceX96
    const price = calculatePrice(sqrtPriceX96, decimals0, decimals1, token0Address, poolToken0)
    
    console.log(`\n   ${buyDex} (Buy):`)
    console.log(`     sqrtPriceX96: ${sqrtPriceX96.toString()}`)
    console.log(`     Fee: ${poolFee} (${Number(poolFee)/10000}%)`)
    console.log(`     Liquidity: ${liquidity.toString()}`)
    console.log(`     Price: ${price.toFixed(6)} ${symbol1}/${symbol0}`)
  }
  
  // Sell pool state
  if (sellDexConfig.type === 'algebra') {
    const pool = new ethers.Contract(sellPoolAddress, ALGEBRA_POOL_ABI, provider)
    const [globalState, liquidity, poolToken0] = await Promise.all([
      pool.globalState({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber }),
      pool.token0({ blockTag: blockNumber })
    ])
    
    const sqrtPriceX96 = globalState.price
    const fee = globalState.fee
    const price = calculatePrice(sqrtPriceX96, decimals0, decimals1, token0Address, poolToken0)
    
    console.log(`\n   ${sellDex} (Sell):`)
    console.log(`     sqrtPriceX96: ${sqrtPriceX96.toString()}`)
    console.log(`     Fee: ${fee} (${Number(fee)/100}%)`)
    console.log(`     Liquidity: ${liquidity.toString()}`)
    console.log(`     Price: ${price.toFixed(6)} ${symbol1}/${symbol0}`)
  } else {
    const pool = new ethers.Contract(sellPoolAddress, POOL_ABI, provider)
    const [slot0, liquidity, poolToken0, poolFee] = await Promise.all([
      pool.slot0({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber }),
      pool.token0({ blockTag: blockNumber }),
      pool.fee({ blockTag: blockNumber })
    ])
    
    const sqrtPriceX96 = slot0.sqrtPriceX96
    const price = calculatePrice(sqrtPriceX96, decimals0, decimals1, token0Address, poolToken0)
    
    console.log(`\n   ${sellDex} (Sell):`)
    console.log(`     sqrtPriceX96: ${sqrtPriceX96.toString()}`)
    console.log(`     Fee: ${poolFee} (${Number(poolFee)/10000}%)`)
    console.log(`     Liquidity: ${liquidity.toString()}`)
    console.log(`     Price: ${price.toFixed(6)} ${symbol1}/${symbol0}`)
  }
  
  // Simulate the arbitrage using quoters
  console.log(`\n💱 Simulating Arbitrage at Block ${blockNumber}:`)
  console.log(`   Flash loan: ${ethers.formatEther(flashLoanAmount)} ${symbol0}`)
  
  const amount = BigInt(flashLoanAmount)
  
  // Step 1: Sell token0 for token1 on sellDex (higher price)
  console.log(`\n   Step 1: Sell ${symbol0} for ${symbol1} on ${sellDex}`)
  let amountOut1
  
  if (sellDexConfig.type === 'algebra') {
    const quoter = new ethers.Contract(sellDexConfig.quoter, ALGEBRA_QUOTER_ABI, provider)
    try {
      const result = await quoter.quoteExactInputSingle.staticCall(
        token0Address, token1Address, amount, 0,
        { blockTag: blockNumber }
      )
      amountOut1 = result.amountOut || result[0]
      console.log(`     Input: ${ethers.formatUnits(amount, decimals0)} ${symbol0}`)
      console.log(`     Output: ${ethers.formatUnits(amountOut1, decimals1)} ${symbol1}`)
      console.log(`     Effective price: ${(parseFloat(ethers.formatUnits(amountOut1, decimals1)) / parseFloat(ethers.formatUnits(amount, decimals0))).toFixed(6)}`)
    } catch (e) {
      console.log(`     ❌ Quote failed: ${e.message}`)
      console.log(`\n   🔍 Diagnosing quote failure...`)
      await diagnoseQuoteFailure(provider, sellDexConfig, sellPoolAddress, token0Address, token1Address, amount, decimals0, decimals1, symbol0, symbol1, blockNumber)
      return
    }
  } else {
    // Try struct-based quoter first (PancakeSwap V3 style)
    const PANCAKE_QUOTER_ABI = [
      'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)'
    ]
    
    try {
      const quoter = new ethers.Contract(sellDexConfig.quoter, PANCAKE_QUOTER_ABI, provider)
      const result = await quoter.quoteExactInputSingle.staticCall(
        { tokenIn: token0Address, tokenOut: token1Address, amountIn: amount, fee: sellFeeBps, sqrtPriceLimitX96: 0 },
        { blockTag: blockNumber }
      )
      amountOut1 = result.amountOut || result[0]
      console.log(`     Input: ${ethers.formatUnits(amount, decimals0)} ${symbol0}`)
      console.log(`     Output: ${ethers.formatUnits(amountOut1, decimals1)} ${symbol1}`)
      console.log(`     Effective price: ${(parseFloat(ethers.formatUnits(amountOut1, decimals1)) / parseFloat(ethers.formatUnits(amount, decimals0))).toFixed(6)}`)
    } catch (e) {
      console.log(`     ❌ Struct-based quote failed: ${e.message.slice(0, 100)}...`)
      
      // Fallback to positional
      try {
        const quoter = new ethers.Contract(sellDexConfig.quoter, QUOTER_V2_ABI, provider)
        const result = await quoter.quoteExactInputSingle.staticCall(
          token0Address, token1Address, sellFeeBps, amount, 0,
          { blockTag: blockNumber }
        )
        amountOut1 = result.amountOut || result[0]
        console.log(`     ✅ Positional quote worked`)
        console.log(`     Input: ${ethers.formatUnits(amount, decimals0)} ${symbol0}`)
        console.log(`     Output: ${ethers.formatUnits(amountOut1, decimals1)} ${symbol1}`)
      } catch (e2) {
        console.log(`     ❌ Quote failed: ${e2.message}`)
        console.log(`\n   🔍 Diagnosing quote failure...`)
        await diagnoseQuoteFailure(provider, sellDexConfig, sellPoolAddress, token0Address, token1Address, amount, decimals0, decimals1, symbol0, symbol1, blockNumber)
        return
      }
    }
  }
  
  // Step 2: Buy token0 with token1 on buyDex (lower price)
  console.log(`\n   Step 2: Buy ${symbol0} with ${symbol1} on ${buyDex}`)
  let finalAmount
  
  if (buyDexConfig.type === 'algebra') {
    const quoter = new ethers.Contract(buyDexConfig.quoter, ALGEBRA_QUOTER_ABI, provider)
    try {
      const result = await quoter.quoteExactInputSingle.staticCall(
        token1Address, token0Address, amountOut1, 0,
        { blockTag: blockNumber }
      )
      finalAmount = result.amountOut || result[0]
      console.log(`     Input: ${ethers.formatUnits(amountOut1, decimals1)} ${symbol1}`)
      console.log(`     Output: ${ethers.formatUnits(finalAmount, decimals0)} ${symbol0}`)
      console.log(`     Effective price: ${(parseFloat(ethers.formatUnits(amountOut1, decimals1)) / parseFloat(ethers.formatUnits(finalAmount, decimals0))).toFixed(6)}`)
    } catch (e) {
      console.log(`     ❌ Quote failed: ${e.message}`)
      return
    }
  } else {
    // Try struct-based quoter first (PancakeSwap V3 style)
    const PANCAKE_QUOTER_ABI = [
      'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)'
    ]
    
    try {
      const quoter = new ethers.Contract(buyDexConfig.quoter, PANCAKE_QUOTER_ABI, provider)
      const result = await quoter.quoteExactInputSingle.staticCall(
        { tokenIn: token1Address, tokenOut: token0Address, amountIn: amountOut1, fee: buyFeeBps, sqrtPriceLimitX96: 0 },
        { blockTag: blockNumber }
      )
      finalAmount = result.amountOut || result[0]
      console.log(`     Input: ${ethers.formatUnits(amountOut1, decimals1)} ${symbol1}`)
      console.log(`     Output: ${ethers.formatUnits(finalAmount, decimals0)} ${symbol0}`)
      console.log(`     Effective price: ${(parseFloat(ethers.formatUnits(amountOut1, decimals1)) / parseFloat(ethers.formatUnits(finalAmount, decimals0))).toFixed(6)}`)
    } catch (e) {
      console.log(`     ❌ Struct-based quote failed: ${e.message.slice(0, 100)}...`)
      
      // Fallback to positional
      try {
        const quoter = new ethers.Contract(buyDexConfig.quoter, QUOTER_V2_ABI, provider)
        const result = await quoter.quoteExactInputSingle.staticCall(
          token1Address, token0Address, buyFeeBps, amountOut1, 0,
          { blockTag: blockNumber }
        )
        finalAmount = result.amountOut || result[0]
        console.log(`     ✅ Positional quote worked`)
        console.log(`     Input: ${ethers.formatUnits(amountOut1, decimals1)} ${symbol1}`)
        console.log(`     Output: ${ethers.formatUnits(finalAmount, decimals0)} ${symbol0}`)
      } catch (e2) {
        console.log(`     ❌ Positional quote also failed: ${e2.message.slice(0, 100)}...`)
        return
      }
    }
  }
  
  // Calculate profit
  const profit = finalAmount - amount
  const profitPercent = Number(profit * 10000n / amount) / 100
  
  console.log(`\n${'═'.repeat(70)}`)
  console.log('📈 RESULT:')
  console.log(`   Initial: ${ethers.formatUnits(amount, decimals0)} ${symbol0}`)
  console.log(`   Final: ${ethers.formatUnits(finalAmount, decimals0)} ${symbol0}`)
  console.log(`   Profit: ${ethers.formatUnits(profit, decimals0)} ${symbol0} (${profitPercent.toFixed(4)}%)`)
  
  if (profit > 0n) {
    console.log(`\n   ✅ Trade would be PROFITABLE`)
  } else {
    console.log(`\n   ❌ Trade would be UNPROFITABLE`)
    console.log(`   Loss: ${ethers.formatUnits(-profit, decimals0)} ${symbol0}`)
  }
  console.log('═'.repeat(70))
}

async function diagnoseQuoteFailure(provider, dexConfig, poolAddress, tokenIn, tokenOut, amountIn, decimalsIn, decimalsOut, symbolIn, symbolOut, blockNumber) {
  console.log(`\n   Pool: ${poolAddress}`)
  
  // Check pool state in more detail
  const POOL_ABI_EXTENDED = [
    'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
    'function liquidity() view returns (uint128)',
    'function token0() view returns (address)',
    'function token1() view returns (address)',
    'function tickSpacing() view returns (int24)',
    'function ticks(int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 feeGrowthOutside0X128, uint256 feeGrowthOutside1X128, int56 tickCumulativeOutside, uint160 secondsPerLiquidityOutsideX128, uint32 secondsOutside, bool initialized)'
  ]
  
  const pool = new ethers.Contract(poolAddress, POOL_ABI_EXTENDED, provider)
  
  try {
    const [slot0, liquidity, poolToken0, poolToken1, tickSpacing] = await Promise.all([
      pool.slot0({ blockTag: blockNumber }),
      pool.liquidity({ blockTag: blockNumber }),
      pool.token0({ blockTag: blockNumber }),
      pool.token1({ blockTag: blockNumber }),
      pool.tickSpacing({ blockTag: blockNumber }).catch(() => 'N/A')
    ])
    
    console.log(`   Pool token0: ${poolToken0}`)
    console.log(`   Pool token1: ${poolToken1}`)
    console.log(`   Current tick: ${slot0.tick}`)
    console.log(`   Tick spacing: ${tickSpacing}`)
    console.log(`   Pool unlocked: ${slot0.unlocked}`)
    console.log(`   Active liquidity: ${liquidity.toString()}`)
    
    // Check if liquidity is zero
    if (liquidity === 0n) {
      console.log(`\n   ⚠️  ISSUE: Pool has ZERO active liquidity at current tick!`)
      console.log(`   This means there's no liquidity to swap against at the current price.`)
    }
    
    // Check if pool is locked
    if (!slot0.unlocked) {
      console.log(`\n   ⚠️  ISSUE: Pool is LOCKED! Another transaction is in progress.`)
    }
    
    // Try with smaller amounts using different quoter ABIs
    console.log(`\n   Testing with different quoter ABIs...`)
    
    // PancakeSwap V3 uses a struct-based QuoterV2
    const PANCAKE_QUOTER_V2_ABI = [
      'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)'
    ]
    
    // Standard Uniswap V3 QuoterV2
    const UNISWAP_QUOTER_V2_ABI = [
      'function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)'
    ]
    
    // QuoterV1 style
    const QUOTER_V1_ABI = [
      'function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) view returns (uint256 amountOut)'
    ]
    
    const testAmount = amountIn / 100n
    
    // Try struct-based (PancakeSwap style)
    console.log(`\n   Trying struct-based QuoterV2 (PancakeSwap style)...`)
    try {
      const quoter = new ethers.Contract(dexConfig.quoter, PANCAKE_QUOTER_V2_ABI, provider)
      const result = await quoter.quoteExactInputSingle.staticCall(
        { tokenIn, tokenOut, amountIn: testAmount, fee: 500, sqrtPriceLimitX96: 0 },
        { blockTag: blockNumber }
      )
      console.log(`   ✅ Struct-based works: ${ethers.formatUnits(testAmount, decimalsIn)} ${symbolIn} -> ${ethers.formatUnits(result[0], decimalsOut)} ${symbolOut}`)
    } catch (e) {
      console.log(`   ❌ Struct-based failed: ${e.message.slice(0, 100)}...`)
    }
    
    // Try positional (Uniswap style)
    console.log(`\n   Trying positional QuoterV2 (Uniswap style)...`)
    try {
      const quoter = new ethers.Contract(dexConfig.quoter, UNISWAP_QUOTER_V2_ABI, provider)
      const result = await quoter.quoteExactInputSingle.staticCall(
        tokenIn, tokenOut, 500, testAmount, 0,
        { blockTag: blockNumber }
      )
      console.log(`   ✅ Positional works: ${ethers.formatUnits(testAmount, decimalsIn)} ${symbolIn} -> ${ethers.formatUnits(result[0], decimalsOut)} ${symbolOut}`)
    } catch (e) {
      console.log(`   ❌ Positional failed: ${e.message.slice(0, 100)}...`)
    }
    
    // Try QuoterV1
    console.log(`\n   Trying QuoterV1...`)
    try {
      const quoter = new ethers.Contract(dexConfig.quoter, QUOTER_V1_ABI, provider)
      const result = await quoter.quoteExactInputSingle.staticCall(
        tokenIn, tokenOut, 500, testAmount, 0,
        { blockTag: blockNumber }
      )
      console.log(`   ✅ QuoterV1 works: ${ethers.formatUnits(testAmount, decimalsIn)} ${symbolIn} -> ${ethers.formatUnits(result, decimalsOut)} ${symbolOut}`)
    } catch (e) {
      console.log(`   ❌ QuoterV1 failed: ${e.message.slice(0, 100)}...`)
    }
    
  } catch (e) {
    console.log(`   Error getting pool details: ${e.message}`)
  }
}

function calculatePrice(sqrtPriceX96, decimals0, decimals1, callerToken0, poolToken0) {
  // Convert BigInt to string then to number to avoid precision issues
  const sqrtPriceStr = sqrtPriceX96.toString()
  const sqrtPrice = parseFloat(sqrtPriceStr) / (2 ** 96)
  let rawPrice = sqrtPrice * sqrtPrice
  
  // Adjust for decimals
  rawPrice = rawPrice * (10 ** Number(decimals0)) / (10 ** Number(decimals1))
  
  // If caller's token0 is not pool's token0, invert
  if (callerToken0.toLowerCase() !== poolToken0.toLowerCase()) {
    rawPrice = 1 / rawPrice
  }
  
  return rawPrice
}

main().catch(console.error)
