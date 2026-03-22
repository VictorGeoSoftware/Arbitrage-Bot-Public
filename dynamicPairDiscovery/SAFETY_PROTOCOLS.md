# 🛡️ Safety Protocols & Honeypot Detection

## 🚨 The Golden Rule
**"Never trade a token unless you have simulated a Sell."**
Buying is often easy; selling is where honeypots trap you.

## 🧪 Simulation Protocol (The "Acid Test")
Before adding any discovered pool to the active trading list, the service must perform a **Simulation Sequence** locally (without spending real gas).

### Step 1: The Buy Simulation
- **Action:** Simulate swapping 0.1 WETH for the new Token.
- **Check:** Does it revert?
- **Check:** Do we receive the expected amount of Tokens? (Calculated via Quoter vs Balance Change).
- **Risk:** If received amount is < 90% of Quoted amount -> **High Buy Tax**.

### Step 2: The Approval Simulation
- **Action:** Simulate `approve(Router, amount)` for the new Token.
- **Check:** Does it revert?
- **Risk:** Some tokens block approvals for normal users.

### Step 3: The Sell Simulation (Critical)
- **Action:** Simulate swapping the received Tokens back to WETH.
- **Check:** Does it revert? (Common Honeypot tactic: `transferFrom` disabled).
- **Check:** Do we receive WETH back?
- **Check:** Is the `Effective Tax` (Buy Tax + Sell Tax) > 5%?
- **Decision:** If Revert OR Tax > 5% -> **BLACKLIST**.

## 🧠 Advanced Checks

### 1. Liquidity Verification
- **Problem:** Anyone can create a pool with 1 billion tokens and 0.0001 ETH. The price looks valid, but depth is zero.
- **Protocol:**
  - Check `WETH.balanceOf(poolAddress)`.
  - If Balance < $10,000 (USD equivalent) -> **IGNORE (Dust)**.
  - *Note:* We only care about the "Hard Asset" side (WETH/USDC/ARB). The new token's supply is irrelevant.

### 2. Proxy Detection
- **Problem:** Contract code is a Proxy pointing to a malicious implementation (or can be upgraded later).
- **Protocol:**
  - Check if contract code contains `DELEGATECALL` or standard Proxy storage slots.
  - **Policy:** We generally avoid trading Proxies unless they are verified tokens (USDC, ARB). For random new tokens, Proxy = **HIGH RISK**.

### 3. Rug Pull Risk (Liquidity Removal)
- **Problem:** Creator adds liquidity, waits for buys, then pulls 100% of liquidity.
- **Mitigation:**
  - Monitor `Burn` or `Lock` events for the LP tokens. (Hard to do in real-time for V3 as LP is an NFT).
  - **Strategy:** Since we are doing *Arbitrage* (Atomic), rug pull risk is low *during* the tx. The risk is holding the bag.
  - **Atomic Arb Advantage:** We buy and sell in the SAME transaction. If we can't sell, the whole tx reverts.
  - **Conclusion:** For Atomic Arbitrage, **Honeypot Detection** (Step 3) is more important than Liquidity Lock checks.

## 🛑 Blacklist Management
The service maintains a `blacklist.json`.
- **Permanent Bans:** Tokens that failed simulation (Reverts).
- **Temporary Bans:** Low liquidity (Check again in 1 hour).
