import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTradeDuration,
  formatTradeRowDisplay,
  formatTradeStake,
} from './tradeRowFormatter';
import { BinaryTrade } from '../types';

function makeTrade(overrides: Partial<BinaryTrade> = {}): BinaryTrade {
  return {
    id: 'trd_1',
    accountId: 'acc_demo',
    asset: 'EUR/USD',
    direction: 'CALL',
    strikePrice: 1.085,
    investment: 100,
    payoutPercentage: 85,
    potentialPayout: 185,
    startTime: Date.UTC(2026, 11, 20, 14, 30, 0),
    endTime: Date.UTC(2026, 11, 20, 14, 31, 0),
    durationSeconds: 60,
    status: 'won',
    ...overrides,
  };
}

test('formatTradeDuration renders exact second durations and fallback cleanly', () => {
  assert.equal(formatTradeDuration(60), '60s');
  assert.equal(formatTradeDuration(3600), '3600s');
  assert.equal(formatTradeDuration(30), '30s');
  assert.equal(formatTradeDuration(0), '00:00:05');
  assert.equal(formatTradeDuration(undefined), '00:00:05');
});

test('formatTradeStake formats integers concisely and decimals to two places', () => {
  assert.equal(formatTradeStake(50), '$50');
  assert.equal(formatTradeStake(1500), '$1,500');
  assert.equal(formatTradeStake(12.5), '$12.50');
});

test('formatTradeRowDisplay handles WIN, LOSS, TIE, and OPEN trades accurately', () => {
  const winRow = formatTradeRowDisplay(
    makeTrade({ asset: 'R_25', direction: 'CALL', investment: 100, potentialPayout: 189, durationSeconds: 60, status: 'won' })
  );
  assert.equal(winRow.isCall, true);
  assert.equal(winRow.directionLabel, 'CALL');
  assert.equal(winRow.outcomeLabel, 'WIN');
  assert.equal(winRow.outcomeTone, 'win');
  assert.equal(winRow.stakeFormatted, '$100');
  assert.equal(winRow.payoutFormatted, '+$189.00');
  assert.equal(winRow.durationLabel, '60s');

  const lossRow = formatTradeRowDisplay(
    makeTrade({ asset: 'GBP/JPY', direction: 'PUT', investment: 250, durationSeconds: 3600, status: 'lost' })
  );
  assert.equal(lossRow.isCall, false);
  assert.equal(lossRow.directionLabel, 'PUT');
  assert.equal(lossRow.outcomeLabel, 'LOSS');
  assert.equal(lossRow.outcomeTone, 'loss');
  assert.equal(lossRow.payoutFormatted, '$0.00');
  assert.equal(lossRow.durationLabel, '3600s');

  const tieRow = formatTradeRowDisplay(
    makeTrade({ asset: 'XAU/USD', investment: 75, status: 'tie' })
  );
  assert.equal(tieRow.outcomeLabel, 'TIE');
  assert.equal(tieRow.outcomeTone, 'tie');
  assert.equal(tieRow.payoutFormatted, '$75.00');

  const openRow = formatTradeRowDisplay(
    makeTrade({ asset: 'BTC/USDT', status: 'active' })
  );
  assert.equal(openRow.outcomeLabel, 'OPEN');
  assert.equal(openRow.outcomeTone, 'open');
  assert.equal(openRow.payoutFormatted, 'Running');
});

test('formatTradeRowDisplay normalizes win/draw/pending/UP/DOWN aliases and prefers server creditedAmount', () => {
  const winAlias = formatTradeRowDisplay(
    makeTrade({
      direction: 'UP' as any,
      investment: 500,
      potentialPayout: 900,
      creditedAmount: 960,
      status: 'win',
    })
  );
  assert.equal(winAlias.isCall, true);
  assert.equal(winAlias.directionLabel, 'CALL');
  assert.equal(winAlias.outcomeLabel, 'WIN');
  assert.equal(winAlias.outcomeTone, 'win');
  assert.equal(winAlias.payoutFormatted, '+$960.00');

  const drawAlias = formatTradeRowDisplay(
    makeTrade({ direction: 'DOWN' as any, investment: 120, status: 'draw' })
  );
  assert.equal(drawAlias.isCall, false);
  assert.equal(drawAlias.directionLabel, 'PUT');
  assert.equal(drawAlias.outcomeLabel, 'TIE');
  assert.equal(drawAlias.outcomeTone, 'tie');
  assert.equal(drawAlias.payoutFormatted, '$120.00');

  const pendingAlias = formatTradeRowDisplay(makeTrade({ status: 'pending' }));
  assert.equal(pendingAlias.outcomeLabel, 'OPEN');
  assert.equal(pendingAlias.outcomeTone, 'open');
});

