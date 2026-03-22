# Flash Loan Arbitrage Deployment Guide

## 🎯 Overview

Your bot has been upgraded from **direct trading** to **flash loan arbitrage**, eliminating the need for upfront capital!

### What Changed:
- ✅ **Arbitrage.sol** - Updated to support different fee tiers per DEX
- ✅ **FlashLoanExecutor.js** - New helper class for flash loan execution
- ✅ **bot_v3.js** - Now uses flash loans instead of direct swaps
- ✅ **Shadow mode** - Validates flash loan trades without execution

---

## 📋 Deployment Steps

### Step 1: Deploy the Updated Arbitrage Contract

#### Option A: Deploy to Local Fork (For Testing)

```bash
# Terminal 1: Start Hardhat node with fork
npx hardhat node

# Terminal 2: Deploy contract
npx hardhat run scripts/deploy-arbitrage-v3.js --network localhost
```

#### Option B: Deploy to Arbitrum Mainnet (For Production)

```bash
# Make sure you have ETH for gas in your deployer wallet
npx hardhat run scripts/deploy-arbitrage-v3.js --network arbitrum
```

### Step 2: Update config.json

After deployment, update your config with the new contract address:

```json
{
  "PROJECT_SETTINGS": {
    "isDeployed": true,
    "ARBITRAGE_ADDRESS": "0x<YOUR_NEW_CONTRACT_ADDRESS>",
    "shadowMode": true,  // Keep true for testing
    ...
  }
}
```

### Step 3: Test in Shadow Mode

```bash
# Run bot in shadow mode (validates without executing)
node bot_v3.js
```

**What to expect in shadow mode:**
- ✅ Detects arbitrage opportunities
- ✅ Validates flash loan execution with `callStatic`
- ✅ Logs all validated trades to `shadow-trades/`
- ❌ No real trades executed
- ❌ No capital required

### Step 4: Analyze Shadow Trade Logs

```bash
# View today's shadow trades
cat shadow-trades/daily-$(date +%Y-%m-%d).jsonl | jq '.'

# Count validated vs failed
cat shadow-trades/daily-*.jsonl | jq -s '[.[] | select(.validated == true)] | length'
```

### Step 5: Go Live (After 7-Day Testing)

When ready to execute real trades:

1. **Update config.json:**
   ```json
   {
     "PROJECT_SETTINGS": {
       "shadowMode": false,  // Enable real execution
       ...
     }
   }
   ```

2. **Ensure you have ETH for gas:**
   - Check your wallet has at least 0.1 ETH for gas

3. **Start the bot:**
   ```bash
   node bot_v3.js
   ```

---

## 🔥 How Flash Loans Work

### Traditional Strategy (Old - Requires Capital)
```
You have 1000 WETH → Buy on DEX1 → Sell on DEX2 → Profit
```

### Flash Loan Strategy (New - No Capital Needed!)
```
1. Borrow 10,000 WETH from Balancer (flash loan)
2. Buy ARB on Ramses (fee: 0.05%)
3. Sell ARB on Uniswap (fee: 0.3%)
4. Repay 10,000 WETH to Balancer
5. Keep the profit (if any)
```

**All happens in one atomic transaction** - if unprofitable, the entire transaction reverts!

---

## 🔍 Key Files Created/Updated

### New Files:
- `helpers/FlashLoanExecutor.js` - Flash loan execution logic
- `scripts/deploy-arbitrage-v3.js` - Deployment script
- `FLASH_LOAN_DEPLOYMENT_GUIDE.md` - This guide

### Updated Files:
- `contracts/Arbitrage.sol` - Dual fee tier support
- `bot_v3.js` - Flash loan integration
- `helpers/shadowTradeLogger.js` - Flash loan logging

---

## ⚠️ Important Notes

### Gas Costs
- Flash loan trades use more gas (~500k-800k gas)
- Ensure opportunities are profitable after gas costs
- Monitor gas prices on Arbitrum

### Flash Loan Fees
- Balancer charges **0% flash loan fee** (free!)
- Only pay for DEX swap fees

### Risk Management
- Always test in shadow mode first
- Start with small flash loan amounts
- Monitor for failed transactions

### Troubleshooting

**Error: "Contract not initialized"**
- Solution: Set `isDeployed: true` and add `ARBITRAGE_ADDRESS` in config.json

**Error: "Flash loan failed"**
- Check if the opportunity is still profitable
- Verify DEX pool liquidity is sufficient
- Ensure contract is funded with gas (ETH)

**Error: "STF (SafeTransferFrom failed)"**
- In shadow mode: This shouldn't happen anymore
- In production: Check Balancer vault has liquidity

---

## 📊 Expected Shadow Mode Output

```
🔄 [STEP 1] Uniswap V3 swap event detected
🎯 Potential V3 Arbitrage Direction:
Buy --> Ramses Exchange V3 (0.00009955 WETH/ARB)
Sell --> Uniswap V3 (0.00009969 WETH/ARB)
📈 Price difference: 0.1461%

👥 Shadow Mode: Skipping balance check (flash loan strategy)
💡 Flash loan amount: 1000.0 WETH

════════════════════════════════════════════════════════════════
👥 SHADOW TRADING MODE - Validating Flash Loan Arbitrage
════════════════════════════════════════════════════════════════

🔍 VALIDATING FLASH LOAN (Shadow Mode)
💰 Flash loan amount: 1000.0 WETH
📍 Route: Ramses Exchange V3 → Uniswap V3

✅ Validation passed - Flash loan arbitrage would succeed

📝 Shadow trade logged: shadow-1759417095719-6j3f9mnyr

════════════════════════════════════════════════════════════════
✅ FLASH LOAN VALIDATION: PASSED
📝 Trade logged: shadow-1759417095719-6j3f9mnyr
════════════════════════════════════════════════════════════════
```

---

## 🚀 Next Steps

1. ✅ Review this guide
2. ⏳ Deploy contract (see Step 1 above)
3. ⏳ Update config.json with contract address
4. ⏳ Run 7-day shadow mode testing
5. ⏳ Analyze results and go live

---

## 🆘 Support

If you encounter issues:
1. Check shadow trade logs in `shadow-trades/`
2. Review error messages in console
3. Verify contract deployment on Arbiscan
4. Ensure config.json is properly updated

**Remember:** Flash loans = No capital required, but must be profitable in ONE transaction!
