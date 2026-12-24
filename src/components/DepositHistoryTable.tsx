import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Clock,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Copy,
  Check,
  Loader2,
  FileText,
} from 'lucide-react';
import {
  apiGetDepositHistory,
  apiGetUnifiedTransactions,
  apiSyncNowPaymentsDeposits,
} from '../utils/apiClient';
import { formatCryptoNetworkLabel } from '../utils/neonUnifiedEngine';

interface DepositHistoryTableProps {
  userId?: string;
  email?: string;
  accountId?: string;
  onRefreshRequested?: () => void;
}

type PaymentFilterKey =
  | 'all'
  | 'deposit'
  | 'withdrawal'
  | 'funded_purchase'
  | 'bonus'
  | 'affiliate_commission';

const PAYMENT_FILTERS: Array<{ key: PaymentFilterKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'deposit', label: 'Deposits' },
  { key: 'withdrawal', label: 'Withdrawals' },
  { key: 'funded_purchase', label: 'Plans' },
  { key: 'bonus', label: 'Bonus' },
  { key: 'affiliate_commission', label: 'Commissions' },
];

export const DepositHistoryTable: React.FC<DepositHistoryTableProps> = ({
  userId,
  email,
  accountId,
}) => {
  const [activeFilter, setActiveFilter] = useState<PaymentFilterKey>('all');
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
        const shouldSync =
          opts?.forceSync && (activeFilter === 'all' || activeFilter === 'deposit');
        const [unifiedRes, depRes] = await Promise.all([
          apiGetUnifiedTransactions({ type: activeFilter === 'all' ? undefined : activeFilter }),
          activeFilter === 'all' || activeFilter === 'deposit'
            ? shouldSync
              ? apiSyncNowPaymentsDeposits()
              : apiGetDepositHistory({ userId, email, accountId, sync: true })
            : Promise.resolve(null),
        ]);

        const mergedMap = new Map<string, any>();
        const orderKeyMap = new Map<string, string>();
        const pidKeyMap = new Map<string, string>();

        const mergeRecord = (item: any, preferDepositMeta: boolean) => {
          const idKey = String(item.id || item.tx_hash || `${item.tx_type}-${item.created_at}`);
          const orderKey = item.order_id ? String(item.order_id) : '';
          const pidKey = item.provider_payment_id || item.payment_id ? String(item.provider_payment_id || item.payment_id) : '';
          const existingKey =
            (mergedMap.has(idKey) && idKey) ||
            (orderKey && orderKeyMap.get(orderKey)) ||
            (pidKey && pidKeyMap.get(pidKey)) ||
            '';

          if (existingKey && mergedMap.has(existingKey)) {
            const existing = mergedMap.get(existingKey);
            const merged = preferDepositMeta
              ? {
                  ...existing,
                  status: item.status || existing.status,
                  provider: item.provider || existing.provider,
                  provider_status: item.provider_status || existing.provider_status,
                  provider_payment_id: item.provider_payment_id || existing.provider_payment_id,
                  payment_id: item.payment_id || existing.payment_id,
                  order_id: item.order_id || existing.order_id,
                  pay_currency: item.pay_currency || existing.pay_currency,
                  pay_amount: item.pay_amount ?? existing.pay_amount,
                  account_type: item.account_type || existing.account_type,
                  account_label: item.account_label || existing.account_label,
                }
              : existing;
            mergedMap.set(existingKey, merged);
            if (merged.order_id) orderKeyMap.set(String(merged.order_id), existingKey);
            if (merged.provider_payment_id) pidKeyMap.set(String(merged.provider_payment_id), existingKey);
            return;
          }

          mergedMap.set(idKey, item);
          if (orderKey) orderKeyMap.set(orderKey, idKey);
          if (pidKey) pidKeyMap.set(pidKey, idKey);
        };

        const txList: any[] = Array.isArray(unifiedRes?.transactions) ? unifiedRes.transactions : [];
        for (const item of txList) {
          mergeRecord(item, false);
        }

        if (depRes && Array.isArray(depRes.deposits)) {
          for (const dep of depRes.deposits) {
            mergeRecord(
              {
                ...dep,
                tx_type: 'deposit',
                entry_type: 'deposit',
              },
              true
            );
          }
        }

        if (!unifiedRes?.ok && (!depRes || !depRes.ok)) {
          setErrorMessage(unifiedRes?.error || depRes?.error || 'Failed to load payment history.');
          setHistoryItems([]);
          return;
        }

        const records = Array.from(mergedMap.values()).sort((a, b) => {
          const timeA = new Date(a.created_at_iso || a.created_at || a.createdAt || 0).getTime();
          const timeB = new Date(b.created_at_iso || b.created_at || b.createdAt || 0).getTime();
          return timeB - timeA;
        });

        setHasPendingDeposit(
          records.some((r) => {
            const t = String(r.tx_type || r.entry_type || 'deposit').toLowerCase();
            const s = String(r.status || 'pending').toLowerCase();
            return t === 'deposit' && s === 'pending';
          })
        );

        setHistoryItems(records);
        setLastSyncedAt(
          depRes?.syncedAt || unifiedRes?.syncedAt || new Date().toISOString()
        );
      } catch (err: any) {
        setErrorMessage(err?.message || 'Failed to load payment history.');
      } finally {
        fetchHistoryInFlightRef.current = false;
        setIsLoading(false);
        setIsSyncing(false);
      }
    },
    [userId, email, accountId, activeFilter]
  );

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  useEffect(() => {
    const handlePaymentEvent = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      // If event came straight from syncNowPaymentsHistory() with fresh Neon deposits, hydrate immediately without re-fetching in a loop
      if (detail && Array.isArray(detail.deposits) && (activeFilter === 'all' || activeFilter === 'deposit')) {
        setHistoryItems((prev) => {
          const map = new Map<string, any>();
          const byOrder = new Map<string, string>();
          const byPid = new Map<string, string>();
          const put = (row: any) => {
            const idK = String(row.id || row.order_id || row.payment_id || `${row.tx_type}-${row.created_at}`);
            const oK = row.order_id ? String(row.order_id) : '';
            const pK = row.provider_payment_id || row.payment_id ? String(row.provider_payment_id || row.payment_id) : '';
            const match = (map.has(idK) && idK) || (oK && byOrder.get(oK)) || (pK && byPid.get(pK)) || '';
            const key = match || idK;
            const merged = match ? { ...map.get(match), ...row, id: map.get(match).id } : row;
            map.set(key, merged);
            if (oK) byOrder.set(oK, key);
            if (pK) byPid.set(pK, key);
          };
          if (activeFilter === 'all') {
            for (const p of prev) put(p);
          }
          for (const d of detail.deposits) put({ ...d, tx_type: 'deposit', entry_type: 'deposit' });
          const next = Array.from(map.values()).sort(
            (a, b) =>
              new Date(b.created_at_iso || b.created_at || b.createdAt || 0).getTime() -
              new Date(a.created_at_iso || a.created_at || a.createdAt || 0).getTime()
          );
          setHasPendingDeposit(
            next.some((r) => {
              const t = String(r.tx_type || r.entry_type || 'deposit').toLowerCase();
              const s = String(r.status || 'pending').toLowerCase();
              return t === 'deposit' && s === 'pending';
            })
          );
          return next;
        });
        if (detail.syncedAt) setLastSyncedAt(detail.syncedAt);
        setIsLoading(false);
        return;
      }
      // If a brand-new deposit object was dispatched right on create, optimistically prepend it before re-fetching
      if (detail && detail.id && (detail.order_id || detail.payment_id || detail.provider_payment_id) && (activeFilter === 'all' || activeFilter === 'deposit')) {
        setHistoryItems((prev) => {
          const exists = prev.some(
            (p) =>
              String(p.id) === String(detail.id) ||
              (detail.order_id && String(p.order_id || '') === String(detail.order_id))
          );
          if (exists) return prev;
          setHasPendingDeposit(true);
          return [{ ...detail, tx_type: 'deposit', entry_type: 'deposit' }, ...prev];
        });
      }
      void fetchHistory({ silent: true });
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchHistory({ silent: true });
      }
    };

    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchHistory({ silent: true });
      }
    }, hasPendingDeposit ? 10000 : 25000);

    if (typeof window !== 'undefined') {
      window.addEventListener('bft-deposits-updated', handlePaymentEvent);
      window.addEventListener('bft-payments-updated', handlePaymentEvent);
      window.addEventListener('bft-account-updated', handlePaymentEvent);
      window.addEventListener('focus', handlePaymentEvent);
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      window.clearInterval(pollId);
      if (typeof window !== 'undefined') {
        window.removeEventListener('bft-deposits-updated', handlePaymentEvent);
        window.removeEventListener('bft-payments-updated', handlePaymentEvent);
        window.removeEventListener('bft-account-updated', handlePaymentEvent);
        window.removeEventListener('focus', handlePaymentEvent);
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [fetchHistory, hasPendingDeposit, activeFilter]);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const formatDate = (val: any) => {
    if (!val) return 'Just now';
    try {
      const d = typeof val === 'number' ? new Date(val) : new Date(val);
      return d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return String(val);
    }
  };

  const formatTypeLabel = (rawType: string) => {
    const t = String(rawType || 'deposit').toLowerCase();
    if (t === 'funded_purchase') return 'Funded Plan';
    if (t === 'affiliate_commission') return 'Commission';
    if (t === 'trade_pnl') return 'Trade PnL';
    if (t === 'bonus') return 'Bonus';
    if (t === 'withdrawal') return 'Withdrawal';
    return 'Deposit';
  };

  const renderStatusBadge = (rawStatus: string, providerStatus?: string | null, txType?: string) => {
    const s = String(rawStatus || 'pending').toLowerCase();
    const p = String(providerStatus || '').trim().toLowerCase();
    const tooltip = p ? `Provider status: ${p}` : undefined;
    const isDeposit = String(txType || 'deposit').toLowerCase() === 'deposit';

    if (
      s === 'success' ||
      s === 'completed' ||
      s === 'finished' ||
      s === 'active' ||
      s === 'paid' ||
      s === 'approved' ||
      s === 'credited'
    ) {
      const label =
        s === 'credited'
          ? 'Credited'
          : isDeposit
          ? 'Success'
          : 'Completed';
      return (
        <span
          title={tooltip}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
        >
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          <span>{label}</span>
        </span>
      );
    }

    if (
      s === 'failed' ||
      s === 'expired' ||
      s === 'refunded' ||
      s === 'cancelled' ||
      s === 'rejected' ||
      s === 'declined'
    ) {
      const label = isDeposit
        ? 'Failed'
        : s === 'declined'
        ? 'Rejected'
        : s.charAt(0).toUpperCase() + s.slice(1);
      return (
        <span
          title={tooltip}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30"
        >
          <XCircle className="w-3 h-3 shrink-0" />
          <span>{label}</span>
        </span>
      );
    }

    return (
      <span
        title={tooltip || 'Waiting for confirmation'}
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30"
      >
        <Clock className="w-3 h-3 shrink-0" />
        <span>Pending</span>
      </span>
    );
  };

  return (
    <div className="space-y-3" data-testid="deposit-history-view">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-400" />
            <span>Payment &amp; Ledger History</span>
            {lastSyncedAt && (
              <span
                data-testid="deposit-history-synced-at"
                className="text-[10px] font-mono font-normal text-slate-400"
              >
                · Synced{' '}
                {new Date(lastSyncedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </h3>
          <p className="text-xs text-slate-400">
            Real-time deposits, withdrawals, funded plans, bonuses, and commissions.
          </p>
        </div>

        <button
          type="button"
          data-testid="refresh-deposit-history-btn"
          disabled={isLoading || isSyncing}
          onClick={() => void fetchHistory({ forceSync: true })}
          className="px-3 py-1.5 rounded bg-[#171B23] hover:bg-[#1C212B] border border-white/[0.08] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading || isSyncing ? 'animate-spin' : ''}`} />
          <span>{isSyncing ? 'Syncing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* Compact filter strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar" data-testid="payment-history-filters">
        {PAYMENT_FILTERS.map((f) => {
          const isActive = activeFilter === f.key;
          return (
            <button
              key={f.key}
              type="button"
              data-testid={`payment-filter-${f.key}`}
              onClick={() => setActiveFilter(f.key)}
              className={`px-2.5 py-1 rounded text-[11px] font-semibold whitespace-nowrap border transition-colors cursor-pointer ${
                isActive
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-[#11141A] text-slate-400 border-white/[0.08] hover:text-white hover:bg-[#171B23]'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {errorMessage && (
        <div
          data-testid="deposit-history-error"
          className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/35 text-xs text-rose-300 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            data-testid="deposit-history-retry-btn"
            onClick={() => void fetchHistory({ forceSync: true })}
            disabled={isLoading || isSyncing}
            className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 border border-rose-400/30 font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isLoading || isSyncing ? 'animate-spin' : ''}`} />
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="py-12 flex flex-col items-center justify-center text-slate-400 gap-2">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
          <span className="text-xs">Loading payment history...</span>
        </div>
      ) : historyItems.length === 0 ? (
        <div className="py-12 text-center text-slate-400 bg-[#11141A] rounded-lg border border-white/[0.08]">
          <Clock className="w-8 h-8 mx-auto text-slate-500 mb-2" />
          <p className="text-sm font-semibold text-slate-300">No matching transactions yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Completed and pending ledger entries will appear here in real time.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-white/[0.08] bg-[#11141A] overflow-hidden">
          {(() => {
            const formatTicker = (raw: string) => {
              const c = String(raw || '').toLowerCase().trim();
              if (c.startsWith('usdt')) return 'USDT';
              if (c.startsWith('usdc')) return 'USDC';
              if (c === 'btcusd' || c === 'btc') return 'BTC';
              if (c === 'ethusd' || c === 'eth') return 'ETH';
              if (c === 'trxusd' || c === 'trx') return 'TRX';
              return c.toUpperCase();
            };

            const getNormalizedDepositState = (statusVal: any) => {
              const s = String(statusVal || 'pending').toLowerCase().trim();
              if (['success', 'completed', 'finished', 'credited', 'paid', 'approved'].includes(s)) {
                return 'success';
              }
              if (['failed', 'expired', 'refunded', 'cancelled', 'canceled', 'declined', 'rejected'].includes(s)) {
                return 'failed';
              }
              return 'pending';
            };

            const getAmountDisplay = (item: any, txType: string, amountVal: number) => {
              const abs = Math.abs(amountVal).toFixed(2);
              const isOutflow = txType === 'withdrawal' || txType === 'funded_purchase';
              if (isOutflow) {
                return { text: `-$${abs}`, cls: 'text-rose-300' };
              }
              if (txType === 'deposit') {
                const state = getNormalizedDepositState(item.status);
                if (state === 'failed') {
                  return { text: `$${abs}`, cls: 'text-slate-400 line-through decoration-slate-600' };
                }
                if (state === 'pending') {
                  return { text: `$${abs}`, cls: 'text-amber-300' };
                }
              }
              return { text: `+$${abs}`, cls: 'text-emerald-400' };
            };

            const formatAccountTarget = (item: any) => {
              if (item.account_label) {
                const l = String(item.account_label);
                if (/funded/i.test(l) && !/self/i.test(l)) return 'Funded Account';
                if (/self/i.test(l)) return 'Self Capital';
                return l;
              }
              const at = String(item.account_type || '').toLowerCase();
              if (at === 'live_funded' || at === 'funded' || at === 'challenge') return 'Funded Account';
              if (at === 'demo') return 'Demo';
              return 'Self Capital';
            };

            return (
              <>
                {/* Mobile card list (zero horizontal overflow, Status & Amount immediately visible) */}
                <div className="md:hidden divide-y divide-white/[0.06]" data-testid="deposit-history-mobile-list">
                  {historyItems.map((item, idx) => {
                    const txType = String(item.tx_type || item.entry_type || 'deposit').toLowerCase();
                    const paymentId = String(item.provider_payment_id || item.payment_id || '').trim();
                    const orderId = String(item.order_id || '').trim();
                    const primaryRef = paymentId || orderId || String(item.id || item.tx_hash || `TX-${idx}`);
                    const amountVal = Number(item.amount || item.package_amount || item.price_amount || 0);
                    const amt = getAmountDisplay(item, txType, amountVal);
                    const accountTarget = formatAccountTarget(item);
                    const payMeta =
                      item.pay_amount && item.pay_currency
                        ? `${Number(item.pay_amount)} ${formatTicker(item.pay_currency)}`
                        : '';
                    const formattedNet = item.network ? formatCryptoNetworkLabel(item.network) : '';
                    const detailsLabel =
                      item.note ||
                      item.notes ||
                      item.package_name ||
                      formattedNet ||
                      item.payment_method ||
                      'USDT (TRC-20)';
                    const providerStatus = item.provider_status || null;

                    return (
                      <div key={`m-${primaryRef}-${idx}`} className="p-3 space-y-2 hover:bg-[#171B23] transition-colors">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-100">{formatTypeLabel(txType)}</span>
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-medium bg-white/[0.05] text-slate-300 border border-white/[0.08]">
                                {accountTarget}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {formatDate(item.created_at || item.createdAt)}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span className={`text-xs font-bold font-mono tabular-nums ${amt.cls}`}>{amt.text}</span>
                            {renderStatusBadge(item.status, providerStatus, txType)}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/[0.05] text-[11px]">
                          <div className="min-w-0 text-slate-400 truncate">
                            <span className="text-slate-300">{detailsLabel}</span>
                            {payMeta && <span className="ml-1.5 font-mono text-slate-500">· {payMeta}</span>}
                          </div>
                          <div className="flex items-center gap-2 font-mono text-[10px] text-slate-400">
                            <span className="inline-flex items-center gap-1">
                              <span className="truncate max-w-[100px]" title={primaryRef}>
                                {primaryRef}
                              </span>
                              <button
                                type="button"
                                aria-label={`Copy ${paymentId ? 'payment ID' : 'reference'}`}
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
                                <span className="truncate max-w-[92px]" title={orderId}>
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

                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-[11.5px] text-slate-300">
                    <thead className="bg-[#0B0D10] text-slate-400 font-semibold border-b border-white/[0.08]">
                      <tr>
                        <th className="py-2.5 px-2.5">Date</th>
                        <th className="py-2.5 px-2.5">Type</th>
                        <th className="py-2.5 px-2.5">Payment / Order</th>
                        <th className="py-2.5 px-2.5">Network</th>
                        <th className="py-2.5 px-2.5">Amount</th>
                        <th className="py-2.5 px-2.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {historyItems.map((item, idx) => {
                        const txType = String(item.tx_type || item.entry_type || 'deposit').toLowerCase();
                        const paymentId = String(item.provider_payment_id || item.payment_id || '').trim();
                        const orderId = String(item.order_id || '').trim();
                        const primaryRef = paymentId || orderId || String(item.id || item.tx_hash || `TX-${idx}`);
                        const amountVal = Number(item.amount || item.package_amount || item.price_amount || 0);
                        const amt = getAmountDisplay(item, txType, amountVal);
                        const accountTarget = formatAccountTarget(item);
                        const payMeta =
                          item.pay_amount && item.pay_currency
                            ? `${Number(item.pay_amount)} ${formatTicker(item.pay_currency)}`
                            : '';
                        const formattedNet = item.network ? formatCryptoNetworkLabel(item.network) : '';
                        const detailsLabel =
                          item.note ||
                          item.notes ||
                          item.package_name ||
                          formattedNet ||
                          item.payment_method ||
                          'USDT (TRC-20)';
                        const providerStatus = item.provider_status || null;

                        return (
                          <tr
                            key={`${primaryRef}-${idx}`}
                            data-testid={`deposit-history-row-${primaryRef}`}
                            className="hover:bg-[#171B23] transition-colors"
                          >
                            <td className="py-2.5 px-2.5 text-slate-400 leading-tight max-w-[100px]">
                              {formatDate(item.created_at || item.createdAt)}
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap">
                              <div className="font-semibold text-slate-200">{formatTypeLabel(txType)}</div>
                              <div className="text-[10px] text-slate-400">{accountTarget}</div>
                            </td>
                            <td className="py-2.5 px-2.5 font-mono text-slate-300">
                              <div className="flex flex-col gap-0.5 max-w-[125px]">
                                <div className="flex items-center gap-1">
                                  <span className="truncate max-w-[100px] text-[11px]" title={primaryRef}>
                                    {primaryRef}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Copy ${paymentId ? 'payment ID' : 'reference'}`}
                                    onClick={() => handleCopy(primaryRef, `pid-${primaryRef}-${idx}`)}
                                    className="text-slate-400 hover:text-white p-0.5 cursor-pointer shrink-0"
                                    title={paymentId ? 'Copy payment ID' : 'Copy reference'}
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
                                    <span className="truncate max-w-[96px]" title={orderId}>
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
                            <td className="py-2.5 px-2.5 text-slate-300 max-w-[130px]">
                              <div className="truncate" title={detailsLabel}>
                                {detailsLabel}
                              </div>
                              {payMeta && (
                                <div className="text-[10px] font-mono text-slate-500 truncate">{payMeta}</div>
                              )}
                            </td>
                            <td className={`py-2.5 px-2.5 font-bold font-mono tabular-nums whitespace-nowrap ${amt.cls}`}>
                              {amt.text}
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap text-right">
                              {renderStatusBadge(item.status, providerStatus, txType)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
};
