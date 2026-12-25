import React, { useEffect, useState } from 'react';
import { ScopedErrorBoundary } from './ScopedErrorBoundary';
import { motion, AnimatePresence } from 'motion/react';
import { QRCodeSVG } from 'qrcode.react';
import {
  User,
  Camera,
  Check,
  Copy,
  Lock,
  ShieldCheck,
  UploadCloud,
  CreditCard,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ArrowRight,
  Trash2,
  Pencil,
  HelpCircle,
} from 'lucide-react';
import { KYCDocumentType, UserProfile } from '../types';
import { BUILTIN_AVATARS, SUPPORTED_COUNTRIES } from '../utils/storage';
import {
  formatKycStatusBadgeText,
  normalizeKycStatus,
  requiresDualSidedUpload,
  resolveProfileSecuritySummary,
  resolveProfileVerificationBadge,
} from '../utils/kycVerification';
import {
  compressAvatarFileToDataUrl,
  loadCustomAvatarBackup,
  resolveCustomAvatarUrl,
} from '../utils/profileAvatar';
import { resolveUserNumericId } from '../utils/p2pTransfer';
import { apiDeleteAccount } from '../utils/apiClient';
import { DeleteAccountModal } from './DeleteAccountModal';
import { ProfileTimezoneCard } from './ProfileTimezoneCard';
import { dispatchOpenOnboardingTour } from '../utils/onboardingTour';

export interface ProfileKycViewProps {
  userProfile: UserProfile;
  isProfileLoading?: boolean;
  activeStep: 1 | 2;
  onStepChange: (step: 1 | 2) => void;
  fullName: string;
  onChangeFullName: (v: string) => void;
  address: string;
  onChangeAddress: (v: string) => void;
  dateOfBirth: string;
  onChangeDateOfBirth: (v: string) => void;
  country: string;
  onChangeCountry: (v: string) => void;
  phone: string;
  onChangePhone: (v: string) => void;
  isProfileLocked: boolean;
  isSavingDetails: boolean;
  profileErrorMessage: string | null;
  profileSaveMessage: string | null;
  onSubmitPersonalDetails: (e: React.FormEvent) => void;
  onSavePersonalDraft?: () => void;
  docType: KYCDocumentType;
  onChangeDocType: (v: KYCDocumentType) => void;
  documentNumber: string;
  onChangeDocumentNumber: (v: string) => void;
  frontFileName: string;
  backFileName: string;
  selfieFileName: string;
  onSelectFrontFile: (file: File) => void;
  onSelectBackFile: (file: File) => void;
  onSelectSelfieFile: (file: File) => void;
  isUploadingKyc: boolean;
  kycFeedbackError: string | null;
  kycFeedbackSuccess: string | null;
  onSubmitKyc: (e: React.FormEvent) => void;
  onUpdateAvatar: (avatarDataUrl: string | '') => Promise<void> | void;
  onNavigateSubTab?: (tab: 'accounts' | 'profile' | 'kyc' | 'affiliate') => void;
  embeddedInDashboard?: boolean;
  twoFactorEnabled?: boolean;
  twoFactorSetupState?: 'idle' | 'generating' | 'verifying';
  totpSecret?: string;
  otpUrl?: string;
  qrCodeDataUrl?: string;
  verificationCode?: string;
  twoFactorError?: string | null;
  twoFactorSuccess?: string | null;
  copiedSecret?: boolean;
  isVerifyingCode?: boolean;
  isDisabling2fa?: boolean;
  onStart2faSetup?: () => void;
  onVerify2faCode?: (e?: React.FormEvent) => void;
  onDisable2fa?: () => void;
  onCopySecretKey?: () => void;
  onChangeVerificationCode?: (code: string) => void;
  onCancel2faSetup?: () => void;
  onDismiss2faError?: () => void;
  onDismiss2faSuccess?: () => void;
  onAccountDeleted?: () => void;
  onTimezoneSaved?: (timezone: string, updatedUser?: Record<string, any>) => void;
}

const SMOOTH_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const ProfileKycView: React.FC<ProfileKycViewProps> = ({
  userProfile,
  isProfileLoading = false,
  activeStep,
  onStepChange,
  fullName,
  onChangeFullName,
  address,
  onChangeAddress,
  dateOfBirth,
  onChangeDateOfBirth,
  country,
  onChangeCountry,
  phone,
  onChangePhone,
  isProfileLocked,
  isSavingDetails,
  profileErrorMessage,
  profileSaveMessage,
  onSubmitPersonalDetails,
  onSavePersonalDraft,
  docType,
  onChangeDocType,
  documentNumber,
  onChangeDocumentNumber,
  frontFileName,
  backFileName,
  selfieFileName,
  onSelectFrontFile,
  onSelectBackFile,
  onSelectSelfieFile,
  isUploadingKyc,
  kycFeedbackError,
  kycFeedbackSuccess,
  onSubmitKyc,
  onUpdateAvatar,
  embeddedInDashboard = false,
  twoFactorEnabled = false,
  twoFactorSetupState = 'idle',
  totpSecret = '',
  otpUrl = '',
  qrCodeDataUrl = '',
  verificationCode = '',
  twoFactorError = null,
  twoFactorSuccess = null,
  copiedSecret = false,
  isVerifyingCode = false,
  isDisabling2fa = false,
  onStart2faSetup,
  onVerify2faCode,
  onDisable2fa,
  onCopySecretKey,
  onChangeVerificationCode,
  onCancel2faSetup,
  onDismiss2faError,
  onDismiss2faSuccess,
  onAccountDeleted,
  onTimezoneSaved,
}) => {
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [frontPreviewUrl, setFrontPreviewUrl] = useState<string | null>(null);
  const [backPreviewUrl, setBackPreviewUrl] = useState<string | null>(null);
  const [selfiePreviewUrl, setSelfiePreviewUrl] = useState<string | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);

  const customAvatarUrl =
    resolveCustomAvatarUrl(userProfile.avatarUrl, BUILTIN_AVATARS) ||
    resolveCustomAvatarUrl(loadCustomAvatarBackup(userProfile), BUILTIN_AVATARS);

  const traderNumericId = resolveUserNumericId(userProfile);
  const displayName =
    userProfile.fullName || fullName || userProfile.email?.split('@')[0] || 'Trader';
  const normalizedKycStatus = normalizeKycStatus(userProfile.kycStatus) ?? 'unverified';
  const kycLabel = formatKycStatusBadgeText(normalizedKycStatus);
  const isVerified = normalizedKycStatus === 'verified';
  const isPending = normalizedKycStatus === 'pending';
  const isRejected = normalizedKycStatus === 'rejected';
  const verificationBadge = resolveProfileVerificationBadge({
    kycStatus: normalizedKycStatus,
    isLoading: isProfileLoading,
  });
  const needsBackSide = requiresDualSidedUpload(docType);

  const securitySummary = resolveProfileSecuritySummary({
    kycStatus: normalizedKycStatus,
    isProfileLocked,
    twoFactorEnabled,
  });

  useEffect(() => {
    return () => {
      if (frontPreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(frontPreviewUrl);
      if (backPreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(backPreviewUrl);
      if (selfiePreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(selfiePreviewUrl);
    };
  }, [frontPreviewUrl, backPreviewUrl, selfiePreviewUrl]);

  const handleAvatarInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setAvatarError('Please select a valid image file (PNG, JPG, or WebP).');
      return;
    }
    setAvatarError(null);
    setAvatarBusy(true);
    try {
      const compressed = await compressAvatarFileToDataUrl(file);
      await onUpdateAvatar(compressed);
    } catch (err: any) {
      setAvatarError(err?.message || 'Unable to process image.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handlePreviewFile = (
    file: File,
    setter: React.Dispatch<React.SetStateAction<string | null>>
  ) => {
    if (!file.type.startsWith('image/')) {
      setter(null);
      return;
    }
    try {
      const objUrl = URL.createObjectURL(file);
      setter((prev) => {
        if (prev?.startsWith('blob:')) URL.revokeObjectURL(prev);
        return objUrl;
      });
    } catch {
      setter(null);
    }
  };

  const handleEditProfileClick = () => {
    if (activeStep !== 1) {
      onStepChange(1);
    }
    setTimeout(() => {
      const targetId = isProfileLocked ? 'profile-phone-input' : 'kyc-fullname-input';
      const el = document.getElementById(targetId) as HTMLInputElement | null;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus();
      }
    }, 60);
  };

  const inputBaseClass =
    'w-full h-10 px-3.5 rounded-lg border text-xs focus:outline-none transition-colors';

  const editableInputClass = `${inputBaseClass} bg-[#090b0f] border-white/10 text-[#F5F7FA] placeholder:text-[#5F6775] focus:border-[#22C55E]/70 focus:ring-1 focus:ring-[#22C55E]/25`;
  const lockedInputClass = `${inputBaseClass} bg-[#090b0f]/80 border-white/[0.06] text-[#8E96A4] cursor-not-allowed`;

  return (
    <div
      data-testid="profile-kyc-view"
      className={
        embeddedInDashboard
          ? 'w-full font-sans overflow-x-clip py-2 sm:py-4'
          : 'min-h-[calc(100vh-80px)] w-full bg-[#090b0f] py-6 sm:py-9 px-3.5 sm:px-6 lg:px-8 font-sans overflow-x-clip'
      }
    >
      <div className="max-w-[1080px] mx-auto min-w-0">
        {/* CENTERED PROFILE HEADER */}
        <motion.header
          data-testid="profile-centered-header"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: SMOOTH_EASE }}
          className="flex flex-col items-center text-center"
        >
          {/* Circular Avatar + Change Photo Scrim + Bottom-Right Camera Trigger */}
          <div className="relative">
            <label
              htmlFor="profile-avatar-upload-input"
              className="relative block w-[112px] h-[112px] sm:w-[122px] sm:h-[122px] rounded-full p-1 bg-[#10141B] border border-white/15 hover:border-[#22C55E]/50 cursor-pointer group transition-colors"
              title="Change profile photo"
            >
              <div className="relative w-full h-full rounded-full overflow-hidden bg-[#141922] flex items-center justify-center">
                {customAvatarUrl ? (
                  <img
                    data-testid="profile-view-avatar-img"
                    src={customAvatarUrl}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User
                    data-testid="profile-view-avatar-fallback"
                    className="w-10 h-10 text-[#9BA3AF] group-hover:text-white transition-colors -translate-y-1.5"
                  />
                )}
                <span className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/90 via-black/65 to-transparent flex items-end justify-center pb-2.5 pr-1.5 text-[9px] font-medium text-white/95 tracking-tight whitespace-nowrap">
                  {avatarBusy ? 'Saving...' : 'Change Photo'}
                </span>
              </div>

              <span
                aria-hidden="true"
                className="absolute -bottom-1 -right-1.5 w-8 h-8 rounded-full bg-[#11151C] group-hover:bg-[#171D27] border border-white/15 group-hover:border-[#22C55E]/60 flex items-center justify-center text-[#22C55E] shadow-none sm:shadow-[0_4px_12px_rgba(0,0,0,0.75)] transition-colors"
              >
                <Camera className="w-3.5 h-3.5" />
              </span>

              <input
                id="profile-avatar-upload-input"
                data-testid="profile-avatar-upload-input"
                type="file"
                accept="image/*"
                onChange={handleAvatarInput}
                className="hidden"
              />
            </label>
          </div>

          {/* User Name */}
          <h1
            data-testid="profile-display-name"
            className="mt-3.5 font-display text-xl sm:text-[23px] font-bold tracking-tight text-white leading-tight"
          >
            {displayName}
          </h1>

          {/* User ID & Tier Metadata Line */}
          <div
            data-testid="profile-id-tier-meta"
            className="mt-1 flex items-center justify-center flex-wrap gap-1.5 text-xs text-[#8E96A4]"
          >
            <span className="font-mono tabular-nums">User ID: {traderNumericId}</span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span>{securitySummary.headerTierLabel}</span>
          </div>

          {/* Compact Action / Status Pills */}
          <div className="mt-2.5 flex items-center justify-center flex-wrap gap-2">
            {verificationBadge.state === 'loading' ? (
              <span
                data-testid="kyc-tab-status-badge"
                data-kyc-state="loading"
                aria-busy="true"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#11151C] border border-white/10 text-[11.5px] font-medium text-[#8E96A4] whitespace-nowrap"
              >
                <span className="w-2 h-2 rounded-full bg-white/25 animate-pulse shrink-0" />
                <span className="inline-block w-20 h-3 rounded bg-white/10 animate-pulse" />
              </span>
            ) : (
              <span
                data-testid="kyc-tab-status-badge"
                data-kyc-state={verificationBadge.state}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11.5px] font-medium whitespace-nowrap ${
                  verificationBadge.state === 'verified'
                    ? 'bg-[#0E2419] border-[#22C55E]/30 text-[#D1FAE5]'
                    : verificationBadge.state === 'pending'
                    ? 'bg-[#221A0C] border-amber-500/30 text-amber-200'
                    : verificationBadge.state === 'rejected'
                    ? 'bg-[#2A1117] border-[#F43F5E]/35 text-rose-200'
                    : 'bg-[#11151C] border-white/10 text-[#9BA3AF]'
                }`}
              >
                {isVerified ? (
                  <Check className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                ) : isPending ? (
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : isRejected ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-[#F43F5E] shrink-0" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#64748B] shrink-0" />
                )}
                <span>{verificationBadge.label}</span>
              </span>
            )}

            <button
              type="button"
              data-testid="profile-edit-btn"
              onClick={handleEditProfileClick}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] font-medium text-[#9BA3AF] hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-white/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Pencil className="w-3 h-3 shrink-0" />
              <span>Edit Profile</span>
            </button>

            <button
              type="button"
              data-testid="open-onboarding-tutorial-btn"
              onClick={dispatchOpenOnboardingTour}
              title="Open Quick Tutorial"
              aria-label="Open Quick Tutorial"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] font-medium text-[#9BA3AF] hover:text-[#7dd3fc] hover:bg-[#7dd3fc]/[0.08] border border-transparent hover:border-[#7dd3fc]/25 transition-colors cursor-pointer whitespace-nowrap"
            >
              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Tutorial</span>
            </button>

            {customAvatarUrl && (
              <button
                type="button"
                data-testid="profile-avatar-remove-btn"
                onClick={() => onUpdateAvatar('')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium text-[#8E96A4] hover:text-[#F43F5E] hover:bg-[#F43F5E]/10 border border-transparent hover:border-[#F43F5E]/25 transition-colors cursor-pointer whitespace-nowrap"
                title="Remove custom photo"
                aria-label="Remove custom photo"
              >
                <Trash2 className="w-3 h-3 shrink-0" />
                <span>Remove Photo</span>
              </button>
            )}
          </div>
        </motion.header>

        {avatarError && (
          <div className="mt-4 max-w-md mx-auto p-3 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/30 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#F43F5E] shrink-0" />
            <span>{avatarError}</span>
          </div>
        )}

        {/* CLEAN HORIZONTAL STEP INDICATOR */}
        <div
          role="tablist"
          aria-label="Profile and KYC Steps"
          className="mt-5 mb-6 flex items-center justify-center gap-2 sm:gap-5 max-w-md mx-auto px-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeStep === 1}
            data-testid="kyc-mobile-step1-btn"
            data-step-completed={isProfileLocked ? 'true' : 'false'}
            onClick={() => onStepChange(1)}
            className={`px-2.5 sm:px-4 py-1.5 min-h-[34px] rounded-full text-[11.5px] sm:text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap border ${
              activeStep === 1
                ? 'bg-[#0E2419] border-[#22C55E]/35 text-[#22C55E]'
                : 'bg-transparent border-transparent text-[#9BA3AF] hover:text-white'
            }`}
          >
            {isProfileLocked && (
              <Check className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
            )}
            <span>1. Personal Details</span>
          </button>

          <div
            aria-hidden="true"
            className="h-px w-5 sm:w-20 border-t border-dashed border-white/15 shrink-0"
          />

          <button
            type="button"
            role="tab"
            aria-selected={activeStep === 2}
            data-testid="kyc-mobile-step2-btn"
            data-kyc-state={normalizedKycStatus}
            onClick={() => onStepChange(2)}
            className={`px-2.5 sm:px-4 py-1.5 min-h-[34px] rounded-full text-[11.5px] sm:text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap border ${
              activeStep === 2
                ? isPending
                  ? 'bg-[#221A0C] border-amber-500/35 text-amber-300'
                  : isRejected
                  ? 'bg-[#2A1117] border-[#F43F5E]/35 text-rose-300'
                  : 'bg-[#0E2419] border-[#22C55E]/35 text-[#22C55E]'
                : isPending
                ? 'bg-transparent border-amber-500/20 text-amber-300/90 hover:text-amber-200'
                : isRejected
                ? 'bg-transparent border-[#F43F5E]/20 text-rose-300/90 hover:text-rose-200'
                : 'bg-transparent border-transparent text-[#8E96A4] hover:text-white'
            }`}
          >
            {isVerified ? (
              <Check className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
            ) : isPending ? (
              <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : isRejected ? (
              <AlertTriangle className="w-3.5 h-3.5 text-[#F43F5E] shrink-0" />
            ) : null}
            <span>2. ID &amp; Selfie</span>
            {isPending && (
              <span className="hidden sm:inline text-[10px] font-mono uppercase tracking-wider text-amber-300/90">
                · Pending
              </span>
            )}
          </button>
        </div>

        {/* BALANCED TWO-COLUMN SECTION LAYOUT (Exact 1-2-3-4-5 Mobile Order, Symmetrical Desktop Alignment) */}
        <div
          data-testid="profile-balanced-grid"
          className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-stretch"
        >
          {/* LEFT TOP (Desktop Rows 1-2) / MOBILE #1: STEP 1 PERSONAL DETAILS OR STEP 2 ID & SELFIE */}
          <div className="order-1 lg:col-span-6 lg:col-start-1 lg:row-start-1 lg:row-span-2 min-w-0 flex flex-col">
            <AnimatePresence mode="wait" initial={false}>
              {activeStep === 1 ? (
                <motion.section
                  key="profile-step1-panel"
                  data-testid="profile-step1-panel"
                  aria-label="Personal Details"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                  className="flex-1 h-full rounded-2xl bg-[#0D1016] border border-white/10 p-5 sm:p-6 flex flex-col gap-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-[16px] sm:text-[17px] font-semibold text-[#F5F7FA] tracking-tight">
                        Personal Details
                      </h2>
                      <p className="text-xs text-[#8E96A4] mt-1">
                        Match your official ID document to unlock Step 2 verification.
                      </p>
                    </div>
                    {isProfileLocked && (
                      <span
                        data-testid="profile-locked-badge"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0E2419] border border-[#22C55E]/35 text-[#22C55E] text-[11px] font-medium shrink-0"
                      >
                        <Lock className="w-3 h-3" />
                        <span>Confirmed</span>
                      </span>
                    )}
                  </div>

                  {profileErrorMessage && (
                    <div
                      data-testid="profile-lock-error"
                      className="p-3 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/35 text-xs text-rose-200 flex items-start gap-2"
                    >
                      <AlertTriangle className="w-4 h-4 text-[#F43F5E] shrink-0 mt-0.5" />
                      <span>{profileErrorMessage}</span>
                    </div>
                  )}

                  {profileSaveMessage && (
                    <div
                      data-testid="profile-lock-success"
                      className="p-3 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/35 text-xs text-emerald-200 flex items-start gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
                      <span>{profileSaveMessage}</span>
                    </div>
                  )}

                  <form onSubmit={onSubmitPersonalDetails} className="flex-1 flex flex-col gap-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label
                          htmlFor="kyc-fullname-input"
                          className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
                        >
                          Full Name <span className="text-[#F43F5E]">*</span>
                        </label>
                        <input
                          id="kyc-fullname-input"
                          data-testid="kyc-fullname-input"
                          type="text"
                          required
                          disabled={isProfileLocked}
                          readOnly={isProfileLocked}
                          value={fullName}
                          onChange={(e) => onChangeFullName(e.target.value)}
                          placeholder="Legal full name"
                          className={isProfileLocked ? lockedInputClass : editableInputClass}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="kyc-dob-input"
                          className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
                        >
                          Date of Birth <span className="text-[#F43F5E]">*</span>
                        </label>
                        <input
                          id="kyc-dob-input"
                          data-testid="kyc-dob-input"
                          type="date"
                          required
                          disabled={isProfileLocked}
                          readOnly={isProfileLocked}
                          value={dateOfBirth}
                          onChange={(e) => onChangeDateOfBirth(e.target.value)}
                          className={`${
                            isProfileLocked ? lockedInputClass : editableInputClass
                          } font-mono tabular-nums [color-scheme:dark]`}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="kyc-country-select"
                          className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
                        >
                          Country <span className="text-[#F43F5E]">*</span>
                        </label>
                        <select
                          id="kyc-country-select"
                          data-testid="kyc-country-select"
                          disabled={isProfileLocked}
                          value={country}
                          onChange={(e) => onChangeCountry(e.target.value)}
                          className={`${
                            isProfileLocked ? lockedInputClass : editableInputClass
                          } [color-scheme:dark]`}
                        >
                          {SUPPORTED_COUNTRIES.map((c) => (
                            <option key={c.code} value={c.name} className="bg-[#0D1016] text-white">
                              {c.flag} {c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="profile-phone-input"
                          className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
                        >
                          Phone / Contact
                        </label>
                        <input
                          id="profile-phone-input"
                          data-testid="profile-phone-input"
                          type="tel"
                          value={phone}
                          onChange={(e) => onChangePhone(e.target.value)}
                          placeholder="+1 555 014 8850"
                          className={`${editableInputClass} font-mono tabular-nums`}
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor="kyc-address-input"
                          className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
                        >
                          Residential Address <span className="text-[#F43F5E]">*</span>
                        </label>
                        <input
                          id="kyc-address-input"
                          data-testid="kyc-address-input"
                          type="text"
                          required
                          disabled={isProfileLocked}
                          readOnly={isProfileLocked}
                          value={address}
                          onChange={(e) => onChangeAddress(e.target.value)}
                          placeholder="Street address, city, postal code"
                          className={isProfileLocked ? lockedInputClass : editableInputClass}
                        />
                      </div>
                    </div>

                    <div className="mt-auto pt-2 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
                      <button
                        type={isProfileLocked ? 'submit' : 'button'}
                        disabled={isSavingDetails}
                        data-testid={
                          isProfileLocked ? 'profile-update-contact-btn' : 'profile-save-draft-btn'
                        }
                        onClick={
                          isProfileLocked
                            ? undefined
                            : () => {
                                onSavePersonalDraft?.();
                              }
                        }
                        className="px-4 h-10 rounded-lg bg-[#12161E] hover:bg-[#191F2B] border border-white/10 text-[#E5E7EB] text-xs font-medium cursor-pointer transition-colors disabled:opacity-55 whitespace-nowrap"
                      >
                        {isSavingDetails ? 'Saving...' : 'Save Draft'}
                      </button>

                      {!isProfileLocked ? (
                        <button
                          type="submit"
                          disabled={isSavingDetails}
                          data-testid="save-lock-profile-btn"
                          className="px-5 h-10 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#04140A] font-semibold text-xs cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-55 whitespace-nowrap"
                        >
                          <span>{isSavingDetails ? 'Saving...' : 'Continue to Step 2'}</span>
                          <ArrowRight className="w-3.5 h-3.5 stroke-[2.25]" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid="profile-step1-next-btn"
                          onClick={() => onStepChange(2)}
                          className="px-5 h-10 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#04140A] font-semibold text-xs cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <span>Continue to Step 2</span>
                          <ArrowRight className="w-3.5 h-3.5 stroke-[2.25]" />
                        </button>
                      )}
                    </div>
                  </form>
                </motion.section>
              ) : (
                <motion.section
                  key="profile-step2-panel"
                  id="kyc-step2-container"
                  data-testid="profile-step2-panel"
                  aria-label="Identity Verification"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                  className="flex-1 h-full rounded-2xl bg-[#0D1016] border border-white/10 p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-white/[0.07]">
                    <div>
                      <h2 className="text-[16px] sm:text-[17px] font-semibold text-[#F5F7FA] tracking-tight">
                        Step 2 · Identity Verification
                      </h2>
                      <p className="text-xs text-[#8E96A4] mt-1">
                        Upload a valid government ID and a clear selfie photo.
                      </p>
                    </div>
                    <span
                      data-testid="kyc-panel-status-pill"
                      data-kyc-state={normalizedKycStatus}
                      className={`px-2.5 py-1 rounded-md text-[10.5px] font-mono font-semibold uppercase tracking-wider border shrink-0 ${
                        isVerified
                          ? 'bg-[#0E2419] text-[#22C55E] border-[#22C55E]/35'
                          : isPending
                          ? 'bg-[#221A0C] text-amber-300 border-amber-400/35'
                          : isRejected
                          ? 'bg-[#241117] text-[#F87171] border-[#F43F5E]/30'
                          : 'bg-[#11151C] text-[#9BA3AF] border-white/10'
                      }`}
                    >
                      {kycLabel}
                    </span>
                  </div>

                  {!isProfileLocked ? (
                    <div
                      data-testid="kyc-step2-locked-overlay"
                      className="p-6 rounded-xl bg-[#090b0f] border border-white/10 text-center space-y-3"
                    >
                      <Lock className="w-6 h-6 text-[#8E96A4] mx-auto" />
                      <div className="text-sm font-semibold text-[#F5F7FA]">
                        Complete Step 1 Personal Details First
                      </div>
                      <p className="text-xs text-[#8E96A4] max-w-md mx-auto leading-relaxed">
                        Save and confirm your personal details in Step 1 before uploading your ID documents and selfie.
                      </p>
                      <button
                        type="button"
                        onClick={() => onStepChange(1)}
                        className="px-4 h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#04140A] text-xs font-semibold cursor-pointer transition-colors"
                      >
                        Go to Step 1
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {kycFeedbackError && (
                        <div
                          data-testid="kyc-error-banner"
                          className="p-3 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/35 text-xs text-rose-200 flex items-start gap-2"
                        >
                          <AlertTriangle className="w-4 h-4 text-[#F43F5E] shrink-0 mt-0.5" />
                          <span>{kycFeedbackError}</span>
                        </div>
                      )}

                      {kycFeedbackSuccess && (
                        <div
                          data-testid="kyc-success-banner"
                          className="p-3 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/35 text-xs text-emerald-200 flex items-start gap-2"
                        >
                          <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
                          <span>{kycFeedbackSuccess}</span>
                        </div>
                      )}

                      {isPending && (
                        <div
                          data-testid="kyc-pending-timer-card"
                          className="p-3.5 rounded-xl bg-[#090b0f] border border-amber-400/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 text-amber-300">
                            <Clock className="w-4 h-4 shrink-0" />
                            <span className="font-medium">Pending Verification</span>
                          </div>
                          <span className="text-[11px] text-[#8E96A4]">
                            {frontFileName || userProfile.kycDocumentFileName || 'ID Submitted'}
                            {selfieFileName || userProfile.kycSelfieFileName
                              ? ` · ${selfieFileName || userProfile.kycSelfieFileName}`
                              : ''}
                          </span>
                        </div>
                      )}

                      {isRejected && userProfile.kycRejectionReason && (
                        <div
                          data-testid="kyc-rejection-reason-banner"
                          className="p-3 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/35 text-xs text-rose-200 flex items-start gap-2"
                        >
                          <AlertTriangle className="w-4 h-4 text-[#F43F5E] shrink-0 mt-0.5" />
                          <div>
                            <div className="font-semibold text-rose-100">Rejection Reason</div>
                            <p className="mt-0.5 text-rose-200/90">{userProfile.kycRejectionReason}</p>
                          </div>
                        </div>
                      )}

                      {isVerified ? (
                        <div
                          data-testid="kyc-verified-card"
                          className="p-4 sm:p-5 rounded-xl bg-[#090b0f] border border-[#22C55E]/35 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-3 flex-wrap">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-xl bg-[#0E2419] border border-[#22C55E]/35 flex items-center justify-center text-[#22C55E] shrink-0">
                                <ShieldCheck className="w-5 h-5" />
                              </div>
                              <div>
                                <div className="text-sm font-semibold text-white">Identity Verified</div>
                                <div className="text-xs text-[#8E96A4]">
                                  Full withdrawal access unlocked.
                                </div>
                              </div>
                            </div>
                            {Boolean(userProfile.kycAutoVerified || userProfile.kyc_auto_verified) && (
                              <span
                                data-testid="kyc-auto-verified-tag"
                                className="px-2 py-0.5 rounded bg-[#0E2419] border border-[#22C55E]/35 text-[10px] font-mono uppercase tracking-wider text-[#22C55E]"
                              >
                                Auto-Verified
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-white/[0.07] text-xs">
                            <div className="p-2.5 rounded-lg bg-[#11151C] border border-white/[0.07]">
                              <span className="text-[11px] text-[#8E96A4] block">Name</span>
                              <span className="font-medium text-white truncate block mt-0.5">
                                {userProfile.fullName}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#11151C] border border-white/[0.07]">
                              <span className="text-[11px] text-[#8E96A4] block">Document</span>
                              <span className="font-medium text-[#22C55E] font-mono truncate block mt-0.5">
                                {userProfile.kycDocumentType || docType}
                                {userProfile.kycDocumentNumber || documentNumber
                                  ? ` · ${userProfile.kycDocumentNumber || documentNumber}`
                                  : ''}
                              </span>
                            </div>
                            <div className="p-2.5 rounded-lg bg-[#11151C] border border-white/[0.07]">
                              <span className="text-[11px] text-[#8E96A4] block">Withdrawals</span>
                              <span className="font-medium text-[#22C55E] block mt-0.5">Unlocked</span>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <form onSubmit={onSubmitKyc} className="space-y-4">
                          {/* ID Type Selector */}
                          <div>
                            <label className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5">
                              Document Type <span className="text-[#F43F5E]">*</span>
                            </label>
                            <div className="grid grid-cols-3 gap-2">
                              {(['ID Card', 'Passport', 'Driving License'] as const).map((type) => (
                                <button
                                  key={type}
                                  type="button"
                                  data-testid={`kyc-doctype-${type.toLowerCase().replace(/\s+/g, '-')}`}
                                  onClick={() => onChangeDocType(type)}
                                  className={`h-10 px-2.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                                    docType === type
                                      ? 'bg-[#0E2419] text-[#22C55E] border-[#22C55E]/50'
                                      : 'bg-[#090b0f] text-[#9BA3AF] border-white/10 hover:text-white'
                                  }`}
                                >
                                  <CreditCard className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                                  <span className="truncate">{type}</span>
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Document Number */}
                          <div>
                            <label
                              htmlFor="kyc-doc-number-input"
                              className="block text-[11.5px] font-medium text-[#B8C0CC] mb-1.5"
                            >
                              {docType} Number <span className="text-[#F43F5E]">*</span>
                            </label>
                            <input
                              id="kyc-doc-number-input"
                              data-testid="kyc-doc-number-input"
                              type="text"
                              required
                              value={documentNumber}
                              onChange={(e) => onChangeDocumentNumber(e.target.value)}
                              placeholder="e.g. AB1234567"
                              className={`${editableInputClass} font-mono`}
                            />
                          </div>

                          {/* Upload Dropzones */}
                          <div
                            className={`grid grid-cols-1 gap-3 ${
                              needsBackSide ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
                            }`}
                          >
                            {/* Front Side */}
                            <label
                              htmlFor="kyc-file-front"
                              className={`rounded-xl border border-dashed p-3.5 bg-[#090b0f] hover:border-[#22C55E]/60 transition-colors cursor-pointer flex flex-col items-center justify-center text-center gap-2 min-h-[126px] ${
                                frontFileName ? 'border-[#22C55E]/50' : 'border-white/15'
                              }`}
                            >
                              <input
                                type="file"
                                id="kyc-file-front"
                                data-testid="kyc-file-front-input"
                                accept="image/*,.pdf"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) {
                                    onSelectFrontFile(f);
                                    handlePreviewFile(f, setFrontPreviewUrl);
                                  }
                                }}
                              />
                              {frontPreviewUrl ? (
                                <img
                                  src={frontPreviewUrl}
                                  alt="ID Front Preview"
                                  className="w-14 h-10 object-cover rounded-md border border-white/15"
                                />
                              ) : (
                                <UploadCloud className="w-5 h-5 text-[#22C55E]" />
                              )}
                              <div className="text-xs font-medium text-[#F5F7FA]">
                                {docType === 'Passport' ? 'Passport Photo Page *' : 'ID Front Side *'}
                              </div>
                              <span
                                data-testid="kyc-front-filename"
                                className={`text-[11px] truncate max-w-full px-1 ${
                                  frontFileName ? 'text-[#22C55E]' : 'text-[#7D8590]'
                                }`}
                              >
                                {frontFileName ? `✓ ${frontFileName}` : 'Tap to upload'}
                              </span>
                            </label>

                            {/* Back Side (ID Card / Driving License) */}
                            {needsBackSide && (
                              <label
                                htmlFor="kyc-file-back"
                                className={`rounded-xl border border-dashed p-3.5 bg-[#090b0f] hover:border-[#22C55E]/60 transition-colors cursor-pointer flex flex-col items-center justify-center text-center gap-2 min-h-[126px] ${
                                  backFileName ? 'border-[#22C55E]/50' : 'border-white/15'
                                }`}
                              >
                                <input
                                  type="file"
                                  id="kyc-file-back"
                                  data-testid="kyc-file-back-input"
                                  accept="image/*,.pdf"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) {
                                      onSelectBackFile(f);
                                      handlePreviewFile(f, setBackPreviewUrl);
                                    }
                                  }}
                                />
                                {backPreviewUrl ? (
                                  <img
                                    src={backPreviewUrl}
                                    alt="ID Back Preview"
                                    className="w-14 h-10 object-cover rounded-md border border-white/15"
                                  />
                                ) : (
                                  <UploadCloud className="w-5 h-5 text-[#22C55E]" />
                                )}
                                <div className="text-xs font-medium text-[#F5F7FA]">
                                  ID Back Side *
                                </div>
                                <span
                                  data-testid="kyc-back-filename"
                                  className={`text-[11px] truncate max-w-full px-1 ${
                                    backFileName ? 'text-[#22C55E]' : 'text-[#7D8590]'
                                  }`}
                                >
                                  {backFileName ? `✓ ${backFileName}` : 'Tap to upload'}
                                </span>
                              </label>
                            )}

                            {/* Selfie Photo */}
                            <label
                              htmlFor="kyc-file-selfie"
                              className={`rounded-xl border border-dashed p-3.5 bg-[#090b0f] hover:border-[#22C55E]/60 transition-colors cursor-pointer flex flex-col items-center justify-center text-center gap-2 min-h-[126px] ${
                                selfieFileName ? 'border-[#22C55E]/50' : 'border-white/15'
                              }`}
                            >
                              <input
                                type="file"
                                id="kyc-file-selfie"
                                data-testid="kyc-file-selfie-input"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) {
                                    onSelectSelfieFile(f);
                                    handlePreviewFile(f, setSelfiePreviewUrl);
                                  }
                                }}
                              />
                              {selfiePreviewUrl ? (
                                <img
                                  src={selfiePreviewUrl}
                                  alt="Selfie Preview"
                                  className="w-11 h-11 object-cover rounded-full border border-white/15"
                                />
                              ) : (
                                <Camera className="w-5 h-5 text-[#22C55E]" />
                              )}
                              <div className="text-xs font-medium text-[#F5F7FA]">
                                Selfie Photo *
                              </div>
                              <span
                                data-testid="kyc-selfie-filename"
                                className={`text-[11px] truncate max-w-full px-1 ${
                                  selfieFileName ? 'text-[#22C55E]' : 'text-[#7D8590]'
                                }`}
                              >
                                {selfieFileName ? `✓ ${selfieFileName}` : 'Clear face photo'}
                              </span>
                            </label>
                          </div>

                          <div className="pt-2 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                            <button
                              type="button"
                              onClick={() => onStepChange(1)}
                              className="px-4 h-10 rounded-lg bg-[#12161E] hover:bg-[#191F2B] border border-white/10 text-xs font-medium text-[#E5E7EB] cursor-pointer transition-colors"
                            >
                              Back to Step 1
                            </button>

                            <button
                              type="submit"
                              disabled={isUploadingKyc}
                              data-testid="submit-kyc-doc-btn"
                              className="px-5 h-10 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#04140A] font-semibold text-xs cursor-pointer transition-colors disabled:opacity-55 inline-flex items-center justify-center gap-1.5"
                            >
                              <ShieldCheck className="w-4 h-4" />
                              <span>
                                {isUploadingKyc
                                  ? 'Submitting...'
                                  : isPending
                                  ? 'Update Verification Documents'
                                  : 'Submit Verification'}
                              </span>
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}
                </motion.section>
              )}
            </AnimatePresence>
          </div>

          {/* RIGHT TOP (Desktop Row 1) / MOBILE #2: TWO-FACTOR AUTHENTICATION (2FA) */}
          <motion.section
            data-testid="profile-twofactor-card"
            aria-label="Two-Factor Authentication"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, delay: 0.04, ease: SMOOTH_EASE }}
            className="order-2 lg:col-span-6 lg:col-start-7 lg:row-start-1 min-w-0 rounded-2xl bg-[#0D1016] border border-white/10 p-5 sm:p-6 space-y-4"
          >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#0E2017] border border-[#22C55E]/25 flex items-center justify-center text-[#22C55E] shrink-0 mt-0.5">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2.5 flex-wrap">
                    <h3 className="text-[15px] font-semibold text-[#F5F7FA] leading-snug">
                      Two-Factor Authentication (2FA)
                    </h3>
                    <span
                      data-testid="twofactor-status-badge"
                      className={`px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase tracking-wider border shrink-0 whitespace-nowrap ${
                        twoFactorEnabled
                          ? 'bg-[#0E2419] text-[#22C55E] border-[#22C55E]/35'
                          : 'bg-[#241117] text-[#F87171] border-[#F43F5E]/30'
                      }`}
                    >
                      {twoFactorEnabled ? '2FA ACTIVE' : '2FA DISABLED'}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-[#8E96A4] mt-1 leading-snug">
                    TOTP authenticator app protection for withdrawals and logins
                  </p>
                </div>
              </div>

              {twoFactorSuccess && (
                <div
                  data-testid="twofactor-success-banner"
                  className="p-2.5 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/35 text-xs text-emerald-200 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
                    <span className="truncate">{twoFactorSuccess}</span>
                  </div>
                  {onDismiss2faSuccess && (
                    <button
                      type="button"
                      onClick={onDismiss2faSuccess}
                      className="text-[#9BA3AF] hover:text-white text-xs px-1 cursor-pointer shrink-0"
                      aria-label="Dismiss success message"
                    >
                      ✕
                    </button>
                  )}
                </div>
              )}

              {twoFactorError && (
                <div
                  data-testid="twofactor-error-banner"
                  className="p-2.5 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/35 text-xs text-rose-200 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-[#F43F5E] shrink-0" />
                    <span>{twoFactorError}</span>
                  </div>
                  {onDismiss2faError && (
                    <button
                      type="button"
                      onClick={onDismiss2faError}
                      className="text-[#9BA3AF] hover:text-white text-xs px-1 cursor-pointer shrink-0"
                      aria-label="Dismiss security notice"
                    >
                      ✕
                    </button>
                  )}
                </div>
              )}

              <AnimatePresence mode="wait" initial={false}>
                {twoFactorEnabled && twoFactorSetupState !== 'verifying' ? (
                  <motion.div
                    key="2fa-enabled"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: SMOOTH_EASE }}
                    data-testid="twofactor-enabled-card"
                    className="rounded-xl bg-[#11151C] border border-white/[0.08] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F5F7FA]">
                        Authenticator App Linked
                      </div>
                      <div className="text-[11px] text-[#8E96A4] mt-0.5 leading-snug">
                        TRC-20 payouts unlocked and TOTP login security active.
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={onStart2faSetup}
                        className="px-3 h-8 rounded-lg bg-[#171C26] hover:bg-[#1E2532] border border-white/10 text-[#E5E7EB] text-xs font-medium cursor-pointer transition-colors whitespace-nowrap"
                      >
                        Re-link
                      </button>
                      <button
                        type="button"
                        disabled={isDisabling2fa}
                        onClick={onDisable2fa}
                        className="px-3 h-8 rounded-lg bg-[#F43F5E]/10 hover:bg-[#F43F5E]/20 border border-[#F43F5E]/30 text-[#F87171] text-xs font-medium cursor-pointer transition-colors disabled:opacity-55 whitespace-nowrap"
                      >
                        {isDisabling2fa ? 'Disabling...' : 'Disable 2FA'}
                      </button>
                    </div>
                  </motion.div>
                ) : twoFactorSetupState === 'generating' ? (
                  <motion.div
                    key="2fa-generating"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.15 }}
                    className="p-5 rounded-xl bg-[#11151C] border border-white/[0.08] text-center space-y-1.5"
                  >
                    <Clock className="w-5 h-5 text-[#22C55E] mx-auto animate-spin" />
                    <div className="text-xs font-medium text-[#F5F7FA]">
                      Generating TOTP Secret &amp; QR Code...
                    </div>
                  </motion.div>
                ) : twoFactorSetupState === 'verifying' ? (
                  <motion.form
                    key="2fa-verifying"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                    onSubmit={(e) => onVerify2faCode?.(e)}
                    data-testid="twofactor-setup-flow"
                    className="space-y-3"
                  >
                    <div className="rounded-xl bg-[#11151C] border border-white/[0.08] p-3.5 flex flex-col items-center gap-3">
                      <div
                        data-testid="totp-qrcode-container"
                        className="p-2 bg-white rounded-lg border border-white/20 shrink-0 flex items-center justify-center"
                      >
                        {otpUrl ? (
                          <QRCodeSVG value={otpUrl} size={120} level="M" />
                        ) : qrCodeDataUrl ? (
                          <img
                            src={qrCodeDataUrl}
                            alt="2FA QR Code"
                            className="w-[120px] h-[120px]"
                          />
                        ) : (
                          <div className="w-[120px] h-[120px] flex items-center justify-center text-slate-900 text-[11px]">
                            Loading QR...
                          </div>
                        )}
                      </div>

                      <div className="w-full min-w-0 space-y-2 text-center">
                        <div>
                          <span className="text-[10.5px] font-medium text-[#8E96A4] block mb-1">
                            1. Scan QR or copy manual TOTP key
                          </span>
                          <div className="flex items-center gap-1.5">
                            <code
                              data-testid="totp-secret-key"
                              className="flex-1 px-2.5 py-1.5 rounded-md bg-[#090b0f] border border-white/10 text-[#22C55E] font-mono font-semibold text-[11px] tracking-wider select-all break-all"
                            >
                              {totpSecret || 'JBSWY3DPEHPK3PXP'}
                            </code>
                            <button
                              type="button"
                              data-testid="copy-totp-secret-btn"
                              onClick={onCopySecretKey}
                              className="px-2.5 py-1.5 rounded-md bg-[#171C26] hover:bg-[#1E2532] border border-white/10 text-[#F5F7FA] text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                            >
                              {copiedSecret ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                                  <span className="text-[#22C55E]">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        <div className="text-[11px] text-[#8E96A4] flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5">
                          <span>
                            Account: <strong className="text-[#E5E7EB] font-normal">{userProfile.email}</strong>
                          </span>
                          <span>
                            Issuer: <strong className="text-[#E5E7EB] font-normal">BFT-Trading</strong>
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#11151C] border border-white/[0.08] p-3.5 flex flex-col gap-2.5">
                      <div className="flex-1 min-w-0">
                        <label
                          htmlFor="twofactor-verification-code-input"
                          className="block text-[11px] font-medium text-[#B8C0CC] mb-1"
                        >
                          2. Enter 6-digit code from Authenticator
                        </label>
                        <input
                          id="twofactor-verification-code-input"
                          data-testid="twofactor-verification-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          autoFocus
                          required
                          maxLength={6}
                          value={verificationCode}
                          onChange={(e) =>
                            onChangeVerificationCode?.(
                              e.target.value.replace(/\D/g, '').slice(0, 6)
                            )
                          }
                          placeholder="000000"
                          className="w-full h-10 px-3 rounded-lg bg-[#090b0f] border border-white/15 text-white text-center tracking-[0.4em] font-mono text-sm font-bold focus:outline-none focus:border-[#22C55E] transition-colors"
                        />
                      </div>

                      <div className="flex items-center gap-2 sm:self-end shrink-0">
                        <button
                          type="submit"
                          disabled={verificationCode.length !== 6 || isVerifyingCode}
                          data-testid="verify-enable-2fa-btn"
                          className="flex-1 sm:flex-none px-4 h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-[#04140A] font-semibold text-xs cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>{isVerifyingCode ? 'Verifying...' : 'Verify & Enable'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={onCancel2faSetup}
                          className="px-3 h-9 rounded-lg bg-[#171C26] hover:bg-[#1E2532] border border-white/10 text-[#9BA3AF] hover:text-white text-xs font-medium cursor-pointer transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </motion.form>
                ) : (
                  <motion.div
                    key="2fa-disabled"
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: SMOOTH_EASE }}
                    data-testid="twofactor-disabled-card"
                    className="rounded-xl bg-[#11151C] border border-white/[0.08] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F5F7FA]">
                        Link Google Authenticator or Authy
                      </div>
                      <p className="text-[11px] text-[#8E96A4] mt-0.5 leading-snug">
                        Required for TRC-20 payouts and added TOTP login security.
                      </p>
                    </div>

                    <button
                      type="button"
                      data-testid="start-2fa-setup-btn"
                      onClick={onStart2faSetup}
                      className="w-full sm:w-auto px-4 h-9 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#04140A] font-semibold text-xs cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                    >
                      <span>Enable 2FA</span>
                      <ArrowRight className="w-3.5 h-3.5 stroke-[2.25]" />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.section>

          {/* RIGHT MIDDLE (Desktop Row 2) / MOBILE #3: COMPACT TRADING TIMEZONE SELECTOR */}
          <div className="order-3 lg:col-span-6 lg:col-start-7 lg:row-start-2 min-w-0">
            <ScopedErrorBoundary scope="Timezone" compact resetKeys={[userProfile?.id, userProfile?.timezone]}>
              <ProfileTimezoneCard
                profileTimezone={userProfile?.timezone}
                onTimezoneSaved={onTimezoneSaved}
              />
            </ScopedErrorBoundary>
          </div>

          {/* LEFT BOTTOM (Desktop Row 3) / MOBILE #4: ACCOUNT & SECURITY SUMMARY */}
          <motion.section
            data-testid="account-security-summary-card"
            aria-label="Account and Security Summary"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.08, ease: SMOOTH_EASE }}
            className="order-4 lg:col-span-6 lg:col-start-1 lg:row-start-3 min-w-0 h-full rounded-2xl bg-[#0D1016] border border-white/10 p-5 sm:p-6 flex flex-col justify-between gap-4"
          >
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#9BA3AF] shrink-0" />
                  <h3 className="text-[15px] font-semibold text-[#F5F7FA] tracking-tight">
                    Account &amp; Security Summary
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="min-w-0">
                  <div className="text-[11px] text-[#8E96A4]">User ID</div>
                  <div
                    data-testid="summary-user-id"
                    className="mt-1 text-xs font-mono font-semibold text-[#F5F7FA] tabular-nums truncate"
                  >
                    {traderNumericId}
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="text-[11px] text-[#8E96A4]">Verification</div>
                  <div
                    data-testid="summary-verification-status"
                    data-kyc-state={normalizedKycStatus}
                    className="mt-1 flex items-center gap-1.5 text-xs font-medium text-[#E5E7EB]"
                  >
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        securitySummary.verificationTone === 'emerald'
                          ? 'bg-[#22C55E]'
                          : securitySummary.verificationTone === 'amber'
                          ? 'bg-amber-400'
                          : securitySummary.verificationTone === 'rose'
                          ? 'bg-[#F43F5E]'
                          : 'bg-[#64748B]'
                      }`}
                    />
                    <span className="truncate">{securitySummary.verificationLabel}</span>
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="text-[11px] text-[#8E96A4]">Security Level</div>
                  <div
                    data-testid="summary-security-level"
                    className="mt-1 flex items-center gap-1.5 text-xs font-medium text-[#E5E7EB]"
                  >
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        securitySummary.securityTone === 'emerald'
                          ? 'bg-[#22C55E]'
                          : 'bg-[#F43F5E]'
                      }`}
                    />
                    <span className="truncate">{securitySummary.securityLevelLabel}</span>
                  </div>
                </div>
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.07] flex items-center gap-1.5 text-[11px] text-[#7D8590]">
                <Lock className="w-3 h-3 shrink-0" />
                <span>256-bit AES End-to-End Encryption</span>
              </div>
            </motion.section>

          {/* RIGHT BOTTOM (Desktop Row 3) / MOBILE #5: DANGER ZONE — DELETE ACCOUNT */}
          <motion.section
            data-testid="danger-zone-card"
            aria-label="Danger Zone"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.12, ease: SMOOTH_EASE }}
            className="order-5 lg:col-span-6 lg:col-start-7 lg:row-start-3 min-w-0 h-full rounded-2xl bg-[#0D1016] border border-rose-500/25 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-400 shrink-0" />
                <h3 className="text-[14px] font-semibold text-rose-300 tracking-tight">
                  Delete Account
                </h3>
              </div>
              <p className="text-[11px] text-[#8E96A4] leading-snug">
                Permanently remove your profile, active balances, funded accounts, history, and
                referrals. Requires password and 2FA verification.
              </p>
            </div>
            <button
              type="button"
              data-testid="open-delete-account-modal-btn"
              onClick={() => setIsDeleteModalOpen(true)}
              className="w-full sm:w-auto px-4 h-9 rounded-lg bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/35 text-rose-300 hover:text-rose-200 text-xs font-semibold cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Account</span>
            </button>
          </motion.section>
        </div>
      </div>

      <DeleteAccountModal
        isOpen={isDeleteModalOpen}
        onClose={() => setIsDeleteModalOpen(false)}
        userEmail={userProfile.email}
        twoFactorEnabled={Boolean(twoFactorEnabled)}
        onGoTo2faSetup={() => {
          onStart2faSetup?.();
          document
            .querySelector('[data-testid="twofactor-card"]')
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }}
        onConfirmDelete={async ({ password, twoFactorCode, confirmation }) => {
          const res = await apiDeleteAccount({ password, twoFactorCode, confirmation });
          if (res.ok && res.deleted) {
            setIsDeleteModalOpen(false);
            onAccountDeleted?.();
            return { ok: true };
          }
          return {
            ok: false,
            code: res.code,
            error: res.error || 'Failed to delete account.',
          };
        }}
      />
    </div>
  );
};
