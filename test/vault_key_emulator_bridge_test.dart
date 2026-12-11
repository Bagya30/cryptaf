import 'dart:convert';
import 'dart:io';

import 'package:cryptaf/services/personal_vault_crypto_helper.dart';
import 'package:cryptaf/services/user_key_service.dart';
import 'package:cryptaf/services/user_root_key_access.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final input = Platform.environment['CRYPTAF_VAULT_FIXTURE_IN'];
  final output = Platform.environment['CRYPTAF_VAULT_FIXTURE_OUT'];

  test(
    'Flutter processes synthetic Expo vault snapshots and creates a compatible bundle',
    () async {
      if (input == null || output == null) {
        throw StateError('Both emulator fixture paths are required.');
      }
      final destination = File(output);
      if (File(input).absolute.parent.path !=
          destination.absolute.parent.path) {
        throw StateError('Emulator fixture paths must share a directory.');
      }

      final fixture =
          jsonDecode(await File(input).readAsString()) as Map<String, dynamic>;
      final password = fixture['password'] as String;
      final legacyPhrase = fixture['legacyPhrase'] as String;
      final rotatedPhrase = fixture['rotatedPhrase'] as String;
      final expectedRoot = fixture['rootDEKBase64'] as String;
      final original = fixture['originalBundle'] as Map<String, dynamic>;
      final rotated = fixture['rotatedBundle'] as Map<String, dynamic>;
      final keys = UserKeyService();
      final access = UserRootKeyAccess(keys);

      var attemptedWrites = 0;
      Future<void> rejectWrite(Map<String, dynamic> _) async {
        attemptedWrites++;
        throw StateError('Existing vault unlock must not write.');
      }

      for (final (bundle, phrase) in [
        (original, legacyPhrase),
        (rotated, rotatedPhrase),
      ]) {
        final passwordRoot = await access.open(
          existing: bundle,
          secret: password,
          createOnly: rejectWrite,
        );
        final recoveryRoot = await access.open(
          existing: bundle,
          secret: phrase,
          useRecovery: true,
          createOnly: rejectWrite,
        );
        expect(passwordRoot == expectedRoot, isTrue);
        expect(recoveryRoot == expectedRoot, isTrue);
      }
      await expectLater(
        access.open(
          existing: rotated,
          secret: legacyPhrase,
          useRecovery: true,
          createOnly: rejectWrite,
        ),
        throwsA(anything),
      );
      expect(attemptedWrites, 0);

      final note = PersonalVaultCryptoHelper().prepareRecordMigration(
        fixture['legacyNote'] as Map<String, dynamic>,
        legacyToV2Fields: {
          'title': 'encryptedTitle',
          'content': 'encryptedContent',
        },
        rootDEKBase64: expectedRoot,
        legacyMasterKeyBase64: () => fixture['legacyKey'] as String,
      );
      expect(note.plaintext['encryptedTitle'] == fixture['noteTitle'], isTrue);
      expect(
          note.plaintext['encryptedContent'] == fixture['noteContent'], isTrue);
      expect(note.updates['cryptoVersion'], 2);

      final flutterPhrase = keys.generateRecoveryPhrase();
      Map<String, dynamic>? flutterBundle;
      final flutterRoot = await access.open(
        existing: null,
        secret: password,
        enrollmentRecovery: flutterPhrase,
        recoveryAcknowledged: true,
        createOnly: (bundle) async {
          expect(flutterBundle, isNull);
          flutterBundle = bundle;
        },
      );
      expect(flutterBundle != null, isTrue);
      expect(flutterRoot != expectedRoot, isTrue);

      await destination.create(exclusive: true);
      await destination.writeAsString(jsonEncode({
        'noteUpdates': note.updates,
        'flutterBundle': flutterBundle,
        'flutterPhrase': flutterPhrase,
        'flutterRoot': flutterRoot,
      }));
    },
    skip: input == null && output == null
        ? 'Run through the isolated emulator fixture runner.'
        : false,
    timeout: const Timeout(Duration(minutes: 2)),
  );
}
