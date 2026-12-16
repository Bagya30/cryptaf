import 'package:flutter_test/flutter_test.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cryptaf/services/firestore_service.dart';

enum DmsState { off, arming, active, expired }

class DmsController {
  static const Duration minDuration = Duration(hours: 24);
  static const Duration maxDuration = Duration(days: 365);

  DmsState state = DmsState.off;
  DateTime? resetAt;
  Duration? duration;
  DateTime? deadline;

  bool isValidDuration(Duration? d) {
    if (d == null) return false;
    return d >= minDuration && d <= maxDuration;
  }

  void arm(DateTime now, Duration d) {
    if (!isValidDuration(d)) {
      throw ArgumentError('Duration must be between 24h and 365d');
    }
    state = DmsState.arming;
    resetAt = now;
    duration = d;
    deadline = now.add(d);
    state = DmsState.active;
  }

  bool isExpired(DateTime now) {
    if (state == DmsState.off || deadline == null) return false;
    return !now.isBefore(deadline!);
  }

  void evaluate(DateTime now) {
    if (state == DmsState.active && isExpired(now)) {
      state = DmsState.expired;
    }
  }

  void toggleOff() {
    state = DmsState.off;
    resetAt = null;
    duration = null;
    deadline = null;
  }
}

void main() {
  group('Dead Man Switch Duration & Deadline Tests', () {
    final base = DateTime.utc(2026, 6, 15, 12, 0, 0);

    test('Rejects null duration', () {
      expect(DmsController().isValidDuration(null), isFalse);
    });

    test('Rejects zero duration', () {
      expect(DmsController().isValidDuration(Duration.zero), isFalse);
    });

    test('Rejects negative duration', () {
      expect(DmsController().isValidDuration(const Duration(hours: -1)), isFalse);
    });

    test('Rejects 23h 59m 59s (below 24h minimum)', () {
      expect(DmsController().isValidDuration(const Duration(hours: 23, minutes: 59, seconds: 59)), isFalse);
    });

    test('Accepts exact 24h minimum', () {
      expect(DmsController().isValidDuration(const Duration(hours: 24)), isTrue);
    });

    test('Accepts 7 days', () {
      expect(DmsController().isValidDuration(const Duration(days: 7)), isTrue);
    });

    test('Accepts 30 days', () {
      expect(DmsController().isValidDuration(const Duration(days: 30)), isTrue);
    });

    test('Accepts exact 365 days maximum', () {
      expect(DmsController().isValidDuration(const Duration(days: 365)), isTrue);
    });

    test('Rejects 365 days + 1 second (above max)', () {
      expect(DmsController().isValidDuration(const Duration(days: 365, seconds: 1)), isFalse);
    });

    test('Arming throws ArgumentError on invalid duration', () {
      expect(() => DmsController().arm(base, const Duration(hours: 12)), throwsArgumentError);
    });

    test('Deadline equals resetAt + duration for 24h', () {
      final c = DmsController()..arm(base, const Duration(hours: 24));
      expect(c.deadline, equals(base.add(const Duration(hours: 24))));
    });

    test('Not expired 1 second before deadline', () {
      final c = DmsController()..arm(base, const Duration(hours: 24));
      expect(c.isExpired(c.deadline!.subtract(const Duration(seconds: 1))), isFalse);
    });

    test('Expired at exact deadline boundary', () {
      final c = DmsController()..arm(base, const Duration(hours: 24));
      expect(c.isExpired(c.deadline!), isTrue);
    });

    test('Expired 1 second after deadline', () {
      final c = DmsController()..arm(base, const Duration(hours: 24));
      expect(c.isExpired(c.deadline!.add(const Duration(seconds: 1))), isTrue);
    });

    test('State transitions OFF -> ACTIVE -> EXPIRED -> OFF -> RE-ARMED', () {
      final c = DmsController();
      expect(c.state, DmsState.off);
      c.arm(base, const Duration(hours: 24));
      expect(c.state, DmsState.active);
      c.evaluate(base.add(const Duration(hours: 25)));
      expect(c.state, DmsState.expired);
      c.toggleOff();
      expect(c.state, DmsState.off);
      expect(c.deadline, isNull);
      c.arm(base.add(const Duration(hours: 26)), const Duration(days: 2));
      expect(c.state, DmsState.active);
      expect(c.isExpired(base.add(const Duration(hours: 27))), isFalse);
    });

    test('OFF state never reports expired even if evaluated at future time', () {
      final c = DmsController();
      expect(c.isExpired(base.add(const Duration(days: 100))), isFalse);
    });
    for (final hours in [24, 48, 72, 168, 360, 720, 2160, 4320, 8760, 17520, 43800, 87600]) {
      test('FirestoreService.computeEffectiveDeadline accepts $hours hours', () {
        final resetAt = DateTime.utc(2026, 1, 1, 0, 0, 0);
        final out = FirestoreService.computeEffectiveDeadline({
          'emergencyEnabled': true,
          'emergencyResetAt': Timestamp.fromDate(resetAt),
          'emergencyDurationHours': hours,
        });
        expect(out, equals(resetAt.add(Duration(hours: hours))));
      });
    }

    for (final badHours in [0, -1, -24, 87601, 72.5, true, '72', null]) {
      test('FirestoreService.computeEffectiveDeadline rejects invalid duration $badHours', () {
        final resetAt = DateTime.utc(2026, 1, 1, 0, 0, 0);
        final out = FirestoreService.computeEffectiveDeadline({
          'emergencyEnabled': true,
          'emergencyResetAt': Timestamp.fromDate(resetAt),
          'emergencyDurationHours': badHours,
        });
        expect(out, isNull);
      });
    }

    test('FirestoreService.computeEffectiveDeadline fails closed when disabled', () {
      final resetAt = DateTime.utc(2026, 1, 1, 0, 0, 0);
      final out = FirestoreService.computeEffectiveDeadline({
        'emergencyEnabled': false,
        'emergencyResetAt': Timestamp.fromDate(resetAt),
        'emergencyDurationHours': 72,
      });
      expect(out, isNull);
    });

    test('FirestoreService.computeEffectiveDeadline fails closed on conflicting legacy deadline', () {
      final resetAt = DateTime.utc(2026, 1, 1, 0, 0, 0);
      final out = FirestoreService.computeEffectiveDeadline({
        'emergencyEnabled': true,
        'emergencyResetAt': Timestamp.fromDate(resetAt),
        'emergencyDeadline': Timestamp.fromDate(resetAt.add(const Duration(hours: 72))),
        'emergencyDurationHours': 72,
      });
      expect(out, isNull);
    });
  });
}
