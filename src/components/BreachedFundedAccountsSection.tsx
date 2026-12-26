import React from 'react';
import { ShieldAlert, Clock, BookOpen, Lock } from 'lucide-react';
import type { BreachedAccountDisplayItem } from '../utils/breachedAccountDisplay';
import { formatDashboardUsd } from '../utils/dashboardMetrics';

interface BreachedFundedAccountsSectionProps {
  accounts: BreachedAccountDisplayItem[];
  onOpenRules?: () => void;
}

export const BreachedFundedAccountsSection: React.FC<BreachedFundedAccountsSectionProps> = ({
  accounts,
  onOpenRules,
}) => {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Breached Funded Accounts"
      data-testid="breached-funded-accounts-section"
      className="relative z-10 rounded-2xl border border-white/[0.08] bg-[#0b0e14] p-4 sm:p-5 space-y-3.5"
    >
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#F43F5E] shrink-0" />
            <h2 className="text-sm sm:text-[15px] font-semibold text-[#F5F7FA] truncate">
              Breached Funded Accounts
            </h2>
            <span
              data-testid="breached-funded-accounts-count"
              className="inline-flex items-center justify-center h-5 min-w-[20px] px-1.5 rounded-md bg-[#F43F5E]/15 border border-[#F43F5E]/30 text-[11px] font-mono tabular-nums font-semibold text-[#FDA4AF]"
            >
              {accounts.length}
            </span>
          </div>
          <p className="text-[11px] sm:text-xs text-[#8B94A3] mt-1">
            Closed funded accounts and the exact rule violation that triggered each breach.
          </p>
        </div>

        {onOpenRules && (
          <button
            type="button"
            data-testid="breached-section-view-rules-btn"
            onClick={onOpenRules}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#090b0f] hover:bg-[#131822] border border-white/[0.1] hover:border-white/[0.18] text-xs font-medium text-[#E5E7EB] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#9BA3AF]" />
            <span>View Rules</span>
          </button>
        )}
      </div>

      {/* Breached Account Cards (Strictly Read-Only — Zero Terminal/Trade Actions) */}
      <div
        className={`grid grid-cols-1 gap-3 ${
          accounts.length > 1 ? 'lg:grid-cols-2 sm:gap-3.5' : ''
        }`}
      >
        {accounts.map((item) => {
          const isSoft = item.isSoftBreach;
          const showRawTrigger =
            Boolean(item.rawReason) &&
            item.rawReason!.trim().toLowerCase() !==
              item.violationExplanation.trim().toLowerCase() &&
            item.rawReason!.trim().toLowerCase() !==
              `${item.violationExplanation.trim().toLowerCase()}.`;

          return (
            <article
              key={item.id}
              data-testid={`breached-account-card-${item.id}`}
              className={`rounded-xl border border-white/[0.08] border-l-2 bg-[#090b0f]/90 p-3.5 sm:p-4 flex flex-col justify-between gap-3 min-w-0 ${
                isSoft ? 'border-l-amber-400/80' : 'border-l-[#F43F5E]/85'
              }`}
            >
              {/* Card Header: Account Size/Label + Timestamp + Status Badge */}
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <h3 className="text-sm sm:text-[15px] font-semibold text-[#F5F7FA] truncate">
                      {item.accountLabel}
                    </h3>
                    <span className="text-[11px] font-mono text-[#6E7681] truncate">
                      {item.referenceCode}
                    </span>
                  </div>
                  <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-[#8B94A3]">
                    <Clock className="w-3 h-3 text-[#6E7681] shrink-0" />
                    <span className="font-mono tabular-nums">{item.breachedAtFormatted}</span>
                  </div>
                </div>

                <span
                  data-testid={`breached-account-status-${item.id}`}
                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold tracking-wide uppercase whitespace-nowrap shrink-0 border ${
                    isSoft
                      ? 'bg-amber-500/10 border-amber-500/35 text-amber-300'
                      : 'bg-[#F43F5E]/12 border-[#F43F5E]/35 text-[#FDA4AF]'
                  }`}
                >
                  {item.statusBadge}
                </span>
              </div>

              {/* Human-Readable Violation Reason Box */}
              <div
                data-testid={`breached-account-reason-${item.id}`}
                className={`rounded-lg border px-3 py-2.5 space-y-1 ${
                  isSoft
                    ? 'bg-amber-500/[0.04] border-amber-500/20'
                    : 'bg-[#F43F5E]/[0.05] border-[#F43F5E]/20'
                }`}
              >
                <div
                  className={`text-xs font-semibold leading-snug ${
                    isSoft ? 'text-amber-300' : 'text-[#FDA4AF]'
                  }`}
                >
                  {item.violationTitle}
                </div>
                <p className="text-xs text-[#D1D5DB] leading-relaxed">
                  {item.violationExplanation}
                </p>
                {showRawTrigger && (
                  <p className="pt-1 text-[11px] font-mono text-[#8B94A3] break-words">
                    Trigger: {item.rawReason}
                  </p>
                )}
              </div>

              {/* Read-Only Account Snapshot + Rules Action */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#8B94A3]">
                  <span>
                    Starting:{' '}
                    <span className="font-mono tabular-nums font-medium text-[#CBD5E1]">
                      {formatDashboardUsd(item.startingCapital)}
                    </span>
                  </span>
                  <span className="text-white/15">·</span>
                  <span>
                    Final:{' '}
                    <span className="font-mono tabular-nums font-medium text-[#CBD5E1]">
                      {formatDashboardUsd(item.finalBalance)}
                    </span>
                  </span>
                </div>

                <div className="flex items-center gap-2 ml-auto">
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#6E7681] whitespace-nowrap">
                    <Lock className="w-3 h-3" />
                    <span>Read-only</span>
                  </span>
                  {onOpenRules && (
                    <button
                      type="button"
                      data-testid={`breached-account-view-rules-${item.id}`}
                      onClick={onOpenRules}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7dd3fc] hover:text-[#bae6fd] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>View Rules</span>
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
