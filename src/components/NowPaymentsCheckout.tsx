import React, { useState, useEffect } from 'react';
import {
  Copy,
  Check,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { NowPaymentsPaymentResponse } from '../utils/nowpaymentsGateway';
import { apiGetNowPaymentsPaymentStatus, syncNowPaymentsHistory } from '../utils/apiClient';
import {
  getNetworkDisplayMeta,
  formatCryptoSendAmount,
  maskWalletAddress,
  getDepositProgressStage,
} from '../utils/depositModalHelpers';

interface NowPaymentsCheckoutProps {
  payment: NowPaymentsPaymentResponse;
  numericAmount?: number;
  bonusApplied?: boolean;
  bonusCode?: string | null;
  targetAccountId?: string;
  onPaymentFinished: (amount: number, details: any) => void;
  onBack?: () => void;
  onCancel?: () => void;
  onRetryInvoice?: () => void;
}

export const NowPaymentsCheckout: React.FC<NowPaymentsCheckoutProps> = ({
  payment,
  numericAmount,
  bonusApplied = false,
  onPaymentFinished,
  onBack,
  onCancel,
  onRetryInvoice,
}) => {
  const handleBack = onBack || onCancel || (() => {});
  const safeAmount =
    typeof numericAmount === 'number' && !isNaN(numericAmount) && numericAmount > 0
      ? numericAmount
      : Number(payment?.price_amount || payment?.pay_amount || 0);

  const [copiedField, setCopiedField] = useState<'amount' | 'address' | null>(null);
  const [status, setStatus] = useState<string>(payment?.payment_status || 'waiting');
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [isFinished, setIsFinished] = useState<boolean>(
    payment?.payment_status === 'finished' || payment?.payment_status === 'confirmed'
  );
  const [showFullAddress, setShowFullAddress] = useState<boolean>(false);

  const copyToClipboard = (text: string, fieldName: 'amount' | 'address') => {
    if (!text) return;
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedField(fieldName);
    setTimeout(() => {
      setCopiedField((prev) => (prev === fieldName ? null : prev));
    }, 2000);
  };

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

  // Visibility-aware polling every 3.5 seconds while waiting/confirming
  useEffect(() => {
    if (isFinished || !payment?.payment_id) return;

    let isMounted = true;
    const pollInterval = setInterval(async () => {
      if (!isMounted || isFinished || document.visibilityState !== 'visible') return;
      try {
        const res = await apiGetNowPaymentsPaymentStatus(payment.payment_id);
        if (res && res.ok) {
          const currentStatus = String(res.status || res.paymentStatus || 'waiting').toLowerCase();
          setStatus(currentStatus);
          if (res.isFinished || currentStatus === 'finished') {
            void syncNowPaymentsHistory({ sync: false });
            handleFinishedPayment(res.txHash, res.actuallyPaid);
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3500);

    return () => {
      isMounted = false;
      clearInterval(pollInterval);
    };
  }, [payment.payment_id, payment.order_id, isFinished]);

  const handleManualCheckStatus = async () => {
    if (!payment?.payment_id) return;
    setIsCheckingStatus(true);
    try {
      const res = await apiGetNowPaymentsPaymentStatus(payment.payment_id);
      if (res && res.ok) {
        const currentStatus = String(res.status || res.paymentStatus || 'waiting').toLowerCase();
        setStatus(currentStatus);
        if (res.isFinished || currentStatus === 'finished') {
          void syncNowPaymentsHistory({ sync: false });
          handleFinishedPayment(res.txHash, res.actuallyPaid);
        }
      }
    } catch {
      // Transient check failure handled cleanly
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const networkMeta = getNetworkDisplayMeta(payment.pay_currency || payment.network);
  const rawPayAmount = payment.pay_amount || safeAmount;
  const formattedSendAmount = formatCryptoSendAmount(
    rawPayAmount,
    payment.pay_currency || payment.network
  );
  const payAddress = String(payment.pay_address || '').trim();
  const stage = isFinished ? 'credited' : getDepositProgressStage(status);
  const isFailedStatus = stage === 'failed';

  return (
    <div className="space-y-5" data-testid="nowpayments-checkout-view">
      {/* 3-Step Horizontal Progress Rail */}
      <div
        data-testid="nowpayments-progress-rail"
        className="pt-1 pb-4 border-b border-[rgba(148,210,255,0.10)]"
      >
        <div className="max-w-[380px] mx-auto px-4 space-y-2">
          {/* Circles & Edge-to-Edge Connectors Row */}
          <div className="flex items-center px-3">
            {/* Node 1: Awaiting */}
            <div className="shrink-0">
              {stage === 'awaiting' ? (
                <div className="w-[22px] h-[22px] rounded-full bg-[#10b981]/20 border border-[#10b981] flex items-center justify-center shadow-[0_0_12px_rgba(16,185,129,0.45)]">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#10b981]" />
                </div>
              ) : (
                <div className="w-[22px] h-[22px] rounded-full bg-[#10b981] flex items-center justify-center">
                  <Check className="w-3.5 h-3.5 text-[#04140d] stroke-[3]" />
                </div>
              )}
            </div>

            {/* Connector 1 -> 2 */}
            <div className="flex-1 h-[1.5px] bg-[rgba(148,210,255,0.16)] overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  stage === 'confirming' || stage === 'credited'
                    ? 'w-full bg-[#10b981]'
                    : 'w-0 bg-transparent'
                }`}
              />
            </div>

            {/* Node 2: Confirming */}
            <div className="shrink-0">
              {stage === 'confirming' ? (
                <div className="w-[22px] h-[22px] rounded-full bg-[#38bdf8]/20 border border-[#38bdf8] flex items-center justify-center shadow-[0_0_12px_rgba(56,189,248,0.4)]">
                  <Loader2 className="w-3 h-3 text-[#7dd3fc] animate-spin" />
                </div>
              ) : stage === 'credited' ? (
                <div className="w-[22px] h-[22px] rounded-full bg-[#10b981] flex items-center justify-center">
                  <Check className="w-3.5 h-3.5 text-[#04140d] stroke-[3]" />
                </div>
              ) : isFailedStatus ? (
                <div className="w-[22px] h-[22px] rounded-full bg-rose-500/20 border border-rose-400/70 flex items-center justify-center">
                  <span className="w-2 h-2 rounded-full bg-rose-400" />
                </div>
              ) : (
                <div className="w-[22px] h-[22px] rounded-full bg-[#0d1016] border border-[rgba(148,210,255,0.22)]" />
              )}
            </div>

            {/* Connector 2 -> 3 */}
            <div className="flex-1 h-[1.5px] bg-[rgba(148,210,255,0.16)] overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  stage === 'credited' ? 'w-full bg-[#10b981]' : 'w-0 bg-transparent'
                }`}
              />
            </div>

            {/* Node 3: Credited */}
            <div className="shrink-0">
              {stage === 'credited' ? (
                <div className="w-[22px] h-[22px] rounded-full bg-[#10b981] flex items-center justify-center shadow-[0_0_14px_rgba(16,185,129,0.5)]">
                  <Check className="w-3.5 h-3.5 text-[#04140d] stroke-[3]" />
                </div>
              ) : (
                <div className="w-[22px] h-[22px] rounded-full bg-[#0d1016] border border-[rgba(148,210,255,0.22)]" />
              )}
            </div>
          </div>

          {/* Aligned Labels Row */}
          <div className="flex items-center justify-between text-xs font-medium">
            <span
              className={`w-16 text-center ${
                stage === 'awaiting' ? 'text-white' : 'text-[#10b981]'
              }`}
            >
              Awaiting
            </span>
            <span
              className={`w-20 text-center ${
                stage === 'confirming'
                  ? 'text-[#7dd3fc]'
                  : stage === 'credited'
                  ? 'text-[#10b981]'
                  : isFailedStatus
                  ? 'text-rose-300'
                  : 'text-slate-400'
              }`}
            >
              Confirming
            </span>
            <span
              className={`w-16 text-center ${
                stage === 'credited' ? 'text-[#10b981]' : 'text-slate-400'
              }`}
            >
              Credited
            </span>
          </div>
        </div>
      </div>

      {/* Compact 2-Column QR + Copyable Payment Details */}
      <div className="flex flex-col sm:flex-row items-center sm:items-stretch gap-5">
        {/* Left: White QR Card */}
        <div className="bg-white rounded-xl p-3 pb-2.5 shadow-xl shrink-0 flex flex-col items-center justify-center">
          <div data-testid="nowpayments-qr-code">
            {payAddress ? (
              <QRCodeSVG
                value={payAddress}
                size={134}
                level="H"
                includeMargin={false}
              />
            ) : (
              <div className="w-[134px] h-[134px] flex flex-col items-center justify-center text-center bg-slate-100 rounded-lg p-2.5 text-[11px] text-rose-600 font-semibold gap-1.5">
                <AlertTriangle className="w-5 h-5" />
                <span>Address unavailable</span>
              </div>
            )}
          </div>
          <span className="text-[11px] font-medium text-slate-600 mt-2">
            {payAddress ? 'Scan to pay' : 'Retry required'}
          </span>
        </div>

        {/* Right: Amount to send, Address, Warning */}
        <div className="flex-1 min-w-0 w-full flex flex-col justify-between gap-3">
          {/* Amount to send */}
          <div>
            <div className="text-xs font-medium text-slate-400 mb-1.5">
              Amount to send
            </div>
            <div className="flex items-center justify-between gap-2 bg-[#090b0f] border border-[rgba(148,210,255,0.14)] rounded-xl px-3.5 py-2">
              <span
                data-testid="nowpayments-pay-amount"
                className="font-mono text-[14px] font-semibold text-white tabular-nums truncate"
              >
                {formattedSendAmount}
              </span>
              <button
                type="button"
                data-testid="nowpayments-copy-amount-btn"
                onClick={() => copyToClipboard(String(rawPayAmount), 'amount')}
                className="px-2.5 py-1 rounded-lg bg-[#151a23] hover:bg-[#1c232f] border border-[rgba(148,210,255,0.16)] text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                {copiedField === 'amount' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#10b981]" />
                    <span className="text-[#10b981]">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Chain Wallet Address */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-xs font-medium text-slate-400 truncate">
                {networkMeta.addressLabel}
              </span>
              {payAddress && payAddress.length > 14 && (
                <button
                  type="button"
                  onClick={() => setShowFullAddress((prev) => !prev)}
                  className="text-[11px] font-medium text-[#7dd3fc] hover:text-[#38bdf8] transition-colors cursor-pointer shrink-0"
                >
                  {showFullAddress ? 'Mask' : 'Reveal'}
                </button>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 bg-[#090b0f] border border-[rgba(148,210,255,0.14)] rounded-xl px-3.5 py-2">
              <span
                data-testid="nowpayments-pay-address"
                data-full-address={payAddress}
                title={payAddress || 'Destination wallet address unavailable'}
                className={`font-mono text-[13px] font-medium tracking-wide min-w-0 flex-1 ${
                  payAddress
                    ? showFullAddress
                      ? 'text-white break-all text-xs'
                      : 'text-white truncate'
                    : 'text-rose-300 text-xs'
                }`}
              >
                {payAddress
                  ? showFullAddress
                    ? payAddress
                    : maskWalletAddress(payAddress)
                  : 'Address unavailable — please retry'}
              </span>
              <button
                type="button"
                data-testid="nowpayments-copy-address-btn"
                disabled={!payAddress}
                onClick={() => copyToClipboard(payAddress, 'address')}
                className="px-2.5 py-1 rounded-lg bg-[#10b981] hover:bg-[#059669] disabled:opacity-40 text-xs font-semibold text-[#04140d] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                {copiedField === 'address' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Network Warning Line */}
          <div className="flex items-center gap-2 text-[11.5px] text-slate-400">
            <AlertTriangle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>{networkMeta.warningText}</span>
          </div>
        </div>
      </div>

      {/* Missing Pay Address Recovery Banner */}
      {!payAddress && (
        <div
          data-testid="nowpayments-address-error-banner"
          className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-3"
        >
          <span>NOWPayments did not return a deposit address for this session.</span>
          <button
            type="button"
            onClick={onRetryInvoice || handleBack}
            className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-100 font-semibold shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Finished Confirmation Banner */}
      {isFinished && (
        <div
          data-testid="nowpayments-finished-banner"
          className="rounded-xl bg-emerald-500/12 border border-emerald-500/35 px-4 py-3 text-xs text-emerald-100 flex items-start gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-[#10b981] shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-white">Payment Confirmed &amp; Credited</div>
            <div className="text-slate-300 mt-0.5">
              ${safeAmount.toFixed(2)} USD has been credited to your balance automatically.
              {bonusApplied ? ` +$${safeAmount.toFixed(2)} BFT100 bonus activated.` : ''}
            </div>
          </div>
        </div>
      )}

      {/* Failed / Expired Status Banner */}
      {isFailedStatus && !isFinished && (
        <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>
            Payment status is <strong className="uppercase">{status}</strong>. Create a new session to deposit.
          </span>
          <button
            type="button"
            onClick={handleBack}
            className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-white font-semibold shrink-0 cursor-pointer"
          >
            New Payment
          </button>
        </div>
      )}

      {/* Full-Width Emerald Primary CTA */}
      <button
        type="button"
        data-testid="nowpayments-check-status-btn"
        disabled={isCheckingStatus || isFinished || !payAddress}
        onClick={handleManualCheckStatus}
        className="w-full py-3 rounded-xl bg-[#10b981] hover:bg-[#059669] active:scale-[0.995] disabled:opacity-55 disabled:cursor-not-allowed text-[#04140d] font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_8px_24px_-8px_rgba(16,185,129,0.5)]"
      >
        <RefreshCw className={`w-4 h-4 ${isCheckingStatus ? 'animate-spin' : ''}`} />
        <span>
          {isFinished
            ? 'Payment Credited'
            : isCheckingStatus
            ? 'Checking Payment Status...'
            : 'Check Payment Status'}
        </span>
      </button>
    </div>
  );
};
