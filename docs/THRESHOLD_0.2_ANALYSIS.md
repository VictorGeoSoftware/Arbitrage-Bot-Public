# Threshold Analysis: 0.5% vs 0.2% Spread

## Current Market Data (Oct 13, 2025)
- **WETH Price:** $4,123.88
- **GMX Price:** $11.68
- **ARB Price:** ~$0.80 (estimated)
- **Arbitrum Gas:** ~0.1 gwei (very cheap)

---

## 📊 PROFIT ANALYSIS FOR 0.2% SPREAD

### WETH/ARB Pair

**Scenario: 0.2% Price Difference**
```
Flash Loan: 50 WETH (~$206,194)
Buy Price:  0.00008009 WETH/ARB (Ramses)
Sell Price: 0.00008028 WETH/ARB (Uniswap)
Spread: 0.2159%
```

**Profit Calculation:**
```
Gross Spread Revenue:     0.2% × $206,194 = $412.39
DEX Fees:
  - Ramses (0.05%):       $103.10
  - Uniswap (0.30%):      $618.58
  - Total DEX fees:       $721.68

Gas Cost (Arbitrum):      ~$2-5 (negligible)

NET PROFIT:               $412.39 - $721.68 = -$309.29 ❌
```

**Result:** **UNPROFITABLE** - You would **LOSE $309** per trade

---

### WETH/GMX Pair

**Scenario: 0.2% Price Difference**
```
Flash Loan: 50 WETH (~$206,194)
Typical spread: 0.2%
```

**Profit Calculation:**
```
Gross Spread Revenue:     0.2% × $206,194 = $412.39
DEX Fees (similar):       ~$721.68
Gas Cost:                 ~$2-5

NET PROFIT:               $412.39 - $721.68 = -$309.29 ❌
```

**Result:** **UNPROFITABLE** - You would **LOSE $309** per trade

---

## 🎯 BREAK-EVEN ANALYSIS

### Required Spread to Break Even

**DEX Fee Structure:**
- Ramses: 0.05% (500 basis points)
- PancakeSwap: 0.05% (500 basis points)  
- Uniswap: 0.30% (3000 basis points)

**Minimum Spread Needed:**
```
Route: Ramses (buy) → Uniswap (sell)
Total DEX fees: 0.05% + 0.30% = 0.35%
Gas cost: ~$5 / $206,194 = 0.0024%

MINIMUM BREAK-EVEN: 0.35% + 0.0024% ≈ 0.35%
```

**Your Current Threshold:** 0.5% ✅ (good safety margin)

---

## ⚠️ RISKS OF LOWERING TO 0.2%

### 1. **Guaranteed Losses**
- 0.2% spread < 0.35% break-even
- You would lose **~$300 per trade**
- Even if trade executes perfectly

### 2. **Slippage Risk**
- At 0.2% spread, ANY slippage makes it worse
- Low liquidity can cause 0.1-0.5% slippage
- Price movement during execution

### 3. **MEV/Front-running**
- Bots can front-run your trade
- Arbitrum has MEV activity
- Small spreads are especially vulnerable

### 4. **Gas Price Volatility**
- Arbitrum gas usually cheap (~0.1 gwei)
- Can spike during network congestion
- L1 costs can increase

### 5. **Failed Transactions**
- Transaction failures still cost gas
- Increased frequency = more failed attempts
- Wasted gas fees accumulate

---

## 💡 PROFITABLE SCENARIOS

### Current 0.5% Threshold

**WETH/ARB Example:**
```
Flash Loan: 50 WETH (~$206,194)
Spread: 0.5%

Gross Revenue:            0.5% × $206,194 = $1,030.97
DEX Fees:                 0.35% × $206,194 = $721.68
Gas Cost:                 $5
NET PROFIT:               $1,030.97 - $721.68 - $5 = $304.29 ✅
```

**Per Trade Profit:** **$304** 💰

### 0.7% Spread (Better)

**WETH/ARB Example:**
```
Gross Revenue:            0.7% × $206,194 = $1,443.36
DEX Fees:                 $721.68
Gas Cost:                 $5
NET PROFIT:               $1,443.36 - $721.68 - $5 = $716.68 ✅
```

**Per Trade Profit:** **$717** 💰

### 1.0% Spread (Excellent)

**WETH/ARB Example:**
```
Gross Revenue:            1.0% × $206,194 = $2,061.94
DEX Fees:                 $721.68
Gas Cost:                 $5
NET PROFIT:               $2,061.94 - $721.68 - $5 = $1,335.26 ✅
```

**Per Trade Profit:** **$1,335** 💰💰

---

## 📈 OPTIMIZATION RECOMMENDATIONS

### ✅ KEEP 0.5% Threshold (Recommended)

**Why:**
1. **Profitable:** ~$300 per successful trade
2. **Safe margin:** 0.15% buffer above break-even
3. **Proven strategy:** Current setup is working
4. **Lower risk:** Reduces failed transactions

### 🎯 Alternative: Dynamic Thresholds

Consider implementing **pair-specific thresholds** based on DEX fees:

```json
"TRADING_PAIRS": [
  {
    "name": "WETH/ARB",
    "enabled": true,
    "token0": "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    "token1": "0x912CE59144191C1204E64559FE8253a0e49E6548",
    "minPriceDifference": 0.4,  // Adjusted for lower fee route
    "preferredDexes": ["RAMSES", "PANCAKESWAP"]  // Both 0.05% fees
  }
]
```

**If using ONLY low-fee DEXs (Ramses + PancakeSwap):**
```
Total fees: 0.05% + 0.05% = 0.10%
Break-even: ~0.12% (with gas)
Safe threshold: 0.25-0.3% ✅
```

### 💰 Increase Flash Loan Amount

**Current:** 50 WETH (~$206k)
**Consider:** 100 WETH (~$412k)

**Impact on 0.5% spread:**
```
Gross Revenue:            0.5% × $412,388 = $2,061.94
DEX Fees:                 0.35% × $412,388 = $1,443.36
Gas Cost:                 $5 (same)
NET PROFIT:               $2,061.94 - $1,443.36 - $5 = $613.58 ✅
```

**Double profit without increasing risk!**

---

## 🎲 FREQUENCY VS. PROFIT TRADE-OFF

### 0.2% Threshold
- **Frequency:** High (many opportunities)
- **Profit per trade:** -$309 ❌
- **Daily result:** Guaranteed losses

### 0.5% Threshold (Current)
- **Frequency:** Medium (several per day)
- **Profit per trade:** +$304 ✅
- **Daily result:** Positive if 1+ trades execute

### 0.7-1.0% Threshold
- **Frequency:** Lower (1-3 per day maybe)
- **Profit per trade:** +$717 to +$1,335 ✅✅
- **Daily result:** Very profitable on execution

---

## 📝 FINAL RECOMMENDATIONS

### For WETH/ARB:
1. **Keep 0.5% threshold** ✅
2. Consider **0.4% if using only Ramses + PancakeSwap** (both 0.05% fee)
3. **Increase flash loan to 100 WETH** for 2x profit
4. Monitor gas costs - they're negligible on Arbitrum

### For WETH/GMX:
1. **Keep 0.5% threshold** ✅
2. GMX has lower liquidity - be more conservative
3. Watch for wider spreads (1%+)
4. Same flash loan strategy

### DON'T Lower to 0.2%:
- ❌ Guaranteed losses of $300+ per trade
- ❌ Wasted gas on failed transactions
- ❌ No profit even with perfect execution
- ❌ Increased MEV risk

---

## 🔍 MONITORING TIPS

**What to Watch:**
1. **Actual spreads hitting 0.7-1.0%** - these are gold
2. **DEX fee changes** - can impact break-even
3. **Gas price spikes** - rare on Arbitrum but monitor
4. **Slippage on execution** - if >0.1%, adjust thresholds up

**Success Metrics:**
- Win rate > 80% of attempted trades
- Average profit per trade > $300
- No negative days

---

## 💭 THE MATH IN SIMPLE TERMS

**Think of it this way:**
- You pay 0.35% in DEX fees (toll roads)
- You need 0.35% just to break even
- At 0.2% spread, you're SHORT by 0.15%
- On $200k trade, that's a $309 loss

**It's like:**
- Buying something for $100.20
- Selling it for $100
- Paying $0.35 in fees
- You lose $0.55 on every deal

**Current 0.5% is like:**
- Buying for $99.75
- Selling for $100
- Paying $0.35 in fees
- You profit $0.25 - $0.35 = -$0.10... wait that's wrong

Let me recalculate:
- Flash loan $100
- Buy on Ramses (pay 0.05% fee)
- Sell on Uniswap for $100.50 (0.5% higher, pay 0.30% fee)
- Net: $100.50 - $100 - $0.05 - $0.15 = $0.30 profit per $100 ✅

---

**TL;DR: Don't do it. You'll lose $300 per trade. Keep 0.5% and increase flash loan size instead.**
