# Arbitrage Assistant – Technical Requirements

> Companion service to dynamically tune arbitrage bot parameters in real time via local IPC (HTTP/WebSocket), running on the same server as `bot_v3`.

## 1. High-Level Goals

- **Increase opportunity capture rate** by adapting thresholds and trade sizes to current market/liquidity regime.
- **Reduce noise and false positives** (untradeable or unprofitable opportunities) via smarter filters.
- **Keep execution engine simple and safe**: assistant provides *advice* (effective parameters), bot enforces hard risk checks.

## 2. System Context

- Runs as a **separate process** on the **same host** as `bot_v3`.
- Communicates over **local IPC**:
  - Primary: **WebSocket** connection from bot to assistant.
  - Fallback: **HTTP/REST** endpoint if WebSocket is unavailable.
- No direct access to private keys or signing.
- Reads:
  - Base configuration (e.g. `config.json` snapshot or schema copy).
  - Bot logs / shadow trade logs.
  - On-chain or API-based market data (via web3 provider and external APIs).
- Writes:
  - **Dynamic configuration overlay** exposed via API to `bot_v3`.

## 3. Functional Requirements

### 3.1. Dynamic Parameter Computation

Assistant must compute **effective values** for at least:

- Global knobs:
  - `PRICE_DIFFERENCE`
  - `SLIPPAGE_TOLERANCE`
  - `MIN_PROFIT_AFTER_SLIPPAGE`
  - `LIQUIDITY_THRESHOLD`
  - `DYNAMIC_LIQUIDITY_MULTIPLIER`
  - `LOW_LIQUIDITY_*` parameters
- Per-pair knobs (for each configured trading pair):
  - `enabled`
  - `minPriceDifference`
  - `minProfitAfterSlippage`
  - `liquidityThreshold`
  - `maxPoolUtilization`
  - `slippageTolerance`
  - `defaultFlashLoanAmount`
  - `maxFlashLoanAmount`
  - `lowLiquidityMode`, `lowLiquidityMultiplier` (where applicable)

The assistant computes an **overlay** (deltas vs base config) instead of rewriting the full config.

### 3.2. Market Regime Detection

- Detect and maintain a current **market regime** label, e.g.:
  - `normal`
  - `high_vol`
  - `crash`
- Inputs:
  - BTC, ETH, ARB price and volatility metrics.
  - Drawdowns over 1h / 4h windows.
  - Volume/liquidity shifts on key DEX pools.
- Output:
  - `regime` field included in dynamic overlay and pushed to bot.

### 3.3. Liquidity Profiling & Tiering

- Continuously profile pool liquidity across time:
  - Maintain a notion of **liquidity tiers**: `ultra_low`, `low`, `medium`, `high`.
  - Optionally compute **time-of-day** and **day-of-week** profiles of average spreads and liquidity.
- For each pool/pair, derive guidance for:
  - Whether low-liquidity mode should be allowed.
  - Recommended `liquidityThreshold` and `maxPoolUtilization`.
  - Minimum required profit thresholds for low-liquidity environments.

### 3.4. Per-Pair Performance Feedback

- Ingest summary data from bot logs (shadow trades and opportunities), such as:
  - How many opportunities per pair.
  - How many passed filters / failed due to:
    - Insufficient liquidity.
    - Slippage.
    - Profit thresholds.
  - Realized or simulated P&L (if available).
- Use this to:
  - Down-weight or disable consistently noisy pairs.
  - Loosen constraints for pairs with stable, profitable history.

### 3.5. API / IPC Interface to Bot

Assistant exposes a **local API** with at least:

- **WebSocket (primary)**
  - Endpoint: e.g. `ws://localhost:<PORT>/ws`.
  - Message types (JSON):
    - `config-update`: push latest dynamic overlay plus metadata.
    - `ping` / `pong`: health and liveness.
    - Optional: `metrics-update`: assistant sharing regime/analytics.
- **HTTP REST (fallback)**
  - `GET /effective-config` → current overlay.
  - `GET /health` → readiness/liveness.

The protocol must be **simple and versioned**, e.g. include `version` and `timestamp` in payloads.

## 4. Non-Functional Requirements

### 4.1. Performance

- Config updates must be **fast enough** not to bottleneck the bot:
  - Target: assistant can respond to a config request in < 50–100 ms under normal conditions.
- Adaptive intervals:
  - High-frequency: regime and liquidity tiers can update every few seconds.
  - Lower-frequency: structural parameters (e.g. enable/disable pairs) may update every few minutes.

### 4.2. Reliability & Degradation

- If assistant is **down or unreachable**:
  - Bot must continue using **last known good overlay** or pure base config.
  - Hard safety rules in bot must always remain active.
- Assistant must expose clear health endpoints and logs for:
  - Data-fetch errors (RPC, APIs).
  - Internal failures in analytics.

### 4.3. Security

- Assistant runs on same server; API bound to `localhost` by default.
- No exposure of:
  - Private keys.
  - Direct trade execution permissions.
- Use a simple **shared secret** or token if needed to prevent external access when bound to non-local interfaces.

### 4.4. Observability

- Structured logging for:
  - Regime changes and reasons.
  - Large config shifts (e.g., halving trade sizes, disabling a pair).
  - Data source status (per RPC/API).
- Optional: write periodic **snapshots** of effective config for auditability.

## 5. Data Sources

### 5.1. On-Chain Data

- Web3 RPC provider(s) for:
  - Pool reserves (liquidity, prices) on targeted DEXes.
  - Block timestamps and numbers.
- Reuse existing endpoints if possible to align with `bot_v3`.

### 5.2. External Market Data

- Optional integrations:
  - Aggregators (e.g. DEX Screener or similar) for:
    - Cross-DEX spreads.
    - Volume and volatility signals.
  - Centralized derivatives / funding APIs for BTC/ETH/majors (funding, basis).

### 5.3. Internal Data

- Logs and JSON files produced by this project, such as:
  - `shadow-trades/` directory.
  - `opportunities_v3.json` / similar.

## 6. Configuration & Deployment

- Assistant will have its own config file, e.g. `assistant.config.json`:
  - RPC endpoints.
  - External API keys (if any).
  - Thresholds for regime classification.
  - Tuning parameters for overlays.
- Deployed alongside bot using same process manager (e.g. PM2), with:
  - Separate log files.
  - Individual restart policies.

## 7. Open Questions / Future Extensions

- How much of the assistant logic should be **backtestable** vs purely online?
- Whether to implement a **learning component** (e.g. heuristic tuning) vs fixed rules initially.
- How to expose **operator controls** (manual overrides of assistant decisions).
