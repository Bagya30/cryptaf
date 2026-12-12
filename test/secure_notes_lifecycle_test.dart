import 'package:cryptaf/screens/secure_notes_screen.dart';
import 'package:cryptaf/services/firestore_service.dart';
import 'package:cryptaf/services/user_key_service.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('vault lock and backgrounding clear note drafts', (tester) async {
    final auth = MockFirebaseAuth(
      signedIn: true,
      mockUser: MockUser(uid: 'note-owner'),
    );
    final service = FirestoreService(db: FakeFirebaseFirestore(), auth: auth);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester
        .pumpWidget(MaterialApp(home: SecureNotesScreen(firestore: service)));
    await tester.pump();

    Future<void> openDraft() async {
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      await tester.tap(find.text('Add Note'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
    }

    await openDraft();
    await tester.enterText(find.byType(TextField).first, 'lock fixture');
    UserRootKeySession.clear();
    await tester.pump();
    expect(find.text('lock fixture'), findsNothing);
    expect(find.byType(TextField), findsNothing);

    await openDraft();
    await tester.enterText(find.byType(TextField).last, 'background fixture');
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    expect(find.text('background fixture'), findsNothing);

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await openDraft();
    expect(find.byType(TextField), findsNWidgets(2));
    expect(
        tester.widget<TextField>(find.byType(TextField).last).controller!.text,
        isEmpty);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
