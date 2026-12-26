import 'dart:async';
import 'package:firebase_auth/firebase_auth.dart';

/// Invalidates caller operations whenever the observed authentication session
/// changes, including sign-out and sign-in to the same UID.
class CallerSession {
  CallerSession(this.auth, this.onChanged) {
    _uid = auth.currentUser?.uid;
    _subscription = auth.authStateChanges().listen((user) {
      if (_disposed) return;
      final uid = user?.uid;
      if (_firstEvent && uid == _uid) {
        _firstEvent = false;
        return;
      }
      _firstEvent = false;
      _uid = uid;
      _generation++;
      onChanged();
    }, onError: (Object error) {
      if (_disposed) return;
      _firstEvent = false;
      _uid = null;
      _generation++;
      onChanged();
    });
  }

  final FirebaseAuth auth;
  final void Function() onChanged;
  late final StreamSubscription<User?> _subscription;
  String? _uid;
  int _generation = 0;
  bool _firstEvent = true;
  bool _disposed = false;

  String? get uid => _uid == auth.currentUser?.uid ? _uid : null;
  int get generation => _generation;

  bool isCurrent(String? uid, int generation) =>
      !_disposed && uid != null && uid == this.uid && generation == _generation;

  void dispose() {
    _disposed = true;
    _generation++;
    unawaited(_subscription.cancel());
  }
}
