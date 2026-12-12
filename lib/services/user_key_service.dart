import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:cryptaf/services/personal_vault_crypto_helper.dart';
import 'package:cryptaf/services/crypto_service.dart';

class UserKeyBundle {
  final int keyVersion;
  final String passwordSalt;
  final String recoverySalt;
  final Map<String, dynamic> passwordWrappedRootDEK;
  final Map<String, dynamic> recoveryWrappedRootDEK;

  UserKeyBundle({
    this.keyVersion = 2,
    required this.passwordSalt,
    required this.recoverySalt,
    required this.passwordWrappedRootDEK,
    required this.recoveryWrappedRootDEK,
  });

  Map<String, dynamic> toMap() => {
        'keyVersion': keyVersion,
        'passwordSalt': passwordSalt,
        'recoverySalt': recoverySalt,
        'passwordWrappedRootDEK': passwordWrappedRootDEK,
        'recoveryWrappedRootDEK': recoveryWrappedRootDEK,
      };

  factory UserKeyBundle.fromMap(Map<String, dynamic> map) => UserKeyBundle(
        keyVersion: (map['keyVersion'] as int?) ?? 2,
        passwordSalt: map['passwordSalt'] as String,
        recoverySalt: map['recoverySalt'] as String,
        passwordWrappedRootDEK:
            Map<String, dynamic>.from(map['passwordWrappedRootDEK'] as Map),
        recoveryWrappedRootDEK:
            Map<String, dynamic>.from(map['recoveryWrappedRootDEK'] as Map),
      );
}

class LegacyRecordItem {
  final String id;
  final int cryptoVersion;
  final String? legacyCiphertext;
  final Map<String, dynamic>? gcmEnvelope;

  LegacyRecordItem({
    required this.id,
    this.cryptoVersion = 1,
    this.legacyCiphertext,
    this.gcmEnvelope,
  });
}

class LegacyMigrationOutcome {
  final int migratedCount;
  final int skippedCount;
  final List<String> failedIds;
  final List<LegacyRecordItem> records;

  LegacyMigrationOutcome({
    required this.migratedCount,
    required this.skippedCount,
    required this.failedIds,
    required this.records,
  });
}

class UserRootKeySession {
  static final Map<String, String> _unlockedByUid = {};
  static final _generation = ValueNotifier<int>(0);
  static ValueListenable<int> get generation => _generation;

  static void setUnlockedKey(String uid, String rootDEKBase64) {
    _unlockedByUid[uid] = rootDEKBase64;
  }

  static String? getUnlockedKey(String uid) => _unlockedByUid[uid];

  static void clear([String? uid]) {
    if (uid != null) {
      _unlockedByUid.remove(uid);
    } else {
      _unlockedByUid.clear();
    }
    _generation.value++;
  }
}

/// Compatible per-user root DEK enrollment, unwrapping, password-change rewrap,
/// salted PIN verifier, and resumable legacy migration matching Expo's schema.
class UserKeyService {
  final CryptoService _crypto;

  UserKeyService([CryptoService? crypto]) : _crypto = crypto ?? CryptoService();

  /// A new vault recovery phrase encodes 256 bits of secure random entropy.
  String generateRecoveryPhrase() {
    final bytes = base64Decode(_crypto.generateDEK());
    final encoded =
        bytes.map((byte) => byte.toRadixString(16).padLeft(2, '0')).join();
    return RegExp(r'.{8}')
        .allMatches(encoded)
        .map((part) => part.group(0))
        .join(' ');
  }

  Future<String> createSaltedPinVerifier(String pin) async {
    final saltBase64 = _crypto.generateSalt();
    final hashBase64 =
        await _crypto.deriveKeyV2(pin, saltBase64, iterations: 50000);
    return 'pbkdf2_sha256:$saltBase64:$hashBase64';
  }

  Future<bool> verifySaltedPinVerifier(String pin, String storedRecord) async {
    final parts = storedRecord.split(':');
    if (parts.length != 3 || parts[0] != 'pbkdf2_sha256') return false;
    final actualHash =
        await _crypto.deriveKeyV2(pin, parts[1], iterations: 50000);
    final a = utf8.encode(actualHash);
    final b = utf8.encode(parts[2]);
    if (a.length != b.length) return false;
    int diff = 0;
    for (int i = 0; i < a.length; i++) {
      diff |= a[i] ^ b[i];
    }
    return diff == 0;
  }

  Future<({UserKeyBundle bundle, String rootDEKBase64})> createUserKeyBundle(
    String masterPassword,
    String recoveryPhrase,
  ) async {
    final rootDEKBase64 = _crypto.generateDEK();
    final rootDEKBytes = base64.decode(rootDEKBase64);
    final passwordSalt = _crypto.generateSalt();
    final recoverySalt = _crypto.generateSalt();

    final pwKEK = await _crypto.deriveKeyV2(masterPassword, passwordSalt);
    final recKEK = await _crypto.deriveKeyV2(recoveryPhrase, recoverySalt);

    final pwEnv =
        _crypto.encryptFileGCM(rootDEKBytes, pwKEK, saltBase64: passwordSalt);
    final recEnv =
        _crypto.encryptFileGCM(rootDEKBytes, recKEK, saltBase64: recoverySalt);

    final pwMap = {...pwEnv.toMap(), 'v': 2};
    final recMap = {...recEnv.toMap(), 'v': 2};

    return (
      bundle: UserKeyBundle(
        keyVersion: 2,
        passwordSalt: passwordSalt,
        recoverySalt: recoverySalt,
        passwordWrappedRootDEK: pwMap,
        recoveryWrappedRootDEK: recMap,
      ),
      rootDEKBase64: rootDEKBase64,
    );
  }

  Future<String> unwrapRootDEKWithPassword(
    UserKeyBundle bundle,
    String masterPassword,
  ) async {
    final kek = await _crypto.deriveKeyV2(masterPassword, bundle.passwordSalt);
    final env = GCMEnvelope.fromMap(bundle.passwordWrappedRootDEK);
    final dekBytes =
        _crypto.decryptFileGCM(env.ciphertext, kek, ivBase64: env.ivBase64);
    return base64.encode(dekBytes);
  }

  Future<String> unwrapRootDEKWithRecovery(
    UserKeyBundle bundle,
    String recoveryPhrase,
  ) async {
    final kek = await _crypto.deriveKeyV2(recoveryPhrase, bundle.recoverySalt);
    final env = GCMEnvelope.fromMap(bundle.recoveryWrappedRootDEK);
    final dekBytes =
        _crypto.decryptFileGCM(env.ciphertext, kek, ivBase64: env.ivBase64);
    return base64.encode(dekBytes);
  }

  Future<UserKeyBundle> rewrapForPasswordChange(
    UserKeyBundle bundle,
    String oldPassword,
    String newPassword,
  ) async {
    final rootDEK = await unwrapRootDEKWithPassword(bundle, oldPassword);
    final newSalt = _crypto.generateSalt();
    final newKEK = await _crypto.deriveKeyV2(newPassword, newSalt);
    final newEnv = _crypto.encryptFileGCM(base64.decode(rootDEK), newKEK,
        saltBase64: newSalt);
    return UserKeyBundle(
      keyVersion: 2,
      passwordSalt: newSalt,
      recoverySalt: bundle.recoverySalt,
      passwordWrappedRootDEK: {...newEnv.toMap(), 'v': 2},
      recoveryWrappedRootDEK: bundle.recoveryWrappedRootDEK,
    );
  }

  LegacyMigrationOutcome migrateLegacyRecordsBatch(
    List<LegacyRecordItem> records,
    String legacyKeyBase64,
    String rootDEKBase64, {
    int? maxToProcess,
  }) {
    int migrated = 0;
    int skipped = 0;
    final failedIds = <String>[];
    final updated = <LegacyRecordItem>[];
    final limit = maxToProcess ?? records.length;

    final helper = PersonalVaultCryptoHelper(_crypto);
    for (final rec in records) {
      if (rec.cryptoVersion == 1 && migrated >= limit) {
        updated.add(rec);
        continue;
      }
      try {
        final result = helper.prepareRecordMigration(
          {
            'cryptoVersion': rec.cryptoVersion,
            'legacyCiphertext': rec.legacyCiphertext,
            if (rec.gcmEnvelope != null) 'gcmEnvelope': rec.gcmEnvelope,
          },
          legacyToV2Fields: const {'legacyCiphertext': 'gcmEnvelope'},
          rootDEKBase64: rootDEKBase64,
          legacyMasterKeyBase64: () => legacyKeyBase64,
        );
        if (result.updates.isEmpty) {
          skipped++;
          updated.add(rec);
          continue;
        }
        updated.add(LegacyRecordItem(
          id: rec.id,
          cryptoVersion: 2,
          gcmEnvelope: result.updates['gcmEnvelope'] as Map<String, dynamic>,
        ));
        migrated++;
      } catch (_) {
        failedIds.add(rec.id);
        updated.add(rec);
      }
    }

    return LegacyMigrationOutcome(
      migratedCount: migrated,
      skippedCount: skipped,
      failedIds: failedIds,
      records: updated,
    );
  }
}
