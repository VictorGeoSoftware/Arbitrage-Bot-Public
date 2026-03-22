// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.18;

import "@balancer-labs/v2-interfaces/contracts/vault/IVault.sol";
import "@balancer-labs/v2-interfaces/contracts/vault/IFlashLoanRecipient.sol";
import {ISwapRouter} from "@uniswap/v3-periphery/contracts/interfaces/ISwapRouter.sol";
import {IUniswapV2Router02} from "./interfaces/IUniswapV2Router02.sol";
import {ILBRouter, ILBERC20} from "./interfaces/ILBRouter.sol";

interface IAlgebraSwapRouter {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 limitSqrtPrice;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

/**
 * @title Arbitrage
 * @notice Multi-DEX arbitrage contract supporting V2, V3, V4, Curve, and Liquidity Book routers
 * @dev Uses router selector pattern for extensibility (Open/Closed Principle)
 * 
 * Architecture follows SOLID principles:
 * - Single Responsibility: Each swap function handles one router type
 * - Open/Closed: New router types can be added without modifying existing logic
 * - Liskov Substitution: All swap functions follow same interface pattern
 * - Interface Segregation: Minimal interfaces imported per router type
 * - Dependency Inversion: Depends on abstractions (interfaces) not concretions
 */
contract Arbitrage is IFlashLoanRecipient {
    
    // ============ Constants ============
    
    IVault private constant vault =
        IVault(0xBA12222222228d8Ba445958a75a0704d566BF2C8);
    
    // ============ State Variables ============
    
    address public owner;
    
    // ============ Enums ============
    
    /**
     * @notice Supported router types for swap execution
     * @dev Add new router types here as they are implemented
     */
    enum RouterType {
        UNISWAP_V3,      // exactInputSingle - Uniswap V3, PancakeSwap V3, Camelot
        UNISWAP_V2,      // swapExactTokensForTokens - Uniswap V2, SushiSwap V2
        LIQUIDITY_BOOK,  // swapExactTokensForTokens with binSteps - Trader Joe LB
        UNISWAP_V4,      // PoolManager.swap - Future
        CURVE,           // exchange_underlying - Future
        BALANCER         // batchSwap - Future
    }
    
    // ============ Structs ============
    
    /**
     * @notice Trade parameters for arbitrage execution
     * @param routerPath Array of router addresses [router1, router2]
     * @param routerTypes Array of router types [type1, type2] - determines which swap function to use
     * @param tokenPath Array of token addresses [tokenA, tokenB] - tokenA is flash loaned
     * @param fees Array of fees [fee1, fee2] - interpretation depends on router type
     * @param binSteps Array of bin steps [binStep1, binStep2] - only used for Liquidity Book
     * @param slippageBps Slippage tolerance in basis points (e.g., 50 = 0.5%)
     */
    struct Trade {
        address[] routerPath;
        RouterType[] routerTypes;
        address[] tokenPath;
        uint24[] fees;
        uint256[] binSteps;
        uint256 slippageBps;
    }
    
    // ============ Errors ============
    
    error OnlyOwner();
    error OnlyVault();
    error UnsupportedRouterType(RouterType routerType);
    error InvalidTradeParameters();
    error InvalidCycle();
    error InsufficientProfit();
    
    // ============ Events ============
    
    event TradeExecuted(
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 profit
    );
    
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    
    // ============ Modifiers ============
    
    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }
    
    modifier onlyVault() {
        if (msg.sender != address(vault)) revert OnlyVault();
        _;
    }
    
    // ============ Constructor ============
    
    constructor() {
        owner = msg.sender;
    }
    
    // ============ External Functions ============
    
    /**
     * @notice Execute an arbitrage trade using flash loan (2-leg, backward compatible)
     * @param _routerPath Array of router addresses for each swap
     * @param _routerTypes Array of router types for each swap
     * @param _tokenPath Array of token addresses [tokenIn, tokenOut]
     * @param _fees Array of fees for each swap
     * @param _binSteps Array of bin steps (for Liquidity Book, 0 for others)
     * @param _flashAmount Amount to flash loan
     * @param _slippageBps Slippage tolerance in basis points
     */
    function executeTrade(
        address[] calldata _routerPath,
        RouterType[] calldata _routerTypes,
        address[] calldata _tokenPath,
        uint24[] calldata _fees,
        uint256[] calldata _binSteps,
        uint256 _flashAmount,
        uint256 _slippageBps
    ) external onlyOwner {
        // Validate parameters for 2-leg trade
        if (_routerPath.length != 2 || 
            _routerTypes.length != 2 || 
            _tokenPath.length != 2 ||
            _fees.length != 2 ||
            _binSteps.length != 2) {
            revert InvalidTradeParameters();
        }
        
        // Convert 2-leg format to N-leg format for unified execution
        // tokenPath for N-leg: [token0, token1, token0] (3 elements for 2 swaps)
        address[] memory fullTokenPath = new address[](3);
        fullTokenPath[0] = _tokenPath[0];
        fullTokenPath[1] = _tokenPath[1];
        fullTokenPath[2] = _tokenPath[0];
        
        bytes memory data = abi.encode(
            Trade({
                routerPath: _routerPath,
                routerTypes: _routerTypes,
                tokenPath: fullTokenPath,
                fees: _fees,
                binSteps: _binSteps,
                slippageBps: _slippageBps
            })
        );

        // Token to flash loan
        IERC20[] memory tokens = new IERC20[](1);
        tokens[0] = IERC20(_tokenPath[0]);

        // Flash loan amount
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = _flashAmount;

        vault.flashLoan(this, tokens, amounts, data);
    }
    
    /**
     * @notice Execute an N-leg arbitrage trade using flash loan (triangular+)
     * @dev Supports 2+ legs for triangular and higher-order arbitrage cycles
     * @param _routerPath Array of router addresses [router1, router2, ..., routerN] (length N)
     * @param _routerTypes Array of router types [type1, type2, ..., typeN] (length N)
     * @param _tokenPath Array of token addresses [token0, token1, ..., tokenN] where token0 == tokenN (length N+1)
     * @param _fees Array of fees [fee1, fee2, ..., feeN] (length N)
     * @param _binSteps Array of bin steps [binStep1, ..., binStepN] (length N, 0 for non-LB)
     * @param _flashAmount Amount to flash loan
     * @param _slippageBps Slippage tolerance in basis points
     */
    function executeTradeMulti(
        address[] calldata _routerPath,
        RouterType[] calldata _routerTypes,
        address[] calldata _tokenPath,
        uint24[] calldata _fees,
        uint256[] calldata _binSteps,
        uint256 _flashAmount,
        uint256 _slippageBps
    ) external onlyOwner {
        uint256 numSwaps = _routerPath.length;
        
        // Validate: need at least 2 swaps for arbitrage
        if (numSwaps < 2) {
            revert InvalidTradeParameters();
        }
        
        // Validate array lengths consistency
        // routerPath, routerTypes, fees, binSteps must all be length N
        // tokenPath must be length N+1
        if (_routerTypes.length != numSwaps ||
            _fees.length != numSwaps ||
            _binSteps.length != numSwaps ||
            _tokenPath.length != numSwaps + 1) {
            revert InvalidTradeParameters();
        }
        
        // Validate cycle: first and last token must match for repayment
        if (_tokenPath[0] != _tokenPath[numSwaps]) {
            revert InvalidCycle();
        }
        
        bytes memory data = abi.encode(
            Trade({
                routerPath: _routerPath,
                routerTypes: _routerTypes,
                tokenPath: _tokenPath,
                fees: _fees,
                binSteps: _binSteps,
                slippageBps: _slippageBps
            })
        );

        // Token to flash loan (first token in path)
        IERC20[] memory tokens = new IERC20[](1);
        tokens[0] = IERC20(_tokenPath[0]);

        // Flash loan amount
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = _flashAmount;

        vault.flashLoan(this, tokens, amounts, data);
    }
    
    /**
     * @notice Callback function for Balancer flash loan
     * @dev Called by Balancer Vault after flash loan is granted
     *      Supports N-leg execution for triangular and higher-order arbitrage
     */
    function receiveFlashLoan(
        IERC20[] memory tokens,
        uint256[] memory amounts,
        uint256[] memory feeAmounts,
        bytes memory userData
    ) external override onlyVault {
        Trade memory trade = abi.decode(userData, (Trade));
        
        uint256 flashAmount = amounts[0];
        uint256 flashFee = feeAmounts[0];
        uint256 amountToRepay = flashAmount + flashFee;
        uint256 numSwaps = trade.routerPath.length;

        // Execute N swaps in sequence
        uint256 currentAmount = flashAmount;
        
        for (uint256 i = 0; i < numSwaps; i++) {
            // Calculate minAmountOut: only enforce on final swap
            uint256 minAmountOut = 0;
            if (i == numSwaps - 1) {
                // Final swap: enforce slippage protection
                minAmountOut = amountToRepay - ((amountToRepay * trade.slippageBps) / 10000);
            }
            
            // Execute swap i: tokenPath[i] -> tokenPath[i+1]
            currentAmount = _executeSwap(
                trade.routerTypes[i],
                trade.routerPath[i],
                trade.tokenPath[i],
                currentAmount,
                trade.tokenPath[i + 1],
                minAmountOut,
                trade.fees[i],
                trade.binSteps[i]
            );
        }

        // Repay flash loan
        IERC20(trade.tokenPath[0]).transfer(address(vault), amountToRepay);

        // Transfer profits to owner
        uint256 profit = IERC20(trade.tokenPath[0]).balanceOf(address(this));
        if (profit > 0) {
            IERC20(trade.tokenPath[0]).transfer(owner, profit);
            emit TradeExecuted(trade.tokenPath[0], trade.tokenPath[1], flashAmount, profit);
        }
    }
    
    /**
     * @notice Transfer ownership to a new address
     * @param newOwner Address of the new owner
     */
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert InvalidTradeParameters();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
    
    /**
     * @notice Withdraw stuck tokens (emergency function)
     * @param token Token address to withdraw
     */
    function withdrawToken(address token) external onlyOwner {
        uint256 balance = IERC20(token).balanceOf(address(this));
        if (balance > 0) {
            IERC20(token).transfer(owner, balance);
        }
    }
    
    // ============ Internal Functions ============
    
    /**
     * @notice Router selector - routes swap to appropriate implementation
     * @dev Open/Closed Principle: Add new router types without modifying existing logic
     * @param routerType Type of router to use
     * @param router Router contract address
     * @param tokenIn Input token address
     * @param amountIn Amount of input token
     * @param tokenOut Output token address
     * @param amountOutMin Minimum output amount (0 for no minimum)
     * @param fee Fee parameter (interpretation depends on router type)
     * @param binStep Bin step for Liquidity Book (0 for others)
     * @return amountOut Amount of output token received
     */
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
        if (routerType == RouterType.UNISWAP_V3) {
            return _swapOnV3(router, tokenIn, amountIn, tokenOut, amountOutMin, fee);
        } else if (routerType == RouterType.UNISWAP_V2) {
            return _swapOnV2(router, tokenIn, amountIn, tokenOut, amountOutMin);
        } else if (routerType == RouterType.LIQUIDITY_BOOK) {
            return _swapOnLB(router, tokenIn, amountIn, tokenOut, amountOutMin, binStep);
        } else if (routerType == RouterType.UNISWAP_V4) {
            revert UnsupportedRouterType(routerType); // Not yet implemented
        } else if (routerType == RouterType.CURVE) {
            revert UnsupportedRouterType(routerType); // Not yet implemented
        } else if (routerType == RouterType.BALANCER) {
            revert UnsupportedRouterType(routerType); // Not yet implemented
        }
        
        revert UnsupportedRouterType(routerType);
    }
    
    /**
     * @notice Execute swap on Uniswap V3 style router
     * @dev Supports: Uniswap V3, PancakeSwap V3, Camelot (Algebra)
     */
    function _swapOnV3(
        address router,
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 amountOutMin,
        uint24 fee
    ) internal returns (uint256 amountOut) {
        IERC20(tokenIn).approve(router, amountIn);

        ISwapRouter.ExactInputSingleParams memory params = ISwapRouter
            .ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: address(this),
                deadline: block.timestamp,
                amountIn: amountIn,
                amountOutMinimum: amountOutMin,
                sqrtPriceLimitX96: 0
            });

        try ISwapRouter(router).exactInputSingle(params) returns (uint256 out) {
            amountOut = out;
        } catch {
            IAlgebraSwapRouter.ExactInputSingleParams memory algebraParams = IAlgebraSwapRouter.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                recipient: address(this),
                deadline: block.timestamp,
                amountIn: amountIn,
                amountOutMinimum: amountOutMin,
                limitSqrtPrice: 0
            });

            amountOut = IAlgebraSwapRouter(router).exactInputSingle(algebraParams);
        }
    }
    
    /**
     * @notice Execute swap on Uniswap V2 style router
     * @dev Supports: Uniswap V2, SushiSwap V2, Fraxswap
     * @param router V2 router contract address
     * @param tokenIn Input token address
     * @param amountIn Amount of input tokens
     * @param tokenOut Output token address
     * @param amountOutMin Minimum output amount (slippage protection)
     * @return amountOut Actual amount of output tokens received
     */
    function _swapOnV2(
        address router,
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 amountOutMin
    ) internal returns (uint256 amountOut) {
        // Approve router to spend input tokens
        IERC20(tokenIn).approve(router, amountIn);

        // Build the swap path (simple 2-token path)
        address[] memory path = new address[](2);
        path[0] = tokenIn;
        path[1] = tokenOut;

        // Execute swap and get output amounts
        uint256[] memory amounts = IUniswapV2Router02(router).swapExactTokensForTokens(
            amountIn,
            amountOutMin,
            path,
            address(this),
            block.timestamp
        );

        // Return the final output amount (last element in amounts array)
        amountOut = amounts[amounts.length - 1];
    }
    
    /**
     * @notice Execute swap on Trader Joe Liquidity Book router
     * @dev Supports: Trader Joe V2.1
     * @param router LB router contract address
     * @param tokenIn Input token address
     * @param amountIn Amount of input tokens
     * @param tokenOut Output token address
     * @param amountOutMin Minimum output amount (slippage protection)
     * @param binStep Bin step for the LB pair (e.g., 15, 20, 25)
     * @return amountOut Actual amount of output tokens received
     */
    function _swapOnLB(
        address router,
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 amountOutMin,
        uint256 binStep
    ) internal returns (uint256 amountOut) {
        // Approve router to spend input tokens
        IERC20(tokenIn).approve(router, amountIn);

        // Build the LB path struct for a simple 2-token swap
        uint256[] memory pairBinSteps = new uint256[](1);
        pairBinSteps[0] = binStep;

        ILBRouter.Version[] memory versions = new ILBRouter.Version[](1);
        versions[0] = ILBRouter.Version.V2_1; // Use V2.1 (latest)

        ILBERC20[] memory tokenPath = new ILBERC20[](2);
        tokenPath[0] = ILBERC20(tokenIn);
        tokenPath[1] = ILBERC20(tokenOut);

        ILBRouter.Path memory path = ILBRouter.Path({
            pairBinSteps: pairBinSteps,
            versions: versions,
            tokenPath: tokenPath
        });

        // Execute swap
        amountOut = ILBRouter(router).swapExactTokensForTokens(
            amountIn,
            amountOutMin,
            path,
            address(this),
            block.timestamp
        );
    }
}
