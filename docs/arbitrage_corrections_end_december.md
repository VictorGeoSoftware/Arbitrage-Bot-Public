# Arbitrage Bot – Corrections & New Features (End of December)

This document summarizes the new features and corrections implemented across the bot and the Assistant-driven dynamic configuration system during the end-of-December stabilization/optimization work.

---

## 1) Core execution / profitability correctness

### 1.1 Fee-aware opportunity selection (fixes false ROUTE rejects)
- **Problem**
  - The bot could select buy/sell pools based on raw price extrema (min buy price, max sell price) without considering the combined DEX fees.
  - This produced “phantom” opportunities where the reported spread looked good, but the selected route was not actually profitable after fees.
- **Fix**
  - Made opportunity selection **fee-aware** by evaluating all buy/sell pool combinations and choosing the route with the best **net spread after fees** (heuristic).
  - Applied the same logic to multi-fee arbitrage search.
- **Files**
  - `Bot/services/DexManager.js`

### 1.2 RouteValidator now uses Assistant/DynamicConfig effective config
- **Problem**
  - `RouteValidator` was reading static `config.json`, so Assistant overlays and live tuning were not applied to the route profitability math.
- **Fix**
  - Switched to `dynamicConfig.getConfig()`.
  - Fixed a follow-on bug where `validateToken()` referenced an undefined `config` variable after the change.
- **Files**
  - `Bot/helpers/RouteValidator.js`

---

## 2) Quoter compatibility and validation fixes

### 2.1 Support for Quoter struct ABI variant (UniswapV3 forks)
- **Problem**
  - Some Uniswap V3 forks (notably PancakeSwap V3 on Arbitrum) use a struct-based QuoterV2 ABI; calling the classic signature can revert with empty data.
- **Fix**
  - Added support for a struct-based QuoterV2 contract instance.
  - Improved quoter version detection and added fallback logic in `getQuote()`.
- **Files**
  - `Bot/adapters/UniswapV3Adapter.js`

### 2.2 FlashLoanExecutor: always use adapter-level quoting (fee-aware)
- **Problem**
  - Quoter validation sometimes directly called quoter contracts, which can fail on ABI mismatches and also ignored adapter-specific nuances.
- **Fix**
  - Updated quoter validation to use `adapter.getQuote()` wherever possible and to pass the explicit fee parameter.
- **Files**
  - `Bot/helpers/FlashLoanExecutor.js`

### 2.3 FlashLoanExecutor: fix `fee1 is not defined` ReferenceError
- **Problem**
  - Shadow validation produced QUOTER-stage failures due to a `ReferenceError` (`fee1 is not defined`), causing incorrect rejection reasons.
- **Fix**
  - Defined `fee1`/`fee2` from the existing `fees` array inside `validateFlashLoanArbitrage`.
- **Files**
  - `Bot/helpers/FlashLoanExecutor.js`

---

## 3) Logging & diagnostics improvements

### 3.1 Failed opportunity snapshots now include actionable route details
- **Problem**
  - Failed opportunity snapshots were missing critical context (buy/sell DEX names, fee tiers), making THRESHOLD/ROUTE/LIQUIDITY debugging difficult.
- **Fix**
  - Propagated buy/sell DEX and fee bps through funnel rejection tracking and snapshot logging for:
    - THRESHOLD
    - ROUTE
    - LIQUIDITY
- **Files**
  - `Bot/services/ArbitrageFunnelTracker.js`
  - `Bot/bot_v3.js`

### 3.2 FailedOpportunityLogger: BigInt-safe JSON serialization
- **Problem**
  - Snapshot writing could crash when serializing objects containing `BigInt` values.
- **Fix**
  - Added a `JSON.stringify` replacer converting `bigint` to string.
- **Files**
  - `Bot/helpers/FailedOpportunityLogger.js`

---

## 4) Assistant / DynamicConfig integration

### 4.1 dexConfigLoader uses DynamicConfig effective config
- **Problem**
  - DEX config resolution (overrides + defaults) was tied to static config, preventing Assistant-driven tuning from affecting route constraints.
- **Fix**
  - Updated loader to use DynamicConfig (effective config) rather than static `config.json`.
- **Files**
  - `helpers/dexConfigLoader.js`

### 4.2 Assistant-driven per-pair thresholds apply at runtime
- **Behavior**
  - The bot refreshes the effective per-pair config on each event via `dynamicConfig.getPairConfig(pairName)`.
  - This ensures Assistant-driven changes to per-pair parameters (like `minPriceDifference`) are applied without restart.
- **Files**
  - `Bot/bot_v3.js` (`eventHandlerUnified`)
  - `Bot/helpers/DynamicConfig.js`

---

## 5) New feature: dynamic minSpread for opportunity discovery (below 0.05% support)

### 5.1 Make `minSpread` dynamic and Assistant-driven
- **Problem**
  - Opportunity discovery used a hardcoded `minSpread: 0.05`, preventing the bot from even considering opportunities below 0.05% spread (important for tight pairs like WBTC/WETH).
- **Fix**
  - Compute the effective per-pair threshold (including gas/pair multipliers) **before** calling `dexManager.findArbitrageOpportunity`.
  - Use that computed value as `minSpread`.
  - Optional per-pair `minSpread` (if provided in config/overlay) is treated as a more-permissive cap: `min(minSpreadOverride, minThreshold)`.
- **Files**
  - `Bot/bot_v3.js`

---

## 6) Configuration adjustments (operational tuning)

### 6.1 DEX overrides tuned to avoid overly strict profit gating
- **Change**
  - Lowered `MIN_PROFIT_AFTER_SLIPPAGE` for Uniswap V3 and PancakeSwap V3 overrides to reduce false negatives from strict per-DEX constraints.
- **Files**
  - `dex-overrides.json`

### 6.2 Expanded enabled trading pairs (coverage improvement)
- **Change**
  - Enabled additional cross-DEX candidate pairs to expand opportunity surface area.
- **Files**
  - `config.json`

---

## 7) Analytics DB consistency note (process guidance)

### 7.1 Local `analytics.db` corruption prevention guidance
- **Issue**
  - Copying a live SQLite DB (especially in WAL mode) can lead to apparent corruption / inconsistent local reads.
- **Guidance**
  - Use SQLite `.backup` on the server to create a consistent snapshot, then copy that snapshot.

---

## Quick checklist: what to validate after deployment

- **QUOTER**
  - QUOTER failures should no longer show `fee1 is not defined`.
  - PancakeSwap V3 should quote via the correct ABI path (legacy or struct-based fallback).

- **THRESHOLD**
  - If the Assistant lowers `minPriceDifference` below 0.05% for a pair, the bot should still detect opportunities (dynamic `minSpread`).

- **ROUTE/PROFITABILITY**
  - ROUTE rejects should be less dominated by fee-misattribution.
  - Failed snapshots should include buy/sell DEX + fee bps for faster debugging.
