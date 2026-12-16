import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';

void main() {
  group('Extended Crypto & Envelope Tests', () {
    late Uint8List dek1;
    late Uint8List dek2;
    late GCMEnvelope baseEnv;

    setUpAll(() async {
      dek1 = CryptoService.generateDEK();
      dek2 = CryptoService.generateDEK();
      baseEnv = await CryptoService.encryptBytes(
        Uint8List.fromList(utf8.encode('Cryptaf envelope baseline payload 2026')),
        dek1,
      );
    });

    test('generateDEK returns 32 bytes', () {
      expect(dek1.length, 32);
    });

    test('generateDEK produces distinct keys across calls', () {
      expect(dek1, isNot(equals(dek2)));
    });

    test('generateOfflineNomineeKey returns 12-char non-empty string', () {
      final k1 = CryptoService.generateOfflineNomineeKey();
      final k2 = CryptoService.generateOfflineNomineeKey();
      expect(k1.length, 12);
      expect(k2.length, 12);
      expect(k1, isNot(equals(k2)));
    });

    final payloads = <String, Uint8List>{
      'empty': Uint8List(0),
      'one_byte': Uint8List.fromList([0x42]),
      'utf8_unicode': Uint8List.fromList(utf8.encode('🔐 Cryptaf Vault — 日本語テスト')),
      'binary_header': Uint8List.fromList([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x37]),
      'payload_4kb': Uint8List.fromList(List.generate(4096, (i) => (i * 13) % 256)),
      'payload_256kb': Uint8List.fromList(List.generate(262144, (i) => (i * 31) % 256)),
    };

    for (final entry in payloads.entries) {
      test('AES-256-GCM round-trip for ${entry.key} (${entry.value.length}B)', () async {
        final env = await CryptoService.encryptBytes(entry.value, dek1);
        final dec = await CryptoService.decryptBytes(env, dek1);
        expect(dec, equals(entry.value));
      });
    }

    test('Wrong DEK rejects decryption', () async {
      expect(() => CryptoService.decryptBytes(baseEnv, dek2), throwsException);
    });

    test('Mutated ciphertext byte fails authentication', () async {
      final bad = Uint8List.fromList(baseEnv.ciphertext);
      bad[0] ^= 0xFF;
      final env = GCMEnvelope(ciphertext: bad, nonce: baseEnv.nonce, mac: baseEnv.mac, salt: baseEnv.salt);
      expect(() => CryptoService.decryptBytes(env, dek1), throwsException);
    });

    test('Mutated nonce byte fails authentication', () async {
      final badNonce = Uint8List.fromList(baseEnv.nonce);
      badNonce[0] ^= 0x01;
      final env = GCMEnvelope(ciphertext: baseEnv.ciphertext, nonce: badNonce, mac: baseEnv.mac, salt: baseEnv.salt);
      expect(() => CryptoService.decryptBytes(env, dek1), throwsException);
    });

    test('Mutated MAC byte fails authentication', () async {
      final badMac = Uint8List.fromList(baseEnv.mac);
      badMac[0] ^= 0x80;
      final env = GCMEnvelope(ciphertext: baseEnv.ciphertext, nonce: baseEnv.nonce, mac: badMac, salt: baseEnv.salt);
      expect(() => CryptoService.decryptBytes(env, dek1), throwsException);
    });

    for (final byteIdx in [0, 1, 2, 3, 4, 5, 7, 10, 12, 15, 18, 20]) {
      test('Mutated ciphertext at index $byteIdx fails authentication', () async {
        if (byteIdx < baseEnv.ciphertext.length) {
          final bad = Uint8List.fromList(baseEnv.ciphertext);
          bad[byteIdx] ^= 0x5A;
          final env = GCMEnvelope(ciphertext: bad, nonce: baseEnv.nonce, mac: baseEnv.mac, salt: baseEnv.salt);
          expect(() => CryptoService.decryptBytes(env, dek1), throwsException);
        }
      });
    }

    for (final nonceIdx in [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      test('Mutated nonce at index $nonceIdx fails authentication', () async {
        final badNonce = Uint8List.fromList(baseEnv.nonce);
        badNonce[nonceIdx] ^= 0x3C;
        final env = GCMEnvelope(ciphertext: baseEnv.ciphertext, nonce: badNonce, mac: baseEnv.mac, salt: baseEnv.salt);
        expect(() => CryptoService.decryptBytes(env, dek1), throwsException);
      });
    }

    for (final macIdx in [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) {
      test('Mutated MAC at index $macIdx fails authentication', () async {
        final badMac = Uint8List.fromList(baseEnv.mac);
        badMac[macIdx] ^= 0x7E;
        final env = GCMEnvelope(ciphertext: baseEnv.ciphertext, nonce: baseEnv.nonce, mac: badMac, salt: baseEnv.salt);
        expect(() => CryptoService.decryptBytes(env, dek1), throwsException);
      });
    }

    test('GCMEnvelope.toMap does not expose raw DEK', () {
      final map = baseEnv.toMap();
      final rawB64 = base64Encode(dek1);
      expect(jsonEncode(map).contains(rawB64), isFalse);
    });
  });
}
