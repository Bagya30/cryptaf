import 'dart:convert';
import 'dart:typed_data';

import 'package:cryptaf/services/crypto_service.dart';

/// Reads legacy personal records and emits Expo-compatible AES-256-GCM fields.
class PersonalVaultCryptoHelper {
  final CryptoService _crypto;

  PersonalVaultCryptoHelper([CryptoService? crypto])
      : _crypto = crypto ?? CryptoService();

  Map<String, dynamic> encryptFieldV2(String plaintext, String rootDEKBase64) {
    _requireKey(rootDEKBase64, 'Per-user Root DEK');
    final env = _crypto.encryptFileGCM(
      Uint8List.fromList(utf8.encode(plaintext)),
      rootDEKBase64,
    );
    return {...env.toMap(), 'v': 2};
  }

  String decryptField({
    Map<String, dynamic>? v2Envelope,
    String? legacyCiphertext,
    String? rootDEKBase64,
    String? legacyMasterKeyBase64,
  }) {
    if (v2Envelope != null) {
      final version = v2Envelope['v'];
      final iv = v2Envelope['iv'];
      final encodedCiphertext = v2Envelope['ciphertext'];
      if (version is! int ||
          version != 2 ||
          iv is! String ||
          encodedCiphertext is! String ||
          base64.decode(iv).length != 12) {
        throw const FormatException('Invalid v2 encrypted field.');
      }
      final ciphertext = base64.decode(encodedCiphertext);
      if (ciphertext.length < 16) {
        throw const FormatException('Missing v2 authentication tag.');
      }
      return utf8.decode(_crypto.decryptFileGCM(
        ciphertext,
        _requireKey(rootDEKBase64, 'Per-user Root DEK'),
        ivBase64: iv,
      ));
    }

    if (legacyCiphertext == null) {
      throw const FormatException('Missing legacy encrypted field.');
    }
    final parts = legacyCiphertext.split(':');
    if (parts.length != 2 || base64.decode(parts[0]).length != 16) {
      throw const FormatException('Invalid legacy encrypted field.');
    }
    final ciphertext = base64.decode(parts[1]);
    if (ciphertext.isEmpty || ciphertext.length % 16 != 0) {
      throw const FormatException('Invalid legacy ciphertext length.');
    }
    return utf8.decode(_crypto.decryptFile(
      ciphertext,
      _requireKey(legacyMasterKeyBase64, 'Legacy master key',
          validLengths: const {16, 24, 32}),
      ivBase64: parts[0],
    ));
  }

  String decryptRecordField(
    Map<String, dynamic> record, {
    required String legacyField,
    required String v2Field,
    String? rootDEKBase64,
    required String Function() legacyMasterKeyBase64,
  }) {
    if (_isV2Record(record)) {
      final value = record[v2Field];
      if (value is! Map<String, dynamic>) {
        throw const FormatException('Missing v2 encrypted field.');
      }
      return decryptField(v2Envelope: value, rootDEKBase64: rootDEKBase64);
    }

    final legacyCiphertext = record[legacyField];
    if ((legacyField != v2Field && record.containsKey(v2Field)) ||
        legacyCiphertext is! String) {
      throw const FormatException('Invalid legacy encrypted field.');
    }
    return decryptField(
      legacyCiphertext: legacyCiphertext,
      legacyMasterKeyBase64: legacyMasterKeyBase64(),
    );
  }

  /// Prepares an update from the current row inside the caller's transaction.
  /// The caller can remove superseded legacy fields in that same update.
  ({Map<String, String> plaintext, Map<String, dynamic> updates})
      prepareRecordMigration(
    Map<String, dynamic> record, {
    required Map<String, String> legacyToV2Fields,
    required String rootDEKBase64,
    required String Function() legacyMasterKeyBase64,
    void Function(Map<String, String>)? validatePlaintext,
  }) {
    final isV2 = _isV2Record(record);
    final plaintext = <String, String>{
      for (final field in legacyToV2Fields.entries)
        field.value: decryptRecordField(
          record,
          legacyField: field.key,
          v2Field: field.value,
          rootDEKBase64: rootDEKBase64,
          legacyMasterKeyBase64: legacyMasterKeyBase64,
        ),
    };
    final verifiedPlaintext = Map<String, String>.unmodifiable(plaintext);
    validatePlaintext?.call(verifiedPlaintext);
    if (isV2) {
      return (plaintext: verifiedPlaintext, updates: const <String, dynamic>{});
    }

    final updates = <String, dynamic>{'cryptoVersion': 2};
    for (final field in verifiedPlaintext.entries) {
      final candidate = encryptFieldV2(field.value, rootDEKBase64);
      final decryptedCandidate =
          decryptField(v2Envelope: candidate, rootDEKBase64: rootDEKBase64);
      if (decryptedCandidate != field.value) {
        throw StateError('Encrypted field failed migration verification.');
      }
      updates[field.key] = candidate;
    }
    return (plaintext: verifiedPlaintext, updates: updates);
  }

  static bool _isV2Record(Map<String, dynamic> record) {
    if (!record.containsKey('cryptoVersion')) {
      return false;
    }
    final version = record['cryptoVersion'];
    if (version is! int || (version != 1 && version != 2)) {
      throw const FormatException('Unsupported personal record version.');
    }
    return version == 2;
  }

  static String _requireKey(String? key, String label,
      {Set<int> validLengths = const {32}}) {
    if (key == null || key.isEmpty) {
      throw StateError('$label must be available.');
    }
    if (!validLengths.contains(base64.decode(key).length)) {
      throw FormatException('Invalid $label length.');
    }
    return key;
  }
}
