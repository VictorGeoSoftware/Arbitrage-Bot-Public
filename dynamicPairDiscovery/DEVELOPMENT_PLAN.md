# 📅 Development Plan

## 🟢 Phase 1: The Listener (Foundation)
**Goal:** Successfully log `PoolCreated` events from Uniswap V3 and Camelot V3 live on Mainnet.
**Time Estimate:** 1 Day

### Tasks
1. [ ] Initialize `dynamic-pair-discovery` project structure.
2. [ ] Set up `ethers.js` WebSocket provider.
3. [ ] Create `FactoryConfig` with addresses and ABIs for:
   - Uniswap V3
   - Camelot V3 (Algebra)
   - PancakeSwap V3
4. [ ] Implement `ListenerService` to log events to console.
   - Output: `New Pool: [Address] Pair: [TokenA]/[TokenB]`

## 🟡 Phase 2: Data Enrichment & Validation
**Goal:** Convert raw addresses into usable data (Symbols, Decimals, USD Liquidity).
**Time Estimate:** 2 Days

### Tasks
1. [ ] Implement `TokenService`:
   - Fetch Symbol/Decimals (Cache results to avoid RPC spam).
   - Classify `BaseToken` (Is one side WETH, USDC, or ARB?).
2. [ ] Implement `LiquidityService`:
   - Query `balanceOf(pool)` for the Base Token.
   - Convert to USD value using a Price Oracle (or assume Base Token price).
3. [ ] Add filtering logic:
   - `IF BaseTokenBalance < $10,000 THEN Discard`.

## 🔴 Phase 3: The Safety Shield (Honeypot Detection)
**Goal:** Prevent the bot from interacting with malicious tokens. **(Most Complex Phase)**
**Time Estimate:** 3-4 Days

### Tasks
1. [ ] Implement `SimulationEngine`:
   - Use `eth_call` to simulate a Swap (Buy) then Swap (Sell).
   - Check for `reverts`.
2. [ ] Implement `TaxCalculator`:
   - Compare `ExpectedAmountOut` vs `ActualAmountOut` from simulation.
   - If gap > 3% (Slippage + Tax), mark as High Risk.
3. [ ] Build `BlacklistManager`:
   - Store bad token addresses to prevent re-checking.

## 🔵 Phase 4: Integration & Optimization
**Goal:** Connect the Discovery Service to the Arbitrage Bot.
**Time Estimate:** 1-2 Days

### Tasks
1. [ ] Design the Output Interface (`discovered_pairs.json` schema).
2. [ ] Update `Arbitrage Bot` (`bot_v3.js`) to watch/load this file.
3. [ ] Optimize RPC usage (Batch calls using Multicall).
4. [ ] Add "Graceful Shutdown" and State Persistence.

## 🏁 Milestones
- **Milestone A:** Can see new pools in console logs.
- **Milestone B:** Only shows pools with >$10k liquidity.
- **Milestone C:** Successfully rejects a known honeypot test case.
- **Milestone D:** Bot trades a newly discovered pool automatically.
