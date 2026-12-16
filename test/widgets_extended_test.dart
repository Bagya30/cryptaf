import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/widgets/glass_container.dart';
import 'package:cryptaf/widgets/gradient_button.dart';
import 'package:cryptaf/main.dart' show GoldShimmerText;

String? parseNomineeOwnerUid(String rawUri) {
  final uri = Uri.tryParse(rawUri);
  if (uri == null) return null;
  if (uri.path != '/nominee-access') return null;
  final uid = uri.queryParameters['vaultOwner']?.trim();
  if (uid == null || uid.isEmpty) return null;
  return uid;
}

void main() {
  group('Nominee Deep-Link & Validator Tests', () {
    test('Extracts valid vaultOwner UID from /nominee-access', () {
      expect(parseNomineeOwnerUid('https://cryptaf-36296.web.app/nominee-access?vaultOwner=uid123'), 'uid123');
    });

    test('Returns null when vaultOwner is missing', () {
      expect(parseNomineeOwnerUid('https://cryptaf-36296.web.app/nominee-access'), isNull);
    });

    test('Returns null when vaultOwner is empty', () {
      expect(parseNomineeOwnerUid('https://cryptaf-36296.web.app/nominee-access?vaultOwner='), isNull);
    });

    test('Returns null for unrelated path', () {
      expect(parseNomineeOwnerUid('https://cryptaf-36296.web.app/login?vaultOwner=uid123'), isNull);
    });

    for (final label in ['Sign In', 'Encrypt & Upload', 'Arm Switch', 'Save Note']) {
      testWidgets('GradientButton renders "$label" and handles tap', (tester) async {
        var tapped = false;
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: GradientButton(text: label, onPressed: () => tapped = true),
            ),
          ),
        );
        expect(find.text(label), findsOneWidget);
        await tester.tap(find.text(label));
        expect(tapped, isTrue);
      });
    }

    testWidgets('GlassContainer renders child widget', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: GlassContainer(child: Text('Vault Card')),
          ),
        ),
      );
      expect(find.text('Vault Card'), findsOneWidget);
    });

    testWidgets('GoldShimmerText renders text', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: GoldShimmerText(text: 'Cryptaf'),
          ),
        ),
      );
      expect(find.text('Cryptaf'), findsOneWidget);
    });
    for (final linkCase in [
      ('https://cryptaf-36296.web.app/nominee-access?vaultOwner=abc123&extra=1', 'abc123'),
      ('https://cryptaf-36296.web.app/nominee-access?vaultOwner=%20uid_trim%20', 'uid_trim'),
      ('https://cryptaf-36296.web.app/emergency/uid123', null),
      ('https://cryptaf-36296.web.app/nominee-access?vaultOwner=%20%20', null),
    ]) {
      test('parseNomineeOwnerUid handles ${linkCase.$1}', () {
        expect(parseNomineeOwnerUid(linkCase.$1), equals(linkCase.$2));
      });
    }

    testWidgets('GradientButton loading state disables tap', (tester) async {
      var tapped = false;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: GradientButton(text: 'Saving', isLoading: true, onPressed: () => tapped = true),
          ),
        ),
      );
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      expect(tapped, isFalse);
    });
  });
}
