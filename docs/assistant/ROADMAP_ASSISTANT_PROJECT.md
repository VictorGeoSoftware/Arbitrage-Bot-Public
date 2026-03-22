# Arbitrage Assistant – Project Roadmap

> High-level plan to design, build, and integrate the arbitrage assistant service.

## Phase 0 – Design & Validation (You Are Here)

- **Goal:** Clearly specify requirements and integration points before writing any code.
- **Deliverables:**
  - Technical requirements document.
  - Business logic document.
  - Roadmap document (this file).
  - Integration requirements for existing bot.

## Phase 1 – Minimal Viable Assistant (MVA)

### 1.1. Project Setup

- Create independent project/repo: `arbitrage-assistant`.
- Initialize:
  - Package manager and dependencies.
  - Basic configuration file (e.g. `assistant.config.json`).
  - Logging and environment handling.

### 1.2. Local API Skeleton

- Implement basic process with:
  - `GET /health` HTTP endpoint.
  - WebSocket endpoint (e.g. `/ws`) that accepts connections.
  - Simple `config-update` message type.
- Implement static (hard-coded) overlay to prove:
  - Bot can connect.
  - Bot can consume and apply overlay.

### 1.3. Bot Integration v1

- Update current project to:
  - Add a **DynamicConfig** layer to merge base `config.json` with assistant overlay.
  - Implement WebSocket client and HTTP fallback.
  - Handle assistant unavailability gracefully (fallback to base config).
- Add logging in bot to show:
  - When overlay is applied.
  - Effective parameters in use.

**Exit Criteria:**
- Bot successfully runs with assistant-connected overlay (even if overlay is static).

## Phase 2 – Regime & Liquidity Awareness

### 2.1. Regime Detection Engine

- Implement market regime module:
  - Fetch BTC, ETH, ARB price data from chosen sources.
  - Compute basic realized volatility and drawdown metrics.
  - Classify regime into `normal`, `high_vol`, `crash`.
- Expose regime in overlay payload and logs.

### 2.2. Liquidity Tiering & Pool Policy

- Implement liquidity profiler:
  - Reuse/extend pool data logic compatible with bot.
  - Assign liquidity tiers per pair (ultra_low, low, medium, high).
- Define mapping from tier + regime + pair category to:
  - `liquidityThreshold`, `maxPoolUtilization` adjustments.
  - `minPriceDifference`, `minProfitAfterSlippage`, trade size adjustments.

### 2.3. Dynamic Overlay v1

- From regime + liquidity tiers + pair category, compute a first version of:
  - Per-pair effective thresholds and sizes.
- Push overlay periodically to bot via WebSocket and/or respond to bot polling.

**Exit Criteria:**
- Bot shows different effective configs under different synthetic regimes/liquidity states.

## Phase 3 – Feedback Loop from Bot Performance

### 3.1. Metrics Ingestion

- Define input format for bot statistics (file or HTTP push):
  - Opportunities per pair and reasons for rejection.
  - Shadow trade outcomes and P&L (when available).
- Implement parser to turn these into structured metrics.

### 3.2. Adaptive Policy Updates

- Implement heuristic updates such as:
  - Disable or tighten settings for pairs with high failure rates.
  - Loosen constraints for consistent winners within safe limits.
- Add safeguards:
  - Min/max bounds per parameter.
  - Max rate-of-change over time.

### 3.3. Monitoring & Operator Controls

- Simple operator interface (CLI or config flags) to:
  - Freeze categories or pairs.
  - Switch modes: off / advisory / active.

**Exit Criteria:**
- Assistant reacts to real performance data and logs its decisions clearly.

## Phase 4 – Advanced Features (Optional)

- Integrate derivatives/funding/basis signals.
- Trend and time-of-day models for spreads.
- Multi-asset correlation and crash signal modules.
- Smarter learning/tuning mechanisms.

## Phase 5 – Hardening & Production

- Add comprehensive logging, metrics, and alerting.
- Implement backtesting hooks (offline mode) to replay historical data.
- Tighten security and resource limits.
- Document operational runbooks:
  - How to roll out config changes.
  - How to debug anomalies.

## Dependencies & Risks

- Availability and quality of external data sources (RPC, APIs).
- Risk of overfitting thresholds to short-term behaviour.
- Ensuring bot remains safe and functional if assistant misbehaves or is offline.
