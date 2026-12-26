import React from 'react';
import {
  X,
  AlertTriangle,
  CheckCircle2,
  Wallet,
  ArrowUpRight,
  ShieldCheck,
  Target,
  TrendingDown,
  Timer,
  Layers,
} from 'lucide-react';
import { EvaluationPackage, PromoCodeType, TradingAccount, UserProfile } from '../types';
import { NormalizedPurchaseRecord } from '../config/directDeposit';
import {
  SelfCapitalChallengePurchaseResult,
  executeSelfCapitalChallengePurchase,
  getAccountBadgeDisplayText,
} from '../utils/propRules';

export interface PaymentModalProps {
  packageToBuy?: EvaluationPackage | null;
  purchaseResult?: SelfCapitalChallengePurchaseResult | null;
  persistenceError?: string | null;
  userProfile: UserProfile;
  activePromoCode: PromoCodeType;
  initialDailyWithdrawals?: boolean;
  applyBreachDiscount?: boolean;
  onClose: () => void;
  onOpenDepositModal?: () => void;
  onOpenTerminal?: (accountId?: string) => void;
  onOpenDashboard?: (accountId?: string) => void;
  onSuccess?: (newAccount: TradingAccount, purchaseRecord?: NormalizedPurchaseRecord) => void;
  onPurchaseRecorded?: (purchase: NormalizedPurchaseRecord) => void;
  onCommissionsProcessed?: (params: {
    buyerUserId: string;
    buyerName: string;
    buyerEmail: string;
    packageTier: any;
    packageName: string;
    packagePrice: number;
    referralCodeUsed?: string | null;
  }) => void;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  packageToBuy,
  purchaseResult,
  persistenceError,
  userProfile,
  activePromoCode,
  initialDailyWithdrawals = false,
  applyBreachDiscount = false,
  onClose,
  onOpenDepositModal,
  onOpenTerminal,
  onOpenDashboard,
}) => {
  const effectiveResult: SelfCapitalChallengePurchaseResult | null = React.useMemo(() => {
    if (purchaseResult) return purchaseResult;
    if (!packageToBuy) return null;
    return executeSelfCapitalChallengePurchase({
      pkg: packageToBuy,
      selfCapitalBalance: Number(userProfile?.selfBalance ?? 0),
      promoCode: activePromoCode,
      unlockDailyWithdrawals: initialDailyWithdrawals,
      applyBreachDiscount,
      ownerId: userProfile?.id,
      ownerEmail: userProfile?.email,
    });
  }, [
    purchaseResult,
    packageToBuy,
    userProfile?.selfBalance,
    userProfile?.id,
    userProfile?.email,
    activePromoCode,
    initialDailyWithdrawals,
    applyBreachDiscount,
  ]);

  if (!effectiveResult) return null;

  const dailyEnabled = Boolean(
    effectiveResult.ok
      ? effectiveResult.dailyWithdrawalAddon ??
          effectiveResult.account?.dailyWithdrawalsUnlocked ??
          initialDailyWithdrawals
      : effectiveResult.dailyWithdrawalAddon ?? initialDailyWithdrawals
  );
  const payoutLabel = dailyEnabled ? 'Daily' : 'Weekly';
  const totalFee = Number(
    effectiveResult.ok
      ? effectiveResult.finalPrice ?? effectiveResult.deductedAmount
      : effectiveResult.finalPrice ?? effectiveResult.requiredAmount
  );
  const dailyAddonFee = Number(effectiveResult.dailyAddonFee ?? 0);
  const basePackageFee =
    typeof effectiveResult.basePrice === 'number' && effectiveResult.basePrice > 0
      ? effectiveResult.basePrice
      : Number(Math.max(0, totalFee - dailyAddonFee).toFixed(2));

  // 1. INSUFFICIENT SELF CAPITAL BALANCE VIEW
  if (!effectiveResult.ok) {
    return (
      <div
        data-testid="insufficient-balance-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="insufficient-balance-title"
        className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 overflow-y-auto animate-fadeIn font-sans"
      >
        <div className="relative w-full max-w-md max-h-[92dvh] overflow-y-auto custom-scrollbar my-auto rounded-xl sm:rounded-2xl bg-[#11141A] border border-white/[0.1] shadow-none sm:shadow-2xl">
          {/* Header */}
          <div className="px-4 pt-3.5 pb-3 sm:px-6 sm:pt-5 sm:pb-4 flex items-start justify-between gap-3 sm:gap-4 border-b border-white/[0.08]">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">
                  Self Capital Balance Check
                </span>
                <h3
                  id="insufficient-balance-title"
                  data-testid="insufficient-balance-heading"
                  className="font-display text-lg font-bold text-white tracking-tight"
                >
                  Insufficient Account Balance
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-lg text-[#9BA3AF] hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div className="p-4 sm:p-6 space-y-3.5 sm:space-y-5">
            <p
              data-testid="insufficient-balance-message"
              className="text-xs sm:text-sm text-slate-300 leading-relaxed"
            >
              Your available <strong className="text-white">Self Capital</strong> balance is lower
              than the selected <strong className="text-white">{effectiveResult.packageName}</strong>{' '}
              plan fee. Please deposit funds into your Self Capital account balance first to
              activate this live funded account.
            </p>

            {/* Balance Comparison Card */}
            <div className="rounded-xl bg-[#07080A] border border-white/[0.08] p-3 sm:p-4 space-y-2 sm:space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9BA3AF] font-medium">Selected Funded Plan</span>
                <span className="text-white font-bold">{effectiveResult.packageName}</span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9BA3AF] font-medium">Payout Cycle</span>
                <span
                  data-testid="checkout-payout-cycle"
                  className={`font-bold ${dailyEnabled ? 'text-[#22C55E]' : 'text-white'}`}
                >
                  {payoutLabel}
                </span>
              </div>

              {dailyEnabled && (
                <>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#9BA3AF] font-medium">Base Package</span>
                    <span className="text-slate-200 font-semibold tabular-nums">
                      ${basePackageFee.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#9BA3AF] font-medium">Daily Withdrawal Add-On (+30%)</span>
                    <span
                      data-testid="checkout-daily-addon-fee"
                      className="text-[#22C55E] font-semibold tabular-nums"
                    >
                      +${dailyAddonFee.toFixed(2)}
                    </span>
                  </div>
                </>
              )}

              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9BA3AF] font-medium">Package Price Required</span>
                <span
                  data-testid="insufficient-required-amount"
                  className="text-white font-bold tabular-nums"
                >
                  ${effectiveResult.requiredAmount.toFixed(2)}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-[#9BA3AF] font-medium">Available Self Capital Balance</span>
                <span
                  data-testid="insufficient-available-balance"
                  className="text-rose-400 font-bold tabular-nums"
                >
                  ${effectiveResult.availableBalance.toFixed(2)}
                </span>
              </div>

              <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between text-xs">
                <span className="text-rose-300 font-semibold">Additional Deposit Needed</span>
                <span
                  data-testid="insufficient-shortfall-amount"
                  className="text-rose-300 font-bold text-sm tabular-nums"
                >
                  ${effectiveResult.shortfallAmount.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Guidance Note */}
            <div className="rounded-xl bg-[#171B23] border border-white/[0.08] p-3.5 flex items-start gap-2.5 text-xs text-slate-300">
              <Wallet className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
              <span>
                Deposit via automated crypto gateways into your{' '}
                <strong className="text-white">Self Capital</strong> balance, then click{' '}
                <strong className="text-[#22C55E]">Start now</strong> on your preferred package to
                activate immediately.
              </span>
            </div>

            {/* Actions */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
              <button
                type="button"
                data-testid="deposit-self-capital-btn"
                onClick={() => {
                  onClose();
                  onOpenDepositModal?.();
                }}
                className="flex-1 py-3 px-4 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Wallet className="w-4 h-4" />
                <span>Deposit to Self Capital</span>
              </button>
              <button
                type="button"
                data-testid="close-insufficient-balance-btn"
                onClick={onClose}
                className="py-3 px-4 rounded-xl bg-[#171B23] hover:bg-white/[0.12] border border-white/[0.08] text-slate-300 hover:text-white font-semibold text-xs sm:text-sm transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. CHALLENGE ACCOUNT IMMEDIATELY ACTIVATED VIEW
  const badgeLabel = getAccountBadgeDisplayText(effectiveResult.account);

  return (
    <div
      data-testid="challenge-activated-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="challenge-activated-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/85 overflow-y-auto animate-fadeIn font-sans"
    >
      <div className="relative w-full max-w-lg max-h-[92dvh] overflow-y-auto custom-scrollbar my-auto rounded-xl sm:rounded-2xl bg-[#11141A] border border-white/[0.1] shadow-none sm:shadow-2xl">
        {/* Header */}
        <div className="px-4 pt-3.5 pb-3 sm:px-6 sm:pt-5 sm:pb-4 flex items-start justify-between gap-3 sm:gap-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E] shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#22C55E]">
                  Instant Self Capital Activation
                </span>
                <span
                  data-testid="activated-challenge-badge"
                  className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/35 text-rose-300 text-[10px] font-bold tracking-wide"
                >
                  {badgeLabel}
                </span>
              </div>
              <h3
                id="challenge-activated-title"
                data-testid="challenge-activated-heading"
                className="font-display text-lg font-bold text-white tracking-tight mt-0.5"
              >
                Direct Live Funded Activated
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[#9BA3AF] hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 space-y-3.5 sm:space-y-5">
          <p
            data-testid="challenge-activated-message"
            className="text-xs sm:text-sm text-slate-300 leading-relaxed"
          >
            {effectiveResult.message}
          </p>

          {persistenceError && (
            <div
              role="alert"
              data-testid="supabase-sync-error-banner"
              className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 sm:p-3.5 flex items-start gap-2.5 text-xs text-rose-200"
            >
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-0.5">
                <div className="font-bold text-rose-300">Cloud Sync Warning</div>
                <div className="text-rose-200/90 break-words leading-relaxed">
                  {persistenceError}
                </div>
              </div>
            </div>
          )}

          {/* Self Capital Deduction & New Challenge Summary */}
          <div className="rounded-xl bg-[#07080A] border border-white/[0.08] p-3 sm:p-4 space-y-2 sm:space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9BA3AF] font-medium">Activated Package</span>
              <span className="text-white font-bold">{effectiveResult.packageName}</span>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9BA3AF] font-medium">Account Tier Badge</span>
              <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/35 text-rose-300 text-[11px] font-bold">
                {badgeLabel}
              </span>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9BA3AF] font-medium">Payout Cycle</span>
              <span
                data-testid="checkout-payout-cycle"
                className={`font-bold ${dailyEnabled ? 'text-[#22C55E]' : 'text-white'}`}
              >
                {payoutLabel}
              </span>
            </div>

            {dailyEnabled && (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#9BA3AF] font-medium">Base Package</span>
                  <span className="text-slate-200 font-semibold tabular-nums">
                    ${basePackageFee.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#9BA3AF] font-medium">Daily Withdrawal Add-On (+30%)</span>
                  <span
                    data-testid="checkout-daily-addon-fee"
                    className="text-[#22C55E] font-semibold tabular-nums"
                  >
                    +${dailyAddonFee.toFixed(2)}
                  </span>
                </div>
              </>
            )}

            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9BA3AF] font-medium">Live Funded Starting Capital</span>
              <span
                data-testid="activated-challenge-capital"
                className="text-[#22C55E] font-bold text-sm tabular-nums"
              >
                ${effectiveResult.packageSize.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>

            <div className="pt-2.5 border-t border-white/[0.08] flex items-center justify-between text-xs">
              <span className="text-[#9BA3AF] font-medium">Deducted from Self Capital</span>
              <span
                data-testid="activated-deducted-amount"
                className="text-slate-200 font-bold tabular-nums"
              >
                -${effectiveResult.deductedAmount.toFixed(2)}
              </span>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-[#9BA3AF] font-medium">Remaining Self Capital Balance</span>
              <span
                data-testid="activated-remaining-self-capital"
                className="text-[#22C55E] font-bold tabular-nums"
              >
                ${effectiveResult.remainingSelfCapital.toFixed(2)}
              </span>
            </div>
          </div>

          {/* Direct Live Funded Rules Quick Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-xl bg-[#07080A] border border-white/[0.08] p-2.5 text-center">
              <div className="flex items-center justify-center gap-1 text-[10px] text-[#9BA3AF] font-semibold">
                <Target className="w-3 h-3 text-[#22C55E]" />
                <span>Profit Target</span>
              </div>
              <div className="text-xs font-bold text-white mt-1">None</div>
            </div>
            <div className="rounded-xl bg-[#07080A] border border-white/[0.08] p-2.5 text-center">
              <div className="flex items-center justify-center gap-1 text-[10px] text-[#9BA3AF] font-semibold">
                <TrendingDown className="w-3 h-3 text-rose-400" />
                <span>Max Loss</span>
              </div>
              <div className="text-xs font-bold text-rose-300 mt-1">12%</div>
            </div>
            <div className="rounded-xl bg-[#07080A] border border-white/[0.08] p-2.5 text-center">
              <div className="flex items-center justify-center gap-1 text-[10px] text-[#9BA3AF] font-semibold">
                <Layers className="w-3 h-3 text-slate-300" />
                <span>Max Risk</span>
              </div>
              <div className="text-xs font-bold text-white mt-1">2% Capital</div>
            </div>
            <div className="rounded-xl bg-[#07080A] border border-white/[0.08] p-2.5 text-center">
              <div className="flex items-center justify-center gap-1 text-[10px] text-[#9BA3AF] font-semibold">
                <Timer className="w-3 h-3 text-[#22C55E]" />
                <span>Reward Split</span>
              </div>
              <div
                data-testid="activated-reward-split"
                className="text-xs font-bold text-[#22C55E] mt-1"
              >
                90% / {payoutLabel}
              </div>
            </div>
          </div>

          {/* CTA Buttons */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
            <button
              type="button"
              data-testid="open-activated-challenge-terminal-btn"
              onClick={() => {
                const accId = effectiveResult.account.id;
                onClose();
                onOpenTerminal?.(accId);
              }}
              className="flex-1 py-3 px-4 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <span>Trade Now in Terminal</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-testid="view-activated-challenge-dashboard-btn"
              onClick={() => {
                const accId = effectiveResult.account.id;
                onClose();
                onOpenDashboard?.(accId);
              }}
              className="py-3 px-4 rounded-xl bg-[#171B23] hover:bg-white/[0.1] border border-white/[0.12] text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-[#22C55E]" />
              <span>Funded Dashboard</span>
            </button>
            <button
              type="button"
              data-testid="close-challenge-activated-btn"
              onClick={onClose}
              className="py-3 px-3.5 rounded-xl bg-[#171B23] hover:bg-white/[0.12] border border-white/[0.08] text-[#9BA3AF] hover:text-white font-semibold text-xs sm:text-sm transition cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
