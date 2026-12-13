import 'package:firebase_auth/firebase_auth.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:flutter/foundation.dart' show kIsWeb, debugPrint;
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/totp_service.dart';

String googleSignInErrorMessage(Object failure) {
  if (failure is FirebaseAuthException) {
    switch (failure.code) {
      case 'unauthorized-domain':
        return 'This website is not authorized for Google sign-in. Use email sign-in or contact Cryptaf support.';
      case 'popup-blocked':
        return 'Allow pop-ups for this website and try Google sign-in again.';
      case 'popup-closed-by-user':
      case 'cancelled-popup-request':
        return 'Google sign-in was cancelled.';
      case 'account-exists-with-different-credential':
        return 'Sign in using your existing method, then link Google in account settings.';
      case 'operation-not-allowed':
        return 'Google sign-in is unavailable. Sign in with email instead.';
      case 'network-request-failed':
        return 'Could not reach Google sign-in. Check your connection and try again.';
    }
  }
  return 'Could not complete Google sign-in. Try again.';
}

class AuthService {
  final FirebaseAuth _auth = FirebaseAuth.instance;

  Future<UserCredential?> signInWithGoogle() async {
    if (kIsWeb) {
      return _auth.signInWithPopup(GoogleAuthProvider()..addScope('email'));
    }
    final credential = await _selectGoogleCredential();
    return credential == null ? null : _auth.signInWithCredential(credential);
  }

  Future<OAuthCredential?> _selectGoogleCredential() async {
    final googleUser = await GoogleSignIn().signIn();
    if (googleUser == null) return null;
    final googleAuth = await googleUser.authentication;
    return GoogleAuthProvider.credential(
      accessToken: googleAuth.accessToken,
      idToken: googleAuth.idToken,
    );
  }

  Future<void> linkGoogleAccountPassword(
    User user,
    String password, {
    required Future<User?> Function(FirebaseAuthMultiFactorException)
        resolveChallenge,
  }) async {
    final email = user.email;
    if (email == null ||
        email.isEmpty ||
        !user.emailVerified ||
        !user.providerData.any((p) => p.providerId == 'google.com') ||
        user.providerData.any((p) => p.providerId == 'password')) {
      throw FirebaseAuthException(code: 'password-link-unavailable');
    }
    if (_auth.currentUser?.uid != user.uid) {
      throw FirebaseAuthException(code: 'user-mismatch');
    }

    User? reauthenticated;
    try {
      if (kIsWeb) {
        final provider = GoogleAuthProvider()
          ..addScope('email')
          ..setCustomParameters({'prompt': 'select_account'});
        reauthenticated = (await user.reauthenticateWithPopup(provider)).user;
      } else {
        final credential = await _selectGoogleCredential();
        if (credential == null) {
          throw FirebaseAuthException(code: 'popup-closed-by-user');
        }
        reauthenticated =
            (await user.reauthenticateWithCredential(credential)).user;
      }
    } on FirebaseAuthMultiFactorException catch (challenge) {
      final verified = await resolveChallenge(challenge);
      if (verified == null) {
        throw FirebaseAuthException(code: 'popup-closed-by-user');
      }
      reauthenticated = verified;
    }

    final current = _auth.currentUser;
    if (reauthenticated?.uid != user.uid ||
        current == null ||
        current.uid != user.uid ||
        current.email != email ||
        !current.emailVerified) {
      throw FirebaseAuthException(code: 'user-mismatch');
    }
    final linked = await current.linkWithCredential(
      EmailAuthProvider.credential(email: email, password: password),
    );
    if (linked.user?.uid != user.uid || _auth.currentUser?.uid != user.uid) {
      throw FirebaseAuthException(code: 'user-mismatch');
    }
  }

  Future<User?> signInWithEmailAndPassword(
      String email, String password) async {
    try {
      final result = await _auth.signInWithEmailAndPassword(
          email: email, password: password);
      return result.user;
    } on FirebaseAuthMultiFactorException {
      rethrow;
    } on FirebaseAuthException catch (error) {
      if (const {'invalid-credential', 'wrong-password', 'user-not-found'}
          .contains(error.code)) {
        return null;
      }
      rethrow;
    }
  }

  /// Reads server-backed settings before showing the legacy factor prompt.
  Future<String?> readLegacyTotpSeed(User user) async {
    final snapshot = await FirebaseFirestore.instance
        .collection('users')
        .doc(user.uid)
        .get(const GetOptions(source: Source.server));
    if (_auth.currentUser?.uid != user.uid ||
        snapshot.metadata.hasPendingWrites) {
      throw StateError('Sign-in settings could not be verified.');
    }
    final data = snapshot.data();
    final requiresLegacyTotp = TOTPService.requiresLegacyTotp(data);
    final token = await user.getIdTokenResult();
    final firebaseClaims = token.claims?['firebase'];
    final hasProviderTotp = firebaseClaims is Map &&
        firebaseClaims['sign_in_second_factor'] == 'totp';
    if (!hasProviderTotp &&
        (await user.multiFactor.getEnrolledFactors()).isNotEmpty) {
      throw StateError('Sign in again with your enrolled authenticator.');
    }
    if (_auth.currentUser?.uid != user.uid) {
      throw StateError('The authenticated account changed.');
    }

    if (!requiresLegacyTotp || hasProviderTotp) return null;
    final encryptedSeed = data!['totpSecret'];
    if (encryptedSeed is! String || encryptedSeed.isEmpty) {
      throw const FormatException('Your authenticator setup is unavailable.');
    }
    return TOTPService()
        .openLegacySeed(encryptedSeed, CryptoService().masterAppKey);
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

  Future<void> sendPasswordResetEmail(String email) async {
    try {
      await _auth.sendPasswordResetEmail(email: email);
    } on FirebaseAuthException catch (error) {
      if (error.code != 'user-not-found') rethrow;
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
