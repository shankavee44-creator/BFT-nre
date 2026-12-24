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
