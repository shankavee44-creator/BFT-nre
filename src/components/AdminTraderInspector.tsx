import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  apiDownloadAdminTraderTradesCsv,
  apiGetAdminTraderDetail,
  apiGetAdminTraderTrades,
  apiGetAdminTraders,
  apiSyncAdminTraderDeposits,
  getStoredAuthToken,
} from '../utils/apiClient';
import { startAuthenticatedRealtimeStream } from '../utils/realtimeSyncClient';
import { soundEngine } from '../utils/soundEffects';

export interface AdminTraderSummary {
  id: string;
  canonicalUserId: string | null;
  email: string;
  fullName: string;
  numericId: string | null;
  role: 'admin' | 'trader';
  kycStatus: string;
  twoFaEnabled: boolean;
  country: string;
  referralCode: string | null;
  referredBy: string | null;
  fundedBalance: number;
  selfCapitalBalance: number;
  demoBalance: number;
  fundedAccountsCount: number;
  hasActiveFunded: boolean;
  hasBreachedFunded: boolean;
  accountStateBadge: 'live_funded' | 'breached' | 'self_capital' | 'demo';
  totalTrades: number;
  wonTrades: number;
  lostTrades: number;
  winRate: number;
  lastTradeAt: string | null;
  flagCount: number;
  createdAt: string;
}

export interface AdminKpiStripData {
  totalTraders: number;
  activeFunded: number;
  selfCapitalBalance: number;
  totalDeposits: number;
  pendingWithdrawals: number;
  winLossRatio: number;
  wonTradesCount: number;
  lostTradesCount: number;
}

export interface AdminTraderDetailData {
  profile: {
    id: string;
    canonicalUserId: string | null;
    email: string;
    fullName: string;
    numericId: string | null;
    role: string;
    country: string;
    kycStatus: string;
    kycSubmittedAt: string | null;
    kycVerifiedAt: string | null;
    kycRejectionReason: string | null;
    twoFaEnabled: boolean;
    twoFaVerifiedAt: string | null;
    referralCode: string | null;
    referredBy: string | null;
    affiliateBalance: number;
    totalReferralEarnings: number;
    createdAt: string;
  };
  accounts: Array<{
    id: string;
    accountType: 'live_funded' | 'self_capital' | 'demo';
    accountLabel: 'Funded Account' | 'Live Account' | 'Demo Account';
    initialBalance: number;
    balance: number;
    status: string;
    breachReason: string | null;
    updatedAt: string | null;
  }>;
  referrals: {
    rates: { tier1: number; tier2: number; tier3: number };
    uplines: Array<{
      tierLevel: number;
      id: string;
      email: string;
      fullName: string;
      referralCode: string | null;
    }>;
    downlineCounts: {
      tier1: number;
      tier2: number;
      tier3: number;
      total: number;
    };
    tierEarnings: { tier1: number; tier2: number; tier3: number };
  };
  stats: {
    recentTradesCount: number;
    wonCount: number;
    lostCount: number;
    winRate: number;
  };
  deposits: Array<{
    id: string;
    provider: string;
    providerPaymentId: string | null;
    orderId: string | null;
    network: string;
    amountUsd: number;
    payAmount: number | null;
    payCurrency: string | null;
    payAddress: string | null;
    status: 'pending' | 'success' | 'failed';
    providerStatus: string | null;
    accountType: string;
    accountLabel: string;
    createdAt: string;
    updatedAt: string | null;
    creditedAt: string | null;
  }>;
  withdrawals: Array<{
    id: string;
    accountType: string;
    accountLabel: string;
    amount: number;
    fee: number;
    netAmount: number;
    destination: string;
    txHash: string | null;
    status: string;
    createdAt: string;
    processedAt: string | null;
  }>;
  riskAnalysis: {
    riskLevel: 'low' | 'elevated' | 'high';
    shortDurationAttempts: number;
    martingaleFlags: number;
    hedgingFlags: number;
    breachedAccounts: number;
    flags: Array<{
      id: string;
      category: string;
      severity: 'warning' | 'critical';
      title: string;
      detail: string;
      tradeId: string | null;
      accountType: string;
      occurredAt: string;
    }>;
    drawdownSummary: Array<{
      accountId: string;
      accountLabel: string;
      status: string;
      initialBalance: number;
      balance: number;
      overallDrawdownPct: number;
      dailyLimitPct: number;
      overallLimitPct: number;
      breachReason: string | null;
    }>;
  };
  sessions: Array<{
    id: string;
    deviceSummary: string;
    maskedIp: string;
    status: string;
    createdAt: string | null;
    lastSeenAt: string | null;
  }>;
  auditLog: Array<{
    id: string;
    action: string;
    adminEmail: string;
    summary: string;
    createdAt: string;
  }>;
  syncedAt: string;
}

interface AdminTraderTradeRow {
  id: string;
  settlementAuditId: string;
  pair: string;
  direction: 'CALL' | 'PUT';
  stake: number;
  payoutPct: number;
  payoutAmount: number;
  profitLoss: number;
  entryPrice: number;
  exitPrice: number | null;
  durationSeconds: number;
  status: 'open' | 'won' | 'lost' | 'draw';
  accountType: 'live_funded' | 'self_capital' | 'demo';
  accountLabel: string;
  breachReason: string | null;
  openedAt: string;
  settledAt: string | null;
}

interface AdminTraderInspectorProps {
  onRequestBalanceEdit?: (payload: {
    user: { id: string; full_name: string; email: string };
    account: { id: string; current_balance: number; tier: string; accountCategory: string; phase: string };
  }) => void;
  onSyncNotice?: (type: 'success' | 'error', message: string) => void;
}

function formatUsd(value: number): string {
  return `$${Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatSyncTime(iso: string | null | undefined): string {
  if (!iso) return 'Syncing...';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Syncing...';
  return d.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getAccountStateLabel(state: AdminTraderSummary['accountStateBadge']): {
  label: string;
  colorClass: string;
} {
  switch (state) {
    case 'live_funded':
      return { label: 'Funded Active', colorClass: 'text-[#7dd3fc]' };
    case 'breached':
      return { label: 'Funded Breached', colorClass: 'text-rose-400' };
    case 'self_capital':
      return { label: 'Live Capital', colorClass: 'text-[#10b981]' };
    default:
      return { label: 'Demo Only', colorClass: 'text-slate-400' };
  }
}

export const AdminTraderInspector: React.FC<AdminTraderInspectorProps> = ({
  onRequestBalanceEdit,
  onSyncNotice,
}) => {
  // List state
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [accountStateFilter, setAccountStateFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalTraders, setTotalTraders] = useState<number>(0);
  const [traders, setTraders] = useState<AdminTraderSummary[]>([]);
  const [kpis, setKpis] = useState<AdminKpiStripData | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState<boolean>(true);
  const [listError, setListError] = useState<string | null>(null);

  // Drawer state
  const [selectedTraderId, setSelectedTraderId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<
    'overview' | 'trades' | 'payments' | 'risk'
  >('overview');
  const [traderDetail, setTraderDetail] = useState<AdminTraderDetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Trade History tab state inside Drawer
  const [trades, setTrades] = useState<AdminTraderTradeRow[]>([]);
  const [tradesLoading, setTradesLoading] = useState<boolean>(false);
  const [tradesTotal, setTradesTotal] = useState<number>(0);
  const [tradesPage, setTradesPage] = useState<number>(1);
  const [tradesTotalPages, setTradesTotalPages] = useState<number>(1);
  const [tradeAccountFilter, setTradeAccountFilter] = useState<string>('all');
  const [tradeStatusFilter, setTradeStatusFilter] = useState<string>('all');
  const [tradeFromDate, setTradeFromDate] = useState<string>('');
  const [tradeToDate, setTradeToDate] = useState<string>('');
  const [csvExporting, setCsvExporting] = useState<boolean>(false);

  // Payments manual sync state
  const [depositSyncing, setDepositSyncing] = useState<boolean>(false);
  const [depositSyncSummary, setDepositSyncSummary] = useState<string | null>(null);

  const selectedTraderRef = useRef<string | null>(null);
  const drawerTabRef = useRef(drawerTab);
  const listErrorRef = useRef<string | null>(null);
  const lastFetchedDetailIdRef = useRef<string | null>(null);
  const initialSseSnapshotSkippedRef = useRef<boolean>(false);
  selectedTraderRef.current = selectedTraderId;
  drawerTabRef.current = drawerTab;
  listErrorRef.current = listError;

  // Debounce search input cleanly
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setDebouncedQuery(searchInput.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchTraders = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setListLoading(true);
      setListError(null);
      const res = await apiGetAdminTraders({
        q: debouncedQuery,
        accountState: accountStateFilter,
        status: statusFilter,
        page,
        limit: 20,
      });
      if (!opts?.silent) setListLoading(false);
      if (res?.ok) {
        setTraders(Array.isArray(res.traders) ? res.traders : []);
        setTotalTraders(Number(res.total ?? 0));
        setTotalPages(Math.max(1, Number(res.totalPages ?? 1)));
        if (res.kpis) setKpis(res.kpis);
        if (res.syncedAt) setSyncedAt(String(res.syncedAt));
      } else {
        setListError(res?.error || 'Unable to load traders.');
      }
    },
    [debouncedQuery, accountStateFilter, statusFilter, page]
  );

  const fetchTraderDetail = useCallback(
    async (traderId: string, opts?: { silent?: boolean }) => {
      if (!opts?.silent) setDetailLoading(true);
      setDetailError(null);
      const res = await apiGetAdminTraderDetail(traderId);
      if (!opts?.silent) setDetailLoading(false);
      if (res?.ok && res.trader) {
        setTraderDetail(res.trader);
        if (res.syncedAt) setSyncedAt(String(res.syncedAt));
      } else {
        setDetailError(res?.error || 'Unable to load trader detail.');
      }
    },
    []
  );

  const fetchTraderTrades = useCallback(
    async (traderId: string, targetPage: number, opts?: { silent?: boolean }) => {
      if (!opts?.silent) setTradesLoading(true);
      const res = await apiGetAdminTraderTrades(traderId, {
        accountType: tradeAccountFilter,
        status: tradeStatusFilter,
        from: tradeFromDate || undefined,
        to: tradeToDate || undefined,
        page: targetPage,
        limit: 20,
      });
      if (!opts?.silent) setTradesLoading(false);
      if (res?.ok) {
        setTrades(Array.isArray(res.trades) ? res.trades : []);
        setTradesTotal(Number(res.total ?? 0));
        setTradesPage(Number(res.page ?? targetPage));
        setTradesTotalPages(Math.max(1, Number(res.totalPages ?? 1)));
        if (res.syncedAt) setSyncedAt(String(res.syncedAt));
      }
    },
    [tradeAccountFilter, tradeStatusFilter, tradeFromDate, tradeToDate]
  );

  // Initial & filter-driven list fetch
  useEffect(() => {
    void fetchTraders();
  }, [fetchTraders]);

  // Load drawer detail when opened and fetch paginated trades when on 'trades' tab
  useEffect(() => {
    if (!selectedTraderId) {
      lastFetchedDetailIdRef.current = null;
      setTraderDetail(null);
      setDepositSyncSummary(null);
      return;
    }
    const isInitialOpen = lastFetchedDetailIdRef.current !== selectedTraderId;
    lastFetchedDetailIdRef.current = selectedTraderId;
    void fetchTraderDetail(selectedTraderId, { silent: !isInitialOpen });
    if (drawerTab === 'trades') {
      void fetchTraderTrades(selectedTraderId, tradesPage);
    }
  }, [selectedTraderId, drawerTab, tradesPage, fetchTraderDetail, fetchTraderTrades]);

  // Real-time Neon stream invalidation listener (no-store re-query, guarded against error loops & key-only guest sessions)
  useEffect(() => {
    if (!getStoredAuthToken()) {
      return;
    }
    const stopStream = startAuthenticatedRealtimeStream({
      onSnapshot: () => {
        // Avoid duplicating initial mount fetch or hammering a failing endpoint in a retry loop
        if (!initialSseSnapshotSkippedRef.current) {
          initialSseSnapshotSkippedRef.current = true;
          return;
        }
        if (listErrorRef.current) return;
        void fetchTraders({ silent: true });
      },
      onInvalidate: (eventName) => {
        if (
          eventName === 'account_updated' ||
          eventName === 'trade_updated' ||
          eventName === 'trade_settled' ||
          eventName === 'deposit_updated' ||
          eventName === 'kyc_updated' ||
          eventName === 'referral_updated'
        ) {
          if (listErrorRef.current) return;
          void fetchTraders({ silent: true });
          const activeId = selectedTraderRef.current;
          if (activeId) {
            void fetchTraderDetail(activeId, { silent: true });
            if (drawerTabRef.current === 'trades') {
              void fetchTraderTrades(activeId, tradesPage, { silent: true });
            }
          }
        }
      },
    });
    return () => {
      stopStream();
    };
  }, [fetchTraders, fetchTraderDetail, fetchTraderTrades, tradesPage]);

  // Escape key closes drawer
  useEffect(() => {
    if (!selectedTraderId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedTraderId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedTraderId]);

  const handleOpenTrader = (traderId: string) => {
    soundEngine.playUiClick();
    setDrawerTab('overview');
    setTradesPage(1);
    setTradeAccountFilter('all');
    setTradeStatusFilter('all');
    setTradeFromDate('');
    setTradeToDate('');
    setDepositSyncSummary(null);
    setSelectedTraderId(traderId);
  };

  const handleManualSyncDeposits = async () => {
    if (!selectedTraderId || depositSyncing) return;
    setDepositSyncing(true);
    setDepositSyncSummary(null);
    const res = await apiSyncAdminTraderDeposits(selectedTraderId);
    setDepositSyncing(false);
    if (res?.ok) {
      const updatedCount = Number(res.syncResult?.updatedCount ?? 0);
      const creditedCount = Number(res.syncResult?.creditedCount ?? 0);
      setDepositSyncSummary(
        updatedCount > 0 || creditedCount > 0
          ? `Synced ${res.syncResult?.syncedCount ?? 0} pending invoices (${updatedCount} updated, ${creditedCount} credited).`
          : `All pending invoices checked (${res.syncResult?.syncedCount ?? 0} pending).`
      );
      if (Array.isArray(res.deposits) && traderDetail) {
        setTraderDetail({
          ...traderDetail,
          deposits: res.deposits,
          syncedAt: res.syncedAt || new Date().toISOString(),
        });
      } else {
        await fetchTraderDetail(selectedTraderId, { silent: true });
      }
      if (res.syncedAt) setSyncedAt(String(res.syncedAt));
      onSyncNotice?.('success', 'Trader NOWPayments deposits synced from Neon PostgreSQL.');
    } else {
      setDepositSyncSummary(res?.error || 'Failed to sync NOWPayments invoices.');
      onSyncNotice?.('error', res?.error || 'Deposit sync failed.');
    }
  };

  const handleExportTradesCsv = async () => {
    if (!selectedTraderId || csvExporting) return;
    setCsvExporting(true);
    const res = await apiDownloadAdminTraderTradesCsv(selectedTraderId, {
      accountType: tradeAccountFilter,
      status: tradeStatusFilter,
      from: tradeFromDate || undefined,
      to: tradeToDate || undefined,
    });
    setCsvExporting(false);
    if (!res?.ok) {
      onSyncNotice?.('error', res?.error || 'Failed to export trades CSV.');
    }
  };

  const kpiCards = useMemo(() => {
    return [
      {
        label: 'Total Traders',
        value: String(kpis?.totalTraders ?? totalTraders),
        subtext: 'Registered accounts',
        accentClass: 'text-white',
      },
      {
        label: 'Active Funded',
        value: String(kpis?.activeFunded ?? 0),
        subtext: 'Live funded accounts',
        accentClass: 'text-[#7dd3fc]',
      },
      {
        label: 'Self Capital Balance',
        value: formatUsd(kpis?.selfCapitalBalance ?? 0),
        subtext: 'Total live equity',
        accentClass: 'text-[#10b981]',
      },
      {
        label: 'Total Deposits',
        value: formatUsd(kpis?.totalDeposits ?? 0),
        subtext: 'Completed inflows',
        accentClass: 'text-[#10b981]',
      },
      {
        label: 'Pending Withdrawals',
        value: String(kpis?.pendingWithdrawals ?? 0),
        subtext: 'Awaiting review',
        accentClass:
          (kpis?.pendingWithdrawals ?? 0) > 0 ? 'text-amber-300' : 'text-slate-300',
      },
      {
        label: 'Win/Loss Ratio',
        value: `${Number(kpis?.winLossRatio ?? 0).toFixed(1)}%`,
        subtext: `${kpis?.wonTradesCount ?? 0}W · ${kpis?.lostTradesCount ?? 0}L`,
        accentClass: 'text-[#7dd3fc]',
      },
    ];
  }, [kpis, totalTraders]);

  return (
    <div className="max-w-[1440px] mx-auto space-y-5 font-sans">
      {/* Compact 6-Card KPI Strip + Real-Time Sync Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white tracking-tight">
            Trader Inspector
          </h2>
          <p className="text-xs text-slate-400">
            Real-time Neon PostgreSQL view · Balances, trades, NOWPayments invoices, and risk rules
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-400 shrink-0">
          <span className="tabular-nums whitespace-nowrap">
            Synced {formatSyncTime(syncedAt)}
          </span>
          <button
            type="button"
            data-testid="inspector-refresh-btn"
            onClick={() => {
              void fetchTraders();
              if (selectedTraderId) {
                void fetchTraderDetail(selectedTraderId);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1016] hover:bg-white/[0.06] border border-white/[0.08] text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#7dd3fc] ${listLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className="rounded-xl bg-[#0d1016] border border-white/[0.08] px-4 py-3.5"
          >
            <div className="text-[11px] text-slate-400 truncate">{card.label}</div>
            <div className={`text-xl font-semibold tabular-nums mt-1 ${card.accentClass}`}>
              {card.value}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums truncate">
              {card.subtext}
            </div>
          </div>
        ))}
      </div>

      {/* Search & Filter Toolbar */}
      <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-3.5 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            data-testid="inspector-search-input"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by email, trader ID, name, or referral code..."
            aria-label="Search traders by email, user ID, or referral code"
            className="w-full bg-[#090b0f] border border-white/[0.1] focus:border-[#38bdf8] text-white placeholder:text-slate-500 pl-9 pr-3 py-2 rounded-lg text-xs outline-none transition-colors"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by account state"
            data-testid="inspector-account-state-filter"
            value={accountStateFilter}
            onChange={(e) => {
              setPage(1);
              setAccountStateFilter(e.target.value);
            }}
            className="bg-[#090b0f] border border-white/[0.1] focus:border-[#38bdf8] text-slate-200 px-3 py-2 rounded-lg text-xs outline-none cursor-pointer"
          >
            <option value="all">Account State: All</option>
            <option value="live_funded">Has Funded Account</option>
            <option value="active_funded">Active Funded</option>
            <option value="breached">Breached Funded</option>
            <option value="self_capital">Has Live Capital</option>
            <option value="demo">Demo Only</option>
          </select>

          <select
            aria-label="Filter by trader status"
            data-testid="inspector-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="bg-[#090b0f] border border-white/[0.1] focus:border-[#38bdf8] text-slate-200 px-3 py-2 rounded-lg text-xs outline-none cursor-pointer"
          >
            <option value="all">Status: All</option>
            <option value="kyc_verified">KYC Verified</option>
            <option value="kyc_pending">KYC Pending</option>
            <option value="kyc_unverified">KYC Unverified</option>
            <option value="two_fa_enabled">2FA Enabled</option>
            <option value="flagged">Rule Flags Only</option>
          </select>

          <span className="text-xs text-slate-400 tabular-nums px-1 whitespace-nowrap">
            {totalTraders} traders
          </span>
        </div>
      </div>

      {/* Main Trader Table */}
      <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] overflow-hidden">
        {listError && (
          <div className="px-4 py-3 border-b border-rose-500/30 bg-rose-950/30 text-xs text-rose-300 flex items-center justify-between gap-3">
            <span>{listError}</span>
            <button
              type="button"
              onClick={() => void fetchTraders()}
              className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-medium cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[11px] font-medium text-slate-400 bg-[#090b0f]/60">
                <th className="py-3 px-4">Trader</th>
                <th className="py-3 px-3">Account State</th>
                <th className="py-3 px-3 text-right">Funded Balance</th>
                <th className="py-3 px-3 text-right">Live Balance</th>
                <th className="py-3 px-3 text-right">Win / Trades</th>
                <th className="py-3 px-3">Verification &amp; Risk</th>
                <th className="py-3 px-4 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {listLoading && traders.length === 0 ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={`skel-${idx}`} className="animate-pulse">
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-36 bg-white/10 rounded mb-1.5" />
                      <div className="h-3 w-48 bg-white/5 rounded" />
                    </td>
                    <td className="py-3.5 px-3"><div className="h-3.5 w-24 bg-white/5 rounded" /></td>
                    <td className="py-3.5 px-3"><div className="h-3.5 w-20 bg-white/5 rounded ml-auto" /></td>
                    <td className="py-3.5 px-3"><div className="h-3.5 w-20 bg-white/5 rounded ml-auto" /></td>
                    <td className="py-3.5 px-3"><div className="h-3.5 w-16 bg-white/5 rounded ml-auto" /></td>
                    <td className="py-3.5 px-3"><div className="h-3.5 w-28 bg-white/5 rounded" /></td>
                    <td className="py-3.5 px-4"><div className="h-7 w-16 bg-white/5 rounded ml-auto" /></td>
                  </tr>
                ))
              ) : traders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center text-slate-400">
                    No traders match the current search or filter criteria.
                  </td>
                </tr>
              ) : (
                traders.map((trader) => {
                  const stateMeta = getAccountStateLabel(trader.accountStateBadge);
                  const isSelected = selectedTraderId === trader.id;
                  return (
                    <tr
                      key={trader.id}
                      data-testid={`inspector-trader-row-${trader.id}`}
                      onClick={() => handleOpenTrader(trader.id)}
                      className={`transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#38bdf8]/[0.08]'
                          : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="py-3 px-4 min-w-[220px]">
                        <div className="font-medium text-white truncate max-w-[260px]">
                          {trader.fullName}
                        </div>
                        <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5 truncate max-w-[280px]">
                          <span>{trader.email}</span>
                          {trader.referralCode && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-slate-500">{trader.referralCode}</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`font-medium ${stateMeta.colorClass}`}>
                          {stateMeta.label}
                        </span>
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums text-white whitespace-nowrap">
                        {trader.fundedAccountsCount > 0 ? formatUsd(trader.fundedBalance) : '—'}
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#10b981] whitespace-nowrap">
                        {formatUsd(trader.selfCapitalBalance)}
                      </td>

                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        <span>{trader.winRate.toFixed(0)}%</span>
                        <span className="text-slate-500 ml-1.5">({trader.totalTrades})</span>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap text-[11px]">
                        <div className="flex items-center gap-1.5 text-slate-300">
                          <span
                            className={
                              trader.kycStatus === 'verified'
                                ? 'text-[#10b981]'
                                : trader.kycStatus === 'pending'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                            }
                          >
                            KYC {trader.kycStatus}
                          </span>
                          <span aria-hidden="true" className="text-slate-600">·</span>
                          <span className={trader.twoFaEnabled ? 'text-[#7dd3fc]' : 'text-slate-500'}>
                            {trader.twoFaEnabled ? '2FA On' : '2FA Off'}
                          </span>
                          {trader.flagCount > 0 && (
                            <>
                              <span aria-hidden="true" className="text-slate-600">·</span>
                              <span className="text-rose-400 font-medium tabular-nums">
                                {trader.flagCount} flag{trader.flagCount === 1 ? '' : 's'}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          data-testid={`inspect-trader-btn-${trader.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenTrader(trader.id);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#090b0f] hover:bg-[#38bdf8]/15 border border-white/[0.1] hover:border-[#38bdf8]/50 text-slate-200 hover:text-[#7dd3fc] text-[11px] font-medium transition-colors cursor-pointer"
                        >
                          <span>Inspect</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400">
            <span className="tabular-nums">
              Page {page} of {totalPages} · {totalTraders} total
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || listLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090b0f] border border-white/[0.08] disabled:opacity-40 text-slate-200 hover:bg-white/[0.05] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>
              <button
                type="button"
                disabled={page >= totalPages || listLoading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#090b0f] border border-white/[0.08] disabled:opacity-40 text-slate-200 hover:bg-white/[0.05] cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* SLIDE-OVER TRADER DETAIL DRAWER                                    */}
      {/* ================================================================= */}
      {selectedTraderId && (
        <div
          className="fixed inset-0 z-[120] flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Trader Inspector Detail Drawer"
          data-testid="trader-inspector-drawer"
        >
          {/* Backdrop */}
          <div
            onClick={() => setSelectedTraderId(null)}
            className="fixed inset-0 bg-black/70 bft-admin-drawer-backdrop"
          />

          {/* Slide-over panel */}
          <div className="relative z-10 w-full max-w-2xl h-full bg-[#090b0f] border-l border-white/[0.1] flex flex-col bft-admin-drawer-panel overflow-hidden">
            {/* Drawer Top Header */}
            <div className="px-5 py-4 border-b border-white/[0.08] bg-[#0d1016] flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-white truncate">
                    {traderDetail?.profile.fullName || 'Loading trader...'}
                  </h3>
                  {traderDetail?.riskAnalysis.riskLevel === 'high' && (
                    <span className="text-[11px] font-medium text-rose-400 whitespace-nowrap">
                      · Risk Alert
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                  <span className="truncate">{traderDetail?.profile.email || selectedTraderId}</span>
                  {traderDetail?.profile.country && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{traderDetail.profile.country}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Synced {formatSyncTime(traderDetail?.syncedAt || syncedAt)}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  aria-label="Refresh trader profile"
                  onClick={() => {
                    if (!selectedTraderId) return;
                    void fetchTraderDetail(selectedTraderId);
                    if (drawerTab === 'trades') {
                      void fetchTraderTrades(selectedTraderId, tradesPage);
                    }
                  }}
                  className="p-2 rounded-lg bg-[#090b0f] hover:bg-white/[0.06] border border-white/[0.08] text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${detailLoading ? 'animate-spin text-[#7dd3fc]' : ''}`} />
                </button>
                <button
                  type="button"
                  aria-label="Close trader drawer"
                  data-testid="close-trader-drawer-btn"
                  onClick={() => setSelectedTraderId(null)}
                  className="p-2 rounded-lg bg-[#090b0f] hover:bg-white/[0.06] border border-white/[0.08] text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 4 Segmented Drawer Tabs */}
            <div className="px-5 py-2.5 border-b border-white/[0.08] bg-[#0d1016]/60 flex items-center gap-1.5 overflow-x-auto shrink-0">
              {(
                [
                  { id: 'overview', label: 'Overview' },
                  { id: 'trades', label: 'Trade History' },
                  { id: 'payments', label: 'Deposits & Withdrawals' },
                  {
                    id: 'risk',
                    label:
                      traderDetail && traderDetail.riskAnalysis.flags.length > 0
                        ? `Risk & Rules (${traderDetail.riskAnalysis.flags.length})`
                        : 'Risk & Rules',
                  },
                ] as const
              ).map((tab) => {
                const active = drawerTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`drawer-tab-${tab.id}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setDrawerTab(tab.id);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#38bdf8]/15 text-[#7dd3fc] border border-[#38bdf8]/40'
                        : 'text-slate-400 hover:text-white border border-transparent hover:bg-white/[0.04]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Drawer Scroll Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {detailLoading && !traderDetail ? (
                <div className="space-y-4 animate-pulse">
                  <div className="h-24 rounded-xl bg-[#0d1016] border border-white/[0.08]" />
                  <div className="h-36 rounded-xl bg-[#0d1016] border border-white/[0.08]" />
                  <div className="h-36 rounded-xl bg-[#0d1016] border border-white/[0.08]" />
                </div>
              ) : detailError && !traderDetail ? (
                <div className="p-4 rounded-xl bg-rose-950/30 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between">
                  <span>{detailError}</span>
                  <button
                    type="button"
                    onClick={() => selectedTraderId && void fetchTraderDetail(selectedTraderId)}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-200 font-medium cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                traderDetail && (
                  <>
                    {/* =================================================== */}
                    {/* TAB 1: OVERVIEW                                     */}
                    {/* =================================================== */}
                    {drawerTab === 'overview' && (
                      <div className="space-y-5" data-testid="drawer-panel-overview">
                        {/* Account Balances (Clean Labels — No BFT-XXXXX Clutter) */}
                        <div>
                          <h4 className="text-xs font-medium text-slate-400 mb-2.5">
                            Account Balances
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            {traderDetail.accounts.map((acc) => {
                              const accentBorder =
                                acc.accountType === 'live_funded'
                                  ? 'border-[#38bdf8]/30'
                                  : acc.accountType === 'self_capital'
                                  ? 'border-[#10b981]/30'
                                  : 'border-white/[0.08]';
                              const balanceColor =
                                acc.accountType === 'live_funded'
                                  ? 'text-[#7dd3fc]'
                                  : acc.accountType === 'self_capital'
                                  ? 'text-[#10b981]'
                                  : 'text-slate-200';
                              return (
                                <div
                                  key={acc.id}
                                  className={`rounded-xl bg-[#0d1016] border ${accentBorder} p-3.5 flex flex-col justify-between gap-2`}
                                >
                                  <div>
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs font-medium text-white">
                                        {acc.accountLabel}
                                      </span>
                                      <span
                                        className={`text-[11px] font-medium capitalize ${
                                          acc.status === 'active'
                                            ? 'text-[#10b981]'
                                            : 'text-rose-400'
                                        }`}
                                      >
                                        {acc.status}
                                      </span>
                                    </div>
                                    <div className={`text-lg font-semibold font-mono tabular-nums mt-1.5 ${balanceColor}`}>
                                      {formatUsd(acc.balance)}
                                    </div>
                                  </div>
                                  {onRequestBalanceEdit && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onRequestBalanceEdit({
                                          user: {
                                            id: traderDetail.profile.id,
                                            full_name: traderDetail.profile.fullName,
                                            email: traderDetail.profile.email,
                                          },
                                          account: {
                                            id: acc.id,
                                            current_balance: acc.balance,
                                            tier:
                                              acc.accountType === 'demo'
                                                ? 'demo'
                                                : acc.accountType === 'self_capital'
                                                ? 'personal'
                                                : 'instant',
                                            accountCategory:
                                              acc.accountType === 'demo'
                                                ? 'demo'
                                                : acc.accountType === 'self_capital'
                                                ? 'personal_live'
                                                : 'funded',
                                            phase:
                                              acc.accountType === 'demo'
                                                ? 'demo'
                                                : acc.accountType === 'self_capital'
                                                ? 'personal_live'
                                                : 'funded',
                                          },
                                        })
                                      }
                                      className="text-left text-[11px] text-slate-400 hover:text-[#7dd3fc] transition-colors cursor-pointer"
                                    >
                                      Adjust balance →
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Profile & Security Metadata */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-4 space-y-3">
                          <h4 className="text-xs font-medium text-slate-400">
                            Profile &amp; Verification
                          </h4>
                          <div className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
                            <div>
                              <div className="text-[11px] text-slate-500">KYC Status</div>
                              <div
                                className={`font-medium capitalize mt-0.5 ${
                                  traderDetail.profile.kycStatus === 'verified'
                                    ? 'text-[#10b981]'
                                    : traderDetail.profile.kycStatus === 'pending'
                                    ? 'text-amber-300'
                                    : 'text-rose-400'
                                }`}
                              >
                                {traderDetail.profile.kycStatus}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500">Two-Factor Auth (2FA)</div>
                              <div
                                className={`font-medium mt-0.5 ${
                                  traderDetail.profile.twoFaEnabled ? 'text-[#10b981]' : 'text-slate-400'
                                }`}
                              >
                                {traderDetail.profile.twoFaEnabled ? 'Enabled (TOTP)' : 'Disabled'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500">Referral Code</div>
                              <div className="font-mono text-white mt-0.5">
                                {traderDetail.profile.referralCode || '—'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500">Joined</div>
                              <div className="text-slate-200 tabular-nums mt-0.5">
                                {formatTimestamp(traderDetail.profile.createdAt)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500">Recent Win Rate</div>
                              <div className="font-mono tabular-nums text-[#7dd3fc] mt-0.5">
                                {traderDetail.stats.winRate.toFixed(1)}% ({traderDetail.stats.wonCount}W / {traderDetail.stats.lostCount}L)
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-slate-500">Affiliate Balance</div>
                              <div className="font-mono tabular-nums text-[#10b981] mt-0.5">
                                {formatUsd(traderDetail.profile.affiliateBalance)}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Affiliate Commission Rules & Network Matrix (10% Purchase · 5% Turnover · 8% Funded Withdrawal) */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-4 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-medium text-slate-400">
                              Affiliate Rules (10% Purchase · 5% Turnover · 8% Funded Payout)
                            </h4>
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              Total Network: {traderDetail.referrals.downlineCounts.total}
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-2.5 text-xs">
                            <div className="rounded-lg bg-[#090b0f] border border-white/[0.06] p-3">
                              <div className="text-[11px] text-[#7dd3fc]">Funded Purchase · 10%</div>
                              <div className="text-sm font-semibold tabular-nums text-white mt-0.5">
                                {traderDetail.referrals.downlineCounts.tier1} direct
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-[#10b981] mt-0.5">
                                {formatUsd(traderDetail.referrals.tierEarnings.tier1)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#090b0f] border border-white/[0.06] p-3">
                              <div className="text-[11px] text-[#34d399]">Self Turnover · 5%</div>
                              <div className="text-sm font-semibold tabular-nums text-white mt-0.5">
                                {traderDetail.referrals.downlineCounts.tier2} tier 2
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-[#10b981] mt-0.5">
                                {formatUsd(traderDetail.referrals.tierEarnings.tier2)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#090b0f] border border-white/[0.06] p-3">
                              <div className="text-[11px] text-emerald-300">Funded Payout · 8%</div>
                              <div className="text-sm font-semibold tabular-nums text-white mt-0.5">
                                {traderDetail.referrals.downlineCounts.tier3} tier 3
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-[#10b981] mt-0.5">
                                {formatUsd(traderDetail.referrals.tierEarnings.tier3)}
                              </div>
                            </div>
                          </div>

                          <div className="pt-2 border-t border-white/[0.06] text-xs">
                            <div className="text-[11px] text-slate-500 mb-1.5">Upline Chain</div>
                            {traderDetail.referrals.uplines.length === 0 ? (
                              <div className="text-slate-500 text-xs">Direct registration (no upline)</div>
                            ) : (
                              <div className="space-y-1.5">
                                {traderDetail.referrals.uplines.map((up) => (
                                  <div
                                    key={`${up.tierLevel}-${up.id}`}
                                    className="flex items-center justify-between text-xs"
                                  >
                                    <span className="text-slate-300">
                                      Tier {up.tierLevel} · {up.fullName || up.email}
                                    </span>
                                    <span className="font-mono text-slate-400 text-[11px]">
                                      {up.referralCode || up.email}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* =================================================== */}
                    {/* TAB 2: TRADE HISTORY + FILTERS + CSV EXPORT         */}
                    {/* =================================================== */}
                    {drawerTab === 'trades' && (
                      <div className="space-y-4" data-testid="drawer-panel-trades">
                        {/* Filters + Export Bar */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-3 space-y-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <select
                              aria-label="Filter trades by account type"
                              data-testid="drawer-trades-account-filter"
                              value={tradeAccountFilter}
                              onChange={(e) => {
                                setTradesPage(1);
                                setTradeAccountFilter(e.target.value);
                              }}
                              className="bg-[#090b0f] border border-white/[0.1] text-slate-200 px-2.5 py-1.5 rounded-lg text-xs outline-none cursor-pointer"
                            >
                              <option value="all">All Accounts</option>
                              <option value="live_funded">Funded Account</option>
                              <option value="self_capital">Live Account</option>
                              <option value="demo">Demo Account</option>
                            </select>

                            <select
                              aria-label="Filter trades by status"
                              data-testid="drawer-trades-status-filter"
                              value={tradeStatusFilter}
                              onChange={(e) => {
                                setTradesPage(1);
                                setTradeStatusFilter(e.target.value);
                              }}
                              className="bg-[#090b0f] border border-white/[0.1] text-slate-200 px-2.5 py-1.5 rounded-lg text-xs outline-none cursor-pointer"
                            >
                              <option value="all">All Statuses</option>
                              <option value="open">Open</option>
                              <option value="won">Won</option>
                              <option value="lost">Lost</option>
                              <option value="draw">Draw</option>
                            </select>

                            <input
                              type="date"
                              aria-label="From date"
                              value={tradeFromDate}
                              onChange={(e) => {
                                setTradesPage(1);
                                setTradeFromDate(e.target.value);
                              }}
                              className="bg-[#090b0f] border border-white/[0.1] text-slate-200 px-2 py-1.5 rounded-lg text-xs outline-none"
                            />
                            <input
                              type="date"
                              aria-label="To date"
                              value={tradeToDate}
                              onChange={(e) => {
                                setTradesPage(1);
                                setTradeToDate(e.target.value);
                              }}
                              className="bg-[#090b0f] border border-white/[0.1] text-slate-200 px-2 py-1.5 rounded-lg text-xs outline-none"
                            />

                            <button
                              type="button"
                              data-testid="export-trades-csv-btn"
                              disabled={csvExporting || tradesTotal === 0}
                              onClick={handleExportTradesCsv}
                              className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10b981] hover:bg-[#059669] disabled:opacity-40 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>{csvExporting ? 'Exporting...' : 'Export CSV'}</span>
                            </button>
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {tradesTotal} matching trade{tradesTotal === 1 ? '' : 's'}
                          </div>
                        </div>

                        {/* Chronological Trades Table */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] overflow-hidden">
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="border-b border-white/[0.08] text-[11px] font-medium text-slate-400 bg-[#090b0f]/60">
                                  <th className="py-2.5 px-3">Pair &amp; Account</th>
                                  <th className="py-2.5 px-2">Side · Dur</th>
                                  <th className="py-2.5 px-2 text-right">Stake</th>
                                  <th className="py-2.5 px-2 text-right">Payout / P&amp;L</th>
                                  <th className="py-2.5 px-2 text-right">Entry / Exit</th>
                                  <th className="py-2.5 px-3 text-right">Status &amp; Audit</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/[0.06]">
                                {tradesLoading && trades.length === 0 ? (
                                  <tr>
                                    <td colSpan={6} className="py-8 text-center text-slate-400">
                                      Loading trade history...
                                    </td>
                                  </tr>
                                ) : trades.length === 0 ? (
                                  <tr>
                                    <td colSpan={6} className="py-10 text-center text-slate-400">
                                      No trades match the active filters.
                                    </td>
                                  </tr>
                                ) : (
                                  trades.map((t) => {
                                    const statusColor =
                                      t.status === 'won'
                                        ? 'text-[#10b981]'
                                        : t.status === 'lost'
                                        ? 'text-rose-400'
                                        : t.status === 'draw'
                                        ? 'text-amber-300'
                                        : 'text-[#7dd3fc]';
                                    return (
                                      <tr key={t.id} className="hover:bg-white/[0.02]">
                                        <td className="py-2.5 px-3 whitespace-nowrap">
                                          <div className="font-medium text-white">{t.pair}</div>
                                          <div className="text-[11px] text-slate-500">
                                            {t.accountLabel} · {formatTimestamp(t.openedAt)}
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-2 whitespace-nowrap">
                                          <div
                                            className={`font-semibold ${
                                              t.direction === 'CALL'
                                                ? 'text-[#10b981]'
                                                : 'text-rose-400'
                                            }`}
                                          >
                                            {t.direction}
                                          </div>
                                          <div className="text-[10px] font-mono tabular-nums text-slate-500">
                                            {t.durationSeconds}s
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-white whitespace-nowrap">
                                          {formatUsd(t.stake)}
                                        </td>
                                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                                          <div className={t.profitLoss >= 0 ? 'text-[#10b981]' : 'text-rose-400'}>
                                            {t.profitLoss >= 0 ? '+' : ''}
                                            {formatUsd(t.profitLoss)}
                                          </div>
                                          <div className="text-[10px] text-slate-500">
                                            Payout {formatUsd(t.payoutAmount)}
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap text-[11px]">
                                          <div>{Number(t.entryPrice).toFixed(4)}</div>
                                          <div className="text-slate-500">
                                            {t.exitPrice !== null ? Number(t.exitPrice).toFixed(4) : '—'}
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                          <div className={`font-medium capitalize ${statusColor}`}>
                                            {t.status}
                                          </div>
                                          <div className="font-mono text-[10px] text-slate-500">
                                            {t.settlementAuditId}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })
                                )}
                              </tbody>
                            </table>
                          </div>

                          {tradesTotalPages > 1 && (
                            <div className="px-3 py-2.5 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400">
                              <span className="tabular-nums">
                                Page {tradesPage} of {tradesTotalPages}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={tradesPage <= 1 || tradesLoading}
                                  onClick={() => setTradesPage((p) => Math.max(1, p - 1))}
                                  className="px-2.5 py-1 rounded bg-[#090b0f] border border-white/[0.08] disabled:opacity-40 text-slate-200 cursor-pointer"
                                >
                                  Prev
                                </button>
                                <button
                                  type="button"
                                  disabled={tradesPage >= tradesTotalPages || tradesLoading}
                                  onClick={() => setTradesPage((p) => Math.min(tradesTotalPages, p + 1))}
                                  className="px-2.5 py-1 rounded bg-[#090b0f] border border-white/[0.08] disabled:opacity-40 text-slate-200 cursor-pointer"
                                >
                                  Next
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* =================================================== */}
                    {/* TAB 3: DEPOSITS & WITHDRAWALS + MANUAL SYNC         */}
                    {/* =================================================== */}
                    {drawerTab === 'payments' && (
                      <div className="space-y-5" data-testid="drawer-panel-payments">
                        {/* NOWPayments Deposits Section */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-4 space-y-3">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <h4 className="text-xs font-medium text-white">
                                NOWPayments Deposits ({traderDetail.deposits.length})
                              </h4>
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                Normalized gateway records · Pending / Success / Failed
                              </p>
                            </div>
                            <button
                              type="button"
                              data-testid="manual-sync-deposits-btn"
                              disabled={depositSyncing}
                              onClick={handleManualSyncDeposits}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#38bdf8]/15 hover:bg-[#38bdf8]/25 border border-[#38bdf8]/40 text-[#7dd3fc] text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${depositSyncing ? 'animate-spin' : ''}`} />
                              <span>{depositSyncing ? 'Syncing...' : 'Sync Status'}</span>
                            </button>
                          </div>

                          {depositSyncSummary && (
                            <div className="px-3 py-2 rounded-lg bg-[#090b0f] border border-[#38bdf8]/30 text-xs text-[#7dd3fc]">
                              {depositSyncSummary}
                            </div>
                          )}

                          {traderDetail.deposits.length === 0 ? (
                            <div className="py-6 text-center text-xs text-slate-500">
                              No deposit invoices recorded for this trader.
                            </div>
                          ) : (
                            <div className="divide-y divide-white/[0.06]">
                              {traderDetail.deposits.map((dep) => {
                                const statusClass =
                                  dep.status === 'success'
                                    ? 'text-[#10b981]'
                                    : dep.status === 'pending'
                                    ? 'text-amber-300'
                                    : 'text-rose-400';
                                return (
                                  <div
                                    key={`${dep.id}-${dep.orderId || ''}`}
                                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="space-y-0.5 min-w-0">
                                      <div className="flex items-center gap-2">
                                        <span className="font-medium text-white">
                                          {dep.network}
                                        </span>
                                        <span className="text-slate-500">·</span>
                                        <span className="text-slate-400">{dep.accountLabel}</span>
                                        <span className="text-slate-500">·</span>
                                        <span className={`font-medium capitalize ${statusClass}`}>
                                          {dep.status}
                                        </span>
                                      </div>
                                      <div className="text-[11px] font-mono text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                                        <span>
                                          Payment ID: {dep.providerPaymentId || 'Not assigned'}
                                        </span>
                                        {dep.orderId && <span>Order: {dep.orderId}</span>}
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className="font-mono tabular-nums font-semibold text-white">
                                        {formatUsd(dep.amountUsd)}
                                      </div>
                                      <div className="text-[11px] text-slate-500 tabular-nums">
                                        {formatTimestamp(dep.createdAt)}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Withdrawals Section */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-4 space-y-3">
                          <h4 className="text-xs font-medium text-white">
                            Withdrawals ({traderDetail.withdrawals.length})
                          </h4>
                          {traderDetail.withdrawals.length === 0 ? (
                            <div className="py-6 text-center text-xs text-slate-500">
                              No withdrawal requests found.
                            </div>
                          ) : (
                            <div className="divide-y divide-white/[0.06]">
                              {traderDetail.withdrawals.map((wd) => {
                                const wdStatusClass =
                                  wd.status === 'completed' || wd.status === 'success'
                                    ? 'text-[#10b981]'
                                    : wd.status === 'pending' || wd.status === 'processing'
                                    ? 'text-amber-300'
                                    : 'text-rose-400';
                                return (
                                  <div
                                    key={wd.id}
                                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="space-y-0.5 min-w-0">
                                      <div className="flex items-center gap-2">
                                        <span className="font-medium text-white">
                                          {wd.accountLabel}
                                        </span>
                                        <span className="text-slate-500">·</span>
                                        <span className={`font-medium capitalize ${wdStatusClass}`}>
                                          {wd.status}
                                        </span>
                                      </div>
                                      <div className="text-[11px] text-slate-400 truncate max-w-[340px]">
                                        {wd.destination}
                                      </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <div className="font-mono tabular-nums font-semibold text-white">
                                        {formatUsd(wd.amount)}
                                      </div>
                                      <div className="text-[11px] text-slate-500 tabular-nums">
                                        Net {formatUsd(wd.netAmount)} · {formatTimestamp(wd.createdAt)}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* =================================================== */}
                    {/* TAB 4: RISK & RULES + SESSIONS + AUDIT LOG          */}
                    {/* =================================================== */}
                    {drawerTab === 'risk' && (
                      <div className="space-y-5" data-testid="drawer-panel-risk">
                        {/* Rule Compliance Counters */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-3">
                            <div className="text-[11px] text-slate-400">&lt;30s Attempts</div>
                            <div
                              className={`text-lg font-semibold font-mono tabular-nums mt-0.5 ${
                                traderDetail.riskAnalysis.shortDurationAttempts > 0
                                  ? 'text-amber-300'
                                  : 'text-[#10b981]'
                              }`}
                            >
                              {traderDetail.riskAnalysis.shortDurationAttempts}
                            </div>
                          </div>
                          <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-3">
                            <div className="text-[11px] text-slate-400">Martingale Flags</div>
                            <div
                              className={`text-lg font-semibold font-mono tabular-nums mt-0.5 ${
                                traderDetail.riskAnalysis.martingaleFlags > 0
                                  ? 'text-rose-400'
                                  : 'text-[#10b981]'
                              }`}
                            >
                              {traderDetail.riskAnalysis.martingaleFlags}
                            </div>
                          </div>
                          <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-3">
                            <div className="text-[11px] text-slate-400">Hedging Flags</div>
                            <div
                              className={`text-lg font-semibold font-mono tabular-nums mt-0.5 ${
                                traderDetail.riskAnalysis.hedgingFlags > 0
                                  ? 'text-rose-400'
                                  : 'text-[#10b981]'
                              }`}
                            >
                              {traderDetail.riskAnalysis.hedgingFlags}
                            </div>
                          </div>
                          <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-3">
                            <div className="text-[11px] text-slate-400">Breached Funded</div>
                            <div
                              className={`text-lg font-semibold font-mono tabular-nums mt-0.5 ${
                                traderDetail.riskAnalysis.breachedAccounts > 0
                                  ? 'text-rose-400'
                                  : 'text-[#10b981]'
                              }`}
                            >
                              {traderDetail.riskAnalysis.breachedAccounts}
                            </div>
                          </div>
                        </div>

                        {/* Funded Account Drawdown Limits */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-4 space-y-3">
                          <h4 className="text-xs font-medium text-white">
                            Funded Rule Limits &amp; Drawdown (&ge;30s · No Martingale · No Hedging)
                          </h4>
                          {traderDetail.riskAnalysis.drawdownSummary.length === 0 ? (
                            <div className="text-xs text-slate-500">
                              Trader does not hold a Funded Account yet.
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              {traderDetail.riskAnalysis.drawdownSummary.map((dd) => (
                                <div
                                  key={dd.accountId}
                                  className="rounded-lg bg-[#090b0f] border border-white/[0.06] p-3 flex items-center justify-between gap-3 text-xs"
                                >
                                  <div>
                                    <div className="font-medium text-white">
                                      {dd.accountLabel}{' '}
                                      <span
                                        className={
                                          dd.status === 'active'
                                            ? 'text-[#10b981]'
                                            : 'text-rose-400'
                                        }
                                      >
                                        · {dd.status}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                                      Limits: {dd.dailyLimitPct}% Daily / {dd.overallLimitPct}% Overall
                                      {dd.breachReason ? ` · ${dd.breachReason}` : ''}
                                    </div>
                                  </div>
                                  <div className="text-right font-mono tabular-nums">
                                    <div className="text-white">{formatUsd(dd.balance)}</div>
                                    <div className="text-[11px] text-slate-400">
                                      {dd.overallDrawdownPct.toFixed(2)}% DD
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Detected Flags List */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-4 space-y-2.5">
                          <h4 className="text-xs font-medium text-white">
                            Flagged Events ({traderDetail.riskAnalysis.flags.length})
                          </h4>
                          {traderDetail.riskAnalysis.flags.length === 0 ? (
                            <div className="text-xs text-[#10b981] flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>No funded rule violations or pattern flags detected.</span>
                            </div>
                          ) : (
                            <div className="divide-y divide-white/[0.06]">
                              {traderDetail.riskAnalysis.flags.map((flag) => (
                                <div key={flag.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                                  <div>
                                    <div
                                      className={`font-medium ${
                                        flag.severity === 'critical'
                                          ? 'text-rose-400'
                                          : 'text-amber-300'
                                      }`}
                                    >
                                      {flag.title}
                                    </div>
                                    <div className="text-[11px] text-slate-400 mt-0.5">
                                      {flag.detail}
                                    </div>
                                  </div>
                                  <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                                    {formatTimestamp(flag.occurredAt)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Masked IP / Session Metadata */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-4 space-y-2.5">
                          <h4 className="text-xs font-medium text-white">
                            Masked Session Metadata
                          </h4>
                          {traderDetail.sessions.length === 0 ? (
                            <div className="text-xs text-slate-500">
                              No recorded active or recent sessions.
                            </div>
                          ) : (
                            <div className="divide-y divide-white/[0.06]">
                              {traderDetail.sessions.map((sess) => (
                                <div
                                  key={sess.id}
                                  className="py-2 flex items-center justify-between gap-3 text-xs"
                                >
                                  <div>
                                    <div className="text-slate-200">{sess.deviceSummary}</div>
                                    <div className="text-[11px] font-mono text-slate-500">
                                      IP {sess.maskedIp} · {sess.status}
                                    </div>
                                  </div>
                                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                    {formatTimestamp(sess.lastSeenAt || sess.createdAt)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Safe Read-Only Audit Log */}
                        <div className="rounded-xl bg-[#0d1016] border border-white/[0.08] p-4 space-y-2.5">
                          <h4 className="text-xs font-medium text-white">
                            Read-Only Inspection &amp; Admin Audit Log
                          </h4>
                          {traderDetail.auditLog.length === 0 ? (
                            <div className="text-xs text-slate-500">
                              No prior admin audit entries recorded for this trader.
                            </div>
                          ) : (
                            <div className="divide-y divide-white/[0.06]">
                              {traderDetail.auditLog.map((log) => (
                                <div
                                  key={log.id}
                                  className="py-2 flex items-start justify-between gap-3 text-xs"
                                >
                                  <div>
                                    <div className="text-slate-200">{log.summary}</div>
                                    <div className="text-[11px] text-slate-500">
                                      {log.action} · {log.adminEmail}
                                    </div>
                                  </div>
                                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                    {formatTimestamp(log.createdAt)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
