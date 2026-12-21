import React, { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  X,
  Mail,
  User,
  ArrowRight,
  Gift,
  AlertCircle,
  AlertTriangle,
  ShieldCheck,
  Cookie,
  Lock,
  ArrowLeft,
} from 'lucide-react';
import { UserAccount, TradingAccount } from '../types';
import {
  COOKIE_NAME,
  getCookie,
  getStoredReferralCode,
  storeReferralCode,
  validateSponsorReferralCode,
  resolve3TierUplineChain,
} from '../utils/affiliateEngine';
import {
  apiEmailSessionSync,
  apiLoginWithPassword,
  apiRegisterWithPassword,
  apiValidate2fa,
  apiSend2faEmailOtp,
} from '../utils/apiClient';
import {
  isTwoFactorEnabledOnProfile,
  isMissingDatabaseUrlError,
  resolveMissingDatabaseNoticeFromHealth,
} from '../utils/authOtpLogic';
import { BftLogo } from './BftLogo';

interface AuthModalProps {
  isOpen: boolean;
  isPageView?: boolean;
  initialMode?: 'login' | 'register';
  initialReferralCode?: string | null;
  affiliateUsers?: UserAccount[];
  onClose: () => void;
  onSimulateReferralLink?: (refCode: string) => void;
  onAuthSuccess: (params: {
    userId: string;
    email: string;
    fullName: string;
    referralCode: string;
    referredBy: string | null;
    rememberMe: boolean;
    jwtToken: string;
    isNewRegistration?: boolean;
    updatedAffiliateUsers?: UserAccount[];
    serverUser?: any;
    serverAccounts?: TradingAccount[];
  }) => void;
}

export function createSessionJwtToken(payload: {
  userId: string;
  email: string;
  referralCode: string;
  rememberMe: boolean;
}): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const expSeconds = Math.floor(Date.now() / 1000) + (payload.rememberMe ? 30 * 86400 : 86400);
  const body = btoa(
    JSON.stringify({
      sub: payload.userId,
      email: payload.email,
      ref: payload.referralCode,
      iat: Math.floor(Date.now() / 1000),
      exp: expSeconds,
    })
  );
  const signature = btoa(`bft_sig_${payload.userId}_${expSeconds}`).replace(/=+$/, '');
  return `${header}.${body}.${signature}`;
}

const MODAL_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  isPageView = false,
  initialMode = 'login',
  initialReferralCode = null,
  affiliateUsers = [],
  onClose,
  onAuthSuccess,
}) => {
  const [authTab, setAuthTab] = useState<'email_signin' | 'email_signup'>(
    initialMode === 'register' ? 'email_signup' : 'email_signin'
  );

  // Standard Email & Password Auth State
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [is2faRequired, setIs2faRequired] = useState(false);
  const [tempUserId, setTempUserId] = useState('');
  const [pendingAuthUser, setPendingAuthUser] = useState<any>(null);
  const [totpCode, setTotpCode] = useState('');
  const [dispatchedEmailOtp, setDispatchedEmailOtp] = useState<string | null>(null);
  const [otpResendMessage, setOtpResendMessage] = useState<string | null>(null);

  const [referralCodeInput, setReferralCodeInput] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [cookieValue, setCookieValue] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [missingDbUrlNotice, setMissingDbUrlNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Registration Compliance Checkboxes & Terms Modal State
  const [ageAgreementChecked, setAgeAgreementChecked] = useState(false);
  const [usTaxResidentChecked, setUsTaxResidentChecked] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [termsActiveTab, setTermsActiveTab] = useState<'terms' | 'kyc_aml' | 'privacy'>('terms');

  const isVisible = isOpen || isPageView;

  useEffect(() => {
    if (isVisible) {
      if (initialMode === 'register') setAuthTab('email_signup');
      else setAuthTab('email_signin');
      setIs2faRequired(false);
    }
  }, [initialMode, isVisible]);

  useEffect(() => {
    if (!isVisible) return;
    const searchParams = new URLSearchParams(window.location.search);
    const urlRef = searchParams.get('ref') || searchParams.get('referral_code');

    const storedCookie = getCookie(COOKIE_NAME) || getStoredReferralCode();
    setCookieValue(storedCookie);

    const detectedCode = (urlRef || initialReferralCode || storedCookie || '').toUpperCase();
    if (detectedCode) {
      setReferralCodeInput(detectedCode);
      storeReferralCode(detectedCode);
    }
    setAuthError(null);
  }, [isVisible, initialReferralCode]);

  // Check server health silently on open to surface the DATABASE_URL notice ONLY if genuinely missing on the server
  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;

    const checkDatabaseConfig = async () => {
      try {
        const res = await fetch('/api/health', {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
        });
        const text = await res.text();
        if (cancelled) return;
        const parsed = text ? JSON.parse(text) : null;
        setMissingDbUrlNotice(resolveMissingDatabaseNoticeFromHealth(parsed));
      } catch {
        // Ignore transient client/network errors — only show notice when server explicitly reports missing DATABASE_URL
      }
    };

    checkDatabaseConfig();
    return () => {
      cancelled = true;
    };
  }, [isVisible]);

  // Escape key closes Terms modal first, then Auth modal
  useEffect(() => {
    if (!isVisible || isPageView) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (showTermsModal) {
        setShowTermsModal(false);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isVisible, isPageView, showTermsModal, onClose]);

  const completeNeonAuthSession = (params: {
    serverUser: any;
    serverAccounts?: TradingAccount[];
    token: string;
    isNewRegistration: boolean;
    sponsorCode?: string | null;
  }) => {
    const { serverUser, serverAccounts, token, isNewRegistration, sponsorCode } = params;
    const jwtToken =
      token ||
      createSessionJwtToken({
        userId: serverUser.id,
        email: serverUser.email,
        referralCode: serverUser.referralCode || '',
        rememberMe,
      });

    try {
      if (rememberMe) {
        localStorage.setItem('bft_jwt_session', jwtToken);
      } else {
        sessionStorage.setItem('bft_jwt_session', jwtToken);
      }
    } catch {
      // ignore storage quota errors
    }

    onAuthSuccess({
      userId: serverUser.id,
      email: serverUser.email,
      fullName: serverUser.fullName || serverUser.email.split('@')[0],
      referralCode: serverUser.referralCode || '',
      referredBy: serverUser.referredBy || sponsorCode || null,
      rememberMe,
      jwtToken,
      isNewRegistration,
      serverUser,
      serverAccounts: Array.isArray(serverAccounts) ? serverAccounts : undefined,
    });
    onClose();
  };

  const effectiveCodeForLookup = (referralCodeInput || cookieValue || '').trim().toUpperCase();
  const sponsorValidation = validateSponsorReferralCode(effectiveCodeForLookup, affiliateUsers);
  const uplineChain = resolve3TierUplineChain(effectiveCodeForLookup, affiliateUsers);

  // Standard Email & Password Sign-In Handler (backed directly by Neon PostgreSQL)
  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsSubmitting(true);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setAuthError('Please enter your email and password.');
      setIsSubmitting(false);
      return;
    }

    try {
      const loginRes = await apiLoginWithPassword({
        email: cleanEmail,
        password,
        rememberMe,
      });

      if (!loginRes.ok || !loginRes.user) {
        const errText = loginRes.error || 'Invalid email or password.';
        if (isMissingDatabaseUrlError(errText, loginRes)) {
          setMissingDbUrlNotice(errText);
        } else {
          if (loginRes.databaseConfigured === true || loginRes.status === 400 || loginRes.status === 401) {
            setMissingDbUrlNotice(null);
          }
          setAuthError(errText);
        }
        setIsSubmitting(false);
        return;
      }

      const serverUser = loginRes.user;
      const userHas2fa = isTwoFactorEnabledOnProfile(serverUser, null);

      if (userHas2fa) {
        const otpDispatch = await apiSend2faEmailOtp({
          userId: serverUser.id,
          email: cleanEmail,
          purpose: 'login',
          forceNew: true,
        });

        setDispatchedEmailOtp(otpDispatch.code);
        setOtpResendMessage(`6-digit security OTP dispatched to ${cleanEmail}`);
        setTempUserId(serverUser.id);
        setPendingAuthUser({
          serverUser,
          serverAccounts: loginRes.accounts || [],
          token: loginRes.token || '',
          hasTotpConfigured: true,
          totp_secret: serverUser.totpSecret || undefined,
        });
        setIs2faRequired(true);
        setTotpCode('');
        setAuthError(null);
        setIsSubmitting(false);
        return;
      }

      completeNeonAuthSession({
        serverUser,
        serverAccounts: loginRes.accounts || [],
        token: loginRes.token || '',
        isNewRegistration: false,
      });
    } catch (err: any) {
      const errText = err?.message || 'An error occurred during sign-in.';
      if (isMissingDatabaseUrlError(errText)) {
        setMissingDbUrlNotice(errText);
      } else {
        setAuthError(errText);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const cleanCode = totpCode.replace(/\D/g, '').trim();
    if (cleanCode.length !== 6) {
      setAuthError('Please enter the full 6-digit verification code from Google Authenticator.');
      return;
    }

    setIsSubmitting(true);

    try {
      const cleanEmail = email.trim().toLowerCase();
      const validation = await apiValidate2fa({
        userId: tempUserId,
        email: cleanEmail,
        code: cleanCode,
        secret: pendingAuthUser?.totp_secret,
      });

      if (!validation.isValid) {
        setAuthError(validation.error || 'Invalid 6-digit verification code.');
        setIsSubmitting(false);
        return;
      }

      const resolvedServerUser = pendingAuthUser?.serverUser;
      if (resolvedServerUser) {
        completeNeonAuthSession({
          serverUser: resolvedServerUser,
          serverAccounts: pendingAuthUser?.serverAccounts || [],
          token: pendingAuthUser?.token || '',
          isNewRegistration: false,
        });
        return;
      }

      const backendSync = await apiEmailSessionSync({
        email: cleanEmail,
        name: cleanEmail.split('@')[0] || 'Trader',
        userId: tempUserId,
        rememberMe,
      });
      if (!backendSync.ok || !backendSync.user) {
        setAuthError(backendSync.error || 'Unable to establish session.');
        setIsSubmitting(false);
        return;
      }

      completeNeonAuthSession({
        serverUser: backendSync.user,
        serverAccounts: backendSync.accounts || [],
        token: backendSync.token || '',
        isNewRegistration: false,
      });
    } catch {
      setAuthError('An error occurred during 2FA verification.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Standard Email & Password Registration / Sign-Up Handler (backed directly by Neon PostgreSQL)
  const handleEmailSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setIsSubmitting(true);

    const cleanEmail = email.trim().toLowerCase();
    const cleanFullName = fullName.trim() || cleanEmail.split('@')[0];
    const sponsorCode = referralCodeInput.trim().toUpperCase() || getStoredReferralCode() || null;

    if (!cleanEmail || !password || password.length < 6) {
      setAuthError('Please enter a valid email and password (min 6 characters).');
      setIsSubmitting(false);
      return;
    }

    if (!ageAgreementChecked || !usTaxResidentChecked) {
      setAuthError(
        'You must confirm you are 18+ years old, accept the Service Agreement, and declare you are not a US tax resident to register.'
      );
      setIsSubmitting(false);
      return;
    }

    try {
      const registerRes = await apiRegisterWithPassword({
        email: cleanEmail,
        password,
        fullName: cleanFullName,
        referralCode: sponsorCode,
        rememberMe,
      });

      if (!registerRes.ok || !registerRes.user) {
        const errText =
          registerRes.error ||
          registerRes.message ||
          (registerRes.status
            ? `Registration failed (HTTP ${registerRes.status}). Please try again.`
            : 'Registration failed. Please try again.');
        if (isMissingDatabaseUrlError(errText, registerRes)) {
          setMissingDbUrlNotice(errText);
        } else {
          if (
            registerRes.databaseConfigured === true ||
            registerRes.status === 400 ||
            registerRes.status === 409
          ) {
            setMissingDbUrlNotice(null);
          }
          setAuthError(errText);
        }
        setIsSubmitting(false);
        return;
      }

      completeNeonAuthSession({
        serverUser: registerRes.user,
        serverAccounts: registerRes.accounts || [],
        token: registerRes.token || '',
        isNewRegistration: true,
        sponsorCode,
      });
    } catch (err: any) {
      console.error('Auth Error:', err);
      const errText = err?.message || 'An unexpected error occurred during registration.';
      if (isMissingDatabaseUrlError(errText)) {
        setMissingDbUrlNotice(errText);
      } else {
        setAuthError(errText);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const dbNoticeToDisplay =
    missingDbUrlNotice || (isMissingDatabaseUrlError(authError) ? authError : null);
  const regularAuthError =
    authError && !isMissingDatabaseUrlError(authError) ? authError : null;

  const inputClassName =
    'w-full h-9 px-3 bg-[#0E1117] border border-white/10 rounded-lg text-[#F5F7FA] text-[13px] placeholder:text-[#5F6775] focus:outline-none focus:border-[#22C55E]/70 focus:ring-1 focus:ring-[#22C55E]/25 transition-colors';

  const labelClassName = 'block text-[11px] font-medium text-[#B8C0CC] mb-1';

  const cardContent = (
    <motion.div
      data-testid="auth-modal-card"
      role={isPageView ? undefined : 'dialog'}
      aria-modal={isPageView ? undefined : true}
      aria-labelledby="auth-modal-heading"
      initial={isPageView ? false : { opacity: 0, y: 10, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={isPageView ? undefined : { opacity: 0, y: 8, scale: 0.985 }}
      transition={{ duration: 0.18, ease: MODAL_EASE }}
      onClick={(e) => e.stopPropagation()}
      className={`relative w-full ${
        isPageView ? 'max-w-[420px] mx-auto' : 'max-w-[384px] sm:max-w-[400px]'
      } rounded-2xl bg-[#090b0f] border border-white/10 shadow-[0_24px_64px_rgba(0,0,0,0.85)] p-4 sm:p-[18px] my-auto max-h-[92dvh] overflow-y-auto custom-scrollbar font-sans`}
    >
      {/* Compact Brand Bar + Close */}
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <BftLogo
            imgClassName="h-6 w-auto shrink-0"
            testId="auth-bft-logo"
            alt="Binaryfundedtrader Logo"
          />
          <span className="font-display text-[13.5px] font-semibold tracking-tight text-[#F5F7FA] truncate">
            Binaryfundedtrader
          </span>
        </div>
        {!isPageView && (
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#8E96A4] hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-white/10 cursor-pointer transition-colors shrink-0"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Compact Segmented Tabs: Sign In | Register */}
      {!is2faRequired && (
        <div className="grid grid-cols-2 bg-[#0E1117] border border-white/10 p-0.5 rounded-lg mb-2.5 text-xs font-medium">
          <button
            type="button"
            data-testid="auth-tab-email-signin"
            onClick={() => {
              setAuthTab('email_signin');
              setAuthError(null);
            }}
            className={`h-8 rounded-[6px] transition-colors cursor-pointer flex items-center justify-center gap-1.5 border ${
              authTab === 'email_signin'
                ? 'bg-[#161B24] text-white border-white/10'
                : 'text-[#8E96A4] hover:text-white border-transparent'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Sign In</span>
          </button>

          <button
            type="button"
            data-testid="auth-tab-email-signup"
            onClick={() => {
              setAuthTab('email_signup');
              setAuthError(null);
            }}
            className={`h-8 rounded-[6px] transition-colors cursor-pointer flex items-center justify-center gap-1.5 border ${
              authTab === 'email_signup'
                ? 'bg-[#161B24] text-white border-white/10'
                : 'text-[#8E96A4] hover:text-white border-transparent'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Register</span>
          </button>
        </div>
      )}

      {/* Compact Title & Quiet Status Metadata */}
      <div className="mb-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3
            id="auth-modal-heading"
            className="font-display text-[17px] font-bold text-white tracking-tight leading-snug"
          >
            {is2faRequired
              ? 'Verify Your Identity'
              : authTab === 'email_signin'
              ? 'Sign In to Your Account'
              : 'Create Trading Account'}
          </h3>
          <span
            data-testid="bft-auth-badge"
            className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#8E96A4] shrink-0"
          >
            <ShieldCheck className="w-3 h-3 text-[#22C55E]" />
            <span>{is2faRequired ? '2FA Check' : 'Encrypted'}</span>
          </span>
        </div>
        <p className="text-[11.5px] text-[#8E96A4] mt-0.5 leading-snug">
          {is2faRequired
            ? 'Enter the 6-digit security code to continue to the trading chart.'
            : authTab === 'email_signin'
            ? 'Access your trading terminal and funded accounts.'
            : 'Register to launch the live OTC trading chart immediately.'}
        </p>
      </div>

      {/* Server DATABASE_URL Notice — displayed ONLY when DATABASE_URL is actually missing on server */}
      {dbNoticeToDisplay && (
        <div
          data-testid="auth-db-config-notice"
          className="mb-2.5 p-2.5 rounded-lg bg-amber-500/[0.08] border border-amber-500/30 flex items-start gap-2 text-[11px] text-amber-200/95"
        >
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <div className="leading-snug space-y-0.5">
            <div className="font-semibold text-amber-200">
              Server <code className="font-mono text-[10.5px] text-amber-100">DATABASE_URL</code> Not Configured
            </div>
            <p className="text-amber-200/80 text-[10.5px] leading-snug">
              Set <code className="font-mono text-amber-100">DATABASE_URL</code> in server environment variables to enable Neon PostgreSQL authentication.
            </p>
          </div>
        </div>
      )}

      {/* Regular Validation / Auth Error Banner */}
      {regularAuthError && (
        <div
          data-testid="auth-error-banner"
          className="mb-2.5 p-2.5 rounded-lg bg-rose-500/[0.08] border border-rose-500/30 flex items-start gap-2 text-[11.5px] text-rose-300"
        >
          <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
          <span className="leading-snug">{regularAuthError}</span>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {/* FORM MODE 1: EMAIL & PASSWORD SIGN IN */}
        {authTab === 'email_signin' && !is2faRequired && (
          <motion.form
            key="signin-form"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: MODAL_EASE }}
            onSubmit={handleEmailSignIn}
            className="space-y-2"
          >
            <div>
              <label htmlFor="signin-email" className={labelClassName}>
                Email Address
              </label>
              <input
                id="signin-email"
                data-testid="signin-email-input"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="trader@domain.com"
                className={inputClassName}
              />
            </div>

            <div>
              <label htmlFor="signin-password" className={labelClassName}>
                Password
              </label>
              <input
                id="signin-password"
                data-testid="signin-password-input"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className={inputClassName}
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              data-testid="signin-submit-btn"
              className="w-full h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-[#05120A] font-semibold text-[13px] cursor-pointer transition-colors flex items-center justify-center gap-1.5 mt-1"
            >
              <span>{isSubmitting ? 'Verifying...' : 'Sign In'}</span>
              <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
            </button>
          </motion.form>
        )}

        {/* FORM MODE 1B: 2FA VERIFICATION */}
        {authTab === 'email_signin' && is2faRequired && (
          <motion.form
            key="signin-2fa-form"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: MODAL_EASE }}
            onSubmit={handleVerify2fa}
            className="space-y-2.5"
          >
            <div
              data-testid="signin-2fa-card"
              className="p-2.5 rounded-lg bg-[#0E1117] border border-white/10 text-center space-y-1.5"
            >
              <div className="w-8 h-8 mx-auto rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/25 flex items-center justify-center text-[#22C55E]">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <h4 className="text-xs font-semibold text-white">
                Two-Factor Authentication Required
              </h4>
              <p className="text-[11px] text-[#8E96A4] leading-snug">
                Enter the 6-digit code sent to <strong className="text-white">{email}</strong> or from Google Authenticator:
              </p>
              {dispatchedEmailOtp && (
                <div
                  data-testid="signin-2fa-email-otp-banner"
                  className="mt-1 p-2 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/25 text-left flex items-center justify-between gap-2"
                >
                  <div className="text-[11px] text-emerald-300">
                    <span className="font-semibold block text-emerald-200">
                      {otpResendMessage || 'Email OTP Dispatched'}
                    </span>
                    <span>
                      Code:{' '}
                      <strong
                        data-testid="signin-2fa-email-otp-code"
                        className="text-white font-mono font-bold tracking-widest"
                      >
                        {dispatchedEmailOtp}
                      </strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="signin-2fa-autofill-otp-btn"
                    onClick={() => setTotpCode(dispatchedEmailOtp)}
                    className="px-2 py-1 rounded-md bg-[#22C55E]/20 hover:bg-[#22C55E]/30 border border-[#22C55E]/40 text-emerald-200 text-[10px] font-semibold uppercase shrink-0 cursor-pointer"
                  >
                    Use Code
                  </button>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="signin-2fa"
                className="text-[11px] font-medium text-[#B8C0CC] mb-1 flex items-center justify-between"
              >
                <span className="flex items-center gap-1.5">
                  <Lock className="w-3 h-3 text-[#22C55E]" />
                  <span>6-Digit Verification Code</span>
                </span>
                <span className="text-[10px] text-[#8E96A4] font-mono tabular-nums">
                  {totpCode.length}/6
                </span>
              </label>
              <input
                id="signin-2fa"
                data-testid="signin-2fa-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full h-10 px-3 bg-[#0E1117] border border-white/10 rounded-lg text-white text-center font-mono text-base font-bold tracking-[0.45em] focus:outline-none focus:border-[#22C55E]/70 focus:ring-1 focus:ring-[#22C55E]/25 transition-colors"
              />
              <div className="flex items-center justify-between mt-1 text-[11px]">
                <span className="text-[#8E96A4]">Valid for 10 minutes</span>
                <button
                  type="button"
                  data-testid="signin-2fa-resend-otp-btn"
                  onClick={async () => {
                    const cleanEmail = email.trim().toLowerCase();
                    const res = await apiSend2faEmailOtp({
                      userId: tempUserId,
                      email: cleanEmail,
                      purpose: 'login',
                      forceNew: true,
                    });
                    setDispatchedEmailOtp(res.code);
                    setOtpResendMessage(`New 6-digit OTP sent to ${cleanEmail}`);
                  }}
                  className="text-[#22C55E] hover:text-emerald-400 font-medium cursor-pointer"
                >
                  Resend OTP
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 pt-0.5">
              <button
                type="submit"
                disabled={isSubmitting || totpCode.length !== 6}
                data-testid="signin-2fa-submit-btn"
                className="w-full h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-45 text-[#05120A] font-semibold text-[13px] cursor-pointer transition-colors flex items-center justify-center gap-1.5"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{isSubmitting ? 'Verifying...' : 'Verify & Open Chart'}</span>
              </button>

              <button
                type="button"
                data-testid="signin-2fa-back-btn"
                onClick={() => {
                  setIs2faRequired(false);
                  setTotpCode('');
                  setAuthError(null);
                }}
                className="w-full h-8 rounded-lg bg-transparent hover:bg-white/[0.04] text-[#8E96A4] hover:text-white text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </button>
            </div>
          </motion.form>
        )}

        {/* FORM MODE 2: EMAIL & PASSWORD REGISTER / SIGN UP */}
        {authTab === 'email_signup' && (
          <motion.form
            key="signup-form"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: MODAL_EASE }}
            onSubmit={handleEmailSignUp}
            className="space-y-2"
          >
            <div>
              <label htmlFor="signup-fullname" className={labelClassName}>
                Full Name
              </label>
              <input
                id="signup-fullname"
                data-testid="signup-fullname-input"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Jordan Vance"
                className={inputClassName}
              />
            </div>

            <div>
              <label htmlFor="signup-email" className={labelClassName}>
                Email Address
              </label>
              <input
                id="signup-email"
                data-testid="signup-email-input"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="trader@domain.com"
                className={inputClassName}
              />
            </div>

            <div>
              <label htmlFor="signup-password" className={labelClassName}>
                Password
              </label>
              <input
                id="signup-password"
                data-testid="signup-password-input"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min. 6 characters"
                className={inputClassName}
              />
            </div>

            {/* Mandatory Compliance Checkboxes */}
            <div className="space-y-1.5 pt-0.5 text-[11px] text-[#8E96A4]">
              <label className="flex items-start gap-2 cursor-pointer select-none leading-snug">
                <input
                  type="checkbox"
                  data-testid="age-terms-checkbox"
                  checked={ageAgreementChecked}
                  onChange={(e) => setAgeAgreementChecked(e.target.checked)}
                  className="mt-0.5 rounded accent-[#22C55E] w-3.5 h-3.5 cursor-pointer shrink-0"
                />
                <span>
                  I am 18+ and accept the{' '}
                  <button
                    type="button"
                    data-testid="open-service-agreement-link"
                    onClick={(e) => {
                      e.preventDefault();
                      setShowTermsModal(true);
                    }}
                    className="text-[#22C55E] hover:text-emerald-400 underline underline-offset-2 font-medium cursor-pointer inline"
                  >
                    Service Agreement
                  </button>
                  .
                </span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer select-none leading-snug">
                <input
                  type="checkbox"
                  data-testid="us-tax-resident-checkbox"
                  checked={usTaxResidentChecked}
                  onChange={(e) => setUsTaxResidentChecked(e.target.checked)}
                  className="mt-0.5 rounded accent-[#22C55E] w-3.5 h-3.5 cursor-pointer shrink-0"
                />
                <span>
                  I confirm I am not a US citizen or resident for tax purposes.
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !ageAgreementChecked || !usTaxResidentChecked}
              data-testid="signup-submit-btn"
              className="w-full h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-45 text-[#05120A] font-semibold text-[13px] cursor-pointer transition-colors flex items-center justify-center gap-1.5 mt-1"
            >
              <span>{isSubmitting ? 'Creating Account...' : 'Create Account'}</span>
              <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
            </button>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Hairline-Separated Sponsor Referral Code Row */}
      <div className="pt-2.5 mt-2.5 border-t border-white/[0.08] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="auth-referral-code"
            className="text-[11px] font-medium text-[#B8C0CC] flex items-center gap-1.5"
          >
            <Gift className="w-3 h-3 text-[#22C55E]" />
            <span>Referral Code (Optional)</span>
          </label>
          <span className="text-[10.5px] text-[#8E96A4] font-mono flex items-center gap-1">
            <Cookie className="w-3 h-3 text-[#8E96A4]" />
            <span>{cookieValue ? cookieValue : '30d Cookie'}</span>
          </span>
        </div>

        <input
          id="auth-referral-code"
          data-testid="auth-referral-input"
          type="text"
          value={referralCodeInput}
          onChange={(e) => {
            const nextVal = e.target.value.toUpperCase();
            setReferralCodeInput(nextVal);
            if (nextVal.trim().length >= 3) {
              storeReferralCode(nextVal);
              setCookieValue(nextVal);
            }
          }}
          className="w-full h-8 px-2.5 bg-[#0E1117] border border-white/10 rounded-lg text-[#F5F7FA] font-mono text-xs placeholder:text-[#5F6775] focus:outline-none focus:border-[#22C55E]/70 focus:ring-1 focus:ring-[#22C55E]/25 transition-colors"
          placeholder="Optional sponsor code"
        />

        {effectiveCodeForLookup && uplineChain.level1 && (
          <div className="pt-1.5 grid grid-cols-3 gap-1.5 text-[10px] font-mono">
            <div className="px-2 py-1 rounded-md bg-[#0E1117] border border-white/10">
              <div className="text-[#22C55E] font-semibold">L1</div>
              <div className="text-white truncate">{uplineChain.level1.name}</div>
            </div>
            <div className="px-2 py-1 rounded-md bg-[#0E1117] border border-white/10">
              <div className="text-[#B8C0CC] font-semibold">L2</div>
              <div className="text-[#B8C0CC] truncate">
                {uplineChain.level2 ? uplineChain.level2.name : 'Direct'}
              </div>
            </div>
            <div className="px-2 py-1 rounded-md bg-[#0E1117] border border-white/10">
              <div className="text-[#B8C0CC] font-semibold">L3</div>
              <div className="text-[#B8C0CC] truncate">
                {uplineChain.level3 ? uplineChain.level3.name : 'Direct'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Compact Session Toggle */}
      <div className="mt-2.5 flex items-center justify-between text-[11px]">
        <label className="flex items-center gap-2 text-[#8E96A4] hover:text-[#B8C0CC] cursor-pointer select-none transition-colors">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="rounded accent-[#22C55E] w-3.5 h-3.5 cursor-pointer"
          />
          <span>Keep me signed in</span>
        </label>
        {sponsorValidation.valid && sponsorValidation.sponsor && (
          <span className="text-[10.5px] font-medium text-[#22C55E] truncate max-w-[160px]">
            Sponsor: {sponsorValidation.sponsor.name}
          </span>
        )}
      </div>
    </motion.div>
  );

  const termsModalContent = (
    <AnimatePresence>
      {showTermsModal && (
        <motion.div
          key="service-agreement-overlay"
          data-testid="service-agreement-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15, ease: MODAL_EASE }}
          onClick={() => setShowTermsModal(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-black/80 overflow-y-auto"
        >
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.985 }}
            transition={{ duration: 0.18, ease: MODAL_EASE }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-2xl max-h-[86vh] rounded-2xl bg-[#090b0f] border border-white/10 shadow-[0_24px_64px_rgba(0,0,0,0.9)] p-4 sm:p-5 text-slate-200 font-sans flex flex-col my-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-2 text-[#22C55E]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <h3 className="text-xs sm:text-sm font-bold text-white">
                  Binaryfundedtrader — Legal Compliance &amp; Policies
                </h3>
              </div>
              <button
                type="button"
                data-testid="close-service-agreement-btn-x"
                onClick={() => setShowTermsModal(false)}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#8E96A4] hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors"
                aria-label="Close legal compliance modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tab Switcher: Terms of Service | KYC & AML Policy | Privacy Policy */}
            <div className="grid grid-cols-3 bg-[#0E1117] border border-white/10 p-0.5 rounded-lg my-3 text-[11px] font-medium shrink-0">
              <button
                type="button"
                data-testid="terms-tab-terms"
                onClick={() => setTermsActiveTab('terms')}
                className={`py-1.5 rounded-[6px] transition-colors cursor-pointer flex items-center justify-center border ${
                  termsActiveTab === 'terms'
                    ? 'bg-[#161B24] text-white border-white/10'
                    : 'text-[#8E96A4] hover:text-white border-transparent'
                }`}
              >
                <span>Terms of Service</span>
              </button>

              <button
                type="button"
                data-testid="terms-tab-kyc"
                onClick={() => setTermsActiveTab('kyc_aml')}
                className={`py-1.5 rounded-[6px] transition-colors cursor-pointer flex items-center justify-center border ${
                  termsActiveTab === 'kyc_aml'
                    ? 'bg-[#161B24] text-white border-white/10'
                    : 'text-[#8E96A4] hover:text-white border-transparent'
                }`}
              >
                <span>KYC &amp; AML Policy</span>
              </button>

              <button
                type="button"
                data-testid="terms-tab-privacy"
                onClick={() => setTermsActiveTab('privacy')}
                className={`py-1.5 rounded-[6px] transition-colors cursor-pointer flex items-center justify-center border ${
                  termsActiveTab === 'privacy'
                    ? 'bg-[#161B24] text-white border-white/10'
                    : 'text-[#8E96A4] hover:text-white border-transparent'
                }`}
              >
                <span>Privacy Policy</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-1 space-y-3.5 text-xs text-slate-300 pr-2 leading-relaxed custom-scrollbar">
              {/* TAB 1: TERMS OF SERVICE */}
              {termsActiveTab === 'terms' && (
                <div className="space-y-3.5 text-xs text-slate-300">
                  <div className="p-2.5 rounded-lg bg-[#0E1117] border border-white/10 text-[11px] text-[#22C55E] font-semibold">
                    SERVICE AGREEMENT &amp; DIRECT LIVE FUNDED TERMS (Last Updated: November 2026)
                  </div>

                  <section className="space-y-1.5">
                    <h4 className="text-sm font-bold text-white">1. NATURE OF SERVICES</h4>
                    <p>
                      1.1. All accounts provided by Binaryfundedtrader operate within an institutional proprietary trading environment.
                    </p>
                    <p>
                      1.2. Funds visible in trading accounts represent allocated trading capital and do not constitute real-world bank deposits unless verified and processed through official payout channels.
                    </p>
                    <p>
                      1.3. We reserve the right to modify leverage, execution parameters, payout schedules, and asset availability to maintain market stability.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h4 className="text-sm font-bold text-white">2. PROHIBITED JURISDICTIONS &amp; AGE RESTRICTIONS</h4>
                    <p>
                      2.1. <strong>Age Requirement:</strong> Users must be at least 18 years old or the legal age of majority in their jurisdiction.
                    </p>
                    <p>
                      2.2. <strong>Restricted Territories:</strong> Services are not offered to citizens, residents, or tax entities of the United States of America, FATF-blacklisted jurisdictions, or sanctioned countries. Submitting false location data via VPN/Proxy will lead to immediate termination.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h4 className="text-sm font-bold text-white">3. COPY TRADING &amp; AFFILIATE COMPLIANCE</h4>
                    <p>
                      3.1. Master Copy Providers must maintain a verified minimum 60% Win Rate over a 90-day window.
                    </p>
                    <p>
                      3.2. Automated checks monitor affiliate referrals; self-referrals or abusive loops result in cancellation of affiliate balances.
                    </p>
                  </section>

                  <section className="space-y-1.5">
                    <h4 className="text-sm font-bold text-white">4. LIMITATION OF LIABILITY</h4>
                    <p>
                      4.1. Binaryfundedtrader shall not be held liable for trading losses, market slippage, internet latency, WebSocket disconnects, or third-party disruptions.
                    </p>
                    <p>
                      4.2. Trading derivatives and binary options involves substantial risk. Users accept complete personal responsibility for their capital allocations.
                    </p>
                  </section>
                </div>
              )}

              {/* TAB 2: KYC & AML POLICY */}
              {termsActiveTab === 'kyc_aml' && (
                <div className="space-y-3.5 text-xs text-slate-300">
                  <div className="p-2.5 rounded-lg bg-[#0E1117] border border-white/10 text-[11px] text-[#B8C0CC] font-semibold">
                    STRICT KYC (KNOW YOUR CUSTOMER) &amp; ANTI-MONEY LAUNDERING (AML) POLICY
                  </div>

                  <section className="space-y-2">
                    <h4 className="text-sm font-bold text-white">KYC &amp; AML COMPLIANCE GUIDELINES</h4>
                    <p>
                      2.1. <strong>Mandatory Identity Verification:</strong> All traders must pass Identity Verification (KYC) before requesting profit withdrawals.
                    </p>
                    <p>
                      2.2. <strong>Required Documents:</strong> Users must submit a valid Government-issued Photo ID along with Proof of Address issued within 90 days.
                    </p>
                    <p>
                      2.3. <strong>One Account &amp; Verification Rule:</strong> Each individual is permitted to verify only ONE identity profile.
                    </p>
                    <p>
                      2.4. <strong>Anti-Money Laundering (AML) Compliance:</strong> All crypto deposits and withdrawal wallet addresses must belong directly to the verified account holder.
                    </p>
                  </section>
                </div>
              )}

              {/* TAB 3: PRIVACY POLICY */}
              {termsActiveTab === 'privacy' && (
                <div className="space-y-3.5 text-xs text-slate-300">
                  <div className="p-2.5 rounded-lg bg-[#0E1117] border border-white/10 text-[11px] text-[#22C55E] font-semibold">
                    PRIVACY POLICY &amp; DATA PROTECTION REGULATION
                  </div>

                  <section className="space-y-2">
                    <h4 className="text-sm font-bold text-white">PRIVACY POLICY &amp; DATA PROTECTION</h4>
                    <p>
                      4.1. <strong>Data Collection:</strong> We collect essential personal data including email address, identity document details, and transaction logs solely for security, KYC compliance, and service delivery.
                    </p>
                    <p>
                      4.2. <strong>Data Security &amp; Encryption:</strong> All verification documents and transaction records are protected with Row-Level Security and encrypted cloud storage.
                    </p>
                    <p>
                      4.3. <strong>Third-Party Disclosure:</strong> We do not sell, rent, or trade personal user data to third parties.
                    </p>
                  </section>
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
              <span className="text-[11px] text-[#8E96A4] text-center sm:text-left">
                By clicking Accept &amp; Close, you acknowledge and agree to all policy sections.
              </span>
              <button
                type="button"
                data-testid="close-service-agreement-btn"
                onClick={() => {
                  setAgeAgreementChecked(true);
                  setShowTermsModal(false);
                }}
                className="w-full sm:w-auto px-4 h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] font-semibold text-xs cursor-pointer transition-colors"
              >
                Accept &amp; Close
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (isPageView) {
    return (
      <section className="py-10 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        <div className="relative w-full max-w-[420px] mx-auto">{cardContent}</div>
        {termsModalContent}
      </section>
    );
  }

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="auth-modal-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: MODAL_EASE }}
            onClick={onClose}
            className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 overflow-y-auto"
          >
            <div className="relative w-full max-w-[384px] sm:max-w-[400px] my-auto flex items-center justify-center">
              {cardContent}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {termsModalContent}
    </>
  );
};
