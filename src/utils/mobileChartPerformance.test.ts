import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActiveTradesSignature,
  createRafTickBatcher,
  resolveMobileChartDpr,
  shouldLightweightChartSkipRender,
  type MobileChartComparableProps,
} from './mobileChartPerformance';

test('resolveMobileChartDpr caps mobile low-end GPUs at 1.5 and high-end mobile/desktop at 2', () => {
  assert.equal(resolveMobileChartDpr(3, 390, true), 1.5);
  assert.equal(resolveMobileChartDpr(3, 390, false), 2);
  assert.equal(resolveMobileChartDpr(1.25, 390, true), 1.25);
  assert.equal(resolveMobileChartDpr(2, 1440, false), 2);
  assert.equal(resolveMobileChartDpr(3, 1440, true), 2);
  assert.equal(resolveMobileChartDpr(NaN, 390, true), 1);
});

test('shouldLightweightChartSkipRender decouples intra-bucket ticks on mobile while keeping desktop unchanged', () => {
  const candlesA = [{ time: 1000, close: 1.084 }, { time: 1060, close: 1.0842 }];
  const candlesB = [{ time: 1000, close: 1.084 }, { time: 1060, close: 1.0845 }];
  const candlesRollover = [
    { time: 1000, close: 1.084 },
    { time: 1060, close: 1.0845 },
    { time: 1120, close: 1.0846 },
  ];
  const indicators = { showSma: false };
  const drawings: unknown[] = [];

  const base: MobileChartComparableProps = {
    assetSymbol: 'EUR/USD',
    assetPayout: 92,
    candlesRef: candlesA,
    candlesLength: candlesA.length,
    lastCandleTime: 1060,
    currentPrice: 1.0842,
    timeframe: '1m',
    chartType: 'candles',
    activeTradesCount: 0,
    activeTradesSignature: '',
    tradeResultOverlayId: null,
    indicatorsRef: indicators,
    zoomLevel: 1,
    drawingsRef: drawings,
    drawingsLength: 0,
    activeDrawingTool: 'none',
    drawingColor: '#ff8800',
    drawingWidth: 2,
    drawingLineStyle: 'solid',
    selectedDrawingId: null,
    tradeDurationSeconds: 60,
    clockExpiryLabel: null,
    resyncVersion: 0,
  };

  // Intra-bucket tick: mobile skips React re-render (rAF ref stream drives live candle)
  assert.equal(
    shouldLightweightChartSkipRender(
      base,
      { ...base, candlesRef: candlesB, currentPrice: 1.0845 },
      true
    ),
    true
  );

  // Same tick on desktop: does NOT skip (desktop behavior 100% preserved)
  assert.equal(
    shouldLightweightChartSkipRender(
      base,
      { ...base, candlesRef: candlesB, currentPrice: 1.0845 },
      false
    ),
    false
  );

  // Candle rollover / new bucket: mobile MUST re-render immediately
  assert.equal(
    shouldLightweightChartSkipRender(
      base,
      {
        ...base,
        candlesRef: candlesRollover,
        candlesLength: candlesRollover.length,
        lastCandleTime: 1120,
      },
      true
    ),
    false
  );

  // Timeframe / resync / active trade / drawing changes: mobile MUST re-render
  assert.equal(shouldLightweightChartSkipRender(base, { ...base, timeframe: '5m' }, true), false);
  assert.equal(shouldLightweightChartSkipRender(base, { ...base, resyncVersion: 1 }, true), false);
  assert.equal(
    shouldLightweightChartSkipRender(
      base,
      { ...base, activeTradesCount: 1, activeTradesSignature: 'tr-1:1.0842:1200:open' },
      true
    ),
    false
  );
});

test('buildActiveTradesSignature creates deterministic signatures', () => {
  assert.equal(buildActiveTradesSignature([]), '');
  assert.equal(
    buildActiveTradesSignature([
      { id: 't1', entryPrice: 1.1, expiresAt: 2000, status: 'open' },
      { id: 't2', entryPrice: 1.2, expiresAt: 3000, status: 'open' },
    ]),
    't1:1.1:2000:open|t2:1.2:3000:open'
  );
});

test('createRafTickBatcher coalesces burst ticks into a single frame flush with the latest tick', () => {
  const queue: Array<() => void> = [];
  const flushed: number[] = [];
  const batcher = createRafTickBatcher<number>(
    (val) => flushed.push(val),
    (cb) => {
      queue.push(cb);
      return queue.length;
    },
    () => {}
  );

  batcher.push(1.0841);
  batcher.push(1.0842);
  batcher.push(1.0849);

  assert.equal(queue.length, 1);
  assert.equal(batcher.hasPending(), true);
  queue[0]();
  assert.deepEqual(flushed, [1.0849]);
  assert.equal(batcher.hasPending(), false);
});
