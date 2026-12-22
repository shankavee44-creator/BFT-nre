import React, { useState, useEffect, useCallback } from 'react';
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
import { apiGetDepositHistory, apiGetUnifiedTransactions } from '../utils/apiClient';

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
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fetchHistory = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const [unifiedRes, depRes] = await Promise.all([
        apiGetUnifiedTransactions({ type: activeFilter === 'all' ? undefined : activeFilter }),
        activeFilter === 'all' || activeFilter === 'deposit'
          ? apiGetDepositHistory({ userId, email, accountId })
          : Promise.resolve(null),
      ]);

      const mergedMap = new Map<string, any>();

      const txList: any[] = Array.isArray(unifiedRes?.transactions) ? unifiedRes.transactions : [];
      for (const item of txList) {
        const key = String(item.id || item.tx_hash || `${item.tx_type}-${item.created_at}`);
        mergedMap.set(key, item);
      }

      if (depRes && Array.isArray(depRes.deposits)) {
        for (const dep of depRes.deposits) {
          const key = String(dep.id || dep.order_id);
          if (!mergedMap.has(key)) {
            mergedMap.set(key, {
              ...dep,
              tx_type: 'deposit',
              entry_type: 'deposit',
            });
          }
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

      setHistoryItems(records);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to load payment history.');
    } finally {
      setIsLoading(false);
    }
  }, [userId, email, accountId, activeFilter]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  useEffect(() => {
    const handlePaymentEvent = () => {
      fetchHistory();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('bft-deposits-updated', handlePaymentEvent);
      window.addEventListener('bft-payments-updated', handlePaymentEvent);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('bft-deposits-updated', handlePaymentEvent);
        window.removeEventListener('bft-payments-updated', handlePaymentEvent);
      }
    };
  }, [fetchHistory]);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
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

  const renderStatusBadge = (rawStatus: string) => {
    const s = String(rawStatus || 'pending').toLowerCase();
    if (
      s === 'completed' ||
      s === 'finished' ||
      s === 'active' ||
      s === 'paid' ||
      s === 'approved' ||
      s === 'credited'
    ) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
          <CheckCircle2 className="w-3 h-3" />
          <span>{s === 'credited' ? 'Credited' : 'Completed'}</span>
        </span>
      );
    }
    if (s === 'confirming' || s === 'confirmed' || s === 'sending') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/20 text-sky-400 border border-sky-500/30">
          <Loader2 className="w-3 h-3 animate-spin" />
          <span>Confirming</span>
        </span>
      );
    }
    if (s === 'failed' || s === 'expired' || s === 'cancelled' || s === 'rejected' || s === 'declined') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
          <XCircle className="w-3 h-3" />
          <span className="capitalize">{s === 'declined' ? 'Rejected' : s}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
        <Clock className="w-3 h-3" />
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
            <span>Payment & Ledger History</span>
          </h3>
          <p className="text-xs text-slate-400">
            Real-time deposits, withdrawals, funded plans, bonuses, and commissions.
          </p>
        </div>

        <button
          type="button"
          data-testid="refresh-deposit-history-btn"
          disabled={isLoading}
          onClick={fetchHistory}
          className="px-3 py-1.5 rounded bg-[#171B23] hover:bg-[#1C212B] border border-white/[0.08] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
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
          className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/35 text-xs text-rose-300 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMessage}</span>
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
        <div className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#11141A]">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-[#0B0D10] text-slate-400 font-semibold border-b border-white/[0.08]">
              <tr>
                <th className="py-3 px-3">Date / Time</th>
                <th className="py-3 px-3">Type</th>
                <th className="py-3 px-3">Reference</th>
                <th className="py-3 px-3">Details / Network</th>
                <th className="py-3 px-3">Amount</th>
                <th className="py-3 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {historyItems.map((item, idx) => {
                const orderRef = String(item.id || item.order_id || item.tx_hash || `TX-${idx}`);
                const txType = String(item.tx_type || item.entry_type || 'deposit').toLowerCase();
                const amountVal = Number(item.amount || item.package_amount || 0);
                const isOutflow = txType === 'withdrawal' || txType === 'funded_purchase';
                const detailsLabel =
                  item.note ||
                  item.notes ||
                  item.package_name ||
                  item.network ||
                  item.payment_method ||
                  'USDT (TRC-20)';

                return (
                  <tr
                    key={`${orderRef}-${idx}`}
                    data-testid={`deposit-history-row-${orderRef}`}
                    className="hover:bg-[#171B23] transition-colors"
                  >
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-400">
                      {formatDate(item.created_at || item.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-200">
                      {formatTypeLabel(txType)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate max-w-[110px]" title={orderRef}>
                          {orderRef}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(orderRef, `ref-${orderRef}`)}
                          className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
                          title="Copy reference"
                        >
                          {copiedId === `ref-${orderRef}` ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-300 max-w-[210px] truncate" title={detailsLabel}>
                      {detailsLabel}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-bold font-mono tabular-nums whitespace-nowrap ${
                        isOutflow ? 'text-rose-300' : 'text-emerald-400'
                      }`}
                    >
                      {isOutflow ? '-' : '+'}${Math.abs(amountVal).toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {renderStatusBadge(item.status)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
