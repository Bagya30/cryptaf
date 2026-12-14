export function secureRandomBytes(length: number): Uint8Array {
  const webCrypto = globalThis.crypto;
  if (typeof webCrypto?.getRandomValues !== 'function') {
    throw new Error('Cryptographically secure randomness is unavailable.');
  }
  return webCrypto.getRandomValues(new Uint8Array(length));
}
