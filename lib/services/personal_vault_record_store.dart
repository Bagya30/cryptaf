import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/services/vault_cutover_policy.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/personal_vault_crypto_helper.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Each visited record is its own migration checkpoint. A successful
/// transaction replaces the legacy fields with verified v2 fields together.
Future<Map<String, String>> readAndMigratePersonalRecord(
  DocumentReference<Map<String, dynamic>> reference, {
  required String uid,
  required String rootDEK,
  required Map<String, String> fields,
  void Function(Map<String, String>)? validatePlaintext,
  FirebaseAuth? auth,
  String Function()? legacyKey,
}) async {
  final signedIn = auth ?? FirebaseAuth.instance;
  if (reference.parent.parent?.path != 'users/$uid') {
    throw StateError('Personal vault record does not belong to this user.');
  }
  return reference.firestore.runTransaction((transaction) async {
    if (signedIn.currentUser?.uid != uid) {
      throw StateError('Vault session changed.');
    }
    final record = (await transaction.get(reference)).data();
    if (record == null) throw StateError('Personal vault record was removed.');

    final crypto = CryptoService();
    final result = PersonalVaultCryptoHelper(crypto).prepareRecordMigration(
      record,
      legacyToV2Fields: fields,
      rootDEKBase64: rootDEK,
      legacyMasterKeyBase64: legacyKey ?? () => crypto.masterAppKey,
      validatePlaintext: validatePlaintext,
    );
    if (signedIn.currentUser?.uid != uid) {
      throw StateError('Vault session changed.');
    }
    if (result.updates.isNotEmpty) {
      final policy =
          await transaction.get(vaultCutoverPolicy(reference.firestore, uid));
      if (!permitsVaultCutover(policy.data(), 'migratePersonalRecords')) {
        return result.plaintext;
      }
      if (signedIn.currentUser?.uid != uid) {
        throw StateError('Vault session changed.');
      }
      transaction.update(reference, {
        ...result.updates,
        for (final entry in fields.entries)
          if (entry.key != entry.value) entry.key: FieldValue.delete(),
      });
    }
    return result.plaintext;
  });
}
