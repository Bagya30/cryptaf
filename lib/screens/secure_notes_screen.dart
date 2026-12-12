import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:cryptaf/services/firestore_service.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/personal_vault_crypto_helper.dart';
import 'package:cryptaf/services/personal_vault_record_store.dart';
import 'package:cryptaf/services/user_key_service.dart';
import 'package:cryptaf/widgets/user_vault_unlock.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';

class SecureNotesScreen extends StatefulWidget {
  final bool isTab;
  final FirestoreService? firestore;
  const SecureNotesScreen({super.key, this.isTab = false, this.firestore});

  @override
  State<SecureNotesScreen> createState() => _SecureNotesScreenState();
}

class _SecureNotesScreenState extends State<SecureNotesScreen>
    with WidgetsBindingObserver {
  late final FirestoreService _firestore =
      widget.firestore ?? FirestoreService();
  final CryptoService _crypto = CryptoService();

  final Map<String, Map<String, String>> _revealedNotes = {};

  DialogRoute<void>? _plaintextDialog;
  TextEditingController? _titleDraft;
  TextEditingController? _contentDraft;
  int _plaintextGeneration = 0;
  bool _active = true;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    UserRootKeySession.generation.addListener(_clearPlaintext);
    final state = WidgetsBinding.instance.lifecycleState;
    _active = state == null || state == AppLifecycleState.resumed;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _active = state == AppLifecycleState.resumed;
    if (!_active) _clearPlaintext();
  }

  bool _isCurrent(String uid, int generation) =>
      mounted &&
      _active &&
      generation == _plaintextGeneration &&
      _firestore.currentUserId == uid;

  void _clearPlaintext() {
    _plaintextGeneration++;
    _titleDraft?.clear();
    _contentDraft?.clear();
    final dialog = _plaintextDialog;
    _plaintextDialog = null;
    if (dialog?.isActive == true) dialog!.navigator?.removeRoute(dialog);
    if (mounted) setState(_revealedNotes.clear);
  }

  @override
  void dispose() {
    UserRootKeySession.generation.removeListener(_clearPlaintext);
    WidgetsBinding.instance.removeObserver(this);
    _plaintextGeneration++;
    _revealedNotes.clear();
    super.dispose();
  }

  static const _gold = Color(0xFFC9A84C);
  static const _bg = Color(0xFF0A0A0A);

  Future<void> _showAddNoteDialog(BuildContext context) async {
    final uid = _firestore.currentUserId;
    final generation = _plaintextGeneration;
    if (uid == null ||
        !_isCurrent(uid, generation) ||
        _plaintextDialog != null) {
      return;
    }
    final titleCtrl = TextEditingController();
    final contentCtrl = TextEditingController();
    _titleDraft = titleCtrl;
    _contentDraft = contentCtrl;
    bool isSaving = false;

    final route = DialogRoute<void>(
      context: context,
      barrierDismissible: false,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          backgroundColor: _bg,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(20),
            side: const BorderSide(color: Colors.white12),
          ),
          title: Text(
            'Create Secure Note',
            style: GoogleFonts.oxanium(
                color: Colors.white, fontWeight: FontWeight.bold),
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Note Title',
                    style: TextStyle(color: Colors.white70, fontSize: 13)),
                const SizedBox(height: 8),
                TextField(
                  controller: titleCtrl,
                  autocorrect: false,
                  enableSuggestions: false,
                  style: const TextStyle(color: Colors.white),
                  decoration: InputDecoration(
                    hintText: 'e.g. Secret Seed Phrase, Personal Log',
                    hintStyle: const TextStyle(color: Colors.white24),
                    filled: true,
                    fillColor: Colors.white.withOpacity(0.05),
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: BorderSide.none),
                  ),
                ),
                const SizedBox(height: 16),
                const Text('Note Content',
                    style: TextStyle(color: Colors.white70, fontSize: 13)),
                const SizedBox(height: 8),
                TextField(
                  controller: contentCtrl,
                  autocorrect: false,
                  enableSuggestions: false,
                  style: const TextStyle(color: Colors.white),
                  maxLines: 6,
                  decoration: InputDecoration(
                    hintText: 'Enter note content...',
                    hintStyle: const TextStyle(color: Colors.white24),
                    filled: true,
                    fillColor: Colors.white.withOpacity(0.05),
                    border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: BorderSide.none),
                  ),
                ),
                const SizedBox(height: 24),
                GradientButton(
                  text: 'Encrypt & Save Note',
                  isLoading: isSaving,
                  onPressed: () async {
                    if (titleCtrl.text.isEmpty || contentCtrl.text.isEmpty) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(
                            content: Text('Please fill in all fields'),
                            backgroundColor: Colors.redAccent),
                      );
                      return;
                    }

                    setDialogState(() => isSaving = true);

                    try {
                      if (!_isCurrent(uid, generation)) return;
                      final rootDEK = await unlockUserVault(context, uid);
                      if (!_isCurrent(uid, generation) || !context.mounted) {
                        return;
                      }
                      if (rootDEK == null || rootDEK.isEmpty) {
                        throw StateError('Unlock the vault key before saving.');
                      }
                      final helper = PersonalVaultCryptoHelper(_crypto);
                      final encrypted = {
                        'encryptedTitle': helper.encryptFieldV2(
                            titleCtrl.text.trim(), rootDEK),
                        'encryptedContent': helper.encryptFieldV2(
                            contentCtrl.text.trim(), rootDEK),
                        'cryptoVersion': 2,
                        'createdAt': FieldValue.serverTimestamp(),
                      };
                      await FirebaseFirestore.instance
                          .collection('users')
                          .doc(uid)
                          .collection('notes')
                          .add(encrypted);
                      if (!_isCurrent(uid, generation) || !context.mounted) {
                        return;
                      }
                      titleCtrl.clear();
                      contentCtrl.clear();
                      final messenger = ScaffoldMessenger.of(context);
                      Navigator.pop(context);
                      messenger.showSnackBar(const SnackBar(
                        content: Text('Note encrypted and saved successfully!'),
                        backgroundColor: Colors.greenAccent,
                      ));
                    } catch (_) {
                      if (!_isCurrent(uid, generation) || !context.mounted) {
                        return;
                      }
                      setDialogState(() => isSaving = false);
                      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
                        content: Text('Could not save the encrypted note.'),
                        backgroundColor: Colors.redAccent,
                      ));
                    }
                  },
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child:
                  const Text('Cancel', style: TextStyle(color: Colors.white54)),
            ),
          ],
        ),
      ),
    );
    try {
      await _showPlaintextDialog(context, route);
    } finally {
      if (identical(_titleDraft, titleCtrl)) {
        _titleDraft = null;
        _contentDraft = null;
      }
      titleCtrl.dispose();
      contentCtrl.dispose();
    }
  }

  Future<void> _showPlaintextDialog(
      BuildContext context, DialogRoute<void> route) async {
    _plaintextDialog = route;
    Navigator.of(context, rootNavigator: true).push(route);
    await route.completed;
    if (identical(_plaintextDialog, route)) _plaintextDialog = null;
  }

  void _showNoteDetails(
      BuildContext context, String title, String decryptedContent) {
    if (_plaintextDialog != null) return;
    final route = DialogRoute<void>(
      context: context,
      builder: (context) => AlertDialog(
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
                style: const TextStyle(
                    color: Colors.white, fontSize: 15, height: 1.5),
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
      ),
    );
    _showPlaintextDialog(context, route);
  }

  @override
  Widget build(BuildContext context) {
    final Widget content = StreamBuilder<QuerySnapshot>(
      stream: _firestore.getNoteEntries(),
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator(color: _gold));
        }

        if (!snapshot.hasData || snapshot.data!.docs.isEmpty) {
          return Center(
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Icon(Icons.note_alt_outlined,
                    size: 72, color: Colors.white24),
                const SizedBox(height: 16),
                Text(
                  'No Secure Notes Stored',
                  style: GoogleFonts.oxanium(
                      color: Colors.white,
                      fontSize: 20,
                      fontWeight: FontWeight.bold),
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
                    padding: const EdgeInsets.symmetric(
                        horizontal: 24, vertical: 12),
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: () => _showAddNoteDialog(context),
                  icon: const Icon(Icons.add),
                  label: const Text('Add Note',
                      style: TextStyle(fontWeight: FontWeight.bold)),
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
                    style: GoogleFonts.oxanium(
                        color: Colors.white,
                        fontSize: 24,
                        fontWeight: FontWeight.bold),
                  ),
                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _gold,
                      foregroundColor: _bg,
                      padding: const EdgeInsets.symmetric(
                          horizontal: 16, vertical: 10),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12)),
                    ),
                    onPressed: () => _showAddNoteDialog(context),
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('Add Note',
                        style: TextStyle(fontWeight: FontWeight.bold)),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              const Text(
                  'AES-256 encrypted notes. Tap a note card to decrypt and view details.',
                  style: TextStyle(color: Colors.white54, fontSize: 13)),
              const SizedBox(height: 24),
              ListView.separated(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                itemCount: docs.length,
                separatorBuilder: (context, index) =>
                    const SizedBox(height: 16),
                itemBuilder: (context, index) {
                  final doc = docs[index];
                  final revealed = _revealedNotes[doc.id];
                  final isRevealed = revealed != null;
                  final decTitle = revealed?['encryptedTitle'] ?? '';
                  final decContent = revealed?['encryptedContent'] ?? '';

                  Future<Map<String, String>?> readNote() async {
                    final uid = _firestore.currentUserId;
                    final generation = _plaintextGeneration;
                    if (uid == null || !_isCurrent(uid, generation)) {
                      return null;
                    }
                    try {
                      final root = await unlockUserVault(context, uid);
                      if (root == null || !_isCurrent(uid, generation)) {
                        return null;
                      }
                      final values = await readAndMigratePersonalRecord(
                        doc.reference
                            as DocumentReference<Map<String, dynamic>>,
                        uid: uid,
                        rootDEK: root,
                        fields: const {
                          'title': 'encryptedTitle',
                          'content': 'encryptedContent'
                        },
                      );
                      return _isCurrent(uid, generation) ? values : null;
                    } catch (_) {
                      if (_isCurrent(uid, generation) && context.mounted) {
                        ScaffoldMessenger.of(context)
                            .showSnackBar(const SnackBar(
                          content: Text(
                              'Could not read this note. Its stored copy was preserved.'),
                        ));
                      }
                      return null;
                    }
                  }

                  return GlassContainer(
                    padding: const EdgeInsets.symmetric(
                        horizontal: 16, vertical: 12),
                    child: ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.note_alt_outlined,
                          color: _gold, size: 28),
                      title: Text(
                        isRevealed ? decTitle : '••••••••••••',
                        style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.bold,
                            fontSize: 16),
                      ),
                      subtitle: Padding(
                        padding: const EdgeInsets.only(top: 6.0),
                        child: Text(
                          isRevealed
                              ? decContent
                              : '••••••••••••••••••••••••••••••••',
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
                              isRevealed
                                  ? Icons.visibility_off
                                  : Icons.visibility,
                              color: Colors.white54,
                            ),
                            onPressed: () async {
                              if (isRevealed) {
                                setState(() {
                                  _revealedNotes.remove(doc.id);
                                });
                              } else {
                                final note = await readNote();
                                if (note != null && mounted) {
                                  setState(() => _revealedNotes[doc.id] = note);
                                }
                              }
                            },
                          ),
                          IconButton(
                            icon: const Icon(Icons.delete_outline,
                                color: Colors.redAccent),
                            onPressed: () async {
                              final confirm = await showDialog<bool>(
                                context: context,
                                builder: (ctx) => AlertDialog(
                                  backgroundColor: _bg,
                                  shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(20),
                                      side: const BorderSide(
                                          color: Colors.white12)),
                                  title: const Text('Delete Note',
                                      style: TextStyle(
                                          color: Colors.white,
                                          fontWeight: FontWeight.bold)),
                                  content: const Text(
                                      'Are you sure you want to permanently delete this note?',
                                      style: TextStyle(color: Colors.white70)),
                                  actions: [
                                    TextButton(
                                        onPressed: () =>
                                            Navigator.pop(ctx, false),
                                        child: const Text('Cancel',
                                            style: TextStyle(
                                                color: Colors.white54))),
                                    TextButton(
                                      onPressed: () => Navigator.pop(ctx, true),
                                      child: const Text('Delete',
                                          style: TextStyle(
                                              color: Colors.redAccent,
                                              fontWeight: FontWeight.bold)),
                                    ),
                                  ],
                                ),
                              );

                              if (confirm == true) {
                                await _firestore.deleteNoteEntry(doc.id);
                                if (!mounted) return;
                                // ignore: use_build_context_synchronously
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(content: Text('Note deleted')),
                                );
                              }
                            },
                          ),
                        ],
                      ),
                      onTap: () async {
                        final note = await readNote();
                        if (note != null && context.mounted) {
                          _showNoteDetails(context, note['encryptedTitle']!,
                              note['encryptedContent']!);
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
        title: Text('Secure Notes',
            style: GoogleFonts.oxanium(
                color: Colors.white, fontWeight: FontWeight.bold)),
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: Colors.white),
          onPressed: () => Navigator.pop(context),
        ),
      ),
      body: AnimatedBackground(child: content),
    );
  }
}
