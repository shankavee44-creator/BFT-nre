import React from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Landmark,
} from 'lucide-react';
import type { QuotexTransactionItem } from '../utils/quotexWithdrawalPortal';
import {
  formatLedgerAmountUsd,
  formatLedgerDateParts,
  formatShortTransactionId,
  resolveLedgerAccountSubtitle,
  resolveLedgerOrderRef,
  resolveLedgerStatusDisplay,
  resolvePaymentMethodDisplay,
  type PaymentMethodIconKey,
  type PaymentsFilterType,
} from '../utils/paymentsLedgerFormat';
import { soundEngine } from '../utils/soundEffects';
import { useUserTimezone } from '../hooks/useUserTimezone';

interface PaymentsHistoryTableProps {
  transactions: QuotexTransactionItem[];
  typeFilter: PaymentsFilterType;
  onChangeTypeFilter: (next: PaymentsFilterType) => void;
  currentPage: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
  onPrevPage: () => void;
  onNextPage: () => void;
  copiedKey: string | null;
  onCopyText: (value: string, copyKey: string) => void;
}

const MethodCoinIcon: React.FC<{ iconKey: PaymentMethodIconKey }> = ({ iconKey }) => {
  switch (iconKey) {
    case 'usdt':
      return (
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-full bg-[#26A17B] inline-flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4">
            <path
              d="M13.2 10.6V8.8h3.7V6.6H7.1v2.2h3.7v1.8c-3 .15-5.3.78-5.3 1.54s2.3 1.38 5.3 1.54v4.7h2.4v-4.7c3-.16 5.3-.78 5.3-1.54s-2.3-1.39-5.3-1.54zm-1.2 2.2c-2.3 0-4.2-.36-4.7-.84.5-.46 2.4-.8 4.7-.88v1.2h2.4v-1.2c2.3.08 4.2.42 4.7.88-.5.48-2.4.84-4.7.84H12z"
              fill="#FFFFFF"
            />
          </svg>
        </span>
      );

    case 'btc':
      return (
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-full bg-[#F7931A] inline-flex items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4">
            <path
              d="M15.8 10.6c.22-1.5-.92-2.3-2.5-2.84l.5-2.05-1.26-.31-.49 2c-.33-.08-.67-.16-1-.23l.5-2.01-1.26-.31-.5 2.05c-.28-.06-.55-.13-.81-.19l-1.74-.43-.34 1.35s.93.21.91.23c.51.13.6.46.58.73l-.58 2.34c.04.01.08.02.13.04l-.13-.03-.82 3.28c-.06.15-.22.39-.58.3.01.02-.91-.23-.91-.23l-.62 1.44 1.64.41c.31.08.61.16.9.23l-.51 2.08 1.26.31.5-2.05c.35.09.68.18 1.01.26l-.5 2.04 1.26.31.51-2.07c2.15.41 3.77.24 4.45-1.7.55-1.56-.03-2.46-1.16-3.05.82-.19 1.44-.73 1.61-1.85zm-2.88 4.04c-.39 1.56-3.01.72-3.86.51l.69-2.76c.85.21 3.58.63 3.17 2.25zm.39-4.06c-.35 1.42-2.53.7-3.24.52l.62-2.5c.71.18 2.99.51 2.62 1.98z"
              fill="#FFFFFF"
            />
          </svg>
        </span>
      );

    case 'eth':
      return (
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-full bg-[#627EEA] inline-flex items-center justify-center shrink-0"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4">
            <polygon points="12,4 7,12.2 12,15.1" fill="#FFFFFF" />
            <polygon points="12,4 17,12.2 12,15.1" fill="#DDE6FF" />
            <polygon points="12,16.2 7,13.3 12,20" fill="#FFFFFF" />
            <polygon points="12,16.2 17,13.3 12,20" fill="#DDE6FF" />
          </svg>
        </span>
      );

    case 'ltc':
      return (
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-full bg-[#345D9D] inline-flex items-center justify-center shrink-0"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4">
            <path
              d="M11.6 13.7l1-3.5 1.6-.5.4-1.5-1.6.5 1-3.6h-2.8l-1.4 5-1.2.4-.4 1.5 1.2-.4-.9 3.2h7.2l.5-1.8h-4.6z"
              fill="#FFFFFF"
            />
          </svg>
        </span>
      );

    case 'trx':
      return (
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-full bg-[#EF0027] inline-flex items-center justify-center shrink-0"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4">
            <path
              d="M6.5 7.5l11 2-5.1 9.2-5.9-11.2zm2.3 1.9l3.1 6.1 1.7-3.9-4.8-2.2z"
              fill="#FFFFFF"
            />
          </svg>
        </span>
      );

    case 'bank':
      return (
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-full bg-[#0d1016] border border-[#7dd3fc]/25 inline-flex items-center justify-center shrink-0 text-[#7dd3fc]"
        >
          <Landmark className="w-3.5 h-3.5" />
        </span>
      );

    case 'nowpayments':
    default:
      return (
        <span
          aria-hidden="true"
          className="w-7 h-7 rounded-full bg-[#0d1016] border border-[#7dd3fc]/30 inline-flex items-center justify-center shrink-0"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4">
            <path
              d="M6.5 17V7l7 10V7"
              fill="none"
              stroke="#7dd3fc"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="17.5" cy="9.5" r="1.8" fill="#10b981" />
          </svg>
        </span>
      );
  }
};

const StatusDotPill: React.FC<{
  statusKey: 'completed' | 'pending' | 'canceled';
  label: string;
}> = ({ statusKey, label }) => {
  if (statusKey === 'completed') {
    return (
      <span
        data-testid="payment-status-pill"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-[#10b981]/[0.12] border border-[#10b981]/25 text-[#34d399] whitespace-nowrap"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  if (statusKey === 'pending') {
    return (
      <span
        data-testid="payment-status-pill"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-[#7dd3fc]/[0.10] border border-[#7dd3fc]/25 text-[#7dd3fc] whitespace-nowrap"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-[#7dd3fc] shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <span
      data-testid="payment-status-pill"
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11.5px] font-medium bg-rose-500/[0.11] border border-rose-500/25 text-rose-400 whitespace-nowrap"
    >
      <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
};

export const PaymentsHistoryTable: React.FC<PaymentsHistoryTableProps> = ({
  transactions,
  typeFilter,
  onChangeTypeFilter,
  currentPage,
  totalPages,
  hasPrev,
  hasNext,
  onPrevPage,
  onNextPage,
  copiedKey,
  onCopyText,
}) => {
  const { timezone: userTimezone } = useUserTimezone();
  const filterOptions: { id: PaymentsFilterType; label: string }[] = [
    { id: 'ALL', label: 'All' },
    { id: 'Payout', label: 'Payouts' },
    { id: 'Deposit', label: 'Deposits' },
  ];

  const emptyMessage =
    typeFilter === 'Deposit'
      ? 'No deposits yet'
      : typeFilter === 'Payout'
      ? 'No withdrawals yet'
      : 'No payment transactions yet';

  const emptySubtext =
    typeFilter === 'Deposit'
      ? 'Your NOWPayments crypto deposits will appear here once initiated.'
      : typeFilter === 'Payout'
      ? 'Your submitted withdrawal requests and completed payouts will appear here.'
      : 'Deposits and withdrawal payouts will appear here in real time.';

  return (
    <div data-testid="payments-history-view" className="p-3 sm:p-5 space-y-4">
      {/* Top Controls Row: Segmented Filter Pills (All / Payouts / Deposits) + Compact Pagination (< 1 / 2 >) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter payments"
          data-testid="payments-filter-group"
          className="inline-flex items-center p-1 rounded-xl bg-[#0d1016] border border-white/[0.08]"
        >
          {filterOptions.map((opt) => {
            const isActive = typeFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`payments-filter-${opt.id.toLowerCase()}`}
                onClick={() => {
                  soundEngine.playUiClick();
                  onChangeTypeFilter(opt.id);
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-[background-color,color,border-color] duration-150 ${
                  isActive
                    ? 'bg-[#7dd3fc]/[0.12] border border-[rgba(125,211,252,0.22)] text-[#F5F7FA]'
                    : 'border border-transparent text-[#8E96A4] hover:text-[#E5E7EB]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Right-Aligned Compact Pagination (< 1 / 2 >) */}
        <div
          data-testid="payments-pagination"
          className="inline-flex items-center gap-2.5 ml-auto font-mono tabular-nums text-xs"
        >
          <button
            type="button"
            data-testid="pagination-prev-btn"
            aria-label="Previous page"
            disabled={!hasPrev}
            onClick={() => {
              soundEngine.playUiClick();
              if (hasPrev) onPrevPage();
            }}
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors duration-150 ${
              hasPrev
                ? 'bg-[#0d1016] border-white/[0.1] hover:border-[rgba(125,211,252,0.32)] text-[#E5E7EB] hover:text-white cursor-pointer'
                : 'bg-[#090b0f] border-white/[0.06] text-[#4B5563] cursor-not-allowed'
            }`}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <span
            data-testid="pagination-page-indicator"
            className="text-xs font-mono tabular-nums text-[#E5E7EB] min-w-[38px] text-center select-none"
          >
            <span className="font-semibold text-white">{currentPage}</span>
            <span className="text-[#6B7280] mx-1">/</span>
            <span className="text-[#8E96A4]">{totalPages}</span>
          </span>

          <button
            type="button"
            data-testid="pagination-next-btn"
            aria-label="Next page"
            disabled={!hasNext}
            onClick={() => {
              soundEngine.playUiClick();
              if (hasNext) onNextPage();
            }}
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors duration-150 ${
              hasNext
                ? 'bg-[#0d1016] border-white/[0.1] hover:border-[rgba(125,211,252,0.32)] text-[#E5E7EB] hover:text-white cursor-pointer'
                : 'bg-[#090b0f] border-white/[0.06] text-[#4B5563] cursor-not-allowed'
            }`}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* EMPTY STATE */}
      {transactions.length === 0 ? (
        <div
          data-testid="payments-empty-state"
          className="rounded-xl bg-[#0d1016] border border-white/[0.08] py-14 px-4 text-center"
        >
          <p className="text-sm font-medium text-[#E5E7EB]">{emptyMessage}</p>
          <p className="text-xs text-[#7D8590] mt-1">{emptySubtext}</p>
        </div>
      ) : (
        <>
          {/* DESKTOP 6-COLUMN TABLE (md:block) */}
          <div className="hidden md:block rounded-xl bg-[#090b0f] border border-white/[0.08] overflow-hidden">
            <table
              data-testid="withdrawal-history-table"
              className="w-full text-left border-collapse"
            >
              <thead>
                <tr className="bg-[#0d1016] border-b border-white/[0.07] text-[12px] font-medium text-[#7D8590]">
                  <th className="py-3.5 px-5 font-medium">Transaction ID</th>
                  <th className="py-3.5 px-4 font-medium">Date</th>
                  <th className="py-3.5 px-4 font-medium">Status</th>
                  <th className="py-3.5 px-4 font-medium">Type</th>
                  <th className="py-3.5 px-4 font-medium">Method</th>
                  <th className="py-3.5 px-5 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07]">
                {transactions.map((tx) => {
                  const txIdDisplay = formatShortTransactionId(tx.id, tx.orderNumber);
                  const accountSub = resolveLedgerAccountSubtitle({
                    accountType: tx.accountType,
                    accountId: tx.accountId,
                  });
                  const dateParts = formatLedgerDateParts(
                    tx.timestamp,
                    tx.dateFormatted,
                    tx.timeFormatted,
                    userTimezone
                  );
                  const statusInfo = resolveLedgerStatusDisplay(tx.status, tx.rawStatus);
                  const isWithdrawal = String(tx.type).toLowerCase() !== 'deposit';
                  const methodDisplay = resolvePaymentMethodDisplay({
                    paymentSystem: tx.paymentSystem,
                    network: tx.network,
                    payCurrency: tx.payCurrency,
                  });
                  const amountFormatted = formatLedgerAmountUsd(tx.amount);
                  const orderRef = resolveLedgerOrderRef({
                    orderRef: tx.orderRef,
                    txHash: tx.txHash,
                    purse: tx.purse,
                  });

                  const txIdCopyKey = `txid:${txIdDisplay.fullId}`;
                  const orderRefCopyKey = orderRef ? `ref:${orderRef.fullRef}` : '';

                  return (
                    <tr
                      key={tx.id}
                      data-testid={`payment-row-${tx.id}`}
                      className="bg-[#090b0f] hover:bg-[#7dd3fc]/[0.03] transition-colors duration-150"
                    >
                      {/* 1. Transaction ID + Account Label */}
                      <td className="py-4 px-5 align-middle">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="font-mono tabular-nums text-[13px] font-medium text-[#F5F7FA]"
                            title={txIdDisplay.fullId}
                          >
                            {txIdDisplay.shortId}
                          </span>
                          {txIdDisplay.fullId && (
                            <button
                              type="button"
                              aria-label={`Copy transaction ID ${txIdDisplay.shortId}`}
                              data-testid={`copy-txid-${tx.id}`}
                              onClick={() => onCopyText(txIdDisplay.fullId, txIdCopyKey)}
                              className="p-1 rounded text-[#6B7280] hover:text-[#7dd3fc] transition-colors cursor-pointer"
                              title="Copy Transaction ID"
                            >
                              {copiedKey === txIdCopyKey ? (
                                <Check className="w-3.5 h-3.5 text-[#10b981]" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                        <div
                          data-testid={`payment-account-label-${tx.id}`}
                          className={`text-[11px] mt-0.5 font-medium ${
                            accountSub.isFunded ? 'text-[#7dd3fc]/85' : 'text-[#6B7280]'
                          }`}
                        >
                          {accountSub.label}
                        </div>
                      </td>

                      {/* 2. Date (Two-line DD/MM/YYYY + HH:MM, no seconds) */}
                      <td className="py-4 px-4 align-middle font-mono tabular-nums">
                        <div className="text-[13px] text-[#E5E7EB] leading-snug">
                          {dateParts.dateLine}
                        </div>
                        <div className="text-[11px] text-[#7D8590] mt-0.5 leading-snug">
                          {dateParts.timeLine}
                        </div>
                      </td>

                      {/* 3. Status (Compact dot-pill badge) */}
                      <td className="py-4 px-4 align-middle">
                        <StatusDotPill statusKey={statusInfo.key} label={statusInfo.label} />
                      </td>

                      {/* 4. Type (Directional icon + Deposit / Withdrawal) */}
                      <td className="py-4 px-4 align-middle">
                        <div className="inline-flex items-center gap-2 text-[13px] font-medium text-[#E5E7EB]">
                          {isWithdrawal ? (
                            <ArrowUpRight
                              className="w-3.5 h-3.5 text-[#7dd3fc] shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <ArrowDownLeft
                              className="w-3.5 h-3.5 text-[#34d399] shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span>{isWithdrawal ? 'Withdrawal' : 'Deposit'}</span>
                        </div>
                      </td>

                      {/* 5. Method (Crisp crypto/rail icon + 2-line label) */}
                      <td className="py-4 px-4 align-middle">
                        <div className="flex items-center gap-2.5">
                          <MethodCoinIcon iconKey={methodDisplay.iconKey} />
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[#F5F7FA] leading-snug truncate">
                              {methodDisplay.title}
                            </div>
                            <div className="text-[11px] text-[#7D8590] mt-0.5 leading-snug truncate">
                              {methodDisplay.subtitle}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* 6. Amount (Right-aligned bold amount + secondary order/invoice ref with copy) */}
                      <td className="py-4 px-5 align-middle text-right font-mono tabular-nums">
                        <div className="text-[13.5px] font-semibold text-[#F5F7FA] leading-snug">
                          {amountFormatted}
                        </div>
                        {orderRef && (
                          <div className="inline-flex items-center justify-end gap-1 mt-0.5 text-[11px] text-[#7D8590]">
                            <span className="truncate max-w-[130px]" title={orderRef.fullRef}>
                              {orderRef.shortRef}
                            </span>
                            <button
                              type="button"
                              aria-label={`Copy order reference ${orderRef.shortRef}`}
                              data-testid={`copy-order-ref-${tx.id}`}
                              onClick={() => onCopyText(orderRef.fullRef, orderRefCopyKey)}
                              className="p-0.5 rounded text-[#6B7280] hover:text-[#7dd3fc] transition-colors cursor-pointer"
                              title="Copy Order Reference"
                            >
                              {copiedKey === orderRefCopyKey ? (
                                <Check className="w-3 h-3 text-[#10b981]" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* MOBILE COMPACT CARD FEED (md:hidden) */}
          <div data-testid="mobile-payments-feed" className="md:hidden space-y-2.5">
            {transactions.map((tx) => {
              const txIdDisplay = formatShortTransactionId(tx.id, tx.orderNumber);
              const accountSub = resolveLedgerAccountSubtitle({
                accountType: tx.accountType,
                accountId: tx.accountId,
              });
              const dateParts = formatLedgerDateParts(
                tx.timestamp,
                tx.dateFormatted,
                tx.timeFormatted,
                userTimezone
              );
              const statusInfo = resolveLedgerStatusDisplay(tx.status, tx.rawStatus);
              const isWithdrawal = String(tx.type).toLowerCase() !== 'deposit';
              const methodDisplay = resolvePaymentMethodDisplay({
                paymentSystem: tx.paymentSystem,
                network: tx.network,
                payCurrency: tx.payCurrency,
              });
              const amountFormatted = formatLedgerAmountUsd(tx.amount);
              const orderRef = resolveLedgerOrderRef({
                orderRef: tx.orderRef,
                txHash: tx.txHash,
                purse: tx.purse,
              });

              const txIdCopyKey = `txid:${txIdDisplay.fullId}`;
              const orderRefCopyKey = orderRef ? `ref:${orderRef.fullRef}` : '';

              return (
                <div
                  key={tx.id}
                  data-testid={`mobile-payment-card-${tx.id}`}
                  className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-3.5 space-y-3"
                >
                  {/* Row 1: Method + Amount */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <MethodCoinIcon iconKey={methodDisplay.iconKey} />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#F5F7FA] truncate">
                          {methodDisplay.title}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[#7D8590] mt-0.5">
                          <span className="truncate">{methodDisplay.subtitle}</span>
                          <span aria-hidden="true">·</span>
                          <span className={accountSub.isFunded ? 'text-[#7dd3fc]' : 'text-[#8E96A4]'}>
                            {accountSub.label}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="text-[13.5px] font-semibold text-[#F5F7FA]">
                        {amountFormatted}
                      </div>
                      <div className="inline-flex items-center gap-1 text-[11px] text-[#8E96A4] mt-0.5">
                        {isWithdrawal ? (
                          <ArrowUpRight className="w-3 h-3 text-[#7dd3fc]" aria-hidden="true" />
                        ) : (
                          <ArrowDownLeft className="w-3 h-3 text-[#34d399]" aria-hidden="true" />
                        )}
                        <span>{isWithdrawal ? 'Withdrawal' : 'Deposit'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Row 2: Status + Date */}
                  <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.06]">
                    <StatusDotPill statusKey={statusInfo.key} label={statusInfo.label} />
                    <div className="font-mono tabular-nums text-[11.5px] text-[#8E96A4]">
                      <span>{dateParts.dateLine}</span>
                      <span className="mx-1.5 text-[#4B5563]">·</span>
                      <span>{dateParts.timeLine}</span>
                    </div>
                  </div>

                  {/* Row 3: Short TX ID + Order Ref copy controls */}
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#7D8590]">
                    <button
                      type="button"
                      onClick={() => onCopyText(txIdDisplay.fullId, txIdCopyKey)}
                      className="inline-flex items-center gap-1 hover:text-white transition-colors cursor-pointer min-w-0"
                    >
                      <span className="truncate">{txIdDisplay.shortId}</span>
                      {copiedKey === txIdCopyKey ? (
                        <Check className="w-3 h-3 text-[#10b981] shrink-0" />
                      ) : (
                        <Copy className="w-3 h-3 shrink-0" />
                      )}
                    </button>

                    {orderRef && (
                      <button
                        type="button"
                        onClick={() => onCopyText(orderRef.fullRef, orderRefCopyKey)}
                        className="inline-flex items-center gap-1 hover:text-white transition-colors cursor-pointer min-w-0"
                      >
                        <span className="truncate">{orderRef.shortRef}</span>
                        {copiedKey === orderRefCopyKey ? (
                          <Check className="w-3 h-3 text-[#10b981] shrink-0" />
                        ) : (
                          <Copy className="w-3 h-3 shrink-0" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
