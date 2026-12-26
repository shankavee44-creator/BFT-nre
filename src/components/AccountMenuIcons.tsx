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

interface GemPalette {
  tableTop: string;
  tableMid: string;
  tableEdge: string;
  crownLeft: string;
  crownRight: string;
  pavLeft: string;
  pavCoreTop: string;
  pavCoreMid: string;
  pavCoreDeep: string;
  pavRight: string;
  backDepth: string;
  ribLight: string;
  ribDeep: string;
  strokeLight: string;
  strokeEdge: string;
  glintColor: string;
  glowBg: string;
}

const EMERALD_GEM_PALETTE: GemPalette = {
  tableTop: '#ecfdf5',
  tableMid: '#6ee7b7',
  tableEdge: '#34d399',
  crownLeft: '#a7f3d0',
  crownRight: '#10b981',
  pavLeft: '#059669',
  pavCoreTop: '#34d399',
  pavCoreMid: '#10b981',
  pavCoreDeep: '#047857',
  pavRight: '#047857',
  backDepth: '#065f46',
  ribLight: '#34d399',
  ribDeep: '#047857',
  strokeLight: '#ecfdf5',
  strokeEdge: '#6ee7b7',
  glintColor: '#ecfdf5',
  glowBg: 'radial-gradient(circle, rgba(16, 185, 129, 0.44) 0%, rgba(52, 211, 153, 0.16) 46%, transparent 74%)',
};

const ICE_BLUE_GEM_PALETTE: GemPalette = {
  tableTop: '#f0f9ff',
  tableMid: '#bae6fd',
  tableEdge: '#7dd3fc',
  crownLeft: '#e0f2fe',
  crownRight: '#38bdf8',
  pavLeft: '#0284c7',
  pavCoreTop: '#7dd3fc',
  pavCoreMid: '#38bdf8',
  pavCoreDeep: '#0284c7',
  pavRight: '#0369a1',
  backDepth: '#075985',
  ribLight: '#bae6fd',
  ribDeep: '#0284c7',
  strokeLight: '#f0f9ff',
  strokeEdge: '#bae6fd',
  glintColor: '#f0f9ff',
  glowBg: 'radial-gradient(circle, rgba(56, 189, 248, 0.44) 0%, rgba(125, 211, 252, 0.16) 46%, transparent 74%)',
};

const FacetedGemFaceSvg: React.FC<{
  uid: string;
  palette: GemPalette;
  variant: 'front' | 'back' | 'ribA' | 'ribB';
}> = ({ uid, palette, variant }) => {
  const isFront = variant === 'front';
  const isBack = variant === 'back';
  const isRib = variant === 'ribA' || variant === 'ribB';

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className="w-full h-full overflow-visible"
    >
      <defs>
        <clipPath id={`clip-${variant}-${uid}`}>
          <polygon points="7,4.2 17,4.2 21.2,9.8 12,20.8 2.8,9.8" />
        </clipPath>
        <linearGradient id={`tbl-${variant}-${uid}`} x1="7" y1="4" x2="17" y2="10" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.tableTop} />
          <stop offset="55%" stopColor={palette.tableMid} />
          <stop offset="100%" stopColor={palette.tableEdge} />
        </linearGradient>
        <linearGradient id={`pav-${variant}-${uid}`} x1="8" y1="9.8" x2="15" y2="20.8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.pavCoreTop} />
          <stop offset="52%" stopColor={palette.pavCoreMid} />
          <stop offset="100%" stopColor={palette.pavCoreDeep} />
        </linearGradient>
        <linearGradient id={`glint-${variant}-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="50%" stopColor={palette.glintColor} stopOpacity="0.92" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>

      {isBack ? (
        <>
          {/* Depth-shaded back crown & pavilion rim layer */}
          <polygon points="7,4.2 17,4.2 15.2,9.8 8.8,9.8" fill={palette.pavCoreMid} fillOpacity="0.9" />
          <polygon points="7,4.2 8.8,9.8 2.8,9.8" fill={palette.pavLeft} />
          <polygon points="17,4.2 21.2,9.8 15.2,9.8" fill={palette.backDepth} />
          <polygon points="2.8,9.8 8.8,9.8 12,20.8" fill={palette.backDepth} />
          <polygon points="8.8,9.8 15.2,9.8 12,20.8" fill={palette.pavRight} />
          <polygon points="15.2,9.8 21.2,9.8 12,20.8" fill={palette.backDepth} />
        </>
      ) : isRib ? (
        <>
          {/* Angled 3D crystal plane preventing thin-line collapse at 90deg/270deg */}
          <polygon points="7,4.2 17,4.2 15.2,9.8 8.8,9.8" fill={palette.tableMid} fillOpacity="0.94" />
          <polygon points="7,4.2 8.8,9.8 2.8,9.8" fill={variant === 'ribA' ? palette.crownLeft : palette.ribDeep} />
          <polygon points="17,4.2 21.2,9.8 15.2,9.8" fill={variant === 'ribA' ? palette.ribDeep : palette.crownRight} />
          <polygon points="2.8,9.8 8.8,9.8 12,20.8" fill={variant === 'ribA' ? palette.ribLight : palette.backDepth} />
          <polygon points="8.8,9.8 15.2,9.8 12,20.8" fill={`url(#pav-${variant}-${uid})`} />
          <polygon points="15.2,9.8 21.2,9.8 12,20.8" fill={variant === 'ribA' ? palette.backDepth : palette.ribLight} />
        </>
      ) : (
        <>
          {/* Front crown facets + table reflection */}
          <polygon points="7,4.2 17,4.2 15.2,9.8 8.8,9.8" fill={`url(#tbl-${variant}-${uid})`} />
          <polygon points="7,4.2 8.8,9.8 2.8,9.8" fill={palette.crownLeft} />
          <polygon points="17,4.2 21.2,9.8 15.2,9.8" fill={palette.crownRight} />

          {/* Front pavilion depth facets */}
          <polygon points="2.8,9.8 8.8,9.8 12,20.8" fill={palette.pavLeft} />
          <polygon points="8.8,9.8 15.2,9.8 12,20.8" fill={`url(#pav-${variant}-${uid})`} />
          <polygon points="15.2,9.8 21.2,9.8 12,20.8" fill={palette.pavRight} />
        </>
      )}

      {/* Crisp facet rim highlights */}
      <polyline
        points="7,4.2 17,4.2 21.2,9.8 12,20.8 2.8,9.8 7,4.2"
        fill="none"
        stroke={palette.strokeEdge}
        strokeOpacity={isFront ? 0.82 : 0.55}
        strokeWidth={isFront ? '0.72' : '0.62'}
        strokeLinejoin="round"
      />
      <polyline
        points="2.8,9.8 21.2,9.8"
        stroke={palette.strokeLight}
        strokeOpacity={isFront ? 0.9 : 0.58}
        strokeWidth="0.68"
      />
      <polyline
        points="7,4.2 8.8,9.8 12,20.8 15.2,9.8 17,4.2"
        fill="none"
        stroke={palette.strokeLight}
        strokeOpacity={isFront ? 0.68 : 0.45}
        strokeWidth="0.58"
        strokeLinejoin="round"
      />

      {/* Specular highlight sweep clipped inside diamond contour */}
      {(isFront || isBack) && (
        <g clipPath={`url(#clip-${variant}-${uid})`}>
          <rect
            x="4"
            y="-4"
            width="8"
            height="32"
            fill={`url(#glint-${variant}-${uid})`}
            className="bft-diamond-shimmer-glint"
          />
        </g>
      )}

      {isFront && (
        <path
          d="M5.2 2.4L5.65 3.65L6.9 4.1L5.65 4.55L5.2 5.8L4.75 4.55L3.5 4.1L4.75 3.65Z"
          fill={palette.strokeLight}
          fillOpacity="0.92"
        />
      )}
    </svg>
  );
};

const True3DDiamondGem: React.FC<{
  className?: string;
  palette: GemPalette;
}> = ({ className = 'w-7 h-7', palette }) => {
  const uid = React.useId().replace(/:/g, '');
  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 overflow-visible ${className}`}
      aria-hidden="true"
    >
      {/* Ambient outer jewel glow (kept outside preserve-3d stage so 3D planes never flatten) */}
      <span
        className="pointer-events-none absolute -inset-1.5 rounded-full opacity-90"
        style={{ background: palette.glowBg }}
      />
      {/* 360px 3D Perspective Stage */}
      <span className="relative w-full h-full flex items-center justify-center overflow-visible bft-3d-gem-stage">
        <span className="relative w-full h-full block overflow-visible bft-3d-gem-rotor">
          {/* Interlocking 3D crystal planes for solid multi-angle faceted volume */}
          <span
            className="absolute inset-0 block overflow-visible"
            style={{ transform: 'rotateY(60deg)', backfaceVisibility: 'visible' }}
          >
            <FacetedGemFaceSvg uid={uid} palette={palette} variant="ribA" />
          </span>
          <span
            className="absolute inset-0 block overflow-visible"
            style={{ transform: 'rotateY(-60deg)', backfaceVisibility: 'visible' }}
          >
            <FacetedGemFaceSvg uid={uid} palette={palette} variant="ribB" />
          </span>
          {/* Back depth & rim face */}
          <span
            className="absolute inset-0 block overflow-visible"
            style={{ transform: 'translateZ(-2.4px) rotateY(180deg)', backfaceVisibility: 'visible' }}
          >
            <FacetedGemFaceSvg uid={uid} palette={palette} variant="back" />
          </span>
          {/* Front primary crown & pavilion face */}
          <span
            className="absolute inset-0 block overflow-visible"
            style={{ transform: 'translateZ(2.4px)', backfaceVisibility: 'visible' }}
          >
            <FacetedGemFaceSvg uid={uid} palette={palette} variant="front" />
          </span>
        </span>
      </span>
    </span>
  );
};

export const SelfCapitalDiamondIcon: React.FC<MenuIconProps> = ({
  className = 'w-7 h-7',
}) => <True3DDiamondGem className={className} palette={EMERALD_GEM_PALETTE} />;

export const FundedIceDiamondIcon: React.FC<MenuIconProps> = ({
  className = 'w-7 h-7',
}) => <True3DDiamondGem className={className} palette={ICE_BLUE_GEM_PALETTE} />;

export const MobileLiveDiamondIcon: React.FC<MenuIconProps> = ({
  className = 'w-4 h-4',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <polygon points="7,4.2 17,4.2 21.2,9.8 12,20.8 2.8,9.8" fill="#10b981" />
    <polygon points="7,4.2 17,4.2 15.2,9.8 8.8,9.8" fill="#6ee7b7" />
    <polygon points="7,4.2 8.8,9.8 2.8,9.8" fill="#a7f3d0" />
    <polygon points="8.8,9.8 15.2,9.8 12,20.8" fill="#34d399" />
    <polygon points="15.2,9.8 21.2,9.8 12,20.8" fill="#047857" />
    <polyline
      points="7,4.2 17,4.2 21.2,9.8 12,20.8 2.8,9.8 7,4.2"
      stroke="#a7f3d0"
      strokeOpacity="0.65"
      strokeWidth="0.9"
      strokeLinejoin="round"
    />
  </svg>
);

export const MobileFundedDiamondIcon: React.FC<MenuIconProps> = ({
  className = 'w-4 h-4',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <polygon points="7,4.2 17,4.2 21.2,9.8 12,20.8 2.8,9.8" fill="#38bdf8" />
    <polygon points="7,4.2 17,4.2 15.2,9.8 8.8,9.8" fill="#bae6fd" />
    <polygon points="7,4.2 8.8,9.8 2.8,9.8" fill="#e0f2fe" />
    <polygon points="8.8,9.8 15.2,9.8 12,20.8" fill="#7dd3fc" />
    <polygon points="15.2,9.8 21.2,9.8 12,20.8" fill="#0284c7" />
    <polyline
      points="7,4.2 17,4.2 21.2,9.8 12,20.8 2.8,9.8 7,4.2"
      stroke="#e0f2fe"
      strokeOpacity="0.7"
      strokeWidth="0.9"
      strokeLinejoin="round"
    />
  </svg>
);

export const DemoAccountBadgeIcon: React.FC<MenuIconProps> = ({
  className = 'w-4 h-4',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <rect
      x="2.5"
      y="2.5"
      width="19"
      height="19"
      rx="5.5"
      fill="#2a1f0a"
      stroke="#f5b749"
      strokeWidth="1.6"
    />
    <path
      d="M8.5 7.2H12.2C14.7 7.2 16.4 9.1 16.4 12C16.4 14.9 14.7 16.8 12.2 16.8H8.5V7.2Z"
      stroke="#f5b749"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <circle cx="12.1" cy="12" r="1.4" fill="#fcd34d" />
  </svg>
);


