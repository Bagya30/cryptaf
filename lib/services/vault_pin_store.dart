import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/services/user_key_service.dart';

class VaultPinStore {
  VaultPinStore(this._profile);

  final DocumentReference<Map<String, dynamic>> _profile;
  final _keys = UserKeyService();

  static String? readVerifier(Map<String, dynamic> profile) {
    final verifier = profile['pinHash'];
    return verifier is String && verifier.startsWith('pbkdf2_sha256:')
        ? verifier
        : null;
  }

  Future<void> save(String pin) async {
    final verifier = await _keys.createSaltedPinVerifier(pin);
    await _profile.set({
      'pinHash': verifier,
      'vaultPin': FieldValue.delete(),
    }, SetOptions(merge: true));
  }

  /// Call only after the entered PIN matches the decrypted legacy PIN.
  Future<void> migrateVerifiedLegacyPin(
      String verifiedCiphertext, String pin) async {
    final verifier = await _keys.createSaltedPinVerifier(pin);
    await _profile.firestore.runTransaction((transaction) async {
      final fresh = (await transaction.get(_profile)).data();
      if (fresh == null ||
          fresh['vaultPin'] != verifiedCiphertext ||
          fresh['pinHash'] != null) {
        return;
      }
      transaction.update(_profile, {
        'pinHash': verifier,
        'vaultPin': FieldValue.delete(),
      });
    });
  }
}
