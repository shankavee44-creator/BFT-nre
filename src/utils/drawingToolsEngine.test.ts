import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ESSENTIAL_DRAWING_TOOLS,
  QUOTEX_DRAWING_TOOLS,
  DRAWING_COLOR_PALETTE,
  getDrawingToolLabel,
  createInitialDrawing,
  updateDrawingOnDrag,
  finalizeDrawingObject,
  translateDrawing,
  findHitDrawing,
} from './drawingToolsEngine';

test('essential drawing tools expose only practical core tools and exclude niche geometry', () => {
  const ids = ESSENTIAL_DRAWING_TOOLS.map((t) => t.id);
  assert.deepEqual(ids, ['trendline', 'horizontal-line', 'rectangle', 'ray', 'cross-line']);
  assert.equal(QUOTEX_DRAWING_TOOLS.length, 5);

  const removedTools = ['gann-box', 'arc', 'curve', 'parallel-channel', 'extended-line', 'triangle'];
  for (const removed of removedTools) {
    assert.equal(ids.includes(removed as never), false);
  }
});

test('getDrawingToolLabel resolves pointer, essential tools, and fallback labels', () => {
  assert.equal(getDrawingToolLabel('none'), 'Pointer / Select');
  assert.equal(getDrawingToolLabel('trendline'), 'Trend Line');
  assert.equal(getDrawingToolLabel('horizontal-line'), 'Horizontal Line');
  assert.equal(getDrawingToolLabel('rectangle'), 'Rectangle');
  assert.equal(getDrawingToolLabel('ray'), 'Ray');
  assert.equal(getDrawingToolLabel('cross-line'), 'Cross Line');
  assert.equal(getDrawingToolLabel('gann-box'), 'Gann Box');
});

test('drawing lifecycle creates, drags, finalizes, translates, and hit-tests essential drawings', () => {
  const initial = createInitialDrawing('trendline', 100, 200, DRAWING_COLOR_PALETTE[1], 2, 'dashed');
  assert.equal(initial.type, 'trendline');
  assert.equal(initial.color, '#00e676');
  assert.equal(initial.width, 2);
  assert.equal(initial.lineStyle, 'dashed');

  const dragged = updateDrawingOnDrag(initial, 220, 140);
  const finalized = finalizeDrawingObject(dragged);
  assert.equal(finalized.endX, 220);
  assert.equal(finalized.endY, 140);

  const hit = findHitDrawing(160, 170, [finalized], 900, 500, 10);
  assert.equal(hit?.id, finalized.id);

  const moved = translateDrawing(finalized, 15, -10);
  assert.equal(moved.startX, 115);
  assert.equal(moved.startY, 190);
  assert.equal(moved.endX, 235);
  assert.equal(moved.endY, 130);
});
