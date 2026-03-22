# 🚀 Vultr Deployment - Getting Started

## 📊 What You Have

✅ **Vultr VM Running**
- IP: `YOUR_SERVER_IP`
- OS: Ubuntu 22.04 x64
- Location: New Jersey
- Resources: 2 vCPUs, 2 GB RAM, 80 GB Storage

✅ **Arbitrage Bot Ready**
- V3 DEX arbitrage (Uniswap, PancakeSwap, Ramses)
- Flash loan enabled
- Shadow mode for testing
- PM2 configuration ready

---

## 🎯 Quick Deployment Path

### For Beginners: Follow the Step-by-Step Guide
📖 **Read**: [`QUICK_START.md`](./QUICK_START.md)

This guide walks you through:
1. Initial VM setup
2. File upload
3. Configuration
4. Starting the bot

### For Experienced Users: Use Automation Scripts
🤖 **Run**: [`./deploy-to-vultr.sh`](./deploy-to-vultr.sh)

After initial setup, just run this script to deploy updates.

---

## 📚 Documentation Overview

### 🟢 Start Here (Required Reading)
1. **[QUICK_START.md](./QUICK_START.md)** - 5-minute deployment guide
2. **[DEPLOYMENT_CHECKLIST.md](./DEPLOYMENT_CHECKLIST.md)** - Complete checklist

### 🟡 Reference Documents
3. **[VULTR_DEPLOYMENT_GUIDE.md](./VULTR_DEPLOYMENT_GUIDE.md)** - Detailed deployment guide
4. **[BOT_SHUTDOWN_GUIDE.md](./BOT_SHUTDOWN_GUIDE.md)** - Graceful shutdown procedures
5. **[SHADOW_MODE_GUIDE.md](./SHADOW_MODE_GUIDE.md)** - Testing without risk

### 🔧 Automation Scripts
- **[setup-vm.sh](./setup-vm.sh)** - One-time VM setup (run on server)
- **[deploy-to-vultr.sh](./deploy-to-vultr.sh)** - Deploy/update bot (run locally)
- **[pm2.config.js](./pm2.config.js)** - PM2 process configuration

---

## 🔥 Ultra-Quick Start (3 Commands)

If you just want to get started NOW:

### 1️⃣ Setup VM (Run once on server)
```bash
ssh root@YOUR_SERVER_IP
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.0/install.sh | bash
source ~/.bashrc
nvm install 20
npm install -g pm2
mkdir -p /opt/arbitrage-bot
```

### 2️⃣ Upload Files (From your Mac)
```bash
cd /Users/victor/Documents/Projects/Arbitrage
scp -r * root@YOUR_SERVER_IP:/opt/arbitrage-bot/
```

### 3️⃣ Start Bot (On server)
```bash
ssh root@YOUR_SERVER_IP
cd /opt/arbitrage-bot
nano .env  # Add your keys
npm install
pm2 start bot_v3.js --name arbitrage-bot
pm2 save
pm2 logs arbitrage-bot
```

---

## 🎓 Learning Path

### Phase 1: Setup & Deploy (Day 1)
- [ ] Read `QUICK_START.md`
- [ ] Run `setup-vm.sh` on server
- [ ] Deploy bot with `deploy-to-vultr.sh`
- [ ] Configure `.env` with production keys
- [ ] Start bot with PM2
- [ ] Monitor logs

### Phase 2: Testing (Days 2-7)
- [ ] Run in `shadowMode: true`
- [ ] Monitor shadow trades daily
- [ ] Review profitability metrics
- [ ] Adjust gas settings if needed
- [ ] Fine-tune price thresholds

### Phase 3: Production (Week 2+)
- [ ] Set `shadowMode: false`
- [ ] Monitor first real trades closely
- [ ] Track profits and gas costs
- [ ] Optimize strategy based on results

---

## 🛠️ Essential Commands

### Connection
```bash
ssh root@YOUR_SERVER_IP
cd /opt/arbitrage-bot
```

### Monitoring
```bash
pm2 logs arbitrage-bot          # View logs
pm2 status                       # Check status
pm2 monit                        # Resource monitor
htop                            # System resources
```

### Control
```bash
pm2 restart arbitrage-bot       # Restart bot
pm2 stop arbitrage-bot          # Stop bot
pm2 delete arbitrage-bot        # Remove from PM2
```

### Updates
```bash
# From your Mac
./deploy-to-vultr.sh
```

---

## 📁 Project Structure on VM

```
/opt/arbitrage-bot/
├── bot_v3.js                  # Main bot file
├── config.json                # Configuration
├── .env                       # Environment variables (KEEP SECRET!)
├── package.json               # Dependencies
├── pm2.config.js             # PM2 configuration
├── helpers/                   # Helper modules
│   ├── initialization.js
│   ├── v3Helper.js
│   ├── FlashLoanExecutor.js
│   └── ...
├── shadow-trades/            # Shadow trade logs
│   └── trade_*.json
└── logs/                     # PM2 logs
    ├── pm2-out.log
    └── pm2-error.log
```

---

## ⚙️ Configuration Files

### `.env` (Secret - DO NOT COMMIT)
```env
ALCHEMY_API_KEY="your_alchemy_key"
PRIVATE_KEY="your_wallet_private_key"
```

### `config.json`
Key settings:
- `isLocal: false` - Production mode
- `shadowMode: true` - Test without real trades
- `ARBITRAGE_ADDRESS` - Your deployed contract
- `PRICE_DIFFERENCE` - Minimum profit threshold
- `GAS_LIMIT` / `GAS_PRICE` - Gas settings

---

## 🔐 Security Checklist

- [ ] Strong root password set
- [ ] `.env` file has 600 permissions (`chmod 600 .env`)
- [ ] Private keys never committed to git
- [ ] Firewall enabled (UFW)
- [ ] Only necessary ports open (22, 3000)
- [ ] SSH key authentication configured (optional but recommended)
- [ ] Regular system updates scheduled

---

## 📊 Monitoring Your Bot

### Real-Time Logs
```bash
pm2 logs arbitrage-bot
```

### Shadow Trades (Testing Mode)
```bash
cd /opt/arbitrage-bot/shadow-trades
ls -lh
cat trade_*.json | tail -20
```

### System Health
```bash
# CPU & Memory
htop

# Disk Space
df -h

# Network
netstat -tuln
```

---

## 🆘 Troubleshooting

### Bot Won't Start
1. Check logs: `pm2 logs arbitrage-bot --err`
2. Try manual start: `node bot_v3.js`
3. Verify Node.js version: `node --version` (should be v20.x)
4. Check dependencies: `npm install`

### Connection Refused
1. Verify VM is running in Vultr dashboard
2. Check firewall: `ufw status`
3. Test SSH: `ssh root@YOUR_SERVER_IP`

### Out of Memory
1. Restart bot: `pm2 restart arbitrage-bot`
2. Check resources: `free -h`
3. Consider upgrading VM plan

### Bot Running But Not Trading
1. Verify `shadowMode: true` (expected - no real trades)
2. Check shadow-trades directory for activity
3. Ensure pools are discovered: check logs for "Found X working pools"
4. Verify network connection to Arbitrum

---

## 💡 Pro Tips

1. **Always Start with Shadow Mode**: Test everything before risking real funds

2. **Monitor Regularly**: Check logs at least once a day
   ```bash
   pm2 logs arbitrage-bot --lines 50
   ```

3. **Keep System Updated**: Weekly updates are good practice
   ```bash
   apt update && apt upgrade -y
   ```

4. **Use the Deployment Script**: Makes updates easy
   ```bash
   ./deploy-to-vultr.sh
   ```

5. **Back Up Your Keys**: Store private keys securely offline

6. **Track Performance**: Review shadow trades to optimize settings

7. **Set Alerts**: Consider setting up email/SMS alerts for critical errors

---

## 📞 Getting Help

### Check Logs First
```bash
pm2 logs arbitrage-bot --lines 100 --err
```

### Review Guides
- **Quick issues**: `QUICK_START.md`
- **Detailed help**: `VULTR_DEPLOYMENT_GUIDE.md`
- **Checklist**: `DEPLOYMENT_CHECKLIST.md`

### Vultr Support
- Dashboard: https://my.vultr.com
- Support: https://my.vultr.com/support/

---

## 📈 Success Metrics

### Week 1 Goals
- [ ] Bot deployed and running
- [ ] No critical errors in 24 hours
- [ ] Shadow trades logging correctly
- [ ] At least 5 opportunities detected

### Month 1 Goals
- [ ] Consistent uptime (>99%)
- [ ] Positive profitability in shadow mode
- [ ] Transitioned to live trading
- [ ] First real profitable trades executed

---

## 🎯 Next Steps

1. **Read** `QUICK_START.md`
2. **Follow** `DEPLOYMENT_CHECKLIST.md`
3. **Deploy** your bot
4. **Monitor** for 24-48 hours
5. **Optimize** based on results
6. **Scale** to live trading

---

## 📝 Quick Reference Card

```bash
# Connect
ssh root@YOUR_SERVER_IP

# Navigate
cd /opt/arbitrage-bot

# View Logs
pm2 logs arbitrage-bot

# Restart
pm2 restart arbitrage-bot

# Status
pm2 status

# Update (from local machine)
./deploy-to-vultr.sh
```

---

**🚀 You're ready to deploy! Start with `QUICK_START.md` →**

_Last Updated: 2025-10-06_
