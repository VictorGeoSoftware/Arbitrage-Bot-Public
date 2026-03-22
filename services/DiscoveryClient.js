/**
 * @fileoverview Discovery Client
 * @description Connects to Token Hunter service to receive new trading pairs in real-time
 */

const WebSocket = require('ws');

/**
 * Client for Token Hunter - Dynamic Pair Discovery Service
 */
class DiscoveryClient {
    constructor(options = {}) {
        /** @type {string} */
        this.wsUrl = options.url || process.env.DISCOVERY_WS_URL || 'ws://localhost:3005';
        
        /** @type {number} */
        this.reconnectInterval = options.reconnectInterval || 5000;
        
        /** @type {number} */
        this.maxReconnectAttempts = options.maxReconnectAttempts || 10;
        
        /** @type {WebSocket|null} */
        this.ws = null;
        
        /** @type {boolean} */
        this.isConnected = false;
        
        /** @type {boolean} */
        this.shouldReconnect = true;
        
        /** @type {number} */
        this.reconnectAttempts = 0;
        
        /** @type {string|null} */
        this.clientId = null;
        
        /** @type {Function|null} */
        this.onNewPairCallback = null;
        
        /** @type {Function|null} */
        this.onConnectCallback = null;
        
        /** @type {Function|null} */
        this.onDisconnectCallback = null;
        
        /** @type {Set<string>} */
        this.receivedPairs = new Set();
        
        /** @type {Object} */
        this.stats = {
            pairsReceived: 0,
            pairsAdded: 0,
            duplicatesSkipped: 0,
            connectionAttempts: 0,
        };
    }

    /**
     * Connect to the Token Hunter WebSocket server
     * @param {Object} callbacks - Callback functions
     * @param {Function} callbacks.onNewPair - Called when a new pair is discovered
     * @param {Function} [callbacks.onConnect] - Called when connected
     * @param {Function} [callbacks.onDisconnect] - Called when disconnected
     */
    connect(callbacks = {}) {
        if (callbacks.onNewPair) {
            this.onNewPairCallback = callbacks.onNewPair;
        }
        if (callbacks.onConnect) {
            this.onConnectCallback = callbacks.onConnect;
        }
        if (callbacks.onDisconnect) {
            this.onDisconnectCallback = callbacks.onDisconnect;
        }

        this.stats.connectionAttempts++;

        try {
            console.log(`[DiscoveryClient] Connecting to Token Hunter at ${this.wsUrl}...`);
            this.ws = new WebSocket(this.wsUrl);

            this.ws.on('open', () => {
                console.log('[DiscoveryClient] ✅ Connected to Token Hunter');
                this.isConnected = true;
                this.reconnectAttempts = 0;
                
                // Subscribe to new-pair channel
                this.subscribe('new-pair');
                
                if (this.onConnectCallback) {
                    this.onConnectCallback();
                }
            });

            this.ws.on('message', (data) => {
                this.handleMessage(data);
            });

            this.ws.on('close', (code, reason) => {
                console.log(`[DiscoveryClient] Disconnected (code: ${code})`);
                this.isConnected = false;
                this.clientId = null;
                
                if (this.onDisconnectCallback) {
                    this.onDisconnectCallback(code, reason);
                }
                
                this.attemptReconnect();
            });

            this.ws.on('error', (err) => {
                console.error('[DiscoveryClient] Connection error:', err.message);
            });

            // Handle pong for heartbeat
            this.ws.on('pong', () => {
                // Connection is alive
            });

        } catch (err) {
            console.error('[DiscoveryClient] Setup error:', err.message);
            this.attemptReconnect();
        }
    }

    /**
     * Handle incoming WebSocket message
     * @param {Buffer} data - Raw message data
     * @private
     */
    handleMessage(data) {
        try {
            const message = JSON.parse(data.toString());

            switch (message.type) {
                case 'welcome':
                    this.clientId = message.clientId;
                    console.log(`[DiscoveryClient] Assigned ID: ${this.clientId}`);
                    break;

                case 'new-pair':
                    this.handleNewPair(message.data);
                    break;

                case 'subscribed':
                    console.log(`[DiscoveryClient] Subscribed to: ${message.channel}`);
                    break;

                case 'pong':
                    // Heartbeat response
                    break;

                case 'rejected-pair':
                    // Optional: log rejected pairs for debugging
                    console.log(`[DiscoveryClient] Pair rejected: ${message.data?.poolAddress} - ${message.data?.rejection?.reason}`);
                    break;

                default:
                    console.log(`[DiscoveryClient] Unknown message type: ${message.type}`);
            }

        } catch (err) {
            console.error('[DiscoveryClient] Failed to parse message:', err.message);
        }
    }

    /**
     * Handle new pair discovery
     * @param {Object} pairData - New pair data from Token Hunter
     * @private
     */
    handleNewPair(pairData) {
        this.stats.pairsReceived++;

        const poolAddress = pairData.poolAddress?.toLowerCase();
        
        // Check for duplicates
        if (this.receivedPairs.has(poolAddress)) {
            this.stats.duplicatesSkipped++;
            console.log(`[DiscoveryClient] Duplicate pair skipped: ${poolAddress}`);
            return;
        }

        this.receivedPairs.add(poolAddress);

        console.log(`[DiscoveryClient] 🆕 New pair discovered!`);
        console.log(`   Pool: ${pairData.poolAddress}`);
        console.log(`   DEX: ${pairData.dexName || pairData.dex?.name}`);
        console.log(`   Base Token: ${pairData.baseToken?.symbol}`);
        console.log(`   Liquidity: $${pairData.liquidityUSD?.toLocaleString() || pairData.liquidity?.usdValue?.toLocaleString() || 'N/A'}`);

        // Convert to bot's trading pair format
        const tradingPair = this.convertToTradingPair(pairData);

        if (tradingPair && this.onNewPairCallback) {
            this.stats.pairsAdded++;
            this.onNewPairCallback(tradingPair, pairData);
        }
    }

    /**
     * Convert Token Hunter pair data to bot's TRADING_PAIRS format
     * @param {Object} pairData - Raw pair data from Token Hunter
     * @returns {Object|null} Trading pair in bot format
     * @private
     */
    convertToTradingPair(pairData) {
        const baseToken = pairData.baseToken;
        const token0 = pairData.token0;
        const token1 = pairData.token1;

        if (!token0 || !token1) {
            console.warn('[DiscoveryClient] Missing token addresses, skipping pair');
            return null;
        }

        // Determine pair name
        const baseSymbol = baseToken?.symbol || 'UNKNOWN';
        const quoteSymbol = pairData.quoteToken?.symbol || 'TOKEN';
        const pairName = `${quoteSymbol}/${baseSymbol}`;

        // Calculate conservative parameters based on liquidity
        const liquidityUSD = pairData.liquidityUSD || pairData.liquidity?.usdValue || 10000;
        const isLowLiquidity = liquidityUSD < 50000;

        return {
            name: pairName,
            enabled: true,
            token0: token0,
            token1: token1,
            poolAddress: pairData.poolAddress,
            fee: pairData.fee || 3000,
            dexId: pairData.dexId || pairData.dex?.id,
            dexName: pairData.dexName || pairData.dex?.name,
            // Conservative defaults for newly discovered pairs
            minPriceDifference: isLowLiquidity ? 1.5 : 1.0,
            liquidityThreshold: Math.min(liquidityUSD * 0.001, 10), // 0.1% of liquidity or max 10 ETH
            maxPoolUtilization: isLowLiquidity ? 30 : 50,
            slippageTolerance: isLowLiquidity ? 1.5 : 1.0,
            minProfitAfterSlippage: 0.1,
            defaultFlashLoanAmount: isLowLiquidity ? '0.1' : '0.2',
            maxFlashLoanAmount: isLowLiquidity ? '0.5' : '1',
            // Metadata
            discoveredAt: pairData.discoveredAt || Date.now(),
            liquidityUSD: liquidityUSD,
            source: 'token-hunter',
            notes: `Auto-discovered by Token Hunter. Liquidity: $${liquidityUSD.toLocaleString()}`
        };
    }

    /**
     * Subscribe to a channel
     * @param {string} channel - Channel name (new-pair, rejected-pair, all)
     */
    subscribe(channel) {
        if (!this.isConnected || !this.ws) return;

        this.ws.send(JSON.stringify({
            type: 'subscribe',
            channel: channel
        }));
    }

    /**
     * Unsubscribe from a channel
     * @param {string} channel - Channel name
     */
    unsubscribe(channel) {
        if (!this.isConnected || !this.ws) return;

        this.ws.send(JSON.stringify({
            type: 'unsubscribe',
            channel: channel
        }));
    }

    /**
     * Send ping to keep connection alive
     */
    ping() {
        if (!this.isConnected || !this.ws) return;

        this.ws.send(JSON.stringify({ type: 'ping' }));
    }

    /**
     * Attempt to reconnect after disconnect
     * @private
     */
    attemptReconnect() {
        if (!this.shouldReconnect) return;

        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            console.error(`[DiscoveryClient] Max reconnect attempts (${this.maxReconnectAttempts}) reached`);
            return;
        }

        this.reconnectAttempts++;
        const delay = Math.min(this.reconnectInterval * this.reconnectAttempts, 30000);
        
        console.log(`[DiscoveryClient] Reconnecting in ${delay / 1000}s (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
        
        setTimeout(() => {
            this.connect({
                onNewPair: this.onNewPairCallback,
                onConnect: this.onConnectCallback,
                onDisconnect: this.onDisconnectCallback,
            });
        }, delay);
    }

    /**
     * Disconnect from Token Hunter
     */
    disconnect() {
        this.shouldReconnect = false;
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
        this.isConnected = false;
        console.log('[DiscoveryClient] Disconnected');
    }

    /**
     * Check if connected to Token Hunter
     * @returns {boolean}
     */
    isConnectedToDiscovery() {
        return this.isConnected && this.ws?.readyState === WebSocket.OPEN;
    }

    /**
     * Get client statistics
     * @returns {Object}
     */
    getStats() {
        return {
            ...this.stats,
            isConnected: this.isConnected,
            clientId: this.clientId,
            uniquePairsTracked: this.receivedPairs.size,
        };
    }

    /**
     * Reset duplicate tracking (useful for testing)
     */
    resetDuplicateTracking() {
        this.receivedPairs.clear();
    }
}

// Export singleton instance
module.exports = new DiscoveryClient();

// Also export class for testing
module.exports.DiscoveryClient = DiscoveryClient;
