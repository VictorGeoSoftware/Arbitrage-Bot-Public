// SPDX-License-Identifier: MIT
pragma solidity 0.8.18;

/**
 * @title ILBERC20
 * @notice Minimal ERC20 interface for LB Router Path struct
 * @dev Named differently to avoid conflicts with other IERC20 interfaces
 */
interface ILBERC20 {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/**
 * @title ILBRouter
 * @notice Interface for Trader Joe Liquidity Book Router (V2.1)
 * @dev Supports: Trader Joe V2.1 on Arbitrum, Avalanche, BNB Chain
 * 
 * Key differences from Uniswap V2/V3:
 * - Uses discrete price bins instead of continuous curve (V2) or ticks (V3)
 * - Each bin has a fixed price, liquidity is distributed across bins
 * - binStep determines the price increment between bins (e.g., 15 = 0.15%)
 * - Path includes both token addresses and binSteps for each hop
 * 
 * Liquidity Book advantages:
 * - Zero slippage within a bin
 * - More capital efficient than V2
 * - Simpler than V3 tick math
 */
interface ILBRouter {
    /**
     * @notice Path structure for multi-hop swaps
     * @param pairBinSteps Array of bin steps for each pair in the path
     * @param versions Array of version identifiers (V1, V2, V2_1)
     * @param tokenPath Array of token addresses in the swap path
     */
    struct Path {
        uint256[] pairBinSteps;
        Version[] versions;
        ILBERC20[] tokenPath;
    }

    /**
     * @notice Version enum for different LB implementations
     */
    enum Version {
        V1,
        V2,
        V2_1
    }

    /**
     * @notice Swap exact tokens for tokens through Liquidity Book pairs
     * @param amountIn Amount of input tokens
     * @param amountOutMin Minimum amount of output tokens
     * @param path Path struct containing binSteps, versions, and token path
     * @param to Recipient address
     * @param deadline Unix timestamp deadline
     * @return amountOut Actual output amount received
     */
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        Path memory path,
        address to,
        uint256 deadline
    ) external returns (uint256 amountOut);

    /**
     * @notice Swap tokens for exact tokens through Liquidity Book pairs
     * @param amountOut Exact amount of output tokens desired
     * @param amountInMax Maximum amount of input tokens to spend
     * @param path Path struct containing binSteps, versions, and token path
     * @param to Recipient address
     * @param deadline Unix timestamp deadline
     * @return amountsIn Array of input amounts for each hop
     */
    function swapTokensForExactTokens(
        uint256 amountOut,
        uint256 amountInMax,
        Path memory path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amountsIn);

    /**
     * @notice Get swap output amount for given input
     * @param amountIn Input amount
     * @param path Path struct for the swap
     * @return amountOut Expected output amount
     */
    function getSwapOut(
        uint256 amountIn,
        Path memory path
    ) external view returns (uint256 amountOut);

    /**
     * @notice Get swap input amount for desired output
     * @param amountOut Desired output amount
     * @param path Path struct for the swap
     * @return amountIn Required input amount
     */
    function getSwapIn(
        uint256 amountOut,
        Path memory path
    ) external view returns (uint256 amountIn);

    /**
     * @notice Returns the factory address
     */
    function getFactory() external view returns (address);

    /**
     * @notice Returns the WNATIVE (WETH on Arbitrum) address
     */
    function getWNATIVE() external view returns (address);
}
