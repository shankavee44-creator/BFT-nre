import React, { useMemo } from 'react';
import { Check, ChevronDown, Plus, User, X } from 'lucide-react';
import type { TradingAccount, UserProfile } from '../types';
import { BftLogo } from './BftLogo';
import { HeaderNotificationCenter } from './HeaderNotificationCenter';
import { ScopedErrorBoundary } from './ScopedErrorBoundary';
import {
  DemoAccountBadgeIcon,
  MobileFundedDiamondIcon,
  MobileLiveDiamondIcon,
} from './AccountMenuIcons';
import { soundEngine } from '../utils/soundEffects';
import { formatMobileAccountBalance } from '../utils/quotexMobile';
import { safeFormatCurrency } from '../utils/workspaceRecovery';
import {
  isDemoAccount,
  isPersonalLiveAccount,
  resolveAccountBadgeMeta,
} from '../utils/propRules';
import { getAuthoritativeAccountBalance } from '../utils/supabaseRealtimeSync';
import { BUILTIN_AVATARS } from '../utils/storage';
import { loadCustomAvatarBackup, resolveCustomAvatarUrl } from '../utils/profileAvatar';
import {
  formatMobileAccountLabel,
  sortMobileEligibleAccounts,
} from '../utils/mobileTerminalShell';

export interface MobileTerminalHeaderProps {
  effectiveAccount: TradingAccount;
  safeAccounts: TradingAccount[];
  localTerminalWallets: readonly unknown[];
  userProfile?: UserProfile;
  personalLiveAccount?: TradingAccount | null;
  personalLiveBalance: number;
  demoModeAccount?: TradingAccount | null;
  demoModeBalance: number;
  accountDropdownOpen: boolean;
  onToggleAccountDropdown: () => void;
  onCloseAccountDropdown: () => void;
  onSelectAccount?: (accountId: string) => void;
  onNavigateTab?: (tab: string) => void;
  onOpenDepositModal?: () => void;
  onOpenChallengeModal?: () => void;
}

export const MobileTerminalHeader: React.FC<MobileTerminalHeaderProps> = React.memo(
  ({
    effectiveAccount,
    safeAccounts,
    localTerminalWallets,
    userProfile,
    personalLiveAccount,
    personalLiveBalance,
    demoModeAccount,
    demoModeBalance,
    accountDropdownOpen,
    onToggleAccountDropdown,
    onCloseAccountDropdown,
    onSelectAccount,
    onNavigateTab,
    onOpenDepositModal,
    onOpenChallengeModal,
  }) => {
    const headerAccountMeta = useMemo(() => {
      const effBadge = resolveAccountBadgeMeta(effectiveAccount);
      const isDemoAcc = isDemoAccount(effectiveAccount);
      const isSelfCapAcc = isPersonalLiveAccount(effectiveAccount);
      const isRealFunded = effBadge.account_tier === 'REAL_FUNDED';
      const labelText = formatMobileAccountLabel(effectiveAccount);
      const labelTone = isDemoAcc
        ? 'text-[#f5b749]'
        : isSelfCapAcc
        ? 'text-[#0ECB81]'
        : isRealFunded
        ? 'text-[#7dd3fc]'
        : 'text-[#0ECB81]';
      const pillBorder = isRealFunded
        ? 'border-sky-300/25 bg-[#0c131d]'
        : isSelfCapAcc
        ? 'border-emerald-400/25 bg-[#0a1410]'
        : 'border-white/[0.08] bg-white/[0.03]';
      const badgeColorAttr = effBadge.isPassedChallenge
        ? 'emerald'
        : isRealFunded
        ? 'ice-blue'
        : effBadge.badge_color;

      return {
        isDemoAcc,
        isSelfCapAcc,
        isRealFunded,
        labelText,
        labelTone,
        pillBorder,
        badgeColorAttr,
      };
    }, [effectiveAccount]);

    const mobileAvatarUrl = useMemo(() => {
      try {
        return (
          resolveCustomAvatarUrl(userProfile?.avatarUrl, BUILTIN_AVATARS) ||
          resolveCustomAvatarUrl(loadCustomAvatarBackup(userProfile), BUILTIN_AVATARS)
        );
      } catch {
        return null;
      }
    }, [userProfile?.avatarUrl, userProfile?.id, userProfile?.email]);

    const eligibleAccounts = useMemo(() => {
      if (!accountDropdownOpen) return [];
      return sortMobileEligibleAccounts(
        safeAccounts,
        effectiveAccount?.id,
        localTerminalWallets
      );
    }, [accountDropdownOpen, safeAccounts, effectiveAccount?.id, localTerminalWallets]);

    return (
      <div
        data-testid="quotex-mobile-top-header"
        className="flex md:hidden flex-col bg-[#090b0f] border-b border-white/[0.06] shrink-0 z-40 mobile-trading-controls select-none"
      >
        {/* Row 1: Minimalist Brand Strip */}
        <div className="h-[22px] px-3 pt-0.5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onNavigateTab?.('dashboard');
            }}
            className="flex items-center gap-1.5 bg-transparent shrink-0 cursor-pointer active:opacity-75 transition-opacity duration-150"
            title="Return to Dashboard"
            aria-label="Binaryfundedtrader Dashboard"
          >
            <BftLogo
              imgClassName="h-[14px] w-[14px]"
              testId="terminal-mobile-bft-logo"
              alt="Binaryfundedtrader Logo"
            />
            <span className="text-[10.5px] font-bold tracking-tight text-white/95 leading-none whitespace-nowrap">
              Binaryfundedtrader
            </span>
          </button>
        </div>

        {/* Row 2: Active Account Pill + Primary Controls */}
        <div className="h-[40px] px-2.5 pb-1 flex items-center justify-between gap-2">
          {/* Active-Only Account Switcher Pill */}
          <div className="relative min-w-0">
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                onToggleAccountDropdown();
              }}
              data-testid="mobile-account-switcher"
              aria-expanded={accountDropdownOpen}
              className={`flex items-center gap-2 h-[34px] px-2.5 rounded-lg text-[10.5px] font-sans max-w-full cursor-pointer active:opacity-85 transition-opacity duration-150 border ${headerAccountMeta.pillBorder}`}
            >
              {headerAccountMeta.isDemoAcc ? (
                <DemoAccountBadgeIcon className="w-[17px] h-[17px] shrink-0" />
              ) : headerAccountMeta.isSelfCapAcc ? (
                <MobileLiveDiamondIcon className="w-[17px] h-[17px] shrink-0" />
              ) : (
                <MobileFundedDiamondIcon className="w-[17px] h-[17px] shrink-0" />
              )}
              <div className="flex flex-col items-start min-w-0 leading-none">
                <div className="flex items-center gap-1">
                  <span
                    data-testid="terminal-active-account-badge"
                    data-badge-color={headerAccountMeta.badgeColorAttr}
                    className={`text-[9.5px] font-semibold leading-none whitespace-nowrap ${headerAccountMeta.labelTone}`}
                  >
                    {headerAccountMeta.labelText}
                  </span>
                  <ChevronDown
                    className={`w-2.5 h-2.5 text-[#8B94A3] shrink-0 transition-transform duration-150 ${
                      accountDropdownOpen ? 'rotate-180' : ''
                    }`}
                  />
                </div>
                <span className="text-[11.5px] font-bold font-mono text-white tabular-nums leading-tight mt-[1px] whitespace-nowrap">
                  ${formatMobileAccountBalance(effectiveAccount.currentBalance, 2)}
                </span>
              </div>
            </button>

            {/* Minimalist Single-Level Account Switcher Sheet (Strictly Active-Only) */}
            {accountDropdownOpen && (
              <>
                <div
                  onClick={onCloseAccountDropdown}
                  className="fixed inset-0 z-[60] bg-black/65 bft-mobile-fade-in"
                  aria-hidden="true"
                />
                <div
                  data-testid="mobile-account-switcher-dropdown"
                  role="dialog"
                  aria-label="Switch Trading Account"
                  className="fixed inset-x-2.5 top-[66px] max-h-[calc(100dvh-82px)] overflow-y-auto bg-[#090b0f] border border-white/[0.1] rounded-xl z-[70] font-sans bft-mobile-sheet-in"
                >
                  {/* Sheet Header */}
                  <div className="flex items-center justify-between px-3 py-2 border-b border-white/[0.06]">
                    <span className="text-[11px] font-semibold text-white">Switch Account</span>
                    <button
                      type="button"
                      aria-label="Close Account Switcher"
                      onClick={onCloseAccountDropdown}
                      className="p-1 text-[#8B94A3] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Quick Mode Row (Flat Single-Level Split) */}
                  <div className="grid grid-cols-2 divide-x divide-white/[0.06] border-b border-white/[0.06]">
                    <button
                      type="button"
                      data-testid="mobile-switch-mode-personal-btn"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onSelectAccount?.(personalLiveAccount?.id || 'personal_live');
                        onCloseAccountDropdown();
                      }}
                      className={`px-3 py-2.5 text-left cursor-pointer transition-colors duration-150 ${
                        headerAccountMeta.isSelfCapAcc
                          ? 'bg-emerald-500/[0.08]'
                          : 'bg-transparent hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#0ECB81]">
                        <MobileLiveDiamondIcon className="w-3.5 h-3.5 shrink-0" />
                        <span>Live Account</span>
                      </div>
                      <div className="text-[12px] font-bold font-mono text-white mt-0.5 tabular-nums">
                        ${safeFormatCurrency(personalLiveBalance)}
                      </div>
                    </button>

                    <button
                      type="button"
                      data-testid="mobile-switch-mode-demo-btn"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onSelectAccount?.(demoModeAccount?.id || 'BFT-DEMO-001');
                        onCloseAccountDropdown();
                      }}
                      className={`px-3 py-2.5 text-left cursor-pointer transition-colors duration-150 ${
                        headerAccountMeta.isDemoAcc
                          ? 'bg-white/[0.05]'
                          : 'bg-transparent hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[#f5b749]">
                        <DemoAccountBadgeIcon className="w-3.5 h-3.5 shrink-0" />
                        <span>Demo Account</span>
                      </div>
                      <div className="text-[12px] font-bold font-mono text-white mt-0.5 tabular-nums">
                        ${safeFormatCurrency(demoModeBalance)}
                      </div>
                    </button>
                  </div>

                  {/* Active Trading Accounts List (Flat Hairline Rows) */}
                  <div className="px-3 pt-2 pb-1 text-[10px] font-medium text-[#6E7681] uppercase tracking-wider">
                    Trading Accounts
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {eligibleAccounts.map((acc) => {
                      const accBal = getAuthoritativeAccountBalance(acc, userProfile);
                      const accBadge = resolveAccountBadgeMeta(acc);
                      const isRealFunded = accBadge.account_tier === 'REAL_FUNDED';
                      const isAccChallenge =
                        accBadge.account_tier === 'CHALLENGE' && !accBadge.isPassedChallenge;
                      const isSelected = acc.id === effectiveAccount?.id;
                      const rowLabel = formatMobileAccountLabel(acc, { allowDirectLiveLabel: true });
                      const rowBadgeTone =
                        accBadge.badge_color === 'green'
                          ? 'text-[#0ECB81]'
                          : accBadge.badge_color === 'yellow'
                          ? 'text-[#f5b749]'
                          : accBadge.badge_color === 'purple'
                          ? 'text-[#7dd3fc]'
                          : accBadge.isPassedChallenge
                          ? 'text-[#0ECB81]'
                          : 'text-rose-400';

                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => {
                            soundEngine.playUiClick();
                            onSelectAccount?.(acc.id);
                            onCloseAccountDropdown();
                          }}
                          className={`w-full flex items-center justify-between px-3 py-2.5 min-h-[48px] text-left cursor-pointer transition-colors duration-150 ${
                            isSelected ? 'bg-white/[0.05]' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 pr-2">
                            {isPersonalLiveAccount(acc) ? (
                              <MobileLiveDiamondIcon className="w-[18px] h-[18px] shrink-0" />
                            ) : isDemoAccount(acc) ? (
                              <DemoAccountBadgeIcon className="w-[18px] h-[18px] shrink-0" />
                            ) : (
                              <MobileFundedDiamondIcon className="w-[18px] h-[18px] shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="text-[12px] font-semibold text-white truncate">
                                {rowLabel}
                              </div>
                              <div className="text-[11px] font-mono font-semibold text-[#0ECB81] tabular-nums mt-0.5">
                                ${safeFormatCurrency(accBal)}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {!isRealFunded && (
                              <span
                                data-testid={`terminal-dropdown-badge-${acc.id}`}
                                data-badge-color={
                                  accBadge.isPassedChallenge
                                    ? 'emerald'
                                    : accBadge.badge_color
                                }
                                className={`text-[9.5px] font-semibold uppercase tracking-wide ${rowBadgeTone}`}
                              >
                                {isAccChallenge ? 'FUNDED' : accBadge.label}
                              </span>
                            )}
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Right Action Cluster: + Deposit, Notifications, Profile */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="mobile-terminal-deposit-btn"
              onClick={() => {
                soundEngine.playUiClick();
                if (onOpenDepositModal) onOpenDepositModal();
                else onOpenChallengeModal?.();
              }}
              className="h-[32px] px-2.5 rounded-lg bg-[#0ECB81] hover:bg-[#15db8d] text-[#05140b] font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer active:scale-[0.98] transition-transform duration-150 whitespace-nowrap"
            >
              <Plus className="w-3 h-3 stroke-[2.7]" />
              <span>Deposit</span>
            </button>

            <ScopedErrorBoundary scope="Notifications" compact resetKeys={[userProfile?.id]}>
              <HeaderNotificationCenter
                userId={userProfile?.id}
                compact
                buttonTestId="mobile-terminal-notifications-bell-btn"
              />
            </ScopedErrorBoundary>

            <button
              type="button"
              data-testid="terminal-mobile-profile-avatar-btn"
              aria-label="Open Profile & KYC"
              title="Profile & KYC Verification"
              onClick={() => {
                soundEngine.playUiClick();
                onNavigateTab?.('profile');
              }}
              className="w-[32px] h-[32px] rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] flex items-center justify-center overflow-hidden shrink-0 cursor-pointer active:opacity-80 transition-opacity duration-150"
            >
              {mobileAvatarUrl ? (
                <img
                  data-testid="terminal-mobile-profile-avatar-img"
                  src={mobileAvatarUrl}
                  alt={userProfile?.fullName || 'Trader'}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-3.5 h-3.5 text-[#9BA3AF]" />
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }
);

MobileTerminalHeader.displayName = 'MobileTerminalHeader';
