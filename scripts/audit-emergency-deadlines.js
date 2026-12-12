const admin = require('firebase-admin');
const { resolveEmergencyCycle, isCycleDue, hashIdentifier, normalizeEmail } = require('./check-emergency-status');

function hasSentMarker(entry, outboxId, nominees) {
  if (typeof entry.sentAt !== 'string' || !Number.isFinite(Date.parse(entry.sentAt))) return false;
  if (typeof entry.cycleId === 'string' && entry.cycleId.startsWith('v2_')) {
    return nominees.some(({ id, data }) => {
      const email = normalizeEmail(data.email);
      return email && hashIdentifier(id) === entry.nomineeKey &&
        hashIdentifier(email) === entry.recipientHash &&
        outboxId === entry.cycleId + '_' + entry.recipientHash &&
        data.notifiedDeadlines?.[entry.cycleId] === true;
    });
  }
  if (!Number.isSafeInteger(entry.cycleMs)) return false;
  return nominees.some(({ data }) => {
    const email = normalizeEmail(data.email);
    return email && outboxId === entry.cycleMs + '_' + hashIdentifier(email).slice(0, 24) &&
      (data.notifiedDeadlines?.[entry.cycleMs] === true ||
        (typeof entry.cycleId === 'string' && data.notifiedDeadlines?.[entry.cycleId] === true));
  });
}

// Aggregate only. Even a disabled or malformed switch may have unresolved attempts.
async function auditEmergencyDeadlines(db, { allowMock = true } = {}) {
  if (!db) throw new Error('An explicitly scoped Firestore connection is required.');
  const users = await db.collection('users').get();
  const report = {
    totalUsers: users.size,
    enabledCount: 0,
    overdueCount: 0,
    conflictingDeadlines: 0,
    malformedStates: 0,
    reconciliationRequired: 0,
    outbox: { pendingDispatch: 0, claimed: 0, dispatching: 0, uncertain: 0, rejected: 0, inconsistentSent: 0 },
  };

  const now = Date.now();
  for (const user of users.docs) {
    const [infoSnap, outbox] = await Promise.all([
      user.ref.collection('publicMeta').doc('info').get(),
      user.ref.collection('notificationOutbox').get(),
    ]);
    const info = infoSnap.exists && infoSnap.data();
    if (info?.emergencyEnabled === true) {
      report.enabledCount++;
      if (info.emergencyResetAt != null && info.emergencyDeadline != null) {
        report.conflictingDeadlines++;
      } else {
        const cycle = resolveEmergencyCycle(info, allowMock);
        if (!cycle) report.malformedStates++;
        else if (isCycleDue(cycle, now)) report.overdueCount++;
      }
    }

    const sent = [];
    for (const row of outbox.docs) {
      const entry = row.data();
      switch (entry?.status) {
        case 'pending_dispatch':
          report.outbox.pendingDispatch++;
          break;
        case 'claimed':
        case 'dispatching':
        case 'uncertain':
        case 'rejected':
          report.outbox[entry.status]++;
          break;
        case 'sent':
          sent.push({ id: row.id, entry });
          break;
      }
    }
    if (sent.length) {
      const snapshots = await user.ref.collection('nominees').get();
      const nominees = snapshots.docs.map(row => ({ id: row.id, data: row.data() }));
      report.outbox.inconsistentSent += sent.filter(({ id, entry }) => !hasSentMarker(entry, id, nominees)).length;
    }
  }
  const { claimed, dispatching, uncertain, rejected, inconsistentSent } = report.outbox;
  report.reconciliationRequired = claimed + dispatching + uncertain + rejected + inconsistentSent;
  return report;
}

async function runAuditCli(args) {
  const [flag, projectId] = args;
  if (args.length !== 2 || flag !== '--project' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId || '')) {
    throw new Error('Usage: node scripts/audit-emergency-deadlines.js --project <firebase-project-id>');
  }
  const emulator = process.env.FIRESTORE_EMULATOR_HOST;
  if (emulator && (!projectId.startsWith('demo-') || !/^(?:127\.0\.0\.1|localhost|\[::1\]):[1-9]\d{0,4}$/.test(emulator))) {
    throw new Error('Emulator audits require a demo- project ID and a loopback FIRESTORE_EMULATOR_HOST.');
  }

  const app = admin.initializeApp({ projectId }, 'emergency-deadline-audit');
  try {
    const report = await auditEmergencyDeadlines(app.firestore(), { allowMock: false });
    console.log(JSON.stringify({ projectId, ...report }, null, 2));
  } catch {
    throw new Error('Could not read the explicitly selected Firebase project. Check read access and connectivity.');
  } finally {
    await app.delete();
  }
}

if (require.main === module) {
  runAuditCli(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { auditEmergencyDeadlines };
