#!/bin/bash

# Quick Fork Drill Runner
# Usage: ./run-drill.sh

echo "════════════════════════════════════════════════════════════════"
echo "  🔧 MAINNET FORK DRILL - Quick Start"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "This script will run a complete mainnet fork drill to test your"
echo "arbitrage bot in a safe environment before production deployment."
echo ""
echo "What this does:"
echo "  1. Starts Hardhat fork of Arbitrum mainnet"
echo "  2. Manipulates prices to create opportunities"
echo "  3. Runs bot with real trade execution (on fork only)"
echo "  4. Captures traces for analysis"
echo "  5. Cleans up and restores settings"
echo ""
echo "⚠️  NOTE: This will temporarily set isLocal=false but will"
echo "    restore it afterwards. All trades happen on the fork only!"
echo ""
read -p "Press Enter to continue or Ctrl+C to cancel..."
echo ""

node scripts/fork-drill.js

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "  ✅ Drill Complete!"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "Next steps:"
echo "  1. Review the output above"
echo "  2. Check traces in ./fork-drill-traces/"
echo "  3. Read FORK_DRILL_GUIDE.md for detailed analysis"
echo ""
