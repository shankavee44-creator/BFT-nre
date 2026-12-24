import React, { useState, useEffect } from 'react';
import {
  Copy,
  Check,
  Clock,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  NowPaymentsPaymentResponse,
  NOWPAYMENTS_CURRENCIES,
} from '../utils/nowpaymentsGateway';
import { apiGetNowPaymentsPaymentStatus, syncNowPaymentsHistory } from '../utils/apiClient';
import { formatCryptoNetworkLabel } from '../utils/neonUnifiedEngine';

interface NowPaymentsCheckoutProps {
  payment: NowPaymentsPaymentResponse;
  numericAmount?: number;
  bonusApplied?: boolean;
  bonusCode?: string | null;
  targetAccountId?: string;
  onPaymentFinished: (amount: number, details: any) => void;
  onBack?: () => void;
  onCancel?: () => void;
}

export const NowPaymentsCheckout: React.FC<NowPaymentsCheckoutProps> = ({
  payment,
  numericAmount,
  bonusApplied = false,
  bonusCode,
  targetAccountId,
  onPaymentFinished,
  onBack,
  onCancel,
}) => {
  const handleBack = onBack || onCancel || (() => {});
  const safeAmount =
    typeof numericAmount === 'number' && !isNaN(numericAmount) && numericAmount > 0
      ? numericAmount
      : Number(payment?.price_amount || payment?.pay_amount || 0);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [copyToast, setCopyToast] = useState<string | null>(null);
  const [status, setStatus] = useState<string>(payment?.payment_status || 'waiting');
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [isFinished, setIsFinished] = useState<boolean>(
    payment?.payment_status === 'finished' || payment?.payment_status === 'confirmed'
  );
  const [actuallyPaid, setActuallyPaid] = useState<number>(payment?.pay_amount || safeAmount);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(3600);

  // 60-Minute Countdown Timer
  useEffect(() => {
    const timer = setInterval(() => {
      setRemainingSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formatCountdown = (totalSecs: number) => {
    const hrs = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    const secs = totalSecs % 60;
    return [hrs, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
  };

  const copyToClipboard = (text: string, fieldName: string, message: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedField(fieldName);
    setCopyToast(message);
    setTimeout(() => {
      setCopiedField(null);
      setCopyToast(null);
    }, 2500);
  };

  // Helper when payment status changes to finished
  const handleFinishedPayment = (finalTx?: string, paidAmt?: number) => {
    if (isFinished) return;
    setIsFinished(true);
    setStatus('finished');
    const creditAmount = paidAmt && paidAmt > 0 ? paidAmt : safeAmount;
    onPaymentFinished(creditAmount, {
      gateway: 'nowpayments',
      paymentId: payment.payment_id,
      orderId: payment.order_id,
      payAddress: payment.pay_address,
      currency: payment.pay_currency,
      txHash: finalTx || `NOWPAYMENTS:${payment.payment_id}`,
      bonusApplied,
    });
  };

  // Automated Polling every 3.5 seconds (pauses when tab is hidden)
  useEffect(() => {
    if (isFinished) return;

    let isMounted = true;
    const pollInterval = setInterval(async () => {
      if (!isMounted || isFinished || document.visibilityState !== 'visible') return;
      try {
        const res = await apiGetNowPaymentsPaymentStatus(payment.payment_id);
        if (res && res.ok) {
          const currentStatus = String(res.status || res.paymentStatus || 'waiting').toLowerCase();
          setStatus(currentStatus);
          if (res.actuallyPaid) {
            setActuallyPaid(res.actuallyPaid);
          }
          if (res.isFinished || currentStatus === 'finished') {
            void syncNowPaymentsHistory({ sync: false });
            handleFinishedPayment(res.txHash, res.actuallyPaid);
          }
        }
      } catch {
        // Ignore transient poll error
      }
    }, 3500);

    return () => {
      isMounted = false;
      clearInterval(pollInterval);
    };
  }, [payment.payment_id, payment.order_id, isFinished]);

  // Manual Check Status Button
  const handleManualCheckStatus = async () => {
    setIsCheckingStatus(true);
    try {
      const res = await apiGetNowPaymentsPaymentStatus(payment.payment_id);
      if (res && res.ok) {
        const currentStatus = String(res.status || res.paymentStatus || 'waiting').toLowerCase();
        setStatus(currentStatus);
        if (res.actuallyPaid) setActuallyPaid(res.actuallyPaid);
        if (res.isFinished || currentStatus === 'finished') {
          handleFinishedPayment(res.txHash, res.actuallyPaid);
        }
      }
    } catch (e) {
      console.warn('Manual check error:', e);
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const rawCurrencyCode = String(payment.pay_currency || 'usdttrc20');
  const currencyMeta = NOWPAYMENTS_CURRENCIES.find(
    (c) => c.code.toLowerCase() === rawCurrencyCode.toLowerCase()
  ) || {
    code: rawCurrencyCode,
    name: formatCryptoNetworkLabel(payment.network || rawCurrencyCode),
    network: formatCryptoNetworkLabel(payment.network || rawCurrencyCode),
    symbol: rawCurrencyCode.toLowerCase().startsWith('usdt')
      ? 'USDT'
      : rawCurrencyCode.toUpperCase(),
  };

  const formattedPairLabel = formatCryptoNetworkLabel(payment.network || rawCurrencyCode);
  const payAddress = String(payment.pay_address || '').trim();
  const isTrc20 =
    rawCurrencyCode.toLowerCase().includes('trc') || rawCurrencyCode.toLowerCase() === 'trx';
  const isFailedStatus =
    status === 'failed' || status === 'expired' || status === 'refunded';

  return (
    <div className="space-y-4" data-testid="nowpayments-checkout-view">
      {/* Toast Notification */}
      {copyToast && (
        <div
          data-testid="nowpayments-copy-toast"
          className="fixed top-6 left-1/2 -translate-x-1/2 z-[80] px-4 py-2 rounded-lg bg-[#22C55E] text-[#07080A] font-bold text-xs shadow-xl flex items-center gap-2 animate-in fade-in duration-150"
        >
          <Check className="w-4 h-4 stroke-[3]" />
          <span>{copyToast}</span>
        </div>
      )}

      {/* Header Info Banner */}
      <div className="bg-[#11141A] border border-white/[0.08] rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded bg-[#22C55E]/15 text-[#22C55E] flex items-center justify-center font-bold border border-[#22C55E]/30">
            NP
          </div>
          <div>
            <div className="font-bold text-[#F5F7FA] flex items-center gap-2">
              <span>NOWPayments Automatic Gateway</span>
              <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[#F5F7FA] font-mono text-[11px]">
                {currencyMeta.name}
              </span>
            </div>
            <div className="text-[#9BA3AF] text-[11px] font-mono">
              Order: {payment.order_id} • ID: {payment.payment_id}
            </div>
          </div>
        </div>

        {/* Expiry Countdown Timer */}
        <div className="flex items-center gap-2 bg-[#07080A] px-3 py-1.5 rounded border border-white/[0.08]">
          <Clock className="w-3.5 h-3.5 text-[#9BA3AF]" />
          <span className="text-[#9BA3AF] text-[11px]">Expires in:</span>
          <span
            data-testid="nowpayments-countdown-timer"
            className="font-mono font-bold text-[#F5F7FA] text-xs"
          >
            {formatCountdown(remainingSeconds)}
          </span>
        </div>
      </div>

      {/* Real-Time Payment Status Tracker */}
      <div className="bg-[#11141A] border border-white/[0.08] rounded-lg p-3.5">
        <div className="text-[11px] font-semibold text-[#9BA3AF] uppercase tracking-wider mb-2.5 flex items-center justify-between">
          <span>Real-Time Payment Status Tracker</span>
          <span
            data-testid="nowpayments-live-status-badge"
            className={`px-2.5 py-0.5 rounded-full font-bold text-[11px] uppercase flex items-center gap-1.5 ${
              isFinished
                ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/30'
                : isFailedStatus
                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                : status === 'confirming' || status === 'confirmed'
                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                : 'bg-white/[0.06] text-[#F5F7FA] border border-white/[0.12]'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isFinished
                  ? 'bg-[#22C55E]'
                  : isFailedStatus
                  ? 'bg-rose-400'
                  : status === 'confirming'
                  ? 'bg-sky-400'
                  : 'bg-[#9BA3AF]'
              }`}
            />
            <span>
              {isFinished
                ? 'Success: Credited'
                : isFailedStatus
                ? `Failed (${status})`
                : status === 'confirming'
                ? 'Pending: Confirming'
                : status === 'confirmed'
                ? 'Pending: Confirmed'
                : 'Pending: Awaiting Payment'}
            </span>
          </span>
        </div>

        {/* Visual Progress Steps */}
        <div className="grid grid-cols-3 gap-2 pt-1 text-center text-xs">
          {/* Step 1: Pending */}
          <div
            className={`p-2 rounded border transition-all ${
              !isFinished && status === 'waiting'
                ? 'bg-[#171B23] border-white/20 text-[#F5F7FA] font-bold'
                : 'bg-[#07080A] border-white/[0.06] text-[#9BA3AF]'
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-[#9BA3AF]">Step 1</div>
            <div className="truncate">Awaiting Deposit</div>
          </div>

          {/* Step 2: Confirming */}
          <div
            className={`p-2 rounded border transition-all ${
              status === 'confirming' || status === 'confirmed'
                ? 'bg-sky-500/15 border-sky-500/30 text-sky-300 font-bold'
                : isFinished
                ? 'bg-[#22C55E]/10 border-[#22C55E]/30 text-[#22C55E]'
                : 'bg-[#07080A] border-white/[0.06] text-[#9BA3AF]'
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-[#9BA3AF]">Step 2</div>
            <div className="truncate flex items-center justify-center gap-1">
              {status === 'confirming' && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>Confirming</span>
            </div>
          </div>

          {/* Step 3: Finished */}
          <div
            className={`p-2 rounded border transition-all ${
              isFinished
                ? 'bg-[#22C55E]/15 border-[#22C55E]/40 text-[#22C55E] font-bold'
                : 'bg-[#07080A] border-white/[0.06] text-[#9BA3AF]'
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-[#9BA3AF]">Step 3</div>
            <div className="truncate flex items-center justify-center gap-1">
              {isFinished && <CheckCircle2 className="w-3 h-3 text-[#22C55E]" />}
              <span>Finished / Credited</span>
            </div>
          </div>
        </div>
      </div>

      {/* Main Payment Checkout Box */}
      <div className="bg-[#11141A] border border-white/[0.08] rounded-lg p-5">
        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-6">
          {/* QR Code Container */}
          <div className="bg-white p-3 rounded-lg shadow-xl shrink-0 flex flex-col items-center">
            <div data-testid="nowpayments-qr-code">
              {payAddress ? (
                <QRCodeSVG
                  value={payAddress}
                  size={148}
                  level="H"
                  includeMargin={false}
                />
              ) : (
                <div className="w-[148px] h-[148px] flex flex-col items-center justify-center text-center bg-slate-100 rounded p-2 text-[11px] text-rose-600 font-semibold gap-1.5">
                  <AlertTriangle className="w-6 h-6" />
                  <span>Address unavailable. Please retry.</span>
                </div>
              )}
            </div>
            <span className="text-[10px] font-bold text-slate-700 uppercase mt-2 tracking-wider">
              {payAddress ? 'Scan to Pay' : 'Retry Required'}
            </span>
          </div>

          {/* Payment Details & Copy Controls */}
          <div className="flex-1 min-w-0 w-full space-y-3.5">
            {/* Amount to Send */}
            <div>
              <div className="flex items-center justify-between text-xs text-[#9BA3AF] mb-1">
                <span>Exact Amount to Send:</span>
                <span className="text-[#22C55E] font-bold">Zero Fee Deductions</span>
              </div>
              <div className="flex items-center gap-2 bg-[#07080A] border border-white/[0.08] rounded-md px-3 py-2">
                <div
                  data-testid="nowpayments-pay-amount"
                  className="font-mono font-bold text-base text-white tracking-wide truncate flex-1"
                >
                  {payment.pay_amount || safeAmount}{' '}
                  <span className="text-[#22C55E]">{formattedPairLabel}</span>
                  <span className="text-[#9BA3AF] text-xs ml-2 font-normal">
                    (≈ ${safeAmount.toFixed(2)} USD)
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="nowpayments-copy-amount-btn"
                  onClick={() =>
                    copyToClipboard(
                      String(payment.pay_amount || safeAmount),
                      'amount',
                      'Amount copied to clipboard!'
                    )
                  }
                  className="px-2.5 py-1 rounded bg-[#171B23] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold text-white flex items-center gap-1 transition-colors cursor-pointer"
                  title="Copy Amount"
                >
                  {copiedField === 'amount' ? (
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[#9BA3AF]" />
                  )}
                  <span>{copiedField === 'amount' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            {/* Destination Wallet Address */}
            <div>
              <div className="flex items-center justify-between text-xs text-[#9BA3AF] mb-1">
                <span>Destination Wallet Address ({currencyMeta.network}):</span>
                {isTrc20 && (
                  <span className="text-[#F5F7FA] text-[11px] font-semibold">TRC-20 Network</span>
                )}
              </div>
              <div className="flex items-center gap-2 bg-[#07080A] border border-white/[0.08] rounded-md px-3 py-2">
                <div
                  data-testid="nowpayments-pay-address"
                  className={`font-mono font-bold text-xs break-all leading-snug flex-1 select-all ${
                    payAddress ? 'text-[#F5F7FA]' : 'text-rose-300'
                  }`}
                >
                  {payAddress || 'Destination wallet address unavailable — please go back and regenerate.'}
                </div>
                <button
                  type="button"
                  data-testid="nowpayments-copy-address-btn"
                  disabled={!payAddress}
                  onClick={() =>
                    copyToClipboard(
                      payAddress,
                      'address',
                      'Wallet address copied to clipboard!'
                    )
                  }
                  className="px-2.5 py-1 rounded bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-40 text-xs font-semibold text-[#07080A] flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                  title="Copy Address"
                >
                  {copiedField === 'address' ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedField === 'address' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            {/* Network Warning Badge */}
            <div className="flex items-start gap-2 bg-[#171B23] border border-white/[0.08] rounded p-2.5 text-xs text-[#9BA3AF]">
              <AlertTriangle className="w-4 h-4 text-[#F5F7FA] shrink-0 mt-0.5" />
              <span>
                Please transfer strictly via{' '}
                <strong className="text-white font-semibold">{currencyMeta.network}</strong>. Sending
                tokens via an incompatible blockchain may result in permanent loss.
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Finished Success Banner */}
      {isFinished && (
        <div
          data-testid="nowpayments-finished-banner"
          className="bg-[#22C55E]/15 border border-[#22C55E]/40 rounded-lg p-4 text-[#22C55E] flex items-start gap-3 animate-in fade-in"
        >
          <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold text-sm text-white">Payment Confirmed & Credited!</div>
            <div className="text-xs text-[#F5F7FA] leading-relaxed">
              Your blockchain deposit of{' '}
              <strong className="text-white">${safeAmount.toFixed(2)} USD</strong> has been
              verified by NOWPayments. Your active Self-Capital balance has been updated
              automatically.
              {bonusApplied && (
                <span className="block text-[#22C55E] font-semibold mt-1">
                  +100% BFT100 First Deposit Bonus (+${safeAmount.toFixed(2)}) activated!
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={handleBack}
          className="px-4 py-2 rounded-md bg-[#171B23] hover:bg-white/[0.08] border border-white/[0.08] text-[#9BA3AF] hover:text-white text-xs font-semibold transition-colors cursor-pointer"
        >
          ← Change Method / Amount
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="nowpayments-check-status-btn"
            disabled={isCheckingStatus || isFinished}
            onClick={handleManualCheckStatus}
            className="px-4 py-2 rounded-md bg-[#171B23] hover:bg-white/[0.08] disabled:opacity-50 text-[#22C55E] text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 border border-[#22C55E]/30"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`} />
            <span>{isCheckingStatus ? 'Checking Node...' : 'Check Payment Status'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
