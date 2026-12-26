import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show mapEquals;
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cryptaf/services/caller_session.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:cryptaf/services/firestore_service.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';

class SecureNotesScreen extends StatefulWidget {
  final bool isTab;
  final FirebaseAuth? auth;
  final Stream<QuerySnapshot>? entriesStreamOverride;
  final CryptoService? crypto;
  final String? masterKeyOverride;
  final Future<void> Function(String encryptedTitle, String encryptedContent)? addNoteOverride;
  final Future<void> Function(String docId)? deleteNoteOverride;

  const SecureNotesScreen({
    super.key,
    this.isTab = false,
    this.auth,
    this.entriesStreamOverride,
    this.crypto,
    this.masterKeyOverride,
    this.addNoteOverride,
    this.deleteNoteOverride,
  });

  @override
  State<SecureNotesScreen> createState() => _SecureNotesScreenState();
}

class _SecureNotesScreenState extends State<SecureNotesScreen> {
  FirestoreService? _firestoreInstance;
  FirestoreService get _firestore => _firestoreInstance ??= FirestoreService();
  late final CryptoService _crypto = widget.crypto ?? CryptoService();

  final Map<String, (String, String)> _revealedNotes = {};
  late final CallerSession _session;
  late final String? _screenUid;
  late final int _screenGeneration;
  late final Stream<QuerySnapshot> _entries;
  ModalRoute<dynamic>? _dialogRoute;

  bool get _sessionValid =>
      mounted && _session.isCurrent(_screenUid, _screenGeneration);

  @override
  void initState() {
    super.initState();
    _session = CallerSession(widget.auth ?? FirebaseAuth.instance, _invalidateNotes);
    _screenUid = _session.uid;
    _screenGeneration = _session.generation;
    _entries = _screenUid == null
        ? const Stream.empty()
        : widget.entriesStreamOverride ?? _firestore.getNoteEntries();
  }

  void _invalidateNotes() {
    if (!mounted) return;
    setState(_revealedNotes.clear);
    final route = _dialogRoute;
    if (route != null && route.isActive) {
      if (route.isCurrent) {
        route.navigator?.pop();
      } else {
        route.navigator?.removeRoute(route);
      }
    }
  }

  void _rememberDialog(BuildContext context) {
    _dialogRoute = ModalRoute.of(context);
  }

  @override
  void dispose() {
    _session.dispose();
    _revealedNotes.clear();
    super.dispose();
  }

  bool _readable(String title, String content, String key) =>
      _crypto.tryDecryptString(title, key).success &&
      _crypto.tryDecryptString(content, key).success;

  bool _ownsNote(DocumentSnapshot doc) =>
      doc.reference.path == 'users/$_screenUid/notes/${doc.id}';

  Future<bool> _recordStillReadable(DocumentSnapshot doc, String title, String content) async {
    if (!_sessionValid || !_ownsNote(doc)) return false;
    try {
      final current = await doc.reference.get(const GetOptions(source: Source.server));
      final data = current.data() as Map<String, dynamic>?;
      if (!_sessionValid || current.metadata.isFromCache || data == null ||
          !mapEquals(data, doc.data() as Map<String, dynamic>?)) return false;
      final key = widget.masterKeyOverride ?? _crypto.masterAppKey;
      return _readable(title, content, key);
    } catch (_) {
      return false;
    }
  }


  static const _gold = Color(0xFFC9A84C);
  static const _bg = Color(0xFF0A0A0A);

  Future<void> _showAddNoteDialog(BuildContext context) async {
    if (!_sessionValid) return;
    final TextEditingController titleCtrl = TextEditingController();
    final TextEditingController contentCtrl = TextEditingController();
    bool isSaving = false;

    await showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) {
        _rememberDialog(context);
        return StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          backgroundColor: _bg,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(20),
            side: const BorderSide(color: Colors.white12),
          ),
          title: Text(
            'Create Secure Note',
            style: GoogleFonts.oxanium(color: Colors.white, fontWeight: FontWeight.bold),
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Note Title', style: TextStyle(color: Colors.white70, fontSize: 13)),
                const SizedBox(height: 8),
                TextField(
                  controller: titleCtrl,
                  style: const TextStyle(color: Colors.white),
                  decoration: InputDecoration(
                    hintText: 'e.g. Secret Seed Phrase, Personal Log',
                    hintStyle: const TextStyle(color: Colors.white24),
                    filled: true,
                    fillColor: Colors.white.withOpacity(0.05),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
                  ),
                ),
                const SizedBox(height: 16),
                const Text('Note Content', style: TextStyle(color: Colors.white70, fontSize: 13)),
                const SizedBox(height: 8),
                TextField(
                  controller: contentCtrl,
                  style: const TextStyle(color: Colors.white),
                  maxLines: 6,
                  decoration: InputDecoration(
                    hintText: 'Enter note content...',
                    hintStyle: const TextStyle(color: Colors.white24),
                    filled: true,
                    fillColor: Colors.white.withOpacity(0.05),
                    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
                  ),
                ),
                const SizedBox(height: 24),
                GradientButton(
                  text: 'Encrypt & Save Note',
                  isLoading: isSaving,
                  onPressed: () async {
                    if (!_sessionValid || isSaving) return;
                    if (titleCtrl.text.isEmpty || contentCtrl.text.isEmpty) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(content: Text('Please fill in all fields'), backgroundColor: Colors.redAccent),
                      );
                      return;
                    }

                    setDialogState(() => isSaving = true);

                    try {
                      final masterKey = widget.masterKeyOverride ?? _crypto.masterAppKey;
                      final encryptedTitle = _crypto.encryptString(titleCtrl.text.trim(), masterKey);
                      final encryptedContent = _crypto.encryptString(contentCtrl.text.trim(), masterKey);

                      if (!_sessionValid) return;
                      if (widget.addNoteOverride != null) {
                        await widget.addNoteOverride!(encryptedTitle, encryptedContent);
                      } else {
                        await _firestore.addNoteEntry(encryptedTitle, encryptedContent,
                            uid: _screenUid!, sessionIsCurrent: () => _sessionValid);
                      }
                      if (!_sessionValid || !context.mounted) return;
                      Navigator.pop(context);
                      // ignore: use_build_context_synchronously
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(content: Text('Note encrypted and saved successfully!'), backgroundColor: Colors.greenAccent),
                      );
                    } catch (e) {
                      if (!_sessionValid || !context.mounted) return;
                      setDialogState(() => isSaving = false);
                      // ignore: use_build_context_synchronously
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(content: Text('Error saving note. Please retry.'), backgroundColor: Colors.redAccent),
                      );
                    }
                  },
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel', style: TextStyle(color: Colors.white54)),
            ),
          ],
        ),
      );
      },
    );
    final route = _dialogRoute;
    _dialogRoute = null;
    if (route != null) {
      await route.completed;
    }
    titleCtrl.dispose();
    contentCtrl.dispose();
  }

  Future<void> _showNoteDetails(BuildContext context, String title, String decryptedContent) async {
    if (!_sessionValid) return;
    await showDialog(
      context: context,
      builder: (context) {
        _rememberDialog(context);
        return AlertDialog(
        backgroundColor: _bg,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: Colors.white12),
        ),
        title: Text(
          title,
          style: GoogleFonts.oxanium(color: _gold, fontWeight: FontWeight.bold),
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SelectableText(
                decryptedContent,
                style: const TextStyle(color: Colors.white, fontSize: 15, height: 1.5),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close', style: TextStyle(color: Colors.white54)),
          ),
        ],
      );
      },
    );
    _dialogRoute = null;
  }

  Future<bool> _promptVaultPassword() async {
    if (!_sessionValid) return false;
    final TextEditingController passCtrl = TextEditingController();
    bool isChecking = false;
    String errorMsg = '';
    bool obscurePass = true;
    
    final result = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) {
        _rememberDialog(context);
        return StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          backgroundColor: _bg,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20), side: const BorderSide(color: Colors.white12)),
          title: Text('Enter Vault Password', style: GoogleFonts.oxanium(color: Colors.white, fontWeight: FontWeight.bold)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: passCtrl,
                obscureText: obscurePass,
                style: const TextStyle(color: Colors.white),
                decoration: InputDecoration(
                  hintText: 'Password',
                  hintStyle: const TextStyle(color: Colors.white24),
                  filled: true,
                  fillColor: Colors.white.withOpacity(0.05),
                  suffixIcon: IconButton(
                    icon: Icon(
                      obscurePass ? Icons.visibility_off_outlined : Icons.visibility_outlined,
                      color: const Color(0xFFC9A84C),
                      size: 20,
                    ),
                    onPressed: () => setDialogState(() => obscurePass = !obscurePass),
                  ),
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
                ),
              ),
              if (errorMsg.isNotEmpty) ...[
                const SizedBox(height: 16),
                Text(errorMsg, style: const TextStyle(color: Colors.redAccent, fontSize: 13)),
              ],
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel', style: TextStyle(color: Colors.white54)),
            ),
            TextButton(
              onPressed: isChecking ? null : () async {
                setDialogState(() {
                  isChecking = true;
                  errorMsg = '';
                });
                
                final isValid = await _crypto.verifyVaultPassword(passCtrl.text);
                if (!_sessionValid || !context.mounted) return;
                if (isValid) {
                  if (!mounted) return;
                  // ignore: use_build_context_synchronously
                  if (mounted) Navigator.pop(context, true);
                } else {
                  setDialogState(() {
                    errorMsg = 'Incorrect password';
                    isChecking = false;
                  });
                }
              },
              child: isChecking 
                ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(color: _gold, strokeWidth: 2))
                : const Text('Unlock', style: TextStyle(color: _gold, fontWeight: FontWeight.bold)),
            ),
          ],
        ),
      );
      },
    );
    final route = _dialogRoute;
    _dialogRoute = null;
    if (route != null) {
      await route.completed;
    }
    passCtrl.dispose();
    return result == true && _sessionValid;
  }

  @override
  Widget build(BuildContext context) {
    final Widget content = !_sessionValid
        ? const Center(child: Text('Session changed. Reopen Secure Notes.'))
        : StreamBuilder<QuerySnapshot>(
      stream: _entries,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator(color: _gold));
        }

        if (!snapshot.hasData || snapshot.data!.docs.isEmpty) {
          return Center(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Icon(Icons.note_alt_outlined, size: 72, color: Colors.white24),
                const SizedBox(height: 16),
                Text(
                  'No Secure Notes Stored',
                  style: GoogleFonts.oxanium(color: Colors.white, fontSize: 20, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                const Text(
                  'Store confidential thoughts and codes securely with AES-256 encryption.',
                  style: TextStyle(color: Colors.white54, fontSize: 14),
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 24),
                ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _gold,
                    foregroundColor: _bg,
                    padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: () => _showAddNoteDialog(context),
                  icon: const Icon(Icons.add),
                  label: const Text('Add Note', style: TextStyle(fontWeight: FontWeight.bold)),
                ),
              ],
            ),
          );
        }

        final docs = snapshot.data!.docs;

        return SingleChildScrollView(
          padding: const EdgeInsets.all(24.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    'Secure Notes',
                    style: GoogleFonts.oxanium(color: Colors.white, fontSize: 24, fontWeight: FontWeight.bold),
                  ),
                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _gold,
                      foregroundColor: _bg,
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    onPressed: () => _showAddNoteDialog(context),
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('Add Note', style: TextStyle(fontWeight: FontWeight.bold)),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              const Text('AES-256 encrypted notes. Tap a note card to decrypt and view details.', style: TextStyle(color: Colors.white54, fontSize: 13)),
              const SizedBox(height: 24),
              ListView.separated(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                itemCount: docs.length,
                separatorBuilder: (context, index) => const SizedBox(height: 16),
                itemBuilder: (context, index) {
                  final doc = docs[index];
                  final data = doc.data() as Map<String, dynamic>;
                  final encTitle = data['title'] is String ? data['title'] as String : '';
                  final encContent = data['content'] is String ? data['content'] as String : '';

                  final masterKey = widget.masterKeyOverride ?? _crypto.masterAppKey;
                  final titleRes = _crypto.tryDecryptString(encTitle, masterKey);
                  final contentRes = _crypto.tryDecryptString(encContent, masterKey);
                  final decryptFailed = !_ownsNote(doc) || !titleRes.success || !contentRes.success;
                  final decTitle = titleRes.success ? titleRes.plaintext! : '[Encrypted — Decryption Failed]';
                  final decContent = contentRes.success ? contentRes.plaintext! : 'Record preserved; requires recovery or migration.';

                  final isRevealed = !decryptFailed && _sessionValid && _revealedNotes[doc.id] == (encTitle, encContent);

                  return GlassContainer(
                    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                    child: ListTile(
                      enabled: !decryptFailed,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.note_alt_outlined, color: _gold, size: 28),
                      title: Text(
                        isRevealed ? decTitle : '••••••••••••',
                        style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16),
                      ),
                      subtitle: Padding(
                        padding: const EdgeInsets.only(top: 6.0),
                        child: Text(
                          isRevealed ? decContent : '••••••••••••••••••••••••••••••••',
                          style: TextStyle(
                            color: isRevealed ? Colors.white70 : Colors.white38,
                            fontSize: 14,
                          ),
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      trailing: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            icon: Icon(
                              isRevealed ? Icons.visibility_off : Icons.visibility,
                              color: Colors.white54,
                            ),
                            onPressed: decryptFailed ? null : () async {
                              if (!_sessionValid) return;
                              if (isRevealed) {
                                setState(() {
                                  _revealedNotes.remove(doc.id);
                                });
                              } else {
                                final isValid = await _promptVaultPassword();
                                if (isValid && await _recordStillReadable(doc, encTitle, encContent) && _sessionValid) {
                                  setState(() {
                                    _revealedNotes[doc.id] = (encTitle, encContent);
                                  });
                                }
                              }
                            },
                          ),
                          IconButton(
                            icon: const Icon(Icons.delete_outline, color: Colors.redAccent),
                            onPressed: decryptFailed
                                ? null
                                : () async {
                                    if (decryptFailed || !_sessionValid) return;
                                    final messenger = ScaffoldMessenger.of(context);
                                    final confirm = await showDialog<bool>(
                                context: context,
                                builder: (ctx) {
                                  _rememberDialog(ctx);
                                  return AlertDialog(
                                  backgroundColor: _bg,
                                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20), side: const BorderSide(color: Colors.white12)),
                                  title: const Text('Delete Note', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
                                  content: const Text('Are you sure you want to permanently delete this note?', style: TextStyle(color: Colors.white70)),
                                  actions: [
                                    TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel', style: TextStyle(color: Colors.white54))),
                                    TextButton(
                                      onPressed: () => Navigator.pop(ctx, true),
                                      child: const Text('Delete', style: TextStyle(color: Colors.redAccent, fontWeight: FontWeight.bold)),
                                    ),
                                  ],
                                );
                                },
                              );
                              _dialogRoute = null;

                              if (confirm == true && _sessionValid) {
                                try {
                                  if (!await _recordStillReadable(doc, encTitle, encContent)) {
                                    if (_sessionValid && messenger.mounted) {
                                      messenger.showSnackBar(
                                        const SnackBar(content: Text('Secure Note changed. Reload and retry.')),
                                      );
                                    }
                                    return;
                                  }
                                  if (!_sessionValid) return;
                                if (widget.deleteNoteOverride != null) {
                                  await widget.deleteNoteOverride!(doc.id);
                                } else {
                                  await _firestore.deleteNoteEntry(doc.id, uid: _screenUid!,
                                      expectedRecord: Map<String, dynamic>.from(data),
                                      sessionIsCurrent: () => _sessionValid);
                                }
                                if (!_sessionValid || !messenger.mounted) return;
                                messenger.showSnackBar(
                                  const SnackBar(content: Text('Note deleted')),
                                );
                                } catch (_) {
                                  if (_sessionValid && messenger.mounted) {
                                    messenger.showSnackBar(
                                      const SnackBar(content: Text('Unable to delete Secure Note. Reload and retry.')),
                                    );
                                  }
                                }
                              }
                            },
                          ),
                        ],
                      ),
                      onTap: decryptFailed ? null : () async {
                        if (!_sessionValid) return;
                        final isValid = await _promptVaultPassword();
                        if (isValid && await _recordStillReadable(doc, encTitle, encContent) && _sessionValid) {
                          // ignore: use_build_context_synchronously
                          _showNoteDetails(context, decTitle, decContent);
                        }
                      },
                    ),
                  );
                },
              ),
            ],
          ),
        );
      },
    );

    if (widget.isTab) {
      return Scaffold(
        backgroundColor: _bg,
        body: AnimatedBackground(child: content),
      );
    }

    return Scaffold(
      backgroundColor: _bg,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        title: Text('Secure Notes', style: GoogleFonts.oxanium(color: Colors.white, fontWeight: FontWeight.bold)),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
      ),
      body: AnimatedBackground(child: content),
    );
  }
}
