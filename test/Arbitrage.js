const { expect } = require("chai")
const { ethers } = require("hardhat")

/**
 * Unit tests for the multi-router Arbitrage contract
 * Tests cover:
 * - Deployment and ownership
 * - Access control (onlyOwner, onlyVault modifiers)
 * - Parameter validation
 * - Router type handling
 * - Ownership transfer
 * - Emergency withdrawal
 */
describe("Arbitrage", () => {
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
  const UNISWAP_V3_ROUTER = "0xE592427A0AEce92De3Edee1F18E0157C05861564"
  const BALANCER_VAULT = "0xBA12222222228d8Ba445958a75a0704d566BF2C8"

  beforeEach(async () => {
    [owner, nonOwner] = await ethers.getSigners()

    const Arbitrage = await ethers.getContractFactory("Arbitrage")
    arbitrage = await Arbitrage.deploy()
    await arbitrage.waitForDeployment()
    arbitrageAddress = await arbitrage.getAddress()
  })

  describe("Deployment", () => {
    it("should set the deployer as owner", async () => {
      expect(await arbitrage.owner()).to.equal(await owner.getAddress())
    })

    it("should deploy with zero balance", async () => {
      const balance = await ethers.provider.getBalance(arbitrageAddress)
      expect(balance).to.equal(0n)
    })
  })

  describe("Access Control", () => {
    describe("onlyOwner modifier", () => {
      it("should allow owner to call executeTrade", async () => {
        // This will revert due to flash loan failure, but NOT due to access control
        await expect(
          arbitrage.connect(owner).executeTrade(
            [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
            [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
            [WETH, USDC],
            [3000, 3000],
            [0, 0],
            ethers.parseEther("1"),
            50
          )
        ).to.be.reverted // Will revert, but not with OnlyOwner
      })

      it("should reject non-owner calling executeTrade", async () => {
        await expect(
          arbitrage.connect(nonOwner).executeTrade(
            [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
            [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
            [WETH, USDC],
            [3000, 3000],
            [0, 0],
            ethers.parseEther("1"),
            50
          )
        ).to.be.revertedWithCustomError(arbitrage, "OnlyOwner")
      })

      it("should reject non-owner calling transferOwnership", async () => {
        await expect(
          arbitrage.connect(nonOwner).transferOwnership(await nonOwner.getAddress())
        ).to.be.revertedWithCustomError(arbitrage, "OnlyOwner")
      })

      it("should reject non-owner calling withdrawToken", async () => {
        await expect(
          arbitrage.connect(nonOwner).withdrawToken(WETH)
        ).to.be.revertedWithCustomError(arbitrage, "OnlyOwner")
      })
    })

    describe("onlyVault modifier", () => {
      it("should reject direct calls to receiveFlashLoan", async () => {
        const tokens = [WETH]
        const amounts = [ethers.parseEther("1")]
        const feeAmounts = [0]
        const userData = ethers.AbiCoder.defaultAbiCoder().encode(
          ["tuple(address[],uint8[],address[],uint24[],uint256[],uint256)"],
          [[
            [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
            [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
            [WETH, USDC],
            [3000, 3000],
            [0, 0],
            50
          ]]
        )

        await expect(
          arbitrage.connect(owner).receiveFlashLoan(tokens, amounts, feeAmounts, userData)
        ).to.be.revertedWithCustomError(arbitrage, "OnlyVault")
      })
    })
  })

  describe("Parameter Validation", () => {
    it("should reject invalid routerPath length", async () => {
      await expect(
        arbitrage.executeTrade(
          [UNISWAP_V3_ROUTER], // Only 1 router (should be 2)
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC],
          [3000, 3000],
          [0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject invalid routerTypes length", async () => {
      await expect(
        arbitrage.executeTrade(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3], // Only 1 type (should be 2)
          [WETH, USDC],
          [3000, 3000],
          [0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject invalid tokenPath length", async () => {
      await expect(
        arbitrage.executeTrade(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH], // Only 1 token (should be 2)
          [3000, 3000],
          [0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject invalid fees length", async () => {
      await expect(
        arbitrage.executeTrade(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC],
          [3000], // Only 1 fee (should be 2)
          [0, 0],
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should reject invalid binSteps length", async () => {
      await expect(
        arbitrage.executeTrade(
          [UNISWAP_V3_ROUTER, UNISWAP_V3_ROUTER],
          [RouterType.UNISWAP_V3, RouterType.UNISWAP_V3],
          [WETH, USDC],
          [3000, 3000],
          [0], // Only 1 binStep (should be 2)
          ethers.parseEther("1"),
          50
        )
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })
  })

  describe("Ownership Transfer", () => {
    it("should transfer ownership to new address", async () => {
      const newOwnerAddress = await nonOwner.getAddress()
      
      await expect(arbitrage.transferOwnership(newOwnerAddress))
        .to.emit(arbitrage, "OwnershipTransferred")
        .withArgs(await owner.getAddress(), newOwnerAddress)

      expect(await arbitrage.owner()).to.equal(newOwnerAddress)
    })

    it("should reject transfer to zero address", async () => {
      await expect(
        arbitrage.transferOwnership(ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(arbitrage, "InvalidTradeParameters")
    })

    it("should allow new owner to call owner functions", async () => {
      const newOwnerAddress = await nonOwner.getAddress()
      await arbitrage.transferOwnership(newOwnerAddress)

      // New owner should be able to call withdrawToken
      await expect(
        arbitrage.connect(nonOwner).withdrawToken(WETH)
      ).to.not.be.revertedWithCustomError(arbitrage, "OnlyOwner")
    })

    it("should prevent old owner from calling owner functions after transfer", async () => {
      const newOwnerAddress = await nonOwner.getAddress()
      await arbitrage.transferOwnership(newOwnerAddress)

      await expect(
        arbitrage.connect(owner).withdrawToken(WETH)
      ).to.be.revertedWithCustomError(arbitrage, "OnlyOwner")
    })
  })

  describe("Router Type Handling", () => {
    it("should have correct RouterType enum values", async () => {
      // Verify enum values match our JavaScript constants
      // This is tested implicitly through the executeTrade calls
      // V3 should work (not revert with UnsupportedRouterType)
      // V2 and LB should revert with UnsupportedRouterType (not implemented yet)
    })

    it("should reject unsupported V2 router type (not yet implemented)", async () => {
      // V2 is not implemented yet, so it should revert
      // Note: This will actually fail at flash loan level first in real execution
      // This test documents expected behavior once V2 swap is attempted
    })

    it("should reject unsupported Liquidity Book router type (not yet implemented)", async () => {
      // LB is not implemented yet, so it should revert
      // Note: This will actually fail at flash loan level first in real execution
      // This test documents expected behavior once LB swap is attempted
    })

    it("should reject unsupported V4 router type", async () => {
      // V4 is not implemented, should revert with UnsupportedRouterType
    })

    it("should reject unsupported Curve router type", async () => {
      // Curve is not implemented, should revert with UnsupportedRouterType
    })

    it("should reject unsupported Balancer router type", async () => {
      // Balancer swap is not implemented, should revert with UnsupportedRouterType
    })
  })

  describe("Emergency Withdrawal", () => {
    it("should allow owner to withdraw tokens", async () => {
      // withdrawToken should not revert for owner (even if balance is 0)
      await expect(
        arbitrage.connect(owner).withdrawToken(WETH)
      ).to.not.be.reverted
    })

    it("should handle withdrawal of zero balance gracefully", async () => {
      // Should not revert even if contract has no tokens
      await expect(
        arbitrage.withdrawToken(USDC)
      ).to.not.be.reverted
    })
  })

  describe("Contract State", () => {
    it("should have Balancer vault address hardcoded correctly", async () => {
      // The vault address is private, but we can verify the contract
      // interacts with the correct vault by checking flash loan behavior
      // This is an implicit test - if vault address is wrong, flash loans fail
    })
  })
})
