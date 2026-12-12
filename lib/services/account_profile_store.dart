import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

Future<void> createAccountProfileIfAbsent(
  FirebaseAuth auth,
  FirebaseFirestore db,
  User user,
) async {
  final profile = db.collection('users').doc(user.uid);
  await db.runTransaction((transaction) async {
    if (auth.currentUser?.uid != user.uid) {
      throw StateError('The account changed during setup.');
    }

    final current = await transaction.get(profile);
    if (auth.currentUser?.uid != user.uid) {
      throw StateError('The account changed during setup.');
    }
    if (current.exists) return;

    transaction.set(profile, {
      'email': user.email,
      'createdAt': FieldValue.serverTimestamp(),
    });
  });
}
