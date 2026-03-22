#!/bin/bash

# Vultr Deployment Script for Triangular Arbitrage Bot ONLY
# Usage: ./deploy-triangular.sh
# This script deploys and runs ONLY the triangular bot, stopping the main bot

set -e  # Exit on error

# Configuration
VM_IP="${VM_IP:-YOUR_SERVER_IP}"
VM_USER="root"
REMOTE_DIR="/opt/arbitrage-bot"
LOCAL_DIR="$(cd "$(dirname "$0")" && pwd)"

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

echo -e "${CYAN}╔════════════════════════════════════════╗${NC}"
echo -e "${CYAN}║  Triangular Arbitrage Bot Deployment   ║${NC}"
echo -e "${CYAN}╚════════════════════════════════════════╝${NC}"
echo ""

# Function to print status
print_status() {
    echo -e "${GREEN}✓${NC} $1"
}

print_warning() {
    echo -e "${YELLOW}⚠${NC} $1"
}

print_error() {
    echo -e "${RED}✗${NC} $1"
}

if [ "$VM_IP" = "YOUR_SERVER_IP" ]; then
    print_error "Please set VM_IP before running this script (env var or edit the script)."
    echo "Example: VM_IP=203.0.113.10 ./deploy-triangular.sh"
    exit 1
fi

# Check if SSH connection works
echo "Testing SSH connection to $VM_IP..."
if ssh -o ConnectTimeout=10 $VM_USER@$VM_IP echo "connected" 2>/dev/null; then
    print_status "SSH connection successful"
else
    print_error "Cannot connect to VM. Please check:"
    echo "  1. VM is running"
    echo "  2. IP address is correct: $VM_IP"
    echo "  3. You can SSH manually: ssh $VM_USER@$VM_IP"
    exit 1
fi

# Compile contracts locally before deployment
echo ""
echo "Compiling contracts locally..."
cd "$LOCAL_DIR"
if npx hardhat compile 2>&1 | grep -q "Compiled"; then
    print_status "Contracts compiled successfully"
elif [ -d "$LOCAL_DIR/artifacts" ]; then
    print_warning "Compilation had warnings but artifacts exist"
else
    print_error "Compilation failed and no artifacts found"
    exit 1
fi

# Sync files to VM
echo ""
echo "Uploading files to VM..."
rsync -avz --progress \
    --exclude 'node_modules' \
    --exclude '.git' \
    --exclude 'fork-drill-traces' \
    --exclude 'shadow-trades' \
    --exclude 'cache' \
    --exclude '.idea' \
    "$LOCAL_DIR/" "$VM_USER@$VM_IP:$REMOTE_DIR/" 2>&1 | grep -E "(sent|total size|speedup)"

if [ $? -eq 0 ]; then
    print_status "Files uploaded successfully"
else
    print_error "File upload failed"
    exit 1
fi

# Install dependencies and manage bots on VM
echo ""
echo "Installing dependencies and starting triangular bot..."
ssh $VM_USER@$VM_IP << 'EOF'
    cd /opt/arbitrage-bot
    
    # Install dependencies
    echo "Installing npm packages..."
    npm install 2>&1 | tail -5
    
    echo ""
    echo "=== Managing Bot Processes ==="
    
    # Stop the main bot if running
    if pm2 list | grep -q "arbitrage-bot"; then
        echo "Stopping main arbitrage bot..."
        pm2 stop arbitrage-bot
        echo "✓ Main bot stopped"
    fi
    
    # Start or restart triangular bot
    if pm2 list | grep -q "arbitrage-triangular"; then
        echo "Restarting triangular bot..."
        pm2 restart arbitrage-triangular
    else
        echo "Starting triangular bot..."
        pm2 start bot_triangular.js --name arbitrage-triangular
    fi
    
    # Save PM2 configuration
    pm2 save
    
    echo ""
    echo "Waiting 3 seconds for bot to start..."
    sleep 3
    
    # Show PM2 status
    echo ""
    echo "PM2 Status:"
    pm2 list
    
    echo ""
    echo "=== Deployment Complete ==="
    echo ""
    echo "Triangular bot is now running EXCLUSIVELY"
    echo "Main bot has been STOPPED"
    echo ""
    echo "View logs: pm2 logs arbitrage-triangular"
EOF

if [ $? -eq 0 ]; then
    print_status "Deployment completed successfully!"
    echo ""
    echo -e "${CYAN}═══════════════════════════════════════${NC}"
    echo "Triangular Bot Commands:"
    echo "  SSH to VM: ssh $VM_USER@$VM_IP"
    echo "  View logs: pm2 logs arbitrage-triangular"
    echo "  Check status: pm2 status"
    echo ""
    echo "To restart main bot later:"
    echo "  pm2 start arbitrage-bot"
    echo -e "${CYAN}═══════════════════════════════════════${NC}"
else
    print_error "Deployment failed"
    exit 1
fi
