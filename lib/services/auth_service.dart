import 'package:firebase_auth/firebase_auth.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:flutter/foundation.dart' show kIsWeb, debugPrint;
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/totp_service.dart';
import 'package:cryptaf/services/provider_staging.dart';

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

class AccountSecurityException implements Exception {
  const AccountSecurityException(this.code, this.message);

  final String code;
  final String message;

  @override
  String toString() => '$message ($code)';
}

Future<String?> resolveAccountSecondFactor({
  required Map<String, dynamic>? profile,
  required Map<String, dynamic>? policy,
  required String? providerFactor,
  required Future<bool> Function() hasEnrolledFactor,
  required String Function(String) openLegacySeed,
}) async {
  if (profile == null) {
    throw const AccountSecurityException(
        'profile-missing', 'Your account security profile could not be found.');
  }
  if (policy?.containsKey('enforceProviderMfa') == true &&
      policy!['enforceProviderMfa'] is! bool) {
    throw const AccountSecurityException(
        'policy-invalid', 'Your account security policy needs attention.');
  }
  final hasProviderTotp = providerFactor == 'totp';
  if (!hasProviderTotp &&
      (policy?['enforceProviderMfa'] == true || await hasEnrolledFactor())) {
    throw const AccountSecurityException('provider-factor-required',
        'Sign in again with your enrolled Firebase authenticator.');
  }

  final bool requiresLegacyTotp;
  try {
    requiresLegacyTotp = TOTPService.requiresLegacyTotp(profile);
  } on FormatException {
    throw const AccountSecurityException('legacy-factor-invalid',
        'Your legacy authenticator settings need attention.');
  }
  if (!requiresLegacyTotp || hasProviderTotp) return null;

  final encryptedSeed = profile['totpSecret'];
  if (encryptedSeed is! String || encryptedSeed.isEmpty) {
    throw const AccountSecurityException('legacy-factor-missing',
        'Your account requires a legacy authenticator, but its setup could not be verified.');
  }
  return openLegacySeed(encryptedSeed);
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

  /// Reads both server documents before admitting the session.
  Future<String?> readLegacyTotpSeed(User user) async {
    void checkSession() {
      if (_auth.currentUser?.uid != user.uid) {
        throw const AccountSecurityException('account-changed',
            'The authenticated account changed. Sign in again.');
      }
    }

    Future<Map<String, dynamic>?> readSettings(
      DocumentReference<Map<String, dynamic>> doc,
      String setting,
    ) async {
      try {
        final snapshot = await doc.get(const GetOptions(source: Source.server));
        checkSession();
        if (snapshot.metadata.isFromCache ||
            snapshot.metadata.hasPendingWrites) {
          throw AccountSecurityException('$setting-not-confirmed',
              'Your account security settings have not synced. Try again.');
        }
        return snapshot.data();
      } on FirebaseException catch (error) {
        throw AccountSecurityException(
            '$setting-${error.code}',
            error.code == 'permission-denied'
                ? 'Firestore denied access to your account security settings. Sign in again or contact support.'
                : 'Could not read your account security settings from Firestore. Check your connection and try again.');
      }
    }

    checkSession();
    final profile =
        FirebaseFirestore.instance.collection('users').doc(user.uid);
    final data = await readSettings(profile, 'profile');
    final policy = await readSettings(
        profile.collection('privateInheritanceKeys').doc('cutoverPolicy'),
        'cutover-policy');
    final String? providerFactor;
    try {
      final token = await user.getIdTokenResult();
      final claim = token.claims?['firebase'];
      final factor = claim is Map ? claim['sign_in_second_factor'] : null;
      providerFactor = factor is String ? factor : null;
    } on FirebaseAuthException {
      throw const AccountSecurityException('provider-token-unavailable',
          'Could not verify your Firebase session. Sign in again.');
    }
    checkSession();

    final result = await resolveAccountSecondFactor(
      profile: data,
      policy: policy,
      providerFactor: providerFactor,
      hasEnrolledFactor: () async {
        try {
          return (await user.multiFactor.getEnrolledFactors()).isNotEmpty;
        } on Object {
          throw const AccountSecurityException(
              'provider-enrollment-unavailable',
              'Could not verify your Firebase authenticator enrollment. Sign in again.');
        }
      },
      openLegacySeed: (ciphertext) {
        if (isProviderStaging) {
          throw const AccountSecurityException(
              'legacy-factor-review-unavailable',
              'This account uses a legacy authenticator. Use the original Cryptaf site for this account. Use a new review account on the preview.');
        }
        try {
          return TOTPService()
              .openLegacySeed(ciphertext, CryptoService().masterAppKey);
        } on Object {
          throw const AccountSecurityException('legacy-factor-unreadable',
              'Your legacy authenticator could not be unlocked.');
        }
      },
    );
    checkSession();
    return result;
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
