import { AssetInfo } from '../types';
import { normalizeAssetSymbol } from './storage';

export interface BFTSignalItem {
  id: string;
  symbol: string;
  direction: 'CALL' | 'PUT';
  timeframe: string;
  durationSeconds: number;
  confidence: number;
  strength: 'Strong' | 'Ultra' | 'High';
  volatilityIndex: string;
  indicator: string;
  aiRationale: string;
  createdAgo: string;
}

export type SignalFilter = 'ALL' | 'CALL' | 'PUT';

export function filterBftSignals(
  signals: BFTSignalItem[],
  filter: SignalFilter
): BFTSignalItem[] {
  if (filter === 'ALL') return signals;
  return signals.filter((s) => s.direction === filter);
}

export function formatSignalIndicatorLine(indicator: string): string {
  return String(indicator || '')
    .replace(/\s*\+\s*/g, ' • ')
    .trim();
}

export function pulseSignalConfidence(
  signals: BFTSignalItem[],
  jitterFn: () => number = Math.random
): BFTSignalItem[] {
  return signals.map((s) => ({
    ...s,
    confidence: Math.min(
      96,
      Math.max(86, Number((s.confidence + (jitterFn() - 0.48) * 1.5).toFixed(1)))
    ),
  }));
}

export function resolveSignalAsset(
  symbol: string,
  assets: AssetInfo[]
): AssetInfo {
  const canonical = normalizeAssetSymbol(symbol);
  return (
    assets.find(
      (a) => a.symbol === symbol || normalizeAssetSymbol(a.symbol) === canonical
    ) || assets[0]
  );
}
