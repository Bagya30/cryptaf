import 'dart:convert';
import 'dart:typed_data';

import 'package:cryptaf/services/personal_vault_crypto_helper.dart';
import 'package:cryptaf/services/vault_backup_encoder.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('backup is versioned, root-key encrypted and authenticated', () {
    final key = base64.encode(Uint8List.fromList(List.filled(32, 1)));
    final wrongKey = base64.encode(Uint8List.fromList(List.filled(32, 2)));
    final payload = [
      {'docId': 'test-id', 'name': 'private'}
    ];
    final backup =
        jsonDecode(encodeVaultBackup(payload, key)) as Map<String, dynamic>;
    expect(backup['v'], 2);
    expect(backup, isNot(contains('name')));
    final helper = PersonalVaultCryptoHelper();
    expect(
        jsonDecode(helper.decryptField(v2Envelope: backup, rootDEKBase64: key)),
        payload);
    expect(
        () => helper.decryptField(v2Envelope: backup, rootDEKBase64: wrongKey),
        throwsA(anything));
    final tampered = base64.decode(backup['ciphertext'] as String);
    tampered.last ^= 1;
    backup['ciphertext'] = base64.encode(tampered);
    expect(() => helper.decryptField(v2Envelope: backup, rootDEKBase64: key),
        throwsA(anything));
  });
}
