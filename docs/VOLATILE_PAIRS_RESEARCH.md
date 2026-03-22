# Volatile Pairs Research - Arbitrum

**Date:** 2025-11-10  
**Purpose:** Identify high-volatility pairs for arbitrage opportunities  
**Status:** 🔍 Research Phase

---

## 🎯 Criteria for Volatile Pairs

1. **High volatility** - Price swings > 5% daily
2. **Good liquidity** - TVL > $500k on at least one DEX
3. **Available on multiple DEXes** - Need at least 2 for arbitrage
4. **Not scam tokens** - Established projects only

---

## 📊 Top Volatile Tokens on Arbitrum

### 1. PENDLE (Yield Trading)
**Contract:** `0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8`

**Liquidity:**
- Uniswap V3: WETH/PENDLE pool exists
- PancakeSwap V3: WETH/PENDLE pool exists
- TVL: ~$2-5M combined

**Volatility:** High (yield token, price sensitive to rates)

**Recommendation:** ✅ **ADD** - Good liquidity, established project

---

### 2. GRAIL (Camelot DEX Token)
**Contract:** `0x3d9907F9a368ad0a51Be60f7Da3b97cf940982D8`

**Liquidity:**
- Camelot: Native DEX (high liquidity)
- Uniswap V3: WETH/GRAIL pool exists
- TVL: ~$1-3M

**Volatility:** Medium-High (DEX token, sensitive to Camelot volume)

**Recommendation:** ✅ **ADD** - Native Arbitrum token, good for arb

---

### 3. MAGIC (Treasure DAO Gaming)
**Contract:** `0x539bdE0d7Dbd336b79148AA742883198BBF60342`

**Status:** ✅ **ALREADY IN CONFIG** but not enabled as a pair

**Liquidity:**
- Uniswap V3: WETH/MAGIC pool exists
- PancakeSwap V3: Limited
- TVL: ~$1-2M

**Recommendation:** ✅ **ALREADY HAVE IT** - Just need to enable monitoring

---

### 4. RDNT (Radiant Capital)
**Contract:** `0x0C4681e6C0235179ec3D4F4fc4DF3d14FDD96017`

**Status:** ✅ **ALREADY IN CONFIG** but not enabled as a pair

**Liquidity:**
- Uniswap V3: WETH/RDNT pool exists
- PancakeSwap V3: WETH/RDNT pool exists
- TVL: ~$2-4M

**Volatility:** High (lending protocol, sensitive to exploits/news)

**Recommendation:** ✅ **ADD** - Good liquidity, high volatility

---

### 5. GNS (Gains Network)
**Contract:** `0x18c11FD286C5EC11c3b683Caa813B77f5163A122`

**Status:** ✅ **ALREADY IN CONFIG** but not enabled as a pair

**Liquidity:**
- Uniswap V3: WETH/GNS pool exists
- PancakeSwap V3: Limited
- TVL: ~$1-2M

**Volatility:** Medium-High (trading protocol)

**Recommendation:** ⚠️ **MAYBE** - Lower liquidity, but worth testing

---

### 6. PEPE (Meme Coin)
**Contract:** `0x25d887Ce7a35172C62FeBFD67a1856F20FaEbB00`

**Liquidity:**
- Uniswap V3: WETH/PEPE pool exists
- PancakeSwap V3: WETH/PEPE pool exists
- TVL: ~$5-10M (high!)

**Volatility:** EXTREME (meme coin, 10-20% daily swings)

**Recommendation:** ✅ **ADD** - Highest volatility, good liquidity

---

### 7. SYN (Synapse Protocol)
**Contract:** `0x080f6aed32fc474dd5717105dba5ea57268f46eb`

**Status:** ✅ **ALREADY IN CONFIG** but not enabled as a pair

**Liquidity:**
- Uniswap V3: Limited
- SushiSwap: Better liquidity
- TVL: ~$500k-1M

**Recommendation:** ⚠️ **MAYBE** - Lower liquidity

---

## 🎯 Recommended Pairs to Add

### High Priority (Add Now)
1. **WETH/PENDLE** - Good liquidity, high volatility
2. **WETH/RDNT** - Good liquidity, high volatility
3. **WETH/PEPE** - Highest volatility, excellent liquidity
4. **WETH/GRAIL** - Native Arbitrum, good liquidity

### Medium Priority (Test Later)
5. **WETH/GNS** - Medium liquidity
6. **WETH/SYN** - Lower liquidity

---

## 📋 Configuration Template

### For High Volatility Pairs
```json
{
  "name": "WETH/PENDLE",
  "enabled": true,
  "token0": "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
  "token1": "0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8",
  "minPriceDifference": 1.0,        // Higher threshold (volatile = risky)
  "liquidityThreshold": 10,
  "maxPoolUtilization": 60,
  "slippageTolerance": 1.5,         // Higher slippage (volatile)
  "minProfitAfterSlippage": 0.3,    // Higher minimum profit
  "defaultFlashLoanAmount": "0.2",  // Smaller amounts (risky)
  "maxFlashLoanAmount": "2",
  "notes": "High volatility yield token - expect large spreads"
}
```

---

## ⚠️ Risk Considerations

### 1. Higher Slippage
Volatile tokens = price moves fast = more slippage
- **Solution:** Higher `slippageTolerance` (1.5-2%)

### 2. Larger Spreads Needed
Gas costs are fixed, need bigger spreads to profit
- **Solution:** Higher `minPriceDifference` (1-2%)

### 3. Smaller Trade Sizes
Volatile = risky, don't want to get stuck
- **Solution:** Lower `defaultFlashLoanAmount` (0.2-0.5 WETH)

### 4. Pool Liquidity Changes Fast
Volatile tokens = liquidity can disappear quickly
- **Solution:** Lower `maxPoolUtilization` (50-60%)

---

## 📊 Expected Impact

### Current Setup (11 pairs)
- Mostly stable pairs (WETH/USDC, WETH/USDT, etc.)
- Low volatility = fewer opportunities
- Opportunities: ~1-2 per hour

### After Adding Volatile Pairs (15-17 pairs)
- Mix of stable + volatile
- Volatile pairs = more frequent opportunities
- Expected opportunities: ~5-10 per hour
- Higher profit potential per trade

---

## 🎯 Implementation Plan

### Phase 1: Add High Priority (Now)
1. Add WETH/PENDLE
2. Add WETH/RDNT
3. Add WETH/PEPE
4. Add WETH/GRAIL

**Time:** 15 minutes  
**Risk:** Low (just config)

### Phase 2: Test & Monitor (1-2 days)
1. Run in shadow mode
2. Monitor for opportunities
3. Check profitability
4. Adjust thresholds if needed

### Phase 3: Add Medium Priority (Later)
1. Add WETH/GNS if Phase 1 works well
2. Add WETH/SYN if needed

---

## 🔍 Token Addresses (Verified)

```javascript
"PENDLE": "0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8",
"GRAIL": "0x3d9907F9a368ad0a51Be60f7Da3b97cf940982D8",
"PEPE": "0x25d887Ce7a35172C62FeBFD67a1856F20FaEbB00",
"RDNT": "0x0C4681e6C0235179ec3D4F4fc4DF3d14FDD96017",  // Already in config
"GNS": "0x18c11FD286C5EC11c3b683Caa813B77f5163A122",   // Already in config
"MAGIC": "0x539bdE0d7Dbd336b79148AA742883198BBF60342", // Already in config
"SYN": "0x080f6aed32fc474dd5717105dba5ea57268f46eb"   // Already in config
```

---

## ✅ Next Steps

1. Add token addresses to `COMMON_TOKENS`
2. Add to `TOKEN_FILTER` whitelist
3. Add trading pairs to `TRADING_PAIRS`
4. Restart bot
5. Monitor for opportunities

---

**Document Version:** 1.0  
**Created:** 2025-11-10  
**Status:** 🔍 Research Complete - Ready to Implement
