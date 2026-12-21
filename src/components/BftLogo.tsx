import React, { useState } from 'react';

const RAW_BASE_URL =
  typeof import.meta !== 'undefined' &&
  (import.meta as any).env &&
  typeof (import.meta as any).env.BASE_URL === 'string'
    ? (import.meta as any).env.BASE_URL
    : '/';

const NORMALIZED_BASE_URL = RAW_BASE_URL.endsWith('/') ? RAW_BASE_URL : `${RAW_BASE_URL}/`;

export const BFT_BULL_LOGO_SRC = `${NORMALIZED_BASE_URL}assets/aistudio/Gemini_Generated_Image_81ad19efd97b4d42_02cae0a4.jpeg`;
export const BFT_BULL_LOGO_SVG_SRC = `${NORMALIZED_BASE_URL}bft-logo.png`;

export interface BftLogoProps {
  /** Responsive height preset */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  /** Custom wrapper classes */
  className?: string;
  /** Custom image height/sizing classes (overrides size preset if provided) */
  imgClassName?: string;
  /** Accessible alt text */
  alt?: string;
  /** Test ID for automated verification */
  testId?: string;
}

const SIZE_CLASSES: Record<NonNullable<BftLogoProps['size']>, string> = {
  xs: 'h-6 w-6 sm:h-7 sm:w-7',
  sm: 'h-8 w-8 sm:h-9 sm:w-9',
  md: 'h-9 w-9 sm:h-10 sm:w-10 md:h-11 md:w-11',
  lg: 'h-11 w-11 sm:h-12 sm:w-12 md:h-14 md:w-14',
  xl: 'h-14 w-14 sm:h-16 sm:w-16 md:h-20 md:w-20',
};

export const BftLogo: React.FC<BftLogoProps> = ({
  size = 'md',
  className = '',
  imgClassName,
  alt = 'Binary Funded Trader (BFT) Logo',
  testId = 'bft-official-logo',
}) => {
  const [imgSrc, setImgSrc] = useState<string>(BFT_BULL_LOGO_SRC);
  const resolvedSizeClass = (imgClassName || SIZE_CLASSES[size]).replace(/\bw-auto\b/g, '').trim();
  const isFullCanvasAsset = imgSrc === BFT_BULL_LOGO_SRC;

  return (
    <span
      data-testid={testId}
      className={`inline-block shrink-0 select-none relative overflow-hidden rounded-lg bg-[#050709] aspect-square align-middle ${resolvedSizeClass} ${className}`}
    >
      <img
        src={imgSrc}
        data-original-src={BFT_BULL_LOGO_SRC}
        alt={alt}
        width={44}
        height={44}
        decoding="async"
        onError={() => {
          if (imgSrc === BFT_BULL_LOGO_SRC) {
            setImgSrc(BFT_BULL_LOGO_SVG_SRC);
          }
        }}
        className={`absolute inset-0 w-full h-full object-cover block transition-transform duration-200 ${
          isFullCanvasAsset ? 'scale-[1.82]' : 'scale-100'
        }`}
      />
    </span>
  );
};
