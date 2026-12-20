import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterBftSignals,
  formatSignalIndicatorLine,
  pulseSignalConfidence,
  resolveSignalAsset,
  type BFTSignalItem,
} from './signalsHelpers';
import { DEFAULT_ASSETS } from './storage';

const SAMPLE_SIGNALS: BFTSignalItem[] = [
  {
    id: 'S1',
    symbol: 'EUR/USD (OTC)',
    direction: 'CALL',
    timeframe: '1m',
    durationSeconds: 60,
    confidence: 93.4,
    strength: 'Ultra',
    volatilityIndex: 'Low',
    indicator: 'RSI Oversold (27.2) + MACD Golden Crossover',
    aiRationale: 'Momentum convergence.',
    createdAgo: 'Just now',
  },
  {
    id: 'S2',
    symbol: 'AUD/CAD (OTC)',
    direction: 'PUT',
    timeframe: '1m',
    durationSeconds: 60,
    confidence: 89.8,
    strength: 'High',
    volatilityIndex: 'Medium',
    indicator: 'Bollinger Upper Band Rejection + Bearish Exhaustion Wick',
    aiRationale: 'Resistance ceiling.',
    createdAgo: '1m ago',
  },
];

test('filterBftSignals filters CALL, PUT, and ALL accurately', () => {
  assert.equal(filterBftSignals(SAMPLE_SIGNALS, 'ALL').length, 2);
  const calls = filterBftSignals(SAMPLE_SIGNALS, 'CALL');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 'S1');
  const puts = filterBftSignals(SAMPLE_SIGNALS, 'PUT');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].id, 'S2');
});

test('formatSignalIndicatorLine produces clean single-line bullet separators', () => {
  assert.equal(
    formatSignalIndicatorLine('RSI Oversold (27.2) + MACD Golden Crossover'),
    'RSI Oversold (27.2) • MACD Golden Crossover'
  );
});

test('pulseSignalConfidence keeps confidence strictly within [86, 96]', () => {
  const maxed = pulseSignalConfidence(SAMPLE_SIGNALS, () => 1);
  const minned = pulseSignalConfidence(SAMPLE_SIGNALS, () => 0);
  for (const s of [...maxed, ...minned]) {
    assert.ok(s.confidence >= 86 && s.confidence <= 96);
  }
});

test('resolveSignalAsset matches normalized OTC symbol and falls back safely', () => {
  const eur = resolveSignalAsset('EUR/USD (OTC)', DEFAULT_ASSETS);
  assert.equal(eur.symbol, 'EUR/USD');
  const gbpjpy = resolveSignalAsset('GBP/JPY (OTC)', DEFAULT_ASSETS);
  assert.equal(gbpjpy.symbol, 'GBP/JPY');
  const fallback = resolveSignalAsset('UNKNOWN_PAIR', DEFAULT_ASSETS);
  assert.equal(fallback.symbol, DEFAULT_ASSETS[0].symbol);
});
