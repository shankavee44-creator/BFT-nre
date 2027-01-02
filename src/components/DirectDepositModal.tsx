import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ScopedErrorBoundary } from './ScopedErrorBoundary';
import {
  X,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  Clock,
  Loader2,
  Ticket,
  ArrowRight,
} from 'lucide-react';
import { TradingAccount, UserProfile } from '../types';
import {
  CryptoDepositAccountType,
  NormalizedPurchaseRecord,
} from '../config/directDeposit';
import {
  BFT100_BONUS_CODE,
  validateBft100BonusCode,
  extractProfileBonusState,
  fetchProfileBonusStateFromSupabase,
} from '../utils/depositBonus';
import {
  NowPaymentsCurrencyCode,
  NowPaymentsPaymentResponse,
} from '../utils/nowpaymentsGateway';
import {
  apiCreateNowPaymentsPayment,
  syncNowPaymentsHistory,
} from '../utils/apiClient';
import {
  formatCryptoNetworkLabel,
  isValidNowPaymentsInvoiceData,
} from '../utils/neonUnifiedEngine';
import {
  DEPOSIT_NETWORK_OPTIONS,
  canSubmitDepositForNetwork,
  getNetworkDisplayMeta,
  resolveDepositRequestCurrencies,
  resolveNetworkSwitchState,
  resolveUnavailableCurrencyState,
  selectFirstAvailableDepositNetwork,
} from '../utils/depositModalHelpers';
import { PaymentIcon } from './icons/PaymentLogos';
import { NowPaymentsCheckout } from './NowPaymentsCheckout';
import { DepositHistoryTable } from './DepositHistoryTable';

const QUICK_AMOUNTS = [150, 200, 300, 500];

interface DirectDepositModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeAccount: TradingAccount | null;
  accounts: TradingAccount[];
  userProfile?: UserProfile | null;
  onUpdateProfile?: (profile: UserProfile) => void;
  onSelectAccount: (accountId: string) => void;
  onCreditAccountDeposit: (accountId: string, amountUsdt: number, details?: any) => void;
  onPurchaseRecorded?: (purchase: NormalizedPurchaseRecord) => void;
}

export const DirectDepositModal: React.FC<DirectDepositModalProps> = ({
  isOpen,
  onClose,
  activeAccount,
  userProfile,
  onCreditAccountDeposit,
}) => {
  const [step, setStep] = useState<'amount' | 'payment'>('amount');
  const [activeModalTab, setActiveModalTab] = useState<'deposit' | 'history'>('deposit');
  const [selectedCurrency, setSelectedCurrency] = useState<NowPaymentsCurrencyCode>(
    () => selectFirstAvailableDepositNetwork([], null) || DEPOSIT_NETWORK_OPTIONS[0].code
  );
  const selectedCurrencyRef = useRef<NowPaymentsCurrencyCode>(selectedCurrency);
  const [amountInput, setAmountInput] = useState<string>('300');
  const [accountType] = useState<CryptoDepositAccountType>('self_funded');

  // NOWPayments active invoice session
  const [nowPaymentsPayment, setNowPaymentsPayment] =
    useState<NowPaymentsPaymentResponse | null>(null);
  const [isGeneratingInvoice, setIsGeneratingInvoice] = useState<boolean>(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [unavailableCurrencies, setUnavailableCurrencies] = useState<NowPaymentsCurrencyCode[]>([]);
  const [suggestedAlternatives, setSuggestedAlternatives] = useState<NowPaymentsCurrencyCode[]>([]);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(3599);

  // Bonus code state
  const [showBonusInput, setShowBonusInput] = useState<boolean>(false);
  const [bonusCode, setBonusCode] = useState<string>('');
  const [bonusApplied, setBonusApplied] = useState<boolean>(false);
  const [bonusError, setBonusError] = useState<string | null>(null);
  const [hasUsedBft100State, setHasUsedBft100State] = useState<boolean>(() =>
    extractProfileBonusState(userProfile).has_used_bft100
  );

  // Modal GPU entrance/exit animation state
  const [isClosing, setIsClosing] = useState<boolean>(false);

  const selectActiveNetwork = useCallback((nextCode: NowPaymentsCurrencyCode) => {
    selectedCurrencyRef.current = nextCode;
    setSelectedCurrency(nextCode);
  }, []);

  const handleUserNetworkSelect = useCallback(
    (nextCode: NowPaymentsCurrencyCode) => {
      const transition = resolveNetworkSwitchState(
        nextCode,
        selectedCurrencyRef.current,
        unavailableCurrencies
      );
      if (!transition.accepted) return;
      selectedCurrencyRef.current = transition.selectedCurrency;
      setSelectedCurrency(transition.selectedCurrency);
      setSubmissionError(transition.submissionError);
      setSuggestedAlternatives(transition.suggestedAlternatives);
    },
    [unavailableCurrencies]
  );

  const handleClose = useCallback(() => {
    if (isClosing) return;
    setIsClosing(true);
    void syncNowPaymentsHistory({ sync: false });
    window.setTimeout(() => {
      setIsClosing(false);
      onClose();
    }, 155);
  }, [isClosing, onClose]);

  // Reset transient modal error/closing/availability state when reopening
  useEffect(() => {
    if (isOpen) {
      setIsClosing(false);
      setSubmissionError(null);
      setSuggestedAlternatives([]);
      setUnavailableCurrencies([]);
    }
  }, [isOpen]);

  // Always keep selectedCurrency pointed at an active network (never stuck on unavailable usdttrc20/usdtbsc)
  useEffect(() => {
    if (!canSubmitDepositForNetwork(selectedCurrency, unavailableCurrencies)) {
      const firstActive = selectFirstAvailableDepositNetwork(unavailableCurrencies, null);
      if (firstActive && firstActive !== selectedCurrency) {
        selectActiveNetwork(firstActive);
      }
    } else {
      selectedCurrencyRef.current = selectedCurrency;
    }
  }, [isOpen, selectedCurrency, unavailableCurrencies, selectActiveNetwork]);

  // Re-sync deposit history on open, tab focus, visibility return, and reconnect
  useEffect(() => {
    if (!isOpen) return;
    const triggerHistorySync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void syncNowPaymentsHistory({ sync: false });
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('focus', triggerHistorySync);
    window.addEventListener('online', triggerHistorySync);
    document.addEventListener('visibilitychange', triggerHistorySync);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('focus', triggerHistorySync);
      window.removeEventListener('online', triggerHistorySync);
      document.removeEventListener('visibilitychange', triggerHistorySync);
    };
  }, [isOpen, handleClose]);

  // Sync first-deposit bonus eligibility
  useEffect(() => {
    const localState = extractProfileBonusState(userProfile);
    setHasUsedBft100State(localState.has_used_bft100);
    if (isOpen && (userProfile?.id || userProfile?.email)) {
      fetchProfileBonusStateFromSupabase({
        userId: userProfile.id,
        userEmail: userProfile.email,
        fallbackProfile: userProfile,
      })
        .then((remoteState) => {
          setHasUsedBft100State(remoteState.has_used_bft100);
          if (remoteState.has_used_bft100 && bonusApplied) {
            setBonusApplied(false);
          }
        })
        .catch(() => {});
    }
  }, [
    isOpen,
    bonusApplied,
    userProfile,
    userProfile?.id,
    userProfile?.email,
    userProfile?.has_used_bft100,
    userProfile?.hasUsedBft100,
  ]);

  // 60-minute invoice countdown timer in Step 2
  useEffect(() => {
    if (!isOpen || step !== 'payment') {
      setRemainingSeconds(3599);
      return;
    }
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, step]);

  if (!isOpen) return null;

  const selectedNetwork = getNetworkDisplayMeta(selectedCurrency);
  const isActiveNetworkSubmittable = canSubmitDepositForNetwork(
    selectedCurrency,
    unavailableCurrencies
  );
  const numericAmount = Math.max(0, Number(amountInput) || 0);
  const minRequired = selectedNetwork.minAmountUsd;
  const maxAllowed = selectedNetwork.maxAmountUsd;

  const formatStep2Countdown = (totalSecs: number) => {
    const clamped = Math.max(0, Math.floor(totalSecs));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const createPaymentSession = async (currencyOverride?: NowPaymentsCurrencyCode) => {
    const targetCurrency = currencyOverride ?? selectedCurrencyRef.current ?? selectedCurrency;
    const currencyGuard = resolveDepositRequestCurrencies(
      targetCurrency,
      unavailableCurrencies
    );
    if (!currencyGuard.ok) {
      if (currencyGuard.nextSelectedCurrency) {
        selectActiveNetwork(currencyGuard.nextSelectedCurrency);
      }
      setSuggestedAlternatives(currencyGuard.suggestedAlternatives);
      setSubmissionError(currencyGuard.reason);
      return;
    }

    const activeNetworkMeta = getNetworkDisplayMeta(currencyGuard.currency);
    if (numericAmount < activeNetworkMeta.minAmountUsd) {
      setSubmissionError(`Minimum deposit amount is $${activeNetworkMeta.minAmountUsd.toFixed(2)}.`);
      return;
    }
    if (numericAmount > activeNetworkMeta.maxAmountUsd) {
      setSubmissionError(
        `Maximum deposit amount is $${activeNetworkMeta.maxAmountUsd.toLocaleString('en-US')}.`
      );
      return;
    }

    setSubmissionError(null);
    setSuggestedAlternatives([]);
    setIsGeneratingInvoice(true);

    try {
      const res = await apiCreateNowPaymentsPayment({
        amount: numericAmount,
        currency: currencyGuard.currency,
        pay_currency: currencyGuard.pay_currency,
        userId: userProfile?.id,
        userEmail: userProfile?.email,
        accountId: activeAccount?.id || 'BFT-PERS-LIVE',
        accountType:
          String(accountType) === 'challenge' ||
          String(accountType) === 'funded' ||
          String(accountType) === 'live_funded'
            ? 'live_funded'
            : 'self_capital',
        bonusCode: bonusApplied ? BFT100_BONUS_CODE : null,
      });

      if (res && res.ok && res.payment && isValidNowPaymentsInvoiceData(res.payment)) {
        void syncNowPaymentsHistory({ sync: false });
        setSubmissionError(null);
        setSuggestedAlternatives([]);
        setNowPaymentsPayment({
          ...res.payment,
          network: formatCryptoNetworkLabel(
            res.payment.network || res.payment.pay_currency || currencyGuard.currency
          ),
        });
        setRemainingSeconds(3599);
        setStep('payment');
      } else {
        setNowPaymentsPayment(null);
        const availability = resolveUnavailableCurrencyState(
          unavailableCurrencies,
          currencyGuard.currency,
          res || {}
        );
        if (availability.isCurrencyUnavailable) {
          setUnavailableCurrencies(availability.unavailableCodes);
          setSuggestedAlternatives(availability.suggestedAlternatives);
          if (availability.nextSelectedCurrency) {
            selectActiveNetwork(availability.nextSelectedCurrency);
          }
        } else {
          setSuggestedAlternatives([]);
        }
        setSubmissionError(availability.message);
      }
    } catch (err: any) {
      setSuggestedAlternatives([]);
      setSubmissionError(
        err?.message || 'Unable to connect to NOWPayments. Please try again.'
      );
    } finally {
      setIsGeneratingInvoice(false);
    }
  };

  const handleContinueToPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    await createPaymentSession();
  };

  const isStep2Active =
    activeModalTab === 'deposit' && step === 'payment' && Boolean(nowPaymentsPayment);
  const step2NetworkMeta = nowPaymentsPayment
    ? getNetworkDisplayMeta(nowPaymentsPayment.pay_currency || nowPaymentsPayment.network)
    : selectedNetwork;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto deposit-modal-backdrop ${
        isClosing ? 'animate-deposit-backdrop-out' : 'animate-deposit-backdrop-in'
      }`}
      onClick={handleClose}
    >
      <div
        data-testid="direct-deposit-modal"
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full ${
          isStep2Active ? 'max-w-[560px]' : 'max-w-[680px]'
        } deposit-modal-panel rounded-t-2xl rounded-b-none sm:rounded-2xl flex flex-col text-[#F5F7FA] overflow-hidden font-sans max-h-[92dvh] sm:max-h-[90dvh] ${
          isClosing ? 'animate-deposit-modal-out' : 'animate-deposit-modal-in'
        }`}
      >
        {/* Modal Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-[rgba(148,210,255,0.12)] shrink-0">
          {isStep2Active && nowPaymentsPayment ? (
            <div className="space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <button
                    type="button"
                    data-testid="deposit-back-btn"
                    onClick={() => {
                      setSubmissionError(null);
                      setStep('amount');
                    }}
                    className="w-7 h-7 -ml-1 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    aria-label="Back to network and amount"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <h2 className="text-[17px] sm:text-[19px] font-semibold text-white tracking-tight tabular-nums shrink-0">
                    Deposit ${numericAmount.toFixed(2)}
                  </h2>
                  <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#111620] border border-[rgba(148,210,255,0.14)] text-[11px] font-medium text-slate-200 shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] shadow-[0_0_6px_#10b981]" />
                    <span>{step2NetworkMeta.pillLabel}</span>
                  </span>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <div
                    data-testid="nowpayments-countdown-timer"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#090b0f] border border-[rgba(148,210,255,0.14)] text-xs font-mono font-medium text-slate-200 tabular-nums"
                  >
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    <span>{formatStep2Countdown(remainingSeconds)}</span>
                  </div>
                  <button
                    type="button"
                    data-testid="close-deposit-modal-btn"
                    onClick={handleClose}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                    aria-label="Close deposit modal"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="pl-8 flex flex-wrap items-center gap-2">
                <span className="sm:hidden inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#111620] border border-[rgba(148,210,255,0.14)] text-[10.5px] font-medium text-slate-200 shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] shadow-[0_0_6px_#10b981]" />
                  <span>{step2NetworkMeta.pillLabel}</span>
                </span>
                <span className="text-[11px] sm:text-[11.5px] text-slate-400 font-mono truncate">
                  Order {nowPaymentsPayment.order_id} · NOWPayments
                </span>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[18px] sm:text-[19px] font-semibold text-white tracking-tight truncate min-w-0">
                Deposit
              </h2>

              <div className="flex items-center gap-2.5 shrink-0">
                <div className="flex items-center bg-[#090b0f] p-0.5 rounded-lg border border-[rgba(148,210,255,0.14)]">
                  <button
                    type="button"
                    data-testid="deposit-tab-btn"
                    onClick={() => setActiveModalTab('deposit')}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-all cursor-pointer ${
                      activeModalTab === 'deposit'
                        ? 'bg-[#171d27] text-white border border-[rgba(148,210,255,0.18)] shadow-sm'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    Deposit
                  </button>
                  <button
                    type="button"
                    data-testid="payment-history-tab-btn"
                    onClick={() => setActiveModalTab('history')}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                      activeModalTab === 'history'
                        ? 'bg-[#171d27] text-white border border-[rgba(148,210,255,0.18)] shadow-sm'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>History</span>
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="close-deposit-modal-btn"
                  onClick={handleClose}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                  aria-label="Close deposit modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* HISTORY TAB VIEW */}
        {activeModalTab === 'history' && (
          <div className="flex-1 p-5 sm:p-6 overflow-y-auto overflow-x-hidden">
            <ScopedErrorBoundary scope="Deposit History" compact resetKeys={[userProfile?.id, activeAccount?.id]}>
              <DepositHistoryTable
                userId={userProfile?.id}
                email={userProfile?.email}
                accountId={activeAccount?.id}
              />
            </ScopedErrorBoundary>
          </div>
        )}

        {/* STEP 1: NETWORK & AMOUNT SELECTION */}
        {activeModalTab === 'deposit' && step === 'amount' && (
          <form
            onSubmit={handleContinueToPayment}
            className="flex-1 p-5 sm:p-6 overflow-y-auto overflow-x-hidden space-y-5"
          >
            {/* 3x2 Network Selector Grid */}
            <div data-testid="nowpayments-currency-selector">
              <div className="text-xs font-medium text-slate-400 mb-2.5">
                Network
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {DEPOSIT_NETWORK_OPTIONS.map((net) => {
                  const isUnavailable = unavailableCurrencies.includes(net.code);
                  const isSelected = !isUnavailable && selectedCurrency === net.code;
                  return (
                    <button
                      key={net.code}
                      type="button"
                      disabled={isUnavailable}
                      aria-disabled={isUnavailable}
                      aria-pressed={isSelected}
                      data-testid={`nowpayments-cur-${net.code}`}
                      onClick={() => {
                        if (isUnavailable) return;
                        handleUserNetworkSelect(net.code);
                      }}
                      className={`group px-2.5 sm:px-3.5 py-2.5 rounded-xl border text-left transition-colors flex items-center gap-2 sm:gap-3 min-w-0 ${
                        isUnavailable
                          ? 'bg-[#0b0e14] border-rose-500/20 opacity-50 cursor-not-allowed'
                          : isSelected
                          ? 'bg-[#10b981]/[0.09] border-[#10b981]/75 sm:shadow-[0_0_0_1px_rgba(16,185,129,0.24)] cursor-pointer'
                          : 'bg-[#0d1118] hover:bg-[#111620] border-[rgba(148,210,255,0.14)] hover:border-[#38bdf8]/40 cursor-pointer'
                      }`}
                    >
                      <PaymentIcon
                        id={net.code}
                        className={
                          net.code === 'btc' || net.code === 'trx'
                            ? 'w-6 h-6 sm:w-7 sm:h-7'
                            : 'w-7 h-5 sm:w-8 sm:h-6'
                        }
                      />
                      <div className="min-w-0">
                        <div className="text-[12px] sm:text-[13px] font-semibold text-white leading-tight truncate">
                          {net.title}
                        </div>
                        <div
                          className={`text-[10.5px] sm:text-[11px] leading-tight mt-0.5 truncate ${
                            isUnavailable ? 'text-rose-300/90' : 'text-slate-400'
                          }`}
                        >
                          {isUnavailable ? 'Unavailable' : net.chain}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Amount Input & Quick-Select Pills */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <label
                  htmlFor="bft-deposit-amount"
                  className="text-xs font-medium text-slate-400"
                >
                  Amount
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  Min. ${minRequired} · Max. ${maxAllowed.toLocaleString('en-US')}
                </span>
              </div>

              <div className="flex items-center bg-[#090b0f] border border-[rgba(148,210,255,0.14)] focus-within:border-[#38bdf8]/75 focus-within:shadow-[0_0_0_3px_rgba(56,189,248,0.10)] rounded-xl px-3.5 py-2.5 transition-all">
                <span className="text-slate-400 text-sm font-medium mr-2.5 select-none">
                  $
                </span>
                <input
                  id="bft-deposit-amount"
                  type="number"
                  step="any"
                  min={minRequired}
                  max={maxAllowed}
                  data-testid="deposit-amount-input"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setSubmissionError(null);
                  }}
                  placeholder="300"
                  className="w-full bg-transparent text-white text-[15px] font-medium tabular-nums outline-none placeholder:text-slate-600"
                />
              </div>

              <div className="grid grid-cols-4 gap-2.5 mt-2.5">
                {QUICK_AMOUNTS.map((amt) => {
                  const isActive = Number(amountInput) === amt;
                  return (
                    <button
                      key={amt}
                      type="button"
                      data-testid={`quick-amount-${amt}`}
                      onClick={() => {
                        setAmountInput(String(amt));
                        setSubmissionError(null);
                      }}
                      className={`py-2 px-3 rounded-lg border text-[13px] font-medium tabular-nums transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#10b981]/[0.09] border-[#10b981]/75 text-white sm:shadow-[0_0_0_1px_rgba(16,185,129,0.2)]'
                          : 'bg-[#0d1118] hover:bg-[#111620] border-[rgba(148,210,255,0.14)] hover:border-[#38bdf8]/40 text-slate-300'
                      }`}
                    >
                      ${amt}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Collapsible Bonus Code Row */}
            <div className="rounded-xl bg-[#0d1118] border border-[rgba(148,210,255,0.14)] overflow-hidden transition-colors">
              <button
                type="button"
                data-testid="toggle-bonus-code-btn"
                onClick={() => {
                  setShowBonusInput((prev) => !prev);
                  setBonusError(null);
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Ticket className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="text-[13px] font-medium text-slate-200">
                    Bonus code
                  </span>
                  {bonusApplied && (
                    <span
                      data-testid="bft100-applied-badge"
                      className="px-2 py-0.5 rounded bg-[#10b981]/15 border border-[#10b981]/35 text-[#10b981] text-[10px] font-semibold"
                    >
                      {BFT100_BONUS_CODE} (+100%)
                    </span>
                  )}
                  {hasUsedBft100State && !bonusApplied && (
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] font-medium">
                      Used
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 text-xs font-medium text-slate-400 shrink-0">
                  <span className={bonusApplied ? 'text-[#10b981]' : 'text-slate-400'}>
                    {bonusApplied ? 'Edit' : 'Add'}
                  </span>
                  <ChevronRight
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      showBonusInput ? 'rotate-90 text-[#7dd3fc]' : ''
                    }`}
                  />
                </div>
              </button>

              {showBonusInput && (
                <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[rgba(148,210,255,0.10)] space-y-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      data-testid="bonus-code-input"
                      value={bonusCode}
                      onChange={(e) => {
                        setBonusCode(e.target.value.toUpperCase());
                        setBonusError(null);
                      }}
                      placeholder="Enter promo code (e.g. BFT100)"
                      className="flex-1 min-w-0 bg-[#090b0f] border border-[rgba(148,210,255,0.14)] focus:border-[#38bdf8]/75 rounded-lg px-3 py-1.5 text-xs text-white font-mono outline-none placeholder:text-slate-600"
                    />
                    {bonusApplied ? (
                      <button
                        type="button"
                        data-testid="remove-bonus-code-btn"
                        onClick={() => {
                          setBonusApplied(false);
                          setBonusCode('');
                          setBonusError(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 font-semibold text-xs cursor-pointer shrink-0"
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="apply-bonus-code-btn"
                        onClick={() => {
                          const check = validateBft100BonusCode({
                            code: bonusCode,
                            depositAmount: numericAmount,
                            userProfile: {
                              ...(userProfile || {}),
                              has_used_bft100: hasUsedBft100State,
                              hasUsedBft100: hasUsedBft100State,
                            },
                            accountType: 'self_funded',
                          });
                          if (!check.valid) {
                            setBonusApplied(false);
                            setBonusError(check.reason || 'Invalid bonus code.');
                            return;
                          }
                          setBonusCode(BFT100_BONUS_CODE);
                          setBonusApplied(true);
                          setBonusError(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#38bdf8] hover:bg-[#0ea5e9] text-[#05121d] font-semibold text-xs transition-colors cursor-pointer shrink-0"
                      >
                        Apply
                      </button>
                    )}
                  </div>

                  {bonusError && (
                    <p
                      data-testid="bonus-code-error"
                      className="text-[11px] text-rose-400 font-medium leading-snug"
                    >
                      {bonusError}
                    </p>
                  )}

                  {bonusApplied && (
                    <div
                      data-testid="bft100-bonus-summary"
                      className="p-2.5 rounded-lg bg-[#10b981]/10 border border-[#10b981]/30 text-[11px] text-emerald-200 space-y-1"
                    >
                      <div className="flex items-center justify-between font-semibold">
                        <span>100% Bonus ({BFT100_BONUS_CODE})</span>
                        <span className="tabular-nums">+${numericAmount.toFixed(2)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Turnover requirement (100x bonus)</span>
                        <span className="font-mono font-semibold text-[#10b981] tabular-nums">
                          ${(numericAmount * 100).toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Summary & Continue CTA */}
            <div className="pt-3 border-t border-[rgba(148,210,255,0.10)] space-y-3.5">
              {bonusApplied && (
                <div className="flex items-center justify-between text-xs text-[#10b981]">
                  <span>100% Bonus ({BFT100_BONUS_CODE})</span>
                  <span className="font-semibold tabular-nums">
                    +${numericAmount.toFixed(2)}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-400">You will receive</div>
                  <div className="text-[11px] font-medium text-[#10b981] mt-0.5">
                    Instant auto-credit
                  </div>
                </div>
                <div
                  data-testid="deposit-total-receive-amount"
                  className="text-[19px] font-bold text-white tracking-tight tabular-nums"
                >
                  ${(bonusApplied ? numericAmount * 2 : numericAmount).toFixed(2)}
                </div>
              </div>

              {submissionError && (
                <div
                  data-testid="deposit-submission-error"
                  className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-200 space-y-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span className="leading-snug">{submissionError}</span>
                    </div>
                    {suggestedAlternatives.length === 0 && isActiveNetworkSubmittable && (
                      <button
                        type="submit"
                        disabled={isGeneratingInvoice}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-100 font-semibold text-[11px] shrink-0 cursor-pointer"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                  {suggestedAlternatives.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-6">
                      {suggestedAlternatives.map((altCode) => {
                        const altMeta = getNetworkDisplayMeta(altCode);
                        const altUnavailable = unavailableCurrencies.includes(altCode);
                        return (
                          <button
                            key={altCode}
                            type="button"
                            disabled={altUnavailable || isGeneratingInvoice}
                            data-testid={`switch-alt-network-${altCode}`}
                            onClick={() => {
                              if (altUnavailable) return;
                              handleUserNetworkSelect(altCode);
                            }}
                            className="px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-[#10b981]/20 border border-white/15 hover:border-[#10b981]/50 disabled:opacity-50 disabled:cursor-not-allowed text-[11px] font-medium text-slate-100 transition-colors cursor-pointer"
                          >
                            Use {altMeta.title}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                data-testid="proceed-to-pay-btn"
                disabled={isGeneratingInvoice || !isActiveNetworkSubmittable}
                className="w-full py-3 rounded-xl bg-[#10b981] hover:bg-[#059669] active:scale-[0.995] disabled:opacity-60 disabled:cursor-not-allowed text-[#04140d] font-semibold text-sm transition-all cursor-pointer flex items-center justify-center gap-2 shadow-[0_8px_24px_-8px_rgba(16,185,129,0.5)]"
              >
                {isGeneratingInvoice ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Creating Payment...</span>
                  </>
                ) : (
                  <>
                    <span>Continue to Payment</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {/* STEP 2: NOWPAYMENTS QR & ADDRESS PAYMENT VIEW */}
        {isStep2Active && nowPaymentsPayment && (
          <div className="flex-1 p-5 sm:p-6 overflow-y-auto overflow-x-hidden">
            <NowPaymentsCheckout
              payment={nowPaymentsPayment}
              numericAmount={numericAmount}
              bonusApplied={bonusApplied}
              bonusCode={bonusApplied ? BFT100_BONUS_CODE : null}
              targetAccountId={activeAccount?.id || 'BFT-PERS-LIVE'}
              onPaymentFinished={(creditAmt, details) => {
                onCreditAccountDeposit(
                  activeAccount?.id || 'BFT-PERS-LIVE',
                  creditAmt,
                  details
                );
              }}
              onBack={() => {
                setSubmissionError(null);
                setStep('amount');
              }}
              onRetryInvoice={() => {
                void createPaymentSession();
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
