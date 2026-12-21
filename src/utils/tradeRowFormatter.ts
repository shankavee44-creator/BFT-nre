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
  const isWin = trade.status === 'won';
  const isTie = trade.status === 'tie';
  const isOpen = trade.status === 'active';
  const isCall = trade.direction === 'CALL';

  const investment = Number.isFinite(trade.investment) ? trade.investment : 0;
  const payoutPct = Number.isFinite(trade.payoutPercentage) && trade.payoutPercentage > 0 ? trade.payoutPercentage : 85;
  const payoutAmount = isWin
    ? trade.potentialPayout || investment * (1 + payoutPct / 100)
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
  const dateObj = new Date(rawTime);
  const isValidDate = !Number.isNaN(dateObj.getTime());
  const formattedDate = isValidDate
    ? dateObj.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }).toUpperCase()
    : '--';
  const formattedTime = isValidDate
    ? dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    : '--:--:--';

  return {
    isCall,
    directionLabel: isCall ? 'CALL' : 'PUT',
    stakeFormatted: formatTradeStake(investment),
    durationLabel: formatTradeDuration(trade.durationSeconds),
    outcomeLabel,
    outcomeTone,
    payoutFormatted,
    timestampLabel: `${formattedDate} ${formattedTime}`,
  };
}
