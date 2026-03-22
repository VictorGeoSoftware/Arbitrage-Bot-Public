const hre = require("hardhat")
const ethers = require('ethers')
const config = require('../config.json')

// Standard ERC20 ABI for balance checking
const ERC20_ABI = [
  "function balanceOf(address owner) external view returns (uint256)",
  "function decimals() external view returns (uint8)",
  "function symbol() external view returns (string)",
  "function name() external view returns (string)"
]

// Account to check balances for
const UNLOCKED_ACCOUNT = process.env.UNLOCKED_ACCOUNT || '0xYOUR_WHALE_ACCOUNT'

async function main() {
  if (UNLOCKED_ACCOUNT === '0xYOUR_WHALE_ACCOUNT') {
    throw new Error('Set UNLOCKED_ACCOUNT in your environment before running this script')
  }

  console.log(`\n🔍 Checking token balances for account: ${UNLOCKED_ACCOUNT}\n`)
  
  // Get provider
  const provider = hre.ethers.provider
  
  // Check ETH balance first
  const ethBalance = await provider.getBalance(UNLOCKED_ACCOUNT)
  console.log(`💰 ETH Balance: ${ethers.formatEther(ethBalance)} ETH`)
  
  // Define tokens to check
  const tokensToCheck = {
    'ARB': config.COMMON_TOKENS.ARB,
    'WETH': config.COMMON_TOKENS.WETH,
    'USDC': config.COMMON_TOKENS.USDC,
    'USDT': config.COMMON_TOKENS.USDT,
    'GMX': config.COMMON_TOKENS.GMX,
    'GNS': config.COMMON_TOKENS.GNS,
    'MAGIC': config.COMMON_TOKENS.MAGIC,
    'RDNT': config.COMMON_TOKENS.RDNT,
    'SYN': config.COMMON_TOKENS.SYN
  }
  
  console.log(`\n📊 Token Balances:\n`)
  
  const balanceResults = []
  
  for (const [symbol, address] of Object.entries(tokensToCheck)) {
    try {
      // Create token contract
      const tokenContract = new ethers.Contract(address, ERC20_ABI, provider)
      
      // Get token info
      const [balance, decimals, name] = await Promise.all([
        tokenContract.balanceOf(UNLOCKED_ACCOUNT),
        tokenContract.decimals(),
        tokenContract.name()
      ])
      
      // Format balance
      const formattedBalance = ethers.formatUnits(balance, decimals)
      const hasBalance = parseFloat(formattedBalance) > 0
      
      balanceResults.push({
        Symbol: symbol,
        Name: name,
        Balance: parseFloat(formattedBalance).toFixed(6),
        'Has Tokens': hasBalance ? '✅' : '❌',
        'Contract': address
      })
      
      // Log individual results
      const status = hasBalance ? '✅' : '❌'
      console.log(`${status} ${symbol}: ${parseFloat(formattedBalance).toFixed(6)} ${symbol}`)
      
    } catch (error) {
      console.log(`❌ ${symbol}: Error checking balance - ${error.message}`)
      balanceResults.push({
        Symbol: symbol,
        Name: 'Error',
        Balance: '0',
        'Has Tokens': '❌',
        'Contract': address
      })
    }
  }
  
  console.log(`\n📋 Summary Table:\n`)
  console.table(balanceResults)
  
  // Check which tokens have sufficient balance for testing (>= 10,000 tokens)
  console.log(`\n💡 Analysis for Testing (requiring 10,000+ tokens):\n`)
  
  const sufficientTokens = balanceResults.filter(token => 
    parseFloat(token.Balance) >= 10000 && token['Has Tokens'] === '✅'
  )
  
  const insufficientTokens = balanceResults.filter(token => 
    parseFloat(token.Balance) < 10000 && token['Has Tokens'] === '✅'
  )
  
  const noTokens = balanceResults.filter(token => token['Has Tokens'] === '❌')
  
  if (sufficientTokens.length > 0) {
    console.log(`✅ Tokens with sufficient balance for testing:`)
    sufficientTokens.forEach(token => {
      console.log(`   • ${token.Symbol}: ${token.Balance}`)
    })
  }
  
  if (insufficientTokens.length > 0) {
    console.log(`\n⚠️  Tokens with low balances:`)
    insufficientTokens.forEach(token => {
      console.log(`   • ${token.Symbol}: ${token.Balance} (need ${(10000 - parseFloat(token.Balance)).toFixed(2)} more)`)
    })
  }
  
  if (noTokens.length > 0) {
    console.log(`\n❌ Tokens with zero balance:`)
    noTokens.forEach(token => {
      console.log(`   • ${token.Symbol}: Need to fund with 10,000+ tokens`)
    })
  }
  
  // Recommendations
  console.log(`\n🎯 Recommendations:\n`)
  
  if (sufficientTokens.length === 0) {
    console.log(`❌ No tokens have sufficient balance for testing!`)
    console.log(`   → You need to fund this account with tokens for your manipulation scripts`)
    console.log(`   → Current scripts try to swap 10,000 tokens but account has insufficient funds`)
  } else {
    console.log(`✅ You can test with these tokens: ${sufficientTokens.map(t => t.Symbol).join(', ')}`)
  }
  
  if (insufficientTokens.length > 0 || noTokens.length > 0) {
    console.log(`\n💰 Consider creating a funding script to add more tokens to this account`)
    console.log(`   → This will allow testing with all trading pairs`)
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
