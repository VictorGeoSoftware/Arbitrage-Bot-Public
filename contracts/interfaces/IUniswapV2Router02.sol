// SPDX-License-Identifier: GPL-3.0
pragma solidity 0.8.18;

/**
 * @title IUniswapV2Router02
 * @notice Interface for Uniswap V2 Router
 * @dev Supports: Uniswap V2, SushiSwap V2, Fraxswap, and other V2 forks
 * 
 * Key differences from V3:
 * - Uses path-based routing (address[] instead of single tokenIn/tokenOut)
 * - Fixed 0.3% fee (no fee parameter)
 * - Full-range liquidity (no concentrated liquidity)
 * - Simpler interface, lower gas for simple swaps
 */
interface IUniswapV2Router02 {
    /**
     * @notice Swap exact tokens for tokens
     * @param amountIn Amount of input tokens to swap
     * @param amountOutMin Minimum amount of output tokens to receive
     * @param path Array of token addresses representing the swap path
     * @param to Recipient address
     * @param deadline Unix timestamp after which the transaction will revert
     * @return amounts Array of amounts for each step in the path
     */
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts);

    /**
     * @notice Swap tokens for exact tokens
     * @param amountOut Exact amount of output tokens to receive
     * @param amountInMax Maximum amount of input tokens to spend
     * @param path Array of token addresses representing the swap path
     * @param to Recipient address
     * @param deadline Unix timestamp after which the transaction will revert
     * @return amounts Array of amounts for each step in the path
     */
    function swapTokensForExactTokens(
        uint256 amountOut,
        uint256 amountInMax,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts);

    /**
     * @notice Get amounts out for a given input amount and path
     * @param amountIn Input amount
     * @param path Array of token addresses
     * @return amounts Array of output amounts for each step
     */
    function getAmountsOut(
        uint256 amountIn,
        address[] calldata path
    ) external view returns (uint256[] memory amounts);

    /**
     * @notice Get amounts in for a given output amount and path
     * @param amountOut Output amount
     * @param path Array of token addresses
     * @return amounts Array of input amounts for each step
     */
    function getAmountsIn(
        uint256 amountOut,
        address[] calldata path
    ) external view returns (uint256[] memory amounts);

    /**
     * @notice Returns the factory address
     */
    function factory() external view returns (address);

    /**
     * @notice Returns the WETH address
     */
    function WETH() external view returns (address);
}
