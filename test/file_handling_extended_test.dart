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
      'Tax_Return_2026.Pdf': 'pdf',
      'scan.png': 'image',
      'SCAN.PNG': 'image',
      'photo.jpg': 'image',
      'photo.jpeg': 'image',
      'PHOTO.JPEG': 'image',
      'anim.gif': 'image',
      'avatar.webp': 'image',
      'notes.txt': 'text',
      'NOTES.TXT': 'text',
      'config.json': 'text',
      'export.csv': 'text',
      'readme.md': 'text',
      'data.xml': 'text',
      'app.log': 'text',
      'contract.docx': 'download',
      'ledger.xlsx': 'download',
      'deck.pptx': 'download',
      'archive.zip': 'download',
      'backup.tar.gz': 'download',
      'multi.dot.name.pdf': 'pdf',
      'multi.dot.image.png': 'image',
      'no_extension': 'download',
      'trailing_dot.': 'download',
      '  spaced.pdf  ': 'pdf',
      '': 'download',
      'report.Pdf': 'pdf',
      'avatar.Png': 'image',
      'photo.JPG': 'image',
      'banner.WEBP': 'image',
      'anim.GIF': 'image',
      'policy.MD': 'text',
      'audit.JSON': 'text',
      'ledger.CSV': 'text',
      'schema.XML': 'text',
      'trace.LOG': 'text',
      'video.mp4': 'download',
      'audio.mp3': 'download',
      'key.pem': 'download',
      'cert.crt': 'download',
      'installer.apk': 'download',
      'disk.iso': 'download',
      'a.b.c.d.txt': 'text',
      'a.b.c.d.jpg': 'image',
      '.hiddenfile': 'download',
      '   ': 'download',
    };

    for (final entry in expected.entries) {
      test('Routes "${entry.key}" -> ${entry.value}', () {
        expect(classifyPreviewType(entry.key), equals(entry.value));
      });
    }
  });
}
