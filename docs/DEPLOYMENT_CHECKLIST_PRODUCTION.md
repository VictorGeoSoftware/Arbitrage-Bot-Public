# Production Deployment Checklist

## ✅ PRE-DEPLOYMENT CHECKLIST

### Environment Verification
- [ ] `.env` file has valid `ALCHEMY_API_KEY`
- [ ] `.env` file has valid `PRIVATE_KEY`
- [ ] Account has sufficient ETH for gas (~0.1 ETH recommended)
- [ ] `config.json` has correct `ARBITRAGE_ADDRESS`
- [ ] `config.json` has `isDeployed: true`
- [ ] **Contracts compiled locally** (run `npx hardhat compile`)
- [ ] **Artifacts directory exists** (`artifacts/@uniswap/v3-core/...`)

### Network Selection ✅ RECOMMENDED: ARBITRUM ONLY
- [ ] **Arbitrum** - Your current setup (RECOMMENDED)
- [ ] Polygon - Requires new config (NOT RECOMMENDED YET)
- [ ] Ethereum - Very expensive gas (NOT RECOMMENDED YET)

### Configuration Verification (Arbitrum)
```bash
# Check your config.json has these settings:
{
  "PROJECT_SETTINGS": {
    "isLocal": false,
    "isDeployed": true,
    "shadowMode": true,  // START WITH TRUE
    "ARBITRAGE_ADDRESS": "0x805Fa120643B8735e364b06E8Af4267611257305"
  }
}
```

---

## 📋 DEPLOYMENT STEPS

### Step 1: Verify Contract Deployment
```bash
# Check if contract is already deployed
node -e "console.log(require('./config.json').PROJECT_SETTINGS.ARBITRAGE_ADDRESS)"
```

**Expected Output:** `0x805Fa120643B8735e364b06E8Af4267611257305`

✅ If you see an address, skip to Step 2
❌ If empty, deploy using:
```bash
npx hardhat run scripts/deploy-multi-network.js --network arbitrum
```

---

### Step 2: Test with Shadow Mode (CRITICAL!)
```bash
# Ensure shadowMode is TRUE
# This runs the bot WITHOUT executing real trades

# Start the bot
npm run start:v3
```

**Monitor for 24-48 hours:**
- [ ] Bot starts without errors
- [ ] Detects price differences
- [ ] Logs shadow trades to `./shadow-trades/`
- [ ] No crashes or hangs
- [ ] Graceful shutdown works (Ctrl+C)

---

### Step 3: Analyze Shadow Trade Results
```bash
# View opportunities
node view-opportunities.js

# Check shadow trade logs
ls -l shadow-trades/
cat shadow-trades/daily-*.jsonl
```

**Questions to Answer:**
- [ ] Are trades profitable after gas costs?
- [ ] How many opportunities per day?
- [ ] What's the average profit per trade?
- [ ] Are there any failed validations?

**Calculate Profitability:**
```
Estimated Daily Profit = (Trades/day) × (Avg profit/trade) - (Gas cost)
Minimum for Arbitrum: $50/day (after $5/day gas)
```

---

### Step 4: Enable Production Mode (When Ready)
**ONLY AFTER 48+ hours of successful shadow mode**

Edit `config.json`:
```json
{
  "PROJECT_SETTINGS": {
    "shadowMode": false  // CHANGE TO FALSE
  }
}
```

**⚠️ WARNING:** Real trades will now execute and cost real money!

---

### Step 5: Start Production Bot
```bash
# Start with PM2 for auto-restart
pm2 start pm2.config.js

# Monitor logs
pm2 logs arbitrage-bot-v3

# Check status
pm2 status
```

---

## 🚨 PRODUCTION MONITORING

### Critical Metrics to Watch

#### 1. Gas Balance
```bash
# Check ETH balance regularly
node scripts/check-balances.js
```
**Alert if < 0.05 ETH**

#### 2. Profitability
```bash
# Check opportunities
node view-opportunities.js

# Should see:
# - Executed trades
# - Profit/loss tracking
# - Gas costs
```

#### 3. Error Rate
```bash
# Check PM2 logs
pm2 logs arbitrage-bot-v3 --lines 100

# Should NOT see:
# - Frequent transaction failures
# - "Insufficient balance" errors
# - Contract revert errors
```

#### 4. Trade Frequency
**Healthy Ranges:**
- 5-20 trades per day: Normal
- < 2 trades per day: Low liquidity or high thresholds
- > 50 trades per day: Check profitability (might be gas drain)

---

## 🔄 DAILY OPERATIONS

### Morning Routine (5 min)
```bash
# 1. Check bot status
pm2 status

# 2. Check balance
node scripts/check-balances.js

# 3. Check recent trades
pm2 logs arbitrage-bot-v3 --lines 50 | grep "Flash Loan"

# 4. Calculate daily P&L
node view-opportunities.js
```

### Weekly Review (15 min)
- [ ] Review all executed trades
- [ ] Calculate weekly profit/loss
- [ ] Check gas efficiency
- [ ] Adjust parameters if needed
- [ ] Backup shadow-trades/ folder

### Monthly Tasks
- [ ] Full profitability analysis
- [ ] Consider parameter optimization
- [ ] Evaluate multi-network expansion
- [ ] Security audit of private keys

---

## 🛑 EMERGENCY SHUTDOWN

### Graceful Shutdown
```bash
# Stop bot safely
pm2 stop arbitrage-bot-v3

# Or manual shutdown
# Press Ctrl+C (bot has graceful shutdown handler)
```

### Force Stop (If Hung)
```bash
pm2 delete arbitrage-bot-v3
# Or
pkill -9 -f "node bot_v3.js"
```

### Emergency Contact Info
```bash
# Check if any trades are in progress
pm2 logs arbitrage-bot-v3 | grep "isExecuting"

# Should show: "isExecuting = false"
```

---

## 💰 COST TRACKING

### Arbitrum Costs (Expected)

| Item | Cost | Frequency |
|------|------|-----------|
| Deployment | ~$10 | One-time |
| Gas per trade | ~$0.50 | Per trade |
| Failed trades | ~$0.50 | 10-20% of trades |
| Monthly monitoring | ~$150 | Monthly (300 trades) |

### Break-Even Analysis
```
Daily trades: 10
Daily gas cost: $5
Required daily profit: $50 (10x gas cost)
Required per-trade profit: $5 (1% on $500 trades)
```

---

## 📊 SUCCESS METRICS

### Week 1 Goals
- [ ] Bot runs 24/7 without crashes
- [ ] 5+ trades executed
- [ ] Break-even or small profit
- [ ] No security issues
- [ ] Smooth monitoring process

### Month 1 Goals
- [ ] Consistent profitability
- [ ] 100+ trades executed
- [ ] ROI > 20% (after all costs)
- [ ] Optimized parameters
- [ ] Reliable operations

### Month 3 Goals
- [ ] Strong profitability trend
- [ ] Consider expanding to Polygon
- [ ] Automated monitoring/alerts
- [ ] Advanced strategies implemented

---

## 🎯 OPTIMIZATION CHECKLIST

### After 1 Week of Production
- [ ] Analyze most profitable trading pairs
- [ ] Adjust `PRICE_DIFFERENCE` threshold
- [ ] Review `GAS_LIMIT` settings
- [ ] Check if all 3 DEXes are being used
- [ ] Identify unprofitable patterns

### After 1 Month of Production
- [ ] Consider different fee tiers
- [ ] Test larger flash loan amounts
- [ ] Optimize execution speed
- [ ] Add more trading pairs
- [ ] Evaluate multi-network expansion

---

## 🚀 MULTI-NETWORK EXPANSION (OPTIONAL)

**Only consider if:**
- ✅ Profitable on Arbitrum for 1+ month
- ✅ ROI > 30% consistently
- ✅ Have capital for deployment ($200+)
- ✅ Can handle 3x monitoring complexity

### Expansion Order (If Profitable)
1. **First:** Stay on Arbitrum (3-6 months)
2. **Second:** Add Polygon (low gas, low risk)
3. **Last:** Consider Ethereum (only if VERY profitable)

---

## ⚠️ RED FLAGS - STOP IMMEDIATELY IF:

- ❌ Losing money consistently (> 1 week)
- ❌ Gas costs > profit
- ❌ Frequent transaction failures (> 50%)
- ❌ Contract reverts with "Insufficient output"
- ❌ ETH balance draining faster than expected
- ❌ Unusual patterns in logs (possible attack)

### Stop Procedure
```bash
# 1. Stop bot
pm2 stop arbitrage-bot-v3

# 2. Enable shadow mode
# Edit config.json: shadowMode = true

# 3. Analyze issues
pm2 logs arbitrage-bot-v3 --lines 1000 > debug.log

# 4. Investigate before restarting
```

---

## 📞 TROUBLESHOOTING COMMON ISSUES

### Bot Won't Start
```bash
# Check logs
pm2 logs arbitrage-bot-v3

# Common fixes:
# - Verify .env file
# - Check ARBITRAGE_ADDRESS in config.json
# - Ensure sufficient ETH balance
# - Verify artifacts exist (MODULE_NOT_FOUND errors)
```

**If seeing "Cannot find module artifacts/@uniswap/...":**
```bash
# Locally: Compile contracts
npx hardhat compile

# Then redeploy with updated deployment script
./deploy-to-vultr.sh
```

### No Opportunities Found
```bash
# Possible causes:
# 1. PRICE_DIFFERENCE threshold too high
# 2. Low liquidity on trading pair
# 3. All DEXes have same prices
# 4. Pools not found

# Solution: Lower threshold or change trading pair
```

### Transaction Failures
```bash
# Check:
# 1. Gas price too low
# 2. Slippage too tight
# 3. Insufficient liquidity
# 4. Front-running

# Adjust GAS_PRICE in config.json
```

---

## 📝 CONFIGURATION REFERENCE

### Current Arbitrum Config
```json
{
  "PROJECT_SETTINGS": {
    "isLocal": false,
    "isDeployed": true,
    "shadowMode": true,  // Start with TRUE
    "PRICE_DIFFERENCE": 0.2,  // 0.2% minimum
    "GAS_LIMIT": 600000,
    "GAS_PRICE": 1e-8
  },
  "TOKENS": {
    "ARB_FOR": "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",  // WETH
    "ARB_AGAINST": "0x912CE59144191C1204E64559FE8253a0e49E6548"  // ARB
  }
}
```

### Recommended Settings for Arbitrum
- `PRICE_DIFFERENCE`: 0.2% - 0.5%
- `GAS_LIMIT`: 600000 (default is good)
- `LIQUIDITY_THRESHOLD`: 50000 (default is good)

---

## ✅ QUICK START COMMAND

```bash
# Complete production startup sequence
npm run start:v3

# Or with PM2
pm2 start pm2.config.js
pm2 logs arbitrage-bot-v3
```

---

## 🎓 KEY TAKEAWAYS

1. **Start with Shadow Mode** - Test extensively before real trades
2. **Arbitrum Only** - Don't expand to other networks yet
3. **Monitor Daily** - Check balances, trades, and profitability
4. **Stay Conservative** - Better to miss opportunities than lose money
5. **Scale When Profitable** - Prove success before expanding

---

## FINAL CHECKLIST BEFORE PRODUCTION

- [ ] Contract deployed to Arbitrum
- [ ] Shadow mode tested for 48+ hours
- [ ] Profitability calculated and positive
- [ ] Monitoring process established
- [ ] Emergency shutdown procedure tested
- [ ] Backup of all configuration files
- [ ] Gas balance > 0.1 ETH
- [ ] PM2 configured for auto-restart
- [ ] Ready to enable production mode

---

**Remember:** Start small, monitor closely, scale when profitable.

Good luck! 🚀
