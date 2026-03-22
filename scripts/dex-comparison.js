const { ethers } = require("hardhat");
const config = require("../config.json");

class DexComparison {
    constructor() {
        this.provider = new ethers.providers.JsonRpcProvider("https://arb1.arbitrum.io/rpc");
        this.results = [];
    }

    async compareAllDexes() {
        console.log("🔄 DEX Comparison Analysis Starting...");
        console.log("=" * 80);

        const testPairs = [
            {
                name: "WETH → USDC",
                tokenIn: config.COMMON_TOKENS.WETH,
                tokenOut: config.COMMON_TOKENS.USDC,
                amount: "1.0",
                fee: 500
            },
            {
                name: "USDC → WETH", 
                tokenIn: config.COMMON_TOKENS.USDC,
                tokenOut: config.COMMON_TOKENS.WETH,
                amount: "1000.0",
                fee: 500
            },
            {
                name: "ARB → WETH",
                tokenIn: config.COMMON_TOKENS.ARB,
                tokenOut: config.COMMON_TOKENS.WETH,
                amount: "100.0",
                fee: 3000
            }
        ];

        for (const pair of testPairs) {
            await this.analyzePair(pair);
        }

        this.generateReport();
    }

    async analyzePair(pair) {
        console.log(`\n📊 Analyzing: ${pair.name}`);
        console.log("-" * 50);

        const amountIn = ethers.utils.parseUnits(pair.amount, 18);
        const pairResults = {
            pair: pair.name,
            quotes: [],
            bestPrice: null,
            worstPrice: null,
            spread: null
        };

        // Test each DEX (V2 DEXes removed)
        const dexTests = [
            {
                name: "Uniswap V3",
                test: () => this.testUniswapV3(pair.tokenIn, pair.tokenOut, amountIn, pair.fee)
            },
            {
                name: "PancakeSwap V3",
                test: () => this.testPancakeSwapV3(pair.tokenIn, pair.tokenOut, amountIn, pair.fee)
            },
            {
                name: "Ramses V3",
                test: () => this.testRamsesV3(pair.tokenIn, pair.tokenOut, amountIn, pair.fee)
            }
        ];

        for (const dexTest of dexTests) {
            try {
                const result = await dexTest.test();
                pairResults.quotes.push({
                    dex: dexTest.name,
                    ...result
                });
                
                if (result.success) {
                    const formatted = ethers.utils.formatUnits(result.amountOut, 18);
                    console.log(`✅ ${dexTest.name.padEnd(15)}: ${formatted}`);
                } else {
                    console.log(`❌ ${dexTest.name.padEnd(15)}: ${result.error}`);
                }
            } catch (error) {
                console.log(`❌ ${dexTest.name.padEnd(15)}: ${error.message}`);
                pairResults.quotes.push({
                    dex: dexTest.name,
                    success: false,
                    error: error.message
                });
            }
        }

        // Calculate best/worst prices and spread
        const successfulQuotes = pairResults.quotes.filter(q => q.success);
        if (successfulQuotes.length > 1) {
            pairResults.bestPrice = successfulQuotes.reduce((max, q) => 
                q.amountOut.gt(max.amountOut) ? q : max
            );
            pairResults.worstPrice = successfulQuotes.reduce((min, q) => 
                q.amountOut.lt(min.amountOut) ? q : min
            );
            
            const spread = pairResults.bestPrice.amountOut.sub(pairResults.worstPrice.amountOut);
            const spreadPercent = spread.mul(10000).div(pairResults.worstPrice.amountOut).toNumber() / 100;
            
            pairResults.spread = {
                absolute: spread,
                percentage: spreadPercent
            };

            console.log(`\n🎯 Best: ${pairResults.bestPrice.dex} (${ethers.utils.formatUnits(pairResults.bestPrice.amountOut, 18)})`);
            console.log(`📉 Worst: ${pairResults.worstPrice.dex} (${ethers.utils.formatUnits(pairResults.worstPrice.amountOut, 18)})`);
            console.log(`📊 Spread: ${spreadPercent.toFixed(4)}%`);
        }

        this.results.push(pairResults);
    }

    async testUniswapV3(tokenIn, tokenOut, amountIn, fee) {
        const quoter = new ethers.Contract(
            config.UNISWAP.QUOTER_V3,
            ["function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut)"],
            this.provider
        );

        const amountOut = await quoter.callStatic.quoteExactInputSingle(
            tokenIn, tokenOut, fee, amountIn, 0
        );

        return { success: true, amountOut, fee };
    }

    async testPancakeSwapV3(tokenIn, tokenOut, amountIn, fee) {
        const quoter = new ethers.Contract(
            config.PANCAKESWAP.QUOTER_V3,
            ["function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut)"],
            this.provider
        );

        const amountOut = await quoter.callStatic.quoteExactInputSingle(
            tokenIn, tokenOut, fee, amountIn, 0
        );

        return { success: true, amountOut, fee };
    }

    async testRamsesV3(tokenIn, tokenOut, amountIn, fee) {
        const quoter = new ethers.Contract(
            config.RAMSES.QUOTER_V3,
            ["function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut)"],
            this.provider
        );

        const amountOut = await quoter.callStatic.quoteExactInputSingle(
            tokenIn, tokenOut, fee, amountIn, 0
        );

        return { success: true, amountOut, fee };
    }

    // V2 DEX test functions removed: testCamelotV2, testSushiSwapV2

    generateReport() {
        console.log("\n" + "=" * 80);
        console.log("📋 COMPREHENSIVE DEX COMPARISON REPORT");
        console.log("=" * 80);

        let totalOpportunities = 0;
        let avgSpread = 0;
        const dexPerformance = {};

        for (const result of this.results) {
            if (result.spread && result.spread.percentage > 0.1) {
                totalOpportunities++;
                avgSpread += result.spread.percentage;

                console.log(`\n💰 ARBITRAGE OPPORTUNITY: ${result.pair}`);
                console.log(`   Buy from: ${result.worstPrice.dex}`);
                console.log(`   Sell to: ${result.bestPrice.dex}`);
                console.log(`   Profit: ${result.spread.percentage.toFixed(4)}%`);
            }

            // Track DEX performance
            for (const quote of result.quotes) {
                if (quote.success) {
                    if (!dexPerformance[quote.dex]) {
                        dexPerformance[quote.dex] = { wins: 0, total: 0 };
                    }
                    dexPerformance[quote.dex].total++;
                    
                    if (result.bestPrice && quote.dex === result.bestPrice.dex) {
                        dexPerformance[quote.dex].wins++;
                    }
                }
            }
        }

        console.log(`\n📊 SUMMARY:`);
        console.log(`   Total Arbitrage Opportunities: ${totalOpportunities}`);
        console.log(`   Average Spread: ${totalOpportunities > 0 ? (avgSpread / totalOpportunities).toFixed(4) : 0}%`);

        console.log(`\n🏆 DEX PERFORMANCE RANKING:`);
        const sortedDexes = Object.entries(dexPerformance)
            .sort(([,a], [,b]) => (b.wins / b.total) - (a.wins / a.total));

        for (const [dex, stats] of sortedDexes) {
            const winRate = ((stats.wins / stats.total) * 100).toFixed(1);
            console.log(`   ${dex.padEnd(15)}: ${stats.wins}/${stats.total} best prices (${winRate}%)`);
        }

        console.log(`\n💡 RECOMMENDATIONS:`);
        if (totalOpportunities > 0) {
            console.log(`   ✅ ${totalOpportunities} profitable arbitrage opportunities found`);
            console.log(`   ✅ Consider implementing multi-DEX arbitrage strategy`);
            console.log(`   ✅ Focus on pairs with >0.5% spread for profitable trades`);
        } else {
            console.log(`   ⚠️  No significant arbitrage opportunities found`);
            console.log(`   ⚠️  Consider monitoring during high volatility periods`);
        }
    }
}

async function main() {
    const comparison = new DexComparison();
    await comparison.compareAllDexes();
}

if (require.main === module) {
    main()
        .then(() => process.exit(0))
        .catch((error) => {
            console.error(error);
            process.exit(1);
        });
}

module.exports = { DexComparison };
