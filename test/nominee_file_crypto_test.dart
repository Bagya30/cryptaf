import 'dart:convert';

import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/nominee_file_crypto.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final crypto = CryptoService();
  const nomineeKey = 'SyntheticNomineeKey!';

  test('opens Expo split fields with a v2 KDF and raw DEK', () async {
    final dek = crypto.generateDEK();
    final salt = crypto.generateSalt();
    final content = crypto.encryptFileGCM(utf8.encode('Expo fixture'), dek);
    final wrapper = crypto.encryptFileGCM(
      base64Decode(dek),
      await crypto.deriveKeyV2(nomineeKey, salt),
    );
    final record = <String, dynamic>{
      'isInheritable': true,
      'isEncrypted': true,
      'encryptionVersion': 2,
      'iv': content.ivBase64,
      'nomineeSalt': salt,
      'nomineeWrappedDEK': base64Encode(wrapper.ciphertext),
      'nomineeWrapIv': wrapper.ivBase64,
    };
    expect(
      utf8.decode(
          await decryptNomineeFile(record, content.ciphertext, nomineeKey)),
      'Expo fixture',
    );
    await expectLater(decryptNomineeFile(record, content.ciphertext, 'wrong'),
        throwsA(anything));
    await expectLater(
        decryptNomineeFile(
            {...record, 'deleted': true}, content.ciphertext, nomineeKey),
        throwsA(anything));
    await expectLater(
        decryptNomineeFile({...record, 'encryptionVersion': 9},
            content.ciphertext, nomineeKey),
        throwsA(anything));
  });

  test('keeps the Flutter map and base64 DEK format readable', () async {
    final dek = crypto.generateDEK();
    final salt = crypto.generateSalt();
    final content = crypto.encryptFileGCM(utf8.encode('Flutter fixture'), dek);
    final wrapper = crypto.encryptFileGCM(
      utf8.encode(dek),
      crypto.deriveKey(nomineeKey, salt),
      saltBase64: salt,
    );
    final record = <String, dynamic>{
      'isInheritable': true,
      'encrypted': true,
      'iv': content.ivBase64,
      'salt': salt,
      'nomineeWrappedDEK': wrapper.toMap(),
    };
    expect(
      utf8.decode(
          await decryptNomineeFile(record, content.ciphertext, nomineeKey)),
      'Flutter fixture',
    );
  });
}
