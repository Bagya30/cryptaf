import 'package:cryptaf/services/auth_service.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  Future<String?> resolve({
    Map<String, dynamic>? profile = const {},
    Map<String, dynamic>? policy,
    String? tokenFactor,
    bool enrolled = false,
    String Function(String)? open,
  }) =>
      resolveAccountSecondFactor(
        profile: profile,
        policy: policy,
        providerFactor: tokenFactor,
        hasEnrolledFactor: () async => enrolled,
        openLegacySeed:
            open ?? (_) => throw StateError('Unexpected legacy seed'),
      );

  Matcher blocked(String code) => throwsA(
      isA<AccountSecurityException>().having((e) => e.code, 'code', code));

  test('new and older owner profiles without enabled MFA are admitted',
      () async {
    expect(await resolve(profile: {'email': 'new@example.test'}), isNull);
    expect(
        await resolve(
            profile: {'twoFactorEnabled': false, 'totpSecret': 'retained'}),
        isNull);
  });

  test('missing profiles and malformed settings fail closed', () async {
    await expectLater(resolve(profile: null), blocked('profile-missing'));
    await expectLater(resolve(profile: {'totpSecret': 'ambiguous'}),
        blocked('legacy-factor-invalid'));
    await expectLater(resolve(policy: {'enforceProviderMfa': 'false'}),
        blocked('policy-invalid'));
  });

  test('an enrolled factor or server policy requires a Firebase TOTP claim',
      () async {
    await expectLater(
        resolve(enrolled: true), blocked('provider-factor-required'));
    await expectLater(
        resolve(policy: {'enforceProviderMfa': true}, tokenFactor: 'phone'),
        blocked('provider-factor-required'));
    expect(
        await resolve(
            policy: {'enforceProviderMfa': true},
            tokenFactor: 'totp',
            enrolled: true),
        isNull);
  });

  test('enabled legacy MFA requires a valid seed or verified Firebase TOTP',
      () async {
    await expectLater(resolve(profile: {'twoFactorEnabled': true}),
        blocked('legacy-factor-missing'));
    expect(
        await resolve(
          profile: {'twoFactorEnabled': true, 'totpSecret': 'wrapped'},
          open: (value) {
            expect(value, 'wrapped');
            return 'JBSWY3DPEHPK3PXP';
          },
        ),
        'JBSWY3DPEHPK3PXP');
    await expectLater(
        resolve(
          profile: {'twoFactorEnabled': true, 'totpSecret': 'wrapped'},
          open: (_) => throw const AccountSecurityException(
              'legacy-factor-review-unavailable', 'fixture'),
        ),
        blocked('legacy-factor-review-unavailable'));
    expect(
        await resolve(profile: {'twoFactorEnabled': true}, tokenFactor: 'totp'),
        isNull);
  });
}
