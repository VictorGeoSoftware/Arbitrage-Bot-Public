#!/usr/bin/env node
/**
 * Test script to verify the liquidity check fix
 * Uses the actual opportunity data from the failed WETH/ARB trade
 * 
 * Run: node scripts/test-liquidity-fix.js
 */

const { ethers } = require('ethers')
const Big = require('big.js')

// Load environment
require('dotenv').config()

// Token definitions from the failed opportunity
const WETH = {
  symbol: 'WETH',
  address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  decimals: 18
}

const ARB = {
  symbol: 'ARB', 
  address: '0x912CE59144191C1204E64559FE8253a0e49E6548',
  decimals: 18
}

// Flash loan amount from the failed opportunity (0.1 ETH)
const FLASH_LOAN_AMOUNT = ethers.parseEther('0.1')

// Algebra Pool ABI (Camelot V3)
const IAlgebraPool = [
  "function globalState() external view returns (uint160 price, int24 tick, uint16 fee, uint16 timepointIndex, uint8 communityFeeToken0, uint8 communityFeeToken1, bool unlocked)",
  "function liquidity() external view returns (uint128)",
  "function token0() external view returns (address)",
  "function token1() external view returns (address)"
]

// Uniswap V3 Pool ABI (PancakeSwap V3)
const IUniswapV3Pool = [
  "function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() external view returns (uint128)",
  "function token0() external view returns (address)",
  "function token1() external view returns (address)",
  "function fee() external view returns (uint24)"
]

// Algebra Factory ABI
const IAlgebraFactory = [
  "function poolByPair(address tokenA, address tokenB) external view returns (address pool)"
]

// Uniswap V3 Factory ABI
const IUniswapV3Factory = [
  "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)"
]

// Contract addresses on Arbitrum
const CAMELOT_FACTORY = '0x1a3c9B1d2F0529D97f2afC5136Cc23e58f1FD35B'
const PANCAKESWAP_FACTORY = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'

async function main() {
  console.log('='.repeat(70))
  console.log('LIQUIDITY CHECK FIX VERIFICATION TEST')
  console.log('='.repeat(70))
  console.log()
  console.log('Testing with data from failed opportunity:')
  console.log('  ID: WETH-ARB_1768064771198_LIQUIDITY')
  console.log('  Error: "Camelot V3: Trade would use 805.7% of pool depth (max 30%)"')
  console.log('  Flash Loan: 0.1 ETH')
  console.log()

  // Connect to Arbitrum
  const rpcUrl = process.env.ARBITRUM_RPC_URL || process.env.RPC_URL || 'https://arb1.arbitrum.io/rpc'
  const provider = new ethers.JsonRpcProvider(rpcUrl)
  
  console.log('Connecting to Arbitrum...')
  const network = await provider.getNetwork()
  console.log(`  Network: ${network.name} (chainId: ${network.chainId})`)
  console.log()

  // Get Camelot V3 pool (Algebra)
  console.log('─'.repeat(70))
  console.log('CAMELOT V3 (Algebra Protocol)')
  console.log('─'.repeat(70))
  
  const camelotFactory = new ethers.Contract(CAMELOT_FACTORY, IAlgebraFactory, provider)
  const camelotPoolAddress = await camelotFactory.poolByPair(WETH.address, ARB.address)
  console.log(`Pool Address: ${camelotPoolAddress}`)
  
  const camelotPool = new ethers.Contract(camelotPoolAddress, IAlgebraPool, provider)
  
  // Get pool state
  const [globalState, camelotLiquidity, camelotToken0] = await Promise.all([
    camelotPool.globalState(),
    camelotPool.liquidity(),
    camelotPool.token0()
  ])
  
  console.log(`Pool Token0: ${camelotToken0}`)
  console.log(`WETH Address: ${WETH.address}`)
  console.log(`Token0 is WETH: ${camelotToken0.toLowerCase() === WETH.address.toLowerCase()}`)
  console.log(`Liquidity (L): ${camelotLiquidity.toString()}`)
  console.log(`sqrtPriceX96: ${globalState.price.toString()}`)
  console.log()

  // Calculate available liquidity both ways
  const sqrtPriceX96 = Big(globalState.price.toString())
  const liquidity = Big(camelotLiquidity.toString())
  const sqrtPrice = sqrtPriceX96.div(Big(2).pow(96))
  
  const availableToken0 = liquidity.div(sqrtPrice)  // L / sqrt(P)
  const availableToken1 = liquidity.times(sqrtPrice) // L * sqrt(P)
  
  console.log('Available Liquidity Calculations:')
  console.log(`  L / sqrt(P) (pool token0): ${availableToken0.div(Big(10).pow(18)).toFixed(4)} tokens`)
  console.log(`  L * sqrt(P) (pool token1): ${availableToken1.div(Big(10).pow(18)).toFixed(4)} tokens`)
  console.log()

  // ═══════════════════════════════════════════════════════════════════
  // SCENARIO 1: Trading WETH -> ARB (caller token0 = WETH = pool token0)
  // ═══════════════════════════════════════════════════════════════════
  console.log('SCENARIO 1: Trading WETH -> ARB (spending WETH)')
  console.log(`  Caller token0 (what we're spending): WETH`)
  console.log(`  Pool token0: ${camelotToken0.toLowerCase() === WETH.address.toLowerCase() ? 'WETH' : 'ARB'}`)
  
  let callerToken0IsPoolToken0 = WETH.address.toLowerCase() === camelotToken0.toLowerCase()
  let correctAvailable = callerToken0IsPoolToken0 ? availableToken0 : availableToken1
  console.log(`  Using formula: ${callerToken0IsPoolToken0 ? 'L / sqrt(P)' : 'L * sqrt(P)'}`)
  
  let adjustedAvailable = correctAvailable.div(Big(10).pow(18))
  let tradeAmount = Big(FLASH_LOAN_AMOUNT.toString()).div(Big(10).pow(18))
  let utilizationPercent = tradeAmount.div(adjustedAvailable).times(100)
  
  console.log()
  console.log('Results with FIXED calculation:')
  console.log(`  Available: ${adjustedAvailable.toFixed(4)} WETH`)
  console.log(`  Trade Amount: ${tradeAmount.toFixed(4)} WETH`)
  console.log(`  Utilization: ${utilizationPercent.toFixed(2)}%`)
  console.log(`  Would Pass: ${utilizationPercent.lte(30) ? '✅ YES' : '❌ NO'}`)
  console.log()

  // ═══════════════════════════════════════════════════════════════════
  // SCENARIO 2: Trading ARB -> WETH (caller token0 = ARB = pool token1)
  // This is likely what triggered the 805.7% bug!
  // ═══════════════════════════════════════════════════════════════════
  console.log('─'.repeat(70))
  console.log('SCENARIO 2: Trading ARB -> WETH (spending ARB)')
  console.log('This is likely what triggered the 805.7% bug!')
  console.log('─'.repeat(70))
  console.log(`  Caller token0 (what we're spending): ARB`)
  console.log(`  Pool token0: ${camelotToken0.toLowerCase() === WETH.address.toLowerCase() ? 'WETH' : 'ARB'}`)
  
  // Now ARB is the caller's token0, but pool's token0 is WETH
  callerToken0IsPoolToken0 = ARB.address.toLowerCase() === camelotToken0.toLowerCase()
  console.log(`  Caller token0 matches pool token0: ${callerToken0IsPoolToken0}`)
  
  // FIXED: Use L * sqrt(P) because ARB is pool's token1
  correctAvailable = callerToken0IsPoolToken0 ? availableToken0 : availableToken1
  console.log(`  FIXED formula: ${callerToken0IsPoolToken0 ? 'L / sqrt(P)' : 'L * sqrt(P)'}`)
  
  // Trade amount in ARB terms (let's say we got ~1470 ARB from the first leg for 0.1 WETH)
  // Price is ~14700 ARB/WETH, so 0.1 WETH ≈ 1470 ARB
  const arbTradeAmount = Big('1470000000000000000000') // ~1470 ARB in wei
  
  adjustedAvailable = correctAvailable.div(Big(10).pow(18))
  tradeAmount = arbTradeAmount.div(Big(10).pow(18))
  utilizationPercent = tradeAmount.div(adjustedAvailable).times(100)
  
  console.log()
  console.log('Results with FIXED calculation:')
  console.log(`  Available: ${adjustedAvailable.toFixed(4)} ARB`)
  console.log(`  Trade Amount: ${tradeAmount.toFixed(4)} ARB`)
  console.log(`  Utilization: ${utilizationPercent.toFixed(2)}%`)
  console.log(`  Would Pass: ${utilizationPercent.lte(30) ? '✅ YES' : '❌ NO'}`)
  console.log()

  // Show what the OLD buggy calculation would have done
  console.log('Comparison with OLD (buggy) calculation:')
  const oldAvailable = availableToken0.div(Big(10).pow(18)) // Bug: Always used L/sqrt(P) = WETH available
  const oldUtilization = tradeAmount.div(oldAvailable).times(100)
  console.log(`  Old formula: L / sqrt(P) (always, regardless of token)`)
  console.log(`  Old Available: ${oldAvailable.toFixed(4)} (WETH, but we're trading ARB!)`)
  console.log(`  Old Utilization: ${oldUtilization.toFixed(2)}%`)
  console.log(`  Old Result: ${oldUtilization.lte(30) ? '✅ PASS' : '❌ FAIL - THIS IS THE 805.7% BUG!'}`)
  console.log()

  // Now test with the actual adapter
  console.log('─'.repeat(70))
  console.log('TESTING WITH ACTUAL ALGEBRA ADAPTER')
  console.log('─'.repeat(70))
  
  try {
    const AlgebraAdapter = require('../adapters/AlgebraAdapter')
    const adapter = new AlgebraAdapter({
      name: 'Camelot V3',
      contracts: {
        ALGEBRA_FACTORY: CAMELOT_FACTORY
      }
    }, provider)
    
    await adapter.initialize()
    
    const result = await adapter.checkLiquidity(
      camelotPool,
      FLASH_LOAN_AMOUNT,
      WETH,  // token0 (what we're spending)
      ARB,   // token1 (what we're getting)
      { maxUtilization: 30 }
    )
    
    console.log('Adapter checkLiquidity result:')
    console.log(`  Sufficient: ${result.sufficient ? '✅ YES' : '❌ NO'}`)
    console.log(`  Available: ${result.available}`)
    console.log(`  Utilization: ${result.utilizationPercent}%`)
    if (result.reason) {
      console.log(`  Reason: ${result.reason}`)
    }
  } catch (err) {
    console.log(`  Error testing adapter: ${err.message}`)
  }
  
  console.log()
  console.log('='.repeat(70))
  console.log('TEST COMPLETE')
  console.log('='.repeat(70))
}

main().catch(console.error)
