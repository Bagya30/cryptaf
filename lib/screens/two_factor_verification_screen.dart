import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cryptaf/widgets/animated_background.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';

class TwoFactorVerificationScreen extends StatefulWidget {
  final Future<bool> Function(String code) verify;
  final VoidCallback onVerified;
  final VoidCallback onCancel;

  const TwoFactorVerificationScreen({
    super.key,
    required this.verify,
    required this.onVerified,
    required this.onCancel,
  });

  static Future<User?> resolveProviderChallenge(
    BuildContext context,
    FirebaseAuthMultiFactorException error,
  ) async {
    final hints =
        error.resolver.hints.whereType<TotpMultiFactorInfo>().toList();
    if (hints.isEmpty) {
      throw FirebaseAuthException(code: 'unsupported-second-factor');
    }
    final factor = hints.length == 1
        ? hints.single
        : await showDialog<TotpMultiFactorInfo>(
            context: context,
            builder: (context) => SimpleDialog(
              title: const Text('Choose an authenticator'),
              children: [
                for (final (index, hint) in hints.indexed)
                  SimpleDialogOption(
                    onPressed: () => Navigator.pop(context, hint),
                    child:
                        Text(hint.displayName ?? 'Authenticator ${index + 1}'),
                  ),
              ],
            ),
          );
    if (factor == null || !context.mounted) return null;

    User? verifiedUser;
    return Navigator.of(context).push<User>(
      MaterialPageRoute(
        builder: (context) => TwoFactorVerificationScreen(
          verify: (code) async {
            final assertion =
                await TotpMultiFactorGenerator.getAssertionForSignIn(
                    factor.uid, code);
            try {
              final result = await error.resolver.resolveSignIn(assertion);
              verifiedUser = result.user;
              return verifiedUser != null;
            } on FirebaseAuthException catch (error) {
              if (error.code == 'invalid-verification-code') return false;
              rethrow;
            }
          },
          onVerified: () => Navigator.pop(context, verifiedUser),
          onCancel: () => Navigator.pop(context),
        ),
      ),
    );
  }

  @override
  TwoFactorVerificationScreenState createState() =>
      TwoFactorVerificationScreenState();
}

class TwoFactorVerificationScreenState
    extends State<TwoFactorVerificationScreen> {
  final TextEditingController _codeController = TextEditingController();
  bool _isLoading = false;
  String _error = '';

  @override
  void dispose() {
    _codeController.dispose();
    super.dispose();
  }

  Future<void> _verifyCode() async {
    if (_isLoading) return;
    final code = _codeController.text.trim();
    if (!RegExp(r'^[0-9]{6}$').hasMatch(code)) {
      setState(() => _error = 'Enter a 6-digit code.');
      return;
    }
    setState(() {
      _isLoading = true;
      _error = '';
    });
    try {
      final valid = await widget.verify(code);
      if (!mounted) return;
      if (valid) {
        widget.onVerified();
        return;
      }
      setState(() => _error = 'Invalid authenticator code. Please try again.');
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Could not verify the code. Return to sign-in to try again.';
      });
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      child: Scaffold(
        backgroundColor: const Color(0xFF0A0A0A),
        appBar: AppBar(
          backgroundColor: Colors.transparent,
          elevation: 0,
          leading: IconButton(
            icon: const Icon(Icons.arrow_back, color: Colors.white),
            onPressed: _isLoading ? null : widget.onCancel,
          ),
        ),
        body: AnimatedBackground(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24.0),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Container(
                    padding: const EdgeInsets.all(24),
                    decoration: BoxDecoration(
                      color: const Color(0xFFC9A84C).withOpacity(0.15),
                      shape: BoxShape.circle,
                      border: Border.all(
                          color: const Color(0xFFC9A84C).withOpacity(0.5),
                          width: 2),
                      boxShadow: [
                        BoxShadow(
                            color: const Color(0xFFC9A84C).withOpacity(0.2),
                            blurRadius: 24),
                      ],
                    ),
                    child: const Icon(Icons.security,
                        size: 64, color: Color(0xFFC9A84C)),
                  ),
                  const SizedBox(height: 24),
                  const Text(
                    'Two-Factor Authentication',
                    style: TextStyle(
                        color: Colors.white,
                        fontSize: 24,
                        fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Enter your authenticator code',
                    style: TextStyle(color: Colors.white70, fontSize: 16),
                  ),
                  const SizedBox(height: 36),
                  GlassContainer(
                    child: Column(
                      children: [
                        TextField(
                          controller: _codeController,
                          keyboardType: TextInputType.number,
                          maxLength: 6,
                          style: const TextStyle(
                              color: Colors.white,
                              fontSize: 24,
                              letterSpacing: 8),
                          textAlign: TextAlign.center,
                          decoration: InputDecoration(
                            counterText: '',
                            hintText: '000000',
                            hintStyle: const TextStyle(
                                color: Colors.white24, letterSpacing: 8),
                            filled: true,
                            fillColor: Colors.white.withOpacity(0.05),
                            border: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(16),
                              borderSide: BorderSide.none,
                            ),
                          ),
                        ),
                        if (_error.isNotEmpty) ...[
                          const SizedBox(height: 16),
                          Text(_error,
                              style: const TextStyle(
                                  color: Colors.redAccent, fontSize: 14)),
                        ],
                        const SizedBox(height: 24),
                        GradientButton(
                          text: 'Verify & Proceed',
                          isLoading: _isLoading,
                          onPressed: _verifyCode,
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
