import 'dart:math';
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
      'name': fileName,
      'type': fileType,
      'encrypted': isEncrypted,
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

  Future<void> _deleteFromCloudinary(String downloadUrl) async {
    // Client-side deletion from Cloudinary is disabled.
    // We removed CLOUDINARY_API_SECRET from the client for security.
    // To re-enable this, implement a Firebase Cloud Function that uses the
    // Admin SDK/Cloudinary Node SDK with the secret stored securely.
    debugPrint(
        'Client-side Cloudinary deletion is disabled (requires backend)');
  }

  Future<void> deleteFileRecord(String docId, String fileName) async {
    if (currentUserId == null) return;
    try {
      final doc = await _db
          .collection('users')
          .doc(currentUserId)
          .collection('files')
          .doc(docId)
          .get();
      if (doc.exists) {
        final data = doc.data()!;
        data['deletedAt'] = FieldValue.serverTimestamp();
        await _db
            .collection('users')
            .doc(currentUserId)
            .collection('trash')
            .doc(docId)
            .set(data);
        await _db
            .collection('users')
            .doc(currentUserId)
            .collection('files')
            .doc(docId)
            .delete();
      }
    } catch (e) {
      debugPrint('Error moving to trash: $e');
    }
    await logActivity(
        type: 'file_delete', details: 'Moved file to trash: $fileName');
  }

  Future<void> permanentDeleteFile(String docId, String fileName) async {
    if (currentUserId == null) return;
    try {
      final doc = await _db
          .collection('users')
          .doc(currentUserId)
          .collection('trash')
          .doc(docId)
          .get();
      if (doc.exists) {
        final data = doc.data();
        final downloadUrl = data?['downloadUrl'] as String?;
        if (downloadUrl != null && downloadUrl.isNotEmpty) {
          await _deleteFromCloudinary(downloadUrl);
        }
      }
    } catch (e) {
      debugPrint('Cloudinary pre-deletion error: $e');
    }
    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('trash')
        .doc(docId)
        .delete();
    await logActivity(
        type: 'file_permanent_delete',
        details: 'Permanently deleted file: $fileName');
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
    if (currentUserId == null) return;
    final email = data['email'] as String;
    final docId = email.toLowerCase().trim();

    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('nominees')
        .doc(docId)
        .set({
      ...data,
      'uid': null, // Will be bound by the nominee upon first authentication
      'addedAt': FieldValue.serverTimestamp(),
      'updatedAt': FieldValue.serverTimestamp(),
      'verified': true, // Vault owner verified intent
    });
    await logActivity(
        type: 'nominee_added', details: 'Added ${data['name']} as nominee');
    await updateSetupStep('addNominee');
  }

  Future<void> migrateLegacyNominees() async {
    if (currentUserId == null) return;
    try {
      final querySnapshot = await _db
          .collection('users')
          .doc(currentUserId)
          .collection('nominees')
          .get();

      final batch = _db.batch();
      bool hasMigrations = false;

      for (var doc in querySnapshot.docs) {
        final data = doc.data();
        if (data['migratedToCanonical'] == true) continue;

        final email = data['email'] as String?;
        if (email == null || email.isEmpty) continue;

        final normalizedEmail = email.toLowerCase().trim();

        // If the document ID is not already the canonical ID
        if (doc.id != normalizedEmail) {
          final canonicalRef = _db
              .collection('users')
              .doc(currentUserId)
              .collection('nominees')
              .doc(normalizedEmail);

          final canonicalDoc = await canonicalRef.get();

          // Do not overwrite an existing canonical record
          if (!canonicalDoc.exists) {
            batch.set(canonicalRef, {
              'email': email,
              'name': data['name'] ?? '',
              'relationship': data['relationship'] ?? '',
              'uid': data['uid'], // preserve existing binding securely
              'addedAt': data['addedAt'] ?? FieldValue.serverTimestamp(),
              'updatedAt': FieldValue.serverTimestamp(),
              'verified': data['verified'] ?? true,
            });
          }

          // Delete the legacy record now that canonical exists
          batch.delete(doc.reference);

          hasMigrations = true;
        }
      }

      if (hasMigrations) {
        await batch.commit();
        await logActivity(
            type: 'nominee_migrated',
            details: 'Migrated legacy nominees to deterministic bindings.');
      }
    } catch (e) {
      // Catch individual errors but don't crash startup if called aggressively
      debugPrint('Legacy nominee migration error: $e');
    }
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

  Future<void> updateEmergencySettings(bool isEnabled) async {
    final uid = currentUserId;
    if (uid == null) return;

    final infoRef =
        _db.collection('users').doc(uid).collection('publicMeta').doc('info');

    await _db.runTransaction((tx) async {
      final infoSnap = await tx.get(infoRef);
      final infoData = infoSnap.data();

      if (isEnabled) {
        final durationHours = await _resolveDurationHours(tx, uid, infoData);
        tx.set(
          infoRef,
          {
            'emergencyEnabled': true,
            'emergencyStatus': 'active',
            'emergencyDurationHours': durationHours,
            'emergencyResetAt': FieldValue.serverTimestamp(),
            'emergencyDeadline': FieldValue.delete(),
          },
          SetOptions(merge: true),
        );
      } else {
        tx.set(
          infoRef,
          {
            'emergencyEnabled': false,
            'emergencyStatus': 'disabled',
            'emergencyResetAt': FieldValue.delete(),
            'emergencyDeadline': FieldValue.delete(),
          },
          SetOptions(merge: true),
        );
      }
    });

    if (isEnabled) {
      _lastLifecycleCheckInByUid[uid] = _nowProvider();
    } else {
      _lastLifecycleCheckInByUid.remove(uid);
    }
  }

  Future<void> setEmergencyDuration(int newHours) async {
    if (newHours <= 0 || newHours > 87600) {
      throw ArgumentError('Emergency duration must be between 1 and 87600 hours.');
    }
    final uid = currentUserId;
    if (uid == null) return;

    final infoRef =
        _db.collection('users').doc(uid).collection('publicMeta').doc('info');

    bool wasEnabled = false;
    await _db.runTransaction((tx) async {
      final snap = await tx.get(infoRef);
      final data = snap.data();
      wasEnabled = data?['emergencyEnabled'] == true;

      if (wasEnabled) {
        tx.set(
          infoRef,
          {
            'emergencyEnabled': true,
            'emergencyStatus': 'active',
            'emergencyDurationHours': newHours,
            'emergencyResetAt': FieldValue.serverTimestamp(),
            'emergencyDeadline': FieldValue.delete(),
          },
          SetOptions(merge: true),
        );
      } else {
        tx.set(
          infoRef,
          {
            'emergencyEnabled': false,
            'emergencyStatus': 'disabled',
            'emergencyDurationHours': newHours,
            'emergencyResetAt': FieldValue.delete(),
            'emergencyDeadline': FieldValue.delete(),
          },
          SetOptions(merge: true),
        );
      }
    });

    if (wasEnabled) {
      _lastLifecycleCheckInByUid[uid] = _nowProvider();
    }
    await logActivity(
        type: 'emergency_duration_changed',
        details: 'Dead Man\'s Switch duration updated to $newHours hours');
  }

  /// Explicit owner check-in: bypasses lifecycle debouncing and propagates errors.
  Future<void> resetEmergencyTimer() async {
    final uid = currentUserId;
    if (uid == null) return;
    final infoRef =
        _db.collection('users').doc(uid).collection('publicMeta').doc('info');

    bool updated = false;
    await _db.runTransaction((tx) async {
      final snap = await tx.get(infoRef);
      final data = snap.data();
      if (!snap.exists || data?['emergencyEnabled'] != true) {
        return;
      }
      final durationHours = await _resolveDurationHours(tx, uid, data);
      tx.set(
        infoRef,
        {
          'emergencyEnabled': true,
          'emergencyStatus': 'active',
          'emergencyDurationHours': durationHours,
          'emergencyResetAt': FieldValue.serverTimestamp(),
          'emergencyDeadline': FieldValue.delete(),
        },
        SetOptions(merge: true),
      );
      updated = true;
    });

    if (updated) {
      _lastLifecycleCheckInByUid[uid] = _nowProvider();
      await logActivity(
          type: 'emergency_reset', details: 'Dead Man\'s Switch timer reset');
    }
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

  /// Lifecycle check-in: debounced per authenticated UID. Failed check-ins
  /// are never recorded as successful and rethrow unless [rethrowError] is false.
  Future<bool> updateLastActive({bool rethrowError = false}) async {
    final uid = currentUserId;
    if (uid == null) return false;

    final now = _nowProvider();
    final lastCheckIn = _lastLifecycleCheckInByUid[uid];
    if (lastCheckIn != null && now.difference(lastCheckIn) < lifecycleCheckInDebounce) {
      return false;
    }

    final infoRef =
        _db.collection('users').doc(uid).collection('publicMeta').doc('info');

    try {
      bool updated = false;
      await _db.runTransaction((tx) async {
        final snap = await tx.get(infoRef);
        final data = snap.data();
        if (!snap.exists || data?['emergencyEnabled'] != true) {
          return;
        }
        final durationHours = await _resolveDurationHours(tx, uid, data);
        tx.set(
          infoRef,
          {
            'emergencyEnabled': true,
            'emergencyStatus': 'active',
            'emergencyDurationHours': durationHours,
            'emergencyResetAt': FieldValue.serverTimestamp(),
            'emergencyDeadline': FieldValue.delete(),
          },
          SetOptions(merge: true),
        );
        updated = true;
      });
      if (updated) {
        _lastLifecycleCheckInByUid[uid] = _nowProvider();
      }
      return updated;
    } catch (e) {
      debugPrint('Error updating last active time: $e');
      if (rethrowError) rethrow;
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

  // --- Nominee Access (OTP) ---
  Future<String?> sendNomineeOTP(String email) async {
    if (currentUserId == null) return null;

    // Generate 6-digit OTP
    final otp = (100000 + Random.secure().nextInt(900000)).toString();

    await _db
        .collection('users')
        .doc(currentUserId)
        .collection('nominee_otps')
        .doc(email)
        .set({
      'otp': otp,
      'createdAt': FieldValue.serverTimestamp(),
      'expiresAt': DateTime.now()
          .add(const Duration(minutes: 10))
          .millisecondsSinceEpoch,
    });

    // In a real app, this would be sent via Email service

    return otp;
  }

  Future<bool> verifyNomineeOTP(String email, String otp) async {
    if (currentUserId == null) return false;

    final doc = await _db
        .collection('users')
        .doc(currentUserId)
        .collection('nominee_otps')
        .doc(email)
        .get();
    if (!doc.exists) return false;

    final data = doc.data()!;
    final savedOtp = data['otp'];
    final expiresAt = data['expiresAt'];

    if (savedOtp == otp && DateTime.now().millisecondsSinceEpoch < expiresAt) {
      // Clear OTP after successful verification
      await doc.reference.delete();
      return true;
    }
    return false;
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
      'type': type,
      'details': details,
      if (ipAddress != null) 'ipAddress': ipAddress,
      if (deviceInfo != null) 'deviceInfo': deviceInfo,
      'timestamp': FieldValue.serverTimestamp(),
      'platform': 'Web', // Defaulting to Web for now as per current environment
    });
  }

  Stream<QuerySnapshot> getActivityLogs() {
    if (currentUserId == null) return const Stream.empty();
    return _db
        .collection('users')
        .doc(currentUserId)
        .collection('activity_logs')
        .orderBy('timestamp', descending: true)
        .limit(50)
        .snapshots();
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
  Stream<QuerySnapshot> getTrashedFiles() {
    if (currentUserId == null) return const Stream.empty();
    return _db
        .collection('users')
        .doc(currentUserId)
        .collection('trash')
        .snapshots();
  }

  Future<void> moveToTrash(String docId, String fileName) async {
    await deleteFileRecord(docId, fileName);
  }

  Future<void> restoreFile(String docId, String fileName) async {
    if (currentUserId == null) return;
    try {
      final doc = await _db
          .collection('users')
          .doc(currentUserId)
          .collection('trash')
          .doc(docId)
          .get();
      if (doc.exists) {
        final data = doc.data()!;
        data.remove('deletedAt');
        data.remove('deleted');
        await _db
            .collection('users')
            .doc(currentUserId)
            .collection('files')
            .doc(docId)
            .set(data);
        await _db
            .collection('users')
            .doc(currentUserId)
            .collection('trash')
            .doc(docId)
            .delete();
      }
    } catch (e) {
      debugPrint('Error restoring file: $e');
    }
    await logActivity(
        type: 'file_restore', details: 'Restored $fileName from Trash');
  }

  Future<void> cleanExpiredTrash() async {
    if (currentUserId == null) return;
    try {
      final snap = await _db
          .collection('users')
          .doc(currentUserId)
          .collection('trash')
          .get();
      final now = DateTime.now();
      for (var doc in snap.docs) {
        final data = doc.data();
        final Timestamp? deletedAt = data['deletedAt'] as Timestamp?;
        if (deletedAt != null) {
          final difference = now.difference(deletedAt.toDate());
          if (difference.inDays >= 30) {
            await permanentDeleteFile(doc.id, data['name'] ?? 'Unknown File');
          }
        }
      }
    } catch (e) {
      debugPrint('Error cleaning expired trash: $e');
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
        .orderBy('expiryDate')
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
