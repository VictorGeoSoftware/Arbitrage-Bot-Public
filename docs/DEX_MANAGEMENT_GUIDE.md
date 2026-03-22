# DEX Management Guide

## Overview

The arbitrage bot now uses a **unified DEX registry system** that centralizes all DEX configurations in a single file. This eliminates the need to manage multiple arrays across different files.

## Architecture

### Before (Old System)
- **3 separate locations** for DEX configs:
  - `config.json` - Contract addresses, routers, quoters, fees
  - `helpers/abi.js` - DEX-specific ABIs
  - `bot_v3.js` - `initializeV3Dexes()` function combining configs + ABIs

### After (New System)
- **1 centralized location**:
  - `dex-registry.json` - All DEX metadata and configuration
  - `helpers/dexLoader.js` - Dynamic loader that reads the registry
  - All other files automatically adapt to enabled DEXes

## File Structure

### 1. `dex-registry.json` (NEW)
Central registry for all DEX configurations. Each DEX has:
- `enabled`: Boolean to enable/disable the DEX
- `name`: Display name
- `contracts`: Factory, router, and quoter addresses
- `fee`: Default fee tier
- `abiType`: Which ABI interface to use

### 2. `helpers/dexLoader.js` (NEW)
Dynamic loader that:
- Reads `dex-registry.json`
- Initializes only enabled DEXes
- Maps ABI types to actual ABI implementations
- Provides utility functions to query DEXes

### 3. `config.json` (UPDATED)
Removed all DEX-specific sections:
- ❌ `UNISWAP`, `PANCAKESWAP`, `SUSHISWAP`, etc.
- ✅ Kept: `PROJECT_SETTINGS`, `TOKENS`, `COMMON_TOKENS`, `TRADING_PAIRS`

### 4. `bot_v3.js` (UPDATED)
- Removed hardcoded `initializeV3Dexes()` function
- Now uses `loadDexes()` from `dexLoader.js`
- Pool discovery is now fully dynamic
- Event listeners are dynamically created for enabled DEXes

### 5. `helpers/dexConfigLoader.js` (UPDATED)
- `printSummary()` now dynamically reads enabled DEXes from registry

## How to Add a New DEX

**1. Add entry to `dex-registry.json`:**

```json
{
  "NEWDEX": {
    "enabled": true,
    "name": "NewDEX V3",
    "contracts": {
      "FACTORY_V3": "0x...",
      "ROUTER_V3": "0x...",
      "QUOTER_V3": "0x..."
    },
    "fee": 3000,
    "abiType": "IUniswapV3Pool"
  }
}
```

**2. If the DEX uses a custom ABI:**

Add to `helpers/abi.js`:
```javascript
const INewDexPool = [...]; // Custom ABI
module.exports = {
  IUniswapV3Pool: IUniswapV3Pool.abi,
  IPancakeswapV3Pool,
  ISushiSwapV3Pool,
  INewDexPool  // Export new ABI
}
```

Then update `helpers/dexLoader.js`:
```javascript
const { IUniswapV3Pool, IPancakeswapV3Pool, ISushiSwapV3Pool, INewDexPool } = require('./abi')

const ABI_MAP = {
  'IUniswapV3Pool': IUniswapV3Pool,
  'IPancakeswapV3Pool': IPancakeswapV3Pool,
  'ISushiSwapV3Pool': ISushiSwapV3Pool,
  'INewDexPool': INewDexPool  // Add mapping
}
```

**3. Done!** No other code changes needed. The bot will automatically:
- Load the new DEX
- Discover its pools
- Monitor swap events
- Include it in arbitrage opportunities

## How to Remove/Disable a DEX

**Option 1: Temporarily disable**
```json
{
  "SUSHISWAP": {
    "enabled": false,  // Change to false
    ...
  }
}
```

**Option 2: Permanently remove**
Delete the entire DEX entry from `dex-registry.json`.

The bot will automatically:
- Skip disabled DEXes during initialization
- Not create event listeners for them
- Exclude them from arbitrage calculations

## How to Enable/Disable DEX-Specific Overrides

Override DEX-specific limits in `dex-overrides.json`:

```json
{
  "SUSHISWAP": {
    "enabled": true,
    "MIN_FLASH_LOAN_AMOUNT": "0.5",
    "MAX_FLASH_LOAN_AMOUNT": "25"
  }
}
```

The `dexConfigLoader` will automatically apply these overrides.

## Benefits

✅ **Single source of truth** - One file for all DEX configs  
✅ **Easy maintenance** - Add/remove DEXes by editing JSON  
✅ **No code changes** - Logic adapts automatically  
✅ **Backward compatible** - Existing functionality unchanged  
✅ **Type-safe** - Clear structure with documentation  
✅ **Scalable** - Support unlimited DEXes  

## Testing the Changes

Run your bot as normal:
```bash
node bot_v3.js
```

You should see:
```
⏭️  Skipping disabled DEX: Ramses V3
⏭️  Skipping disabled DEX: Camelot V3
✅ Loaded 3 enabled DEXes from registry
✅ V3 DEX contracts initialized

📊 DEX Configuration Summary:
────────────────────────────────────────────────────────────────────────────────
📋 Default UNISWAP       | Min: 1     Default: 10    Max: 50
📋 Default PANCAKESWAP   | Min: 1     Default: 10    Max: 50
📋 Default SUSHISWAP     | Min: 1     Default: 10    Max: 50
────────────────────────────────────────────────────────────────────────────────
```

## Migration Notes

### What Changed
- DEX configs moved from `config.json` to `dex-registry.json`
- Dynamic DEX initialization replaces hardcoded function
- Pool discovery and event listeners are now dynamic

### What Stayed the Same
- Trading logic unchanged
- Flash loan execution unchanged
- Profitability calculations unchanged
- Shadow trading unchanged
- All helper functions unchanged

### Breaking Changes
None. The refactoring is fully backward compatible. If you have external scripts that read DEX configs from `config.json`, update them to read from `dex-registry.json`.

## API Reference

### `helpers/dexLoader.js`

```javascript
// Load all enabled DEXes with ethers contracts initialized
const dexes = loadDexes(provider)
// Returns: { UNISWAP: {...}, PANCAKESWAP: {...}, ... }

// Get array of enabled DEX keys
const enabledDexes = getEnabledDexNames()
// Returns: ['UNISWAP', 'PANCAKESWAP', 'SUSHISWAP']

// Get all DEX keys (including disabled)
const allDexes = getAllDexNames()
// Returns: ['UNISWAP', 'PANCAKESWAP', 'SUSHISWAP', 'RAMSES', 'CAMELOT']

// Get specific DEX configuration
const dexConfig = getDexConfig('UNISWAP')
// Returns: { enabled: true, name: 'Uniswap V3', contracts: {...}, ... }

// Check if DEX is enabled
const isEnabled = isDexEnabled('UNISWAP')
// Returns: true/false
```

## Troubleshooting

### "Cannot find module '../dex-registry.json'"
Ensure `dex-registry.json` exists in the project root.

### "DEX not loading"
Check that `enabled: true` in `dex-registry.json`.

### "Pool not found for new DEX"
Verify the factory address is correct and the pool exists on-chain.

### "ABI error"
Ensure the `abiType` matches a valid entry in the `ABI_MAP` in `dexLoader.js`.

## Future Enhancements

Potential improvements to the system:
- [ ] Web UI to manage DEXes without editing JSON
- [ ] Automatic DEX discovery from chain data
- [ ] Per-DEX gas optimization settings
- [ ] DEX-specific slippage tolerances
- [ ] Health monitoring per DEX
- [ ] Historical performance tracking per DEX

---

**Last Updated:** 2025-10-21  
**Maintained By:** Arbitrage Bot Team
