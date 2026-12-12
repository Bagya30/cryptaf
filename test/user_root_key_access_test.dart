import 'package:cryptaf/services/user_key_service.dart';
import 'package:cryptaf/services/user_root_key_access.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const password = 'synthetic vault passphrase';

  test('new Flutter enrollment produces independent 256-bit phrases', () {
    final keys = UserKeyService();
    final generated = List.generate(16, (_) => keys.generateRecoveryPhrase());
    expect(generated.toSet(), hasLength(16));
    for (final phrase in generated) {
      expect(phrase, matches(RegExp(r'^[a-f0-9]{8}( [a-f0-9]{8}){7}$')));
    }
  });
  test('unlocking an existing bundle preserves both wrappers', () async {
    final keys = UserKeyService();
    final original =
        await keys.createUserKeyBundle(password, 'offline fixture');
    var saves = 0;
    final result = await UserRootKeyAccess(keys).open(
      existing: original.bundle.toMap(),
      secret: password,
      createOnly: (_) async => saves++,
    );
    expect(result, original.rootDEKBase64);
    expect(saves, 0);
  });

  test('enrollment requires offline recovery confirmation', () async {
    var saves = 0;
    await expectLater(
      UserRootKeyAccess().open(
        existing: null,
        secret: password,
        enrollmentRecovery: 'new offline fixture',
        createOnly: (_) async => saves++,
      ),
      throwsStateError,
    );
    expect(saves, 0);
  });

  test('unsupported stored bundle never permits fresh enrollment', () async {
    var saves = 0;
    await expectLater(
      UserRootKeyAccess().open(
        existing: {'keyVersion': 3},
        secret: password,
        enrollmentRecovery: 'new offline fixture',
        recoveryAcknowledged: true,
        createOnly: (_) async => saves++,
      ),
      throwsStateError,
    );
    expect(saves, 0);
  });
}
