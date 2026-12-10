import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

const PIN_HASH_KEY = 'cryptaf_pin_hash_v1';
const BIOMETRIC_ENABLED_KEY = 'cryptaf_biometric_enabled_v1';

async function hashPinWithSalt(pin: string, saltHex: string): Promise<string> {
  return Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${saltHex}:${pin}`
  );
}

export async function isPinConfigured(): Promise<boolean> {
  const stored = await SecureStore.getItemAsync(PIN_HASH_KEY);
  return Boolean(stored && stored.includes(':'));
}

export async function setVaultPin(pin: string): Promise<void> {
  if (!/^[0-9]{4,6}$/.test(pin)) {
    throw new Error('PIN must be 4 to 6 digits.');
  }
  const saltBytes = Crypto.getRandomBytes(16);
  const saltHex = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const digest = await hashPinWithSalt(pin, saltHex);
  await SecureStore.setItemAsync(PIN_HASH_KEY, `${saltHex}:${digest}`);
}

export async function verifyVaultPin(pin: string): Promise<boolean> {
  const stored = await SecureStore.getItemAsync(PIN_HASH_KEY);
  if (!stored || !stored.includes(':')) return false;
  const [saltHex, expectedHash] = stored.split(':');
  const actualHash = await hashPinWithSalt(pin, saltHex);
  return actualHash === expectedHash;
}

export async function clearVaultPin(): Promise<void> {
  await SecureStore.deleteItemAsync(PIN_HASH_KEY);
}

export async function isBiometricAvailable(): Promise<boolean> {
  const hasHardware = await LocalAuthentication.hasHardwareAsync();
  const isEnrolled = await LocalAuthentication.isEnrolledAsync();
  return hasHardware && isEnrolled;
}

export async function isBiometricEnabled(): Promise<boolean> {
  const val = await SecureStore.getItemAsync(BIOMETRIC_ENABLED_KEY);
  return val === 'true';
}

export async function setBiometricEnabled(enabled: boolean): Promise<void> {
  await SecureStore.setItemAsync(
    BIOMETRIC_ENABLED_KEY,
    enabled ? 'true' : 'false'
  );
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
