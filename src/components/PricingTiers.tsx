import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  CalendarClock,
  Tag,
  X,
  CheckCircle2,
  ArrowRight,
} from 'lucide-react';
import { EvaluationPackage, PromoCodeType } from '../types';
import { validatePromoCode } from '../utils/propRules';
import {
  PricingCurrencyCode,
  PRICING_CURRENCIES,
  getCurrencyConfig,
  BftPricingCardSpec,
} from '../utils/ftmoPricingCatalog';
import {
  buildDualCyclePricingDeck,
  computeDesktopCardShift,
} from '../utils/pricingDeckSelector';
import { soundEngine } from '../utils/soundEffects';

interface PricingTiersProps {
  activePromoCode: PromoCodeType;
  onSelectPromoCode: (code: PromoCodeType) => void;
  onSelectPackage: (pkg: EvaluationPackage, unlockDailyWithdrawals?: boolean) => void;
  onOpenRules: () => void;
}

const UsFlagCircle: React.FC = React.memo(() => (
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
));
UsFlagCircle.displayName = 'UsFlagCircle';

const EuFlagCircle: React.FC = React.memo(() => (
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
));
EuFlagCircle.displayName = 'EuFlagCircle';

const UkFlagCircle: React.FC = React.memo(() => (
  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 rounded-full shrink-0 overflow-hidden" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#012169" />
    <path d="M0 0L24 24M24 0L0 24" stroke="#ffffff" strokeWidth="4" />
    <path d="M0 0L24 24M24 0L0 24" stroke="#c8102e" strokeWidth="2" />
    <path d="M12 0V24M0 12H24" stroke="#ffffff" strokeWidth="6" />
    <path d="M12 0V24M0 12H24" stroke="#c8102e" strokeWidth="3.5" />
  </svg>
));
UkFlagCircle.displayName = 'UkFlagCircle';

const PRIMARY_CURRENCIES = PRICING_CURRENCIES.filter((c) => c.isPrimaryPill);
const EXTRA_CURRENCIES = PRICING_CURRENCIES.filter((c) => !c.isPrimaryPill);

function isDesktopViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;
}

const PricingSectionHeader: React.FC = React.memo(() => (
  <div className="flex flex-col items-center text-center pb-4 md:pb-10">
    <div className="text-[11px] md:text-xs font-semibold uppercase tracking-[0.14em] text-[#22C55E] mb-1.5 md:mb-3">
      Direct Live Funded
    </div>

    <h2
      data-testid="pricing-main-heading"
      className="font-display text-2xl sm:text-4xl lg:text-5xl font-bold text-white tracking-[-0.025em] leading-[1.12] text-balance"
    >
      Choose Your Live Capital Allocation
    </h2>

    <p className="text-[#9BA3AF] text-xs sm:text-[15px] mt-1.5 md:mt-3 font-normal leading-relaxed max-w-xl text-balance">
      Skip evaluations and trade live capital from $5K to $200K with a 90% profit split.
    </p>
  </div>
));
PricingSectionHeader.displayName = 'PricingSectionHeader';

interface PricingCurrencyControlsProps {
  selectedCurrency: PricingCurrencyCode;
  isMoreCurrenciesOpen: boolean;
  onSelectCurrency: (code: PricingCurrencyCode) => void;
  onToggleMoreCurrencies: () => void;
}

const PricingCurrencyControls: React.FC<PricingCurrencyControlsProps> = React.memo(
  ({ selectedCurrency, isMoreCurrenciesOpen, onSelectCurrency, onToggleMoreCurrencies }) => (
    <>
      {PRIMARY_CURRENCIES.map((curr) => {
        const isActive = selectedCurrency === curr.code;
        return (
          <button
            key={curr.code}
            type="button"
            data-testid={`currency-pill-${curr.code}`}
            onClick={() => onSelectCurrency(curr.code)}
            className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-md md:rounded-lg text-[11px] md:text-xs font-semibold flex items-center gap-1 md:gap-1.5 transition-colors duration-150 lg:transition-none cursor-pointer whitespace-nowrap shrink-0 ${
              isActive
                ? 'bg-[#171B23] border border-white/20 text-white'
                : 'bg-white/[0.03] md:bg-[#11141A] border border-transparent md:border-white/[0.08] text-[#9BA3AF] hover:text-white hover:border-white/20'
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
          onClick={onToggleMoreCurrencies}
          className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-md md:rounded-lg text-[11px] md:text-xs font-semibold flex items-center gap-1 md:gap-1.5 transition-colors duration-150 lg:transition-none cursor-pointer whitespace-nowrap shrink-0 ${
            !PRIMARY_CURRENCIES.some((c) => c.code === selectedCurrency) || isMoreCurrenciesOpen
              ? 'bg-[#171B23] border border-white/20 text-white'
              : 'bg-white/[0.03] md:bg-[#11141A] border border-transparent md:border-white/[0.08] text-[#9BA3AF] hover:text-white hover:border-white/20'
          }`}
        >
          <Plus className="w-3 h-3 md:w-3.5 md:h-3.5" />
          <span>
            {!PRIMARY_CURRENCIES.some((c) => c.code === selectedCurrency)
              ? selectedCurrency
              : 'More'}
          </span>
        </button>

        {isMoreCurrenciesOpen && (
          <div
            data-testid="more-currencies-popover"
            className="absolute right-0 sm:left-0 sm:right-auto top-9 md:top-10 z-40 w-52 md:w-56 rounded-xl bg-[#11141A] border border-white/[0.12] md:shadow-2xl p-2.5 md:p-3 space-y-2"
          >
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9BA3AF]">
              Additional Currencies
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {EXTRA_CURRENCIES.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  data-testid={`currency-option-${c.code}`}
                  onClick={() => onSelectCurrency(c.code)}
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
    </>
  )
);
PricingCurrencyControls.displayName = 'PricingCurrencyControls';

interface PricingDailyAddonToggleProps {
  checked: boolean;
  onToggle: (checked: boolean) => void;
}

const PricingDailyAddonToggle: React.FC<PricingDailyAddonToggleProps> = React.memo(
  ({ checked, onToggle }) => (
    <label
      data-testid="daily-withdrawals-addon-label"
      className={`px-2.5 py-1 md:px-3 md:py-1.5 rounded-md md:rounded-lg border text-[11px] md:text-xs font-semibold flex items-center gap-1.5 md:gap-2 cursor-pointer transition-colors duration-150 lg:transition-none whitespace-nowrap shrink-0 ${
        checked
          ? 'bg-[#22C55E]/15 border-[#22C55E]/45 text-[#22C55E]'
          : 'bg-[#11141A] border-white/[0.08] text-slate-300 hover:text-white'
      }`}
    >
      <input
        type="checkbox"
        data-testid="daily-withdrawals-global-checkbox"
        checked={checked}
        onChange={(e) => onToggle(e.target.checked)}
        className="w-3.5 h-3.5 rounded accent-[#22C55E] cursor-pointer"
      />
      <CalendarClock className="w-3.5 h-3.5 shrink-0" />
      <span>Daily Payouts (+30%)</span>
    </label>
  )
);
PricingDailyAddonToggle.displayName = 'PricingDailyAddonToggle';

interface PricingPromoFormProps {
  promoCodeInput: string;
  promoFeedbackError: string | null;
  isPromoValid: boolean;
  validPromoCode: PromoCodeType;
  discountPercent: number;
  onInputChange: (val: string) => void;
  onSubmit: (e?: React.FormEvent) => void;
  onClear: () => void;
}

const PricingPromoForm: React.FC<PricingPromoFormProps> = React.memo(
  ({
    promoCodeInput,
    promoFeedbackError,
    isPromoValid,
    validPromoCode,
    discountPercent,
    onInputChange,
    onSubmit,
    onClear,
  }) => (
    <form
      onSubmit={onSubmit}
      data-testid="pricing-promo-code-form"
      className="flex flex-wrap items-center gap-1.5 md:gap-2"
    >
      <div className="relative flex items-center flex-1 sm:flex-initial">
        <Tag className="w-3.5 h-3.5 text-[#9BA3AF] absolute left-2.5 pointer-events-none" />
        <input
          type="text"
          data-testid="promo-code-input"
          value={promoCodeInput}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="Bonus code"
          aria-label="Bonus code"
          className="w-full sm:w-36 pl-8 pr-7 py-1 md:py-1.5 rounded-md md:rounded-lg bg-[#11141A] border border-white/[0.1] md:border-white/[0.12] text-xs font-semibold text-white placeholder:text-slate-500 uppercase focus:outline-none focus:border-[#22C55E]"
        />
        {(promoCodeInput || isPromoValid) && (
          <button
            type="button"
            data-testid="remove-promo-code-btn"
            onClick={onClear}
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
        className="px-3 md:px-3.5 py-1 md:py-1.5 rounded-md md:rounded-lg bg-[#171B23] hover:bg-white/15 border border-white/[0.1] md:border-white/[0.12] text-white text-xs font-semibold transition-colors duration-150 lg:transition-none cursor-pointer whitespace-nowrap"
      >
        Apply
      </button>

      {isPromoValid && (
        <span
          data-testid="promo-code-status"
          className="inline-flex items-center gap-1 text-[#22C55E] text-xs font-semibold whitespace-nowrap pl-1"
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>
            {validPromoCode} ({discountPercent}% off)
          </span>
        </span>
      )}

      {!isPromoValid && promoFeedbackError && (
        <span
          data-testid="promo-code-status"
          className="text-rose-400 text-xs font-semibold whitespace-nowrap pl-1"
        >
          {promoFeedbackError}
        </span>
      )}
    </form>
  )
);
PricingPromoForm.displayName = 'PricingPromoForm';

interface PricingRulesFooterProps {
  onOpenRules: () => void;
}

const PricingRulesFooter: React.FC<PricingRulesFooterProps> = React.memo(({ onOpenRules }) => (
  <div className="mt-3 lg:mt-6 flex flex-col sm:flex-row items-center justify-center gap-x-3 gap-y-1.5 text-center text-[11px] sm:text-xs text-[#9BA3AF]">
    <span>
      12% max loss · 2% max open risk · 1 open trade per asset · No minimum trading days.
    </span>
    <button
      type="button"
      onClick={onOpenRules}
      className="text-white hover:text-[#22C55E] font-semibold transition-colors duration-150 lg:transition-none cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0"
    >
      <span>View Rules &amp; Agreement</span>
      <ArrowRight className="w-3.5 h-3.5" />
    </button>
  </div>
));
PricingRulesFooter.displayName = 'PricingRulesFooter';

interface PricingPackageCardProps {
  idx: number;
  spec: BftPricingCardSpec;
  isActive: boolean;
  shiftState: string | undefined;
  isDailyEnabled: boolean;
  capitalDisplay: string;
  finalFeeFormatted: string;
  originalFeeFormatted: string;
  hasPromoDiscount: boolean;
  lossLimitFormatted: string;
  payoutLabel: 'Weekly' | 'Daily';
  onEnter: (idx: number, fromUserGesture: boolean) => void;
  onStartNow: (spec: BftPricingCardSpec, idx: number) => void;
  registerCardRef: (idx: number, el: HTMLDivElement | null) => void;
}

const PricingPackageCard: React.FC<PricingPackageCardProps> = React.memo(
  ({
    idx,
    spec,
    isActive,
    shiftState,
    isDailyEnabled,
    capitalDisplay,
    finalFeeFormatted,
    originalFeeFormatted,
    hasPromoDiscount,
    lossLimitFormatted,
    payoutLabel,
    onEnter,
    onStartNow,
    registerCardRef,
  }) => {
    const setNodeRef = useCallback(
      (el: HTMLDivElement | null) => {
        registerCardRef(idx, el);
      },
      [idx, registerCardRef]
    );

    return (
      <div
        ref={setNodeRef}
        tabIndex={0}
        data-testid={`pricing-column-${spec.size}`}
        data-best-value={spec.isBestValue ? 'true' : 'false'}
        data-active={isActive ? 'true' : 'false'}
        data-shift={shiftState}
        data-payout-cycle={isDailyEnabled ? 'daily' : 'weekly'}
        onMouseEnter={() => onEnter(idx, false)}
        onTouchStart={() => onEnter(idx, true)}
        onFocus={() => onEnter(idx, false)}
        onClick={() => {
          if (!isActive) {
            onEnter(idx, true);
          }
        }}
        className={`bft-package-card shrink-0 lg:shrink snap-center w-[224px] sm:w-[252px] lg:w-auto first:ml-0 lg:-ml-3.5 xl:-ml-4 focus:outline-none ${
          spec.isBestValue && !isActive ? 'z-20' : 'z-10'
        }`}
      >
        <div
          className={`bft-package-card-surface h-full rounded-xl lg:rounded-2xl p-3.5 sm:p-4 lg:px-3.5 xl:px-5 xl:py-6 flex flex-col justify-between bg-[#0E1117] border ${
            spec.isBestValue ? 'border-[#22C55E]/45' : 'border-white/[0.07] lg:border-white/[0.08]'
          }`}
        >
          <div>
            {/* Quiet Header Metadata */}
            <div className="flex items-center justify-between gap-2 mb-2 lg:mb-3 min-h-[15px] lg:min-h-[16px]">
              <span className="text-[10.5px] lg:text-[11px] font-medium text-[#9BA3AF] tracking-wide whitespace-nowrap">
                Direct Live
              </span>
              {spec.isBestValue && (
                <span
                  data-testid="best-value-badge"
                  className="text-[10.5px] lg:text-[11px] font-semibold text-[#22C55E] whitespace-nowrap"
                >
                  Popular
                </span>
              )}
            </div>

            {/* Account Capital Size */}
            <div
              data-testid={`card-account-size-${spec.size}`}
              className="font-display text-[26px] sm:text-3xl xl:text-[34px] font-bold text-white tracking-[-0.03em] leading-none tabular-nums"
            >
              {capitalDisplay}
            </div>

            {/* One-Time Price (GPU-composited tabular-nums, zero desktop wrap/jump) */}
            <div
              data-testid={`card-fee-${spec.size}`}
              className={`mt-2 lg:mt-2.5 flex items-baseline gap-1.5 min-h-[22px] lg:min-h-[24px] ${
                hasPromoDiscount ? 'flex-wrap' : 'flex-wrap lg:flex-nowrap'
              }`}
            >
              <span
                data-testid={`card-final-price-${spec.size}`}
                className={`bft-addon-value bft-package-price text-lg lg:text-[18px] xl:text-xl font-bold leading-none tabular-nums whitespace-nowrap ${
                  spec.isBestValue || isActive || isDailyEnabled ? 'text-[#22C55E]' : 'text-white'
                }`}
              >
                {finalFeeFormatted}
              </span>
              {hasPromoDiscount && (
                <span className="text-[11px] lg:text-xs font-medium text-[#9BA3AF] line-through tabular-nums whitespace-nowrap">
                  {originalFeeFormatted}
                </span>
              )}
              <span className="text-[10.5px] lg:text-[11px] text-[#9BA3AF] font-normal whitespace-nowrap">
                one-time
              </span>
            </div>

            {/* Hairline Divider */}
            <div className="w-full h-px bg-white/[0.06] lg:bg-white/[0.08] my-2.5 lg:my-4 xl:my-5" />

            {/* Strictly 3 Core Highlights Only */}
            <ul className="space-y-2 lg:space-y-3 text-[11.5px] lg:text-xs">
              <li className="flex items-center justify-between gap-2">
                <span className="text-[#9BA3AF] whitespace-nowrap">Profit Split</span>
                <span className="text-[#22C55E] font-bold tabular-nums whitespace-nowrap">
                  {spec.rewardsLabel}
                </span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="text-[#9BA3AF] whitespace-nowrap">Loss Limit</span>
                <span className="text-white font-semibold tabular-nums whitespace-nowrap">
                  {lossLimitFormatted}
                </span>
              </li>
              <li className="flex items-center justify-between gap-2">
                <span className="text-[#9BA3AF] whitespace-nowrap">Payout</span>
                <span
                  data-testid={`card-payout-cycle-${spec.size}`}
                  className={`bft-addon-value bft-package-payout font-semibold whitespace-nowrap lg:min-w-[46px] lg:text-right ${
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
              onStartNow(spec, idx);
            }}
            className={`bft-package-cta mt-3.5 lg:mt-5 w-full py-2 lg:py-2.5 px-3 lg:px-4 rounded-lg lg:rounded-xl active:scale-[0.98] font-bold text-xs sm:text-[13px] transition-colors duration-150 lg:transition-transform cursor-pointer whitespace-nowrap ${
              spec.isBestValue || isActive
                ? 'bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A]'
                : 'bg-[#171B23] hover:bg-[#22C55E] text-white hover:text-[#05120A] border border-white/[0.1] lg:border-white/[0.12] hover:border-[#22C55E]'
            }`}
          >
            Get {capitalDisplay}
          </button>
        </div>
      </div>
    );
  }
);
PricingPackageCard.displayName = 'PricingPackageCard';

const PricingTiersInner: React.FC<PricingTiersProps> = ({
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
  const [mobileSelectedIdx, setMobileSelectedIdx] = useState<number>(1); // $10K Popular default
  const deckRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const desktopActiveIdxRef = useRef<number | null>(null);

  // Keep latest callbacks in refs so memoized cards & sub-components never churn on parent ticks
  const onSelectPackageRef = useRef(onSelectPackage);
  onSelectPackageRef.current = onSelectPackage;
  const onSelectPromoCodeRef = useRef(onSelectPromoCode);
  onSelectPromoCodeRef.current = onSelectPromoCode;
  const onOpenRulesRef = useRef(onOpenRules);
  onOpenRulesRef.current = onOpenRules;
  const dailyAddonRef = useRef(dailyWithdrawalsAddOn);
  dailyAddonRef.current = dailyWithdrawalsAddOn;

  useEffect(() => {
    if (activePromoCode && activePromoCode !== 'NONE') {
      setPromoCodeInput(String(activePromoCode));
      setPromoFeedbackError(null);
    } else if (activePromoCode === 'NONE') {
      setPromoCodeInput((prev) => {
        const currentValid = validatePromoCode(prev);
        return currentValid.valid ? '' : prev;
      });
    }
  }, [activePromoCode]);

  const activePromoValidation = useMemo(
    () => validatePromoCode(activePromoCode),
    [activePromoCode]
  );
  const effectivePromoCode: PromoCodeType = activePromoValidation.valid
    ? activePromoValidation.code
    : 'NONE';

  const currencyCfg = useMemo(
    () => getCurrencyConfig(selectedCurrency),
    [selectedCurrency]
  );

  // Precompute both Weekly & Daily formatted pricing once per (promo, currency).
  // Toggling Daily Payouts (+30%) performs O(1) lookup with zero math or Intl formatting.
  const dualCycleDeck = useMemo(
    () => buildDualCyclePricingDeck(effectivePromoCode, currencyCfg),
    [effectivePromoCode, currencyCfg]
  );

  const applyDesktopDeckActiveIndex = useCallback((nextIdx: number | null) => {
    desktopActiveIdxRef.current = nextIdx;
    const deckEl = deckRef.current;
    if (deckEl) {
      deckEl.setAttribute('data-has-active', nextIdx !== null ? 'true' : 'false');
    }
    const cards = cardRefs.current;
    for (let i = 0; i < cards.length; i++) {
      const el = cards[i];
      if (!el) continue;
      const isCardActive = nextIdx !== null && i === nextIdx;
      el.setAttribute('data-active', isCardActive ? 'true' : 'false');
      const shift = computeDesktopCardShift(i, nextIdx);
      if (shift) {
        el.setAttribute('data-shift', shift);
      } else {
        el.removeAttribute('data-shift');
      }
    }
  }, []);

  // Preserve desktop hover/focus attributes across add-on or currency updates without React hover state
  useLayoutEffect(() => {
    if (isDesktopViewport() && desktopActiveIdxRef.current !== null) {
      applyDesktopDeckActiveIndex(desktopActiveIdxRef.current);
    }
  }, [dailyWithdrawalsAddOn, selectedCurrency, effectivePromoCode, applyDesktopDeckActiveIndex]);

  const registerCardRef = useCallback((idx: number, el: HTMLDivElement | null) => {
    cardRefs.current[idx] = el;
  }, []);

  const handleSelectCurrency = useCallback((code: PricingCurrencyCode) => {
    soundEngine.playUiClick();
    setSelectedCurrency(code);
    setIsMoreCurrenciesOpen(false);
  }, []);

  const handleToggleMoreCurrencies = useCallback(() => {
    setIsMoreCurrenciesOpen((prev) => !prev);
  }, []);

  const handleToggleGlobalDailyAddon = useCallback((checked: boolean) => {
    soundEngine.playUiClick();
    setDailyWithdrawalsAddOn(checked);
  }, []);

  const handleStartNow = useCallback((spec: BftPricingCardSpec, idx: number) => {
    soundEngine.playCardSelect(idx);
    onSelectPackageRef.current(spec.pkg, dailyAddonRef.current);
  }, []);

  const handleCardEnter = useCallback(
    (idx: number, fromUserGesture: boolean = false) => {
      // Desktop (>= 1024px): update deck/card DOM attributes imperatively -> 0 React re-renders
      if (isDesktopViewport()) {
        if (desktopActiveIdxRef.current !== idx) {
          soundEngine.playCardHover(idx, fromUserGesture);
          applyDesktopDeckActiveIndex(idx);
        }
        return;
      }

      // Mobile (< 1024px): preserve exact existing state behavior untouched
      setActiveCardIndex((prev) => {
        if (prev !== idx) {
          soundEngine.playCardHover(idx, fromUserGesture);
        }
        return idx;
      });
      setMobileSelectedIdx(idx);
    },
    [applyDesktopDeckActiveIndex]
  );

  const handleDeckLeave = useCallback(() => {
    if (isDesktopViewport()) {
      if (desktopActiveIdxRef.current !== null) {
        applyDesktopDeckActiveIndex(null);
      }
      return;
    }
    setActiveCardIndex(null);
  }, [applyDesktopDeckActiveIndex]);

  const handleDeckBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        handleDeckLeave();
      }
    },
    [handleDeckLeave]
  );

  const handleMobileJump = useCallback((idx: number) => {
    soundEngine.playCardHover(idx, true);
    setMobileSelectedIdx(idx);
    setActiveCardIndex(idx);
    const el = cardRefs.current[idx];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, []);

  const handlePromoInputChange = useCallback((val: string) => {
    setPromoCodeInput(val);
    if (!val.trim()) {
      setPromoFeedbackError(null);
      onSelectPromoCodeRef.current('NONE');
    }
  }, []);

  const handleApplyPromoCode = useCallback(
    (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const validation = validatePromoCode(promoCodeInput);
      if (validation.valid) {
        setPromoFeedbackError(null);
        setPromoCodeInput(String(validation.code));
        onSelectPromoCodeRef.current(validation.code);
      } else {
        onSelectPromoCodeRef.current('NONE');
        setPromoFeedbackError(
          validation.isCleared ? null : validation.error || 'Invalid bonus code.'
        );
      }
    },
    [promoCodeInput]
  );

  const handleClearPromoCode = useCallback(() => {
    setPromoCodeInput('');
    setPromoFeedbackError(null);
    onSelectPromoCodeRef.current('NONE');
  }, []);

  const handleOpenRulesClick = useCallback(() => {
    soundEngine.playUiClick();
    onOpenRulesRef.current();
  }, []);

  return (
    <section
      id="pricing"
      data-testid="ftmo-pricing-section"
      className="pt-8 pb-10 md:pt-20 md:pb-24 relative bg-[#07080A] border-b border-white/[0.08] overflow-x-clip select-none font-sans"
    >
      <div className="relative max-w-[1380px] mx-auto px-3 sm:px-6 lg:px-8 z-10 min-w-0">
        {/* Clean Minimal Section Header */}
        <PricingSectionHeader />

        {/* Compact Controls Bar */}
        <div className="border-y border-white/[0.07] md:border-white/[0.08] py-2 md:py-3 mb-3 md:mb-10 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2 md:gap-3 relative z-30">
          {/* Left: Currencies & Daily Payout Add-On */}
          <div className="flex flex-wrap items-center gap-1.5 md:gap-2 relative">
            <PricingCurrencyControls
              selectedCurrency={selectedCurrency}
              isMoreCurrenciesOpen={isMoreCurrenciesOpen}
              onSelectCurrency={handleSelectCurrency}
              onToggleMoreCurrencies={handleToggleMoreCurrencies}
            />

            <span aria-hidden="true" className="hidden sm:inline-block h-4 w-px bg-white/10 mx-1" />

            <PricingDailyAddonToggle
              checked={dailyWithdrawalsAddOn}
              onToggle={handleToggleGlobalDailyAddon}
            />
          </div>

          {/* Right: Bonus Code Form */}
          <PricingPromoForm
            promoCodeInput={promoCodeInput}
            promoFeedbackError={promoFeedbackError}
            isPromoValid={activePromoValidation.valid}
            validPromoCode={activePromoValidation.code}
            discountPercent={activePromoValidation.discountPercent}
            onInputChange={handlePromoInputChange}
            onSubmit={handleApplyPromoCode}
            onClear={handleClearPromoCode}
          />
        </div>

        {/* Mobile Quick Capital Tier Selector (Above Cards for Fast Thumb Access) */}
        <div
          data-testid="mobile-pricing-tier-strip"
          className="flex lg:hidden items-center justify-between gap-1 bg-[#0E1117] rounded-lg p-1 mb-2 overflow-x-auto no-scrollbar"
        >
          {dualCycleDeck.map((vm, idx) => {
            const selected = mobileSelectedIdx === idx;
            return (
              <button
                key={`tier-jump-${vm.spec.size}`}
                type="button"
                onClick={() => handleMobileJump(idx)}
                className={`flex-1 min-w-[46px] py-1 px-1.5 rounded-md text-[11px] font-semibold tabular-nums transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                  selected
                    ? 'bg-[#22C55E]/15 text-[#22C55E]'
                    : 'text-[#8B94A3] hover:text-white'
                }`}
              >
                {vm.capitalDisplay}
              </button>
            );
          })}
        </div>

        {/* Compact Overlapping Horizontal Card Row (Desktop) / Smooth Snap Scroll (Mobile) */}
        <div
          ref={deckRef}
          data-testid="ftmo-pricing-cards-grid"
          data-has-active={activeCardIndex !== null ? 'true' : 'false'}
          data-addon-active={dailyWithdrawalsAddOn ? 'true' : 'false'}
          onMouseLeave={handleDeckLeave}
          onBlur={handleDeckBlur}
          className="bft-packages-deck flex items-stretch lg:justify-center overflow-x-auto lg:overflow-x-visible snap-x snap-mandatory gap-2.5 lg:gap-0 px-3 lg:px-2 -mx-3 lg:mx-auto lg:w-full lg:max-w-[1240px] py-2 md:py-10"
        >
          {dualCycleDeck.map((vm, idx) => {
            const cycle = dailyWithdrawalsAddOn ? vm.daily : vm.weekly;
            return (
              <PricingPackageCard
                key={`${vm.spec.tier}-${vm.spec.size}`}
                idx={idx}
                spec={vm.spec}
                isActive={activeCardIndex === idx}
                shiftState={computeDesktopCardShift(idx, activeCardIndex)}
                isDailyEnabled={dailyWithdrawalsAddOn}
                capitalDisplay={vm.capitalDisplay}
                finalFeeFormatted={cycle.finalFeeFormatted}
                originalFeeFormatted={cycle.originalFeeFormatted}
                hasPromoDiscount={cycle.hasPromoDiscount}
                lossLimitFormatted={vm.lossLimitFormatted}
                payoutLabel={cycle.payoutLabel}
                onEnter={handleCardEnter}
                onStartNow={handleStartNow}
                registerCardRef={registerCardRef}
              />
            );
          })}
        </div>

        {/* Quiet Single-Line Link to Detailed Rules & Agreement */}
        <PricingRulesFooter onOpenRules={handleOpenRulesClick} />
      </div>
    </section>
  );
};

export const PricingTiers = React.memo(
  PricingTiersInner,
  (prev, next) => prev.activePromoCode === next.activePromoCode
);
PricingTiers.displayName = 'PricingTiers';
