const admin = require('firebase-admin');
const crypto = require('crypto');

function hashIdentifier(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function asTimestamp(raw, allowMock) {
  if (raw instanceof admin.firestore.Timestamp) return raw;
  if (!allowMock || typeof raw?.toDate !== 'function') return null;
  try {
    return new admin.firestore.Timestamp(raw.seconds, raw.nanoseconds);
  } catch {
    return null;
  }
}

function parseTimestampStrict(raw, allowMock = false) {
  return asTimestamp(raw, allowMock)?.toDate() ?? null;
}

function resolveEmergencyCycle(info, allowMock = false) {
  if (info?.emergencyEnabled !== true ||
      (info.emergencyStatus != null && !['active', 'expired'].includes(info.emergencyStatus))) {
    return null;
  }
  const derived = info.emergencyResetAt != null;
  if (derived && info.emergencyDeadline != null) return null;
  const anchor = asTimestamp(derived ? info.emergencyResetAt : info.emergencyDeadline, allowMock);
  if (!anchor || !Number.isInteger(anchor.seconds) || !Number.isInteger(anchor.nanoseconds)) return null;
  const hours = derived ? info.emergencyDurationHours : 0;
  if (derived && (!Number.isInteger(hours) || hours < 1 || hours > 87600)) return null;
  const seconds = anchor.seconds + hours * 3600;
  if (seconds > 253402300799) return null; // Firestore Timestamp upper bound
  const nanos = anchor.nanoseconds;
  const id = 'v2_' + seconds + '_' + String(nanos).padStart(9, '0');
  // Preserve the keys written by the old worker, including its SDK Date conversion.
  const legacyMs = anchor.toDate().getTime() + hours * 3600000;
  return {
    id,
    stateKey: [derived ? 'reset' : 'deadline', anchor.seconds, nanos, hours].join(':'),
    seconds,
    nanos,
    legacyMs,
    legacyId: legacyMs + '_' + nanos,
  };
}

function resolveEffectiveDeadline(info, allowMock = false) {
  const cycle = resolveEmergencyCycle(info, allowMock);
  return cycle ? new Date(cycle.seconds * 1000 + Math.floor(cycle.nanos / 1000000)) : null;
}

function isCycleDue(cycle, now = Date.now()) {
  const seconds = Math.floor(now / 1000);
  return cycle.seconds < seconds ||
    (cycle.seconds === seconds && cycle.nanos <= (now - seconds * 1000) * 1000000);
}

function normalizeEmail(email) {
  if (typeof email !== 'string') return null;
  const value = email.trim().toLowerCase();
  return value.length <= 254 && /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value) ? value : null;
}

function eligibleNominee(nominee, email) {
  return normalizeEmail(nominee?.email) === email &&
    nominee.revoked !== true &&
    (nominee.migratedToCanonical == null || nominee.migratedToCanonical === false) &&
    (nominee.uid == null || (typeof nominee.uid === 'string' && nominee.uid.trim().length > 0));
}

function hasNotificationMarker(nominee, cycle) {
  const markers = nominee?.notifiedDeadlines;
  return markers?.[cycle.id] === true || markers?.[cycle.legacyId] === true ||
    markers?.[cycle.legacyMs] === true;
}

function validateEmailJsConfig() {
  const keys = ['EMAILJS_SERVICE_ID', 'EMAILJS_TEMPLATE_ID_DEFAULT', 'EMAILJS_USER_ID', 'EMAILJS_PRIVATE_KEY'];
  const missing = keys.filter(key => !process.env[key]?.trim());
  if (missing.length) throw new Error('Missing required EmailJS configuration: ' + missing.join(', '));
  return Object.fromEntries(keys.map(key => [key, process.env[key].trim()]));
}

function isSameDueState(infoSnap, cycle, allowMock) {
  const latest = infoSnap.exists && resolveEmergencyCycle(infoSnap.data(), allowMock);
  return latest && latest.stateKey === cycle.stateKey && isCycleDue(latest);
}

async function readRecipient(tx, refs, email, cycle) {
  const snapshots = await Promise.all(refs.map(async ref => ({ ref, snapshot: await tx.get(ref) })));
  const rows = snapshots.filter(({ snapshot }) => snapshot.exists)
    .map(({ ref, snapshot }) => ({ ref, data: snapshot.data() }));
  if (rows.some(({ data }) => normalizeEmail(data?.email) === email && hasNotificationMarker(data, cycle))) {
    return null;
  }
  const recipient = rows.find(({ ref }) => ref.id === email) ||
    rows.find(({ data }) => eligibleNominee(data, email));
  return recipient && eligibleNominee(recipient.data, email)
    ? { ref: recipient.ref, uid: recipient.data.uid ?? null } : null;
}

function matchesRecipient(recipient, claimed) {
  return recipient && recipient.ref.id === claimed.ref.id &&
    recipient.uid === claimed.uid;
}

async function attemptNotification({ db, doc, infoRef, outbox, refs, email, cycle, allowMock, send, userTag, review }) {
  const isAuthorized = async (tx, recipient) => !review ||
    (recipient?.ref.id === email && recipient.uid === review.nomineeUid &&
      (await review.hasEnrollment(tx, doc.id)) && (await review.hasEnrollment(tx, recipient.uid)));
  const recipientHash = hashIdentifier(email);
  const outboxRef = outbox.doc(cycle.id + '_' + recipientHash);
  const legacyRef = outbox.doc(cycle.legacyMs + '_' + recipientHash.slice(0, 24));
  const claimId = crypto.randomUUID();

  const claimed = await db.runTransaction(async tx => {
    const [owner, info] = await Promise.all([tx.get(doc.ref), tx.get(infoRef)]);
    if (!owner.exists || !isSameDueState(info, cycle, allowMock)) return null;
    const recipient = await readRecipient(tx, refs, email, cycle);
    if (!recipient || !(await isAuthorized(tx, recipient))) return null;
    const [entry, legacy] = await Promise.all([tx.get(outboxRef), tx.get(legacyRef)]);
    const status = entry.data()?.status;
    // Older 'claimed' records may already have reached the provider.
    if (entry.exists && status !== 'pending_dispatch') return { blocked: status };
    // A millisecond-only record is ambiguous. Only ignore a legacy entry that
    // identifies a different valid nanosecond cycle in the same millisecond.
    if (legacy.exists) {
      const oldId = legacy.data()?.cycleId;
      const oldNanos = typeof oldId === 'string' && oldId.startsWith(cycle.legacyMs + '_')
        ? oldId.slice(String(cycle.legacyMs).length + 1) : '';
      if (!/^\d{1,9}$/.test(oldNanos) || Number(oldNanos) === cycle.nanos) {
        return { blocked: legacy.data()?.status };
      }
    }
    // A new claim ID invalidates any earlier worker that has yet to dispatch.
    await tx.set(outboxRef, {
      status: 'pending_dispatch',
      cycleId: cycle.id,
      claimId,
      nomineeKey: hashIdentifier(recipient.ref.id),
      recipientHash,
      claimedAt: new Date().toISOString(),
    });
    return { recipient };
  });
  if (!claimed) return;
  if (!claimed.recipient) {
    if (['claimed', 'dispatching', 'rejected', 'uncertain'].includes(claimed.blocked)) {
      console.warn('User [' + userTag + '] - Notification requires reconciliation (' + claimed.blocked + ').');
    }
    return;
  }

  const preSend = await db.runTransaction(async tx => {
    const [owner, info, entry] = await Promise.all([tx.get(doc.ref), tx.get(infoRef), tx.get(outboxRef)]);
    const current = entry.data();
    if (current?.status !== 'pending_dispatch' || current.claimId !== claimId) return null;
    const recipient = await readRecipient(tx, refs, email, cycle);
    if (!owner.exists || !isSameDueState(info, cycle, allowMock) ||
        !matchesRecipient(recipient, claimed.recipient) || !(await isAuthorized(tx, recipient))) {
      await tx.update(outboxRef, { status: 'aborted_state_changed' });
      return null;
    }
    // Once this transaction commits, delivery may occur and automatic recovery stops.
    await tx.update(outboxRef, { status: 'dispatching', dispatchStartedAt: new Date().toISOString() });
    return { userName: owner.data()?.name || 'Vault Owner' };
  });
  if (!preSend) return;

  let outcome;
  try {
    const response = await send(email, preSend.userName, doc.id);
    if (response.ok) {
      outcome = { status: 'sent', sentAt: new Date().toISOString() };
    } else {
      const httpStatus = Number.isInteger(response.status) ? response.status : 0;
      const rejected = httpStatus >= 400 && httpStatus < 500 && ![408, 429].includes(httpStatus);
      outcome = { status: rejected ? 'rejected' : 'uncertain', httpStatus };
    }
  } catch {
    outcome = { status: 'uncertain' };
  }

  await db.runTransaction(async tx => {
    const entry = await tx.get(outboxRef);
    const current = entry.data();
    if (current?.status !== 'dispatching' || current.claimId !== claimId) {
      throw new Error('Notification claim changed during dispatch.');
    }
    const ref = claimed.recipient.ref;
    const latest = outcome.status === 'sent' ? await tx.get(ref) : null;
    await tx.set(outboxRef, { ...outcome, updatedAt: new Date().toISOString() }, { merge: true });
    if (latest?.exists && eligibleNominee(latest.data(), email) &&
        matchesRecipient({ ref, uid: latest.data().uid ?? null }, claimed.recipient)) {
      await tx.update(ref, { ['notifiedDeadlines.' + cycle.id]: true });
    }
  });
  if (outcome.status !== 'sent') {
    console.error('User [' + userTag + '] - Delivery recorded as ' + outcome.status + '.');
    throw new Error('Delivery requires reconciliation.');
  }
}

function reviewEmergencyConfig(env) {
  const ownerUid = env.CRYPTAF_REVIEW_EMERGENCY_OWNER;
  const nomineeUid = env.CRYPTAF_REVIEW_EMERGENCY_NOMINEE;
  const runId = env.CRYPTAF_REVIEW_RUN_ID;
  if (env.CRYPTAF_REVIEW_EMERGENCY_APPROVED !== 'yes' ||
      ![ownerUid, nomineeUid].every(uid => /^[A-Za-z0-9_-]{1,128}$/.test(uid || '')) ||
      ownerUid === nomineeUid || !/^review_[a-z0-9]{8,24}_$/.test(runId || '') ||
      env.FIRESTORE_EMULATOR_HOST || env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('Explicit scoped emergency review approval is required.');
  }
  return { ownerUid, nomineeUid, runId };
}

async function checkEmergencyStatus(dbMock = null, fetchMock = null, reviewConfig = null) {
  const config = fetchMock ? {
    EMAILJS_SERVICE_ID: 'test_service',
    EMAILJS_TEMPLATE_ID_DEFAULT: 'test_template',
    EMAILJS_USER_ID: 'test_user',
    EMAILJS_PRIVATE_KEY: 'test_private_key',
  } : validateEmailJsConfig();
  if (Boolean(dbMock) !== Boolean(fetchMock) || (!dbMock && process.env.FIRESTORE_EMULATOR_HOST)) {
    throw new Error('Test Firestore and delivery must both be mocked.');
  }
  if (!dbMock && admin.apps.length === 0) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (reviewConfig && raw) throw new Error('Use project-scoped application default credentials for review.');
    admin.initializeApp(reviewConfig ? { projectId: 'cryptaf-36296' } :
      raw ? { credential: admin.credential.cert(JSON.parse(raw)) } : {});
  }
  const db = dbMock || admin.firestore();
  let review;
  if (reviewConfig) {
    if (dbMock || admin.app().options.projectId !== 'cryptaf-36296') throw new Error('Unexpected review project.');
    const [owner, nominee] = await Promise.all([
      admin.auth().getUser(reviewConfig.ownerUid), admin.auth().getUser(reviewConfig.nomineeUid),
    ]);
    const email = normalizeEmail(nominee.email);
    if (owner.disabled || nominee.disabled || !owner.emailVerified || !nominee.emailVerified || !email) {
      throw new Error('Both review accounts require verified email.');
    }
    review = { ...reviewConfig, email, async hasEnrollment(tx, uid) {
      const ref = db.collection('internalReviewEnrollments').doc(uid);
      const enrollment = (await (tx ? tx.get(ref) : ref.get())).data();
      return enrollment?.active === true && enrollment.runId === reviewConfig.runId;
    } };
    if (!(await review.hasEnrollment(null, owner.uid)) || !(await review.hasEnrollment(null, nominee.uid))) {
      throw new Error('Both review accounts require active enrollment.');
    }
  }
  const deliver = fetchMock || fetch;
  const send = (email, name, ownerId) => {
    const url = 'https://cryptaf-36296.web.app/nominee-access?vaultOwner=' + encodeURIComponent(ownerId);
    const message = review ? 'Cryptaf academic review: the approved review inactivity deadline has elapsed.' : 'The vault owner (' + name + ') has been inactive and emergency access has been granted. ' +
      'Eligible inherited files are now available. Visit ' + url + ' to request access.';
    return deliver('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: config.EMAILJS_SERVICE_ID,
        template_id: config.EMAILJS_TEMPLATE_ID_DEFAULT,
        user_id: config.EMAILJS_USER_ID,
        accessToken: config.EMAILJS_PRIVATE_KEY,
        template_params: { email, message, passcode: message },
      }),
    });
  };

  let hasErrors = false;
  const users = db.collection('users');
  const docs = review ? [await users.doc(review.ownerUid).get()] : (await users.get()).docs;
  for (const doc of docs) {
    const userTag = hashIdentifier(doc.id).slice(0, 12);
    const infoRef = doc.ref.collection('publicMeta').doc('info');
    try {
      const info = await infoRef.get();
      const cycle = info.exists && resolveEmergencyCycle(info.data(), !!dbMock);
      if (!cycle || !isCycleDue(cycle) ||
          (review && (info.data().emergencyResetAt == null || info.data().emergencyDurationHours !== 1))) continue;
      const nominees = doc.ref.collection('nominees');
      const groups = new Map();
      const rows = review ? [await nominees.doc(review.email).get()] : (await nominees.get()).docs;
      for (const row of rows) {
        const email = normalizeEmail(row.data()?.email);
        if (!email) continue;
        if (!groups.has(email)) groups.set(email, []);
        groups.get(email).push(row.ref);
      }
      const outbox = doc.ref.collection('notificationOutbox');
      for (const [email, refs] of groups) {
        const recipientRefs = refs.some(ref => ref.id === email) ? refs : [nominees.doc(email), ...refs];
        try {
          await attemptNotification({
            db, doc, infoRef, outbox, refs: recipientRefs, email, cycle, allowMock: !!dbMock, send, userTag, review,
          });
        } catch {
          console.error('User [' + userTag + '] - Notification attempt requires review.');
          hasErrors = true;
        }
      }
      await db.runTransaction(async tx => {
        const info = await tx.get(infoRef);
        if ((!review || (await review.hasEnrollment(tx, doc.id))) &&
            isSameDueState(info, cycle, !!dbMock) && info.data().emergencyStatus !== 'expired') {
          await tx.set(infoRef, { emergencyStatus: 'expired' }, { merge: true });
        }
      });
    } catch {
      console.error('User [' + userTag + '] - Emergency state could not be verified.');
      hasErrors = true;
    }
  }
  if (hasErrors) throw new Error('One or more notifications failed or had uncertain delivery.');
}

if (require.main === module) {
  Promise.resolve().then(() => {
    const mode = process.argv.slice(2);
    if (mode.length === 0) return checkEmergencyStatus();
    if (mode.length === 1 && mode[0] === '--academic-review') {
      return checkEmergencyStatus(null, null, reviewEmergencyConfig(process.env));
    }
    throw new Error('Unknown emergency processing mode.');
  }).catch(() => {
    console.error('Emergency status check failed. Review configuration and the notification outbox.');
    process.exitCode = 1;
  });
}

module.exports = {
  checkEmergencyStatus,
  resolveEmergencyCycle,
  resolveEffectiveDeadline,
  parseTimestampStrict,
  isCycleDue,
  hashIdentifier,
  normalizeEmail,
  reviewEmergencyConfig,
};
