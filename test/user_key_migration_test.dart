import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/personal_vault_crypto_helper.dart';
import 'package:cryptaf/services/user_key_service.dart';

void main() {
  group('UserKeyService Per-User Key & Resumable Migration Tests', () {
    final crypto = CryptoService();
    final keyService = UserKeyService(crypto);

    test('Creates per-user key bundle, unwraps, recovers, and rewraps on password change', () async {
      final created = await keyService.createUserKeyBundle(
        'MasterPass!23',
        'alpha bravo charlie delta',
      );
      expect(created.bundle.keyVersion, 2);

      final pwDEK = await keyService.unwrapRootDEKWithPassword(
        created.bundle,
        'MasterPass!23',
      );
      expect(pwDEK, created.rootDEKBase64);

      final recDEK = await keyService.unwrapRootDEKWithRecovery(
        created.bundle,
        'alpha bravo charlie delta',
      );
      expect(recDEK, created.rootDEKBase64);

      final rewrapped = await keyService.rewrapForPasswordChange(
        created.bundle,
        'MasterPass!23',
        'NewMasterPass!99',
      );
      expect(
        await keyService.unwrapRootDEKWithPassword(rewrapped, 'NewMasterPass!99'),
        created.rootDEKBase64,
      );
      await expectLater(
        keyService.unwrapRootDEKWithPassword(rewrapped, 'MasterPass!23'),
        throwsA(anything),
      );
    });

    test('Resumable, idempotent synthetic legacy migration preserves data across interruption', () async {
      final legacyKey = crypto.generateDEK();
      final created = await keyService.createUserKeyBundle('Pass!1', 'rec phrase');

      final records = [
        LegacyRecordItem(id: 'r1', legacyCiphertext: crypto.encryptString('secret-1', legacyKey)),
        LegacyRecordItem(id: 'r2', legacyCiphertext: crypto.encryptString('secret-2', legacyKey)),
        LegacyRecordItem(id: 'r3', legacyCiphertext: crypto.encryptString('secret-3', legacyKey)),
      ];

      final b1 = keyService.migrateLegacyRecordsBatch(records, legacyKey, created.rootDEKBase64, maxToProcess: 2);
      expect(b1.migratedCount, 2);
      expect(b1.skippedCount, 0);

      final b2 = keyService.migrateLegacyRecordsBatch(b1.records, legacyKey, created.rootDEKBase64);
      expect(b2.migratedCount, 1);
      expect(b2.skippedCount, 2);

      final b3 = keyService.migrateLegacyRecordsBatch(b2.records, legacyKey, created.rootDEKBase64);
      expect(b3.migratedCount, 0);
      expect(b3.skippedCount, 3);

      final env = GCMEnvelope.fromMap(b2.records[0].gcmEnvelope!);
      final dec = crypto.decryptFileGCM(env.ciphertext, created.rootDEKBase64, ivBase64: env.ivBase64);
      expect(utf8.decode(dec), 'secret-1');
    });

    test('PersonalVaultCryptoHelper encrypts v2 with rootDEK and preserves legacy read fallback', () async {
      final helper = PersonalVaultCryptoHelper(crypto);
      final created = await keyService.createUserKeyBundle('Pass!2', 'rec phrase');
      final v2Env = helper.encryptFieldV2('V2Secret!', created.rootDEKBase64);
      expect(v2Env['v'], 2);
      expect(helper.decryptField(v2Envelope: v2Env, rootDEKBase64: created.rootDEKBase64), 'V2Secret!');

      final legacyKey = crypto.generateDEK();
      final legacyStr = crypto.encryptString('LegacySecret!', legacyKey);
      expect(helper.decryptField(legacyCiphertext: legacyStr, legacyMasterKeyBase64: legacyKey), 'LegacySecret!');
    });
  });
}
