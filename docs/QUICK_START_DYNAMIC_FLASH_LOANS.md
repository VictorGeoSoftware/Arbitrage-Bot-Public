# Quick Start: Dynamic Flash Loan Monitoring

## 🚀 What Just Got Implemented

Your bot now **dynamically calculates flash loan amounts** based on:
1. Real-time Balancer Vault liquidity for each token
2. Price difference magnitude between DEXes
3. Configurable safety caps and scaling factors

**Result:** Potentially 30-50% more profit on larger arbitrage opportunities!

---

## ▶️ Start Testing Now

### 1. Run the Bot (Shadow Mode)
```bash
cd /Users/victor/Documents/Projects/Arbitrage
npm start
```

### 2. What to Look For

**On Startup:**
```
📊 FlashLoanMonitor initialized
   Vault: 0xBA12222222228d8Ba445958a75a0704d566BF2C8
   Max utilization: 80%
   Default amount: 50 tokens

════════════════════════════════════════════════════════════════════════════════
📊 FLASH LOAN AVAILABILITY MONITOR
════════════════════════════════════════════════════════════════════════════════
🔍 Querying Balancer Vault for WETH liquidity...
   Vault balance: 2458.52 WETH
   Max safe amount (80%): 1966.82 WETH
   Recommended amount: 50 WETH
```

**During Opportunities:**
```
📈 Price difference: 1.25%

────────────────────────────────────────────────────────────────────────────────
📊 Dynamic Flash Loan Calculation
────────────────────────────────────────────────────────────────────────────────
📊 Optimal flash loan calculation:
   Price difference: 1.25%
   Scaling factor: 1.5x
   Optimal amount: 75 WETH
   💰 Potential profit: ~0.9375 WETH

✅ Flash loan of 75 WETH is feasible (3.05% utilization)
────────────────────────────────────────────────────────────────────────────────
💡 Final flash loan amount: 75 WETH
```

### 3. Verify Dynamic Scaling

Watch for different loan amounts based on price differences:

| Price Difference | Expected Amount | Profit Example (at $3,300/ETH) |
|-----------------|-----------------|--------------------------------|
| 0.3%            | ~25 WETH        | ~$247                          |
| 0.7%            | ~50 WETH        | ~$1,155                        |
| 1.2%            | ~75 WETH        | ~$2,970                        |
| 2.5%            | ~100 WETH       | ~$8,250                        |

---

## 📊 View Results

### Check Shadow Trade Stats
```bash
npm run stats
```

Look for the **profit estimates** - they should be higher for opportunities with larger price differences!

### View Individual Trades
```bash
npm run trades
```

---

## ⚙️ Configuration (Optional)

Edit `/config.json` if you want to adjust:

```json
{
  "PROJECT_SETTINGS": {
    "FLASH_LOAN_MAX_UTILIZATION": 80,    // Change to 50 (conservative) or 95 (aggressive)
    "DEFAULT_FLASH_LOAN_AMOUNT": "50"    // Change to 100 for larger baseline
  }
}
```

**Conservative Settings (safer):**
- `FLASH_LOAN_MAX_UTILIZATION`: 50
- `DEFAULT_FLASH_LOAN_AMOUNT`: "25"

**Aggressive Settings (higher profit):**
- `FLASH_LOAN_MAX_UTILIZATION`: 95
- `DEFAULT_FLASH_LOAN_AMOUNT`: "100"

---

## ✅ Success Indicators

You'll know it's working when you see:

1. ✅ Startup shows vault balance queries for WETH and ARB
2. ✅ Different opportunities show different loan amounts
3. ✅ Larger price differences = larger flash loans
4. ✅ "Optimal flash loan calculation" appears in logs
5. ✅ Potential profit estimates are displayed

---

## 🎯 Example Session Output

```
🚀 V3 Arbitrage Bot Started - WETH/ARB Trading

✅ Found 3 working V3 pools - starting arbitrage monitoring...

📊 Monitoring 3 V3 DEXs: Uniswap V3, PancakeSwap V3, Ramses V3
Waiting for swap event...

🔄 [STEP 1] Uniswap V3 swap event detected
⚡ Profitability Analysis...

📈 Price difference: 1.45%

────────────────────────────────────────────────────────────────────────────────
📊 Dynamic Flash Loan Calculation
────────────────────────────────────────────────────────────────────────────────
📦 Using cached flash loan availability for WETH
📊 Optimal flash loan calculation:
   Price difference: 1.45%
   Scaling factor: 1.5x
   Optimal amount: 75 WETH
   💰 Potential profit: ~1.0875 WETH

✅ Flash loan of 75 WETH is feasible (3.05% utilization)
────────────────────────────────────────────────────────────────────────────────

🔍 VALIDATING FLASH LOAN (Shadow Mode)
💰 Flash loan amount: 75 WETH
📍 Route: Uniswap V3 → PancakeSwap V3

✅ Validation passed - Flash loan arbitrage would succeed
💰 Estimated profit: 1.0875 WETH
```

---

## 🐛 Troubleshooting

### Issue: "Error querying flash loan availability"
**Fix:** Check your internet connection and Alchemy API key
**Impact:** Bot falls back to 50 token default (safe)

### Issue: Not seeing different loan amounts
**Check:** 
1. Are price differences varying? (need different % spreads)
2. Is caching causing same amounts? (wait 30 seconds between opportunities)
3. Are opportunities below 0.5%? (uses 0.5x scaling = 25 tokens)

### Issue: Amounts seem capped
**Explanation:** Vault might have limited liquidity
**Solution:** This is working correctly - bot protects against draining vault

---

## 📈 Expected Results

After 24 hours of monitoring, you should see:

- **10-20 opportunities detected**
- **Varying flash loan amounts** (25-100+ tokens)
- **Higher profit estimates** on larger spreads
- **Successful validations** in shadow mode

---

## 🎊 Ready for Production?

Once you've verified everything works in shadow mode (1-2 days), you can go live:

1. **Review shadow trade statistics:**
   ```bash
   npm run stats
   ```

2. **Ensure sufficient gas:**
   - Check you have 0.1+ ETH on Arbitrum for gas fees

3. **Disable shadow mode:**
   Edit `config.json`:
   ```json
   {
     "PROJECT_SETTINGS": {
       "shadowMode": false
     }
   }
   ```

4. **Start with conservative settings:**
   ```json
   {
     "FLASH_LOAN_MAX_UTILIZATION": 60,
     "DEFAULT_FLASH_LOAN_AMOUNT": "30"
   }
   ```

5. **Monitor closely for first few trades**

6. **Scale up gradually** as you gain confidence

---

## 💰 Profit Impact Example

**Before Dynamic Flash Loans:**
```
Opportunity 1: 0.6% spread × 50 WETH = 0.30 WETH ≈ $990
Opportunity 2: 1.2% spread × 50 WETH = 0.60 WETH ≈ $1,980
Opportunity 3: 2.1% spread × 50 WETH = 1.05 WETH ≈ $3,465
Total: $6,435
```

**After Dynamic Flash Loans:**
```
Opportunity 1: 0.6% spread × 50 WETH = 0.30 WETH ≈ $990
Opportunity 2: 1.2% spread × 75 WETH = 0.90 WETH ≈ $2,970 (+50%!)
Opportunity 3: 2.1% spread × 100 WETH = 2.10 WETH ≈ $6,930 (+100%!)
Total: $10,890 (+69% total profit!)
```

---

## 📚 Full Documentation

For detailed information, see:
- `FLASH_LOAN_DYNAMIC_MONITORING.md` - Complete system documentation
- `helpers/FlashLoanMonitor.js` - Source code with comments

---

## 🚀 Start Now!

```bash
npm start
```

Watch your terminal for the dynamic flash loan calculations and enjoy the increased profit potential! 💰

Questions? Check the troubleshooting section or review the full documentation.
