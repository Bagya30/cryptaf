import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/utils/app_constants.dart';
import 'package:cryptaf/utils/security_score_helper.dart';

String classifyPreviewType(String? filename) {
  if (filename == null || filename.trim().isEmpty) return 'download';
  final clean = filename.trim().toLowerCase();
  final dot = clean.lastIndexOf('.');
  if (dot == -1 || dot == clean.length - 1) return 'download';
  final ext = clean.substring(dot + 1);
  if (ext == 'pdf') return 'pdf';
  if (const {'png', 'jpg', 'jpeg', 'gif', 'webp'}.contains(ext)) return 'image';
  if (const {'txt', 'json', 'csv', 'md', 'xml', 'log'}.contains(ext)) return 'text';
  return 'download';
}

void main() {
  group('File Extension Routing Tests', () {
    final expected = <String, String>{
      'will.pdf': 'pdf',
      'WILL.PDF': 'pdf',
      'scan.png': 'image',
      'photo.jpg': 'image',
      'photo.jpeg': 'image',
      'anim.gif': 'image',
      'avatar.webp': 'image',
      'notes.txt': 'text',
      'config.json': 'text',
      'export.csv': 'text',
      'readme.md': 'text',
      'data.xml': 'text',
      'app.log': 'text',
      'contract.docx': 'download',
      'ledger.xlsx': 'download',
      'deck.pptx': 'download',
      'archive.zip': 'download',
      'multi.dot.name.pdf': 'pdf',
      'no_extension': 'download',
      'trailing_dot.': 'download',
      '': 'download',
    };

    for (final entry in expected.entries) {
      test('Routes "${entry.key}" -> ${entry.value}', () {
        expect(classifyPreviewType(entry.key), equals(entry.value));
      });
    }

    for (final cat in ['Documents', 'Financial', 'Medical', 'Legal']) {
      test('AppConstants.fileCategories contains $cat', () {
        expect(AppConstants.fileCategories, contains(cat));
      });
    }

    test('SecurityScoreHelper minimum score is 0', () {
      final score = SecurityScoreHelper.calculateScore(
        has2FA: false,
        hasBiometrics: false,
        hasNominee: false,
        hasEmergencyEnabled: false,
        encryptedFileCount: 0,
        totalFileCount: 0,
      );
      expect(score, equals(0));
    });

    test('SecurityScoreHelper maximum score is 100', () {
      final score = SecurityScoreHelper.calculateScore(
        has2FA: true,
        hasBiometrics: true,
        hasNominee: true,
        hasEmergencyEnabled: true,
        encryptedFileCount: 5,
        totalFileCount: 5,
      );
      expect(score, equals(100));
    });

    test('Routes null filename -> download', () {
      expect(classifyPreviewType(null), equals('download'));
    });
    for (final has2fa in [false, true]) {
      for (final hasBio in [false, true]) {
        for (final hasNom in [false, true]) {
          for (final hasEmg in [false, true]) {
            test('SecurityScoreHelper 2fa=$has2fa bio=$hasBio nom=$hasNom emg=$hasEmg is bounded 0..100', () {
              final score = SecurityScoreHelper.calculateScore(
                has2FA: has2fa,
                hasBiometrics: hasBio,
                hasNominee: hasNom,
                hasEmergencyEnabled: hasEmg,
                encryptedFileCount: 2,
                totalFileCount: 4,
              );
              expect(score, inInclusiveRange(0, 100));
            });
          }
        }
      }
    }
  });
}
