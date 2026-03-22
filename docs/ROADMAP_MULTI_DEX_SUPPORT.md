# Multi-DEX Platform Support Roadmap

## Overview

This roadmap outlines the implementation plan for extending the arbitrage bot to support multiple DEX platform types beyond Uniswap V3. The goal is to create a future-proof contract architecture that can accommodate V2, V3, V4, Curve, Balancer, and Trader Joe Liquidity Book with a single deployment.

---

## Current State

| Component | Status |
|-----------|--------|
| **Contract** | `Arbitrage.sol` - V3 only (`exactInputSingle`) |
| **Supported DEXes** | Uniswap V3, PancakeSwap V3, Camelot V3 (Algebra) |
| **Bot** | `bot_v3.js` with adapter-based architecture |

---

## Target State

| Component | Status |
|-----------|--------|
| **Contract** | `Arbitrage.sol` - Multi-router support (V2, V3, V4, Curve, LB) |
| **Supported DEXes** | All V3 + Uniswap V2, SushiSwap V2, Trader Joe LB |
| **Bot** | Extended adapters for V2 and Liquidity Book |

---

## Phase 1: Contract Architecture Redesign

### 1.1 Rename Current Contract
- [ ] Rename `contracts/Arbitrage.sol` → `contracts/Arbitrage_old.sol`
- [ ] Create new `contracts/Arbitrage.sol` with multi-router support

### 1.2 New Contract Design

```solidity
// Router type enumeration
enum RouterType { 
    UNISWAP_V2,      // swapExactTokensForTokens
    UNISWAP_V3,      // exactInputSingle
    UNISWAP_V4,      // PoolManager.swap (future)
    CURVE,           // exchange_underlying (future)
    BALANCER,        // batchSwap (future)
    LIQUIDITY_BOOK   // swapExactTokensForTokens with binSteps
}

struct Trade {
    address[] routerPath;
    RouterType[] routerTypes;    // NEW: router type per swap
    address[] tokenPath;
    uint24[] fees;               // fees[0] for swap1, fees[1] for swap2
    uint256[] binSteps;          // For Trader Joe LB (0 for others)
    uint256 slippageBps;
}
```

### 1.3 Internal Swap Functions

| Function | Interface | Platforms |
|----------|-----------|-----------|
| `_swapOnV2()` | `swapExactTokensForTokens(amountIn, amountOutMin, path[], to, deadline)` | Uniswap V2, SushiSwap V2, Fraxswap |
| `_swapOnV3()` | `exactInputSingle(ExactInputSingleParams)` | Uniswap V3, PancakeSwap V3, Camelot |
| `_swapOnLB()` | `swapExactTokensForTokens(amountIn, amountOutMin, path[], binSteps[], to, deadline)` | Trader Joe LB |
| `_swapOnV4()` | `PoolManager.swap(PoolKey, SwapParams)` | Uniswap V4 (future) |
| `_swapOnCurve()` | `exchange_underlying(i, j, dx, min_dy)` | Curve (future) |

### 1.4 Router Selector Pattern

```solidity
function _executeSwap(
    RouterType routerType,
    address router,
    address tokenIn,
    uint256 amountIn,
    address tokenOut,
    uint256 amountOutMin,
    uint24 fee,
    uint256 binStep
) internal returns (uint256 amountOut) {
    if (routerType == RouterType.UNISWAP_V2) {
        return _swapOnV2(router, tokenIn, amountIn, tokenOut, amountOutMin);
    } else if (routerType == RouterType.UNISWAP_V3) {
        return _swapOnV3(router, tokenIn, amountIn, tokenOut, amountOutMin, fee);
    } else if (routerType == RouterType.LIQUIDITY_BOOK) {
        return _swapOnLB(router, tokenIn, amountIn, tokenOut, amountOutMin, binStep);
    }
    // Future: V4, Curve, Balancer
    revert("Unsupported router type");
}
```

---

## Phase 2: V2 Support Implementation

### 2.1 Contract Changes
- [ ] Add `IUniswapV2Router02` interface import
- [ ] Implement `_swapOnV2()` function
- [ ] Update `Trade` struct with `routerTypes[]`
- [ ] Implement `_executeSwap()` router selector

### 2.2 Bot Adapter Changes
- [ ] Create `adapters/UniswapV2Adapter.js`
- [ ] Update `adapters/AdapterFactory.js` to support `uniswap-v2` type
- [ ] Update `types/dex.js` with V2 type definitions

### 2.3 Registry Updates
- [ ] Add Uniswap V2 to `dex-registry.json`
- [ ] Add SushiSwap V2 to `dex-registry.json`

### 2.4 V2 DEX Registry Entries

```json
{
  "UNISWAP_V2": {
    "name": "Uniswap V2",
    "enabled": true,
    "type": "uniswap-v2",
    "contracts": {
      "router": "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D",
      "factory": "0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f"
    }
  },
  "SUSHISWAP_V2": {
    "name": "SushiSwap V2",
    "enabled": true,
    "type": "uniswap-v2",
    "contracts": {
      "router": "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
      "factory": "0xc35DADB65012eC5796536bD9864eD8773aBc74C4"
    }
  }
}
```

---

## Phase 3: Trader Joe Liquidity Book Support

### 3.1 Contract Changes
- [ ] Add `ILBRouter` interface import
- [ ] Implement `_swapOnLB()` function with binStep support

### 3.2 Bot Adapter Changes
- [ ] Create `adapters/TraderJoeLBAdapter.js` (new implementation)
- [ ] Update `adapters/AdapterFactory.js` to support `liquidity-book` type
- [ ] Update `types/dex.js` with LB type definitions

### 3.3 LB-Specific Considerations

| Aspect | Details |
|--------|---------|
| **Bin Steps** | Must be passed to router (e.g., 15, 20, 25) |
| **Fee Calculation** | `fee = binStep * baseFee` (dynamic) |
| **Price Discovery** | Different from V3 ticks |
| **Quoter** | `LBQuoter.findBestPathFromAmountIn()` |

### 3.4 Trader Joe Registry Entry

```json
{
  "TRADERJOE_LB": {
    "name": "Trader Joe V2.1",
    "enabled": true,
    "type": "liquidity-book",
    "contracts": {
      "router": "0xb4315e873dBcf96Ffd0acd8EA43f689D8c20fB30",
      "factory": "0x8e42f2F4101563bF679975178e880FD87d3eFd4e",
      "quoter": "0x7f281f22eDB332807A039073a7F34A68D6388E6C"
    }
  }
}
```

---

## Phase 4: Helper & Service Updates

### 4.1 FlashLoanExecutor Updates
- [ ] Update `helpers/FlashLoanExecutor.js` to pass `routerTypes[]` to contract
- [ ] Update trade encoding to include router type information

### 4.2 DexManager Updates
- [ ] Update `services/DexManager.js` to handle mixed V2/V3/LB pools
- [ ] Update arbitrage opportunity detection for cross-version pairs

### 4.3 Price Service Updates
- [ ] Ensure price normalization works across all DEX types
- [ ] Handle different fee structures (fixed V2, tiered V3, dynamic LB)

---

## Phase 5: Testing & Deployment

### 5.1 Unit Tests
- [ ] Test `UniswapV2Adapter.js`
- [ ] Test `TraderJoeLBAdapter.js`
- [ ] Test `AdapterFactory.js` with new types
- [ ] Test cross-version arbitrage detection

### 5.2 Integration Tests (Hardhat Fork)
- [ ] Test V2 swaps on forked mainnet
- [ ] Test LB swaps on forked mainnet
- [ ] Test V2↔V3 arbitrage execution
- [ ] Test V3↔LB arbitrage execution

### 5.3 Deployment
- [ ] Deploy new `Arbitrage.sol` to testnet
- [ ] Verify contract on Arbiscan
- [ ] Run shadow mode tests
- [ ] Deploy to mainnet
- [ ] Update `config.json` with new contract address

---

## Task Checklist

### Day 1: Contract Foundation
- [ ] Rename `Arbitrage.sol` → `Arbitrage_old.sol`
- [ ] Create new `Arbitrage.sol` with router selector pattern
- [ ] Add `RouterType` enum and updated `Trade` struct
- [ ] Implement `_executeSwap()` router selector
- [ ] Keep existing `_swapOnV3()` working

### Day 2: V2 Contract & Adapter
- [ ] Add `IUniswapV2Router02` interface
- [ ] Implement `_swapOnV2()` function
- [ ] Create `adapters/UniswapV2Adapter.js`
- [ ] Update `AdapterFactory.js` for V2 support

### Day 3: V2 Integration
- [ ] Add V2 DEXes to `dex-registry.json`
- [ ] Update `types/dex.js` with V2 definitions
- [ ] Update `FlashLoanExecutor.js` for router types
- [ ] Write unit tests for V2 adapter

### Day 4: Trader Joe LB Contract
- [ ] Add `ILBRouter` interface
- [ ] Implement `_swapOnLB()` function
- [ ] Handle binStep parameter passing

### Day 5: Trader Joe LB Adapter
- [ ] Create `adapters/TraderJoeLBAdapter.js`
- [ ] Implement LB-specific price discovery
- [ ] Implement LB quoter integration
- [ ] Update `AdapterFactory.js` for LB support

### Day 6: LB Integration
- [ ] Add Trader Joe to `dex-registry.json`
- [ ] Update `types/dex.js` with LB definitions
- [ ] Write unit tests for LB adapter

### Day 7: Integration Testing
- [ ] Test V2 swaps on Hardhat fork
- [ ] Test LB swaps on Hardhat fork
- [ ] Test cross-version arbitrage (V2↔V3, V3↔LB)
- [ ] Fix any integration issues

### Day 8: Deployment & Validation
- [ ] Deploy to Arbitrum testnet
- [ ] Run shadow mode for 24 hours
- [ ] Analyze opportunity detection rates
- [ ] Deploy to mainnet (if tests pass)

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| Contract bugs | Extensive Hardhat fork testing before mainnet |
| Gas cost increase | Benchmark gas usage, optimize if needed |
| Interface changes | Use well-tested interface ABIs |
| Liquidity issues | Start with high-liquidity pools only |

---

## Success Metrics

| Metric | Target |
|--------|--------|
| Opportunity increase | +50% more detected opportunities |
| Execution success rate | >80% of attempted trades |
| Gas efficiency | <200k gas per arbitrage |
| Cross-version arb | V2↔V3 and V3↔LB working |

---

## Future Phases (Not in Scope)

### Phase 6: Uniswap V4 (Q2 2025)
- Wait for V4 liquidity migration
- Implement `_swapOnV4()` with PoolManager interface
- Handle Flash Accounting

### Phase 7: Curve Finance
- Implement `_swapOnCurve()` for stablecoin pairs
- Handle StableSwap invariant

### Phase 8: Balancer
- Leverage existing Balancer integration (flash loans)
- Add `_swapOnBalancer()` for weighted pools

---

## Files to Create/Modify

### New Files
- `contracts/Arbitrage.sol` (new multi-router version)
- `contracts/Arbitrage_old.sol` (renamed from current)
- `contracts/interfaces/IUniswapV2Router02.sol`
- `contracts/interfaces/ILBRouter.sol`
- `adapters/UniswapV2Adapter.js`
- `adapters/TraderJoeLBAdapter.js`
- `tests/adapters/UniswapV2Adapter.test.js`
- `tests/adapters/TraderJoeLBAdapter.test.js`

### Modified Files
- `adapters/AdapterFactory.js`
- `adapters/index.js`
- `types/dex.js`
- `dex-registry.json`
- `helpers/FlashLoanExecutor.js`
- `services/DexManager.js`
- `config.json`

---

## Timeline Summary

| Phase | Duration | Deliverable |
|-------|----------|-------------|
| Phase 1 | Day 1 | New contract architecture |
| Phase 2 | Days 2-3 | V2 support complete |
| Phase 3 | Days 4-6 | Trader Joe LB support complete |
| Phase 4 | Day 6-7 | Helper/service updates |
| Phase 5 | Day 7-8 | Testing & deployment |
| **Total** | **8 days** | Full V2 + LB support |

---

*Document created: December 17, 2025*
*Last updated: December 17, 2025*
