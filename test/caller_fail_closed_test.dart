import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/totp_service.dart';
import 'package:cryptaf/screens/pin_lock_screen.dart';
import 'package:cryptaf/screens/digital_will_screen.dart';
import 'package:cryptaf/screens/two_factor_verification_screen.dart';
import 'package:cryptaf/screens/password_manager_screen.dart';
import 'package:cryptaf/screens/secure_notes_screen.dart';

class _TestNavigatorObserver extends NavigatorObserver {
  int popCount = 0;
  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    popCount++;
    super.didPop(route, previousRoute);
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
      final encTitle = crypto.encryptString('Secret Title', syntheticKey);
      final encContent = crypto.encryptString('Secret Body', syntheticKey);
      final docRef = await db.collection('users').doc('u6').collection('notes').add({
        'title': encTitle,
        'content': encContent,
      });

      await tester.pumpWidget(MaterialApp(
        home: SecureNotesScreen(
          isTab: true,
          entriesStreamOverride: db.collection('users').doc('u6').collection('notes').snapshots(),
          crypto: crypto,
          masterKeyOverride: wrongKey,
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
  });
}
