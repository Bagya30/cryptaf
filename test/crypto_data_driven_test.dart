import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/totp_service.dart';

void main() {
  group('Data-driven Crypto & TOTP cases', () {
    final cases = [
      ('empty_payload', Uint8List(0), 'Pass#Empty0'),
      ('small_text', Uint8List.fromList(utf8.encode('hello cryptaf')), 'Pass#Small1'),
      ('binary_1kb', Uint8List.fromList(List.generate(1024, (i) => i % 251)), 'Pass#Bin1K'),
      ('binary_64kb', Uint8List.fromList(List.generate(65536, (i) => (i * 7) % 256)), 'Pass#Bin64K'),
    ];

    for (final (label, payload, _) in cases) {
      test('DEK round-trip for $label (${payload.length} bytes)', () async {
        final dek = CryptoService.generateDEK();
        final env = await CryptoService.encryptBytes(payload, dek);
        final dec = await CryptoService.decryptBytes(env, dek);
        expect(dec, equals(payload));
      });
    }

    test('Wrong DEK fails decryption', () async {
      final dek1 = CryptoService.generateDEK();
      final dek2 = CryptoService.generateDEK();
      final env = await CryptoService.encryptBytes(Uint8List.fromList([1, 2, 3, 4]), dek1);
      expect(() => CryptoService.decryptBytes(env, dek2), throwsException);
    });

    test('Tampered ciphertext fails authentication', () async {
      final dek = CryptoService.generateDEK();
      final env = await CryptoService.encryptBytes(Uint8List.fromList([10, 20, 30, 40]), dek);
      final tampered = Uint8List.fromList(env.ciphertext);
      tampered[0] ^= 0xFF;
      final badEnv = GCMEnvelope(
        ciphertext: tampered,
        nonce: env.nonce,
        mac: env.mac,
        salt: env.salt,
      );
      expect(() => CryptoService.decryptBytes(badEnv, dek), throwsException);
    });

    test('TOTP rejects code from 2 steps ago', () {
      const secret = 'JBSWY3DPEHPK3PXP';
      final now = DateTime.now().toUtc();
      final oldCode = TOTPService.generateTOTP(secret, time: now.subtract(const Duration(seconds: 60)));
      expect(TOTPService.verifyTOTP(secret, oldCode, time: now), isFalse);
    });

    for (final size in [1, 15, 16, 17, 31, 32, 33, 64, 128, 256, 512, 2048, 8192, 16384]) {
      test('DEK round-trip for boundary size $size bytes', () async {
        final payload = Uint8List.fromList(List.generate(size, (i) => (i * 19 + 3) % 256));
        final dek = CryptoService.generateDEK();
        final env = await CryptoService.encryptBytes(payload, dek);
        final dec = await CryptoService.decryptBytes(env, dek);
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
    ]) {
      test('DEK round-trip for UTF-8 string (${text.length} chars)', () async {
        final payload = Uint8List.fromList(utf8.encode(text));
        final dek = CryptoService.generateDEK();
        final env = await CryptoService.encryptBytes(payload, dek);
        final dec = await CryptoService.decryptBytes(env, dek);
        expect(utf8.decode(dec), equals(text));
      });
    }
  });
}
