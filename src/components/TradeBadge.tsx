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
  status,
  top,
  left,
  entryX,
  entryY,
  cardWidth = 138,
  zIndex = 30,
  stackIndex = 0,
  stackSize = 1,
  visible = true,
  badgeRef,
}) => {
  const isCall = direction === 'CALL';
  const isCompact = cardWidth < 130;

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
      className={`absolute top-0 left-0 pointer-events-none select-none rounded-[7px] flex items-center justify-between whitespace-nowrap transition-opacity duration-150 will-change-transform ${
        isCall ? 'bft-trade-capsule-call' : 'bft-trade-capsule-put'
      } ${
        isCompact ? 'h-[24px] px-[6px] gap-[5px]' : 'h-[28px] px-[8px] gap-[7px]'
      }`}
      style={{
        opacity: visible ? 1 : 0,
        zIndex,
        width: `${cardWidth}px`,
        transform: `translate3d(${left.toFixed(2)}px, ${top.toFixed(2)}px, 0) translateY(-50%)`,
      }}
    >
      {/* Left: Solid circular direction icon + bold white stake */}
      <div className={`flex items-center min-w-0 ${isCompact ? 'gap-[4.5px]' : 'gap-[6px]'}`}>
        <span
          className={`inline-flex items-center justify-center rounded-full shrink-0 text-white ${
            isCompact ? 'w-[16px] h-[16px]' : 'w-[18px] h-[18px]'
          } ${isCall ? 'bg-[#10b981]' : 'bg-[#ef4444]'}`}
        >
          {isCall ? (
            <ArrowUp className={isCompact ? 'w-[10px] h-[10px] stroke-[2.75]' : 'w-[11px] h-[11px] stroke-[2.75]'} />
          ) : (
            <ArrowDown className={isCompact ? 'w-[10px] h-[10px] stroke-[2.75]' : 'w-[11px] h-[11px] stroke-[2.75]'} />
          )}
        </span>
        <span
          className={`font-sans font-bold text-white tabular-nums tracking-tight leading-none truncate ${
            isCompact ? 'text-[11px]' : 'text-[12px]'
          }`}
        >
          {formattedStake}
        </span>
      </div>

      {/* Hairline divider */}
      <span
        aria-hidden="true"
        className={`w-px bg-white/[0.16] shrink-0 ${isCompact ? 'h-[11px]' : 'h-[13px]'}`}
      />

      {/* Right: Clock icon + MM:SS countdown */}
      <div className={`flex items-center shrink-0 ${isCompact ? 'gap-[3px]' : 'gap-[4px]'}`}>
        <Clock
          className={`shrink-0 stroke-[2] ${
            isCompact ? 'w-[10.5px] h-[10.5px]' : 'w-[12px] h-[12px]'
          } ${isCall ? 'text-[#99d5c5]/80' : 'text-[#e5a8ae]/80'}`}
        />
        <span
          data-testid="trade-badge-timer"
          className={`font-mono font-medium tabular-nums tracking-tight leading-none text-white/85 ${
            isCompact ? 'text-[10px]' : 'text-[11.5px]'
          }`}
        >
          {formattedTimer}
        </span>
      </div>
    </div>
  );
});
