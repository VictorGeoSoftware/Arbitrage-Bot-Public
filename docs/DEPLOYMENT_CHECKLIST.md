# 📋 Deployment Checklist for Vultr

## Pre-Deployment Checklist

### Local Machine Preparation
- [ ] Bot is tested and working locally
- [ ] All helper files are present in the project
- [ ] `config.json` is configured correctly
- [ ] `.env` file is ready (but use production keys on VM)
- [ ] All dependencies are in `package.json`
- [ ] Scripts are executable (`chmod +x *.sh`)

### Vultr VM Information
- [x] VM Created: **arb-bot**
- [x] IP Address: **YOUR_SERVER_IP**
- [x] OS: **Ubuntu 22.04 x64**
- [x] Location: **New Jersey**
- [x] Resources: **2 vCPUs, 2048 MB RAM, 80 GB Storage**
- [ ] Root password saved securely
- [ ] SSH connection tested

---

## Initial VM Setup (One-Time)

### Step 1: Connect to VM
```bash
ssh root@YOUR_SERVER_IP
```
- [ ] Successfully connected

### Step 2: Run Setup Script
```bash
# Upload setup-vm.sh to VM
scp setup-vm.sh root@YOUR_SERVER_IP:/root/

# SSH and run it
ssh root@YOUR_SERVER_IP
bash setup-vm.sh
```
- [ ] Node.js installed (v20.x)
- [ ] npm installed
- [ ] PM2 installed globally
- [ ] Directory created: `/opt/arbitrage-bot`
- [ ] Firewall configured (UFW)
- [ ] PM2 startup configured

---

## Bot Deployment

### Step 3: Upload Bot Files

**Option A: Automated (Recommended)**
```bash
./deploy-to-vultr.sh
```
- [ ] All files uploaded successfully

**Option B: Manual**
```bash
scp -r * root@YOUR_SERVER_IP:/opt/arbitrage-bot/
```
- [ ] All files uploaded successfully

### Step 4: Configure Production Environment

SSH to VM and edit `.env`:
```bash
ssh root@YOUR_SERVER_IP
cd /opt/arbitrage-bot
nano .env
```

Update:
- [ ] Production Alchemy API key added
- [ ] Production wallet private key added (NOT the test key!)
- [ ] File saved and secured (`chmod 600 .env`)

### Step 5: Review Configuration

```bash
cat config.json
```

Verify:
- [ ] `isLocal: false`
- [ ] `shadowMode: true` (recommended for initial testing)
- [ ] `ARBITRAGE_ADDRESS` matches your deployed contract
- [ ] Gas settings appropriate for Arbitrum

### Step 6: Install Dependencies
```bash
cd /opt/arbitrage-bot
npm install --production
```
- [ ] All dependencies installed without errors

### Step 7: Test Run
```bash
node bot_v3.js
```

Verify:
- [ ] Bot starts without errors
- [ ] Connects to Arbitrum network
- [ ] Discovers V3 pools
- [ ] Event listeners set up
- [ ] No critical errors in output
- [ ] Press Ctrl+C to stop

---

## PM2 Process Management

### Step 8: Start with PM2
```bash
pm2 start bot_v3.js --name arbitrage-bot
# OR use the config file
pm2 start pm2.config.js
```
- [ ] Bot started successfully
- [ ] Shows as "online" in `pm2 list`

### Step 9: Configure Auto-Restart
```bash
pm2 save
pm2 startup
# Run the command it outputs
```
- [ ] PM2 configuration saved
- [ ] Auto-restart on reboot enabled

### Step 10: Monitor
```bash
pm2 logs arbitrage-bot
```
- [ ] Logs are displaying correctly
- [ ] No immediate errors
- [ ] Bot is monitoring for opportunities

---

## Post-Deployment Verification

### Monitoring
- [ ] Check logs: `pm2 logs arbitrage-bot`
- [ ] Check status: `pm2 status`
- [ ] Monitor resources: `pm2 monit`
- [ ] Check shadow trades: `ls -lh /opt/arbitrage-bot/shadow-trades/`

### System Health
```bash
# Check disk space
df -h

# Check memory
free -h

# Check CPU/processes
htop
```
- [ ] Sufficient disk space available
- [ ] Memory usage reasonable (<80%)
- [ ] CPU usage appropriate

### Network
```bash
# Check if bot is listening (if it has a web interface)
netstat -tuln | grep 3000
```
- [ ] Network connections are normal

---

## Security Hardening (Recommended)

### Change Root Password
```bash
passwd
```
- [ ] Strong password set

### Create Non-Root User (Optional)
```bash
adduser botuser
usermod -aG sudo botuser
# Move bot to botuser's home
chown -R botuser:botuser /opt/arbitrage-bot
# Run PM2 as botuser
su - botuser
pm2 start /opt/arbitrage-bot/bot_v3.js --name arbitrage-bot
```
- [ ] Non-root user created
- [ ] Bot running as non-root user

### Firewall Rules
```bash
ufw status
```
- [ ] Firewall enabled
- [ ] Only necessary ports open (22, 3000 if needed)

### SSH Key Authentication
- [ ] SSH key pair generated
- [ ] Public key added to `~/.ssh/authorized_keys`
- [ ] Password authentication disabled (optional)

---

## Operational Procedures

### Daily Checks
- [ ] Review logs for errors: `pm2 logs arbitrage-bot --lines 50`
- [ ] Check bot status: `pm2 status`
- [ ] Review shadow trades: `ls -lh /opt/arbitrage-bot/shadow-trades/`
- [ ] Monitor system resources: `htop`

### Weekly Maintenance
- [ ] Update system packages: `apt update && apt upgrade -y`
- [ ] Review shadow trade success rate
- [ ] Check disk space usage
- [ ] Rotate logs if needed: `pm2 flush`

### Updating Code
```bash
# From local machine
./deploy-to-vultr.sh
```
- [ ] Changes tested locally first
- [ ] Deployment successful
- [ ] Bot restarted and running
- [ ] Logs checked for errors

---

## Emergency Procedures

### Bot Not Responding
```bash
pm2 restart arbitrage-bot
```
- [ ] Bot restarted

### Bot Crashing Repeatedly
```bash
pm2 logs arbitrage-bot --err
# Review errors and fix issues
```
- [ ] Error identified
- [ ] Issue resolved
- [ ] Bot stable

### Out of Memory
```bash
pm2 restart arbitrage-bot
free -h
```
- [ ] Bot restarted
- [ ] Consider upgrading VM if persistent

### Server Reboot Needed
```bash
reboot
# Wait 2-3 minutes, then check
ssh root@YOUR_SERVER_IP
pm2 list
```
- [ ] Server rebooted
- [ ] PM2 auto-started bot

---

## Production Readiness

Before switching to `shadowMode: false`:

### Testing Phase Complete
- [ ] Bot ran in shadow mode for 24+ hours
- [ ] No critical errors observed
- [ ] Shadow trades show positive profitability
- [ ] Gas estimation is accurate
- [ ] Flash loan validations working

### Wallet Preparation
- [ ] Wallet has sufficient ETH for gas (0.05+ ETH recommended)
- [ ] Private key is secure and backed up
- [ ] Flash loan contract deployed and verified

### Configuration Verified
- [ ] All DEX addresses correct
- [ ] Token addresses correct
- [ ] Fee tiers appropriate
- [ ] Gas limits reasonable
- [ ] Slippage settings configured

### Monitoring Ready
- [ ] Alert system configured (if any)
- [ ] Log monitoring in place
- [ ] Ready to watch logs actively

---

## Go-Live Procedure

### Switch to Production Mode
```bash
ssh root@YOUR_SERVER_IP
cd /opt/arbitrage-bot
nano config.json
```

Change:
```json
"shadowMode": false
```

- [ ] Configuration updated
- [ ] Bot restarted: `pm2 restart arbitrage-bot`
- [ ] Logs actively monitored
- [ ] First trade executed successfully
- [ ] Profits being realized

---

## Useful Commands Reference

```bash
# SSH to VM
ssh root@YOUR_SERVER_IP

# Bot directory
cd /opt/arbitrage-bot

# View logs
pm2 logs arbitrage-bot
pm2 logs arbitrage-bot --lines 100
pm2 logs arbitrage-bot --err

# Control bot
pm2 start arbitrage-bot
pm2 stop arbitrage-bot
pm2 restart arbitrage-bot
pm2 delete arbitrage-bot

# Monitor
pm2 status
pm2 monit
pm2 info arbitrage-bot

# System
htop
df -h
free -h
ufw status

# Update deployment
./deploy-to-vultr.sh  # From local machine
```

---

## Support Contacts

- **Vultr Support**: https://my.vultr.com/support/
- **Bot Documentation**: See `VULTR_DEPLOYMENT_GUIDE.md`
- **Quick Reference**: See `QUICK_START.md`

---

## Notes

_Use this section to track specific observations or issues:_

```
Date: _______________
Issue/Note: _________________________________________
Resolution: _________________________________________
```

---

**Last Updated**: 2025-10-06
**Deployment Status**: ⚠️ NOT YET DEPLOYED

_Update this checklist as you complete each step!_
