import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/inactivity_timer_service.dart';

void main() {
  group('InactivityTimerService Minimal Baseline Tests', () {
    test('1. stop() clears internal timers without error', () {
      final service = InactivityTimerService();
      expect(() => service.stop(), returnsNormally);
    });

    test('2. dispose() calls stop() safely', () {
      final service = InactivityTimerService();
      expect(() => service.dispose(), returnsNormally);
    });
  });
}
