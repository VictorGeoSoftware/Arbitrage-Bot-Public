const hre = require("hardhat")
const ethers = require('ethers')
const config = require('../config.json')

// WETH ABI with deposit function
const WETH_ABI = [
  "function deposit() external payable",
  "function balanceOf(address owner) external view returns (uint256)",
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function symbol() external view returns (string)",
  "function decimals() external view returns (uint8)"
]

// ERC20 ABI for token operations
const ERC20_ABI = [
  "function balanceOf(address owner) external view returns (uint256)",
  "function decimals() external view returns (uint8)",
  "function symbol() external view returns (string)"
]

// Router ABI for swapping WETH to USDC
const ROUTER_ABI = [
  "function swapExactTokensForTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)",
  "function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)"
]

// Account to fund
const UNLOCKED_ACCOUNT = process.env.UNLOCKED_ACCOUNT || '0xYOUR_WHALE_ACCOUNT'

async function main() {
  if (UNLOCKED_ACCOUNT === '0xYOUR_WHALE_ACCOUNT') {
    throw new Error('Set UNLOCKED_ACCOUNT in your environment before running this script')
  }

  console.log(`\n💰 Funding Account: ${UNLOCKED_ACCOUNT}`)
  console.log(`📊 Strategy: Convert ETH → WETH → USDC using DEX swaps\n`)
  
  const provider = hre.ethers.provider
  
  // Show initial balances
  console.log(`📊 Initial Balances:`)
  const ethBalance = await provider.getBalance(UNLOCKED_ACCOUNT)
  console.log(`   ETH: ${ethers.formatEther(ethBalance)} ETH`)
  await showTokenBalance('WETH', config.COMMON_TOKENS.WETH)
  await showTokenBalance('USDC', config.COMMON_TOKENS.USDC)
  
  // Impersonate the account
  await hre.network.provider.request({
    method: "hardhat_impersonateAccount",
    params: [UNLOCKED_ACCOUNT],
  })
  
  const signer = await hre.ethers.getSigner(UNLOCKED_ACCOUNT)
  
  // Step 1: Convert ETH to WETH
  console.log(`\n🔄 Step 1: Converting ETH to WETH...`)
  await convertETHtoWETH(signer, '50000') // Convert 50K ETH to WETH
  
  // Step 2: Swap WETH to USDC
  console.log(`\n🔄 Step 2: Swapping WETH to USDC...`)
  await swapWETHtoUSDC(signer, '10000') // Swap 10K WETH to USDC
  
  // Show final balances
  console.log(`\n✅ Final Balances:`)
  const finalEthBalance = await provider.getBalance(UNLOCKED_ACCOUNT)
  console.log(`   ETH: ${ethers.formatEther(finalEthBalance)} ETH`)
  await showTokenBalance('WETH', config.COMMON_TOKENS.WETH)
  await showTokenBalance('USDC', config.COMMON_TOKENS.USDC)
  
  // Stop impersonating
  await hre.network.provider.request({
    method: "hardhat_stopImpersonatingAccount",
    params: [UNLOCKED_ACCOUNT],
  })
  
  console.log(`\n🎉 Account funding complete! Your manipulation scripts should now work without insufficient funds errors.`)
  console.log(`\n💡 You now have plenty of WETH and USDC for testing swaps of 10,000+ tokens.`)
}

async function showTokenBalance(symbol, tokenAddress) {
  const provider = hre.ethers.provider
  const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, provider)
  
  try {
    const [balance, decimals] = await Promise.all([
      tokenContract.balanceOf(UNLOCKED_ACCOUNT),
      tokenContract.decimals()
    ])
    
    const formattedBalance = ethers.formatUnits(balance, decimals)
    console.log(`   ${symbol}: ${parseFloat(formattedBalance).toFixed(6)}`)
  } catch (error) {
    console.log(`   ${symbol}: Error - ${error.message}`)
  }
}

async function convertETHtoWETH(signer, ethAmount) {
  try {
    // Create WETH contract
    const wethContract = new ethers.Contract(config.COMMON_TOKENS.WETH, WETH_ABI, signer)
    
    const amountToDeposit = ethers.parseEther(ethAmount)
    
    console.log(`   💫 Depositing ${ethAmount} ETH to get WETH...`)
    
    // Call deposit function on WETH contract
    const tx = await wethContract.deposit({ value: amountToDeposit })
    await tx.wait()
    
    console.log(`   ✅ Successfully converted ${ethAmount} ETH to WETH!`)
    console.log(`   📝 Transaction: ${tx.hash}`)
    
  } catch (error) {
    console.log(`   ❌ Error converting ETH to WETH: ${error.message}`)
    throw error
  }
}

async function swapWETHtoUSDC(signer, wethAmount) {
  try {
    // Use SushiSwap router for the swap
    const routerContract = new ethers.Contract(config.SUSHISWAP.ROUTER, ROUTER_ABI, signer)
    const wethContract = new ethers.Contract(config.COMMON_TOKENS.WETH, WETH_ABI, signer)
    
    const amountIn = ethers.parseEther(wethAmount)
    const deadline = Math.floor(Date.now() / 1000) + (60 * 10) // 10 minutes
    
    // Path: WETH -> USDC
    const path = [config.COMMON_TOKENS.WETH, config.COMMON_TOKENS.USDC]
    
    console.log(`   💫 Swapping ${wethAmount} WETH for USDC...`)
    
    // Get expected output amount
    try {
      const amounts = await routerContract.getAmountsOut(amountIn, path)
      const expectedUSDC = ethers.formatUnits(amounts[1], 6) // USDC has 6 decimals
      console.log(`   📊 Expected to receive: ${parseFloat(expectedUSDC).toFixed(2)} USDC`)
    } catch (error) {
      console.log(`   ⚠️  Could not get quote, proceeding with swap anyway...`)
    }
    
    // Approve WETH spend
    console.log(`   🔐 Approving WETH spend...`)
    const approveTx = await wethContract.approve(routerContract.target, amountIn)
    await approveTx.wait()
    
    // Execute swap
    const swapTx = await routerContract.swapExactTokensForTokens(
      amountIn,
      0, // Accept any amount of USDC
      path,
      UNLOCKED_ACCOUNT,
      deadline
    )
    await swapTx.wait()
    
    console.log(`   ✅ Successfully swapped WETH for USDC!`)
    console.log(`   📝 Transaction: ${swapTx.hash}`)
    
  } catch (error) {
    console.log(`   ❌ Error swapping WETH to USDC: ${error.message}`)
    console.log(`   💡 This might be due to insufficient liquidity in the WETH/USDC pool`)
    console.log(`   💡 Your WETH balance is still available for ARB/WETH trading pairs`)
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
