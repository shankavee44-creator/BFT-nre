import type { UserProfile } from '../types/index.ts';

export const CUSTOM_AVATAR_STORAGE_PREFIX = 'bft_custom_avatar_v1_';

/**
 * Determines whether the provided avatar URL represents a user-customized
 * avatar rather than empty/placeholder/oversized-sentinel values.
 */
export function resolveCustomAvatarUrl(
  avatarUrl: string | undefined | null,
  defaultPlaceholders: readonly string[] = []
): string | null {
  if (!avatarUrl || typeof avatarUrl !== 'string') return null;
  const trimmed = avatarUrl.trim();
  if (!trimmed) return null;
  if (trimmed === '[SAVED_DOC_TOO_LARGE]') return null;
  if (defaultPlaceholders.length > 0 && defaultPlaceholders[0] === trimmed) {
    return null;
  }
  return trimmed;
}

/**
 * Builds a deterministic localStorage key for backing up compressed custom avatars
 * per user so background profile row polls never wipe a newly uploaded avatar.
 */
export function getCustomAvatarStorageKey(profile: Pick<UserProfile, 'id' | 'email'> | null | undefined): string {
  const cleanEmail = (profile?.email || '').trim().toLowerCase();
  const cleanId = (profile?.id || '').trim().toLowerCase();
  const identifier = cleanEmail || cleanId || 'guest';
  return `${CUSTOM_AVATAR_STORAGE_PREFIX}${identifier}`;
}

export function persistCustomAvatarBackup(
  profile: Pick<UserProfile, 'id' | 'email'> | null | undefined,
  avatarUrl: string | null
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const key = getCustomAvatarStorageKey(profile);
    if (!avatarUrl) {
      localStorage.removeItem(key);
    } else if (avatarUrl.length <= 45000) {
      localStorage.setItem(key, avatarUrl);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function loadCustomAvatarBackup(
  profile: Pick<UserProfile, 'id' | 'email'> | null | undefined
): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const key = getCustomAvatarStorageKey(profile);
    const val = localStorage.getItem(key);
    return val && val.trim().length > 0 ? val : null;
  } catch {
    return null;
  }
}

/**
 * Compresses an uploaded image File on a square canvas (max `maxDimension`px)
 * so the resulting data URL stays well beneath the 50 KB profile storage cap.
 */
export async function compressAvatarFileToDataUrl(
  file: File,
  options: { maxDimension?: number; quality?: number; maxLength?: number } = {}
): Promise<string> {
  const maxDimension = options.maxDimension ?? 160;
  const initialQuality = options.quality ?? 0.82;
  const maxLength = options.maxLength ?? 42000;

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read selected image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') {
    return rawDataUrl;
  }

  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = Math.max(1, img.naturalWidth || img.width || maxDimension);
        const srcH = Math.max(1, img.naturalHeight || img.height || maxDimension);
        const canvas = document.createElement('canvas');
        canvas.width = maxDimension;
        canvas.height = maxDimension;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl.slice(0, maxLength));
          return;
        }
        // Center-crop to 1:1 square for crisp circular/rounded-square header avatars
        const side = Math.min(srcW, srcH);
        const sx = Math.max(0, (srcW - side) / 2);
        const sy = Math.max(0, (srcH - side) / 2);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, maxDimension, maxDimension);

        let quality = initialQuality;
        let output = canvas.toDataURL('image/jpeg', quality);
        while (output.length > maxLength && quality > 0.35) {
          quality = Number((quality - 0.12).toFixed(2));
          output = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(output);
      } catch {
        resolve(rawDataUrl.length <= maxLength ? rawDataUrl : rawDataUrl.slice(0, maxLength));
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

/**
 * Determines the active KYC flow step (1 = Personal Details, 2 = Document & Selfie Upload)
 * cleanly from profile lock state and any requested focus step.
 */
export function resolveInitialProfileKycStep(
  profileLocked: boolean | undefined,
  preferredStep?: 1 | 2
): 1 | 2 {
  if (!profileLocked) return 1;
  if (preferredStep === 1) return 1;
  return 2;
}
