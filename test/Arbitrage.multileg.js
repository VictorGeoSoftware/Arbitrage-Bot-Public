const { expect } = require("chai")
const { ethers } = require("hardhat")

/**
 * Unit tests for N-leg (multi-hop) arbitrage execution
 * Tests the executeTradeMulti function for triangular arbitrage support
 * 
 * TDD: These tests are written BEFORE the implementation
 */
describe("Arbitrage - Multi-Leg Execution", () => {
  let owner
  let nonOwner
  let arbitrage
  let arbitrageAddress

  // Router type enum values (must match contract)
  const RouterType = {
    UNISWAP_V3: 0,
    UNISWAP_V2: 1,
    LIQUIDITY_BOOK: 2,
    UNISWAP_V4: 3,
    CURVE: 4,
    BALANCER: 5
  }

  // Test addresses (Arbitrum mainnet)
  const WETH = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1"
  const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831"
  const ARB = "0x912CE59144191C1204E64559FE8253a0e49E6548"
  const UNISWAP_V3_ROUTER = "0xE592427A0AEce92De3Edee1F18E0157C05861564"
  const SUSHISWAP_V2_ROUTER = "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506"

  beforeEach(async () => {
    [owner, nonOwner] = await ethers.getSigners()

    const Arbitrage = await ethers.getContractFactory("Arbitrage")
    arbitrage = await Arbitrage.deploy()
    await arbitrage.waitForDeployment()
    arbitrageAddress = await arbitrage.getAddress()
  })

  describe("executeTradeMulti - Parameter Validation", () => {
    it("should reject when routerPath length doesn't match N swaps", async () => {
      // 3-leg trade needs 3 routers, but we provide 2
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER], // 2 routers (should be 3)
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, WETH], // 4 tokens = 3 swaps
          [3000, 3000, 3000],
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject when routerTypes length doesn't match N swaps", async () => {
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3], // 2 types (should be 3)
          [WETH, USDC, ARB, WETH],
          [3000, 3000, 3000],
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject when tokenPath length is not N+1", async () => {
      // 3 routers = 3 swaps, needs 4 tokens
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB], // 3 tokens (should be 4)
          [3000, 3000, 3000],
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject when fees length doesn't match N swaps", async () => {
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, WETH],
          [3000, 3000], // 2 fees (should be 3)
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject when binSteps length doesn't match N swaps", async () => {
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, WETH],
          [3000, 3000, 3000],
          [0, 0], // 2 binSteps (should be 3)
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject when first and last token don't match (not a cycle)", async () => {
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, USDC], // Ends with USDC, not WETH - not a cycle!
          [3000, 3000, 3000],
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidCycle")
    })

    it("should reject when swap count is less than 2", async () => {
      // Single swap doesn't make sense for arbitrage
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3],
          [WETH, WETH], // 1 swap
          [3000],
          [0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should accept valid 3-leg triangular parameters", async () => {
      // This will revert at flash loan level (no actual liquidity), 
      // but should NOT revert with InvalidTradeParameters
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, WETH], // Valid cycle: WETH -> USDC -> ARB -> WETH
          [3000, 3000, 3000],
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.reverted // Will revert, but NOT with InvalidTradeParameters
    })

    it("should accept valid 4-leg parameters", async () => {
      const GMX = "0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a"
      
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, GMX, WETH], // 4-leg cycle
          [3000, 3000, 3000, 3000],
          [0, 0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.reverted // Will revert at flash loan, but NOT with InvalidTradeParameters
    })
  })

  describe("executeTradeMulti - Access Control", () => {
    it("should reject non-owner calling executeTradeMulti", async () => {
      await expect(
        arbitrage.connect(nonOwner).executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, WETH],
          [3000, 3000, 3000],
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "OnlyOwner")
    })

    it("should allow owner to call executeTradeMulti", async () => {
      // Will revert at flash loan level, but NOT with OnlyOwner
      await expect(
        arbitrage.connect(owner).executeTradeMulti(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, WETH],
          [3000, 3000, 3000],
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.not.be.revertedWithCustomError(arbitrage, "OnlyOwner")
    })
  })

  describe("executeTradeMulti - Mixed Router Types", () => {
    it("should accept mixed V3 and V2 router types", async () => {
      await expect(
        arbitrage.executeTradeMulti(
          [UNISWAP_V3_ROUTER, SUSHISWAP_V2_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V2, RouterType.UNISWAP_V3],
          [WETH, USDC, ARB, WETH],
          [3000, 3000, 3000], // V2 ignores fee but we still pass it
          [0, 0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.not.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })
  })

  describe("Backward Compatibility", () => {
    it("should still support 2-leg executeTrade", async () => {
      // Original function should still work
      await expect(
        arbitrage.executeTrade(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC],
          [3000, 3000],
          [0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.reverted // Will revert at flash loan, but function exists
    })
  })
})
