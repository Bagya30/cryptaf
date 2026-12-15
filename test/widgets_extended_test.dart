import 'package:flutter_test/flutter_test.dart';

String? parseNomineeOwnerUid(String rawUri) {
  final uri = Uri.tryParse(rawUri);
  if (uri == null) return null;
  if (uri.path != '/nominee-access') return null;
  final uid = uri.queryParameters['vaultOwner']?.trim();
  if (uid == null || uid.isEmpty) return null;
  return uid;
}

void main() {
  group('Nominee Deep-Link & Validator Tests', () {
    test('Extracts valid vaultOwner UID from /nominee-access', () {
      expect(parseNomineeOwnerUid('https://cryptaf-36296.web.app/nominee-access?vaultOwner=uid123'), 'uid123');
    });

    test('Returns null when vaultOwner is missing', () {
      expect(parseNomineeOwnerUid('https://cryptaf-36296.web.app/nominee-access'), isNull);
    });

    test('Returns null when vaultOwner is empty', () {
      expect(parseNomineeOwnerUid('https://cryptaf-36296.web.app/nominee-access?vaultOwner='), isNull);
    });

    test('Returns null for unrelated path', () {
      expect(parseNomineeOwnerUid('https://cryptaf-36296.web.app/login?vaultOwner=uid123'), isNull);
    });
  });
}
