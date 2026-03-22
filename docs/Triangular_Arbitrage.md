# Triangular Arbitrage — Bot Integration Analysis

## Scope / Goal
Implement **triangular arbitrage** (cycle trades like `A -> B -> C -> A`) inside the existing `Bot/` project, reusing as much of the current architecture as possible.

This document focuses on:
- current Bot capabilities
- what is missing for triangular arbitrage
- compatibility with the currently running bot
- a practical implementation approach
- a roadmap/task list

---

## Current Bot Architecture (relevant parts)

### Off-chain (Node.js)
- **`bot_v3.js`**
  - Main runtime.
  - Builds an `exchangePath` (currently 2 legs: buy then sell).
  - Executes trades through `FlashLoanExecutor`.
  - Supports multi-pair scanning and “shadow mode” validation.

- **`services/DexManager.js`**
  - Central abstraction over DEXes (via adapters).
  - Discovers pools for a pair across DEXes and fee tiers (`discoverPools`, `discoverAllPools`).
  - Fetches prices (`getPrices`, `getAllPrices`).
  - Finds **2-leg** cross-DEX opportunities (`findArbitrageOpportunity`, `findAllArbitrageOpportunities`).
  - Can fetch **single-hop quotes** via adapter (`getQuote(pool, tokenIn, tokenOut, amountIn)`).

- **Adapters**
  - Example: **`adapters/UniswapV3Adapter.js`**
    - Supports pool discovery for multiple fee tiers.
    - Supports `quoteExactInputSingle` (single hop) via Quoter V1/V2.
    - Router ABI includes `exactInputSingle` only.

- **Concurrency / event handling**
  - **`services/EventCoordinator.js`** provides locks/debouncing/queuing.
  - Existing bot already prevents overlapping executions per key.

### On-chain (Solidity)
- **`contracts/Arbitrage.sol`**
  - Executes **Balancer flash loan**.
  - Performs exactly **two swaps**:
    - swap 1: `tokenPath[0] -> tokenPath[1]`
    - swap 2: `tokenPath[1] -> tokenPath[0]`
  - Validates parameter array lengths must be `2`.
  - Slippage protection is enforced only on the final swap via `minAmountOut = repayAmount - slippage`.

- **`helpers/FlashLoanExecutor.js`**
  - Builds arrays for `Arbitrage.executeTrade(...)` with exactly 2 legs.
  - Shadow mode does:
    - liquidity checks
    - quoter simulation (2 hops)
    - `callStatic` to ensure atomic success

---

## What Triangular Arbitrage Requires

### Definition
A triangular arbitrage cycle returns to the starting asset:
- `A -> B -> C -> A`

Profit condition (conceptually):
- For an input amount `A_in`, after applying pool pricing + fees + slippage, you get `A_out`.
- If `A_out > A_in + flashLoanFee + gasCost`, it is profitable.

### Practical requirements in this bot
- **Multi-leg route representation** (>= 3 swaps)
- **Quoting/simulation for N legs** (not only 2)
- **Atomic execution** (all swaps in the same flash-loan transaction)
- **Search strategy** to find profitable cycles fast enough to compete (even in shadow mode you need accurate simulation)

---

## Gap Analysis: What’s Missing Today

### 1) On-chain contract is hard-limited to 2 swaps
`Arbitrage.sol` enforces:
- `_routerPath.length == 2`
- `_routerTypes.length == 2`
- `_tokenPath.length == 2`
- `_fees.length == 2`
- `_binSteps.length == 2`

Triangular arbitrage needs **3 swaps** (or more). This is currently impossible without contract changes.

### 2) `FlashLoanExecutor` assumes 2 legs
`FlashLoanExecutor.executeFlashLoanArbitrage` and `validateFlashLoanArbitrage` are structured for exactly 2 swaps.

Additionally, there appears to be a correctness issue in `validateFlashLoanArbitrage`: it references `fee1`/`fee2` without showing where they are defined in the snippet (this likely causes a runtime error unless defined earlier in a truncated section). This must be resolved before extending to N legs.

### 3) DexManager is pair-oriented
`DexManager` is excellent for **pair** pricing and **2-leg** “buy low / sell high”.

Triangular arbitrage is a **graph/cycle** problem:
- You need to consider at least 3 pairs per opportunity.
- You need the “best edge” for each hop (which can come from different DEXes and fee tiers).

### 4) Uniswap V3 multi-hop support is not implemented in adapters/contracts
Uniswap V3 supports multi-hop swaps via `SwapRouter.exactInput` with `abi.encodePacked(tokenIn, fee, tokenMid, fee, tokenOut)`.

Your current V3 integration uses:
- Router: `exactInputSingle`
- Quoter: `quoteExactInputSingle`

For triangular cycles **across multiple DEX types** (V2 + V3 + LB), it’s simpler to keep **sequential per-leg swaps**, not router-native multihop.

---

## Compatibility With the Currently Running Bot

### Can triangular arb be added without a separate “new bot”?
**Yes, at the codebase level.**
- The existing abstraction layers (`DexManager`, adapters, `FlashLoanExecutor`, analytics/funnel tracking, `EventCoordinator`) are reusable.

### Should you run it as the same runtime process?
I recommend **a separate runtime entrypoint** (separate process), while keeping the same repository and shared modules.

Reasons:
- **Search space / CPU**: triangular scanning can explode combinatorially (tokens^2 triangles per base). Running it in the same loop as the current 2-leg bot increases latency and risk of missed opportunities.
- **Operational safety**: you can independently tune risk thresholds, gas limits, and kill-switches.
- **Gradual rollout**: you can run triangular in shadow mode for days without affecting current production logic.

So:
- **Same repo, same adapters/contracts infrastructure**
- **Different entrypoint** (e.g., `bot_triangular.js`) and config section

---

## Most Convenient Implementation Strategy (for this project)

### Guiding principle
Your bot already has a strong “unified DEX adapter + flash-loan executor” pipeline. The most convenient approach is:

1. **Extend the on-chain `Arbitrage.sol` contract to N-leg execution**
2. **Extend `FlashLoanExecutor` to build and validate N-leg routes**
3. **Implement an off-chain triangular opportunity finder** that:
   - builds candidate triangles from a small token set
   - uses adapter quotes to compute `A_out` for each candidate
   - executes the best candidate if profitable

### Minimal viable search (good first version)
Don’t start with “all tokens” graph search.

Start with:
- Choose 1–2 base assets for flash loans (usually `WETH`, maybe `USDC`).
- Choose a limited set of intermediate tokens (the existing `TOKEN_FILTER.whitelist` and/or `COMMON_TOKENS`).
- Enumerate triangles:
  - For base `A`, pick `(B, C)` distinct tokens.
  - Evaluate `A->B`, `B->C`, `C->A`.

This is deterministic, easy to debug, and fits your existing config approach.

### Quote and selection approach
For each hop, the “edge” is:
- a pool (DEX + fee tier)
- an adapter type (V3/V2/LB)
- a quote for a specific `amountIn`

Approach:
- Use `DexManager.discoverAllPools(tokenX, tokenY)` and evaluate a small set of candidate pools.
- For each hop, pick the **best pool for the current amount** (not best spot price).
- Compose quotes sequentially:
  - `amtB = quote(A->B, amtA)`
  - `amtC = quote(B->C, amtB)`
  - `amtA2 = quote(C->A, amtC)`

Then compute:
- `profit = amtA2 - amtA - flashLoanFee - estimatedGasCostInA`

### Execution approach
- After selecting a route, build `exchangePath` with **3 legs**.
- Run shadow validation:
  - per-leg liquidity checks
  - per-leg quotes
  - contract `callStatic` for the N-leg function
- If live trading enabled, send transaction.

---

## Required Contract Change (core enabler)

### Why the contract must change
Triangular arbitrage cannot be executed atomically if the contract only supports 2 swaps.

### Recommended contract interface (conceptual)
Introduce a new function (name example):
- `executeTradeMulti(routerPath, routerTypes, tokenPath, fees, binSteps, flashAmount, slippageBps)`

Where:
- `routerPath.length == N`
- `routerTypes.length == N`
- `fees.length == N`
- `binSteps.length == N`
- `tokenPath.length == N + 1`
  - `tokenPath[0]` is flash-loaned token
  - swap i: `tokenPath[i] -> tokenPath[i+1]`
  - final token (`tokenPath[N]`) must equal `tokenPath[0]` for repayment

Implementation idea:
- loop through swaps
- compute `minAmountOut` only for the final swap (must repay + slippage margin)
- repay Balancer
- transfer profit to owner

This keeps your existing design and generalizes it.

---

## Roadmap / Task List

### Phase 0 — Design + Safety Constraints
- [ ] Decide base assets allowed for flash loans (start with `WETH` only)
- [ ] Define allowed intermediate token set (start with `TOKEN_FILTER.whitelist` subset)
- [ ] Define risk controls:
  - [ ] max gas estimate allowed
  - [ ] min profit after slippage
  - [ ] per-route cooldown

### Phase 1 — Contract: Enable N-leg swaps (Required)
- [ ] Update `contracts/Arbitrage.sol`:
  - [ ] Add N-leg trade struct or reuse existing with dynamic arrays
  - [ ] Add `executeTradeMulti(...)` (or replace `executeTrade` with flexible version)
  - [ ] Update `receiveFlashLoan` to execute a loop of swaps
  - [ ] Validate array lengths consistently
  - [ ] Keep existing 2-leg function for backward compatibility (optional but recommended)
- [ ] Add/extend tests:
  - [ ] unit tests for invalid lengths
  - [ ] fork/integration tests for 3-leg route calls (expected to revert for “no profit”, but should reach swaps)

### Phase 2 — FlashLoanExecutor: N-leg building + shadow validation
- [ ] Fix any existing fee-variable issues in `helpers/FlashLoanExecutor.js` (ensure fees are defined for quoting)
- [ ] Extend `executeFlashLoanArbitrage` to accept N legs:
  - [ ] build arrays sized N
  - [ ] call new contract function
- [ ] Extend `validateFlashLoanArbitrage`:
  - [ ] liquidity check per leg
  - [ ] quote per leg (adapter-based preferred)
  - [ ] compute final profit
  - [ ] `callStatic` for N-leg function

### Phase 3 — Off-chain Triangular Opportunity Finder
- [ ] Create a new service (suggested): `services/TriangularArbitrageService.js`
  - [ ] given base token `A`, candidate tokens list, and a trade amount
  - [ ] enumerate `(B, C)` and evaluate `A->B->C->A`
  - [ ] for each hop, evaluate candidate pools (across DEXes + fee tiers)
  - [ ] select best route by final `A_out`
  - [ ] return a structured opportunity containing 3 legs (pools + routers + fees + adapters)

### Phase 4 — Bot runtime integration (recommended separate entrypoint)
- [ ] Create a new runtime entrypoint (suggested): `bot_triangular.js`
  - [ ] reuse provider initialization, `DexManager`, `FlashLoanService`, `EventCoordinator`, analytics
  - [ ] run periodic scans (and later optionally swap-event-triggered scans)
  - [ ] support shadow mode first
- [ ] Add config section (in `config.json`) for triangular mode:
  - [ ] enable/disable
  - [ ] base token(s)
  - [ ] candidate token list override
  - [ ] scan interval
  - [ ] max triangles per base

### Phase 5 — Observability + Hardening
- [ ] Extend analytics/funnel tracking to capture:
  - [ ] which hop failed (liquidity / quoter / callStatic)
  - [ ] per-leg price impact
  - [ ] estimated profit after slippage
- [ ] Add safeguards:
  - [ ] reject routes if any hop uses a pool below min depth
  - [ ] reject routes if any hop lacks quote capability
  - [ ] enforce max utilization thresholds per pool

---

## Bottom Line
- **Compatibility**: Triangular arbitrage fits your architecture (DexManager + adapters + FlashLoanExecutor) but is blocked by the **2-swap limitation** in `Arbitrage.sol`.
- **Best integration approach**: keep the same codebase, but run triangular arbitrage as a **separate process/entrypoint** for safety and performance.
- **Most convenient path**: implement **N-leg contract execution** + **N-leg executor validation**, then start with a simple triangle enumeration over a small, whitelisted token set.
