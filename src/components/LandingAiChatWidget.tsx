import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import {
  LANDING_AI_LIMITS,
  LANDING_AI_QUICK_CHIPS,
  LANDING_AI_WELCOME_MESSAGE,
} from '../utils/landingAiFaq';
import { getApiBaseUrl } from '../utils/apiClient';

interface ChatMessage {
  id: string;
  role: 'assistant' | 'user';
  text: string;
}

const createWelcomeMessage = (): ChatMessage => ({
  id: 'welcome',
  role: 'assistant',
  text: LANDING_AI_WELCOME_MESSAGE,
});

export const LandingAiChatWidget: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [isRendered, setIsRendered] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [createWelcomeMessage()]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Smooth GPU-friendly mount/unmount transition (transform + opacity only)
  useEffect(() => {
    if (isOpen) {
      setIsRendered(true);
      const focusTimer = window.setTimeout(() => {
        inputRef.current?.focus({ preventScroll: true });
      }, 180);
      return () => window.clearTimeout(focusTimer);
    }
    const unmountTimer = window.setTimeout(() => setIsRendered(false), 240);
    return () => window.clearTimeout(unmountTimer);
  }, [isOpen]);

  // Escape key closes popup cleanly
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  // Cancel any in-flight request when unmounting (e.g. entering terminal/dashboard)
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Auto-scroll to newest message or typing indicator
  useEffect(() => {
    if (!isOpen) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isLoading, isOpen]);

  const handleClear = useCallback(() => {
    abortRef.current?.abort();
    setIsLoading(false);
    setMessages([createWelcomeMessage()]);
    setInputValue('');
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || isLoading) return;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: text.slice(0, LANDING_AI_LIMITS.maxMessageChars),
      };

      const nextHistory = messages
        .filter((m) => m.id !== 'welcome')
        .slice(-LANDING_AI_LIMITS.maxHistoryTurns)
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages((prev) => [...prev, userMsg]);
      setInputValue('');
      setIsLoading(true);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      let timedOut = false;
      const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 10_000);

      try {
        const endpoint = `${getApiBaseUrl()}/api/landing-ai-chat`;
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: userMsg.text,
            history: nextHistory,
          }),
          signal: controller.signal,
        });

        const data = (await response.json().catch(() => null)) as
          | { ok?: boolean; reply?: string; error?: string }
          | null;

        if (!response.ok || !data?.ok || !data.reply) {
          const fallbackError =
            response.status === 429
              ? data?.error || 'Too many requests. Please wait a moment and try again.'
              : data?.error || 'Unable to reply right now. Please try again in a moment.';
          setMessages((prev) => [
            ...prev,
            {
              id: `e-${Date.now()}`,
              role: 'assistant',
              text: fallbackError,
            },
          ]);
          return;
        }

        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: data.reply as string,
          },
        ]);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError' && !timedOut) return;
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            text: timedOut
              ? 'Request timed out. Please try again in a moment.'
              : 'Connection issue. Please try again in a moment.',
          },
        ]);
      } finally {
        window.clearTimeout(timeoutId);
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsLoading(false);
      }
    },
    [isLoading, messages]
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void sendMessage(inputValue);
  };

  const hasUserMessages = messages.some((m) => m.role === 'user');

  return (
    <div
      data-testid="landing-ai-chat-root"
      className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-40 pointer-events-none"
    >
      {/* Compact Minimalist Popup / Mobile Sheet */}
      {isRendered && (
        <section
          role="dialog"
          aria-label="BFT AI Assistant"
          data-testid="landing-ai-chat-panel"
          style={{
            transition:
              'transform 260ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms cubic-bezier(0.16, 1, 0.3, 1)',
            transformOrigin: 'bottom right',
          }}
          className={`pointer-events-auto fixed bottom-[76px] left-3 right-3 sm:left-auto sm:right-5 sm:bottom-[80px] sm:w-[360px] sm:max-w-[360px] max-h-[min(500px,calc(100dvh-104px))] flex flex-col rounded-2xl bg-[#090b0f] border border-[#7dd3fc]/20 shadow-[0_0_0_1px_rgba(125,211,252,0.08),0_0_32px_-10px_rgba(56,189,248,0.28),0_24px_60px_rgba(0,0,0,0.85)] overflow-hidden will-change-[transform,opacity] ${
            isOpen
              ? 'opacity-100 translate-y-0 scale-100'
              : 'opacity-0 translate-y-3 scale-[0.96] pointer-events-none'
          }`}
        >
          {/* Header */}
          <header className="shrink-0 flex items-center justify-between px-3.5 py-2.5 border-b border-white/[0.08] bg-[#0c0f15]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-7 w-7 rounded-lg bg-[#7dd3fc]/10 border border-[#7dd3fc]/25 flex items-center justify-center shrink-0">
                <Sparkles className="w-3.5 h-3.5 text-[#7dd3fc]" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-white leading-tight tracking-tight">
                  BFT AI
                </div>
                <div className="flex items-center gap-1.5 text-[10px] font-medium text-[#0ecb81] leading-none mt-0.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0ecb81] shadow-[0_0_6px_rgba(14,203,129,0.8)]" />
                  <span>Online</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                data-testid="landing-ai-chat-clear"
                onClick={handleClear}
                title="Clear conversation"
                aria-label="Clear conversation"
                className="h-7 w-7 rounded-lg flex items-center justify-center text-[#8B94A3] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="landing-ai-chat-close"
                onClick={() => setIsOpen(false)}
                title="Close chat"
                aria-label="Close chat"
                className="h-7 w-7 rounded-lg flex items-center justify-center text-[#8B94A3] hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Body */}
          <div
            data-testid="landing-ai-chat-messages"
            className="flex-1 min-h-[210px] max-h-[340px] overflow-y-auto px-3.5 py-3 space-y-2.5 custom-scrollbar"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[86%] rounded-xl px-3 py-2 text-[12.5px] leading-[1.45] break-words ${
                    msg.role === 'user'
                      ? 'bg-[#7dd3fc]/14 border border-[#7dd3fc]/25 text-sky-50'
                      : 'bg-[#11151d] border border-white/[0.07] text-[#E2E8F0]'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}

            {/* Quick-reply chips shown cleanly at start */}
            {!hasUserMessages && !isLoading && (
              <div
                data-testid="landing-ai-chat-chips"
                className="flex flex-wrap gap-1.5 pt-1"
              >
                {LANDING_AI_QUICK_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    data-testid={`landing-ai-chip-${chip.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                    onClick={() => void sendMessage(chip)}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-[#bae6fd] bg-[#0c121b] hover:bg-[#132030] border border-[#7dd3fc]/20 hover:border-[#7dd3fc]/40 transition-colors cursor-pointer"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            )}

            {/* Typing indicator (GPU opacity/transform only) */}
            {isLoading && (
              <div
                data-testid="landing-ai-chat-typing"
                className="flex justify-start"
                aria-live="polite"
                aria-label="BFT AI is typing"
              >
                <div className="inline-flex items-center gap-1 rounded-xl bg-[#11151d] border border-white/[0.07] px-3 py-2.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#7dd3fc]/70 animate-pulse" />
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[#7dd3fc]/70 animate-pulse"
                    style={{ animationDelay: '150ms' }}
                  />
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[#7dd3fc]/70 animate-pulse"
                    style={{ animationDelay: '300ms' }}
                  />
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>

          {/* Footer Input */}
          <form
            onSubmit={handleSubmit}
            className="shrink-0 flex items-center gap-2 px-3 py-2.5 border-t border-white/[0.08] bg-[#0c0f15]"
          >
            <input
              ref={inputRef}
              type="text"
              data-testid="landing-ai-chat-input"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              maxLength={LANDING_AI_LIMITS.maxMessageChars}
              placeholder="Ask about rules, payouts, 2FA..."
              aria-label="Ask BFT AI"
              disabled={isLoading}
              className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#090b0f] border border-white/10 focus:border-[#7dd3fc]/45 focus:outline-none text-[12.5px] text-white placeholder:text-[#6B7280] transition-colors disabled:opacity-60"
            />
            <button
              type="submit"
              data-testid="landing-ai-chat-send"
              disabled={!inputValue.trim() || isLoading}
              aria-label="Send message"
              className="h-9 w-9 shrink-0 rounded-xl bg-[#0ecb81] hover:bg-[#15db8d] disabled:bg-white/[0.07] disabled:text-[#6B7280] text-[#05120A] flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </section>
      )}

      {/* Compact Bottom-Right Floating Launcher (~50px) */}
      <button
        type="button"
        data-testid="landing-ai-chat-toggle"
        aria-expanded={isOpen}
        aria-label={isOpen ? 'Close BFT AI assistant' : 'Open BFT AI assistant'}
        onClick={() => setIsOpen((prev) => !prev)}
        style={{
          transition:
            'transform 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        className="pointer-events-auto relative h-[50px] w-[50px] rounded-full bg-[#090b0f] border border-[#7dd3fc]/30 text-[#bae6fd] shadow-[0_0_0_1px_rgba(125,211,252,0.12),0_0_22px_-4px_rgba(56,189,248,0.42),0_12px_28px_rgba(0,0,0,0.75)] flex items-center justify-center hover:scale-[1.06] active:scale-[0.96] cursor-pointer will-change-[transform,opacity]"
      >
        {/* Subtle hover glow layer using opacity only (GPU-friendly) */}
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full opacity-0 hover:opacity-100 transition-opacity duration-200 bg-[radial-gradient(circle_at_center,rgba(125,211,252,0.18),transparent_70%)]"
        />
        {isOpen ? (
          <X className="relative w-5 h-5 text-[#e0f2fe]" />
        ) : (
          <>
            <MessageSquare className="relative w-[19px] h-[19px] text-[#bae6fd] stroke-[1.9]" />
            <span
              aria-hidden="true"
              className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full bg-[#0ecb81] ring-2 ring-[#090b0f]"
            />
          </>
        )}
      </button>
    </div>
  );
};
