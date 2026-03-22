# Arbitrage Assistant – Business Logic

> Defines how the assistant decides *when and how* to adjust parameters to improve opportunity capture while controlling risk.

## 1. Objectives

- **Primary:** Increase the number of *valid* arbitrage opportunities detected and executed by `bot_v3`.
- **Secondary:** Reduce noise from untradeable or unprofitable opportunities.
- **Constraint:** Never weaken hard safety rules (liquidity floors, utilization caps, circuit breakers) enforced in the bot.

## 2. Core Concepts

### 2.1. Market Regime

- States:
  - `normal`: typical volatility and spreads.
  - `high_vol`: elevated volatility but orderly markets.
  - `crash`: large drawdowns, dislocations, and potential depegs.
- Inputs:
  - BTC, ETH, ARB price and realized volatility.
  - 1h/4h drawdowns.
  - Volume/liquidity changes on key pools.
- Use:
  - To scale aggressiveness: thresholds, slippage, trade sizes.

### 2.2. Liquidity Tier

- Tiers per pool/pair based on recent effective liquidity:
  - `ultra_low` → always disabled.
  - `low` → only via low-liquidity mode and small trades.
  - `medium` → normal behavior.
  - `high` → more aggressive within safety limits.
- Used to:
  - Adjust `liquidityThreshold`, `maxPoolUtilization`, trade sizes.

### 2.3. Pair Category

- `stable`: USDC/USDT, USDC/DAI, similar.
- `major`: WETH/USDC, WBTC/WETH, ARB/USDC, etc.
- `volatile`: GMX/USDC, WETH/LINK, RDNT, PENDLE, GRAIL.
- `meme/extreme`: PEPE and similar.

Different categories get distinct policies.

## 3. Parameter Adjustment Logic

### 3.1. Global Thresholds

- Starting from base config (`config.json`):
  - `PRICE_DIFFERENCE`
  - `MIN_PROFIT_AFTER_SLIPPAGE`
  - `LIQUIDITY_THRESHOLD`

- Logic (examples):
  - `normal` regime: use near-base values.
  - `high_vol` regime:
    - Allow slightly **lower** price difference for stables and majors.
    - Keep or raise for volatile/meme pairs.
  - `crash` regime:
    - Slightly **increase** required profit on volatile/meme pairs.
    - Increase minimum profit for low-liquidity mode.

### 3.2. Per-Pair Filters

For each pair, assistant computes effective:

- `enabled`
- `minPriceDifference`
- `minProfitAfterSlippage`
- `liquidityThreshold`
- `maxPoolUtilization`
- `slippageTolerance`
- `defaultFlashLoanAmount`, `maxFlashLoanAmount`

#### 3.2.1. Stability vs Aggressiveness

- Stable pairs (`stable`):
  - Lower `minPriceDifference` and slippage.
  - Smaller profits per trade but high frequency.
- Majors (`major`):
  - Moderate thresholds.
  - Can scale trade sizes more when liquidity and regime are favorable.
- Volatile/meme (`volatile`, `meme/extreme`):
  - Higher required `minPriceDifference` and profit.
  - Tighter utilization caps.

#### 3.2.2. Liquidity Influence

- If tier == `ultra_low`:
  - `enabled = false` or extremely strict thresholds → effectively disabled.
- If tier == `low`:
  - Allow only if explicitly flagged for low-liquidity mode.
  - Reduce trade size, increase profit thresholds.
- If tier == `high` and regime not `crash`:
  - Can reduce `minPriceDifference` slightly and allow larger trades.

### 3.3. Time-of-Day and Day-of-Week

Using liquidity/spread history:

- Identify windows where spreads are **systematically wider** (e.g. nights, weekends).
- For those windows:
  - Reduce `minPriceDifference` modestly for *stable/major* pairs.
  - Optionally throttle extreme pairs if failure rate is high.

## 4. Feedback from Bot Performance

### 4.1. Metrics Ingested

From bot logs and shadow trades:

- Per-pair statistics:
  - Opportunities detected per hour.
  - Reasons for rejection (liquidity, slippage, profit).
  - Realized or simulated profit distributions.

### 4.2. Adaptation Rules

- If a pair produces **many opportunities but almost all rejected** due to liquidity:
  - Raise `liquidityThreshold` or disable in current regime.
- If a pair has **high success rate and good profits**:
  - Consider reducing `minPriceDifference` modestly or increasing trade size, within caps.
- If a pair has **frequent large losses or near-miss slippage**:
  - Tighten slippage tolerance and/or reduce trade size.

## 5. Liquidity Handling Principles

- Never trade:
  - Below `ULTRA_LOW_LIQUIDITY_CUTOFF` (bot-level hard floor).
- Carefully trade low-liquidity pools:
  - Only with explicit low-liquidity mode and tiny utilization.
  - Require higher expected profit to compensate.
- Prefer high-liquidity pools for:
  - Larger trade sizes.
  - Lower profit-per-trade thresholds when historically safe.

## 6. Crash / Depeg Scenarios

- When regime == `crash`:
  - Increase minimum profit for all low-liquidity and volatile pairs.
  - Reduce max trade sizes.
  - Optionally disable some pair categories if historically dangerous.
- For stablecoin stress (depegs):
  - Raise priority for stable/ stable pairs where deviation is clear.
  - At the same time, apply stricter risk settings.

## 7. Human-in-the-Loop Controls

- Operator should be able to:
  - Manually freeze a pair category (assistant stops enabling it).
  - Lock certain parameters within min/max bounds.
  - Switch assistant between:
    - `off` (no overlay),
    - `advisory` (log-only),
    - `active` (push overlays to bot).

## 8. Phased Rollout of Logic

- Phase 1:
  - Implement regime-based and pair-category-based static rules.
  - Use logs to validate behaviour.
- Phase 2:
  - Add feedback loop from bot performance metrics.
  - Adjust thresholds gradually over time.
- Phase 3:
  - Introduce more advanced heuristics or simple learning mechanisms.
