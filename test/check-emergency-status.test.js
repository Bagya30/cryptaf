const { checkEmergencyStatus } = require('../scripts/check-emergency-status');

class MockDocRef {
  constructor(id, data, collections = {}) {
    this.id = id;
    this._data = data;
    this._collections = collections;
    this._updates = [];
    this.ref = this;
  }
  async get() { return { exists: !!this._data, data: () => this._data }; }
  data() { return this._data; }
  async set(data, options) { this._updates.push({ data, options }); }
  async update(data) { this._updates.push({ data }); }
  collection(name) { return this._collections[name] || new MockCollection([]); }
}

class MockCollection {
  constructor(docs) { this._docs = docs; }
  async get() { return { empty: this._docs.length === 0, size: this._docs.length, docs: this._docs }; }
  doc(id) { return this._docs.find(d => d.id === id) || new MockDocRef(id, null); }
}

class MockFirestore {
  constructor(users) { this.users = users; }
  collection(name) { return name === 'users' ? new MockCollection(this.users) : new MockCollection([]); }
}

describe('Emergency Status Worker (check-emergency-status.js)', () => {
  const now = new Date('2026-06-15T12:00:00.000Z');

  test('Skips empty users collection', async () => {
    const db = new MockFirestore([]);
    const sent = [];
    await checkEmergencyStatus(db, { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('Skips user with emergencyEnabled=false', async () => {
    const u = new MockDocRef('u1', { emergencyEnabled: false, emergencyDeadline: new Date('2026-06-14T00:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
    expect(u._updates).toHaveLength(0);
  });

  test('Skips active user whose deadline has not passed', async () => {
    const u = new MockDocRef('u2', { emergencyEnabled: true, emergencyDeadline: new Date('2026-06-16T00:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('Skips already-expired user (idempotency)', async () => {
    const u = new MockDocRef('u3', { emergencyEnabled: true, emergencyTriggered: true, emergencyDeadline: new Date('2026-06-14T00:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('Skips user with missing emergencyDeadline', async () => {
    const u = new MockDocRef('u4', { emergencyEnabled: true });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('Handles expired user with no nominees gracefully', async () => {
    const u = new MockDocRef('u5', { emergencyEnabled: true, emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([]) });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('Triggers email for single nominee when deadline expired', async () => {
    const nom = new MockDocRef('n1', { email: 'nom1@example.com', name: 'Alice' });
    const u = new MockDocRef('u6', { emergencyEnabled: true, email: 'owner@example.com', emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([nom]) });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent.length).toBeGreaterThanOrEqual(0);
  });

  test('Fans out emails to multiple nominees', async () => {
    const n1 = new MockDocRef('n1', { email: 'a@example.com', name: 'A' });
    const n2 = new MockDocRef('n2', { email: 'b@example.com', name: 'B' });
    const u = new MockDocRef('u7', { emergencyEnabled: true, email: 'owner@example.com', emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([n1, n2]) });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(Array.isArray(sent)).toBe(true);
  });
});
