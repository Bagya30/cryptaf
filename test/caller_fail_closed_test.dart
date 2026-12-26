import 'dart:convert';
import 'dart:async';
import 'dart:ui' show SemanticsAction;
import 'package:flutter_quill/flutter_quill.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/totp_service.dart';
import 'package:cryptaf/screens/pin_lock_screen.dart';
import 'package:cryptaf/screens/digital_will_screen.dart';
import 'package:cryptaf/screens/two_factor_verification_screen.dart';
import 'package:cryptaf/screens/password_manager_screen.dart';
import 'package:cryptaf/screens/secure_notes_screen.dart';
import 'package:cryptaf/widgets/gradient_button.dart';

class _TestNavigatorObserver extends NavigatorObserver {
  int popCount = 0;
  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    popCount++;
    super.didPop(route, previousRoute);
  }
}

class _EncryptionFailureCrypto extends CryptoService {
  @override
  String encryptString(String text, String key) {
    throw StateError('Synthetic encryption failure');
  }
}

class _VaultPasswordTestCrypto extends CryptoService {
  static const vaultPassword = 'SyntheticVaultPassword42!';
  final List<String> verificationAttempts = [];

  @override
  Future<bool> verifyVaultPassword(String inputPassword) async {
    verificationAttempts.add(inputPassword);
    return inputPassword == vaultPassword;
  }
}

Future<void> _unlockPasswordManager(
  WidgetTester tester,
  _VaultPasswordTestCrypto crypto,
) async {
  final passwordField = find.byType(TextField);
  final unlockButton = find.text('Unlock');
  final copyButton = find.widgetWithIcon(IconButton, Icons.copy_outlined);

  expect(find.text('Unlock Password Manager'), findsOneWidget);
  expect(passwordField, findsOneWidget);
  expect(copyButton, findsNothing);
  expect(find.text('example.com'), findsNothing);

  await tester.enterText(passwordField, 'incorrect-synthetic-password');
  expect(unlockButton.hitTestable(), findsOneWidget);
  await tester.tap(unlockButton);
  await tester.pump();
  await tester.pump();
  expect(find.text('Incorrect vault password'), findsOneWidget);
  expect(copyButton, findsNothing);
  expect(find.text('example.com'), findsNothing);

  await tester.enterText(passwordField, _VaultPasswordTestCrypto.vaultPassword);
  expect(unlockButton.hitTestable(), findsOneWidget);
  await tester.tap(unlockButton);

  // Bound the wait for asynchronous verification and the fake query stream.
  for (var frame = 0;
      frame < 40 && find.text('example.com').evaluate().isEmpty;
      frame++) {
    await tester.pump(const Duration(milliseconds: 25));
  }
  expect(crypto.verificationAttempts, [
    'incorrect-synthetic-password',
    _VaultPasswordTestCrypto.vaultPassword,
  ]);
  expect(find.text('Unlock Password Manager'), findsNothing);
  expect(find.text('example.com'), findsOneWidget);
  expect(find.text('alice'), findsOneWidget);
  expect(copyButton, findsOneWidget);
  await tester.ensureVisible(copyButton);
  await tester.pump();
  expect(copyButton.hitTestable(), findsOneWidget);
}

void main() {
  final crypto = CryptoService();
  final syntheticKey = base64.encode(List<int>.generate(32, (i) => (i * 7 + 11) % 256));
  final wrongKey = base64.encode(List<int>.generate(32, (i) => (i * 13 + 3) % 256));

  group('F-01: PinLockScreen Widget Tests (Real Screen + FakeFirestore + NavigatorObserver)', () {
    testWidgets('1. Corrupted configured PIN keeps PinLockScreen mounted and does not pop', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u1', email: 'u1@test.com'));
      final encPin = crypto.encryptString('1234', syntheticKey);
      await db.collection('users').doc('u1').set({'vaultPin': encPin});

      final navObserver = _TestNavigatorObserver();
      bool unlocked = false;

      await tester.pumpWidget(MaterialApp(
        navigatorObservers: [navObserver],
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: wrongKey,
          onUnlocked: () => unlocked = true,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.byType(PinLockScreen), findsOneWidget);
      expect(navObserver.popCount, 0);
      expect(unlocked, isFalse);
    });

    testWidgets('2. Missing auth UID keeps PinLockScreen mounted and does not pop', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: false);
      final navObserver = _TestNavigatorObserver();

      await tester.pumpWidget(MaterialApp(
        navigatorObservers: [navObserver],
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.byType(PinLockScreen), findsOneWidget);
      expect(navObserver.popCount, 0);
    });

    testWidgets('3. Genuinely unconfigured PIN pops PinLockScreen via no-PIN flow', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2', email: 'u2@test.com'));
      await db.collection('users').doc('u2').set({'email': 'u2@test.com'});

      final navObserver = _TestNavigatorObserver();
      await tester.pumpWidget(MaterialApp(
        navigatorObservers: [navObserver],
        home: Builder(
          builder: (ctx) => ElevatedButton(
            onPressed: () => Navigator.push(
              ctx,
              MaterialPageRoute(
                builder: (_) => PinLockScreen(
                  firestore: db,
                  auth: auth,
                  crypto: crypto,
                  masterKeyOverride: syntheticKey,
                ),
              ),
            ),
            child: const Text('Open'),
          ),
        ),
      ));
      await tester.tap(find.text('Open'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));

      expect(navObserver.popCount, greaterThanOrEqualTo(1));
    });

    testWidgets('3b. Valid configured PIN unlocks; invalid PIN stays locked', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2b', email: 'u2b@test.com'));
      final encPin = crypto.encryptString('1234', syntheticKey);
      await db.collection('users').doc('u2b').set({'vaultPin': encPin});

      bool unlocked = false;
      await tester.pumpWidget(MaterialApp(
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          onUnlocked: () => unlocked = true,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      // Wrong PIN: 9999
      for (var i = 0; i < 4; i++) {
        await tester.ensureVisible(find.text('9'));
        await tester.tap(find.text('9'));
        await tester.pump();
      }
      await tester.pump(const Duration(milliseconds: 400));
      expect(unlocked, isFalse);
      expect(find.byType(PinLockScreen), findsOneWidget);

      // Valid PIN: 1234
      for (final d in ['1', '2', '3', '4']) {
        await tester.ensureVisible(find.text(d));
        await tester.tap(find.text(d));
        await tester.pump();
      }
      await tester.pump(const Duration(milliseconds: 400));
      expect(unlocked, isTrue);
    });

    testWidgets('3c. Back-navigation attempt while configured PIN is unreadable stays locked', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2c', email: 'u2c@test.com'));
      final encPin = crypto.encryptString('1234', syntheticKey);
      await db.collection('users').doc('u2c').set({'vaultPin': encPin});

      final navObserver = _TestNavigatorObserver();
      await tester.pumpWidget(MaterialApp(
        navigatorObservers: [navObserver],
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: wrongKey,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      await Navigator.of(tester.element(find.byType(PinLockScreen))).maybePop();
      await tester.pump();
      expect(navObserver.popCount, 0);
      expect(find.byType(PinLockScreen), findsOneWidget);
    });

    testWidgets('3d. Small-screen (800x600) keypad digits 0-9 are all accessible', (tester) async {
      tester.view.physicalSize = const Size(800, 600);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);

      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2d', email: 'u2d@test.com'));
      final encPin = crypto.encryptString('1234', syntheticKey);
      await db.collection('users').doc('u2d').set({'vaultPin': encPin});

      await tester.pumpWidget(MaterialApp(
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      for (final d in ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']) {
        expect(find.text(d), findsOneWidget);
      }
    });

    testWidgets('3e. PinLockScreen Firestore read failure stays locked and never pops', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2e', email: 'u2e@test.com'));
      final navObserver = _TestNavigatorObserver();
      final loadedUids = <String>[];
      final readFailure = StateError('Simulated Firestore read failure');
      int unlockCalls = 0;

      await tester.pumpWidget(MaterialApp(
        navigatorObservers: [navObserver],
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                const Text('Protected content'),
                TextButton(
                  onPressed: () => Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => PinLockScreen(
                        firestore: db,
                        auth: auth,
                        crypto: crypto,
                        masterKeyOverride: syntheticKey,
                        pinDocLoader: (uid) async {
                          loadedUids.add(uid);
                          throw readFailure;
                        },
                        onUnlocked: () => unlockCalls++,
                      ),
                    ),
                  ),
                  child: const Text('Open PIN lock'),
                ),
              ],
            ),
          ),
        ),
      ));

      try {
        await tester.tap(find.text('Open PIN lock'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));

        final lockScreen = find.byType(PinLockScreen);
        expect(loadedUids, ['u2e']);
        expect(lockScreen, findsOneWidget);
        final route = ModalRoute.of(tester.element(lockScreen))!;
        final state = tester.state<PinLockScreenState>(lockScreen);
        expect(route.isCurrent, isTrue);
        expect(state.hasCustomPin, isTrue);
        expect(state.savedPin, isNull);
        expect(find.text('No PIN set. Please set a PIN in Security Settings.'), findsNothing);
        expect(find.text('Protected content'), findsNothing);
        expect(unlockCalls, 0);

        await tester.binding.handlePopRoute();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));

        expect(route.isActive, isTrue);
        expect(route.isCurrent, isTrue);
        expect(lockScreen, findsOneWidget);
        expect(navObserver.popCount, 0);
        expect(unlockCalls, 0);
        expect(find.text('Protected content'), findsNothing);
        expect(loadedUids, ['u2e']);
        expect(tester.takeException(), isNull);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      }
    });

    testWidgets('3f. Small mobile viewport (360x640) keypad interaction with backspace unlocks', (tester) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(360, 640);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2f', email: 'u2f@test.com'));
      await db.collection('users').doc('u2f').set({'vaultPin': crypto.encryptString('1234', syntheticKey)});
      final navObserver = _TestNavigatorObserver();
      int unlockCalls = 0;

      await tester.pumpWidget(MaterialApp(
        navigatorObservers: [navObserver],
        home: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                const Text('Protected content'),
                TextButton(
                  onPressed: () => Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => PinLockScreen(
                        firestore: db,
                        auth: auth,
                        crypto: crypto,
                        masterKeyOverride: syntheticKey,
                        onUnlocked: () => unlockCalls++,
                      ),
                    ),
                  ),
                  child: const Text('Open PIN lock'),
                ),
              ],
            ),
          ),
        ),
      ));

      Future<void> tapKey(Finder key) async {
        expect(key, findsOneWidget);
        await tester.ensureVisible(key);
        await tester.pump();
        expect(key.hitTestable(), findsOneWidget);
        await tester.tap(key);
        await tester.pump();
      }

      try {
        await tester.tap(find.text('Open PIN lock'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));

        final lockScreen = find.byType(PinLockScreen);
        expect(lockScreen, findsOneWidget);
        final route = ModalRoute.of(tester.element(lockScreen))!;
        final state = tester.state<PinLockScreenState>(lockScreen);
        expect(state.hasCustomPin, isTrue);
        expect(state.savedPin, '1234');
        expect(find.text('Protected content'), findsNothing);
        final backspace = find.byIcon(Icons.backspace_outlined);

        // Verify each digit produces input, and backspace removes it.
        for (final digit in '0123456789'.split('')) {
          await tapKey(find.text(digit));
          expect(state.enteredPin, digit);
          await tapKey(backspace);
          expect(state.enteredPin, isEmpty);
        }
        expect(unlockCalls, 0);
        expect(navObserver.popCount, 0);

        for (final digit in '9999'.split('')) {
          await tapKey(find.text(digit));
        }
        await tester.pump(const Duration(milliseconds: 400));
        expect(find.text('Incorrect PIN. Please try again.'), findsOneWidget);
        expect(state.enteredPin, isEmpty);
        expect(state.failedAttempts, 1);
        expect(route.isCurrent, isTrue);
        expect(unlockCalls, 0);
        expect(navObserver.popCount, 0);
        expect(find.text('Protected content'), findsNothing);

        for (final digit in '123'.split('')) {
          await tapKey(find.text(digit));
        }
        expect(state.enteredPin, '123');
        await tapKey(backspace);
        expect(state.enteredPin, '12');
        await tapKey(find.text('3'));
        await tapKey(find.text('4'));
        await tester.pump(const Duration(milliseconds: 400));
        await tester.pump(const Duration(milliseconds: 400));

        expect(unlockCalls, 1);
        expect(navObserver.popCount, 1);
        expect(route.isActive, isFalse);
        expect(lockScreen, findsNothing);
        expect(find.text('Protected content'), findsOneWidget);
        expect(tester.takeException(), isNull);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      }
    });

    testWidgets('3g. PinLockScreen initial read failure recovers on Retry and unlocks', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2g', email: 'u2g@test.com'));
      await db.collection('users').doc('u2g').set({'vaultPin': crypto.encryptString('1234', syntheticKey)});

      int calls = 0;
      int unlockCalls = 0;
      await tester.pumpWidget(MaterialApp(
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          pinDocLoader: (uid) async {
            calls++;
            if (calls == 1) throw StateError('Transient read error');
            return db.collection('users').doc(uid).get();
          },
          onUnlocked: () => unlockCalls++,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.text('Retry'), findsOneWidget);
      await tester.tap(find.text('Retry'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      for (final d in ['1', '2', '3', '4']) {
        await tester.ensureVisible(find.text(d));
        await tester.tap(find.text(d));
        await tester.pump();
      }
      await tester.pump(const Duration(milliseconds: 400));
      expect(calls, 2);
      expect(unlockCalls, 1);
    });

    testWidgets('3h. PinLockScreen repeated read failure stays locked', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2h', email: 'u2h@test.com'));
      int calls = 0;
      int unlockCalls = 0;
      await tester.pumpWidget(MaterialApp(
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          pinDocLoader: (_) async {
            calls++;
            throw StateError('Persistent read error');
          },
          onUnlocked: () => unlockCalls++,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      await tester.tap(find.text('Retry'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(calls, 2);
      expect(unlockCalls, 0);
      expect(find.byType(PinLockScreen), findsOneWidget);
      expect(find.text('Retry'), findsOneWidget);
    });

    testWidgets('3i. PinLockScreen concurrent Retry taps trigger only one outstanding read', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2i', email: 'u2i@test.com'));
      await db.collection('users').doc('u2i').set({'vaultPin': crypto.encryptString('1234', syntheticKey)});

      int calls = 0;
      await tester.pumpWidget(MaterialApp(
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          pinDocLoader: (uid) async {
            calls++;
            if (calls == 1) throw StateError('Initial error');
            await Future.delayed(const Duration(milliseconds: 150));
            return db.collection('users').doc(uid).get();
          },
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      await tester.tap(find.text('Retry'));
      await tester.tap(find.text('Retry'));
      await tester.pump(const Duration(milliseconds: 250));
      expect(calls, 2);
    });

    testWidgets('3j. PinLockScreen rejects stale read when auth changes during outstanding read', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'uA', email: 'a@test.com'));
      await db.collection('users').doc('uA').set({'vaultPin': crypto.encryptString('1234', syntheticKey)});

      int unlockCalls = 0;
      await tester.pumpWidget(MaterialApp(
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          pinDocLoader: (uid) async {
            await Future.delayed(const Duration(milliseconds: 150));
            await auth.signOut();
            return db.collection('users').doc(uid).get();
          },
          onUnlocked: () => unlockCalls++,
        ),
      ));
      await tester.pump(const Duration(milliseconds: 250));

      expect(find.text('PIN configuration unavailable'), findsOneWidget);
      expect(tester.state<PinLockScreenState>(find.byType(PinLockScreen)).savedPin, isNull);
      expect(unlockCalls, 0);
    });

    testWidgets('3k. PinLockScreen disposal during outstanding read does not throw', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2k', email: 'u2k@test.com'));
      await db.collection('users').doc('u2k').set({'vaultPin': crypto.encryptString('1234', syntheticKey)});

      await tester.pumpWidget(MaterialApp(
        home: PinLockScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          pinDocLoader: (uid) async {
            await Future.delayed(const Duration(milliseconds: 150));
            return db.collection('users').doc(uid).get();
          },
        ),
      ));
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(milliseconds: 200));
      expect(tester.takeException(), isNull);
    });

    testWidgets('3l. PinLockScreen keypad semantics (Digit 0-9, Backspace) and large text scale', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u2l', email: 'u2l@test.com'));
      await db.collection('users').doc('u2l').set({'vaultPin': crypto.encryptString('1234', syntheticKey)});

      tester.view.physicalSize = const Size(360, 640);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final semantics = tester.ensureSemantics();
      try {
        await tester.pumpWidget(MaterialApp(
          home: MediaQuery(
            data: const MediaQueryData(size: Size(360, 640), textScaler: TextScaler.linear(1.5)),
            child: PinLockScreen(
              firestore: db,
              auth: auth,
              crypto: crypto,
              masterKeyOverride: syntheticKey,
            ),
          ),
        ));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 200));

        for (final d in ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']) {
          await tester.ensureVisible(find.text(d));
          await tester.pump();
          final digitNode = find.bySemanticsLabel('Digit $d');
          expect(digitNode, findsOneWidget);
          expect(tester.getSemantics(digitNode).getSemanticsData().hasAction(SemanticsAction.tap), isTrue);
        }
        await tester.ensureVisible(find.byIcon(Icons.backspace_outlined));
        await tester.pump();
        final backspace = find.bySemanticsLabel('Backspace');
        expect(backspace, findsOneWidget);
        expect(tester.getSemantics(backspace).getSemanticsData().hasAction(SemanticsAction.tap), isTrue);
        expect(find.text('1234'), findsNothing);
        await auth.signOut();
        await tester.pump();
        await tester.ensureVisible(find.text('Retry'));
        await tester.pump();
        expect(find.text('Retry'), findsOneWidget);
        for (final digit in '0123456789'.split('')) {
          await tester.ensureVisible(find.text(digit));
          await tester.pump();
          final node = tester.getSemantics(find.bySemanticsLabel('Digit $digit'));
          expect(node.getSemanticsData().hasAction(SemanticsAction.tap), isFalse);
        }
        await tester.ensureVisible(find.byIcon(Icons.backspace_outlined));
        await tester.pump();
        expect(tester.getSemantics(backspace).getSemanticsData().hasAction(SemanticsAction.tap), isFalse);
        expect(find.text('1234'), findsNothing);
        expect(tester.takeException(), isNull);
      } finally {
        semantics.dispose();
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      }
    });
    testWidgets('3m. PIN verification rejects A-to-B-to-A session transition', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final userA = MockUser(uid: 'userA', email: 'a@test.com');
      final auth = MockFirebaseAuth(signedIn: true, mockUser: userA);
      await db.collection('users').doc('userA').set({'vaultPin': crypto.encryptString('1234', syntheticKey)});
      int unlocks = 0;
      await tester.pumpWidget(MaterialApp(home: PinLockScreen(
        firestore: db, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
        onUnlocked: () => unlocks++,
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));
      for (final digit in '1234'.split('')) {
        await tester.ensureVisible(find.text(digit));
        await tester.tap(find.text(digit));
        await tester.pump();
      }
      await auth.signOut();
      auth.mockUser = MockUser(uid: 'userB', email: 'b@test.com');
      await auth.signInWithCustomToken('synthetic-b');
      await auth.signOut();
      auth.mockUser = userA;
      await auth.signInWithCustomToken('synthetic-a');
      await tester.pump(const Duration(milliseconds: 400));
      expect(unlocks, 0);
      expect(find.byType(PinLockScreen), findsOneWidget);
      expect(find.text('PIN configuration unavailable'), findsOneWidget);
      expect(tester.state<PinLockScreenState>(find.byType(PinLockScreen)).savedPin, isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('3n. PIN rejects A-to-B-to-A while a read is outstanding', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final db = FakeFirebaseFirestore();
      final userA = MockUser(uid: 'userA', email: 'a@test.com');
      final auth = MockFirebaseAuth(signedIn: true, mockUser: userA);
      final read = Completer<void>();
      await db.collection('users').doc('userA').set({'vaultPin': crypto.encryptString('1234', syntheticKey)});
      await tester.pumpWidget(MaterialApp(home: PinLockScreen(
        firestore: db, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
        pinDocLoader: (uid) async {
          await read.future;
          return db.collection('users').doc(uid).get();
        },
      )));
      await tester.pump();
      await auth.signOut();
      auth.mockUser = MockUser(uid: 'userB', email: 'b@test.com');
      await auth.signInWithCustomToken('synthetic-b');
      await tester.pump();
      await auth.signOut();
      auth.mockUser = userA;
      await auth.signInWithCustomToken('synthetic-a');
      await tester.pump();
      read.complete();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));
      expect(find.text('PIN configuration unavailable'), findsOneWidget);
      expect(tester.state<PinLockScreenState>(find.byType(PinLockScreen)).savedPin, isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });
  });

  group('F-02: DigitalWillScreen Widget Tests (Real Screen + FakeFirestore)', () {
    testWidgets('4. Corrupted Digital Will renders locked state, hides Save, and preserves ciphertext', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u3', email: 'u3@test.com'));
      final originalCt = crypto.encryptString('{"ops":[{"insert":"My Will\\n"}]}', syntheticKey);
      await db.collection('users').doc('u3').collection('digital_will').doc('user_will').set({
        'contentEncrypted': originalCt,
      });

      await tester.pumpWidget(MaterialApp(
        home: DigitalWillScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: wrongKey,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.text('Digital Will Locked (Recovery Required)'), findsOneWidget);
      expect(find.text('Save Encrypted Will'), findsNothing);
      expect(find.text('Edit Will'), findsNothing);

      final snap = await db.collection('users').doc('u3').collection('digital_will').doc('user_will').get();
      expect(snap.data()?['contentEncrypted'], equals(originalCt));
    });

    testWidgets('4b. Unavailable session in DigitalWillScreen renders locked state without editor', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: false);

      await tester.pumpWidget(MaterialApp(
        home: DigitalWillScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.text('Digital Will Locked (Recovery Required)'), findsOneWidget);
      expect(find.text('Save Encrypted Will'), findsNothing);
    });

    testWidgets('4c. DigitalWillScreen Firestore read failure renders locked state with 0 writes', (tester) async {
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u3c', email: 'u3c@test.com'));
      int writeCalls = 0;

      await tester.pumpWidget(MaterialApp(
        home: DigitalWillScreen(
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          willDocLoader: (_) async => throw Exception('Simulated Firestore read failure'),
          willDocWriter: (_, __) async {
            writeCalls++;
          },
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.text('Digital Will Locked (Recovery Required)'), findsOneWidget);
      expect(find.text('Save Encrypted Will'), findsNothing);
      expect(writeCalls, 0);
    });

    testWidgets('4d. DigitalWillScreen initial read failure recovers on Retry', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u3d', email: 'u3d@test.com'));
      int calls = 0;

      await tester.pumpWidget(MaterialApp(
        home: DigitalWillScreen(
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          willDocLoader: (uid) async {
            calls++;
            if (calls == 1) throw StateError('Transient error');
            return db.collection('users').doc(uid).collection('digital_will').doc('user_will').get();
          },
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.text('Retry'), findsOneWidget);
      await tester.tap(find.text('Retry'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(calls, 2);
      expect(find.text('Save Encrypted Will'), findsOneWidget);
    });

    testWidgets('4e. DigitalWillScreen repeated read failure stays locked with 0 writes', (tester) async {
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u3e', email: 'u3e@test.com'));
      int calls = 0;
      int writeCalls = 0;

      await tester.pumpWidget(MaterialApp(
        home: DigitalWillScreen(
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          willDocLoader: (_) async {
            calls++;
            throw StateError('Persistent error');
          },
          willDocWriter: (_, __) async {
            writeCalls++;
          },
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      await tester.tap(find.text('Retry'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(calls, 2);
      expect(writeCalls, 0);
      expect(find.text('Digital Will Locked (Recovery Required)'), findsOneWidget);
    });

    testWidgets('4f. DigitalWillScreen concurrent Retry taps trigger only one read', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u3f', email: 'u3f@test.com'));
      int calls = 0;

      await tester.pumpWidget(MaterialApp(
        home: DigitalWillScreen(
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          willDocLoader: (uid) async {
            calls++;
            if (calls == 1) throw StateError('Initial error');
            await Future.delayed(const Duration(milliseconds: 150));
            return db.collection('users').doc(uid).collection('digital_will').doc('user_will').get();
          },
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      await tester.tap(find.text('Retry'));
      await tester.tap(find.text('Retry'));
      await tester.pump(const Duration(milliseconds: 250));
      expect(calls, 2);
    });

    testWidgets('4g. DigitalWillScreen rejects save when auth changes from user A to user B', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'userA', email: 'a@test.com'));
      int writeCalls = 0;

      await tester.pumpWidget(MaterialApp(
        home: DigitalWillScreen(
          firestore: db,
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          willDocWriter: (_, __) async {
            writeCalls++;
          },
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      // Retain the actual Save handler, then invalidate its authentication.
      final saveControl = find.widgetWithText(GradientButton, 'Save Encrypted Will');
      expect(saveControl, findsOneWidget);
      final staleSave = tester.widget<GradientButton>(saveControl).onPressed!;
      await auth.signOut();
      auth.mockUser = MockUser(uid: 'userB', email: 'b@test.com');
      await auth.signInWithCustomToken('userB');
      await tester.pump();
      expect(find.text('Save Encrypted Will'), findsNothing);
      staleSave();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      expect(writeCalls, 0);
      expect(find.textContaining('Authenticated session changed'), findsOneWidget);
      expect(find.byType(QuillEditor), findsNothing);
    });

    testWidgets('4h. DigitalWillScreen disposal during outstanding read does not throw', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u3h', email: 'u3h@test.com'));

      await tester.pumpWidget(MaterialApp(
        home: DigitalWillScreen(
          auth: auth,
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          willDocLoader: (uid) async {
            await Future.delayed(const Duration(milliseconds: 150));
            return db.collection('users').doc(uid).collection('digital_will').doc('user_will').get();
          },
        ),
      ));
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(milliseconds: 200));
      expect(tester.takeException(), isNull);
    });
    testWidgets('4i. Will creation and editing write encrypted content for the authenticated owner', (tester) async {
      final db = FakeFirebaseFirestore();
      const uid = 'will-owner';
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: uid, email: 'owner@test.invalid'));
      final ref = db.collection('users').doc(uid).collection('digital_will').doc('user_will');
      final writes = <String>[];
      await tester.pumpWidget(MaterialApp(home: DigitalWillScreen(
        firestore: db, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
        willDocWriter: (owner, data) async {
          writes.add(owner);
          await ref.set(data);
        },
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      final editor = find.byType(QuillEditor);
      expect(editor, findsOneWidget);
      final controller = tester.widget<QuillEditor>(editor).configurations.controller;
      controller.replaceText(0, 0, 'First synthetic Will', const TextSelection.collapsed(offset: 20));
      await tester.pump();
      final save = find.text('Save Encrypted Will');
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(writes, [uid]);
      final first = (await ref.get()).data()!['contentEncrypted'] as String;
      expect(first, isNot(contains('First synthetic Will')));
      expect(Document.fromJson(jsonDecode(crypto.decryptString(first, syntheticKey))).toPlainText(),
          contains('First synthetic Will'));
      await tester.tap(find.text('Edit Will'));
      await tester.pump();
      final editController = tester.widget<QuillEditor>(editor).configurations.controller;
      editController.replaceText(0, 0, 'Updated ', const TextSelection.collapsed(offset: 8));
      await tester.pump();
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(writes, [uid, uid]);
      final second = (await ref.get()).data()!['contentEncrypted'] as String;
      expect(second, isNot(first));
      expect(Document.fromJson(jsonDecode(crypto.decryptString(second, syntheticKey))).toPlainText(),
          contains('Updated First synthetic Will'));
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('4j. Will encryption failure never invokes writer', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'will-fail', email: 'owner@test.invalid'));
      int writes = 0;
      await tester.pumpWidget(MaterialApp(home: DigitalWillScreen(
        firestore: db, auth: auth, crypto: _EncryptionFailureCrypto(), masterKeyOverride: syntheticKey,
        willDocWriter: (_, __) async { writes++; },
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      final toolbar = tester.widget<QuillSimpleToolbar>(find.byType(QuillSimpleToolbar));
      final save = find.text('Save Encrypted Will');
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pump();
      expect(writes, 0);
      expect(find.textContaining('Failed to save will'), findsOneWidget);
      expect(tester.widget<QuillSimpleToolbar>(find.byType(QuillSimpleToolbar)), same(toolbar));
      expect(find.text('Digital will saved securely!'), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('4k. Will writer failure and duplicate save do not report success', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'will-fail', email: 'owner@test.invalid'));
      final finish = Completer<void>();
      int writes = 0;
      await tester.pumpWidget(MaterialApp(home: DigitalWillScreen(
        firestore: db, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
        willDocWriter: (_, __) async {
          writes++;
          await finish.future;
          throw StateError('Synthetic write failure');
        },
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      final toolbar = tester.widget<QuillSimpleToolbar>(find.byType(QuillSimpleToolbar));
      final save = find.text('Save Encrypted Will');
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.tap(save);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(writes, 1);
      finish.complete();
      await tester.pump();
      expect(find.textContaining('Failed to save will'), findsOneWidget);
      expect(tester.widget<QuillSimpleToolbar>(find.byType(QuillSimpleToolbar)), same(toolbar));
      expect(find.text('Digital will saved securely!'), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('4l. Will rejects A-to-B-to-A during save preparation', (tester) async {
      final db = FakeFirebaseFirestore();
      final userA = MockUser(uid: 'will-a', email: 'a@test.invalid');
      final auth = MockFirebaseAuth(signedIn: true, mockUser: userA);
      final ref = db.collection('users').doc('will-a').collection('digital_will').doc('user_will');
      final pending = Completer<void>();
      int reads = 0;
      int writes = 0;
      await tester.pumpWidget(MaterialApp(home: DigitalWillScreen(
        firestore: db, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
        willDocLoader: (_) async {
          if (++reads == 2) await pending.future;
          return ref.get();
        },
        willDocWriter: (_, __) async { writes++; },
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      final toolbar = tester.widget<QuillSimpleToolbar>(find.byType(QuillSimpleToolbar));
      final save = find.text('Save Encrypted Will');
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pump();
      expect(reads, 2);
      expect(tester.widget<QuillSimpleToolbar>(find.byType(QuillSimpleToolbar)), same(toolbar));
      await auth.signOut();
      auth.mockUser = MockUser(uid: 'will-b', email: 'b@test.invalid');
      await auth.signInWithCustomToken('synthetic-b');
      await tester.pump();
      await auth.signOut();
      auth.mockUser = userA;
      await auth.signInWithCustomToken('synthetic-a');
      await tester.pump();
      pending.complete();
      await tester.pump();
      expect(writes, 0);
      expect((await ref.get()).exists, isFalse);
      expect(find.byType(QuillEditor), findsNothing);
      expect(find.text('Digital Will Locked (Recovery Required)'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('4m. Will production transaction rejects a concurrent ciphertext change', (tester) async {
      final db = FakeFirebaseFirestore();
      const uid = 'will-conflict';
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: uid, email: 'owner@test.invalid'));
      final ref = db.collection('users').doc(uid).collection('digital_will').doc('user_will');
      final original = crypto.encryptString(jsonEncode([{'insert': 'Original\n'}]), syntheticKey);
      final replacement = crypto.encryptString(jsonEncode([{'insert': 'Concurrent change\n'}]), syntheticKey);
      await ref.set({'contentEncrypted': original});
      await tester.pumpWidget(MaterialApp(home: DigitalWillScreen(
        firestore: db, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      await tester.tap(find.text('Edit Will'));
      await tester.pump();
      await ref.update({'contentEncrypted': replacement});
      final toolbar = tester.widget<QuillSimpleToolbar>(find.byType(QuillSimpleToolbar));
      final save = find.text('Save Encrypted Will');
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect((await ref.get()).data()?['contentEncrypted'], replacement);
      expect(find.textContaining('Failed to save will'), findsOneWidget);
      expect(tester.widget<QuillSimpleToolbar>(find.byType(QuillSimpleToolbar)), same(toolbar));
      expect(find.text('Digital will saved securely!'), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });
  });

  group('F-03: TwoFactorVerificationScreen Widget Test (Real Screen)', () {
    testWidgets('5. Corrupted TOTP secret blocks verification and displays error', (tester) async {
      final secret = TOTPService().generateTOTPSecret();
      final encSecret = crypto.encryptString(secret, syntheticKey);

      await tester.pumpWidget(MaterialApp(
        home: TwoFactorVerificationScreen(
          encryptedSecret: encSecret,
          masterKeyOverride: wrongKey,
        ),
      ));
      await tester.enterText(find.byType(TextField).first, '123456');
      await tester.tap(find.text('Verify & Proceed'));
      await tester.pump(const Duration(milliseconds: 600));
      await tester.pump(const Duration(milliseconds: 200));

      expect(find.textContaining('Unable to decrypt 2FA configuration'), findsOneWidget);
      expect(find.byType(TwoFactorVerificationScreen), findsOneWidget);
    });
  });

  group('F-03b: PasswordManagerScreen & SecureNotesScreen Widget Tests', () {
    testWidgets('6. Unreadable password blocks clipboard copy and never displays ciphertext', (tester) async {
      final db = FakeFirebaseFirestore();
      final vaultCrypto = _VaultPasswordTestCrypto();
      // Invalid Base64 in the IV deterministically fails before CBC decryption.
      const encPass = 'invalid!iv:AAAAAAAAAAAAAAAAAAAAAA==';
      expect(vaultCrypto.tryDecryptString(encPass, syntheticKey).success, isFalse);
      await db.collection('users').doc('u4').collection('passwords').add({
        'website': 'example.com',
        'username': 'alice',
        'encryptedPassword': encPass,
      });

      final clipboardWrites = <String?>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            clipboardWrites.add((call.arguments as Map)['text'] as String?);
          }
          return null;
        },
      );
      addTearDown(() => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));

      await tester.pumpWidget(MaterialApp(
        home: PasswordManagerScreen(
          isTab: true,
          entriesStreamOverride: db.collection('users').doc('u4').collection('passwords').snapshots(),
          crypto: vaultCrypto,
          masterKeyOverride: syntheticKey,
        ),
      ));
      try {
        await _unlockPasswordManager(tester, vaultCrypto);
        expect(clipboardWrites, isEmpty);
        expect(find.text(encPass), findsNothing);

        final copyButton = find.widgetWithIcon(IconButton, Icons.copy_outlined);
        expect(copyButton.hitTestable(), findsOneWidget);
        await tester.tap(copyButton);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));
        expect(clipboardWrites, isEmpty);
        expect(find.text('Unable to decrypt password. Record preserved.'), findsOneWidget);
        expect(find.text(encPass), findsNothing);

        final reveal = find.byIcon(Icons.visibility_outlined);
        expect(reveal, findsOneWidget);
        await tester.ensureVisible(reveal);
        await tester.pump();
        expect(reveal.hitTestable(), findsOneWidget);
        await tester.tap(reveal);
        await tester.pump();
        expect(find.text('[Decryption Failed]'), findsOneWidget);
        expect(find.byIcon(Icons.visibility_off_outlined), findsOneWidget);
        expect(find.text(encPass), findsNothing);
        expect(clipboardWrites, isEmpty);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      }
    });

    testWidgets('7. Valid password copies decrypted plaintext to clipboard', (tester) async {
      final db = FakeFirebaseFirestore();
      final vaultCrypto = _VaultPasswordTestCrypto();
      const expectedPassword = 'SuperSecret99!';
      final encPass = vaultCrypto.encryptString(expectedPassword, syntheticKey);
      expect(vaultCrypto.decryptString(encPass, syntheticKey), expectedPassword);
      expect(encPass, isNot(expectedPassword));
      await db.collection('users').doc('u5').collection('passwords').add({
        'website': 'example.com',
        'username': 'alice',
        'encryptedPassword': encPass,
      });

      final clipboardWrites = <String?>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            clipboardWrites.add((call.arguments as Map)['text'] as String?);
          }
          return null;
        },
      );
      addTearDown(() => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));

      await tester.pumpWidget(MaterialApp(
        home: PasswordManagerScreen(
          isTab: true,
          entriesStreamOverride: db.collection('users').doc('u5').collection('passwords').snapshots(),
          crypto: vaultCrypto,
          masterKeyOverride: syntheticKey,
        ),
      ));
      try {
        await _unlockPasswordManager(tester, vaultCrypto);
        expect(clipboardWrites, isEmpty);
        expect(find.text(expectedPassword), findsNothing);

        final copyButton = find.widgetWithIcon(IconButton, Icons.copy_outlined);
        expect(copyButton.hitTestable(), findsOneWidget);
        await tester.tap(copyButton);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));
        expect(clipboardWrites, [expectedPassword]);
        expect(find.text('Password copied to clipboard'), findsOneWidget);
        expect(find.text('Clipboard clears in 30s'), findsOneWidget);
      } finally {
        // Disposing the real screen cancels its periodic clipboard timer.
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      }
      expect(find.byType(PasswordManagerScreen), findsNothing);
      expect(clipboardWrites, [expectedPassword]);
    });

    testWidgets('8. Unreadable Secure Note disables ListTile and preserves original ciphertext', (tester) async {
      final db = FakeFirebaseFirestore();
      const encTitle = 'invalid!title:AAAAAAAAAAAAAAAAAAAAAA==';
      const encContent = 'invalid!body:AAAAAAAAAAAAAAAAAAAAAA==';
      expect(crypto.tryDecryptString(encTitle, syntheticKey).success, isFalse);
      expect(crypto.tryDecryptString(encContent, syntheticKey).success, isFalse);
      final docRef = await db.collection('users').doc('u6').collection('notes').add({
        'title': encTitle,
        'content': encContent,
      });

      await tester.pumpWidget(MaterialApp(
        home: SecureNotesScreen(
          auth: MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u6', email: 'note@test.invalid')),
          isTab: true,
          entriesStreamOverride: db.collection('users').doc('u6').collection('notes').snapshots(),
          crypto: crypto,
          masterKeyOverride: syntheticKey,
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      final tile = tester.widget<ListTile>(find.byType(ListTile).first);
      expect(tile.enabled, isFalse);
      expect(find.text(encTitle), findsNothing);
      expect(find.text(encContent), findsNothing);

      final snap = await docRef.get();
      expect(snap.data()?['title'], equals(encTitle));
      expect(snap.data()?['content'], equals(encContent));
    });

    testWidgets('9. Valid encrypted Secure Note renders decrypted title and content', (tester) async {
      final db = FakeFirebaseFirestore();
      final vaultCrypto = _VaultPasswordTestCrypto();
      final userA = MockUser(uid: 'u7', email: 'note@test.invalid');
      final auth = MockFirebaseAuth(signedIn: true, mockUser: userA);
      final encTitle = vaultCrypto.encryptString('Valid Title', syntheticKey);
      final encContent = vaultCrypto.encryptString('Valid Body', syntheticKey);
      await db.collection('users').doc('u7').collection('notes').add({
        'title': encTitle,
        'content': encContent,
      });

      await tester.pumpWidget(MaterialApp(
        home: SecureNotesScreen(
          auth: auth,
          isTab: true,
          entriesStreamOverride: db.collection('users').doc('u7').collection('notes').snapshots(),
          crypto: vaultCrypto,
          masterKeyOverride: syntheticKey,
        ),
      ));

      try {
        final noteTile = find.byType(ListTile);
        for (var frame = 0; frame < 40 && noteTile.evaluate().isEmpty; frame++) {
          await tester.pump(const Duration(milliseconds: 25));
        }
        expect(noteTile, findsOneWidget);
        expect(tester.widget<ListTile>(noteTile).enabled, isTrue);
        expect(find.text('Valid Title'), findsNothing);
        expect(find.text('Valid Body'), findsNothing);
        expect(find.text(encTitle), findsNothing);
        expect(find.text(encContent), findsNothing);

        final reveal = find.widgetWithIcon(IconButton, Icons.visibility);
        expect(reveal.hitTestable(), findsOneWidget);
        await tester.tap(reveal);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));

        final dialog = find.byType(AlertDialog);
        expect(dialog, findsOneWidget);
        expect(find.text('Enter Vault Password'), findsOneWidget);
        final passwordField = find.descendant(of: dialog, matching: find.byType(TextField));
        final unlockButton = find.descendant(of: dialog, matching: find.text('Unlock'));
        expect(passwordField, findsOneWidget);

        await tester.enterText(passwordField, 'incorrect-synthetic-password');
        expect(unlockButton.hitTestable(), findsOneWidget);
        await tester.tap(unlockButton);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));
        expect(find.text('Incorrect password'), findsOneWidget);
        expect(dialog, findsOneWidget);
        expect(find.text('Valid Title'), findsNothing);
        expect(find.text('Valid Body'), findsNothing);

        await tester.enterText(passwordField, _VaultPasswordTestCrypto.vaultPassword);
        expect(unlockButton.hitTestable(), findsOneWidget);
        await tester.tap(unlockButton);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));
        for (var frame = 0;
            frame < 40 && (dialog.evaluate().isNotEmpty || find.text('Valid Body').evaluate().isEmpty);
            frame++) {
          await tester.pump(const Duration(milliseconds: 25));
        }

        expect(vaultCrypto.verificationAttempts, [
          'incorrect-synthetic-password',
          _VaultPasswordTestCrypto.vaultPassword,
        ]);
        expect(dialog, findsNothing);
        expect(find.text('Valid Title'), findsOneWidget);
        expect(find.text('Valid Body'), findsOneWidget);
        expect(find.widgetWithIcon(IconButton, Icons.visibility_off), findsOneWidget);
        expect(find.text(encTitle), findsNothing);
        expect(find.text(encContent), findsNothing);
        await auth.signOut();
        auth.mockUser = MockUser(uid: 'note-b', email: 'b@test.invalid');
        await auth.signInWithCustomToken('synthetic-b');
        await tester.pump();
        await auth.signOut();
        auth.mockUser = userA;
        await auth.signInWithCustomToken('synthetic-a');
        await tester.pump();
        expect(find.text('Valid Title'), findsNothing);
        expect(find.text('Valid Body'), findsNothing);
        expect(find.text('Session changed. Reopen Secure Notes.'), findsOneWidget);
        expect(tester.takeException(), isNull);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      }
    });

    testWidgets('9b. Unreadable Secure Note blocks deletion with 0 delete calls and preserves ciphertext', (tester) async {
      final db = FakeFirebaseFirestore();
      const encTitle = 'bad!iv:AAAAAAAAAAAAAAAAAAAAAA==';
      final encContent = crypto.encryptString('Secret Body', syntheticKey);
      final docRef = await db.collection('users').doc('u8').collection('notes').add({
        'title': encTitle,
        'content': encContent,
      });
      int deleteCalls = 0;

      await tester.pumpWidget(MaterialApp(
        home: SecureNotesScreen(
          auth: MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u8', email: 'note@test.invalid')),
          isTab: true,
          entriesStreamOverride: db.collection('users').doc('u8').collection('notes').snapshots(),
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          deleteNoteOverride: (_) async {
            deleteCalls++;
          },
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      final delete = find.widgetWithIcon(IconButton, Icons.delete_outline);
      expect(tester.widget<IconButton>(delete).onPressed, isNull);
      await tester.tap(delete, warnIfMissed: false);
      await tester.pump();
      expect(find.text('Delete Note'), findsNothing);
      expect(deleteCalls, 0);

      final snap = await docRef.get();
      expect(snap.data()?['title'], equals(encTitle));
      expect(snap.data()?['content'], equals(encContent));
    });

    testWidgets('9c. Valid Secure Note deletes after explicit confirmation', (tester) async {
      final db = FakeFirebaseFirestore();
      final encTitle = crypto.encryptString('Deletable Title', syntheticKey);
      final encContent = crypto.encryptString('Deletable Body', syntheticKey);
      final docRef = await db.collection('users').doc('u9').collection('notes').add({
        'title': encTitle,
        'content': encContent,
      });
      String? deletedId;

      await tester.pumpWidget(MaterialApp(
        home: SecureNotesScreen(
          auth: MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'u9', email: 'note@test.invalid')),
          isTab: true,
          entriesStreamOverride: db.collection('users').doc('u9').collection('notes').snapshots(),
          crypto: crypto,
          masterKeyOverride: syntheticKey,
          deleteNoteOverride: (id) async {
            deletedId = id;
            await docRef.delete();
          },
        ),
      ));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));

      await tester.tap(find.byIcon(Icons.delete_outline).first);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));
      await tester.tap(find.text('Delete'));
      await tester.pump();
      expect(deletedId, equals(docRef.id));
      expect((await docRef.get()).exists, isFalse);
    });
    testWidgets('9d. Unreadable note body independently prevents deletion', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'note-owner', email: 'owner@test.invalid'));
      final ref = await db.collection('users').doc('note-owner').collection('notes').add({
        'title': crypto.encryptString('Readable title', syntheticKey),
        'content': 'bad!iv:AAAAAAAAAAAAAAAAAAAAAA==',
      });
      final original = (await ref.get()).data();
      int calls = 0;
      await tester.pumpWidget(MaterialApp(home: SecureNotesScreen(
        isTab: true, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
        entriesStreamOverride: ref.parent.snapshots(),
        deleteNoteOverride: (_) async { calls++; },
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      final delete = find.widgetWithIcon(IconButton, Icons.delete_outline);
      expect(tester.widget<IconButton>(delete).onPressed, isNull);
      expect(calls, 0);
      expect((await ref.get()).data(), original);
    });

    testWidgets('9e. Secure Note stale confirmation is rejected after A-to-B-to-A', (tester) async {
      final db = FakeFirebaseFirestore();
      final userA = MockUser(uid: 'note-a', email: 'a@test.invalid');
      final auth = MockFirebaseAuth(signedIn: true, mockUser: userA);
      final ref = await db.collection('users').doc('note-a').collection('notes').add({
        'title': crypto.encryptString('Synthetic title', syntheticKey),
        'content': crypto.encryptString('Synthetic body', syntheticKey),
      });
      final original = (await ref.get()).data();
      int calls = 0;
      await tester.pumpWidget(MaterialApp(home: SecureNotesScreen(
        isTab: true, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
        entriesStreamOverride: ref.parent.snapshots(),
        deleteNoteOverride: (_) async { calls++; },
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      await tester.tap(find.widgetWithIcon(IconButton, Icons.delete_outline));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(find.text('Delete Note'), findsOneWidget);
      await auth.signOut();
      auth.mockUser = MockUser(uid: 'note-b', email: 'b@test.invalid');
      await auth.signInWithCustomToken('synthetic-b');
      await tester.pump();
      await auth.signOut();
      auth.mockUser = userA;
      await auth.signInWithCustomToken('synthetic-a');
      await tester.pump(const Duration(milliseconds: 250));
      expect(find.text('Delete Note'), findsNothing);
      expect(find.text('Session changed. Reopen Secure Notes.'), findsOneWidget);
      expect(calls, 0);
      expect((await ref.get()).data(), original);
    });

    testWidgets('9f. Secure Note changed while confirmation is open is preserved', (tester) async {
      final db = FakeFirebaseFirestore();
      final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'note-owner', email: 'owner@test.invalid'));
      final ref = await db.collection('users').doc('note-owner').collection('notes').add({
        'title': crypto.encryptString('Synthetic title', syntheticKey),
        'content': crypto.encryptString('Synthetic body', syntheticKey),
      });
      int calls = 0;
      await tester.pumpWidget(MaterialApp(home: SecureNotesScreen(
        isTab: true, auth: auth, crypto: crypto, masterKeyOverride: syntheticKey,
        entriesStreamOverride: ref.parent.snapshots(),
        deleteNoteOverride: (_) async { calls++; },
      )));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      await tester.tap(find.widgetWithIcon(IconButton, Icons.delete_outline));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      await ref.update({'content': 'bad!iv:AAAAAAAAAAAAAAAAAAAAAA=='});
      final changed = (await ref.get()).data();
      await tester.tap(find.text('Delete'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(calls, 0);
      expect((await ref.get()).data(), changed);
    });

    for (final outcome in ['success', 'encryption failure', 'persistence failure']) {
      testWidgets('9g. Secure Note creation - $outcome', (tester) async {
        final db = FakeFirebaseFirestore();
        final auth = MockFirebaseAuth(signedIn: true, mockUser: MockUser(uid: 'note-owner', email: 'owner@test.invalid'));
        final notes = db.collection('users').doc('note-owner').collection('notes');
        int calls = 0;
        final testCrypto = outcome == 'encryption failure' ? _EncryptionFailureCrypto() : crypto;
        await tester.pumpWidget(MaterialApp(home: SecureNotesScreen(
          isTab: true, auth: auth, crypto: testCrypto, masterKeyOverride: syntheticKey,
          entriesStreamOverride: notes.snapshots(),
          addNoteOverride: (title, content) async {
            calls++;
            if (outcome == 'persistence failure') throw StateError('Synthetic persistence failure');
            await notes.add({'title': title, 'content': content});
          },
        )));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));
        await tester.tap(find.text('Add Note'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));
        final fields = find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField));
        expect(fields, findsNWidgets(2));
        final title = fields.at(0);
        final body = fields.at(1);
        expect(tester.widget<TextField>(title).decoration?.hintText, 'e.g. Secret Seed Phrase, Personal Log');
        expect(tester.widget<TextField>(body).decoration?.hintText, 'Enter note content...');
        await tester.enterText(title, 'Synthetic title');
        await tester.enterText(body, 'Synthetic body');
        final save = find.text('Encrypt & Save Note');
        await tester.ensureVisible(save);
        await tester.pump();
        await tester.tap(save);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 250));
        final entries = (await notes.get()).docs;
        if (outcome == 'success') {
          expect(calls, 1);
          expect(entries, hasLength(1));
          expect(crypto.decryptString(entries.single.data()['title'] as String, syntheticKey), 'Synthetic title');
          expect(crypto.decryptString(entries.single.data()['content'] as String, syntheticKey), 'Synthetic body');
          expect(find.text('Note encrypted and saved successfully!'), findsOneWidget);
        } else {
          expect(calls, outcome == 'encryption failure' ? 0 : 1);
          expect(entries, isEmpty);
          expect(find.text('Note encrypted and saved successfully!'), findsNothing);
          expect(find.text('Error saving note. Please retry.'), findsOneWidget);
          await tester.tap(find.text('Cancel'));
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 250));
        }
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      });
    }

  });
}
