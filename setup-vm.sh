#!/bin/bash

# VM Setup Script for Ubuntu 22.04
# Run this script ONCE on your Vultr VM after initial setup
# Usage: bash setup-vm.sh

set -e  # Exit on error

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${GREEN}╔════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║  Vultr VM Initial Setup               ║${NC}"
echo -e "${GREEN}║  Ubuntu 22.04 x64                      ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════╝${NC}"
echo ""

print_status() {
    echo -e "${GREEN}✓${NC} $1"
}

print_section() {
    echo ""
    echo -e "${YELLOW}▶${NC} $1"
    echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
}

# Update system
print_section "Updating system packages"
apt update && apt upgrade -y
print_status "System updated"

# Install essential tools
print_section "Installing essential tools"
apt install -y curl wget git build-essential htop nano vim ufw
print_status "Essential tools installed"

# Install Node.js 20.x LTS
print_section "Installing Node.js 20.x LTS"
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs
NODE_VERSION=$(node --version)
NPM_VERSION=$(npm --version)
print_status "Node.js $NODE_VERSION installed"
print_status "npm $NPM_VERSION installed"

# Install PM2
print_section "Installing PM2 Process Manager"
npm install -g pm2
PM2_VERSION=$(pm2 --version)
print_status "PM2 $PM2_VERSION installed"

# Create bot directory
print_section "Creating bot directory"
mkdir -p /opt/arbitrage-bot
cd /opt/arbitrage-bot
print_status "Directory created: /opt/arbitrage-bot"

# Create shadow-trades directory
mkdir -p /opt/arbitrage-bot/shadow-trades
print_status "Shadow trades directory created"

# Configure firewall
print_section "Configuring firewall (UFW)"
ufw --force enable
ufw allow 22/tcp   # SSH
ufw allow 3000/tcp # Bot web interface (if needed)
print_status "Firewall configured"
print_status "  - SSH (22) allowed"
print_status "  - Port 3000 allowed"

# Set up PM2 startup
print_section "Configuring PM2 startup"
pm2 startup systemd -u root --hp /root
print_status "PM2 will auto-start on reboot"

# System optimizations for trading bot
print_section "Applying system optimizations"

# Increase file descriptors limit
echo "* soft nofile 65535" >> /etc/security/limits.conf
echo "* hard nofile 65535" >> /etc/security/limits.conf
print_status "File descriptor limit increased"

# Configure swap (if not exists)
if [ ! -f /swapfile ]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    echo '/swapfile none swap sw 0 0' | tee -a /etc/fstab
    print_status "2GB swap file created"
else
    print_status "Swap file already exists"
fi

# Set timezone (optional)
print_section "Setting timezone"
timedatectl set-timezone America/New_York
print_status "Timezone set to America/New_York"

# Display system info
print_section "System Information"
echo "OS: $(lsb_release -d | cut -f2)"
echo "Kernel: $(uname -r)"
echo "CPU: $(nproc) cores"
echo "RAM: $(free -h | awk '/^Mem:/ {print $2}')"
echo "Disk: $(df -h / | awk 'NR==2 {print $2}')"
echo "Node.js: $NODE_VERSION"
echo "npm: $NPM_VERSION"
echo "PM2: $PM2_VERSION"

# Final instructions
echo ""
echo -e "${GREEN}╔════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║  Setup Complete!                       ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════╝${NC}"
echo ""
echo "Next steps:"
echo "  1. Upload your bot files to /opt/arbitrage-bot"
echo "  2. Create/edit .env file with your credentials"
echo "  3. Run: npm install"
echo "  4. Start bot: pm2 start bot_v3.js --name arbitrage-bot"
echo "  5. Save PM2 config: pm2 save"
echo ""
echo "Useful commands:"
echo "  pm2 logs arbitrage-bot  - View logs"
echo "  pm2 status             - Check status"
echo "  pm2 monit              - Monitor resources"
echo ""

print_status "VM is ready for deployment!"
