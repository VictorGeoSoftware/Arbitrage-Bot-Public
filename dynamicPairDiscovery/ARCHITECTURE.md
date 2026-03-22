# 🏗️ System Architecture

## 🔧 Tech Stack
- **Runtime:** Node.js (Latest LTS)
- **Blockchain Interaction:** Ethers.js v6 (WebSocket Provider required for real-time events)
- **Simulation:** `eth_call` with state overrides (or specialized simulation RPC like Tenderly/Alchemy)
- **Data Store:** Redis (Transient state) + JSON (Persistence)

## 🧩 Modules

### 1. Factory Listener (`EventStream`)
**Responsibility:** Monitor blockchain for `PoolCreated` events.
**Inputs:** 
- List of Factory Addresses (Uniswap V3, Camelot V3, Ramses V3, Sushi V3).
- ABI Definitions for Events.
**Outputs:** 
- Raw Event Data (`token0`, `token1`, `poolAddress`, `fee`).

### 2. Initial Validator (`Filter`)
**Responsibility:** Discard obvious "garbage" pools immediately.
**Checks:**
- **Token Verify:** Are tokens in a basic "Ignore List"? (e.g. known scams).
- **Balance Check:** Does the pool have > $0 liquidity? (Many pools are created empty).
- **Whitelist Mode:** (Optional) Only allow pools containing at least one "Base Token" (WETH, USDC, ARB).

### 3. Safety Scout (`SecurityService`)
**Responsibility:** Deep analysis of the pool and tokens. **CRITICAL COMPONENT.**
**Checks:**
- **Liquidity Depth:** Is TVL > $50,000? (Calculated using Base Token price).
- **Honeypot Simulation:** Attempt a `eth_call` swap Buy and Sell. If revert -> Honeypot.
- **Tax Check:** Measure balance changes during simulation. If Tax > 5%, reject.
- **Code Analysis:** (Advanced) Check for `pause()`, `blacklist()`, or `transfer` restrictions.

### 4. Integration Layer (`Broadcaster`)
**Responsibility:** Hand off validated pools to the Arbitrage Bot.
**Mechanism:**
- **Option A (File Watch):** Append to `config/discovered_pairs.json`. Main bot watches file.
- **Option B (API):** Send POST request to `Arbitrage Assistant`.
- **Option C (Direct Config):** Update `config.json` (Not recommended while running).

## 🔄 Data Flow

```mermaid
graph TD
    A[Blockchain RPC] -->|PoolCreated Event| B(Factory Listener)
    B -->|New Pool Address| C{Initial Validator}
    C -->|Has Base Token| D(Liquidity Check)
    C -->|Garbage| X[Discard]
    D -->|TVL > $50k| E{Safety Scout}
    D -->|Dust| X
    E -->|Simulation OK| F[Broadcaster]
    E -->|Honeypot/High Tax| Y[Blacklist]
    F -->|Update| G[Arbitrage Bot]
```

## 📡 Infrastructure Requirements
- **High-Speed RPC:** WebSocket support is mandatory for detecting Block 0 events.
- **Archive Node (Optional):** Helpful for historical backtesting of discovery strategies.
- **Compute:** Minimal CPU, High Network I/O.
