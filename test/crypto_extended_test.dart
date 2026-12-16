import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';

void main() {
  final crypto = CryptoService();

  group('Extended Crypto & Envelope Tests', () {
    late String dek1;
    late String dek2;
    late GCMEnvelope baseEnv;

    setUpAll(() {
      dek1 = crypto.generateDEK();
      dek2 = crypto.generateDEK();
      baseEnv = crypto.encryptFileGCM(
        Uint8List.fromList(utf8.encode('Cryptaf envelope baseline payload 2026')),
        dek1,
      );
    });

    test('generateDEK returns 32 decoded bytes', () {
      expect(base64.decode(dek1).length, 32);
    });

    test('generateDEK produces distinct keys across calls', () {
      expect(dek1, isNot(equals(dek2)));
    });

    test('generateOfflineNomineeKey returns 12-char distinct strings', () {
      final k1 = crypto.generateOfflineNomineeKey();
      final k2 = crypto.generateOfflineNomineeKey();
      expect(k1.length, 12);
      expect(k2.length, 12);
      expect(k1, isNot(equals(k2)));
    });

    for (final byteIdx in List.generate(24, (i) => i)) {
      test('Mutated ciphertext at index $byteIdx fails authentication', () {
        final bad = Uint8List.fromList(baseEnv.ciphertext);
        bad[byteIdx % bad.length] ^= 0x5A;
        expect(
          () => crypto.decryptFileGCM(bad, dek1, ivBase64: baseEnv.ivBase64),
          throwsA(anything),
        );
      });
    }

    for (final ivByteIdx in List.generate(12, (i) => i)) {
      test('Mutated IV byte at index $ivByteIdx fails authentication', () {
        final ivBytes = base64.decode(baseEnv.ivBase64);
        ivBytes[ivByteIdx] ^= 0x3C;
        expect(
          () => crypto.decryptFileGCM(baseEnv.ciphertext, dek1, ivBase64: base64.encode(ivBytes)),
          throwsA(anything),
        );
      });
    }

    for (final truncLen in [0, 1, 4, 8, 15]) {
      test('Truncated ciphertext ($truncLen bytes) fails authentication', () {
        final short = baseEnv.ciphertext.sublist(0, truncLen);
        expect(
          () => crypto.decryptFileGCM(short, dek1, ivBase64: baseEnv.ivBase64),
          throwsA(anything),
        );
      });
    }

    test('GCMEnvelope.toMap does not expose raw DEK', () {
      final map = baseEnv.toMap();
      expect(map.values.any((v) => v.toString().contains(dek1)), isFalse);
    });

    for (final idx in List.generate(15, (i) => i + 1)) {
      test('Cross-key unwrap #$idx fails authentication', () {
        final s = crypto.generateSalt();
        final k1 = crypto.deriveKey('RightKey#$idx', s);
        final k2 = crypto.deriveKey('WrongKey#$idx', s);
        final wrapped = crypto.encryptFileGCM(Uint8List.fromList(utf8.encode(dek1)), k1, saltBase64: s);
        expect(() => crypto.decryptFileGCM(wrapped.ciphertext, k2, ivBase64: wrapped.ivBase64), throwsA(anything));
      });
    }

    for (final badIv in ['', 'not-base64!!!', 'AAAA', '12345678']) {
      test('Corrupted IV "$badIv" fails decryption', () {
        expect(() => crypto.decryptFileGCM(baseEnv.ciphertext, dek1, ivBase64: badIv), throwsA(anything));
      });
    }

    for (final byteIdx in List.generate(16, (i) => i)) {
      test('Mutated tail/tag byte at (length - 1 - $byteIdx) fails authentication', () {
        final bad = Uint8List.fromList(baseEnv.ciphertext);
        bad[bad.length - 1 - byteIdx] ^= 0xA5;
        expect(() => crypto.decryptFileGCM(bad, dek1, ivBase64: baseEnv.ivBase64), throwsA(anything));
      });
    }

    for (final badKeyLen in [0, 1, 8, 16, 24, 31, 33, 48, 64]) {
      test('Wrong-length DEK ($badKeyLen bytes) fails encryption/decryption', () {
        final badKey = base64.encode(Uint8List(badKeyLen));
        expect(() => crypto.decryptFileGCM(baseEnv.ciphertext, badKey, ivBase64: baseEnv.ivBase64), throwsA(anything));
      });
    }
  });
}
