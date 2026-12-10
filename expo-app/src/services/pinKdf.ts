import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const PIN_KDF_ITERATIONS = 50_000;
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_BASE_LOCKOUT_MS = 30_000;
export const PIN_MAX_LOCKOUT_MS = 15 * 60 * 1000;

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function derivePinHashHex(
  pin: string,
  saltHex: string,
  iterations: number = PIN_KDF_ITERATIONS
): string {
  const derived = pbkdf2(sha256, pin, hexToBytes(saltHex), {
    c: iterations,
    dkLen: 32,
  });
  return bytesToHex(derived);
}

export function verifyPinRecord(pin: string, storedRecord: string): boolean {
  const parts = storedRecord.split(':');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2_sha256') return false;
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex || expectedHex.length !== 64) return false;
  const actualHex = derivePinHashHex(pin, saltHex);
  return constantTimeEqual(hexToBytes(actualHex), hexToBytes(expectedHex));
}

export function computeLockoutUntilMs(
  failedAttempts: number,
  nowMs: number = Date.now()
): number {
  if (failedAttempts < PIN_MAX_ATTEMPTS) return 0;
  const exponent = Math.min(failedAttempts - PIN_MAX_ATTEMPTS, 5);
  const duration = Math.min(
    PIN_BASE_LOCKOUT_MS * Math.pow(2, exponent),
    PIN_MAX_LOCKOUT_MS
  );
  return nowMs + duration;
}
