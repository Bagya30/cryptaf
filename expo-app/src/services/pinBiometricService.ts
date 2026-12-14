import { secureRandomBytes } from './secureRandom';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import {
  bytesToHex,
  computeLockoutUntilMs,
  derivePinHashHex,
  verifyPinRecord,
} from './pinKdf';

function pinKey(uid: string): string {
  return `cryptaf_pin_hash_v2_${uid}`;
}

function attemptsKey(uid: string): string {
  return `cryptaf_pin_attempts_v2_${uid}`;
}

function bioKey(uid: string): string {
  return `cryptaf_biometric_v2_${uid}`;
}

function totpKey(uid: string): string {
  return `cryptaf_totp_secret_v1_${uid}`;
}

interface AttemptState {
  failedAttempts: number;
  lockedUntilMs: number;
}

async function getAttemptState(uid: string): Promise<AttemptState> {
  const raw = await SecureStore.getItemAsync(attemptsKey(uid));
  if (!raw) return { failedAttempts: 0, lockedUntilMs: 0 };
  try {
    const parsed = JSON.parse(raw);
    return {
      failedAttempts: Number(parsed.failedAttempts) || 0,
      lockedUntilMs: Number(parsed.lockedUntilMs) || 0,
    };
  } catch {
    return { failedAttempts: 0, lockedUntilMs: 0 };
  }
}

export async function isPinConfigured(uid: string): Promise<boolean> {
  const stored = await SecureStore.getItemAsync(pinKey(uid));
  return Boolean(stored && stored.startsWith('pbkdf2_sha256:'));
}

export async function setVaultPin(uid: string, pin: string): Promise<void> {
  if (!/^[0-9]{4,6}$/.test(pin)) {
    throw new Error('PIN must be 4 to 6 digits.');
  }
  const saltHex = bytesToHex(secureRandomBytes(16));
  const hashHex = derivePinHashHex(pin, saltHex);
  await SecureStore.setItemAsync(pinKey(uid), `pbkdf2_sha256:${saltHex}:${hashHex}`);
  await SecureStore.deleteItemAsync(attemptsKey(uid));
}

export async function verifyVaultPin(
  uid: string,
  pin: string
): Promise<{ ok: boolean; lockedRemainingSec: number }> {
  const state = await getAttemptState(uid);
  const now = Date.now();
  if (state.lockedUntilMs > now) {
    return {
      ok: false,
      lockedRemainingSec: Math.ceil((state.lockedUntilMs - now) / 1000),
    };
  }

  const stored = await SecureStore.getItemAsync(pinKey(uid));
  if (!stored) {
    return { ok: false, lockedRemainingSec: 0 };
  }

  const match = verifyPinRecord(pin, stored);
  if (match) {
    await SecureStore.deleteItemAsync(attemptsKey(uid));
    return { ok: true, lockedRemainingSec: 0 };
  }

  const nextAttempts = state.failedAttempts + 1;
  const lockedUntilMs = computeLockoutUntilMs(nextAttempts, now);
  await SecureStore.setItemAsync(
    attemptsKey(uid),
    JSON.stringify({ failedAttempts: nextAttempts, lockedUntilMs })
  );
  return {
    ok: false,
    lockedRemainingSec:
      lockedUntilMs > now ? Math.ceil((lockedUntilMs - now) / 1000) : 0,
  };
}

export async function isBiometricAvailable(): Promise<boolean> {
  const hasHardware = await LocalAuthentication.hasHardwareAsync();
  const isEnrolled = await LocalAuthentication.isEnrolledAsync();
  return hasHardware && isEnrolled;
}

export async function isBiometricEnabled(uid: string): Promise<boolean> {
  const val = await SecureStore.getItemAsync(bioKey(uid));
  return val === 'true';
}

export async function setBiometricEnabled(
  uid: string,
  enabled: boolean
): Promise<void> {
  await SecureStore.setItemAsync(bioKey(uid), enabled ? 'true' : 'false');
}

export async function authenticateWithBiometrics(): Promise<boolean> {
  const available = await isBiometricAvailable();
  if (!available) return false;
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: 'Unlock Cryptaf Vault',
    cancelLabel: 'Use PIN',
    disableDeviceFallback: true,
  });
  return result.success;
}

/**
 * Local device TOTP secret storage scoped by UID (no MASTER_APP_KEY).
 * Note: Client-side SecureStore TOTP provides a local device gate only,
 * not server-enforced authorization.
 */
export async function getLocalTotpSecret(uid: string): Promise<string | null> {
  return SecureStore.getItemAsync(totpKey(uid));
}

export async function setLocalTotpSecret(
  uid: string,
  base32Secret: string
): Promise<void> {
  await SecureStore.setItemAsync(totpKey(uid), base32Secret);
}
