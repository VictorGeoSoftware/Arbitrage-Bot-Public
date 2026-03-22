# 🚀 Quick Start - Deploy Bot to Vultr in 5 Minutes

## Your VM Details
- **IP**: YOUR_SERVER_IP
- **User**: root
- **OS**: Ubuntu 22.04 x64

---

## 📋 Step 1: Initial VM Setup (Run Once)

```bash
# SSH into your VM
ssh root@YOUR_SERVER_IP

# Download and run the setup script
wget https://raw.githubusercontent.com/YOUR_REPO/setup-vm.sh -O setup-vm.sh
# OR upload the setup-vm.sh file and run:
bash setup-vm.sh
```

This installs Node.js, PM2, and configures your VM.

---

## 📦 Step 2: Upload Your Bot

### Automated Way (Recommended)
From your **local machine**:

```bash
cd /Users/victor/Documents/Projects/Arbitrage

# Run the deployment script
./deploy-to-vultr.sh
```

### Manual Way
```bash
# From your local machine
scp -r * root@YOUR_SERVER_IP:/opt/arbitrage-bot/
```

---

## 🔐 Step 3: Configure Environment

```bash
# SSH into VM
ssh root@YOUR_SERVER_IP

# Navigate to bot directory
cd /opt/arbitrage-bot

# Edit environment variables
nano .env
```

**Update these values:**
```env
ALCHEMY_API_KEY="YOUR_PRODUCTION_ALCHEMY_KEY"
PRIVATE_KEY="YOUR_REAL_WALLET_PRIVATE_KEY"
```

Save: `Ctrl+X` → `Y` → `Enter`

---

## ▶️ Step 4: Install Dependencies

```bash
cd /opt/arbitrage-bot
npm install
```

---

## 🚀 Step 5: Start Your Bot

```bash
# Start with PM2
pm2 start bot_v3.js --name arbitrage-bot

# Save PM2 configuration
pm2 save

# View logs
pm2 logs arbitrage-bot
```

---

## 📊 Monitor Your Bot

```bash
# View real-time logs
pm2 logs arbitrage-bot

# Check bot status
pm2 status

# Monitor system resources
pm2 monit

# View shadow trades
ls -lh /opt/arbitrage-bot/shadow-trades/
```

---

## 🔄 Update Bot Code

When you make changes locally:

```bash
# From your local machine
./deploy-to-vultr.sh
```

This automatically:
1. Uploads new files
2. Installs dependencies
3. Restarts the bot

---

## 🛠️ Useful Commands

```bash
# Stop bot
pm2 stop arbitrage-bot

# Restart bot
pm2 restart arbitrage-bot

# Delete from PM2
pm2 delete arbitrage-bot

# View last 100 log lines
pm2 logs arbitrage-bot --lines 100

# Clear logs
pm2 flush arbitrage-bot
```

---

## ⚠️ Important Notes

1. **Start with Shadow Mode**: Keep `shadowMode: true` in `config.json` to test without spending real funds

2. **Monitor Logs**: Always check logs after deployment:
   ```bash
   pm2 logs arbitrage-bot
   ```

3. **Keep System Updated**:
   ```bash
   apt update && apt upgrade -y
   ```

4. **Security**: Never commit `.env` file to GitHub or share your private keys

---

## 🐛 Troubleshooting

### Bot Won't Start
```bash
# Check logs
pm2 logs arbitrage-bot --err

# Try running directly
node bot_v3.js
```

### Connection Issues
```bash
# Check if Node.js is installed
node --version

# Check if PM2 is running
pm2 list
```

### Out of Memory
```bash
# Restart bot
pm2 restart arbitrage-bot

# Check memory
free -h
```

---

## 📞 Need Help?

1. Check the detailed guide: `VULTR_DEPLOYMENT_GUIDE.md`
2. View bot logs: `pm2 logs arbitrage-bot`
3. Check system resources: `htop`

---

**You're all set! Your bot should now be running on Vultr.** 🎉
