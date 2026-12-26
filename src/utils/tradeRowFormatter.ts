import { BinaryTrade } from '../types';

export type TradeOutcomeTone = 'win' | 'loss' | 'tie' | 'open';

export interface FormattedTradeRow {
  isCall: boolean;
  directionLabel: 'CALL' | 'PUT';
  stakeFormatted: string;
  durationLabel: string;
  outcomeLabel: 'WIN' | 'LOSS' | 'TIE' | 'OPEN';
  outcomeTone: TradeOutcomeTone;
  payoutFormatted: string;
  timestampLabel: string;
}

const MONTHS_UPPER = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTHS_TITLE = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

import { getDatePartsInTimezone } from './timezonePreference';
import { normalizeTradeDirection, normalizeTradeStatus } from './tradeSettlementMath';

/**
 * Deterministic 24-hour `HH:MM` formatter (never displays ticking seconds).
 * Defaults to UTC when no IANA timezone is supplied; converts accurately when `timeZone` is passed.
 */
export function formatTimeHHMM(
  rawValue: number | string | Date | null | undefined,
  timeZone?: string
): string {
  if (rawValue === null || rawValue === undefined || rawValue === '') return '--:--';
  const d = rawValue instanceof Date ? rawValue : new Date(rawValue);
  if (Number.isNaN(d.getTime())) return '--:--';
  if (timeZone) {
    try {
      return getDatePartsInTimezone(d, timeZone).timeHHMM;
    } catch {
      // Fallback to UTC below
    }
  }
  const hours = String(d.getUTCHours()).padStart(2, '0');
  const minutes = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function formatShortDateHHMM(
  rawValue: number | string | Date | null | undefined,
  timeZone?: string
): string {
  if (rawValue === null || rawValue === undefined || rawValue === '') return '-- --:--';
  const d = rawValue instanceof Date ? rawValue : new Date(rawValue);
  if (Number.isNaN(d.getTime())) return '-- --:--';
  if (timeZone) {
    try {
      const parts = getDatePartsInTimezone(d, timeZone);
      const day = String(parts.day).padStart(2, '0');
      const month = MONTHS_UPPER[parts.month - 1] || 'JAN';
      return `${day} ${month} ${parts.timeHHMM}`;
    } catch {
      // Fallback to UTC below
    }
  }
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = MONTHS_UPPER[d.getUTCMonth()] || 'JAN';
  return `${day} ${month} ${formatTimeHHMM(d)}`;
}

export function formatFullDateHHMM(
  rawValue: number | string | Date | null | undefined,
  timeZone?: string
): string {
  if (rawValue === null || rawValue === undefined || rawValue === '') return 'Just now';
  const d = rawValue instanceof Date ? rawValue : new Date(rawValue);
  if (Number.isNaN(d.getTime())) return String(rawValue);
  if (timeZone) {
    try {
      const parts = getDatePartsInTimezone(d, timeZone);
      const month = MONTHS_TITLE[parts.month - 1] || 'Jan';
      return `${month} ${parts.day}, ${parts.year} ${parts.timeHHMM}`;
    } catch {
      // Fallback to UTC below
    }
  }
  const month = MONTHS_TITLE[d.getUTCMonth()] || 'Jan';
  const day = d.getUTCDate();
  const year = d.getUTCFullYear();
  return `${month} ${day}, ${year} ${formatTimeHHMM(d)}`;
}

export function formatTradeDuration(durationSeconds?: number): string {
  if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    return `${Math.round(durationSeconds)}s`;
  }
  return '00:00:05';
}

export function formatTradeStake(investment: number): string {
  const safeVal = Number.isFinite(investment) ? investment : 0;
  return Number.isInteger(safeVal) ? `$${safeVal.toLocaleString('en-US')}` : `$${safeVal.toFixed(2)}`;
}

export function formatTradeRowDisplay(trade: BinaryTrade): FormattedTradeRow {
  const normalizedStatus = normalizeTradeStatus(trade.status);
  const isWin = normalizedStatus === 'won';
  const isTie = normalizedStatus === 'draw' || normalizedStatus === 'cancelled';
  const isOpen = normalizedStatus === 'open' || normalizedStatus === 'pending';
  const isCall = normalizeTradeDirection(trade.direction) === 'CALL';

  const investment = Number.isFinite(trade.investment) ? trade.investment : 0;
  const payoutPct = Number.isFinite(trade.payoutPercentage) && trade.payoutPercentage > 0 ? trade.payoutPercentage : 85;
  const rawCredited = Number(trade.creditedAmount ?? (trade as any).payoutAmount);
  const rawPotential = Number(trade.potentialPayout);
  const payoutAmount = isWin
    ? Number.isFinite(rawCredited) && rawCredited >= investment
      ? rawCredited
      : Number.isFinite(rawPotential) && rawPotential >= investment
        ? rawPotential
        : investment * (1 + payoutPct / 100)
    : isTie
      ? investment
      : 0;

  const outcomeTone: TradeOutcomeTone = isOpen ? 'open' : isWin ? 'win' : isTie ? 'tie' : 'loss';
  const outcomeLabel: FormattedTradeRow['outcomeLabel'] = isOpen
    ? 'OPEN'
    : isWin
      ? 'WIN'
      : isTie
        ? 'TIE'
        : 'LOSS';

  const payoutFormatted = isOpen
    ? 'Running'
    : isWin
      ? `+$${payoutAmount.toFixed(2)}`
      : isTie
        ? `$${payoutAmount.toFixed(2)}`
        : '$0.00';

  const rawTime = trade.endTime || trade.startTime;

  return {
    isCall,
    directionLabel: isCall ? 'CALL' : 'PUT',
    stakeFormatted: formatTradeStake(investment),
    durationLabel: formatTradeDuration(trade.durationSeconds),
    outcomeLabel,
    outcomeTone,
    payoutFormatted,
    timestampLabel: formatShortDateHHMM(rawTime),
  };
}
