import React, { useState, useEffect, useMemo } from 'react';
import {
  Copy,
  Check,
  QrCode,
  X,
  ArrowUpRight,
  AlertCircle,
  CheckCircle2,
  Users,
  Wallet,
  TrendingUp,
} from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { AnimatePresence, motion } from 'motion/react';
import type { UserProfile, ReferralRecord, AffiliatePayout } from '../types';
import {
  mergeCommissionLedgers,
  requestAffiliatePayout,
  formatPurchasedPackageLabel,
  AFFILIATE_MIN_WITHDRAWAL,
  FRIDAY_ONLY_WITHDRAWAL_NOTICE,
  isSelfFundedAccountOrDeposit,
  evaluateAffiliateWithdrawalEligibility,
} from '../utils/affiliateEngine';
import { apiGetAffiliateDashboard } from '../utils/apiClient';
import { supabase } from '../utils/supabase';
import { soundEngine } from '../utils/soundEffects';
import { TablePagination } from './TablePagination';
import { paginateItems } from '../utils/paginationHelper';
import { AffiliateHeroBanner } from './AffiliateHeroBanner';

interface AffiliateDashboardProps {
  userProfile: UserProfile;
  referrals: ReferralRecord[];
  payouts: AffiliatePayout[];
  onAddPayout: (payout: AffiliatePayout) => void;
  onOpenChallengeModal?: () => void;
}

type CommissionStream = 'purchase' | 'turnover' | 'withdrawal';

const FUNDED_PURCHASE_RATE = 0.10;
const SELF_CAPITAL_TURNOVER_RATE = 0.05;
const FUNDED_WITHDRAWAL_RATE = 0.08;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatUsd(val: number): string {
  const num = Number.isFinite(val) ? val : 0;
  return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function classifyCommissionStream(record: ReferralRecord): CommissionStream {
  const type = String(record.commissionType || '').toLowerCase();
  const label = String(record.packageName || '').toLowerCase();
  if (type === 'withdrawal' || label.includes('withdrawal')) {
    return 'withdrawal';
  }
  if (label.includes('turnover') || label.includes('self-capital') || label.includes('self capital')) {
    return 'turnover';
  }
  return 'purchase';
}

const COMMISSION_RULES: Array<{
  rate: string;
  title: string;
  description: string;
}> = [
  {
    rate: '10%',
    title: 'Funded Purchase Commission',
    description:
      'Earn 10% of the purchase amount every time a referred user signs up via your link and buys a funded account.',
  },
  {
    rate: '5%',
    title: 'Self-Capital Turnover Commission',
    description:
      'Earn 5% commission on trading turnover generated from referred users’ self-capital trading.',
  },
  {
    rate: '8%',
    title: 'Referral Funded Withdrawal Commission',
    description:
      'Earn an additional 8% of the withdrawal amount every time a referred user withdraws from a funded account.',
  },
];

export const AffiliateDashboard: React.FC<AffiliateDashboardProps> = ({
  userProfile,
  referrals,
  payouts,
  onAddPayout,
}) => {
  const referralCode =
    userProfile.referralCode ||
    (userProfile.id
      ? `BFT-${String(userProfile.id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase()}`
      : 'BFT-TRADER');
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://binaryfundedtrader.com';
  const referralLink = `${baseUrl}/?ref=${referralCode}`;

  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [streamFilter, setStreamFilter] = useState<'all' | CommissionStream>('all');
  const [commPage, setCommPage] = useState(1);
  const [commPageSize, setCommPageSize] = useState(10);

  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payoutAmount, setPayoutAmount] = useState<number>(AFFILIATE_MIN_WITHDRAWAL);
  const [payoutMethod, setPayoutMethod] = useState<'USDT (TRC-20)' | 'Bank Transfer'>('USDT (TRC-20)');
  const [payoutDetails, setPayoutDetails] = useState('');
  const [payoutError, setPayoutError] = useState<string | null>(null);
  const [payoutSuccess, setPayoutSuccess] = useState<string | null>(null);
  const [isSubmittingPayout, setIsSubmittingPayout] = useState(false);

  const [supabaseCommissions, setSupabaseCommissions] = useState<ReferralRecord[]>([]);
  const [backendCommissions, setBackendCommissions] = useState<ReferralRecord[]>([]);
  const [resolvedSupabaseUuid, setResolvedSupabaseUuid] = useState<string | null>(null);
  const [referredUsersCount, setReferredUsersCount] = useState<number>(0);
  const [activeTradersCount, setActiveTradersCount] = useState<number>(0);
  const [selfCapitalTurnover, setSelfCapitalTurnover] = useState<number>(0);
  const [referredMembers, setReferredMembers] = useState<Array<{
    id: string;
    displayName: string;
    maskedEmail: string;
    tierLevel: 1 | 2 | 3;
    joinedAt: string;
    status: 'active' | 'funded' | 'registered';
    volumeContribution: number;
    commissionContribution: number;
    hasActiveFunded: boolean;
  }>>([]);
  const [pendingCommissionTotal, setPendingCommissionTotal] = useState<number>(0);
  const [paidCommissionTotal, setPaidCommissionTotal] = useState<number>(0);
  const [tierCounts, setTierCounts] = useState<{ t1: number; t2: number; t3: number }>({ t1: 0, t2: 0, t3: 0 });
  const [tierFilter, setTierFilter] = useState<'all' | 1 | 2 | 3>('all');
  const [memberPage, setMemberPage] = useState(1);
  const [memberPageSize, setMemberPageSize] = useState(10);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  useEffect(() => {
    setCommPage(1);
  }, [streamFilter]);

  useEffect(() => {
    setMemberPage(1);
  }, [tierFilter]);

  useEffect(() => {
    let isMounted = true;
    const targetUserId = userProfile.id;
    if (!targetUserId && !userProfile.email) return;

    const mapCommissionRow = (c: any): ReferralRecord => {
      const earnerId = String(c.referrer_id || c.sponsor_id || c.earner_id || userProfile.id);
      const sourceId = String(c.referred_user_id || c.source_user_id || 'trader');
      const rawType = String(c.stream || c.source_type || c.commission_type || 'package').toLowerCase();
      const rawDesc = String(c.description || c.package_name || '');
      const isWithdrawal = rawType.includes('withdrawal') || rawDesc.toLowerCase().includes('withdrawal');
      const isTurnover =
        rawType.includes('turnover') ||
        rawDesc.toLowerCase().includes('turnover') ||
        rawDesc.toLowerCase().includes('self-capital') ||
        rawDesc.toLowerCase().includes('self capital');
      const rawLevel = Number(c.tierLevel ?? c.level ?? c.tier_level ?? 1);
      const level: 1 | 2 | 3 = rawLevel === 2 ? 2 : rawLevel === 3 ? 3 : 1;

      const defaultRate = isWithdrawal
        ? FUNDED_WITHDRAWAL_RATE
        : isTurnover
        ? SELF_CAPITAL_TURNOVER_RATE
        : FUNDED_PURCHASE_RATE;

      const rawRate = Number(c.commission_rate ?? c.rate ?? 0);
      const rate = rawRate > 0 ? rawRate : defaultRate;
      const baseAmt = Number(c.package_amount ?? c.base_amount ?? c.package_price ?? 0);
      const rawCommAmt = Number(c.amount ?? c.commission_amount ?? 0);
      const commAmt = rawCommAmt > 0 ? rawCommAmt : baseAmt * rate;

      const label = isWithdrawal
        ? rawDesc || 'Funded Withdrawal Commission'
        : isTurnover
        ? rawDesc || 'Self-Capital Turnover Commission'
        : formatPurchasedPackageLabel(rawDesc || 'Funded Account Purchase', undefined, baseAmt) !== 'No Purchase'
        ? formatPurchasedPackageLabel(rawDesc || 'Funded Account Purchase', undefined, baseAmt)
        : rawDesc || 'Funded Account Purchase';

      return {
        id: String(c.id),
        referrerId: earnerId,
        referredUserId: sourceId,
        referredUserName: c.referred_user_name || c.referred_name || `Trader ${sourceId.slice(0, 6)}`,
        referredUserEmail: c.referred_user_email || c.referred_email || '',
        level,
        packageTier: isTurnover ? 'self-capital-turnover' : isWithdrawal ? 'funded-withdrawal' : 'funded-challenge',
        packageName: label,
        packagePrice: baseAmt,
        commissionRate: rate,
        commissionAmount: Number(commAmt.toFixed(2)),
        commissionType: isWithdrawal ? 'withdrawal' : 'package',
        affiliateTier: 'basic',
        status: c.status === 'pending' ? 'pending' : 'paid',
        createdAt: c.created_at
          ? typeof c.created_at === 'number'
            ? new Date(c.created_at).toISOString()
            : String(c.created_at)
          : new Date().toISOString(),
      };
    };

    async function fetchAffiliateData() {
      try {
        let validUuid: string | null = null;
        if (targetUserId && UUID_REGEX.test(targetUserId)) {
          validUuid = targetUserId;
        } else {
          const { data: authData } = await supabase.auth.getUser().catch(() => ({
            data: { user: null },
          }));
          if (authData?.user?.id && UUID_REGEX.test(authData.user.id)) {
            validUuid = authData.user.id;
          } else if (userProfile.email) {
            const { data: pData } = await supabase
              .from('profiles')
              .select('id')
              .ilike('email', userProfile.email)
              .maybeSingle();
            if (pData?.id && UUID_REGEX.test(pData.id)) {
              validUuid = pData.id;
            }
          }
        }

        if (isMounted && validUuid) {
          setResolvedSupabaseUuid(validUuid);
        }

        let rawComms: any[] = [];
        let rawBackendComms: any[] = [];
        let networkCount = 0;
        let trackedTurnover = 0;
        let activeCount = 0;

        // 1. Primary authoritative Neon PostgreSQL backend (/api/affiliate/dashboard)
        let backendSucceeded = false;
        let apiMembers: typeof referredMembers = [];
        let apiPendingTotal = 0;
        let apiPaidTotal = 0;
        let apiTierCounts = { t1: 0, t2: 0, t3: 0 };
        let apiSyncedAt: string | null = null;

        try {
          const dashRes = await apiGetAffiliateDashboard({
            userId: validUuid || targetUserId,
            email: userProfile.email,
          });
          if (dashRes?.ok) {
            backendSucceeded = true;
            apiSyncedAt = dashRes.syncedAt || new Date().toISOString();

            const rawCommsList = Array.isArray(dashRes.commissions)
              ? dashRes.commissions
              : Array.isArray(dashRes.stats?.recentCommissions)
              ? dashRes.stats.recentCommissions
              : [];
            rawBackendComms = rawCommsList;

            if (Array.isArray(dashRes.referrals)) {
              apiMembers = dashRes.referrals.map((m: any) => {
                const rawTier = Number(m.tierLevel ?? m.tier ?? 1);
                const tierLevel: 1 | 2 | 3 = rawTier === 2 ? 2 : rawTier === 3 ? 3 : 1;
                const rawStatus = String(m.status || 'registered').toLowerCase();
                const status: 'active' | 'funded' | 'registered' =
                  rawStatus === 'funded' || m.hasActiveFunded
                    ? 'funded'
                    : rawStatus === 'active'
                    ? 'active'
                    : 'registered';
                return {
                  id: String(m.id || m.userId || Math.random()),
                  displayName: String(m.displayName || m.full_name || 'Trader'),
                  maskedEmail: String(m.maskedEmail || m.email || 'trader@***'),
                  tierLevel,
                  joinedAt: String(m.joinedAt || m.created_at || new Date().toISOString()),
                  status,
                  volumeContribution: Number(m.volumeContribution ?? m.tradingVolume ?? 0),
                  commissionContribution: Number(m.commissionContribution ?? 0),
                  hasActiveFunded: Boolean(m.hasActiveFunded || status === 'funded'),
                };
              });
              networkCount = apiMembers.length;
              apiTierCounts = {
                t1: apiMembers.filter((m) => m.tierLevel === 1).length,
                t2: apiMembers.filter((m) => m.tierLevel === 2).length,
                t3: apiMembers.filter((m) => m.tierLevel === 3).length,
              };
              activeCount = apiMembers.filter(
                (m) => m.status === 'active' || m.status === 'funded'
              ).length;
              trackedTurnover = apiMembers.reduce(
                (s, m) => s + Number(m.volumeContribution || 0),
                0
              );
            } else if (typeof dashRes.summary?.totalReferred === 'number') {
              networkCount = dashRes.summary.totalReferred;
            } else if (typeof dashRes.stats?.teamSize === 'number') {
              networkCount = dashRes.stats.teamSize;
            }

            if (dashRes.summary) {
              apiPendingTotal = Number(dashRes.summary.pendingCommissions ?? 0);
              apiPaidTotal = Number(dashRes.summary.paidCommissions ?? 0);
              if (typeof dashRes.summary.activeCount === 'number') {
                activeCount = Math.max(activeCount, dashRes.summary.activeCount);
              }
              if (typeof dashRes.summary.totalVolume === 'number') {
                trackedTurnover = Math.max(trackedTurnover, dashRes.summary.totalVolume);
              }
            } else if (dashRes.stats) {
              apiPendingTotal = Number(dashRes.stats.unpaidEarnings ?? 0);
              apiPaidTotal = Number(dashRes.stats.paidEarnings ?? 0);
            }
          }
        } catch {
          // keep fallback data
        }

        // 2. Only fall back to direct Supabase queries if backend API was unreachable
        if (!backendSucceeded && validUuid) {
          const { data: commsData, error: commsErr } = await supabase
            .from('referral_commissions')
            .select('*')
            .eq('referrer_id', validUuid)
            .order('created_at', { ascending: false });

          if (!commsErr && Array.isArray(commsData)) {
            rawComms = commsData;
          }

          const { data: directRefs, error: refsErr } = await supabase
            .from('profiles')
            .select('id')
            .eq('referred_by', validUuid);

          if (!refsErr && Array.isArray(directRefs)) {
            networkCount = directRefs.length;
            const refIds = directRefs
              .map((u: any) => String(u.id || ''))
              .filter((id) => UUID_REGEX.test(id));

            if (refIds.length > 0) {
              try {
                const { data: acctRows } = await supabase
                  .from('trading_accounts')
                  .select('*')
                  .in('user_id', refIds);

                if (Array.isArray(acctRows)) {
                  const activeUserSet = new Set<string>();
                  for (const a of acctRows) {
                    const tierLower = String(a.tier || a.account_type || '').toLowerCase();
                    const catLower = String(a.account_category || '').toLowerCase();
                    if (tierLower === 'demo' || catLower === 'demo') continue;
                    const isActive =
                      String(a.status || 'active').toLowerCase() !== 'breached' &&
                      String(a.status || 'active').toLowerCase() !== 'failed';
                    if (isActive && a.user_id) activeUserSet.add(String(a.user_id));
                    const isSelf = isSelfFundedAccountOrDeposit({
                      accountType: a.tier || a.account_type,
                      accountCategory: a.account_category,
                      name: a.tier_name,
                    });
                    if (isSelf) {
                      trackedTurnover += Number(a.total_trade_turnover ?? a.total_volume ?? 0);
                    }
                  }
                  activeCount = activeUserSet.size;
                }
              } catch {
                // optional turnover lookup fallback
              }
            }
          }
        }

        if (isMounted) {
          setSupabaseCommissions(rawComms.map(mapCommissionRow));
          setBackendCommissions(rawBackendComms.map(mapCommissionRow));
          setReferredMembers(apiMembers);
          setReferredUsersCount(networkCount);
          setActiveTradersCount(activeCount);
          setSelfCapitalTurnover(Number(trackedTurnover.toFixed(2)));
          setPendingCommissionTotal(Number(apiPendingTotal.toFixed(2)));
          setPaidCommissionTotal(Number(apiPaidTotal.toFixed(2)));
          setTierCounts(apiTierCounts);
          if (apiSyncedAt) setLastSyncedAt(apiSyncedAt);
        }
      } catch (err) {
        console.warn('Affiliate data sync notice:', err);
      }
    }

    void fetchAffiliateData();

    const commChannel = supabase
      .channel(`realtime:affiliate_commissions:${targetUserId || 'session'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'referral_commissions' }, fetchAffiliateData)
      .subscribe();

    const profileChannel = supabase
      .channel(`realtime:affiliate_profiles:${targetUserId || 'session'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, fetchAffiliateData)
      .subscribe();

    const handleLocalUpdate = () => {
      void fetchAffiliateData();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchAffiliateData();
      }
    };
    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchAffiliateData();
      }
    }, 10000);

    if (typeof window !== 'undefined') {
      window.addEventListener('bft-affiliate-updated', handleLocalUpdate);
      window.addEventListener('bft-commissions-updated', handleLocalUpdate);
      window.addEventListener('focus', handleLocalUpdate);
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      isMounted = false;
      window.clearInterval(pollId);
      supabase.removeChannel(commChannel);
      supabase.removeChannel(profileChannel);
      if (typeof window !== 'undefined') {
        window.removeEventListener('bft-affiliate-updated', handleLocalUpdate);
        window.removeEventListener('bft-commissions-updated', handleLocalUpdate);
        window.removeEventListener('focus', handleLocalUpdate);
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [userProfile.id, userProfile.email]);

  const mergedCommissions = useMemo(
    () =>
      mergeCommissionLedgers({
        sponsorIds: [userProfile.id, resolvedSupabaseUuid || ''].filter(Boolean),
        localReferrals: referrals,
        supabaseReferrals: supabaseCommissions,
        backendReferrals: backendCommissions,
      }),
    [userProfile.id, resolvedSupabaseUuid, referrals, supabaseCommissions, backendCommissions]
  );

  // Align earnings strictly to the 3 affiliate commission streams (10% / 5% / 8%)
  const metrics = useMemo(() => {
    let purchaseEarnings = 0;
    let turnoverLedgerEarnings = 0;
    let withdrawalEarnings = 0;
    const uniqueBuyers = new Set<string>();

    for (const r of mergedCommissions) {
      if (String(r.status || 'paid').toLowerCase() === 'failed') continue;
      const stream = classifyCommissionStream(r);
      const base = Number(r.packagePrice || 0);
      const rawAmt = Number(r.commissionAmount || 0);

      if (stream === 'withdrawal') {
        withdrawalEarnings += rawAmt > 0 ? rawAmt : base * FUNDED_WITHDRAWAL_RATE;
      } else if (stream === 'turnover') {
        turnoverLedgerEarnings += rawAmt > 0 ? rawAmt : base * SELF_CAPITAL_TURNOVER_RATE;
      } else {
        purchaseEarnings += rawAmt > 0 ? rawAmt : base * FUNDED_PURCHASE_RATE;
        if (r.referredUserId) uniqueBuyers.add(r.referredUserId);
      }
    }

    const computedTurnoverCommission = Number(turnoverLedgerEarnings.toFixed(2));
    const totalPurchase = Number(purchaseEarnings.toFixed(2));
    const totalWithdrawal = Number(withdrawalEarnings.toFixed(2));
    const totalEarnings = Number((totalPurchase + computedTurnoverCommission + totalWithdrawal).toFixed(2));

    const totalWithdrawnOrPending = payouts
      .filter((p) => p.userId === userProfile.id && p.status !== 'rejected')
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);

    const availableBalance = Number(Math.max(0, totalEarnings - totalWithdrawnOrPending).toFixed(2));
    const totalReferred = Math.max(referredUsersCount, uniqueBuyers.size);
    const totalActive = Math.max(activeTradersCount, uniqueBuyers.size);

    return {
      totalPurchase,
      turnoverCommission: computedTurnoverCommission,
      totalWithdrawal,
      totalEarnings,
      availableBalance,
      totalReferred,
      totalActive,
      totalWithdrawnOrPending: Number(totalWithdrawnOrPending.toFixed(2)),
    };
  }, [mergedCommissions, selfCapitalTurnover, payouts, userProfile.id, referredUsersCount, activeTradersCount]);

  const userPayouts = useMemo(
    () => payouts.filter((p) => p.userId === userProfile.id),
    [payouts, userProfile.id]
  );

  const filteredCommissions = useMemo(() => {
    if (streamFilter === 'all') return mergedCommissions;
    return mergedCommissions.filter((r) => classifyCommissionStream(r) === streamFilter);
  }, [mergedCommissions, streamFilter]);

  const pagedCommissions = paginateItems(filteredCommissions, commPage, commPageSize);

  const filteredMembers = useMemo(() => {
    if (tierFilter === 'all') return referredMembers;
    return referredMembers.filter((m) => m.tierLevel === tierFilter);
  }, [referredMembers, tierFilter]);

  const pagedMembers = paginateItems(filteredMembers, memberPage, memberPageSize);

  const withdrawalEligibility = evaluateAffiliateWithdrawalEligibility({
    amount: payoutAmount,
    availableBalance: metrics.availableBalance,
    activeTradersCount: metrics.totalActive,
  });

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(referralLink).catch(() => {});
    setCopiedLink(true);
    soundEngine.playUiClick();
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(referralCode).catch(() => {});
    setCopiedCode(true);
    soundEngine.playUiClick();
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleSubmitPayout = (e: React.FormEvent) => {
    e.preventDefault();
    setPayoutError(null);
    setPayoutSuccess(null);

    if (withdrawalEligibility.tradersWarning) {
      setPayoutError(withdrawalEligibility.tradersWarning);
      return;
    }
    if (!withdrawalEligibility.isFriday) {
      setPayoutError(FRIDAY_ONLY_WITHDRAWAL_NOTICE);
      return;
    }
    if (payoutAmount < AFFILIATE_MIN_WITHDRAWAL) {
      setPayoutError(`Minimum withdrawal is $${AFFILIATE_MIN_WITHDRAWAL.toFixed(2)} USDT.`);
      return;
    }
    if (payoutAmount > metrics.availableBalance) {
      setPayoutError(`Amount exceeds available balance (${formatUsd(metrics.availableBalance)}).`);
      return;
    }
    if (!payoutDetails.trim()) {
      setPayoutError('Please enter a valid destination address or bank details.');
      return;
    }

    setIsSubmittingPayout(true);
    soundEngine.playUiClick();

    setTimeout(() => {
      const res = requestAffiliatePayout({
        userId: userProfile.id,
        amount: payoutAmount,
        method: payoutMethod,
        details: payoutDetails,
        referrals: mergedCommissions,
        payouts,
        activeTradersCount: metrics.totalActive,
      });

      setIsSubmittingPayout(false);

      if (res.success && res.payout) {
        onAddPayout(res.payout);
        soundEngine.playTradeWin();
        setPayoutSuccess(`Payout request of ${formatUsd(payoutAmount)} submitted.`);
        setPayoutDetails('');
        setPayoutAmount(
          Math.max(
            AFFILIATE_MIN_WITHDRAWAL,
            Number(Math.max(0, metrics.availableBalance - payoutAmount).toFixed(2))
          )
        );
      } else {
        setPayoutError(res.error || 'Failed to submit payout request.');
      }
    }, 450);
  };

  const streamBadge = (stream: CommissionStream) => {
    if (stream === 'withdrawal') {
      return {
        label: 'Withdrawal · 8%',
        className: 'bg-white/[0.04] text-[#E5E7EB] border-white/[0.1]',
      };
    }
    if (stream === 'turnover') {
      return {
        label: 'Turnover · 5%',
        className: 'bg-white/[0.04] text-[#E5E7EB] border-white/[0.1]',
      };
    }
    return {
      label: 'Purchase · 10%',
      className: 'bg-[#22C55E]/10 text-[#22C55E] border-[#22C55E]/25',
    };
  };

  return (
    <div data-testid="affiliate-dashboard" className="w-full space-y-5 sm:space-y-6 font-sans">
      {/* Animated Affiliate Hero Banner */}
      <AffiliateHeroBanner />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-display font-semibold tracking-tight text-[#F5F7FA]">
              Affiliate Program
            </h1>
            {lastSyncedAt && (
              <span
                data-testid="affiliate-synced-at"
                className="text-[11px] font-mono text-[#7D8590]"
              >
                · Synced {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-[#9BA3AF]">
            Share your referral link and earn across three commission streams.
          </p>
        </div>

        <button
          type="button"
          data-testid="affiliate-toggle-payout-btn"
          onClick={() => {
            soundEngine.playUiClick();
            setPayoutOpen((v) => !v);
            setPayoutError(null);
            setPayoutSuccess(null);
          }}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#101317] hover:bg-white/[0.06] border border-white/[0.1] text-xs font-medium text-[#F5F7FA] transition-colors cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <Wallet className="w-3.5 h-3.5 text-[#22C55E]" />
          <span>{payoutOpen ? 'Close Payout Form' : 'Request Payout'}</span>
          <ArrowUpRight className="w-3.5 h-3.5 text-[#9BA3AF]" />
        </button>
      </div>

      {/* Compact Referral Link & Code Sharing */}
      <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-3 items-end">
          <div className="space-y-1.5 min-w-0">
            <label
              htmlFor="affiliate-referral-link-input"
              className="text-[11px] font-medium uppercase tracking-wider text-[#9BA3AF]"
            >
              Referral Link
            </label>
            <div className="flex items-center gap-2 min-w-0">
              <input
                id="affiliate-referral-link-input"
                type="text"
                readOnly
                value={referralLink}
                className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-[#0B0D10] border border-white/[0.08] text-xs sm:text-sm font-mono text-[#E5E7EB] focus:outline-none truncate"
              />
              <button
                type="button"
                data-testid="copy-referral-link-btn"
                onClick={handleCopyLink}
                className="h-10 px-3.5 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#07080A] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                data-testid="open-referral-qr-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  setShowQrModal(true);
                }}
                className="h-10 w-10 rounded-lg bg-[#0B0D10] hover:bg-white/[0.06] border border-white/[0.08] text-[#9BA3AF] hover:text-[#F5F7FA] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                title="Show QR Code"
                aria-label="Show referral QR code"
              >
                <QrCode className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#9BA3AF] block">
              Referral Code
            </span>
            <button
              type="button"
              data-testid="copy-referral-code-btn"
              onClick={handleCopyCode}
              className="h-10 px-3.5 rounded-lg bg-[#0B0D10] hover:bg-white/[0.06] border border-white/[0.08] inline-flex items-center gap-2.5 text-xs sm:text-sm font-mono font-semibold text-[#F5F7FA] transition-colors cursor-pointer"
            >
              <span>{referralCode}</span>
              {copiedCode ? (
                <Check className="w-3.5 h-3.5 text-[#22C55E]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-[#9BA3AF]" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* The 3 Commission Rules */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
        {COMMISSION_RULES.map((rule) => (
          <div
            key={rule.title}
            className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-2"
          >
            <span className="text-2xl font-mono font-semibold tracking-tight text-[#22C55E] tabular-nums">
              {rule.rate}
            </span>
            <h2 className="text-sm font-semibold text-[#F5F7FA]">{rule.title}</h2>
            <p className="text-xs leading-relaxed text-[#9BA3AF]">{rule.description}</p>
          </div>
        ))}
      </div>

      {/* Compact Earnings & Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
          <span className="text-xs text-[#9BA3AF]">Total Earnings</span>
          <div
            data-testid="affiliate-total-earnings"
            className={`text-xl sm:text-2xl font-mono tabular-nums font-semibold tracking-tight truncate ${
              metrics.totalEarnings > 0 ? 'text-[#22C55E]' : 'text-[#F5F7FA]'
            }`}
          >
            {formatUsd(metrics.totalEarnings)}
          </div>
          <span className="text-[11px] text-[#7D8590]">
            Paid: {formatUsd(paidCommissionTotal)} · Pending: {formatUsd(pendingCommissionTotal)}
          </span>
        </div>

        <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
          <span className="text-xs text-[#9BA3AF]">Available Balance</span>
          <div
            data-testid="affiliate-available-balance"
            className="text-xl sm:text-2xl font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA] truncate"
          >
            {formatUsd(metrics.availableBalance)}
          </div>
          <span className="text-[11px] text-[#7D8590]">
            {metrics.totalWithdrawnOrPending > 0
              ? `Withdrawn/pending: ${formatUsd(metrics.totalWithdrawnOrPending)}`
              : 'Ready for payout'}
          </span>
        </div>

        <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
          <span className="text-xs text-[#9BA3AF] inline-flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#7D8590]" />
            <span>Referred Users</span>
          </span>
          <div
            data-testid="affiliate-referred-count"
            className="text-xl sm:text-2xl font-mono tabular-nums font-semibold tracking-tight text-[#F5F7FA]"
          >
            {metrics.totalReferred.toLocaleString('en-US')}
          </div>
          <span className="text-[10.5px] sm:text-[11px] text-[#7D8590] font-mono tabular-nums whitespace-nowrap">
            T1: {tierCounts.t1} · T2: {tierCounts.t2} · T3: {tierCounts.t3}
          </span>
        </div>

        <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
          <span className="text-xs text-[#9BA3AF]">Funded Purchases (10%)</span>
          <div className="text-lg sm:text-xl font-mono tabular-nums font-semibold text-[#F5F7FA] truncate">
            {formatUsd(metrics.totalPurchase)}
          </div>
          <span className="text-[11px] text-[#7D8590]">Direct funded account sales</span>
        </div>

        <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
          <span className="text-xs text-[#9BA3AF] inline-flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-[#7D8590]" />
            <span>Self-Capital Turnover (5%)</span>
          </span>
          <div className="text-lg sm:text-xl font-mono tabular-nums font-semibold text-[#F5F7FA] truncate">
            {formatUsd(metrics.turnoverCommission)}
          </div>
          <span className="text-[11px] text-[#7D8590] font-mono tabular-nums truncate">
            Volume: {formatUsd(selfCapitalTurnover)}
          </span>
        </div>

        <div className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5 flex flex-col gap-1.5 min-w-0">
          <span className="text-xs text-[#9BA3AF]">Funded Withdrawals (8%)</span>
          <div className="text-lg sm:text-xl font-mono tabular-nums font-semibold text-[#F5F7FA] truncate">
            {formatUsd(metrics.totalWithdrawal)}
          </div>
          <span className="text-[11px] text-[#7D8590]">From referred withdrawals</span>
        </div>
      </div>

      {/* Collapsible Compact Payout Request */}
      <AnimatePresence initial={false}>
        {payoutOpen && (
          <motion.form
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            onSubmit={handleSubmitPayout}
            data-testid="affiliate-payout-form"
            className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[#F5F7FA]">Request Affiliate Payout</h3>
                <p className="text-xs text-[#9BA3AF] mt-0.5">
                  Minimum ${AFFILIATE_MIN_WITHDRAWAL}.00 USDT · Available:{' '}
                  <span className="font-mono text-[#F5F7FA]">
                    {formatUsd(metrics.availableBalance)}
                  </span>
                </p>
              </div>
              {!withdrawalEligibility.isFriday && (
                <span className="text-[11px] text-[#F43F5E] font-medium">
                  {FRIDAY_ONLY_WITHDRAWAL_NOTICE}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-[#9BA3AF]">Amount (USD)</label>
                <input
                  type="number"
                  min={AFFILIATE_MIN_WITHDRAWAL}
                  step="0.01"
                  value={payoutAmount}
                  onChange={(e) => setPayoutAmount(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-lg bg-[#0B0D10] border border-white/[0.08] text-xs font-mono text-[#F5F7FA] focus:outline-none focus:border-[#22C55E]/60"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[#9BA3AF]">Method</label>
                <select
                  value={payoutMethod}
                  onChange={(e) =>
                    setPayoutMethod(e.target.value as 'USDT (TRC-20)' | 'Bank Transfer')
                  }
                  className="w-full h-10 px-3 rounded-lg bg-[#0B0D10] border border-white/[0.08] text-xs text-[#F5F7FA] focus:outline-none focus:border-[#22C55E]/60"
                >
                  <option value="USDT (TRC-20)">USDT (TRC-20)</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[#9BA3AF]">
                  {payoutMethod === 'USDT (TRC-20)' ? 'TRC-20 Wallet Address' : 'Bank Account Details'}
                </label>
                <input
                  type="text"
                  value={payoutDetails}
                  onChange={(e) => setPayoutDetails(e.target.value)}
                  placeholder={payoutMethod === 'USDT (TRC-20)' ? 'T...' : 'Account / IBAN'}
                  className="w-full h-10 px-3 rounded-lg bg-[#0B0D10] border border-white/[0.08] text-xs font-mono text-[#F5F7FA] placeholder:text-[#7D8590] focus:outline-none focus:border-[#22C55E]/60"
                />
              </div>
            </div>

            {payoutError && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/25 text-xs text-[#F43F5E]">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{payoutError}</span>
              </div>
            )}

            {payoutSuccess && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/25 text-xs text-[#22C55E]">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{payoutSuccess}</span>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSubmittingPayout}
                className="px-4 py-2 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-[#07080A] text-xs font-semibold transition-colors cursor-pointer"
              >
                {isSubmittingPayout ? 'Submitting...' : 'Submit Payout Request'}
              </button>
            </div>

            {userPayouts.length > 0 && (
              <div className="pt-3 border-t border-white/[0.06] space-y-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[#9BA3AF]">
                  Recent Payouts
                </span>
                <div className="divide-y divide-white/[0.06]">
                  {userPayouts.slice(0, 5).map((p) => (
                    <div
                      key={p.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs font-mono"
                    >
                      <span className="text-[#E5E7EB] truncate">
                        {p.method} · {new Date(p.createdAt).toLocaleDateString()}
                      </span>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[#F5F7FA] tabular-nums">{formatUsd(p.amount)}</span>
                        <span
                          className={`uppercase text-[10px] font-semibold ${
                            p.status === 'paid'
                              ? 'text-[#22C55E]'
                              : p.status === 'rejected'
                              ? 'text-[#F43F5E]'
                              : 'text-[#9BA3AF]'
                          }`}
                        >
                          {p.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.form>
        )}
      </AnimatePresence>

      {/* Referred Network (Tier 1 / 2 / 3) */}
      <div
        data-testid="affiliate-referrals-panel"
        className="rounded-xl bg-[#101317] border border-white/[0.08] overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#F5F7FA]">
            Referred Network ({referredMembers.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Tiers' },
                { id: 1, label: `Tier 1 (${tierCounts.t1})` },
                { id: 2, label: `Tier 2 (${tierCounts.t2})` },
                { id: 3, label: `Tier 3 (${tierCounts.t3})` },
              ] as const
            ).map((opt) => (
              <button
                key={String(opt.id)}
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  setTierFilter(opt.id);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  tierFilter === opt.id
                    ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/30'
                    : 'bg-transparent text-[#9BA3AF] border border-white/[0.06] hover:text-[#F5F7FA]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {pagedMembers.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-xs sm:text-sm text-[#9BA3AF]">No referred accounts yet.</p>
            <p className="text-[11px] text-[#7D8590] mt-1">
              Share your referral link so every new signup appears here automatically across Tiers 1, 2, and 3.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] font-medium text-[#7D8590]">
                  <th className="py-2.5 px-4 sm:px-5">Member</th>
                  <th className="py-2.5 px-3">Tier</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Volume</th>
                  <th className="py-2.5 px-3 text-right">Commission</th>
                  <th className="py-2.5 px-4 sm:px-5 text-right">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {pagedMembers.map((member) => (
                  <tr
                    key={member.id}
                    data-testid={`referral-member-row-${member.id}`}
                    className="hover:bg-white/[0.02] transition-colors"
                  >
                    <td className="py-3 px-4 sm:px-5 min-w-[160px]">
                      <div className="text-[#E5E7EB] font-medium truncate max-w-[200px]">
                        {member.displayName}
                      </div>
                      <div className="text-[11px] font-mono text-[#7D8590] truncate max-w-[200px]">
                        {member.maskedEmail}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded border border-white/[0.1] bg-white/[0.04] text-[10px] font-mono font-medium text-[#E5E7EB]">
                        Tier {member.tierLevel}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-medium capitalize ${
                          member.status === 'funded'
                            ? 'bg-purple-500/15 text-purple-300 border-purple-500/35'
                            : member.status === 'active'
                            ? 'bg-[#22C55E]/10 text-[#22C55E] border-[#22C55E]/25'
                            : 'bg-white/[0.04] text-[#9BA3AF] border-white/[0.08]'
                        }`}
                      >
                        {member.status === 'funded' ? 'Funded Account' : member.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-[#9BA3AF] whitespace-nowrap">
                      {formatUsd(member.volumeContribution)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#22C55E] whitespace-nowrap">
                      {formatUsd(member.commissionContribution)}
                    </td>
                    <td className="py-3 px-4 sm:px-5 text-right font-mono tabular-nums text-[#7D8590] whitespace-nowrap">
                      {new Date(member.joinedAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {filteredMembers.length > memberPageSize && (
          <div className="px-4 py-3 border-t border-white/[0.06]">
            <TablePagination
              currentPage={memberPage}
              totalItems={filteredMembers.length}
              pageSize={memberPageSize}
              onPageChange={setMemberPage}
              onPageSizeChange={setMemberPageSize}
            />
          </div>
        )}
      </div>

      {/* Compact Commission Ledger */}
      <div className="rounded-xl bg-[#101317] border border-white/[0.08] overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#F5F7FA]">Commission Activity</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'purchase', label: 'Purchase (10%)' },
                { id: 'turnover', label: 'Turnover (5%)' },
                { id: 'withdrawal', label: 'Withdrawal (8%)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  soundEngine.playUiClick();
                  setStreamFilter(opt.id);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  streamFilter === opt.id
                    ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/30'
                    : 'bg-transparent text-[#9BA3AF] border border-white/[0.06] hover:text-[#F5F7FA]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {pagedCommissions.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-xs sm:text-sm text-[#9BA3AF]">No commission records yet.</p>
            <p className="text-[11px] text-[#7D8590] mt-1">
              Share your referral link to start earning 10% on funded purchases, 5% on self-capital turnover, and 8% on funded withdrawals.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] font-medium text-[#7D8590]">
                  <th className="py-2.5 px-4 sm:px-5">Trader</th>
                  <th className="py-2.5 px-3">Stream</th>
                  <th className="py-2.5 px-3 text-right">Base</th>
                  <th className="py-2.5 px-3 text-right">Earned</th>
                  <th className="py-2.5 px-4 sm:px-5 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {pagedCommissions.map((item) => {
                  const stream = classifyCommissionStream(item);
                  const badge = streamBadge(stream);
                  return (
                    <tr key={item.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-4 sm:px-5 text-[#E5E7EB] max-w-[200px] truncate">
                        {item.referredUserName || 'Referred Trader'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#9BA3AF] whitespace-nowrap">
                        {formatUsd(Number(item.packagePrice || 0))}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#22C55E] whitespace-nowrap">
                        +{formatUsd(Number(item.commissionAmount || 0))}
                      </td>
                      <td className="py-3 px-4 sm:px-5 text-right font-mono tabular-nums text-[#7D8590] whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {filteredCommissions.length > commPageSize && (
          <div className="px-4 py-3 border-t border-white/[0.06]">
            <TablePagination
              currentPage={commPage}
              totalItems={filteredCommissions.length}
              pageSize={commPageSize}
              onPageChange={setCommPage}
              onPageSizeChange={setCommPageSize}
            />
          </div>
        )}
      </div>

      {/* Compact QR Code Modal */}
      <AnimatePresence>
        {showQrModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
            onClick={() => setShowQrModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs rounded-xl bg-[#101317] border border-white/[0.1] p-5 flex flex-col items-center gap-4 relative"
            >
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="absolute top-3.5 right-3.5 p-1 rounded-md text-[#9BA3AF] hover:text-[#F5F7FA] hover:bg-white/[0.06] cursor-pointer"
                aria-label="Close QR code"
              >
                <X className="w-4 h-4" />
              </button>

              <div className="text-center space-y-0.5">
                <h3 className="text-sm font-semibold text-[#F5F7FA]">Referral QR Code</h3>
                <p className="text-[11px] font-mono text-[#9BA3AF]">{referralCode}</p>
              </div>

              <div className="p-3 rounded-lg bg-white">
                <QRCodeCanvas value={referralLink} size={176} level="M" />
              </div>

              <button
                type="button"
                onClick={handleCopyLink}
                className="w-full h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#07080A] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Link Copied' : 'Copy Referral Link'}</span>
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
