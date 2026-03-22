# 🕵️‍♂️ Dynamic Pair Discovery Service

## Overview
The **Dynamic Pair Discovery Service** is an autonomous microservice designed to scan the Arbitrum blockchain in real-time for newly created liquidity pools. Its primary goal is to identify profitable trading opportunities (Arbitrage) moments after they are created, giving the **Arbitrage Bot** a significant speed advantage over competitors.

## 🚀 value Proposition
- **Zero Latency:** Detects pools at the block of creation (Block 0).
- **Automated Scaling:** No manual configuration needed for new tokens.
- **Alpha Generation:** Access to high-volatility pairs before they appear on aggregators like CoinGecko.

## 🛠️ Core Components
1.  **The Listener:** Subscribes to `PoolCreated` events on Factory contracts (Uniswap V3, Camelot, etc.).
2.  **The Validator:** Filters "Dust" pools (Low liquidity) to save resources.
3.  **The Scout:** Performs safety checks (Honeypot detection, Tax checks).
4.  **The Broadcaster:** Updates the Main Bot's configuration dynamically.

## 📂 Documentation Structure
- **[Architecture](./ARCHITECTURE.md):** Technical stack and system design.
- **[Development Plan](./DEVELOPMENT_PLAN.md):** Step-by-step implementation roadmap.
- **[Safety Protocols](./SAFETY_PROTOCOLS.md):** Critical security and honeypot detection logic.

## 🔗 Integration
This service operates independently but shares a data interface (Config/Redis) with the main `Arbitrage Bot`.
