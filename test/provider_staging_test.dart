import 'package:cryptaf/services/account_profile_store.dart';
import 'package:cryptaf/services/provider_staging.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('provider staging rejects production, demo and mismatched app IDs', () {
    const fixtureKey = 'AIza_fakePublicFixtureOnly01234567';
    for (final project in ['cryptaf-36296', 'demo-cryptaf', '']) {
      expect(
        () => stagingFirebaseOptions(
            projectId: project,
            apiKey: fixtureKey,
            appId: '1:100:web:abc123',
            messagingSenderId: '100'),
        throwsStateError,
      );
    }
    expect(
      () => stagingFirebaseOptions(
          projectId: 'cryptaf-test-fixture',
          apiKey: fixtureKey,
          appId: '1:199:web:abc123',
          messagingSenderId: '100'),
      throwsStateError,
    );
    final options = stagingFirebaseOptions(
        projectId: 'cryptaf-test-fixture',
        apiKey: fixtureKey,
        appId: '1:100:web:abc123',
        messagingSenderId: '100');
    expect(options.authDomain, 'cryptaf-test-fixture.firebaseapp.com');
  });

  test('new profiles contain no recovery secrets and retries preserve history',
      () async {
    final user = MockUser(uid: 'synthetic-owner', email: 'owner@example.test');
    final auth = MockFirebaseAuth(mockUser: user, signedIn: true);
    final db = FakeFirebaseFirestore();
    final profile = db.doc('users/synthetic-owner');
    await createAccountProfileIfAbsent(auth, db, user);
    final created = (await profile.get()).data()!;
    expect(created.keys.toSet(), {'email', 'createdAt'});
    await profile
        .update({'recoveryKey': 'legacy fixture', 'twoFactorEnabled': true});
    final original = (await profile.get()).data()!;
    await createAccountProfileIfAbsent(auth, db, user);
    expect((await profile.get()).data(), original);
    await auth.signOut();
    await expectLater(
        createAccountProfileIfAbsent(auth, db, user), throwsStateError);
  });
}
