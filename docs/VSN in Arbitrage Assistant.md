# VSN/USDC Pair Management Guide

This document outlines the actions needed to manage the VSN/USDC trading pair for optimal arbitrage profitability.

> ⚠️ **STATUS: DISABLED** (as of 2026-01-18)
> 
> Reason: Uniswap V3 pool has only ~$44 liquidity while PancakeSwap has $1M. This creates "phantom arbitrage" - spreads appear profitable but are untradeable due to insufficient liquidity on one side.

## Token Information

| Property | Value |
|----------|-------|
| **Token** | VSN (Vision) |
| **Contract** | `0x6fBBbD8bFB1cd3986B1D05e7861a0f62F87DB74b` |
| **Decimals** | 18 |
| **Quote Token** | USDC |
| **Network** | Arbitrum One |

## Pool Liquidity (as of 2026-01-18)

| DEX | Pool Address | Liquidity | Status |
|-----|--------------|-----------|--------|
| **PancakeSwap V3** | `0x74b8BcadC831369cE75543E0d7517875Af1c157d` | **$1,006,513** | ✅ Good |
| **Uniswap V3** | `0x7Bc8Fd4e3e773cFce532239e116D999B5980E320` | **$43.79** | ❌ Unusable |

**Why this matters**: The bot detects 10%+ spreads between Uniswap ($0.0708) and PancakeSwap ($0.0787), but you can't execute because Uniswap has no liquidity to buy from.

## Re-enable Criteria

Monitor Uniswap V3 liquidity. Re-enable when:
- [ ] Uniswap V3 VSN/USDC liquidity > $10,000
- [ ] Both pools have comparable depth

Check liquidity: https://api.dexscreener.com/latest/dex/tokens/0x6fBBbD8bFB1cd3986B1D05e7861a0f62F87DB74b

## Current Configuration

```json
{
  "name": "VSN/USDC",
  "enabled": false,
  "token0": "0x6fBBbD8bFB1cd3986B1D05e7861a0f62F87DB74b",
  "token1": "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  "preferredFeeTiers": [500, 3000, 10000],
  "minPriceDifference": 0.2,
  "liquidityThreshold": 10,
  "maxPoolUtilization": 60,
  "slippageTolerance": 0.6,
  "minProfitAfterSlippage": 0.1,
  "defaultFlashLoanAmount": "7000",
  "maxFlashLoanAmount": "70000"
}
```

## Monitoring Checklist

### Daily Monitoring

#### 1. Price & Liquidity Check (DEX Screener)

- **URL**: https://dexscreener.com/arbitrum/0x6fBBbD8bFB1cd3986B1D05e7861a0f62F87DB74b
- **Check**:
  - [ ] Current VSN price
  - [ ] 24h volume
  - [ ] Liquidity depth on Uniswap V3 vs PancakeSwap V3
  - [ ] Price volatility (24h change %)

#### 2. Pool Liquidity Verification

Check liquidity on both DEXes to ensure arbitrage is viable:

**Uniswap V3 Pool (0.05% fee tier)**:
```
https://info.uniswap.org/#/arbitrum/pools/<POOL_ADDRESS>
```

**PancakeSwap V3 Pool (0.05% fee tier)**:
```
https://pancakeswap.finance/info/v3/arbitrum/pools/<POOL_ADDRESS>
```

### RPC-Based Monitoring

#### Get Current Pool Liquidity (Arbitrum RPC)

```javascript
// Using ethers.js
const provider = new ethers.JsonRpcProvider(process.env.RPC_URL);

// Uniswap V3 Pool
const uniswapPool = new ethers.Contract(UNISWAP_POOL_ADDRESS, IUniswapV3PoolABI, provider);
const uniswapLiquidity = await uniswapPool.liquidity();

// PancakeSwap V3 Pool
const pancakePool = new ethers.Contract(PANCAKE_POOL_ADDRESS, IUniswapV3PoolABI, provider);
const pancakeLiquidity = await pancakePool.liquidity();

console.log('Uniswap Liquidity:', uniswapLiquidity.toString());
console.log('PancakeSwap Liquidity:', pancakeLiquidity.toString());
```

#### Get Current Prices

```javascript
// Get slot0 for current tick/price
const [sqrtPriceX96, tick] = await uniswapPool.slot0();

// Convert to human-readable price
const price = (Number(sqrtPriceX96) / 2**96) ** 2;
console.log('Current Price:', price);
```

## Configuration Adjustments

### When to Increase Flash Loan Amount

| Condition | Action |
|-----------|--------|
| VSN price drops significantly | Increase `defaultFlashLoanAmount` to maintain ~$500 position |
| Pool liquidity increases | Can safely increase `maxFlashLoanAmount` |
| Consistent profitable trades | Consider increasing position size |

### When to Decrease Flash Loan Amount

| Condition | Action |
|-----------|--------|
| VSN price increases significantly | Decrease to maintain ~$500 position |
| Pool liquidity drops | Reduce `maxPoolUtilization` or flash loan amount |
| High slippage failures | Reduce position size |

### Flash Loan Amount Calculator

To maintain ~$500 position value:

```
Flash Loan Amount = $500 / VSN_PRICE

Example:
- VSN @ $0.07 → 7,000 VSN
- VSN @ $0.10 → 5,000 VSN
- VSN @ $0.05 → 10,000 VSN
```

## Risk Parameters

### Slippage Tolerance

| Market Condition | Recommended Slippage |
|------------------|---------------------|
| Normal volatility | 0.6% |
| High volatility (>10% 24h) | 1.0% |
| Extreme volatility (>20% 24h) | 1.5% or disable pair |

### Min Profit After Slippage

| Risk Level | Value | Notes |
|------------|-------|-------|
| Conservative | 0.2% | Fewer trades, higher confidence |
| Moderate | 0.1% | Current setting |
| Aggressive | 0.05% | More trades, some may fail |

## Troubleshooting

### Common Issues

#### 1. "Estimated profit does not exceed gas cost"

**Cause**: Flash loan amount too small relative to spread.

**Fix**: Increase `defaultFlashLoanAmount` to capture more profit per trade.

#### 2. "Insufficient gas"

**Cause**: Wallet ETH balance below threshold.

**Fix**: Fund wallet with at least 0.01 ETH for gas.

#### 3. High slippage failures

**Cause**: Position size too large for available liquidity.

**Fix**: 
- Reduce `defaultFlashLoanAmount`
- Reduce `maxPoolUtilization`
- Increase `slippageTolerance`

### Log Analysis

Check failed opportunities in:
```
/failedOpportunities/YYYY-MM-DD/VSN-USDC_*.json
```

Key fields to analyze:
- `failure.reason` - Why it failed
- `opportunity.spreadPercent` - Was spread sufficient?
- `execution.estimatedProfit` - Profit calculation details

## Optimization Strategies

### 1. Fee Tier Optimization

Monitor which fee tiers have the most liquidity:

```javascript
const feeTiers = [500, 3000, 10000]; // 0.05%, 0.3%, 1%

for (const fee of feeTiers) {
  const poolAddress = await factory.getPool(VSN_ADDRESS, USDC_ADDRESS, fee);
  if (poolAddress !== ethers.ZeroAddress) {
    const pool = new ethers.Contract(poolAddress, IUniswapV3PoolABI, provider);
    const liquidity = await pool.liquidity();
    console.log(`Fee ${fee/10000}%: ${liquidity.toString()}`);
  }
}
```

Prioritize fee tiers with highest liquidity in `preferredFeeTiers`.

### 2. Time-Based Analysis

Track when spreads are highest:
- Market open/close times
- High volatility periods
- News events

### 3. Cross-DEX Spread Monitoring

Set up alerts when spread exceeds threshold:

```javascript
const SPREAD_ALERT_THRESHOLD = 5.0; // 5%

// In monitoring loop
if (spreadPercent > SPREAD_ALERT_THRESHOLD) {
  console.log(`🚨 HIGH SPREAD ALERT: ${spreadPercent.toFixed(2)}%`);
  // Send notification
}
```

## Quick Reference

### Config Location
```
/Users/victor/Documents/Projects/Arbitrage/Bot/config.json
```

### Key Settings to Adjust

| Setting | Location | Current |
|---------|----------|---------|
| Flash Loan Amount | `TRADING_PAIRS[VSN/USDC].defaultFlashLoanAmount` | 7000 |
| Max Flash Loan | `TRADING_PAIRS[VSN/USDC].maxFlashLoanAmount` | 70000 |
| Slippage | `TRADING_PAIRS[VSN/USDC].slippageTolerance` | 0.6 |
| Min Profit | `TRADING_PAIRS[VSN/USDC].minProfitAfterSlippage` | 0.1 |

### Useful Commands

```bash
# Check bot status
pm2 status arbitrage-bot

# View logs
pm2 logs arbitrage-bot --lines 100

# Restart after config change
pm2 restart arbitrage-bot

# Deploy changes to server
./deploy-to-vultr.sh
```

## Changelog

| Date | Change | Reason |
|------|--------|--------|
| 2026-01-18 | **DISABLED pair** | Uniswap V3 has only $44 liquidity - phantom arbitrage |
| 2026-01-18 | Increased flash loan from 150 to 7000 VSN | Capture ~$30-50 per opportunity instead of ~$0.60 |
| 2026-01-18 | Increased minProfitAfterSlippage to 0.1% | Safety buffer for volatile token |
