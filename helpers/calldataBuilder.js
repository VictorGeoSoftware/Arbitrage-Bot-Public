/**
 * Calldata Builder for V3 Swaps
 * 
 * Builds exact calldata for Uniswap V3 style router operations.
 * Used in shadow mode to compute transaction data without executing.
 */

const { ethers } = require('ethers')

/**
 * Build calldata for exactInputSingle swap
 */
function buildExactInputSingleCalldata(params) {
  const routerInterface = new ethers.Interface([
    "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)"
  ])
  
  const swapParams = {
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
    fee: params.fee,
    recipient: params.recipient,
    deadline: params.deadline,
    amountIn: params.amountIn,
    amountOutMinimum: params.amountOutMinimum || 0n,
    sqrtPriceLimitX96: params.sqrtPriceLimitX96 || 0n
  }
  
  const calldata = routerInterface.encodeFunctionData("exactInputSingle", [swapParams])
  
  return {
    calldata,
    params: swapParams,
    function: 'exactInputSingle'
  }
}

/**
 * Build params for V3 swap
 */
function buildV3SwapParams({
  tokenIn,
  tokenOut,
  fee,
  recipient,
  amountIn,
  amountOutMinimum = 0n,
  deadline = null
}) {
  // Default deadline to 10 minutes from now if not provided
  if (!deadline) {
    deadline = Math.floor(Date.now() / 1000) + (60 * 10)
  }
  
  return {
    tokenIn: tokenIn,
    tokenOut: tokenOut,
    fee: fee,
    recipient: recipient,
    deadline: deadline,
    amountIn: amountIn,
    amountOutMinimum: amountOutMinimum,
    sqrtPriceLimitX96: 0n // No price limit
  }
}

/**
 * Decode swap calldata (for debugging)
 */
function decodeExactInputSingleCalldata(calldata) {
  const routerInterface = new ethers.Interface([
    "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)"
  ])
  
  try {
    const decoded = routerInterface.decodeFunctionData("exactInputSingle", calldata)
    return {
      success: true,
      params: decoded[0]
    }
  } catch (error) {
    return {
      success: false,
      error: error.message
    }
  }
}

/**
 * Get function selector from calldata
 */
function getFunctionSelector(calldata) {
  return calldata.slice(0, 10)
}

/**
 * Format calldata for logging
 */
function formatCalldata(calldata) {
  return {
    full: calldata,
    selector: getFunctionSelector(calldata),
    length: calldata.length,
    bytes: (calldata.length - 2) / 2 // Remove 0x and divide by 2
  }
}

module.exports = {
  buildExactInputSingleCalldata,
  buildV3SwapParams,
  decodeExactInputSingleCalldata,
  getFunctionSelector,
  formatCalldata
}
