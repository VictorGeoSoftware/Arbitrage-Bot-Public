#!/bin/bash

# Script to run arbitrage bot in two separate terminals
# Terminal 1: Run the bot
# Terminal 2: Run the manipulation script

# Get the directory where this script is located
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Starting arbitrage bot setup..."
echo "Opening two terminals..."

# Open first terminal and run bot.js (positioned on the left side)
gnome-terminal --title="Arbitrage Bot" --working-directory="$SCRIPT_DIR" --geometry=80x24+0+0 -- bash -c "echo 'Starting bot_v3.js...'; node bot_v3.js; exec bash"

# Wait a moment before opening second terminal
sleep 1

# Open second terminal and run manipulation script (positioned on the right side)
gnome-terminal --title="Hardhat Manipulation" --working-directory="$SCRIPT_DIR" --geometry=80x24+800+0 -- bash -c "echo 'Starting manipulation script...'; npx hardhat run scripts/manipulate_v3.js --network localhost; exec bash"

echo "Both terminals opened successfully!"
echo "Terminal 1: Running 'node bot_v3.js'"
echo "Terminal 2: Running 'npx hardhat run scripts/manipulate_v3.js --network localhost'"
