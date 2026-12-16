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

    for (final bad in ['', '   ', '12345', '1234567', 'abcdef', '12-345', '!@#\$%^', '00000', '9999999', '12 3456']) {
      test('Rejects malformed code "$bad"', () {
        expect(TOTPService.verifyTOTP(secret, bad, time: baseTime), isFalse);
      });
    }

    for (final sec in [0, 1, 14, 15, 29, 30, 31, 45, 59, 60]) {
      test('Validates TOTP at second boundary T=${sec}s', () {
        final t = DateTime.utc(2026, 6, 15, 12, 0, 0).add(Duration(seconds: sec));
        final code = TOTPService.generateTOTP(secret, time: t);
        expect(TOTPService.verifyTOTP(secret, code, time: t), isTrue);
      });
    }

    for (final offset in [-10, -8, -5, -4, 4, 5, 8, 10]) {
      test('Rejects far out-of-window offset $offset steps', () {
        final t = baseTime.add(Duration(seconds: offset * 30));
        final code = TOTPService.generateTOTP(secret, time: t);
        expect(TOTPService.verifyTOTP(secret, code, time: baseTime), isFalse);
      });
    }

    for (final minute in [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57]) {
      test('Generates valid 6-digit numeric TOTP at minute $minute', () {
        final t = DateTime.utc(2026, 6, 15, 12, minute, 0);
        final code = TOTPService.generateTOTP(secret, time: t);
        expect(RegExp(r'^[0-9]{6}$').hasMatch(code), isTrue);
        expect(TOTPService.verifyTOTP(secret, code, time: t), isTrue);
      });
    }
  });
}
