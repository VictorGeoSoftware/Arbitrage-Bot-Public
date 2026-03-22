# Per-Pair Flash Loan Configuration

**Date:** 2025-11-10  
**Issue:** WETH/USDT pools rejected due to insufficient liquidity  
**Solution:** Per-pair flash loan amounts + lower global defaults  
**Status:** ✅ Implemented

---

## 🔍 Problem Analysis

### Original Issue
```
❌ Insufficient pool liquidity (dynamic): 26472358027824698.00 < 20000000000000000000.00 (10x trade)
```

**Translation:**
- Pool liquidity: **0.026 WETH** (~$80)
- Required: **20 WETH** (~$60,000)
- Calculation: 2 WETH (default) × 10 (multiplier) = 20 WETH

**Root Cause:** One-size-fits-all flash loan amount doesn't work for pools of different sizes.

---

## ✅ Solution Implemented

### 1. Lower Global Defaults

**Changed in `config.json`:**
```json
"MIN_FLASH_LOAN_AMOUNT": "0.001",      // Was: "0.1"
"DEFAULT_FLASH_LOAN_AMOUNT": "0.1",    // Was: "2"
"MAX_FLASH_LOAN_AMOUNT": "15",         // Unchanged
```

**Impact:** Fallback for pairs without specific config is now more conservative.

---

### 2. Per-Pair Flash Loan Amounts

**Added to each trading pair:**
```json
{
  "name": "WETH/USDT",
  "defaultFlashLoanAmount": "0.002",  // ← NEW
  "maxFlashLoanAmount": "0.05"        // ← NEW
}
```

---

## 📊 Configuration by Pair

### Tiny Pools (Micro Trades)
```json
{
  "name": "WETH/USDT",
  "defaultFlashLoanAmount": "0.002",  // 0.002 WETH = ~$6
  "maxFlashLoanAmount": "0.05",       // 0.05 WETH = ~$150
  "notes": "TINY POOLS! Pool liquidity ~0.026 WETH"
}
```

**Calculation:**
- 0.002 WETH × 10 = **0.02 WETH required**
- Pool has 0.026 WETH → **✅ PASSES!**

---

### Small Pools (Small Trades)
```json
{
  "name": "WETH/GMX",
  "defaultFlashLoanAmount": "0.3",    // 0.3 WETH = ~$900
  "maxFlashLoanAmount": "3"           // 3 WETH = ~$9,000
}
```

---

### Medium Pools (Normal Trades)
```json
{
  "name": "WETH/ARB",
  "defaultFlashLoanAmount": "0.5",    // 0.5 WETH = ~$1,500
  "maxFlashLoanAmount": "5"           // 5 WETH = ~$15,000
}
```

---

### Large Pools (Big Trades)
```json
{
  "name": "WETH/USDC",
  "defaultFlashLoanAmount": "1.0",    // 1 WETH = ~$3,000
  "maxFlashLoanAmount": "10"          // 10 WETH = ~$30,000
}
```

---

### Very Large Pools (Maximum Trades)
```json
{
  "name": "WBTC/WETH",
  "defaultFlashLoanAmount": "2.0",    // 2 WETH = ~$6,000
  "maxFlashLoanAmount": "15"          // 15 WETH = ~$45,000
}
```

---

## 🔧 Code Changes

### 1. FlashLoanService Updated

**File:** `/services/FlashLoanService.js`

**Before:**
```javascript
getEstimatedAmount(token) {
  const amount = ethers.parseUnits(this.defaultAmount, token.decimals)
  return amount
}
```

**After:**
```javascript
getEstimatedAmount(token, pairConfig = null) {
  // Use pair-specific default if available, otherwise global default
  const defaultAmount = pairConfig?.defaultFlashLoanAmount || this.defaultAmount
  const amount = ethers.parseUnits(defaultAmount, token.decimals)
  return amount
}
```

---

### 2. Bot Updated to Pass Config

**File:** `/bot_v3.js`

**Before:**
```javascript
const estimatedFlashLoanAmount = flashLoanService.getEstimatedAmount(_token0)
```

**After:**
```javascript
const estimatedFlashLoanAmount = flashLoanService.getEstimatedAmount(_token0, _pairConfig)
```

---

## 📈 Expected Results

### Before (WETH/USDT)
```
❌ Insufficient pool liquidity (dynamic): 0.026 < 20.00 (10x trade)
📊 Successfully fetched 0 prices
❌ Need at least 2 working V3 pools for arbitrage
```

### After (WETH/USDT)
```
✅ Uniswap V3: 3085.123456 WETH/USDT
✅ PancakeSwap V3: 3086.789012 WETH/USDT
📊 Successfully fetched 2 prices
🎯 Potential V3 Arbitrage Direction...
```

---

## 🎯 Benefits

### 1. Flexible Pool Coverage
- **Tiny pools:** Can now be traded (0.002 WETH)
- **Large pools:** Still use optimal amounts (2 WETH)
- **Each pair optimized:** Based on actual pool size

### 2. Better Risk Management
- Small pools = small risk
- Large pools = larger trades
- Proportional to liquidity

### 3. More Opportunities
- Previously rejected pools now tradeable
- WETH/USDT can now be monitored
- More pairs = more arbitrage chances

---

## 🧪 Testing

### Test 1: Verify Config Loaded
```bash
# Restart bot and check logs
node bot_v3.js

# Look for:
🔧 Initializing FlashLoanService...
✅ FlashLoanService initialized
```

### Test 2: Check WETH/USDT
Wait for WETH/USDT swap event and verify:
```
📊 Fetching prices in parallel for WETH/USDT...
✅ Uniswap V3: [price]
✅ PancakeSwap V3: [price]
```

### Test 3: Verify Different Amounts
Check that different pairs use different amounts:
- WETH/USDT: ~0.002 WETH
- WETH/ARB: ~0.5 WETH
- WBTC/WETH: ~2.0 WETH

---

## 📊 Configuration Summary

| Pair | Default Amount | Max Amount | Pool Size | Required (10x) |
|------|----------------|------------|-----------|----------------|
| WETH/USDT | 0.002 WETH | 0.05 WETH | ~0.026 WETH | 0.02 WETH ✅ |
| WETH/GMX | 0.3 WETH | 3 WETH | Medium | 3 WETH |
| WETH/ARB | 0.5 WETH | 5 WETH | Medium | 5 WETH |
| WETH/USDC | 1.0 WETH | 10 WETH | Large | 10 WETH |
| WBTC/WETH | 2.0 WETH | 15 WETH | Very Large | 20 WETH |

---

## 🔍 How It Works

### Flow
1. **Swap event detected** for WETH/USDT
2. **Bot calls** `flashLoanService.getEstimatedAmount(WETH, pairConfig)`
3. **Service checks** `pairConfig.defaultFlashLoanAmount`
4. **Finds** "0.002" for WETH/USDT
5. **Calculates** 0.002 WETH × 10 = 0.02 WETH required
6. **Pool has** 0.026 WETH → **✅ PASSES!**
7. **Prices fetched** successfully
8. **Arbitrage detected** if spread exists

---

## 💡 Future Enhancements

### 1. Dynamic Per-Pair Multipliers
Instead of global 10x, allow per-pair:
```json
{
  "name": "WETH/USDT",
  "defaultFlashLoanAmount": "0.002",
  "dynamicLiquidityMultiplier": 5  // ← Less strict for tiny pools
}
```

### 2. Auto-Adjust Based on Pool Size
Monitor pool liquidity and auto-adjust flash loan amounts:
```javascript
if (poolLiquidity < 0.1) {
  defaultAmount = "0.001"
} else if (poolLiquidity < 1) {
  defaultAmount = "0.1"
} else {
  defaultAmount = "1.0"
}
```

### 3. Historical Performance Tracking
Track which amounts work best for each pair and optimize over time.

---

## 🚨 Important Notes

### 1. Profitability
Smaller trades = smaller profits. WETH/USDT with 0.002 WETH:
- Gross profit: 0.002 WETH × 0.3% = 0.000006 WETH (~$0.02)
- Gas cost: ~$0.10
- **Net: Likely unprofitable** ❌

**Solution:** Increase `minPriceDifference` for tiny pools:
```json
{
  "name": "WETH/USDT",
  "minPriceDifference": 2.0,  // Need 2% spread for profitability
  "defaultFlashLoanAmount": "0.002"
}
```

### 2. Gas Costs
Fixed gas cost (~$0.10) makes tiny trades unprofitable unless spread is huge.

### 3. Monitoring
Watch shadow trades for WETH/USDT to see if any are actually profitable.

---

## ✅ Checklist

- [x] Lower global defaults
- [x] Add per-pair flash loan amounts
- [x] Update FlashLoanService to use pair config
- [x] Update bot to pass pair config
- [x] Test configuration loads
- [ ] Monitor WETH/USDT for opportunities
- [ ] Adjust minPriceDifference if needed
- [ ] Track profitability of small trades

---

## 🎯 Next Steps

### Immediate
1. Restart bot with new config
2. Monitor WETH/USDT events
3. Check if prices are fetched successfully

### This Week
1. Monitor shadow trades for tiny pools
2. Adjust `minPriceDifference` if unprofitable
3. Consider disabling truly tiny pools if no opportunities

### Future
1. Implement dynamic multipliers per pair
2. Add auto-adjustment based on pool size
3. Track historical performance

---

**Document Version:** 1.0  
**Created:** 2025-11-10  
**Status:** ✅ Implemented & Ready for Testing
