import 'dart:convert';
import 'dart:typed_data';
import 'package:cryptaf/services/crypto_service.dart';

/// Shared v2 per-user AES-256-GCM helper for Flutter personal security screens
/// (Password Manager, Secure Notes, Digital Will) matching Expo's encryptFieldV2/decryptFieldV2.
class PersonalVaultCryptoHelper {
  final CryptoService _crypto;

  PersonalVaultCryptoHelper([CryptoService? crypto])
      : _crypto = crypto ?? CryptoService();

  Map<String, dynamic> encryptFieldV2(String plaintext, String rootDEKBase64) {
    if (rootDEKBase64.isEmpty) {
      throw StateError('Per-user Root DEK must be unlocked.');
    }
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
    if (v2Envelope != null && v2Envelope.isNotEmpty) {
      if (rootDEKBase64 == null || rootDEKBase64.isEmpty) {
        throw StateError('Per-user Root DEK required to decrypt v2 record.');
      }
      final env = GCMEnvelope.fromMap(v2Envelope);
      final plain = _crypto.decryptFileGCM(
        env.ciphertext,
        rootDEKBase64,
        ivBase64: env.ivBase64,
      );
      return utf8.decode(plain);
    }

    if (legacyCiphertext != null &&
        legacyCiphertext.isNotEmpty &&
        legacyMasterKeyBase64 != null &&
        legacyMasterKeyBase64.isNotEmpty) {
      return _crypto.decryptString(legacyCiphertext, legacyMasterKeyBase64);
    }

    throw StateError('No valid encrypted payload or key available.');
  }
}
