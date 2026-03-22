/**
 * DEPRECATED: V2-only helper functions have been removed.
 * This file is no longer functional.
 * 
 * For V3 DEX operations, use v3Helper.js instead.
 * For token operations, the getTokenAndContract function has been moved to v3Helper.js
 */

const ethers = require("ethers")

// Standard ERC20 ABI - only the functions we need
const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function transfer(address to, uint256 amount) returns (bool)"
]

// Keep only the token helper function as it's DEX-version agnostic
async function getTokenAndContract(_token0Address, _token1Address, _provider) {
  const token0Contract = new ethers.Contract(_token0Address, ERC20_ABI, _provider)
  const token1Contract = new ethers.Contract(_token1Address, ERC20_ABI, _provider)

  const token0 = {
    contract: token0Contract,
    address: _token0Address,
    symbol: await token0Contract.symbol(),
    decimals: await token0Contract.decimals(),
  }

  const token1 = {
    contract: token1Contract,
    address: _token1Address,
    symbol: await token1Contract.symbol(),
    decimals: await token1Contract.decimals(),
  }

  return { token0, token1 }
}

// All V2-specific functions have been removed
// Use v3Helper.js for V3 DEX operations

module.exports = {
  getTokenAndContract
}