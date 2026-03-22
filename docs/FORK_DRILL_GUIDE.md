# 🔧 Mainnet Fork Drill Guide

## Overview

This guide explains how to run end-to-end testing drills on a Hardhat mainnet fork before deploying to production. The drill system allows you to test your arbitrage bot with real contract interactions in a safe, deterministic environment without risking live capital.

## 🎯 What is a Fork Drill?

A **fork drill** is a complete simulation of your production environment that:
- ✅ Uses a deterministic snapshot of Arbitrum mainnet (block 370796996)
- ✅ Unlocks whale accounts with real liquidity
- ✅ Manipulates prices to create arbitrage opportunities
- ✅ Executes real contract calls (approvals, swaps, transfers)
- ✅ Captures full transaction traces for analysis
- ✅ Tests your bot end-to-end without live capital risk

## 🏗️ Architecture

### Key Components

1. **`hardhat.config.js`** - Enhanced fork configuration with logging and mining controls
2. **`scripts/manipulate_v3.js`** - Creates price deltas by executing large swaps on V3 pools
3. **`bot_v3.js`** - Main bot with `isLocal` guard to control simulation vs production mode
4. **`scripts/fork-drill.js`** - Orchestration script that runs the complete drill workflow
5. **`config.json`** - Controls `isLocal` flag (true = simulation, false = real trades)

### The `isLocal` Guard

The `isLocal` flag in `config.json` is your safety switch:

```json
{
  "PROJECT_SETTINGS": {
    "isLocal": true,  // Safe simulation mode
    // "isLocal": false,  // Production mode (real trades)
  }
}
```

- **`isLocal: true`** (default) - Bot runs in simulation mode, logs what it would do
- **`isLocal: false`** - Bot executes real contract calls (approvals, swaps, accounting)

## 🚀 Quick Start

### Method 1: Automated Drill (Recommended)

Run the complete automated drill:

```bash
node scripts/fork-drill.js
```

This will:
1. Start a Hardhat fork node
2. Impersonate and fund whale accounts
3. Manipulate prices to create opportunities
4. Set `isLocal=false` and run the bot
5. Capture full traces
6. Clean up and restore settings

### Method 2: Manual Step-by-Step

For more control, run each step manually:

#### Step 1: Start Hardhat Fork Node
```bash
npx hardhat node
```

Leave this running in a separate terminal.

#### Step 2: Manipulate Prices
In a new terminal:
```bash
npx hardhat run scripts/manipulate_v3.js --network localhost
```

#### Step 3: Update Config
Edit `config.json` and set:
```json
"isLocal": false
```

#### Step 4: Run Bot
```bash
node bot_v3.js
```

Watch for arbitrage opportunities and executions.

#### Step 5: Restore Config
After testing, set back to:
```json
"isLocal": true
```

## 📊 What to Verify During Drills

### 1. Approvals
- ✅ Token approval transactions succeed
- ✅ Approval amounts are correct
- ✅ Gas usage is reasonable

### 2. Swaps
- ✅ Swap transactions execute successfully
- ✅ Slippage tolerance is appropriate
- ✅ Router contracts are correct
- ✅ Fee tiers match expected values

### 3. Profit Accounting
- ✅ Balance calculations are accurate
- ✅ Gas costs are properly deducted
- ✅ Net profit matches expectations
- ✅ Token decimals handled correctly

### 4. Error Handling
- ✅ Failed swaps don't crash the bot
- ✅ Insufficient liquidity is detected
- ✅ Reverted transactions are logged
- ✅ Bot continues after errors

## 🔍 Reading Traces

### Console Output

The bot provides detailed logs during execution:

```
🚀 Attempting V3 Arbitrage...

🔴 PRODUCTION MODE (isLocal=false) - Executing REAL trades!
Trading 1.0 WETH
Route: Uniswap V3 → PancakeSwap V3

Step 1: Approving WETH for Uniswap V3...
✅ Approval confirmed: 0x1234...
Executing swap 1 on Uniswap V3...
✅ Swap 1 confirmed: 0x5678...
   Gas used: 185342

Received 50.234 ARB

Step 2: Approving ARB for PancakeSwap V3...
✅ Approval confirmed: 0x9abc...
Executing swap 2 on PancakeSwap V3...
✅ Swap 2 confirmed: 0xdef0...
   Gas used: 192156

✅ V3 Arbitrage Complete!
```

### Trace Files

Traces are saved to `./fork-drill-traces/` with timestamps.

## ⚙️ Configuration Options

### Hardhat Config

Key settings in `hardhat.config.js`:

```javascript
forking: {
  blockNumber: 370796996,  // Deterministic block
  enabled: true
},
mining: {
  auto: true,              // Auto-mine blocks
  interval: 0              // Mine immediately
},
accounts: {
  accountsBalance: "10000000000000000000000"  // 10k ETH
}
```

### Manipulation Script

Configure in `scripts/manipulate_v3.js`:

```javascript
const UNLOCKED_ACCOUNT = process.env.UNLOCKED_ACCOUNT || '0xYOUR_WHALE_ACCOUNT'
const EXCHANGE_TO_USE = V3_DEXES.PANCAKESWAP
const AMOUNT = config.PROJECT_SETTINGS.AMOUNT_TO_MANIPULATE || "1.0"
```

### Bot Config

Key settings in `config.json`:

```json
{
  "PROJECT_SETTINGS": {
    "isLocal": true,
    "PRICE_DIFFERENCE": 0.2,
    "GAS_LIMIT": 600000,
    "LIQUIDITY_THRESHOLD": 50000
  }
}
```

## 🧪 Testing Scenarios

### Scenario 1: Normal Arbitrage
1. Run manipulation to create 0.5% price difference
2. Let bot detect and execute
3. Verify profitable execution

### Scenario 2: High Gas Environment
1. Increase gas price in config
2. Run arbitrage
3. Verify profitability threshold accounts for gas

### Scenario 3: Low Liquidity
1. Use smaller manipulation amount
2. Run bot
3. Verify bot handles low liquidity correctly

### Scenario 4: Failed Swaps
1. Modify slippage tolerance to cause failures
2. Run bot
3. Verify error handling and recovery

## 🛡️ Safety Checklist

Before running drills:
- [ ] Confirm you're on a fork, not mainnet
- [ ] Check `isLocal` flag is correctly set
- [ ] Verify whale account has sufficient balances
- [ ] Confirm RPC URL points to localhost during manual testing
- [ ] Back up your config.json

Before production deployment:
- [ ] Set `isLocal: true` (safety default)
- [ ] Test all scenarios in fork drills
- [ ] Review all transaction traces
- [ ] Verify gas estimates are accurate
- [ ] Confirm profit thresholds account for gas
- [ ] Test with realistic manipulation amounts

## 📈 Production Deployment Steps

After successful fork drills:

1. **Final Config Review**
   ```json
   {
     "PROJECT_SETTINGS": {
       "isLocal": false,  // Production mode
       "PRICE_DIFFERENCE": 0.5,  // Increase threshold for safety
       "GAS_LIMIT": 700000,  // Add buffer
       "LIQUIDITY_THRESHOLD": 100000  // Higher threshold
     }
   }
   ```

2. **Environment Variables**
   - Ensure `.env` has production RPC URL
   - Verify private key is for production wallet
   - Confirm API keys are valid

3. **Start Bot**
   ```bash
   node bot_v3.js
   ```

4. **Monitor**
   - Watch for opportunities
   - Track gas usage
   - Monitor profitability
   - Check for errors

## 🐛 Troubleshooting

### Fork Node Won't Start
- Check Alchemy API key in `.env`
- Verify block number is valid
- Try without `blockNumber` to use latest

### Manipulation Fails
- Confirm whale account has tokens
- Check pool addresses are correct
- Verify fee tiers match actual pools

### Bot Won't Execute Trades
- Confirm `isLocal: false` in config
- Check account has ETH for gas
- Verify token approvals

### Transactions Revert
- Check slippage tolerance
- Verify sufficient liquidity
- Review gas limits

## 📚 Additional Resources

- **Hardhat Network**: https://hardhat.org/hardhat-network/
- **Uniswap V3 Docs**: https://docs.uniswap.org/contracts/v3/overview
- **Arbitrum Docs**: https://docs.arbitrum.io/

## 🎓 Best Practices

1. **Always test on fork first** - Never deploy untested code to mainnet
2. **Use deterministic blocks** - Ensures reproducible results
3. **Capture full traces** - Essential for debugging production issues
4. **Test edge cases** - Low liquidity, high gas, failed swaps, etc.
5. **Monitor gas usage** - Ensure profitability after gas costs
6. **Start conservative** - Use higher thresholds initially
7. **Iterate based on data** - Adjust settings based on drill results

## 📞 Support

For issues or questions:
1. Review console logs for error details
2. Check trace files in `./fork-drill-traces/`
3. Verify configuration settings
4. Test individual components separately

---

**Happy testing! May your drills be thorough and your arbitrage profitable! 🚀**
