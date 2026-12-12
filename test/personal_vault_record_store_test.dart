import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/personal_vault_record_store.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const uid = 'fixture-owner';
  final crypto = CryptoService();
  final auth = MockFirebaseAuth(mockUser: MockUser(uid: uid), signedIn: true);
  const fields = {'title': 'encryptedTitle', 'content': 'encryptedContent'};

  test('commits a verified migration and skips it on the next read', () async {
    final db = FakeFirebaseFirestore();
    final ref = db.doc('users/$uid/notes/fixture');
    final root = crypto.generateDEK();
    final legacy = crypto.generateDEK();
    await ref.set({
      'title': crypto.encryptString('fixture label', legacy),
      'content': crypto.encryptString('fixture body', legacy),
    });
    final values = await readAndMigratePersonalRecord(
      ref,
      uid: uid,
      rootDEK: root,
      fields: fields,
      auth: auth,
      legacyKey: () => legacy,
    );
    expect(values['encryptedContent'], 'fixture body');
    expect((await ref.get()).data()!['cryptoVersion'], isNull);
    await db.doc('users/$uid/privateInheritanceKeys/cutoverPolicy').set({
      'schemaVersion': 1,
      'compatibleReaders': true,
      'migratePersonalRecords': true,
    });
    final converted = await readAndMigratePersonalRecord(
      ref,
      uid: uid,
      rootDEK: root,
      fields: fields,
      auth: auth,
      legacyKey: () => legacy,
    );
    expect(converted['encryptedContent'], 'fixture body');
    final migrated = (await ref.get()).data()!;
    expect(migrated['cryptoVersion'], 2);
    expect(migrated.containsKey('title'), isFalse);
    expect(migrated.containsKey('content'), isFalse);

    var attemptedLegacyRead = false;
    await expectLater(
      readAndMigratePersonalRecord(
        ref,
        uid: uid,
        rootDEK: crypto.generateDEK(),
        fields: fields,
        auth: auth,
        legacyKey: () {
          attemptedLegacyRead = true;
          return legacy;
        },
      ),
      throwsA(anything),
    );
    expect(attemptedLegacyRead, isFalse);
    expect((await ref.get()).data(), migrated);
  });

  test('does not replace any fields when one legacy field is unreadable',
      () async {
    final db = FakeFirebaseFirestore();
    final ref = db.doc('users/$uid/notes/fixture');
    final legacy = crypto.generateDEK();
    final original = {
      'title': crypto.encryptString('fixture label', legacy),
      'content': 'invalid',
    };
    await ref.set(original);
    await expectLater(
      readAndMigratePersonalRecord(
        ref,
        uid: uid,
        rootDEK: crypto.generateDEK(),
        fields: fields,
        auth: auth,
        legacyKey: () => legacy,
      ),
      throwsFormatException,
    );
    expect((await ref.get()).data(), original);
  });
}
