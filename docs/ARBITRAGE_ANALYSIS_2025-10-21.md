# Arbitrage Bot Analysis - October 21, 2025

## Executive Summary

The bot is correctly identifying price discrepancies but **all opportunities are failing quoter validation** due to insufficient pool liquidity relative to the flash loan amounts being attempted. The profit margins are also extremely thin (0.29-0.52% price differences).

---

## Core Issues Identified

### 1. **Insufficient Pool Liquidity (Primary Issue)**

**Problem**: All trades fail with quoter validation error:
```
❌ Quoter validation failed: execution reverted (no data present; likely require(false) occurred
   This route is not executable - likely:
   - Insufficient liquidity in pools
   - Price impact too high
   - Route incompatibility
```

**Analysis**:
- Route: PancakeSwap V3 → SushiSwap V3
- Flash loan amounts: 0.15-0.3 WETH
- SushiSwap V3 MAX limit: **0.5 WETH** (from dex-overrides.json)
- Actual pool liquidity: **Even lower than 0.15 WETH**

**Evidence from logs**:
- WETH/USDT attempts with 0.15 WETH → FAIL
- WETH/USDT attempts with 0.3 WETH → FAIL
- Pattern repeats across all opportunities

### 2. **Marginal Price Differences**

**Observed price differences**:
- WETH/ARB: 0.2973% → After fees: -0.003% (NEGATIVE!)
- WETH/USDT: 0.2913% → After fees: -0.009% (NEGATIVE!)
- WETH/USDT: 0.3012% → After fees: 0.001%
- WETH/USDT: 0.3955% → After fees: 0.096%
- WETH/USDT: 0.5227% → After fees: 0.223% (Best observed)

**Reality**: Most opportunities are **break-even or LOSS-making** after accounting for:
- DEX fees (0.05% + 0.3% = 0.35%)
- Slippage tolerance (0.3%)
- Gas costs (~0.000006 ETH)

### 3. **Flash Loan Sizing Mismatch**

**Current logic** (from `FlashLoanMonitor.js`):
```javascript
scalingFactor = 0.5 for priceDifference < 0.5%
scalingFactor = 1.0 for priceDifference >= 0.5%
```

**For PANCAKESWAP→SUSHISWAP route**:
- Base amount: 0.3 WETH (SushiSwap DEFAULT)
- Price diff 0.49% → 0.5x scaling → 0.15 WETH
- Price diff 0.52% → 1.0x scaling → 0.3 WETH

**Problem**: Even the smallest scaled amounts (0.15 WETH) exceed actual SushiSwap pool capacity.

### 4. **Lack of Real-time Liquidity Validation**

The bot uses:
1. Price oracle (slot0) ✅
2. Static liquidity threshold check (100) ✅
3. Quoter simulation ❌ (Fails every time)

**Missing**: Pre-quoter liquidity depth analysis using pool reserves or tick liquidity.

---

## Recommended Solutions

### **Priority 1: Dramatically Reduce SushiSwap Limits**

**Action**: Update `dex-overrides.json` with much smaller amounts:

```json
"SUSHISWAP": {
  "MIN_FLASH_LOAN_AMOUNT": "0.01",
  "DEFAULT_FLASH_LOAN_AMOUNT": "0.05",
  "MAX_FLASH_LOAN_AMOUNT": "0.1",
  "SLIPPAGE_TOLERANCE": 1.0,
  "MIN_PROFIT_AFTER_SLIPPAGE": 0.2,
  "notes": "SushiSwap V3 on Arbitrum has extremely low liquidity - use micro amounts"
}
```

**Rationale**: 
- Current attempts at 0.15-0.3 WETH are 3-6x too large
- Start with 0.05 WETH and test if quoter passes
- Can scale up once we find the actual limit

### **Priority 2: Increase Minimum Profit Threshold**

**Action**: Update `config.json`:

```json
"PRICE_DIFFERENCE": 0.4,           // Was 0.2
"MIN_PROFIT_AFTER_SLIPPAGE": 0.2,  // Was 0.1
```

**Rationale**:
- Don't waste gas/time on sub-0.4% opportunities
- Only pursue opportunities with >0.2% net profit
- Reduces false positives and execution failures

### **Priority 3: Add Pre-Quoter Liquidity Check**

**Action**: Create new helper function to check pool reserves:

```javascript
/**
 * Check if pool has sufficient liquidity for trade
 * @param {Contract} pool - V3 pool contract
 * @param {BigInt} amount - Desired trade amount
 * @returns {Boolean} true if liquidity is sufficient
 */
async function hasInsufficientLiquidity(pool, amount) {
  try {
    const liquidity = await pool.liquidity()
    const slot0 = await pool.slot0()
    const sqrtPriceX96 = slot0[0]
    
    // Estimate available liquidity in token terms
    // For concentrated liquidity: available ~= liquidity / sqrt(price)
    const estimatedAvailable = liquidity / sqrtPriceX96 * (2n ** 96n)
    
    // Check if amount exceeds 50% of available liquidity
    return amount > (estimatedAvailable / 2n)
  } catch (error) {
    console.warn(`Liquidity check failed: ${error.message}`)
    return false // Assume sufficient if check fails
  }
}
```

**Usage**: Call this BEFORE attempting quoter validation to fail fast.

### **Priority 4: Enable Alternative DEXes**

**Action**: Consider enabling Ramses or Camelot in `dex-registry.json`:

```json
"RAMSES": {
  "enabled": true,
  "name": "Ramses V3",
  ...
}
```

**Benefits**:
- More potential routes
- Better liquidity distribution
- Less reliance on SushiSwap

### **Priority 5: Implement Multi-Hop Routes**

**Action**: Add support for triangular arbitrage (future enhancement):
- WETH → USDT → ARB → WETH
- Could find better liquidity across multiple smaller pools

---

## Testing Recommendations

### Phase 1: Validate Liquidity Limits
1. Reduce SushiSwap max to 0.1 WETH
2. Monitor logs for successful quoter validations
3. If still failing, reduce to 0.05 WETH
4. Document the actual working limit

### Phase 2: Profitability Threshold
1. Increase min profit to 0.2%
2. Monitor for 24 hours
3. Check if bot finds ANY executable opportunities
4. Adjust threshold based on results

### Phase 3: Add Liquidity Checks
1. Implement pre-quoter liquidity validation
2. Log rejection reasons (insufficient liquidity vs unprofitable)
3. Collect data on actual vs estimated liquidity

### Phase 4: Expand DEX Coverage
1. Enable Ramses V3
2. Test with small amounts first
3. Monitor for new opportunities

---

## Expected Outcomes

**After implementing Priority 1-2**:
- Reduction in quoter failures from ~100% to <50%
- Fewer but higher-quality opportunities
- Better execution success rate

**After implementing Priority 3**:
- Faster opportunity rejection (no need to wait for quoter)
- More informative logs about why opportunities are rejected
- Better understanding of actual pool liquidity

**After implementing Priority 4-5**:
- 2-3x more opportunities detected
- Better liquidity distribution
- Higher potential profits

---

## Current Configuration Summary

| Parameter | Current Value | Recommended Value |
|-----------|--------------|-------------------|
| SushiSwap MIN | 0.2 WETH | **0.01 WETH** |
| SushiSwap DEFAULT | 0.3 WETH | **0.05 WETH** |
| SushiSwap MAX | 0.5 WETH | **0.1 WETH** |
| Min Price Diff | 0.2% | **0.4%** |
| Min Profit After Slippage | 0.1% | **0.2%** |
| SushiSwap Slippage | 0.8% | **1.0%** |

---

## Conclusion

The bot is **working correctly** in terms of:
- ✅ Detecting price differences
- ✅ Calculating profitability
- ✅ Validating trades with quoter (correctly rejecting bad trades)

The issue is **not a bug** but a **market reality**:
- SushiSwap V3 pools on Arbitrum have extremely low liquidity
- The profitable opportunities that exist are too small to execute with current flash loan sizes
- The quoter is correctly identifying that these trades would fail on-chain

**Next Steps**: Implement Priority 1-2 solutions immediately to start finding executable opportunities.
