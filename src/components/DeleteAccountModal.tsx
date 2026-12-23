import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';

interface DeleteAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  userEmail: string;
  twoFactorEnabled: boolean;
  onGoTo2faSetup?: () => void;
  onConfirmDelete: (params: {
    password: string;
    twoFactorCode: string;
    confirmation: string;
  }) => Promise<{ ok: boolean; error?: string; code?: string }>;
}

const MODAL_EASE = [0.16, 1, 0.3, 1] as const;

export const DeleteAccountModal: React.FC<DeleteAccountModalProps> = ({
  isOpen,
  onClose,
  userEmail,
  twoFactorEnabled,
  onGoTo2faSetup,
  onConfirmDelete,
}) => {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPassword('');
      setShowPassword(false);
      setTwoFactorCode('');
      setConfirmPhrase('');
      setAcknowledged(false);
      setIsSubmitting(false);
      setErrorMessage(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isSubmitting, onClose]);

  const cleanCode = twoFactorCode.replace(/\D/g, '').slice(0, 6);
  const phraseMatches = confirmPhrase.trim() === 'DELETE';
  const canSubmit =
    twoFactorEnabled &&
    password.length > 0 &&
    cleanCode.length === 6 &&
    phraseMatches &&
    acknowledged &&
    !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const res = await onConfirmDelete({
        password,
        twoFactorCode: cleanCode,
        confirmation: confirmPhrase.trim(),
      });
      if (!res.ok) {
        setErrorMessage(res.error || 'Could not delete account. Please check your credentials.');
        setIsSubmitting(false);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unexpected error while deleting account.');
      setIsSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="delete-account-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: MODAL_EASE }}
          onClick={() => !isSubmitting && onClose()}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4"
          data-testid="delete-account-modal-backdrop"
        >
          <motion.div
            key="delete-account-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-modal-title"
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.24, ease: MODAL_EASE }}
            onClick={(e) => e.stopPropagation()}
            data-testid="delete-account-modal"
            className="relative w-full max-w-md rounded-2xl bg-[#090b0f] border border-rose-500/35 overflow-hidden text-[#F5F7FA]"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] bg-[#0D1016]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-rose-500/12 border border-rose-500/30 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-4 h-4 text-rose-400" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="delete-account-modal-title"
                    className="text-sm font-semibold text-white tracking-tight truncate"
                  >
                    Delete Account
                  </h2>
                  <p className="text-[11px] text-[#8E96A4] truncate">{userEmail}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                aria-label="Close delete account dialog"
                data-testid="delete-account-close-btn"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8E96A4] hover:text-white hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              {/* Permanent Warning Banner */}
              <div
                data-testid="delete-account-warning"
                className="rounded-xl bg-rose-500/[0.08] border border-rose-500/30 p-3.5 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="text-[11px] leading-relaxed text-rose-100/90 space-y-1">
                  <div className="font-semibold text-rose-300">
                    Permanent Action: This account cannot be recovered once deleted.
                  </div>
                  <p className="text-rose-200/80">
                    All active balances, funded accounts, trade &amp; payment history, KYC records,
                    and referral connections will be permanently removed.
                  </p>
                </div>
              </div>

              {!twoFactorEnabled ? (
                <div
                  data-testid="delete-account-2fa-required"
                  className="rounded-xl bg-amber-500/[0.08] border border-amber-500/30 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start gap-2 text-xs text-amber-200">
                    <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="leading-relaxed">
                      <span className="font-semibold text-amber-300 block">
                        Two-Factor Authentication (2FA) Required
                      </span>
                      Enable 2FA on your account before requesting permanent deletion. This protects
                      your balances and trading history from unauthorized removal.
                    </div>
                  </div>
                  {onGoTo2faSetup && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onGoTo2faSetup();
                      }}
                      className="w-full h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#04140A] text-xs font-semibold cursor-pointer transition-colors"
                    >
                      Set Up 2FA First
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Password Input */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="delete-account-password"
                      className="text-[11px] font-medium text-[#CBD5E1] flex items-center gap-1.5"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#8E96A4]" />
                      <span>Current Password</span>
                    </label>
                    <div className="relative">
                      <input
                        id="delete-account-password"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (errorMessage) setErrorMessage(null);
                        }}
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        data-testid="delete-account-password-input"
                        className="w-full h-10 pl-3 pr-10 rounded-lg bg-[#0D1016] border border-white/12 text-xs text-white placeholder-[#5B6472] focus:outline-none focus:border-rose-400/70 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8E96A4] hover:text-white cursor-pointer transition-colors"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* 2FA Code Input */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="delete-account-2fa"
                      className="text-[11px] font-medium text-[#CBD5E1] flex items-center gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-[#8E96A4]" />
                      <span>6-Digit Authenticator (2FA) Code</span>
                    </label>
                    <input
                      id="delete-account-2fa"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={cleanCode}
                      onChange={(e) => {
                        setTwoFactorCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="000000"
                      data-testid="delete-account-2fa-input"
                      className="w-full h-10 px-3 rounded-lg bg-[#0D1016] border border-white/12 text-white text-center font-mono text-sm font-semibold tracking-[0.38em] tabular-nums placeholder-[#4B5563] focus:outline-none focus:border-rose-400/70 transition-colors"
                    />
                  </div>

                  {/* Explicit Confirmation Phrase */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="delete-account-confirm-phrase"
                      className="text-[11px] font-medium text-[#CBD5E1]"
                    >
                      Type <span className="font-mono font-bold text-rose-400">DELETE</span> to
                      confirm
                    </label>
                    <input
                      id="delete-account-confirm-phrase"
                      type="text"
                      value={confirmPhrase}
                      onChange={(e) => {
                        setConfirmPhrase(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="DELETE"
                      autoComplete="off"
                      data-testid="delete-account-phrase-input"
                      className="w-full h-10 px-3 rounded-lg bg-[#0D1016] border border-white/12 text-xs font-mono text-white placeholder-[#4B5563] focus:outline-none focus:border-rose-400/70 transition-colors"
                    />
                  </div>

                  {/* Acknowledgement Checkbox */}
                  <label className="flex items-start gap-2.5 cursor-pointer select-none pt-0.5">
                    <input
                      type="checkbox"
                      checked={acknowledged}
                      onChange={(e) => setAcknowledged(e.target.checked)}
                      data-testid="delete-account-checkbox"
                      className="mt-0.5 h-3.5 w-3.5 rounded border-white/20 bg-[#0D1016] accent-rose-500 cursor-pointer"
                    />
                    <span className="text-[11px] text-[#9BA3AF] leading-snug">
                      I understand this permanently deletes my account, balances, funded accounts,
                      and history with no way to recover them.
                    </span>
                  </label>
                </>
              )}

              {errorMessage && (
                <div
                  data-testid="delete-account-error"
                  className="rounded-lg bg-rose-500/12 border border-rose-500/35 px-3 py-2 text-[11px] text-rose-300"
                >
                  {errorMessage}
                </div>
              )}

              {/* Footer Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-white/[0.07]">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  data-testid="delete-account-cancel-btn"
                  className="px-4 h-9 rounded-lg bg-[#141922] hover:bg-[#1B2230] border border-white/10 text-xs font-medium text-[#CBD5E1] hover:text-white disabled:opacity-40 cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  data-testid="delete-account-confirm-btn"
                  className="px-4 h-9 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:bg-rose-600/30 disabled:text-rose-200/50 text-xs font-semibold text-white cursor-pointer disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-1.5"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Deleting...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Permanently Delete Account</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
