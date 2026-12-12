import 'dart:convert';

import 'package:cryptaf/services/personal_vault_crypto_helper.dart';

String encodeVaultBackup(List<Map<String, dynamic>> records, String rootKey) {
  final envelope = PersonalVaultCryptoHelper().encryptFieldV2(
    jsonEncode(records),
    rootKey,
  );
  return jsonEncode(envelope);
}
