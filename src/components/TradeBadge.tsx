import React from 'react';
import { ArrowUp, ArrowDown, Clock } from 'lucide-react';
import type { ActiveTradeLiveStatus } from '../utils/tradeChartOverlay';

interface TradeBadgeProps {
  tradeId?: string;
  direction: 'CALL' | 'PUT';
  formattedStake: string;
  formattedTimer: string;
  progressRatio: number;
  formattedPnl: string;
  status: ActiveTradeLiveStatus;
  top: number;
  left: number;
  entryX?: number;
  entryY?: number;
  cardWidth?: number;
  zIndex?: number;
  stackIndex?: number;
  stackSize?: number;
  visible?: boolean;
  badgeRef?: (el: HTMLDivElement | null) => void;
}

export const TradeBadge: React.FC<TradeBadgeProps> = React.memo(({
  tradeId,
  direction,
  formattedStake,
  formattedTimer,
  progressRatio,
  formattedPnl,
  status,
  top,
  left,
  entryX,
  entryY,
  cardWidth = 196,
  zIndex = 30,
  stackIndex = 0,
  stackSize = 1,
  visible = true,
  badgeRef,
}) => {
  const isCall = direction === 'CALL';
  const isWinning = status === 'winning';
  const isTie = status === 'tie';
  const clampedScale = Math.max(0, Math.min(1, Number.isFinite(progressRatio) ? progressRatio : 0));
  const isStacked = stackSize > 1;

  const isCompact = cardWidth < 176;

  return (
    <div
      ref={badgeRef}
      data-testid="trade-badge"
      data-trade-id={tradeId}
      data-trade-direction={direction}
      data-trade-status={status}
      data-entry-x={entryX !== undefined ? entryX.toFixed(2) : undefined}
      data-entry-y={(entryY ?? top).toFixed(2)}
      data-card-left={left.toFixed(2)}
      data-card-top={top.toFixed(2)}
      data-stack-index={stackIndex}
      data-stack-size={stackSize}
      className={`absolute top-0 left-0 pointer-events-none select-none rounded-[10px] bg-[#0D1117]/95 border flex flex-col backdrop-blur-sm transition-opacity duration-150 will-change-transform ${
        isCompact ? 'px-2 py-[6px] gap-[5px]' : 'px-2.5 py-[7px] gap-[6px]'
      } ${
        isStacked
          ? 'border-white/[0.13] shadow-[0_8px_22px_rgba(0,0,0,0.68)]'
          : 'border-white/[0.11] shadow-[0_10px_28px_rgba(0,0,0,0.62)]'
      }`}
      style={{
        opacity: visible ? 1 : 0,
        zIndex,
        width: `${cardWidth}px`,
        transform: `translate3d(${left.toFixed(2)}px, ${top.toFixed(2)}px, 0) translateY(-50%)`,
      }}
    >
      {/* Top Row: Direction + Stake · Timer + Countdown · Crisp Payout Pill */}
      <div className={`flex items-center justify-between whitespace-nowrap ${isCompact ? 'gap-1' : 'gap-2'}`}>
        <div className={`flex items-center min-w-0 ${isCompact ? 'gap-1' : 'gap-1.5'}`}>
          <span
            className={`inline-flex items-center justify-center rounded-[5px] shrink-0 ${
              isCompact ? 'w-[16px] h-[16px]' : 'w-[18px] h-[18px]'
            } ${
              isCall
                ? 'bg-[#22C55E]/[0.14] text-[#22C55E]'
                : 'bg-[#EF4444]/[0.14] text-[#F87171]'
            }`}
          >
            {isCall ? (
              <ArrowUp className="w-3 h-3 stroke-[2.75]" />
            ) : (
              <ArrowDown className="w-3 h-3 stroke-[2.75]" />
            )}
          </span>
          <span
            className={`font-mono font-semibold text-[#F5F7FA] tabular-nums tracking-tight leading-none truncate ${
              isCompact ? 'text-[11px]' : 'text-[12px]'
            }`}
          >
            {formattedStake}
          </span>
        </div>

        <div className="flex items-center gap-1 text-[#8E96A4] shrink-0">
          <Clock className="w-[10.5px] h-[10.5px] stroke-[2] text-[#7D8590] shrink-0" />
          <span
            data-testid="trade-badge-timer"
            className={`font-mono font-medium text-[#A3ABB8] tabular-nums tracking-tight leading-none ${
              isCompact ? 'text-[10px]' : 'text-[11px]'
            }`}
          >
            {formattedTimer}
          </span>
        </div>

        <span
          data-testid="trade-badge-pnl"
          className={`inline-flex items-center justify-center rounded-[6px] font-mono font-semibold tabular-nums leading-none border shrink-0 transition-colors duration-150 ${
            isCompact ? 'px-1 py-[2.5px] text-[10px]' : 'px-1.5 py-[3px] text-[11px]'
          } ${
            isWinning
              ? 'bg-[#22C55E]/[0.13] border-[#22C55E]/30 text-[#22C55E]'
              : isTie
              ? 'bg-white/[0.06] border-white/[0.12] text-[#D1D5DB]'
              : 'bg-[#EF4444]/[0.13] border-[#EF4444]/30 text-[#F87171]'
          }`}
        >
          {formattedPnl}
        </span>
      </div>

      {/* Bottom Row: Slim, smooth GPU-composited progress bar for remaining trade time */}
      <div className="w-full h-[2.5px] rounded-full bg-white/[0.08] overflow-hidden">
        <div
          data-testid="trade-badge-progress"
          className={`w-full h-full rounded-full origin-left transition-transform duration-250 ease-linear will-change-transform ${
            isWinning
              ? 'bg-[#22C55E]'
              : isTie
              ? 'bg-[#9CA3AF]'
              : 'bg-[#EF4444]'
          }`}
          style={{
            transform: `scaleX(${clampedScale})`,
          }}
        />
      </div>
    </div>
  );
});
