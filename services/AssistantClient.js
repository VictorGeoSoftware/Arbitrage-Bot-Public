const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

/**
 * Service to communicate with the local Arbitrage Assistant
 */
class AssistantClient {
    constructor(options = {}) {
        this.wsUrl = options.url || 'ws://localhost:3002';
        this.reconnectInterval = options.reconnectInterval || 5000;
        this.ws = null;
        this.onConfigUpdate = null; // Callback function
        this.onConnectCallback = null; // Callback for when connection is established
        this.isConnected = false;
        this.shouldReconnect = true;
    }

    /**
     * Connect to the Assistant WebSocket server
     * @param {Function} onConfigUpdateCallback - Function to call when new config arrives
     * @param {Function} onConnectCallback - Optional function to call when connected
     */
    connect(onConfigUpdateCallback, onConnectCallback = null) {
        if (onConfigUpdateCallback) {
            this.onConfigUpdate = onConfigUpdateCallback;
        }
        if (onConnectCallback) {
            this.onConnectCallback = onConnectCallback;
        }

        try {
            console.log(`[AssistantClient] Connecting to ${this.wsUrl}...`);
            this.ws = new WebSocket(this.wsUrl);

            this.ws.on('open', () => {
                console.log('[AssistantClient] Connected to Arbitrage Assistant');
                this.isConnected = true;
                
                if (this.onConnectCallback) {
                    this.onConnectCallback();
                }
            });

            this.ws.on('message', (data) => {
                try {
                    const message = JSON.parse(data);
                    if (message.type === 'config-update' && message.payload) {
                        console.log(`[AssistantClient] Received config update (Regime: ${message.payload.metadata?.regime || 'unknown'})`);
                        
                        if (this.onConfigUpdate) {
                            this.onConfigUpdate(message.payload);
                        }
                    }
                } catch (e) {
                    console.error('[AssistantClient] Error parsing message:', e.message);
                }
            });

            this.ws.on('close', () => {
                console.log('[AssistantClient] Disconnected from Assistant');
                this.isConnected = false;
                if (this.shouldReconnect) {
                    setTimeout(() => this.connect(), this.reconnectInterval);
                }
            });

            this.ws.on('error', (err) => {
                console.error('[AssistantClient] Connection error:', err.message);
                this.ws.close();
            });

        } catch (err) {
            console.error('[AssistantClient] Setup error:', err.message);
            if (this.shouldReconnect) {
                setTimeout(() => this.connect(), this.reconnectInterval);
            }
        }
    }

    disconnect() {
        this.shouldReconnect = false;
        if (this.ws) {
            this.ws.close();
        }
    }

    /**
     * Send execution report to Assistant for feedback loop
     * Enables automatic pair blacklisting based on failures
     * @param {Object} report - Execution report object
     * @param {string} report.pair - Trading pair name (e.g., "WETH/ARB")
     * @param {string} report.action - Action type (e.g., "SHADOW_TRADE", "EXECUTION")
     * @param {boolean} report.success - Whether the action succeeded
     * @param {string} [report.reason] - Failure reason (if success=false)
     * @param {Object} [report.details] - Additional details (profit, gas, etc.)
     */
    sendExecutionReport(report) {
        if (!this.ws || !this.isConnected) {
            // Silently skip if not connected - don't spam logs
            return;
        }

        if (this.ws.readyState !== WebSocket.OPEN) {
            console.warn('[AssistantClient] Cannot send report - WebSocket not open');
            return;
        }

        try {
            const message = JSON.stringify({
                type: 'execution-report',
                payload: {
                    ...report,
                    timestamp: Date.now()
                }
            });

            this.ws.send(message);
            
            // Log success/failure differently
            if (report.success) {
                console.log(`[AssistantClient] 📤 Sent success report for ${report.pair}`);
            } else {
                console.log(`[AssistantClient] 📤 Sent failure report for ${report.pair}: ${report.reason || 'Unknown'}`);
            }
        } catch (err) {
            console.error('[AssistantClient] Failed to send execution report:', err.message);
        }
    }

    /**
     * Request Assistant to track a pair for targeted liquidity monitoring
     * @param {string} pairName - e.g. "WETH/ARB"
     * @param {string} poolAddress - Contract address
     * @param {string} token0 - Address of token0
     * @param {string} token1 - Address of token1
     */
    trackPair(pairName, poolAddress, token0, token1) {
        if (!this.isConnectedToAssistant()) return;
        
        try {
            const message = JSON.stringify({
                type: 'track-pair',
                payload: {
                    pair: pairName,
                    address: poolAddress,
                    token0: token0,
                    token1: token1
                }
            });
            this.ws.send(message);
        } catch (err) {
            console.error('[AssistantClient] Failed to send track-pair request:', err.message);
        }
    }

    /**
     * Notify Assistant about a discovered Liquidity Book pool for health monitoring
     * Called once per unique pool when the bot first interacts with it
     * @param {string} pairName - e.g. "WETH/PENDLE"
     * @param {string} poolAddress - LB Pair contract address
     * @param {string} dex - DEX identifier (e.g. "trader-joe-v2.1")
     */
    notifyLBPoolDiscovered(pairName, poolAddress, dex) {
        if (!this.isConnectedToAssistant()) return;
        
        try {
            const message = JSON.stringify({
                type: 'lb-pool-discovered',
                payload: {
                    pair: pairName,
                    address: poolAddress,
                    dex: dex || 'trader-joe-v2.1',
                    timestamp: Date.now()
                }
            });
            this.ws.send(message);
            console.log(`[AssistantClient] 📡 Notified Assistant of LB pool: ${pairName} @ ${poolAddress.slice(0, 10)}...`);
        } catch (err) {
            console.error('[AssistantClient] Failed to send lb-pool-discovered:', err.message);
        }
    }

    /**
     * Check if connected to Assistant
     * @returns {boolean}
     */
    isConnectedToAssistant() {
        return this.isConnected && this.ws?.readyState === WebSocket.OPEN;
    }
}

module.exports = new AssistantClient();
