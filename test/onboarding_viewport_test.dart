import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/screens/onboarding_screen.dart';

void main() {
  for (final entry in {
    'desktop': const Size(1440, 900),
    'laptop': const Size(1280, 680),
    'mobile': const Size(360, 640),
  }.entries) {
    testWidgets('OnboardingScreen has no overflow at ${entry.key} (${entry.value})',
        (tester) async {
      tester.view.physicalSize = entry.value;
      tester.view.devicePixelRatio = 1.0;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });

      await tester.pumpWidget(const MaterialApp(home: OnboardingScreen()));
      await tester.pump(const Duration(milliseconds: 200));

      // Verify slides and jump to Get Started via Skip
      await tester.tap(find.text('Skip'));
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pump(const Duration(milliseconds: 500));

      expect(find.text('Get Started'), findsOneWidget);
      expect(find.text('Create Account'), findsOneWidget);
      expect(find.text('Login'), findsOneWidget);
      expect(tester.takeException(), isNull);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(milliseconds: 300));
    });
  }
}
