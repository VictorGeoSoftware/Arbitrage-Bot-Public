/**
 * DEX Adapters Module
 * 
 * Provides a unified interface for interacting with different DEX types.
 * Supports: Uniswap V3 (and forks), Uniswap V2 (and forks), Algebra (Camelot), Trader Joe LB, Solidly/ve(3,3)
 */

const BaseDexAdapter = require('./BaseDexAdapter')
const UniswapV3Adapter = require('./UniswapV3Adapter')
const UniswapV2Adapter = require('./UniswapV2Adapter')
const AlgebraAdapter = require('./AlgebraAdapter')
const TraderJoeLBAdapter = require('./TraderJoeLBAdapter')
const SolidlyAdapter = require('./SolidlyAdapter')
const {
  createAdapter,
  createAdaptersFromRegistry,
  detectAdapterType,
  getSupportedTypes,
  isTypeSupported,
  ADAPTER_MAP
} = require('./AdapterFactory')

module.exports = {
  // Base class
  BaseDexAdapter,
  
  // Adapter implementations
  UniswapV3Adapter,
  UniswapV2Adapter,
  AlgebraAdapter,
  TraderJoeLBAdapter,
  SolidlyAdapter,
  
  // Factory functions
  createAdapter,
  createAdaptersFromRegistry,
  detectAdapterType,
  getSupportedTypes,
  isTypeSupported,
  ADAPTER_MAP
}
