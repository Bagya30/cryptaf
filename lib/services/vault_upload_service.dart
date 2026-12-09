import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'crypto_service.dart';
import 'cloudinary_service.dart';
import 'firestore_service.dart';

class UploadReconciliationException implements Exception {
  final String message;
  final String downloadUrl;
  final bool ambiguousTimeout;
  final Object cause;

  UploadReconciliationException({
    required this.message,
    required this.downloadUrl,
    required this.ambiguousTimeout,
    required this.cause,
  });

  @override
  String toString() => message;
}

class VaultUploadService {
  final CryptoService _crypto;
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
  final Future<void> Function(String downloadUrl)? _onOrphanedUpload;
  final Duration _firestoreTimeout;

  VaultUploadService({
    CryptoService? crypto,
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
    Future<void> Function(String downloadUrl)? onOrphanedUpload,
    Duration firestoreTimeout = const Duration(minutes: 10),
  })  : _crypto = crypto ?? CryptoService(),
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
        _onOrphanedUpload = onOrphanedUpload,
        _firestoreTimeout = firestoreTimeout;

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
    required String vaultPassword,
    bool isInheritable = false,
    String? batchOfflineNomineeKey,
    String? fileTypeOverride,
    Function(String status)? onProgress,
  }) async {
    if (isInheritable && !isEncrypted) {
      throw ArgumentError(
          'Inheritable documents must be encrypted before upload.');
    }
    if (isEncrypted && vaultPassword.isEmpty) {
      throw ArgumentError('Vault encryption password is required.');
    }
    if (isEncrypted && isInheritable) {
      final trimmedKey = batchOfflineNomineeKey?.trim() ?? '';
      if (trimmedKey.length < 8) {
        throw ArgumentError(
            'Missing or invalid Nominee Offline Access Key (minimum 8 characters required for inheritance upload).');
      }
    }

    onProgress?.call("Encrypting...");

    Uint8List bytesToUpload = fileBytes;
    String? salt;
    String? iv;
    Map<String, dynamic>? nomineeWrappedDEK;
    Map<String, dynamic>? ownerWrappedDEK;

    if (isEncrypted) {
      if (isInheritable) {
        final trimmedNomineeKey = batchOfflineNomineeKey!.trim();
        salt = _crypto.generateSalt();
        final rawDEK = _crypto.generateDEK();
        final encResult =
            _crypto.encryptFileGCM(fileBytes, rawDEK, saltBase64: salt);
        bytesToUpload = encResult.ciphertext;
        iv = encResult.ivBase64;

        final nomineeKey = _crypto.deriveKey(trimmedNomineeKey, salt);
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

    if (isInheritable &&
        (nomineeWrappedDEK == null || ownerWrappedDEK == null)) {
      throw StateError(
          'Failed to create wrapped DEK keys for inheritable upload.');
    }

    onProgress?.call("Uploading...");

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
      await _saveMetadata(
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
      ).timeout(_firestoreTimeout);
    } on TimeoutException catch (e) {
      // Ambiguous timeout: Firestore write may have succeeded server-side.
      // Do NOT delete the uploaded blob.
      throw UploadReconciliationException(
        message:
            'Firestore save timed out after blob upload ($originalFileName). Check vault before retrying; blob cleanup skipped to avoid data loss.',
        downloadUrl: downloadUrl,
        ambiguousTimeout: true,
        cause: e,
      );
    } catch (e) {
      // Definite Firestore failure: record was not committed.
      // Client-side Cloudinary deletion is disabled (no admin API secret on client).
      final orphanHandler = _onOrphanedUpload;
      if (orphanHandler != null) {
        await orphanHandler(downloadUrl);
      }
      throw UploadReconciliationException(
        message:
            'Firestore metadata save failed for $originalFileName after blob upload: $e',
        downloadUrl: downloadUrl,
        ambiguousTimeout: false,
        cause: e,
      );
    }

    onProgress?.call("Completed");
  }
}
