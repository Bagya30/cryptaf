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
  });
}
