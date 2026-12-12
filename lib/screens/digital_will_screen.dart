import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/personal_vault_crypto_helper.dart';
import 'package:cryptaf/services/personal_record_schema.dart';
import 'package:cryptaf/widgets/user_vault_unlock.dart';
import 'package:cryptaf/services/user_key_service.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';
import 'dart:ui';
import 'dart:convert';
import 'package:flutter_quill/flutter_quill.dart';

class DigitalWillScreen extends StatefulWidget {
  const DigitalWillScreen({super.key});

  @override
  DigitalWillScreenState createState() => DigitalWillScreenState();
}

class DigitalWillScreenState extends State<DigitalWillScreen> {
  final QuillController _controller = QuillController.basic();
  final CryptoService _crypto = CryptoService();
  ({String? canonical, String? legacy})? _loadedRevision;

  bool _isLoading = true;
  bool _isSaving = false;
  bool _hasExistingWill = false;
  bool _isEditing = false;
  bool _canEditStoredWill = false;
  String _errorMsg = '';

  @override
  void initState() {
    super.initState();
    _loadWill();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _loadWill() async {
    setState(() {
      _isLoading = true;
      _canEditStoredWill = false;
      _loadedRevision = null;
    });
    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null) return;

      final wills = FirebaseFirestore.instance
          .collection('users')
          .doc(uid)
          .collection('digital_will');
      final snapshots = await Future.wait([
        wills.doc('user_will').get(const GetOptions(source: Source.server)),
        wills.doc('main').get(const GetOptions(source: Source.server)),
      ]);
      if (!mounted || FirebaseAuth.instance.currentUser?.uid != uid) return;

      if (snapshots.any((snapshot) => snapshot.metadata.hasPendingWrites)) {
        _errorMsg = 'Wait for the stored will to finish syncing before editing.';
        return;
      }
      final primary = snapshots[0].data();
      final previous = snapshots[1].data();
      _hasExistingWill = primary != null || previous != null;
      final rootDEK = UserRootKeySession.getUnlockedKey(uid);
      if (_hasExistingWill && rootDEK == null) {
        _errorMsg = 'Unlock the personal vault to read this will.';
        return;
      }

      final canonicalRevision = willRecordRevision(primary);
      final legacyRevision = willRecordRevision(previous);
      String decrypt(Map<String, dynamic> data) =>
          PersonalVaultCryptoHelper(_crypto).decryptRecordField(
            data,
            legacyField: 'contentEncrypted',
            v2Field: 'encryptedContent',
            rootDEKBase64: rootDEK,
            legacyMasterKeyBase64: () => _crypto.masterAppKey,
          );

      _controller.document = selectWill(
        primary == null ? null : readWillDelta(decrypt(primary)),
        previous == null ? null : plainWill(decrypt(previous)),
        primary?['legacyMainRevision'] as String?,
        legacyRevision,
      );
      _loadedRevision = (canonical: canonicalRevision, legacy: legacyRevision);
      _errorMsg = '';
      _canEditStoredWill = true;
    } on DigitalWillConflict {
      _errorMsg =
          'Two different Digital Wills were found. Both copies have been preserved.';
    } catch (_) {
      _errorMsg = 'Could not load the stored will.';
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _saveWill() async {
    final revision = _loadedRevision;
    if (!_canEditStoredWill || revision == null) return;
    setState(() {
      _isSaving = true;
      _errorMsg = '';
    });

    try {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid == null) throw Exception('User not logged in');

      final jsonStr = jsonEncode(_controller.document.toDelta().toJson());
      final rootDEK = await unlockUserVault(context, uid);
      if (!mounted || FirebaseAuth.instance.currentUser?.uid != uid) return;

      if (rootDEK != null && rootDEK.isNotEmpty) {
        final v2Envelope =
            PersonalVaultCryptoHelper(_crypto).encryptFieldV2(jsonStr, rootDEK);
        final firestore = FirebaseFirestore.instance;
        final wills =
            firestore.collection('users').doc(uid).collection('digital_will');
        final primary = wills.doc('user_will');
        final legacy = wills.doc('main');
        final record = {
          'encryptedContent': v2Envelope,
          'cryptoVersion': 2,
          'schemaVersion': 2,
          'contentFormat': 'quill-delta-v1',
          'legacyMainRevision': revision.legacy,
          'updatedAt': FieldValue.serverTimestamp(),
        };
        await firestore.runTransaction((transaction) async {
          final canonical = await transaction.get(primary);
          final previous = await transaction.get(legacy);
          if (FirebaseAuth.instance.currentUser?.uid != uid ||
              willRecordRevision(canonical.data()) != revision.canonical ||
              willRecordRevision(previous.data()) != revision.legacy) {
            throw const DigitalWillConflict();
          }
          if (canonical.exists) {
            transaction.update(primary, record);
          } else {
            transaction.set(primary, record);
          }
        });
        _loadedRevision =
            (canonical: willRecordRevision(record), legacy: revision.legacy);
      } else {
        throw Exception(
            'Per-user Root DEK must be unlocked before saving Digital Will.');
      }

      if (!mounted) return;
      setState(() {
        _hasExistingWill = true;
        _isEditing = false;
      });

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text('Digital will saved securely!'),
              backgroundColor: Colors.greenAccent),
        );
      }
    } on DigitalWillConflict {
      if (mounted) {
        setState(() =>
            _errorMsg = 'The stored will changed. Reload it before saving.');
      }
    } catch (e) {
      if (mounted) {
        setState(() => _errorMsg = e is FirebaseException &&
                e.code == 'permission-denied'
            ? 'Changes require a compatibility update. Your stored will is unchanged.'
            : 'Could not save the will. Try again when online.');
      }
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0A0A0A),
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        title: const Text('Digital Will',
            style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        actions: [
          IconButton(
            tooltip: 'Unlock personal vault',
            icon: const Icon(Icons.lock_open),
            onPressed: _isLoading || _isSaving || _isEditing
                ? null
                : () async {
                    final uid = FirebaseAuth.instance.currentUser?.uid;
                    if (uid == null) return;
                    if (await unlockUserVault(context, uid) != null &&
                        mounted) {
                      setState(() => _errorMsg = '');
                      await _loadWill();
                    }
                  },
          ),
        ],
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
      ),
      body: AnimatedBackground(
        child: _isLoading
            ? const Center(
                child: CircularProgressIndicator(color: Color(0xFFC9A84C)))
            : Padding(
                padding: const EdgeInsets.all(24.0),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Write a personal message to your nominees. This message is AES-256 encrypted and will only be revealed if your Dead Man\'s Switch timer expires.',
                      style: TextStyle(color: Colors.white70, fontSize: 14),
                    ),
                    const SizedBox(height: 24),
                    if (_errorMsg.isNotEmpty) ...[
                      const SizedBox(height: 16),
                      Text(_errorMsg,
                          style: const TextStyle(
                              color: Colors.redAccent, fontSize: 13)),
                    ],
                    if (_hasExistingWill && !_isEditing) ...[
                      // Preview Mode
                      Expanded(
                        child: GlassContainer(
                          padding: const EdgeInsets.all(16),
                          child: Stack(
                            children: [
                              Column(
                                children: [
                                  Expanded(
                                    child: ImageFiltered(
                                      imageFilter: ImageFilter.blur(
                                          sigmaX: 5.0, sigmaY: 5.0),
                                      child: IgnorePointer(
                                        child: QuillEditor.basic(
                                          configurations:
                                              QuillEditorConfigurations(
                                            controller: _controller,
                                            sharedConfigurations:
                                                const QuillSharedConfigurations(
                                              locale: Locale('en'),
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              Center(
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    const Icon(Icons.lock_outline,
                                        color: Color(0xFFC9A84C), size: 48),
                                    const SizedBox(height: 16),
                                    const Text(
                                      'Will is Encrypted & Locked',
                                      style: TextStyle(
                                          color: Colors.white,
                                          fontSize: 18,
                                          fontWeight: FontWeight.bold),
                                    ),
                                    const SizedBox(height: 24),
                                    GradientButton(
                                      text: 'Edit Will',
                                      onPressed: () async {
                                        final uid = FirebaseAuth
                                            .instance.currentUser?.uid;
                                        if (uid == null) return;
                                        if (await unlockUserVault(
                                                    context, uid) ==
                                                null ||
                                            !mounted) return;
                                        await _loadWill();
                                        if (mounted && _canEditStoredWill) {
                                          setState(() => _isEditing = true);
                                        }
                                      },
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ] else ...[
                      // Edit Mode
                      GlassContainer(
                        padding: const EdgeInsets.all(8),
                        child: QuillToolbar.simple(
                          configurations: QuillSimpleToolbarConfigurations(
                            controller: _controller,
                            sharedConfigurations:
                                const QuillSharedConfigurations(
                              locale: Locale('en'),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 16),
                      Expanded(
                        child: GlassContainer(
                          padding: const EdgeInsets.all(16),
                          child: QuillEditor.basic(
                            configurations: QuillEditorConfigurations(
                              controller: _controller,
                              sharedConfigurations:
                                  const QuillSharedConfigurations(
                                locale: Locale('en'),
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 24),
                      GradientButton(
                        text: 'Save Encrypted Will',
                        isLoading: _isSaving,
                        onPressed: () async {
                          if (_canEditStoredWill) await _saveWill();
                        },
                      ),
                      if (_hasExistingWill) ...[
                        const SizedBox(height: 16),
                        TextButton(
                          onPressed: () {
                            setState(() {
                              _isEditing = false;
                              _loadWill(); // Reload to discard changes
                            });
                          },
                          child: const Text('Cancel Edit',
                              style: TextStyle(color: Colors.white54)),
                        ),
                      ],
                    ],
                  ],
                ),
              ),
      ),
    );
  }
}
