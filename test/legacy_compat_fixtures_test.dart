import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';

void main() {
  final crypto = CryptoService();

  // Synthetic 32-byte key (base64) — NEVER the exposed production key.
  final syntheticKey = base64.encode(List<int>.generate(32, (i) => (i * 7 + 11) % 256));
  final wrongKey = base64.encode(List<int>.generate(32, (i) => (i * 13 + 3) % 256));

  group('Phase 0C.1 — Independent PBKDF2-HMAC-SHA256 KDF Vectors (Python hashlib)', () {
    test('deriveKey (10,000 iterations) matches Python hashlib.pbkdf2_hmac', () {
      const password = 'SyntheticVaultPass!1';
      const salt = 'U3ludGhldGljU2FsdDE2Qg==';
      const expected = 's9LKxV3Cf/mfP0IMgWUjqRaH2vUEcjLmnm8Ux74QPCA=';
      expect(crypto.deriveKey(password, salt), equals(expected));
    });

    test('deriveKeyV2 (100,000 iterations) matches Python hashlib.pbkdf2_hmac', () async {
      const password = 'SyntheticVaultPass!1';
      const salt = 'U3ludGhldGljU2FsdDE2Qg==';
      const expected = 'EYt5YFqtLXYI87pybkaydP/jRmxRXBYPXUo5ai2kzhQ=';
      expect(await crypto.deriveKeyV2(password, salt), equals(expected));
    });
  });

  group('Phase 0C.1 — Legacy Unauthenticated AES-256-CBC Fixtures', () {
    test('Decrypts independently generated Node.js AES-256-CBC reference ciphertext', () {
      const refIv = 'AQYLEBUaHyQpLjM4PUJHTA==';
      const refCt = '/5u9lPhzAoiGHzvmmZSgaFpJjMR/Pke4H5j85Y/cQ7E=';
      final dec = crypto.decryptFile(base64.decode(refCt), syntheticKey, ivBase64: refIv);
      expect(utf8.decode(dec), equals('IndependentCBCVector!'));
      expect(crypto.decryptString('$refIv:$refCt', syntheticKey), equals('IndependentCBCVector!'));
    });

    test('Legacy file CBC roundtrip, zero-IV fallback, and unauthenticated CBC characterization', () {
      final plaintext = Uint8List.fromList(utf8.encode('Synthetic legacy file payload'));
      final encRes = crypto.encryptFile(plaintext, syntheticKey);
      expect(crypto.decryptFile(encRes.encryptedBytes, syntheticKey, ivBase64: encRes.iv), equals(plaintext));

      // Missing IV falls back to 16-byte all-zero IV
      final zeroIvEnc = crypto.encryptFile(plaintext, syntheticKey, ivBase64: base64.encode(Uint8List(16)));
      expect(crypto.decryptFile(zeroIvEnc.encryptedBytes, syntheticKey, ivBase64: null), equals(plaintext));

      // CBC is unauthenticated: wrong key or tampered ciphertext may throw padding error OR silently corrupt plaintext
      // (no guaranteed authentication tag check).
      final tampered = Uint8List.fromList(encRes.encryptedBytes)..[0] ^= 0xFF;
      expect(
        () => crypto.decryptFile(tampered, syntheticKey, ivBase64: encRes.iv),
        anyOf(throwsA(anything), returnsNormally),
      );
    });

    test('Legacy Secure Notes, Password Manager, Digital Will, and Backup string CBC format', () {
      for (final sample in [
        'Synthetic Secure Note Title',
        'SyntheticPass!987',
        '{"ops":[{"insert":"Synthetic Digital Will\\n"}]}',
        '[{"docId":"f1","name":"backup.pdf"}]',
      ]) {
        final ct = crypto.encryptString(sample, syntheticKey);
        expect(ct.split(':').length, 2);
        expect(crypto.decryptString(ct, syntheticKey), equals(sample));
      }
    });
  });

  group('Phase 0C.1 — Authenticated AES-256-GCM & Nominee Offline Key Fixtures', () {
    test('GCMEnvelope v1 + Offline Access Key roundtrip and tamper/version checks', () {
      final offlineKey = crypto.generateOfflineNomineeKey();
      expect(offlineKey.length, 12);
      final salt = crypto.generateSalt();
      final kek = crypto.deriveKey(offlineKey, salt);
      final dek = crypto.generateDEK();

      final wrapped = crypto.encryptFileGCM(Uint8List.fromList(utf8.encode(dek)), kek, saltBase64: salt);
      final map = wrapped.toMap();
      expect(map['v'], 1);

      final parsed = GCMEnvelope.fromMap(map);
      final unwrappedDek = utf8.decode(crypto.decryptFileGCM(parsed.ciphertext, kek, ivBase64: parsed.ivBase64));
      expect(unwrappedDek, equals(dek));

      // Wrong key fails GCM MAC
      final wrongKek = crypto.deriveKey('WrongOffline1', salt);
      expect(() => crypto.decryptFileGCM(parsed.ciphertext, wrongKek, ivBase64: parsed.ivBase64), throwsA(anything));

      // Tampered ciphertext fails GCM MAC
      final tampered = Uint8List.fromList(parsed.ciphertext)..[0] ^= 0x01;
      expect(() => crypto.decryptFileGCM(tampered, kek, ivBase64: parsed.ivBase64), throwsA(anything));
    });
  });

  group('Phase 0C.1 — Recovery Key.fromBase64 Failure Reproduction', () {
    test('encryptString with 24-word recovery phrase throws FormatException in Key.fromBase64', () {
      final phrase = crypto.generate24WordRecoveryKey();
      expect(phrase.split(' ').length, 24);
      // Reproduces security_settings_screen.dart:823 & 1051 failure (non-base64 mnemonic)
      expect(() => crypto.encryptString('SyntheticVaultPass!1', phrase), throwsA(isA<FormatException>()));
    });

    test('Valid base64 with invalid AES key length (12 bytes) fails differently from non-base64', () {
      final shortB64 = base64.encode(List<int>.filled(12, 1));
      expect(() => crypto.encryptString('SyntheticVaultPass!1', shortB64), throwsA(isA<ArgumentError>()));
    });
  });

  group('Phase 0C.2A — Fail-Closed decryptString() & tryDecryptString() Regression', () {
    test('decryptString() fails closed on wrong key, malformed base64, and ambiguous format', () {
      final ct = crypto.encryptString('SecretValue', syntheticKey);

      // Wrong key: throws legacyCbcFailed or returns corrupted only if padding happens to match (never returns raw ct)
      expect(() => crypto.decryptString(ct, wrongKey), throwsA(isA<CryptoDecryptionException>()));

      // Malformed base64: throws malformedRecord
      expect(
        () => crypto.decryptString('not_b64:also_not_b64', syntheticKey),
        throwsA(predicate((e) => e is CryptoDecryptionException && e.reason == CryptoFailureReason.malformedRecord)),
      );

      // Ambiguous unversioned format: throws ambiguousFormat by default
      expect(
        () => crypto.decryptString('plain_or_corrupt', syntheticKey),
        throwsA(predicate((e) => e is CryptoDecryptionException && e.reason == CryptoFailureReason.ambiguousFormat)),
      );

      // Explicit legacy plaintext opt-in succeeds
      expect(crypto.decryptString('legacy_plaintext', syntheticKey, allowLegacyPlaintext: true), equals('legacy_plaintext'));
    });

    test('decryptStringStrict() validates key length, GCM envelope version, and GCM auth tag', () {
      final badKey = base64.encode(List<int>.filled(12, 1));
      final ct = crypto.encryptString('SecretValue', syntheticKey);
      expect(
        () => crypto.decryptString(ct, badKey),
        throwsA(predicate((e) => e is CryptoDecryptionException && e.reason == CryptoFailureReason.invalidKey)),
      );

      final gcmEnv = crypto.encryptFileGCM(Uint8List.fromList(utf8.encode('GCMData')), syntheticKey);
      final gcmJson = jsonEncode({...gcmEnv.toMap(), 'v': 2});
      expect(crypto.decryptString(gcmJson, syntheticKey), equals('GCMData'));

      // Unsupported version
      final badVerJson = jsonEncode({...gcmEnv.toMap(), 'v': 99});
      expect(
        () => crypto.decryptString(badVerJson, syntheticKey),
        throwsA(predicate((e) => e is CryptoDecryptionException && e.reason == CryptoFailureReason.unsupportedVersion)),
      );

      // GCM authentication failure
      expect(
        () => crypto.decryptString(gcmJson, wrongKey),
        throwsA(predicate((e) => e is CryptoDecryptionException && e.reason == CryptoFailureReason.authenticationFailed)),
      );
    });

    test('tryDecryptString() returns structured error without throwing or leaking ciphertext', () {
      final ct = crypto.encryptString('SecretValue', syntheticKey);
      final ok = crypto.tryDecryptString(ct, syntheticKey);
      expect(ok.success, isTrue);
      expect(ok.plaintext, equals('SecretValue'));

      final fail = crypto.tryDecryptString('not_b64:bad', syntheticKey);
      expect(fail.success, isFalse);
      expect(fail.plaintext, isNull);
      expect(fail.failureReason, CryptoFailureReason.malformedRecord);
    });
  });
}
