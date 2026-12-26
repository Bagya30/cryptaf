import 'package:flutter/material.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_animate/flutter_animate.dart';
import '../services/crypto_service.dart';
import '../services/caller_session.dart';
import '../widgets/animated_background.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'dart:async';

enum PinConfigState {
  loading,
  unconfigured,
  configuredReadable,
  configuredUnreadable,
  unavailable,
}

class PinLockScreen extends StatefulWidget {
  final VoidCallback? onUnlocked;
  final FirebaseFirestore? firestore;
  final FirebaseAuth? auth;
  final CryptoService? crypto;
  final String? masterKeyOverride;
  final Future<DocumentSnapshot<Map<String, dynamic>>> Function(String uid)? pinDocLoader;

  const PinLockScreen({
    super.key,
    this.onUnlocked,
    this.firestore,
    this.auth,
    this.crypto,
    this.masterKeyOverride,
    this.pinDocLoader,
  });

  @override
  PinLockScreenState createState() => PinLockScreenState();
}

class PinLockScreenState extends State<PinLockScreen> {
  String enteredPin = '';
  bool hasError = false;
  bool isChecking = false;
  String? savedPin;
  bool hasCustomPin = false;
  PinConfigState _pinState = PinConfigState.loading;
  bool _isRetrying = false;
  late final CallerSession _session;
  String? _loadedUid;
  int? _loadedGeneration;

  bool get _canEnterPin => _pinState == PinConfigState.configuredReadable &&
      _loadedGeneration != null &&
      _session.isCurrent(_loadedUid, _loadedGeneration!) &&
      !isChecking && lockoutEndTime == null;

  void _invalidatePin() {
    if (!mounted) return;
    setState(() {
      savedPin = null;
      enteredPin = '';
      hasCustomPin = false;
      isChecking = false;
      hasError = false;
      _loadedUid = null;
      _loadedGeneration = null;
      _pinState = PinConfigState.unavailable;
    });
  }

  int failedAttempts = 0;
  DateTime? lockoutEndTime;
  Timer? lockoutTimer;
  String lockoutTimerText = '';

  @override
  void initState() {
    super.initState();
    _session = CallerSession(widget.auth ?? FirebaseAuth.instance, _invalidatePin);
    _loadSavedPin();
    _checkLockoutStatus();
  }

  @override
  void dispose() {
    _session.dispose();
    lockoutTimer?.cancel();
    savedPin = null;
    enteredPin = '';
    super.dispose();
  }

  Future<void> _checkLockoutStatus() async {
    final prefs = await SharedPreferences.getInstance();
    if (!mounted) return;
    final lockoutTimeMs = prefs.getInt('pin_lockout_time');
    if (lockoutTimeMs != null) {
      final endTime = DateTime.fromMillisecondsSinceEpoch(lockoutTimeMs);
      if (endTime.isAfter(DateTime.now())) {
        setState(() {
          lockoutEndTime = endTime;
        });
        _startLockoutCountdown();
      } else {
        await prefs.remove('pin_lockout_time');
      }
    }
  }

  void _startLockoutCountdown() {
    lockoutTimer?.cancel();
    _updateLockoutTimerText();
    lockoutTimer = Timer.periodic(const Duration(seconds: 1), (timer) async {
      if (lockoutEndTime == null) {
        timer.cancel();
        return;
      }
      final remaining = lockoutEndTime!.difference(DateTime.now());
      if (remaining.isNegative || remaining.inSeconds <= 0) {
        timer.cancel();
        final prefs = await SharedPreferences.getInstance();
        await prefs.remove('pin_lockout_time');
        if (!mounted) return;
        setState(() {
          lockoutEndTime = null;
          failedAttempts = 0;
          lockoutTimerText = '';
        });
      } else {
        _updateLockoutTimerText();
      }
    });
  }

  void _updateLockoutTimerText() {
    if (lockoutEndTime == null) return;
    final remaining = lockoutEndTime!.difference(DateTime.now());
    final minutes = remaining.inMinutes;
    final seconds = remaining.inSeconds % 60;
    setState(() {
      lockoutTimerText = "Too many attempts. Try again in ${minutes.toString().padLeft(1, '0')}:${seconds.toString().padLeft(2, '0')}";
    });
  }

  Future<void> _loadSavedPin() async {
    if (_isRetrying || !mounted) return;
    final uid = _session.uid;
    final generation = _session.generation;
    _isRetrying = true;
    setState(() {
      savedPin = null;
      enteredPin = '';
      hasCustomPin = false;
      isChecking = false;
      hasError = false;
      _loadedUid = null;
      _loadedGeneration = null;
      _pinState = PinConfigState.loading;
    });
    try {
      if (uid == null) {
        _invalidatePin();
        return;
      }
      final doc = widget.pinDocLoader != null
          ? await widget.pinDocLoader!(uid)
          : await (widget.firestore ?? FirebaseFirestore.instance)
              .collection('users').doc(uid).get(const GetOptions(source: Source.server));
      if (!mounted || !_session.isCurrent(uid, generation)) return;
      if (doc.reference.path != 'users/$uid' || doc.metadata.isFromCache) {
        throw StateError('PIN record unavailable');
      }
      final encPin = doc.data()?['vaultPin'];
      if (encPin == null || encPin == '') {
        _pinState = PinConfigState.unconfigured;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No PIN set. Please set a PIN in Security Settings.')),
        );
        Navigator.pop(context);
        return;
      }
      hasCustomPin = true;
      _pinState = PinConfigState.configuredUnreadable;
      final crypto = widget.crypto ?? CryptoService();
      final key = widget.masterKeyOverride ?? crypto.masterAppKey;
      final pin = crypto.decryptString(encPin as String, key);
      if (!RegExp(r'^\d{4}$').hasMatch(pin)) return;
      savedPin = pin;
      _loadedUid = uid;
      _loadedGeneration = generation;
      _pinState = PinConfigState.configuredReadable;
    } catch (_) {
      if (!mounted || !_session.isCurrent(uid, generation)) return;
      savedPin = null;
      hasCustomPin = true;
      if (_pinState != PinConfigState.configuredUnreadable) {
        _pinState = PinConfigState.unavailable;
      }
    } finally {
      _isRetrying = false;
      if (mounted) setState(() {});
    }
  }

  Future<void> _verifyPin() async {
    if (enteredPin.length != 4 || !_canEnterPin) return;
    final uid = _loadedUid;
    final generation = _loadedGeneration!;
    setState(() {
      isChecking = true;
      hasError = false;
    });

    await Future.delayed(const Duration(milliseconds: 300)); // slight delay for smooth UX

    if (!mounted || !_session.isCurrent(uid, generation) ||
        _loadedGeneration != generation ||
        _pinState != PinConfigState.configuredReadable) return;

    if (enteredPin == savedPin) {
      if (mounted) {
        setState(() {
          failedAttempts = 0;
        });
        widget.onUnlocked?.call();
        Navigator.pop(context);
      }
    } else {
      if (mounted) {
        final newAttempts = failedAttempts + 1;
        setState(() {
          failedAttempts = newAttempts;
          hasError = true;
          enteredPin = '';
          isChecking = false;
        });

        if (newAttempts >= 3) {
          final endTime = DateTime.now().add(const Duration(minutes: 5));
          final prefs = await SharedPreferences.getInstance();
          await prefs.setInt('pin_lockout_time', endTime.millisecondsSinceEpoch);
          if (!mounted) return;
          setState(() {
            lockoutEndTime = endTime;
          });
          _startLockoutCountdown();
        }
      }
    }
  }

  void _onDigitTap(String digit) {
    if (!_canEnterPin) return;
    if (enteredPin.length < 4 && !isChecking) {
      setState(() {
        enteredPin += digit;
        hasError = false;
      });
      if (enteredPin.length == 4) {
        _verifyPin();
      }
    }
  }

  void _onBackspaceTap() {
    if (!_canEnterPin) return;
    if (enteredPin.isNotEmpty && !isChecking) {
      setState(() {
        enteredPin = enteredPin.substring(0, enteredPin.length - 1);
        hasError = false;
      });
    }
  }


  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false, // Prevent dismissing with back button
      child: Scaffold(
        backgroundColor: const Color(0xFF0A0A0A),
        body: AnimatedBackground(
          child: SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(vertical: 24),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const SizedBox(height: 16),
                  const Icon(Icons.lock_outline, size: 64, color: Color(0xFFC9A84C)),
                const SizedBox(height: 16),
                const Text(
                  'Enter your vault PIN',
                  style: TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                Text(
                  _pinState == PinConfigState.loading
                      ? 'Loading PIN configuration'
                      : _pinState == PinConfigState.unavailable
                          ? 'PIN configuration unavailable'
                          : _pinState == PinConfigState.configuredUnreadable
                              ? 'PIN configuration unreadable'
                              : 'Enter your 4-digit security PIN',
                  style: const TextStyle(color: Colors.white54, fontSize: 14),
                ),
                if (_pinState == PinConfigState.unavailable || _pinState == PinConfigState.loading)
                  TextButton(
                    onPressed: _isRetrying ? null : _loadSavedPin,
                    child: const Text('Retry', style: TextStyle(color: Color(0xFFC9A84C))),
                  ),
                const SizedBox(height: 48),

                // PIN Dots
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: List.generate(4, (index) {
                    final isEntered = index < enteredPin.length;
                    return Container(
                      margin: const EdgeInsets.symmetric(horizontal: 12),
                      width: 20,
                      height: 20,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: isEntered ? const Color(0xFFC9A84C) : Colors.white.withOpacity(0.1),
                        border: Border.all(color: isEntered ? const Color(0xFFC9A84C) : Colors.white24, width: 2),
                        boxShadow: isEntered ? [const BoxShadow(color: Color(0xFFC9A84C), blurRadius: 10)] : null,
                      ),
                    );
                  }),
                ).animate(target: hasError ? 1 : 0).shake(duration: 400.ms, hz: 6),

                if (lockoutEndTime != null) ...[
                  const SizedBox(height: 16),
                  Text(lockoutTimerText, style: const TextStyle(color: Colors.redAccent, fontSize: 14, fontWeight: FontWeight.bold)),
                ] else if (hasError) ...[
                  const SizedBox(height: 16),
                  const Text('Incorrect PIN. Please try again.', style: TextStyle(color: Colors.redAccent, fontSize: 13)),
                ] else ...[
                  const SizedBox(height: 29),
                ],

                const SizedBox(height: 24),

                // Number Pad
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 32),
                  child: Column(
                    children: [
                      _buildNumberRow(['1', '2', '3']),
                      const SizedBox(height: 16),
                      _buildNumberRow(['4', '5', '6']),
                      const SizedBox(height: 16),
                      _buildNumberRow(['7', '8', '9']),
                      const SizedBox(height: 16),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                        children: [
                          const SizedBox(width: 75),
                          _buildNumberButton('0'),
                          _buildPadButton(
                            semanticLabel: 'Backspace',
                            child: const Icon(Icons.backspace_outlined, color: Colors.white54, size: 24),
                            onTap: _onBackspaceTap,
                          ),
                        ],
                      ),
                    ],
                  ),
                ),

                const SizedBox(height: 40),
                const SizedBox(height: 24),
              ],
            ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildNumberRow(List<String> digits) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceEvenly,
      children: digits.map((d) => _buildNumberButton(d)).toList(),
    );
  }

  Widget _buildNumberButton(String digit) {
    return _buildPadButton(
      semanticLabel: 'Digit $digit',
      child: Text(digit, style: const TextStyle(color: Colors.white, fontSize: 28, fontWeight: FontWeight.bold)),
      onTap: () => _onDigitTap(digit),
    );
  }

  Widget _buildPadButton({required Widget child, required VoidCallback onTap, String? semanticLabel}) {
    final isDisabled = !_canEnterPin;
    return Semantics(
      button: true,
      enabled: !isDisabled,
      label: semanticLabel,
      excludeSemantics: true,
      onTap: isDisabled ? null : onTap,
      child: Container(
      width: 75,
      height: 75,
      margin: const EdgeInsets.symmetric(horizontal: 10),
      child: Material(
        color: isDisabled ? Colors.white.withOpacity(0.01) : Colors.white.withOpacity(0.05),
        shape: const CircleBorder(),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: isDisabled ? null : onTap,
          splashColor: const Color(0xFFC9A84C).withOpacity(0.3),
          highlightColor: const Color(0xFFC9A84C).withOpacity(0.1),
          child: Opacity(
            opacity: isDisabled ? 0.3 : 1.0,
            child: Center(child: child),
          ),
        ),
      ),
    ),
    );
  }
}
