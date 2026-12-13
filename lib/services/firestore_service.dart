import 'provider_staging.dart';
import 'vault_broker_client.dart';
import 'package:cryptaf/services/personal_record_schema.dart';
import 'package:flutter/foundation.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cryptaf/services/vault_pin_store.dart';

class FirestoreService {
  final FirebaseFirestore _db;
  final FirebaseAuth _auth;
  final DateTime Function() _nowProvider;

  static const Duration lifecycleCheckInDebounce = Duration(minutes: 5);
  static final Map<String, DateTime> _lastLifecycleCheckInByUid = {};

  FirestoreService({
    FirebaseFirestore? db,
    FirebaseAuth? auth,
    DateTime Function()? nowProvider,
  })  : _db = db ?? FirebaseFirestore.instance,
        _auth = auth ?? FirebaseAuth.instance,
        _nowProvider = nowProvider ?? DateTime.now;

  static void clearCheckInDebounceCache() {
    _lastLifecycleCheckInByUid.clear();
  }

  /// Derives the authoritative effective deadline from `emergencyResetAt` and
  /// `emergencyDurationHours`. Falls back to legacy `emergencyDeadline` only
  /// when `emergencyResetAt` is absent. Missing or malformed values return null.
  static DateTime? computeEffectiveDeadline(Map<String, dynamic>? data) {
    if (data == null || data['emergencyEnabled'] != true) return null;
    final resetRaw = data['emergencyResetAt'];
    final legacyDeadline = data['emergencyDeadline'];
    final durationRaw = data['emergencyDurationHours'];

    // Fail closed if conflicting legacy and new deadline fields coexist
    if (resetRaw != null && legacyDeadline != null) {
      return null;
    }

    if (resetRaw is Timestamp) {
      if (durationRaw is! int || durationRaw <= 0 || durationRaw > 87600) {
        return null;
      }
      return resetRaw.toDate().toUtc().add(Duration(hours: durationRaw));
    }

    if (resetRaw == null) {
      final legacyDeadline = data['emergencyDeadline'];
      if (legacyDeadline is Timestamp) {
        return legacyDeadline.toDate().toUtc();
      }
    }

    return null;
  }

  String? get currentUserId => _auth.currentUser?.uid;

  // --- Files Collection ---
  Future<void> uploadFileRecord(
      String fileName, String fileType, bool isEncrypted,
      {String? downloadUrl,
      int? sizeBytes,
      String category = 'Documents',
      String? salt,
      String? iv,
      bool isInheritable = false,
      Map<String, dynamic>? nomineeWrappedDEK,
      Map<String, dynamic>? ownerWrappedDEK}) async {
    if (currentUserId == null) return;
    await _db.collection('users').doc(currentUserId).collection('files').add({
      if (isEncrypted) ...{
        'name': fileName,
        'type': fileType,
        'encrypted': true,
      } else ...{
        'schemaVersion': 2,
        'fileName': fileName,
        'fileType': fileType,
        'isEncrypted': false,
        'deleted': false,
      },
      'category': category,
      'isInheritable': isInheritable,
      if (downloadUrl != null) 'downloadUrl': downloadUrl,
      if (sizeBytes != null) 'sizeBytes': sizeBytes,
      if (salt != null) 'salt': salt,
      if (iv != null) 'iv': iv,
      if (nomineeWrappedDEK != null) 'nomineeWrappedDEK': nomineeWrappedDEK,
      if (ownerWrappedDEK != null) 'ownerWrappedDEK': ownerWrappedDEK,
      'uploadedAt': FieldValue.serverTimestamp(),
    });
    await logActivity(
        type: 'file_upload', details: 'Uploaded $fileName ($category)');
    await updateSetupStep('uploadFirstFile');
  }

  Future<void> uploadRootEncryptedFileRecord(
      String uid, Map<String, dynamic> record) async {
    if (uid != currentUserId) throw StateError('Vault session changed.');
    await _db.collection('users').doc(uid).collection('files').add({
      ...record,
      'uploadedAt': FieldValue.serverTimestamp(),
    });
    if (uid == currentUserId) {
      await logActivity(
        type: 'file_upload',
        details: "Uploaded ${record['fileName']} (${record['category']})",
      );
      await updateSetupStep('uploadFirstFile');
    }
  }

  Future<void> _deleteFromCloudinary(String downloadUrl) async {
    // Client-side deletion from Cloudinary is disabled.
    // We removed CLOUDINARY_API_SECRET from the client for security.
    // To re-enable this, implement a Firebase Cloud Function that uses the
    // Admin SDK/Cloudinary Node SDK with the secret stored securely.
    debugPrint(
        'Client-side Cloudinary deletion is disabled (requires backend)');
  }

  Future<void> deleteFileRecord(String docId, String fileName) async {
    final changed = await _brokerTransition(docId, 'trash') || await _setFileTrashed(docId, trashed: true);
    if (changed) {
      await logActivity(
          type: 'file_delete', details: 'Moved file to trash: $fileName');
    }
  }

  Future<void> permanentDeleteFile(String docId, String fileName) async {
    if (await _brokerTransition(docId, 'delete') || await _removeTrashRecord(docId)) {
      await logActivity(
          type: 'file_permanent_delete',
          details: 'Permanently deleted file: $fileName');
    }
  }

  Future<bool> _removeTrashRecord(String docId, {DateTime? expiredBefore}) {
    final uid = currentUserId;
    if (uid == null) throw StateError('Vault session changed.');
    final user = _db.collection('users').doc(uid);
    final active = user.collection('files').doc(docId);
    final trash = user.collection('trash').doc(docId);
    return _db.runTransaction((transaction) async {
      final trashed = (await transaction.get(trash)).data();
      final inline = (await transaction.get(active)).data();
      if (trashed != null && inline != null) {
        if (expiredBefore != null) return false;
        throw StateError('This file exists in both Vault and Trash.');
      }
      if (trashed != null) {
        if (expiredBefore != null) {
          final deletedAt = trashed['deletedAt'];
          if (deletedAt is! Timestamp || deletedAt.toDate().isAfter(expiredBefore)) {
            return false;
          }
        }
        transaction.delete(trash);
        return true;
      }
      if (inline?['deleted'] != true) {
        if (expiredBefore != null) return false;
        throw StateError('File is no longer in Trash.');
      }
      if (expiredBefore != null) {
        final deletedAt = inline?['deletedAt'];
        if (deletedAt is! Timestamp || deletedAt.toDate().isAfter(expiredBefore)) {
          return false;
        }
      }
      transaction.delete(active);
      return true;
    });
  }

  Future<void> updateFileCategory(
      String docId, String fileName, String newCategory) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('files')
        .doc(docId)
        .update({
      'category': newCategory,
    });
    await logActivity(
        type: 'file_move', details: 'Moved $fileName to $newCategory');
  }

  Future<void> toggleFileFavorite(String docId, bool currentStatus) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('files')
        .doc(docId)
        .update({
      'favorite': !currentStatus,
    });
    await logActivity(
      type: 'file_favorite_toggle',
      details: '${!currentStatus ? 'Favorited' : 'Unfavorited'} file',
    );
  }

  Stream<QuerySnapshot> getFiles({String? category}) {
    if (currentUserId == null) return const Stream.empty();
    Query query =
        _db.collection('users').doc(currentUserId).collection('files');
    if (category != null) {
      query = query.where('category', isEqualTo: category);
      return query.snapshots(); // orderBy with where requires a composite index
    }
    return query.orderBy('uploadedAt', descending: true).snapshots();
  }

  // --- Nominees Collection ---
  Future<void> addNominee(Map<String, dynamic> data) async {
    final uid = currentUserId;
    if (uid == null) throw StateError('Sign in before adding a nominee.');
    final email = (data['email'] as String).trim().toLowerCase();
    final ref = _db.doc('users/$uid/nominees/$email');
    await _db.runTransaction((transaction) async {
      if ((await transaction.get(ref)).exists) {
        throw StateError('This nominee already exists.');
      }
      if (currentUserId != uid) throw StateError('The account changed.');
      transaction.set(ref, {
        ...data,
        'email': email,
        'uid': null,
        'addedAt': FieldValue.serverTimestamp(),
        'updatedAt': FieldValue.serverTimestamp(),
        'verified': false,
        'emailVerified': false,
      });
    });
    await logActivity(type: 'nominee_added', details: 'Added a nominee');
    await updateSetupStep('addNominee');
  }

  Future<void> resetNomineeBinding(String email) async {
    if (currentUserId == null) return;
    final normalizedEmail = email.toLowerCase().trim();

    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('nominees')
        .doc(normalizedEmail)
        .update({
      'uid': null,
      'updatedAt': FieldValue.serverTimestamp(),
    });

    await logActivity(
        type: 'nominee_binding_reset',
        details: 'Reset access binding for nominee');
  }

  Future<void> updateNominee(String docId, Map<String, dynamic> data) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('nominees')
        .doc(docId)
        .update({
      ...data,
      'updatedAt': FieldValue.serverTimestamp(),
    });
    await logActivity(
        type: 'nominee_updated', details: 'Updated nominee: ${data['name']}');
  }

  Future<void> removeNominee(String docId, String name) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('nominees')
        .doc(docId)
        .delete();
    await logActivity(
        type: 'nominee_removed', details: 'Removed nominee: $name');
  }

  Stream<QuerySnapshot> getNominees({String? userId}) {
    final uid = userId ?? currentUserId;
    if (uid == null) return const Stream.empty();
    return _db
        .collection('users')
        .doc(uid)
        .collection('nominees')
        .orderBy('addedAt', descending: true)
        .snapshots();
  }

  // --- Emergency Settings (Dead Man's Switch - Atomic Option B2) ---
  Future<int> _resolveDurationHours(
      Transaction tx, String uid, Map<String, dynamic>? infoData) async {
    final existing = infoData?['emergencyDurationHours'];
    if (existing is int && existing > 0 && existing <= 87600) {
      return existing;
    }
    final rootSnap = await tx.get(_db.collection('users').doc(uid));
    final legacy = rootSnap.data()?['emergencyDurationHours'];
    if (legacy is int && legacy > 0 && legacy <= 87600) {
      return legacy;
    }
    return 168;
  }

  Map<String, dynamic> _emergencyAction(String action) => {
        'emergencySchemaVersion': 2,
        'emergencyAction': action,
        'emergencyActionAt': FieldValue.serverTimestamp(),
      };

  Future<void> updateEmergencySettings(bool isEnabled) async {
    final uid = currentUserId;
    if (uid == null) throw StateError('Sign in to change emergency settings.');
    final ref = _db.doc('users/$uid/publicMeta/info');

    await _db.runTransaction((tx) async {
      final current = (await tx.get(ref)).data();
      if (isEnabled && current?['emergencyEnabled'] == true) return;
      final duration = isEnabled ? await _resolveDurationHours(tx, uid, current) : null;
      if (currentUserId != uid) throw StateError('The account changed.');
      tx.set(ref, {
        ..._emergencyAction(isEnabled ? 'arm' : 'disarm'),
        'emergencyEnabled': isEnabled,
        'emergencyStatus': isEnabled ? 'active' : 'disabled',
        if (duration != null) 'emergencyDurationHours': duration,
        'emergencyResetAt': isEnabled ? FieldValue.serverTimestamp() : FieldValue.delete(),
        'emergencyDeadline': FieldValue.delete(),
      }, SetOptions(merge: true));
    });
  }

  Future<void> setEmergencyDuration(int newHours) async {
    if (newHours <= 0 || newHours > 87600) {
      throw ArgumentError('Emergency duration must be between 1 and 87600 hours.');
    }
    final uid = currentUserId;
    if (uid == null) throw StateError('Sign in to change emergency settings.');
    final ref = _db.doc('users/$uid/publicMeta/info');

    await _db.runTransaction((tx) async {
      final current = (await tx.get(ref)).data();
      if (currentUserId != uid) throw StateError('The account changed.');
      final settings = {
        ..._emergencyAction('duration'),
        'emergencyDurationHours': newHours,
      };
      if (current == null) {
        tx.set(ref, {...settings, 'emergencyEnabled': false, 'emergencyStatus': 'disabled'});
      } else {
        tx.update(ref, settings);
      }
    });
    await logActivity(type: 'emergency_duration_changed',
        details: 'Emergency hold period updated to $newHours hours');
  }

  Future<void> resetEmergencyTimer() async {
    final uid = currentUserId;
    if (uid == null) throw StateError('Sign in to check in.');
    final ref = _db.doc('users/$uid/publicMeta/info');

    await _db.runTransaction((tx) async {
      final current = (await tx.get(ref)).data();
      if (current?['emergencyEnabled'] != true) {
        throw StateError('Arm the emergency switch before checking in.');
      }
      final duration = await _resolveDurationHours(tx, uid, current);
      if (currentUserId != uid) throw StateError('The account changed.');
      tx.set(ref, {
        ..._emergencyAction('checkIn'),
        'emergencyEnabled': true,
        'emergencyStatus': 'active',
        'emergencyDurationHours': duration,
        'emergencyResetAt': FieldValue.serverTimestamp(),
        'emergencyDeadline': FieldValue.delete(),
      }, SetOptions(merge: true));
    });
    await logActivity(type: 'emergency_reset', details: 'Owner checked in');
  }

  Stream<DocumentSnapshot> getEmergencySettings() {
    if (currentUserId == null) return const Stream.empty();
    return _db
        .collection('users')
        .doc(currentUserId)
        .collection('publicMeta')
        .doc('info')
        .snapshots();
  }

  /// Throttled private presence, independent of the emergency switch.
  Future<bool> updateLastActive({bool rethrowError = false}) async {
    final uid = currentUserId;
    if (uid == null) return false;

    final now = _nowProvider();
    final previous = _lastLifecycleCheckInByUid[uid];
    if (previous != null && now.difference(previous) < lifecycleCheckInDebounce) {
      return false;
    }
    try {
      await _db.doc('users/$uid').update({'lastActive': FieldValue.serverTimestamp()});
      _lastLifecycleCheckInByUid[uid] = _nowProvider();
      return true;
    } catch (error) {
      if (rethrowError) rethrow;
      debugPrint('Could not update private presence.');
      return false;
    }
  }

  // --- Security Settings ---
  Future<void> updateSecuritySettings(bool twoFactor, bool biometrics,
      {String? totpSecret}) async {
    if (currentUserId == null) return;
    await _db.collection('users').doc(currentUserId).set({
      'twoFactorEnabled': twoFactor,
      'biometricsEnabled': biometrics,
      if (totpSecret != null) 'totpSecret': totpSecret,
    }, SetOptions(merge: true));
    if (twoFactor) {
      await updateSetupStep('enable2FA');
    }
  }

  Stream<DocumentSnapshot> getSecuritySettings() {
    if (currentUserId == null) return const Stream.empty();
    return _db.collection('users').doc(currentUserId).snapshots();
  }

  // --- Password Manager ---
  Future<void> addPasswordEntry(
      String website, String username, String encryptedPassword) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('passwords')
        .add({
      'website': website,
      'username': username,
      'encryptedPassword': encryptedPassword,
      'createdAt': FieldValue.serverTimestamp(),
    });
    await logActivity(
        type: 'password_added', details: 'Added password for $website');
  }

  Future<void> deletePasswordEntry(String docId, String website) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('passwords')
        .doc(docId)
        .delete();
    await logActivity(
        type: 'password_deleted', details: 'Deleted password for $website');
  }

  Stream<QuerySnapshot> getPasswordEntries() {
    if (currentUserId == null) return const Stream.empty();
    return _db
        .collection('users')
        .doc(currentUserId)
        .collection('passwords')
        .orderBy('createdAt', descending: true)
        .snapshots();
  }

  // --- Secure Notes ---
  Future<void> addNoteEntry(
      String encryptedTitle, String encryptedContent) async {
    if (currentUserId == null) return;
    await _db.collection('users').doc(currentUserId).collection('notes').add({
      'title': encryptedTitle,
      'content': encryptedContent,
      'createdAt': FieldValue.serverTimestamp(),
    });
    await logActivity(
        type: 'note_added', details: 'Added secure encrypted note');
    await updateSetupStep('writeSecureNote');
  }

  Future<void> deleteNoteEntry(String docId) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('notes')
        .doc(docId)
        .delete();
    await logActivity(
        type: 'note_deleted', details: 'Deleted secure encrypted note');
  }

  Stream<QuerySnapshot> getNoteEntries() {
    if (currentUserId == null) return const Stream.empty();
    return _db
        .collection('users')
        .doc(currentUserId)
        .collection('notes')
        .orderBy('createdAt', descending: true)
        .snapshots();
  }

  // --- Activity Logs ---
  Future<void> logActivity(
      {required String type,
      required String details,
      String? ipAddress,
      String? deviceInfo}) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('activity_logs')
        .add({
      'schemaVersion': 2,
      'type': type,
      'details': details,
      if (ipAddress != null) 'ipAddress': ipAddress,
      if (deviceInfo != null) 'deviceInfo': deviceInfo,
      'timestamp': FieldValue.serverTimestamp(),
      'platform': 'Web', // Defaulting to Web for now as per current environment
    });
  }

  Stream<List<QueryDocumentSnapshot<Map<String, dynamic>>>> getActivityLogs({
    int limit = 50,
  }) {
    if (currentUserId == null) return const Stream.empty();
    return _db
        .collection('users')
        .doc(currentUserId)
        .collection('activity_logs')
        .snapshots()
        .map((snapshot) {
      final docs = [...snapshot.docs]..sort((a, b) {
        final first = activityTime(a.data());
        final second = activityTime(b.data());
        if (first == null) return second == null ? a.id.compareTo(b.id) : 1;
        if (second == null) return -1;
        final comparison = second.compareTo(first);
        return comparison == 0 ? a.id.compareTo(b.id) : comparison;
      });
      return docs.take(limit).toList();
    });
  }

  Future<void> updateSetupStep(String stepKey) async {
    if (currentUserId == null) return;
    try {
      await _db.collection('users').doc(currentUserId).set({
        'setupProgress': {
          stepKey: true,
        },
      }, SetOptions(merge: true));
    } catch (e) {
      debugPrint('Error updating setup progress step: $e');
    }
  }

  Future<Map<String, bool>> getOrVerifySetupProgress() async {
    final Map<String, bool> currentProgress = {
      'uploadFirstFile': false,
      'addNominee': false,
      'enable2FA': false,
      'setVaultPin': false,
      'writeSecureNote': false,
    };

    if (currentUserId == null) return currentProgress;

    try {
      final userDoc = await _db.collection('users').doc(currentUserId).get();
      final userData = userDoc.data() ?? {};

      final dbProgress =
          userData['setupProgress'] as Map<String, dynamic>? ?? {};

      // 1. Files (exclude deleted files)
      bool hasFiles = dbProgress['uploadFirstFile'] == true;
      if (!hasFiles) {
        try {
          final filesSnap = await _db
              .collection('users')
              .doc(currentUserId)
              .collection('files')
              .get();
          hasFiles = filesSnap.docs.any((d) => d.data()['deleted'] != true);
        } catch (e) {
          debugPrint('Error fetching files for setup progress: $e');
        }
      }

      // 2. Nominees
      bool hasNominees = dbProgress['addNominee'] == true;
      if (!hasNominees) {
        try {
          final nomineesSnap = await _db
              .collection('users')
              .doc(currentUserId)
              .collection('nominees')
              .limit(1)
              .get();
          hasNominees = nomineesSnap.docs.isNotEmpty;
        } catch (e) {
          debugPrint('Error fetching nominees for setup progress: $e');
        }
      }

      // 3. 2FA
      bool has2FA = dbProgress['enable2FA'] == true ||
          (userData['twoFactorEnabled'] == true);

      // 4. PIN
      bool hasPin = dbProgress['setVaultPin'] == true ||
          VaultPinStore.readVerifier(userData) != null ||
          (userData['vaultPin'] != null &&
              userData['vaultPin'].toString().isNotEmpty);

      // 5. Notes
      bool hasNotes = dbProgress['writeSecureNote'] == true;
      if (!hasNotes) {
        try {
          final notesSnap = await _db
              .collection('users')
              .doc(currentUserId)
              .collection('notes')
              .limit(1)
              .get();
          hasNotes = notesSnap.docs.isNotEmpty;
        } catch (e) {
          debugPrint('Error fetching notes for setup progress: $e');
        }
      }

      currentProgress['uploadFirstFile'] = hasFiles;
      currentProgress['addNominee'] = hasNominees;
      currentProgress['enable2FA'] = has2FA;
      currentProgress['setVaultPin'] = hasPin;
      currentProgress['writeSecureNote'] = hasNotes;

      // Update Firestore if any changed
      final Map<String, bool> updateMap = {};
      currentProgress.forEach((key, val) {
        if (dbProgress[key] != val) {
          updateMap[key] = val;
        }
      });

      if (updateMap.isNotEmpty) {
        await _db.collection('users').doc(currentUserId).set({
          'setupProgress': currentProgress,
        }, SetOptions(merge: true));
      }
    } catch (e) {
      debugPrint('Error getting/verifying setup progress: $e');
    }

    return currentProgress;
  }

  // --- Trash Bin Support ---
  Stream<List<QueryDocumentSnapshot<Map<String, dynamic>>>> getTrashedFiles() {
    final uid = currentUserId;
    if (uid == null) return const Stream.empty();
    final user = _db.collection('users').doc(uid);
    return Stream.multi((controller) {
      List<QueryDocumentSnapshot<Map<String, dynamic>>>? inline;
      List<QueryDocumentSnapshot<Map<String, dynamic>>>? trash;

      void emit() {
        if (inline == null || trash == null) return;
        controller.add({
          for (final doc in inline!) doc.id: doc,
          for (final doc in trash!) doc.id: doc,
        }.values.toList());
      }

      final inlineSubscription = user
          .collection('files')
          .where('deleted', isEqualTo: true)
          .snapshots()
          .listen((snapshot) {
        inline = snapshot.docs;
        emit();
      }, onError: controller.addError);
      final trashSubscription = user.collection('trash').snapshots().listen(
        (snapshot) {
          trash = snapshot.docs;
          emit();
        },
        onError: controller.addError,
      );
      controller.onCancel = () async {
        await inlineSubscription.cancel();
        await trashSubscription.cancel();
      };
    });
  }

  Future<void> moveToTrash(String docId, String fileName) async {
    await deleteFileRecord(docId, fileName);
  }

  Future<void> restoreFile(String docId, String fileName) async {
    final changed = await _brokerTransition(docId, 'restore') || await _setFileTrashed(docId, trashed: false);
    if (changed) {
      await logActivity(
          type: 'file_restore', details: 'Restored $fileName from Trash');
    }
  }

  Future<bool> _brokerTransition(String docId, String action) async {
    if (!isProviderStaging) return false;
    final uid = currentUserId;
    if (uid == null) throw StateError('Vault session changed.');
    final user = _db.collection('users').doc(uid);
    final snapshots = await Future.wait([
      user.collection('files').doc(docId).get(const GetOptions(source: Source.server)),
      user.collection('trash').doc(docId).get(const GetOptions(source: Source.server)),
    ]);
    if (!snapshots.any((snapshot) => snapshot.data()?['brokerAssetId'] is String)) return false;
    await VaultBrokerClient().call(uid, {'action': action, 'id': docId});
    return true;
  }

  Future<bool> _setFileTrashed(String docId, {required bool trashed}) {
    final uid = currentUserId;
    if (uid == null) throw StateError('Vault session changed.');
    final user = _db.collection('users').doc(uid);
    final active = user.collection('files').doc(docId);
    final trash = user.collection('trash').doc(docId);
    return _db.runTransaction((transaction) async {
      final current = (await transaction.get(active)).data();
      final moved = (await transaction.get(trash)).data();
      if (current != null && moved != null) {
        throw StateError('This file exists in both Vault and Trash.');
      }
      if (trashed) {
        if (moved != null || current?['deleted'] == true) return false;
        if (current == null) throw StateError('File is no longer available.');
        transaction.set(trash, {
          ...current,
          'deleted': true,
          'deletedAt': FieldValue.serverTimestamp(),
        });
        transaction.delete(active);
        return true;
      }
      if (moved != null) {
        transaction.set(active, {
          ...(Map<String, dynamic>.of(moved)..remove('deletedAt')),
          'deleted': false,
        });
        transaction.delete(trash);
        return true;
      }
      if (current == null) throw StateError('File is no longer available.');
      if (current['deleted'] != true) return false;
      transaction.update(active, {
        'deleted': false,
        'deletedAt': FieldValue.delete(),
      });
      return true;
    });
  }

  Future<void> cleanExpiredTrash() async {
    final uid = currentUserId;
    if (uid == null) return;
    final user = _db.collection('users').doc(uid);
    final cutoff = Timestamp.fromDate(_nowProvider().subtract(const Duration(days: 30)));
    final results = await Future.wait([
      user.collection('trash').where('deletedAt', isLessThanOrEqualTo: cutoff).get(),
      user.collection('files')
          .where('deleted', isEqualTo: true)
          .get(),
    ]);
    for (final snapshot in results) {
      for (final doc in snapshot.docs) {
        if (currentUserId != uid) return;
        if (doc.data()['brokerAssetId'] is String) continue;
        final deletedAt = doc.data()['deletedAt'];
        if (deletedAt is Timestamp && !deletedAt.toDate().isAfter(cutoff.toDate())) {
          await _removeTrashRecord(doc.id, expiredBefore: cutoff.toDate());
        }
      }
    }
  }

  Future<void> deleteAllUserData() async {
    if (currentUserId == null) return;
    final uid = currentUserId!;

    // Delete files collection
    final files =
        await _db.collection('users').doc(uid).collection('files').get();
    for (var doc in files.docs) {
      final data = doc.data();
      final downloadUrl = data['downloadUrl'] as String?;
      if (downloadUrl != null && downloadUrl.isNotEmpty) {
        try {
          await _deleteFromCloudinary(downloadUrl);
        } catch (e) {
          debugPrint('Cloudinary deletion failed: $e');
        }
      }
      await doc.reference.delete();
    }

    // Delete nominees collection
    final nominees =
        await _db.collection('users').doc(uid).collection('nominees').get();
    for (var doc in nominees.docs) {
      await doc.reference.delete();
    }

    // Delete activity logs collection
    final logs = await _db
        .collection('users')
        .doc(uid)
        .collection('activity_logs')
        .get();
    for (var doc in logs.docs) {
      await doc.reference.delete();
    }

    // Delete passwords collection
    final passwords =
        await _db.collection('users').doc(uid).collection('passwords').get();
    for (var doc in passwords.docs) {
      await doc.reference.delete();
    }

    // Delete notes collection
    final notes =
        await _db.collection('users').doc(uid).collection('notes').get();
    for (var doc in notes.docs) {
      await doc.reference.delete();
    }

    // Delete user doc
    await _db.collection('users').doc(uid).delete();
  }

  // --- Expiry Documents Collection ---
  Future<void> addExpiryDocument(Map<String, dynamic> data) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('expiry_docs')
        .add({
      ...data,
      'schemaVersion': 2,
      'createdAt': FieldValue.serverTimestamp(),
    });
    await logActivity(
        type: 'expiry_add', details: 'Added tracking for ${data['title']}');
  }

  Stream<QuerySnapshot> getExpiryDocuments() {
    if (currentUserId == null) return const Stream.empty();
    return _db
        .collection('users')
        .doc(currentUserId)
        .collection('expiry_docs')
        .snapshots();
  }

  Future<void> deleteExpiryDocument(String docId, String title) async {
    if (currentUserId == null) return;
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('expiry_docs')
        .doc(docId)
        .delete();
    await logActivity(
        type: 'expiry_delete', details: 'Deleted tracker for $title');
  }
}
