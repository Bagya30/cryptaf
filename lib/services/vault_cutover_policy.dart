import 'package:cloud_firestore/cloud_firestore.dart';

DocumentReference<Map<String, dynamic>> vaultCutoverPolicy(
  FirebaseFirestore firestore,
  String uid,
) =>
    firestore.doc('users/$uid/privateInheritanceKeys/cutoverPolicy');

bool permitsVaultCutover(Map<String, dynamic>? data, String capability) =>
    data?['schemaVersion'] == 1 &&
    data?['compatibleReaders'] == true &&
    data?[capability] == true;
