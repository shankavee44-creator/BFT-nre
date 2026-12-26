import { PromoCodeType } from '../types';
import { calculateDiscountedPrice } from './propRules';
import {
  BftPricingCardSpec,
  CurrencyConfig,
  formatFtmoCurrencyAmount,
  getUnifiedChallengeCards,
} from './ftmoPricingCatalog';

export interface PricingCycleDisplay {
  finalFeeFormatted: string;
  originalFeeFormatted: string;
  hasPromoDiscount: boolean;
  payoutLabel: 'Weekly' | 'Daily';
}

export interface DualCyclePricingCardViewModel {
  spec: BftPricingCardSpec;
  capitalDisplay: string;
  lossLimitFormatted: string;
  weekly: PricingCycleDisplay;
  daily: PricingCycleDisplay;
}

export function formatCompactCapitalAmount(amount: number, symbol: string): string {
  if (amount >= 1000) {
    return `${symbol}${Math.round(amount / 1000)}K`;
  }
  return `${symbol}${Math.round(amount)}`;
}

/**
 * Pure shift-state calculator for the desktop overlapping card deck.
 * Returns undefined for the active card or when no card is active.
 */
export function computeDesktopCardShift(
  index: number,
  activeIndex: number | null
): string | undefined {
  if (activeIndex === null || index === activeIndex) return undefined;
  const delta = index - activeIndex;
  const distance = Math.min(3, Math.abs(delta));
  return delta < 0 ? `left-${distance}` : `right-${distance}`;
}

export function computeDesktopCardShiftMap(
  cardCount: number,
  activeIndex: number | null
): Array<string | undefined> {
  const result: Array<string | undefined> = new Array(cardCount);
  for (let i = 0; i < cardCount; i++) {
    result[i] = computeDesktopCardShift(i, activeIndex);
  }
  return result;
}

/**
 * Precomputes both Weekly (standard) and Daily (+30% add-on) formatted price models
 * once per (promoCode, currencyCfg) so toggling the Daily Withdrawal Add-On performs
 * an O(1) reference swap with zero recalculation or currency formatting work.
 */
export function buildDualCyclePricingDeck(
  effectivePromoCode: PromoCodeType,
  currencyCfg: CurrencyConfig
): DualCyclePricingCardViewModel[] {
  const sortedBaseCards = [...getUnifiedChallengeCards(effectivePromoCode, false)].sort(
    (a, b) => a.size - b.size
  );

  return sortedBaseCards.map((spec) => {
    const weeklyPricing = calculateDiscountedPrice(spec.pkg.price, effectivePromoCode, false);
    const dailyPricing = calculateDiscountedPrice(spec.pkg.price, effectivePromoCode, true);

    return {
      spec,
      capitalDisplay: formatCompactCapitalAmount(
        spec.size * currencyCfg.accountMultiplier,
        currencyCfg.accountSymbol
      ),
      lossLimitFormatted: formatFtmoCurrencyAmount(
        spec.size * (spec.maxLossPercent / 100) * currencyCfg.accountMultiplier,
        currencyCfg.accountSymbol
      ),
      weekly: {
        finalFeeFormatted: formatFtmoCurrencyAmount(
          weeklyPricing.totalFinalPrice * currencyCfg.feeMultiplier,
          currencyCfg.feeSymbol
        ),
        originalFeeFormatted: formatFtmoCurrencyAmount(
          weeklyPricing.originalPrice * currencyCfg.feeMultiplier,
          currencyCfg.feeSymbol
        ),
        hasPromoDiscount: weeklyPricing.discountSaved > 0,
        payoutLabel: 'Weekly',
      },
      daily: {
        finalFeeFormatted: formatFtmoCurrencyAmount(
          dailyPricing.totalFinalPrice * currencyCfg.feeMultiplier,
          currencyCfg.feeSymbol
        ),
        originalFeeFormatted: formatFtmoCurrencyAmount(
          dailyPricing.originalPrice * currencyCfg.feeMultiplier,
          currencyCfg.feeSymbol
        ),
        hasPromoDiscount: dailyPricing.discountSaved > 0,
        payoutLabel: 'Daily',
      },
    };
  });
}
