import React, { useState, useEffect } from 'react';
import { AlertOctagon, Clock, X } from 'lucide-react';
import { TradingAccount } from '../types';
import { resetSoftBreachedAccount, isAccountSoftBreached } from '../utils/propRules';
import {
  resolveBreachAccountLabel,
  resolveBreachReasonText,
} from './BreachStatusBadge';

interface AccountBreachModalProps {
  isOpen: boolean;
  onClose: () => void;
  account: TradingAccount;
  accounts?: TradingAccount[];
  onSelectAccount?: (id: string) => void;
  onOpenChallengeModal?: () => void;
  onResetSoftBreach?: (account: TradingAccount) => void;
}

/**
 * Compact, non-blocking matte dark breach indicator replacing the legacy full-screen modal.
 * Preserves the exact component signature so existing callers and breach rules remain untouched.
 */
export const AccountBreachModal: React.FC<AccountBreachModalProps> = ({
  isOpen,
  onClose,
  account,
  onResetSoftBreach,
}) => {
  const isSoft = isAccountSoftBreached(account);
  const [expanded, setExpanded] = useState(true);

  const [secondsRemaining, setSecondsRemaining] = useState<number>(() => {
    const target = account?.softBreachResetTime || Date.now() + 5 * 3600 * 1000;
    return Math.max(0, Math.floor((target - Date.now()) / 1000));
  });

  useEffect(() => {
    if (!isOpen) return;
    setExpanded(true);
  }, [isOpen, account?.id]);

  useEffect(() => {
    if (!isOpen || !isSoft || !account) return;
    const interval = setInterval(() => {
      const target = account.softBreachResetTime || Date.now() + 5 * 3600 * 1000;
      const left = Math.max(0, Math.floor((target - Date.now()) / 1000));
      setSecondsRemaining(left);

      if (left === 0 && onResetSoftBreach) {
        onResetSoftBreach(resetSoftBreachedAccount(account));
        onClose();
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isOpen, isSoft, account, onResetSoftBreach, onClose]);

  if (!isOpen || !account) return null;

  const formatCountdown = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return `${h < 10 ? '0' : ''}${h}h ${m < 10 ? '0' : ''}${m}m ${s < 10 ? '0' : ''}${s}s`;
  };

  const breachReason = resolveBreachReasonText(account, isSoft);
  const accountLabel = resolveBreachAccountLabel(account);
  const Icon = isSoft ? Clock : AlertOctagon;

  return (
    <div
      data-testid="compact-breach-toast"
      className="fixed top-[68px] right-3 sm:right-5 z-50 flex flex-col items-end gap-2 font-sans pointer-events-none"
    >
      <div
        className="pointer-events-auto flex items-center gap-1.5"
        onMouseEnter={() => setExpanded(true)}
      >
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#101317] hover:bg-[#171B23] border shadow-[0_10px_28px_rgba(0,0,0,0.65)] transition-colors cursor-pointer ${
            isSoft
              ? 'border-amber-500/40 text-amber-400'
              : 'border-[#F43F5E]/45 text-[#F43F5E]'
          }`}
        >
          <Icon className="w-3.5 h-3.5 shrink-0" />
          <span className="text-[11px] font-semibold leading-none whitespace-nowrap">
            {isSoft ? 'Account Paused' : 'Breached'}
          </span>
        </button>
      </div>

      {expanded && (
        <div
          role="status"
          className="pointer-events-auto w-[280px] max-w-[calc(100vw-1.5rem)] rounded-xl bg-[#101317] border border-white/[0.1] shadow-[0_18px_44px_rgba(0,0,0,0.8)] p-3.5"
        >
          <div className="flex items-start justify-between gap-2 mb-1.5">
            <div className="min-w-0">
              <div
                className={`text-xs font-semibold leading-tight ${
                  isSoft ? 'text-amber-400' : 'text-[#F43F5E]'
                }`}
              >
                {isSoft ? 'Daily Drawdown Pause' : 'Account Breached'}
              </div>
              <div className="text-[10px] text-[#9BA3AF] mt-0.5 truncate">{accountLabel}</div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close breach notice"
              className="p-1 rounded-md text-[#9BA3AF] hover:text-[#F5F7FA] hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-[11px] leading-relaxed text-[#D1D5DB]">{breachReason}</p>

          {isSoft && (
            <div className="mt-2 pt-2 border-t border-white/[0.07] flex items-center justify-between text-[11px]">
              <span className="text-[#9BA3AF]">Reset in</span>
              <span className="font-mono tabular-nums text-amber-400 font-medium">
                {formatCountdown(secondsRemaining)}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
