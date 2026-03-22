const express = require('express')
const path = require('path')
const http = require('http')
const cors = require('cors')
const WebSocket = require('ws')

// SERVER CONFIG
const PORT = process.env.PORT || 5000
const app = express();
const server = http.createServer(app).listen(PORT, () => console.log(`Listening on ${PORT}\n`))
app.use(express.static(path.join(__dirname, 'public')))
app.use(cors({ credentials: true, origin: '*' }))
app.use(express.json())

// Import funnel tracker for API endpoints
const funnelTracker = require('../services/ArbitrageFunnelTracker')
const dynamicConfig = require('./DynamicConfig')

// Import analytics service and failed opportunity logger
let analyticsService = null
let failedOpportunityLogger = null

const getAnalyticsService = () => {
  if (!analyticsService) {
    try {
      analyticsService = require('../services/AnalyticsService')
      if (!analyticsService.initialized) {
        analyticsService.initialize()
      }
    } catch (e) {
      console.warn('[Server] Analytics service not available:', e.message)
    }
  }
  return analyticsService
}

const getFailedOpportunityLogger = () => {
  if (!failedOpportunityLogger) {
    try {
      failedOpportunityLogger = require('./FailedOpportunityLogger')
    } catch (e) {
      console.warn('[Server] Failed opportunity logger not available:', e.message)
    }
  }
  return failedOpportunityLogger
}

// ============ WebSocket Setup for Real-time Updates ============
const wss = new WebSocket.Server({ server, path: '/api/analytics/live' })

const broadcastToClients = (data) => {
  const message = JSON.stringify(data)
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message)
    }
  })
}

wss.on('connection', (ws) => {
  console.log('[WebSocket] Dashboard client connected')
  
  // Send initial state
  const analytics = getAnalyticsService()
  if (analytics) {
    ws.send(JSON.stringify({
      type: 'INITIAL_STATE',
      data: analytics.getDashboardSummary()
    }))
  }
  
  ws.on('close', () => {
    console.log('[WebSocket] Dashboard client disconnected')
  })
})

// Subscribe to analytics events and broadcast to WebSocket clients
setTimeout(() => {
  const analytics = getAnalyticsService()
  if (analytics) {
    analytics.on('funnel_event', (data) => {
      broadcastToClients({ type: 'FUNNEL_EVENT', data })
    })
    analytics.on('opportunity', (data) => {
      broadcastToClients({ type: 'OPPORTUNITY', data })
    })
    analytics.on('execution', (data) => {
      broadcastToClients({ type: 'EXECUTION', data })
    })
    analytics.on('rejection', (data) => {
      broadcastToClients({ type: 'REJECTION', data })
    })
    analytics.on('system_event', (data) => {
      broadcastToClients({ type: 'SYSTEM_EVENT', data })
    })
  }
}, 1000)

// API endpoint to get funnel statistics
app.get('/api/funnel', (req, res) => {
  try {
    const stats = funnelTracker.getStats()
    res.json(stats)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// API endpoint to get funnel stats and log to console
app.get('/api/funnel/log', (req, res) => {
  try {
    funnelTracker.logStats()
    res.json({ success: true, message: 'Stats logged to console' })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// API endpoint to reset funnel statistics
app.post('/api/funnel/reset', (req, res) => {
  try {
    funnelTracker.reset()
    res.json({ success: true, message: 'Funnel statistics reset' })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// ============ Analytics API Endpoints ============

// Dashboard summary - all key metrics
app.get('/api/analytics/summary', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    const since = req.query.since ? parseInt(req.query.since) : undefined
    const summary = analytics.getDashboardSummary({ since })
    res.json(summary)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Live tracked trading pairs (real-time config state with full metadata)
app.get('/api/trading-pairs', (req, res) => {
  try {
    let monitoredPairs = dynamicConfig.getMonitoredPairs()
    
    console.log(`[API] /api/trading-pairs called - Found ${monitoredPairs.length} monitored pairs`)
    
    const allPairs = dynamicConfig.getTradingPairs()
    const enabledPairs = allPairs.filter(p => p.enabled !== false)

    const configPairs = enabledPairs.map(p => ({
      name: p.name,
      token0Symbol: dynamicConfig.getTokenSymbol(p.token0),
      token1Symbol: dynamicConfig.getTokenSymbol(p.token1),
      token0Address: p.token0,
      token1Address: p.token1,
      enabled: p.enabled !== false,
      pauseReason: p.pauseReason || null,
      minPriceDifference: p.minPriceDifference,
      minSpread: p.minPriceDifference,
      minPoolDepth: p.liquidityThreshold,
      subscriptionCount: 0,
      enableIntraDexArbitrage: false,
      preferredFeeTiers: p.preferredFeeTiers || [],
      flashLoan: {
        amount: parseFloat(p.defaultFlashLoanAmount || '0.15'),
        source: 'config'
      }
    }))

    if (monitoredPairs.length === 0) {
      console.log(`[API] No monitored pairs yet, showing ${configPairs.length} enabled pairs from config`)
      monitoredPairs = configPairs
    } else {
      const normalizedMonitored = new Set(monitoredPairs.map(pair => dynamicConfig.getNormalizedPairKey(pair.name)))
      const missingConfigPairs = configPairs.filter(pair => !normalizedMonitored.has(dynamicConfig.getNormalizedPairKey(pair.name)))

      if (missingConfigPairs.length > 0) {
        console.log(`[API] Adding ${missingConfigPairs.length} enabled config pairs missing from monitored list`)
        monitoredPairs = [...monitoredPairs, ...missingConfigPairs]
      }
    }
    
    const pairs = monitoredPairs.map(pair => {
      // Get flash loan recommendation
      const flashLoanRec = dynamicConfig.getFlashLoanRecommendation(pair.name)
      
      // Get optimized fee tiers
      const feeTierRec = dynamicConfig.getOptimizedFeeTiers(pair.name)
      
      // Get pair info (stats, pool health)
      const pairInfo = dynamicConfig.getPairInfo(pair.name)
      
      // Get full config
      const pairConfig = dynamicConfig.getPairConfig(pair.name)
      
      return {
        // Identity
        name: pair.name,
        token0Symbol: pair.token0Symbol || pair.token0,
        token1Symbol: pair.token1Symbol || pair.token1,
        token0Address: pair.token0Address || pairConfig?.token0 || null,
        token1Address: pair.token1Address || pairConfig?.token1 || null,
        
        // Status
        enabled: pair.enabled !== false,
        pauseReason: pair.pauseReason || null,
        
        // Trading params
        minPriceDifference: pair.minPriceDifference,
        minSpread: pair.minSpread,
        minPoolDepth: pair.minPoolDepth,
        slippageTolerance: pairConfig?.slippageTolerance,
        minProfitAfterSlippage: pairConfig?.minProfitAfterSlippage,
        
        // Flash loan
        flashLoan: {
          amount: flashLoanRec.amount,
          max: flashLoanRec.max,
          confidence: flashLoanRec.confidence,
          source: flashLoanRec.source
        },
        
        // Fee tiers
        feeTiers: {
          tiers: feeTierRec.feeTiers,
          confidence: feeTierRec.confidence,
          reason: feeTierRec.reason,
          source: feeTierRec.source
        },
        
        // Monitoring
        subscriptionCount: pair.subscriptionCount,
        enableIntraDexArbitrage: pair.enableIntraDexArbitrage,
        
        // Assistant data
        stats: pairInfo.stats,
        poolHealth: pairInfo.poolHealth,
        
        // Metadata
        source: pairConfig?.source || 'config',
        lastUpdate: pair.lastUpdate
      }
    })
    
    const response = { 
      pairs,
      count: pairs.length,
      timestamp: Date.now()
    }
    
    // Log the response structure for debugging
    console.log(`[API] Returning ${pairs.length} pairs:`)
    pairs.forEach(pair => {
      console.log(`  - ${pair.name}: enabled=${pair.enabled}, flashLoan=${pair.flashLoan?.amount}ETH, feeTiers=[${pair.feeTiers?.tiers?.join(',')}], pools=${pair.subscriptionCount}`)
    })
    
    res.json(response)
  } catch (error) {
    console.error('[API] Error in /api/trading-pairs:', error)
    res.status(500).json({ error: error.message })
  }
})

// Disable a trading pair persistently and restart bot
app.post('/api/trading-pairs/remove', (req, res) => {
  try {
    const { pairName } = req.body || {}
    if (!pairName) {
      return res.status(400).json({ error: 'pairName is required' })
    }

    // Disable pair persistently (writes to config.json)
    const result = dynamicConfig.disableTradingPair(pairName)
    dynamicConfig.removeMonitoredPair(pairName)

    if (!result.success) {
      return res.status(404).json({ error: result.reason || 'Pair not found' })
    }

    console.log(`[API] Disabled trading pair ${pairName}, restarting bot...`)
    res.json({ success: true, pairName })

    setTimeout(() => {
      process.kill(process.pid, 'SIGINT')
    }, 250)
  } catch (error) {
    console.error('[API] Error in /api/trading-pairs/remove:', error)
    res.status(500).json({ error: error.message })
  }
})

// Funnel statistics from database
app.get('/api/analytics/funnel', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    const since = req.query.since ? parseInt(req.query.since) : Date.now() - 24 * 60 * 60 * 1000
    const pair = req.query.pair || undefined
    const rawStats = analytics.getFunnelStats({ since, pair })
    
    // Transform to match frontend expectations
    // Define the expected stage order for the funnel visualization
    const stageOrder = ['OPPORTUNITY', 'THRESHOLD', 'PROFITABILITY', 'LIQUIDITY', 'QUOTER', 'EXECUTION']
    
    // Create a map of existing stats (rejections per stage)
    const statsMap = new Map()
    if (rawStats) {
      rawStats.forEach(row => {
        statsMap.set(row.stage, row)
      })
    }
    
    // The database only logs rejections for intermediate stages (passed=0)
    // and detections for OPPORTUNITY stage (passed=1)
    // We need to calculate "passed" for each stage based on:
    // - For OPPORTUNITY: use the actual passed count from DB
    // - For other stages: passed = previous stage passed - current stage rejected
    // - For EXECUTION: use the actual passed count from DB (successful executions)
    
    const opportunityStats = statsMap.get('OPPORTUNITY')
    const executionStats = statsMap.get('EXECUTION')
    
    // Start with opportunities that passed detection
    let previousPassed = opportunityStats?.passed || 0
    
    const stages = []
    
    for (let i = 0; i < stageOrder.length; i++) {
      const stage = stageOrder[i]
      const row = statsMap.get(stage)
      
      if (stage === 'OPPORTUNITY') {
        // OPPORTUNITY stage: use actual DB values
        const total = row?.total || 0
        const passed = row?.passed || 0
        const rejected = row?.rejected || 0
        stages.push({
          stage,
          total,
          passed,
          rejected,
          passRate: total > 0 ? (passed / total) * 100 : 0
        })
        previousPassed = passed
      } else if (stage === 'EXECUTION') {
        // EXECUTION stage: use actual DB values
        const total = row?.total || 0
        const passed = row?.passed || 0
        const rejected = row?.rejected || 0
        stages.push({
          stage,
          total,
          passed,
          rejected,
          passRate: total > 0 ? (passed / total) * 100 : 0
        })
      } else {
        // Intermediate stages: calculate passed from flow
        // rejected = those that failed at this stage (from DB)
        // passed = those that made it through = previousPassed - rejected
        const rejected = row?.rejected || row?.total || 0
        const passed = Math.max(0, previousPassed - rejected)
        const total = previousPassed // total entering this stage
        
        if (total > 0 || rejected > 0) {
          stages.push({
            stage,
            total,
            passed,
            rejected,
            passRate: total > 0 ? (passed / total) * 100 : 0
          })
        }
        
        previousPassed = passed
      }
    }
    
    res.json({
      stages,
      period: {
        since: parseInt(since),
        until: Date.now()
      }
    })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Opportunities list
app.get('/api/analytics/opportunities', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    const options = {
      limit: req.query.limit ? parseInt(req.query.limit) : 100,
      offset: req.query.offset ? parseInt(req.query.offset) : 0,
      since: req.query.since ? parseInt(req.query.since) : undefined,
      pair: req.query.pair || undefined,
      outcome: req.query.outcome || undefined
    }
    
    const opportunities = analytics.getOpportunities(options)
    res.json(opportunities)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Rejection statistics
app.get('/api/analytics/rejections', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    const since = req.query.since ? parseInt(req.query.since) : undefined
    const category = req.query.category || undefined
    const limit = req.query.limit ? parseInt(req.query.limit) : 100
    const rawStats = analytics.getRejectionStats({ since, category, limit })
    
    // Transform to match frontend expectations (add id, calculate shortfall)
    const stats = rawStats.map((row, index) => ({
      id: row.id || index + 1,
      timestamp: row.timestamp,
      pair: row.pair,
      stage: row.stage,
      category: row.category || row.stage,
      spread_percent: row.spread_percent || 0,
      threshold_percent: row.threshold_percent || 0,
      shortfall_percent: row.shortfall_percent || (row.threshold_percent && row.spread_percent 
        ? row.threshold_percent - row.spread_percent 
        : 0),
      reason: row.reason || ''
    }))
    
    res.json(stats)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Execution history
app.get('/api/analytics/executions', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    const options = {
      limit: req.query.limit ? parseInt(req.query.limit) : 100,
      offset: req.query.offset ? parseInt(req.query.offset) : 0,
      since: req.query.since ? parseInt(req.query.since) : undefined,
      success: req.query.success !== undefined ? req.query.success === 'true' : undefined,
      mode: req.query.mode || undefined
    }
    
    const executions = analytics.getExecutions(options)
    res.json(executions)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Per-pair summary
app.get('/api/analytics/pairs', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    const since = req.query.since ? parseInt(req.query.since) : undefined
    const rawSummary = analytics.getPairSummary({ since })
    
    // Transform to match frontend expectations (camelCase + calculated fields)
    const summary = rawSummary.map(row => {
      const opportunities = row.total_opportunities || 0
      const executions = row.total_executions || 0
      const successful = row.successful_executions || 0
      const failed = row.failed_executions || 0
      
      return {
        pair: row.pair,
        opportunities,
        executions,
        successful,
        failed,
        avgSpread: row.avg_spread || 0,
        successRate: executions > 0 ? (successful / executions) * 100 : 0
      }
    })
    
    res.json(summary)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Per-DEX summary
app.get('/api/analytics/dexes', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    const since = req.query.since ? parseInt(req.query.since) : undefined
    const rawSummary = analytics.getDexSummary({ since })
    
    // Transform to match frontend expectations (camelCase + calculated successRate)
    const summary = rawSummary.map(row => ({
      dex: row.dex,
      asSource: row.as_source_buy || 0,
      asTarget: row.as_target_sell || 0,
      total: row.total_appearances || 0,
      successRate: row.total_appearances > 0 
        ? (row.successful_trades / row.total_appearances) * 100 
        : 0
    }))
    
    res.json(summary)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Analytics service stats
app.get('/api/analytics/stats', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    res.json(analytics.getStats())
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// ============ Failed Opportunities API Endpoints ============

// List failed opportunities
app.get('/api/analytics/failures', (req, res) => {
  try {
    const logger = getFailedOpportunityLogger()
    if (!logger) {
      return res.status(503).json({ error: 'Failed opportunity logger not available' })
    }
    
    const options = {
      date: req.query.date || undefined,
      pair: req.query.pair || undefined,
      stage: req.query.stage || undefined,
      limit: req.query.limit ? parseInt(req.query.limit) : 100
    }
    
    const failures = logger.list(options)
    res.json(failures)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Get specific failed opportunity
app.get('/api/analytics/failures/:filename', (req, res) => {
  try {
    const logger = getFailedOpportunityLogger()
    if (!logger) {
      return res.status(503).json({ error: 'Failed opportunity logger not available' })
    }
    
    const date = req.query.date || undefined
    const failure = logger.get(req.params.filename, date)
    
    if (!failure) {
      return res.status(404).json({ error: 'Failed opportunity not found' })
    }
    
    // Transform opportunity fields from snake_case to camelCase for frontend compatibility
    if (failure.opportunity) {
      const opp = failure.opportunity
      failure.opportunity = {
        spreadPercent: opp.spreadPercent ?? opp.spread_percent ?? 0,
        buyDex: opp.buyDex || opp.buy_dex || null,
        sellDex: opp.sellDex || opp.sell_dex || null,
        buyPrice: opp.buyPrice || opp.buy_price || null,
        sellPrice: opp.sellPrice || opp.sell_price || null,
        buyFeeBps: opp.buyFeeBps || opp.buy_fee_bps || null,
        sellFeeBps: opp.sellFeeBps || opp.sell_fee_bps || null
      }
    }
    
    res.json(failure)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Get available dates with failure counts
app.get('/api/analytics/failures/dates', (req, res) => {
  try {
    const logger = getFailedOpportunityLogger()
    if (!logger) {
      return res.status(503).json({ error: 'Failed opportunity logger not available' })
    }
    
    const dates = logger.getAvailableDates()
    res.json(dates)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Get failure summary for a date
app.get('/api/analytics/failures/summary', (req, res) => {
  try {
    const logger = getFailedOpportunityLogger()
    if (!logger) {
      return res.status(503).json({ error: 'Failed opportunity logger not available' })
    }
    
    const date = req.query.date || undefined
    const summary = logger.getSummary(date)
    res.json(summary)
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// ============ Maintenance Endpoints ============

// Cleanup old data
app.post('/api/analytics/cleanup', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    const logger = getFailedOpportunityLogger()
    
    const daysToKeep = req.body.daysToKeep || 7
    let results = {}
    
    if (analytics) {
      results.dbRecordsDeleted = analytics.cleanup(daysToKeep * 24 * 60 * 60 * 1000)
    }
    
    if (logger) {
      results.jsonFilesDeleted = logger.cleanup(daysToKeep)
    }
    
    res.json({ success: true, ...results })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})

// Vacuum database
app.post('/api/analytics/vacuum', (req, res) => {
  try {
    const analytics = getAnalyticsService()
    if (!analytics) {
      return res.status(503).json({ error: 'Analytics service not available' })
    }
    
    analytics.vacuum()
    res.json({ success: true, message: 'Database vacuumed' })
  } catch (error) {
    res.status(500).json({ error: error.message })
  }
})