import { cbc, gcm } from '@noble/ciphers/aes.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';

export interface EncryptionResult {
  encryptedBytes: Uint8List;
  iv: string;
}

export type Uint8List = Uint8Array;

export interface GCMEnvelopeMap {
  ciphertext: string;
  iv: string;
  salt?: string;
  v: number;
}

export class GCMEnvelope {
  readonly ciphertext: Uint8Array;
  readonly ivBase64: string;
  readonly saltBase64?: string;
  readonly cryptoVersion: number;

  constructor(params: {
    ciphertext: Uint8Array;
    ivBase64: string;
    saltBase64?: string;
    cryptoVersion?: number;
  }) {
    this.ciphertext = params.ciphertext;
    this.ivBase64 = params.ivBase64;
    this.saltBase64 = params.saltBase64;
    this.cryptoVersion = params.cryptoVersion ?? 1;
  }

  toMap(): GCMEnvelopeMap {
    return {
      ciphertext: bytesToBase64(this.ciphertext),
      iv: this.ivBase64,
      ...(this.saltBase64 !== undefined ? { salt: this.saltBase64 } : {}),
      v: this.cryptoVersion,
    };
  }

  static fromMap(map: GCMEnvelopeMap): GCMEnvelope {
    return new GCMEnvelope({
      ciphertext: base64ToBytes(map.ciphertext),
      ivBase64: map.iv,
      saltBase64: map.salt,
      cryptoVersion: map.v ?? 1,
    });
  }
}

function getRandomBytes(length: number): Uint8Array {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const out = new Uint8Array(length);
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  throw new Error('Cryptographically secure random generator unavailable.');
}

const B64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    out += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : 0;
    const c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : 0;
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[p++] = (triplet >> 16) & 0xff;
    if (i + 2 < clean.length) out[p++] = (triplet >> 8) & 0xff;
    if (i + 3 < clean.length) out[p++] = triplet & 0xff;
  }
  return out;
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export class CryptoService {
  constructor(private readonly secureRandomBytes = getRandomBytes) {}

  /**
   * Matches Flutter CryptoService.deriveKey: PBKDF2-HMAC-SHA256, 10,000 iterations,
   * UTF-8 password & UTF-8 salt, 32-byte key returned as base64.
   */
  deriveKey(password: string, salt: string): string {
    const keyBytes = pbkdf2(
      sha256,
      utf8Encoder.encode(password),
      utf8Encoder.encode(salt),
      { c: 10_000, dkLen: 32 }
    );
    return bytesToBase64(keyBytes);
  }

  /**
   * Matches Flutter CryptoService.deriveKeyV2: PBKDF2-HMAC-SHA256, 100,000 iterations.
   */
  async deriveKeyV2(
    password: string,
    salt: string,
    iterations: number = 100_000
  ): Promise<string> {
    const keyBytes = pbkdf2(
      sha256,
      utf8Encoder.encode(password),
      utf8Encoder.encode(salt),
      { c: iterations, dkLen: 32 }
    );
    return bytesToBase64(keyBytes);
  }

  /**
   * Matches Flutter CryptoService.encryptFile: AES-256-CBC with 16-byte IV and PKCS7 padding.
   */
  encryptFile(
    fileBytes: Uint8Array,
    keyBase64: string,
    ivBase64?: string
  ): EncryptionResult {
    const key = base64ToBytes(keyBase64);
    if (key.length !== 32) {
      throw new Error('AES-256 key must be 32 bytes.');
    }
    const iv = ivBase64 ? base64ToBytes(ivBase64) : this.secureRandomBytes(16);
    if (iv.length !== 16) {
      throw new Error('AES-CBC IV must be 16 bytes.');
    }
    const encryptedBytes = cbc(key, iv).encrypt(fileBytes);
    return { encryptedBytes, iv: bytesToBase64(iv) };
  }

  /**
   * Matches Flutter CryptoService.decryptFile: AES-256-CBC with 16-byte IV.
   */
  decryptFile(
    encryptedBytes: Uint8Array,
    keyBase64: string,
    ivBase64?: string
  ): Uint8Array {
    const key = base64ToBytes(keyBase64);
    if (key.length !== 32) {
      throw new Error('AES-256 key must be 32 bytes.');
    }
    const iv = ivBase64 ? base64ToBytes(ivBase64) : new Uint8Array(16);
    if (iv.length !== 16) {
      throw new Error('AES-CBC IV must be 16 bytes.');
    }
    return cbc(key, iv).decrypt(encryptedBytes);
  }

  /**
   * Matches Flutter CryptoService.encryptFileGCM: AES-256-GCM with 12-byte nonce
   * and 16-byte authentication tag appended to ciphertext.
   */
  encryptFileGCM(
    fileBytes: Uint8Array,
    keyBase64: string,
    ivBase64?: string,
    saltBase64?: string
  ): GCMEnvelope {
    const key = base64ToBytes(keyBase64);
    if (key.length !== 32) {
      throw new Error('AES-256-GCM key must be 32 bytes.');
    }
    const iv = ivBase64 ? base64ToBytes(ivBase64) : this.secureRandomBytes(12);
    if (iv.length !== 12) {
      throw new Error('AES-GCM nonce must be 12 bytes.');
    }
    const ciphertext = gcm(key, iv).encrypt(fileBytes);
    return new GCMEnvelope({
      ciphertext,
      ivBase64: bytesToBase64(iv),
      saltBase64,
    });
  }

  /**
   * Matches Flutter CryptoService.decryptFileGCM: AES-256-GCM.
   * Fails closed on authentication tag mismatch or malformed metadata.
   */
  decryptFileGCM(
    encryptedBytes: Uint8Array,
    keyBase64: string,
    ivBase64: string
  ): Uint8Array {
    if (!ivBase64) {
      throw new Error('AES-GCM nonce (ivBase64) is required.');
    }
    const key = base64ToBytes(keyBase64);
    if (key.length !== 32) {
      throw new Error('AES-256-GCM key must be 32 bytes.');
    }
    const iv = base64ToBytes(ivBase64);
    if (iv.length !== 12) {
      throw new Error('AES-GCM nonce must be 12 bytes.');
    }
    if (encryptedBytes.length < 16) {
      throw new Error('Malformed AES-GCM ciphertext.');
    }
    return gcm(key, iv).decrypt(encryptedBytes);
  }

  generateDEK(): string {
    return bytesToBase64(this.secureRandomBytes(32));
  }

  generateSalt(): string {
    return bytesToBase64(this.secureRandomBytes(16));
  }

  generateOfflineNomineeKey(): string {
    const chars =
      'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#%^&*';
    const bytes = this.secureRandomBytes(12);
    let out = '';
    for (let i = 0; i < 12; i++) {
      out += chars[bytes[i] % chars.length];
    }
    return out;
  }

  encryptString(text: string, keyBase64: string): string {
    const res = this.encryptFile(utf8Encoder.encode(text), keyBase64);
    return `${res.iv}:${bytesToBase64(res.encryptedBytes)}`;
  }

  decryptStringStrict(cipherText: string, keyBase64: string): string {
    const parts = cipherText.split(':');
    if (parts.length !== 2) {
      throw new Error('Malformed encrypted string format.');
    }
    const decBytes = this.decryptFile(
      base64ToBytes(parts[1]),
      keyBase64,
      parts[0]
    );
    return utf8Decoder.decode(decBytes);
  }
}
