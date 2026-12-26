import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/caller_session.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';
import 'dart:ui';
import 'dart:convert';
import 'package:flutter_quill/flutter_quill.dart';

enum WillLoadState {
  loading,
  noRecord,
  decrypted,
  unreadable,
  unavailable,
}

class DigitalWillScreen extends StatefulWidget {
  final FirebaseFirestore? firestore;
  final FirebaseAuth? auth;
  final CryptoService? crypto;
  final String? masterKeyOverride;
  final Future<DocumentSnapshot<Map<String, dynamic>>> Function(String uid)? willDocLoader;
  final Future<void> Function(String uid, Map<String, dynamic> data)? willDocWriter;

  const DigitalWillScreen({
    super.key,
    this.firestore,
    this.auth,
    this.crypto,
    this.masterKeyOverride,
    this.willDocLoader,
    this.willDocWriter,
  });

  @override
  DigitalWillScreenState createState() => DigitalWillScreenState();
}

class DigitalWillScreenState extends State<DigitalWillScreen> {
  QuillController? _controller;
  Widget? _editorToolbar;

  // Quill 9.3.20 creates a clipboard monitor on every toolbar button widget.
  // Keep the toolbar stable for this controller so save-state rebuilds do not
  // replace a live monitor without cancelling its periodic timer.
  Widget get _willToolbar => _editorToolbar ??= QuillToolbar.simple(
        configurations: QuillSimpleToolbarConfigurations(
          controller: _controller!,
          sharedConfigurations: const QuillSharedConfigurations(
            locale: Locale('en'),
          ),
        ),
      );
  late final CryptoService _crypto = widget.crypto ?? CryptoService();
  final String _willDocId = 'user_will';
  
  bool _isLoading = true;
  bool _isSaving = false;
  bool _hasExistingWill = false;
  bool _isEditing = false;
  WillLoadState _loadState = WillLoadState.loading;
  String? _loadedUid;
  bool _isRetrying = false;
  late final CallerSession _session;
  int? _loadedGeneration;
  String? _loadedCiphertext;
  bool _loadedExists = false;

  void _clearController() {
    final old = _controller;
    _editorToolbar = null;
    _controller = null;
    if (old != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => old.dispose());
    }
  }

  void _invalidateWill() {
    if (!mounted) return;
    setState(() {
      _clearController();
      _loadedUid = null;
      _loadedGeneration = null;
      _loadedCiphertext = null;
      _hasExistingWill = false;
      _isEditing = false;
      _isLoading = false;
      _loadState = WillLoadState.unavailable;
      _errorMsg = 'Authenticated session changed. Please reload Digital Will.';
    });
  }

  bool get _canSave => !_isLoading && _controller != null &&
      (_loadState == WillLoadState.noRecord || _loadState == WillLoadState.decrypted) &&
      _loadedGeneration != null && _session.isCurrent(_loadedUid, _loadedGeneration!);

  String _errorMsg = '';

  @override
  void initState() {
    super.initState();
    _session = CallerSession(widget.auth ?? FirebaseAuth.instance, _invalidateWill);
    _loadWill();
  }

  @override
  void dispose() {
    _session.dispose();
    _editorToolbar = null;
    _controller?.dispose();
    super.dispose();
  }

  Future<void> _loadWill() async {
    if (_isRetrying || _isSaving || !mounted) return;
    final uid = _session.uid;
    final generation = _session.generation;
    _isRetrying = true;
    setState(() {
      _clearController();
      _loadedUid = null;
      _loadedGeneration = null;
      _hasExistingWill = false;
      _isEditing = false;
      _isLoading = true;
      _loadState = WillLoadState.loading;
      _errorMsg = '';
    });
    try {
      if (uid == null) {
        _invalidateWill();
        return;
      }
      final doc = widget.willDocLoader != null
          ? await widget.willDocLoader!(uid)
          : await (widget.firestore ?? FirebaseFirestore.instance)
              .collection('users').doc(uid).collection('digital_will')
              .doc(_willDocId).get(const GetOptions(source: Source.server));
      if (!mounted || !_session.isCurrent(uid, generation)) return;
      if (doc.reference.path != 'users/$uid/digital_will/$_willDocId' ||
          doc.metadata.isFromCache) {
        throw StateError('Will record unavailable');
      }
      _loadedExists = doc.exists;
      _loadedCiphertext = null;
      if (doc.exists) {
        _loadState = WillLoadState.unreadable;
        final encrypted = doc.data()?['contentEncrypted'];
        if (encrypted is! String || encrypted.isEmpty) {
          throw StateError('Existing Will is missing encrypted content');
        }
        final key = widget.masterKeyOverride ?? _crypto.masterAppKey;
        final decrypted = _crypto.decryptString(encrypted, key);
        final document = Document.fromJson(jsonDecode(decrypted));
        _controller = QuillController.basic()..document = document;
        _loadedCiphertext = encrypted;
        _hasExistingWill = true;
        _loadState = WillLoadState.decrypted;
      } else {
        _controller = QuillController.basic();
        _loadState = WillLoadState.noRecord;
      }
      _loadedUid = uid;
      _loadedGeneration = generation;
    } catch (_) {
      if (!mounted || !_session.isCurrent(uid, generation)) return;
      _clearController();
      if (_loadState == WillLoadState.unreadable) {
        _errorMsg = 'Unable to decrypt Digital Will. Existing record preserved.';
      } else {
        _loadState = WillLoadState.unavailable;
        _errorMsg = 'Failed to load will.';
      }
    } finally {
      _isRetrying = false;
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _saveWill() async {
    if (_isSaving || !mounted || !_canSave) return;
    final uid = _loadedUid!;
    final generation = _loadedGeneration!;
    final existed = _loadedExists;
    final original = _loadedCiphertext;
    setState(() {
      _isSaving = true;
      _errorMsg = '';
    });

    try {
      final jsonStr = jsonEncode(_controller!.document.toDelta().toJson());
      final key = widget.masterKeyOverride ?? _crypto.masterAppKey;
      final encrypted = _crypto.encryptString(jsonStr, key);
      final payload = <String, dynamic>{
        'contentEncrypted': encrypted,
        'updatedAt': FieldValue.serverTimestamp(),
      };
      if (!mounted || !_session.isCurrent(uid, generation)) return;
      if (widget.willDocWriter != null) {
        final latest = widget.willDocLoader != null
            ? await widget.willDocLoader!(uid)
            : await (widget.firestore ?? FirebaseFirestore.instance)
                .collection('users').doc(uid).collection('digital_will')
                .doc(_willDocId).get(const GetOptions(source: Source.server));
        if (!mounted || !_session.isCurrent(uid, generation)) return;
        if (latest.reference.path != 'users/$uid/digital_will/$_willDocId' ||
            latest.metadata.isFromCache || latest.exists != existed ||
            latest.data()?['contentEncrypted'] != original) {
          throw StateError('Digital Will changed; reload before saving');
        }
        await widget.willDocWriter!(uid, payload);
      } else {
        final db = widget.firestore ?? FirebaseFirestore.instance;
        final ref = db.collection('users').doc(uid).collection('digital_will').doc(_willDocId);
        await db.runTransaction((transaction) async {
          final latest = await transaction.get(ref);
          if (!mounted || !_session.isCurrent(uid, generation)) {
            throw StateError('Authenticated session changed');
          }
          if (latest.exists != existed || latest.data()?['contentEncrypted'] != original) {
            throw StateError('Digital Will changed; reload before saving');
          }
          transaction.set(ref, payload, SetOptions(merge: true));
        });
      }
      if (!mounted || !_session.isCurrent(uid, generation)) return;
      setState(() {
        _loadedExists = true;
        _loadedCiphertext = encrypted;
        _hasExistingWill = true;
        _loadState = WillLoadState.decrypted;
        _isEditing = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Digital will saved securely!'), backgroundColor: Colors.greenAccent),
      );
    } catch (_) {
      if (mounted && _session.isCurrent(uid, generation)) {
        setState(() => _errorMsg = 'Failed to save will. Reload before retrying.');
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
        title: const Text('Digital Will', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
      ),
      body: AnimatedBackground(
        child: _isLoading
            ? const Center(child: CircularProgressIndicator(color: Color(0xFFC9A84C)))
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
                    
                    if (_loadState == WillLoadState.unreadable || _loadState == WillLoadState.unavailable) ...[
                      GlassContainer(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(Icons.lock_outline, color: Colors.redAccent, size: 48),
                            const SizedBox(height: 16),
                            const Text(
                              'Digital Will Locked (Recovery Required)',
                              style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold),
                            ),
                            const SizedBox(height: 8),
                            Text(
                              _errorMsg.isNotEmpty ? _errorMsg : 'Unable to decrypt Digital Will. Existing record preserved.',
                              textAlign: TextAlign.center,
                              style: const TextStyle(color: Colors.white70, fontSize: 14),
                            ),
                            if (_loadState == WillLoadState.unavailable) ...[
                              const SizedBox(height: 16),
                              TextButton(
                                onPressed: _isRetrying || _isSaving ? null : _loadWill,
                                child: const Text('Retry', style: TextStyle(color: Color(0xFFC9A84C))),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ] else if (_hasExistingWill && !_isEditing) ...[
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
                                      imageFilter: ImageFilter.blur(sigmaX: 5.0, sigmaY: 5.0),
                                      child: IgnorePointer(
                                        child: QuillEditor.basic(
                                          configurations: QuillEditorConfigurations(
                                            controller: _controller!,
                                            sharedConfigurations: const QuillSharedConfigurations(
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
                                    const Icon(Icons.lock_outline, color: Color(0xFFC9A84C), size: 48),
                                    const SizedBox(height: 16),
                                    const Text(
                                      'Will is Encrypted & Locked',
                                      style: TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold),
                                    ),
                                    const SizedBox(height: 24),
                                    GradientButton(
                                      text: 'Edit Will',
                                      onPressed: () {
                                        setState(() {
                                          _isEditing = true;
                                        });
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
                        child: _willToolbar,
                      ),
                      const SizedBox(height: 16),
                      Expanded(
                        child: GlassContainer(
                          padding: const EdgeInsets.all(16),
                          child: QuillEditor.basic(
                            configurations: QuillEditorConfigurations(
                              controller: _controller!,
                              sharedConfigurations: const QuillSharedConfigurations(
                                locale: Locale('en'),
                              ),
                            ),
                          ),
                        ),
                      ),
                      if (_errorMsg.isNotEmpty) ...[
                        const SizedBox(height: 16),
                        Text(_errorMsg, style: const TextStyle(color: Colors.redAccent, fontSize: 13)),
                      ],
                      const SizedBox(height: 24),
                      GradientButton(
                        text: 'Save Encrypted Will',
                        isLoading: _isSaving,
                        onPressed: _canSave ? _saveWill : null,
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
                          child: const Text('Cancel Edit', style: TextStyle(color: Colors.white54)),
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
