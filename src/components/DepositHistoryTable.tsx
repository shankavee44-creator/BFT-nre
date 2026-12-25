import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Clock,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Loader2,
  Wallet,
} from 'lucide-react';
import {
  apiGetDepositHistory,
  apiSyncNowPaymentsDeposits,
} from '../utils/apiClient';
import {
  filterStrictDepositRecords,
  formatDepositAccountLabel,
  formatDepositMethodDisplay,
  isStrictDepositRecord,
  normalizeDepositHistoryStatus,
} from '../utils/depositModalHelpers';
import { formatTimeHHMM } from '../utils/tradeRowFormatter';
import { formatDateTimePartsInTimezone } from '../utils/timezonePreference';
import { useUserTimezone } from '../hooks/useUserTimezone';

interface DepositHistoryTableProps {
  userId?: string;
  email?: string;
  accountId?: string;
  onRefreshRequested?: () => void;
}

export const DepositHistoryTable: React.FC<DepositHistoryTableProps> = ({
  userId,
  email,
  accountId,
}) => {
  const { timezone: userTimezone } = useUserTimezone();
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [hasPendingDeposit, setHasPendingDeposit] = useState<boolean>(false);
  const fetchHistoryInFlightRef = useRef<boolean>(false);

  const fetchHistory = useCallback(
    async (opts?: { forceSync?: boolean; silent?: boolean }) => {
      if (fetchHistoryInFlightRef.current && opts?.silent) return;
      fetchHistoryInFlightRef.current = true;
      if (!opts?.silent) setIsLoading(true);
      if (opts?.forceSync) setIsSyncing(true);
      setErrorMessage(null);

      try {
        const depRes = opts?.forceSync
          ? await apiSyncNowPaymentsDeposits()
          : await apiGetDepositHistory({ userId, email, accountId, sync: true });

        if (!depRes?.ok) {
          setErrorMessage(depRes?.error || 'Failed to load deposit history.');
          setHistoryItems([]);
          setHasPendingDeposit(false);
          return;
        }

        const mergedMap = new Map<string, any>();
        const orderKeyMap = new Map<string, string>();
        const pidKeyMap = new Map<string, string>();

        const strictDeposits = filterStrictDepositRecords(depRes.deposits);

        for (const dep of strictDeposits) {
          const idKey = String(
            dep.id || dep.provider_payment_id || dep.payment_id || dep.order_id || dep.tx_hash || dep.created_at
          );
          const orderKey = dep.order_id ? String(dep.order_id) : '';
          const pidKey =
            dep.provider_payment_id || dep.payment_id
              ? String(dep.provider_payment_id || dep.payment_id)
              : '';
          const existingKey =
            (mergedMap.has(idKey) && idKey) ||
            (orderKey && orderKeyMap.get(orderKey)) ||
            (pidKey && pidKeyMap.get(pidKey)) ||
            '';

          if (existingKey && mergedMap.has(existingKey)) {
            const existing = mergedMap.get(existingKey);
            const merged = {
              ...existing,
              ...dep,
              status: dep.status || existing.status,
              provider: dep.provider || existing.provider,
              provider_status: dep.provider_status || existing.provider_status,
              provider_payment_id: dep.provider_payment_id || existing.provider_payment_id,
              payment_id: dep.payment_id || existing.payment_id,
              order_id: dep.order_id || existing.order_id,
              pay_currency: dep.pay_currency || existing.pay_currency,
              pay_amount: dep.pay_amount ?? existing.pay_amount,
              account_type: dep.account_type || existing.account_type,
              account_label: dep.account_label || existing.account_label,
            };
            mergedMap.set(existingKey, merged);
            if (merged.order_id) orderKeyMap.set(String(merged.order_id), existingKey);
            if (merged.provider_payment_id) pidKeyMap.set(String(merged.provider_payment_id), existingKey);
          } else {
            mergedMap.set(idKey, dep);
            if (orderKey) orderKeyMap.set(orderKey, idKey);
            if (pidKey) pidKeyMap.set(pidKey, idKey);
          }
        }

        const records = filterStrictDepositRecords(Array.from(mergedMap.values())).sort((a, b) => {
          const timeA = new Date(a.created_at_iso || a.created_at || a.createdAt || 0).getTime();
          const timeB = new Date(b.created_at_iso || b.created_at || b.createdAt || 0).getTime();
          return timeB - timeA;
        });

        setHasPendingDeposit(
          records.some((r) => normalizeDepositHistoryStatus(r.status, r.provider_status) === 'Pending')
        );
        setHistoryItems(records);
        setLastSyncedAt(depRes.syncedAt || new Date().toISOString());
      } catch (err: any) {
        setErrorMessage(err?.message || 'Failed to load deposit history.');
      } finally {
        fetchHistoryInFlightRef.current = false;
        setIsLoading(false);
        setIsSyncing(false);
      }
    },
    [userId, email, accountId]
  );

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  useEffect(() => {
    const handleDepositEvent = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (detail && Array.isArray(detail.deposits)) {
        const strictIncoming = filterStrictDepositRecords(detail.deposits);
        setHistoryItems((prev) => {
          const map = new Map<string, any>();
          const byOrder = new Map<string, string>();
          const byPid = new Map<string, string>();
          const put = (row: any) => {
            if (!isStrictDepositRecord(row)) return;
            const idK = String(row.id || row.order_id || row.payment_id || row.created_at || '');
            if (!idK) return;
            const oK = row.order_id ? String(row.order_id) : '';
            const pK =
              row.provider_payment_id || row.payment_id
                ? String(row.provider_payment_id || row.payment_id)
                : '';
            const match =
              (map.has(idK) && idK) ||
              (oK && byOrder.get(oK)) ||
              (pK && byPid.get(pK)) ||
              '';
            const key = match || idK;
            const merged = match ? { ...map.get(match), ...row, id: map.get(match).id } : row;
            map.set(key, merged);
            if (oK) byOrder.set(oK, key);
            if (pK) byPid.set(pK, key);
          };
          for (const p of filterStrictDepositRecords(prev)) put(p);
          for (const d of strictIncoming) put(d);
          const next = filterStrictDepositRecords(Array.from(map.values())).sort(
            (a, b) =>
              new Date(b.created_at_iso || b.created_at || b.createdAt || 0).getTime() -
              new Date(a.created_at_iso || a.created_at || a.createdAt || 0).getTime()
          );
          setHasPendingDeposit(
            next.some((r) => normalizeDepositHistoryStatus(r.status, r.provider_status) === 'Pending')
          );
          return next;
        });
        if (detail.syncedAt) setLastSyncedAt(detail.syncedAt);
        setIsLoading(false);
        return;
      }

      if (
        detail &&
        detail.id &&
        (detail.order_id || detail.payment_id || detail.provider_payment_id) &&
        isStrictDepositRecord(detail)
      ) {
        setHistoryItems((prev) => {
          const cleanPrev = filterStrictDepositRecords(prev);
          const exists = cleanPrev.some(
            (p) =>
              String(p.id) === String(detail.id) ||
              (detail.order_id && String(p.order_id || '') === String(detail.order_id))
          );
          if (exists) return cleanPrev;
          setHasPendingDeposit(true);
          return [detail, ...cleanPrev];
        });
      }
      void fetchHistory({ silent: true });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchHistory({ silent: true });
      }
    };

    const handleOnline = () => {
      void fetchHistory({ silent: true });
    };

    let lastScrollMs = 0;
    const handleScrollActivity = () => {
      lastScrollMs = Date.now();
    };
    window.addEventListener('scroll', handleScrollActivity, { capture: true, passive: true });
    window.addEventListener('touchmove', handleScrollActivity, { passive: true });

    const pollId = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastScrollMs < 450) return;
      void fetchHistory({ silent: true });
    }, hasPendingDeposit ? 10000 : 25000);

    window.addEventListener('bft-deposits-updated', handleDepositEvent);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(pollId);
      window.removeEventListener('scroll', handleScrollActivity, { capture: true } as EventListenerOptions);
      window.removeEventListener('touchmove', handleScrollActivity);
      window.removeEventListener('bft-deposits-updated', handleDepositEvent);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchHistory, hasPendingDeposit]);

  const handleCopy = (text: string, key: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const renderStatusBadge = (statusVal: string, providerStatus?: string | null) => {
    const normalized = normalizeDepositHistoryStatus(statusVal, providerStatus);
    const titleHint = providerStatus ? `Provider status: ${providerStatus}` : normalized;

    if (normalized === 'Success') {
      return (
        <span
          title={titleHint}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[10px] font-semibold border border-emerald-500/25"
        >
          <CheckCircle2 className="w-3 h-3" />
          Success
        </span>
      );
    }

    if (normalized === 'Failed') {
      return (
        <span
          title={titleHint}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/10 text-rose-400 text-[10px] font-semibold border border-rose-500/25"
        >
          <XCircle className="w-3 h-3" />
          Failed
        </span>
      );
    }

    return (
      <span
        title={titleHint}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/10 text-sky-300 text-[10px] font-semibold border border-sky-400/25"
      >
        <Clock className="w-3 h-3" />
        Pending
      </span>
    );
  };

  return (
    <div className="space-y-3" data-testid="deposit-history-table-container">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[13px] font-semibold text-white flex items-center gap-1.5">
            <Wallet className="w-4 h-4 text-sky-300" />
            <span>Deposit History</span>
            {lastSyncedAt && (
              <span
                data-testid="deposit-history-synced-at"
                className="text-[11px] font-normal text-slate-400 font-mono tabular-nums"
              >
                · Synced {formatTimeHHMM(lastSyncedAt, userTimezone)}
              </span>
            )}
          </h3>
          <p className="text-[11px] text-slate-400 mt-0.5">
            NOWPayments deposit records &amp; confirmation status.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchHistory({ forceSync: true })}
          disabled={isLoading || isSyncing}
          data-testid="refresh-deposit-history-btn"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0d1118] hover:bg-[#131922] border border-sky-300/15 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-sky-300 ${isLoading || isSyncing ? 'animate-spin' : ''}`} />
          <span>{isSyncing ? 'Syncing...' : 'Refresh'}</span>
        </button>
      </div>

      {isLoading ? (
        <div className="flex flex-col items-center justify-center py-10 gap-2 text-slate-400 text-xs">
          <Loader2 className="w-5 h-5 animate-spin text-sky-300" />
          <span>Loading deposit records...</span>
        </div>
      ) : errorMessage ? (
        <div
          data-testid="deposit-history-error"
          className="rounded-lg bg-rose-500/10 border border-rose-500/20 p-3 flex items-center justify-between gap-2 text-xs text-rose-300"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => void fetchHistory()}
            className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : historyItems.length === 0 ? (
        <div
          data-testid="deposit-history-empty"
          className="rounded-xl border border-sky-300/15 bg-[#0d1118] py-10 px-4 text-center space-y-2"
        >
          <div className="w-9 h-9 rounded-lg bg-sky-400/10 border border-sky-300/20 flex items-center justify-center mx-auto text-sky-300">
            <Wallet className="w-4 h-4" />
          </div>
          <p className="text-[13px] font-semibold text-slate-200">No deposits yet</p>
          <p className="text-[11px] text-slate-400">
            Your NOWPayments deposits will appear here once created.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-sky-300/15 bg-[#0d1118] overflow-hidden">
          <div className="md:hidden divide-y divide-white/[0.06]" data-testid="deposit-history-mobile-list">
            {historyItems.map((item, idx) => {
              const paymentId = String(item.provider_payment_id || item.payment_id || '').trim();
              const orderId = String(item.order_id || '').trim();
              const primaryRef = paymentId || orderId || String(item.id || `DEP-${idx}`);
              const accountTarget = formatDepositAccountLabel(item);
              const { methodTitle, currencyLine } = formatDepositMethodDisplay(item);
              const amountNum = Number(item.price_amount ?? item.amount ?? 0);
              const amountText = `$${(Number.isFinite(amountNum) ? amountNum : 0).toFixed(2)}`;

              return (
                <div
                  key={`m-${primaryRef}-${idx}`}
                  data-testid={`deposit-history-mobile-row-${primaryRef}`}
                  className="p-3 space-y-2 hover:bg-[#131922] transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                            accountTarget === 'Funded Account'
                              ? 'bg-sky-400/10 text-sky-300 border-sky-300/25'
                              : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                          }`}
                        >
                          {accountTarget}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-1 truncate">
                        {(() => {
                          const dp = formatDateTimePartsInTimezone(
                            item.created_at_iso || item.created_at || item.createdAt,
                            userTimezone
                          );
                          return `${dp.dateLine} · ${dp.timeLine}`;
                        })()}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="text-xs font-bold font-mono tabular-nums text-emerald-400">
                        {amountText}
                      </span>
                      {renderStatusBadge(item.status, item.provider_status)}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06] text-[11px]">
                    <div className="min-w-0 text-slate-300 truncate">
                      <span className="font-semibold text-white">{methodTitle}</span>
                      <span className="ml-1.5 font-mono text-slate-400">· {currencyLine}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-[10px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <span className="truncate max-w-[100px]" title={primaryRef}>
                          {primaryRef}
                        </span>
                        <button
                          type="button"
                          aria-label={paymentId ? 'Copy payment ID' : 'Copy order ID'}
                          onClick={() => handleCopy(primaryRef, `m-pid-${primaryRef}-${idx}`)}
                          className="text-slate-400 hover:text-white p-0.5 cursor-pointer shrink-0"
                        >
                          {copiedId === `m-pid-${primaryRef}-${idx}` ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </span>
                      {orderId && orderId !== primaryRef && (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <span className="truncate max-w-[90px]" title={orderId}>
                            {orderId}
                          </span>
                          <button
                            type="button"
                            aria-label="Copy order ID"
                            onClick={() => handleCopy(orderId, `m-oid-${orderId}-${idx}`)}
                            className="text-slate-500 hover:text-slate-300 p-0.5 cursor-pointer shrink-0"
                          >
                            {copiedId === `m-oid-${orderId}-${idx}` ? (
                              <Check className="w-2.5 h-2.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-2.5 h-2.5" />
                            )}
                          </button>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-[11.5px] text-slate-300">
              <thead className="bg-[#090b0f] text-slate-400 font-semibold border-b border-sky-300/15">
                <tr>
                  <th className="py-2.5 px-2.5">Date</th>
                  <th className="py-2.5 px-2.5">Account</th>
                  <th className="py-2.5 px-2.5">Payment / Order</th>
                  <th className="py-2.5 px-2.5">Method</th>
                  <th className="py-2.5 px-2.5">Amount</th>
                  <th className="py-2.5 px-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {historyItems.map((item, idx) => {
                  const paymentId = String(item.provider_payment_id || item.payment_id || '').trim();
                  const orderId = String(item.order_id || '').trim();
                  const primaryRef = paymentId || orderId || String(item.id || `DEP-${idx}`);
                  const accountTarget = formatDepositAccountLabel(item);
                  const { methodTitle, currencyLine } = formatDepositMethodDisplay(item);
                  const amountNum = Number(item.price_amount ?? item.amount ?? 0);
                  const amountText = `$${(Number.isFinite(amountNum) ? amountNum : 0).toFixed(2)}`;

                  return (
                    <tr
                      key={`${primaryRef}-${idx}`}
                      data-testid={`deposit-history-row-${primaryRef}`}
                      className="hover:bg-[#131922] transition-colors"
                    >
                      <td className="py-2.5 px-2.5 font-mono tabular-nums text-slate-400 leading-tight max-w-[105px]">
                        {(() => {
                          const dp = formatDateTimePartsInTimezone(
                            item.created_at_iso || item.created_at || item.createdAt,
                            userTimezone
                          );
                          return (
                            <>
                              <div className="text-[11px] text-slate-200">{dp.dateLine}</div>
                              <div className="text-[10px] text-slate-400">{dp.timeLine}</div>
                            </>
                          );
                        })()}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[10.5px] font-semibold border ${
                            accountTarget === 'Funded Account'
                              ? 'bg-sky-400/10 text-sky-300 border-sky-300/25'
                              : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                          }`}
                        >
                          {accountTarget}
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 font-mono text-slate-300">
                        <div className="flex flex-col gap-0.5 max-w-[130px]">
                          <div className="flex items-center gap-1">
                            <span className="truncate max-w-[104px] text-[11px]" title={primaryRef}>
                              {primaryRef}
                            </span>
                            <button
                              type="button"
                              aria-label={paymentId ? 'Copy payment ID' : 'Copy order ID'}
                              onClick={() => handleCopy(primaryRef, `pid-${primaryRef}-${idx}`)}
                              className="text-slate-400 hover:text-white p-0.5 cursor-pointer shrink-0"
                              title={paymentId ? 'Copy payment ID' : 'Copy order ID'}
                            >
                              {copiedId === `pid-${primaryRef}-${idx}` ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                          {orderId && orderId !== primaryRef && (
                            <div className="flex items-center gap-1 text-[10px] text-slate-500">
                              <span className="truncate max-w-[98px]" title={orderId}>
                                {orderId}
                              </span>
                              <button
                                type="button"
                                aria-label="Copy order ID"
                                onClick={() => handleCopy(orderId, `oid-${orderId}-${idx}`)}
                                className="text-slate-500 hover:text-slate-300 p-0.5 cursor-pointer shrink-0"
                                title="Copy order ID"
                              >
                                {copiedId === `oid-${orderId}-${idx}` ? (
                                  <Check className="w-2.5 h-2.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5" />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 text-slate-300 max-w-[135px]">
                        <div className="font-semibold text-slate-200 truncate">{methodTitle}</div>
                        <div className="text-[10px] font-mono text-slate-400 truncate">{currencyLine}</div>
                      </td>
                      <td className="py-2.5 px-2.5 font-bold font-mono tabular-nums whitespace-nowrap text-emerald-400">
                        {amountText}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap text-right">
                        {renderStatusBadge(item.status, item.provider_status)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
