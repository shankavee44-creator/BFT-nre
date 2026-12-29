import type { TradingAccount } from '../types';
import {
  isAccountRecordBreachedOrInactive,
  isDemoAccountLike,
  isPersonalLiveAccountLike,
  isWalletRecordBreachedOrInactive,
} from './accountBreachFilter';

export type BreachStatusBadgeKind = 'HARD BREACH' | 'BREACHED' | 'SOFT BREACH';

export interface BreachedReasonDetails {
  violationTitle: string;
  violationExplanation: string;
  rawReason: string | null;
  statusBadge: BreachStatusBadgeKind;
  isSoftBreach: boolean;
}

export interface BreachedAccountDisplayItem extends BreachedReasonDetails {
  id: string;
  accountSize: number;
  accountLabel: string;
  referenceCode: string;
  startingCapital: number;
  finalBalance: number;
  breachedAtMs: number | null;
  breachedAtFormatted: string;
}

const GENERIC_BREACH_CODES = new Set([
  'breach',
  'breached',
  'hard_breach',
  'hard-breach',
  'hard breach',
  'hard_breached',
  'hard-breached',
  'soft_breach',
  'soft-breach',
  'soft breach',
  'soft_breached',
  'soft-breached',
  'failed',
  'disabled',
  'closed',
  'terminated',
  'liquidated',
  'suspended',
  'archived',
  'inactive',
  'account breached',
  'account_breached',
  'rule violation',
  'rule_violation',
]);

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function findMatchingWalletRecord(
  wallets: readonly unknown[] | undefined,
  account: Record<string, any>
): Record<string, any> | null {
  if (!Array.isArray(wallets) || wallets.length === 0) return null;
  const ids = [account.id, account.supabaseAccountId, account.loginId]
    .filter((v) => v !== undefined && v !== null)
    .map((v) => String(v).trim())
    .filter(Boolean);
  if (ids.length === 0) return null;

  for (const w of wallets) {
    if (!w || typeof w !== 'object') continue;
    const rec = w as Record<string, any>;
    const wAccId = rec.account_id ? String(rec.account_id).trim() : '';
    const wId = rec.id ? String(rec.id).trim() : '';
    if (ids.includes(wAccId) || ids.includes(wId)) {
      return rec;
    }
  }
  return null;
}

export function parseBreachTimestampMs(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    // Handle Unix seconds vs milliseconds
    return raw < 1e11 ? Math.round(raw * 1000) : Math.round(raw);
  }
  const str = String(raw).trim();
  if (!str) return null;
  const lower = str.toLowerCase();
  if (lower === '0' || lower === 'null' || lower === 'undefined' || lower === 'false') {
    return null;
  }
  if (/^\d+(\.\d+)?$/.test(str)) {
    const num = Number(str);
    if (!Number.isFinite(num) || num <= 0) return null;
    return num < 1e11 ? Math.round(num * 1000) : Math.round(num);
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function formatBreachTimestamp(raw: unknown): {
  ms: number | null;
  formatted: string;
} {
  const ms = parseBreachTimestampMs(raw);
  if (ms === null) {
    return { ms: null, formatted: 'Recorded on breach' };
  }
  const d = new Date(ms);
  const mon = MONTHS_SHORT[d.getUTCMonth()] ?? 'Jan';
  const day = d.getUTCDate();
  const year = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return {
    ms,
    formatted: `${mon} ${day}, ${year} · ${hh}:${mm} UTC`,
  };
}

function isSoftBreachRecord(
  account: Record<string, any>,
  wallet?: Record<string, any> | null
): boolean {
  const statusList = [
    account.status,
    account.state,
    account.account_status,
    account.accountStatus,
    wallet?.status,
    wallet?.state,
  ]
    .map((v) => String(v ?? '').trim().toLowerCase())
    .filter(Boolean);

  const hasHard = statusList.some(
    (s) =>
      s === 'hard_breached' ||
      s === 'hard-breached' ||
      s === 'hard_breach' ||
      s === 'hard-breach' ||
      s === 'failed' ||
      s === 'liquidated' ||
      s === 'terminated' ||
      s === 'closed' ||
      s === 'disabled'
  );
  if (hasHard) return false;

  const breachType = String(account.breachType ?? account.breach_type ?? '')
    .trim()
    .toLowerCase();
  if (breachType === 'hard' || breachType === 'overall') return false;
  if (breachType === 'soft' || breachType === 'daily') return true;

  return statusList.some(
    (s) =>
      s === 'soft_breached' ||
      s === 'soft-breached' ||
      s === 'soft_breach' ||
      s === 'soft-breach'
  );
}

function resolveStatusBadge(
  account: Record<string, any>,
  wallet: Record<string, any> | null | undefined,
  isSoft: boolean
): BreachStatusBadgeKind {
  if (isSoft) return 'SOFT BREACH';
  const rawTokens = [
    account.status,
    account.state,
    account.account_status,
    account.accountStatus,
    account.breachType,
    account.breach_type,
    wallet?.status,
  ]
    .map((v) => String(v ?? '').trim().toLowerCase())
    .filter(Boolean);

  const isExplicitHard = rawTokens.some(
    (t) =>
      t.includes('hard') ||
      t === 'overall' ||
      t === 'liquidated' ||
      t === 'terminated'
  );
  return isExplicitHard ? 'HARD BREACH' : 'BREACHED';
}

function extractRawBreachCode(
  account: Record<string, any>,
  wallet?: Record<string, any> | null
): string {
  const candidates = [
    account.breachCode,
    account.breach_code,
    wallet?.breach_code,
    wallet?.breachCode,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim().toUpperCase();
    }
  }
  return '';
}

function extractRawBreachReason(
  account: Record<string, any>,
  wallet?: Record<string, any> | null
): string {
  const directCandidates = [
    account.breachReason,
    account.breach_reason,
    wallet?.breach_reason,
    wallet?.breachReason,
  ];
  for (const candidate of directCandidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }

  const logs = Array.isArray(account.violationLogs) ? account.violationLogs : [];
  if (logs.length > 0) {
    const latest = logs[logs.length - 1] as Record<string, any> | null;
    if (latest) {
      const msg = String(latest.message || '').trim();
      if (msg) return msg;
      const rule = String(latest.ruleName || latest.rule || '').trim();
      if (rule) return rule;
      const details = String(latest.details || '').trim();
      if (details) return details;
    }
  }

  return '';
}

function cleanSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export function formatBreachReasonDetails(
  account: Partial<TradingAccount> & Record<string, any>,
  wallet?: Record<string, any> | null
): BreachedReasonDetails {
  const isSoft = isSoftBreachRecord(account, wallet);
  const statusBadge = resolveStatusBadge(account, wallet, isSoft);
  const raw = extractRawBreachReason(account, wallet);
  const code = extractRawBreachCode(account, wallet);
  const normalized = `${code} ${raw}`.toLowerCase();
  const normalizedCode = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  const isGeneric = !normalizedCode || GENERIC_BREACH_CODES.has(normalizedCode);

  const maxOverallPct = Math.max(1, Number(account.maxOverallLossPercent || 12));
  const dailyPct = Math.max(1, Number(account.dailyLossLimitPercent || 5));

  // If the stored server breach_reason already contains a detailed bilingual explanation, keep it verbatim as the explanation
  const hasBilingualDetail = !isGeneric && /[\u0D80-\u0DFF]/.test(raw);
  const pickExplanation = (fallback: string) =>
    hasBilingualDetail ? raw : fallback;

  // 1. Max Open Position / Open Exposure violation
  if (
    normalized.includes('max open position') ||
    normalized.includes('max_open_position') ||
    normalized.includes('open position') ||
    normalized.includes('open exposure') ||
    normalized.includes('exposure limit') ||
    normalized.includes('max open risk')
  ) {
    return {
      violationTitle: 'Max Open Position Limit Exceeded',
      violationExplanation: pickExplanation(
        'Combined open trade exposure exceeded the funded account open position limit (2% max open risk). Exceeding open exposure rules permanently breaches the funded account.'
      ),
      rawReason: isGeneric ? null : raw,
      statusBadge: isSoft ? 'SOFT BREACH' : 'HARD BREACH',
      isSoftBreach: isSoft,
    };
  }

  // 2. Max Risk Per Trade (2%)
  if (
    code === 'FUNDED_RISK_LIMIT_VIOLATION' ||
    code === 'SINGLE_TRADE_RISK_EXCEEDED' ||
    code === 'COMBINED_OPEN_RISK_EXCEEDED' ||
    normalized.includes('max risk per trade') ||
    normalized.includes('max_risk') ||
    normalized.includes('risk per trade') ||
    normalized.includes('2% risk') ||
    normalized.includes('2% live funded') ||
    normalized.includes('single trade risk') ||
    normalized.includes('per-trade risk')
  ) {
    return {
      violationTitle: 'Max Risk Per Trade Violated',
      violationExplanation: pickExplanation(
        'A trade stake exceeded the maximum 2% single-trade risk limit allowed on funded accounts.'
      ),
      rawReason: isGeneric ? null : raw,
      statusBadge: isSoft ? 'SOFT BREACH' : 'HARD BREACH',
      isSoftBreach: isSoft,
    };
  }

  // 3. Minimum Trade Duration (< 30s)
  if (
    code === 'FUNDED_MIN_DURATION_VIOLATION' ||
    normalized.includes('< 30s') ||
    normalized.includes('<30s') ||
    normalized.includes('sub-30') ||
    normalized.includes('minimum trade duration') ||
    normalized.includes('min trade duration') ||
    normalized.includes('min_trade_seconds') ||
    normalized.includes('30 second') ||
    normalized.includes('30-second') ||
    normalized.includes('30s')
  ) {
    return {
      violationTitle: 'Minimum Trade Duration (< 30s) Violated',
      violationExplanation: pickExplanation(
        'A trade was executed with an expiry under the mandatory 30-second minimum duration required on funded accounts.'
      ),
      rawReason: isGeneric ? null : raw,
      statusBadge: isSoft ? 'SOFT BREACH' : 'HARD BREACH',
      isSoftBreach: isSoft,
    };
  }

  // 4. Martingale rule violation
  if (
    code === 'FUNDED_MARTINGALE_VIOLATION' ||
    code === 'MARTINGALE_PROHIBITED' ||
    normalized.includes('martingale') ||
    normalized.includes('doubling after') ||
    normalized.includes('stake doubling')
  ) {
    return {
      violationTitle: 'Martingale Strategy Prohibited',
      violationExplanation: pickExplanation(
        'Increasing or doubling trade stakes immediately after a losing trade (Martingale sizing) violated funded risk rules.'
      ),
      rawReason: isGeneric ? null : raw,
      statusBadge: isSoft ? 'SOFT BREACH' : 'HARD BREACH',
      isSoftBreach: isSoft,
    };
  }

  // 5. Hedging rule violation
  if (
    code === 'FUNDED_HEDGING_VIOLATION' ||
    code === 'HEDGING_PROHIBITED' ||
    normalized.includes('hedging') ||
    normalized.includes('opposing position') ||
    normalized.includes('opposing call') ||
    normalized.includes('simultaneous opposing')
  ) {
    return {
      violationTitle: 'Hedging Rule Violated',
      violationExplanation: pickExplanation(
        'Opening simultaneous opposing CALL and PUT positions on the same asset (hedging) is strictly prohibited on funded accounts.'
      ),
      rawReason: isGeneric ? null : raw,
      statusBadge: isSoft ? 'SOFT BREACH' : 'HARD BREACH',
      isSoftBreach: isSoft,
    };
  }

  // 6. Max 1 open trade per asset / concurrent asset trade
  if (
    code === 'FUNDED_SAME_ASSET_LIMIT' ||
    code === 'DUPLICATE_PAIR_TRADE' ||
    normalized.includes('1 open trade per asset') ||
    normalized.includes('one open trade per asset') ||
    normalized.includes('same-asset') ||
    normalized.includes('same asset') ||
    normalized.includes('concurrent trade') ||
    normalized.includes('concurrent position')
  ) {
    return {
      violationTitle: 'Max 1 Open Trade Per Asset Violated',
      violationExplanation: pickExplanation(
        'Holding more than one concurrent open trade on the same asset violated the funded single-position-per-asset rule.'
      ),
      rawReason: isGeneric ? null : raw,
      statusBadge: isSoft ? 'SOFT BREACH' : 'HARD BREACH',
      isSoftBreach: isSoft,
    };
  }

  // 7. Daily Drawdown / Daily Loss limit
  if (
    code === 'DAILY_DRAWDOWN_LIMIT' ||
    normalized.includes('daily drawdown') ||
    normalized.includes('daily loss') ||
    normalized.includes('daily_loss') ||
    normalized.includes('daily limit') ||
    isSoft
  ) {
    return {
      violationTitle: 'Daily Drawdown Limit Exceeded',
      violationExplanation: pickExplanation(
        `Daily account losses exceeded the ${dailyPct}% maximum daily drawdown threshold for the trading day.`
      ),
      rawReason: isGeneric ? null : raw,
      statusBadge: isSoft ? 'SOFT BREACH' : statusBadge,
      isSoftBreach: isSoft,
    };
  }

  // 8. Max Overall Drawdown / Max Loss (12%)
  if (
    code === 'MAX_LOSS_LIMIT_12' ||
    normalized.includes('overall drawdown') ||
    normalized.includes('max drawdown') ||
    normalized.includes('overall loss') ||
    normalized.includes('max loss') ||
    normalized.includes('12%') ||
    normalized.includes('drawdown')
  ) {
    return {
      violationTitle: 'Max Overall Drawdown Exceeded',
      violationExplanation: pickExplanation(
        `Account equity dropped past the ${maxOverallPct}% maximum overall loss limit from starting capital, triggering a permanent hard breach.`
      ),
      rawReason: isGeneric ? null : raw,
      statusBadge: 'HARD BREACH',
      isSoftBreach: false,
    };
  }

  // 9. Descriptive non-generic server/rule message
  if (!isGeneric) {
    return {
      violationTitle: 'Funded Account Rule Violation',
      violationExplanation: cleanSentence(raw),
      rawReason: raw,
      statusBadge,
      isSoftBreach: isSoft,
    };
  }

  // 10. Clean fallback when raw reason is missing or generic
  return {
    violationTitle: 'Funded Account Breached',
    violationExplanation:
      'This funded account was closed after breaching funded trading risk limits (maximum drawdown or open-risk rule violation). Review the Trading Rules for full details.',
    rawReason: null,
    statusBadge,
    isSoftBreach: isSoft,
  };
}

function buildReferenceCode(account: Record<string, any>): string {
  const raw = String(account.loginId || account.id || '').trim();
  if (!raw) return 'FUNDED';
  if (raw.length <= 16) return raw;
  return `${raw.slice(0, 8)}…${raw.slice(-4)}`;
}

export function extractBreachedFundedAccounts(
  accounts: readonly (TradingAccount & Record<string, any>)[] | null | undefined,
  wallets?: readonly unknown[]
): BreachedAccountDisplayItem[] {
  if (!Array.isArray(accounts) || accounts.length === 0) return [];

  const seenIds = new Set<string>();
  const items: BreachedAccountDisplayItem[] = [];

  for (const acc of accounts) {
    if (!acc || typeof acc !== 'object') continue;
    if (isDemoAccountLike(acc) || isPersonalLiveAccountLike(acc)) continue;

    const matchedWallet = findMatchingWalletRecord(wallets, acc);
    const isBreached =
      isAccountRecordBreachedOrInactive(acc) ||
      Boolean(matchedWallet && isWalletRecordBreachedOrInactive(matchedWallet));

    if (!isBreached) continue;

    const dedupeKey = String(acc.id || acc.supabaseAccountId || acc.loginId || '').trim();
    if (!dedupeKey || seenIds.has(dedupeKey)) continue;
    seenIds.add(dedupeKey);

    const accountSize = Math.max(
      0,
      Number(acc.size ?? acc.account_size ?? acc.initialBalance ?? matchedWallet?.account_size ?? 0)
    );
    const startingCapital = Math.max(
      0,
      Number(acc.initialBalance ?? acc.size ?? acc.account_size ?? accountSize)
    );
    const finalBalanceRaw = Number(
      matchedWallet?.current_balance ?? acc.currentBalance ?? acc.balance ?? acc.equity ?? 0
    );
    const finalBalance = Number.isFinite(finalBalanceRaw) ? finalBalanceRaw : 0;

    const accountLabel =
      accountSize > 0
        ? `$${accountSize.toLocaleString('en-US')} Live Funded`
        : String(acc.tierName || 'Live Funded Account').trim() || 'Live Funded Account';

    const logs = Array.isArray(acc.violationLogs) ? acc.violationLogs : [];
    const latestLogTs = logs.length > 0 ? logs[logs.length - 1]?.timestamp : null;
    const rawTimestamp =
      acc.breachedAt ??
      acc.breached_at ??
      matchedWallet?.breached_at ??
      matchedWallet?.breachedAt ??
      latestLogTs ??
      acc.disabled_at ??
      acc.disabledAt ??
      acc.closed_at ??
      acc.closedAt ??
      acc.updated_at ??
      acc.lastActiveDate ??
      null;

    const ts = formatBreachTimestamp(rawTimestamp);
    const reasonDetails = formatBreachReasonDetails(acc, matchedWallet);

    items.push({
      id: String(acc.id || dedupeKey),
      accountSize,
      accountLabel,
      referenceCode: buildReferenceCode(acc),
      startingCapital,
      finalBalance,
      breachedAtMs: ts.ms,
      breachedAtFormatted: ts.formatted,
      ...reasonDetails,
    });
  }

  items.sort((a, b) => {
    const aMs = a.breachedAtMs ?? 0;
    const bMs = b.breachedAtMs ?? 0;
    if (bMs !== aMs) return bMs - aMs;
    return a.id.localeCompare(b.id);
  });

  return items;
}
