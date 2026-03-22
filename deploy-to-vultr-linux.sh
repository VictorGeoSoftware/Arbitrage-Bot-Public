#!/bin/bash

# Vultr Deployment Script for Arbitrage Bot
# Usage: ./deploy-to-vultr-linux.sh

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
NC='\033[0m' # No Color

echo -e "${GREEN}╔════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║  Vultr Arbitrage Bot Deployment       ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════╝${NC}"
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
    echo "Example: VM_IP=203.0.113.10 ./deploy-to-vultr-linux.sh"
    exit 1
fi

# Check if SSH connection works
echo "Testing SSH connection to $VM_IP..."
echo "You may be prompted for your password..."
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

# Verify critical artifacts exist (check node_modules since we load from there)
if [ ! -f "$LOCAL_DIR/node_modules/@uniswap/v3-core/artifacts/contracts/interfaces/IUniswapV3Pool.sol/IUniswapV3Pool.json" ]; then
    print_error "Required Uniswap V3 Pool artifact is missing from node_modules"
    echo "Run 'npm install' to install dependencies with artifacts"
    exit 1
fi
print_status "Required artifacts verified in node_modules"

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

# Install dependencies and restart bot on VM
echo ""
echo "Installing dependencies on VM..."
ssh $VM_USER@$VM_IP << 'EOF'
    cd /opt/arbitrage-bot
    
    # Install dependencies
    echo "Installing npm packages..."
    npm install 2>&1 | tail -5
    
    # Verify artifacts are in node_modules
    echo ""
    echo "Verifying artifacts in node_modules..."
    if [ -f "/opt/arbitrage-bot/node_modules/@uniswap/v3-core/artifacts/contracts/interfaces/IUniswapV3Pool.sol/IUniswapV3Pool.json" ]; then
        echo "✓ Required artifacts present in node_modules"
    else
        echo "✗ ERROR: Required artifacts missing from node_modules!"
        echo "This should have been installed via npm install"
        exit 1
    fi
    
    # Check if bot is already running with PM2
    if pm2 list | grep -q "arbitrage-bot"; then
        echo "Restarting bot with PM2..."
        pm2 restart arbitrage-bot
        echo "Waiting 3 seconds for bot to start..."
        sleep 3
        
        # Check if bot started successfully
        if pm2 list | grep -q "online"; then
            echo "✓ Bot restarted successfully"
        else
            echo "⚠ Bot may have errors, check logs with: pm2 logs arbitrage-bot"
        fi
    else
        echo "Bot not running. Start it with: pm2 start bot_v3.js --name arbitrage-bot"
    fi
    
    echo ""
    echo "Deployment complete!"
    echo ""
    echo "View logs with: pm2 logs arbitrage-bot"
EOF

if [ $? -eq 0 ]; then
    print_status "Deployment completed successfully!"
    echo ""
    echo "═══════════════════════════════════════"
    echo "Next steps:"
    echo "  1. SSH to VM: ssh $VM_USER@$VM_IP"
    echo "  2. View logs: pm2 logs arbitrage-bot"
    echo "  3. Check status: pm2 status"
    echo "═══════════════════════════════════════"
else
    print_error "Deployment failed"
    exit 1
fi
