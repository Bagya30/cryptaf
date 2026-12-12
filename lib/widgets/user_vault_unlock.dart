import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/services/user_key_service.dart';
import 'package:cryptaf/services/user_root_key_access.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

Future<({String uid, String key})?> unlockVaultForFileUpload(
    BuildContext context) async {
  final uid = FirebaseAuth.instance.currentUser?.uid;
  if (uid == null) return null;
  final key = await unlockUserVault(context, uid);
  return key == null ? null : (uid: uid, key: key);
}

Future<String?> unlockUserVault(BuildContext context, String uid,
    {bool allowEnrollment = true}) async {
  if (FirebaseAuth.instance.currentUser?.uid != uid) return null;
  final generation = UserRootKeySession.generation.value;
  bool sessionIsCurrent() =>
      FirebaseAuth.instance.currentUser?.uid == uid &&
      UserRootKeySession.generation.value == generation;
  final unlocked = UserRootKeySession.getUnlockedKey(uid);
  if (unlocked != null) return unlocked;

  final db = FirebaseFirestore.instance;
  final ref = db.doc('users/$uid/privateInheritanceKeys/rootBundle');
  try {
    final snapshot = await ref.get(const GetOptions(source: Source.server));
    if (!context.mounted || !sessionIsCurrent()) {
      return null;
    }

    if (snapshot.metadata.hasPendingWrites) {
      throw StateError('Vault key changes are still pending.');
    }
    final existing = snapshot.data();
    if (snapshot.exists && existing == null) {
      throw StateError('Missing data in the existing vault key bundle.');
    }
    if (!snapshot.exists && !allowEnrollment) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('The key for this file is unavailable.')),
      );
      return null;
    }
    final phrase =
        snapshot.exists ? null : UserKeyService().generateRecoveryPhrase();
    final result = await showDialog<String>(
      context: context,
      builder: (context) => _VaultUnlockDialog(
        existing: existing,
        enrollmentRecovery: phrase,
        createOnly: (data) => db.runTransaction((transaction) async {
          if (!sessionIsCurrent()) {
            throw StateError('Vault session changed.');
          }
          final current = await transaction.get(ref);
          if (!sessionIsCurrent()) throw StateError('Vault session changed.');
          if (current.exists) {
            throw StateError('A vault key bundle already exists.');
          }
          transaction
              .set(ref, {...data, 'enrolledAt': FieldValue.serverTimestamp()});
        }),
      ),
    );
    if (result != null && context.mounted && sessionIsCurrent()) {
      UserRootKeySession.setUnlockedKey(uid, result);
      return result;
    }
  } catch (_) {
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content:
                Text('Could not load your vault key. Try again when online.')),
      );
    }
  }
  return null;
}

class _VaultUnlockDialog extends StatefulWidget {
  const _VaultUnlockDialog({
    required this.existing,
    required this.enrollmentRecovery,
    required this.createOnly,
  });

  final Map<String, dynamic>? existing;
  final String? enrollmentRecovery;
  final Future<void> Function(Map<String, dynamic>) createOnly;

  @override
  State<_VaultUnlockDialog> createState() => _VaultUnlockDialogState();
}

class _VaultUnlockDialogState extends State<_VaultUnlockDialog> {
  final _secret = TextEditingController();
  bool _useRecovery = false;
  bool _confirmed = false;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _secret.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final root = await UserRootKeyAccess().open(
        existing: widget.existing,
        secret: _useRecovery ? _secret.text.trim() : _secret.text,
        useRecovery: _useRecovery,
        enrollmentRecovery: widget.enrollmentRecovery,
        recoveryAcknowledged: _confirmed,
        createOnly: widget.createOnly,
      );
      if (mounted) Navigator.pop(context, root);
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = widget.existing == null
              ? 'Setup could not be confirmed. Reopen this screen before trying again.'
              : 'This vault could not be unlocked with the information provided.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final phrase = widget.enrollmentRecovery;
    return AlertDialog(
      title: Text(
          phrase == null ? 'Unlock personal vault' : 'Set up personal vault'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (phrase != null) ...[
              const Text(
                  'Set a vault passphrase of at least 12 characters. Store this recovery phrase offline before continuing.'),
              const SizedBox(height: 8),
              SelectableText(phrase),
              CheckboxListTile(
                title: const Text('I have stored this phrase offline'),
                value: _confirmed,
                onChanged: _busy
                    ? null
                    : (value) => setState(() => _confirmed = value ?? false),
              ),
            ] else
              CheckboxListTile(
                title: const Text('Use recovery phrase'),
                value: _useRecovery,
                onChanged: _busy
                    ? null
                    : (value) {
                        _secret.clear();
                        setState(() => _useRecovery = value ?? false);
                      },
              ),
            TextField(
              controller: _secret,
              enabled: !_busy,
              obscureText: true,
              autocorrect: false,
              enableSuggestions: false,
              decoration: InputDecoration(
                labelText:
                    _useRecovery ? 'Recovery phrase' : 'Vault passphrase',
                errorText: _error,
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
            onPressed: _busy ? null : () => Navigator.pop(context),
            child: const Text('Cancel')),
        TextButton(
          onPressed: _busy || (phrase != null && !_confirmed) ? null : _submit,
          child: Text(phrase == null ? 'Unlock' : 'Set up'),
        ),
      ],
    );
  }
}
