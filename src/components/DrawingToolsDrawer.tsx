import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MousePointer2, Sliders, Trash2, X } from 'lucide-react';
import {
  ChartDrawingObject,
  DRAWING_COLOR_PALETTE,
  DrawingLineStyle,
  DrawingToolId,
  ESSENTIAL_DRAWING_TOOLS,
  getDrawingToolLabel,
} from '../utils/drawingToolsEngine';
import { IndicatorSettings } from '../utils/technicalIndicators';
import { soundEngine } from '../utils/soundEffects';

export interface DrawingToolsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  assetSymbol: string;
  activeSection: 'drawings' | 'indicators';
  onChangeSection: (section: 'drawings' | 'indicators') => void;
  activeDrawingTool: DrawingToolId;
  onSelectDrawingTool: (tool: DrawingToolId) => void;
  drawings: ChartDrawingObject[];
  selectedDrawing: ChartDrawingObject | null;
  drawingColor: string;
  drawingWidth: number;
  drawingLineStyle: DrawingLineStyle;
  onChangeColor: (color: string) => void;
  onChangeWidth: (width: number) => void;
  onChangeLineStyle: (style: DrawingLineStyle) => void;
  onDeleteSelectedDrawing: () => void;
  onClearAllDrawings: () => void;
  indicators: IndicatorSettings;
  onToggleIndicator: (
    key:
      | 'showSma'
      | 'showEma'
      | 'showBollinger'
      | 'showRsi'
      | 'showMacd'
      | 'showSupportResistance'
      | 'showFib'
  ) => void;
  onClearAllIndicators?: () => void;
  onOpenIndicatorSettings: () => void;
}

const LINE_STYLE_LABELS: Record<DrawingLineStyle, string> = {
  solid: 'Solid',
  dashed: 'Dashed',
  dotted: 'Dotted',
};

function renderToolIcon(toolId: DrawingToolId) {
  switch (toolId) {
    case 'trendline':
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <line x1="3" y1="12.5" x2="13" y2="3.5" />
          <circle cx="3" cy="12.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="13" cy="3.5" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'horizontal-line':
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <line x1="2" y1="8" x2="14" y2="8" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'rectangle':
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
          <rect x="2.75" y="4" width="10.5" height="8" rx="1.2" fill="currentColor" fillOpacity="0.14" />
        </svg>
      );
    case 'ray':
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <line x1="3" y1="12" x2="13" y2="4" />
          <polyline points="9.2 3.8 13.2 3.8 12.8 7.8" />
          <circle cx="3" cy="12" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'cross-line':
    default:
      return (
        <svg className="w-4 h-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <line x1="2" y1="8" x2="14" y2="8" />
          <line x1="8" y1="2" x2="8" y2="14" />
          <circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

export const DrawingToolsDrawer: React.FC<DrawingToolsDrawerProps> = ({
  isOpen,
  onClose,
  assetSymbol,
  activeSection,
  onChangeSection,
  activeDrawingTool,
  onSelectDrawingTool,
  drawings,
  selectedDrawing,
  drawingColor,
  drawingWidth,
  drawingLineStyle,
  onChangeColor,
  onChangeWidth,
  onChangeLineStyle,
  onDeleteSelectedDrawing,
  onClearAllDrawings,
  indicators,
  onToggleIndicator,
  onClearAllIndicators,
  onOpenIndicatorSettings,
}) => {
  const activeColor = selectedDrawing?.color || drawingColor;
  const activeWidth = selectedDrawing?.width || drawingWidth;
  const activeStyle = selectedDrawing?.lineStyle || drawingLineStyle;

  const indicatorRows = [
    {
      key: 'showSma' as const,
      label: `SMA (${indicators.smaPeriod})`,
      active: indicators.showSma,
    },
    {
      key: 'showEma' as const,
      label: `EMA (${indicators.emaPeriod})`,
      active: indicators.showEma,
    },
    {
      key: 'showBollinger' as const,
      label: `Bollinger (${indicators.bollingerPeriod}, ${indicators.bollingerStd}σ)`,
      active: indicators.showBollinger,
    },
    {
      key: 'showRsi' as const,
      label: `RSI (${indicators.rsiPeriod})`,
      active: indicators.showRsi,
    },
    {
      key: 'showMacd' as const,
      label: `MACD (${indicators.macdFast}, ${indicators.macdSlow}, ${indicators.macdSignal})`,
      active: indicators.showMacd,
    },
    {
      key: 'showSupportResistance' as const,
      label: 'Support & Resistance',
      active: Boolean(indicators.showSupportResistance),
    },
    {
      key: 'showFib' as const,
      label: 'Fibonacci Levels',
      active: indicators.showFib,
    },
  ];

  const activeIndicatorCount = indicatorRows.filter((row) => row.active).length;

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          key="drawing-tools-backdrop"
          className="absolute inset-0 z-30 flex items-stretch justify-start pointer-events-none overflow-hidden select-none"
        >
          <motion.aside
            key="drawing-tools-side-drawer"
            data-testid="drawing-tools-side-drawer"
            aria-label="Drawings and Indicators"
            initial={{ x: '-100%', opacity: 0.92 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '-100%', opacity: 0.92 }}
            transition={{ type: 'tween', duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-auto w-[264px] sm:w-[276px] h-full bg-[#090b0f]/98 border-r border-white/10 shadow-[12px_0_32px_rgba(0,0,0,0.65)] flex flex-col text-xs text-[#F5F7FA] will-change-transform"
          >
            {/* Compact Matte-Dark Header */}
            <div className="px-3 py-2.5 bg-[#0d1016] border-b border-white/10 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-[13px] font-semibold text-white tracking-tight truncate">
                  Drawings &amp; Indicators
                </h2>
                <p className="text-[11px] text-[#8B94A3] truncate">{assetSymbol}</p>
              </div>
              <button
                type="button"
                data-testid="close-drawing-drawer-btn"
                onClick={onClose}
                aria-label="Close Drawings & Indicators"
                className="w-7 h-7 rounded-lg bg-[#141821] hover:bg-white/10 border border-white/10 text-[#9BA3AF] hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1ECB7B]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Slim Segmented Section Switcher */}
            <div className="px-3 py-2 bg-[#090b0f] border-b border-white/10">
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#0d1016] border border-white/10">
                <button
                  type="button"
                  data-testid="drawer-tab-drawings"
                  aria-pressed={activeSection === 'drawings'}
                  onClick={() => {
                    soundEngine.playUiClick();
                    onChangeSection('drawings');
                  }}
                  className={`h-7 px-2 rounded-md text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    activeSection === 'drawings'
                      ? 'bg-[#161c24] text-white border border-white/10'
                      : 'text-[#8B94A3] hover:text-white'
                  }`}
                >
                  <span>Drawings</span>
                  <span className="text-[10px] font-mono tabular-nums text-[#1ECB7B]">
                    {drawings.length}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="drawer-tab-indicators"
                  aria-pressed={activeSection === 'indicators'}
                  onClick={() => {
                    soundEngine.playUiClick();
                    onChangeSection('indicators');
                  }}
                  className={`h-7 px-2 rounded-md text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    activeSection === 'indicators'
                      ? 'bg-[#161c24] text-white border border-white/10'
                      : 'text-[#8B94A3] hover:text-white'
                  }`}
                >
                  <span>Indicators</span>
                  {activeIndicatorCount > 0 && (
                    <span className="text-[10px] font-mono tabular-nums text-[#1ECB7B]">
                      {activeIndicatorCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {activeSection === 'drawings' ? (
              <>
                {/* Compact Mode / Pointer Bar */}
                <div className="px-3 py-2 bg-[#0b0e13] border-b border-white/10 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <span
                      className={`text-[11px] font-medium truncate ${
                        activeDrawingTool !== 'none' ? 'text-[#1ECB7B]' : 'text-[#CBD5E1]'
                      }`}
                    >
                      {activeDrawingTool !== 'none'
                        ? `Drawing: ${getDrawingToolLabel(activeDrawingTool)}`
                        : 'Pointer / Select'}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="drawer-pointer-mode-btn"
                    aria-pressed={activeDrawingTool === 'none'}
                    onClick={() => onSelectDrawingTool('none')}
                    className={`h-7 px-2 rounded-md text-[11px] font-medium border flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1ECB7B] ${
                      activeDrawingTool === 'none'
                        ? 'bg-[#1ECB7B]/15 text-[#1ECB7B] border-[#1ECB7B]/40'
                        : 'bg-[#12161e] text-[#9BA3AF] border-white/10 hover:text-white'
                    }`}
                  >
                    <MousePointer2 className="w-3 h-3" />
                    <span>Pointer</span>
                  </button>
                </div>

                {/* Essential-Only Single-Line Drawing Tools */}
                <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1">
                  {ESSENTIAL_DRAWING_TOOLS.map((tool) => {
                    const isArmed = activeDrawingTool === tool.id;
                    const countOfType = drawings.filter((d) => d.type === tool.id).length;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        data-testid={`drawing-tool-${tool.id}`}
                        aria-pressed={isArmed}
                        onClick={() => onSelectDrawingTool(tool.id)}
                        className={`w-full h-9 px-2.5 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1ECB7B] ${
                          isArmed
                            ? 'bg-[#1ECB7B]/15 border-[#1ECB7B]/50 text-white'
                            : 'bg-[#0e1218] hover:bg-[#141922] border-white/10 text-[#E5E7EB]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className={isArmed ? 'text-[#1ECB7B]' : 'text-[#8B94A3]'}>
                            {renderToolIcon(tool.id)}
                          </span>
                          <span className="text-xs font-medium truncate">{tool.label}</span>
                          {countOfType > 0 && (
                            <span className="text-[10px] font-mono tabular-nums text-[#8B94A3]">
                              {countOfType}
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[10px] font-medium shrink-0 whitespace-nowrap ${
                            isArmed ? 'text-[#1ECB7B]' : 'text-[#8B94A3]'
                          }`}
                        >
                          {isArmed ? 'Armed' : 'Draw'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Compact Stroke Style Controls */}
                <div className="px-3 py-2.5 border-t border-white/10 bg-[#0b0e13] space-y-2">
                  {/* Stroke Color Row */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#8B94A3] whitespace-nowrap">Stroke Color</span>
                    <div className="flex items-center gap-1.5">
                      {DRAWING_COLOR_PALETTE.map((c) => {
                        const isSelected = activeColor === c;
                        return (
                          <button
                            key={c}
                            type="button"
                            data-testid={`drawer-color-${c.replace('#', '')}`}
                            aria-label={`Stroke color ${c}`}
                            aria-pressed={isSelected}
                            onClick={() => onChangeColor(c)}
                            className={`w-4 h-4 rounded-full border transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white ${
                              isSelected ? 'scale-115 border-white ring-1 ring-white/40' : 'border-white/20 hover:scale-105'
                            }`}
                            style={{ backgroundColor: c }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Stroke Width Row */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#8B94A3] whitespace-nowrap">Width</span>
                    <div className="flex items-center gap-1" role="group" aria-label="Stroke width">
                      {[1, 2, 3, 4].map((w) => {
                        const isSelected = activeWidth === w;
                        return (
                          <button
                            key={w}
                            type="button"
                            data-testid={`drawer-width-${w}`}
                            aria-pressed={isSelected}
                            onClick={() => onChangeWidth(w)}
                            className={`h-6 min-w-[34px] px-2 rounded text-[10px] font-mono tabular-nums border transition-colors cursor-pointer whitespace-nowrap ${
                              isSelected
                                ? 'bg-[#1ECB7B]/15 text-[#1ECB7B] border-[#1ECB7B]/45'
                                : 'bg-[#12161e] text-[#8B94A3] border-white/10 hover:text-white'
                            }`}
                          >
                            {w}px
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Line Style Row */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#8B94A3] whitespace-nowrap">Style</span>
                    <div className="flex items-center gap-1" role="group" aria-label="Line style">
                      {(['solid', 'dashed', 'dotted'] as const).map((st) => {
                        const isSelected = activeStyle === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            data-testid={`drawer-style-${st}`}
                            aria-pressed={isSelected}
                            onClick={() => onChangeLineStyle(st)}
                            className={`h-6 px-2 rounded text-[10px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                              isSelected
                                ? 'bg-[#1ECB7B]/15 text-[#1ECB7B] border-[#1ECB7B]/45'
                                : 'bg-[#12161e] text-[#8B94A3] border-white/10 hover:text-white'
                            }`}
                          >
                            {LINE_STYLE_LABELS[st]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Compact Footer Actions */}
                <div className="px-3 py-2 border-t border-white/10 bg-[#0d1016] flex items-center gap-2">
                  {selectedDrawing && (
                    <button
                      type="button"
                      data-testid="drawer-delete-selected-btn"
                      onClick={onDeleteSelectedDrawing}
                      className="flex-1 h-8 px-2.5 rounded-lg bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/35 text-rose-300 font-medium text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="clear-all-drawings-btn"
                    disabled={drawings.length === 0}
                    onClick={onClearAllDrawings}
                    className={`flex-1 h-8 px-2.5 rounded-lg border font-medium text-[11px] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      drawings.length > 0
                        ? 'bg-[#141821] hover:bg-rose-950/50 border-white/10 text-[#E5E7EB] hover:text-rose-300 hover:border-rose-500/30 cursor-pointer'
                        : 'bg-[#0b0e13] border-white/10 text-[#525B6B] cursor-not-allowed'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="tabular-nums">Clear All ({drawings.length})</span>
                  </button>
                </div>
              </>
            ) : (
              /* Sleek Indicators View */
              <>
                <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1">
                  <div className="px-1 pb-1 flex items-center justify-between text-[11px] text-[#8B94A3]">
                    <span>Synced across all assets</span>
                    <span className="font-mono tabular-nums text-[10px] text-[#CBD5E1]">
                      {activeIndicatorCount} active
                    </span>
                  </div>

                  {indicatorRows.map((ind) => (
                    <button
                      key={ind.key}
                      type="button"
                      data-testid={`drawer-indicator-${ind.key}`}
                      aria-pressed={ind.active}
                      onClick={() => {
                        soundEngine.playUiClick();
                        onToggleIndicator(ind.key);
                      }}
                      className={`w-full h-9 px-2.5 rounded-lg border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1ECB7B] ${
                        ind.active
                          ? 'bg-[#1ECB7B]/12 border-[#1ECB7B]/45 text-white'
                          : 'bg-[#0e1218] hover:bg-[#141922] border-white/10 text-[#E5E7EB]'
                      }`}
                    >
                      <span className="text-xs font-medium truncate font-mono tabular-nums">
                        {ind.label}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                          ind.active
                            ? 'bg-[#1ECB7B]/20 text-[#1ECB7B]'
                            : 'bg-[#141821] text-[#8B94A3] border border-white/10'
                        }`}
                      >
                        {ind.active ? 'ON' : 'OFF'}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="px-3 py-2 border-t border-white/10 bg-[#0d1016] flex items-center gap-2">
                  {onClearAllIndicators && (
                    <button
                      type="button"
                      data-testid="clear-all-indicators-btn"
                      disabled={activeIndicatorCount === 0}
                      onClick={() => {
                        soundEngine.playUiClick();
                        onClearAllIndicators();
                      }}
                      className={`h-8 px-2.5 rounded-lg border font-medium text-[11px] flex items-center justify-center gap-1 transition-colors whitespace-nowrap ${
                        activeIndicatorCount > 0
                          ? 'bg-[#141821] hover:bg-rose-950/50 border-white/10 text-[#E5E7EB] hover:text-rose-300 hover:border-rose-500/30 cursor-pointer'
                          : 'bg-[#0b0e13] border-white/10 text-[#525B6B] cursor-not-allowed'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="drawer-open-indicator-params-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      onOpenIndicatorSettings();
                    }}
                    className="flex-1 h-8 px-3 rounded-lg bg-[#141821] hover:bg-[#1a202c] border border-white/10 text-[#E5E7EB] hover:text-white font-medium text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Sliders className="w-3.5 h-3.5 text-[#1ECB7B]" />
                    <span>Configure</span>
                  </button>
                </div>
              </>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};
