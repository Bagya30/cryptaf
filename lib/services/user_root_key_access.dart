import 'package:cryptaf/services/user_key_service.dart';

class UserRootKeyAccess {
  UserRootKeyAccess([UserKeyService? keys]) : _keys = keys ?? UserKeyService();

  final UserKeyService _keys;

  Future<String> open({
    required Map<String, dynamic>? existing,
    required String secret,
    required Future<void> Function(Map<String, dynamic>) createOnly,
    bool useRecovery = false,
    String? enrollmentRecovery,
    bool recoveryAcknowledged = false,
  }) async {
    if (existing != null) {
      if (existing['keyVersion'] != 2) {
        throw StateError('Unsupported vault key bundle.');
      }
      final bundle = UserKeyBundle.fromMap(existing);
      return useRecovery
          ? _keys.unwrapRootDEKWithRecovery(bundle, secret)
          : _keys.unwrapRootDEKWithPassword(bundle, secret);
    }

    if (secret.length < 12 ||
        enrollmentRecovery == null ||
        enrollmentRecovery.isEmpty ||
        !recoveryAcknowledged) {
      throw StateError('Confirm storage of the recovery phrase before setup.');
    }

    final created = await _keys.createUserKeyBundle(secret, enrollmentRecovery);
    await createOnly(created.bundle.toMap());
    return created.rootDEKBase64;
  }
}
