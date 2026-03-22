/**
 * Multi-Network Deployment Script
 * 
 * This script helps deploy the Arbitrage contract to multiple networks
 * 
 * Usage:
 *   npx hardhat run scripts/deploy-multi-network.js --network arbitrum
 *   npx hardhat run scripts/deploy-multi-network.js --network polygon
 *   npx hardhat run scripts/deploy-multi-network.js --network ethereum
 */

const hre = require("hardhat")
const fs = require("fs")
const path = require("path")

// Network configurations
const NETWORK_INFO = {
  arbitrum: {
    name: "Arbitrum One",
    chainId: 42161,
    explorer: "https://arbiscan.io",
    configFile: "config.json",
    balancerVault: "0xBA12222222228d8Ba445958a75a0704d566BF2C8"
  },
  polygon: {
    name: "Polygon",
    chainId: 137,
    explorer: "https://polygonscan.com",
    configFile: "config.polygon.json",
    balancerVault: "0xBA12222222228d8Ba445958a75a0704d566BF2C8"
  },
  ethereum: {
    name: "Ethereum Mainnet",
    chainId: 1,
    explorer: "https://etherscan.io",
    configFile: "config.ethereum.json",
    balancerVault: "0xBA12222222228d8Ba445958a75a0704d566BF2C8"
  }
}

async function main() {
  const network = hre.network.name
  const networkInfo = NETWORK_INFO[network]

  if (!networkInfo) {
    console.error(`❌ Unknown network: ${network}`)
    console.log(`Available networks: ${Object.keys(NETWORK_INFO).join(", ")}`)
    process.exit(1)
  }

  console.log(`\n${'='.repeat(80)}`)
  console.log(`🚀 Deploying Arbitrage Contract to ${networkInfo.name}`)
  console.log('='.repeat(80))
  
  const [deployer] = await hre.ethers.getSigners()
  const balance = await hre.ethers.provider.getBalance(deployer.address)

  console.log(`\n📋 Deployment Details:`)
  console.log(`   Network: ${networkInfo.name} (Chain ID: ${networkInfo.chainId})`)
  console.log(`   Deployer: ${deployer.address}`)
  console.log(`   Balance: ${hre.ethers.formatEther(balance)} ETH`)
  console.log(`   Balancer Vault: ${networkInfo.balancerVault}`)

  // Check balance (lower for Arbitrum - actual cost is ~0.001-0.002 ETH)
  const estimatedGas = hre.ethers.parseEther("0.003") // Estimate ~0.003 ETH for deployment
  if (balance < estimatedGas) {
    console.error(`\n❌ Insufficient balance for deployment`)
    console.error(`   Required: ~${hre.ethers.formatEther(estimatedGas)} ETH`)
    console.error(`   Available: ${hre.ethers.formatEther(balance)} ETH`)
    process.exit(1)
  }

  // Verify Balancer Vault exists
  console.log(`\n🔍 Verifying Balancer Vault...`)
  const vaultCode = await hre.ethers.provider.getCode(networkInfo.balancerVault)
  if (vaultCode === "0x") {
    console.error(`\n❌ Balancer Vault not found at ${networkInfo.balancerVault}`)
    console.error(`   Flash loans may not work on this network!`)
    process.exit(1)
  }
  console.log(`✅ Balancer Vault verified`)

  // Deploy contract
  console.log(`\n📦 Deploying contract...`)
  const Arbitrage = await hre.ethers.getContractFactory("Arbitrage")
  const arbitrage = await Arbitrage.deploy()
  
  await arbitrage.waitForDeployment()
  const contractAddress = await arbitrage.getAddress()

  console.log(`\n${'='.repeat(80)}`)
  console.log(`✅ CONTRACT DEPLOYED SUCCESSFULLY!`)
  console.log('='.repeat(80))
  console.log(`\n📍 Contract Address: ${contractAddress}`)
  console.log(`🔗 Explorer: ${networkInfo.explorer}/address/${contractAddress}`)
  console.log(`👤 Owner: ${deployer.address}`)

  // Save deployment info
  const deploymentsFile = path.join(__dirname, "..", "deployments.json")
  let deployments = {}
  
  if (fs.existsSync(deploymentsFile)) {
    deployments = JSON.parse(fs.readFileSync(deploymentsFile, "utf8"))
  }

  deployments[network] = {
    address: contractAddress,
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
    chainId: networkInfo.chainId,
    txHash: arbitrage.deploymentTransaction().hash
  }

  fs.writeFileSync(deploymentsFile, JSON.stringify(deployments, null, 2))
  console.log(`\n💾 Deployment saved to deployments.json`)

  // Update config file
  const configPath = path.join(__dirname, "..", networkInfo.configFile)
  if (fs.existsSync(configPath)) {
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"))
    config.PROJECT_SETTINGS.ARBITRAGE_ADDRESS = contractAddress
    config.PROJECT_SETTINGS.isDeployed = true
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2))
    console.log(`✅ Updated ${networkInfo.configFile} with contract address`)
  } else {
    console.log(`⚠️  Config file ${networkInfo.configFile} not found - update manually`)
  }

  // Instructions
  console.log(`\n${'='.repeat(80)}`)
  console.log(`📝 NEXT STEPS:`)
  console.log('='.repeat(80))
  console.log(`\n1. Verify contract on ${networkInfo.explorer}:`)
  console.log(`   npx hardhat verify --network ${network} ${contractAddress}`)
  console.log(`\n2. Update your config file (${networkInfo.configFile}):`)
  console.log(`   - Set ARBITRAGE_ADDRESS to: ${contractAddress}`)
  console.log(`   - Set isDeployed to: true`)
  console.log(`\n3. Test with shadow mode first:`)
  console.log(`   - Keep shadowMode: true`)
  console.log(`   - Monitor for 24-48 hours`)
  console.log(`\n4. When ready, enable production mode:`)
  console.log(`   - Set shadowMode: false`)
  console.log(`   - Ensure sufficient gas balance`)
  console.log(`\n${'='.repeat(80)}`)
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
