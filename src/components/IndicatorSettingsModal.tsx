import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, SlidersHorizontal, X } from 'lucide-react';
import { type IndicatorSettings } from '../utils/technicalIndicators';
import {
  INDICATOR_COLOR_PALETTE,
  INDICATOR_LINE_WIDTH_OPTIONS,
  clampIndicatorDraftValue,
  resolveSelectedSwatchColor,
  sanitizeIndicatorSettings,
} from '../utils/indicatorPersistence';
import { soundEngine } from '../utils/soundEffects';

interface IndicatorSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: IndicatorSettings;
  onSave: (newSettings: IndicatorSettings) => void;
}

type IndicatorTabId = 'ma' | 'bb' | 'rsi' | 'macd';

const INDICATOR_TABS: readonly { id: IndicatorTabId; label: string }[] = [
  { id: 'ma', label: 'Moving Averages' },
  { id: 'bb', label: 'Bollinger Bands' },
  { id: 'rsi', label: 'RSI' },
  { id: 'macd', label: 'MACD' },
] as const;

interface VisibleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  testId: string;
}

const VisibleSwitch: React.FC<VisibleSwitchProps> = ({
  checked,
  onChange,
  ariaLabel,
  testId,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    data-testid={testId}
    onClick={() => {
      soundEngine.playUiClick();
      onChange(!checked);
    }}
    className="inline-flex items-center gap-2.5 cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#18C97E]/60 rounded-full py-1 px-0.5"
  >
    <span
      className={`relative inline-flex h-[22px] w-[40px] shrink-0 items-center rounded-full transition-colors duration-150 ${
        checked ? 'bg-[#18C97E]' : 'bg-[#2A313D] group-hover:bg-[#343C4A]'
      }`}
    >
      <span
        className={`inline-block h-[16px] w-[16px] rounded-full transition-transform duration-150 will-change-transform ${
          checked
            ? 'translate-x-[21px] bg-white'
            : 'translate-x-[3px] bg-[#6E7787]'
        }`}
      />
    </span>
    <span
      className={`text-[13px] font-medium transition-colors duration-150 select-none ${
        checked ? 'text-[#18C97E]' : 'text-[#7D8590] group-hover:text-[#9BA3AF]'
      }`}
    >
      Visible
    </span>
  </button>
);

interface ColorSwatchRowProps {
  label?: string;
  selectedColor: string;
  onSelect: (hex: string) => void;
  testIdPrefix: string;
}

const ColorSwatchRow: React.FC<ColorSwatchRowProps> = ({
  label = 'Color',
  selectedColor,
  onSelect,
  testIdPrefix,
}) => {
  const activeHex = resolveSelectedSwatchColor(selectedColor);
  return (
    <div>
      <span className="block text-[12px] font-normal text-[#8B93A1] mb-2.5">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-2.5">
        {INDICATOR_COLOR_PALETTE.map((swatch) => {
          const isSelected = activeHex.toLowerCase() === swatch.hex.toLowerCase();
          return (
            <button
              key={swatch.hex}
              type="button"
              aria-label={`${label}: ${swatch.label}`}
              aria-pressed={isSelected}
              data-testid={`${testIdPrefix}-${swatch.hex.replace('#', '')}`}
              onClick={() => {
                soundEngine.playUiClick();
                onSelect(swatch.hex);
              }}
              className={`w-[28px] h-[28px] rounded-full cursor-pointer transition-transform duration-150 will-change-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-[#18C97E] ${
                isSelected
                  ? 'ring-2 ring-white ring-offset-[2.5px] ring-offset-[#0E1117] scale-[1.02]'
                  : 'opacity-95 hover:opacity-100 hover:scale-105'
              }`}
              style={{ backgroundColor: swatch.hex }}
            />
          );
        })}
      </div>
    </div>
  );
};

const fieldInputClass =
  'w-full h-[42px] px-3.5 rounded-[10px] bg-[#131720] border border-white/[0.1] text-[14px] text-[#F3F4F6] tabular-nums font-normal placeholder-[#646D7A] focus:outline-none focus:border-[#18C97E]/70 transition-colors duration-150';

const fieldSelectClass =
  'w-full h-[42px] pl-3.5 pr-9 rounded-[10px] bg-[#131720] border border-white/[0.1] text-[14px] text-[#F3F4F6] tabular-nums font-normal appearance-none cursor-pointer focus:outline-none focus:border-[#18C97E]/70 transition-colors duration-150';

export const IndicatorSettingsModal: React.FC<IndicatorSettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSave,
}) => {
  const [current, setCurrent] = useState<IndicatorSettings>(() =>
    sanitizeIndicatorSettings(settings)
  );
  const [activeTab, setActiveTab] = useState<IndicatorTabId>('ma');

  // Reset uncommitted draft whenever modal opens or persisted settings change
  useEffect(() => {
    if (isOpen) {
      setCurrent(sanitizeIndicatorSettings(settings));
    }
  }, [isOpen, settings]);

  // Close cleanly on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleClose = () => {
    soundEngine.playUiClick();
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    soundEngine.playUiClick();
    onSave(sanitizeIndicatorSettings(current));
    onClose();
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="indicator-modal-title"
      data-testid="indicator-settings-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
      className="fixed inset-0 z-[130] flex items-center justify-center p-3.5 sm:p-4 bg-[#05070A]/82 animate-in fade-in duration-150 font-sans"
    >
      <div className="w-full max-w-[540px] max-h-[92dvh] flex flex-col rounded-[16px] bg-[#0E1117] border border-white/[0.09] shadow-none sm:shadow-2xl overflow-hidden animate-bft-modal">
        {/* Minimalist Modal Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 sm:py-5 border-b border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal
              className="w-[18px] h-[18px] text-[#8B93A1] shrink-0"
              aria-hidden="true"
            />
            <h2
              id="indicator-modal-title"
              className="text-[16px] sm:text-[17px] font-semibold tracking-tight text-white truncate"
            >
              Technical Indicator Parameters
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close indicator settings"
            data-testid="indicator-modal-close-btn"
            onClick={handleClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8B93A1] hover:text-white hover:bg-white/[0.06] transition-colors duration-150 cursor-pointer shrink-0"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* Underline Category Tabs */}
        <div className="px-5 sm:px-6 pt-3.5 shrink-0">
          <div
            role="tablist"
            aria-label="Indicator categories"
            className="flex items-center justify-between gap-2 sm:gap-4 border-b border-white/[0.08] overflow-x-auto no-scrollbar"
          >
            {INDICATOR_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`indicator-tab-${tab.id}`}
                  onClick={() => {
                    soundEngine.playUiClick();
                    setActiveTab(tab.id);
                  }}
                  className={`relative pb-2.5 px-1 text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                    isActive
                      ? 'text-white'
                      : 'text-[#8B93A1] hover:text-[#D1D5DB]'
                  }`}
                >
                  {tab.label}
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 -bottom-px h-[2px] rounded-full bg-[#18C97E] transition-opacity duration-150 ${
                      isActive ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Form Body & Sticky Footer */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="px-5 sm:px-6 py-5 overflow-y-auto flex-1">
            {/* TAB 1: MOVING AVERAGES (SMA + EMA) */}
            {activeTab === 'ma' && (
              <div data-testid="indicator-panel-ma">
                {/* Simple Moving Average (SMA) */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-[14px] font-medium text-[#F3F4F6]">
                      Simple Moving Average (SMA)
                    </h3>
                    <VisibleSwitch
                      checked={current.showSma}
                      onChange={(showSma) => setCurrent((prev) => ({ ...prev, showSma }))}
                      ariaLabel="Toggle Simple Moving Average visibility"
                      testId="indicator-toggle-sma"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="indicator-sma-period"
                        className="block text-[12px] text-[#8B93A1] mb-1.5"
                      >
                        Period
                      </label>
                      <input
                        id="indicator-sma-period"
                        data-testid="indicator-sma-period"
                        type="number"
                        min={2}
                        max={200}
                        value={current.smaPeriod}
                        onChange={(e) =>
                          setCurrent((prev) => ({
                            ...prev,
                            smaPeriod: clampIndicatorDraftValue(e.target.value, prev.smaPeriod, 2, 200),
                          }))
                        }
                        className={fieldInputClass}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="indicator-sma-width"
                        className="block text-[12px] text-[#8B93A1] mb-1.5"
                      >
                        Line Width
                      </label>
                      <div className="relative">
                        <select
                          id="indicator-sma-width"
                          data-testid="indicator-sma-width"
                          value={current.smaWidth}
                          onChange={(e) =>
                            setCurrent((prev) => ({
                              ...prev,
                              smaWidth: clampIndicatorDraftValue(e.target.value, 2, 1, 3),
                            }))
                          }
                          className={fieldSelectClass}
                        >
                          {INDICATOR_LINE_WIDTH_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-[#0E1117] text-white">
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          className="w-4 h-4 text-[#8B93A1] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  </div>

                  <ColorSwatchRow
                    selectedColor={current.smaColor}
                    onSelect={(smaColor) => setCurrent((prev) => ({ ...prev, smaColor }))}
                    testIdPrefix="indicator-sma-color"
                  />
                </section>

                <hr className="border-0 border-t border-white/[0.08] my-5" />

                {/* Exponential Moving Average (EMA) */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-[14px] font-medium text-[#F3F4F6]">
                      Exponential Moving Average (EMA)
                    </h3>
                    <VisibleSwitch
                      checked={current.showEma}
                      onChange={(showEma) => setCurrent((prev) => ({ ...prev, showEma }))}
                      ariaLabel="Toggle Exponential Moving Average visibility"
                      testId="indicator-toggle-ema"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="indicator-ema-period"
                        className="block text-[12px] text-[#8B93A1] mb-1.5"
                      >
                        Period
                      </label>
                      <input
                        id="indicator-ema-period"
                        data-testid="indicator-ema-period"
                        type="number"
                        min={2}
                        max={200}
                        value={current.emaPeriod}
                        onChange={(e) =>
                          setCurrent((prev) => ({
                            ...prev,
                            emaPeriod: clampIndicatorDraftValue(e.target.value, prev.emaPeriod, 2, 200),
                          }))
                        }
                        className={fieldInputClass}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="indicator-ema-width"
                        className="block text-[12px] text-[#8B93A1] mb-1.5"
                      >
                        Line Width
                      </label>
                      <div className="relative">
                        <select
                          id="indicator-ema-width"
                          data-testid="indicator-ema-width"
                          value={current.emaWidth}
                          onChange={(e) =>
                            setCurrent((prev) => ({
                              ...prev,
                              emaWidth: clampIndicatorDraftValue(e.target.value, 2, 1, 3),
                            }))
                          }
                          className={fieldSelectClass}
                        >
                          {INDICATOR_LINE_WIDTH_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-[#0E1117] text-white">
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          className="w-4 h-4 text-[#8B93A1] pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  </div>

                  <ColorSwatchRow
                    selectedColor={current.emaColor}
                    onSelect={(emaColor) => setCurrent((prev) => ({ ...prev, emaColor }))}
                    testIdPrefix="indicator-ema-color"
                  />
                </section>
              </div>
            )}

            {/* TAB 2: BOLLINGER BANDS */}
            {activeTab === 'bb' && (
              <section data-testid="indicator-panel-bb" className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[14px] font-medium text-[#F3F4F6]">
                    Bollinger Bands
                  </h3>
                  <VisibleSwitch
                    checked={current.showBollinger}
                    onChange={(showBollinger) =>
                      setCurrent((prev) => ({ ...prev, showBollinger }))
                    }
                    ariaLabel="Toggle Bollinger Bands visibility"
                    testId="indicator-toggle-bb"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label
                      htmlFor="indicator-bb-period"
                      className="block text-[12px] text-[#8B93A1] mb-1.5"
                    >
                      Period
                    </label>
                    <input
                      id="indicator-bb-period"
                      data-testid="indicator-bb-period"
                      type="number"
                      min={5}
                      max={100}
                      value={current.bollingerPeriod}
                      onChange={(e) =>
                        setCurrent((prev) => ({
                          ...prev,
                          bollingerPeriod: clampIndicatorDraftValue(
                            e.target.value,
                            prev.bollingerPeriod,
                            5,
                            100
                          ),
                        }))
                      }
                      className={fieldInputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="indicator-bb-std"
                      className="block text-[12px] text-[#8B93A1] mb-1.5"
                    >
                      Std Deviation (σ)
                    </label>
                    <input
                      id="indicator-bb-std"
                      data-testid="indicator-bb-std"
                      type="number"
                      min={0.5}
                      max={5}
                      step={0.5}
                      value={current.bollingerStd}
                      onChange={(e) =>
                        setCurrent((prev) => ({
                          ...prev,
                          bollingerStd: clampIndicatorDraftValue(
                            e.target.value,
                            prev.bollingerStd,
                            0.5,
                            5,
                            true
                          ),
                        }))
                      }
                      className={fieldInputClass}
                    />
                  </div>
                </div>

                <ColorSwatchRow
                  label="Color"
                  selectedColor={current.bollingerColor}
                  onSelect={(bollingerColor) =>
                    setCurrent((prev) => ({ ...prev, bollingerColor }))
                  }
                  testIdPrefix="indicator-bb-color"
                />
              </section>
            )}

            {/* TAB 3: RSI */}
            {activeTab === 'rsi' && (
              <section data-testid="indicator-panel-rsi" className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[14px] font-medium text-[#F3F4F6]">
                    Relative Strength Index (RSI)
                  </h3>
                  <VisibleSwitch
                    checked={current.showRsi}
                    onChange={(showRsi) => setCurrent((prev) => ({ ...prev, showRsi }))}
                    ariaLabel="Toggle RSI visibility"
                    testId="indicator-toggle-rsi"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label
                      htmlFor="indicator-rsi-period"
                      className="block text-[12px] text-[#8B93A1] mb-1.5"
                    >
                      Period
                    </label>
                    <input
                      id="indicator-rsi-period"
                      data-testid="indicator-rsi-period"
                      type="number"
                      min={2}
                      max={100}
                      value={current.rsiPeriod}
                      onChange={(e) =>
                        setCurrent((prev) => ({
                          ...prev,
                          rsiPeriod: clampIndicatorDraftValue(
                            e.target.value,
                            prev.rsiPeriod,
                            2,
                            100
                          ),
                        }))
                      }
                      className={fieldInputClass}
                    />
                  </div>

                  <div>
                    <span className="block text-[12px] text-[#8B93A1] mb-1.5">
                      Reference Zones
                    </span>
                    <div className="h-[42px] px-3.5 rounded-[10px] bg-[#131720]/70 border border-white/[0.07] flex items-center justify-between text-[13px] text-[#9BA3AF] tabular-nums">
                      <span>Overbought 70</span>
                      <span className="text-white/20">·</span>
                      <span>Oversold 30</span>
                    </div>
                  </div>
                </div>

                <ColorSwatchRow
                  label="Color"
                  selectedColor={current.rsiColor}
                  onSelect={(rsiColor) => setCurrent((prev) => ({ ...prev, rsiColor }))}
                  testIdPrefix="indicator-rsi-color"
                />
              </section>
            )}

            {/* TAB 4: MACD */}
            {activeTab === 'macd' && (
              <section data-testid="indicator-panel-macd" className="space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[14px] font-medium text-[#F3F4F6]">
                    MACD
                  </h3>
                  <VisibleSwitch
                    checked={current.showMacd}
                    onChange={(showMacd) => setCurrent((prev) => ({ ...prev, showMacd }))}
                    ariaLabel="Toggle MACD visibility"
                    testId="indicator-toggle-macd"
                  />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="indicator-macd-fast"
                      className="block text-[12px] text-[#8B93A1] mb-1.5"
                    >
                      Fast Period
                    </label>
                    <input
                      id="indicator-macd-fast"
                      data-testid="indicator-macd-fast"
                      type="number"
                      min={2}
                      max={50}
                      value={current.macdFast}
                      onChange={(e) =>
                        setCurrent((prev) => ({
                          ...prev,
                          macdFast: clampIndicatorDraftValue(e.target.value, prev.macdFast, 2, 50),
                        }))
                      }
                      className={fieldInputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="indicator-macd-slow"
                      className="block text-[12px] text-[#8B93A1] mb-1.5"
                    >
                      Slow Period
                    </label>
                    <input
                      id="indicator-macd-slow"
                      data-testid="indicator-macd-slow"
                      type="number"
                      min={5}
                      max={100}
                      value={current.macdSlow}
                      onChange={(e) =>
                        setCurrent((prev) => ({
                          ...prev,
                          macdSlow: clampIndicatorDraftValue(e.target.value, prev.macdSlow, 5, 100),
                        }))
                      }
                      className={fieldInputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="indicator-macd-signal"
                      className="block text-[12px] text-[#8B93A1] mb-1.5"
                    >
                      Signal Period
                    </label>
                    <input
                      id="indicator-macd-signal"
                      data-testid="indicator-macd-signal"
                      type="number"
                      min={2}
                      max={50}
                      value={current.macdSignal}
                      onChange={(e) =>
                        setCurrent((prev) => ({
                          ...prev,
                          macdSignal: clampIndicatorDraftValue(
                            e.target.value,
                            prev.macdSignal,
                            2,
                            50
                          ),
                        }))
                      }
                      className={fieldInputClass}
                    />
                  </div>
                </div>

                <ColorSwatchRow
                  label="MACD Line Color"
                  selectedColor={current.macdColor}
                  onSelect={(macdColor) => setCurrent((prev) => ({ ...prev, macdColor }))}
                  testIdPrefix="indicator-macd-color"
                />

                <ColorSwatchRow
                  label="Signal Line Color"
                  selectedColor={current.macdSignalColor}
                  onSelect={(macdSignalColor) =>
                    setCurrent((prev) => ({ ...prev, macdSignalColor }))
                  }
                  testIdPrefix="indicator-macd-signal-color"
                />
              </section>
            )}
          </div>

          {/* Minimalist Modal Footer */}
          <div className="px-5 sm:px-6 py-4 border-t border-white/[0.08] grid grid-cols-2 gap-3 shrink-0 bg-[#0E1117]">
            <button
              type="button"
              data-testid="indicator-cancel-btn"
              onClick={handleClose}
              className="h-[44px] rounded-[10px] bg-[#141820] hover:bg-[#1B202B] border border-white/[0.1] text-[13.5px] font-medium text-[#E5E7EB] transition-[background-color,transform] duration-150 active:scale-[0.99] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="indicator-apply-btn"
              className="h-[44px] rounded-[10px] bg-[#18C97E] hover:bg-[#15B872] text-[13.5px] font-semibold text-[#04140A] transition-[background-color,transform] duration-150 active:scale-[0.99] cursor-pointer"
            >
              Apply Indicators
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};
