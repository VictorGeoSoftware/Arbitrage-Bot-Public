# Arbitrage Assistant – Architecture Overview

> High-level view of how the new assistant service and existing bot interact.

## 1. Components

- **Arbitrage Bot (`bot_v3`)**
  - Existing execution engine: discovers routes, simulates, validates, and executes (or shadow-executes) arbitrage.
  - Enforces strict safety rules around liquidity, slippage, and utilization.

- **Arbitrage Assistant (new service)**
  - Runs alongside the bot on the same server.
  - Analyzes markets, liquidity, and bot performance.
  - Produces dynamic configuration overlays and sends them to the bot.

## 2. Communication Pattern

- **Primary channel:** WebSocket (assistant as server, bot as client).
  - Assistant hosts `ws://localhost:<PORT>/ws`.
  - Bot connects, subscribes to `config-update` messages.

- **Fallback channel:** HTTP (assistant as server, bot as client).
  - Assistant exposes `GET /effective-config` for pull-based access.
  - Bot polls periodically if WS is unavailable.

- Both channels use:
  - JSON messages with version, timestamp, and payload.
  - Simple schemas to minimize coupling.

## 3. Configuration Flow

1. **Base config**
   - Defined in `config.json` within the bot project.
2. **Dynamic overlay**
   - Calculated by the assistant based on:
     - Market regime.
     - Liquidity tiers.
     - Pair categories.
     - Bot performance metrics.
3. **Effective config**
   - Bot merges base config + overlay via DynamicConfig helper.
   - All trading logic uses this effective configuration.

## 4. Data Flow Summary

- **From bot to assistant:**
  - Shadow trade logs and opportunity logs.
  - (Optionally) aggregated metrics or push events.

- **From external world to assistant:**
  - On-chain data via RPC.
  - External APIs for prices, volatility, funding, etc.

- **From assistant to bot:**
  - Dynamic parameter overlays.
  - Regime annotations and potentially hints/metadata.

## 5. Responsibilities Split

- **Bot:**
  - Deterministic, safety-first execution.
  - Unaware of analytics internals; just consumes effective params.

- **Assistant:**
  - Analytics, heuristics, and adaptation.
  - No direct trade execution or signing.

## 6. Evolution Path

- Start with simple rules and static heuristics.
- Iterate towards more advanced analytics and feedback-driven adjustment.
- Always keep the interface between bot and assistant stable and minimal.
