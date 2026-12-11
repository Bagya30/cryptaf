import 'package:cryptaf/services/user_key_service.dart';
import 'package:cryptaf/services/vault_pin_store.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('saving a PIN replaces legacy ciphertext with a salted verifier',
      () async {
    final profile =
        FakeFirebaseFirestore().collection('users').doc('test-user');
    await profile.set({'vaultPin': 'legacy', 'other': true});
    await VaultPinStore(profile).save('0123');
    final saved = (await profile.get()).data()!;
    expect(saved, isNot(contains('vaultPin')));
    expect(saved['other'], isTrue);
    final verifier = VaultPinStore.readVerifier(saved);
    expect(verifier, isNotNull);
    expect(
        await UserKeyService().verifySaltedPinVerifier('0123', verifier!),
        isTrue);
  });

  test('migration aborts if the current ciphertext or verifier changed',
      () async {
    final profile =
        FakeFirebaseFirestore().collection('users').doc('test-user');
    final store = VaultPinStore(profile);
    await profile.set({'vaultPin': 'new'});
    await store.migrateVerifiedLegacyPin('old', '0123');
    expect((await profile.get()).data(), {'vaultPin': 'new'});

    await profile.update({'pinHash': 'other verifier'});
    await store.migrateVerifiedLegacyPin('new', '0123');
    expect((await profile.get()).data(),
        {'vaultPin': 'new', 'pinHash': 'other verifier'});
  });

  test('migration removes only the verified unchanged legacy ciphertext',
      () async {
    final profile =
        FakeFirebaseFirestore().collection('users').doc('test-user');
    await profile.set({'vaultPin': 'unchanged'});
    await VaultPinStore(profile).migrateVerifiedLegacyPin('unchanged', '0123');
    final saved = (await profile.get()).data()!;
    expect(saved, isNot(contains('vaultPin')));
    expect(
        await UserKeyService()
            .verifySaltedPinVerifier('0123', saved['pinHash'] as String),
        isTrue);
  });
}
