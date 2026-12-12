export type AuthGateStatus =
  | 'unauthenticated'
  | 'loading_security'
  | 'security_error'
  | 'email_unverified'
  | 'totp_required'
  | 'pin_locked'
  | 'authenticated';

export interface AuthSessionSnapshot {
  epoch: number;
  uid: string | null;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  twoFactorPassed: boolean;
  pinConfigured: boolean;
  pinUnlocked: boolean;
  securityStatus: 'idle' | 'loading' | 'loaded' | 'error';
  securityError: string | null;
}

export function createInitialAuthSnapshot(): AuthSessionSnapshot {
  return {
    epoch: 0,
    uid: null,
    emailVerified: false,
    twoFactorEnabled: false,
    twoFactorPassed: false,
    pinConfigured: false,
    pinUnlocked: false,
    securityStatus: 'idle',
    securityError: null,
  };
}

export function requiresLegacyTotp(profile: Record<string, unknown> | undefined): boolean {
  if (!profile) throw new Error('Your account security settings are unavailable.');
  if (profile.twoFactorEnabled === false) return false;
  if (!('twoFactorEnabled' in profile) && !('totpSecret' in profile)) return false;
  if (profile.twoFactorEnabled !== true) {
    throw new Error('Your authenticator setup is unavailable.');
  }
  return true;
}

export function resolveAuthGateStatus(s: AuthSessionSnapshot): AuthGateStatus {
  if (!s.uid) return 'unauthenticated';
  if (!s.emailVerified) return 'email_unverified';
  if (s.securityStatus === 'idle' || s.securityStatus === 'loading') {
    return 'loading_security';
  }
  if (s.securityStatus === 'error') {
    return 'security_error';
  }
  if (s.twoFactorEnabled && !s.twoFactorPassed) {
    return 'totp_required';
  }
  if (s.pinConfigured && !s.pinUnlocked) {
    return 'pin_locked';
  }
  return 'authenticated';
}

export function isSecurityResultCurrent(
  current: AuthSessionSnapshot,
  requestEpoch: number,
  requestUid: string
): boolean {
  return current.epoch === requestEpoch && current.uid === requestUid;
}

export interface PrivateViewScope {
  active: boolean;
  epoch: number;
}

export function changePrivateViewScope(
  current: PrivateViewScope,
  active: boolean
): PrivateViewScope {
  return current.active === active ? current : { active, epoch: current.epoch + 1 };
}

export function canShowPrivateView(
  current: PrivateViewScope,
  openEpoch: number,
  uid: string,
  authenticatedUid: string | undefined
): boolean {
  return current.active && current.epoch === openEpoch && uid === authenticatedUid;
}
