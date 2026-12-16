import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/totp_service.dart';
import 'package:otp/otp.dart';

void main() {
  final totp = TOTPService();

  group('Extended TOTP Verification Tests', () {
    const secret = 'JBSWY3DPEHPK3PXP';

    test('Accepts current 30s window', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final code = OTP.generateTOTPCodeString(secret, now, isGoogle: true, algorithm: Algorithm.SHA1);
      expect(totp.verifyTOTP(secret, code), isTrue);
    });

    test('Accepts -1 step (30s ago)', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final code = OTP.generateTOTPCodeString(secret, now - 30000, isGoogle: true, algorithm: Algorithm.SHA1);
      expect(totp.verifyTOTP(secret, code), isTrue);
    });

    test('Accepts +1 step (30s ahead)', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final code = OTP.generateTOTPCodeString(secret, now + 30000, isGoogle: true, algorithm: Algorithm.SHA1);
      expect(totp.verifyTOTP(secret, code), isTrue);
    });

    for (final offset in [-10, -8, -5, -4, -3, -2, 2, 3, 4, 5, 8, 10]) {
      test('Rejects out-of-window offset $offset steps', () {
        final now = DateTime.now().millisecondsSinceEpoch;
        final code = OTP.generateTOTPCodeString(secret, now + offset * 30000, isGoogle: true, algorithm: Algorithm.SHA1);
        expect(totp.verifyTOTP(secret, code), isFalse);
      });
    }

    for (final bad in ['', '   ', '12345', '1234567', 'abcdef', '12-345', '!@#\$%^', '00000', '9999999', '12 3456', 'null', 'NaN']) {
      test('Rejects malformed code "$bad"', () {
        expect(totp.verifyTOTP(secret, bad), isFalse);
      });
    }

    for (final sec in [0, 1, 5, 10, 14, 15, 20, 25, 29, 30, 31, 45, 59, 60]) {
      test('Generates valid 6-digit numeric TOTP at offset ${sec}s', () {
        final t = DateTime.utc(2026, 6, 15, 12, 0, 0).add(Duration(seconds: sec)).millisecondsSinceEpoch;
        final code = OTP.generateTOTPCodeString(secret, t, isGoogle: true, algorithm: Algorithm.SHA1);
        expect(RegExp(r'^[0-9]{6}$').hasMatch(code), isTrue);
      });
    }

    for (final vecSecret in [
      'JBSWY3DPEHPK3PXP',
      'GEZDGNBVGY3TQOJQ',
      'MFRGGZDFMZTWQ2LK',
      'KRSXG5CTMVRXEZLU',
      'NBSWY3DPO5XXE3DE',
      'ORSXG5A=',
      'KRUGS4ZANFZSAYJA',
      'ONXW2ZJAMJQWIZJO',
      'MZXW6YTBOI======',
      'MFRA====',
      'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
      'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      'NB2W45DFO5XSAZ3J',
      'ORSXG5C7MRQXE3TP',
      'KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU',
    ]) {
      test('Verifies current-window TOTP for Base32 secret (${vecSecret.substring(0, 6)}...)', () {
        final now = DateTime.now().millisecondsSinceEpoch;
        final code = OTP.generateTOTPCodeString(vecSecret, now, isGoogle: true, algorithm: Algorithm.SHA1);
        expect(totp.verifyTOTP(vecSecret, code), isTrue);
      });
    }

    for (final badLen in ['1', '12', '123', '1234', '12345678', '123456789', ' 123456', '123456 ', '12.345', '12/345']) {
      test('Rejects non-6-digit TOTP "$badLen"', () {
        expect(totp.verifyTOTP(secret, badLen), isFalse);
      });
    }

    for (final offset in [-20, -15, -12, -9, -7, -6, 6, 7, 9, 12, 15, 20]) {
      test('Rejects distant time-step offset $offset', () {
        final now = DateTime.now().millisecondsSinceEpoch;
        final code = OTP.generateTOTPCodeString(secret, now + offset * 30000, isGoogle: true, algorithm: Algorithm.SHA1);
        expect(totp.verifyTOTP(secret, code), isFalse);
      });
    }

    for (final badChar in ['00000A', 'A00000', '123O56', '123l56', '12+456', '12*456', '12_456', '12=456']) {
      test('Rejects non-numeric TOTP "$badChar"', () {
        expect(totp.verifyTOTP(secret, badChar), isFalse);
      });
    }
  });
}
