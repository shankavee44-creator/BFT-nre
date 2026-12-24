import type { QuotexTransactionItem } from './quotexWithdrawalPortal';
import { formatDateTimePartsInTimezone } from './timezonePreference';

export type PaymentsFilterType = 'ALL' | 'Payout' | 'Deposit';

export type PaymentMethodIconKey =
  | 'usdt'
  | 'btc'
  | 'eth'
  | 'ltc'
  | 'trx'
  | 'nowpayments'
  | 'bank';

export interface PaymentMethodDisplay {
  iconKey: PaymentMethodIconKey;
  title: string;
  subtitle: string;
}

export interface PaymentStatusDisplay {
  key: 'completed' | 'pending' | 'canceled';
  label: 'Completed' | 'Pending' | 'Canceled' | 'Failed';
}

export interface AccountSubtitleDisplay {
  label: 'Live Account' | 'Funded Account';
  isFunded: boolean;
}

export interface TransactionIdDisplay {
  shortId: string;
  fullId: string;
}

export interface OrderRefDisplay {
  shortRef: string;
  fullRef: string;
}

const EXCLUDED_NON_PAYMENT_TYPES = [
  'trade',
  'trade_pnl',
  'pnl',
  'commission',
  'affiliate',
  'referral',
  'adjustment',
  'bonus',
  'p2p',
];

/**
 * Strictly isolates Payments ledger items to real Deposits and Payouts (Withdrawals).
 * Never lets Trade PnL, Affiliate Commissions, Adjustments, Bonuses, or P2P transfers leak in.
 */
export function isPaymentLedgerItemAllowed(item: Partial<QuotexTransactionItem> | null | undefined): boolean {
  if (!item || typeof item !== 'object') return false;
  const rawType = String(item.type || '').trim().toLowerCase();
  if (!rawType) return false;

  for (const blocked of EXCLUDED_NON_PAYMENT_TYPES) {
    if (rawType.includes(blocked)) return false;
  }

  const normalizedType =
    rawType === 'deposit' || rawType === 'deposits'
      ? 'deposit'
      : rawType === 'payout' || rawType === 'payouts' || rawType === 'withdrawal' || rawType === 'withdrawals'
      ? 'payout'
      : null;

  if (!normalizedType) return false;

  const extraTypeHint = String((item as any).tx_type || (item as any).entry_type || '').toLowerCase();
  if (extraTypeHint) {
    for (const blocked of EXCLUDED_NON_PAYMENT_TYPES) {
      if (extraTypeHint.includes(blocked)) return false;
    }
  }

  return true;
}

/**
 * Filters ledger rows strictly by tab:
 * - 'ALL' -> ONLY Deposits + Payouts (Withdrawals)
 * - 'Payout' -> ONLY Payouts (Withdrawals)
 * - 'Deposit' -> ONLY Deposits
 */
export function filterStrictlyIsolatedPaymentsLedger(
  items: QuotexTransactionItem[],
  filter: PaymentsFilterType
): QuotexTransactionItem[] {
  const clean = (items || []).filter((item) => isPaymentLedgerItemAllowed(item));
  if (filter === 'ALL') return clean;
  if (filter === 'Deposit') {
    return clean.filter((item) => String(item.type).toLowerCase() === 'deposit');
  }
  return clean.filter((item) => {
    const t = String(item.type).toLowerCase();
    return t === 'payout' || t === 'withdrawal';
  });
}

/**
 * Resolves clean human-readable account label without exposing internal IDs (no BFT-XXXXX / BFT-LIVE clutter).
 */
export function resolveLedgerAccountSubtitle(input: {
  accountType?: string | null;
  accountId?: string | null;
}): AccountSubtitleDisplay {
  const rawType = String(input.accountType || '').trim().toLowerCase();
  const rawId = String(input.accountId || '').trim().toLowerCase();

  if (
    rawType === 'live_funded' ||
    rawType === 'funded' ||
    rawType === 'challenge' ||
    rawType === 'instant' ||
    rawType === 'real_funded' ||
    rawId.includes('funded') ||
    rawId.includes('challenge')
  ) {
    return { label: 'Funded Account', isFunded: true };
  }

  return { label: 'Live Account', isFunded: false };
}

/**
 * Formats a compact, scannable Transaction ID matching `1519a03c-841` style while keeping full ID for copy.
 */
export function formatShortTransactionId(
  id?: string | null,
  orderNumber?: string | null
): TransactionIdDisplay {
  const fullId = String(id || orderNumber || '').trim() || '—';
  if (fullId === '—') {
    return { shortId: '—', fullId: '' };
  }

  // UUID format e.g. 1519a03c-4f2b-49ab-91cc-7c92a4d01841 -> 1519a03c-841
  const uuidMatch = fullId.match(/^([0-9a-f]{8})-[0-9a-f-]{12,}([0-9a-f]{3})$/i);
  if (uuidMatch) {
    return {
      shortId: `${uuidMatch[1]}-${uuidMatch[2]}`,
      fullId,
    };
  }

  const candidate = String(orderNumber || fullId).trim();
  if (candidate.length <= 14) {
    return { shortId: candidate, fullId };
  }
  return {
    shortId: `${candidate.slice(0, 8)}-${candidate.slice(-3)}`,
    fullId,
  };
}

/**
 * Formats a clean two-line date (`DD/MM/YYYY` + `HH:MM`, strictly no seconds)
 * in the user's selected IANA timezone (or UTC when omitted).
 */
export function formatLedgerDateParts(
  timestampMs?: number | string | null,
  fallbackDate?: string,
  fallbackTime?: string,
  timeZone?: string
): { dateLine: string; timeLine: string } {
  if (timestampMs !== undefined && timestampMs !== null && timestampMs !== '') {
    const d = typeof timestampMs === 'number' ? new Date(timestampMs) : new Date(timestampMs);
    if (!Number.isNaN(d.getTime())) {
      if (timeZone) {
        return formatDateTimePartsInTimezone(d, timeZone);
      }
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = d.getUTCFullYear();
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const min = String(d.getUTCMinutes()).padStart(2, '0');
      return {
        dateLine: `${dd}/${mm}/${yyyy}`,
        timeLine: `${hh}:${min}`,
      };
    }
  }

  const cleanTime = String(fallbackTime || '--:--').trim();
  const hhmmOnly = cleanTime.length >= 5 ? cleanTime.slice(0, 5) : cleanTime;
  return {
    dateLine: String(fallbackDate || '--/--/----').trim(),
    timeLine: hhmmOnly,
  };
}

/**
 * Normalizes transaction status strictly for dot-pill badge rendering.
 */
export function resolveLedgerStatusDisplay(
  status?: string | null,
  rawStatus?: string | null
): PaymentStatusDisplay {
  const s = String(rawStatus || status || '').trim().toLowerCase();
  const display = String(status || '').trim().toLowerCase();

  if (
    s === 'finished' ||
    s === 'completed' ||
    s === 'success' ||
    s === 'succeeded' ||
    s === 'paid' ||
    s === 'doubled' ||
    s === 'approved' ||
    display === 'succeeded' ||
    display === 'completed' ||
    display === 'success'
  ) {
    return { key: 'completed', label: 'Completed' };
  }

  if (
    s === 'failed' ||
    s === 'declined' ||
    s === 'rejected'
  ) {
    return { key: 'canceled', label: 'Failed' };
  }

  if (
    s === 'canceled' ||
    s === 'cancelled' ||
    s === 'expired' ||
    s === 'refunded' ||
    display === 'canceled' ||
    display === 'cancelled'
  ) {
    return { key: 'canceled', label: 'Canceled' };
  }

  return { key: 'pending', label: 'Pending' };
}

/**
 * Maps payment system, network, and NOWPayments currency code to crisp Method title, subtitle, and icon.
 */
export function resolvePaymentMethodDisplay(input: {
  paymentSystem?: string | null;
  network?: string | null;
  payCurrency?: string | null;
}): PaymentMethodDisplay {
  const combined = `${input.payCurrency || ''} ${input.paymentSystem || ''} ${input.network || ''}`
    .trim()
    .toLowerCase();

  if (combined.includes('btc') || combined.includes('bitcoin')) {
    return { iconKey: 'btc', title: 'Bitcoin (BTC)', subtitle: 'Bitcoin' };
  }
  if (combined.includes('usdt') && (combined.includes('bsc') || combined.includes('bep20') || combined.includes('bep-20'))) {
    return { iconKey: 'usdt', title: 'USDT BEP-20', subtitle: 'BNB Smart Chain' };
  }
  if (combined.includes('usdt') && (combined.includes('erc20') || combined.includes('erc-20') || combined.includes('ethereum'))) {
    return { iconKey: 'usdt', title: 'USDT ERC-20', subtitle: 'Ethereum' };
  }
  if (combined.includes('usdt') && (combined.includes('matic') || combined.includes('polygon'))) {
    return { iconKey: 'usdt', title: 'USDT Polygon', subtitle: 'Polygon' };
  }
  if (combined.includes('usdt') || combined.includes('trc20') || combined.includes('trc-20')) {
    return { iconKey: 'usdt', title: 'USDT TRC-20', subtitle: 'TRON' };
  }
  if (combined.includes('eth') || combined.includes('ethereum')) {
    return { iconKey: 'eth', title: 'Ethereum (ETH)', subtitle: 'Ethereum' };
  }
  if (combined.includes('ltc') || combined.includes('litecoin')) {
    return { iconKey: 'ltc', title: 'Litecoin (LTC)', subtitle: 'Litecoin' };
  }
  if (combined.includes('trx') || combined.includes('tron')) {
    return { iconKey: 'trx', title: 'TRON (TRX)', subtitle: 'TRON' };
  }
  if (combined.includes('bank') || combined.includes('wire')) {
    return { iconKey: 'bank', title: 'Bank Transfer', subtitle: 'Bank Wire' };
  }
  if (combined.includes('nowpayments')) {
    return { iconKey: 'nowpayments', title: 'NOWPayments', subtitle: 'Crypto Gateway' };
  }

  return {
    iconKey: 'nowpayments',
    title: String(input.paymentSystem || 'NOWPayments').trim() || 'NOWPayments',
    subtitle: String(input.network || 'NOWPayments').trim() || 'NOWPayments',
  };
}

/**
 * Formats primary amount strictly as `$300.00` (with tabular commas and 2 decimals).
 */
export function formatLedgerAmountUsd(amount: number): string {
  const safe = Number.isFinite(Number(amount)) ? Math.abs(Number(amount)) : 0;
  return `$${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Extracts and truncates secondary order / invoice reference (`BFT-NP-...`) with full copy value.
 */
export function resolveLedgerOrderRef(input: {
  orderRef?: string | null;
  txHash?: string | null;
  purse?: string | null;
}): OrderRefDisplay | null {
  const rawOrder = String(input.orderRef || '').trim();
  const rawHash = String(input.txHash || '')
    .replace(/^NOWPAYMENTS:/i, '')
    .trim();
  const rawPurse = String(input.purse || '').trim();

  const fullRef = rawOrder || rawHash || rawPurse;
  if (!fullRef) return null;

  const shortRef = fullRef.length > 13 ? `${fullRef.slice(0, 10)}...` : fullRef;
  return { shortRef, fullRef };
}
