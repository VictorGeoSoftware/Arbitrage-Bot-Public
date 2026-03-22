const { ethers } = require("hardhat");
const config = require("../config.json");

// ABI fragments for different DEX types
const UNISWAP_V3_QUOTER_ABI = [
    "function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) external returns (uint256 amountOut)"
];

// V2 Router ABI removed - V2 DEX support has been removed

const CAMELOT_QUOTER_ABI = [
    "function quoteExactInputSingle(address tokenIn, address tokenOut, uint256 amountIn, uint160 limitSqrtPrice) external returns (uint256 amountOut, uint16 fee)"
];

class MultiDexArbitrage {
    constructor() {
        this.provider = new ethers.providers.JsonRpcProvider("https://arb1.arbitrum.io/rpc");
        this.dexes = this.initializeDexes();
    }

    initializeDexes() {
        return {
            uniswap: {
                name: "Uniswap V3",
                quoter: new ethers.Contract(config.UNISWAP.QUOTER_V3, UNISWAP_V3_QUOTER_ABI, this.provider),
                type: "v3"
            },
            pancakeswap: {
                name: "PancakeSwap V3", 
                quoter: new ethers.Contract(config.PANCAKESWAP.QUOTER_V3, UNISWAP_V3_QUOTER_ABI, this.provider),
                type: "v3"
            },
            ramses: {
                name: "Ramses V3",
                quoter: new ethers.Contract(config.RAMSES.QUOTER_V3, UNISWAP_V3_QUOTER_ABI, this.provider),
                type: "v3"
            }
            // V2 DEXes removed: Camelot V2, SushiSwap V2
        };
    }

    async getQuote(dexKey, tokenIn, tokenOut, amountIn, fee = 3000) {
        const dex = this.dexes[dexKey];
        
        try {
            if (dex.type === "v3") {
                const quote = await dex.quoter.callStatic.quoteExactInputSingle(
                    tokenIn,
                    tokenOut,
                    fee,
                    amountIn,
                    0
                );
                return {
                    dex: dex.name,
                    amountOut: quote,
                    success: true
                };
            }
            // V2 DEX support removed
        } catch (error) {
            return {
                dex: dex.name,
                error: error.message,
                success: false
            };
        }
    }

    async findBestArbitrageOpportunity(tokenIn, tokenOut, amountIn, fee = 3000) {
        console.log(`\n🔍 Scanning arbitrage opportunities for ${amountIn} tokens...`);
        console.log(`Token In: ${tokenIn}`);
        console.log(`Token Out: ${tokenOut}`);
        console.log("=" * 60);

        const quotes = [];
        
        // Get quotes from all DEXes
        for (const [dexKey, dex] of Object.entries(this.dexes)) {
            console.log(`📊 Getting quote from ${dex.name}...`);
            const quote = await this.getQuote(dexKey, tokenIn, tokenOut, amountIn, fee);
            quotes.push({ ...quote, dexKey });
            
            if (quote.success) {
                const amountOutFormatted = ethers.utils.formatUnits(quote.amountOut, 18);
                console.log(`✅ ${dex.name}: ${amountOutFormatted} tokens`);
            } else {
                console.log(`❌ ${dex.name}: ${quote.error}`);
            }
        }

        // Find best and worst prices
        const successfulQuotes = quotes.filter(q => q.success);
        if (successfulQuotes.length < 2) {
            console.log("❌ Not enough successful quotes for arbitrage");
            return null;
        }

        const bestQuote = successfulQuotes.reduce((max, quote) => 
            quote.amountOut.gt(max.amountOut) ? quote : max
        );

        const worstQuote = successfulQuotes.reduce((min, quote) => 
            quote.amountOut.lt(min.amountOut) ? quote : min
        );

        // Calculate arbitrage opportunity
        const priceDifference = bestQuote.amountOut.sub(worstQuote.amountOut);
        const profitPercentage = priceDifference.mul(10000).div(worstQuote.amountOut).toNumber() / 100;

        console.log("\n🎯 ARBITRAGE OPPORTUNITY FOUND!");
        console.log("=" * 60);
        console.log(`💰 Buy from: ${worstQuote.dex}`);
        console.log(`💸 Sell to: ${bestQuote.dex}`);
        console.log(`📈 Profit: ${ethers.utils.formatUnits(priceDifference, 18)} tokens`);
        console.log(`📊 Profit %: ${profitPercentage.toFixed(4)}%`);

        return {
            buyFrom: worstQuote,
            sellTo: bestQuote,
            profit: priceDifference,
            profitPercentage,
            viable: profitPercentage > config.PROJECT_SETTINGS.PRICE_DIFFERENCE
        };
    }

    async monitorMultiplePairs() {
        console.log("🚀 Starting Multi-DEX Arbitrage Monitor");
        console.log("Monitoring pairs:", config.TRADING_PAIRS.map(p => p.name).join(", "));

        for (const pair of config.TRADING_PAIRS) {
            console.log(`\n${"=".repeat(80)}`);
            console.log(`📊 Analyzing ${pair.name}`);
            console.log(`${"=".repeat(80)}`);

            const amountIn = ethers.utils.parseUnits("1", 18); // 1 token
            
            // Check both directions
            await this.findBestArbitrageOpportunity(pair.token0, pair.token1, amountIn, pair.fee);
            await this.findBestArbitrageOpportunity(pair.token1, pair.token0, amountIn, pair.fee);
        }
    }
}

async function main() {
    const arbitrage = new MultiDexArbitrage();
    
    // Example: Monitor WETH/USDC pair across all DEXes
    const WETH = config.COMMON_TOKENS.WETH;
    const USDC = config.COMMON_TOKENS.USDC;
    const amountIn = ethers.utils.parseUnits("1", 18); // 1 WETH

    await arbitrage.findBestArbitrageOpportunity(WETH, USDC, amountIn, 500);
    
    // Monitor all configured pairs
    // await arbitrage.monitorMultiplePairs();
}

if (require.main === module) {
    main()
        .then(() => process.exit(0))
        .catch((error) => {
            console.error(error);
            process.exit(1);
        });
}

module.exports = { MultiDexArbitrage };
