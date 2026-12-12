import 'dart:convert';
import 'package:cryptaf/services/inactivity_timer_service.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:http/http.dart' as http;
import 'package:cryptaf/services/auth_service.dart';
import 'package:cryptaf/services/firestore_service.dart';
import 'package:cryptaf/screens/signup_screen.dart';
import 'package:cryptaf/screens/dashboard_screen.dart';
import 'package:cryptaf/screens/setup_wizard_screen.dart';

import 'package:cryptaf/screens/two_factor_verification_screen.dart';
import 'package:cryptaf/services/notification_service.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cryptaf/screens/email_verification_screen.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:google_fonts/google_fonts.dart';

class LoginScreen extends StatefulWidget {
  final String? message;
  const LoginScreen({super.key, this.message});

  @override
  LoginScreenState createState() => LoginScreenState();
}

class LoginScreenState extends State<LoginScreen> {
  final AuthService _auth = AuthService();
  final _formKey = GlobalKey<FormState>();

  String email = '';
  String password = '';
  String error = '';
  bool _isLoading = false;
  bool _obscurePassword = true;

  @override
  void initState() {
    super.initState();
    InactivityTimerService().stop();
    if (widget.message != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(widget.message!),
            backgroundColor: const Color(0xFFC9A84C),
            duration: const Duration(seconds: 5),
          ),
        );
      });
    }
  }

  Future<void> _handleGoogleSignIn() async {
    setState(() => _isLoading = true);
    User? user;
    try {
      user = await _auth.signInWithGoogle();
    } catch (e) {
      if (mounted) {
        setState(() {
          _isLoading = false;
          error = 'Google Sign-In error: $e';
        });
      }
      return;
    }

    if (user == null) {
      if (mounted) {
        setState(() {
          _isLoading = false;
          error = 'Google Sign-In canceled or failed.';
        });
      }
      return;
    }

    try {
      // Check if user document already exists in Firestore
      final doc = await FirebaseFirestore.instance
          .collection('users')
          .doc(user.uid)
          .get();
      if (!doc.exists) {
        // First time Google Signup: generate recovery key
        final crypto = CryptoService();
        final recoveryKey = crypto.generate24WordRecoveryKey();
        final encryptedRecoveryKey =
            crypto.encryptString(recoveryKey, crypto.masterAppKey);

        await FirebaseFirestore.instance.collection('users').doc(user.uid).set({
          'email': user.email,
          'createdAt': FieldValue.serverTimestamp(),
          'twoFactorEnabled': false,
          'biometricsEnabled': false,
          'recoveryKey': encryptedRecoveryKey,
        }, SetOptions(merge: true));

        if (mounted) {
          setState(() => _isLoading = false);
          // Show recovery key dialog
          showDialog(
            context: context,
            barrierDismissible: false,
            builder: (context) => AlertDialog(
              backgroundColor: const Color(0xFF0A0A0A),
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(20),
                  side: const BorderSide(color: Colors.white12)),
              title: const Row(
                children: [
                  Icon(Icons.warning_amber_rounded,
                      color: Colors.orangeAccent, size: 28),
                  SizedBox(width: 10),
                  Text('Save Vault Password Reset Phrase',
                      style: TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.bold,
                          fontSize: 18)),
                ],
              ),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Store these words securely. Use them within the app to reset your vault password if you forget it while still logged in. This does NOT work if you are logged out or locked out of your account.',
                    style: TextStyle(
                        color: Colors.white70, fontSize: 14, height: 1.4),
                  ),
                  const SizedBox(height: 20),
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: const Color(0xFFC9A84C).withOpacity(0.1),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                          color: const Color(0xFFC9A84C).withOpacity(0.3)),
                    ),
                    child: SelectableText(
                      recoveryKey,
                      style: const TextStyle(
                          color: Color(0xFFC9A84C),
                          fontSize: 15,
                          fontWeight: FontWeight.bold,
                          letterSpacing: 0.5,
                          height: 1.5),
                    ),
                  ),
                ],
              ),
              actions: [
                TextButton(
                  onPressed: () async {
                    Navigator.pop(context); // close dialog
                    await _navigateAfterGoogleSignIn(user!);
                  },
                  child: const Text('I Have Saved It Securely',
                      style: TextStyle(
                          color: Color(0xFFC9A84C),
                          fontWeight: FontWeight.bold)),
                ),
              ],
            ),
          );
        }
      } else {
        if (mounted) {
          setState(() => _isLoading = false);
          await _navigateAfterGoogleSignIn(user);
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _isLoading = false;
          error = 'Firestore Init error: $e';
        });
      }
    }
  }

  bool _requiresLegacyTotp(Map<String, dynamic>? profile) =>
      profile?.containsKey('twoFactorEnabled') == true &&
      profile?['twoFactorEnabled'] != false;

  Future<void> _navigateAfterGoogleSignIn(User user) async {
    if (user.emailVerified) {
      try {
        final profile = await FirebaseFirestore.instance
            .collection('users')
            .doc(user.uid)
            .get(const GetOptions(source: Source.server));
        if (!mounted || FirebaseAuth.instance.currentUser?.uid != user.uid) return;
        final data = profile.data();
        if (_requiresLegacyTotp(data)) {
          final secret = data?['totpSecret'];
          await _handlePostLogin(user.uid, user.email ?? '', true,
              secret is String ? secret : null);
          return;
        }
        Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (_) => const DashboardScreen()),
          (route) => false,
        );
      } catch (_) {
        if (FirebaseAuth.instance.currentUser?.uid == user.uid) {
          await FirebaseAuth.instance.signOut();
        }
        if (mounted) {
          setState(() {
            _isLoading = false;
            error = 'Could not verify your sign-in settings. Try again when online.';
          });
        }
      }
    } else {
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(
            builder: (_) => EmailVerificationScreen(email: user.email ?? '')),
        (route) => false,
      );
    }
  }

  InputDecoration _inputDecoration(String hint, IconData icon) {
    return InputDecoration(
      hintText: hint,
      hintStyle: const TextStyle(color: Colors.white38),
      filled: true,
      fillColor: Colors.white.withOpacity(0.03),
      contentPadding: const EdgeInsets.symmetric(vertical: 16),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: Colors.transparent),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: Colors.white12),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: Color(0xFFC9A84C), width: 1.5),
      ),
      prefixIcon: Icon(icon, color: Colors.white54, size: 22),
    );
  }

  Future<void> _sendLockoutEmail(String userEmail) async {
    try {
      await http
          .post(
            Uri.parse('https://api.emailjs.com/api/v1.0/email/send'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'service_id': dotenv.env['EMAILJS_SERVICE_ID'] ?? '',
              'template_id': dotenv.env['EMAILJS_TEMPLATE_ID_DEFAULT'] ?? '',
              'user_id': dotenv.env['EMAILJS_USER_ID'] ?? '',
              'template_params': {
                'email': userEmail,
                'passcode':
                    'BRUTE FORCE LOCKOUT ALERT: 5 failed login attempts detected. Your account has been temporarily locked for 30 minutes for security.',
                'time': '30 minutes',
              },
            }),
          )
          .timeout(const Duration(seconds: 15));
    } catch (e) {
      debugPrint('Failed to send lockout email: $e');
    }
  }



  Future<void> _sendLoginAlertEmail(String userEmail) async {
    try {
      final now = DateTime.now();
      final timeStr =
          '${now.hour}:${now.minute.toString().padLeft(2, '0')} on ${now.day}/${now.month}/${now.year}';
      final message =
          "New login detected on your Cryptaf account. Time: $timeStr. If this wasn't you, change your password immediately.";

      await http
          .post(
            Uri.parse('https://api.emailjs.com/api/v1.0/email/send'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'service_id': dotenv.env['EMAILJS_SERVICE_ID'] ?? '',
              'template_id': dotenv.env['EMAILJS_TEMPLATE_ID_ALERT'] ?? '',
              'user_id': dotenv.env['EMAILJS_USER_ID'] ?? '',
              'template_params': {
                'email': userEmail,
                'time': timeStr,
                'message': message,
                'passcode': message,
              },
            }),
          )
          .timeout(const Duration(seconds: 15));
    } catch (e) {
      debugPrint('Failed to send login alert email: $e');
    }
  }

  Future<void> _sendSuspiciousLoginEmail(
      String userEmail, String ip, String timeStr) async {
    try {
      final message =
          "New device or location detected on your Cryptaf account. IP: $ip. Time: $timeStr. If this wasn't you, secure your account immediately.";

      await http
          .post(
            Uri.parse('https://api.emailjs.com/api/v1.0/email/send'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'service_id': dotenv.env['EMAILJS_SERVICE_ID'] ?? '',
              'template_id': dotenv.env['EMAILJS_TEMPLATE_ID_ALERT'] ?? '',
              'user_id': dotenv.env['EMAILJS_USER_ID'] ?? '',
              'template_params': {
                'email': userEmail,
                'time': timeStr,
                'message': message,
                'passcode': message,
              },
            }),
          )
          .timeout(const Duration(seconds: 15));
    } catch (e) {
      debugPrint('Failed to send suspicious login email: $e');
    }
  }

  Future<void> _handlePostLogin(String uid, String userEmail,
      bool twoFactorEnabled, String? encryptedSecret) async {
    if (twoFactorEnabled && (encryptedSecret == null || encryptedSecret.isEmpty)) {
      await FirebaseAuth.instance.signOut();
      if (mounted) {
        setState(() {
          _isLoading = false;
          error = 'Your authenticator setup is unavailable. Contact support to recover access.';
        });
      }
      return;
    }

    String ipAddress = 'Unknown IP';
    try {
      final res = await http
          .get(Uri.parse('https://api.ipify.org?format=json'))
          .timeout(const Duration(seconds: 5));
      if (res.statusCode == 200) {
        ipAddress = jsonDecode(res.body)['ip'] ?? 'Unknown IP';
      }
    } catch (e) {
      debugPrint('Failed to fetch IP: $e');
    }

    const String deviceInfo =
        kIsWeb ? 'Web Browser (Flutter Web)' : 'Mobile Client';

    final userDocRef = FirebaseFirestore.instance.collection('users').doc(uid);
    final userDoc = await userDocRef.get();
    final data = userDoc.data() ?? {};
    final String? lastIp = data['lastIp'] as String?;

    if (lastIp != null &&
        lastIp != ipAddress &&
        lastIp != 'Unknown IP' &&
        ipAddress != 'Unknown IP') {
      final now = DateTime.now();
      final timeStr =
          '${now.hour}:${now.minute.toString().padLeft(2, '0')} on ${now.day}/${now.month}/${now.year}';
      _sendSuspiciousLoginEmail(userEmail, ipAddress, timeStr);
    }

    final sessionId = DateTime.now().millisecondsSinceEpoch.toString();
    final sessionInfo = {
      'sessionId': sessionId,
      'device': deviceInfo,
      'ip': ipAddress,
      'loginTime': Timestamp.now(),
    };

    await userDocRef.set({
      'lastIp': ipAddress,
      'forceLogoutAll': false,
      'activeSessions': FieldValue.arrayUnion([sessionInfo]),
    }, SetOptions(merge: true));

    final FirestoreService firestore = FirestoreService();
    await firestore.logActivity(
        type: 'login',
        details: 'User logged in',
        ipAddress: ipAddress,
        deviceInfo: deviceInfo);

    if (twoFactorEnabled && encryptedSecret != null) {
      if (mounted) {
        Navigator.pushReplacement(
          context,
          MaterialPageRoute(
            builder: (context) =>
                TwoFactorVerificationScreen(encryptedSecret: encryptedSecret),
          ),
        );
      }
    } else {
      if (!mounted) return;
      NotificationService().sendNotification(
        title: 'Security Alert',
        body: 'ðŸ” New login to your Cryptaf account detected.',
        context: context,
      );
      final setupProgress = await firestore.getOrVerifySetupProgress();
      final completed = setupProgress.values.where((v) => v).length == 4;
      if (mounted) {
        if (completed) {
          if (!mounted) return;
          Navigator.pushReplacement(
            context,
            MaterialPageRoute(builder: (context) => const DashboardScreen()),
          );
        } else {
          Navigator.pushReplacement(
            context,
            MaterialPageRoute(builder: (context) => const SetupWizardScreen()),
          );
        }
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFF0A0A0A),
      body: AnimatedBackground(
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding:
                  const EdgeInsets.fromLTRB(24.0, 48.0, 24.0, 40.0),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 460),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                Stack(
                  alignment: Alignment.center,
                  children: [
                    Container(
                      width: 100,
                      height: 100,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: const Color(0xFFC9A84C).withOpacity(0.5),
                          width: 2,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: const Color(0xFFC9A84C).withOpacity(0.3),
                            blurRadius: 25,
                            spreadRadius: 5,
                          ),
                        ],
                      ),
                    )
                        .animate(onPlay: (controller) => controller.repeat())
                        .rotate(duration: 4.seconds),
                    const Icon(
                      Icons.lock_outline,
                      size: 48,
                      color: Color(0xFFC9A84C),
                    )
                        .animate()
                        .scale(duration: 800.ms, curve: Curves.elasticOut),
                  ],
                ),
                const SizedBox(height: 24),
                const Column(
                  children: [
                    Text(
                      'Cryptaf',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 32,
                        fontWeight: FontWeight.w700,
                        letterSpacing: -0.5,
                      ),
                    ),
                    SizedBox(height: 8),
                    Text(
                      'Welcome back to your secure vault',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: Colors.white54, fontSize: 16),
                    ),
                  ],
                )
                    .animate(delay: 200.ms)
                    .fadeIn(duration: 600.ms, curve: Curves.easeOutCubic),
                const SizedBox(height: 40),
                GlassContainer(
                  child: Form(
                    key: _formKey,
                    child: Column(
                      children: [
                        Semantics(
                          label: 'Email Address',
                          child: TextFormField(
                            style: const TextStyle(color: Colors.white),
                            decoration: _inputDecoration(
                                'Email Address', Icons.email_outlined),
                            keyboardType: TextInputType.emailAddress,
                            validator: (val) {
                              if (val == null || val.isEmpty) {
                                return 'Enter an email';
                              }
                              final emailRegex =
                                  RegExp(r'^[\w-\.]+@([\w-]+\.)+[\w-]{2,4}$');
                              if (!emailRegex.hasMatch(val)) {
                                return 'Enter a valid email';
                              }
                              return null;
                            },
                            onChanged: (val) => setState(() => email = val),
                          ),
                        ),
                        const SizedBox(height: 16),
                        Semantics(
                          label: 'Password',
                          child: TextFormField(
                            style: const TextStyle(color: Colors.white),
                            decoration:
                                _inputDecoration('Password', Icons.lock_outline)
                                    .copyWith(
                              suffixIcon: IconButton(
                                icon: Icon(
                                  _obscurePassword
                                      ? Icons.visibility_off_outlined
                                      : Icons.visibility_outlined,
                                  color: const Color(0xFFC9A84C),
                                  size: 20,
                                ),
                                onPressed: () => setState(
                                    () => _obscurePassword = !_obscurePassword),
                              ),
                            ),
                            obscureText: _obscurePassword,
                            validator: (val) => val!.length < 6
                                ? 'Password must be 6+ characters'
                                : null,
                            onChanged: (val) => setState(() => password = val),
                          ),
                        ),
                        const SizedBox(height: 16),
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton(
                            onPressed: () => _showForgotPasswordDialog(context),
                            child: const Text(
                              'Forgot Password?',
                              style: TextStyle(
                                  color: Color(0xFFC9A84C), fontSize: 13),
                            ),
                          ),
                        ),
                        const SizedBox(height: 24),
                        Semantics(
                          label: 'Log In',
                          button: true,
                          child: GradientButton(
                            text: 'Log In',
                            isLoading: _isLoading,
                            onPressed: () async {
                              if (_formKey.currentState!.validate()) {
                                setState(() => _isLoading = true);
                                setState(
                                    () => error = ''); // Clear previous errors

                                try {
                                  final sanitizedEmail =
                                      email.toLowerCase().trim();
                                  DocumentSnapshot<Map<String, dynamic>>?
                                      attemptDoc;
                                  try {
                                    attemptDoc = await FirebaseFirestore
                                        .instance
                                        .collection('login_attempts')
                                        .doc(sanitizedEmail)
                                        .get();

                                    if (attemptDoc.exists) {
                                      final data = attemptDoc.data()!;
                                      final int lockedUntil =
                                          data['lockedUntil'] ?? 0;
                                      final now =
                                          DateTime.now().millisecondsSinceEpoch;
                                      if (now < lockedUntil) {
                                        final int remainingMinutes =
                                            ((lockedUntil - now) / 60000)
                                                .ceil();
                                        if (mounted) {
                                          setState(() {
                                            error =
                                                'Account locked due to too many failed attempts. Try again in $remainingMinutes minutes.';
                                            _isLoading = false;
                                          });
                                        }
                                        return;
                                      }
                                    }
                                  } catch (e) {
                                    debugPrint('Brute force check error: $e');
                                  }

                                  // Duress password pre-auth check removed - conflicts with Firestore's all-or-nothing document read rules under our auth-required security model. Requires a separate Firebase Auth decoy identity design to implement safely. See 2026-08-21 investigation.

                                  dynamic result;
                                  try {
                                    result =
                                        await _auth.signInWithEmailAndPassword(
                                            email, password);
                                  } catch (e) {
                                    if (mounted) {
                                      setState(() {
                                        error = 'Authentication failed: $e';
                                        _isLoading = false;
                                      });
                                    }
                                    return;
                                  }

                                  if (mounted) {
                                    if (result == null) {
                                      int attempts = 1;
                                      if (attemptDoc != null &&
                                          attemptDoc.exists) {
                                        attempts = (attemptDoc.data()?[
                                                    'failedAttempts'] ??
                                                0) +
                                            1;
                                      }
                                      int lockedUntil = 0;
                                      String errMsg =
                                          'Invalid email or password.';

                                      if (attempts >= 5) {
                                        lockedUntil = DateTime.now()
                                                .millisecondsSinceEpoch +
                                            (30 * 60 * 1000);
                                        errMsg =
                                            'Account locked for 30 minutes due to 5 failed login attempts.';
                                        _sendLockoutEmail(email);
                                      } else if (attempts >= 3) {
                                        errMsg =
                                            'Warning: $attempts failed login attempts. Account will lock after 5 fails.';
                                      }

                                      try {
                                        await FirebaseFirestore.instance
                                            .collection('login_attempts')
                                            .doc(sanitizedEmail)
                                            .set({
                                          'failedAttempts': attempts,
                                          'lockedUntil': lockedUntil,
                                        }, SetOptions(merge: true));
                                      } catch (e) {
                                        debugPrint(
                                            'Error updating login attempts: $e');
                                      }

                                      setState(() {
                                        error = errMsg;
                                        _isLoading = false;
                                      });
                                    } else {
                                      try {
                                        await FirebaseFirestore.instance
                                            .collection('login_attempts')
                                            .doc(sanitizedEmail)
                                            .set({
                                          'failedAttempts': 0,
                                          'lockedUntil': 0,
                                        }, SetOptions(merge: true));
                                      } catch (e) {
                                        debugPrint(
                                            'Error clearing login attempts: $e');
                                      }

                                      setState(() => _isLoading = false);
                                      _sendLoginAlertEmail(email);

                                      final doc = await FirebaseFirestore
                                          .instance
                                          .collection('users')
                                          .doc(result.uid)
                                          .get();
                                      final data = doc.data();
                                      final twoFactorEnabled = _requiresLegacyTotp(data);
                                      final secret = data?['totpSecret'];
                                      final String? encryptedSecret =
                                          secret is String ? secret : null;

                                      await _handlePostLogin(result.uid, email,
                                          twoFactorEnabled, encryptedSecret);
                                    }
                                  }
                                } catch (e) {
                                  debugPrint('Login process error: $e');
                                  if (mounted) {
                                    setState(() {
                                      error =
                                          'An unexpected error occurred during login. ($e)';
                                      _isLoading = false;
                                    });
                                  }
                                }
                              }
                            },
                          ),
                        ),
                        const SizedBox(height: 16),
                        const Row(
                          children: [
                            Expanded(child: Divider(color: Colors.white12)),
                            Padding(
                              padding: EdgeInsets.symmetric(horizontal: 16),
                              child: Text('OR',
                                  style: TextStyle(
                                      color: Colors.white38,
                                      fontSize: 13,
                                      fontWeight: FontWeight.bold)),
                            ),
                            Expanded(child: Divider(color: Colors.white12)),
                          ],
                        ),
                        const SizedBox(height: 16),
                        OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: Colors.white,
                            side: const BorderSide(color: Colors.white24),
                            padding: const EdgeInsets.symmetric(vertical: 16),
                            minimumSize: const Size(double.infinity, 50),
                            shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(12)),
                          ),
                          icon: const _GoogleLogoIcon(size: 20),
                          label: Text('Continue with Google',
                              style: GoogleFonts.oxanium(
                                  fontWeight: FontWeight.bold)),
                          onPressed: _isLoading ? null : _handleGoogleSignIn,
                        ),
                      ],
                    ),
                  ),
                )
                    .animate(delay: 400.ms)
                    .fadeIn(duration: 600.ms, curve: Curves.easeOutCubic)
                    .slideY(
                        begin: 0.2,
                        end: 0,
                        duration: 600.ms,
                        curve: Curves.easeOutCubic),
                if (error.isNotEmpty) ...[
                  const SizedBox(height: 16),
                  Text(
                    error,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                        color: Colors.redAccent, fontSize: 14.0),
                  ),
                ],
                const SizedBox(height: 24),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    const Text(
                      "New to Cryptaf?",
                      style: TextStyle(color: Colors.white54),
                    ),
                    TextButton(
                      child: const Text(
                        "Sign Up",
                        style: TextStyle(
                            color: Color(0xFFC9A84C),
                            fontWeight: FontWeight.w600),
                      ),
                      onPressed: () {
                        Navigator.push(
                            context,
                            MaterialPageRoute(
                                builder: (context) => const SignupScreen()));
                      },
                    ),
                  ],
                )
                    .animate(delay: 600.ms)
                    .fadeIn(duration: 600.ms, curve: Curves.easeOutCubic),
                ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _showForgotPasswordDialog(BuildContext context) {
    final TextEditingController resetEmailController = TextEditingController();
    showDialog(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: const Color(0xFF0A0A0A),
        shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: const BorderSide(color: Colors.white12)),
        title: const Text('Reset Password',
            style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Enter your email to receive a password reset link.',
                style: TextStyle(color: Colors.white70, fontSize: 14)),
            const SizedBox(height: 20),
            TextField(
              controller: resetEmailController,
              style: const TextStyle(color: Colors.white),
              decoration:
                  _inputDecoration('Email Address', Icons.email_outlined),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child:
                const Text('Cancel', style: TextStyle(color: Colors.white54)),
          ),
          TextButton(
            onPressed: () async {
              final resetEmail = resetEmailController.text.trim();
              if (resetEmail.isNotEmpty) {
                try {
                  await _auth.sendPasswordResetEmail(resetEmail);
                  if (!mounted) return;
                  // ignore: use_build_context_synchronously
                  Navigator.pop(context);
                  if (!mounted) return;
                  // ignore: use_build_context_synchronously
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                      content: Text(
                          'If an email/password account exists for $resetEmail, a password reset link has been sent. Google-only accounts must first set a password in Security Settings.'),
                      backgroundColor: const Color(0xFFC9A84C),
                    ),
                  );
                } catch (e) {
                  if (!mounted) return;
                  // ignore: use_build_context_synchronously
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                        content: Text('Error: ${e.toString()}'),
                        backgroundColor: Colors.redAccent),
                  );
                }
              }
            },
            child: const Text('Send Link',
                style: TextStyle(
                    color: Color(0xFFC9A84C), fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    );
  }
}

class _GoogleLogoIcon extends StatelessWidget {
  final double size;
  const _GoogleLogoIcon({this.size = 20});

  @override
  Widget build(BuildContext context) {
    return CustomPaint(
      size: Size.square(size),
      painter: _GoogleLogoPainter(),
    );
  }
}

class _GoogleLogoPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final double strokeWidth = size.width * 0.18;
    final Rect rect = Rect.fromLTWH(
      strokeWidth / 2,
      strokeWidth / 2,
      size.width - strokeWidth,
      size.height - strokeWidth,
    );

    final Paint paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.butt;

    // Red (top)
    paint.color = const Color(0xFFEA4335);
    canvas.drawArc(rect, -2.55, 1.85, false, paint);
    // Yellow (left)
    paint.color = const Color(0xFFFBBC05);
    canvas.drawArc(rect, 2.55, 1.18, false, paint);
    // Green (bottom)
    paint.color = const Color(0xFF34A853);
    canvas.drawArc(rect, 0.70, 1.85, false, paint);
    // Blue (right)
    paint.color = const Color(0xFF4285F4);
    canvas.drawArc(rect, -0.15, 0.90, false, paint);

    // Blue horizontal bar
    final Paint barPaint = Paint()
      ..color = const Color(0xFF4285F4)
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.butt;
    canvas.drawLine(
      Offset(size.width * 0.52, size.height * 0.5),
      Offset(size.width - strokeWidth * 0.15, size.height * 0.5),
      barPaint,
    );
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
