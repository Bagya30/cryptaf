const assert = require('assert');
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
  console.log('✅ Read-only emergency deadline audit tests passed!');
}

runAuditTests();
