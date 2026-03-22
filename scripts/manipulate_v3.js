const hre = require("hardhat")
const ethers = require('ethers')
const config = require('../config.json')

// -- IMPORT V3 HELPER FUNCTIONS & CONFIG -- //
const { getTokenAndContract } = require('../helpers/helpers')
const { calculateV3Price, getV3PoolContract } = require('../helpers/v3Helper')
const { provider } = require('../helpers/initialization.js')
const { IUniswapV3Pool, IPancakeswapV3Pool, IRamsesV3Pool } = require('../helpers/abi')

// Create a DIRECT connection to localhost, bypassing Hardhat's provider wrappers
const directProvider = new ethers.JsonRpcProvider("http://127.0.0.1:8545")

// V3 Router ABI
const ISwapRouter = [
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)"
]

// V3 Factory ABI
const IUniswapV3Factory = [
  "function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)"
]

// -- CONFIGURE V3 DEXES -- //
// Load DEX addresses from registry
const dexRegistry = require('../dex-registry.json')

const V3_DEXES = {
  UNISWAP: {
    name: 'Uniswap V3',
    factory: new ethers.Contract(dexRegistry.UNISWAP.contracts.FACTORY_V3, IUniswapV3Factory, provider),
    router: new ethers.Contract(dexRegistry.UNISWAP.contracts.ROUTER_V3, ISwapRouter, provider),
    abi: IUniswapV3Pool,
    fee: 500 // 0.05% - WETH/LINK fee tier
  },
  PANCAKESWAP: {
    name: 'PancakeSwap V3', 
    factory: new ethers.Contract(dexRegistry.PANCAKESWAP.contracts.FACTORY_V3, IUniswapV3Factory, provider),
    router: new ethers.Contract(dexRegistry.PANCAKESWAP.contracts.ROUTER_V3, ISwapRouter, provider),
    abi: IPancakeswapV3Pool,
    fee: 500 // 0.05% - WETH/LINK fee tier
  }
}

// -- CONFIGURABLE VALUES -- //
// WETH/LINK pair: Swap on PancakeSwap to create a spread vs Uniswap
const UNLOCKED_ACCOUNT = process.env.UNLOCKED_ACCOUNT || '0xYOUR_WHALE_ACCOUNT'
const EXCHANGE_TO_USE = V3_DEXES.PANCAKESWAP
const AMOUNT = config.PROJECT_SETTINGS.AMOUNT_TO_MANIPULATE || "1.0"
const LINK_ADDRESS = '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4'

async function main() {
  if (UNLOCKED_ACCOUNT === '0xYOUR_WHALE_ACCOUNT') {
    throw new Error('Set UNLOCKED_ACCOUNT in your environment before running this script')
  }

  // Fetch contracts for WETH/LINK pair
  const {
    token0: WETH_TOKEN,
    token1: LINK_TOKEN
  } = await getTokenAndContract(config.TOKENS.ARB_FOR, LINK_ADDRESS, provider)

  const inputToken = WETH_TOKEN
  const outputToken = LINK_TOKEN

  console.log(`Token mapping:`)
  console.log(`- ARB_FOR (input): ${inputToken.symbol} at ${inputToken.address}`)
  console.log(`- ARB_AGAINST (output): ${outputToken.symbol} at ${outputToken.address}`)

  const pool = await getV3PoolContract(EXCHANGE_TO_USE, inputToken, outputToken, provider)

  if (!pool) {
    console.log('Pool not found!')
    return
  }

  // Fetch price before manipulation
  const priceBefore = await calculateV3Price(pool, inputToken, outputToken)

  // Impersonate the account using DIRECT provider
  console.log(`\nImpersonating whale account ${UNLOCKED_ACCOUNT}...`)
  await directProvider.send("hardhat_impersonateAccount", [UNLOCKED_ACCOUNT])
  
  // Fund the account with ETH
  console.log(`Funding account with ETH...`)
  const [deployer] = await hre.ethers.getSigners()
  await deployer.sendTransaction({
    to: UNLOCKED_ACCOUNT,
    value: hre.ethers.parseUnits('10', 18)
  })
  console.log(`✅ Funded account with 10 ETH\n`)

  // Check WETH balance
  const wethBalance = await inputToken.contract.balanceOf(UNLOCKED_ACCOUNT)
  console.log(`Current WETH balance: ${hre.ethers.formatUnits(wethBalance, 18)} WETH`)

  // Wrap ETH to WETH if needed - use DIRECT provider
  const requiredAmount = hre.ethers.parseUnits(AMOUNT, 18)
  if (wethBalance < requiredAmount) {
    console.log(`Wrapping ${AMOUNT} ETH to WETH...`)
    
    // WETH contract interface
    const wethInterface = new ethers.Interface(["function deposit() payable"])
    const depositData = wethInterface.encodeFunctionData("deposit", [])
    
    // Send transaction via DIRECT provider (completely bypasses Hardhat wrappers)
    const wrapTxHash = await directProvider.send("eth_sendTransaction", [{
      from: UNLOCKED_ACCOUNT,
      to: inputToken.address,
      value: "0x" + requiredAmount.toString(16),
      data: depositData
    }])
    
    console.log(`✅ Wrapped ETH to WETH. Tx: ${wrapTxHash}\n`)
    
    // Wait for transaction
    await directProvider.send("evm_mine", [])
  }

  // Check updated WETH balance
  const updatedWethBalance = await inputToken.contract.balanceOf(UNLOCKED_ACCOUNT)
  console.log(`Updated WETH balance: ${hre.ethers.formatUnits(updatedWethBalance, 18)} WETH\n`)

  // Execute the swap
  await manipulatePrice(inputToken, outputToken, pool)

  // Fetch price after manipulation
  const priceAfter = await calculateV3Price(pool, inputToken, outputToken)

  const priceChange = ((priceAfter - priceBefore) / priceBefore * 100)
  
  console.log(`\n${'='.repeat(60)}`)
  console.log(`📊 PRICE MANIPULATION RESULTS`)
  console.log('='.repeat(60))
  console.table({
    'Price Before': `1 ${outputToken.symbol} = ${Number(priceBefore).toFixed(6)} ${inputToken.symbol}`,
    'Price After': `1 ${outputToken.symbol} = ${Number(priceAfter).toFixed(6)} ${inputToken.symbol}`,
    'Price Change': `${priceChange.toFixed(2)}%`,
    'Status': priceChange !== 0 ? '✅ Success' : '⚠️ No change'
  })
  console.log('='.repeat(60) + '\n')
}

async function manipulatePrice(inputToken, outputToken, pool) {
  console.log(`\n${'='.repeat(60)}`)
  console.log(`🔄 EXECUTING SWAP`)
  console.log('='.repeat(60))
  console.log(`Exchange: ${EXCHANGE_TO_USE.name}`)
  console.log(`Input: ${inputToken.symbol}`)
  console.log(`Output: ${outputToken.symbol}`)
  console.log(`Amount: ${AMOUNT} ${inputToken.symbol}\n`)

  const amountIn = hre.ethers.parseUnits(AMOUNT, inputToken.decimals)
  const deadline = Math.floor(Date.now() / 1000) + (60 * 10) // 10 minutes

  // Check and log balance
  const balance = await inputToken.contract.balanceOf(UNLOCKED_ACCOUNT)
  console.log(`Available balance: ${hre.ethers.formatUnits(balance, inputToken.decimals)} ${inputToken.symbol}`)

  if (balance < amountIn) {
    throw new Error(`Insufficient balance! Need ${hre.ethers.formatUnits(amountIn, inputToken.decimals)} but have ${hre.ethers.formatUnits(balance, inputToken.decimals)}`)
  }

  // Step 1: Approve tokens using DIRECT provider
  console.log(`\nStep 1: Approving ${inputToken.symbol}...`)
  const erc20Interface = new ethers.Interface([
    "function approve(address spender, uint256 amount) returns (bool)"
  ])
  const approveData = erc20Interface.encodeFunctionData("approve", [
    await EXCHANGE_TO_USE.router.getAddress(),
    amountIn
  ])

  const approveTxHash = await directProvider.send("eth_sendTransaction", [{
    from: UNLOCKED_ACCOUNT,
    to: inputToken.address,
    data: approveData
  }])
  
  await directProvider.send("evm_mine", [])
  console.log(`✅ Approval confirmed. Tx: ${approveTxHash}`)

  // Step 2: Execute swap using DIRECT provider
  console.log(`\nStep 2: Executing swap...`)
  
  const swapParams = {
    tokenIn: inputToken.address,
    tokenOut: outputToken.address,
    fee: EXCHANGE_TO_USE.fee,
    recipient: UNLOCKED_ACCOUNT,
    deadline: deadline,
    amountIn: amountIn,
    amountOutMinimum: 0,
    sqrtPriceLimitX96: 0
  }

  const routerInterface = new ethers.Interface([
    "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)"
  ])
  
  const swapData = routerInterface.encodeFunctionData("exactInputSingle", [swapParams])

  const swapTxHash = await directProvider.send("eth_sendTransaction", [{
    from: UNLOCKED_ACCOUNT,
    to: await EXCHANGE_TO_USE.router.getAddress(),
    data: swapData,
    gas: "0x" + (600000).toString(16) // 600k gas limit
  }])

  await directProvider.send("evm_mine", [])
  console.log(`✅ Swap complete! Tx: ${swapTxHash}`)
  
  // Check output balance
  const outputBalance = await outputToken.contract.balanceOf(UNLOCKED_ACCOUNT)
  console.log(`Received: ${hre.ethers.formatUnits(outputBalance, outputToken.decimals)} ${outputToken.symbol}\n`)
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
