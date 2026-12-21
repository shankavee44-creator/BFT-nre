/**
 * Pure formatting and divider layout helpers for the Asset Favorite / Tab Bar.
 */

export function formatAssetTabDisplayLabel(symbol: string): string {
  const trimmed = (symbol || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\s*\(OTC\)\s*$/i, '').trim();
}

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

export function shouldShowLeadingAddDivider(
  activeIndex: number,
  totalTabs: number
): boolean {
  if (totalTabs <= 0) return false;
  return activeIndex !== 0;
}

export function resolveSyntheticBadgeCode(symbol: string): string | null {
  const clean = formatAssetTabDisplayLabel(symbol).toUpperCase();
  const rMatch = clean.match(/^(R_\d)/);
  if (rMatch) return rMatch[1];
  if (clean.startsWith('1HZ')) return '1HZ';
  if (clean.startsWith('JD')) return clean.slice(0, 4);
  if (clean.startsWith('BOOM') || clean.startsWith('CRASH')) return clean.slice(0, 3);
  return null;
}
