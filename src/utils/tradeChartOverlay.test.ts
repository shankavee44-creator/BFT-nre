import test from 'node:test';
import assert from 'node:assert/strict';
import type { AssetInfo } from '../types/index.ts';
import {
  computeTradeBadgePosition,
  resolveTradeExecutionPrice,
  computeActiveTradeVisualState,
  computeActiveTradeEntryLineGeometry,
  resolveTradeAxisBadgeY,
  resolveTradeLogicalIndex,
  projectTradeAnchorPoint,
  computeMultiTradeCardLayout,
} from './tradeChartOverlay.ts';

const EUR_USD: AssetInfo = {
  symbol: 'EUR/USD',
  name: 'Euro / US Dollar',
  category: 'Forex',
  payout: 92,
  basePrice: 1.08425,
  volatility: 0.00018,
  pipDecimals: 5,
  isOtc: false,
};

test('resolveTradeExecutionPrice uses liveFeedPrice over stale React state on mobile', () => {
  const price = resolveTradeExecutionPrice({
    asset: EUR_USD,
    isSelectedAsset: true,
    liveFeedPrice: 1.0861234,
    targetRefPrice: 1.0859,
    marketStatePrice: 1.0858,
    latestCandleClose: 1.0855,
    reactCurrentPrice: 1.08425, // stale closure price from initial mount
  });
  assert.equal(price, 1.08612);
});

test('resolveTradeExecutionPrice falls back to targetRefPrice when liveFeedPrice is unavailable', () => {
  const price = resolveTradeExecutionPrice({
    asset: EUR_USD,
    isSelectedAsset: true,
    liveFeedPrice: null,
    targetRefPrice: 1.08745,
    marketStatePrice: 1.0861,
    reactCurrentPrice: 1.08425,
  });
  assert.equal(price, 1.08745);
});

test('resolveTradeExecutionPrice ignores invalid cross-asset outlier prices', () => {
  const price = resolveTradeExecutionPrice({
    asset: EUR_USD,
    isSelectedAsset: true,
    liveFeedPrice: 2735.5, // wrong asset (XAU/USD)
    targetRefPrice: 1.08515,
    reactCurrentPrice: 1.08425,
  });
  assert.equal(price, 1.08515);
});

test('computeTradeBadgePosition centers vertically on exact entryY and keeps badge clear of mobile live price tag', () => {
  const pos = computeTradeBadgePosition({
    entryX: 165,
    entryY: 142,
    containerWidth: 390,
    containerHeight: 340,
    isMobile: true,
  });

  // Vertically anchored directly at exact entryY (paired with translateY(-50%))
  assert.equal(pos.top, 142);
  assert.equal(pos.entryDotY, 142);
  // Placed cleanly to the left of the candle because 165 + 10 + 156 > 390 - 126
  assert.equal(pos.placedLeftOfCandle, true);
  assert.ok(pos.left >= 8, `Expected left >= 8, got ${pos.left}`);
  assert.ok(pos.left + 156 <= 390 - 126, 'Badge should not overlap the live price tag or right price axis');
});

test('computeTradeBadgePosition preserves desktop right-of-candle placement when space allows', () => {
  const pos = computeTradeBadgePosition({
    entryX: 620,
    entryY: 250,
    containerWidth: 1080,
    containerHeight: 560,
    isMobile: false,
  });

  assert.equal(pos.top, 250);
  assert.equal(pos.left, 635);
  assert.equal(pos.placedLeftOfCandle, false);
  assert.equal(pos.entryDotX, 620);
  assert.equal(pos.entryDotY, 250);
});

test('computeActiveTradeVisualState formats CALL winning, losing, PUT winning, tie, and smooth progress ratio', () => {
  const callWin = computeActiveTradeVisualState({
    direction: 'CALL',
    investment: 50,
    payoutPercentage: 93,
    strikePrice: 259.98,
    currentPrice: 260.45,
    pipDecimals: 2,
    remainingMs: 30000,
    totalDurationMs: 60000,
  });
  assert.equal(callWin.status, 'winning');
  assert.equal(callWin.formattedStake, '$50');
  assert.equal(callWin.formattedPnl, '+$46.50');
  assert.equal(callWin.formattedAxisTag, 'CALL $50');
  assert.equal(callWin.formattedStrikePrice, '259.98');
  assert.equal(callWin.progressRatio, 0.5);

  const callLoss = computeActiveTradeVisualState({
    direction: 'CALL',
    investment: 50,
    payoutPercentage: 93,
    strikePrice: 259.98,
    currentPrice: 259.1,
    pipDecimals: 2,
    remainingMs: 12000,
    totalDurationMs: 60000,
  });
  assert.equal(callLoss.status, 'losing');
  assert.equal(callLoss.formattedPnl, '-$50.00');
  assert.equal(callLoss.progressRatio, 0.2);

  const putWin = computeActiveTradeVisualState({
    direction: 'PUT',
    investment: 100,
    payoutPercentage: 94,
    strikePrice: 1.08425,
    currentPrice: 1.0839,
    pipDecimals: 5,
    remainingMs: 0,
    totalDurationMs: 30000,
  });
  assert.equal(putWin.status, 'winning');
  assert.equal(putWin.formattedAxisTag, 'PUT $100');
  assert.equal(putWin.formattedPnl, '+$94.00');
  assert.equal(putWin.progressRatio, 0);

  const tie = computeActiveTradeVisualState({
    direction: 'CALL',
    investment: 50,
    payoutPercentage: 92,
    strikePrice: 259.98,
    currentPrice: 259.98,
    pipDecimals: 2,
    remainingMs: 45000,
    totalDurationMs: 60000,
  });
  assert.equal(tie.status, 'tie');
  assert.equal(tie.formattedPnl, '$0.00');
});

test('computeActiveTradeEntryLineGeometry spans from entryX to right axis and clamps cleanly when panned off-screen', () => {
  const inView = computeActiveTradeEntryLineGeometry({
    entryX: 420,
    entryY: 220,
    plotRightEdge: 960,
    paneHeight: 500,
  });
  assert.equal(inView.isVerticallyVisible, true);
  assert.equal(inView.isEntryDotVisible, true);
  assert.equal(inView.lineStartX, 420);
  assert.equal(inView.lineWidth, 540);
  assert.equal(inView.leftHairlineWidth, 420);

  const pannedLeft = computeActiveTradeEntryLineGeometry({
    entryX: -85,
    entryY: 220,
    plotRightEdge: 960,
    paneHeight: 500,
  });
  assert.equal(pannedLeft.isVerticallyVisible, true);
  assert.equal(pannedLeft.isEntryDotVisible, false);
  assert.equal(pannedLeft.lineStartX, 0);
  assert.equal(pannedLeft.lineWidth, 960);

  const outsidePane = computeActiveTradeEntryLineGeometry({
    entryX: 420,
    entryY: 540,
    plotRightEdge: 960,
    paneHeight: 500,
  });
  assert.equal(outsidePane.isVerticallyVisible, false);
  assert.equal(outsidePane.isEntryDotVisible, false);
});

test('resolveTradeAxisBadgeY keeps exact Y when clear and separates cleanly from live price pill', () => {
  // Far from live price -> unchanged
  assert.equal(
    resolveTradeAxisBadgeY({ entryY: 220, livePriceY: 160, paneHeight: 500 }),
    220
  );

  // Just below live price (within 22px) -> nudges cleanly below livePriceY + 22
  assert.equal(
    resolveTradeAxisBadgeY({ entryY: 116, livePriceY: 106, paneHeight: 500 }),
    128
  );

  // Just above live price -> nudges cleanly above livePriceY - 22
  assert.equal(
    resolveTradeAxisBadgeY({ entryY: 100, livePriceY: 106, paneHeight: 500 }),
    84
  );

  // Near top edge where going above would clip -> flips cleanly below live price
  assert.equal(
    resolveTradeAxisBadgeY({ entryY: 16, livePriceY: 20, paneHeight: 500 }),
    42
  );

  // Multiple active trades avoid each other as well as live price
  const secondY = resolveTradeAxisBadgeY({
    entryY: 120,
    livePriceY: 106,
    paneHeight: 500,
    occupiedYs: [128],
  });
  assert.ok(Math.abs(secondY - 106) >= 22);
  assert.ok(Math.abs(secondY - 128) >= 22);
});

test('resolveTradeLogicalIndex & projectTradeAnchorPoint lock accurately across pan, zoom, and timeframes', () => {
  // 1m bars from 1000*60 to 1009*60 (10 bars)
  const bars1m = Array.from({ length: 10 }, (_, i) => (1000 + i) * 60);
  // Trade opened 37 seconds into the 8th candle (index 7)
  const tradeStartMs = (1007 * 60 + 37) * 1000;

  assert.equal(resolveTradeLogicalIndex(tradeStartMs, bars1m, 60), 7);

  // Pan test: logicalToX shifts by -140px -> entryX shifts by exact -140px
  const baseProj = projectTradeAnchorPoint({
    startTimeMs: tradeStartMs,
    strikePrice: 1.085,
    barTimesSec: bars1m,
    tfSec: 60,
    logicalToX: (l) => 200 + l * 12,
    priceToY: (p) => 300 - (p - 1.085) * 10000,
    fallbackX: 300,
    barSpacingPx: 12,
  });
  const pannedProj = projectTradeAnchorPoint({
    startTimeMs: tradeStartMs,
    strikePrice: 1.085,
    barTimesSec: bars1m,
    tfSec: 60,
    logicalToX: (l) => 60 + l * 12,
    priceToY: (p) => 300 - (p - 1.085) * 10000,
    fallbackX: 160,
    barSpacingPx: 12,
  });
  assert.equal(baseProj.isValid, true);
  assert.equal(baseProj.entryX, 284);
  assert.equal(pannedProj.entryX, 144);
  assert.equal(baseProj.entryX - pannedProj.entryX, 140);

  // Zoom test: barSpacing changes from 12px to 24px -> entryX re-projects cleanly
  const zoomedProj = projectTradeAnchorPoint({
    startTimeMs: tradeStartMs,
    strikePrice: 1.085,
    barTimesSec: bars1m,
    tfSec: 60,
    logicalToX: (l) => 200 + l * 24,
    priceToY: (p) => 260,
    fallbackX: 400,
    barSpacingPx: 24,
  });
  assert.equal(zoomedProj.entryX, 368);
  assert.equal(zoomedProj.entryY, 260);

  // Timeframe switch test: same trade timestamp on 5s bars locks to the exact 5s candle
  const bars5s = Array.from({ length: 24 }, (_, i) => 1007 * 60 + i * 5);
  // 37s falls in the 35s..40s bucket (index 7)
  assert.equal(resolveTradeLogicalIndex(tradeStartMs, bars5s, 5), 7);
});

test('computeMultiTradeCardLayout stays pan-locked without side-flip jump and stacks overlapping trades cleanly', () => {
  // Single trade pan invariance: dragging left by 150px moves cardLeft by exact -150px
  const atLive = computeMultiTradeCardLayout({
    trades: [{ id: 't1', startTime: 1000, entryX: 800, entryY: 220, direction: 'CALL' }],
    containerWidth: 1090,
    paneHeight: 620,
    plotRightEdge: 1020,
    isMobile: false,
    livePriceY: 215,
  });
  const afterPanLeft = computeMultiTradeCardLayout({
    trades: [{ id: 't1', startTime: 1000, entryX: 650, entryY: 220, direction: 'CALL' }],
    containerWidth: 1090,
    paneHeight: 620,
    plotRightEdge: 1020,
    isMobile: false,
    livePriceY: 215,
  });
  assert.equal(atLive.t1.placedLeftOfEntry, true);
  assert.equal(afterPanLeft.t1.placedLeftOfEntry, true);
  assert.equal(atLive.t1.cardLeft - afterPanLeft.t1.cardLeft, 150);

  // Three active trades opened at nearly identical coordinates -> spread symmetrically with zero overlap
  const multi = computeMultiTradeCardLayout({
    trades: [
      { id: 't1', startTime: 1000, entryX: 780, entryY: 240, direction: 'CALL' },
      { id: 't2', startTime: 2000, entryX: 782, entryY: 242, direction: 'PUT' },
      { id: 't3', startTime: 3000, entryX: 784, entryY: 244, direction: 'CALL' },
    ],
    containerWidth: 1090,
    paneHeight: 620,
    plotRightEdge: 1020,
    isMobile: false,
    livePriceY: 243,
    cardWidth: 196,
    cardHeight: 46,
    cardGap: 8,
    axisBadgeGap: 22,
  });

  const sorted = [multi.t1, multi.t2, multi.t3].sort((a, b) => a.cardTop - b.cardTop);
  // Every pair of stacked cards has at least cardHeight + cardGap (54px) vertical separation
  assert.ok(sorted[1].cardTop - sorted[0].cardTop >= 53.5, `Gap 0->1 too small: ${sorted[1].cardTop - sorted[0].cardTop}`);
  assert.ok(sorted[2].cardTop - sorted[1].cardTop >= 53.5, `Gap 1->2 too small: ${sorted[2].cardTop - sorted[1].cardTop}`);

  // All cards stay strictly inside chart vertical bounds
  for (const item of sorted) {
    assert.ok(item.cardTop - item.cardHeight / 2 >= 0);
    assert.ok(item.cardTop + item.cardHeight / 2 <= 620);
    assert.equal(item.stackSize, 3);
  }

  // Displaced top and bottom cards get crisp connector paths back to their exact entry dots
  assert.equal(sorted[0].needsConnector, true);
  assert.ok(sorted[0].connectorPath.startsWith('M '));
  assert.equal(sorted[2].needsConnector, true);

  // All 3 right-axis pills stay separated from each other and from livePriceY (243)
  const axisYs = [multi.t1.axisBadgeY, multi.t2.axisBadgeY, multi.t3.axisBadgeY];
  for (const ay of axisYs) {
    assert.ok(Math.abs(ay - 243) >= 21.5, `Axis badge ${ay} collides with livePriceY 243`);
  }
  for (let i = 0; i < axisYs.length; i++) {
    for (let j = i + 1; j < axisYs.length; j++) {
      assert.ok(
        Math.abs(axisYs[i] - axisYs[j]) >= 21.5,
        `Axis badges ${axisYs[i]} and ${axisYs[j]} collide`
      );
    }
  }

  // Regression: 3 trades tightly clustered directly above livePriceY (438, 445, 461 vs livePriceY=469)
  const nearLive = computeMultiTradeCardLayout({
    trades: [
      { id: 'c1', startTime: 1000, entryX: 600, entryY: 438, direction: 'CALL' },
      { id: 'c2', startTime: 2000, entryX: 600, entryY: 445, direction: 'PUT' },
      { id: 'c3', startTime: 3000, entryX: 600, entryY: 461, direction: 'CALL' },
    ],
    containerWidth: 1090,
    paneHeight: 620,
    plotRightEdge: 1020,
    isMobile: false,
    livePriceY: 469,
  });
  const nearAxisYs = [nearLive.c1.axisBadgeY, nearLive.c2.axisBadgeY, nearLive.c3.axisBadgeY];
  for (const ay of nearAxisYs) {
    assert.ok(Math.abs(ay - 469) >= 21.5, `Regression: axis badge ${ay} collided with livePriceY 469`);
  }
  for (let i = 0; i < nearAxisYs.length; i++) {
    for (let j = i + 1; j < nearAxisYs.length; j++) {
      assert.ok(
        Math.abs(nearAxisYs[i] - nearAxisYs[j]) >= 21.5,
        `Regression: axis badges ${nearAxisYs[i]} and ${nearAxisYs[j]} collided`
      );
    }
  }
});

test('compact right-side capsule layout keeps short leader gap, avoids price axis, and stacks overlapping trades', () => {
  // Desktop open space right of live candle -> capsule sits right of entry with exact 28px gap and no redundant elbow
  const rightAligned = computeMultiTradeCardLayout({
    trades: [{ id: 'r1', startTime: 1000, entryX: 700, entryY: 220, direction: 'CALL' }],
    containerWidth: 1090,
    paneHeight: 620,
    plotRightEdge: 1020,
    isMobile: false,
    livePriceY: 215,
    cardWidth: 138,
    cardHeight: 28,
    cardGap: 6,
    preferSide: 'right',
    entryGapPx: 28,
  });
  assert.equal(rightAligned.r1.placedLeftOfEntry, false);
  assert.equal(rightAligned.r1.cardLeft, 728);
  assert.equal(rightAligned.r1.needsConnector, false);

  // Near right price axis -> flips smoothly left so it never blocks the price axis pill
  const nearRightEdge = computeMultiTradeCardLayout({
    trades: [{ id: 'r2', startTime: 1000, entryX: 900, entryY: 220, direction: 'PUT' }],
    containerWidth: 1090,
    paneHeight: 620,
    plotRightEdge: 1020,
    isMobile: false,
    livePriceY: 215,
    cardWidth: 138,
    cardHeight: 28,
    cardGap: 6,
    preferSide: 'right',
    entryGapPx: 28,
  });
  assert.equal(nearRightEdge.r2.placedLeftOfEntry, true);
  assert.ok(nearRightEdge.r2.cardLeft + nearRightEdge.r2.cardWidth <= 1010);

  // Two overlapping compact capsules on mobile stack cleanly with cardHeight + cardGap (24 + 4 = 28px)
  const mobileStacked = computeMultiTradeCardLayout({
    trades: [
      { id: 'm1', startTime: 1000, entryX: 160, entryY: 180, direction: 'CALL' },
      { id: 'm2', startTime: 2000, entryX: 160, entryY: 182, direction: 'PUT' },
    ],
    containerWidth: 390,
    paneHeight: 420,
    plotRightEdge: 325,
    isMobile: true,
    livePriceY: 181,
    cardWidth: 120,
    cardHeight: 24,
    cardGap: 4,
    preferSide: 'right',
    entryGapPx: 20,
  });
  const mSorted = [mobileStacked.m1, mobileStacked.m2].sort((a, b) => a.cardTop - b.cardTop);
  assert.equal(mSorted[0].placedLeftOfEntry, false);
  assert.equal(mSorted[1].placedLeftOfEntry, false);
  assert.ok(mSorted[1].cardTop - mSorted[0].cardTop >= 27.5);
  assert.ok(mSorted[0].cardLeft + mSorted[0].cardWidth <= 315);
});



