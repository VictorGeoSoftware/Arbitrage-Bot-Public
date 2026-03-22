# Configuration Changes Applied - October 21, 2025

## Summary

Applied immediate fixes to address quoter validation failures and marginal profit opportunities. These changes reduce flash loan amounts for low-liquidity DEXes and increase minimum profit thresholds.

---

## Changes Made

### 1. **dex-overrides.json** - Dramatically Reduced SushiSwap Limits

#### SushiSwap V3 (Primary Issue)
```diff
- "MIN_FLASH_LOAN_AMOUNT": "0.2"
+ "MIN_FLASH_LOAN_AMOUNT": "0.01"    (-95% reduction)

- "DEFAULT_FLASH_LOAN_AMOUNT": "0.3"
+ "DEFAULT_FLASH_LOAN_AMOUNT": "0.05"  (-83% reduction)

- "MAX_FLASH_LOAN_AMOUNT": "0.5"
+ "MAX_FLASH_LOAN_AMOUNT": "0.1"       (-80% reduction)

- "SLIPPAGE_TOLERANCE": 0.8
+ "SLIPPAGE_TOLERANCE": 1.0            (+25% tolerance)

- "MIN_PROFIT_AFTER_SLIPPAGE": 0.15
+ "MIN_PROFIT_AFTER_SLIPPAGE": 0.2     (+33% requirement)
```

**Rationale**: 
- Current attempts at 0.15-0.3 WETH were failing quoter validation
- SushiSwap V3 on Arbitrum has extremely low liquidity
- New limits are 6-10x smaller to match actual pool capacity

#### PancakeSwap V3 (Secondary Adjustment)
```diff
- "MIN_FLASH_LOAN_AMOUNT": "1"
+ "MIN_FLASH_LOAN_AMOUNT": "0.5"      (-50% reduction)

- "DEFAULT_FLASH_LOAN_AMOUNT": "5"
+ "DEFAULT_FLASH_LOAN_AMOUNT": "2"     (-60% reduction)

- "MAX_FLASH_LOAN_AMOUNT": "20"
+ "MAX_FLASH_LOAN_AMOUNT": "10"        (-50% reduction)

- "MIN_PROFIT_AFTER_SLIPPAGE": 0.1
+ "MIN_PROFIT_AFTER_SLIPPAGE": 0.15    (+50% requirement)
```

**Rationale**:
- More conservative sizing for moderate liquidity pools
- Reduces risk of price impact and slippage
- Aligns with observed market conditions

---

### 2. **config.json** - Increased Minimum Profit Thresholds

#### Global Settings
```diff
- "PRICE_DIFFERENCE": 0.2
+ "PRICE_DIFFERENCE": 0.4              (+100% increase)

- "MIN_PROFIT_AFTER_SLIPPAGE": 0.1
+ "MIN_PROFIT_AFTER_SLIPPAGE": 0.2     (+100% increase)
```

**Rationale**:
- Previous 0.2% threshold was catching many unprofitable opportunities
- After fees (0.35% avg) and slippage (0.3%), need minimum 0.65% gross
- New 0.4% minimum ensures positive net profit after all costs

#### Trading Pair Thresholds
```diff
WETH/ARB:
- "minPriceDifference": 0.2
+ "minPriceDifference": 0.3            (+50% increase)

WETH/USDC:
- "minPriceDifference": 0.15
+ "minPriceDifference": 0.25           (+67% increase)

WETH/USDT:
- "minPriceDifference": 0.15
+ "minPriceDifference": 0.25           (+67% increase)
```

**Rationale**:
- High-liquidity pairs (USDC/USDT) were generating too many marginal opportunities
- New thresholds ensure only high-confidence opportunities are pursued
- Reduces noise and computational overhead

---

### 3. **helpers/v3Helper.js** - Added Pre-Quoter Liquidity Check

#### New Function: `checkPoolLiquidityForTrade()`

**Purpose**: 
Check pool liquidity BEFORE calling quoter to fail fast on insufficient depth.

**Key Features**:
- Estimates available liquidity using pool's `liquidity` and `sqrtPriceX96`
- Calculates trade utilization percentage (trade amount / available liquidity)
- Rejects trades that would use >30% of pool depth
- Prevents wasted quoter calls on obviously under-capitalized pools

**Usage**:
```javascript
const liquidityCheck = await checkPoolLiquidityForTrade(
  poolContract, 
  tradeAmount, 
  token0, 
  token1
)

if (!liquidityCheck.sufficient) {
  console.log(`❌ Insufficient liquidity: ${liquidityCheck.reason}`)
  return // Skip quoter validation
}

// Proceed to quoter validation
```

**Benefits**:
- Faster rejection of bad opportunities (no network call to quoter)
- More informative logging about WHY opportunities are rejected
- Better understanding of actual vs theoretical pool capacity

---

## Expected Impact

### Immediate Effects (Next 24 hours)

**Fewer Opportunities Detected**:
- Expect 60-80% reduction in opportunity count
- Most sub-0.4% opportunities will be filtered out
- Focus shifts to quality over quantity

**Higher Success Rate**:
- Quoter validation failures should drop from ~100% to <50%
- When opportunities ARE detected, they're more likely to be executable
- Better alignment between detected and actionable opportunities

**Better Diagnostics**:
- Liquidity checks will identify root cause of failures earlier
- Logs will show "insufficient liquidity" vs "unprofitable" separately
- Easier to tune parameters based on actual market data

### Medium-term Effects (1-7 days)

**Data Collection**:
- Monitor logs to find actual SushiSwap liquidity limits
- Track which profit thresholds generate executable opportunities
- Identify best-performing trading pairs and DEX routes

**Parameter Tuning**:
- May need to further reduce SushiSwap limits if still failing
- Could increase Uniswap/PancakeSwap limits if consistently succeeding
- Adjust profit thresholds based on actual execution success rate

---

## How to Test

### 1. Restart Bot with New Configuration
```bash
pm2 restart arbitrage-bot
pm2 logs arbitrage-bot --lines 100
```

### 2. Monitor for Key Indicators

**Success Indicators**:
```
✅ Quoter validation passed
💰 Estimated profit: 0.XXXX WETH
✅ Flash loan of X WETH is feasible
```

**Failure Indicators** (with better diagnostics):
```
❌ Insufficient liquidity: Trade would use XX% of pool depth (max 30%)
❌ Quoter validation failed: execution reverted
⚖️  Below minimum threshold (0.4%)
```

### 3. Check Shadow Trade Logs
```bash
ls -lht shadow-trades/ | head -20
cat shadow-trades/shadow-*.json | jq '.opportunity.profitability'
```

### 4. Expected Log Patterns

**Before Changes** (What we saw):
- Many 0.29-0.39% opportunities detected
- 100% quoter validation failure rate
- Flash loan amounts: 0.15-0.3 WETH on SushiSwap routes

**After Changes** (What we expect):
- Fewer but larger opportunities (>0.4%)
- <50% quoter validation failure rate
- Flash loan amounts: 0.01-0.05 WETH on SushiSwap routes
- Pre-quoter rejections logged with reason

---

## Rollback Instructions

If the changes cause issues, revert with:

```bash
cd /opt/arbitrage-bot

# Restore previous configuration
git checkout config.json dex-overrides.json helpers/v3Helper.js

# Or manually restore these values:
# config.json: PRICE_DIFFERENCE: 0.2, MIN_PROFIT_AFTER_SLIPPAGE: 0.1
# dex-overrides.json: SushiSwap DEFAULT: 0.3, MAX: 0.5
# helpers/v3Helper.js: Remove checkPoolLiquidityForTrade function

pm2 restart arbitrage-bot
```

---

## Next Steps (If Still Failing)

### If quoter validation still fails at 0.05 WETH:

1. **Further reduce SushiSwap limits**:
   - DEFAULT: 0.02 WETH
   - MAX: 0.05 WETH

2. **Try different DEX pairs**:
   - Enable Ramses V3 in dex-registry.json
   - Test Uniswap ↔ PancakeSwap (skip SushiSwap)

3. **Check actual pool TVL**:
   ```bash
   node scripts/check-pool-liquidity.js
   ```

### If no opportunities detected:

1. **Slightly reduce thresholds**:
   - PRICE_DIFFERENCE: 0.35% (from 0.4%)
   - Keep MIN_PROFIT_AFTER_SLIPPAGE at 0.2%

2. **Add more trading pairs**:
   - Enable WETH/GNS, WETH/MAGIC, etc.

3. **Monitor for longer period**:
   - May need to wait for market volatility
   - Check during high-volume periods (US trading hours)

---

## File Manifest

**Modified Files**:
- `/opt/arbitrage-bot/config.json`
- `/opt/arbitrage-bot/dex-overrides.json`
- `/opt/arbitrage-bot/helpers/v3Helper.js`

**Documentation Added**:
- `/opt/arbitrage-bot/docs/ARBITRAGE_ANALYSIS_2025-10-21.md`
- `/opt/arbitrage-bot/docs/CHANGES_APPLIED_2025-10-21.md` (this file)

**Timestamp**: 2025-10-21T13:42:00+02:00
