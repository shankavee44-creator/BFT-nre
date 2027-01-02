import { NowPaymentsCurrencyCode } from './nowpaymentsGateway';

export interface DepositNetworkOption {
  code: NowPaymentsCurrencyCode;
  title: string;
  chain: string;
  symbol: string;
  shortNetwork: string;
  pillLabel: string;
  addressLabel: string;
  warningText: string;
  minAmountUsd: number;
  maxAmountUsd: number;
}

export const DEPOSIT_NETWORK_OPTIONS: DepositNetworkOption[] = [
  {
    code: 'usdttrc20',
    title: 'USDT (TRC-20)',
    chain: 'TRON',
    symbol: 'USDT',
    shortNetwork: 'TRC-20',
    pillLabel: 'USDT · TRC-20',
    addressLabel: 'TRON address (TRC-20)',
    warningText: 'Send via TRC-20 (TRON) only to avoid loss.',
    minAmountUsd: 10,
    maxAmountUsd: 50000,
  },
  {
    code: 'usdtbsc',
    title: 'USDT (BEP-20)',
    chain: 'BNB Chain',
    symbol: 'USDT',
    shortNetwork: 'BEP-20',
    pillLabel: 'USDT · BEP-20',
    addressLabel: 'BNB Chain address (BEP-20)',
    warningText: 'Send via BEP-20 (BNB Chain) only to avoid loss.',
    minAmountUsd: 10,
    maxAmountUsd: 50000,
  },
  {
    code: 'usdtmatic',
    title: 'USDT (Polygon)',
    chain: 'Polygon',
    symbol: 'USDT',
    shortNetwork: 'Polygon',
    pillLabel: 'USDT · Polygon',
    addressLabel: 'Polygon address',
    warningText: 'Send via Polygon only to avoid loss.',
    minAmountUsd: 10,
    maxAmountUsd: 50000,
  },
  {
    code: 'usdterc20',
    title: 'USDT (ERC-20)',
    chain: 'Ethereum',
    symbol: 'USDT',
    shortNetwork: 'ERC-20',
    pillLabel: 'USDT · ERC-20',
    addressLabel: 'Ethereum address (ERC-20)',
    warningText: 'Send via ERC-20 (Ethereum) only to avoid loss.',
    minAmountUsd: 10,
    maxAmountUsd: 50000,
  },
  {
    code: 'btc',
    title: 'Bitcoin (BTC)',
    chain: 'Bitcoin',
    symbol: 'BTC',
    shortNetwork: 'Bitcoin',
    pillLabel: 'BTC · Bitcoin',
    addressLabel: 'Bitcoin address',
    warningText: 'Send via Bitcoin network only to avoid loss.',
    minAmountUsd: 10,
    maxAmountUsd: 50000,
  },
  {
    code: 'trx',
    title: 'TRON (TRX)',
    chain: 'TRON',
    symbol: 'TRX',
    shortNetwork: 'TRON',
    pillLabel: 'TRX · TRON',
    addressLabel: 'TRON address',
    warningText: 'Send via TRON network only to avoid loss.',
    minAmountUsd: 10,
    maxAmountUsd: 50000,
  },
];

export function getNetworkDisplayMeta(rawCode?: string | null): DepositNetworkOption {
  const normalized = String(rawCode || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

  const match = DEPOSIT_NETWORK_OPTIONS.find(
    (item) =>
      item.code === normalized ||
      (normalized.includes('trc') && item.code === 'usdttrc20') ||
      ((normalized.includes('bsc') || normalized.includes('bep')) && item.code === 'usdtbsc') ||
      ((normalized.includes('matic') || normalized.includes('polygon')) && item.code === 'usdtmatic') ||
      (normalized.includes('erc') && item.code === 'usdterc20') ||
      (normalized === 'btc' || normalized === 'bitcoin' ? item.code === 'btc' : false) ||
      (normalized === 'trx' || normalized === 'tron' ? item.code === 'trx' : false)
  );

  return match || DEPOSIT_NETWORK_OPTIONS[0];
}

export function formatCryptoSendAmount(
  amount: number | string | null | undefined,
  currencyCode?: string | null
): string {
  const meta = getNetworkDisplayMeta(currencyCode);
  const parsed = Number(amount);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return `0 ${meta.symbol}`;
  }
  const maxDecimals = meta.symbol === 'BTC' ? 8 : meta.symbol === 'TRX' ? 4 : 6;
  const formattedNumber = Number(parsed.toFixed(maxDecimals)).toString();
  return `${formattedNumber} ${meta.symbol}`;
}

export function maskWalletAddress(address?: string | null, head = 4, tail = 4): string {
  const clean = String(address || '').trim();
  if (!clean) return '';
  if (clean.length <= head + tail + 4) return clean;
  return `${clean.slice(0, head)}••••••••••••${clean.slice(-tail)}`;
}

export type DepositProgressStage = 'awaiting' | 'confirming' | 'credited' | 'failed';

export function getDepositProgressStage(status?: string | null): DepositProgressStage {
  const s = String(status || 'waiting').trim().toLowerCase();
  if (s === 'finished' || s === 'success' || s === 'credited' || s === 'completed') {
    return 'credited';
  }
  if (s === 'confirming' || s === 'confirmed' || s === 'sending') {
    return 'confirming';
  }
  if (s === 'failed' || s === 'expired' || s === 'refunded' || s === 'cancelled') {
    return 'failed';
  }
  return 'awaiting';
}

const EXCLUDED_NON_DEPOSIT_TYPES = new Set([
  'trade_pnl',
  'trade',
  'trades',
  'commission',
  'affiliate',
  'affiliate_commission',
  'referral_commission',
  'adjustment',
  'balance_adjustment',
  'withdrawal',
  'withdraw',
  'payout',
  'funded_purchase',
  'challenge_purchase',
  'purchase',
  'bonus',
]);

export function isStrictDepositRecord(row: any): boolean {
  if (!row || typeof row !== 'object') return false;

  const candidateTypes = [row.tx_type, row.entry_type, row.type, row.category]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  for (const t of candidateTypes) {
    if (EXCLUDED_NON_DEPOSIT_TYPES.has(t)) return false;
  }

  if (
    row.pair ||
    row.asset_pair ||
    row.direction === 'CALL' ||
    row.direction === 'PUT' ||
    row.entry_price !== undefined ||
    row.exit_price !== undefined
  ) {
    return false;
  }

  const notesLower = String(row.notes || row.note || row.package_name || '').toLowerCase();
  if (
    notesLower.startsWith('won ') ||
    notesLower.startsWith('lost ') ||
    notesLower.includes('tier 1 (10%)') ||
    notesLower.includes('tier 2 (5%)') ||
    notesLower.includes('tier 3 (8%)') ||
    notesLower.includes('affiliate commission') ||
    notesLower.includes('withdrawal request')
  ) {
    return false;
  }

  if (candidateTypes.some((t) => t === 'deposit' || t === 'crypto_deposit')) {
    return true;
  }

  const provider = String(row.provider || '').trim().toLowerCase();
  const txHash = String(row.tx_hash || '').toUpperCase();
  return (
    candidateTypes.length === 0 &&
    (provider === 'nowpayments' ||
      txHash.startsWith('NOWPAYMENTS:') ||
      Boolean(row.provider_payment_id) ||
      Boolean(row.pay_address))
  );
}

export function filterStrictDepositRecords<T = any>(rows: T[] | null | undefined): T[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => isStrictDepositRecord(row));
}

export function formatDepositAccountLabel(row: any): 'Live Account' | 'Funded Account' {
  const acctType = String(
    row?.account_type || row?.trading_account_type || row?.target_account || ''
  )
    .trim()
    .toLowerCase();
  const acctLabel = String(row?.account_label || '').trim().toLowerCase();
  const isFunded =
    acctType === 'live_funded' ||
    acctType === 'funded' ||
    acctType === 'challenge' ||
    acctLabel.includes('funded');
  return isFunded ? 'Funded Account' : 'Live Account';
}

export type NormalizedDepositHistoryStatus = 'Pending' | 'Success' | 'Failed';

export function normalizeDepositHistoryStatus(
  statusVal?: string | null,
  providerStatusVal?: string | null
): NormalizedDepositHistoryStatus {
  const s = String(statusVal || '').trim().toLowerCase();
  const ps = String(providerStatusVal || '').trim().toLowerCase();

  if (
    s === 'finished' ||
    s === 'completed' ||
    s === 'success' ||
    s === 'credited' ||
    s === 'paid' ||
    ps === 'finished'
  ) {
    return 'Success';
  }
  if (
    s === 'failed' ||
    s === 'expired' ||
    s === 'refunded' ||
    s === 'rejected' ||
    s === 'cancelled' ||
    ps === 'failed' ||
    ps === 'expired' ||
    ps === 'refunded'
  ) {
    return 'Failed';
  }
  return 'Pending';
}

export function formatDepositMethodDisplay(row: any): {
  methodTitle: string;
  currencyLine: string;
} {
  const provider = String(row?.provider || '').trim().toLowerCase();
  const txHash = String(row?.tx_hash || '').toUpperCase();
  const isNowPayments =
    provider === 'nowpayments' ||
    txHash.startsWith('NOWPAYMENTS:') ||
    Boolean(row?.provider_payment_id) ||
    Boolean(row?.order_id) ||
    Boolean(row?.pay_currency);

  const methodTitle = isNowPayments
    ? 'NOWPayments'
    : String(row?.payment_method || row?.network || 'Crypto Deposit').trim() || 'Crypto Deposit';

  const netMeta = getNetworkDisplayMeta(
    row?.pay_currency || row?.network || row?.network_or_method || row?.payment_method || 'usdttrc20'
  );
  const payAmountNum = Number(row?.pay_amount);
  const currencyLine =
    Number.isFinite(payAmountNum) && payAmountNum > 0
      ? `${formatCryptoSendAmount(payAmountNum, netMeta.code)} · ${netMeta.shortNetwork}`
      : netMeta.pillLabel;

  return { methodTitle, currencyLine };
}

export interface UnavailableCurrencyResolution {
  isCurrencyUnavailable: boolean;
  unavailableCodes: NowPaymentsCurrencyCode[];
  suggestedAlternatives: NowPaymentsCurrencyCode[];
  nextSelectedCurrency: NowPaymentsCurrencyCode | null;
  message: string;
}

const VALID_DEPOSIT_CODES = new Set<NowPaymentsCurrencyCode>(
  DEPOSIT_NETWORK_OPTIONS.map((opt) => opt.code)
);

function normalizeDepositCodeOrNull(raw?: string | null): NowPaymentsCurrencyCode | null {
  const compact = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_()\-/]+/g, '');
  if (!compact) return null;
  if (compact === 'usdtmatic' || compact === 'usdtpolygon' || compact === 'polygon' || compact === 'matic') {
    return 'usdtmatic';
  }
  if (compact === 'usdtbsc' || compact === 'usdtbep20' || compact === 'bep20') {
    return 'usdtbsc';
  }
  if (compact === 'usdttrc20' || compact === 'trc20') {
    return 'usdttrc20';
  }
  if (compact === 'usdterc20' || compact === 'erc20') {
    return 'usdterc20';
  }
  if (compact === 'btc' || compact === 'bitcoin') {
    return 'btc';
  }
  if (compact === 'trx' || compact === 'tron') {
    return 'trx';
  }
  return VALID_DEPOSIT_CODES.has(compact as NowPaymentsCurrencyCode)
    ? (compact as NowPaymentsCurrencyCode)
    : null;
}

/**
 * Selects the preferred network when it is active, or resets to the first
 * active network from `DEPOSIT_NETWORK_OPTIONS` (never returning an unavailable
 * network such as `usdttrc20` or `usdtbsc` when marked unavailable).
 */
export function selectFirstAvailableDepositNetwork(
  unavailableCodes: readonly NowPaymentsCurrencyCode[],
  preferredCode?: NowPaymentsCurrencyCode | null
): NowPaymentsCurrencyCode | null {
  const unavailableSet = new Set<NowPaymentsCurrencyCode>(unavailableCodes);
  if (preferredCode && VALID_DEPOSIT_CODES.has(preferredCode) && !unavailableSet.has(preferredCode)) {
    return preferredCode;
  }
  for (const opt of DEPOSIT_NETWORK_OPTIONS) {
    if (!unavailableSet.has(opt.code)) {
      return opt.code;
    }
  }
  return null;
}

/**
 * Returns true only when the active network code is valid and not marked unavailable.
 */
export function canSubmitDepositForNetwork(
  selectedCode: NowPaymentsCurrencyCode | null | undefined,
  unavailableCodes: readonly NowPaymentsCurrencyCode[]
): boolean {
  if (!selectedCode || !VALID_DEPOSIT_CODES.has(selectedCode)) return false;
  return !unavailableCodes.includes(selectedCode);
}

/**
 * Validates the target network before submitting `POST /api/deposits/nowpayments`
 * and guarantees both `currency` and `pay_currency` carry the identical active code.
 */
export function resolveDepositRequestCurrencies(
  selectedCode: NowPaymentsCurrencyCode | null | undefined,
  unavailableCodes: readonly NowPaymentsCurrencyCode[]
):
  | { ok: true; currency: NowPaymentsCurrencyCode; pay_currency: NowPaymentsCurrencyCode }
  | { ok: false; reason: string; nextSelectedCurrency: NowPaymentsCurrencyCode | null; suggestedAlternatives: NowPaymentsCurrencyCode[] } {
  const remainingAlts = DEPOSIT_NETWORK_OPTIONS.map((o) => o.code).filter(
    (c) => !unavailableCodes.includes(c)
  );
  if (!selectedCode || !VALID_DEPOSIT_CODES.has(selectedCode)) {
    return {
      ok: false,
      reason:
        remainingAlts.length > 0
          ? `Please choose an active network: ${remainingAlts.map((c) => getNetworkDisplayMeta(c).title).join(', ')}.`
          : 'No active deposit networks are currently available. Please try again later.',
      nextSelectedCurrency: remainingAlts[0] ?? null,
      suggestedAlternatives: remainingAlts,
    };
  }
  if (unavailableCodes.includes(selectedCode)) {
    return {
      ok: false,
      reason: formatCurrencyUnavailableMessage(selectedCode, remainingAlts),
      nextSelectedCurrency: remainingAlts[0] ?? null,
      suggestedAlternatives: remainingAlts,
    };
  }
  return {
    ok: true,
    currency: selectedCode,
    pay_currency: selectedCode,
  };
}

export function formatCurrencyUnavailableMessage(
  unavailableCode: string,
  alternativeCodes: NowPaymentsCurrencyCode[]
): string {
  const failedMeta = getNetworkDisplayMeta(unavailableCode);
  const altNames = alternativeCodes.map((code) => getNetworkDisplayMeta(code).title);
  if (altNames.length === 0) {
    return `${failedMeta.title} is currently unavailable for deposits. Please try again later.`;
  }
  return `${failedMeta.title} is currently unavailable. Please choose an active network: ${altNames.join(', ')}.`;
}

/**
 * Pure state transition helper for Deposit modal currency availability when
 * `POST /api/deposits/nowpayments` returns HTTP 422 / `CURRENCY_UNAVAILABLE`.
 */
export function resolveUnavailableCurrencyState(
  currentUnavailable: NowPaymentsCurrencyCode[],
  requestedCode: NowPaymentsCurrencyCode,
  response: {
    status?: number;
    code?: string;
    message?: string;
    error?: string;
    payCurrency?: string;
    currencySource?: string;
    supportedCurrencies?: string[];
    suggestedAlternatives?: string[];
  }
): UnavailableCurrencyResolution {
  const isCurrencyUnavailable =
    response?.code === 'CURRENCY_UNAVAILABLE' ||
    response?.code === 'NOWPAYMENTS_CURRENCY_UNAVAILABLE';

  if (!isCurrencyUnavailable) {
    return {
      isCurrencyUnavailable: false,
      unavailableCodes: currentUnavailable,
      suggestedAlternatives: [],
      nextSelectedCurrency: selectFirstAvailableDepositNetwork(currentUnavailable, requestedCode),
      message:
        response?.message ||
        response?.error ||
        'NOWPayments did not return a valid deposit address. Please try again.',
    };
  }

  const nextUnavailable = new Set<NowPaymentsCurrencyCode>(currentUnavailable);
  const failedNormalized = normalizeDepositCodeOrNull(response?.payCurrency) || requestedCode;
  nextUnavailable.add(failedNormalized);
  nextUnavailable.add(requestedCode);

  if (
    Array.isArray(response?.supportedCurrencies) &&
    response.supportedCurrencies.length > 0 &&
    response?.currencySource !== 'degraded_fallback'
  ) {
    const activeSet = new Set<NowPaymentsCurrencyCode>();
    for (const raw of response.supportedCurrencies) {
      const normalized = normalizeDepositCodeOrNull(raw);
      if (normalized) activeSet.add(normalized);
    }
    if (activeSet.size > 0) {
      for (const opt of DEPOSIT_NETWORK_OPTIONS) {
        if (!activeSet.has(opt.code)) {
          nextUnavailable.add(opt.code);
        }
      }
    }
  }

  const rawAlts =
    Array.isArray(response?.suggestedAlternatives) && response.suggestedAlternatives.length > 0
      ? response.suggestedAlternatives
      : DEPOSIT_NETWORK_OPTIONS.map((opt) => opt.code);
  const altSet = new Set<NowPaymentsCurrencyCode>();
  for (const raw of rawAlts) {
    const normalized = normalizeDepositCodeOrNull(raw);
    if (normalized && !nextUnavailable.has(normalized)) {
      altSet.add(normalized);
    }
  }

  const suggestedAlternatives = Array.from(altSet);
  const unavailableCodes = Array.from(nextUnavailable);
  const nextSelectedCurrency =
    suggestedAlternatives[0] ?? selectFirstAvailableDepositNetwork(unavailableCodes, null);
  const message =
    suggestedAlternatives.length > 0
      ? formatCurrencyUnavailableMessage(failedNormalized, suggestedAlternatives)
      : response?.message || response?.error || formatCurrencyUnavailableMessage(failedNormalized, []);

  return {
    isCurrencyUnavailable: true,
    unavailableCodes,
    suggestedAlternatives,
    nextSelectedCurrency,
    message,
  };
}

export interface DepositNetworkSwitchTransition {
  accepted: boolean;
  selectedCurrency: NowPaymentsCurrencyCode;
  submissionError: string | null;
  suggestedAlternatives: NowPaymentsCurrencyCode[];
}

/**
 * Pure state transition when the user selects another deposit network
 * (`USDT (Polygon)`, `USDT (ERC-20)`, `TRON (TRX)`, `Bitcoin (BTC)`, etc.).
 * Immediately clears any stale `CURRENCY_UNAVAILABLE` / 422 banner and suggestion chips.
 */
export function resolveNetworkSwitchState(
  nextCode: NowPaymentsCurrencyCode,
  currentSelected: NowPaymentsCurrencyCode,
  unavailableCodes: readonly NowPaymentsCurrencyCode[]
): DepositNetworkSwitchTransition {
  if (!canSubmitDepositForNetwork(nextCode, unavailableCodes)) {
    return {
      accepted: false,
      selectedCurrency: currentSelected,
      submissionError: null,
      suggestedAlternatives: [],
    };
  }
  return {
    accepted: true,
    selectedCurrency: nextCode,
    submissionError: null,
    suggestedAlternatives: [],
  };
}




