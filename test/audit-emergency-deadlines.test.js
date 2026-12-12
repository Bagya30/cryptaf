const assert = require('assert');
const { createHash } = require('node:crypto');
const { auditEmergencyDeadlines } = require('../scripts/audit-emergency-deadlines');

class MockTimestamp {
  constructor(seconds, nanoseconds = 0) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
  toDate() {
    return new Date(this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6));
  }
}

class MockDoc {
  constructor(id, data, cols = {}) {
    this.id = id;
    this._data = data;
    this._cols = cols;
    this.ref = this;
  }
  async get() { return { exists: !!this._data, data: () => this._data }; }
  data() { return this._data; }
  collection(name) { return this._cols[name] || new MockCol([]); }
}

class MockCol {
  constructor(docs) { this._docs = docs; }
  async get() { return { empty: this._docs.length === 0, size: this._docs.length, docs: this._docs }; }
  doc(id) { return this._docs.find(d => d.id === id) || new MockDoc(id, null); }
}

class MockDb {
  constructor(users) { this.users = users; }
  collection(name) { return name === 'users' ? new MockCol(this.users) : new MockCol([]); }
}

async function runAuditTests() {
  const nowSec = Math.floor(Date.now() / 1000);
  const users = [
    new MockDoc('u_overdue', {}, {
      publicMeta: new MockCol([new MockDoc('info', {
        emergencyEnabled: true,
        emergencyResetAt: new MockTimestamp(nowSec - 7200),
        emergencyDurationHours: 1,
      })]),
      notificationOutbox: new MockCol([new MockDoc('o1', { status: 'uncertain' })]),
    }),
    new MockDoc('u_conflict', {}, {
      publicMeta: new MockCol([new MockDoc('info', {
        emergencyEnabled: true,
        emergencyResetAt: new MockTimestamp(nowSec - 7200),
        emergencyDurationHours: 1,
        emergencyDeadline: new MockTimestamp(nowSec - 3600),
      })]),
    }),
    new MockDoc('u_malformed', {}, {
      publicMeta: new MockCol([new MockDoc('info', {
        emergencyEnabled: true,
        emergencyResetAt: new MockTimestamp(nowSec - 7200),
        emergencyDurationHours: -5,
      })]),
    }),
  ];

  const report = await auditEmergencyDeadlines(new MockDb(users));
  assert.strictEqual(report.totalUsers, 3);
  assert.strictEqual(report.enabledCount, 3);
  assert.strictEqual(report.overdueCount, 1);
  assert.strictEqual(report.conflictingDeadlines, 1);
  assert.strictEqual(report.malformedStates, 1);
  assert.strictEqual(report.reconciliationRequired, 1);

  const { spawnSync } = require('node:child_process');
  const { resolve } = require('node:path');
  const cli = resolve(__dirname, '../scripts/audit-emergency-deadlines.js');
  const noProject = spawnSync(process.execPath, [cli], { encoding: 'utf8' });
  assert.notStrictEqual(noProject.status, 0);
  assert.match(noProject.stderr, /--project/);
  const invalidEmulator = spawnSync(process.execPath, [cli, '--project', 'unsafe-synthetic'], {
    encoding: 'utf8',
    env: { ...process.env, FIRESTORE_EMULATOR_HOST: '127.0.0.1:1' },
  });
  assert.notStrictEqual(invalidEmulator.status, 0);
  assert.match(invalidEmulator.stderr, /demo-/);
  const inactiveUsers = [
    new MockDoc('no_meta', {}, { notificationOutbox: new MockCol([
      new MockDoc('claimed', { status: 'claimed' }),
      new MockDoc('pending', { status: 'pending_dispatch' }),
      new MockDoc('dispatching', { status: 'dispatching' }),
      new MockDoc('sent_inconsistent', { status: 'sent', cycleMs: 1, sentAt: new Date().toISOString() }),
    ]) }),
    new MockDoc('disabled', {}, {
      publicMeta: new MockCol([new MockDoc('info', { emergencyEnabled: false })]),
      notificationOutbox: new MockCol([
        new MockDoc('rejected', { status: 'rejected' }),
        new MockDoc('2_' + createHash('sha256').update('legacy@example.test').digest('hex').slice(0, 24), { status: 'sent', cycleMs: 2, sentAt: new Date().toISOString() }),
      ]),
      nominees: new MockCol([new MockDoc('legacy', { email: 'legacy@example.test', notifiedDeadlines: { 2: true } })]),
    }),
    new MockDoc('broken', {}, {
      publicMeta: new MockCol([new MockDoc('info', { emergencyEnabled: true })]),
      notificationOutbox: new MockCol([new MockDoc('uncertain', { status: 'uncertain' })]),
    }),
  ];
  const inactiveReport = await auditEmergencyDeadlines(new MockDb(inactiveUsers));
  assert.deepStrictEqual(inactiveReport.outbox, { pendingDispatch: 1, claimed: 1, dispatching: 1, uncertain: 1, rejected: 1, inconsistentSent: 1 });
  assert.strictEqual(inactiveReport.reconciliationRequired, 5);
  console.log('✅ Read-only emergency deadline audit tests passed!');
}

runAuditTests();
