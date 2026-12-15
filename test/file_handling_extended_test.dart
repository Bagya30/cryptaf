import 'package:flutter_test/flutter_test.dart';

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

    test('Routes null filename -> download', () {
      expect(classifyPreviewType(null), equals('download'));
    });
  });
}
