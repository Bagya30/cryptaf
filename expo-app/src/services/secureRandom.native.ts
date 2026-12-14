import { getRandomValues } from 'expo-crypto';

export function secureRandomBytes(length: number): Uint8Array {
  return getRandomValues(new Uint8Array(length));
}
