const hre = require("hardhat")
const config = require('../config.json')

/**
 * Deploy Multi-Router Arbitrage Contract
 * 
 * Supports:
 * - Uniswap V3 and forks (PancakeSwap V3, Camelot/Algebra)
 * - Uniswap V2 and forks (SushiSwap V2)
 * - Trader Joe Liquidity Book (V2.1)
 * 
 * Uses Balancer flash loans for capital-free arbitrage
 */
async function main() {
  console.log('\n🚀 Deploying Multi-Router Arbitrage Contract...\n')

  const [deployer] = await hre.ethers.getSigners()
  
  console.log(`📍 Deploying from account: ${deployer.address}`)
  console.log(`💰 Account balance: ${hre.ethers.formatEther(await hre.ethers.provider.getBalance(deployer.address))} ETH\n`)

  // Deploy Arbitrage contract
  console.log('📦 Deploying Arbitrage contract...')
  const Arbitrage = await hre.ethers.getContractFactory("Arbitrage")
  const arbitrage = await Arbitrage.deploy()
  
  await arbitrage.waitForDeployment()
  const arbitrageAddress = await arbitrage.getAddress()

  console.log(`\n✅ Arbitrage Contract Deployed!`)
  console.log(`📍 Address: ${arbitrageAddress}`)
  console.log(`👤 Owner: ${await arbitrage.owner()}\n`)

  // Verify contract details
  console.log('🔍 Contract Details:')
  console.log(`   Balancer Vault: 0xBA12222222228d8Ba445958a75a0704d566BF2C8`)
  console.log(`   Owner: ${await arbitrage.owner()}`)
  console.log(`   Supported Router Types:`)
  console.log(`     - UNISWAP_V3 (0): Uniswap V3, PancakeSwap V3, Camelot`)
  console.log(`     - UNISWAP_V2 (1): SushiSwap V2, Fraxswap`)
  console.log(`     - LIQUIDITY_BOOK (2): Trader Joe V2.1`)
  console.log(`     - UNISWAP_V4 (3): Future`)
  console.log(`     - CURVE (4): Future`)
  console.log(`     - BALANCER (5): Future\n`)

  // Update config instructions
  console.log('📝 Next Steps:')
  console.log(`1. Update config.json:`)
  console.log(`   "ARBITRAGE_ADDRESS": "${arbitrageAddress}"`)
  console.log(`   "isDeployed": true`)
  console.log(`\n2. Test with shadow mode first (SHADOW_MODE=true)`)
  console.log(`3. When ready, switch to production mode\n`)

  // Save deployment info
  const deploymentInfo = {
    network: hre.network.name,
    contractAddress: arbitrageAddress,
    deployer: deployer.address,
    timestamp: new Date().toISOString(),
    blockNumber: await hre.ethers.provider.getBlockNumber(),
    version: 'multi-router',
    supportedRouters: ['UNISWAP_V3', 'UNISWAP_V2', 'LIQUIDITY_BOOK']
  }

  const fs = require('fs')
  const path = require('path')
  const deploymentPath = path.join(__dirname, '..', 'deployments.json')
  
  let deployments = {}
  if (fs.existsSync(deploymentPath)) {
    deployments = JSON.parse(fs.readFileSync(deploymentPath, 'utf8'))
  }
  
  deployments[`arbitrage-multi-router-${hre.network.name}`] = deploymentInfo
  fs.writeFileSync(deploymentPath, JSON.stringify(deployments, null, 2))
  
  console.log(`💾 Deployment info saved to deployments.json\n`)
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
