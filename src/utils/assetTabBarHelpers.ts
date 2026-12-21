/**
 * Pure formatting and divider layout helpers for the Asset Favorite / Tab Bar.
 */

/**
 * Formats an asset symbol into a clean, compact display label for the tab strip
 * by removing redundant "(OTC)" suffixes while keeping synthetic and pair tickers exact.
 */
export function formatAssetTabDisplayLabel(symbol: string): string {
  const trimmed = (symbol || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\s*\(OTC\)\s*$/i, '').trim();
}

/**
 * Determines whether to render the subtle vertical hairline divider
 * between tab `index` and tab `index + 1`.
 *
 * Dividers are hidden immediately adjacent to the active elevated tab so the
 * active tab's surface border and emerald bottom accent stand out cleanly.
 */
export function shouldShowTabDivider(
  index: number,
  activeIndex: number,
  totalTabs: number
): boolean {
  if (totalTabs <= 1) return false;
  if (index < 0 || index >= totalTabs - 1) return false;
  if (index === activeIndex || index + 1 === activeIndex) return false;
  return true;
}

/**
 * Determines whether to render the vertical hairline divider between the
 * "+ Asset" trigger on the left and the first asset tab.
 */
export function shouldShowLeadingAddDivider(
  activeIndex: number,
  totalTabs: number
): boolean {
  if (totalTabs <= 0) return false;
  return activeIndex !== 0;
}

/**
 * Resolves a concise synthetic/volatility badge label matching the compact
 * cyan badge aesthetic (e.g. R_100 -> R_1, R_25 -> R_2, R_10 -> R_1, R_50 -> R_5).
 */
export function resolveSyntheticBadgeCode(symbol: string): string | null {
  const clean = formatAssetTabDisplayLabel(symbol).toUpperCase();
  const rMatch = clean.match(/^(R_\d)/);
  if (rMatch) return rMatch[1];
  if (clean.startsWith('1HZ')) return '1HZ';
  if (clean.startsWith('JD')) return clean.slice(0, 4);
  if (clean.startsWith('BOOM') || clean.startsWith('CRASH')) return clean.slice(0, 3);
  return null;
}
