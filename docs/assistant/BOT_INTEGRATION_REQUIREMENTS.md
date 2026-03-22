# Arbitrage Assistant – Integration Requirements for Existing Bot

> Describes changes and features required in this project to work smoothly with the external `arbitrageAssistant` service.

## 1. Dynamic Configuration Layer

### 1.1. Base + Overlay Model

- Keep `config.json` as the **base configuration** under version control.
- Introduce a **dynamic overlay** concept:
  - In-memory representation or optional `dynamic-config.json` view.
  - Overlay only contains fields that differ from base.
- At runtime, bot uses **merged config**:
  - `effectiveConfig = merge(baseConfig, overlayConfig)` with well-defined precedence.

### 1.2. Access Pattern Changes

- Replace direct reads of `config.json` values with calls to a central `Config` / `DynamicConfig` helper:
  - Ensures all modules see updated parameters consistently.
  - Simplifies future changes to how overlays are applied.

## 2. IPC Client for Assistant

### 2.1. WebSocket Client

- Add a WebSocket client that connects to assistant:
  - Example endpoint: `ws://localhost:<PORT>/ws`.
- Responsibilities:
  - Connect & maintain connection (with reconnect logic).
  - Receive `config-update` messages.
  - Validate and apply incoming overlays.

### 2.2. HTTP Fallback

- Implement optional HTTP polling when WebSocket is unavailable:
  - `GET /effective-config` on assistant.
  - Poll at configurable interval (e.g. every 5–15 seconds).
- Useful for:
  - Simpler initial implementations.
  - Degraded mode when WS is unstable.

### 2.3. Resilience

- On assistant failure or disconnect:
  - Keep using **last known good overlay**.
  - If none exists, fall back to pure base config.
  - Log warnings but do not crash bot.

## 3. Hard Safety Rules (Bot-Side)

Assistant may adjust parameters, but bot must enforce **non-negotiable** constraints:

- **Liquidity floors:**
  - Absolute `ULTRA_LOW_LIQUIDITY_CUTOFF` where pools are always skipped.
- **Max pool utilization:**
  - Upper bounds that cannot be exceeded even if assistant suggests more aggressive settings.
- **Circuit breakers:**
  - Global and per-pair guards to stop trading after repeated failures or anomalies.

These should be defined and enforced entirely in bot logic.

## 4. Logging & Observability

### 4.1. Overlay Application Logging

- Log when:
  - New overlay is received (summary only).
  - Effective config changes materially (e.g. large change in thresholds or sizes).
- Include in logs:
  - Overlay version/timestamp.
  - Regime classification (if present).

### 4.2. Metrics for Assistant

- Ensure bot continues (or starts) writing structured data that assistant can consume, such as:
  - Per-opportunity evaluation results.
  - Reasons why opportunities were rejected (liquidity, spread, profit, slippage, errors).
  - Shadow trade outcomes and any available P&L estimates.
- Format:
  - JSON or line-delimited JSON where possible.
  - Stable field names to avoid breaking the assistant.

## 5. Configuration Additions

- Add new fields in `config.json` (or a new config) for:
  - Assistant connection details (host, port, timeouts, protocol options).
  - Feature flags:
    - `ASSISTANT_ENABLED`: on/off.
    - `ASSISTANT_MODE`: `off | advisory | active`.
- Optional: boundaries for assistant changes, such as:
  - Min/max ranges per parameter (e.g. max allowed `maxPoolUtilization`).

## 6. Code Organization Considerations

- Introduce a dedicated module for assistant integration, e.g. under `services/`:
  - Responsible only for IPC and overlay management.
  - Does not contain trading or arbitrage logic.
- Refactor existing logic to:
  - Read all tunable parameters from a central config/effective-config object.
  - Avoid scattered direct usage of raw `config.json` values.

## 7. Testing Strategy

- Unit tests for:
  - Config merging (base + overlay).
  - Safety-rule enforcement independent of overlay.
- Integration tests for:
  - Running bot with a mock assistant that sends predefined overlays.
  - Handling assistant timeouts, invalid payloads, and disconnects.

## 8. Deployment & Operations

- Ensure process manager (e.g. PM2) runs bot and assistant as **separate processes**.
- Document operational flows:
  - Start/stop sequences.
  - How to disable assistant quickly (config flag / restart).
  - How to inspect recent overlays and effective config.
