import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:fake_cloud_firestore/fake_cloud_firestore.dart';
import 'package:firebase_auth_mocks/firebase_auth_mocks.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:cryptaf/services/firestore_service.dart';

void main() {
  setUp(() {
    FirestoreService.clearCheckInDebounceCache();
  });

  test('computeEffectiveDeadline derives from resetAt + duration and fails closed on invalid input', () {
    final resetAt = DateTime.utc(2026, 1, 1, 12, 0, 0);
    final effective = FirestoreService.computeEffectiveDeadline({
      'emergencyEnabled': true,
      'emergencyResetAt': Timestamp.fromDate(resetAt),
      'emergencyDurationHours': 24,
    });
    expect(effective, equals(DateTime.utc(2026, 1, 2, 12, 0, 0)));

    // Disabled -> null
    expect(
      FirestoreService.computeEffectiveDeadline({
        'emergencyEnabled': false,
        'emergencyResetAt': Timestamp.fromDate(resetAt),
        'emergencyDurationHours': 24,
      }),
      isNull,
    );

    // Invalid duration with resetAt -> null (must not fall back to emergencyDeadline)
    expect(
      FirestoreService.computeEffectiveDeadline({
        'emergencyEnabled': true,
        'emergencyResetAt': Timestamp.fromDate(resetAt),
        'emergencyDurationHours': 0,
        'emergencyDeadline': Timestamp.fromDate(DateTime.utc(2025, 1, 1)),
      }),
      isNull,
    );

    // Legacy fallback when resetAt is absent
    expect(
      FirestoreService.computeEffectiveDeadline({
        'emergencyEnabled': true,
        'emergencyDeadline': Timestamp.fromDate(DateTime.utc(2026, 2, 1)),
      }),
      equals(DateTime.utc(2026, 2, 1)),
    );
  });

  test('Atomic enable, duration change, re-arm, and disable remove legacy emergencyDeadline', () async {
    final fakeDb = FakeFirebaseFirestore();
    final mockAuth = MockFirebaseAuth(
      signedIn: true,
      mockUser: MockUser(uid: 'owner1', email: 'owner@example.com'),
    );

    // Seed legacy root duration and stale emergencyDeadline
    await fakeDb.collection('users').doc('owner1').set({
      'emergencyDurationHours': 48,
    });
    await fakeDb
        .collection('users')
        .doc('owner1')
        .collection('publicMeta')
        .doc('info')
        .set({
      'emergencyDeadline': Timestamp.fromDate(DateTime.utc(2025, 1, 1)),
      'emergencyStatus': 'expired',
    });

    final service = FirestoreService(db: fakeDb, auth: mockAuth);

    await service.updateEmergencySettings(true);
    var info = (await fakeDb
            .collection('users')
            .doc('owner1')
            .collection('publicMeta')
            .doc('info')
            .get())
        .data()!;
    expect(info['emergencyEnabled'], isTrue);
    expect(info['emergencyStatus'], equals('active'));
    expect(info['emergencyDurationHours'], equals(48));
    expect(info['emergencyResetAt'], isA<Timestamp>());
    expect(info.containsKey('emergencyDeadline'), isFalse);

    final existingAnchor = info['emergencyResetAt'];
    await service.setEmergencyDuration(720);
    info = (await fakeDb
            .collection('users')
            .doc('owner1')
            .collection('publicMeta')
            .doc('info')
            .get())
        .data()!;
    expect(info['emergencyDurationHours'], equals(720));
    expect(info['emergencyResetAt'], existingAnchor);

    await service.updateEmergencySettings(false);
    info = (await fakeDb
            .collection('users')
            .doc('owner1')
            .collection('publicMeta')
            .doc('info')
            .get())
        .data()!;
    expect(info['emergencyEnabled'], isFalse);
    expect(info['emergencyStatus'], equals('disabled'));
    expect(info.containsKey('emergencyResetAt'), isFalse);
    expect(info.containsKey('emergencyDeadline'), isFalse);
  });

  test('Background presence cannot reset a deadline; explicit owner check-in can', () async {
    final fakeDb = FakeFirebaseFirestore();
    final mockAuth = MockFirebaseAuth(
      signedIn: true,
      mockUser: MockUser(uid: 'owner1', email: 'owner@example.com'),
    );

    DateTime fakeNow = DateTime.utc(2026, 6, 1, 10, 0, 0);
    final service = FirestoreService(
      db: fakeDb,
      auth: mockAuth,
      nowProvider: () => fakeNow,
    );

    await fakeDb
        .collection('users')
        .doc('owner1')
        .collection('publicMeta')
        .doc('info')
        .set({
      'emergencyEnabled': true,
      'emergencyStatus': 'active',
      'emergencyDurationHours': 24,
      'emergencyResetAt': Timestamp.fromDate(fakeNow.subtract(const Duration(hours: 1))),
    });

    await fakeDb.doc('users/owner1').set({'fixture': true});
    final ref = fakeDb.doc('users/owner1/publicMeta/info');
    final previous = (await ref.get()).data();

    // First presence update runs
    expect(await service.updateLastActive(), isTrue);
    expect((await ref.get()).data(), previous);
    // Immediate second presence update is debounced
    fakeNow = fakeNow.add(const Duration(minutes: 1));
    expect(await service.updateLastActive(), isFalse);

    // Explicit resetEmergencyTimer bypasses debounce
    await service.resetEmergencyTimer();
    final logs = await fakeDb
        .collection('users')
        .doc('owner1')
        .collection('activity_logs')
        .get();
    expect(logs.docs.length, equals(1));

    final checkedIn = (await ref.get()).data();
    expect(checkedIn?['emergencyAction'], 'checkIn');
    expect(checkedIn?['emergencyResetAt'], isNot(previous?['emergencyResetAt']));
    await mockAuth.signOut();
    expect(await service.updateLastActive(), isFalse);
    expect((await ref.get()).data(), checkedIn);
    // After debounce window, private presence can be updated again
    await mockAuth.signInWithEmailAndPassword(email: 'owner@example.com', password: 'synthetic');
    fakeNow = fakeNow.add(const Duration(minutes: 6));
    expect(await service.updateLastActive(), isTrue);
    expect((await ref.get()).data(), checkedIn);
  });
}
