import 'package:flutter_test/flutter_test.dart';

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
    for (final hours in [24, 48, 72, 168, 360, 720, 2160, 4320, 8760]) {
      test('DmsController arms cleanly for $hours hours', () {
        final ctrl = DmsController();
        final now = DateTime.utc(2026, 1, 1);
        ctrl.arm(now, Duration(hours: hours));
        expect(ctrl.state, equals(DmsState.active));
        expect(ctrl.deadline, equals(now.add(Duration(hours: hours))));
      });
    }

    for (final badHours in [0, -1, 12, 23, 8761]) {
      test('DmsController rejects invalid duration $badHours hours', () {
        final ctrl = DmsController();
        expect(() => ctrl.arm(DateTime.utc(2026, 1, 1), Duration(hours: badHours)), throwsArgumentError);
      });
    }

    for (final deltaSec in [-3600, -60, -1]) {
      test('DmsController isExpired=false at ${deltaSec}s before deadline', () {
        final ctrl = DmsController();
        final now = DateTime.utc(2026, 1, 1);
        ctrl.arm(now, const Duration(hours: 24));
        expect(ctrl.isExpired(ctrl.deadline!.add(Duration(seconds: deltaSec))), isFalse);
      });
    }

    for (final deltaSec in [0, 1, 60, 3600]) {
      test('DmsController isExpired=true and transitions to expired at +${deltaSec}s', () {
        final ctrl = DmsController();
        final now = DateTime.utc(2026, 1, 1);
        ctrl.arm(now, const Duration(hours: 24));
        final evalTime = ctrl.deadline!.add(Duration(seconds: deltaSec));
        expect(ctrl.isExpired(evalTime), isTrue);
        ctrl.evaluate(evalTime);
        expect(ctrl.state, equals(DmsState.expired));
      });
    }

    for (final days in [1, 2, 3, 7, 14, 30, 60, 90, 180, 365]) {
      test('DmsController accepts $days days duration and toggles off cleanly', () {
        final ctrl = DmsController();
        final now = DateTime.utc(2026, 1, 1);
        ctrl.arm(now, Duration(days: days));
        expect(ctrl.state, equals(DmsState.active));
        expect(ctrl.isExpired(now.add(Duration(days: days))), isTrue);
        ctrl.toggleOff();
        expect(ctrl.state, equals(DmsState.off));
        expect(ctrl.deadline, isNull);
      });
    }

    for (final badDays in [366, 400, 500, 730, 1000]) {
      test('DmsController rejects >365d duration ($badDays days)', () {
        final ctrl = DmsController();
        expect(() => ctrl.arm(DateTime.utc(2026, 1, 1), Duration(days: badDays)), throwsArgumentError);
      });
    }
  });
}
