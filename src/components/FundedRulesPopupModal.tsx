import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { FUNDED_RULES_POPUP_ITEMS } from '../utils/fundedRulesPopup';

interface FundedRulesPopupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * Compact, minimalist matte-dark Funded Rules modal with a subtle red outer glow.
 * Intentionally omits backdrop-blur to avoid GPU/compositor stutter over the chart canvas.
 */
export const FundedRulesPopupModal: React.FC<FundedRulesPopupModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setEntered(false);
      return;
    }

    const rafId = window.requestAnimationFrame(() => {
      setEntered(true);
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-black/55 motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out ${
        entered ? 'opacity-100' : 'opacity-0'
      }`}
      onClick={onClose}
      role="presentation"
      data-testid="funded-rules-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="funded-rules-modal-title"
        data-testid="funded-rules-modal"
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-[360px] rounded-xl bg-[#090b0f] border border-rose-500/35 shadow-[0_0_0_1px_rgba(244,63,94,0.22),0_0_28px_rgba(225,29,72,0.18),0_18px_40px_rgba(0,0,0,0.72)] text-[#F5F7FA] p-5 motion-safe:transition-[opacity,transform] motion-safe:duration-150 motion-safe:ease-out ${
          entered ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-[0.97] translate-y-1.5'
        }`}
      >
        <div className="flex items-center justify-between gap-4 pb-3 border-b border-white/[0.08]">
          <h2
            id="funded-rules-modal-title"
            className="text-[15px] font-semibold tracking-tight text-white leading-tight"
          >
            Funded Rules
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close funded rules"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#9BA3AF] hover:text-white hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60 transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <ul className="divide-y divide-white/[0.06] my-1">
          {FUNDED_RULES_POPUP_ITEMS.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 py-2.5 text-[13px] leading-snug"
            >
              <span className="text-[#B4BCC8]">{item.label}</span>
              <span className="font-medium text-white tabular-nums whitespace-nowrap shrink-0 text-right">
                {item.value}
              </span>
            </li>
          ))}
        </ul>

        <div className="pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-10 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-[13px] font-semibold tracking-[0.01em] focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70 transition-colors cursor-pointer whitespace-nowrap"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
