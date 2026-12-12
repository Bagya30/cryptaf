import 'dart:convert';
import 'dart:typed_data';

import 'package:cryptaf/services/crypto_service.dart';

/// Reads committed Flutter v1 maps and Expo v2 split envelopes.
Future<Uint8List> decryptNomineeFile(
  Map<String, dynamic> record,
  Uint8List ciphertext,
  String offlineKey,
) async {
  final iv = record['iv'];
  final wrapper = record['nomineeWrappedDEK'];
  if (record['isInheritable'] != true ||
      record['deleted'] == true ||
      iv is! String) {
    throw const FormatException('File is unavailable for nominee decryption.');
  }

  final crypto = CryptoService();
  final version = record['encryptionVersion'];
  final String wrapIv;
  final Uint8List wrappedKey;
  final String wrapKey;
  final bool legacy;
  if (version == 2 &&
      record['isEncrypted'] == true &&
      wrapper is String &&
      record['nomineeSalt'] is String &&
      record['nomineeWrapIv'] is String) {
    legacy = false;
    wrapIv = record['nomineeWrapIv'] as String;
    wrappedKey = base64Decode(wrapper);
    wrapKey =
        await crypto.deriveKeyV2(offlineKey, record['nomineeSalt'] as String);
  } else if ((version == null || version == 1) &&
      record['encrypted'] == true &&
      wrapper is Map<String, dynamic> &&
      (wrapper['v'] == null || wrapper['v'] == 1) &&
      record['salt'] is String &&
      (record['salt'] as String).isNotEmpty &&
      (wrapper['salt'] == null || wrapper['salt'] == record['salt'])) {
    legacy = true;
    final envelope = GCMEnvelope.fromMap(wrapper);
    wrapIv = envelope.ivBase64;
    wrappedKey = envelope.ciphertext;
    wrapKey = crypto.deriveKey(offlineKey, record['salt'] as String);
  } else {
    throw const FormatException('Unsupported nominee encryption metadata.');
  }
  if (base64Decode(wrapIv).length != 12 ||
      base64Decode(iv).length != 12 ||
      wrappedKey.length < 16 ||
      ciphertext.length < 16) {
    throw const FormatException('Malformed nominee encryption metadata.');
  }
  final opened = crypto.decryptFileGCM(wrappedKey, wrapKey, ivBase64: wrapIv);
  // Flutter v1 stored the base64 spelling inside GCM. Expo v2 stores raw bytes.
  final dek = legacy ? base64Decode(utf8.decode(opened)) : opened;
  if (dek.length != 32) throw const FormatException('Invalid file key.');
  return crypto.decryptFileGCM(ciphertext, base64Encode(dek), ivBase64: iv);
}
