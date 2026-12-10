const admin = require('firebase-admin');
const { resolveEffectiveDeadline, parseTimestampStrict } = require('./check-emergency-status');

/**
 * Read-only emergency deadline audit.
 * Identifies overdue accounts, conflicting deadlines, malformed states,
 * and notificationOutbox reconciliation requirements without writing data or sending emails.
 */
async function auditEmergencyDeadlines(dbMock = null) {
  let db = dbMock;
  if (!db) {
    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
      const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      if (admin.apps.length === 0) {
        admin.initializeApp({ credential: admin.credential.cert(sa) });
      }
      db = admin.firestore();
    } else {
      throw new Error('FIREBASE_SERVICE_ACCOUNT is required when dbMock is not provided');
    }
  }

  const usersSnap = await db.collection('users').get();
  const report = {
    totalUsers: usersSnap.size,
    enabledCount: 0,
    overdueCount: 0,
    conflictingDeadlines: 0,
    malformedStates: 0,
    reconciliationRequired: 0,
  };

  const now = new Date();
  for (const userDoc of usersSnap.docs) {
    const infoSnap = await userDoc.ref.collection('publicMeta').doc('info').get();
    if (!infoSnap.exists) continue;
    const info = infoSnap.data();
    if (!info || info.emergencyEnabled !== true) continue;

    report.enabledCount++;
    if (info.emergencyResetAt != null && info.emergencyDeadline != null) {
      report.conflictingDeadlines++;
      continue;
    }

    const deadline = resolveEffectiveDeadline(info, !!dbMock);
    if (!deadline) {
      report.malformedStates++;
      continue;
    }

    if (now >= deadline) {
      report.overdueCount++;
    }

    const outboxSnap = await userDoc.ref.collection('notificationOutbox').get();
    for (const outDoc of outboxSnap.docs) {
      const data = outDoc.data();
      if (data && (data.status === 'claimed' || data.status === 'uncertain')) {
        report.reconciliationRequired++;
      }
    }
  }

  return report;
}

module.exports = { auditEmergencyDeadlines };
