import 'package:cryptaf/screens/emergency_profile_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:cryptaf/services/inactivity_timer_service.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/foundation.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:cryptaf/screens/login_screen.dart';
import 'package:cryptaf/screens/dashboard_screen.dart';
import 'package:cryptaf/screens/email_verification_screen.dart';
import 'package:cryptaf/screens/two_factor_verification_screen.dart';
import 'package:cryptaf/services/totp_service.dart';
import 'package:cryptaf/services/auth_service.dart';
import 'package:cryptaf/services/provider_staging.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:cryptaf/screens/splash_screen.dart';

import 'package:cryptaf/screens/nominee_portal_screen.dart';
import 'package:firebase_crashlytics/firebase_crashlytics.dart';
import 'package:firebase_performance/firebase_performance.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'dart:ui';
import 'package:cryptaf/services/firestore_service.dart';
import 'dart:async';
import 'package:cryptaf/services/user_key_service.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:cryptaf/web_url_stub.dart' if (dart.library.html) 'dart:html'
    as html;

bool _isLocalFirebaseEmulatorHost(String host) {
  if (host == 'localhost') return true;
  if (!RegExp(r'^\d{1,3}(?:\.\d{1,3}){3}$').hasMatch(host)) return false;
  final parts = host.split('.').map(int.parse).toList();
  final first = parts[0];
  final second = parts[1];
  return parts.every((part) => part <= 255) &&
      (first == 127 ||
          first == 10 ||
          (first == 172 && second >= 16 && second <= 31) ||
          (first == 192 && second == 168));
}

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SemanticsBinding.instance.ensureSemantics();
  if (isProviderStaging && (useFirebaseEmulator || !kIsWeb)) {
    throw StateError('Provider staging requires an isolated Flutter Web build.');
  }
  if (!isProviderStaging) {
    // Load environment config. NOTE: .env is a dotfile and gets ignored by
    // Firebase Hosting's "**/.*" rule, so it never reaches the server.
    // app_config.txt is the non-dotfile copy that Firebase DOES deploy.
    bool envLoaded = false;
    try {
      await dotenv.load(fileName: 'app_config.txt');
      envLoaded = true;
      debugPrint('[ENV] Loaded from app_config.txt. '
          'Keys: ${dotenv.env.keys.toList()}');
    } catch (e1) {
      debugPrint('[ENV] app_config.txt FAILED: $e1');
      // Fallback: try .env (works on Android/iOS, blocked on web by Firebase)
      try {
        await dotenv.load(fileName: '.env');
        envLoaded = true;
        debugPrint('[ENV] Loaded from .env. '
            'Keys: ${dotenv.env.keys.toList()}');
      } catch (e2) {
        debugPrint('[ENV] .env ALSO FAILED: $e2');
        // Last resort: try the assets/ prefix path
        try {
          await dotenv.load(fileName: 'assets/.env');
          envLoaded = true;
          debugPrint('[ENV] Loaded from assets/.env. '
              'Keys: ${dotenv.env.keys.toList()}');
        } catch (e3) {
          debugPrint('[ENV] ALL env load attempts failed. '
              'Last error: $e3. App will run without credentials.');
        }
      }
    }
    if (!envLoaded) {
      debugPrint('[ENV] WARNING: No env file loaded. '
          'Cloudinary uploads will fail.');
    }
  }

  try {
    if (isProviderStaging) {
      final options = stagingFirebaseOptions(
        projectId: const String.fromEnvironment('CRYPTAF_STAGING_PROJECT'),
        apiKey: const String.fromEnvironment('CRYPTAF_STAGING_API_KEY'),
        appId: const String.fromEnvironment('CRYPTAF_STAGING_APP_ID'),
        messagingSenderId:
            const String.fromEnvironment('CRYPTAF_STAGING_SENDER_ID'),
      );
      final app = await Firebase.initializeApp(options: options);
      if (app.options.projectId != options.projectId ||
          app.options.appId != options.appId ||
          app.options.apiKey != options.apiKey ||
          app.options.authDomain != options.authDomain) {
        throw StateError('Active Firebase target does not match staging.');
      }
    } else if (useFirebaseEmulator) {
      const project =
          String.fromEnvironment('FIREBASE_EMULATOR_PROJECT', defaultValue: 'demo-cryptaf');
      const host =
          String.fromEnvironment('FIREBASE_EMULATOR_HOST', defaultValue: 'localhost');
      const authPort = int.fromEnvironment('FIREBASE_AUTH_EMULATOR_PORT', defaultValue: 9099);
      const firestorePort = int.fromEnvironment('FIRESTORE_EMULATOR_PORT', defaultValue: 8080);
      if (!RegExp(r'^demo-cryptaf(?:-[a-z0-9]+)*$').hasMatch(project) ||
          !_isLocalFirebaseEmulatorHost(host) ||
          authPort < 1 || authPort > 65535 ||
          firestorePort < 1 || firestorePort > 65535 || authPort == firestorePort) {
        throw StateError('Use a Cryptaf demo project and distinct local emulator ports.');
      }
      await Firebase.initializeApp(
        options: const FirebaseOptions(
          apiKey: 'demo-api-key',
          authDomain: '$project.firebaseapp.com',
          projectId: project,
          storageBucket: '$project.appspot.com',
          messagingSenderId: '000000000000',
          appId: '1:000000000000:web:democryptaf',
        ),
      );
      await FirebaseAuth.instance.useAuthEmulator(host, authPort);
      FirebaseFirestore.instance.useFirestoreEmulator(host, firestorePort);
      debugPrint('[FIREBASE] Connected to local emulators ($project)');
      await AuthService().validateCurrentSession();
    } else if (kIsWeb) {
      await Firebase.initializeApp(
        options: const FirebaseOptions(
          apiKey: 'AIzaSyBmY13cGGOTJf-20YOGgB8SMONnscYzWDQ',
          authDomain: 'cryptaf-36296.firebaseapp.com',
          projectId: 'cryptaf-36296',
          storageBucket: 'cryptaf-36296.firebasestorage.app',
          messagingSenderId: '482809286288',
          appId: '1:482809286288:web:86b2ec852e51ab87a3d215',
          measurementId: 'G-302JBTTKRV',
        ),
      );
    } else {
      await Firebase.initializeApp(
        options: FirebaseOptions(
          apiKey: dotenv.env['FIREBASE_API_KEY'] ?? '',
          appId: dotenv.env['FIREBASE_APP_ID_ANDROID'] ?? '',
          messagingSenderId: dotenv.env['FIREBASE_MESSAGING_SENDER_ID'] ?? '',
          projectId: dotenv.env['FIREBASE_PROJECT_ID'] ?? '',
          storageBucket: dotenv.env['FIREBASE_STORAGE_BUCKET'] ?? '',
        ),
      );
    }
  } catch (e) {
    if (!allowLegacyProviderSideEffects) rethrow;
    debugPrint("Firebase initialization error: $e");
  }

  // Initialize Firebase Performance
  if (!kIsWeb && !useFirebaseEmulator) {
    try {
      FirebasePerformance.instance.setPerformanceCollectionEnabled(true);
    } catch (e) {
      debugPrint("Firebase Performance initialization error: $e");
    }
  }

  // Initialize Firebase Crashlytics for non-web platforms
  if (!kIsWeb && !useFirebaseEmulator) {
    FlutterError.onError = (errorDetails) {
      FirebaseCrashlytics.instance.recordFlutterFatalError(errorDetails);
    };
    PlatformDispatcher.instance.onError = (error, stack) {
      FirebaseCrashlytics.instance.recordError(error, stack, fatal: true);
      return true;
    };
  }

  runApp(const CryptafApp());
}

class CryptafApp extends StatefulWidget {
  const CryptafApp({super.key});
  static CryptafAppState? of(BuildContext context) =>
      context.findAncestorStateOfType<CryptafAppState>();

  @override
  State<CryptafApp> createState() => CryptafAppState();
}

class CryptafAppState extends State<CryptafApp> with WidgetsBindingObserver {
  String _initialRoute = '/';
  Timer? _activityTimer;
  StreamSubscription<User?>? _keySessionSubscription;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    HardwareKeyboard.instance.addHandler(_handleKeyInput);
    if (Firebase.apps.isNotEmpty) {
      var previousUid = FirebaseAuth.instance.currentUser?.uid;
      _keySessionSubscription = FirebaseAuth.instance.authStateChanges().listen((user) {
        if (user?.uid != previousUid || user == null) {
          UserRootKeySession.clear();
        }
        previousUid = user?.uid;
      });
    }
    FirestoreService().updateLastActive();
    _activityTimer = Timer.periodic(const Duration(minutes: 30), (_) {
      FirestoreService().updateLastActive();
    });
    if (kIsWeb) {
      final currentUrl = html.window.location.href;
      if (currentUrl.contains('/emergency/')) {
        final rawUid = currentUrl
            .split('/emergency/')
            .last
            .split('?')
            .first
            .split('#')
            .first
            .split('/')
            .first;
        if (rawUid.isNotEmpty) {
          _initialRoute = '/emergency/$rawUid';
        }

      } else if (currentUrl.contains('/nominee-access')) {
        final uri = Uri.parse(currentUrl);
        final vaultOwner = uri.queryParameters['vaultOwner'];
        if (vaultOwner != null && vaultOwner.isNotEmpty) {
          _initialRoute = '/nominee-access?vaultOwner=$vaultOwner';
        } else {
          _initialRoute = '/nominee-access';
        }
      }
    }
  }

  bool _handleKeyInput(KeyEvent event) {
    InactivityTimerService().reset();
    return false;
  }

  @override
  void dispose() {
    HardwareKeyboard.instance.removeHandler(_handleKeyInput);
    _activityTimer?.cancel();
    _keySessionSubscription?.cancel();
    UserRootKeySession.clear();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) async {
    if (state == AppLifecycleState.resumed) {
      await FirestoreService().updateLastActive();
    }
  }

  @override
  Widget build(BuildContext context) {
    final darkTheme = ThemeData(
      brightness: Brightness.dark,
      scaffoldBackgroundColor: const Color(0xFF0A0A0A),
      cardColor: const Color(0xFF111111),
      primaryColor: const Color(0xFF0A0A0A),
      colorScheme: ColorScheme.fromSwatch(brightness: Brightness.dark).copyWith(
        surface: const Color(0xFF0A0A0A),
        secondary: const Color(0xFFC9A84C), // Antique Gold Accent
      ),
      textTheme:
          GoogleFonts.oxaniumTextTheme(Theme.of(context).textTheme).apply(
        bodyColor: Colors.white,
        displayColor: Colors.white,
      ),
      textSelectionTheme: TextSelectionThemeData(
        cursorColor: const Color(0xFFC9A84C),
        selectionColor: const Color(0xFFC9A84C).withOpacity(0.3),
        selectionHandleColor: const Color(0xFFC9A84C),
      ),
      pageTransitionsTheme: const PageTransitionsTheme(
        builders: <TargetPlatform, PageTransitionsBuilder>{
          TargetPlatform.android: FadePageTransitionsBuilder(),
          TargetPlatform.iOS: FadePageTransitionsBuilder(),
          TargetPlatform.windows: FadePageTransitionsBuilder(),
          TargetPlatform.macOS: FadePageTransitionsBuilder(),
          TargetPlatform.linux: FadePageTransitionsBuilder(),
        },
      ),
    );

    return MaterialApp(
      title: 'Cryptaf',
      debugShowCheckedModeBanner: false,
      showSemanticsDebugger: false,
      initialRoute: _initialRoute,
      theme: darkTheme,
      navigatorObservers: [ActivityObserver()],
      builder: (context, child) {
        return Listener(
          behavior: HitTestBehavior.translucent,
          onPointerDown: (_) => InactivityTimerService().reset(),
          onPointerMove: (_) => InactivityTimerService().reset(),
          onPointerUp: (_) => InactivityTimerService().reset(),
          onPointerHover: (_) => InactivityTimerService().reset(),
          onPointerPanZoomUpdate: (_) => InactivityTimerService().reset(),
          child: child ?? const SizedBox.shrink(),
        );
      },
      onGenerateRoute: (settings) {
        final path = settings.name;

        if (path != null && path.startsWith('/emergency/')) {
          final uid = path.replaceFirst('/emergency/', '');
          return MaterialPageRoute(
            builder: (context) => EmergencyProfileScreen(userId: uid),
          );
        }
        if (path != null &&
            (path == '/nominee-access' || path.startsWith('/nominee-access'))) {
          String? vaultOwnerId;
          if (path.contains('?')) {
            final uri = Uri.parse(path);
            vaultOwnerId = uri.queryParameters['vaultOwner'];
          }
          return MaterialPageRoute(
            builder: (context) =>
                NomineePortalScreen(vaultOwnerId: vaultOwnerId),
          );
        }
        return MaterialPageRoute(builder: (context) => const SplashScreen());
      },
    );
  }
}

class AuthenticationWrapper extends StatefulWidget {
  final bool checkInactivity;
  const AuthenticationWrapper({super.key, this.checkInactivity = true});

  @override
  State<AuthenticationWrapper> createState() => _AuthenticationWrapperState();
}

class _AuthenticationWrapperState extends State<AuthenticationWrapper> {
  final AuthService _auth = AuthService();
  late Future<(User?, String?)> _verification;
  bool _verifiedLegacyTotp = false;
  String? _loginMessage;
  static const int _thresholdMs = 3600000;

  @override
  void initState() {
    super.initState();
    _verification = _verifyRememberedSession();
  }

  Future<(User?, String?)> _verifyRememberedSession() async {
    // Wait for Firebase to restore persisted authentication on a cold start.
    final initialUser = await _auth.user.first;
    if (initialUser == null || !await _auth.validateCurrentSession()) {
      return (null, null);
    }
    final user = _auth.currentUser;
    if (user == null || initialUser.uid != user.uid) return (null, null);

    final prefs = await SharedPreferences.getInstance();
    final lastActive = prefs.getInt('local_last_active') ?? 0;
    final now = DateTime.now().millisecondsSinceEpoch;
    if (widget.checkInactivity && lastActive > 0 && (now - lastActive) > _thresholdMs) {
      await _auth.signOut();
      _loginMessage = 'Session expired due to inactivity. Please sign in again.';
      return (null, null);
    }
    if (!user.emailVerified) return (user, null);
    return (user, await _auth.readLegacyTotpSeed(user));
  }

  Future<void> _returnToSignIn() async {
    await _auth.signOut();
    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (_) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<(User?, String?)>(
      future: _verification,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return Scaffold(
            body: Center(
              child: CircularProgressIndicator(
                color: Theme.of(context).colorScheme.secondary,
              ),
            ),
          );
        }
        if (snapshot.hasError) {
          return Scaffold(
            body: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(snapshot.error is AccountSecurityException ? snapshot.error.toString() : 'Could not verify your account security settings.'),
                  TextButton(
                    onPressed: () => setState(() {
                      _verification = _verifyRememberedSession();
                    }),
                    child: const Text('Retry'),
                  ),
                  TextButton(
                    onPressed: _returnToSignIn,
                    child: const Text('Sign Out'),
                  ),
                ],
              ),
            ),
          );
        }

        final (user, seed) = snapshot.requireData;
        if (user == null || _auth.currentUser?.uid != user.uid) {
          return LoginScreen(message: _loginMessage);
        }
        if (!user.emailVerified) {
          return EmailVerificationScreen(email: user.email ?? '');
        }
        if (seed != null && !_verifiedLegacyTotp) {
          return TwoFactorVerificationScreen(
            verify: (code) async =>
                _auth.currentUser?.uid == user.uid &&
                TOTPService().verifyTOTP(seed, code),
            onVerified: () => setState(() => _verifiedLegacyTotp = true),
            onCancel: _returnToSignIn,
          );
        }
        return const DashboardScreen();
      },
    );
  }
}

class FadePageTransitionsBuilder extends PageTransitionsBuilder {
  const FadePageTransitionsBuilder();
  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    return FadeTransition(opacity: animation, child: child);
  }
}

class GoldShimmerText extends StatefulWidget {
  final String text;
  final TextStyle? style;
  const GoldShimmerText({super.key, required this.text, this.style});

  @override
  State<GoldShimmerText> createState() => GoldShimmerTextState();
}

class GoldShimmerTextState extends State<GoldShimmerText>
    with SingleTickerProviderStateMixin {
  late AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller =
        AnimationController(vsync: this, duration: const Duration(seconds: 3))
          ..repeat();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, child) {
        return ShaderMask(
          shaderCallback: (bounds) {
            return LinearGradient(
              colors: const [
                Color(0xFFC9A84C),
                Colors.white,
                Color(0xFFC9A84C),
              ],
              stops: const [0.0, 0.5, 1.0],
              begin: Alignment(-2.0 + (_controller.value * 4.0), 0.0),
              end: Alignment(0.0 + (_controller.value * 4.0), 0.0),
            ).createShader(bounds);
          },
          child: Text(
            widget.text,
            style: widget.style?.copyWith(color: Colors.white) ??
                const TextStyle(color: Colors.white),
          ),
        );
      },
    );
  }
}



class ActivityObserver extends NavigatorObserver {
  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    super.didPush(route, previousRoute);
    FirestoreService().updateLastActive();
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    super.didPop(route, previousRoute);
    FirestoreService().updateLastActive();
  }
}
