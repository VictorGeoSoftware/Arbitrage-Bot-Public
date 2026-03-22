# Arbitrage Assistant Architecture

## 🧠 Overview
The **Arbitrage Assistant** acts as the "Brain" of the trading system, providing macro-level intelligence to the "Muscle" (the Trading Bot). Instead of hardcoding safety parameters, the Assistant continuously analyzes market conditions and dynamically tunes the bot's behavior in real-time via WebSocket.

## 🏗 System Architecture

```mermaid
graph TD
    A[Binance API] -->|Market Data| B(Assistant Service)
    B -->|Regime Analysis| C{Regime Detector}
    B -->|Volume Analysis| D{Liquidity Service}
    
    C -->|Normal/Volatile/Crash| E[Overlay Service]
    D -->|Low/Med/High Tier| E
    
    F[Trading Bot] -->|Execution Reports| G[Feedback Service]
    G -->|Blacklist Updates| E
    
    E -->|Config Overlay JSON| F
    F -->|Dynamic Adjustment| H[Bot Execution Engine]
```

---

## 🧩 Core Services

### 1. Market Data Service
- **Source**: Binance API (Web2)
- **Interval**: Every 10 seconds
- **Metrics**: 
  - Price (BTC, ETH, ARB)
  - Volatility (Range %)
  - Drawdown (% drop from peak)
  - Volume (ETH 1h Aggregated)

### 2. Regime Service
Determines the **Market Regime** based on volatility and drawdown.
- **NORMAL**: Low volatility, stable trend.
- **HIGH_VOL**: High volatility (>3%), but no crash.
- **CRASH**: Severe drawdown (>5%) or extreme volatility.

### 3. Liquidity Service
Determines the **Global Liquidity Tier** based on ETH trading volume.
- **LOW**: < 1,000 ETH / hour (Dry Market)
- **MEDIUM**: 1,000 - 10,000 ETH / hour
- **HIGH**: > 10,000 ETH / hour (Active Market)

### 4. Feedback Service
Listens for **Execution Reports** from the bot.
- Tracks failure counts per pair.
- **Action**: Automatically **Blacklists** a pair after 3 consecutive failures.
- **Cooldown**: Removes from blacklist after 5 minutes.

---

## ⚙️ Dynamic Configuration (The "Overlay")

The Assistant broadcasts a JSON "Overlay" that overrides the bot's `config.json` in memory.

### 1. Market Regime Impacts
| Regime | `LIQUIDITY_THRESHOLD` | `PRICE_DIFFERENCE` | Reason |
|:---|:---:|:---:|:---|
| **NORMAL** | `10` | `0.3%` | Standard operation. |
| **HIGH_VOL** | `8` | `0.5%` | Lower threshold to catch fast moves, but higher spread required. |
| **CRASH** | `15` | `1.0%` | **Safety Mode**. Requires deep pools and huge profit margin to risk trading. |

### 2. Liquidity Tier Impacts
Multiplies the base `LIQUIDITY_THRESHOLD`:
- **LOW Tier**: `x1.5` (e.g., 10 -> 15). Forces bot to ignore shallow pools.
- **HIGH Tier**: `x0.8` (e.g., 10 -> 8). Allows trading in slightly shallower pools.

### 3. Blacklist Impacts
- **Parameter**: `global.BLACKLISTED_PAIRS` array.
- **Bot Action**: Iterates through `TRADING_PAIRS` and sets `enabled: false` for any matching pair.

---

## 🔄 Data Flow Example

1.  **Event**: Market Crashes (ETH drops 6%).
2.  **Assistant**: `RegimeService` detects **CRASH**.
3.  **Assistant**: `LiquidityService` detects High Volume (panic selling) -> **HIGH Tier**.
4.  **Calculation**:
    - Base Threshold (Crash): `15`
    - Liquidity Multiplier (High): `x0.8`
    - **Final Threshold**: `12`
    - **Min Profit**: `1.0%`
5.  **Broadcast**: JSON sent via WebSocket to `localhost:3002`.
6.  **Bot**: `DynamicConfig` receives update.
    - Updates `LIQUIDITY_THRESHOLD` to `12`.
    - Updates `PRICE_DIFFERENCE` to `1.0%`.
7.  **Execution**: Bot instantly stops taking small 0.5% trades and waits for massive 1%+ opportunities, protecting capital.

---

## 🚀 How to Run
1.  **Start Assistant**:
    ```bash
    cd "Arbitrage Assistant"
    npm start
    ```
2.  **Start Bot**:
    ```bash
    cd "Arbitrage"
    node bot_v3.js
    ```
