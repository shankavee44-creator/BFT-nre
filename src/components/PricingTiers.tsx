import React, { useEffect, useState } from 'react';
import {
  Info,
  Calendar,
  Timer,
  Banknote,
  Target,
  TrendingDown,
  Plus,
  ShieldCheck,
  CalendarClock,
  ShieldAlert,
  Layers,
  Tag,
  X,
  CheckCircle2,
} from 'lucide-react';
import { EvaluationPackage, PromoCodeType } from '../types';
import { PROMO_CODES, validatePromoCode } from '../utils/propRules';
import {
  PricingCurrencyCode,
  PRICING_CURRENCIES,
  getCurrencyConfig,
  getUnifiedChallengeCards,
  formatFtmoCurrencyAmount,
  formatMetricValue,
  BftPricingCardSpec,
} from '../utils/ftmoPricingCatalog';

interface PricingTiersProps {
  activePromoCode: PromoCodeType;
  onSelectPromoCode: (code: PromoCodeType) => void;
  onSelectPackage: (pkg: EvaluationPackage, unlockDailyWithdrawals?: boolean) => void;
  onOpenRules: () => void;
}

const UsFlagCircle: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-4 h-4 rounded-full shrink-0 overflow-hidden" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#ffffff" />
    <path
      d="M0 3h24v2H0zm0 4h24v2H0zm0 4h24v2H0zm0 4h24v2H0zm0 4h24v2H0z"
      fill="#d80027"
    />
    <rect width="12" height="12" fill="#0052b4" />
    <circle cx="4" cy="4" r="0.9" fill="#ffffff" />
    <circle cx="8" cy="4" r="0.9" fill="#ffffff" />
    <circle cx="6" cy="6.5" r="0.9" fill="#ffffff" />
    <circle cx="4" cy="9" r="0.9" fill="#ffffff" />
    <circle cx="8" cy="9" r="0.9" fill="#ffffff" />
  </svg>
);

const EuFlagCircle: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-4 h-4 rounded-full shrink-0 overflow-hidden" aria-hidden="true">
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
  <svg viewBox="0 0 24 24" className="w-4 h-4 rounded-full shrink-0 overflow-hidden" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#012169" />
    <path d="M0 0L24 24M24 0L0 24" stroke="#ffffff" strokeWidth="4" />
    <path d="M0 0L24 24M24 0L0 24" stroke="#c8102e" strokeWidth="2" />
    <path d="M12 0V24M0 12H24" stroke="#ffffff" strokeWidth="6" />
    <path d="M12 0V24M0 12H24" stroke="#c8102e" strokeWidth="3.5" />
  </svg>
);

const DiscountPercentBadge: React.FC = () => (
  <span
    className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#22C55E] text-[#05120A] text-[10px] font-black shrink-0"
    aria-hidden="true"
  >
    %
  </span>
);

export const PricingTiers: React.FC<PricingTiersProps> = ({
  activePromoCode,
  onSelectPromoCode,
  onSelectPackage,
  onOpenRules,
}) => {
  const [selectedCurrency, setSelectedCurrency] = useState<PricingCurrencyCode>('USD');
  const [showNumbers, setShowNumbers] = useState<boolean>(true);
  const [isMoreCurrenciesOpen, setIsMoreCurrenciesOpen] = useState<boolean>(false);
  const [dailyWithdrawalsAddOn, setDailyWithdrawalsAddOn] = useState<boolean>(false);
  const [promoCodeInput, setPromoCodeInput] = useState<string>(
    activePromoCode && activePromoCode !== 'NONE' ? String(activePromoCode) : ''
  );
  const [promoFeedbackError, setPromoFeedbackError] = useState<string | null>(null);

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
  const cards = getUnifiedChallengeCards(effectivePromoCode, dailyWithdrawalsAddOn);

  const handleStartNow = (spec: BftPricingCardSpec) => {
    onSelectPackage(spec.pkg, dailyWithdrawalsAddOn);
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
  const activePromoInfo =
    effectivePromoCode && effectivePromoCode !== 'NONE' && PROMO_CODES[effectivePromoCode]
      ? PROMO_CODES[effectivePromoCode]
      : null;

  return (
    <section
      id="pricing"
      data-testid="ftmo-pricing-section"
      className="pt-14 pb-20 md:pt-20 md:pb-28 relative bg-[#07080A] border-b border-white/[0.08] overflow-x-clip select-none font-sans"
    >
      <div className="relative max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 z-10 min-w-0">
        <div className="relative flex flex-col items-center text-center pb-10">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#22C55E] mb-3">
            Direct Live Funded Accounts
          </div>

          <h2
            data-testid="pricing-main-heading"
            className="font-display text-3xl sm:text-5xl font-bold text-white tracking-[-0.025em] leading-[1.12] text-balance"
          >
            Choose Your Live Capital Allocation
          </h2>
          <p className="text-[#9BA3AF] text-sm sm:text-base mt-3 font-normal leading-relaxed max-w-2xl">
            Start directly as a <strong className="text-[#F5F7FA] font-semibold">Live Funded account from $5,000 up to $200,000</strong> with no challenge, no profit target, a 12% max loss limit, 2% max risk &amp; open position, and a 90% reward split.
          </p>

          {/* Clean Criteria Line */}
          <div
            data-testid="unified-challenge-badge"
            className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-slate-300 font-medium"
          >
            <span className="text-[#22C55E] font-semibold">Direct Live Funded</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>No Profit Target</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>12% Max Loss Limit</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>No Min Trading Days</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="text-white font-semibold">90% Reward Split</span>
          </div>
        </div>

        {/* Filter & Controls Toolbar */}
        <div className="border-y border-white/[0.08] py-3.5 mb-8 flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-4 relative z-20">
          {/* Left: USD, EUR, GBP, More + Daily Add-on */}
          <div className="flex flex-wrap items-center gap-2 relative">
            {primaryCurrencies.map((curr) => {
              const isActive = selectedCurrency === curr.code;
              return (
                <button
                  key={curr.code}
                  type="button"
                  data-testid={`currency-pill-${curr.code}`}
                  onClick={() => {
                    setSelectedCurrency(curr.code);
                    setIsMoreCurrenciesOpen(false);
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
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

            {/* More Currencies Popover Button */}
            <div className="relative">
              <button
                type="button"
                data-testid="currency-pill-more"
                aria-expanded={isMoreCurrenciesOpen}
                onClick={() => setIsMoreCurrenciesOpen((prev) => !prev)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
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
                  className="absolute right-0 sm:left-0 sm:right-auto top-11 z-30 w-56 sm:w-60 rounded-xl bg-[#11141A] border border-white/[0.12] shadow-2xl p-3 space-y-2.5"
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

            {/* Daily Withdrawals (+30%) Add-On Toggle */}
            <label
              data-testid="daily-withdrawals-addon-label"
              className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                dailyWithdrawalsAddOn
                  ? 'bg-[#22C55E]/15 border-[#22C55E]/45 text-[#22C55E]'
                  : 'bg-[#11141A] border-white/[0.08] text-slate-300 hover:text-white'
              }`}
            >
              <input
                type="checkbox"
                checked={dailyWithdrawalsAddOn}
                onChange={(e) => setDailyWithdrawalsAddOn(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-[#22C55E] cursor-pointer"
              />
              <CalendarClock className="w-3.5 h-3.5 shrink-0" />
              <span>Daily Withdrawals (+30%)</span>
            </label>

            <span className="px-3 py-1.5 text-[11px] font-medium text-[#9BA3AF] whitespace-nowrap">
              Standard: Weekly (Every 7 Days)
            </span>
          </div>

          {/* Right: Bonus Code Entry + Show Numbers Switch */}
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 sm:gap-4">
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
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#22C55E] text-[11px] font-semibold whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{activePromoValidation.code} ({activePromoValidation.discountPercent}% OFF)</span>
                </span>
              )}

              {!activePromoValidation.valid && promoFeedbackError && (
                <span
                  data-testid="promo-code-status"
                  className="text-rose-400 text-[11px] font-semibold whitespace-nowrap"
                >
                  {promoFeedbackError}
                </span>
              )}
            </form>

            <button
              type="button"
              role="switch"
              aria-checked={showNumbers}
              data-testid="toggle-show-numbers"
              onClick={() => setShowNumbers((prev) => !prev)}
              className="flex items-center gap-2.5 cursor-pointer group whitespace-nowrap shrink-0"
            >
              <span
                className={`w-10 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                  showNumbers ? 'bg-[#22C55E] justify-end' : 'bg-[#232833] justify-start'
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-white shadow-sm transition-transform" />
              </span>
              <span className="text-xs sm:text-[13px] font-semibold text-white group-hover:text-slate-200">
                Show Numbers
              </span>
            </button>
          </div>
        </div>

        {/* Main 6-Column Pricing Grid */}
        <div
          data-testid="ftmo-pricing-cards-grid"
          className="bft-packages-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[175px_repeat(6,minmax(0,1fr))] gap-4 xl:gap-2.5 items-stretch"
        >
          {/* Left Labels Column (Desktop XL) */}
          <div className="hidden xl:flex flex-col justify-between pr-1">
            <div>
              <div className="h-[108px]" />
              <div className="py-3 space-y-0">
                <div className="h-[46px] flex items-center gap-2 text-slate-300 text-[12.5px] font-semibold">
                  <Target className="w-4 h-4 text-[#22C55E] shrink-0" />
                  <span className="border-b border-dotted border-slate-600 pb-0.5">
                    Profit Target
                  </span>
                </div>

                <div className="h-[38px] flex items-center gap-2 text-slate-300 text-[12.5px] font-semibold">
                  <TrendingDown className="w-4 h-4 text-rose-400 shrink-0" />
                  <span className="border-b border-dotted border-slate-600 pb-0.5">
                    Max Loss Limit
                  </span>
                </div>

                <div className="h-[38px] flex items-center gap-2 text-slate-300 text-[12.5px] font-semibold">
                  <ShieldAlert className="w-4 h-4 text-[#9BA3AF] shrink-0" />
                  <span className="border-b border-dotted border-slate-600 pb-0.5">
                    Max Risk
                  </span>
                </div>

                <div className="h-[38px] flex items-center gap-2 text-slate-300 text-[12.5px] font-semibold">
                  <Layers className="w-4 h-4 text-[#9BA3AF] shrink-0" />
                  <span className="border-b border-dotted border-slate-600 pb-0.5">
                    Max Open Position
                  </span>
                </div>

                <div className="h-[38px] flex items-center gap-2 text-slate-300 text-[12.5px] font-semibold">
                  <Timer className="w-4 h-4 text-[#22C55E] shrink-0" />
                  <span className="border-b border-dotted border-slate-600 pb-0.5">
                    Min Trading Days
                  </span>
                </div>

                <div className="h-[38px] flex items-center gap-2 text-slate-300 text-[12.5px] font-semibold">
                  <ShieldCheck className="w-4 h-4 text-[#9BA3AF] shrink-0" />
                  <span className="border-b border-dotted border-slate-600 pb-0.5">
                    Trades / Asset
                  </span>
                </div>

                <div className="h-[38px] flex items-center gap-2 text-slate-300 text-[12.5px] font-semibold">
                  <Calendar className="w-4 h-4 text-[#9BA3AF] shrink-0" />
                  <span className="border-b border-dotted border-slate-600 pb-0.5">
                    Withdrawals
                  </span>
                </div>

                <div className="h-[38px] flex items-center gap-2 text-slate-300 text-[12.5px] font-semibold">
                  <Banknote className="w-4 h-4 text-[#22C55E] shrink-0" />
                  <span className="border-b border-dotted border-slate-600 pb-0.5">
                    Reward Split
                  </span>
                </div>
              </div>
            </div>

            <div>
              <div className="h-[126px] flex flex-col justify-center pr-2">
                <span className="text-xs text-[#9BA3AF] font-medium leading-relaxed">
                  One-time fee
                  <br />
                  {dailyWithdrawalsAddOn
                    ? '(+30% Daily Payouts Add-on)'
                    : activePromoInfo
                    ? `(${activePromoInfo.code}: ${activePromoInfo.label})`
                    : '(Direct Live Funded)'}
                </span>
              </div>
              <div className="h-[74px] mt-3" />
            </div>
          </div>

          {/* 6 Unified Pricing Cards */}
          {cards.map((spec) => {
            const formattedAccountSize = formatFtmoCurrencyAmount(
              spec.size * currencyCfg.accountMultiplier,
              currencyCfg.accountSymbol
            );

            const profitTargetText = formatMetricValue({
              size: spec.size,
              percent: spec.phase1TargetPercent,
              showNumbers,
              accountSymbol: currencyCfg.accountSymbol,
              accountMultiplier: currencyCfg.accountMultiplier,
            });

            const maxLossText = formatMetricValue({
              size: spec.size,
              percent: spec.maxLossPercent,
              showNumbers,
              accountSymbol: currencyCfg.accountSymbol,
              accountMultiplier: currencyCfg.accountMultiplier,
            });

            const maxRiskText = formatMetricValue({
              size: spec.size,
              percent: spec.maxRiskPerTradePercent,
              showNumbers,
              accountSymbol: currencyCfg.accountSymbol,
              accountMultiplier: currencyCfg.accountMultiplier,
            });

            const finalFeeFormatted = formatFtmoCurrencyAmount(
              spec.finalPriceUsd * currencyCfg.feeMultiplier,
              currencyCfg.feeSymbol
            );

            const originalFeeFormatted = formatFtmoCurrencyAmount(
              spec.originalPriceUsd * currencyCfg.feeMultiplier,
              currencyCfg.feeSymbol
            );

            const avgRewardFormatted = formatFtmoCurrencyAmount(
              spec.avgRewardUsd * currencyCfg.feeMultiplier,
              currencyCfg.feeSymbol
            );

            const hasPromoDiscount = spec.discountSavedUsd > 0;

            return (
              <div
                key={`${spec.tier}-${spec.size}`}
                data-testid={`pricing-column-${spec.size}`}
                data-best-value={spec.isBestValue ? 'true' : 'false'}
                className="bft-package-card flex flex-col justify-between"
              >
                {/* Upper Main Matte Dark Card */}
                <div
                  className={`bft-package-card-surface relative rounded-2xl flex-1 flex flex-col justify-between transition-colors ${
                    spec.isBestValue
                      ? 'bg-[#11141A] border border-[#22C55E]/55'
                      : 'bg-[#11141A] border border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  {spec.isBestValue && (
                    <div
                      data-testid="best-value-badge"
                      className="absolute -top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-0.5 rounded-full bg-[#22C55E] text-[#05120A] text-[10.5px] font-bold tracking-wide whitespace-nowrap"
                    >
                      Popular
                    </div>
                  )}

                  <div>
                    {/* Account Size Header */}
                    <div className="relative z-10 h-[108px] flex flex-col items-center justify-center px-3 text-center">
                      <span className="text-[11px] text-[#9BA3AF] font-medium uppercase tracking-wider mb-1">
                        Direct Live
                      </span>
                      <div
                        data-testid={`card-account-size-${spec.size}`}
                        className="font-display text-xl sm:text-2xl font-bold text-white tracking-tight tabular-nums"
                      >
                        {formattedAccountSize}
                      </div>
                      <div className="w-full border-b border-white/[0.08] mt-4" />
                    </div>

                    {/* 8 Metric Rows */}
                    <div className="relative z-10 px-4 py-3 space-y-0">
                      <div
                        data-testid={`card-profit-target-${spec.size}`}
                        className="h-[46px] flex items-center justify-between xl:justify-start"
                      >
                        <span className="xl:hidden text-xs text-[#9BA3AF] font-medium">
                          Profit Target
                        </span>
                        <span className="text-xs font-semibold text-[#22C55E] tabular-nums">
                          {spec.phase1TargetPercent > 0 ? profitTargetText : 'None'}
                        </span>
                      </div>

                      <div
                        data-testid={`card-max-loss-${spec.size}`}
                        className="h-[38px] flex items-center justify-between xl:justify-start"
                      >
                        <span className="xl:hidden text-xs text-[#9BA3AF] font-medium">
                          Max Loss Limit
                        </span>
                        <span className="text-xs font-semibold text-rose-300 tabular-nums">
                          {maxLossText}
                        </span>
                      </div>

                      <div
                        data-testid={`card-max-risk-${spec.size}`}
                        className="h-[38px] flex items-center justify-between xl:justify-start"
                      >
                        <span className="xl:hidden text-xs text-[#9BA3AF] font-medium">
                          Max Risk
                        </span>
                        <span className="text-xs font-medium text-slate-200 tabular-nums">
                          {maxRiskText}
                        </span>
                      </div>

                      <div
                        data-testid={`card-combined-risk-${spec.size}`}
                        className="h-[38px] flex items-center justify-between xl:justify-start"
                      >
                        <span className="xl:hidden text-xs text-[#9BA3AF] font-medium">
                          Max Open Position
                        </span>
                        <span className="text-xs font-medium text-slate-200 tabular-nums">
                          {maxRiskText}
                        </span>
                      </div>

                      <div
                        data-testid={`card-min-days-${spec.size}`}
                        className="h-[38px] flex items-center justify-between xl:justify-start"
                      >
                        <span className="xl:hidden text-xs text-[#9BA3AF] font-medium">
                          Min Trading Days
                        </span>
                        <span className="text-xs font-semibold text-[#22C55E]">
                          {spec.minTradingDaysLabel}
                        </span>
                      </div>

                      <div className="h-[38px] flex items-center justify-between xl:justify-start">
                        <span className="xl:hidden text-xs text-[#9BA3AF] font-medium">
                          Trades / Asset
                        </span>
                        <span className="text-xs font-medium text-slate-200">
                          Max 1 / Asset
                        </span>
                      </div>

                      <div className="h-[38px] flex items-center justify-between xl:justify-start">
                        <span className="xl:hidden text-xs text-[#9BA3AF] font-medium">
                          Withdrawals
                        </span>
                        <span className="text-xs font-medium text-slate-200">
                          {dailyWithdrawalsAddOn ? 'Daily (+30%)' : 'Weekly (Every 7d)'}
                        </span>
                      </div>

                      <div className="h-[38px] flex items-center justify-between xl:justify-start">
                        <span className="xl:hidden text-xs text-[#9BA3AF] font-medium">
                          Reward Split
                        </span>
                        <span className="text-xs font-bold text-[#22C55E]">
                          {spec.rewardsLabel}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Card Footer: Price + Clean Green CTA */}
                  <div className="relative z-10 px-4 pb-5 pt-1 h-[126px] flex flex-col justify-end">
                    <div className="w-full border-t border-white/[0.08] mb-3.5" />

                    <div
                      data-testid={`card-fee-${spec.size}`}
                      className="flex items-center justify-center gap-1.5 mb-3 h-7"
                    >
                      {hasPromoDiscount && <DiscountPercentBadge />}
                      <span
                        className={`text-lg sm:text-xl font-bold leading-none pb-0.5 tabular-nums ${
                          spec.isBestValue ? 'text-[#22C55E]' : 'text-white'
                        }`}
                      >
                        {finalFeeFormatted}
                      </span>
                      {hasPromoDiscount && (
                        <span className="text-[11px] font-medium text-[#9BA3AF] line-through tabular-nums">
                          {originalFeeFormatted}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      data-testid={`start-now-btn-${spec.size}`}
                      onClick={() => handleStartNow(spec)}
                      className={`w-full py-2.5 px-3 rounded-xl active:scale-[0.99] font-bold text-xs sm:text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                        spec.isBestValue
                          ? 'bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A]'
                          : 'bg-[#171B23] hover:bg-[#22C55E] text-white hover:text-[#05120A] border border-white/[0.12] hover:border-[#22C55E]'
                      }`}
                    >
                      Start now
                    </button>
                  </div>
                </div>

                {/* Detached Bottom Footer Card: Avg. Reward */}
                <div
                  data-testid={`avg-reward-card-${spec.size}`}
                  className="bft-package-subcard mt-3 h-[74px] rounded-xl bg-[#11141A] border border-white/[0.08] px-3 py-2.5 flex flex-col items-center justify-center text-center"
                >
                  <span className="text-white text-xs font-bold tabular-nums mb-1">
                    {avgRewardFormatted}
                  </span>
                  <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-[#9BA3AF]">
                    <span>Avg. Reward</span>
                    <Info className="w-3 h-3 text-[#9BA3AF] shrink-0" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Summary Rule Bar */}
        <div className="mt-10 p-5 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E] shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-semibold text-white">
                Direct Live Funded Risk Rules (Immediate Hard Breach on Violation)
              </div>
              <div className="text-[11px] sm:text-xs text-[#9BA3AF] leading-relaxed mt-0.5">
                <strong className="text-white">No Profit Target</strong> ·{' '}
                <strong className="text-white">No Min Trading Days</strong> ·{' '}
                Max <strong className="text-white">2% Risk &amp; 2% Max Open Position</strong> of capital ·{' '}
                <strong className="text-white">Max 1 open trade per asset</strong> (2nd concurrent trade breaches account) ·{' '}
                <strong className="text-rose-300">12% Max Loss Limit</strong> ·{' '}
                <strong className="text-[#22C55E]">90% Reward Split · Weekly withdrawals every 7 days (+30% for Daily)</strong>.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenRules}
              className="px-4 py-2.5 rounded-xl bg-[#171B23] hover:bg-white/15 border border-white/[0.12] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              Review Trading Rules
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
