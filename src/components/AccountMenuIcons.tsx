import React from 'react';

interface MenuIconProps {
  className?: string;
}

export const DepositWalletIcon: React.FC<MenuIconProps> = ({ className = 'w-[18px] h-[18px]' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    style={{ filter: 'drop-shadow(0 0 5px rgba(34, 197, 94, 0.34))' }}
  >
    <path d="M12 3.5V10.5" />
    <path d="M9.5 8.2L12 10.7L14.5 8.2" />
    <path d="M8.5 7H6C4.895 7 4 7.895 4 9V17.5C4 18.605 4.895 19.5 6 19.5H18C19.105 19.5 20 18.605 20 17.5V9C20 7.895 19.105 7 18 7H15.5" />
    <path d="M20 11.75H16C15.172 11.75 14.5 12.422 14.5 13.25C14.5 14.078 15.172 14.75 16 14.75H20" />
    <circle cx="16.25" cy="13.25" r="0.6" fill="currentColor" stroke="none" />
  </svg>
);

export const WithdrawalCardIcon: React.FC<MenuIconProps> = ({ className = 'w-[18px] h-[18px]' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <path d="M19.5 12V7.5C19.5 6.395 18.605 5.5 17.5 5.5H5.5C4.395 5.5 3.5 6.395 3.5 7.5V15.5C3.5 16.605 4.395 17.5 5.5 17.5H11" />
    <path d="M3.5 9.5H19.5" />
    <circle cx="7" cy="13.5" r="1" fill="#22C55E" stroke="none" />
    <path d="M14 16.5H20.5" />
    <path d="M18 14L20.5 16.5L18 19" />
  </svg>
);

export const TradingTerminalCandlesIcon: React.FC<MenuIconProps> = ({
  className = 'w-[18px] h-[18px]',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    style={{ filter: 'drop-shadow(0 0 5px rgba(34, 197, 94, 0.34))' }}
  >
    <path d="M4.5 10L9.2 5.4L12.8 7.8L18.5 3.5" />
    <path d="M15.6 3.5H18.5V6.4" />
    <path d="M6.5 12.8V19.5" />
    <rect x="5.25" y="14.2" width="2.5" height="3.6" rx="0.6" fill="currentColor" fillOpacity="0.22" />
    <path d="M11.5 10.5V18.8" />
    <rect x="10.25" y="12" width="2.5" height="4.8" rx="0.6" fill="currentColor" fillOpacity="0.22" />
    <path d="M16.5 11.2V19.5" />
    <rect x="15.25" y="12.8" width="2.5" height="4.6" rx="0.6" fill="currentColor" fillOpacity="0.22" />
  </svg>
);

export const KycShieldCardIcon: React.FC<MenuIconProps> = ({ className = 'w-[18px] h-[18px]' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <path d="M19 10.5V6.5C19 5.395 18.105 4.5 17 4.5H5.5C4.395 4.5 3.5 5.395 3.5 6.5V15.5C3.5 16.605 4.395 17.5 5.5 17.5H11" />
    <circle cx="7.75" cy="9.8" r="1.45" />
    <path d="M5.6 13.8C6.05 12.8 6.85 12.35 7.75 12.35C8.65 12.35 9.45 12.8 9.9 13.8" />
    <path d="M12.2 8.5H16.2" />
    <path d="M12.2 11.2H14.6" />
    <path
      d="M17 12.2L20.5 13.6V16.1C20.5 18.1 19.0 19.6 17 20.3C15.0 19.6 13.5 18.1 13.5 16.1V13.6L17 12.2Z"
      fill="currentColor"
      fillOpacity="0.14"
    />
    <path d="M15.6 16.1L16.6 17.1L18.5 15.1" />
  </svg>
);

export const ProfileCircleAvatarIcon: React.FC<MenuIconProps> = ({
  className = 'w-[18px] h-[18px]',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <circle cx="12" cy="12" r="8.75" />
    <circle cx="12" cy="9.5" r="2.55" />
    <path d="M7.3 18.1C8.2 15.85 9.95 14.75 12 14.75C14.05 14.75 15.8 15.85 16.7 18.1" />
  </svg>
);

export const SupportHeadsetIcon: React.FC<MenuIconProps> = ({ className = 'w-[18px] h-[18px]' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    style={{ filter: 'drop-shadow(0 0 5px rgba(34, 197, 94, 0.34))' }}
  >
    <path d="M5.5 12.5V11.5C5.5 7.91 8.41 5 12 5C15.59 5 18.5 7.91 18.5 11.5V12.5" />
    <rect x="3.5" y="11" width="2.8" height="5.4" rx="1.2" />
    <rect x="17.7" y="11" width="2.8" height="5.4" rx="1.2" />
    <path d="M18.5 16.4C18.5 18.2 17.0 19.3 15.0 19.3H13.4" />
    <rect x="10.8" y="18.4" width="2.6" height="1.8" rx="0.9" fill="currentColor" stroke="none" />
    <circle cx="9.3" cy="13.5" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="12" cy="13.5" r="0.85" fill="currentColor" stroke="none" />
    <circle cx="14.7" cy="13.5" r="0.85" fill="currentColor" stroke="none" />
  </svg>
);

export const LogoutDoorIcon: React.FC<MenuIconProps> = ({ className = 'w-[18px] h-[18px]' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.65"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
    style={{ filter: 'drop-shadow(0 0 5px rgba(239, 68, 68, 0.28))' }}
  >
    <path d="M13 6.5V5.5C13 4.672 12.328 4 11.5 4H5.5C4.672 4 4 4.672 4 5.5V18.5C4 19.328 4.672 20 5.5 20H11.5C12.328 20 13 19.328 13 18.5V17.5" />
    <path d="M4.5 4.8L9.6 6.4C10.35 6.65 10.8 7.3 10.8 8.05V17.45C10.8 18.2 10.15 18.7 9.45 18.5L4.5 17.2" fill="currentColor" fillOpacity="0.14" />
    <circle cx="8.6" cy="12" r="0.7" fill="currentColor" stroke="none" />
    <path d="M14 12H20.5" />
    <path d="M17.8 9.3L20.5 12L17.8 14.7" />
  </svg>
);
