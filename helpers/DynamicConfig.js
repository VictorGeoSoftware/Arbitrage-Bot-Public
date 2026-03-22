const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

// Simple deep clone fallback if lodash isn't handy
const deepClone = (obj) => JSON.parse(JSON.stringify(obj));

// Analytics integration (lazy loaded)
let analyticsIntegration = null;
const getAnalytics = () => {
  if (!analyticsIntegration) {
    try {
      analyticsIntegration = require('../services/AnalyticsIntegration');
    } catch (e) {
      // Analytics not available
    }
  }
  return analyticsIntegration;
};

class DynamicConfig extends EventEmitter {
    constructor() {
        super();
        this.baseConfigPath = path.join(__dirname, '../config.json');
        this.baseConfig = {};
        this.overlay = {};
        this.effectiveConfig = {};
        
        // Assistant-provided state (not in base config)
        this.assistantState = {
            tradingEnabled: true,
            tradingPauseReason: null,
            circuitBreakerActive: false,
            gasTier: 'normal',
            gasPrice: 0,
            gasMultiplier: 1.0,
            regime: 'normal',
            liquidityTier: 'medium',
            dailyPnL: null,
            flashLoan: {
                averageRecommendedAmount: 0.1,
                globalMultiplier: 1.0,
                pairsWithRecommendations: 0
            },
            // NOTE: positionLimitMultiplier removed - bot uses static config
            poolHealth: {
                unhealthyPools: [],
                monitoredPools: 0,
                unhealthyCount: 0,
                lastCheck: null
            }
        };

        // Per-pair flash loan recommendations from Assistant
        this.pairFlashLoanRecs = new Map();
        
        // Per-pair info from Assistant (stats, pool health - informational only)
        this.pairInfo = new Map();
        
        // Per-pair optimized fee tiers from Assistant
        this.pairOptimizedFeeTiers = new Map();
        
        // Local overrides from FeeTierService (Protects against Assistant overwrites)
        this.localFeeTierOverrides = new Map();

        // Runtime monitored pairs (actual subscriptions active in bot)
        this.monitoredPairs = new Map();
        
        // Token address to symbol mapping (populated from config)
        this.tokenAddressToSymbol = new Map();

        // Load initial config
        this.loadBaseConfig();
        this.effectiveConfig = deepClone(this.baseConfig);
        this._buildTokenMapping();
    }

    loadBaseConfig() {
        try {
            const raw = fs.readFileSync(this.baseConfigPath, 'utf8');
            this.baseConfig = JSON.parse(raw);
            console.log('[DynamicConfig] Base config loaded');
            
            // Log initial config snapshot to analytics
            this._logConfigSnapshot('STARTUP');
        } catch (e) {
            console.error('[DynamicConfig] Failed to load base config:', e.message);
            process.exit(1); // Cannot start without base config
        }
    }

    /**
     * Build token address to symbol mapping from COMMON_TOKENS
     * @private
     */
    _buildTokenMapping() {
        const tokens = this.baseConfig.COMMON_TOKENS || {};
        for (const [symbol, address] of Object.entries(tokens)) {
            this.tokenAddressToSymbol.set(address.toLowerCase(), symbol);
        }
    }

    /**
     * Get token symbol from address
     * @param {string} address
     * @returns {string}
     */
    getTokenSymbol(address) {
        if (!address) return 'UNKNOWN';
        return this.tokenAddressToSymbol.get(address.toLowerCase()) || address.slice(0, 8);
    }

    /**
     * Normalize pair name to canonical format (alphabetical token order)
     * @param {string} token0Address
     * @param {string} token1Address
     * @returns {string} Normalized pair name (e.g., "ARB/WETH")
     */
    normalizePairName(token0Address, token1Address) {
        const symbol0 = this.getTokenSymbol(token0Address);
        const symbol1 = this.getTokenSymbol(token1Address);
        
        // Sort alphabetically for canonical order
        const [first, second] = [symbol0, symbol1].sort();
        return `${first}/${second}`;
    }

    /**
     * Find pair config by token addresses (order-independent)
     * @param {string} token0
     * @param {string} token1
     * @returns {Object|null} Pair config or null
     */
    findPairByTokens(token0, token1) {
        const t0Lower = token0.toLowerCase();
        const t1Lower = token1.toLowerCase();
        
        return this.effectiveConfig.TRADING_PAIRS?.find(p => {
            const p0 = p.token0.toLowerCase();
            const p1 = p.token1.toLowerCase();
            return (p0 === t0Lower && p1 === t1Lower) || (p0 === t1Lower && p1 === t0Lower);
        }) || null;
    }

    /**
     * Get normalized key for a pair name (handles both directions)
     * @param {string} pairName - e.g., "WETH/ARB" or "ARB/WETH"
     * @returns {string} Normalized key
     */
    getNormalizedPairKey(pairName) {
        const [token0, token1] = pairName.split('/');
        const [first, second] = [token0, token1].sort();
        return `${first}/${second}`;
    }

    /**
     * Update the overlay and recompute effective config
     * @param {Object} newOverlay 
     */
    updateOverlay(newOverlay) {
        if (!newOverlay) return;

        this.overlay = newOverlay;

        // Assistant overlay disabled — store overlay for informational/dashboard purposes only
        // Do NOT recompute effective config or update assistant state that affects trading decisions
        console.log('[DynamicConfig] Assistant overlay received but NOT applied (assistant deactivated)');
        
        // Emit general update event (informational only)
        this.emit('updated', this.effectiveConfig);
    }

    /**
     * Update assistant state from overlay metadata and global fields
     * @param {Object} overlay
     */
    updateAssistantState(overlay) {
        const oldState = { ...this.assistantState };

        // Extract from global
        if (overlay.global) {
            if ('TRADING_ENABLED' in overlay.global) {
                this.assistantState.tradingEnabled = overlay.global.TRADING_ENABLED;
            }
            if ('TRADING_PAUSE_REASON' in overlay.global) {
                this.assistantState.tradingPauseReason = overlay.global.TRADING_PAUSE_REASON;
            }
            if ('CIRCUIT_BREAKER_ACTIVE' in overlay.global) {
                this.assistantState.circuitBreakerActive = overlay.global.CIRCUIT_BREAKER_ACTIVE;
            }
            if ('GAS_TIER' in overlay.global) {
                this.assistantState.gasTier = overlay.global.GAS_TIER;
            }
            if ('GAS_MULTIPLIER' in overlay.global) {
                this.assistantState.gasMultiplier = overlay.global.GAS_MULTIPLIER;
            }
            // NOTE: POSITION_LIMIT_MULTIPLIER removed - bot uses static config
        }

        // Extract from metadata
        if (overlay.metadata) {
            if (overlay.metadata.regime) {
                this.assistantState.regime = overlay.metadata.regime;
            }
            if (overlay.metadata.liquidityTier) {
                this.assistantState.liquidityTier = overlay.metadata.liquidityTier;
            }
            if (overlay.metadata.dailyPnL) {
                this.assistantState.dailyPnL = overlay.metadata.dailyPnL;
            }
            if (overlay.metadata.flashLoan) {
                this.assistantState.flashLoan = overlay.metadata.flashLoan;
            }
            if (overlay.metadata.poolHealth) {
                this.assistantState.poolHealth = overlay.metadata.poolHealth;
            }
        }

        // Extract per-pair flash loan recommendations and dynamic settings
        if (overlay.pairs) {
            for (const [pairName, pairData] of Object.entries(overlay.pairs)) {
                // Normalize pair name for matching
                const normalizedKey = this.getNormalizedPairKey(pairName);
                
                // Flash loan recommendations (use normalized key)
                if (pairData.recommendedFlashLoanAmount) {
                    this.pairFlashLoanRecs.set(normalizedKey, {
                        recommendedAmount: parseFloat(pairData.recommendedFlashLoanAmount),
                        maxAmount: parseFloat(pairData.maxFlashLoanAmount || '15'),
                        confidence: pairData.flashLoanConfidence || 'medium',
                        reason: pairData.flashLoanReason || 'default',
                        adjusted: pairData.flashLoanAdjusted || false,
                        adjustReason: pairData.flashLoanAdjustReason || null
                    });
                }
                
                // Per-pair info (stats, pool health - informational only, no config changes)
                this.pairInfo.set(normalizedKey, {
                    enabled: pairData.enabled !== false,
                    pauseReason: pairData.pauseReason || null,
                    stats: pairData.stats || null,
                    poolHealth: pairData.poolHealth || null,
                    marketData: pairData.marketData || null
                });
                
                // Per-pair optimized fee tiers
                if (pairData.optimizedFeeTiers && Array.isArray(pairData.optimizedFeeTiers)) {
                    const oldTiers = this.pairOptimizedFeeTiers.get(normalizedKey);
                    this.pairOptimizedFeeTiers.set(normalizedKey, {
                        feeTiers: pairData.optimizedFeeTiers,
                        confidence: pairData.feeTierConfidence || 0,
                        reason: pairData.feeTierReason || 'Unknown'
                    });
                    
                    // Log and emit event if fee tier order changed
                    if (!oldTiers || JSON.stringify(oldTiers.feeTiers) !== JSON.stringify(pairData.optimizedFeeTiers)) {
                        console.log(`[DynamicConfig] 🎯 Fee tier order updated for ${normalizedKey}: [${pairData.optimizedFeeTiers.map(f => f/10000 + '%').join(', ')}]`);
                        
                        // Emit specific event for fee tier updates (enables pool re-discovery)
                        this.emit('feeTiers:updated', {
                            pairName: normalizedKey,
                            oldFeeTiers: oldTiers?.feeTiers || [],
                            newFeeTiers: pairData.optimizedFeeTiers,
                            confidence: pairData.feeTierConfidence || 0,
                            reason: pairData.feeTierReason || 'Unknown'
                        });
                    }
                }

                // Apply overlay to effective config (auto-add if missing)
                this.applyPairOverlay(pairName, pairData);
            }
        }

        // Emit events for significant state changes
        if (oldState.tradingEnabled !== this.assistantState.tradingEnabled) {
            if (!this.assistantState.tradingEnabled) {
                console.log(`[DynamicConfig] 🛑 TRADING PAUSED: ${this.assistantState.tradingPauseReason}`);
            } else {
                console.log(`[DynamicConfig] ✅ TRADING RESUMED`);
            }
            this.emit('trading-state-changed', {
                enabled: this.assistantState.tradingEnabled,
                reason: this.assistantState.tradingPauseReason
            });
        }

        if (oldState.gasTier !== this.assistantState.gasTier) {
            console.log(`[DynamicConfig] ⛽ Gas tier: ${oldState.gasTier} → ${this.assistantState.gasTier}`);
            this.emit('gas-tier-changed', {
                oldTier: oldState.gasTier,
                newTier: this.assistantState.gasTier,
                gasPrice: this.assistantState.gasPrice,
                multiplier: this.assistantState.gasMultiplier
            });
        }

        if (oldState.circuitBreakerActive !== this.assistantState.circuitBreakerActive) {
            console.log(`[DynamicConfig] 🔌 Circuit breaker: ${this.assistantState.circuitBreakerActive ? 'ACTIVE' : 'INACTIVE'}`);
            this.emit('circuit-breaker-changed', {
                active: this.assistantState.circuitBreakerActive
            });
        }
    }

    /**
     * Apply per-pair overlays from Assistant to effective config
     * Auto-adds pairs with conservative defaults if they don't exist in config
     * @param {string} pairName - Pair name (e.g., "ARB/WETH" or "WETH/ARB")
     * @param {Object} pairOverlay - Overlay settings for this pair
     */
    applyPairOverlay(pairName, pairOverlay) {
        // Normalize pair name for matching
        const normalizedKey = this.getNormalizedPairKey(pairName);
        
        // Try to find existing pair by normalized name
        let pair = this.effectiveConfig.TRADING_PAIRS?.find(p => {
            const pairNormalized = this.getNormalizedPairKey(p.name);
            return pairNormalized === normalizedKey;
        });
        
        // If pair doesn't exist, auto-add it with defaults from assistant data
        if (!pair && pairOverlay.token0 && pairOverlay.token1) {
            const newPair = this._createPairFromAssistant(pairName, pairOverlay);
            this.effectiveConfig.TRADING_PAIRS.push(newPair);
            pair = newPair;
            
            console.log(`[DynamicConfig] 🆕 Auto-added pair from Assistant: ${normalizedKey} (enabled: ${newPair.enabled})`);
            
            // Emit event for new pair
            this.emit('pair:added', { 
                pairConfig: newPair,
                source: 'assistant'
            });
            
            return; // New pair, no changes to apply
        }
        
        if (!pair) {
            // Can't add without token addresses
            return;
        }

        const changes = {};
        let hasChanges = false;
        const isDashboardDisabled = pair.pauseReason === 'Disabled via dashboard';

        // Apply enabled/disabled state (safety pauses only)
        if (pairOverlay.enabled === false && pair.enabled !== false) {
            changes.enabled = { old: pair.enabled, new: false };
            pair.enabled = false;
            pair.pauseReason = pairOverlay.pauseReason || 'Disabled by Assistant';
            hasChanges = true;
        } else if (pairOverlay.enabled === true && pair.enabled === false && !isDashboardDisabled) {
            changes.enabled = { old: false, new: true };
            pair.enabled = true;
            delete pair.pauseReason;
            hasChanges = true;
        }

        if (hasChanges) {
            console.log(`[DynamicConfig] 🎯 Applied overlay to ${normalizedKey}:`, Object.keys(changes).join(', '));
            this.emit('pair:overlay-applied', { pairName: normalizedKey, changes });
        }
    }

    /**
     * Create a new pair config from Assistant recommendation with conservative defaults
     * @param {string} pairName - Original pair name from assistant
     * @param {Object} assistantData - Assistant pair data
     * @returns {Object} New pair config
     * @private
     */
    _createPairFromAssistant(pairName, assistantData) {
        const normalizedKey = this.getNormalizedPairKey(pairName);
        const projectSettings = this.effectiveConfig.PROJECT_SETTINGS || {};
        
        // Extract suggested config if available
        const suggested = assistantData.suggestedConfig || {};
        
        return {
            name: normalizedKey,
            enabled: assistantData.enabled !== false, // Default to enabled unless explicitly disabled
            token0: assistantData.token0,
            token1: assistantData.token1,
            
            // Use suggested config or conservative defaults
            minPriceDifference: suggested.minPriceDifference || 0.2, // Conservative 0.2%
            liquidityThreshold: suggested.liquidityThreshold || projectSettings.LIQUIDITY_THRESHOLD || 10,
            maxPoolUtilization: suggested.maxPoolUtilization || 60,
            slippageTolerance: suggested.slippageTolerance || 0.5, // Conservative 0.5%
            minProfitAfterSlippage: suggested.minProfitAfterSlippage || 0.05, // Conservative 0.05 ETH
            
            // Flash loan settings
            defaultFlashLoanAmount: suggested.defaultFlashLoanAmount || assistantData.recommendedFlashLoanAmount || projectSettings.DEFAULT_FLASH_LOAN_AMOUNT || '0.15',
            maxFlashLoanAmount: suggested.maxFlashLoanAmount || assistantData.maxFlashLoanAmount || projectSettings.MAX_FLASH_LOAN_AMOUNT || '5',
            
            // Fee tiers (use optimized if available)
            preferredFeeTiers: assistantData.optimizedFeeTiers || suggested.preferredFeeTiers || projectSettings.DEFAULT_FEE_TIERS || [500, 3000],
            
            // Metadata
            notes: `Auto-added by Assistant on ${new Date().toISOString()}. Source: ${assistantData.source || 'pair-discovery'}`,
            source: 'assistant',
            addedAt: Date.now()
        };
    }

    /**
     * Merge Base + Overlay -> Effective
     * Emits granular events for changes
     */
    recomputeEffectiveConfig() {
        const oldConfig = this.effectiveConfig;
        const nextConfig = deepClone(this.baseConfig);

        // 1. Apply Global Overrides
        if (this.overlay.global) {
            // Special handling for Blacklist
            const blacklistedPairs = this.overlay.global.BLACKLISTED_PAIRS || [];
            
            for (const [key, value] of Object.entries(this.overlay.global)) {
                // Look for key in PROJECT_SETTINGS first
                if (nextConfig.PROJECT_SETTINGS && key in nextConfig.PROJECT_SETTINGS) {
                    const oldValue = nextConfig.PROJECT_SETTINGS[key];
                    nextConfig.PROJECT_SETTINGS[key] = value;
                    
                    // Emit event if changed
                    if (JSON.stringify(oldValue) !== JSON.stringify(value)) {
                        console.log(`[DynamicConfig] 🔄 Global change: ${key} ${oldValue} -> ${value}`);
                        this.emit('change:global', { key, oldValue, newValue: value });
                    }
                }
            }

            // Apply Blacklist Logic
            if (blacklistedPairs.length > 0 && nextConfig.TRADING_PAIRS) {
                nextConfig.TRADING_PAIRS.forEach(nextPair => {
                    if (blacklistedPairs.includes(nextPair.name)) {
                        const oldEnabled = nextPair.enabled;
                        nextPair.enabled = false; // FORCE DISABLE

                        if (oldEnabled !== false) {
                            const changes = { enabled: { oldValue: true, newValue: false } };
                            console.log(`[DynamicConfig] 🚫 Blacklisting pair [${nextPair.name}]`);
                            this.emit('change:pair', { pairName: nextPair.name, changes });
                        }
                    }
                });
            }
        }

        // 2. Per-pair overlays are applied separately via applyPairOverlay()
        // This avoids dynamic parameter overrides (slippage, minPriceDifference, etc.)

        this.effectiveConfig = nextConfig;
    }

    /**
     * Get the entire effective config object
     */
    getConfig() {
        return this.effectiveConfig;
    }

    /**
     * Get PROJECT_SETTINGS
     */
    getSettings() {
        return this.effectiveConfig.PROJECT_SETTINGS;
    }

    /**
     * Get a specific pair configuration (supports both name formats)
     * @param {string} pairName - Pair name (e.g., "WETH/ARB" or "ARB/WETH")
     * @returns {Object|null} Pair config or null
     */
    getPairConfig(pairName) {
        const normalizedKey = this.getNormalizedPairKey(pairName);
        return this.effectiveConfig.TRADING_PAIRS.find(p => {
            const pairNormalized = this.getNormalizedPairKey(p.name);
            return pairNormalized === normalizedKey;
        });
    }

    /**
     * Check if trading is currently allowed
     * @returns {Object} { allowed: boolean, reason: string }
     */
    isTradingAllowed() {
        // Assistant trading control disabled — bot always trades when running
        return { allowed: true, reason: 'Trading enabled' };
    }

    /**
     * Get current gas tier and multiplier
     * @returns {Object}
     */
    getGasState() {
        return {
            tier: this.assistantState.gasTier,
            price: this.assistantState.gasPrice,
            multiplier: this.assistantState.gasMultiplier
        };
    }

    /**
     * Get the minimum profit multiplier based on gas tier
     * High gas = require higher profit margin
     * @returns {number}
     */
    getMinProfitMultiplier() {
        // Assistant gas-tier multiplier disabled — bot uses static thresholds
        return 1.0;
    }

    /**
     * Get current market regime from Assistant
     * @returns {string} 'normal', 'high_vol', or 'crash'
     */
    getRegime() {
        return this.assistantState.regime;
    }

    /**
     * Get daily P&L data from Assistant
     * @returns {Object|null}
     */
    getDailyPnL() {
        return this.assistantState.dailyPnL;
    }

    /**
     * Get position limit multiplier
     * NOTE: Dynamic position limits removed - always returns 1.0
     * Bot uses static config values
     * @returns {number} Always 1.0
     */
    getPositionLimitMultiplier() {
        return 1.0;
    }

    /**
     * Get recommended flash loan amount for a specific pair
     * @param {string} pairName - Trading pair name
     * @returns {Object} { amount, max, confidence, reason }
     */
    getFlashLoanRecommendation(pairName) {
        // Priority 1: Check for pair-specific config in TRADING_PAIRS (static config is authoritative)
        const pairConfig = this.effectiveConfig.TRADING_PAIRS?.find(p => p.name === pairName);
        if (pairConfig?.defaultFlashLoanAmount) {
            return {
                amount: parseFloat(pairConfig.defaultFlashLoanAmount),
                max: parseFloat(pairConfig.maxFlashLoanAmount || this.effectiveConfig.PROJECT_SETTINGS?.MAX_FLASH_LOAN_AMOUNT || 15),
                confidence: 'medium',
                reason: 'Using pair-specific config from TRADING_PAIRS',
                source: 'pair-config'
            };
        }

        // Priority 2: Fallback to global default (no Assistant multiplier)
        const baseAmount = this.effectiveConfig.PROJECT_SETTINGS?.DEFAULT_FLASH_LOAN_AMOUNT || 0.1;

        return {
            amount: parseFloat(baseAmount),
            max: parseFloat(this.effectiveConfig.PROJECT_SETTINGS?.MAX_FLASH_LOAN_AMOUNT || 15),
            confidence: 'low',
            reason: 'No pair-specific data, using global default',
            source: 'default'
        };
    }

    /**
     * Get all flash loan recommendations
     * @returns {Map}
     */
    getAllFlashLoanRecommendations() {
        return this.pairFlashLoanRecs;
    }

    /**
     * Get per-pair info from Assistant (informational only)
     * NOTE: Dynamic multipliers removed - only returns stats and health info
     * @param {string} pairName - Trading pair name
     * @returns {Object} Per-pair info
     */
    getPairInfo(pairName) {
        return this.pairInfo.get(pairName) || {
            enabled: true,
            pauseReason: null,
            stats: null,
            poolHealth: null
        };
    }

    /**
     * Check if a specific pair is enabled by Assistant
     * @param {string} pairName 
     * @returns {Object} { enabled, reason }
     */
    isPairEnabled(pairName) {
        // Assistant pair control disabled — pair enable/disable is managed via config.json only
        return { enabled: true, reason: 'Pair active' };
    }

    /**
     * Get slippage multiplier for a pair based on market conditions.
     * Uses overlay marketData (liquidity + priceChange24h) to tighten or loosen slippage.
     * @param {string} pairName
     * @returns {number}
     */
    getPairSlippageMultiplier(pairName) {
        // Assistant-driven slippage adjustments disabled — bot uses static config values
        return 1.0;
    }

    // NOTE: getPairMinProfitMultiplier removed
    // Bot uses static config values from config.json

    /**
     * Get full assistant state
     * @returns {Object}
     */
    getAssistantState() {
        return { ...this.assistantState };
    }

    /**
     * Add a new trading pair dynamically (from Token Hunter discovery)
     * @param {Object} pairConfig - Trading pair configuration
     * @returns {Object} { added: boolean, reason: string }
     */
    addTradingPair(pairConfig) {
        if (!pairConfig || !pairConfig.name || !pairConfig.token0 || !pairConfig.token1) {
            return { added: false, reason: 'Invalid pair configuration' };
        }

        // Check if pair already exists
        const existingPair = this.effectiveConfig.TRADING_PAIRS.find(
            p => p.name === pairConfig.name || 
                (p.token0.toLowerCase() === pairConfig.token0.toLowerCase() && 
                 p.token1.toLowerCase() === pairConfig.token1.toLowerCase())
        );

        if (existingPair) {
            return { added: false, reason: `Pair ${pairConfig.name} already exists`, existing: existingPair };
        }

        // Add to effective config
        this.effectiveConfig.TRADING_PAIRS.push(pairConfig);
        
        console.log(`[DynamicConfig] 🆕 New pair added: ${pairConfig.name}`);
        
        // Emit event for new pair
        this.emit('pair:added', { pairConfig });
        
        return { added: true, reason: 'Pair added successfully' };
    }

    /**
     * Remove a trading pair dynamically (in-memory only, does not persist)
     * @param {string} pairName - Name of the pair to remove
     * @returns {Object} { removed: boolean, reason: string }
     */
    removeTradingPair(pairName) {
        const index = this.effectiveConfig.TRADING_PAIRS.findIndex(p => p.name === pairName);
        
        if (index === -1) {
            return { removed: false, reason: `Pair ${pairName} not found` };
        }

        const removed = this.effectiveConfig.TRADING_PAIRS.splice(index, 1)[0];
        
        console.log(`[DynamicConfig] 🗑️ Pair removed: ${pairName}`);
        
        // Emit event for removed pair
        this.emit('pair:removed', { pairName, pairConfig: removed });
        
        return { removed: true, reason: 'Pair removed successfully' };
    }

    /**
     * Disable a trading pair persistently (writes to config.json)
     * @param {string} pairName - Name of the pair to disable
     * @returns {Object} { success: boolean, reason: string }
     */
    disableTradingPair(pairName) {
        const normalizedKey = this.getNormalizedPairKey(pairName);
        
        // Find pair in effective config
        const effectivePair = this.effectiveConfig.TRADING_PAIRS.find(p => 
            this.getNormalizedPairKey(p.name) === normalizedKey
        );
        
        if (!effectivePair) {
            return { success: false, reason: `Pair ${pairName} not found in config` };
        }

        // Disable in effective config
        effectivePair.enabled = false;
        effectivePair.pauseReason = 'Disabled via dashboard';

        // Persist to config.json
        try {
            const configData = JSON.parse(fs.readFileSync(this.baseConfigPath, 'utf8'));
            const configPair = configData.TRADING_PAIRS?.find(p => 
                this.getNormalizedPairKey(p.name) === normalizedKey
            );
            
            if (configPair) {
                configPair.enabled = false;
                configPair.pauseReason = 'Disabled via dashboard';
                fs.writeFileSync(this.baseConfigPath, JSON.stringify(configData, null, 2));
                console.log(`[DynamicConfig] 🛑 Pair ${pairName} disabled and persisted to config.json`);
            } else {
                console.log(`[DynamicConfig] ⚠️ Pair ${pairName} not in base config, disabled in memory only`);
            }
        } catch (error) {
            console.error(`[DynamicConfig] ❌ Failed to persist disabled state: ${error.message}`);
            return { success: false, reason: `Failed to persist: ${error.message}` };
        }

        // Emit event
        this.emit('pair:disabled', { pairName: effectivePair.name });
        
        return { success: true, reason: 'Pair disabled successfully' };
    }

    /**
     * Get all trading pairs
     * @returns {Array}
     */
    getTradingPairs() {
        return this.effectiveConfig.TRADING_PAIRS || [];
    }

    /**
     * Get runtime monitored pairs (actual subscriptions)
     * @returns {Array}
     */
    getMonitoredPairs() {
        const pairs = Array.from(this.monitoredPairs.values());
        
        // Log monitored pairs for debugging
        if (pairs.length > 0) {
            console.log(`[DynamicConfig] 📊 Monitored Pairs (${pairs.length}):`);
            pairs.forEach(pair => {
                console.log(`  - ${pair.name}: enabled=${pair.enabled !== false}, pools=${pair.subscriptionCount || 0}, flashLoan=${pair.flashLoan?.amount || 'N/A'} ETH`);
            });
        }
        
        return pairs;
    }

    /**
     * Set or update a monitored pair entry
     * @param {Object} pairData
     */
    setMonitoredPair(pairData) {
        if (!pairData?.name) return;
        this.monitoredPairs.set(pairData.name, {
            ...pairData,
            lastUpdate: Date.now()
        });
    }

    /**
     * Remove a monitored pair entry
     * @param {string} pairName
     */
    removeMonitoredPair(pairName) {
        if (!pairName) return;
        this.monitoredPairs.delete(pairName);
    }

    /**
     * Clear all monitored pairs
     */
    clearMonitoredPairs() {
        this.monitoredPairs.clear();
    }

    /**
     * Get count of enabled trading pairs
     * @returns {number}
     */
    getEnabledPairCount() {
        return (this.effectiveConfig.TRADING_PAIRS || []).filter(p => p.enabled).length;
    }

    /**
     * Check if a pool is healthy according to Assistant
     * @param {string} pairName 
     * @returns {Object} { healthy, ratio, reason, lastCheck }
     */
    getPoolHealth(pairName) {
        const info = this.getPairInfo(pairName);
        if (info?.poolHealth) {
            return info.poolHealth;
        }
        return { healthy: true, ratio: 1.0, reason: 'Not monitored by Assistant', lastCheck: null };
    }

    /**
     * Get list of unhealthy pools from Assistant
     * @returns {string[]}
     */
    getUnhealthyPools() {
        return this.assistantState.poolHealth?.unhealthyPools || [];
    }

    /**
     * Check if a pool is being monitored by the Assistant
     * @param {string} pairName 
     * @returns {boolean}
     */
    isPoolMonitored(pairName) {
        const info = this.getPairInfo(pairName);
        return info?.poolHealth !== null && info?.poolHealth !== undefined;
    }

    /**
     * Set local fee tier override from real-time scanner
     * @param {string} pairName 
     * @param {Array<number>} feeTiers 
     */
    setLocalFeeTiers(pairName, feeTiers) {
        const oldRec = this.getOptimizedFeeTiers(pairName);
        
        this.localFeeTierOverrides.set(pairName, {
            feeTiers,
            timestamp: Date.now(),
            source: 'local-scan'
        });

        console.log(`[DynamicConfig] 🔒 Locked fee tiers for ${pairName} from Real-Time Scan`);

        // Emit update
        this.emit('feeTiers:updated', {
            pairName,
            oldFeeTiers: oldRec.feeTiers,
            newFeeTiers: feeTiers,
            confidence: 1.0,
            reason: 'Real-time liquidity scan (Locked)'
        });
    }

    /**
     * Get optimized fee tier order for a specific pair
     * Returns the Assistant-recommended order based on historical performance
     * @param {string} pairName - Trading pair name
     * @returns {Object} { feeTiers: number[], confidence: number, reason: string, source: string }
     */
    getOptimizedFeeTiers(pairName) {
        // 1. Check Local Override (Highest Priority - from FeeTierService)
        if (this.localFeeTierOverrides.has(pairName)) {
            const rec = this.localFeeTierOverrides.get(pairName);
            return {
                feeTiers: rec.feeTiers,
                confidence: 1.0,
                reason: 'Real-time On-Chain Scan',
                source: 'local-scan'
            };
        }

        // 2. Check if pair has preferredFeeTiers in config (Assistant priority removed)
        const pairConfig = this.getPairConfig(pairName);
        if (pairConfig?.preferredFeeTiers && pairConfig.preferredFeeTiers.length > 0) {
            return {
                feeTiers: pairConfig.preferredFeeTiers,
                confidence: 1.0,
                reason: 'Using pair-specific config',
                source: 'config'
            };
        }

        // Fallback to global default (RESTRICTED to 500/3000 only)
        const defaultTiers = this.effectiveConfig.PROJECT_SETTINGS?.DEFAULT_FEE_TIERS || [500, 3000];
        return {
            feeTiers: defaultTiers,
            confidence: 0,
            reason: 'No optimization data - using default order',
            source: 'default'
        };
    }

    /**
     * Get all optimized fee tier recommendations
     * @returns {Map}
     */
    getAllOptimizedFeeTiers() {
        return this.pairOptimizedFeeTiers;
    }

    /**
     * Log config snapshot to analytics
     * @param {string} trigger - What triggered the snapshot
     * @private
     */
    _logConfigSnapshot(trigger) {
        const analytics = getAnalytics();
        if (!analytics) return;

        try {
            const projectSettings = this.effectiveConfig?.PROJECT_SETTINGS || this.baseConfig?.PROJECT_SETTINGS || {};

            analytics.logConfigSnapshot({
                trigger,
                priceDifference: projectSettings.PRICE_DIFFERENCE,
                slippageTolerance: projectSettings.SLIPPAGE_TOLERANCE,
                minProfitAfterSlippage: projectSettings.MIN_PROFIT_AFTER_SLIPPAGE,
                gasLimit: projectSettings.GAS_LIMIT,
                flashLoanMaxUtilization: projectSettings.FLASH_LOAN_MAX_UTILIZATION,
                tradingEnabled: this.assistantState.tradingEnabled,
                circuitBreakerActive: this.assistantState.circuitBreakerActive,
                gasTier: this.assistantState.gasTier,
                gasMultiplier: this.assistantState.gasMultiplier,
                regime: this.assistantState.regime,
                positionLimitMultiplier: 1.0,
                pairOverrides: this._getPairOverridesSummary()
            });
        } catch (e) {
            // Silently fail - don't break config for analytics issues
        }
    }

    /**
     * Get summary of pair info for analytics
     * NOTE: Dynamic multipliers removed - only returns basic info
     * @returns {Object}
     * @private
     */
    _getPairOverridesSummary() {
        const summary = {};
        for (const [pair, info] of this.pairInfo) {
            summary[pair] = {
                enabled: info.enabled,
                hasPoolHealth: !!info.poolHealth
            };
        }
        return Object.keys(summary).length > 0 ? summary : null;
    }
}

module.exports = new DynamicConfig();
