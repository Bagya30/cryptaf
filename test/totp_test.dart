import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/totp_service.dart';
import 'package:otp/otp.dart';

void main() {
  test('legacy factor settings fail closed for missing and malformed profiles',
      () {
    expect(() => TOTPService.requiresLegacyTotp(null), throwsStateError);
    for (final profile in [
      {'twoFactorEnabled': 'false'},
      {'twoFactorEnabled': null},
      {'totpSecret': 'legacy fixture'},
    ]) {
      expect(() => TOTPService.requiresLegacyTotp(profile), throwsFormatException);
    }
    expect(TOTPService.requiresLegacyTotp({'twoFactorEnabled': true}), isTrue);
    expect(
        TOTPService.requiresLegacyTotp(
            {'twoFactorEnabled': false, 'totpSecret': 'retained seed'}),
        isFalse);
    expect(TOTPService.requiresLegacyTotp({}), isFalse);
  });

  test(
      'legacy seed reader rejects malformed stored data and preserves valid seeds',
      () {
    final crypto = CryptoService();
    final key = crypto.generateDEK();
    final service = TOTPService();
    const fixture = 'JBSWY3DPEHPK3PXP';
    final wrapped = crypto.encryptString(fixture, key);
    expect(service.openLegacySeed(wrapped, key), fixture);
    expect(() => service.openLegacySeed('not encrypted', key),
        throwsFormatException);
    expect(
        () =>
            service.openLegacySeed(crypto.encryptString('bad-seed', key), key),
        throwsFormatException);
  });

  group('TOTPService Verification Tests', () {
    late TOTPService totpService;
    late String secret;

    setUp(() {
      totpService = TOTPService();
      secret = 'JBSWY3DPEHPK3PXP'; // Base32 dummy secret
    });

    test('correct current time-step code should be accepted', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final currentCode = OTP.generateTOTPCodeString(
        secret,
        now,
        isGoogle: true,
        algorithm: Algorithm.SHA1,
      );
      expect(totpService.verifyTOTP(secret, currentCode), isTrue);
    });

    test('previous adjacent time-step code should be accepted', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final prevCode = OTP.generateTOTPCodeString(
        secret,
        now - 30000,
        isGoogle: true,
        algorithm: Algorithm.SHA1,
      );
      expect(totpService.verifyTOTP(secret, prevCode), isTrue);
    });

    test('next adjacent time-step code should be accepted', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final nextCode = OTP.generateTOTPCodeString(
        secret,
        now + 30000,
        isGoogle: true,
        algorithm: Algorithm.SHA1,
      );
      expect(totpService.verifyTOTP(secret, nextCode), isTrue);
    });

    test('incorrect code should be rejected', () {
      expect(totpService.verifyTOTP(secret, '999999'),
          isFalse); // highly unlikely to match
    });

    test('malformed length should be rejected', () {
      expect(totpService.verifyTOTP(secret, '12345'), isFalse);
      expect(totpService.verifyTOTP(secret, '1234567'), isFalse);
    });

    test('leading-zero handling with string input', () {
      // Find a time step that generates a leading zero code
      final now = DateTime.now().millisecondsSinceEpoch;
      for (int i = 0; i < 10000; i++) {
        final t = now - (i * 30000);
        final c = OTP.generateTOTPCodeString(secret, t,
            isGoogle: true, algorithm: Algorithm.SHA1);
        if (c.startsWith('0')) {
          expect(c.length, 6);
          break;
        }
      }

      // Since we just need to verify how our service parses strings, we can inject a mock time.
      // But verifyTOTP uses DateTime.now(). So we just test that "012345" length is 6.
      // The real service will accept leading zero strings because it just trims and checks length.
      expect(totpService.verifyTOTP(secret, ' 12345'), isFalse); // Trimmed is 5
      expect(totpService.verifyTOTP(secret, '012345'),
          isFalse); // It won't match the current time, but it won't fail validation early.
    });

    test('OTP outside allowed tolerance should be rejected', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final oldCode = OTP.generateTOTPCodeString(
        secret,
        now - 60000, // 2 steps old
        isGoogle: true,
        algorithm: Algorithm.SHA1,
      );
      expect(totpService.verifyTOTP(secret, oldCode), isFalse);
    });

    test('input string should be normalized and parsed safely', () {
      final now = DateTime.now().millisecondsSinceEpoch;
      final currentCode = OTP.generateTOTPCodeString(
        secret,
        now,
        isGoogle: true,
        algorithm: Algorithm.SHA1,
      );
      // Padded with spaces
      expect(totpService.verifyTOTP(secret, ' $currentCode '), isTrue);
      // Malformed digits
      expect(totpService.verifyTOTP(secret, '12A456'), isFalse);
    });
  });
}
