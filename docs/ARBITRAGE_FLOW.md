# Arbitrage Bot Flow & Variables

## High-Level Flow Schema

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              ARBITRAGE PIPELINE                                  │
└─────────────────────────────────────────────────────────────────────────────────┘

┌──────────────┐    ┌──────────────┐    ┌──────────────┐    ┌──────────────┐
│   1. EVENT   │───▶│  2. PRICES   │───▶│  3. FILTERS  │───▶│ 4. VALIDATE  │
│   TRIGGER    │    │   COMPARE    │    │   & CHECKS   │    │    ROUTE     │
└──────────────┘    └──────────────┘    └──────────────┘    └──────────────┘
                                                                    │
┌──────────────┐    ┌──────────────┐    ┌──────────────┐            │
│  7. RESULT   │◀───│  6. EXECUTE  │◀───│  5. FLASH    │◀───────────┘
│   & REPORT   │    │    TRADE     │    │    LOAN      │
└──────────────┘    └──────────────┘    └──────────────┘
```

---

## Detailed Stage Schema

### Stage 1: Event Trigger
```
┌─────────────────────────────────────────────────────────┐
│                    EVENT SOURCES                         │
├─────────────────────────────────────────────────────────┤
│  WebSocket Subscriptions (per pool)                     │
│  ├── Uniswap V3: Swap events                           │
│  ├── Algebra (Camelot): Swap events                    │
│  ├── Uniswap V2: Sync events                           │
│  └── Liquidity Book: Swap events                       │
└─────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────┐
│  Variables:                                             │
│  • pairName: "WETH/ARB"                                │
│  • token0: { address, symbol, decimals }               │
│  • token1: { address, symbol, decimals }               │
│  • triggeredDex: "Uniswap V3"                          │
└─────────────────────────────────────────────────────────┘
```

### Stage 2: Price Comparison
```
┌─────────────────────────────────────────────────────────┐
│              MULTI-DEX PRICE FETCH                      │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  For each DEX + Fee Tier combination:                  │
│  ┌───────────────────────────────────────────────────┐ │
│  │  DEX Types:                                       │ │
│  │  • uniswap-v3: slot0() → sqrtPriceX96            │ │
│  │  • algebra: globalState() → sqrtPriceX96         │ │
│  │  • uniswap-v2: getReserves() → reserve0/reserve1 │ │
│  │  • liquidity-book: getActiveId() → binPrice      │ │
│  └───────────────────────────────────────────────────┘ │
│                                                         │
│  Fee Tiers (V3):                                       │
│  • 100 = 0.01%                                         │
│  • 500 = 0.05%                                         │
│  • 3000 = 0.30%                                        │
│  • 10000 = 1.00%                                       │
│                                                         │
│  Fee (V2): Fixed 3000 = 0.30%                          │
└─────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────┐
│  Output:                                                │
│  • prices: Map<dexKey-fee, price>                      │
│  • bestBuy: { dex, price, fee } (lowest price)         │
│  • bestSell: { dex, price, fee } (highest price)       │
│  • spreadPercent: (sellPrice - buyPrice) / buyPrice    │
└─────────────────────────────────────────────────────────┘
```

### Stage 3: Filters & Checks
```
┌─────────────────────────────────────────────────────────┐
│                    FILTER PIPELINE                       │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  ┌─ 3.1 Early Fee Check ─────────────────────────────┐ │
│  │  spreadPercent > combinedFeePercent?              │ │
│  │  • V3 fees: fee / 1,000,000 * 100                 │ │
│  │  • V2 fees: fee / 10,000                          │ │
│  │  REJECT if spread < fees                          │ │
│  └───────────────────────────────────────────────────┘ │
│                         │                               │
│                         ▼                               │
│  ┌─ 3.2 Pool Liquidity Check ────────────────────────┐ │
│  │  V3: liquidity / sqrtPrice / 10^decimals          │ │
│  │  V2: reserves[token0] / 10^decimals               │ │
│  │  REJECT if depth < minPoolDepth (0.01 ETH)        │ │
│  └───────────────────────────────────────────────────┘ │
│                         │                               │
│                         ▼                               │
│  ┌─ 3.3 Liquidity Ratio Check ───────────────────────┐ │
│  │  ratio = min(buyLiq, sellLiq) / max(buyLiq,sellLiq)│
│  │  REJECT if ratio < 5% (cross-DEX)                 │ │
│  │  REJECT if ratio < 10% (intra-DEX)                │ │
│  │  BYPASS if spreadPercent >= 1.0%                  │ │
│  └───────────────────────────────────────────────────┘ │
│                         │                               │
│                         ▼                               │
│  ┌─ 3.4 Min Pool Liquidity (Discovery) ──────────────┐ │
│  │  dex-registry.json: minPoolLiquidity              │ │
│  │  SKIP pool if depth < minPoolLiquidity (0.5 ETH)  │ │
│  └───────────────────────────────────────────────────┘ │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

### Stage 4: Route Validation
```
┌─────────────────────────────────────────────────────────┐
│              PROFITABILITY CALCULATION                   │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  Cost Components:                                       │
│  ┌───────────────────────────────────────────────────┐ │
│  │  dex1Fee        = fee1 / 10000        (%)         │ │
│  │  dex2Fee        = fee2 / 10000        (%)         │ │
│  │  slippageBuffer = SLIPPAGE_TOLERANCE  (0.03-0.08%)│ │
│  │  flashLoanFee   = 0%  (Balancer)                  │ │
│  │  priceImpact    = 1.5% if V2 route, else 0%       │ │
│  └───────────────────────────────────────────────────┘ │
│                                                         │
│  Formula:                                               │
│  ┌───────────────────────────────────────────────────┐ │
│  │  totalCosts = dex1Fee + dex2Fee + slippage        │ │
│  │             + flashLoanFee + priceImpact          │ │
│  │                                                   │ │
│  │  absoluteMinimum = totalCosts + minProfitTarget   │ │
│  │                                                   │ │
│  │  isProfitable = spreadPercent >= absoluteMinimum  │ │
│  └───────────────────────────────────────────────────┘ │
│                                                         │
│  Example (V3→V3):                                       │
│  • 0.05% + 0.01% + 0.03% + 0% + 0% + 0.002% = 0.092%  │
│                                                         │
│  Example (V2→V3):                                       │
│  • 0.30% + 0.01% + 0.03% + 0% + 1.5% + 0.002% = 1.84% │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

### Stage 5: Flash Loan
```
┌─────────────────────────────────────────────────────────┐
│                  FLASH LOAN SETUP                        │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  Source: Balancer Vault                                 │
│  ┌───────────────────────────────────────────────────┐ │
│  │  • Fee: 0%                                        │ │
│  │  • Max utilization: 85% of vault balance          │ │
│  │  • Tokens: WETH, ARB, USDC, USDT, etc.           │ │
│  └───────────────────────────────────────────────────┘ │
│                                                         │
│  Amount Calculation:                                    │
│  ┌───────────────────────────────────────────────────┐ │
│  │  defaultAmount = 0.1 ETH                          │ │
│  │  maxAmount = min(vaultBalance * 0.85, dexLimit)   │ │
│  │  optimalAmount = based on spread & liquidity      │ │
│  └───────────────────────────────────────────────────┘ │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

### Stage 6: Execute Trade
```
┌─────────────────────────────────────────────────────────┐
│                 EXECUTION FLOW                           │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  exchangePath = [sellPool, buyPool]                     │
│                                                         │
│  ┌─ Step 1: Borrow ──────────────────────────────────┐ │
│  │  Flash loan: borrow X token0 (e.g., WETH)         │ │
│  └───────────────────────────────────────────────────┘ │
│                         │                               │
│                         ▼                               │
│  ┌─ Step 2: Swap on sellPool (HIGHER price) ─────────┐ │
│  │  Swap: token0 → token1 on sellPool                │ │
│  │  Higher price = get MORE token1 per token0        │ │
│  │  Example: 1 WETH → 14647 ARB                      │ │
│  └───────────────────────────────────────────────────┘ │
│                         │                               │
│                         ▼                               │
│  ┌─ Step 3: Swap on buyPool (LOWER price) ───────────┐ │
│  │  Swap: token1 → token0 on buyPool                 │ │
│  │  Lower price = need LESS token1 per token0        │ │
│  │  Example: 14647 ARB → 1.00109 WETH                │ │
│  └───────────────────────────────────────────────────┘ │
│                         │                               │
│                         ▼                               │
│  ┌─ Step 4: Repay + Profit ──────────────────────────┐ │
│  │  Repay: X token0 to flash loan                    │ │
│  │  Keep: (Z - X) token0 as profit                   │ │
│  └───────────────────────────────────────────────────┘ │
│                                                         │
│  Router Types:                                          │
│  • Type 0: Uniswap V3 / Algebra (exactInputSingle)    │
│  • Type 1: Uniswap V2 (swapExactTokensForTokens)      │
│  • Type 2: Liquidity Book (swapExactTokensForTokens)  │
│                                                         │
└─────────────────────────────────────────────────────────┘
```

---

## Key Variables Reference

### Global Config (`config.json`)
| Variable | Description | Default |
|----------|-------------|---------|
| `PRICE_DIFFERENCE` | Min spread to trigger | 0.015% |
| `SLIPPAGE_TOLERANCE` | Slippage buffer | 0.03-0.08% |
| `MIN_PROFIT_AFTER_SLIPPAGE` | Min profit target | 0.0005% |
| `GAS_LIMIT` | Max gas per tx | 600,000 |
| `DEFAULT_FLASH_LOAN_AMOUNT` | Default loan size | 0.1 ETH |

### DEX Registry (`dex-registry.json`)
| Variable | Description | Example |
|----------|-------------|---------|
| `adapterType` | Protocol type | `uniswap-v3`, `uniswap-v2`, `algebra` |
| `fee` | Default fee tier | 3000 (0.30%) |
| `minPoolLiquidity` | Min depth to include pool | 0.5 ETH |
| `priority` | DEX priority ranking | 1 (highest) |

### Pair Config (`config.json` pairs)
| Variable | Description | Example |
|----------|-------------|---------|
| `preferredFeeTiers` | Fee tier priority | [500, 3000, 100] |
| `minLiquidityRatio` | Min ratio between pools | 0.05 (5%) |
| `slippageTolerance` | Pair-specific slippage | 0.05% |

### Pool Object
| Variable | Description | Source |
|----------|-------------|--------|
| `dexName` | Human-readable name | "Uniswap V3" |
| `dexType` | Adapter type | "uniswap-v3" |
| `fee` | Pool fee tier | 500 (0.05%) |
| `contract` | Pool contract instance | ethers.Contract |
| `adapter` | DEX adapter instance | UniswapV3Adapter |

### Fee Conversion
```
V3 Fees (millionths):
  100   → 0.01%  (100 / 1,000,000 * 100)
  500   → 0.05%
  3000  → 0.30%
  10000 → 1.00%

V2 Fees (basis points):
  3000  → 0.30%  (3000 / 10,000)
```

---

## Decision Tree

```
                    ┌─────────────────┐
                    │  Swap Event     │
                    └────────┬────────┘
                             │
                    ┌────────▼────────┐
                    │ Fetch All Prices│
                    └────────┬────────┘
                             │
              ┌──────────────▼──────────────┐
              │ spread > combinedFees?       │
              └──────────────┬──────────────┘
                    NO ──────┴────── YES
                    │                 │
              ┌─────▼─────┐    ┌─────▼─────┐
              │  REJECT   │    │ Check Liq │
              │ (too low) │    │  Depth    │
              └───────────┘    └─────┬─────┘
                                     │
                       ┌─────────────▼─────────────┐
                       │ buyLiq > 0 && sellLiq > 0?│
                       └─────────────┬─────────────┘
                              NO ────┴──── YES
                              │             │
                        ┌─────▼─────┐ ┌─────▼─────┐
                        │  REJECT   │ │Check Ratio│
                        │ (no liq)  │ └─────┬─────┘
                        └───────────┘       │
                              ┌─────────────▼─────────────┐
                              │ ratio > minRatio OR       │
                              │ spread >= 1.0%?           │
                              └─────────────┬─────────────┘
                                     NO ────┴──── YES
                                     │             │
                               ┌─────▼─────┐ ┌─────▼─────┐
                               │  REJECT   │ │ Validate  │
                               │(imbalance)│ │  Route    │
                               └───────────┘ └─────┬─────┘
                                                   │
                                    ┌──────────────▼──────────────┐
                                    │ spread >= absoluteMinimum?  │
                                    └──────────────┬──────────────┘
                                           NO ─────┴───── YES
                                           │               │
                                     ┌─────▼─────┐   ┌─────▼─────┐
                                     │  REJECT   │   │  EXECUTE  │
                                     │(not prof) │   │ Flash Loan│
                                     └───────────┘   └───────────┘
```

---

## Files Reference

| File | Purpose |
|------|---------|
| `bot_v3.js` | Main bot logic, event handling |
| `services/DexManager.js` | Multi-DEX price aggregation |
| `helpers/RouteValidator.js` | Profitability calculation |
| `helpers/v3Helper.js` | Liquidity checks |
| `helpers/FlashLoanExecutor.js` | Trade execution |
| `adapters/UniswapV3Adapter.js` | V3 protocol interface |
| `adapters/UniswapV2Adapter.js` | V2 protocol interface |
| `adapters/AlgebraAdapter.js` | Algebra (Camelot) interface |
| `dex-registry.json` | DEX configurations |
| `config.json` | Pairs & global settings |
