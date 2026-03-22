# Vultr Deployment Guide for Arbitrage Bot

## VM Information
- **IP Address**: YOUR_SERVER_IP
- **OS**: Ubuntu 22.04 x64
- **Username**: root
- **Location**: New Jersey

---

## Step 1: Connect to Your VM

Open your terminal and connect via SSH:

```bash
ssh root@YOUR_SERVER_IP
```

Enter your password when prompted (shown in Vultr dashboard).

---

## Step 2: Install Node.js and npm

```bash
# Update system packages
apt update && apt upgrade -y

# Install Node.js 20.x (LTS version)
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs

# Verify installation
node --version  # Should show v20.x.x
npm --version   # Should show 10.x.x
```

---

## Step 3: Install PM2 Process Manager

PM2 will keep your bot running and restart it if it crashes:

```bash
npm install -g pm2

# Verify installation
pm2 --version
```

---

## Step 4: Create Project Directory

```bash
# Create directory for your bot
mkdir -p /opt/arbitrage-bot
cd /opt/arbitrage-bot
```

---

## Step 5: Upload Your Bot Files

### Option A: Using SCP (Secure Copy) - From Your Local Machine

Open a **new terminal window** on your local machine (Mac):

```bash
cd /Users/victor/Documents/Projects/Arbitrage

# Upload entire project to VM
scp -r * root@YOUR_SERVER_IP:/opt/arbitrage-bot/

# If you get a prompt about host authenticity, type 'yes'
```

### Option B: Using Git (If your project is on GitHub)

```bash
# On the VM
cd /opt/arbitrage-bot
git clone YOUR_GITHUB_REPO_URL .
```

### Option C: Using rsync (Recommended for large projects)

From your local machine:

```bash
rsync -avz --exclude 'node_modules' \
  --exclude '.git' \
  --exclude 'fork-drill-traces' \
  --exclude 'shadow-trades' \
  /Users/victor/Documents/Projects/Arbitrage/ \
  root@YOUR_SERVER_IP:/opt/arbitrage-bot/
```

---

## Step 6: Install Dependencies

Back on the VM:

```bash
cd /opt/arbitrage-bot

# Install production dependencies
npm install
```

---

## Step 7: Configure Environment Variables

**⚠️ IMPORTANT: Update your private key for production!**

```bash
# Edit the .env file
nano .env
```

Update the contents:

```env
# REPLACE WITH YOUR PRODUCTION ALCHEMY API KEY FOR ARBITRUM
ALCHEMY_API_KEY="YOUR_REAL_ALCHEMY_KEY"

# REPLACE WITH YOUR REAL WALLET PRIVATE KEY (DO NOT USE TEST KEY!)
PRIVATE_KEY="YOUR_REAL_PRIVATE_KEY"
```

**Save and exit**: Press `Ctrl+X`, then `Y`, then `Enter`

---

## Step 8: Verify Configuration

```bash
# Check config.json
cat config.json

# Make sure these settings are correct:
# - isLocal: false (for production)
# - shadowMode: true (recommended to start)
# - ARBITRAGE_ADDRESS: Your deployed contract address
```

---

## Step 9: Test Run

Before using PM2, test that your bot starts correctly:

```bash
node bot_v3.js
```

You should see output like:
- 🔍 Discovering V3 pools...
- ✅ Pool connections
- 📊 Monitoring DEXs

Press `Ctrl+C` to stop the test run.

---

## Step 10: Start Bot with PM2

```bash
# Start the bot with PM2
pm2 start bot_v3.js --name "arbitrage-bot"

# View logs in real-time
pm2 logs arbitrage-bot

# Check status
pm2 status

# Save PM2 configuration to restart on reboot
pm2 save
pm2 startup
```

The `pm2 startup` command will output a command - **copy and run that command** to enable auto-restart on system reboot.

---

## Step 11: Useful PM2 Commands

```bash
# View logs
pm2 logs arbitrage-bot

# View only errors
pm2 logs arbitrage-bot --err

# Stop the bot
pm2 stop arbitrage-bot

# Restart the bot
pm2 restart arbitrage-bot

# View detailed info
pm2 info arbitrage-bot

# Monitor resources
pm2 monit

# Delete from PM2
pm2 delete arbitrage-bot
```

---

## Step 12: Set Up Firewall (Optional but Recommended)

```bash
# Install UFW firewall
apt install -y ufw

# Allow SSH (important - don't lock yourself out!)
ufw allow 22/tcp

# If your bot uses a web server/API (port 3000)
ufw allow 3000/tcp

# Enable firewall
ufw enable

# Check status
ufw status
```

---

## Step 13: Monitor Your Bot

### View Shadow Trades
```bash
cd /opt/arbitrage-bot/shadow-trades
ls -lh
cat latest_trade.json  # View most recent trade
```

### Check System Resources
```bash
# CPU and memory usage
htop

# Disk space
df -h

# Network usage
netstat -tuln
```

---

## Step 14: Update Bot Code

When you make changes locally and want to deploy:

**From your local machine:**
```bash
# Upload only changed files
rsync -avz --exclude 'node_modules' \
  --exclude '.git' \
  --exclude 'shadow-trades' \
  /Users/victor/Documents/Projects/Arbitrage/ \
  root@YOUR_SERVER_IP:/opt/arbitrage-bot/

# Then on the VM, restart the bot
ssh root@YOUR_SERVER_IP "cd /opt/arbitrage-bot && pm2 restart arbitrage-bot"
```

---

## Troubleshooting

### Bot Not Starting
```bash
# Check logs for errors
pm2 logs arbitrage-bot --lines 100

# Try running directly to see errors
node bot_v3.js
```

### Connection Issues
```bash
# Test internet connectivity
ping google.com

# Test if ports are open
netstat -tuln | grep LISTEN
```

### Out of Memory
```bash
# Check memory usage
free -h

# Restart bot
pm2 restart arbitrage-bot
```

### Permission Issues
```bash
# Fix permissions
cd /opt/arbitrage-bot
chmod -R 755 .
```

---

## Security Best Practices

1. **Change root password**
   ```bash
   passwd
   ```

2. **Create a non-root user** (recommended)
   ```bash
   adduser botuser
   usermod -aG sudo botuser
   ```

3. **Set up SSH key authentication** (more secure than passwords)

4. **Keep system updated**
   ```bash
   apt update && apt upgrade -y
   ```

5. **Monitor logs regularly** for suspicious activity

6. **Never commit .env file** to version control

7. **Use shadowMode first** to validate trades before real execution

---

## Next Steps

1. ✅ Connect to VM
2. ✅ Install Node.js and PM2
3. ✅ Upload bot files
4. ✅ Install dependencies
5. ✅ Configure .env with production keys
6. ✅ Test run the bot
7. ✅ Start with PM2
8. 📊 Monitor shadow trades
9. 🚀 When ready, set `shadowMode: false` for live trading

---

## Quick Reference Commands

```bash
# SSH into VM
ssh root@YOUR_SERVER_IP

# Go to bot directory
cd /opt/arbitrage-bot

# View logs
pm2 logs arbitrage-bot

# Restart bot
pm2 restart arbitrage-bot

# Update from local machine
rsync -avz --exclude 'node_modules' /Users/victor/Documents/Projects/Arbitrage/ root@YOUR_SERVER_IP:/opt/arbitrage-bot/ && ssh root@YOUR_SERVER_IP "pm2 restart arbitrage-bot"
```

---

## Support Resources

- **Vultr Documentation**: https://www.vultr.com/docs/
- **PM2 Documentation**: https://pm2.keymetrics.io/docs/
- **Node.js Documentation**: https://nodejs.org/docs/

---

**⚠️ CRITICAL REMINDERS:**
- Update your `.env` file with **production** Alchemy API key and private key
- Start with `shadowMode: true` to validate without spending real funds
- Monitor logs regularly with `pm2 logs`
- Keep your private keys secure and never share them
