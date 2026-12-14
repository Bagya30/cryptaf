import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/firestore_service.dart';
import 'package:cryptaf/services/nominee_file_crypto.dart';
import 'package:cryptaf/services/owner_file_crypto.dart';
import 'package:cryptaf/services/vault_upload_service.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const password = 'Synthetic original password';
  const nominee = 'T3st-Recovery#';
  final root =
      base64Encode(Uint8List.fromList(List<int>.generate(32, (i) => i)));
  final plain = Uint8List.fromList(utf8.encode('Flutter file writer fixture'));
  final crypto = CryptoService();

  test('Flutter upload writes a canonical root and nominee envelope', () async {
    final db = FakeFirebaseFirestore();
    final auth =
        MockFirebaseAuth(mockUser: MockUser(uid: 'owner'), signedIn: true);
    final firestore = FirestoreService(db: db, auth: auth);
    late Uint8List ciphertext;
    final service = VaultUploadService(
      firestore: firestore,
      uploadBlob: (fileName, bytes, type) async {
        expect(fileName, 'fixture.txt.enc');
        expect(type, 'raw');
        ciphertext = bytes;
        return 'https://example.invalid/flutter.enc';
      },
    );
    await service.processAndUploadFile(
      fileBytes: plain,
      originalFileName: 'fixture.txt',
      isEncrypted: true,
      isInheritable: true,
      category: 'Documents',
      ownerUid: 'owner',
      ownerRootDEKBase64: root,
      batchOfflineNomineeKey: nominee,
    );
    final doc = (await db.collection('users/owner/files').get()).docs.single;
    final record = doc.data()..remove('uploadedAt');
    expect(record['schemaVersion'], 2);
    expect(record['encryptionVersion'], 2);
    expect(record['fileName'], 'fixture.txt');
    expect(record['ownerWrappedDEK'], isA<String>());
    expect(record['nomineeWrappedDEK'], isA<String>());
    expect(record['salt'], isNull);
    expect(
        decryptOwnerFile(record: record, ciphertext: ciphertext, rootKey: root),
        plain);
    expect(await decryptNomineeFile(record, ciphertext, nominee), plain);
    expect(
        () => decryptOwnerFile(
            record: record,
            ciphertext: ciphertext,
            rootKey: crypto.generateDEK(),
            legacyPassword: password),
        throwsA(anything));
    final tampered = Uint8List.fromList(ciphertext)..[0] ^= 1;
    expect(
        () => decryptOwnerFile(
            record: record, ciphertext: tampered, rootKey: root),
        throwsA(anything));
    expect(
        () => decryptOwnerFile(
            record: {...record, 'ownerWrapIv': 'broken'},
            ciphertext: ciphertext,
            rootKey: root),
        throwsFormatException);

    final fixturePath =
        Platform.environment['CRYPTAF_FLUTTER_FILE_FIXTURE_OUT'];
    if (fixturePath != null) {
      await File(fixturePath).writeAsString(jsonEncode({
        'record': record,
        'ciphertext': base64Encode(ciphertext),
        'rootKey': root,
        'nomineeKey': nominee,
        'plaintext': base64Encode(plain),
      }));
    }
  });

  test('Flutter sends password-encrypted bytes to the broker without a root key', () async {
    late Map<String, dynamic> record;
    late Uint8List encrypted;
    final firestore = FirestoreService(
      db: FakeFirebaseFirestore(),
      auth: MockFirebaseAuth(mockUser: MockUser(uid: 'owner'), signedIn: true),
    );
    final service = VaultUploadService(
      firestore: firestore,
      brokerUpload: (uid, bytes, metadata) async {
        expect(uid, 'owner');
        record = metadata;
        encrypted = bytes;
      },
    );
    await service.processAndUploadFile(
      fileBytes: plain, originalFileName: 'password.txt', isEncrypted: true,
      category: 'Personal', ownerUid: 'owner', vaultPassword: password,
      isInheritable: true, batchOfflineNomineeKey: nominee,
    );
    expect(ownerFileEncryption(record), OwnerFileEncryption.passwordV2);
    expect(await decryptPasswordProtectedFile(record: record, ciphertext: encrypted, password: password), plain);
    await expectLater(decryptPasswordProtectedFile(record: record, ciphertext: encrypted, password: 'wrong'), throwsA(anything));
    expect(await decryptNomineeFile(record, encrypted, nominee), plain);
    final output = Platform.environment['CRYPTAF_FLUTTER_PASSWORD_FIXTURE_OUT'];
    if (output != null) {
      await File(output).writeAsString(jsonEncode({
        'record': record, 'ciphertext': base64Encode(encrypted), 'password': password,
        'nomineeKey': nominee, 'plaintext': base64Encode(plain),
      }));
    }
  });

  test('Flutter opens Expo password upload fixture', () async {
    final input = Platform.environment['CRYPTAF_EXPO_PASSWORD_FIXTURE_IN'];
    if (input == null) return;
    final fixture = jsonDecode(await File(input).readAsString()) as Map<String, dynamic>;
    final record = fixture['record'] as Map<String, dynamic>;
    final encrypted = base64Decode(fixture['ciphertext'] as String);
    expect(await decryptPasswordProtectedFile(record: record, ciphertext: encrypted,
        password: fixture['password'] as String), base64Decode(fixture['plaintext'] as String));
  }, skip: Platform.environment['CRYPTAF_EXPO_PASSWORD_FIXTURE_IN'] == null);

  test('owner opens Flutter legacy CBC and password-wrapped inheritance maps',
      () {
    final salt = crypto.generateSalt();
    final legacyKey = crypto.deriveKey(password, salt);
    final cbc = crypto.encryptFile(plain, legacyKey);
    final legacy = {'encrypted': true, 'salt': salt, 'iv': cbc.iv};
    expect(
        decryptOwnerFile(
            record: legacy,
            ciphertext: cbc.encryptedBytes,
            legacyPassword: password),
        plain);
    final dek = crypto.generateDEK();
    final gcm = crypto.encryptFileGCM(plain, dek);
    final wrap =
        crypto.encryptFileGCM(utf8.encode(dek), legacyKey, saltBase64: salt);
    final inherits = {
      ...legacy,
      'isInheritable': true,
      'iv': gcm.ivBase64,
      'ownerWrappedDEK': wrap.toMap()
    };
    expect(
        decryptOwnerFile(
            record: inherits,
            ciphertext: gcm.ciphertext,
            legacyPassword: password),
        plain);
    expect(
        () => decryptOwnerFile(
            record: inherits,
            ciphertext: gcm.ciphertext,
            legacyPassword: 'wrong'),
        throwsA(anything));
    expect(
        () => decryptOwnerFile(
            record: {...inherits, 'ownerWrappedDEK': null},
            ciphertext: cbc.encryptedBytes,
            legacyPassword: password),
        throwsFormatException);
    expect(isLegacyPasswordCbcFile(legacy), true);
    expect(isLegacyPasswordCbcFile(inherits), false);
  });

  test('owner reads actual Expo writer output when bridge fixture is supplied',
      () async {
    final fixturePath = Platform.environment['CRYPTAF_EXPO_FILE_FIXTURE_IN'];
    if (fixturePath == null) return;
    final fixture = jsonDecode(await File(fixturePath).readAsString())
        as Map<String, dynamic>;
    final record = fixture['record'] as Map<String, dynamic>;
    final ciphertext = base64Decode(fixture['ciphertext'] as String);
    final expected = base64Decode(fixture['plaintext'] as String);
    expect(
        decryptOwnerFile(
            record: record,
            ciphertext: ciphertext,
            rootKey: fixture['rootKey'] as String),
        expected);
    expect(
        await decryptNomineeFile(
            record, ciphertext, fixture['nomineeKey'] as String),
        expected);
  }, skip: Platform.environment['CRYPTAF_EXPO_FILE_FIXTURE_IN'] == null);

  test('move and restore keep envelopes and IDs, including inline legacy trash',
      () async {
    final db = FakeFirebaseFirestore();
    final auth =
        MockFirebaseAuth(mockUser: MockUser(uid: 'owner'), signedIn: true);
    final service = FirestoreService(db: db, auth: auth);
    final active = db.doc('users/owner/files/canonical');
    final trash = db.doc('users/owner/trash/canonical');
    final data = <String, dynamic>{
      'fileName': 'test.pdf',
      'downloadUrl': 'https://example.invalid/test.enc',
      'isEncrypted': true,
      'ownerWrappedDEK': 'ciphertext',
      'encryptionVersion': 2,
      'schemaVersion': 2,
      'deleted': false,
    };
    await active.set(data);
    await service.deleteFileRecord('canonical', 'test.pdf');
    expect((await active.get()).exists, false);
    final trashed = (await trash.get()).data()!;
    expect(trashed.remove('deletedAt'), isNotNull);
    expect(trashed, {...data, 'deleted': true});
    await service.restoreFile('canonical', 'test.pdf');
    expect((await active.get()).data(), data);
    expect((await trash.get()).exists, false);
    await expectLater(
        service.permanentDeleteFile('canonical', 'test.pdf'), throwsStateError);
    expect((await active.get()).data(), data);

    final inline = db.doc('users/owner/files/legacy');
    final inlineData = {
      'name': 'legacy.pdf',
      'encrypted': true,
      'salt': 'salt'
    };
    await inline
        .set({...inlineData, 'deleted': true, 'deletedAt': DateTime(2026)});
    expect((await service.getTrashedFiles().first).map((doc) => doc.id),
        ['legacy']);
    await service.restoreFile('legacy', 'legacy.pdf');
    expect((await inline.get()).data(), {...inlineData, 'deleted': false});

    await trash.set({'fileName': 'different generation', 'deleted': true});
    await expectLater(
        service.restoreFile('canonical', 'test.pdf'), throwsStateError);
    await expectLater(
        service.permanentDeleteFile('canonical', 'test.pdf'), throwsStateError);
    expect((await active.get()).data(), data);
    expect((await trash.get()).data()?['fileName'], 'different generation');
  });
}
