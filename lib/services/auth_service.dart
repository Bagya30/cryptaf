import 'package:firebase_auth/firebase_auth.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:flutter/foundation.dart' show kIsWeb, debugPrint;

class AuthService {
  final FirebaseAuth _auth = FirebaseAuth.instance;

  // Sign in with Google
  Future<User?> signInWithGoogle() async {
    try {
      if (kIsWeb) {
        final GoogleAuthProvider googleProvider = GoogleAuthProvider();
        googleProvider.addScope('email');
        final UserCredential result =
            await _auth.signInWithPopup(googleProvider);
        return result.user;
      } else {
        final GoogleSignIn googleSignIn = GoogleSignIn();
        final GoogleSignInAccount? googleUser = await googleSignIn.signIn();
        if (googleUser == null) return null;
        final GoogleSignInAuthentication googleAuth =
            await googleUser.authentication;
        final OAuthCredential credential = GoogleAuthProvider.credential(
          accessToken: googleAuth.accessToken,
          idToken: googleAuth.idToken,
        );
        final UserCredential result =
            await _auth.signInWithCredential(credential);
        return result.user;
      }
    } catch (e) {
      debugPrint('Google sign in error: $e');
      return null;
    }
  }

  // Sign in with email and password
  Future<User?> signInWithEmailAndPassword(
      String email, String password) async {
    try {
      UserCredential result = await _auth.signInWithEmailAndPassword(
          email: email, password: password);
      return result.user;
    } catch (e) {
      debugPrint(e.toString());
      return null;
    }
  }

  // Register with email and password
  Future<User?> registerWithEmailAndPassword(
      String email, String password) async {
    try {
      UserCredential result = await _auth.createUserWithEmailAndPassword(
          email: email, password: password);
      return result.user;
    } catch (e) {
      debugPrint(e.toString());
      return null;
    }
  }

  // Sign out
  Future<void> signOut() async {
    try {
      return await _auth.signOut();
    } catch (e) {
      debugPrint(e.toString());
      return;
    }
  }

  // Auth state changes stream
  Stream<User?> get user {
    return _auth.authStateChanges();
  }

  // Get current user
  User? get currentUser => _auth.currentUser;

  static const Set<String> _invalidSessionCodes = {
    'invalid-refresh-token',
    'user-token-expired',
    'user-not-found',
    'user-disabled',
    'invalid-user-token',
    'token-expired',
  };

  static bool isInvalidSessionError(Object error) {
    if (error is FirebaseAuthException) {
      final code = error.code.toLowerCase();
      if (_invalidSessionCodes.contains(code)) return true;
    }
    final msg = error.toString().toLowerCase();
    return msg.contains('invalid-refresh-token') ||
        msg.contains('user-token-expired') ||
        msg.contains('invalid-user-token') ||
        msg.contains('user-not-found');
  }

  /// Validates any persisted Firebase Auth session by forcing a token refresh
  /// and user reload. Clears stale sessions (e.g. after emulator restart)
  /// and returns false when the session is invalid.
  Future<bool> validateCurrentSession() async {
    final user = _auth.currentUser;
    if (user == null) return false;
    try {
      await user.getIdToken(true);
      await user.reload();
      return true;
    } catch (e) {
      if (isInvalidSessionError(e)) {
        debugPrint('[AUTH] Clearing invalid persisted session: $e');
        await signOut();
        return false;
      }
      return true;
    }
  }

  // Update display name
  Future<void> updateDisplayName(String name) async {
    try {
      await _auth.currentUser?.updateDisplayName(name);
      await _auth.currentUser?.reload();
    } catch (e) {
      debugPrint(e.toString());
    }
  }

  // Send password reset email
  Future<void> sendPasswordResetEmail(String email) async {
    try {
      await _auth.sendPasswordResetEmail(email: email);
    } catch (e) {
      debugPrint(e.toString());
      rethrow;
    }
  }

  // Delete account
  Future<void> deleteAccount() async {
    try {
      await _auth.currentUser?.delete();
    } catch (e) {
      debugPrint(e.toString());
      rethrow;
    }
  }
}
