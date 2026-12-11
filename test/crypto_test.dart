import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';

void main() {
  group('CryptoService Unit Tests', () {
    late CryptoService cryptoService;

    setUp(() {
      cryptoService = CryptoService();
    });

    test('generateDEK generates a 32-byte (256-bit) key', () {
      final dekBase64 = cryptoService.generateDEK();
      final dekBytes = base64.decode(dekBase64);
      expect(dekBytes.length, 32); // 32 bytes = 256 bits
    });

    test('generateOfflineNomineeKey generates a 12-character string', () {
      final offlineKey = cryptoService.generateOfflineNomineeKey();
      expect(offlineKey.length, 12);
    });

    test('AES-GCM encrypt and decrypt roundtrip works correctly', () {
      final dek = cryptoService.generateDEK();
      final fileData = utf8.encode('Hello, this is a secret file.');

      final encrypted =
          cryptoService.encryptFileGCM(Uint8List.fromList(fileData), dek);

      expect(encrypted.ciphertext, isNot(equals(fileData)));

      final decrypted = cryptoService.decryptFileGCM(encrypted.ciphertext, dek,
          ivBase64: encrypted.ivBase64);

      expect(decrypted, equals(fileData));
      expect(utf8.decode(decrypted), 'Hello, this is a secret file.');
    });

    test('DEK wrap and unwrap with correct Offline Access Key', () {
      final rawDEK = cryptoService.generateDEK();
      final offlineKey = cryptoService.generateOfflineNomineeKey();

      final salt = cryptoService.generateSalt();
      final kek = cryptoService.deriveKey(offlineKey, salt);

      final wrappedDEK = cryptoService.encryptFileGCM(
          Uint8List.fromList(utf8.encode(rawDEK)), kek,
          saltBase64: salt);

      // Unwrap
      final unwrapKek =
          cryptoService.deriveKey(offlineKey, wrappedDEK.saltBase64!);
      final unwrappedDEKBytes = cryptoService.decryptFileGCM(
          wrappedDEK.ciphertext, unwrapKek,
          ivBase64: wrappedDEK.ivBase64);
      final unwrappedDEK = utf8.decode(unwrappedDEKBytes);

      expect(unwrappedDEK, equals(rawDEK));
    });

    test(
        'Wrong Offline Access Key causes authentication failure (decryption error)',
        () {
      final rawDEK = cryptoService.generateDEK();
      final offlineKey = cryptoService.generateOfflineNomineeKey();

      final salt = cryptoService.generateSalt();
      final kek = cryptoService.deriveKey(offlineKey, salt);

      final wrappedDEK = cryptoService.encryptFileGCM(
          Uint8List.fromList(utf8.encode(rawDEK)), kek,
          saltBase64: salt);

      // Try to unwrap with wrong key
      const wrongOfflineKey = 'wrong_key_12';
      final wrongKek =
          cryptoService.deriveKey(wrongOfflineKey, wrappedDEK.saltBase64!);

      expect(
        () => cryptoService.decryptFileGCM(wrappedDEK.ciphertext, wrongKek,
            ivBase64: wrappedDEK.ivBase64),
        throwsA(isA<Exception>()),
      );
    });

    test('Modified wrappedDEK ciphertext causes authentication failure', () {
      final rawDEK = cryptoService.generateDEK();
      final offlineKey = cryptoService.generateOfflineNomineeKey();

      final salt = cryptoService.generateSalt();
      final kek = cryptoService.deriveKey(offlineKey, salt);

      final wrappedDEK = cryptoService.encryptFileGCM(
          Uint8List.fromList(utf8.encode(rawDEK)), kek,
          saltBase64: salt);

      // Modify ciphertext
      final modifiedCiphertext = Uint8List.fromList(wrappedDEK.ciphertext);
      modifiedCiphertext[0] ^= 0x01; // flip a bit

      expect(
        () => cryptoService.decryptFileGCM(modifiedCiphertext, kek,
            ivBase64: wrappedDEK.ivBase64),
        throwsA(isA<Exception>()),
      );
    });

    test('Modified encrypted file causes authentication failure', () {
      final dek = cryptoService.generateDEK();
      final fileData = Uint8List.fromList(utf8.encode('Secret Document'));

      final encryptedFile = cryptoService.encryptFileGCM(fileData, dek);

      // Modify ciphertext
      final modifiedCiphertext = Uint8List.fromList(encryptedFile.ciphertext);
      modifiedCiphertext[1] ^= 0xFF; // change a byte

      expect(
        () => cryptoService.decryptFileGCM(modifiedCiphertext, dek,
            ivBase64: encryptedFile.ivBase64),
        throwsA(isA<Exception>()), // AES-GCM MAC validation fails
      );
    });

    test('Generates random salt and nonce for each encryption', () {
      final dek = cryptoService.generateDEK();
      final fileData = Uint8List.fromList(utf8.encode('Data'));

      final enc1 = cryptoService.encryptFileGCM(fileData, dek);
      final enc2 = cryptoService.encryptFileGCM(fileData, dek);

      expect(enc1.ivBase64, isNot(equals(enc2.ivBase64)));

      final salt1 = cryptoService.generateSalt();
      final salt2 = cryptoService.generateSalt();
      expect(salt1, isNot(equals(salt2)));
    });

    test('GCMEnvelope toMap does not expose raw DEK or Offline Key', () {
      final rawDEK = cryptoService.generateDEK();
      final offlineKey = cryptoService.generateOfflineNomineeKey();

      final salt = cryptoService.generateSalt();
      final kek = cryptoService.deriveKey(offlineKey, salt);

      final wrappedDEK = cryptoService.encryptFileGCM(
          Uint8List.fromList(utf8.encode(rawDEK)), kek,
          saltBase64: salt);

      final map = wrappedDEK.toMap();
      final mapStr = map.toString();

      expect(mapStr.contains(rawDEK), false);
      expect(mapStr.contains(offlineKey), false);

      expect(map.containsKey('ciphertext'), true);
      expect(map.containsKey('iv'), true);
      expect(map.containsKey('salt'), true);
    });

    test('Cross-platform Expo golden vector parity (PBKDF2, CBC, GCM)', () {
      const expectedKey = 'thTnBo1Wc8b+M5BMvUZMNBVcolYvWkNPQ5x6zWyDIpo=';
      const cbcIv = 'BwcHBwcHBwcHBwcHBwcHBw==';
      const expectedCbcCt = 'KTQ7WITNtHJFxAKOIurnh/KfKdXyoJAwA6XhwoXCuXU=';
      const gcmIv = 'CQkJCQkJCQkJCQkJ';
      const expectedGcmCt = 'sh2Le1+uefWaNEaPL+RBJR0cn0D9MBCT7CavV+K7VVC44Xf4YQ==';

      final derived = cryptoService.deriveKey('CryptafVectorPass!', 'CryptafSalt12345');
      expect(derived, equals(expectedKey));

      final pt = Uint8List.fromList(utf8.encode('Cryptaf Golden Vector'));
      final cbcEnc = cryptoService.encryptFile(pt, derived, ivBase64: cbcIv);
      expect(base64.encode(cbcEnc.encryptedBytes), equals(expectedCbcCt));
      expect(utf8.decode(cryptoService.decryptFile(base64.decode(expectedCbcCt), derived, ivBase64: cbcIv)),
          equals('Cryptaf Golden Vector'));

      final gcmEnc = cryptoService.encryptFileGCM(pt, derived, ivBase64: gcmIv);
      expect(base64.encode(gcmEnc.ciphertext), equals(expectedGcmCt));
      expect(utf8.decode(cryptoService.decryptFileGCM(base64.decode(expectedGcmCt), derived, ivBase64: gcmIv)),
          equals('Cryptaf Golden Vector'));
    });
  });
}
