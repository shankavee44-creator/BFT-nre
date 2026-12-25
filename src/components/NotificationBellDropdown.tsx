import React from 'react';
import type { TradingAccount, UserProfile } from '../types/index.ts';
import { HeaderNotificationCenter } from './HeaderNotificationCenter';
import { ScopedErrorBoundary } from './ScopedErrorBoundary';

export interface NotificationBellDropdownProps {
  userProfile: UserProfile;
  accounts: TradingAccount[];
  onUpdateProfile: (profile: UserProfile) => void;
  onUpdateAccount?: (account: TradingAccount) => void;
  onTriggerInstantToast?: (toast: {
    type: 'success' | 'error';
    title: string;
    message: string;
  }) => void;
}

/**
 * Unified Dashboard Notification Bell delegating to the Neon-backed HeaderNotificationCenter
 * so both Terminal and Dashboard headers stay 100% consistent across PC & Mobile.
 */
export const NotificationBellDropdown: React.FC<NotificationBellDropdownProps> = ({
  userProfile,
}) => {
  return (
    <ScopedErrorBoundary scope="Notifications" compact resetKeys={[userProfile?.id]}>
      <HeaderNotificationCenter userId={userProfile?.id} />
    </ScopedErrorBoundary>
  );
};
