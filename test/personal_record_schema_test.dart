import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/services/personal_record_schema.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('normalizes the existing password, expiry and activity schemas', () {
    final time = DateTime(2028, 2, 29);
    final timestamp = Timestamp.fromDate(time);
    expect(passwordWebsite({'title': 'Expo password'}), 'Expo password');
    expect(passwordWebsite({'website': 'Flutter password', 'title': 'Expo'}),
        'Flutter password');
    expect(expiryTitle({'docName': 'Passport'}), 'Passport');
    expect(expiryType({'category': 'Travel'}), 'Travel');
    expect(expiryDay({'expiryDate': timestamp}), DateTime.utc(2028, 2, 29));
    expect(expiryDay({'expiryDateIso': '2028-03-01', 'expiryDate': timestamp}),
        DateTime.utc(2028, 3, 1));
    expect(expiryDay({'expiryDateIso': '2027-02-29'}), isNull);
    expect(activityType({'action': 'password_added'}), 'password_added');
    expect(activityTime({'timestamp': timestamp}), time);
    expect(
        activityTime(
            {'timestampIso': '2028-02-28T12:00:00Z', 'createdAt': timestamp}),
        DateTime.utc(2028, 2, 28, 12).toLocal());
    expect(activityTime({'timestampIso': 'invalid', 'createdAt': timestamp}),
        time);
  });

  test('preserves Quill formatting and blocks different legacy plain text', () {
    final operations = [
      {
        'insert': 'Keep the original',
        'attributes': {'bold': true}
      },
      {
        'insert': '\n',
        'attributes': {'header': 2}
      },
    ];
    final rich = readWillDelta(jsonEncode(operations));
    final legacy = plainWill('Keep the original');
    expect(rich.toDelta().toJson(), operations);
    expect(() => selectWill(rich, legacy, null, 'new'),
        throwsA(isA<DigitalWillConflict>()));
    expect(selectWill(rich, legacy, 'seen', 'seen'), rich);
    expect(selectWill(null, legacy, null, 'first'), legacy);
    expect(
        selectWill(plainWill('Keep the original'), legacy, null, 'first')
            .toPlainText(),
        legacy.toPlainText());
    expect(() => readWillDelta('[{"delete":1}]'), throwsFormatException);
  });

  test('computes the same revision as Expo for the same encrypted record', () {
    expect(
        willRecordRevision({
          'cryptoVersion': 2,
          'encryptedContent': {'v': 2, 'iv': 'a', 'ciphertext': 'b'},
        }),
        '6783a31eabf68ccc0660f935c0826282bdd2241f3a80a9f2d10d59aea9ebb5d8');
    expect(willRecordRevision(null), isNull);
  });
}
