# Trading Bot V3 - Arbitrage Bot for V3 DEXs

⚠️ **IMPORTANT:** V2 DEX support has been removed from this project. Use `bot_v3.js` for V3 arbitrage.

## 🆕 Latest Feature: Dynamic Flash Loan Monitoring

This bot now features **dynamic flash loan monitoring** that automatically adjusts loan amounts based on:
- Real-time Balancer Vault liquidity
- Price difference magnitude (30-50% more profit on larger opportunities!)
- Configurable safety caps

**Quick Start:** See [docs/QUICK_START_DYNAMIC_FLASH_LOANS.md](docs/QUICK_START_DYNAMIC_FLASH_LOANS.md)

## 📚 Documentation

All documentation has been organized in the **[docs/](docs/)** directory:
- 📖 [Documentation Index](docs/README.md) - Browse all guides
- 🚀 [Quick Start Guide](docs/QUICK_START.md) - Get started
- 💰 [Dynamic Flash Loans](docs/FLASH_LOAN_DYNAMIC_MONITORING.md) - NEW system docs
- 🎭 [Shadow Mode Guide](docs/SHADOW_MODE_GUIDE.md) - Safe testing
- 🚢 [Deployment Guides](docs/DEPLOYMENT_CHECKLIST_PRODUCTION.md) - Go live

## Technology Stack & Tools

- Solidity (Writing Smart Contract)
- Javascript (React & Testing)
- [Hardhat](https://hardhat.org/) (Development Framework)
- [Ethers.js](https://docs.ethers.io/v5/) (Blockchain Interaction)
- [Alchemy](https://www.alchemy.com/) (Blockchain Connection)
- [Balancer](https://balancer.fi/) (Flash Loan Provider)
- [Uniswap V3](https://uniswap.org/) (V3 DEX on Arbitrum)
- [PancakeSwap V3](https://pancakeswap.finance/) (V3 DEX on Arbitrum)
- [Ramses V3](https://ramses.exchange/) (V3 DEX on Arbitrum)

## Requirements For Initial Setup
- Install [NodeJS](https://nodejs.org/en/). We recommend using the latest LTS (Long-Term-Support) version, and preferably installing NodeJS via [NVM](https://github.com/nvm-sh/nvm#intro).
- Create an [Alchemy](https://www.alchemy.com/) account, you'll need to create an app for the Arbitrum chain, on the mainnet network

## Setting Up
### 1. Clone/Download the Repository

### 2. Install Dependencies:
`npm install`

### 3. Compile Contracts:
`npx hardhat compile`

This generates required artifacts in the `artifacts/` directory. The bot requires these ABIs to interact with DEX pools.

### 4. Create and Setup .env
Before running any scripts, you'll want to create a .env file with the following values (see .env.example):

- **ALCHEMY_API_KEY=""**
- **PRIVATE_KEY=""** (Private key of the account to recieve profit/execute arbitrage contract)

### 5. Start Hardhat Node:
In your terminal run:
`npx hardhat node`

Once you've started the hardhat node, copy the private key of the first account as you'll need to paste it in your .env file in the next step.

*As a reminder, do **NOT** use or fund the accounts/keys provided by the hardhat node in a real production setting, they are to be only used in your local testing!*

### 6. Add Private Key to .env
Copy the private key of the first account provided from the hardhat node, and paste in the value for the **PRIVATE_KEY** variable in your .env file

### 7. Deploy Smart Contract
In a separate terminal run:
`npx hardhat ignition deploy ignition/modules/Arbitrage.js --network localhost`

Sometimes the deployed address may be different when testing, and therefore you'll need to update the **ARBITRAGE_ADDRESS** inside of the *config.json* 

### 8. Start the Bot
`node bot_v3.js`

**Note:** The old V2 files have been deleted. Only V3 files remain.

## About config.json
### PROJECT_SETTINGS
Inside the *config.json* file, under the **PROJECT_SETTINGS** object, there are 2 keys that hold a boolean value:
- **isLocal**
- **isDeployed**

Both options depend on how you wish to test the bot. By default both values are set to true. If you set isLocal to false, and then run the bot this will allow the bot to monitor swap events on the actual Arbitrum mainnet, instead of locally. 

isDeployed's value can be set on whether you wish for the abritrage contract to be called if a potential trade is found. By default isDeployed is
set to true for local testing. Ideally this is helpful if you want to monitor swaps on mainnet and you don't have a contract deployed. 
This will allow you to still experiment with finding potential abitrage opportunites. 

Some other variables under **PROJECT_SETTINGS** are:
- **ARBITRAGE_ADDRESS** (Address of the Arbitrage contract)
- **PRICE_UNITS** (How many decimals to display when logging price)
- **PRICE_DIFFERENCE** (Minimum price difference required for continuing execution, if lower, just continue monitoring for new swaps)
- **GAS_LIMIT** (Gas limit estimate for estimating gas fee. Not actually used in submitting a transaction)
- **GAS_PRICE** (Hardcoded gas price for estimating gas fee. Not actually used in submitting a transaction)

### TOKENS
If you are looking to test different ERC20 tokens and pools, you'll want to update the TOKENS object, specifically:
- **ARB_FOR** (Address of the token you are arbitraging for)
- **ARB_AGAINST** (Address of the token you are arbitraging against)

### V3 DEX CONFIGURATION
For V3 exchanges, you'll interact with:
- **FACTORY_V3** (UniswapV3Factory-compatible Contract for finding token pools)
- **ROUTER_V3** (SwapRouter Contract for performing swaps)
- **QUOTER_V3** (Quoter Contract for price quotes)
- **FEE** (Pool fee tier - typically 500, 3000, or 10000 basis points)

V3 exchanges use concentrated liquidity and variable fee tiers. See [Uniswap V3 documentation](https://docs.uniswap.org/protocol/concepts/V3-overview/concentrated-liquidity) for more details. 

## Testing Bot on Mainnet
For monitoring prices and detecting potential arbitrage opportunities, you do not need to deploy the contract. 

### 1. Edit config.json
Inside the *config.json* file, set **isDeployed** to **false** and **isLocal** to **false**.

### 2. Create and Setup .env
See step #4 in **Setting Up**

### 3. Run the bot
`node bot_v3.js`

Keep in mind you'll need to wait for an actual swap event to be triggered before it checks the price.

## Anatomy of bot_v3.js
The V3 bot is composed of several key functions:
- *main()* - Initializes V3 DEX connections and sets up event listeners
- *eventHandler()* - Debounces swap events and triggers arbitrage checks
- *processArbitrage()* - Main arbitrage flow orchestrator
- *checkV3Prices()* - Fetches current prices from all V3 pools
- *determineV3Profitability()* - Evaluates if arbitrage is profitable
- *executeV3Trade()* - Executes flash loan arbitrage via smart contract

The bot monitors swap events from Uniswap V3, PancakeSwap V3, and Ramses V3 simultaneously.

### Shadow Mode
The bot supports **shadow mode** (set `shadowMode: true` in config.json) which validates trades without executing them. This is useful for:
- Testing strategies safely
- Logging potential opportunities
- Estimating profitability without risk

All shadow trades are logged to the `shadow-trades/` directory.

## V2 to V3 Migration
**All V2 DEX implementations have been removed.** The following files have been deleted:
- ~~`bot.js`~~ → Use `bot_v3.js`
- ~~`monitor.js`~~ → Use `monitor_v3.js`
- ~~`helpers/v2Helper.js`~~ → Use `helpers/v3Helper.js`
- ~~`scripts/manipulate.js`~~ → No V3 equivalent (V3 uses concentrated liquidity)
- ~~`run_arbitrage.sh`~~ → Use `run_arbitrage_v3.sh`

For *bot.js*, you'd want to take a look at the function near line 132 called *determineProfitability()*. Inside this function you can set your conditions and do your calculations to determine whether you may have a potential profitable trade on your hands. The idea is that the function is to return an object with 2 keys:

- `isProfitable` (Boolean)
- `amount` (BigInt)

`isProfitable` should be set to **true** if a profitable trade is possible, and **false** if not.

Note if you are doing an arbitrage for a different ERC20 token than the one in the provided example (WETH), then you may also need to adjust profitability reporting in the *executeTrade()* function.

### Additional Information
The *bot_v3.js* script uses helper functions for V3 pool operations, price calculations, and liquidity checks. These functions can be found in the *v3Helper.js* file inside of the helpers folder.

The helper folder also has *server.js* which is responsible for spinning up a local server, and *initialization.js* which is responsible for setting up the blockchain connection, configuring Uniswap/SushiSwap contracts, etc. 

As you customize parts of the script it's best to refer to [Uniswap documentation](https://uniswap.org/docs/v2/) for a more detail rundown on the protocol and interacting with the V2 exchange.

## Using other EVM chains
If you are looking to test on an EVM compatible chain, you can follow these steps:

### 1. Update config.json TOKENS fields

- **ARB_FOR=""** 
- **ARB_AGAINST=""**

Token addresses will be different on different chains, you'll want to reference blockchain explorers such as [Arbiscan](https://arbiscan.io/) for Arbitrum for token addresses you want to test.

### 2. Update config.json exchange addresses

- **FACTORY=""** 
- **ROUTER=""**

You'll want to update the factory and router addresses inside of the *config.json* file with the V2 exchanges you want to use. Based on the exchange you want to use, refer to the documentation for it's address.

### 3. Change RPC URL

Inside of *initialization.js*, you'll want to update the websocket RPC URL. Example of Arbitrum:
```
provider = new ethers.WebSocketProvider(`wss://arb-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`)
```

Inside of *hardhat.config.js*, you'll want to update the forking URL. Example of Arbitrum:
```
url: `https://arb-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`,
```

### 4. Changing Arbitrage.sol
You may also need to change the flashloan provider used in the contract to one that is available on your chain of choice. Currently Balancer seems to support the following chains:
- Ethereum Mainnet
- Arbitrum
- Optimism
- Polygon
- Gnosis
- Avalanche
- Goerli (Testnet)
- Sepolia (Testnet)

Be sure to check their documentation for latest updates regarding their contracts and deployment addresses:
- [Balancer Documentation](https://docs.balancer.fi/)
- [Balancer Flash Loans](https://docs.balancer.fi/guides/arbitrageurs/flash-loans.html) 

### Additional Notes

- The project now exclusively supports V3 DEXes. All V2-related files have been removed.