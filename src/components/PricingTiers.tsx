import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  CalendarClock,
  Tag,
  X,
  CheckCircle2,
  ArrowRight,
} from 'lucide-react';
import { EvaluationPackage, PromoCodeType } from '../types';
import { calculateDiscountedPrice, validatePromoCode } from '../utils/propRules';
import {
  PricingCurrencyCode,
  PRICING_CURRENCIES,
  getCurrencyConfig,
  getUnifiedChallengeCards,
  formatFtmoCurrencyAmount,
  BftPricingCardSpec,
} from '../utils/ftmoPricingCatalog';
import { soundEngine } from '../utils/soundEffects';

interface PricingTiersProps {
  activePromoCode: PromoCodeType;
  onSelectPromoCode: (code: PromoCodeType) => void;
  onSelectPackage: (pkg: EvaluationPackage, unlockDailyWithdrawals?: boolean) => void;
  onOpenRules: () => void;
}

const UsFlagCircle: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 rounded-full shrink-0 overflow-hidden" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#ffffff" />
    <path d="M0 3h24v2H0zm0 4h24v2H0zm0 4h24v2H0zm0 4h24v2H0zm0 4h24v2H0z" fill="#d80027" />
    <rect width="12" height="12" fill="#0052b4" />
    <circle cx="4" cy="4" r="0.9" fill="#ffffff" />
    <circle cx="8" cy="4" r="0.9" fill="#ffffff" />
    <circle cx="6" cy="6.5" r="0.9" fill="#ffffff" />
    <circle cx="4" cy="9" r="0.9" fill="#ffffff" />
    <circle cx="8" cy="9" r="0.9" fill="#ffffff" />
  </svg>
);

const EuFlagCircle: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 rounded-full shrink-0 overflow-hidden" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#003399" />
    <g fill="#ffcc00">
      <circle cx="12" cy="5" r="1" />
      <circle cx="12" cy="19" r="1" />
      <circle cx="5" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="7" cy="7" r="1" />
      <circle cx="17" cy="7" r="1" />
      <circle cx="7" cy="17" r="1" />
      <circle cx="17" cy="17" r="1" />
    </g>
  </svg>
);

const UkFlagCircle: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 rounded-full shrink-0 overflow-hidden" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#012169" />
    <path d="M0 0L24 24M24 0L0 24" stroke="#ffffff" strokeWidth="4" />
    <path d="M0 0L24 24M24 0L0 24" stroke="#c8102e" strokeWidth="2" />
    <path d="M12 0V24M0 12H24" stroke="#ffffff" strokeWidth="6" />
    <path d="M12 0V24M0 12H24" stroke="#c8102e" strokeWidth="3.5" />
  </svg>
);

function formatCompactCapital(amount: number, symbol: string): string {
  if (amount >= 1000) {
    return `${symbol}${Math.round(amount / 1000)}K`;
  }
  return `${symbol}${Math.round(amount)}`;
}

function computeDeckShift(index: number, activeIndex: number | null): string | undefined {
  if (activeIndex === null || index === activeIndex) return undefined;
  const delta = index - activeIndex;
  const distance = Math.min(3, Math.abs(delta));
  return delta < 0 ? `left-${distance}` : `right-${distance}`;
}

export const PricingTiers: React.FC<PricingTiersProps> = ({
  activePromoCode,
  onSelectPromoCode,
  onSelectPackage,
  onOpenRules,
}) => {
  const [selectedCurrency, setSelectedCurrency] = useState<PricingCurrencyCode>('USD');
  const [isMoreCurrenciesOpen, setIsMoreCurrenciesOpen] = useState<boolean>(false);
  const [dailyWithdrawalsAddOn, setDailyWithdrawalsAddOn] = useState<boolean>(false);
  const [promoCodeInput, setPromoCodeInput] = useState<string>(
    activePromoCode && activePromoCode !== 'NONE' ? String(activePromoCode) : ''
  );
  const [promoFeedbackError, setPromoFeedbackError] = useState<string | null>(null);
  const [activeCardIndex, setActiveCardIndex] = useState<number | null>(null);
  const [mobileSelectedIdx, setMobileSelectedIdx] = useState<number>(3); // $50K Popular default
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    if (activePromoCode && activePromoCode !== 'NONE') {
      setPromoCodeInput(String(activePromoCode));
      setPromoFeedbackError(null);
    } else if (activePromoCode === 'NONE') {
      const currentValid = validatePromoCode(promoCodeInput);
      if (currentValid.valid) {
        setPromoCodeInput('');
      }
    }
  }, [activePromoCode]);

  const activePromoValidation = validatePromoCode(activePromoCode);
  const effectivePromoCode: PromoCodeType = activePromoValidation.valid ? activePromoValidation.code : 'NONE';

  const currencyCfg = getCurrencyConfig(selectedCurrency);
  // Display compact overlapping deck ascending from $5K to $200K without altering catalog data
  const cards = [...getUnifiedChallengeCards(effectivePromoCode, dailyWithdrawalsAddOn)].sort(
    (a, b) => a.size - b.size
  );

  const handleToggleGlobalDailyAddon = (checked: boolean) => {
    soundEngine.playUiClick();
    setDailyWithdrawalsAddOn(checked);
  };

  const handleStartNow = (spec: BftPricingCardSpec, idx: number) => {
    soundEngine.playCardSelect(idx);
    onSelectPackage(spec.pkg, dailyWithdrawalsAddOn);
  };

  const handleCardEnter = (idx: number, fromUserGesture: boolean = false) => {
    if (activeCardIndex !== idx) {
      soundEngine.playCardHover(idx, fromUserGesture);
    }
    setActiveCardIndex(idx);
    setMobileSelectedIdx(idx);
  };

  const handleMobileJump = (idx: number) => {
    soundEngine.playCardHover(idx, true);
    setMobileSelectedIdx(idx);
    setActiveCardIndex(idx);
    const el = cardRefs.current[idx];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  };

  const handleApplyPromoCode = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const validation = validatePromoCode(promoCodeInput);
    if (validation.valid) {
      setPromoFeedbackError(null);
      setPromoCodeInput(String(validation.code));
      onSelectPromoCode(validation.code);
    } else {
      onSelectPromoCode('NONE');
      setPromoFeedbackError(validation.isCleared ? null : validation.error || 'Invalid bonus code.');
    }
  };

  const handleClearPromoCode = () => {
    setPromoCodeInput('');
    setPromoFeedbackError(null);
    onSelectPromoCode('NONE');
  };

  const primaryCurrencies = PRICING_CURRENCIES.filter((c) => c.isPrimaryPill);
  const extraCurrencies = PRICING_CURRENCIES.filter((c) => !c.isPrimaryPill);

  return (
    <section
      id="pricing"
      data-testid="ftmo-pricing-section"
      className="pt-14 pb-16 md:pt-20 md:pb-24 relative bg-[#07080A] border-b border-white/[0.08] overflow-x-clip select-none font-sans"
    >
      <div className="relative max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 z-10 min-w-0">
        {/* Clean Minimal Section Header */}
        <div className="flex flex-col items-center text-center pb-8 md:pb-10">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#22C55E] mb-3">
            Direct Live Funded
          </div>

          <h2
            data-testid="pricing-main-heading"
            className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold text-white tracking-[-0.025em] leading-[1.12] text-balance"
          >
            Choose Your Live Capital Allocation
          </h2>

          <p className="text-[#9BA3AF] text-sm sm:text-[15px] mt-3 font-normal leading-relaxed max-w-xl text-balance">
            Skip evaluations and trade live capital from $5K to $200K with a 90% profit split.
          </p>
        </div>

        {/* Compact Controls Bar */}
        <div className="border-y border-white/[0.08] py-3 mb-6 md:mb-10 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 relative z-30">
          {/* Left: Currencies & Daily Payout Add-On */}
          <div className="flex flex-wrap items-center gap-2 relative">
            {primaryCurrencies.map((curr) => {
              const isActive = selectedCurrency === curr.code;
              return (
                <button
                  key={curr.code}
                  type="button"
                  data-testid={`currency-pill-${curr.code}`}
                  onClick={() => {
                    soundEngine.playUiClick();
                    setSelectedCurrency(curr.code);
                    setIsMoreCurrenciesOpen(false);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[#171B23] border border-white/20 text-white'
                      : 'bg-[#11141A] border border-white/[0.08] text-[#9BA3AF] hover:text-white hover:border-white/20'
                  }`}
                >
                  {curr.code === 'USD' && <UsFlagCircle />}
                  {curr.code === 'EUR' && <EuFlagCircle />}
                  {curr.code === 'GBP' && <UkFlagCircle />}
                  <span>{curr.label}</span>
                </button>
              );
            })}

            <div className="relative">
              <button
                type="button"
                data-testid="currency-pill-more"
                aria-expanded={isMoreCurrenciesOpen}
                onClick={() => setIsMoreCurrenciesOpen((prev) => !prev)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  !primaryCurrencies.some((c) => c.code === selectedCurrency) || isMoreCurrenciesOpen
                    ? 'bg-[#171B23] border border-white/20 text-white'
                    : 'bg-[#11141A] border border-white/[0.08] text-[#9BA3AF] hover:text-white hover:border-white/20'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {!primaryCurrencies.some((c) => c.code === selectedCurrency)
                    ? selectedCurrency
                    : 'More'}
                </span>
              </button>

              {isMoreCurrenciesOpen && (
                <div
                  data-testid="more-currencies-popover"
                  className="absolute right-0 sm:left-0 sm:right-auto top-10 z-40 w-56 rounded-xl bg-[#11141A] border border-white/[0.12] shadow-2xl p-3 space-y-2"
                >
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9BA3AF]">
                    Additional Currencies
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {extraCurrencies.map((c) => (
                      <button
                        key={c.code}
                        type="button"
                        data-testid={`currency-option-${c.code}`}
                        onClick={() => {
                          soundEngine.playUiClick();
                          setSelectedCurrency(c.code);
                          setIsMoreCurrenciesOpen(false);
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold text-left cursor-pointer ${
                          selectedCurrency === c.code
                            ? 'bg-[#22C55E] text-[#05120A] font-bold'
                            : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <span aria-hidden="true" className="hidden sm:inline-block h-4 w-px bg-white/10 mx-1" />

            <label
              data-testid="daily-withdrawals-addon-label"
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                dailyWithdrawalsAddOn
                  ? 'bg-[#22C55E]/15 border-[#22C55E]/45 text-[#22C55E]'
                  : 'bg-[#11141A] border-white/[0.08] text-slate-300 hover:text-white'
              }`}
            >
              <input
                type="checkbox"
                data-testid="daily-withdrawals-global-checkbox"
                checked={dailyWithdrawalsAddOn}
                onChange={(e) => handleToggleGlobalDailyAddon(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-[#22C55E] cursor-pointer"
              />
              <CalendarClock className="w-3.5 h-3.5 shrink-0" />
              <span>Daily Payouts (+30%)</span>
            </label>
          </div>

          {/* Right: Bonus Code Form */}
          <form
            onSubmit={handleApplyPromoCode}
            data-testid="pricing-promo-code-form"
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative flex items-center">
              <Tag className="w-3.5 h-3.5 text-[#9BA3AF] absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                data-testid="promo-code-input"
                value={promoCodeInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setPromoCodeInput(val);
                  if (!val.trim()) {
                    setPromoFeedbackError(null);
                    onSelectPromoCode('NONE');
                  }
                }}
                placeholder="Bonus code"
                aria-label="Bonus code"
                className="w-32 sm:w-36 pl-8 pr-7 py-1.5 rounded-lg bg-[#11141A] border border-white/[0.12] text-xs font-semibold text-white placeholder:text-slate-500 uppercase focus:outline-none focus:border-[#22C55E]"
              />
              {(promoCodeInput || activePromoValidation.valid) && (
                <button
                  type="button"
                  data-testid="remove-promo-code-btn"
                  onClick={handleClearPromoCode}
                  title="Remove bonus code"
                  className="absolute right-2 text-[#9BA3AF] hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="submit"
              data-testid="apply-promo-code-btn"
              className="px-3.5 py-1.5 rounded-lg bg-[#171B23] hover:bg-white/15 border border-white/[0.12] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              Apply
            </button>

            {activePromoValidation.valid && (
              <span
                data-testid="promo-code-status"
                className="inline-flex items-center gap-1 text-[#22C55E] text-xs font-semibold whitespace-nowrap pl-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {activePromoValidation.code} ({activePromoValidation.discountPercent}% off)
                </span>
              </span>
            )}

            {!activePromoValidation.valid && promoFeedbackError && (
              <span
                data-testid="promo-code-status"
                className="text-rose-400 text-xs font-semibold whitespace-nowrap pl-1"
              >
                {promoFeedbackError}
              </span>
            )}
          </form>
        </div>

        {/* Compact Overlapping Horizontal Card Row (Desktop) / Smooth Snap Scroll (Mobile) */}
        <div
          data-testid="ftmo-pricing-cards-grid"
          data-has-active={activeCardIndex !== null ? 'true' : 'false'}
          onMouseLeave={() => setActiveCardIndex(null)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setActiveCardIndex(null);
            }
          }}
          className="bft-packages-deck flex items-stretch lg:justify-center overflow-x-auto lg:overflow-x-visible snap-x snap-mandatory gap-3 lg:gap-0 px-4 lg:px-2 -mx-4 lg:mx-auto lg:w-full lg:max-w-[1240px] py-6 md:py-10"
        >
          {cards.map((spec, idx) => {
            const isActive = activeCardIndex === idx;
            const shiftState = computeDeckShift(idx, activeCardIndex);
            const isDailyEnabled = dailyWithdrawalsAddOn;
            const livePricing = calculateDiscountedPrice(
              spec.pkg.price,
              effectivePromoCode,
              isDailyEnabled
            );
            const hasPromoDiscount = livePricing.discountSaved > 0;
            const payoutLabel: 'Daily' | 'Weekly' = isDailyEnabled ? 'Daily' : 'Weekly';

            const capitalDisplay = formatCompactCapital(
              spec.size * currencyCfg.accountMultiplier,
              currencyCfg.accountSymbol
            );

            const finalFeeFormatted = formatFtmoCurrencyAmount(
              livePricing.totalFinalPrice * currencyCfg.feeMultiplier,
              currencyCfg.feeSymbol
            );

            const originalFeeFormatted = formatFtmoCurrencyAmount(
              livePricing.originalPrice * currencyCfg.feeMultiplier,
              currencyCfg.feeSymbol
            );

            return (
              <div
                key={`${spec.tier}-${spec.size}`}
                ref={(el) => {
                  cardRefs.current[idx] = el;
                }}
                tabIndex={0}
                data-testid={`pricing-column-${spec.size}`}
                data-best-value={spec.isBestValue ? 'true' : 'false'}
                data-active={isActive ? 'true' : 'false'}
                data-shift={shiftState}
                data-payout-cycle={isDailyEnabled ? 'daily' : 'weekly'}
                onMouseEnter={() => handleCardEnter(idx, false)}
                onTouchStart={() => handleCardEnter(idx, true)}
                onFocus={() => handleCardEnter(idx, false)}
                onClick={() => {
                  if (activeCardIndex !== idx) {
                    handleCardEnter(idx, true);
                  }
                }}
                className={`bft-package-card shrink-0 lg:shrink snap-center w-[256px] sm:w-[264px] lg:w-auto first:ml-0 lg:-ml-3.5 xl:-ml-4 focus:outline-none ${
                  spec.isBestValue && !isActive ? 'z-20' : 'z-10'
                }`}
              >
                <div
                  className={`bft-package-card-surface h-full rounded-2xl p-5 lg:px-3.5 xl:px-5 xl:py-6 flex flex-col justify-between bg-[#0E1117] border ${
                    spec.isBestValue
                      ? 'border-[#22C55E]/45'
                      : 'border-white/[0.08]'
                  }`}
                >
                  <div>
                    {/* Quiet Header Metadata (Zero Pill Enclosures) */}
                    <div className="flex items-center justify-between gap-2 mb-3 min-h-[16px]">
                      <span className="text-[11px] font-medium text-[#9BA3AF] tracking-wide whitespace-nowrap">
                        Direct Live
                      </span>
                      {spec.isBestValue && (
                        <span
                          data-testid="best-value-badge"
                          className="text-[11px] font-semibold text-[#22C55E] whitespace-nowrap"
                        >
                          Popular
                        </span>
                      )}
                    </div>

                    {/* Account Capital Size */}
                    <div
                      data-testid={`card-account-size-${spec.size}`}
                      className="font-display text-3xl xl:text-[34px] font-bold text-white tracking-[-0.03em] leading-none tabular-nums"
                    >
                      {capitalDisplay}
                    </div>

                    {/* One-Time Price */}
                    <div
                      data-testid={`card-fee-${spec.size}`}
                      className="mt-2.5 flex items-baseline gap-1.5 flex-wrap"
                    >
                      <span
                        data-testid={`card-final-price-${spec.size}`}
                        className={`text-xl font-bold leading-none tabular-nums ${
                          spec.isBestValue || isActive || isDailyEnabled ? 'text-[#22C55E]' : 'text-white'
                        }`}
                      >
                        {finalFeeFormatted}
                      </span>
                      {hasPromoDiscount && (
                        <span className="text-xs font-medium text-[#9BA3AF] line-through tabular-nums">
                          {originalFeeFormatted}
                        </span>
                      )}
                      <span className="text-[11px] text-[#9BA3AF] font-normal whitespace-nowrap">
                        one-time
                      </span>
                    </div>

                    {/* Hairline Divider */}
                    <div className="w-full h-px bg-white/[0.08] my-4 xl:my-5" />

                    {/* Strictly 3 Core Highlights Only */}
                    <ul className="space-y-3 text-xs">
                      <li className="flex items-center justify-between gap-2">
                        <span className="text-[#9BA3AF] whitespace-nowrap">Profit Split</span>
                        <span className="text-[#22C55E] font-bold tabular-nums whitespace-nowrap">
                          {spec.rewardsLabel}
                        </span>
                      </li>
                      <li className="flex items-center justify-between gap-2">
                        <span className="text-[#9BA3AF] whitespace-nowrap">Loss Limit</span>
                        <span className="text-white font-semibold tabular-nums whitespace-nowrap">
                          {formatFtmoCurrencyAmount(
                            spec.size * (spec.maxLossPercent / 100) * currencyCfg.accountMultiplier,
                            currencyCfg.accountSymbol
                          )}
                        </span>
                      </li>
                      <li className="flex items-center justify-between gap-2">
                        <span className="text-[#9BA3AF] whitespace-nowrap">Payout</span>
                        <span
                          data-testid={`card-payout-cycle-${spec.size}`}
                          className={`font-semibold whitespace-nowrap ${
                            isDailyEnabled ? 'text-[#22C55E]' : 'text-white'
                          }`}
                        >
                          {payoutLabel}
                        </span>
                      </li>
                    </ul>
                  </div>

                  {/* Primary CTA */}
                  <button
                    type="button"
                    data-testid={`start-now-btn-${spec.size}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleStartNow(spec, idx);
                    }}
                    className={`mt-5 w-full py-2.5 px-4 rounded-xl active:scale-[0.98] font-bold text-xs sm:text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                      spec.isBestValue || isActive
                        ? 'bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A]'
                        : 'bg-[#171B23] hover:bg-[#22C55E] text-white hover:text-[#05120A] border border-white/[0.12] hover:border-[#22C55E]'
                    }`}
                  >
                    Get {capitalDisplay}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Mobile Quick Capital Selector Dots */}
        <div className="flex lg:hidden items-center justify-center gap-1.5 mt-1 mb-6">
          {cards.map((spec, idx) => {
            const label = formatCompactCapital(
              spec.size * currencyCfg.accountMultiplier,
              currencyCfg.accountSymbol
            );
            const selected = mobileSelectedIdx === idx;
            return (
              <button
                key={`dot-${spec.size}`}
                type="button"
                onClick={() => handleMobileJump(idx)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                  selected
                    ? 'bg-[#171B23] text-[#22C55E] border border-[#22C55E]/40'
                    : 'text-[#9BA3AF] hover:text-white'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Quiet Single-Line Link to Detailed Rules & Agreement */}
        <div className="mt-4 lg:mt-6 flex flex-col sm:flex-row items-center justify-center gap-x-3 gap-y-2 text-center text-xs text-[#9BA3AF]">
          <span>
            12% max loss · 2% max open risk · 1 open trade per asset · No minimum trading days.
          </span>
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onOpenRules();
            }}
            className="text-white hover:text-[#22C55E] font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <span>View Rules &amp; Agreement</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
};
