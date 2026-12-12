import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/screens/file_upload_screen.dart';
import 'package:cryptaf/services/crypto_service.dart';
import 'package:cryptaf/services/vault_upload_service.dart';
import 'package:cryptaf/widgets/gradient_button.dart';

void main() {
  List<PlatformFile> makeSampleFiles() => [
        PlatformFile(
          name: 'first.txt',
          size: 5,
          bytes: Uint8List.fromList(utf8.encode('first')),
        ),
        PlatformFile(
          name: 'second.txt',
          size: 6,
          bytes: Uint8List.fromList(utf8.encode('second')),
        ),
      ];

  Future<void> scrollAndTap(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await tester.pump();
    await tester.tap(finder);
    await tester.pump();
  }

  Future<({String uid, String key})?> unlockRootKey() async =>
      (uid: 'file-owner', key: base64Encode(Uint8List(32)));

  Future<void> finishEncryption(WidgetTester tester) async {
    for (var i = 0; i < 25; i++) {
      await tester.pump(const Duration(milliseconds: 25));
    }
  }

  testWidgets(
      'Declining nominee key confirmation cancels upload before any file uploads',
      (WidgetTester tester) async {
    int uploadCalls = 0;
    final service = VaultUploadService(
      uploadBlob: (_, __, ___) async {
        uploadCalls++;
        return 'https://example.invalid/blob.enc';
      },
      saveRootMetadata: (_, record) async {},
    );

    await tester.pumpWidget(MaterialApp(
      home: FileUploadScreen(
        uploadService: service,
        unlockRootKey: unlockRootKey,
        initialFiles: makeSampleFiles(),
        skipStorageCheck: true,
      ),
    ));
    await tester.pump();

    // Accurate UI copy check (no blanket Zero Knowledge claims)
    expect(find.textContaining('Zero Knowledge'), findsNothing);
    expect(find.text('Client-Side File Encryption'), findsOneWidget);

    await scrollAndTap(tester, find.text('Allow Nominee Auto-Inheritance'));
    await scrollAndTap(tester, find.text('Encrypt & Upload'));
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('Save Nominee Access Key Before Upload'), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pump(const Duration(milliseconds: 100));

    expect(uploadCalls, equals(0));
  });

  testWidgets(
      'Partial batch failure preserves nominee key on retry and skips completed file',
      (WidgetTester tester) async {
    final savedNomineeEnvelopes = <Object?>[];
    final uploadedFileNames = <String>[];
    bool failSecond = true;

    final service = VaultUploadService(
      uploadBlob: (name, _, __) async {
        uploadedFileNames.add(name);
        if (failSecond && name == 'second.txt.enc') {
          throw Exception('Simulated upload failure');
        }
        return 'https://example.invalid/$name';
      },
      saveRootMetadata: (_, record) async {
        savedNomineeEnvelopes.add(record['nomineeWrappedDEK']);
      },
    );

    await tester.pumpWidget(MaterialApp(
      home: FileUploadScreen(
        uploadService: service,
        unlockRootKey: unlockRootKey,
        cryptoService: CryptoService(),
        initialFiles: makeSampleFiles(),
        skipStorageCheck: true,
      ),
    ));
    await tester.pump();

    await scrollAndTap(tester, find.text('Allow Nominee Auto-Inheritance'));

    // Start upload -> confirm key before upload starts
    await scrollAndTap(tester, find.text('Encrypt & Upload'));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('Save Nominee Access Key Before Upload'), findsOneWidget);

    // Capture displayed nominee key from SelectableText
    final keyWidget =
        tester.widget<SelectableText>(find.byType(SelectableText));
    final displayedKey = keyWidget.data!;
    expect(displayedKey.length, equals(12));

    await tester.tap(find.text('I Have Saved This Key'));
    await finishEncryption(tester);

    // First succeeded, second failed; user stays on screen with clear summary
    expect(uploadedFileNames, equals(['first.txt.enc', 'second.txt.enc']));
    expect(find.textContaining('Succeeded: 1, Failed: 1, Uncertain'),
        findsAtLeastNWidgets(1));
    expect(find.text('Completed'), findsOneWidget);
    expect(find.text('Failed'), findsOneWidget);

    // Retry batch -> should NOT re-prompt for a new key and should skip first.txt
    failSecond = false;
    uploadedFileNames.clear();
    await scrollAndTap(tester, find.text('Encrypt & Upload'));
    await finishEncryption(tester);

    expect(find.text('Save Nominee Access Key Before Upload'), findsNothing);
    expect(uploadedFileNames, equals(['second.txt.enc']));
    expect(savedNomineeEnvelopes.length, equals(2));
  });

  testWidgets(
      'Disables controls and prevents duplicate submissions while uploading',
      (WidgetTester tester) async {
    final uploadCompleter = Completer<String?>();
    int uploadStarts = 0;

    final service = VaultUploadService(
      uploadBlob: (name, _, __) {
        uploadStarts++;
        return uploadCompleter.future;
      },
      saveRootMetadata: (_, record) async {},
    );

    await tester.pumpWidget(MaterialApp(
      home: FileUploadScreen(
        uploadService: service,
        unlockRootKey: unlockRootKey,
        initialFiles: [makeSampleFiles().first],
        skipStorageCheck: true,
      ),
    ));
    await tester.pump();

    await scrollAndTap(tester, find.text('Encrypt & Upload'));
    await tester.pump();

    expect(uploadStarts, equals(1));
    final encryption =
        tester.widget<SwitchListTile>(find.byType(SwitchListTile).first);
    expect(encryption.onChanged, isNull);

    // Duplicate tap while uploading (GradientButton has onPressed: null)
    await tester.tap(find.byType(GradientButton), warnIfMissed: false);
    await tester.pump();
    expect(uploadStarts, equals(1));

    uploadCompleter.complete('https://example.invalid/done.enc');
    await tester.pump(const Duration(milliseconds: 200));
  });

  testWidgets(
      'Duplicate filenames are tracked independently and both upload/retry properly',
      (WidgetTester tester) async {
    final uploadedSizes = <int>[];
    bool failSecond = true;

    final service = VaultUploadService(
      uploadBlob: (name, bytes, _) async {
        uploadedSizes.add(bytes.length);
        if (failSecond && uploadedSizes.length == 2) {
          throw Exception('Simulated failure on second duplicate-name file');
        }
        return 'https://example.invalid/${uploadedSizes.length}.enc';
      },
      saveRootMetadata: (_, record) async {},
    );

    final dupFiles = [
      PlatformFile(
        name: 'dup.pdf',
        size: 3,
        bytes: Uint8List.fromList([1, 2, 3]),
      ),
      PlatformFile(
        name: 'dup.pdf',
        size: 6,
        bytes: Uint8List.fromList([4, 5, 6, 7, 8, 9]),
      ),
    ];

    await tester.pumpWidget(MaterialApp(
      home: FileUploadScreen(
        uploadService: service,
        unlockRootKey: unlockRootKey,
        initialFiles: dupFiles,
        skipStorageCheck: true,
      ),
    ));
    await tester.pump();

    await scrollAndTap(tester, find.text('Encrypt & Upload'));
    await finishEncryption(tester);

    // Both duplicate-named files attempted
    expect(uploadedSizes.length, equals(2));
    expect(find.text('Completed'), findsOneWidget);
    expect(find.text('Failed'), findsOneWidget);

    // Retry only retries the second index
    failSecond = false;
    uploadedSizes.clear();
    await scrollAndTap(tester, find.text('Encrypt & Upload'));
    await finishEncryption(tester);

    expect(uploadedSizes.length, equals(1));
  });

  testWidgets(
      'Preserves batch settings across retries and prevents duplicate submit during async key confirmation',
      (WidgetTester tester) async {
    final confirmCompleter = Completer<bool>();
    int confirmCalls = 0;
    final savedCategories = <String>[];
    bool failSecond = true;

    final service = VaultUploadService(
      uploadBlob: (name, _, __) async {
        if (failSecond && name == 'second.txt.enc') {
          throw Exception('Simulated upload failure');
        }
        return 'https://example.invalid/$name';
      },
      saveRootMetadata: (_, record) async {
        savedCategories.add(record['category'] as String);
      },
    );

    await tester.pumpWidget(MaterialApp(
      home: FileUploadScreen(
        uploadService: service,
        unlockRootKey: unlockRootKey,
        initialFiles: makeSampleFiles(),
        skipStorageCheck: true,
        confirmNomineeKeyOverride: (_) {
          confirmCalls++;
          return confirmCompleter.future;
        },
      ),
    ));
    await tester.pump();

    await scrollAndTap(tester, find.text('Allow Nominee Auto-Inheritance'));

    // Tap twice while confirmation is awaiting
    await scrollAndTap(tester, find.text('Encrypt & Upload'));
    await tester.tap(find.byType(GradientButton), warnIfMissed: false);
    await tester.pump();
    expect(confirmCalls, equals(1));

    confirmCompleter.complete(true);
    await finishEncryption(tester);
    expect(savedCategories, equals(['Documents']));

    // Settings remain locked after partial failure
    final encryption =
        tester.widget<SwitchListTile>(find.byType(SwitchListTile).first);
    expect(encryption.onChanged, isNull);

    // Retry preserves original batch settings without re-confirming key
    failSecond = false;
    await scrollAndTap(tester, find.text('Encrypt & Upload'));
    await finishEncryption(tester);

    expect(confirmCalls, equals(1));
    expect(savedCategories, equals(['Documents', 'Documents']));
  });
}
