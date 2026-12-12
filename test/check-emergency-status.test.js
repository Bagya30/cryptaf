const assert = require('assert');
const { createHash } = require('node:crypto');
const { checkEmergencyStatus, resolveEffectiveDeadline, parseTimestampStrict } = require('../scripts/check-emergency-status');

class MockTimestamp {
  constructor(seconds, nanoseconds = 0) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
  toDate() {
    return new Date(this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6));
  }
}
const ts = (ms) => new MockTimestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6);

// Mock Firestore references
class MockDocRef {
  constructor(id, data, collections = {}) {
    this.id = id;
    this._data = data;
    this._collections = collections;
    this._updates = [];
    this.ref = this; // Self-reference for doc.ref
  }
  async get() { return { exists: !!this._data, data: () => this._data }; }
  data() { return this._data; }
  async set(data, options) {
    this._updates.push({ data, options });
    if (options && options.merge) {
      this._data = { ...(this._data || {}), ...data };
    } else {
      this._data = { ...data };
    }
  }
  async update(data) {
    this._updates.push({ data });
    this._data = { ...(this._data || {}) };
    for (const [k, v] of Object.entries(data)) {
      if (k.includes('.')) {
        const [parent, child] = k.split('.');
        this._data[parent] = { ...(this._data[parent] || {}), [child]: v };
      } else {
        this._data[k] = v;
      }
    }
  }
  collection(name) { return this._collections[name] || new MockCollection([]); }
}

class MockCollection {
  constructor(docs) {
    this._docs = docs;
  }
  async get() { return { empty: this._docs.length === 0, size: this._docs.length, docs: this._docs }; }
  doc(id) {
    let found = this._docs.find(d => d.id === id);
    if (!found) {
      found = new MockDocRef(id, null);
      this._docs.push(found);
    }
    return found;
  }
}

// Mock Firestore DB
class MockFirestore {
  constructor(users) {
    this.users = users;
    this._txQueue = Promise.resolve();
  }
  collection(name) {
    if (name === 'users') {
      return new MockCollection(this.users);
    }
    return new MockCollection([]);
  }
  async runTransaction(fn) {
    const prev = this._txQueue;
    let release;
    this._txQueue = new Promise(r => { release = r; });
    await prev;
    try {
      const tx = {
        get: async (ref) => ref.get(),
        set: async (ref, data, options) => ref.set(data, options),
        update: async (ref, data) => ref.update(data),
      };
      return await fn(tx);
    } finally {
      release();
    }
  }
}

// Global fetch mock
let fetchCallCount = 0;
let fetchShouldFail = false;
async function mockFetch(url, options) {
  fetchCallCount++;
  if (fetchShouldFail) {
    return { ok: false, status: 500, text: async () => 'Internal Server Error' };
  }
  return { ok: true, status: 200, text: async () => 'OK' };
}

async function runTests() {
  console.log('--- Running checkEmergencyStatus tests ---\n');

  // Test cases setup
  const nowMs = Date.now();
  const futureMs = nowMs + 100000;
  const pastMs = nowMs - 100000;

  // 1. Disabled switch -> no email
  const userDisabled = new MockDocRef('user1', { name: 'U1' }, {
    publicMeta: new MockCollection([
      new MockDocRef('info', { emergencyEnabled: false, emergencyDeadline: ts(pastMs) })
    ]),
    nominees: new MockCollection([new MockDocRef('nom1', { email: 'nom1@test.com' })])
  });

  // 2. Missing deadline -> no email
  const userMissingDl = new MockDocRef('user2', { name: 'U2' }, {
    publicMeta: new MockCollection([
      new MockDocRef('info', { emergencyEnabled: true })
    ]),
    nominees: new MockCollection([new MockDocRef('nom2', { email: 'nom2@test.com' })])
  });

  // 3. Before deadline -> no email
  const userFuture = new MockDocRef('user3', { name: 'U3' }, {
    publicMeta: new MockCollection([
      new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: ts(futureMs) })
    ]),
    nominees: new MockCollection([new MockDocRef('nom3', { email: 'nom3@test.com' })])
  });

  // 4. Exactly/after deadline -> email attempted
  const nom4 = new MockDocRef('nom4', { email: 'nom4@test.com' });
  const userInfo4 = new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: ts(pastMs) });
  const userExpired = new MockDocRef('user4', { name: 'U4' }, {
    publicMeta: new MockCollection([userInfo4]),
    nominees: new MockCollection([nom4])
  });

  // 7. Successfully notified nominee for same deadline -> skipped
  const nom7 = new MockDocRef('nom7', { email: 'nom7@test.com', notifiedDeadlines: { [pastMs]: true } });
  const userAlreadyNotified = new MockDocRef('user7', { name: 'U7' }, {
    publicMeta: new MockCollection([
      new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: ts(pastMs) })
    ]),
    nominees: new MockCollection([nom7])
  });

  const db = new MockFirestore([
    userDisabled,
    userMissingDl,
    userFuture,
    userExpired,
    userAlreadyNotified
  ]);

  fetchCallCount = 0;
  fetchShouldFail = false;

  await checkEmergencyStatus(db, mockFetch);

  // Assertions
  assert.strictEqual(fetchCallCount, 1, 'Should only send exactly 1 email (for user4)');
  assert.strictEqual(userInfo4._updates.length, 1, 'Should update emergencyStatus for user4');
  assert.strictEqual(userInfo4._updates[0].data.emergencyStatus, 'expired', 'Should set status to expired');
  assert.strictEqual(nom4._updates.length, 1, 'Should record success on nom4');
  assert.strictEqual(Object.values(nom4._data.notifiedDeadlines)[0], true, 'Success marker correct');
  assert.strictEqual(nom7._updates.length, 0, 'Should skip nom7 completely');

  console.log('✅ Basic tests passed!');

  // Test Email Failure & Multiple Nominees
  console.log('\n--- Testing Email Failure & Multiple Nominees ---');
  fetchCallCount = 0;
  let customFetchCallCount = 0;
  
  const nomA = new MockDocRef('nomA', { email: 'nomA@test.com' });
  const nomB = new MockDocRef('nomB', { email: 'nomB@test.com' }); // Will fail
  const nomC = new MockDocRef('nomC', { email: 'nomC@test.com' });

  const failingDb = new MockFirestore([
    new MockDocRef('userFail', { name: 'Fail' }, {
      publicMeta: new MockCollection([
        new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: ts(pastMs) })
      ]),
      nominees: new MockCollection([nomA, nomB, nomC])
    })
  ]);

  const customFetchMock = async (url, options) => {
    customFetchCallCount++;
    const payload = JSON.parse(options.body);
    if (payload.template_params.email === 'nomb@test.com') {
      return { ok: false, status: 500, text: async () => 'Error' };
    }
    return { ok: true, status: 200, text: async () => 'OK' };
  };

  try {
    await checkEmergencyStatus(failingDb, customFetchMock);
    assert.fail('Should have thrown an error due to partial failure');
  } catch (err) {
    assert.strictEqual(err.message, 'One or more notifications failed or had uncertain delivery.', 'Expected partial failure throw');
  }

  assert.strictEqual(customFetchCallCount, 3, 'Should attempt to email all 3 nominees despite failure in middle');
  assert.strictEqual(nomA._updates.length, 1, 'nomA should get success marker');
  assert.strictEqual(nomB._updates.length, 0, 'nomB should NOT get success marker');
  assert.strictEqual(nomC._updates.length, 1, 'nomC should get success marker');

  // --- TEST: SKIP MIGRATED AND DEDUPLICATE ---
  let fetchCountDedupe = 0;
  const nomMigrated = new MockDocRef('random123', { email: 'dup@test.com', migratedToCanonical: true });
  const nomDup1 = new MockDocRef('dup1', { email: 'dup@test.com' });
  const nomDup2 = new MockDocRef('dup2', { email: 'DUP@test.com ' }); // spaces and caps
  
  const dedupeDb = new MockFirestore([
    new MockDocRef('userDedupe', { name: 'Dedupe' }, {
      publicMeta: new MockCollection([
        new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: ts(pastMs) })
      ]),
      nominees: new MockCollection([nomMigrated, nomDup1, nomDup2])
    })
  ]);

  const fetchDedupeMock = async () => {
    fetchCountDedupe++;
    return { ok: true, status: 200, text: async () => 'OK' };
  };

  await checkEmergencyStatus(dedupeDb, fetchDedupeMock);
  
  assert.strictEqual(fetchCountDedupe, 1, 'Should only send exactly one email after deduplication and skipping migrated');

  console.log('✅ Deduplication tests passed!');

  // --- TEST: OPTION B2 DERIVED DEADLINE & MALFORMED FAIL-CLOSED ---
  const nowSec = Math.floor(Date.now() / 1000);
  const derivedExpired = resolveEffectiveDeadline({
    emergencyEnabled: true,
    emergencyResetAt: new MockTimestamp(nowSec - 7200 ),
    emergencyDurationHours: 1,
  }, true);
  assert(derivedExpired instanceof Date && derivedExpired.getTime() < Date.now(), 'Should derive expired deadline from resetAt + duration');

  const malformedDuration = resolveEffectiveDeadline({
    emergencyEnabled: true,
    emergencyResetAt: new MockTimestamp(nowSec - 7200 ),
    emergencyDurationHours: -1,
    emergencyDeadline: new MockTimestamp(nowSec - 3600 ),
  }, true);
  assert.strictEqual(malformedDuration, null, 'Malformed duration with resetAt must fail closed and ignore legacy deadline');

  const legacyFallback = resolveEffectiveDeadline({
    emergencyEnabled: true,
    emergencyDeadline: new MockTimestamp(nowSec - 3600 ),
  }, true);
  assert(legacyFallback instanceof Date, 'Legacy deadline fallback should still work when resetAt is absent');

  console.log('✅ Option B2 derived deadline & fail-closed tests passed!');

  // --- Batch 5B: Scheduler consolidation & notification safety tests ---
  // 1. Missing EmailJS config when fetchMock is omitted
  const savedEnv = {
    EMAILJS_SERVICE_ID: process.env.EMAILJS_SERVICE_ID,
    EMAILJS_TEMPLATE_ID: process.env.EMAILJS_TEMPLATE_ID,
    EMAILJS_PUBLIC_KEY: process.env.EMAILJS_PUBLIC_KEY,
  };
  delete process.env.EMAILJS_SERVICE_ID;
  delete process.env.EMAILJS_TEMPLATE_ID;
  delete process.env.EMAILJS_PUBLIC_KEY;
  let configFailed = false;
  try {
    await checkEmergencyStatus(new MockFirestore([]));
  } catch (err) {
    configFailed = err.message.includes('Missing required EmailJS configuration');
  }
  assert.strictEqual(configFailed, true, 'Missing EmailJS config must fail safely before processing');
  Object.assign(process.env, savedEnv);

  // 2. Concurrent worker claims -> only one worker sends email
  const concOutbox = new MockCollection([]);
  const concInfo = new MockDocRef('info', {
    emergencyEnabled: true,
    emergencyResetAt: new MockTimestamp(Math.floor((nowMs - 2 * 3600 * 1000) / 1000) ),
    emergencyDurationHours: 1,
  });
  const concUser = new MockDocRef('userConc', { name: 'Conc' }, {
    publicMeta: new MockCollection([concInfo]),
    nominees: new MockCollection([new MockDocRef('nomC', { email: 'conc@test.com' })]),
    notificationOutbox: concOutbox,
  });
  let concFetchCalls = 0;
  const concFetch = async () => {
    concFetchCalls++;
    await new Promise(r => setTimeout(r, 15));
    return { ok: true, status: 200, text: async () => 'OK' };
  };
  const concDb = new MockFirestore([concUser]);
  await Promise.all([
    checkEmergencyStatus(concDb, concFetch),
    checkEmergencyStatus(concDb, concFetch),
  ]);
  assert.strictEqual(concFetchCalls, 1, 'Concurrent workers must only claim and send once');

  // A failed transaction before the dispatch barrier leaves a recoverable claim.
  // A committed barrier with a lost response leaves possible delivery and blocks retry.
  for (const commitBarrier of [false, true]) {
    const recoveryOutbox = new MockCollection([]);
    const recoveryNominee = new MockDocRef('nominee', { email: 'recovery@example.test' });
    const recoveryDb = new MockFirestore([new MockDocRef('recovery-owner', {}, {
      publicMeta: new MockCollection([new MockDocRef('info', {
        emergencyEnabled: true, emergencyDeadline: new MockTimestamp(nowSec - 3600),
      })]),
      nominees: new MockCollection([recoveryNominee]),
      notificationOutbox: recoveryOutbox,
    })]);
    const runTransaction = recoveryDb.runTransaction.bind(recoveryDb);
    let transactions = 0;
    recoveryDb.runTransaction = async fn => {
      if (++transactions !== 2) return runTransaction(fn);
      if (commitBarrier) await runTransaction(fn);
      throw new Error('Lost dispatch transaction response');
    };
    let calls = 0;
    const fetchRecovery = async () => { calls++; return { ok: true, status: 200 }; };
    await assert.rejects(checkEmergencyStatus(recoveryDb, fetchRecovery));
    assert.strictEqual(calls, 0, 'The first worker must wait for the dispatch transaction to succeed');
    await Promise.all([
      checkEmergencyStatus(recoveryDb, fetchRecovery),
      checkEmergencyStatus(recoveryDb, fetchRecovery),
    ]);
    assert.strictEqual(calls, commitBarrier ? 0 : 1,
      'Concurrent workers can recover only claims that never passed the dispatch barrier');
    const entry = recoveryOutbox._docs.find(row => row.data());
    assert.strictEqual(entry.data().status, commitBarrier ? 'dispatching' : 'sent');
    assert.strictEqual(recoveryNominee.data().notifiedDeadlines?.[entry.data().cycleId],
      commitBarrier ? undefined : true);
  }

  // An old worker could have sent straight from either format of 'claimed'.
  const oldDeadline = nowSec - 3600;
  const oldEmail = 'old-claim@example.test';
  const oldEmailHash = createHash('sha256').update(oldEmail).digest('hex');
  for (const oldEntryId of [
    `v2_${oldDeadline}_000000000_${oldEmailHash}`,
    `${oldDeadline * 1000}_${oldEmailHash.slice(0, 24)}`,
  ]) {
    const oldOutbox = new MockCollection([new MockDocRef(oldEntryId, { status: 'claimed' })]);
    const oldClaimDb = new MockFirestore([new MockDocRef('old-owner', {}, {
      publicMeta: new MockCollection([new MockDocRef('info', {
        emergencyEnabled: true, emergencyDeadline: new MockTimestamp(oldDeadline),
      })]),
      nominees: new MockCollection([new MockDocRef(oldEmail, { email: oldEmail })]),
      notificationOutbox: oldOutbox,
    })]);
    await checkEmergencyStatus(oldClaimDb, async () => {
      assert.fail('An older claim with possible delivery must never be replayed');
    });
    assert.strictEqual(oldOutbox.doc(oldEntryId).data().status, 'claimed');
  }

  // 3. Owner check-in / disable / duration change during processing -> aborted before send
  const raceInfo = new MockDocRef('info', {
    emergencyEnabled: true,
    emergencyResetAt: new MockTimestamp(Math.floor((nowMs - 2 * 3600 * 1000) / 1000) ),
    emergencyDurationHours: 1,
  });
  const raceUser = new MockDocRef('userRace', { name: 'Race' }, {
    publicMeta: new MockCollection([raceInfo]),
    nominees: new MockCollection([new MockDocRef('nomR', { email: 'race@test.com' })]),
    notificationOutbox: new MockCollection([]),
  });
  // Mutate state to disabled right after claim (simulated via get() hook on outbox or before fetch)
  const origGet = raceInfo.get.bind(raceInfo);
  let infoGets = 0;
  raceInfo.get = async () => {
    infoGets++;
    if (infoGets >= 3) {
      raceInfo._data.emergencyEnabled = false;
    }
    return origGet();
  };
  let raceFetchCalls = 0;
  await checkEmergencyStatus(new MockFirestore([raceUser]), async () => {
    raceFetchCalls++;
    return { ok: true, status: 200, text: async () => 'OK' };
  });
  assert.strictEqual(raceFetchCalls, 0, 'Pre-send revalidation must abort if owner disabled/checked in');

  // 4. Nominee removal during processing -> aborted before send
  const nomRem = new MockDocRef('nomRem', { email: 'rem@test.com' });
  const nomRemCol = new MockCollection([nomRem]);
  const nomRemUser = new MockDocRef('userNomRem', { name: 'NomRem' }, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true,
      emergencyResetAt: new MockTimestamp(Math.floor((nowMs - 2 * 3600 * 1000) / 1000) ),
      emergencyDurationHours: 1,
    })]),
    nominees: nomRemCol,
    notificationOutbox: new MockCollection([]),
  });
  const origNomDocGet = nomRem.get.bind(nomRem);
  let nomDocGets = 0;
  nomRem.get = async () => {
    nomDocGets++;
    if (nomDocGets >= 1) {
      return { exists: false, data: () => null };
    }
    return origNomDocGet();
  };
  let nomRemCalls = 0;
  await checkEmergencyStatus(new MockFirestore([nomRemUser]), async () => {
    nomRemCalls++;
    return { ok: true, status: 200, text: async () => 'OK' };
  });
  assert.strictEqual(nomRemCalls, 0, 'Pre-send revalidation must abort if nominee was removed');

  // 5. Previously notified legacy notifiedDeadlines -> skipped
  const legDeadlineSec = Math.floor((nowMs - 2 * 3600 * 1000) / 1000);
  const legUser = new MockDocRef('userLegNotif', { name: 'Leg' }, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true,
      emergencyDeadline: new MockTimestamp(legDeadlineSec ),
    })]),
    nominees: new MockCollection([new MockDocRef('nomL', {
      email: 'leg@test.com',
      notifiedDeadlines: { [legDeadlineSec * 1000]: true },
    })]),
    notificationOutbox: new MockCollection([]),
  });
  let legCalls = 0;
  await checkEmergencyStatus(new MockFirestore([legUser]), async () => {
    legCalls++;
    return { ok: true, status: 200, text: async () => 'OK' };
  });
  assert.strictEqual(legCalls, 0, 'Previously notified legacy deadline must not resend');

  // 6. Duplicate nominee records -> deduplicated by email
  const dupUser = new MockDocRef('userDup', { name: 'Dup' }, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true,
      emergencyResetAt: new MockTimestamp(Math.floor((nowMs - 2 * 3600 * 1000) / 1000) ),
      emergencyDurationHours: 1,
    })]),
    nominees: new MockCollection([
      new MockDocRef('nomD1', { email: 'dup@test.com' }),
      new MockDocRef('nomD2', { email: 'DUP@test.com' }),
    ]),
    notificationOutbox: new MockCollection([]),
  });
  let dupCalls = 0;
  await checkEmergencyStatus(new MockFirestore([dupUser]), async () => {
    dupCalls++;
    return { ok: true, status: 200, text: async () => 'OK' };
  });
  assert.strictEqual(dupCalls, 1, 'Duplicate nominee records must be deduplicated');

  // 7. Definite 4xx rejection vs Ambiguous 5xx/network failure (no auto-resend on uncertain)
  const rejOutbox = new MockCollection([]);
  const rejUser = new MockDocRef('userRej', { name: 'Rej' }, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true,
      emergencyResetAt: new MockTimestamp(Math.floor((nowMs - 2 * 3600 * 1000) / 1000) ),
      emergencyDurationHours: 1,
    })]),
    nominees: new MockCollection([new MockDocRef('nomRej', { email: 'rej@test.com' })]),
    notificationOutbox: rejOutbox,
  });
  let rejThrew = false;
  try {
    await checkEmergencyStatus(new MockFirestore([rejUser]), async () => ({
      ok: false, status: 400, text: async () => 'Bad Request',
    }));
  } catch (_) { rejThrew = true; }
  assert.strictEqual(rejThrew, true, '400 rejection must throw');
  assert.strictEqual(rejOutbox._docs.find(doc => doc._data)._data.status, 'rejected', '400 must be recorded as definite rejection');

  const uncOutbox = new MockCollection([]);
  const uncUser = new MockDocRef('userUnc', { name: 'Unc' }, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true,
      emergencyResetAt: new MockTimestamp(Math.floor((nowMs - 2 * 3600 * 1000) / 1000) ),
      emergencyDurationHours: 1,
    })]),
    nominees: new MockCollection([new MockDocRef('nomUnc', { email: 'unc@test.com' })]),
    notificationOutbox: uncOutbox,
  });
  let uncCalls = 0;
  let uncThrew = false;
  try {
    await checkEmergencyStatus(new MockFirestore([uncUser]), async () => {
      uncCalls++;
      throw new Error('ETIMEDOUT');
    });
  } catch (_) { uncThrew = true; }
  assert.strictEqual(uncThrew, true, 'Network timeout must throw');
  assert.strictEqual(uncOutbox._docs.find(doc => doc._data)._data.status, 'uncertain', 'Network timeout must be recorded as uncertain');
  await checkEmergencyStatus(new MockFirestore([uncUser]), async () => {
    uncCalls++;
    return { ok: true, status: 200, text: async () => 'OK' };
  });
  assert.strictEqual(uncCalls, 1, 'Uncertain delivery must NOT be automatically resent on subsequent run');

  // 8. Email success followed by Firestore failure leaves possible delivery.
  const fsFailOutbox = new MockCollection([]);
  const fsFailUser = new MockDocRef('userFsFail', { name: 'FsFail' }, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true,
      emergencyResetAt: new MockTimestamp(Math.floor((nowMs - 2 * 3600 * 1000) / 1000) ),
      emergencyDurationHours: 1,
    })]),
    nominees: new MockCollection([new MockDocRef('nomFs', { email: 'fsfail@test.com' })]),
    notificationOutbox: fsFailOutbox,
  });
  const origOutboxDoc = fsFailOutbox.doc.bind(fsFailOutbox);
  fsFailOutbox.doc = (id) => {
    const d = origOutboxDoc(id);
    const origSet = d.set.bind(d);
    d.set = async (data, opts) => {
      if (data.status === 'sent') {
        throw new Error('Firestore write failed after email');
      }
      return origSet(data, opts);
    };
    return d;
  };
  let fsFailCalls = 0;
  let fsFailThrew = false;
  try {
    await checkEmergencyStatus(new MockFirestore([fsFailUser]), async () => {
      fsFailCalls++;
      return { ok: true, status: 200, text: async () => 'OK' };
    });
  } catch (_) { fsFailThrew = true; }
  assert.strictEqual(fsFailThrew, true, 'Post-email Firestore failure must throw');
  assert.strictEqual(fsFailOutbox._docs.find(row => row.data()).data().status, 'dispatching');

  // 9. Plain timestamp-like map without toDate() is rejected
  assert.strictEqual(parseTimestampStrict({ seconds: Math.floor(nowMs / 1000), nanoseconds: 0 }), null, 'Plain map must be rejected');

  // 10. Pre-send nominee email change aborts before HTTP send
  const chgNom = new MockDocRef('nomChg', { email: 'orig@test.com' });
  const chgUser = new MockDocRef('userChg', { name: 'Chg' }, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true,
      emergencyResetAt: ts(nowMs - 2 * 3600 * 1000),
      emergencyDurationHours: 1,
    })]),
    nominees: new MockCollection([chgNom]),
    notificationOutbox: new MockCollection([]),
  });
  const origChgGet = chgNom.get.bind(chgNom);
  let chgGets = 0;
  chgNom.get = async () => {
    chgGets++;
    if (chgGets >= 2) {
      return { exists: true, data: () => ({ email: 'changed@test.com' }) };
    }
    return origChgGet();
  };
  let chgCalls = 0;
  await checkEmergencyStatus(new MockFirestore([chgUser]), async () => {
    chgCalls++;
    return { ok: true, status: 200, text: async () => 'OK' };
  });
  assert.strictEqual(chgCalls, 0, 'Pre-send nominee email change must abort before HTTP send');

  // 11. Conflicting emergencyResetAt + emergencyDeadline fails closed
  assert.strictEqual(
    resolveEffectiveDeadline({
      emergencyEnabled: true,
      emergencyResetAt: ts(nowMs - 2 * 3600 * 1000),
      emergencyDurationHours: 1,
      emergencyDeadline: ts(nowMs - 3600 * 1000),
    }, true),
    null,
    'Conflicting legacy and new deadline fields must fail closed'
  );

  // 12. Production mode (allowMock=false) rejects duck-typed MockTimestamp
  assert.strictEqual(
    parseTimestampStrict(ts(nowMs), false),
    null,
    'Production mode must require genuine admin.firestore.Timestamp'
  );
  let fsFailThrew2 = false;
  try {
    await checkEmergencyStatus(new MockFirestore([fsFailUser]), async () => {
      fsFailCalls++;
      return { ok: true, status: 200, text: async () => 'OK' };
    });
  } catch (_) { fsFailThrew2 = true; }
  assert.strictEqual(fsFailThrew2, false, 'Second run must skip the possible delivery without throwing');
  assert.strictEqual(fsFailCalls, 1, 'Email success followed by Firestore failure must not resend');


  // A new expiry within the same millisecond is a distinct cycle.
  const exactSeconds = nowSec - 3600;
  const tickInfo = new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: new MockTimestamp(exactSeconds, 1) });
  const tickNom = new MockDocRef('tick', { email: 'tick@example.test' });
  const tickOutbox = new MockCollection([]);
  const tickDb = new MockFirestore([new MockDocRef('u_tick', {}, {
    publicMeta: new MockCollection([tickInfo]),
    nominees: new MockCollection([tickNom]),
    notificationOutbox: tickOutbox,
  })]);
  let tickSends = 0;
  const tickFetch = async () => { tickSends++; return { ok: true }; };
  await checkEmergencyStatus(tickDb, tickFetch);
  tickInfo._data.emergencyDeadline = new MockTimestamp(exactSeconds, 2);
  await checkEmergencyStatus(tickDb, tickFetch);
  await checkEmergencyStatus(tickDb, tickFetch);
  assert.strictEqual(tickSends, 2, 'Distinct nanosecond cycles must each send once');

  const oldNominee = new MockDocRef('old-id', {
    email: 'marked@example.test', migratedToCanonical: true, notifiedDeadlines: { [exactSeconds * 1000]: true },
  });
  const canonicalNominee = new MockDocRef('marked@example.test', { email: 'marked@example.test' });
  const markedDb = new MockFirestore([new MockDocRef('u_marked', {}, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true, emergencyDeadline: new MockTimestamp(exactSeconds),
    })]),
    nominees: new MockCollection([canonicalNominee, oldNominee]),
    notificationOutbox: new MockCollection([]),
  })]);
  await checkEmergencyStatus(markedDb, tickFetch);
  assert.strictEqual(tickSends, 2, 'Do not resend after migration when the legacy nominee was notified');

  const binding = new MockDocRef('binding@example.test', { email: 'binding@example.test', uid: 'uid-one' });
  const bindingOutbox = new MockCollection([]);
  const bindingDb = new MockFirestore([new MockDocRef('u_binding', {}, {
    publicMeta: new MockCollection([new MockDocRef('info', {
      emergencyEnabled: true, emergencyDeadline: new MockTimestamp(exactSeconds),
    })]),
    nominees: new MockCollection([binding]),
    notificationOutbox: bindingOutbox,
  })]);
  const bindingGet = binding.get.bind(binding);
  binding.get = async () => {
    if (bindingOutbox._docs.some(doc => doc._data?.status === 'pending_dispatch')) binding._data.uid = 'uid-two';
    return bindingGet();
  };
  await checkEmergencyStatus(bindingDb, tickFetch);
  assert.strictEqual(tickSends, 2, 'A changed UID binding must abort before dispatch');

  let rejectedRetries = 0;
  await checkEmergencyStatus(new MockFirestore([rejUser]), async () => { rejectedRetries++; return { ok: true }; });
  assert.strictEqual(rejectedRetries, 0, 'Rejected delivery requires explicit reconciliation');

  console.log('✅ Batch 5B scheduler & outbox tests passed!');

  console.log('\n🎉 ALL MOCK TESTS PASSED SUCCESSFULLY!');
}

runTests().catch(err => {
  console.error('Test Failed:', err);
  process.exit(1);
});
