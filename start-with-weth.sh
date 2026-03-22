#!/bin/bash

echo "🚀 Starting Hardhat node with WETH funding..."

# Start Hardhat node in background
echo "📡 Starting Hardhat node..."
npx hardhat node &
NODE_PID=$!

# Wait for node to be ready
echo "⏳ Waiting for node to initialize..."
sleep 5

# Fund accounts with WETH
echo "💰 Funding accounts with WETH..."
npx hardhat run scripts/fund-accounts.js --network localhost

echo "✅ Setup complete!"
echo "🎯 Your accounts are now loaded with 5,000 WETH + 5,000 ETH each"
echo "🔧 You can now run your arbitrage bot with sufficient WETH balance"
echo ""
echo "To stop the node, run: kill $NODE_PID"
echo "Node PID: $NODE_PID"

# Keep the script running so the node stays active
wait $NODE_PID
