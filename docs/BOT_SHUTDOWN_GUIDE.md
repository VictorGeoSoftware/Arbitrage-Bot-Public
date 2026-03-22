# Bot Shutdown & Deployment Guide

## 🎯 Overview

Your bot now has **graceful shutdown** capabilities! The `ShutdownHandler` module ensures clean termination by:
- ✅ Waiting for ongoing arbitrage to complete (max 30s)
- ✅ Removing all event listeners from pool contracts
- ✅ Logging shutdown statistics
- ✅ Disconnecting provider cleanly
- ✅ Handling SIGTERM, SIGINT, SIGHUP signals

---

## 🛑 How to Stop the Bot

### **1. With PM2 (Recommended for Server)** ⭐

```bash
# Stop the bot gracefully
pm2 stop arbitrage-bot

# Restart the bot
pm2 restart arbitrage-bot

# Delete from PM2
pm2 delete arbitrage-bot

# View logs
pm2 logs arbitrage-bot --lines 100

# View real-time logs
pm2 logs arbitrage-bot
```

### **2. Manual (Ctrl+C)**

When running locally with `node bot_v3.js`:
- Press `Ctrl+C` in the terminal
- The bot will automatically:
  1. Wait for ongoing arbitrage (max 30s)
  2. Remove all event listeners
  3. Show shadow trade summary
  4. Exit cleanly

### **3. Kill Process (Last Resort)**

```bash
# Find the process
ps aux | grep bot_v3.js

# Kill gracefully (allows shutdown handler to run)
kill <PID>

# Force kill (NOT recommended - skips cleanup)
kill -9 <PID>
```

---

## 📊 What Happens During Shutdown

When you stop the bot, you'll see output like this:

```
════════════════════════════════════════════════════════════════════════════════
🛑 Received SIGINT - Initiating graceful shutdown...
════════════════════════════════════════════════════════════════════════════════
✅ No ongoing arbitrage
🔌 Removing event listeners from pools...
   ✅ Uniswap V3 listeners removed
   ✅ PancakeSwap V3 listeners removed
   ✅ Ramses V3 listeners removed
📝 Generating shutdown summary...

════════════════════════════════════════════════════════════════════════════════
📊 SHADOW TRADE SUMMARY (Last 1 day)
════════════════════════════════════════════════════════════════════════════════
Total Trades:        42
✅ Successful:       38 (90.48%)
❌ Failed:           4
💰 Profitable:       25 (59.52%)
📉 Unprofitable:     17
════════════════════════════════════════════════════════════════════════════════

════════════════════════════════════════════════════════════════════════════════
✅ Graceful shutdown complete!
📊 Shadow trades logged to: ./shadow-trades/
📅 Timestamp: 2025-10-05T13:55:52.123Z
════════════════════════════════════════════════════════════════════════════════
```

---

## 🚀 Server Deployment

### **Prerequisites**

```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Install Node.js 20.x
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Install Git
sudo apt-get install -y git

# Install PM2 globally
sudo npm install -g pm2
```

### **Deploy Bot to Server**

```bash
# Clone your repository
git clone <your-repo-url> /home/arbitrage
cd /home/arbitrage

# Install dependencies
npm install

# Create logs directory
mkdir -p logs

# Copy your .env file
nano .env
# Paste your PRIVATE_KEY and other secrets

# Verify config.json
nano config.json
# Ensure shadowMode: true for initial testing
# Ensure isDeployed: true
# Ensure ARBITRAGE_ADDRESS is set

# Test run locally first
node bot_v3.js
# Press Ctrl+C to test graceful shutdown
```

### **Start with PM2**

```bash
# Start using PM2 config
pm2 start pm2.config.js

# Save PM2 process list
pm2 save

# Setup PM2 to start on system boot
pm2 startup
# Run the command it outputs (usually starts with 'sudo env...')

# Verify it's running
pm2 status
pm2 logs arbitrage-bot --lines 50
```

### **Monitor the Bot**

```bash
# View logs in real-time
pm2 logs arbitrage-bot

# View last 100 lines
pm2 logs arbitrage-bot --lines 100

# Monitor CPU/Memory
pm2 monit

# View detailed info
pm2 info arbitrage-bot

# View shadow trade stats
node scripts/view-shadow-trades.js
```

---

## 🔄 Common Operations

### **Restart Bot After Code Update**

```bash
# Pull latest code
cd /home/arbitrage
git pull origin main

# Install any new dependencies
npm install

# Restart bot
pm2 restart arbitrage-bot

# Watch logs
pm2 logs arbitrage-bot
```

### **View Shadow Trade Statistics**

```bash
# Daily summary
node scripts/view-shadow-trades.js

# Detailed view
node scripts/view-shadow-trades.js --detailed

# Last 7 days
node scripts/view-shadow-trades.js --days 7 --detailed
```

### **Change Configuration**

```bash
# Edit config
nano config.json

# Restart to apply changes
pm2 restart arbitrage-bot
```

### **Enable Production Mode (After Testing)**

```bash
# Edit config.json
nano config.json

# Change these settings:
# "shadowMode": false,
# "isLocal": false

# Restart
pm2 restart arbitrage-bot

# Monitor VERY closely!
pm2 logs arbitrage-bot --lines 200
```

---

## 🛡️ Safety Features

### **Automatic Restart on Crash**

PM2 automatically restarts the bot if it crashes:

```javascript
// In pm2.config.js
max_restarts: 10,        // Max 10 restarts
restart_delay: 5000,     // Wait 5s between restarts
min_uptime: '10s',       // Must run 10s to count as successful start
```

### **Memory Management**

Bot restarts automatically if memory exceeds 500MB:

```javascript
max_memory_restart: '500M'
```

### **Graceful Shutdown**

PM2 waits 35 seconds for graceful shutdown:

```javascript
kill_timeout: 35000  // Gives your bot 35s to cleanup
```

---

## 🐛 Troubleshooting

### **Bot Won't Stop**

```bash
# Try force restart
pm2 restart arbitrage-bot --force

# Or delete and restart
pm2 delete arbitrage-bot
pm2 start pm2.config.js
```

### **Bot Keeps Restarting**

```bash
# Check logs for errors
pm2 logs arbitrage-bot --err --lines 50

# Check status
pm2 status

# Stop auto-restart temporarily
pm2 stop arbitrage-bot
```

### **Out of Memory**

```bash
# Check memory usage
pm2 monit

# Increase memory limit in pm2.config.js
max_memory_restart: '1G'  # Increase to 1GB

# Restart
pm2 restart arbitrage-bot
```

### **Can't Connect to RPC**

```bash
# Check .env file
cat .env | grep RPC_URL

# Test RPC connection
node -e "const ethers = require('ethers'); const provider = new ethers.JsonRpcProvider(process.env.RPC_URL); provider.getBlockNumber().then(console.log)"

# Check logs
pm2 logs arbitrage-bot --lines 100
```

---

## 📝 PM2 Cheat Sheet

```bash
# Start/Stop/Restart
pm2 start pm2.config.js
pm2 stop arbitrage-bot
pm2 restart arbitrage-bot
pm2 reload arbitrage-bot  # Zero-downtime restart
pm2 delete arbitrage-bot

# Logs
pm2 logs arbitrage-bot           # Real-time
pm2 logs arbitrage-bot --lines 200
pm2 logs arbitrage-bot --err     # Only errors
pm2 flush arbitrage-bot          # Clear logs

# Monitoring
pm2 monit                        # Interactive monitor
pm2 status                       # Process list
pm2 info arbitrage-bot           # Detailed info

# Persistence
pm2 save                         # Save process list
pm2 resurrect                    # Restore saved processes
pm2 startup                      # Setup boot script

# Updates
pm2 update                       # Update PM2
pm2 reset arbitrage-bot          # Reset restart counter
```

---

## 🔐 Security Best Practices

### **1. Protect Your .env File**

```bash
# Ensure .env is not readable by others
chmod 600 .env

# Verify
ls -la .env
# Should show: -rw------- (only owner can read/write)
```

### **2. Use Non-Root User**

```bash
# Create dedicated user
sudo adduser arbitrage

# Switch to user
su - arbitrage

# Deploy in user's home directory
cd /home/arbitrage
```

### **3. Setup Firewall**

```bash
# If using UFW (Ubuntu)
sudo ufw allow 22/tcp   # SSH only
sudo ufw enable
```

### **4. Regular Backups**

```bash
# Backup shadow trades daily
0 0 * * * tar -czf /backups/shadow-trades-$(date +\%Y\%m\%d).tar.gz /home/arbitrage/shadow-trades/
```

---

## 📈 Production Checklist

Before enabling production mode (`shadowMode: false`):

- [ ] **Tested in shadow mode for 7+ days**
- [ ] **Shadow trade success rate > 80%**
- [ ] **Shadow trade profitability rate > 30%**
- [ ] **Verified RPC connection is stable**
- [ ] **Wallet has 0.1-0.5 ETH for gas**
- [ ] **Arbitrage contract is deployed and verified**
- [ ] **Bot gracefully shuts down and restarts correctly**
- [ ] **PM2 auto-starts on server reboot**
- [ ] **Logs are monitored and accessible**
- [ ] **Backup strategy in place for critical data**

---

## 🆘 Emergency Shutdown

If something goes wrong and you need to stop immediately:

```bash
# Kill PM2 completely
pm2 kill

# Or kill process directly
pkill -9 -f bot_v3.js

# Or reboot server
sudo reboot
```

**⚠️ WARNING**: Emergency shutdown skips cleanup - use only when necessary!

---

## 📞 Support Resources

- **Shadow Trade Logs**: `./shadow-trades/`
- **PM2 Logs**: `./logs/pm2-*.log`
- **Config**: `./config.json`
- **Environment**: `./.env`
- **Shutdown Handler**: `./helpers/ShutdownHandler.js`

---

## ✅ Summary

Your bot now has production-ready shutdown handling:

| Feature | Status |
|---------|--------|
| Graceful Shutdown | ✅ Implemented |
| Signal Handling (SIGTERM/SIGINT) | ✅ Implemented |
| Wait for Arbitrage | ✅ Max 30s |
| Event Listener Cleanup | ✅ All pools |
| Statistics on Shutdown | ✅ Shadow trades |
| PM2 Configuration | ✅ Created |
| Emergency Shutdown | ✅ Available |

**Next Steps:**
1. Deploy to server (Hetzner/Oracle Cloud)
2. Run in shadow mode for 7 days
3. Monitor statistics daily
4. Enable production mode when confident
5. Scale up gradually

🎉 **Your bot is ready for 24/7 deployment!**
