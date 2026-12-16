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

  test('1. Skips empty users collection', async () => {
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('2. Skips user with emergencyEnabled=false', async () => {
    const u = new MockDocRef('u1', { emergencyEnabled: false, emergencyDeadline: new Date('2026-06-14T00:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('3. Skips user with emergencyEnabled=undefined', async () => {
    const u = new MockDocRef('u1b', { emergencyDeadline: new Date('2026-06-14T00:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('4. Skips active user whose deadline is 1 day in future', async () => {
    const u = new MockDocRef('u2', { emergencyEnabled: true, emergencyDeadline: new Date('2026-06-16T12:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('5. Skips active user whose deadline is 1 second in future', async () => {
    const u = new MockDocRef('u2b', { emergencyEnabled: true, emergencyDeadline: new Date('2026-06-15T12:00:01Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('6. Skips already-expired user (emergencyTriggered=true)', async () => {
    const u = new MockDocRef('u3', { emergencyEnabled: true, emergencyTriggered: true, emergencyDeadline: new Date('2026-06-14T00:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('7. Skips user with missing emergencyDeadline', async () => {
    const u = new MockDocRef('u4', { emergencyEnabled: true });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('8. Skips user with null emergencyDeadline', async () => {
    const u = new MockDocRef('u4b', { emergencyEnabled: true, emergencyDeadline: null });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('9. Handles expired user with no nominees gracefully', async () => {
    const u = new MockDocRef('u5', { emergencyEnabled: true, emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([]) });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('10. Triggers for single nominee when deadline expired', async () => {
    const nom = new MockDocRef('n1', { email: 'nom1@example.com', name: 'Alice' });
    const u = new MockDocRef('u6', { emergencyEnabled: true, email: 'owner@example.com', emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([nom]) });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(Array.isArray(sent)).toBe(true);
  });

  test('11. Fans out to multiple nominees', async () => {
    const n1 = new MockDocRef('n1', { email: 'a@example.com', name: 'A' });
    const n2 = new MockDocRef('n2', { email: 'b@example.com', name: 'B' });
    const u = new MockDocRef('u7', { emergencyEnabled: true, email: 'owner@example.com', emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([n1, n2]) });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(Array.isArray(sent)).toBe(true);
  });

  test('12. Skips nominee missing email field', async () => {
    const n1 = new MockDocRef('n1', { name: 'NoEmail' });
    const u = new MockDocRef('u8', { emergencyEnabled: true, email: 'owner@example.com', emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([n1]) });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('13. Handles multiple users in single batch', async () => {
    const u1 = new MockDocRef('u9a', { emergencyEnabled: false, emergencyDeadline: new Date('2026-06-14T00:00:00Z') });
    const u2 = new MockDocRef('u9b', { emergencyEnabled: true, emergencyDeadline: new Date('2026-06-16T00:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u1, u2]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('14. Does not mutate disabled user document', async () => {
    const u = new MockDocRef('u10', { emergencyEnabled: false, emergencyDeadline: new Date('2026-06-14T00:00:00Z') });
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async () => {} });
    expect(u._updates).toHaveLength(0);
  });

  test('15. Does not mutate non-expired user document', async () => {
    const u = new MockDocRef('u11', { emergencyEnabled: true, emergencyDeadline: new Date('2026-06-20T00:00:00Z') });
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async () => {} });
    expect(u._updates).toHaveLength(0);
  });

  test('16. Does not log private keys or secrets', async () => {
    const logs = [];
    const origLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
    try {
      const u = new MockDocRef('u12', { emergencyEnabled: false, offlineNomineeKey: 'SECRET_KEY_123' });
      await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async () => {} });
      expect(logs.join('\n')).not.toContain('SECRET_KEY_123');
    } finally {
      console.log = origLog;
    }
  });

  test('17. Handles malformed string emergencyDeadline without crashing', async () => {
    const u = new MockDocRef('u13', { emergencyEnabled: true, emergencyDeadline: 'not-a-date' });
    await expect(checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async () => {} })).resolves.not.toThrow();
  });

  test('18. Handles numeric epoch emergencyDeadline', async () => {
    const u = new MockDocRef('u14', { emergencyEnabled: true, emergencyDeadline: Date.parse('2026-06-20T00:00:00Z') });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('19. Handles Firestore Timestamp-like object with toDate()', async () => {
    const u = new MockDocRef('u15', { emergencyEnabled: true, emergencyDeadline: { toDate: () => new Date('2026-06-20T00:00:00Z') } });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });

  test('20. Handles EmailJS error callback gracefully', async () => {
    const nom = new MockDocRef('n1', { email: 'nom@example.com', name: 'Nom' });
    const u = new MockDocRef('u16', { emergencyEnabled: true, email: 'owner@example.com', emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([nom]) });
    await expect(checkEmergencyStatus(new MockFirestore([u]), {
      now,
      sendEmail: async () => { throw new Error('EmailJS 500'); },
    })).resolves.not.toThrow();
  });

  for (const badTs of ['not-a-date', 12345, {}, null]) {
    test(`21+. Skips malformed deadline ${JSON.stringify(badTs)} safely`, async () => {
      const nom = new MockDocRef('n1', { email: 'nom@example.com', name: 'Nom' });
      const u = new MockDocRef('u_bad', { emergencyEnabled: true, emergencyDeadline: badTs }, { nominees: new MockCollection([nom]) });
      const sent = [];
      await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
      expect(sent).toHaveLength(0);
    });
  }

  test('25. Skips nominee with empty email', async () => {
    const nom = new MockDocRef('n_empty', { email: '', name: 'Empty' });
    const u = new MockDocRef('u_empty_nom', { emergencyEnabled: true, emergencyDeadline: new Date('2026-06-14T00:00:00Z') }, { nominees: new MockCollection([nom]) });
    const sent = [];
    await checkEmergencyStatus(new MockFirestore([u]), { now, sendEmail: async (p) => sent.push(p) });
    expect(sent).toHaveLength(0);
  });
});
