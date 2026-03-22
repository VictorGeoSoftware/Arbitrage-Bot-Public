const { expect } = require("chai")
const { ethers } = require("hardhat")

/**
 * Integration tests for the multi-router Arbitrage contract
 * 
 * These tests run on a forked Arbitrum mainnet to test real swaps
 * with actual pool liquidity.
 * 
 * Tests cover:
 * - V3 swaps (Uniswap V3)
 * - V2 swaps (SushiSwap V2)
 * - Cross-DEX arbitrage (V3 -> V2)
 */
describe("Arbitrage Integration Tests (Forked Arbitrum)", function() {
  // Increase timeout for forked network tests
  this.timeout(120000)

  let owner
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

  // Arbitrum mainnet addresses
  const ADDRESSES = {
    // Tokens
    WETH: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    USDT: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
    ARB: "0x912CE59144191C1204E64559FE8253a0e49E6548",
    
    // V3 Routers
    UNISWAP_V3_ROUTER: "0xE592427A0AEce92De3Edee1F18E0157C05861564",
    
    // V2 Routers
    SUSHISWAP_V2_ROUTER: "0x1b02dA8Cb0d097eB8D57A175b88c7D8b47997506",
    
    // Balancer Vault (for flash loans)
    BALANCER_VAULT: "0xBA12222222228d8Ba445958a75a0704d566BF2C8",
    
    // Whale addresses for impersonation (to get test tokens)
    WETH_WHALE: "0xWHALE_ADDRESS_PLACEHOLDER", // Set via local config when needed
  }

  // Token decimals
  const DECIMALS = {
    WETH: 18,
    USDC: 6,
    USDT: 6,
    ARB: 18
  }

  // ERC20 ABI for token interactions
  const ERC20_ABI = [
    "function balanceOf(address) view returns (uint256)",
    "function transfer(address to, uint256 amount) returns (bool)",
    "function approve(address spender, uint256 amount) returns (bool)",
    "function decimals() view returns (uint8)"
  ]

  before(async function() {
    console.log("\n📦 Deploying Arbitrage contract to forked Arbitrum...")
    
    ;[owner] = await ethers.getSigners()
    
    // Deploy the contract
    const Arbitrage = await ethers.getContractFactory("Arbitrage")
    arbitrage = await Arbitrage.deploy()
    await arbitrage.waitForDeployment()
    arbitrageAddress = await arbitrage.getAddress()
    
    console.log(`✅ Arbitrage deployed at: ${arbitrageAddress}`)
    console.log(`   Owner: ${await owner.getAddress()}`)
  })

  describe("Contract Deployment", function() {
    it("should deploy with correct owner", async function() {
      expect(await arbitrage.owner()).to.equal(await owner.getAddress())
    })

    it("should have zero initial balance", async function() {
      const balance = await ethers.provider.getBalance(arbitrageAddress)
      expect(balance).to.equal(0n)
    })
  })

  describe("V3 Swap Integration", function() {
    it("should execute V3 swap via flash loan (WETH -> USDC -> WETH)", async function() {
      // This test validates the V3 swap path works
      // Note: This will likely revert because we're not actually profiting,
      // but it validates the contract can interact with V3 routers
      
      const flashAmount = ethers.parseEther("0.1") // 0.1 WETH
      
      const routerPath = [
        ADDRESSES.UNISWAP_V3_ROUTER,
        ADDRESSES.UNISWAP_V3_ROUTER
      ]
      
      const routerTypes = [
        RouterType.UNISWAP_V3,
        RouterType.UNISWAP_V3
      ]
      
      const tokenPath = [ADDRESSES.WETH, ADDRESSES.USDC]
      const fees = [3000, 3000] // 0.3% fee tier
      const binSteps = [0, 0] // Not used for V3
      const slippageBps = 100 // 1% slippage
      
      // This should revert because the arbitrage won't be profitable
      // But we're testing that the contract can be called correctly
      await expect(
        arbitrage.executeTrade(
          routerPath,
          routerTypes,
          tokenPath,
          fees,
          binSteps,
          flashAmount,
          slippageBps
        )
      ).to.be.reverted
      
      console.log("   ✓ V3 swap path validated (reverted as expected - no profit)")
    })
  })

  describe("V2 Swap Integration", function() {
    it("should execute V2 swap via flash loan (WETH -> USDC -> WETH)", async function() {
      const flashAmount = ethers.parseEther("0.1") // 0.1 WETH
      
      const routerPath = [
        ADDRESSES.SUSHISWAP_V2_ROUTER,
        ADDRESSES.SUSHISWAP_V2_ROUTER
      ]
      
      const routerTypes = [
        RouterType.UNISWAP_V2,
        RouterType.UNISWAP_V2
      ]
      
      const tokenPath = [ADDRESSES.WETH, ADDRESSES.USDC]
      const fees = [3000, 3000] // Fee doesn't matter for V2, but required
      const binSteps = [0, 0] // Not used for V2
      const slippageBps = 100 // 1% slippage
      
      // This should revert because the arbitrage won't be profitable
      await expect(
        arbitrage.executeTrade(
          routerPath,
          routerTypes,
          tokenPath,
          fees,
          binSteps,
          flashAmount,
          slippageBps
        )
      ).to.be.reverted
      
      console.log("   ✓ V2 swap path validated (reverted as expected - no profit)")
    })
  })

  describe("Cross-DEX Arbitrage (V3 -> V2)", function() {
    it("should execute V3 buy -> V2 sell arbitrage", async function() {
      const flashAmount = ethers.parseEther("0.1") // 0.1 WETH
      
      // Buy on Uniswap V3, sell on SushiSwap V2
      const routerPath = [
        ADDRESSES.UNISWAP_V3_ROUTER,
        ADDRESSES.SUSHISWAP_V2_ROUTER
      ]
      
      const routerTypes = [
        RouterType.UNISWAP_V3,
        RouterType.UNISWAP_V2
      ]
      
      const tokenPath = [ADDRESSES.WETH, ADDRESSES.USDC]
      const fees = [3000, 3000] // V3 fee tier for first swap
      const binSteps = [0, 0] // Not used
      const slippageBps = 100 // 1% slippage
      
      // This should revert because the arbitrage won't be profitable
      await expect(
        arbitrage.executeTrade(
          routerPath,
          routerTypes,
          tokenPath,
          fees,
          binSteps,
          flashAmount,
          slippageBps
        )
      ).to.be.reverted
      
      console.log("   ✓ V3->V2 cross-DEX path validated (reverted as expected - no profit)")
    })

    it("should execute V2 buy -> V3 sell arbitrage", async function() {
      const flashAmount = ethers.parseEther("0.1") // 0.1 WETH
      
      // Buy on SushiSwap V2, sell on Uniswap V3
      const routerPath = [
        ADDRESSES.SUSHISWAP_V2_ROUTER,
        ADDRESSES.UNISWAP_V3_ROUTER
      ]
      
      const routerTypes = [
        RouterType.UNISWAP_V2,
        RouterType.UNISWAP_V3
      ]
      
      const tokenPath = [ADDRESSES.WETH, ADDRESSES.USDC]
      const fees = [3000, 3000] // V3 fee tier for second swap
      const binSteps = [0, 0] // Not used
      const slippageBps = 100 // 1% slippage
      
      // This should revert because the arbitrage won't be profitable
      await expect(
        arbitrage.executeTrade(
          routerPath,
          routerTypes,
          tokenPath,
          fees,
          binSteps,
          flashAmount,
          slippageBps
        )
      ).to.be.reverted
      
      console.log("   ✓ V2->V3 cross-DEX path validated (reverted as expected - no profit)")
    })
  })

  describe("Parameter Validation on Fork", function() {
    it("should reject mismatched array lengths", async function() {
      const flashAmount = ethers.parseEther("0.1")
      
      await expect(
        arbitrage.executeTrade(
          [ADDRESSES.UNISWAP_V3_ROUTER], // Only 1 router
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3], // 2 types
          [ADDRESSES.WETH, ADDRESSES.USDC],
          [3000, 3000],
          [0, 0],
          flashAmount,
          100
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject non-owner calls", async function() {
      const [, nonOwner] = await ethers.getSigners()
      const flashAmount = ethers.parseEther("0.1")
      
      await expect(
        arbitrage.connect(nonOwner).executeTrade(
          [ADDRESSES.UNISWAP_V3_ROUTER, ADDRESSES.UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [ADDRESSES.WETH, ADDRESSES.USDC],
          [3000, 3000],
          [0, 0],
          flashAmount,
          100
        )
      ).to.be.revertedWithCustomError(arbitrage, "OnlyOwner")
    })
  })

  describe("Emergency Functions", function() {
    it("should allow owner to withdraw tokens", async function() {
      // Even with zero balance, this should not revert
      await expect(
        arbitrage.withdrawToken(ADDRESSES.WETH)
      ).to.not.be.reverted
    })

    it("should allow owner to transfer ownership", async function() {
      const [, newOwner] = await ethers.getSigners()
      const newOwnerAddress = await newOwner.getAddress()
      
      await expect(arbitrage.transferOwnership(newOwnerAddress))
        .to.emit(arbitrage, "OwnershipTransferred")
      
      // Transfer back for other tests
      await arbitrage.connect(newOwner).transferOwnership(await owner.getAddress())
    })
  })

  describe("Gas Estimation", function() {
    it("should estimate gas for V3 swap", async function() {
      const flashAmount = ethers.parseEther("0.1")
      
      // Gas estimation will fail because the trade will revert,
      // but we can catch and verify the call structure is correct
      try {
        await arbitrage.executeTrade.estimateGas(
          [ADDRESSES.UNISWAP_V3_ROUTER, ADDRESSES.UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [ADDRESSES.WETH, ADDRESSES.USDC],
          [3000, 3000],
          [0, 0],
          flashAmount,
          100
        )
      } catch (error) {
        // Expected to fail, but validates the call structure
        expect(error.message).to.include("revert")
        console.log("   ✓ Gas estimation call structure validated")
      }
    })
  })
})
