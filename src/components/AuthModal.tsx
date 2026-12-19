import React, { useState, useEffect } from 'react';
import {
  X,
  Mail,
  User,
  ArrowRight,
  Gift,
  AlertCircle,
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
import { isTwoFactorEnabledOnProfile } from '../utils/authOtpLogic';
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
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Registration Compliance Checkboxes & Terms Modal State
  const [ageAgreementChecked, setAgeAgreementChecked] = useState(false);
  const [usTaxResidentChecked, setUsTaxResidentChecked] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [termsActiveTab, setTermsActiveTab] = useState<'terms' | 'kyc_aml' | 'privacy'>('terms');

  useEffect(() => {
    if (isOpen || isPageView) {
      if (initialMode === 'register') setAuthTab('email_signup');
      else setAuthTab('email_signin');
      setIs2faRequired(false);
    }
  }, [initialMode, isOpen, isPageView]);

  useEffect(() => {
    if (isOpen || isPageView) {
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
    }
  }, [isOpen, isPageView, initialReferralCode]);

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

  if (!isOpen && !isPageView) return null;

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
        setAuthError(loginRes.error || 'Invalid email or password.');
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
      setAuthError(err?.message || 'An error occurred during sign-in.');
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
        setAuthError(
          registerRes.error ||
            registerRes.message ||
            (registerRes.status
              ? `Registration failed (HTTP ${registerRes.status}). Please try again.`
              : 'Registration failed. Please try again.')
        );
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
      setAuthError(err?.message || 'An unexpected error occurred during registration.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const cardContent = (
    <div
      data-testid="auth-modal-card"
      className={`relative w-full ${
        isPageView ? 'max-w-[440px] mx-auto' : 'max-w-[388px] sm:max-w-[408px]'
      } rounded-2xl bg-[#11141A] border border-sky-200/20 p-4 sm:p-5 my-auto auth-ice-blue-card animate-auth-modal-pop max-h-[92dvh] overflow-y-auto custom-scrollbar font-sans`}
    >
      {/* Compact Brand Bar + Close */}
      <div className="flex items-center justify-between mb-3.5">
        <div className="flex items-center gap-2">
          <BftLogo
            imgClassName="h-7 w-auto"
            testId="auth-bft-logo"
            alt="Binaryfundedtrader Logo"
          />
          <span className="font-display text-sm font-bold tracking-tight text-white">
            Binaryfundedtrader
          </span>
        </div>
        {!isPageView && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#9BA3AF] hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Compact Segmented Tabs: Sign In | Register */}
      {!is2faRequired && (
        <div className="flex bg-[#07080A] border border-white/[0.08] p-1 rounded-xl mb-3.5 text-xs font-semibold">
          <button
            type="button"
            data-testid="auth-tab-email-signin"
            onClick={() => {
              setAuthTab('email_signin');
              setAuthError(null);
            }}
            className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
              authTab === 'email_signin'
                ? 'bg-[#171B23] text-white border border-white/[0.1]'
                : 'text-[#9BA3AF] hover:text-white'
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
            className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
              authTab === 'email_signup'
                ? 'bg-[#171B23] text-white border border-white/[0.1]'
                : 'text-[#9BA3AF] hover:text-white'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>Register</span>
          </button>
        </div>
      )}

      {/* Compact Title & Subtitle */}
      <div className="mb-3.5">
        <div className="flex items-center gap-1.5 mb-1">
          <span
            data-testid="bft-auth-badge"
            className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300"
          >
            <ShieldCheck className="w-3 h-3" />
            <span>
              {is2faRequired ? 'Two-Factor Verification' : 'Encrypted Session'}
            </span>
          </span>
        </div>
        <h3 className="font-display text-lg font-bold text-white tracking-tight leading-snug">
          {is2faRequired
            ? 'Verify Your Identity'
            : authTab === 'email_signin'
            ? 'Sign In to Your Account'
            : 'Create Trading Account'}
        </h3>
        <p className="text-[11.5px] text-[#9BA3AF] mt-0.5 leading-snug">
          {is2faRequired
            ? 'Enter the 6-digit security code to continue to the trading chart.'
            : authTab === 'email_signin'
            ? 'Access your trading terminal and funded accounts.'
            : 'Register to launch the live OTC trading chart immediately.'}
        </p>
      </div>

      {/* Error Alert Box */}
      {authError && (
        <div
          data-testid="auth-error-banner"
          className="mb-3 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2 text-[11.5px] text-rose-300"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span className="leading-snug">{authError}</span>
        </div>
      )}

      {/* FORM MODE 1: EMAIL & PASSWORD SIGN IN */}
      {authTab === 'email_signin' && !is2faRequired && (
        <form onSubmit={handleEmailSignIn} className="space-y-2.5 mb-3">
          <div>
            <label
              htmlFor="signin-email"
              className="block text-[11px] font-medium text-slate-300 mb-1 flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5 text-[#9BA3AF]" />
              <span>Email Address</span>
            </label>
            <input
              id="signin-email"
              data-testid="signin-email-input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="trader@domain.com"
              className="w-full px-3 py-2 bg-[#07080A] border border-white/[0.1] rounded-xl text-white text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-sky-300/60 transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="signin-password"
              className="block text-[11px] font-medium text-slate-300 mb-1 flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5 text-[#9BA3AF]" />
              <span>Password</span>
            </label>
            <input
              id="signin-password"
              data-testid="signin-password-input"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full px-3 py-2 bg-[#07080A] border border-white/[0.1] rounded-xl text-white text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-sky-300/60 transition-colors"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            data-testid="signin-submit-btn"
            className="w-full py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-60 text-[#05120A] font-bold text-[13px] cursor-pointer transition-colors flex items-center justify-center gap-1.5 mt-1"
          >
            <span>{isSubmitting ? 'Verifying...' : 'Sign In'}</span>
            <ArrowRight className="w-4 h-4 stroke-[2.5]" />
          </button>
        </form>
      )}

      {/* FORM MODE 1B: 2FA VERIFICATION */}
      {authTab === 'email_signin' && is2faRequired && (
        <form onSubmit={handleVerify2fa} className="space-y-3 mb-2">
          <div
            data-testid="signin-2fa-card"
            className="p-3 rounded-xl bg-[#07080A] border border-white/[0.08] text-center space-y-1.5"
          >
            <div className="w-9 h-9 mx-auto rounded-lg bg-sky-400/10 border border-sky-300/25 flex items-center justify-center text-sky-300">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h4 className="text-xs font-bold text-white">
              Two-Factor Authentication Required
            </h4>
            <p className="text-[11px] text-[#9BA3AF] leading-snug">
              Enter the 6-digit code sent to <strong className="text-white">{email}</strong> or from Google Authenticator:
            </p>
            {dispatchedEmailOtp && (
              <div
                data-testid="signin-2fa-email-otp-banner"
                className="mt-1.5 p-2 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/25 text-left flex items-center justify-between gap-2"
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
              className="block text-[11px] font-medium text-slate-300 mb-1 flex items-center justify-between"
            >
              <span className="flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-sky-300" />
                <span>6-Digit Verification Code</span>
              </span>
              <span className="text-[10px] text-[#9BA3AF] font-mono">{totpCode.length}/6</span>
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
              className="w-full px-3 py-2.5 bg-[#07080A] border border-white/[0.12] rounded-xl text-white text-center font-mono text-lg font-bold tracking-[0.45em] focus:outline-none focus:border-sky-300/60"
            />
            <div className="flex items-center justify-between mt-1.5 text-[11px]">
              <span className="text-[#9BA3AF]">Valid for 10 minutes</span>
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
                className="text-sky-300 hover:underline font-semibold cursor-pointer"
              >
                Resend OTP
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5 pt-1">
            <button
              type="submit"
              disabled={isSubmitting || totpCode.length !== 6}
              data-testid="signin-2fa-submit-btn"
              className="w-full py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-[#05120A] font-bold text-[13px] cursor-pointer transition-colors flex items-center justify-center gap-1.5"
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
              className="w-full py-2 rounded-lg bg-transparent hover:bg-white/[0.04] text-[#9BA3AF] hover:text-white text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Sign In</span>
            </button>
          </div>
        </form>
      )}

      {/* FORM MODE 2: EMAIL & PASSWORD REGISTER / SIGN UP */}
      {authTab === 'email_signup' && (
        <form onSubmit={handleEmailSignUp} className="space-y-2.5 mb-3">
          <div>
            <label
              htmlFor="signup-fullname"
              className="block text-[11px] font-medium text-slate-300 mb-1 flex items-center gap-1.5"
            >
              <User className="w-3.5 h-3.5 text-[#9BA3AF]" />
              <span>Full Name</span>
            </label>
            <input
              id="signup-fullname"
              data-testid="signup-fullname-input"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Jordan Vance"
              className="w-full px-3 py-2 bg-[#07080A] border border-white/[0.1] rounded-xl text-white text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-sky-300/60 transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="signup-email"
              className="block text-[11px] font-medium text-slate-300 mb-1 flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5 text-[#9BA3AF]" />
              <span>Email Address</span>
            </label>
            <input
              id="signup-email"
              data-testid="signup-email-input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="trader@domain.com"
              className="w-full px-3 py-2 bg-[#07080A] border border-white/[0.1] rounded-xl text-white text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-sky-300/60 transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="signup-password"
              className="block text-[11px] font-medium text-slate-300 mb-1 flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5 text-[#9BA3AF]" />
              <span>Password</span>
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
              className="w-full px-3 py-2 bg-[#07080A] border border-white/[0.1] rounded-xl text-white text-[13px] placeholder:text-slate-500 focus:outline-none focus:border-sky-300/60 transition-colors"
            />
          </div>

          {/* Mandatory Compliance Checkboxes */}
          <div className="space-y-1.5 pt-0.5 text-[11px] text-[#9BA3AF]">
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
                  className="text-sky-300 underline hover:text-sky-200 font-semibold cursor-pointer inline-block"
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
            className="w-full py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-[#05120A] font-bold text-[13px] cursor-pointer transition-colors flex items-center justify-center gap-1.5 mt-1"
          >
            <span>{isSubmitting ? 'Creating Account...' : 'Create Account'}</span>
            <ArrowRight className="w-4 h-4 stroke-[2.5]" />
          </button>
        </form>
      )}

      {/* Compact Sponsor Referral Code Input */}
      <div className="mb-2.5 p-2.5 rounded-xl bg-[#07080A] border border-white/[0.08] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="auth-referral-code"
            className="text-[10.5px] font-medium text-slate-300 flex items-center gap-1"
          >
            <Gift className="w-3 h-3 text-[#22C55E]" />
            <span>Referral Code (Optional)</span>
          </label>
          <span className="text-[10px] text-[#9BA3AF] flex items-center gap-1">
            <Cookie className="w-3 h-3 text-[#9BA3AF]" />
            {cookieValue ? cookieValue : '30d Cookie'}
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
          className="w-full px-2.5 py-1.5 bg-[#11141A] border border-white/[0.08] rounded-lg text-white font-mono text-xs focus:outline-none focus:border-sky-300/60"
          placeholder="Optional sponsor code"
        />

        {effectiveCodeForLookup && uplineChain.level1 && (
          <div className="pt-1.5 border-t border-white/[0.08] grid grid-cols-3 gap-1.5 text-[10px] font-mono">
            <div className="p-1 rounded bg-[#11141A] border border-white/[0.08]">
              <div className="text-[#22C55E] font-semibold">L1</div>
              <div className="text-white truncate">{uplineChain.level1.name}</div>
            </div>
            <div className="p-1 rounded bg-[#11141A] border border-white/[0.08]">
              <div className="text-slate-300 font-semibold">L2</div>
              <div className="text-slate-300 truncate">
                {uplineChain.level2 ? uplineChain.level2.name : 'Direct'}
              </div>
            </div>
            <div className="p-1 rounded bg-[#11141A] border border-white/[0.08]">
              <div className="text-slate-300 font-semibold">L3</div>
              <div className="text-slate-300 truncate">
                {uplineChain.level3 ? uplineChain.level3.name : 'Direct'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Compact Session Toggle */}
      <div className="flex items-center justify-between text-[11px]">
        <label className="flex items-center gap-2 text-[#9BA3AF] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="rounded accent-[#22C55E] cursor-pointer"
          />
          <span>Keep me signed in</span>
        </label>
        {sponsorValidation.valid && sponsorValidation.sponsor && (
          <span className="text-[10px] text-[#22C55E]">
            Sponsor: {sponsorValidation.sponsor.name}
          </span>
        )}
      </div>
    </div>
  );

  const termsModalContent = showTermsModal && (
    <div
      data-testid="service-agreement-modal"
      className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 bg-black/85 overflow-y-auto"
    >
      <div className="relative w-full max-w-2xl max-h-[88vh] rounded-2xl bg-[#11141A] border border-sky-200/20 p-4 sm:p-6 text-slate-200 font-sans auth-ice-blue-card animate-auth-modal-pop flex flex-col my-auto">
        <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2 text-[#22C55E]">
            <ShieldCheck className="w-5 h-5 shrink-0" />
            <h3 className="text-xs sm:text-sm font-bold text-white">
              Binaryfundedtrader — Legal Compliance &amp; Policies
            </h3>
          </div>
          <button
            type="button"
            data-testid="close-service-agreement-btn-x"
            onClick={() => setShowTermsModal(false)}
            className="p-1.5 rounded-lg text-[#9BA3AF] hover:text-white hover:bg-white/5 cursor-pointer transition-colors"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher: Terms of Service | KYC & AML Policy | Privacy Policy */}
        <div className="flex bg-[#07080A] border border-white/[0.08] p-1 rounded-xl my-3 text-[11px] font-semibold shrink-0">
          <button
            type="button"
            data-testid="terms-tab-terms"
            onClick={() => setTermsActiveTab('terms')}
            className={`flex-1 py-2 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1 ${
              termsActiveTab === 'terms'
                ? 'bg-[#171B23] text-white border border-white/[0.1]'
                : 'text-[#9BA3AF] hover:text-white'
            }`}
          >
            <span>Terms of Service</span>
          </button>

          <button
            type="button"
            data-testid="terms-tab-kyc"
            onClick={() => setTermsActiveTab('kyc_aml')}
            className={`flex-1 py-2 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1 ${
              termsActiveTab === 'kyc_aml'
                ? 'bg-[#171B23] text-white border border-white/[0.1]'
                : 'text-[#9BA3AF] hover:text-white'
            }`}
          >
            <span>KYC &amp; AML Policy</span>
          </button>

          <button
            type="button"
            data-testid="terms-tab-privacy"
            onClick={() => setTermsActiveTab('privacy')}
            className={`flex-1 py-2 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1 ${
              termsActiveTab === 'privacy'
                ? 'bg-[#171B23] text-white border border-white/[0.1]'
                : 'text-[#9BA3AF] hover:text-white'
            }`}
          >
            <span>Privacy Policy</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-2 space-y-4 text-xs text-slate-300 pr-2 leading-relaxed">
          {/* TAB 1: TERMS OF SERVICE */}
          {termsActiveTab === 'terms' && (
            <div className="space-y-4 text-xs text-slate-300">
              <div className="p-2.5 rounded-xl bg-[#07080A] border border-white/[0.08] text-[11px] text-[#22C55E] font-semibold">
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
            <div className="space-y-4 text-xs text-slate-300">
              <div className="p-2.5 rounded-xl bg-[#07080A] border border-white/[0.08] text-[11px] text-sky-300 font-semibold">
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
            <div className="space-y-4 text-xs text-slate-300">
              <div className="p-2.5 rounded-xl bg-[#07080A] border border-white/[0.08] text-[11px] text-[#22C55E] font-semibold">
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

        <div className="pt-3 border-t border-white/[0.08] flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-[#9BA3AF] text-center sm:text-left">
            By clicking Accept &amp; Close, you acknowledge and agree to all policy sections.
          </span>
          <button
            type="button"
            data-testid="close-service-agreement-btn"
            onClick={() => {
              setAgeAgreementChecked(true);
              setShowTermsModal(false);
            }}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] font-bold text-xs cursor-pointer transition-colors"
          >
            Accept &amp; Close
          </button>
        </div>
      </div>
    </div>
  );

  if (isPageView) {
    return (
      <section className="py-10 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        <div className="relative w-full max-w-[440px] mx-auto">
          <div aria-hidden="true" className="auth-ice-blue-aura animate-auth-glow" />
          {cardContent}
        </div>
        {termsModalContent}
      </section>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 overflow-y-auto">
      <div className="relative w-full max-w-[388px] sm:max-w-[408px] my-auto flex items-center justify-center">
        <div aria-hidden="true" className="auth-ice-blue-aura animate-auth-glow" />
        {cardContent}
      </div>
      {termsModalContent}
    </div>
  );
};
