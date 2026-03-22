/**
 * test_opportunity.js — Test quoter validation + callStatic against a Hardhat fork
 * 
 * Verifies that the new quoter pre-checks in FlashLoanExecutor work correctly:
 *   1. Quotes both swap legs (token0 → token1 → token0)
 *   2. Checks if the round-trip is profitable
 *   3. Checks profit vs gas costs
 *   4. Runs callStatic on the arbitrage contract
 * 
 * Usage:
 *   1. Start Hardhat fork:  npx hardhat node
 *   2. (Optional) Create spread:  npx hardhat run scripts/manipulate_v3.js --network localhost
 *   3. Run test:  node scripts/test_opportunity.js
 *   4. Or with custom params:
 *      node scripts/test_opportunity.js '{"sellDex":"PancakeSwap V3","buyDex":"Uniswap V3","sellFee":500,"buyFee":500,"amount":1.5}'
 */

require('dotenv').config()
const ethers = require('ethers')
const config = require('../config.json')
const dexRegistry = require('../dex-registry.json')

// ═══════════════════════════════════════════════════════════════════════════
// DEFAULTS — override via CLI JSON
// ═══════════════════════════════════════════════════════════════════════════
const DEFAULTS = {
  token0: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', // WETH
  token1: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', // LINK
  sellDex: 'PancakeSwap V3',  // sell token0 here first (higher token1/token0 price)
  buyDex:  'Uniswap V3',      // buy token0 back here (lower token1/token0 price)
  sellFee: 500,
  buyFee:  500,
  amount:  1.5                 // flash loan in token0
}

const PROVIDER_URL = 'http://127.0.0.1:8545'

// ABIs
const V3_QUOTER_ABI = [
  'function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut)'
]
const ALGEBRA_QUOTER_ABI = [
  'function quoteExactInputSingle(address tokenIn, address tokenOut, uint256 amountIn, uint160 limitSqrtPrice) external returns (uint256 amountOut, uint16 fee)'
]
const ERC20_ABI = ['function symbol() view returns (string)', 'function decimals() view returns (uint8)']

// DEX registry lookup
const DEX_MAP = {
  'Uniswap V3':    { type: 'uniswap-v3', router: dexRegistry.UNISWAP.contracts.ROUTER_V3,    quoter: dexRegistry.UNISWAP.contracts.QUOTER_V3 },
  'PancakeSwap V3':{ type: 'uniswap-v3', router: dexRegistry.PANCAKESWAP.contracts.ROUTER_V3, quoter: dexRegistry.PANCAKESWAP.contracts.QUOTER_V3 },
  'Camelot V3':    { type: 'algebra',     router: dexRegistry.CAMELOT.contracts.ALGEBRA_ROUTER, quoter: dexRegistry.CAMELOT.contracts.ALGEBRA_QUOTER }
}

// Logging helpers
const hr = (t) => { console.log(`\n${'═'.repeat(60)}`); if(t) console.log(`  ${t}`); console.log('═'.repeat(60)) }
const ok = (m) => console.log(`  ✅ ${m}`)
const no = (m) => console.log(`  ❌ ${m}`)
const ii = (m) => console.log(`  ℹ️  ${m}`)

// ═══════════════════════════════════════════════════════════════════════════
async function main() {
  // Merge CLI params
  const p = { ...DEFAULTS }
  if (process.argv[2]) {
    try { Object.assign(p, JSON.parse(process.argv[2])) }
    catch(e) { console.error('Bad JSON:', e.message); process.exit(1) }
  }

  const provider = new ethers.JsonRpcProvider(PROVIDER_URL)
  const sellDex = DEX_MAP[p.sellDex]
  const buyDex  = DEX_MAP[p.buyDex]
  if (!sellDex || !buyDex) { console.error(`Unknown DEX. Available: ${Object.keys(DEX_MAP).join(', ')}`); process.exit(1) }

  // Resolve token metadata
  const t0Contract = new ethers.Contract(p.token0, ERC20_ABI, provider)
  const t1Contract = new ethers.Contract(p.token1, ERC20_ABI, provider)

  hr('QUOTER VALIDATION TEST')
  try {
    const block = await provider.getBlockNumber()
    ok(`Connected — block ${block}`)
  } catch(e) { no(`Cannot connect to ${PROVIDER_URL}. Run: npx hardhat node`); process.exit(1) }

  const [sym0, dec0, sym1, dec1] = await Promise.all([
    t0Contract.symbol(), t0Contract.decimals(), t1Contract.symbol(), t1Contract.decimals()
  ])
  const decimals0 = Number(dec0)
  const decimals1 = Number(dec1)

  ii(`Pair: ${sym0}/${sym1}`)
  ii(`Route: sell ${sym0} on ${p.sellDex} (${p.sellFee/100}%) → buy back on ${p.buyDex} (${p.buyFee/100}%)`)
  ii(`Flash loan: ${p.amount} ${sym0}`)

  const flashLoanWei = ethers.parseUnits(String(p.amount), decimals0)

  // ─── QUOTER: quote both legs ───────────────────────────────────────
  hr('STEP 1: QUOTER — Simulate both swap legs')

  async function quote(dex, tokenIn, tokenOut, amountIn, fee) {
    if (dex.type === 'algebra') {
      const q = new ethers.Contract(dex.quoter, ALGEBRA_QUOTER_ABI, provider)
      const r = await q.quoteExactInputSingle.staticCall(tokenIn, tokenOut, amountIn, 0)
      return r[0] || r
    }
    const q = new ethers.Contract(dex.quoter, V3_QUOTER_ABI, provider)
    return await q.quoteExactInputSingle.staticCall(tokenIn, tokenOut, fee, amountIn, 0)
  }

  let amountOut1, finalAmount
  try {
    // Leg 1: token0 → token1 on sell DEX
    amountOut1 = await quote(sellDex, p.token0, p.token1, flashLoanWei, p.sellFee)
    const o1 = parseFloat(ethers.formatUnits(amountOut1, decimals1))
    ok(`Leg 1: ${p.amount} ${sym0} → ${o1.toFixed(4)} ${sym1}  (${p.sellDex})`)

    // Leg 2: token1 → token0 on buy DEX
    finalAmount = await quote(buyDex, p.token1, p.token0, amountOut1, p.buyFee)
    const o2 = parseFloat(ethers.formatUnits(finalAmount, decimals0))
    ok(`Leg 2: ${o1.toFixed(4)} ${sym1} → ${o2.toFixed(6)} ${sym0}  (${p.buyDex})`)
  } catch(e) {
    no(`Quoter call failed: ${e.message}`)
    console.log('\n  This means the swap cannot be simulated — pool may not exist or have zero liquidity.\n')
    process.exit(1)
  }

  // ─── PROFIT CHECK ──────────────────────────────────────────────────
  hr('STEP 2: PROFIT CHECK')

  const profit = finalAmount - flashLoanWei
  const profitF = parseFloat(ethers.formatUnits(profit, decimals0))
  const profitPct = (profitF / p.amount * 100).toFixed(3)

  ii(`Input:  ${p.amount} ${sym0}`)
  ii(`Output: ${parseFloat(ethers.formatUnits(finalAmount, decimals0)).toFixed(6)} ${sym0}`)
  ii(`Profit: ${profitF >= 0 ? '+' : ''}${profitF.toFixed(6)} ${sym0} (${profitPct}%)`)

  if (profit > 0n) {
    ok('PROFITABLE — quoter pre-check would PASS')
  } else {
    no('UNPROFITABLE — quoter pre-check would REJECT this trade')
    ii('The new quoter validation in FlashLoanExecutor catches this BEFORE callStatic')
    ii(`Old behavior: bare "require(false)" after wasting a callStatic RPC`)
    ii(`New behavior: "Quoter: trade unprofitable (${profitF.toFixed(6)} ${sym0})" — clear and instant`)
  }

  // ─── GAS PROFITABILITY ─────────────────────────────────────────────
  hr('STEP 3: GAS PROFITABILITY')

  const feeData = await provider.getFeeData()
  const gasLimit = BigInt(config.PROJECT_SETTINGS.GAS_LIMIT || 6000000)
  const gasCost = gasLimit * (feeData.gasPrice || 0n)
  const gasCostBuf = (gasCost * 12n) / 10n

  ii(`Gas price: ${Number(feeData.gasPrice || 0n) / 1e9} gwei`)
  ii(`Gas limit: ${gasLimit.toString()}`)
  ii(`Gas cost (1.2x): ${ethers.formatEther(gasCostBuf)} ETH`)

  if (profit > 0n && profit > gasCostBuf) {
    ok(`Profit ${profitF.toFixed(6)} ${sym0} > gas ${ethers.formatEther(gasCostBuf)} ETH`)
  } else if (profit > 0n) {
    no(`Profit ${profitF.toFixed(6)} ${sym0} <= gas ${ethers.formatEther(gasCostBuf)} ETH — gas_profitability reject`)
  } else {
    ii('Skipped (already unprofitable)')
  }

  // ─── CALLSTATIC ────────────────────────────────────────────────────
  hr('STEP 4: CALLSTATIC (on-chain simulation)')

  const arbAddr = config.PROJECT_SETTINGS.ARBITRAGE_ADDRESS
  if (!arbAddr) { ii('No ARBITRAGE_ADDRESS configured — skipping'); printResult(profit, profitF, sym0); return }

  const code = await provider.getCode(arbAddr)
  if (code === '0x') { ii(`Contract not deployed at ${arbAddr} on this fork — skipping`); printResult(profit, profitF, sym0); return }

  try {
    const { abi } = require('../artifacts/contracts/Arbitrage.sol/Arbitrage.json')
    const arb = new ethers.Contract(arbAddr, abi, provider)
    const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider)

    ii(`Contract: ${arbAddr}`)
    ii(`Signer: ${wallet.address}`)

    await arb.connect(wallet).executeTrade.staticCall(
      [sellDex.router, buyDex.router],     // routerPath
      [0, 0],                               // routerTypes (both V3)
      [p.token0, p.token1],                 // tokenPath
      [p.sellFee, p.buyFee],                // fees
      [0, 0],                               // binSteps
      flashLoanWei,                          // amount
      0                                      // slippageBps
    )
    ok('callStatic PASSED — trade would succeed on-chain!')
  } catch(e) {
    const reason = e.reason || e.message || 'Unknown'
    no(`callStatic REVERTED: ${reason}`)
    if (profit <= 0n) {
      ii('Expected — quoter already showed this is unprofitable')
      ii('The new quoter pre-check would have PREVENTED this callStatic from ever running')
    } else {
      ii('Quoter showed profit but callStatic failed — possible price movement between calls')
    }
  }

  printResult(profit, profitF, sym0)
}

function printResult(profit, profitF, sym0) {
  hr('RESULT')
  if (profit > 0n) {
    console.log(`\n  ✅ Trade is PROFITABLE: +${profitF.toFixed(6)} ${sym0}`)
    console.log(`  The new quoter pre-check would ALLOW this trade to proceed.\n`)
  } else {
    console.log(`\n  ❌ Trade is UNPROFITABLE: ${profitF.toFixed(6)} ${sym0}`)
    console.log(`  The new quoter pre-check would BLOCK this trade with a clear error.`)
    console.log(`  Old behavior: opaque "Pre-validation failed: require(false)"`)
    console.log(`  New behavior: "Quoter: trade unprofitable (${profitF.toFixed(6)} ${sym0})"\n`)
  }
}

main().catch(e => { console.error('\n❌ Error:', e); process.exit(1) })
