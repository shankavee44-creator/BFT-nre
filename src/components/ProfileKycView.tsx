import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { QRCodeSVG } from 'qrcode.react';
import {
  User,
  Camera,
  Check,
  Copy,
  Lock,
  ShieldCheck,
  ShieldAlert,
  Smartphone,
  UploadCloud,
  CreditCard,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ArrowRight,
  Trash2,
} from 'lucide-react';
import { KYCDocumentType, UserProfile } from '../types';
import { BUILTIN_AVATARS, SUPPORTED_COUNTRIES } from '../utils/storage';
import {
  formatKycStatusBadgeText,
  requiresDualSidedUpload,
} from '../utils/kycVerification';
import {
  compressAvatarFileToDataUrl,
  loadCustomAvatarBackup,
  resolveCustomAvatarUrl,
} from '../utils/profileAvatar';
import { resolveUserNumericId } from '../utils/p2pTransfer';

export interface ProfileKycViewProps {
  userProfile: UserProfile;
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
}

export const ProfileKycView: React.FC<ProfileKycViewProps> = ({
  userProfile,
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
  onNavigateSubTab,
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
}) => {
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [frontPreviewUrl, setFrontPreviewUrl] = useState<string | null>(null);
  const [backPreviewUrl, setBackPreviewUrl] = useState<string | null>(null);
  const [selfiePreviewUrl, setSelfiePreviewUrl] = useState<string | null>(null);

  const customAvatarUrl =
    resolveCustomAvatarUrl(userProfile.avatarUrl, BUILTIN_AVATARS) ||
    resolveCustomAvatarUrl(loadCustomAvatarBackup(userProfile), BUILTIN_AVATARS);

  const traderNumericId = resolveUserNumericId(userProfile);
  const kycLabel = formatKycStatusBadgeText(userProfile.kycStatus);
  const isVerified = userProfile.kycStatus === 'verified' || userProfile.kycStatus === 'approved';
  const isPending = userProfile.kycStatus === 'pending';
  const needsBackSide = requiresDualSidedUpload(docType);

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

  return (
    <div
      data-testid="profile-kyc-view"
      className={
        embeddedInDashboard
          ? 'w-full font-sans overflow-x-clip'
          : 'min-h-[calc(100vh-80px)] w-full bg-[#090b0f] py-5 sm:py-8 px-3.5 sm:px-6 lg:px-8 font-sans overflow-x-clip'
      }
    >
      <div className={embeddedInDashboard ? 'w-full space-y-4 min-w-0' : 'max-w-3xl mx-auto space-y-4 sm:space-y-5 min-w-0'}>
        {!embeddedInDashboard && (
          <>
            {/* Top Minimal Context Row */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-[#F5F7FA]">
                  Profile &amp; Verification
                </h1>
                <p className="text-xs text-[#9BA3AF] mt-0.5">
                  Personal identity, 2FA security, and 2-step KYC compliance
                </p>
              </div>

              {onNavigateSubTab && (
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => onNavigateSubTab('accounts')}
                    className="px-3 py-1.5 rounded-lg bg-[#101317] hover:bg-[#171B23] border border-white/10 text-[#9BA3AF] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Dashboard
                  </button>
                </div>
              )}
            </div>

            {/* Compact Profile Header Card (Avatar + Status) */}
            <div className="rounded-xl bg-[#090b0f] border border-white/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <label
                  htmlFor="profile-avatar-upload-input"
                  className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-xl bg-[#101317] border border-white/10 hover:border-[#22C55E]/60 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer group transition-colors"
                  title="Upload profile photo"
                >
                  {customAvatarUrl ? (
                    <img
                      data-testid="profile-view-avatar-img"
                      src={customAvatarUrl}
                      alt={userProfile.fullName || 'Trader'}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User
                      data-testid="profile-view-avatar-fallback"
                      className="w-6 h-6 text-[#9BA3AF] group-hover:text-white transition-colors"
                    />
                  )}
                  <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <Camera className="w-4 h-4 text-[#22C55E]" />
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

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm sm:text-base font-semibold text-[#F5F7FA] truncate">
                      {userProfile.fullName || userProfile.email?.split('@')[0] || 'Trader'}
                    </span>
                    <span
                      data-testid="kyc-tab-status-badge"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                        isVerified
                          ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35'
                          : isPending
                          ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                          : 'bg-[#F43F5E]/10 text-[#F43F5E] border-[#F43F5E]/30'
                      }`}
                    >
                      {isVerified ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : isPending ? (
                        <Clock className="w-3 h-3" />
                      ) : null}
                      <span>{kycLabel}</span>
                    </span>
                  </div>
                  <div className="text-xs text-[#9BA3AF] truncate mt-0.5">{userProfile.email}</div>
                  <div className="text-[11px] text-[#7D8590] font-mono tabular-nums mt-0.5">
                    ID #{traderNumericId}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <label
                  htmlFor="profile-avatar-upload-input"
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg bg-[#171B23] hover:bg-[#1E2430] border border-white/10 text-xs font-medium text-[#F5F7FA] cursor-pointer transition-colors"
                >
                  <Camera className="w-3.5 h-3.5 text-[#22C55E]" />
                  <span>{avatarBusy ? 'Saving...' : customAvatarUrl ? 'Change Photo' : 'Upload Photo'}</span>
                </label>
                {customAvatarUrl && (
                  <button
                    type="button"
                    data-testid="profile-avatar-remove-btn"
                    onClick={() => onUpdateAvatar('')}
                    className="p-2 min-h-[38px] min-w-[38px] rounded-lg bg-[#090b0f] hover:bg-[#F43F5E]/15 border border-white/10 hover:border-[#F43F5E]/35 text-[#9BA3AF] hover:text-[#F43F5E] flex items-center justify-center transition-colors cursor-pointer"
                    title="Remove custom photo"
                    aria-label="Remove custom photo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {avatarError && (
          <div className="p-3 rounded-lg bg-[#F43F5E]/10 border border-[#F43F5E]/30 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#F43F5E] shrink-0" />
            <span>{avatarError}</span>
          </div>
        )}

        {/* 2-Step Verification Stepper */}
        <div
          role="tablist"
          aria-label="Profile and KYC Steps"
          className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#101317] border border-white/[0.08]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeStep === 1}
            data-testid="kyc-mobile-step1-btn"
            onClick={() => onStepChange(1)}
            className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              activeStep === 1
                ? 'bg-[#171B23] text-white border border-white/[0.12]'
                : 'text-[#9BA3AF] hover:text-white border border-transparent'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-md text-[11px] font-semibold flex items-center justify-center shrink-0 ${
                isProfileLocked
                  ? 'bg-[#22C55E]/20 text-[#22C55E]'
                  : activeStep === 1
                  ? 'bg-[#22C55E] text-[#05120A]'
                  : 'bg-white/[0.06] text-[#9BA3AF]'
              }`}
            >
              {isProfileLocked ? <Check className="w-3 h-3 stroke-[2.5]" /> : '1'}
            </span>
            <span className="truncate">Personal Details</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeStep === 2}
            data-testid="kyc-mobile-step2-btn"
            onClick={() => {
              if (isProfileLocked) onStepChange(2);
            }}
            className={`min-h-[42px] px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-center gap-2 transition-colors ${
              activeStep === 2
                ? 'bg-[#171B23] text-white border border-white/[0.12] cursor-pointer'
                : isProfileLocked
                ? 'text-[#9BA3AF] hover:text-white border border-transparent cursor-pointer'
                : 'text-[#6B7280] border border-transparent cursor-not-allowed'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-md text-[11px] font-semibold flex items-center justify-center shrink-0 ${
                isVerified
                  ? 'bg-[#22C55E]/20 text-[#22C55E]'
                  : activeStep === 2
                  ? 'bg-[#22C55E] text-[#05120A]'
                  : 'bg-white/[0.06] text-[#9BA3AF]'
              }`}
            >
              {!isProfileLocked ? (
                <Lock className="w-3 h-3" />
              ) : isVerified ? (
                <Check className="w-3 h-3 stroke-[2.5]" />
              ) : (
                '2'
              )}
            </span>
            <span className="truncate">ID &amp; Selfie</span>
          </button>
        </div>

        {/* STEP 1: PERSONAL DETAILS & TWO-FACTOR AUTHENTICATION */}
        {activeStep === 1 && (
          <motion.div
            key="profile-step1-wrap"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className={
              embeddedInDashboard
                ? 'grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start'
                : 'space-y-4'
            }
          >
            <div
              data-testid="profile-step1-panel"
              className={`rounded-xl bg-[#090b0f] border border-white/10 p-4 sm:p-5 space-y-4 ${
                embeddedInDashboard ? 'lg:col-span-7' : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
                <div>
                  <h2 className="text-sm sm:text-base font-semibold text-[#F5F7FA]">
                    Step 1 · Personal Details
                  </h2>
                  <p className="text-xs text-[#9BA3AF] mt-0.5">
                    Match your official ID document to unlock Step 2 verification.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {embeddedInDashboard && (
                    <>
                      <label
                        htmlFor="profile-avatar-upload-input-inline"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#12161E] hover:bg-[#171C26] border border-white/10 text-[11px] font-medium text-[#E5E7EB] cursor-pointer transition-colors"
                      >
                        <Camera className="w-3 h-3 text-[#22C55E]" />
                        <span>{avatarBusy ? 'Saving...' : customAvatarUrl ? 'Photo' : 'Upload Photo'}</span>
                        <input
                          id="profile-avatar-upload-input-inline"
                          data-testid="profile-avatar-upload-input"
                          type="file"
                          accept="image/*"
                          onChange={handleAvatarInput}
                          className="hidden"
                        />
                      </label>
                      {customAvatarUrl && (
                        <button
                          type="button"
                          data-testid="profile-avatar-remove-btn"
                          onClick={() => onUpdateAvatar('')}
                          className="p-1.5 rounded-md bg-[#12161E] hover:bg-[#F43F5E]/15 border border-white/10 hover:border-[#F43F5E]/35 text-[#9BA3AF] hover:text-[#F43F5E] flex items-center justify-center transition-colors cursor-pointer"
                          title="Remove custom photo"
                          aria-label="Remove custom photo"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </>
                  )}
                  {isProfileLocked && (
                    <span
                      data-testid="profile-locked-badge"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#22C55E] text-[11px] font-medium shrink-0"
                    >
                      <Lock className="w-3 h-3" /> Confirmed
                    </span>
                  )}
                </div>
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

            <form onSubmit={onSubmitPersonalDetails} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="kyc-fullname-input"
                    className="block text-xs font-medium text-[#9BA3AF] mb-1.5"
                  >
                    Full Name *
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
                    className={`w-full px-3 py-2.5 min-h-[42px] rounded-lg border text-xs focus:outline-none transition-colors ${
                      isProfileLocked
                        ? 'bg-[#0B0D10] border-white/[0.06] text-[#9BA3AF] cursor-not-allowed'
                        : 'bg-[#0B0D10] border-white/[0.12] text-white focus:border-[#22C55E]'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="kyc-dob-input"
                    className="block text-xs font-medium text-[#9BA3AF] mb-1.5"
                  >
                    Date of Birth *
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
                    className={`w-full px-3 py-2.5 min-h-[42px] rounded-lg border text-xs font-mono tabular-nums focus:outline-none transition-colors ${
                      isProfileLocked
                        ? 'bg-[#0B0D10] border-white/[0.06] text-[#9BA3AF] cursor-not-allowed'
                        : 'bg-[#0B0D10] border-white/[0.12] text-white focus:border-[#22C55E]'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="kyc-country-select"
                    className="block text-xs font-medium text-[#9BA3AF] mb-1.5"
                  >
                    Country *
                  </label>
                  <select
                    id="kyc-country-select"
                    data-testid="kyc-country-select"
                    disabled={isProfileLocked}
                    value={country}
                    onChange={(e) => onChangeCountry(e.target.value)}
                    className={`w-full px-3 py-2.5 min-h-[42px] rounded-lg border text-xs focus:outline-none transition-colors ${
                      isProfileLocked
                        ? 'bg-[#0B0D10] border-white/[0.06] text-[#9BA3AF] cursor-not-allowed'
                        : 'bg-[#0B0D10] border-white/[0.12] text-white focus:border-[#22C55E]'
                    }`}
                  >
                    {SUPPORTED_COUNTRIES.map((c) => (
                      <option key={c.code} value={c.name}>
                        {c.flag} {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="profile-phone-input"
                    className="block text-xs font-medium text-[#9BA3AF] mb-1.5"
                  >
                    Phone / Contact
                  </label>
                  <input
                    id="profile-phone-input"
                    data-testid="profile-phone-input"
                    type="tel"
                    value={phone}
                    onChange={(e) => onChangePhone(e.target.value)}
                    placeholder="+1 555 014 8820"
                    className="w-full px-3 py-2.5 min-h-[42px] rounded-lg bg-[#0B0D10] border border-white/[0.12] text-white text-xs font-mono tabular-nums focus:outline-none focus:border-[#22C55E] transition-colors"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="kyc-address-input"
                    className="block text-xs font-medium text-[#9BA3AF] mb-1.5"
                  >
                    Residential Address *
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
                    className={`w-full px-3 py-2.5 min-h-[42px] rounded-lg border text-xs focus:outline-none transition-colors ${
                      isProfileLocked
                        ? 'bg-[#0B0D10] border-white/[0.06] text-[#9BA3AF] cursor-not-allowed'
                        : 'bg-[#0B0D10] border-white/[0.12] text-white focus:border-[#22C55E]'
                    }`}
                  />
                </div>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
                {!isProfileLocked ? (
                  <button
                    type="submit"
                    disabled={isSavingDetails}
                    data-testid="save-lock-profile-btn"
                    className="w-full sm:w-auto px-6 py-2.5 min-h-[44px] rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] font-semibold text-xs cursor-pointer transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <span>{isSavingDetails ? 'Confirming...' : 'Confirm'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <>
                    <button
                      type="submit"
                      disabled={isSavingDetails}
                      data-testid="profile-update-contact-btn"
                      className="px-4 py-2.5 min-h-[42px] rounded-lg bg-[#171B23] hover:bg-[#1E2430] border border-white/[0.1] text-[#F5F7FA] text-xs font-medium cursor-pointer transition-colors"
                    >
                      Save Contact
                    </button>
                    <button
                      type="button"
                      data-testid="profile-step1-next-btn"
                      onClick={() => onStepChange(2)}
                      className="px-5 py-2.5 min-h-[42px] rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                    >
                      <span>Continue to Step 2</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </form>
          </div>

          {/* COMPACT TWO-FACTOR AUTHENTICATION (2FA) CARD */}
          <section
            data-testid="profile-twofactor-card"
            aria-label="Two-Factor Authentication"
            className={`rounded-xl bg-[#090b0f] border border-white/10 p-4 sm:p-5 space-y-3.5 ${
              embeddedInDashboard ? 'lg:col-span-5' : ''
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#12161E] border border-white/10 flex items-center justify-center text-[#22C55E] shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#F5F7FA] truncate">
                    Two-Factor Authentication (2FA)
                  </h3>
                  <p className="text-[11px] text-[#9BA3AF]">
                    TOTP authenticator app protection for withdrawals and logins
                  </p>
                </div>
              </div>

              <span
                data-testid="twofactor-status-badge"
                className={`px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase tracking-wider border shrink-0 ${
                  twoFactorEnabled
                    ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35'
                    : 'bg-[#F43F5E]/10 text-[#F43F5E] border-[#F43F5E]/30'
                }`}
              >
                {twoFactorEnabled ? '2FA ACTIVE' : '2FA DISABLED'}
              </span>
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

            <AnimatePresence mode="wait">
              {twoFactorEnabled && twoFactorSetupState !== 'verifying' ? (
                <motion.div
                  key="2fa-enabled"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: 'easeOut' }}
                  data-testid="twofactor-enabled-card"
                  className="rounded-lg bg-[#101318] border border-white/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/35 flex items-center justify-center text-[#22C55E] shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F5F7FA]">
                        Authenticator App Linked
                      </div>
                      <div className="text-[11px] text-[#9BA3AF]">
                        Withdrawals unlocked &amp; TOTP sign-in active.
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={onStart2faSetup}
                      className="px-3 py-1.5 min-h-[34px] rounded-lg bg-[#171B23] hover:bg-[#1E2430] border border-white/10 text-[#E5E7EB] text-xs font-medium cursor-pointer transition-colors"
                    >
                      Re-link
                    </button>
                    <button
                      type="button"
                      disabled={isDisabling2fa}
                      onClick={onDisable2fa}
                      className="px-3 py-1.5 min-h-[34px] rounded-lg bg-[#F43F5E]/10 hover:bg-[#F43F5E]/20 border border-[#F43F5E]/30 text-[#F43F5E] text-xs font-medium cursor-pointer transition-colors disabled:opacity-60"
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
                  className="p-5 rounded-lg bg-[#101318] border border-white/10 text-center space-y-1.5"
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
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                  onSubmit={(e) => onVerify2faCode?.(e)}
                  data-testid="twofactor-setup-flow"
                  className="space-y-3"
                >
                  <div className="rounded-lg bg-[#101318] border border-white/10 p-3.5 flex flex-col items-center gap-3">
                    <div
                      data-testid="totp-qrcode-container"
                      className="p-2 bg-white rounded-lg border border-white/20 shrink-0 flex items-center justify-center"
                    >
                      {otpUrl ? (
                        <QRCodeSVG value={otpUrl} size={120} level="M" />
                      ) : qrCodeDataUrl ? (
                        <img src={qrCodeDataUrl} alt="2FA QR Code" className="w-[120px] h-[120px]" />
                      ) : (
                        <div className="w-[120px] h-[120px] flex items-center justify-center text-slate-900 text-[11px]">
                          Loading QR...
                        </div>
                      )}
                    </div>

                    <div className="w-full min-w-0 space-y-2 text-center">
                      <div>
                        <span className="text-[10px] font-mono uppercase tracking-wider text-[#9BA3AF] block mb-1">
                          1. Scan QR or Copy Manual TOTP Key
                        </span>
                        <div className="flex items-center gap-1.5">
                          <code
                            data-testid="totp-secret-key"
                            className="flex-1 px-2.5 py-1.5 rounded-md bg-[#090b0f] border border-white/10 text-sky-300 font-mono font-semibold text-[11px] tracking-wider select-all break-all"
                          >
                            {totpSecret || 'JBSWY3DPEHPK3PXP'}
                          </code>
                          <button
                            type="button"
                            data-testid="copy-totp-secret-btn"
                            onClick={onCopySecretKey}
                            className="px-2.5 py-1.5 rounded-md bg-[#171B23] hover:bg-[#1E2430] border border-white/10 text-[#F5F7FA] text-xs font-medium flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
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

                      <div className="text-[11px] text-[#9BA3AF] flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5">
                        <span>Account: <strong className="text-[#E5E7EB] font-normal">{userProfile.email}</strong></span>
                        <span>Issuer: <strong className="text-[#E5E7EB] font-normal">BFT-Trading</strong></span>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#101318] border border-white/10 p-3.5 flex flex-col gap-2.5">
                    <div className="flex-1 min-w-0">
                      <label
                        htmlFor="twofactor-verification-code-input"
                        className="block text-[11px] font-medium text-[#9BA3AF] mb-1"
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
                          onChangeVerificationCode?.(e.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        placeholder="000000"
                        className="w-full px-3 py-2 min-h-[38px] rounded-lg bg-[#090b0f] border border-white/15 text-white text-center tracking-[0.4em] font-mono text-sm font-bold focus:outline-none focus:border-[#22C55E] transition-colors"
                      />
                    </div>

                    <div className="flex items-center gap-2 sm:self-end shrink-0">
                      <button
                        type="submit"
                        disabled={verificationCode.length !== 6 || isVerifyingCode}
                        data-testid="verify-enable-2fa-btn"
                        className="flex-1 sm:flex-none px-4 py-2 min-h-[38px] rounded-lg bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 text-[#05120A] font-semibold text-xs cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{isVerifyingCode ? 'Verifying...' : 'Verify & Enable'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={onCancel2faSetup}
                        className="px-3 py-2 min-h-[38px] rounded-lg bg-[#171B23] hover:bg-[#1E2430] border border-white/10 text-[#9BA3AF] hover:text-white text-xs font-medium cursor-pointer transition-colors"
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
                  transition={{ duration: 0.16, ease: 'easeOut' }}
                  data-testid="twofactor-disabled-card"
                  className="rounded-lg bg-[#101318] border border-white/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-white/[0.04] border border-white/10 flex items-center justify-center text-[#9BA3AF] shrink-0">
                      <ShieldAlert className="w-4 h-4 text-amber-400" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#F5F7FA]">
                        Link Google Authenticator or Authy
                      </div>
                      <p className="text-[11px] text-[#9BA3AF] leading-relaxed">
                        Required for TRC-20 payouts and added TOTP login security.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    data-testid="start-2fa-setup-btn"
                    onClick={onStart2faSetup}
                    className="w-full sm:w-auto px-4 py-2 min-h-[38px] rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] font-semibold text-xs cursor-pointer transition-colors flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>Enable 2FA</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
          </motion.div>
        )}

        {/* STEP 2: KYC VERIFICATION (ID DOCUMENTS + SELFIE) */}
        {activeStep === 2 && (
          <div
            id="kyc-step2-container"
            data-testid="profile-step2-panel"
            className="rounded-xl bg-[#101317] border border-white/[0.08] p-4 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
              <div>
                <h2 className="text-sm sm:text-base font-semibold text-[#F5F7FA]">
                  Step 2 · Identity Verification
                </h2>
                <p className="text-xs text-[#9BA3AF] mt-0.5">
                  Upload a valid government ID and a clear selfie photo.
                </p>
              </div>
              <span
                data-testid="kyc-panel-status-pill"
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                  isVerified
                    ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35'
                    : isPending
                    ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                    : 'bg-[#F43F5E]/10 text-[#F43F5E] border-[#F43F5E]/30'
                }`}
              >
                {kycLabel}
              </span>
            </div>

            {!isProfileLocked ? (
              <div
                data-testid="kyc-step2-locked-overlay"
                className="p-6 rounded-lg bg-[#0B0D10] border border-white/[0.08] text-center space-y-3"
              >
                <Lock className="w-6 h-6 text-[#9BA3AF] mx-auto" />
                <div className="text-sm font-medium text-[#F5F7FA]">
                  Confirm Step 1 Personal Details First
                </div>
                <p className="text-xs text-[#9BA3AF] max-w-md mx-auto">
                  Complete and confirm your personal details in Step 1 before uploading your ID documents and selfie.
                </p>
                <button
                  type="button"
                  onClick={() => onStepChange(1)}
                  className="px-4 py-2 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] text-xs font-semibold cursor-pointer transition-colors"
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
                    className="p-3.5 rounded-lg bg-[#0B0D10] border border-sky-400/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 text-sky-300">
                      <Clock className="w-4 h-4 shrink-0" />
                      <span className="font-medium">Pending Verification</span>
                    </div>
                    <span className="text-[11px] text-[#9BA3AF]">
                      {frontFileName || userProfile.kycDocumentFileName || 'ID Submitted'}
                      {selfieFileName || userProfile.kycSelfieFileName
                        ? ` · ${selfieFileName || userProfile.kycSelfieFileName}`
                        : ''}
                    </span>
                  </div>
                )}

                {isVerified ? (
                  <div
                    data-testid="kyc-verified-card"
                    className="p-4 sm:p-5 rounded-xl bg-[#0B0D10] border border-[#22C55E]/35 space-y-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-[#22C55E]/15 border border-[#22C55E]/35 flex items-center justify-center text-[#22C55E] shrink-0">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-white">Identity Verified</div>
                        <div className="text-xs text-[#9BA3AF]">
                          Full withdrawal access unlocked.
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-white/[0.07] text-xs">
                      <div className="p-2.5 rounded-lg bg-[#101317] border border-white/[0.06]">
                        <span className="text-[11px] text-[#9BA3AF] block">Name</span>
                        <span className="font-medium text-white truncate block">
                          {userProfile.fullName}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#101317] border border-white/[0.06]">
                        <span className="text-[11px] text-[#9BA3AF] block">Document</span>
                        <span className="font-medium text-[#22C55E] font-mono truncate block">
                          {userProfile.kycDocumentType || docType}
                          {userProfile.kycDocumentNumber || documentNumber
                            ? ` · ${userProfile.kycDocumentNumber || documentNumber}`
                            : ''}
                        </span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-[#101317] border border-white/[0.06]">
                        <span className="text-[11px] text-[#9BA3AF] block">Withdrawals</span>
                        <span className="font-medium text-[#22C55E]">Unlocked</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={onSubmitKyc} className="space-y-4">
                    {/* ID Type Selector */}
                    <div>
                      <label className="block text-xs font-medium text-[#9BA3AF] mb-1.5">
                        Document Type *
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {(['ID Card', 'Passport', 'Driving License'] as const).map((type) => (
                          <button
                            key={type}
                            type="button"
                            data-testid={`kyc-doctype-${type.toLowerCase().replace(/\s+/g, '-')}`}
                            onClick={() => onChangeDocType(type)}
                            className={`min-h-[42px] px-2.5 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                              docType === type
                                ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/60'
                                : 'bg-[#0B0D10] text-[#9BA3AF] border-white/[0.08] hover:text-white'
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
                        className="block text-xs font-medium text-[#9BA3AF] mb-1.5"
                      >
                        {docType} Number *
                      </label>
                      <input
                        id="kyc-doc-number-input"
                        data-testid="kyc-doc-number-input"
                        type="text"
                        required
                        value={documentNumber}
                        onChange={(e) => onChangeDocumentNumber(e.target.value)}
                        placeholder="e.g. AB1234567"
                        className="w-full px-3 py-2.5 min-h-[42px] rounded-lg bg-[#0B0D10] border border-white/[0.12] text-white text-xs font-mono focus:outline-none focus:border-[#22C55E] transition-colors"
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
                        className={`rounded-xl border border-dashed p-3.5 bg-[#0B0D10] hover:border-[#22C55E]/60 transition-colors cursor-pointer flex flex-col items-center justify-center text-center gap-2 min-h-[132px] ${
                          frontFileName ? 'border-[#22C55E]/50' : 'border-white/[0.14]'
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
                          className={`rounded-xl border border-dashed p-3.5 bg-[#0B0D10] hover:border-[#22C55E]/60 transition-colors cursor-pointer flex flex-col items-center justify-center text-center gap-2 min-h-[132px] ${
                            backFileName ? 'border-[#22C55E]/50' : 'border-white/[0.14]'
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
                        className={`rounded-xl border border-dashed p-3.5 bg-[#0B0D10] hover:border-[#22C55E]/60 transition-colors cursor-pointer flex flex-col items-center justify-center text-center gap-2 min-h-[132px] ${
                          selfieFileName ? 'border-[#22C55E]/50' : 'border-white/[0.14]'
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
                        className="px-4 py-2.5 min-h-[42px] rounded-lg bg-[#0B0D10] hover:bg-[#171B23] border border-white/[0.08] text-xs font-medium text-[#9BA3AF] hover:text-white cursor-pointer transition-colors"
                      >
                        Back to Step 1
                      </button>

                      <button
                        type="submit"
                        disabled={isUploadingKyc}
                        data-testid="submit-kyc-doc-btn"
                        className="px-6 py-2.5 min-h-[44px] rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] font-semibold text-xs cursor-pointer transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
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
          </div>
        )}
      </div>
    </div>
  );
};
