import 'dart:convert';
import 'dart:typed_data';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/vault_upload_service.dart';

void main() {
  group('VaultUploadService & Owner/Nominee Decryption Compatibility', () {
    late CryptoService crypto;

    setUp(() {
      crypto = CryptoService();
    });

    test('Owner-only encrypted upload and legacy CBC owner decryption',
        () async {
      final plaintext = Uint8List.fromList(utf8.encode('Owner-only secret PDF'));
      Uint8List? uploadedBytes;
      String? uploadedName;
      String? uploadedType;
      Map<String, dynamic>? savedMeta;

      final service = VaultUploadService(
        crypto: crypto,
        uploadBlob: (name, bytes, resourceType) async {
          uploadedName = name;
          uploadedBytes = bytes;
          uploadedType = resourceType;
          return 'https://example.invalid/blob1.enc';
        },
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          savedMeta = {
            'fileName': fileName,
            'fileType': fileType,
            'isEncrypted': isEncrypted,
            'downloadUrl': downloadUrl,
            'sizeBytes': sizeBytes,
            'category': category,
            'salt': salt,
            'iv': iv,
            'isInheritable': isInheritable,
            'nomineeWrappedDEK': nomineeWrappedDEK,
            'ownerWrappedDEK': ownerWrappedDEK,
          };
        },
      );

      await service.processAndUploadFile(
        fileBytes: plaintext,
        originalFileName: 'will.pdf',
        isEncrypted: true,
        category: 'Legal',
        vaultPassword: 'StrongVaultPassword!',
        isInheritable: false,
      );

      expect(uploadedName, equals('will.pdf.enc'));
      expect(uploadedType, equals('raw'));
      expect(uploadedBytes, isNotNull);
      expect(uploadedBytes, isNot(equals(plaintext)));
      expect(savedMeta!['isInheritable'], isFalse);
      expect(savedMeta!['ownerWrappedDEK'], isNull);
      expect(savedMeta!['nomineeWrappedDEK'], isNull);
      expect(savedMeta!['category'], equals('Legal'));
      expect(savedMeta!['fileType'], equals('PDF'));

      final decrypted = VaultUploadService.decryptOwnerPayload(
        crypto: crypto,
        encryptedBytes: uploadedBytes!,
        vaultPassword: 'StrongVaultPassword!',
        salt: savedMeta!['salt'] as String?,
        iv: savedMeta!['iv'] as String?,
        isInheritable: false,
        ownerWrappedDEK: null,
      );
      expect(decrypted, equals(plaintext));
    });

    test(
        'Inheritable upload produces GCM owner & nominee decryption without plaintext/DEK leaks',
        () async {
      final plaintext =
          Uint8List.fromList(utf8.encode('Highly sensitive inheritance doc'));
      const vaultPass = 'OwnerPass#2026';
      final offlineKey = crypto.generateOfflineNomineeKey();

      Uint8List? uploadedBytes;
      Map<String, dynamic>? savedMeta;

      final service = VaultUploadService(
        crypto: crypto,
        uploadBlob: (name, bytes, resourceType) async {
          uploadedBytes = bytes;
          return 'https://example.invalid/inh.enc';
        },
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          savedMeta = {
            'salt': salt,
            'iv': iv,
            'isInheritable': isInheritable,
            'nomineeWrappedDEK': nomineeWrappedDEK,
            'ownerWrappedDEK': ownerWrappedDEK,
          };
        },
      );

      await service.processAndUploadFile(
        fileBytes: plaintext,
        originalFileName: 'deed.pdf',
        isEncrypted: true,
        category: 'Financial',
        vaultPassword: vaultPass,
        isInheritable: true,
        batchOfflineNomineeKey: offlineKey,
      );

      expect(savedMeta!['isInheritable'], isTrue);
      final ownerEnvMap =
          savedMeta!['ownerWrappedDEK'] as Map<String, dynamic>?;
      final nomineeEnvMap =
          savedMeta!['nomineeWrappedDEK'] as Map<String, dynamic>?;
      expect(ownerEnvMap, isNotNull);
      expect(nomineeEnvMap, isNotNull);

      // Verify no plaintext or offline key leaks in uploaded payload or metadata
      expect(utf8.decode(uploadedBytes!, allowMalformed: true),
          isNot(contains('Highly sensitive')));
      expect(jsonEncode(savedMeta), isNot(contains(offlineKey)));
      expect(jsonEncode(savedMeta), isNot(contains(vaultPass)));

      // Owner GCM decryption succeeds
      final ownerDecrypted = VaultUploadService.decryptOwnerPayload(
        crypto: crypto,
        encryptedBytes: uploadedBytes!,
        vaultPassword: vaultPass,
        salt: savedMeta!['salt'] as String?,
        iv: savedMeta!['iv'] as String?,
        isInheritable: true,
        ownerWrappedDEK: ownerEnvMap,
      );
      expect(ownerDecrypted, equals(plaintext));

      // Nominee GCM decryption succeeds (same path as NomineePortalScreen)
      final salt = savedMeta!['salt'] as String;
      final iv = savedMeta!['iv'] as String;
      final nomineeEnv = GCMEnvelope.fromMap(nomineeEnvMap!);
      final kek = crypto.deriveKey(offlineKey, salt);
      final rawDEKBytes = crypto.decryptFileGCM(nomineeEnv.ciphertext, kek,
          ivBase64: nomineeEnv.ivBase64);
      final rawDEK = utf8.decode(rawDEKBytes);
      final nomineeDecrypted =
          crypto.decryptFileGCM(uploadedBytes!, rawDEK, ivBase64: iv);
      expect(nomineeDecrypted, equals(plaintext));
    });

    test('Missing or invalid nominee keys fail closed before Cloudinary/Firestore',
        () async {
      int uploadCalls = 0;
      int saveCalls = 0;
      final service = VaultUploadService(
        crypto: crypto,
        uploadBlob: (_, __, ___) async {
          uploadCalls++;
          return 'https://example.invalid/should-not-run';
        },
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          saveCalls++;
        },
      );

      for (final badKey in <String?>[
        null,
        '',
        '   ',
        'short',
        'aaaaaaaaaaaa',
        'with space123'
      ]) {
        await expectLater(
          service.processAndUploadFile(
            fileBytes: Uint8List.fromList([1, 2, 3]),
            originalFileName: 'doc.txt',
            isEncrypted: true,
            category: 'Documents',
            vaultPassword: 'pass',
            isInheritable: true,
            batchOfflineNomineeKey: badKey,
          ),
          throwsArgumentError,
        );
      }
      expect(uploadCalls, equals(0));
      expect(saveCalls, equals(0));
    });

    test('Generated nominee key meets length, charset, and diversity validation',
        () {
      const allowedAlphabet =
          'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#%^&*';
      final keys = List.generate(5, (_) => crypto.generateOfflineNomineeKey());
      for (final key in keys) {
        expect(key.length, equals(12));
        expect(key.split('').every(allowedAlphabet.contains), isTrue);
        expect(VaultUploadService.validateOfflineNomineeKey(key), equals(key));
      }
      expect(keys.toSet().length, greaterThan(1));
    });

    test('Wrong keys, tampered ciphertext, and malformed metadata fail safely without CBC fallback',
        () async {
      final plaintext = Uint8List.fromList(utf8.encode('Integrity check data'));
      const vaultPass = 'CorrectPass123';
      final offlineKey = crypto.generateOfflineNomineeKey();
      Uint8List? uploadedBytes;
      Map<String, dynamic>? savedMeta;

      final service = VaultUploadService(
        crypto: crypto,
        uploadBlob: (_, bytes, __) async {
          uploadedBytes = bytes;
          return 'https://example.invalid/x.enc';
        },
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          savedMeta = {
            'salt': salt,
            'iv': iv,
            'ownerWrappedDEK': ownerWrappedDEK,
            'nomineeWrappedDEK': nomineeWrappedDEK,
          };
        },
      );

      await service.processAndUploadFile(
        fileBytes: plaintext,
        originalFileName: 'integrity.txt',
        isEncrypted: true,
        category: 'Documents',
        vaultPassword: vaultPass,
        isInheritable: true,
        batchOfflineNomineeKey: offlineKey,
      );

      final salt = savedMeta!['salt'] as String;
      final iv = savedMeta!['iv'] as String;
      final ownerEnv = savedMeta!['ownerWrappedDEK'] as Map<String, dynamic>;
      final nomineeEnvMap =
          savedMeta!['nomineeWrappedDEK'] as Map<String, dynamic>;

      // Wrong owner password
      expect(
        () => VaultUploadService.decryptOwnerPayload(
          crypto: crypto,
          encryptedBytes: uploadedBytes!,
          vaultPassword: 'WrongPassword!',
          salt: salt,
          iv: iv,
          isInheritable: true,
          ownerWrappedDEK: ownerEnv,
        ),
        throwsException,
      );

      // Wrong nominee key
      final nomineeEnv = GCMEnvelope.fromMap(nomineeEnvMap);
      final wrongKek = crypto.deriveKey('WRONGKEY1234', salt);
      expect(
        () => crypto.decryptFileGCM(nomineeEnv.ciphertext, wrongKek,
            ivBase64: nomineeEnv.ivBase64),
        throwsException,
      );

      // Tampered ciphertext
      final tampered = Uint8List.fromList(uploadedBytes!);
      tampered[0] ^= 0xFF;
      expect(
        () => VaultUploadService.decryptOwnerPayload(
          crypto: crypto,
          encryptedBytes: tampered,
          vaultPassword: vaultPass,
          salt: salt,
          iv: iv,
          isInheritable: true,
          ownerWrappedDEK: ownerEnv,
        ),
        throwsException,
      );

      // Malformed metadata: isInheritable true with missing ownerWrappedDEK
      expect(
        () => VaultUploadService.decryptOwnerPayload(
          crypto: crypto,
          encryptedBytes: uploadedBytes!,
          vaultPassword: vaultPass,
          salt: salt,
          iv: iv,
          isInheritable: true,
          ownerWrappedDEK: null,
        ),
        throwsException,
      );

      // Malformed metadata: missing file IV for GCM envelope
      expect(
        () => VaultUploadService.decryptOwnerPayload(
          crypto: crypto,
          encryptedBytes: uploadedBytes!,
          vaultPassword: vaultPass,
          salt: salt,
          iv: '',
          isInheritable: true,
          ownerWrappedDEK: ownerEnv,
        ),
        throwsException,
      );
    });

    test('Unique DEKs, salts, nonces, and ciphertexts across repeated uploads',
        () async {
      final uploads = <Map<String, dynamic>>[];
      final service = VaultUploadService(
        crypto: crypto,
        uploadBlob: (_, bytes, __) async {
          uploads.add({'bytes': bytes});
          return 'https://example.invalid/${uploads.length}.enc';
        },
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          uploads.last['salt'] = salt;
          uploads.last['iv'] = iv;
          uploads.last['ownerEnv'] = ownerWrappedDEK;
          uploads.last['nomineeEnv'] = nomineeWrappedDEK;
        },
      );

      final payload = Uint8List.fromList(utf8.encode('Identical payload'));
      for (int i = 0; i < 2; i++) {
        await service.processAndUploadFile(
          fileBytes: payload,
          originalFileName: 'same.txt',
          isEncrypted: true,
          category: 'Documents',
          vaultPassword: 'SamePassword123',
          isInheritable: true,
          batchOfflineNomineeKey: 'SameNomineeKey1',
        );
      }

      expect(uploads[0]['salt'], isNot(equals(uploads[1]['salt'])));
      expect(uploads[0]['iv'], isNot(equals(uploads[1]['iv'])));
      expect(uploads[0]['bytes'], isNot(equals(uploads[1]['bytes'])));
      expect(uploads[0]['ownerEnv']['iv'],
          isNot(equals(uploads[1]['ownerEnv']['iv'])));
      expect(uploads[0]['nomineeEnv']['iv'],
          isNot(equals(uploads[1]['nomineeEnv']['iv'])));
    });

    test('Cloudinary failure aborts before Firestore write', () async {
      int saveCalls = 0;
      final service = VaultUploadService(
        crypto: crypto,
        uploadBlob: (_, __, ___) async => throw Exception('503 Unavailable'),
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          saveCalls++;
        },
      );

      await expectLater(
        service.processAndUploadFile(
          fileBytes: Uint8List.fromList([1, 2, 3]),
          originalFileName: 'fail.txt',
          isEncrypted: true,
          category: 'Documents',
          vaultPassword: 'pass',
        ),
        throwsException,
      );
      expect(saveCalls, equals(0));
    });

    test(
        'Firestore definite rejection triggers orphan hook while timeout and unknown failures remain uncertain',
        () async {
      final orphanedUrls = <String>[];

      // Definite Firestore failure (permission-denied)
      final definiteFailService = VaultUploadService(
        crypto: crypto,
        uploadBlob: (_, __, ___) async => 'https://example.invalid/orphan1.enc',
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          throw FirebaseException(
              plugin: 'cloud_firestore', code: 'permission-denied');
        },
        onOrphanedUpload: (url) async => orphanedUrls.add(url),
      );

      await expectLater(
        definiteFailService.processAndUploadFile(
          fileBytes: Uint8List.fromList([1, 2, 3]),
          originalFileName: 'definite.txt',
          isEncrypted: true,
          category: 'Documents',
          vaultPassword: 'pass',
        ),
        throwsA(predicate<UploadReconciliationException>(
            (e) => !e.isCommitUncertain && e.downloadUrl.contains('orphan1.enc'))),
      );
      expect(orphanedUrls, equals(['https://example.invalid/orphan1.enc']));

      // Ambiguous non-timeout failure (unknown/unavailable network error)
      final ambiguousNetworkService = VaultUploadService(
        crypto: crypto,
        uploadBlob: (_, __, ___) async =>
            'https://example.invalid/uncertain-net.enc',
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          throw FirebaseException(
              plugin: 'cloud_firestore', code: 'unavailable');
        },
        onOrphanedUpload: (url) async => orphanedUrls.add(url),
      );

      await expectLater(
        ambiguousNetworkService.processAndUploadFile(
          fileBytes: Uint8List.fromList([1, 2, 3]),
          originalFileName: 'net.txt',
          isEncrypted: true,
          category: 'Documents',
          vaultPassword: 'pass',
        ),
        throwsA(predicate<UploadReconciliationException>((e) =>
            e.isCommitUncertain &&
            e.downloadUrl.contains('uncertain-net.enc'))),
      );
      // Must NOT treat unavailable as definite failure
      expect(orphanedUrls, equals(['https://example.invalid/orphan1.enc']));

      // Ambiguous timeout
      final timeoutService = VaultUploadService(
        crypto: crypto,
        firestoreTimeout: const Duration(milliseconds: 20),
        uploadBlob: (_, __, ___) async => 'https://example.invalid/maybe-saved.enc',
        saveMetadata: ({
          required fileName,
          required fileType,
          required isEncrypted,
          required downloadUrl,
          required sizeBytes,
          required category,
          salt,
          iv,
          required isInheritable,
          nomineeWrappedDEK,
          ownerWrappedDEK,
        }) async {
          await Future.delayed(const Duration(milliseconds: 100));
        },
        onOrphanedUpload: (url) async => orphanedUrls.add(url),
      );

      await expectLater(
        timeoutService.processAndUploadFile(
          fileBytes: Uint8List.fromList([1, 2, 3]),
          originalFileName: 'timeout.txt',
          isEncrypted: true,
          category: 'Documents',
          vaultPassword: 'pass',
        ),
        throwsA(predicate<UploadReconciliationException>((e) =>
            e.isCommitUncertain && e.downloadUrl.contains('maybe-saved.enc'))),
      );
      // Must NOT add maybe-saved.enc to orphanedUrls
      expect(orphanedUrls, equals(['https://example.invalid/orphan1.enc']));
    });
  });
}
