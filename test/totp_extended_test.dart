import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/totp_service.dart';

void main() {
  group('Extended TOTP Verification Tests', () {
    const secret = 'JBSWY3DPEHPK3PXP';
    final baseTime = DateTime.utc(2026, 6, 15, 12, 0, 15);

    test('Accepts current 30s window', () {
      final code = TOTPService.generateTOTP(secret, time: baseTime);
      expect(TOTPService.verifyTOTP(secret, code, time: baseTime), isTrue);
    });

    test('Accepts -1 step (30s ago)', () {
      final code = TOTPService.generateTOTP(secret, time: baseTime.subtract(const Duration(seconds: 30)));
      expect(TOTPService.verifyTOTP(secret, code, time: baseTime), isTrue);
    });

    test('Accepts +1 step (30s ahead)', () {
      final code = TOTPService.generateTOTP(secret, time: baseTime.add(const Duration(seconds: 30)));
      expect(TOTPService.verifyTOTP(secret, code, time: baseTime), isTrue);
    });

    for (final offset in [-3, -2, 2, 3]) {
      test('Rejects out-of-window offset $offset steps', () {
        final t = baseTime.add(Duration(seconds: offset * 30));
        final code = TOTPService.generateTOTP(secret, time: t);
        expect(TOTPService.verifyTOTP(secret, code, time: baseTime), isFalse);
      });
    }

    for (final bad in ['', '   ', '12345', '1234567', 'abcdef', '12-345', '!@#\$%^']) {
      test('Rejects malformed code "$bad"', () {
        expect(TOTPService.verifyTOTP(secret, bad, time: baseTime), isFalse);
      });
    }
  });
}
