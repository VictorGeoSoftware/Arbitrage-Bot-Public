# Dynamic Liquidity Threshold

**Feature:** 3.2 from IMPROVEMENT_ROADMAP_2025-11-06.md  
**Status:** ✅ Implemented (2025-11-10)  
**Complexity:** 🟡 Medium | **Impact:** 🟢 High | **Time:** 2-3 hours

---

## 📋 Overview

Dynamic Liquidity Threshold automatically calculates the minimum required pool liquidity based on the actual trade size, rather than using static thresholds. This enables:

- **Small trades** to access **small pools** (previously blocked)
- **Large trades** to require **deep pools** (better safety)
- **Optimal pool utilization** across different trade sizes

### Key Principle

```
Required Liquidity = Flash Loan Amount × Multiplier
```

**Default Multiplier:** 10x  
**Example:** 2 WETH flash loan → 20 WETH minimum pool liquidity required

---

## 🎯 Problem Solved

### Before (Static Thresholds)

```json
{
  "WETH/USDC": { "liquidityThreshold": 100 },
  "GMX/USDC": { "liquidityThreshold": 10 }
}
```

**Issues:**
- ❌ 0.5 WETH trade blocked on 50 WETH pool (unnecessarily restrictive)
- ❌ 10 WETH trade allowed on 15 WETH pool (too risky)
- ❌ One-size-fits-all approach doesn't scale

### After (Dynamic Thresholds)

```javascript
// 0.5 WETH trade → requires 5 WETH liquidity ✅
// 2 WETH trade → requires 20 WETH liquidity ✅
// 10 WETH trade → requires 100 WETH liquidity ✅
```

**Benefits:**
- ✅ Automatically scales with trade size
- ✅ Safer for large trades
- ✅ More opportunities for small trades
- ✅ No manual threshold tuning needed

---

## 🔧 Implementation Details

### Configuration (`config.json`)

```json
{
  "PROJECT_SETTINGS": {
    "DYNAMIC_LIQUIDITY_ENABLED": true,
    "DYNAMIC_LIQUIDITY_MULTIPLIER": 10,
    "LIQUIDITY_THRESHOLD": 10
  }
}
```

**Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `DYNAMIC_LIQUIDITY_ENABLED` | boolean | `true` | Enable/disable dynamic thresholds |
| `DYNAMIC_LIQUIDITY_MULTIPLIER` | number | `10` | Liquidity must be this many times the trade amount |
| `LIQUIDITY_THRESHOLD` | number | `10` | Fallback static threshold when dynamic is disabled |

### Modified Files

1. **`config.json`** - Added configuration parameters
2. **`helpers/v3Helper.js`** - Updated liquidity checking logic
3. **`bot_v3.js`** - Pass flash loan amounts to price checks
4. **`helpers/FlashLoanExecutor.js`** - Pass amounts to liquidity validation

---

## 📊 How It Works

### 1. Price Checking Phase (`calculateV3Price`)

```javascript
// bot_v3.js - Calculate estimated flash loan amount
const estimatedFlashLoanAmount = ethers.parseUnits(
  config.PROJECT_SETTINGS.DEFAULT_FLASH_LOAN_AMOUNT || '2',
  token0.decimals
)

// Pass to price checking
await checkV3Prices(pools, token0, token1, pairName, pairConfig, estimatedFlashLoanAmount)
```

```javascript
// v3Helper.js - Dynamic threshold calculation
if (DYNAMIC_LIQUIDITY_ENABLED && tradeAmount) {
  // Dynamic: liquidity must be MULTIPLIER times the trade amount
  threshold = Big(tradeAmount).times(DYNAMIC_LIQUIDITY_MULTIPLIER)
  thresholdType = 'dynamic'
} else {
  // Static: use pair-specific threshold or global fallback
  threshold = Big(pairConfig?.liquidityThreshold || LIQUIDITY_THRESHOLD)
  thresholdType = 'static'
}

if (liquidity.lt(threshold)) {
  throw new Error(`Insufficient pool liquidity (${thresholdType}): ${liquidity} < ${threshold}`)
}
```

### 2. Validation Phase (`checkPoolLiquidityForTrade`)

```javascript
// FlashLoanExecutor.js - Pass actual flash loan amount
const flashLoanAmountStr = ethers.formatUnits(amount, token0.decimals)
const liquidity1 = await checkPoolLiquidityForTrade(
  pool1, 
  amount, 
  token0, 
  token1, 
  pairConfig, 
  flashLoanAmountStr  // ← Dynamic threshold based on actual amount
)
```

---

## 📈 Impact Analysis

### Scenario 1: Small Trade on Small Pool

**Trade:** 0.5 WETH  
**Pool Liquidity:** 8 WETH

| Mode | Threshold | Result |
|------|-----------|--------|
| Static (100 WETH) | 100 WETH | ❌ Rejected (pool too small) |
| Dynamic (10x) | 5 WETH | ✅ Accepted (8 > 5) |

**Outcome:** +1 opportunity unlocked

### Scenario 2: Large Trade on Medium Pool

**Trade:** 10 WETH  
**Pool Liquidity:** 50 WETH

| Mode | Threshold | Result |
|------|-----------|--------|
| Static (10 WETH) | 10 WETH | ✅ Accepted (risky!) |
| Dynamic (10x) | 100 WETH | ❌ Rejected (safer) |

**Outcome:** Prevented risky trade (20% pool utilization)

### Scenario 3: Optimal Trade

**Trade:** 2 WETH  
**Pool Liquidity:** 100 WETH

| Mode | Threshold | Result |
|------|-----------|--------|
| Static (100 WETH) | 100 WETH | ✅ Accepted |
| Dynamic (10x) | 20 WETH | ✅ Accepted |

**Outcome:** Both modes work, but dynamic is more flexible

---

## 🎛️ Tuning the Multiplier

### Conservative (Safer, Fewer Opportunities)

```json
{
  "DYNAMIC_LIQUIDITY_MULTIPLIER": 20
}
```

- 2 WETH trade → requires 40 WETH liquidity
- Lower slippage risk
- Fewer opportunities

### Moderate (Balanced) ⭐ **RECOMMENDED**

```json
{
  "DYNAMIC_LIQUIDITY_MULTIPLIER": 10
}
```

- 2 WETH trade → requires 20 WETH liquidity
- Good balance of safety and opportunity
- Default setting

### Aggressive (More Opportunities, Higher Risk)

```json
{
  "DYNAMIC_LIQUIDITY_MULTIPLIER": 5
}
```

- 2 WETH trade → requires 10 WETH liquidity
- More opportunities
- Higher slippage risk

---

## 🔍 Monitoring & Debugging

### Startup Logs

```
────────────────────────────────────────────────────────────────────────────────
💧 Liquidity Threshold Configuration
────────────────────────────────────────────────────────────────────────────────
Mode: 🔄 DYNAMIC
Multiplier: 10x flash loan amount
Example: 2 WETH flash loan → 20 WETH minimum pool liquidity required
────────────────────────────────────────────────────────────────────────────────
```

### Error Messages

**Dynamic threshold rejection:**
```
❌ Uniswap V3: Insufficient pool liquidity (dynamic): 15.00 < 20.00 (10x trade)
```

**Static threshold rejection:**
```
❌ Uniswap V3: Insufficient pool liquidity (static): 8.00 < 10.00
```

### Liquidity Check Results

```javascript
{
  sufficient: false,
  reason: 'Below minimum liquidity threshold (dynamic: 10x)',
  liquidity: '15000000000000000000',
  liquidityFormatted: '15.00',
  threshold: '20.00',
  thresholdType: 'dynamic',
  multiplier: 10
}
```

---

## 🧪 Testing Checklist

### Pre-Testing

- [x] Configuration added to `config.json`
- [x] Code changes implemented in all files
- [x] Startup logs display dynamic threshold mode
- [x] Shadow mode enabled

### Test Scenarios

#### Test 1: Small Trade on Small Pool
- [ ] Set `DEFAULT_FLASH_LOAN_AMOUNT: "0.5"`
- [ ] Find pool with 5-10 WETH liquidity
- [ ] Verify trade is accepted (dynamic) vs rejected (static)

#### Test 2: Large Trade on Medium Pool
- [ ] Set `DEFAULT_FLASH_LOAN_AMOUNT: "10"`
- [ ] Find pool with 50-80 WETH liquidity
- [ ] Verify trade is rejected (dynamic) vs accepted (static)

#### Test 3: Multiplier Adjustment
- [ ] Test with multiplier = 5 (aggressive)
- [ ] Test with multiplier = 20 (conservative)
- [ ] Compare opportunity counts

#### Test 4: Disable Dynamic Mode
- [ ] Set `DYNAMIC_LIQUIDITY_ENABLED: false`
- [ ] Verify static thresholds are used
- [ ] Check logs show "STATIC" mode

### Validation

- [ ] Run bot for 1 hour in shadow mode
- [ ] Check logs for threshold type in error messages
- [ ] Count opportunities: dynamic vs static
- [ ] Verify no crashes or errors
- [ ] Check shadow trade logs for successful validations

---

## 📊 Expected Results

### Metrics to Track

1. **Opportunity Count**
   - Before: X opportunities/hour
   - After: Y opportunities/hour
   - Expected: +20-40% increase

2. **Pool Size Distribution**
   - Small pools (< 20 WETH): Should see more usage
   - Large pools (> 100 WETH): Usage should remain similar

3. **Validation Failures**
   - Liquidity rejections should be more intelligent
   - Fewer "pool too small" errors on small trades
   - More "pool too small" errors on large trades

---

## 🔄 Fallback Behavior

### When Dynamic Threshold is NOT Used

1. **`DYNAMIC_LIQUIDITY_ENABLED: false`** - Explicitly disabled
2. **No flash loan amount available** - Falls back to static
3. **Initial price check** - Uses estimated amount (DEFAULT_FLASH_LOAN_AMOUNT)

### Graceful Degradation

```javascript
// Always has a fallback
const threshold = DYNAMIC_LIQUIDITY_ENABLED && tradeAmount
  ? Big(tradeAmount).times(DYNAMIC_LIQUIDITY_MULTIPLIER)  // Dynamic
  : Big(pairConfig?.liquidityThreshold || LIQUIDITY_THRESHOLD)  // Static fallback
```

---

## 🚀 Next Steps

### Phase 2 Continuation

After testing this feature, proceed to:

1. **3.3 - Low-Liquidity Pool Mode** (3-4 hours)
   - Separate mode with adjusted parameters
   - Builds on dynamic thresholds
   
2. **2.3 - Add Volatile Token Pairs** (30 min)
   - GNS/USDC, MAGIC/WETH, RDNT/USDC
   - Higher margins, benefits from dynamic thresholds

3. **8.2 - Slippage Per Liquidity Tier** (1 hour)
   - Complements dynamic liquidity
   - Adjust slippage based on pool size

---

## 🐛 Troubleshooting

### Issue: All trades rejected

**Symptom:** Every pool fails liquidity check  
**Cause:** Multiplier too high or flash loan amount too large  
**Solution:** 
```json
{
  "DYNAMIC_LIQUIDITY_MULTIPLIER": 5,  // Reduce from 10
  "DEFAULT_FLASH_LOAN_AMOUNT": "1"    // Reduce from 2
}
```

### Issue: Too many risky trades

**Symptom:** High slippage, failed executions  
**Cause:** Multiplier too low  
**Solution:**
```json
{
  "DYNAMIC_LIQUIDITY_MULTIPLIER": 15  // Increase from 10
}
```

### Issue: Dynamic mode not working

**Symptom:** Logs show "static" threshold type  
**Cause:** Flash loan amount not being passed  
**Solution:** Check that `estimatedFlashLoanAmount` is calculated and passed to `checkV3Prices()`

---

## 📝 Code References

### Key Functions

- **`calculateV3Price()`** - `helpers/v3Helper.js:29`
- **`checkPoolLiquidityForTrade()`** - `helpers/v3Helper.js:149`
- **`checkV3Prices()`** - `bot_v3.js:380`
- **`processArbitrage()`** - `bot_v3.js:302`

### Configuration

- **Dynamic settings** - `config.json:16-17`
- **Static fallback** - `config.json:15`

---

**Document Version:** 1.0  
**Last Updated:** 2025-11-10  
**Author:** Cascade AI Assistant  
**Status:** ✅ Ready for Testing
