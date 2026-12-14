import 'provider_staging.dart';
import 'vault_broker_client.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:firebase_core/firebase_core.dart';
import 'crypto_service.dart';
import 'cloudinary_service.dart';
import 'firestore_service.dart';
import 'owner_file_crypto.dart';

class UploadReconciliationException implements Exception {
  final String message;
  final String downloadUrl;
  final bool isCommitUncertain;
  final Object cause;

  UploadReconciliationException({
    required this.message,
    required this.downloadUrl,
    required this.isCommitUncertain,
    required this.cause,
  });

  @override
  String toString() => message;
}

class VaultUploadService {
  static const int minNomineeKeyLength = 12;
  static const Set<String> _definiteFirestoreRejectionCodes = {
    'permission-denied',
    'unauthenticated',
    'invalid-argument',
    'failed-precondition',
    'out-of-range',
    'not-found',
  };

  final CryptoService _crypto;
  final Future<void> Function(String, Uint8List, Map<String, dynamic>)? _brokerUpload;
  final Future<String?> Function(
      String fileName, Uint8List bytes, String resourceType) _uploadBlob;
  final Future<void> Function({
    required String fileName,
    required String fileType,
    required bool isEncrypted,
    required String downloadUrl,
    required int sizeBytes,
    required String category,
    String? salt,
    String? iv,
    required bool isInheritable,
    Map<String, dynamic>? nomineeWrappedDEK,
    Map<String, dynamic>? ownerWrappedDEK,
  }) _saveMetadata;
  final Future<void> Function(String uid, Map<String, dynamic> record)
      _saveRootMetadata;
  final Future<void> Function(String downloadUrl)? _onOrphanedUpload;
  final Duration _firestoreTimeout;

  VaultUploadService({
    CryptoService? crypto,
    Future<void> Function(String, Uint8List, Map<String, dynamic>)? brokerUpload,
    CloudinaryService? cloudinary,
    FirestoreService? firestore,
    Future<String?> Function(
            String fileName, Uint8List bytes, String resourceType)?
        uploadBlob,
    Future<void> Function({
      required String fileName,
      required String fileType,
      required bool isEncrypted,
      required String downloadUrl,
      required int sizeBytes,
      required String category,
      String? salt,
      String? iv,
      required bool isInheritable,
      Map<String, dynamic>? nomineeWrappedDEK,
      Map<String, dynamic>? ownerWrappedDEK,
    })? saveMetadata,
    Future<void> Function(String uid, Map<String, dynamic> record)?
        saveRootMetadata,
    Future<void> Function(String downloadUrl)? onOrphanedUpload,
    Duration firestoreTimeout = const Duration(minutes: 10),
  })  : _brokerUpload = brokerUpload,
        _crypto = crypto ?? CryptoService(),
        _uploadBlob = uploadBlob ??
            ((fileName, bytes, resourceType) => (cloudinary ?? CloudinaryService())
                .uploadFile(fileName, bytes, resourceType: resourceType)),
        _saveMetadata = saveMetadata ??
            (({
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
            }) =>
                (firestore ?? FirestoreService()).uploadFileRecord(
                  fileName,
                  fileType,
                  isEncrypted,
                  downloadUrl: downloadUrl,
                  sizeBytes: sizeBytes,
                  category: category,
                  salt: salt,
                  iv: iv,
                  isInheritable: isInheritable,
                  nomineeWrappedDEK: nomineeWrappedDEK,
                  ownerWrappedDEK: ownerWrappedDEK,
                )),
        _saveRootMetadata = saveRootMetadata ??
            ((uid, record) => (firestore ?? FirestoreService())
                .uploadRootEncryptedFileRecord(uid, record)),
        _onOrphanedUpload = onOrphanedUpload,
        _firestoreTimeout = firestoreTimeout;

  /// Validates an Offline Access Key before any upload or wrapping occurs.
  /// Generated keys from [CryptoService.generateOfflineNomineeKey] are 12
  /// CSPRNG characters over a 64-symbol alphabet (~72 bits of entropy).
  static String validateOfflineNomineeKey(String? key) {
    if (key == null || key.isEmpty) {
      throw ArgumentError(
          'Missing Nominee Offline Access Key. Inheritance upload aborted.');
    }
    if (key != key.trim() || RegExp(r'\s').hasMatch(key)) {
      throw ArgumentError(
          'Nominee Offline Access Key must not contain whitespace.');
    }
    if (key.length < minNomineeKeyLength) {
      throw ArgumentError(
          'Nominee Offline Access Key must be at least $minNomineeKeyLength characters.');
    }
    if (key.split('').toSet().length < 4) {
      throw ArgumentError(
          'Nominee Offline Access Key has insufficient character diversity.');
    }
    return key;
  }

  /// Returns true only when [error] provides reliable evidence that Firestore
  /// rejected the write before committing. Unknown network/backend failures
  /// and timeouts return false (treated as ambiguous).
  static bool isDefiniteFirestoreFailure(Object error) {
    if (error is TimeoutException) return false;
    if (error is FirebaseException) {
      return _definiteFirestoreRejectionCodes.contains(error.code);
    }
    return false;
  }

  /// Decrypts owner-downloaded bytes using explicit metadata selection.
  /// Never falls back to CBC when GCM envelope metadata is present or
  /// [isInheritable] is true.
  static Uint8List decryptOwnerPayload({
    required CryptoService crypto,
    required Uint8List encryptedBytes,
    required String vaultPassword,
    required String? salt,
    required String? iv,
    required bool isInheritable,
    required Map<String, dynamic>? ownerWrappedDEK,
  }) {
    final effectiveSalt =
        (salt != null && salt.isNotEmpty) ? salt : 'DefaultCryptafSalt123!@#';
    final effectiveIv = (iv != null && iv.isNotEmpty) ? iv : null;
    final key = crypto.deriveKey(vaultPassword, effectiveSalt);

    if (ownerWrappedDEK != null) {
      if (effectiveIv == null) {
        throw Exception(
            'Malformed GCM metadata: missing file IV for envelope decryption.');
      }
      final env = GCMEnvelope.fromMap(ownerWrappedDEK);
      if (env.ciphertext.isEmpty || env.ivBase64.isEmpty) {
        throw Exception(
            'Malformed GCM envelope metadata: missing ciphertext or IV.');
      }
      final rawDEKBytes =
          crypto.decryptFileGCM(env.ciphertext, key, ivBase64: env.ivBase64);
      final rawDEK = utf8.decode(rawDEKBytes);
      return crypto.decryptFileGCM(encryptedBytes, rawDEK, ivBase64: effectiveIv);
    }

    if (isInheritable) {
      throw Exception(
          'Malformed inheritance metadata: missing ownerWrappedDEK.');
    }

    return crypto.decryptFile(encryptedBytes, key, ivBase64: effectiveIv);
  }

  Future<void> processAndUploadFile({
    required Uint8List fileBytes,
    required String originalFileName,
    required bool isEncrypted,
    required String category,
    String vaultPassword = '',
    String? ownerRootDEKBase64,
    String? ownerUid,
    bool isInheritable = false,
    String? batchOfflineNomineeKey,
    String? fileTypeOverride,
    Function(String status)? onProgress,
  }) async {
    if (isInheritable && !isEncrypted) {
      throw ArgumentError(
          'Inheritable documents must be encrypted before upload.');
    }
    if (ownerRootDEKBase64 != null &&
        (!isEncrypted || ownerUid == null || ownerUid.isEmpty)) {
      throw ArgumentError('A signed-in vault owner is required.');
    }
    if (isEncrypted && ownerRootDEKBase64 == null && vaultPassword.isEmpty) {
      throw ArgumentError('Vault encryption password is required.');
    }
    final String? validatedNomineeKey = (isEncrypted && isInheritable)
        ? validateOfflineNomineeKey(batchOfflineNomineeKey)
        : null;

    final trustedUpload = isProviderStaging || _brokerUpload != null;
    if (trustedUpload &&
        (fileBytes.isEmpty || fileBytes.length > VaultBrokerClient.maxUploadPlaintextBytes)) {
      throw ArgumentError('Select a non-empty file up to 9,999,984 bytes.');
    }
    final passwordMode = trustedUpload && ownerRootDEKBase64 == null;
    if (passwordMode && (!isEncrypted || ownerUid == null || ownerUid.isEmpty ||
        vaultPassword.length < 12 || vaultPassword.length > 256 || vaultPassword.trim().isEmpty)) {
      throw ArgumentError('Sign in and enter a strong file password of 12–256 characters.');
    }
    onProgress?.call("Encrypting...");

    Uint8List bytesToUpload = fileBytes;
    String? salt;
    String? iv;
    Map<String, dynamic>? nomineeWrappedDEK;
    Map<String, dynamic>? ownerWrappedDEK;

    Map<String, dynamic>? rootMetadata;
    if (ownerRootDEKBase64 != null || passwordMode) {
      final passwordSalt = passwordMode ? _crypto.generateSalt() : null;
      final ownerKey = passwordSalt == null
          ? base64Encode(decodeFileBase64(ownerRootDEKBase64, 32))
          : await _crypto.deriveKeyV2(vaultPassword, passwordSalt, iterations: 600000);
      final fileKey = _crypto.generateDEK();
      final fileKeyBytes = base64Decode(fileKey);
      final payload = _crypto.encryptFileGCM(fileBytes, fileKey);
      final ownerWrap =
          _crypto.encryptFileGCM(fileKeyBytes, ownerKey);
      bytesToUpload = payload.ciphertext;
      rootMetadata = {
        'isEncrypted': true,
        'schemaVersion': 2,
        'encryptionVersion': 2,
        'iv': payload.ivBase64,
        'ownerWrappedDEK': base64Encode(ownerWrap.ciphertext),
        'ownerWrapIv': ownerWrap.ivBase64,
        if (passwordSalt != null) 'ownerKeyMode': 'password-v1',
        if (passwordSalt != null) 'ownerPasswordSalt': passwordSalt,
        'isInheritable': isInheritable,
        'deleted': false,
      };
      if (validatedNomineeKey != null) {
        final nomineeSalt = _crypto.generateSalt();
        final nomineeKEK =
            await _crypto.deriveKeyV2(validatedNomineeKey, nomineeSalt);
        final nomineeWrap = _crypto.encryptFileGCM(fileKeyBytes, nomineeKEK);
        rootMetadata.addAll({
          'nomineeWrappedDEK': base64Encode(nomineeWrap.ciphertext),
          'nomineeWrapIv': nomineeWrap.ivBase64,
          'nomineeSalt': nomineeSalt,
        });
      }
    } else if (isEncrypted) {
      if (isInheritable) {
        salt = _crypto.generateSalt();
        final rawDEK = _crypto.generateDEK();
        final encResult =
            _crypto.encryptFileGCM(fileBytes, rawDEK, saltBase64: salt);
        bytesToUpload = encResult.ciphertext;
        iv = encResult.ivBase64;

        final nomineeKey = _crypto.deriveKey(validatedNomineeKey!, salt);
        final nomineeWrapResult = _crypto.encryptFileGCM(
            utf8.encode(rawDEK), nomineeKey,
            saltBase64: salt);
        nomineeWrappedDEK = nomineeWrapResult.toMap();

        final ownerKey = _crypto.deriveKey(vaultPassword, salt);
        final ownerWrapResult = _crypto.encryptFileGCM(
            utf8.encode(rawDEK), ownerKey,
            saltBase64: salt);
        ownerWrappedDEK = ownerWrapResult.toMap();
      } else {
        salt = _crypto.generateSalt();
        final key = _crypto.deriveKey(vaultPassword, salt);
        final encResult = _crypto.encryptFile(fileBytes, key, ivBase64: null);
        bytesToUpload = encResult.encryptedBytes;
        iv = encResult.iv;
      }
    }

    if (rootMetadata == null && isInheritable &&
        (nomineeWrappedDEK == null || ownerWrappedDEK == null)) {
      throw StateError(
          'Failed to create wrapped DEK keys for inheritable upload.');
    }

    onProgress?.call("Uploading...");

    if (trustedUpload) {
      if (rootMetadata == null || ownerUid == null) {
        throw StateError('A signed-in encrypted upload is required.');
      }
      await (_brokerUpload ?? VaultBrokerClient().upload)(ownerUid, bytesToUpload, {
        ...rootMetadata,
        'fileName': originalFileName,
        'fileType': fileTypeOverride ?? originalFileName.split('.').last.toUpperCase(),
        'sizeBytes': fileBytes.length,
        'category': category,
      });
      onProgress?.call('Completed');
      return;
    }

    final String uploadResourceType = isEncrypted ? 'raw' : 'auto';
    final String uploadFileName =
        isEncrypted && !originalFileName.endsWith('.enc')
            ? '$originalFileName.enc'
            : originalFileName;
    String? downloadUrl;
    try {
      downloadUrl =
          await _uploadBlob(uploadFileName, bytesToUpload, uploadResourceType);
    } catch (e) {
      throw Exception('Cloudinary upload error ($originalFileName): $e');
    }

    if (downloadUrl == null || downloadUrl.isEmpty) {
      throw Exception(
          'Cloudinary upload returned null URL for $originalFileName');
    }

    onProgress?.call("Saving...");

    final String fileType =
        fileTypeOverride ?? originalFileName.split('.').last.toUpperCase();
    try {
      final Future<void> save;
      if (rootMetadata != null) {
        save = _saveRootMetadata(ownerUid!, {
          ...rootMetadata,
          'fileName': originalFileName,
          'fileType': fileType,
          'downloadUrl': downloadUrl,
          'sizeBytes': fileBytes.length,
          'category': category,
        });
      } else {
        save = _saveMetadata(
          fileName: originalFileName,
          fileType: fileType,
          isEncrypted: isEncrypted,
          downloadUrl: downloadUrl,
          sizeBytes: fileBytes.length,
          category: category,
          salt: salt,
          iv: iv,
          isInheritable: isInheritable,
          nomineeWrappedDEK: nomineeWrappedDEK,
          ownerWrappedDEK: ownerWrappedDEK,
        );
      }
      await save.timeout(_firestoreTimeout);
    } catch (e) {
      final definite = isDefiniteFirestoreFailure(e);
      if (definite) {
        // Definite rejection before commit: record was not saved.
        // Client-side Cloudinary deletion is disabled (requires authenticated
        // Cloud Function cleanup); notify optional reconciliation hook only
        // when commit failure is definite.
        final orphanHandler = _onOrphanedUpload;
        if (orphanHandler != null) {
          await orphanHandler(downloadUrl);
        }
      }
      throw UploadReconciliationException(
        message: definite
            ? 'Firestore metadata save was rejected for $originalFileName after blob upload: $e'
            : 'Firestore save status is uncertain for $originalFileName after blob upload ($e). Check vault before retrying; blob cleanup skipped.',
        downloadUrl: downloadUrl,
        isCommitUncertain: !definite,
        cause: e,
      );
    }

    onProgress?.call("Completed");
  }
}
