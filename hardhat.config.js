require("dotenv").config()
require("@nomicfoundation/hardhat-toolbox")

const privateKey = process.env.PRIVATE_KEY || ""

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.18",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200
      }
    }
  },
  networks: {
    hardhat: {
      forking: {
        url: `https://arb-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`,
        blockNumber: 370796996, // Update to a recent Arbitrum block for WETH/LINK testing (check arbiscan.io)
        enabled: true
      },
      chainId: 31337,
      mining: {
        auto: true,
        interval: 0 // Mine immediately when transactions are submitted
      },
      accounts: {
        accountsBalance: "10000000000000000000000" // 10000 ETH per account
      },
      loggingEnabled: true,
      allowUnlimitedContractSize: true
    },
    localhost: {
      url: "http://127.0.0.1:8545",
      timeout: 120000,
      accounts: privateKey ? [privateKey] : []
    },
    // Production Networks - Uncomment to deploy
    arbitrum: {
      url: process.env.ALCHEMY_API_KEY 
        ? `https://arb-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`
        : "https://arb1.arbitrum.io/rpc",
      chainId: 42161,
      accounts: privateKey ? [privateKey] : [],
      gasPrice: "auto"
    },
    polygon: {
      url: process.env.ALCHEMY_API_KEY
        ? `https://polygon-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`
        : "https://polygon-rpc.com",
      chainId: 137,
      accounts: privateKey ? [privateKey] : [],
      gasPrice: "auto"
    },
    ethereum: {
      url: process.env.ALCHEMY_API_KEY
        ? `https://eth-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`
        : "https://eth.llamarpc.com",
      chainId: 1,
      accounts: privateKey ? [privateKey] : [],
      gasPrice: "auto"
    }
  },
  mocha: {
    timeout: 120000
  }
};
