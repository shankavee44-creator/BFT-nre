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
  Eye,
  EyeOff,
  Check,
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
  apiCaptureReferralCode,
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

const MODAL_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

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
  const [showSignInPassword, setShowSignInPassword] = useState(false);
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [isEditingSignInRef, setIsEditingSignInRef] = useState(false);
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
    const urlRef =
      searchParams.get('ref') ||
      searchParams.get('referral_code') ||
      searchParams.get('affiliate') ||
      searchParams.get('r');

    const storedCookie = getCookie(COOKIE_NAME) || getStoredReferralCode();
    if (storedCookie) {
      setCookieValue(storedCookie);
    }

    const detectedCode = (urlRef || initialReferralCode || storedCookie || '').trim().toUpperCase();
    if (detectedCode && detectedCode.length >= 3) {
      setReferralCodeInput((prev) => prev.trim() || detectedCode);
      storeReferralCode(detectedCode);
      void apiCaptureReferralCode(detectedCode);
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
        sessionStorage.removeItem('bft_jwt_session');
      } else {
        sessionStorage.setItem('bft_jwt_session', jwtToken);
        localStorage.removeItem('bft_jwt_session');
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
        if (loginRes.requires2FA || loginRes.is2faRequired) {
          setTempUserId('');
          setPendingAuthUser({
            requiresServerLoginCode: true,
            email: cleanEmail,
            password,
            rememberMe,
          });
          setIs2faRequired(true);
          setTotpCode('');
          setAuthError(null);
          setIsSubmitting(false);
          return;
        }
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
      if (pendingAuthUser?.requiresServerLoginCode) {
        const loginWith2fa = await apiLoginWithPassword({
          email: pendingAuthUser.email || cleanEmail,
          password: pendingAuthUser.password || password,
          rememberMe: pendingAuthUser.rememberMe !== false,
          twoFactorCode: cleanCode,
        });
        if (!loginWith2fa.ok || !loginWith2fa.user) {
          setAuthError(loginWith2fa.error || 'Invalid 6-digit verification code.');
          setIsSubmitting(false);
          return;
        }
        completeNeonAuthSession({
          serverUser: loginWith2fa.user,
          serverAccounts: loginWith2fa.accounts || [],
          token: loginWith2fa.token || '',
          isNewRegistration: false,
        });
        return;
      }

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
    'w-full h-10 bg-[#12161f] border border-white/[0.11] rounded-lg text-[#F5F7FA] text-[13px] placeholder:text-[#667080] focus:outline-none focus:border-[#18C17B]/75 focus:ring-1 focus:ring-[#18C17B]/25 transition-colors';

  const labelClassName = 'block text-[11.5px] font-medium text-[#A8B1BE] mb-1.5';

  const renderCustomCheckbox = (params: {
    checked: boolean;
    onChange: (next: boolean) => void;
    testId?: string;
    label: React.ReactNode;
  }) => (
    <label className="flex items-start gap-2.5 cursor-pointer select-none leading-snug group">
      <span className="relative mt-[1px] inline-flex items-center justify-center shrink-0">
        <input
          type="checkbox"
          data-testid={params.testId}
          checked={params.checked}
          onChange={(e) => params.onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span
          className={`w-[16px] h-[16px] rounded-[4px] border flex items-center justify-center transition-colors ${
            params.checked
              ? 'bg-[#18C17B] border-[#18C17B] text-[#05140C]'
              : 'bg-[#12161f] border-white/[0.18] group-hover:border-white/35 text-transparent'
          }`}
        >
          <Check className="w-3 h-3 stroke-[3]" />
        </span>
      </span>
      <span className="text-[11.5px] text-[#98A1AF] group-hover:text-[#C5CDD9] transition-colors">
        {params.label}
      </span>
    </label>
  );

  const handleReferralInputChange = (raw: string) => {
    const nextVal = raw.toUpperCase();
    setReferralCodeInput(nextVal);
    if (nextVal.trim().length >= 3) {
      storeReferralCode(nextVal);
      setCookieValue(nextVal);
    }
  };

  const displayRefCode = (referralCodeInput || cookieValue || '').trim().toUpperCase();

  const cardContent = (
    <motion.div
      data-testid="auth-modal-card"
      role={isPageView ? undefined : 'dialog'}
      aria-modal={isPageView ? undefined : true}
      aria-labelledby="auth-modal-heading"
      initial={isPageView ? false : { opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={isPageView ? undefined : { opacity: 0, y: 10, scale: 0.97 }}
      transition={{ duration: 0.26, ease: MODAL_EASE }}
      onClick={(e) => e.stopPropagation()}
      className={`relative z-10 w-full ${
        isPageView ? 'max-w-[500px] mx-auto' : 'max-w-[440px] sm:max-w-[500px]'
      } rounded-2xl bg-[#0c0f15] border border-[#7dd3fc]/[0.18] auth-ice-blue-card px-5 py-5 sm:px-7 sm:py-6 my-auto max-h-[92dvh] overflow-y-auto custom-scrollbar font-sans will-change-[transform,opacity]`}
    >
      {/* Top Brand Bar + Close */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <BftLogo
            imgClassName="h-7 w-auto shrink-0"
            testId="auth-bft-logo"
            alt="Binaryfundedtrader Logo"
          />
          <span className="font-display text-[17px] font-bold tracking-tight text-white truncate">
            Binaryfundedtrader
          </span>
        </div>
        {!isPageView && (
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8E96A4] hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors shrink-0"
            aria-label="Close modal"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        )}
      </div>

      {/* Minimalist Underline Tabs: Sign In | Register */}
      {!is2faRequired && (
        <div className="grid grid-cols-2 border-b border-white/[0.09] mb-5 text-[13.5px] font-medium">
          <button
            type="button"
            data-testid="auth-tab-email-signin"
            onClick={() => {
              setAuthTab('email_signin');
              setAuthError(null);
            }}
            className={`relative pb-3 pt-1 transition-colors cursor-pointer flex items-center justify-center gap-2 ${
              authTab === 'email_signin'
                ? 'text-white'
                : 'text-[#848D9C] hover:text-[#CBD2DC]'
            }`}
          >
            <Mail className="w-4 h-4" />
            <span>Sign In</span>
            {authTab === 'email_signin' && (
              <motion.span
                layoutId="bft-auth-tab-indicator"
                transition={{ duration: 0.2, ease: MODAL_EASE }}
                className="absolute inset-x-0 -bottom-[1px] h-[2px] bg-[#18C17B] rounded-full"
              />
            )}
          </button>

          <button
            type="button"
            data-testid="auth-tab-email-signup"
            onClick={() => {
              setAuthTab('email_signup');
              setAuthError(null);
            }}
            className={`relative pb-3 pt-1 transition-colors cursor-pointer flex items-center justify-center gap-2 ${
              authTab === 'email_signup'
                ? 'text-white'
                : 'text-[#848D9C] hover:text-[#CBD2DC]'
            }`}
          >
            <User className="w-4 h-4" />
            <span>Register</span>
            {authTab === 'email_signup' && (
              <motion.span
                layoutId="bft-auth-tab-indicator"
                transition={{ duration: 0.2, ease: MODAL_EASE }}
                className="absolute inset-x-0 -bottom-[1px] h-[2px] bg-[#18C17B] rounded-full"
              />
            )}
          </button>
        </div>
      )}

      {/* Heading + Encrypted Badge */}
      <div className="mb-4">
        <div className="flex items-center justify-between gap-3">
          <h3
            id="auth-modal-heading"
            className="font-display text-[19px] sm:text-[21px] font-bold text-white tracking-tight leading-snug"
          >
            {is2faRequired
              ? 'Verify Your Identity'
              : authTab === 'email_signin'
              ? 'Sign In to Your Account'
              : 'Create Trading Account'}
          </h3>
          <span
            data-testid="bft-auth-badge"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#18C17B]/[0.07] border border-[#18C17B]/25 text-[11px] font-medium text-[#2AD18D] shrink-0"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#18C17B]" />
            <span>{is2faRequired ? '2FA Check' : 'Encrypted'}</span>
          </span>
        </div>
        <p className="text-[12.5px] text-[#8A93A2] mt-1 leading-snug">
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
          className="mb-3.5 p-2.5 rounded-lg bg-amber-500/[0.08] border border-amber-500/30 flex items-start gap-2 text-[11px] text-amber-200/95"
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
          className="mb-3.5 p-2.5 rounded-lg bg-rose-500/[0.08] border border-rose-500/30 flex items-start gap-2 text-[12px] text-rose-300"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span className="leading-snug">{regularAuthError}</span>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
        {/* FORM MODE 1: EMAIL & PASSWORD SIGN IN (Matches Reference Image 2) */}
        {authTab === 'email_signin' && !is2faRequired && (
          <motion.form
            key="signin-form"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: MODAL_EASE }}
            onSubmit={handleEmailSignIn}
            className="space-y-3.5"
          >
            <div>
              <label htmlFor="signin-email" className={labelClassName}>
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#6E7787] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="signin-email"
                  data-testid="signin-email-input"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="trader@domain.com"
                  className={`${inputClassName} pl-9 pr-3`}
                />
              </div>
            </div>

            <div>
              <label htmlFor="signin-password" className={labelClassName}>
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#6E7787] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="signin-password"
                  data-testid="signin-password-input"
                  type={showSignInPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className={`${inputClassName} pl-9 pr-10`}
                />
                <button
                  type="button"
                  onClick={() => setShowSignInPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#7D8696] hover:text-white transition-colors cursor-pointer"
                  aria-label={showSignInPassword ? 'Hide password' : 'Show password'}
                >
                  {showSignInPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Keep me signed in + Compact Referral Code Badge/Input */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
              {renderCustomCheckbox({
                checked: rememberMe,
                onChange: setRememberMe,
                label: 'Keep me signed in',
              })}

              {isEditingSignInRef ? (
                <div className="relative w-full sm:w-[196px]">
                  <Gift className="w-3.5 h-3.5 text-[#18C17B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-referral-code"
                    data-testid="auth-referral-input"
                    type="text"
                    autoFocus
                    value={referralCodeInput}
                    onChange={(e) => handleReferralInputChange(e.target.value)}
                    onBlur={() => setIsEditingSignInRef(false)}
                    placeholder="BFT-XXXXXX"
                    className="w-full h-9 pl-8 pr-2.5 bg-[#12161f] border border-[#18C17B]/45 rounded-lg text-white font-mono text-[11.5px] placeholder:text-[#667080] focus:outline-none"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="signin-referral-toggle-btn"
                  onClick={() => setIsEditingSignInRef(true)}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#12161f] hover:bg-[#171c27] border border-white/[0.10] hover:border-white/[0.18] transition-colors text-left cursor-pointer shrink-0 max-w-full"
                >
                  <Gift className="w-4 h-4 text-[#7D8696] shrink-0" />
                  <div className="min-w-0 leading-tight">
                    <div className="text-[11px] font-semibold text-[#E5E9F0] font-mono truncate">
                      {displayRefCode ? `Referral: ${displayRefCode}` : 'Add Referral Code'}
                    </div>
                    <div className="text-[9.5px] text-[#788292]">
                      Referral Code (Optional)
                    </div>
                  </div>
                </button>
              )}
            </div>

            {sponsorValidation.valid && sponsorValidation.sponsor && (
              <div className="flex items-center justify-between text-[11px] text-[#2AD18D] px-0.5">
                <span className="truncate">Sponsor: {sponsorValidation.sponsor.name}</span>
                {cookieValue && (
                  <span className="inline-flex items-center gap-1 text-[10px] text-[#7D8696] font-mono">
                    <Cookie className="w-3 h-3" />
                    <span>30d Cookie</span>
                  </span>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              data-testid="signin-submit-btn"
              className="w-full h-11 rounded-lg bg-[#18C17B] hover:bg-[#14A86B] active:scale-[0.995] disabled:opacity-50 text-[#04140B] font-semibold text-[14px] cursor-pointer transition-[background-color,transform,opacity] flex items-center justify-center gap-2 mt-1"
            >
              <span>{isSubmitting ? 'Verifying...' : 'Sign In'}</span>
              <ArrowRight className="w-4 h-4 stroke-[2.25]" />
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
            className="space-y-3.5"
          >
            <div
              data-testid="signin-2fa-card"
              className="p-3 rounded-lg bg-[#12161f] border border-white/[0.10] text-center space-y-1.5"
            >
              <div className="w-9 h-9 mx-auto rounded-lg bg-[#18C17B]/10 border border-[#18C17B]/25 flex items-center justify-center text-[#18C17B]">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <h4 className="text-[13px] font-semibold text-white">
                Two-Factor Authentication Required
              </h4>
              <p className="text-[11.5px] text-[#8A93A2] leading-snug">
                Enter the 6-digit code sent to <strong className="text-white">{email}</strong> or from Google Authenticator:
              </p>
              {dispatchedEmailOtp && (
                <div
                  data-testid="signin-2fa-email-otp-banner"
                  className="mt-1 p-2 rounded-lg bg-[#18C17B]/10 border border-[#18C17B]/25 text-left flex items-center justify-between gap-2"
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
                    className="px-2 py-1 rounded-md bg-[#18C17B]/20 hover:bg-[#18C17B]/30 border border-[#18C17B]/40 text-emerald-200 text-[10px] font-semibold uppercase shrink-0 cursor-pointer"
                  >
                    Use Code
                  </button>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="signin-2fa"
                className="text-[11.5px] font-medium text-[#A8B1BE] mb-1.5 flex items-center justify-between"
              >
                <span className="flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-[#18C17B]" />
                  <span>6-Digit Verification Code</span>
                </span>
                <span className="text-[10.5px] text-[#8A93A2] font-mono tabular-nums">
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
                className="w-full h-11 px-3 bg-[#12161f] border border-white/[0.11] rounded-lg text-white text-center font-mono text-base font-bold tracking-[0.45em] focus:outline-none focus:border-[#18C17B]/75 focus:ring-1 focus:ring-[#18C17B]/25 transition-colors"
              />
              {pendingAuthUser?.hasTotpConfigured && (
                <div className="flex items-center justify-between mt-1.5 text-[11px]">
                  <span className="text-[#8A93A2]">Valid for 10 minutes</span>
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
                    className="text-[#18C17B] hover:text-emerald-400 font-medium cursor-pointer"
                  >
                    Resend OTP
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2 pt-0.5">
              <button
                type="submit"
                disabled={isSubmitting || totpCode.length !== 6}
                data-testid="signin-2fa-submit-btn"
                className="w-full h-11 rounded-lg bg-[#18C17B] hover:bg-[#14A86B] disabled:opacity-45 text-[#04140B] font-semibold text-[14px] cursor-pointer transition-colors flex items-center justify-center gap-2"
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
                className="w-full h-9 rounded-lg bg-transparent hover:bg-white/[0.04] text-[#8A93A2] hover:text-white text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </button>
            </div>
          </motion.form>
        )}

        {/* FORM MODE 2: EMAIL & PASSWORD REGISTER (Matches Reference Image 1) */}
        {authTab === 'email_signup' && (
          <motion.form
            key="signup-form"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: MODAL_EASE }}
            onSubmit={handleEmailSignUp}
            className="space-y-3.5"
          >
            {/* Clean 2-Column Desktop Grid (Stacks cleanly on mobile) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="signup-fullname" className={labelClassName}>
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#6E7787] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="signup-fullname"
                    data-testid="signup-fullname-input"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Jordan Vance"
                    className={`${inputClassName} pl-9 pr-3`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="signup-email" className={labelClassName}>
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#6E7787] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="signup-email"
                    data-testid="signup-email-input"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="trader@domain.com"
                    className={`${inputClassName} pl-9 pr-3`}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="signup-password" className={labelClassName}>
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#6E7787] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="signup-password"
                    data-testid="signup-password-input"
                    type={showSignUpPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 6 characters"
                    className={`${inputClassName} pl-9 pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignUpPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#7D8696] hover:text-white transition-colors cursor-pointer"
                    aria-label={showSignUpPassword ? 'Hide password' : 'Show password'}
                  >
                    {showSignUpPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="auth-referral-code" className={labelClassName}>
                  Referral Code (Optional)
                </label>
                <div className="relative">
                  <Gift className="w-4 h-4 text-[#6E7787] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-referral-code"
                    data-testid="auth-referral-input"
                    type="text"
                    value={referralCodeInput}
                    onChange={(e) => handleReferralInputChange(e.target.value)}
                    placeholder="BFT-XXXXXX"
                    className={`${inputClassName} pl-9 pr-3 font-mono text-[12.5px]`}
                  />
                </div>
              </div>
            </div>

            {effectiveCodeForLookup && uplineChain.level1 && (
              <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono">
                <div className="px-2 py-1 rounded-md bg-[#12161f] border border-white/[0.08]">
                  <div className="text-[#18C17B] font-semibold">L1 · 10%</div>
                  <div className="text-white truncate">{uplineChain.level1.name}</div>
                </div>
                <div className="px-2 py-1 rounded-md bg-[#12161f] border border-white/[0.08]">
                  <div className="text-[#A8B1BE] font-semibold">L2 · 5%</div>
                  <div className="text-[#A8B1BE] truncate">
                    {uplineChain.level2 ? uplineChain.level2.name : 'Direct'}
                  </div>
                </div>
                <div className="px-2 py-1 rounded-md bg-[#12161f] border border-white/[0.08]">
                  <div className="text-[#A8B1BE] font-semibold">L3 · 8%</div>
                  <div className="text-[#A8B1BE] truncate">
                    {uplineChain.level3 ? uplineChain.level3.name : 'Direct'}
                  </div>
                </div>
              </div>
            )}

            {/* Compact Compliance Checkboxes + Keep me signed in */}
            <div className="space-y-2 pt-0.5">
              {renderCustomCheckbox({
                checked: ageAgreementChecked,
                onChange: setAgeAgreementChecked,
                testId: 'age-terms-checkbox',
                label: (
                  <>
                    I am 18+ and accept the{' '}
                    <button
                      type="button"
                      data-testid="open-service-agreement-link"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setShowTermsModal(true);
                      }}
                      className="text-[#2AD18D] hover:text-emerald-300 underline underline-offset-2 font-medium cursor-pointer inline"
                    >
                      Service Agreement
                    </button>
                    .
                  </>
                ),
              })}

              {renderCustomCheckbox({
                checked: usTaxResidentChecked,
                onChange: setUsTaxResidentChecked,
                testId: 'us-tax-resident-checkbox',
                label: 'I confirm I am not a US citizen or resident for tax purposes.',
              })}

              {renderCustomCheckbox({
                checked: rememberMe,
                onChange: setRememberMe,
                label: 'Keep me signed in',
              })}
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !ageAgreementChecked || !usTaxResidentChecked}
              data-testid="signup-submit-btn"
              className="w-full h-11 rounded-lg bg-[#18C17B] hover:bg-[#14A86B] active:scale-[0.995] disabled:opacity-65 disabled:hover:bg-[#18C17B] text-[#04140B] font-semibold text-[14px] cursor-pointer disabled:cursor-not-allowed transition-[background-color,transform,opacity] flex items-center justify-center gap-2 mt-1"
            >
              <span>{isSubmitting ? 'Creating Account...' : 'Create Account'}</span>
              <ArrowRight className="w-4 h-4 stroke-[2.25]" />
            </button>
          </motion.form>
        )}
      </AnimatePresence>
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
            className="relative w-full max-w-2xl max-h-[86vh] rounded-2xl bg-[#090b0f] border border-white/10 shadow-none sm:shadow-[0_24px_64px_rgba(0,0,0,0.9)] p-4 sm:p-5 text-slate-200 font-sans flex flex-col my-auto"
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
        <div className="relative w-full max-w-[500px] mx-auto">
          <div aria-hidden="true" className="auth-ice-blue-aura" />
          <div aria-hidden="true" className="auth-ice-blue-aura-rim" />
          {cardContent}
        </div>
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
            transition={{ duration: 0.26, ease: MODAL_EASE }}
            onClick={onClose}
            className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-4 bg-black/78 overflow-y-auto will-change-[opacity]"
          >
            <div className="relative w-full max-w-[440px] sm:max-w-[500px] my-auto flex items-center justify-center">
              <motion.div
                aria-hidden="true"
                data-testid="auth-ice-blue-aura"
                initial={{ opacity: 0, scale: 0.88 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.36, ease: MODAL_EASE }}
                className="pointer-events-none absolute inset-0"
              >
                <div className="auth-ice-blue-aura" />
                <div className="auth-ice-blue-aura-rim" />
              </motion.div>
              {cardContent}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {termsModalContent}
    </>
  );
};
