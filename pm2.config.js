/**
 * PM2 Configuration for Arbitrage Bot
 * 
 * Usage:
 *   pm2 start pm2.config.js
 *   pm2 stop arbitrage-bot
 *   pm2 restart arbitrage-bot
 *   pm2 logs arbitrage-bot
 *   pm2 save
 */

module.exports = {
  apps: [{
    name: 'arbitrage-bot',
    script: './bot_v3.js',
    
    // Process Management
    instances: 1,
    exec_mode: 'fork',
    autorestart: true,
    watch: false,
    max_memory_restart: '500M',
    
    // Graceful Shutdown Settings
    kill_timeout: 35000, // 35 seconds for graceful shutdown (matches our 30s wait)
    wait_ready: false,
    listen_timeout: 10000,
    shutdown_with_message: false,
    
    // Restart Behavior
    min_uptime: '10s',
    max_restarts: 10,
    restart_delay: 5000,
    exp_backoff_restart_delay: 100, // Exponential backoff on restarts
    
    // Environment
    env: {
      NODE_ENV: 'production'
    },
    
    // Logging
    error_file: './logs/pm2-error.log',
    out_file: './logs/pm2-out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true,
    
    // Time Management
    time: true,
    
    // Source Map Support
    source_map_support: false,
    
    // Watch Options (disabled)
    ignore_watch: [
      'node_modules',
      'shadow-trades',
      'logs',
      '*.log',
      '*.json'
    ],
    
    // Additional Options
    cron_restart: null, // Set to '0 0 * * *' for daily restart at midnight
    
    // Script Arguments
    args: [],
    
    // Node Args
    node_args: [],
    
    // Process Priority
    nice: 0
  }]
}
