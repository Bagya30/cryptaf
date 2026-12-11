import 'package:cryptaf/services/personal_vault_crypto_helper.dart';
import 'package:cryptaf/services/user_key_service.dart';
import 'package:flutter_test/flutter_test.dart';

// Synthetic fixtures from Node createCipheriv and pbkdf2Sync. The GCM wire
// format appends the 16-byte tag, and PBKDF2 uses UTF-8 of the stored salt.
const rootKey = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';
const legacyKey = 'ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=';
const legacyPassword = 'gIGCg4SFhoeIiYqLjI2Ojw==:VPHJTxfdQoX/Cj/mRPfI1A==';
const legacyTitle = 'gIGCg4SFhoeIiYqLjI2Ojw==:hN/Uq5Q1ZZ8A35aFYCkxBw==';
const legacyContent =
    'gIGCg4SFhoeIiYqLjI2Ojw==:DwZx5mriIvIYcjMT4H8KAgtrWr7KCkPGUBThpkVOBeg=';
const v2Envelope = <String, dynamic>{
  'v': 2,
  'iv': 'QEFCQ0RFRkdISUpL',
  'ciphertext': 'kdHPUUNYp2WkvGND6QEzq+ZSwIdDoDAhudGi9MpzduG2xHU=',
};

void main() {
  final helper = PersonalVaultCryptoHelper();
  final keyService = UserKeyService();

  test('reads v2 fields produced by an independent implementation', () {
    expect(
      helper.decryptField(v2Envelope: v2Envelope, rootDEKBase64: rootKey),
      'shared fixture 🔒',
    );
  });

  test('rejects malformed v2 envelopes even when legacy data is present', () {
    for (final envelope in [
      <String, dynamic>{},
      {...v2Envelope, 'v': 1},
      {...v2Envelope}..remove('v'),
      {...v2Envelope, 'iv': ''},
      {...v2Envelope, 'ciphertext': ''},
    ]) {
      expect(
        () => helper.decryptField(
          v2Envelope: envelope,
          legacyCiphertext: legacyPassword,
          rootDEKBase64: rootKey,
          legacyMasterKeyBase64: legacyKey,
        ),
        throwsFormatException,
      );
    }
  });

  test('rejects wrong v2 and legacy keys instead of returning fallback data',
      () {
    expect(
      () => helper.decryptField(
        v2Envelope: v2Envelope,
        legacyCiphertext: legacyPassword,
        rootDEKBase64: legacyKey,
        legacyMasterKeyBase64: legacyKey,
      ),
      throwsA(anything),
    );
    expect(
      () => helper.decryptField(
        legacyCiphertext: legacyPassword,
        legacyMasterKeyBase64: rootKey,
      ),
      throwsA(anything),
    );
  });

  test('unwraps an independent v2 key bundle with either credential', () async {
    const bundleMap = <String, dynamic>{
      'keyVersion': 2,
      'passwordSalt': 'UFFSU1RVVldYWVpbXF1eXw==',
      'recoverySalt': 'cHFyc3R1dnd4eXp7fH1+fw==',
      'passwordWrappedRootDEK': {
        'v': 2,
        'iv': 'YGFiY2RlZmdoaWpr',
        'salt': 'UFFSU1RVVldYWVpbXF1eXw==',
        'ciphertext':
            'L4neCRvJGyLwDAuFSxwu+IBBxcNOjlWWoBPqJhRaFhaESgxVkLBF3lbrneDr85hi',
      },
      'recoveryWrappedRootDEK': {
        'v': 2,
        'iv': 'kJGSk5SVlpeYmZqb',
        'salt': 'cHFyc3R1dnd4eXp7fH1+fw==',
        'ciphertext':
            'wV0jeAIB0bUqdrVR5BDQw4bznJJ58PabvJE3AnYGFmoUvbu1dh74s0YVGMeLPJj1',
      },
    };
    final bundle = UserKeyBundle.fromMap(bundleMap);
    expect(
        await keyService.unwrapRootDEKWithPassword(
            bundle, 'fixture password ₹'),
        rootKey);
    expect(
        await keyService.unwrapRootDEKWithRecovery(
            bundle, 'fixture recovery words'),
        rootKey);
    await expectLater(
      keyService.unwrapRootDEKWithPassword(bundle, 'wrong password'),
      throwsA(anything),
    );
    await expectLater(
      keyService.unwrapRootDEKWithRecovery(bundle, 'wrong recovery phrase'),
      throwsA(anything),
    );
  });

  test('reads historical CBC records encrypted with a 128-bit app key', () {
    expect(
      helper.decryptField(
        legacyCiphertext:
            'gIGCg4SFhoeIiYqLjI2Ojw==:W06f51E39np4o0pi0B/WLXVoP6gARhfOxMzZXa8X394=',
        legacyMasterKeyBase64: 'AAECAwQFBgcICQoLDA0ODw==',
      ),
      'old 128-bit data',
    );
  });

  test('batch migration preserves malformed and unknown version rows', () {
    final records = [
      LegacyRecordItem(
          id: 'v2-missing-envelope',
          cryptoVersion: 2,
          legacyCiphertext: legacyPassword),
      LegacyRecordItem(
          id: 'unknown-version',
          cryptoVersion: 99,
          legacyCiphertext: legacyPassword),
    ];
    final result =
        keyService.migrateLegacyRecordsBatch(records, legacyKey, rootKey);
    expect(result.migratedCount, 0);
    expect(result.failedIds, ['v2-missing-envelope', 'unknown-version']);
    expect(result.records, records);
  });

  test('prepares a complete detached note update and is idempotent', () {
    final row = <String, dynamic>{
      'title': legacyTitle,
      'content': legacyContent,
      'sharedMetadata': true,
    };
    const fields = {'title': 'encryptedTitle', 'content': 'encryptedContent'};
    final result = helper.prepareRecordMigration(
      row,
      legacyToV2Fields: fields,
      rootDEKBase64: rootKey,
      legacyMasterKeyBase64: () => legacyKey,
    );
    expect(result.plaintext, {
      'encryptedTitle': 'A legacy title',
      'encryptedContent': 'old secure content',
    });
    expect(
        result.updates.keys,
        unorderedEquals(
            ['cryptoVersion', 'encryptedTitle', 'encryptedContent']));
    expect(result.updates['cryptoVersion'], 2);
    expect(row, {
      'title': legacyTitle,
      'content': legacyContent,
      'sharedMetadata': true,
    });

    final nextRead = helper.prepareRecordMigration(
      {...row, ...result.updates},
      legacyToV2Fields: fields,
      rootDEKBase64: rootKey,
      legacyMasterKeyBase64: () => throw StateError('legacy key accessed'),
    );
    expect(nextRead.plaintext, result.plaintext);
    expect(nextRead.updates, isEmpty);
  });

  test('rejects a missing or corrupt v2 field on display', () {
    for (final encryptedContent in [
      null,
      '',
      <String, dynamic>{},
      v2Envelope
    ]) {
      final row = <String, dynamic>{
        'cryptoVersion': 2,
        'encryptedContent': encryptedContent,
        'content': legacyContent,
      };
      var legacyReads = 0;
      expect(
        () => helper.decryptRecordField(
          row,
          legacyField: 'content',
          v2Field: 'encryptedContent',
          rootDEKBase64: legacyKey,
          legacyMasterKeyBase64: () {
            legacyReads++;
            return legacyKey;
          },
        ),
        throwsA(anything),
      );
      expect(legacyReads, 0);
    }
  });

  test('a bad field prevents any legacy row update', () {
    final row = <String, dynamic>{
      'title': legacyTitle,
      'content': 'corrupted',
    };
    expect(
      () => helper.prepareRecordMigration(
        row,
        legacyToV2Fields: const {
          'title': 'encryptedTitle',
          'content': 'encryptedContent'
        },
        rootDEKBase64: rootKey,
        legacyMasterKeyBase64: () => legacyKey,
      ),
      throwsFormatException,
    );
    expect(row, {'title': legacyTitle, 'content': 'corrupted'});
  });

  test('a candidate with mismatched plaintext cannot replace legacy data', () {
    final row = <String, dynamic>{'encryptedPassword': legacyPassword};
    expect(
      () => _WrongPlaintextHelper().prepareRecordMigration(
        row,
        legacyToV2Fields: const {'encryptedPassword': 'encryptedPassword'},
        rootDEKBase64: rootKey,
        legacyMasterKeyBase64: () => legacyKey,
      ),
      throwsStateError,
    );
    expect(row, {'encryptedPassword': legacyPassword});
  });

  test('validates legacy plaintext before preparing an update', () {
    final row = <String, dynamic>{'contentEncrypted': legacyContent};
    expect(
      () => helper.prepareRecordMigration(
        row,
        legacyToV2Fields: const {'contentEncrypted': 'encryptedContent'},
        rootDEKBase64: rootKey,
        legacyMasterKeyBase64: () => legacyKey,
        validatePlaintext: (_) =>
            throw const FormatException('Invalid will JSON'),
      ),
      throwsFormatException,
    );
    expect(row, {'contentEncrypted': legacyContent});
  });
}

class _WrongPlaintextHelper extends PersonalVaultCryptoHelper {
  @override
  Map<String, dynamic> encryptFieldV2(String plaintext, String rootDEKBase64) {
    return super.encryptFieldV2('different plaintext', rootDEKBase64);
  }
}
