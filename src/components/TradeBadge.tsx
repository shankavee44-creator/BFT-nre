import React from 'react';
import { ArrowUp, ArrowDown } from 'lucide-react';

interface TradeBadgeProps {
  direction: 'CALL' | 'PUT';
  investment: number;
  formattedTimer: string;
  remainingSeconds?: number;
  totalDuration?: number;
  formattedPnl: string;
  isInTheMoney: boolean;
  top: number;
  left: number;
}

export const TradeBadge: React.FC<TradeBadgeProps> = React.memo(({
  direction,
  investment,
  formattedTimer,
  remainingSeconds = 0,
  totalDuration = 30,
  formattedPnl,
  isInTheMoney,
  top,
  left,
}) => {
  const isCall = direction === 'CALL';
  const progressPct = totalDuration > 0 ? Math.max(0, Math.min(100, (remainingSeconds / totalDuration) * 100)) : 100;

  return (
    <div
      data-testid="trade-badge"
      data-entry-y={top}
      className={`absolute z-30 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-xl flex flex-col gap-1.5 font-mono text-[11px] font-bold select-none shadow-lg transition-colors duration-75 trade-badge hw-accelerate bg-[#11141A]/95 border pointer-events-none ${
        isInTheMoney ? 'border-[#22C55E]/45' : 'border-[#F43F5E]/45'
      }`}
      style={{
        top: `${top}px`,
        left: `${left}px`,
        transform: 'translateY(-50%) translateZ(0)',
        minWidth: '118px',
        boxShadow: '0 8px 20px rgba(0,0,0,0.65)',
      }}
    >
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 text-[#F5F7FA]">
          {isCall ? (
            <ArrowUp className="w-3.5 h-3.5 stroke-[3] text-[#22C55E]" />
          ) : (
            <ArrowDown className="w-3.5 h-3.5 stroke-[3] text-[#F43F5E]" />
          )}
          <span className="tracking-wide text-white tabular-nums">${investment}</span>
        </div>
        <div className="flex items-center gap-2 tabular-nums">
          <span className="text-[#9BA3AF] font-medium tabular-nums whitespace-nowrap">{formattedTimer}</span>
          <span className={`font-black ${isInTheMoney ? 'text-[#22C55E]' : 'text-[#F43F5E]'}`}>
            {formattedPnl}
          </span>
        </div>
      </div>
      {/* Animated progress bar tracking settlement time */}
      <div className="w-full h-1 bg-[#171B23] rounded-full overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ease-linear ${
            isInTheMoney ? 'bg-[#22C55E]' : 'bg-[#F43F5E]'
          }`}
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  );
});

