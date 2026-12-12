import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:crypto/crypto.dart';
import 'package:flutter_quill/flutter_quill.dart';

String firstStoredText(Object? first, Object? second, [String fallback = '']) {
  if (first is String && first.trim().isNotEmpty) return first;
  if (second is String && second.trim().isNotEmpty) return second;
  return fallback;
}

String passwordWebsite(Map<String, dynamic> data) => firstStoredText(
    data['website'],
    data['title'],
    firstStoredText(data['url'], null, 'Unknown'));

String expiryTitle(Map<String, dynamic> data) =>
    firstStoredText(data['title'], data['docName'], 'Document');

String expiryType(Map<String, dynamic> data) =>
    firstStoredText(data['type'], data['category'], 'Other');

// Represent the calendar day in UTC so comparisons do not vary across DST.
DateTime? expiryDay(Map<String, dynamic> data) {
  final iso = data['expiryDateIso'];
  if (iso is String && RegExp(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}$').hasMatch(iso)) {
    final parsed = DateTime.tryParse('${iso}T00:00:00Z');
    if (parsed != null &&
        parsed.year > 0 &&
        parsed.toIso8601String().substring(0, 10) == iso) {
      return parsed;
    }
  }
  final stamp = data['expiryDate'];
  if (stamp is Timestamp) {
    final date = stamp.toDate();
    return DateTime.utc(date.year, date.month, date.day);
  }
  return null;
}

String activityType(Map<String, dynamic> data) =>
    firstStoredText(data['type'], data['action'], 'unknown');

DateTime? activityTime(Map<String, dynamic> data) {
  final timestamp = data['timestamp'];
  if (timestamp is Timestamp) return timestamp.toDate();
  final iso = data['timestampIso'];
  if (iso is String) {
    final parsed = DateTime.tryParse(iso);
    if (parsed != null) return parsed.toLocal();
  }
  final creation = data['createdAt'];
  return creation is Timestamp ? creation.toDate() : null;
}

String? willRecordRevision(Map<String, dynamic>? data) {
  if (data == null) return null;
  final field = data['encryptedContent'];
  if (data['cryptoVersion'] == 2 &&
      field is Map<String, dynamic> &&
      field['v'] == 2 &&
      field['iv'] is String &&
      field['ciphertext'] is String) {
    return sha256
        .convert(utf8.encode('${field['iv']}:${field['ciphertext']}'))
        .toString();
  }
  final legacy = data['contentEncrypted'];
  if ((data['cryptoVersion'] == null || data['cryptoVersion'] == 1) &&
      !data.containsKey('encryptedContent') &&
      legacy is String) {
    return sha256.convert(utf8.encode(legacy)).toString();
  }
  throw const FormatException('Unsupported Digital Will record.');
}

Document plainWill(String plaintext) => Document.fromJson([
      {'insert': '$plaintext\n'}
    ]);

Document readWillDelta(String plaintext) {
  final decoded = jsonDecode(plaintext);
  if (decoded is! List ||
      decoded.isEmpty ||
      !decoded.every((op) =>
          op is Map<String, dynamic> &&
          op.keys.every((key) => key == 'insert' || key == 'attributes') &&
          ((op['insert'] is String && (op['insert'] as String).isNotEmpty) ||
              (op['insert'] is Map && (op['insert'] as Map).length == 1)) &&
          (!op.containsKey('attributes') || op['attributes'] is Map))) {
    throw const FormatException('Unsupported Digital Will text format.');
  }
  final last = (decoded.last as Map)['insert'];
  if (last is! String || !last.endsWith('\n')) {
    throw const FormatException('Incomplete Digital Will text.');
  }
  return Document.fromJson(decoded);
}

class DigitalWillConflict implements Exception {
  const DigitalWillConflict();
}

Document selectWill(Document? canonical, Document? legacy,
    String? storedLegacyRevision, String? legacyRevision) {
  if (canonical != null &&
      legacy != null &&
      storedLegacyRevision != legacyRevision) {
    final hasFormatting = canonical.toDelta().toJson().any((operation) =>
        operation['insert'] is! String ||
        (operation['attributes'] as Map?)?.isNotEmpty == true);
    if (hasFormatting || canonical.toPlainText() != legacy.toPlainText()) {
      throw const DigitalWillConflict();
    }
  }
  return canonical ?? legacy ?? Document();
}
