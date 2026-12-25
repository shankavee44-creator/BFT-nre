import React, { useState, useRef, useEffect } from 'react';
import { ShieldAlert, AlertOctagon, Clock, X } from 'lucide-react';
import { TradingAccount } from '../types';
import {
  isAccountHardBreached,
  isAccountSoftBreached,
  isDemoAccount,
  isPersonalLiveAccount,
} from '../utils/propRules';
import {
  findWalletForAccount,
  resolveFundedWalletBreachState,
  type PurchasedFundedWallet,
} from '../utils/fundedWalletAnalytics';

/**
 * UI-only helper to determine whether an account should be hidden from active
 * account selectors/switchers without mutating underlying account records or rules.
 */
export function isBreachedOrTerminatedAccount(
  account?: TradingAccount | null,
  wallets?: PurchasedFundedWallet[]
): boolean {
  if (!account) return false;

  const status = String(account.status || '').trim().toLowerCase();
  if (isPersonalLiveAccount(account) || isDemoAccount(account)) {
    return status === 'disabled' || status === 'terminated';
  }

  if (
    (account as any).is_active === false ||
    (account as any).isActive === false
  ) {
    return true;
  }

  const rawBreachedAt = (account as any).breached_at ?? (account as any).breachedAt;
  if (
    rawBreachedAt !== undefined &&
    rawBreachedAt !== null &&
    String(rawBreachedAt).trim() !== '' &&
    Number(rawBreachedAt) !== 0
  ) {
    return true;
  }

  if (
    status.includes('breach') ||
    status === 'terminated' ||
    status === 'failed' ||
    status === 'disabled' ||
    status === 'suspended' ||
    status === 'closed'
  ) {
    return true;
  }

  if (isAccountHardBreached(account) || isAccountSoftBreached(account)) {
    return true;
  }

  if (wallets && wallets.length > 0) {
    const matchedWallet = findWalletForAccount(wallets, account);
    if (matchedWallet) {
      const walletState = resolveFundedWalletBreachState(matchedWallet, account, Date.now());
      if (walletState.isHardBreach || walletState.isSoftBreach) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Extracts a concise, accurate breach reason from existing account state.
 */
export function resolveBreachReasonText(
  account?: TradingAccount | null,
  isSoft?: boolean
): string {
  if (!account) {
    return isSoft
      ? 'Daily loss limit reached. Trading paused until reset.'
      : 'Maximum overall loss limit exceeded or rule violation.';
  }

  const logs = Array.isArray(account.violationLogs) ? account.violationLogs : [];
  const latestLog = logs.length > 0 ? logs[logs.length - 1] : null;

  if (typeof account.breachReason === 'string' && account.breachReason.trim().length > 0) {
    return account.breachReason.trim();
  }
  if (latestLog?.message && String(latestLog.message).trim().length > 0) {
    return String(latestLog.message).trim();
  }
  if (latestLog?.ruleName && String(latestLog.ruleName).trim().length > 0) {
    return String(latestLog.ruleName).trim();
  }

  if (isSoft) {
    const pct = Number(account.dailyLossLimitPercent || 0);
    return pct > 0
      ? `Daily loss limit (${pct}%) exceeded. Paused until daily reset.`
      : 'Daily loss limit exceeded. Paused until daily reset.';
  }

  const maxPct = Number(account.maxOverallLossPercent || 12);
  return `Max overall loss limit (${maxPct}%) exceeded or rule violation.`;
}

export function resolveBreachAccountLabel(account?: TradingAccount | null): string {
  if (!account) return 'Account';
  const size = Math.max(0, Number(account.size || account.initialBalance || 0));
  if (size > 0) {
    return `$${size.toLocaleString('en-US')} Live Funded`;
  }
  return account.id || 'Funded Account';
}

interface BreachStatusBadgeProps {
  label?: string;
  accountLabel?: string;
  reason: string;
  isSoft?: boolean;
  countdownText?: string;
  align?: 'left' | 'right';
  onDismiss?: () => void;
  defaultOpen?: boolean;
  compactIconOnly?: boolean;
  className?: string;
}

export const BreachStatusBadge: React.FC<BreachStatusBadgeProps> = ({
  label,
  accountLabel,
  reason,
  isSoft = false,
  countdownText,
  align = 'left',
  onDismiss,
  defaultOpen = false,
  compactIconOnly = false,
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [isPinned, setIsPinned] = useState(defaultOpen);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setIsOpen(defaultOpen);
    setIsPinned(defaultOpen);
  }, [defaultOpen, reason, accountLabel]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsPinned(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setIsPinned(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  const badgeText = label || (isSoft ? 'Paused' : 'Breached');
  const Icon = isSoft ? Clock : AlertOctagon;

  return (
    <div
      ref={containerRef}
      data-testid="breach-status-indicator"
      className={`relative inline-flex items-center ${className}`}
      onMouseEnter={() => {
        if (!isPinned) setIsOpen(true);
      }}
      onMouseLeave={() => {
        if (!isPinned) setIsOpen(false);
      }}
    >
      <button
        type="button"
        data-testid="breach-status-trigger"
        aria-expanded={isOpen}
        aria-label={`${badgeText}: ${reason}`}
        onClick={(e) => {
          e.stopPropagation();
          const next = !isPinned;
          setIsPinned(next);
          setIsOpen(next);
        }}
        className={`inline-flex items-center gap-1.5 rounded-full bg-[#101317] hover:bg-[#171B23] border transition-colors cursor-pointer select-none ${
          compactIconOnly ? 'p-1.5' : 'px-2.5 py-1'
        } ${
          isSoft
            ? 'border-amber-500/35 text-amber-400'
            : 'border-[#F43F5E]/40 text-[#F43F5E]'
        }`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" />
        {!compactIconOnly && (
          <span className="text-[11px] font-semibold tracking-tight leading-none whitespace-nowrap">
            {badgeText}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="status"
          data-testid="breach-status-popover"
          className={`absolute top-full mt-2 z-50 w-[268px] max-w-[calc(100vw-2rem)] rounded-xl bg-[#101317] border border-white/[0.1] shadow-[0_16px_40px_rgba(0,0,0,0.75)] p-3.5 text-left font-sans ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border ${
                  isSoft
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                    : 'bg-[#F43F5E]/10 border-[#F43F5E]/30 text-[#F43F5E]'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F5F7FA] leading-tight">
                  {isSoft ? 'Account Paused' : 'Account Breached'}
                </div>
                {accountLabel && (
                  <div className="text-[10px] text-[#9BA3AF] truncate">{accountLabel}</div>
                )}
              </div>
            </div>

            {onDismiss && (
              <button
                type="button"
                aria-label="Dismiss breach notice"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsOpen(false);
                  setIsPinned(false);
                  onDismiss();
                }}
                className="p-1 rounded-md text-[#9BA3AF] hover:text-[#F5F7FA] hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-[#D1D5DB]">{reason}</p>

          {countdownText && isSoft && (
            <div className="mt-2 pt-2 border-t border-white/[0.07] flex items-center justify-between text-[11px]">
              <span className="text-[#9BA3AF]">Auto-reset in</span>
              <span className="font-mono tabular-nums font-medium text-amber-400">
                {countdownText}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
