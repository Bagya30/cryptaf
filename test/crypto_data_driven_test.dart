import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/totp_service.dart';
import 'package:otp/otp.dart';

void main() {
  final crypto = CryptoService();
  final totp = TOTPService();

  group('Data-driven Crypto & TOTP cases', () {
    for (final size in [
      0, 1, 15, 16, 17, 31, 32, 33, 64, 128, 255, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536
    ]) {
      test('DEK round-trip for boundary size $size bytes', () {
        final payload = Uint8List.fromList(List.generate(size, (i) => (i * 19 + 3) % 256));
        final dek = crypto.generateDEK();
        final env = crypto.encryptFileGCM(payload, dek);
        final dec = crypto.decryptFileGCM(env.ciphertext, dek, ivBase64: env.ivBase64);
        expect(dec, equals(payload));
      });
    }

    final magicHeaders = <String, List<int>>{
      'PDF': [0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x37],
      'PNG': [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A],
      'JPEG': [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46],
      'ZIP': [0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00],
      'ELF': [0x7F, 0x45, 0x4C, 0x46, 0x02, 0x01, 0x01, 0x00],
    };
    for (final entry in magicHeaders.entries) {
      test('DEK round-trip preserves ${entry.key} magic header', () {
        final payload = Uint8List.fromList(entry.value);
        final dek = crypto.generateDEK();
        final env = crypto.encryptFileGCM(payload, dek);
        final dec = crypto.decryptFileGCM(env.ciphertext, dek, ivBase64: env.ivBase64);
        expect(dec, equals(payload));
      });
    }

    for (final text in [
      'ASCII simple',
      'Line1\nLine2\r\nLine3',
      'Special !@#\$%^&*()_+-=[]{}|;:,.<>?',
      'Unicode: café résumé naïve',
      'Emoji: 🔐🛡️🗝️📄',
      'CJK: 暗号化テストデータ',
      'RTL: مرحبا بالعالم',
      'Mixed: Cryptaf-2026-αβγ-テスト',
    ]) {
      test('DEK round-trip for UTF-8 string (${text.length} chars)', () {
        final payload = Uint8List.fromList(utf8.encode(text));
        final dek = crypto.generateDEK();
        final env = crypto.encryptFileGCM(payload, dek);
        final dec = crypto.decryptFileGCM(env.ciphertext, dek, ivBase64: env.ivBase64);
        expect(utf8.decode(dec), equals(text));
      });
    }

    for (final idx in List.generate(15, (i) => i + 1)) {
      test('Double-wrap vector #$idx: independent owner & nominee unwrap', () {
        final dek = crypto.generateDEK();
        final ownerSalt = crypto.generateSalt();
        final nomSalt = crypto.generateSalt();
        final ownerKek = crypto.deriveKey('OwnerPass#$idx', ownerSalt);
        final nomKey = crypto.generateOfflineNomineeKey();
        final nomKek = crypto.deriveKey(nomKey, nomSalt);

        final ownerWrap = crypto.encryptFileGCM(Uint8List.fromList(utf8.encode(dek)), ownerKek, saltBase64: ownerSalt);
        final nomWrap = crypto.encryptFileGCM(Uint8List.fromList(utf8.encode(dek)), nomKek, saltBase64: nomSalt);

        expect(ownerWrap.ivBase64, isNot(equals(nomWrap.ivBase64)));
        final u1 = utf8.decode(crypto.decryptFileGCM(ownerWrap.ciphertext, ownerKek, ivBase64: ownerWrap.ivBase64));
        final u2 = utf8.decode(crypto.decryptFileGCM(nomWrap.ciphertext, nomKek, ivBase64: nomWrap.ivBase64));
        expect(u1, equals(dek));
        expect(u2, equals(dek));
        expect(() => crypto.decryptFileGCM(ownerWrap.ciphertext, nomKek, ivBase64: ownerWrap.ivBase64), throwsA(anything));
      });
    }

    for (final idx in List.generate(30, (i) => i + 1)) {
      test('deriveKey vector #$idx is deterministic and salt/password sensitive', () {
        final s1 = crypto.generateSalt();
        final s2 = crypto.generateSalt();
        final k1a = crypto.deriveKey('VaultPass#$idx', s1);
        final k1b = crypto.deriveKey('VaultPass#$idx', s1);
        final k2 = crypto.deriveKey('VaultPass#$idx', s2);
        final k3 = crypto.deriveKey('OtherPass#$idx', s1);
        expect(k1a, equals(k1b));
        expect(k1a, isNot(equals(k2)));
        expect(k1a, isNot(equals(k3)));
      });
    }

    for (final idx in List.generate(25, (i) => i + 1)) {
      test('Wrong DEK #$idx fails decryption', () {
        final d1 = crypto.generateDEK();
        final d2 = crypto.generateDEK();
        final env = crypto.encryptFileGCM(Uint8List.fromList([idx, idx + 1, idx + 2, 255]), d1);
        expect(() => crypto.decryptFileGCM(env.ciphertext, d2, ivBase64: env.ivBase64), throwsA(anything));
      });
    }

    test('Wrong DEK fails decryption', () {
      final dek1 = crypto.generateDEK();
      final dek2 = crypto.generateDEK();
      final env = crypto.encryptFileGCM(Uint8List.fromList([1, 2, 3, 4]), dek1);
      expect(() => crypto.decryptFileGCM(env.ciphertext, dek2, ivBase64: env.ivBase64), throwsA(anything));
    });

    test('TOTP rejects code from 2 steps ago', () {
      const secret = 'JBSWY3DPEHPK3PXP';
      final now = DateTime.now().millisecondsSinceEpoch;
      final oldCode = OTP.generateTOTPCodeString(secret, now - 60000, isGoogle: true, algorithm: Algorithm.SHA1);
      expect(totp.verifyTOTP(secret, oldCode), isFalse);
    });

    for (final size in [2, 3, 7, 13, 19, 29, 47, 63, 65, 99, 127, 129, 257, 511, 513, 1023, 1025, 2047, 4095, 8191]) {
      test('GCM round-trip for prime/off-block size $size bytes', () {
        final payload = Uint8List.fromList(List.generate(size, (i) => (i * 37 + 11) % 256));
        final dek = crypto.generateDEK();
        final env = crypto.encryptFileGCM(payload, dek);
        final dec = crypto.decryptFileGCM(env.ciphertext, dek, ivBase64: env.ivBase64);
        expect(dec, equals(payload));
      });
    }

    for (final idx in List.generate(15, (i) => i + 1)) {
      test('Unique IV/nonce non-reuse #$idx for identical plaintext and same DEK', () {
        final payload = Uint8List.fromList(utf8.encode('Identical payload #$idx'));
        final dek = crypto.generateDEK();
        final env1 = crypto.encryptFileGCM(payload, dek);
        final env2 = crypto.encryptFileGCM(payload, dek);
        expect(env1.ivBase64, isNot(equals(env2.ivBase64)));
        expect(env1.ciphertext, isNot(equals(env2.ciphertext)));
      });
    }
  });
}
