import 'dart:convert';
import 'dart:typed_data';

import 'crypto_service.dart';

enum OwnerFileEncryption {
  v2,
  passwordV2,
  legacyGcm,
  legacyPasswordCbc,
  legacyRootCbc,
  plaintext
}

String vaultFileName(Map<String, dynamic> record,
        {String fallback = 'Unknown File'}) =>
    (record['name'] ?? record['fileName'])?.toString() ?? fallback;

String vaultFileType(Map<String, dynamic> record) =>
    (record['type'] ?? record['fileType'])?.toString() ?? 'Unknown';

OwnerFileEncryption ownerFileEncryption(Map<String, dynamic> record) {
  final version = record['encryptionVersion'];
  final encrypted = record['encrypted'];
  final isEncrypted = record['isEncrypted'];
  final owner = record['ownerWrappedDEK'];
  if (encrypted != null && isEncrypted != null && encrypted != isEncrypted) {
    throw const FormatException('Conflicting file encryption markers.');
  }
  if (record.containsKey('ownerKeyMode') || record.containsKey('ownerPasswordSalt')) {
    if (version != 2 || isEncrypted != true || record['ownerKeyMode'] != 'password-v1') {
      throw const FormatException('Unsupported password encryption metadata.');
    }
    decodeFileBase64(record['ownerPasswordSalt'], 16);
    return OwnerFileEncryption.passwordV2;
  }
  if (version == 2 && isEncrypted == true) return OwnerFileEncryption.v2;
  if (version != null && version != 1) {
    throw const FormatException('Unsupported file encryption version.');
  }
  final usesEnvelope = record.containsKey('ownerWrappedDEK') ||
      record.containsKey('ownerWrapIv') ||
      record['isInheritable'] == true ||
      record.containsKey('nomineeWrappedDEK') ||
      record.containsKey('nomineeWrapIv') ||
      record.containsKey('nomineeSalt');
  if (usesEnvelope) {
    if (encrypted == true &&
        owner is Map<String, dynamic> &&
        !record.containsKey('ownerWrapIv') &&
        record['salt'] is String &&
        (record['salt'] as String).isNotEmpty) {
      return OwnerFileEncryption.legacyGcm;
    }
    throw const FormatException('Malformed file encryption envelope.');
  }
  if (encrypted == true) return OwnerFileEncryption.legacyPasswordCbc;
  if (isEncrypted == true && !record.containsKey('salt')) {
    return OwnerFileEncryption.legacyRootCbc;
  }
  if (version == null &&
      (encrypted == false || isEncrypted == false) &&
      !record.containsKey('iv') &&
      !record.containsKey('salt')) {
    return OwnerFileEncryption.plaintext;
  }
  throw const FormatException('Missing or malformed file encryption metadata.');
}

bool isLegacyPasswordCbcFile(Map<String, dynamic> record) =>
    supportedOwnerFileEncryption(record) ==
    OwnerFileEncryption.legacyPasswordCbc;

OwnerFileEncryption? supportedOwnerFileEncryption(Map<String, dynamic> record) {
  try {
    return ownerFileEncryption(record);
  } on FormatException {
    return null;
  }
}

Uint8List decodeFileBase64(Object? value, int length) {
  if (value is! String || !RegExp(r'^[A-Za-z0-9+/]+={0,2}$').hasMatch(value)) {
    throw const FormatException('Malformed file encryption metadata.');
  }
  final bytes = base64Decode(value);
  if (bytes.length != length || base64Encode(bytes) != value) {
    throw const FormatException('Malformed file encryption metadata.');
  }
  return bytes;
}

Future<Uint8List> decryptPasswordProtectedFile({
  required Map<String, dynamic> record,
  required Uint8List ciphertext,
  required String password,
  CryptoService? cryptoService,
}) async {
  if (ownerFileEncryption(record) != OwnerFileEncryption.passwordV2 ||
      record['deleted'] == true || password.isEmpty || ciphertext.length < 16) {
    throw const FormatException('Password-protected file is unavailable.');
  }
  final crypto = cryptoService ?? CryptoService();
  final salt = record['ownerPasswordSalt'] as String;
  final iv = base64Encode(decodeFileBase64(record['iv'], 12));
  final wrapIv = base64Encode(decodeFileBase64(record['ownerWrapIv'], 12));
  final wrap = decodeFileBase64(record['ownerWrappedDEK'], 48);
  final key = await crypto.deriveKeyV2(password, salt, iterations: 600000);
  final dek = crypto.decryptFileGCM(wrap, key, ivBase64: wrapIv);
  return crypto.decryptFileGCM(ciphertext, base64Encode(dek), ivBase64: iv);
}

Uint8List decryptOwnerFile({
  required Map<String, dynamic> record,
  required Uint8List ciphertext,
  String? rootKey,
  String? legacyPassword,
  CryptoService? cryptoService,
}) {
  if (record['deleted'] == true) {
    throw const FormatException('This file is in Trash.');
  }
  final mode = ownerFileEncryption(record);
  final crypto = cryptoService ?? CryptoService();
  if (mode == OwnerFileEncryption.plaintext) return ciphertext;
  if (mode == OwnerFileEncryption.passwordV2) {
    throw StateError('Use the authenticated password envelope reader.');
  }

  final requiresRoot = mode == OwnerFileEncryption.v2 ||
      mode == OwnerFileEncryption.legacyRootCbc;
  if (requiresRoot && rootKey == null) {
    throw StateError('Unlock your vault to open this file.');
  }
  if (!requiresRoot && (legacyPassword == null || legacyPassword.isEmpty)) {
    throw StateError('Enter the password originally used for this file.');
  }
  final salt = record['salt'] as String?;
  final wrappingKey = requiresRoot
      ? base64Encode(decodeFileBase64(rootKey, 32))
      : crypto.deriveKey(legacyPassword!,
          salt == null || salt.isEmpty ? 'DefaultCryptafSalt123!@#' : salt);
  var iv = record['iv'] as String?;
  if (mode == OwnerFileEncryption.v2 || mode == OwnerFileEncryption.legacyGcm) {
    decodeFileBase64(iv, 12);
    if (ciphertext.length < 16) {
      throw const FormatException('Malformed file ciphertext.');
    }
    final legacy = mode == OwnerFileEncryption.legacyGcm;
    Object? wrapped = record['ownerWrappedDEK'];
    var wrapIv = record['ownerWrapIv'] as String?;
    if (!legacy &&
        wrapped is String &&
        wrapped.startsWith('{') &&
        wrapIv == null) {
      wrapped = jsonDecode(wrapped);
    }
    if (wrapped is Map<String, dynamic>) {
      if (wrapIv != null ||
          (wrapped.containsKey('v') && wrapped['v'] != 1) ||
          (legacy && wrapped.containsKey('salt') && wrapped['salt'] != salt)) {
        throw const FormatException('Malformed file encryption envelope.');
      }
      wrapIv = wrapped['iv'] as String?;
      wrapped = wrapped['ciphertext'];
    }
    decodeFileBase64(wrapIv, 12);
    final wrapperBytes = decodeFileBase64(wrapped, legacy ? 60 : 48);
    final opened =
        crypto.decryptFileGCM(wrapperBytes, wrappingKey, ivBase64: wrapIv);
    final fileKey = legacy ? utf8.decode(opened) : base64Encode(opened);
    decodeFileBase64(fileKey, 32);
    return crypto.decryptFileGCM(ciphertext, fileKey, ivBase64: iv);
  }
  if (mode == OwnerFileEncryption.legacyPasswordCbc && iv == '') iv = null;
  if (iv != null || mode == OwnerFileEncryption.legacyRootCbc) {
    decodeFileBase64(iv, 16);
  }
  return crypto.decryptFile(ciphertext, wrappingKey, ivBase64: iv);
}
