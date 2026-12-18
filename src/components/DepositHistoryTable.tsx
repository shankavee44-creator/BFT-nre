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
import { apiGetDepositHistory } from '../utils/apiClient';
import { supabase } from '../utils/supabase';
import {
  fetchUserDepositsFromSupabase,
  applyUserDepositRealtimeEvent,
  normalizeUserDepositRecord,
} from '../utils/depositBonus';

interface DepositHistoryTableProps {
  userId?: string;
  accountId?: string;
  onRefreshRequested?: () => void;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DepositHistoryTable: React.FC<DepositHistoryTableProps> = ({
  userId,
  accountId,
}) => {
  const [historyItems, setHistoryItems] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(() =>
    userId && UUID_REGEX.test(userId) ? userId : null
  );

  const fetchHistory = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      // 1. Primary fetch from Supabase `public.deposits` filtered by current user_id ordered by created_at DESC
      const supaRes = await fetchUserDepositsFromSupabase({
        userId,
        includeLocalMirror: true,
        supabaseClient: supabase,
      });

      if (supaRes.userId) {
        setResolvedUserId(supaRes.userId);
      }

      if (!supaRes.ok && supaRes.error) {
        setErrorMessage(supaRes.error);
      }

      const combinedMap = new Map<string, any>();
      for (const d of supaRes.deposits) {
        if (d?.id) {
          combinedMap.set(String(d.id), d);
        }
      }

      // 2. Also merge backend API deposit records if any exist for this user
      try {
        const res = await apiGetDepositHistory({
          userId: supaRes.userId || userId,
          accountId,
        });
        if (res && res.ok) {
          const apiRecords = res.deposits || res.cryptoDeposits || res.transactions || [];
          for (const r of apiRecords) {
            if (r?.id) {
              const norm = normalizeUserDepositRecord(r);
              if (!combinedMap.has(String(norm.id))) {
                combinedMap.set(String(norm.id), norm);
              }
            }
          }
        }
      } catch {
        // non-blocking backend fallback
      }

      const records = Array.from(combinedMap.values()).sort((a, b) => {
        const timeA = new Date(a.created_at || a.createdAt || 0).getTime();
        const timeB = new Date(b.created_at || b.createdAt || 0).getTime();
        return timeB - timeA;
      });

      setHistoryItems(records);
    } catch (err: any) {
      console.warn('Error loading deposit history:', err);
      setErrorMessage(err?.message || 'Failed to load deposit history from public.deposits.');
    } finally {
      setIsLoading(false);
    }
  }, [userId, accountId]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  // Listen to immediate local deposit submissions and Supabase Realtime (`postgres_changes`) on `public.deposits`
  useEffect(() => {
    const activeUid =
      resolvedUserId || (userId && UUID_REGEX.test(userId) ? userId : null);

    const handleLocalDepositEvent = (evt: Event) => {
      const customEvt = evt as CustomEvent;
      if (customEvt?.detail) {
        setHistoryItems((prev) =>
          applyUserDepositRealtimeEvent(
            prev,
            { eventType: 'INSERT', new: customEvt.detail },
            activeUid
          )
        );
      } else {
        fetchHistory();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('bft-deposits-updated', handleLocalDepositEvent);
    }

    let channel: any = null;
    if (supabase && activeUid) {
      try {
        channel = supabase
          .channel(`public:deposits:user_${activeUid}`)
          .on(
            'postgres_changes',
            {
              event: '*',
              schema: 'public',
              table: 'deposits',
              filter: `user_id=eq.${activeUid}`,
            },
            (payload: any) => {
              setHistoryItems((prev) =>
                applyUserDepositRealtimeEvent(prev, payload, activeUid)
              );
            }
          )
          .subscribe();
      } catch (subErr) {
        console.warn('[DepositHistoryTable] Realtime subscription error:', subErr);
      }
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('bft-deposits-updated', handleLocalDepositEvent);
      }
      if (channel && supabase) {
        supabase.removeChannel(channel).catch(() => {});
      }
    };
  }, [resolvedUserId, userId, fetchHistory]);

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

  const renderStatusBadge = (rawStatus: string) => {
    const s = String(rawStatus || 'pending').toLowerCase();
    if (s === 'completed' || s === 'finished' || s === 'active' || s === 'paid' || s === 'approved') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
          <CheckCircle2 className="w-3 h-3" />
          <span>Approved</span>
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
    <div className="space-y-4" data-testid="deposit-history-view">
      <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-sky-300" />
            <span>Crypto Deposit History</span>
          </h3>
          <p className="text-xs text-slate-400">
            Real-time record of your crypto deposits synced directly from Supabase (<code className="text-sky-300">public.deposits</code>).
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
          <Loader2 className="w-6 h-6 animate-spin text-sky-300" />
          <span className="text-xs">Loading crypto deposit history...</span>
        </div>
      ) : historyItems.length === 0 ? (
        <div className="py-12 text-center text-slate-400 bg-[#11141A] rounded-lg border border-white/[0.08]">
          <Clock className="w-8 h-8 mx-auto text-slate-500 mb-2" />
          <p className="text-sm font-semibold text-slate-300">No crypto deposit transactions yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Submitted crypto deposits will appear here in real time.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-white/[0.08] bg-[#11141A]">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-[#0B0D10] text-slate-400 font-semibold border-b border-white/[0.08]">
              <tr>
                <th className="py-3 px-3.5">Date / Time</th>
                <th className="py-3 px-3.5">Reference ID</th>
                <th className="py-3 px-3.5">Method / Network</th>
                <th className="py-3 px-3.5">Amount</th>
                <th className="py-3 px-3.5">Wallet Address / TX</th>
                <th className="py-3 px-3.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {historyItems.map((item, idx) => {
                const orderRef = item.id || item.order_id || `DEP-${idx}`;
                const amountVal = Number(item.amount || item.package_amount || 0);
                const networkLabel =
                  item.network ||
                  item.package_name ||
                  item.payment_method ||
                  'USDT (TRC-20)';
                const walletAddr = item.wallet_address || item.address || item.tx_hash || '—';

                return (
                  <tr
                    key={`${orderRef}-${idx}`}
                    data-testid={`deposit-history-row-${orderRef}`}
                    className="hover:bg-[#171B23] transition-colors"
                  >
                    <td className="py-3 px-3.5 whitespace-nowrap text-slate-400">
                      {formatDate(item.created_at || item.createdAt)}
                    </td>
                    <td className="py-3 px-3.5 font-mono text-slate-200">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate max-w-[120px]" title={orderRef}>
                          {orderRef}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(orderRef, `ref-${orderRef}`)}
                          className="text-slate-400 hover:text-white p-0.5"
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
                    <td className="py-3 px-3.5 font-medium text-white max-w-[180px] truncate" title={networkLabel}>
                      {networkLabel}
                    </td>
                    <td className="py-3 px-3.5 font-bold font-mono text-emerald-400 whitespace-nowrap">
                      ${amountVal.toFixed(2)} USD
                    </td>
                    <td className="py-3 px-3.5 font-mono text-[11px] text-slate-400 max-w-[160px] truncate">
                      {walletAddr !== '—' ? (
                        <div className="flex items-center gap-1">
                          <span className="truncate" title={walletAddr}>
                            {walletAddr}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(walletAddr, `addr-${idx}`)}
                            className="text-slate-400 hover:text-white p-0.5 shrink-0"
                            title="Copy address"
                          >
                            {copiedId === `addr-${idx}` ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-3.5 whitespace-nowrap">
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

