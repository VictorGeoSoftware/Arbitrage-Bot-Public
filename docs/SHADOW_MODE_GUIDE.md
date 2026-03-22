# Shadow Trading Mode Guide

## 🎯 What is Shadow Mode?

Shadow Mode is a **zero-risk testing mode** that validates arbitrage trades on Arbitrum mainnet **without executing them**. It:

- ✅ Computes exact calldata for both swap hops
- ✅ Validates swaps using `callStatic` against live mainnet state
- ✅ Calculates profitability including gas costs
- ✅ Logs everything for analysis
- ✅ **Never sends actual transactions**

This allows you to build confidence in your bot's logic before committing real capital.

---

## 🏗️ Architecture

```
                    ┌─────────────────────────────────────┐
                    │   Opportunity Detected               │
                    └──────────────┬──────────────────────┘
                                   │
                    ┌──────────────▼──────────────────────┐
                    │   Is shadowMode enabled?            │
                    └──────┬──────────────────┬───────────┘
                           │ YES              │ NO
                           │                  │
            ┌──────────────▼─────┐    ┌──────▼──────────┐
            │  Shadow Mode        │    │  Normal Flow    │
            │  1. Build calldata  │    │  (simulate or   │
            │  2. callStatic      │    │   execute)      │
            │  3. Calculate profit│    │                 │
            │  4. Log results     │    │                 │
            │  5. Return (no tx)  │    │                 │
            └─────────────────────┘    └─────────────────┘
```

---

## 🚀 Quick Start

### 1. Enable Shadow Mode

Edit `config.json`:

```json
{
  "PROJECT_SETTINGS": {
    "isLocal": true,           // Keep true for safety
    "shadowMode": true,         // Enable shadow mode
    "shadowLogPath": "./shadow-trades/"
  }
}
```

### 2. Run Your Bot

```bash
node bot_v3.js
```

The bot will now:
- Monitor for opportunities (same as before)
- When opportunity detected → Validate with shadow mode
- Log results to `./shadow-trades/`
- **NOT execute any real trades**

### 3. View Results

View summary statistics:

```bash
node scripts/view-shadow-trades.js
```

View detailed information (last 10 trades):

```bash
node scripts/view-shadow-trades.js --detailed
```

View data from specific time period:

```bash
node scripts/view-shadow-trades.js --days 30 --detailed
```

---

## 📊 What Gets Logged

Each shadow trade creates two files:

### Individual Trade File: `shadow-{timestamp}-{id}.json`

```json
{
  "id": "shadow-1704567890123-abc123",
  "timestamp": "2025-09-30T12:34:56.789Z",
  "type": "shadow_trade",
  "opportunity": {
    "token0": { "symbol": "WETH", "address": "0x..." },
    "token1": { "symbol": "ARB", "address": "0x..." },
    "exchangePath": ["PancakeSwap V3", "Uniswap V3"]
  },
  "calldata": [
    {
      "hop": 1,
      "router": "0x...",
      "calldata": "0x414bf389...",
      "params": {
        "tokenIn": "0x...",
        "tokenOut": "0x...",
        "fee": 500,
        "amountIn": "1000000000000000000"
      }
    },
    {
      "hop": 2,
      "router": "0x...",
      "calldata": "0x414bf389...",
      "params": { ... }
    }
  ],
  "callStaticResults": [
    {
      "hop": 1,
      "success": true,
      "result": {
        "amountOut": "1450000000000000000"
      }
    },
    {
      "hop": 2,
      "success": true,
      "result": {
        "amountOut": "1025000000000000000"
      }
    }
  ],
  "profitability": {
    "inputAmount": "1000000000000000000",
    "outputAmount": "1025000000000000000",
    "grossProfit": "25000000000000000",
    "gasEstimate": "1200000",
    "gasCost": "12000000000000",
    "netProfit": "13000000000000000",
    "profitableAfterGas": true,
    "roi": 1.3
  },
  "validationStatus": "passed",
  "wouldExecute": true
}
```

### Daily Aggregate: `daily-{date}.jsonl`

JSONL format (one JSON object per line) for easy processing with tools like `jq`.

---

## 🔍 Understanding the Output

### Console Output

When shadow mode detects an opportunity:

```
═══════════════════════════════════════════════════════════════════════════════
👥 SHADOW TRADING MODE - Validating without execution
═══════════════════════════════════════════════════════════════════════════════

🔹 HOP 1: PancakeSwap V3
   WETH → ARB
   Amount In: 1.0 WETH
   Fee: 0.05%
   Calldata: 0x414bf389000000000000000000000000...
   🔍 Running callStatic validation...
   ✅ Validation passed
   Expected output: 1450.234 ARB

🔹 HOP 2: Uniswap V3
   ARB → WETH
   Amount In: 1450.234 ARB
   Fee: 0.3%
   Calldata: 0x414bf389000000000000000000000000...
   🔍 Running callStatic validation...
   ✅ Validation passed
   Expected output: 1.025 WETH

💰 PROFITABILITY ANALYSIS
   Input:        1.0 WETH
   Output:       1.025 WETH
   Gross Profit: 0.025 WETH
   Est. Gas:     1200000
   Gas Cost:     0.012 WETH
   Net Profit:   0.013 WETH
   ROI:          1.3%
   Profitable:   ✅ YES

═══════════════════════════════════════════════════════════════════════════════
✅ SHADOW TRADE VALIDATION: PASSED & PROFITABLE
💡 This trade would be executed in production mode
📝 Trade logged: shadow-1704567890123-abc123
═══════════════════════════════════════════════════════════════════════════════
```

### Analytics Output

```
████████████████████████████████████████████████████████████████████████████████
  SHADOW TRADE ANALYTICS
████████████████████████████████████████████████████████████████████████████████

📊 Summary (Last 7 days)
────────────────────────────────────────────────────────────────────────────────
Total Trades:          156
✅ Validation Success:  142 (91.03%)
❌ Validation Failed:   14
💰 Profitable:          87 (55.77%)
📉 Unprofitable:        69

────────────────────────────────────────────────────────────────────────────────
💡 Recommendations
────────────────────────────────────────────────────────────────────────────────
✅ Sufficient data collected
✅ Good validation success rate
✅ Strong profitability rate

🚀 READY FOR PRODUCTION
   Your shadow trades show consistent profitability and high success rates.
   Consider enabling live trading with a small funded wallet.

   To enable production mode:
   1. Set shadowMode=false in config.json
   2. Set isLocal=false in config.json
   3. Fund your wallet with a small amount (0.1-0.5 ETH)
   4. Monitor closely for the first few trades
```

---

## 📈 Building Confidence

### Phase 1: Initial Testing (Days 1-3)
- **Goal:** Verify callStatic validation works
- **Target:** 20+ shadow trades
- **Focus:** Check for validation failures
- **Action:** Fix any issues that cause callStatic failures

### Phase 2: Data Collection (Days 4-7)
- **Goal:** Build statistical confidence
- **Target:** 50+ shadow trades
- **Focus:** Track profitability rate
- **Action:** Adjust `PRICE_DIFFERENCE` threshold if needed

### Phase 3: Ready Check (Day 7+)
- **Goal:** Decide if ready for production
- **Requirements:**
  - ✅ 50+ shadow trades
  - ✅ 80%+ validation success rate
  - ✅ 30%+ profitability rate
- **Action:** Enable production mode with small capital

### Phase 4: Production (Ongoing)
- **Start small:** 0.1-0.5 ETH
- **Monitor closely:** Watch first 5-10 real trades
- **Scale gradually:** Increase capital as confidence grows

---

## 🎛️ Configuration Options

### In `config.json`:

```json
{
  "PROJECT_SETTINGS": {
    // Safety flags
    "isLocal": true,          // true = no real trades (even if shadowMode=false)
    "shadowMode": true,       // true = shadow mode (callStatic validation)
    
    // Shadow mode settings
    "shadowLogPath": "./shadow-trades/",  // Where to save logs
    
    // Trading parameters
    "PRICE_DIFFERENCE": 0.2,  // Minimum profit % to trigger (20 basis points)
    "GAS_LIMIT": 600000,      // Gas limit per swap
    "GAS_PRICE": 1e-8         // Gas price in Gwei
  }
}
```

### Mode Matrix:

| isLocal | shadowMode | Behavior |
|---------|-----------|----------|
| `true`  | `true`    | Basic simulation (original behavior) |
| `true`  | `false`   | Basic simulation (original behavior) |
| `false` | `true`    | **Shadow mode** - callStatic validation, no execution |
| `false` | `false`   | **PRODUCTION** - Real trades executed! |

---

## 🛡️ Safety Features

1. **No transactions sent** - Shadow mode only uses read-only `callStatic`
2. **Multiple validation layers**:
   - Both hops must pass callStatic
   - Must be profitable after gas
   - Logged for review
3. **Detailed logging** - Every validation attempt is recorded
4. **Easy rollback** - Just toggle `shadowMode` back to false

---

## 🔧 Troubleshooting

### Q: Shadow trades always fail validation?
**A:** Check:
- Is your wallet funded? (callStatic checks allowances)
- Are the DEX pools active on mainnet?
- Is your RPC connection stable?

### Q: No shadow trades being logged?
**A:** Check:
- Is `shadowMode: true` in config.json?
- Is the bot detecting opportunities? (Check console output)
- Is `./shadow-trades/` directory writable?

### Q: High validation success but low profitability?
**A:** 
- Increase `PRICE_DIFFERENCE` threshold
- Check gas costs are realistic
- Consider larger trade sizes

### Q: Ready for production, what's next?
**A:** 
1. Set `shadowMode: false` and `isLocal: false`
2. Fund wallet with 0.1-0.5 ETH
3. Run bot and monitor closely
4. Be ready to stop if issues arise
5. Scale up gradually

---

## 📝 Best Practices

1. **Run shadow mode for at least 7 days** before production
2. **Review logs regularly** - Look for patterns in failures
3. **Start with conservative thresholds** - Increase `PRICE_DIFFERENCE` initially
4. **Monitor mainnet conditions** - Gas prices, pool liquidity
5. **Keep detailed records** - Archive shadow trade logs
6. **Test different market conditions** - High volatility, low liquidity, etc.

---

## 🚀 Going to Production

When you're ready to enable live trading:

```bash
# 1. Review your shadow trade stats
node scripts/view-shadow-trades.js --days 30 --detailed

# 2. If confident, update config
# Edit config.json:
#   "shadowMode": false,
#   "isLocal": false

# 3. Fund your wallet (small amount!)
# Send 0.1-0.5 ETH to your wallet address

# 4. Start bot with extra monitoring
node bot_v3.js | tee production-$(date +%Y%m%d).log

# 5. Watch the first few trades closely!
```

---

## 📚 Additional Resources

- **Logs Location:** `./shadow-trades/`
- **Analytics Script:** `scripts/view-shadow-trades.js`
- **Calldata Builder:** `helpers/calldataBuilder.js`
- **Shadow Logger:** `helpers/shadowTradeLogger.js`

---

**Remember:** Shadow mode is about building confidence through data. Don't rush to production - let the statistics guide your decision! 🎯
