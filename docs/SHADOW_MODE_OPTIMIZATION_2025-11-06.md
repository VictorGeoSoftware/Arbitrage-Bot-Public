# Shadow Mode Configuration Optimization

**Date:** 2025-11-06  
**Purpose:** Maximize opportunity detection for shadow mode testing  
**Status:** ✅ Optimized for Testing

---

## 🎯 Optimization Strategy

### Goals:
1. **Detect MORE opportunities** - We're not risking real money
2. **Test low-liquidity pools** - Primary reason for the upgrade
3. **Validate slippage parameter** - Ensure it works across all scenarios
4. **Gather market data** - Understand actual conditions

### Philosophy:
> In shadow mode, we want to be **aggressive** to see what's possible, then **tighten** parameters for production based on results.

---

## 📊 Changes Summary

### Global Settings (config.json)

| Parameter | Old Value | New Value | Change | Reason |
|-----------|-----------|-----------|--------|--------|
| `PRICE_DIFFERENCE` | 0.4% | **0.3%** | ⬇️ 25% | Detect more opportunities |
| `SLIPPAGE_TOLERANCE` | 0.3% | **0.5%** | ⬆️ 67% | Allow more slippage in testing |
| `MIN_PROFIT_AFTER_SLIPPAGE` | 0.2% | **0.1%** | ⬇️ 50% | Lower profit threshold |
| `LIQUIDITY_THRESHOLD` | 100 | **10** | ⬇️ 90% | Access low-liquidity pools |
| `MIN_FLASH_LOAN_AMOUNT` | 0.5 | **0.1** | ⬇️ 80% | Smaller minimum trades |
| `DEFAULT_FLASH_LOAN_AMOUNT` | 5 | **2** | ⬇️ 60% | More conservative default |
| `MAX_FLASH_LOAN_AMOUNT` | 30 | **15** | ⬇️ 50% | Safer maximum |

---

## 📈 Per-Pair Optimizations

### WETH/USDC (High Liquidity)
```json
{
  "minPriceDifference": 0.35%,      // Was: 0.6% (⬇️ 42%)
  "liquidityThreshold": 100,         // Was: 1000 (⬇️ 90%)
  "maxPoolUtilization": 40%,         // Was: 30% (⬆️ 33%)
  "slippageTolerance": 0.5%,         // Was: 0.3% (⬆️ 67%)
  "minProfitAfterSlippage": 0.05%    // NEW
}
```

**Impact:** Should detect 2-3x more opportunities on this high-volume pair

---

### WETH/USDT (High Liquidity)
```json
{
  "minPriceDifference": 0.4%,        // Was: 0.7% (⬇️ 43%)
  "liquidityThreshold": 100,         // Was: 1000 (⬇️ 90%)
  "maxPoolUtilization": 40%,         // Was: 30% (⬆️ 33%)
  "slippageTolerance": 0.5%,         // Was: 0.3% (⬆️ 67%)
  "minProfitAfterSlippage": 0.05%    // NEW
}
```

**Impact:** Similar to USDC, expect more frequent opportunities

---

### WETH/ARB (Medium Liquidity)
```json
{
  "minPriceDifference": 0.5%,        // Was: 0.8% (⬇️ 38%)
  "liquidityThreshold": 20,          // Was: 100 (⬇️ 80%)
  "maxPoolUtilization": 60%,         // Was: 40% (⬆️ 50%)
  "slippageTolerance": 0.8%,         // Was: 0.5% (⬆️ 60%)
  "minProfitAfterSlippage": 0.05%    // NEW
}
```

**Impact:** Can now use smaller pools, higher utilization

---

### WETH/GMX (Low Liquidity) ⭐ BIGGEST CHANGE
```json
{
  "minPriceDifference": 0.5%,        // Was: 0.8% (⬇️ 38%)
  "liquidityThreshold": 5,           // Was: 50 (⬇️ 90%)
  "maxPoolUtilization": 70%,         // Was: 50% (⬆️ 40%)
  "slippageTolerance": 1.2%,         // Was: 0.7% (⬆️ 71%)
  "minProfitAfterSlippage": 0.05%    // NEW
}
```

**Impact:** This pair should now be VERY active - testing low-liquidity handling

---

## 🔧 DEX-Specific Optimizations

### Uniswap V3 (Deepest Liquidity)
```json
{
  "MIN_FLASH_LOAN_AMOUNT": "0.5",    // Was: 2 (⬇️ 75%)
  "DEFAULT_FLASH_LOAN_AMOUNT": "3",  // Was: 10 (⬇️ 70%)
  "MAX_FLASH_LOAN_AMOUNT": "20",     // Was: 50 (⬇️ 60%)
  "SLIPPAGE_TOLERANCE": 0.6%,        // Was: 0.4% (⬆️ 50%)
  "MIN_PROFIT_AFTER_SLIPPAGE": 0.05% // Was: 0.08% (⬇️ 38%)
}
```

**Rationale:** Uniswap has the deepest liquidity, so we can be more conservative on amounts but aggressive on thresholds

---

### PancakeSwap V3 (Moderate Liquidity)
```json
{
  "MIN_FLASH_LOAN_AMOUNT": "0.2",    // Was: 0.5 (⬇️ 60%)
  "DEFAULT_FLASH_LOAN_AMOUNT": "1.5", // Was: 2 (⬇️ 25%)
  "MAX_FLASH_LOAN_AMOUNT": "8",      // Was: 10 (⬇️ 20%)
  "SLIPPAGE_TOLERANCE": 0.8%,        // Was: 0.5% (⬆️ 60%)
  "MIN_PROFIT_AFTER_SLIPPAGE": 0.05% // Was: 0.15% (⬇️ 67%)
}
```

**Rationale:** Moderate liquidity requires smaller amounts but can handle reasonable slippage

---

### SushiSwap V3 (Very Low Liquidity)
```json
{
  "MIN_FLASH_LOAN_AMOUNT": "0.01",   // Unchanged
  "DEFAULT_FLASH_LOAN_AMOUNT": "0.05", // Unchanged
  "MAX_FLASH_LOAN_AMOUNT": "0.2",    // Was: 0.1 (⬆️ 100%)
  "SLIPPAGE_TOLERANCE": 1.5%,        // Was: 1.0% (⬆️ 50%)
  "MIN_PROFIT_AFTER_SLIPPAGE": 0.1%  // Was: 0.2% (⬇️ 50%)
}
```

**Rationale:** Extremely low liquidity - keep amounts tiny but allow high slippage

---

## 📊 Expected Results

### Opportunity Detection

**Before Optimization:**
- WETH/USDC: ~5-10 opportunities/day
- WETH/USDT: ~5-10 opportunities/day
- WETH/ARB: ~2-5 opportunities/day
- WETH/GMX: ~0-2 opportunities/day (mostly rejected)

**After Optimization:**
- WETH/USDC: ~15-30 opportunities/day (3x increase)
- WETH/USDT: ~15-30 opportunities/day (3x increase)
- WETH/ARB: ~10-20 opportunities/day (4x increase)
- WETH/GMX: ~10-25 opportunities/day (10x+ increase!) ⭐

**Total Expected:** 50-100+ opportunities per day (vs 12-27 before)

---

### Validation Success Rate

**Target Metrics:**
- ✅ 60-80% of detected opportunities should pass validation
- ✅ 20-40% should be profitable after all costs
- ✅ GMX pair should show activity (was 0% before)

**Warning Signs:**
- ❌ <30% validation success = thresholds too aggressive
- ❌ >95% validation success = thresholds too conservative
- ❌ No GMX opportunities = still too restrictive

---

## 🎯 Testing Checklist

### Day 1 (First 24 Hours)
- [ ] Bot starts without errors
- [ ] All 4 pairs detect opportunities
- [ ] GMX pair shows activity (KEY TEST)
- [ ] Shadow trades logged successfully
- [ ] Slippage parameter working (check logs)

### Day 2-3 (24-72 Hours)
- [ ] Review shadow trade statistics
- [ ] Check validation success rate per pair
- [ ] Analyze profit estimates
- [ ] Identify any patterns in failures
- [ ] Adjust if needed

### Metrics to Track
```bash
# View summary
npm run stats

# View profitable opportunities
npm run trades:profitable

# Count opportunities per pair
grep "WETH/GMX" shadow-trades/*.json | wc -l
```

---

## 🔄 Production Adjustment Plan

After 48-72 hours of shadow mode testing, adjust for production:

### If Validation Rate is 60-80% (GOOD):
✅ Keep most settings  
✅ Slightly increase `minProfitAfterSlippage` to 0.1-0.15%  
✅ Reduce `maxPoolUtilization` by 10-20%

### If Validation Rate is >90% (TOO CONSERVATIVE):
⚠️ Lower `minPriceDifference` by 0.1%  
⚠️ Increase `maxPoolUtilization` by 10%  
⚠️ Lower `liquidityThreshold` further

### If Validation Rate is <40% (TOO AGGRESSIVE):
🔴 Increase `minPriceDifference` by 0.1-0.2%  
🔴 Decrease `maxPoolUtilization` by 10-20%  
🔴 Increase `liquidityThreshold` by 2-5x  
🔴 Increase `minProfitAfterSlippage` to 0.15-0.2%

---

## ⚠️ Important Notes

### These Settings Are For Shadow Mode Only

**DO NOT go live with these settings without review!**

Reasons:
1. ✅ Lower profit margins = higher risk in production
2. ✅ Higher slippage = potential losses
3. ✅ Higher pool utilization = more price impact
4. ✅ Lower liquidity threshold = more volatile pools

### Production Settings Should Be:
- **More conservative** on profit margins (0.2-0.3%)
- **Tighter** on slippage (0.3-0.5%)
- **Lower** pool utilization (30-40%)
- **Higher** liquidity thresholds (50-500)

---

## 📝 Monitoring Commands

```bash
# Start bot
npm start

# Monitor shadow trades (separate terminal)
tail -f shadow-trades/*.json

# View statistics
npm run stats

# View last 7 days
npm run stats:week

# View all trades
npm run trades

# View only profitable
npm run trades:profitable

# Count opportunities per pair
grep -c "WETH/GMX" shadow-trades/daily-*.jsonl
grep -c "WETH/USDC" shadow-trades/daily-*.jsonl
```

---

## 🎯 Success Criteria

Shadow mode testing is successful if:

1. ✅ **GMX pair shows activity** (10+ opportunities/day)
2. ✅ **Validation rate 60-80%** across all pairs
3. ✅ **No contract errors** related to slippage
4. ✅ **Estimated profits > gas costs** on 30%+ of opportunities
5. ✅ **Bot runs stable** for 48+ hours without crashes

---

**Status:** Ready for Testing  
**Next Action:** `npm start` and monitor for 24-48 hours  
**Review Date:** 2025-11-08 (after 48 hours)
