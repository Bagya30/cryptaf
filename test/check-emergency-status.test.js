const assert = require('assert');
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
  constructor(docs) {
    this._docs = docs;
  }
  async get() { return { empty: this._docs.length === 0, size: this._docs.length, docs: this._docs }; }
  doc(id) { return this._docs.find(d => d.id === id) || new MockDocRef(id, null); }
}

class MockFirestore {
  constructor(users) {
    this.users = users;
  }
  collection(name) {
    if (name === 'users') {
      return new MockCollection(this.users);
    }
    return new MockCollection([]);
  }
}

describe('checkEmergencyStatus', () => {
  const nowMs = Date.now();
  const futureMs = nowMs + 100000;
  const pastMs = nowMs - 100000;

  test('1. Skips user when emergencyEnabled is false', async () => {
    let fetchCount = 0;
    const db = new MockFirestore([
      new MockDocRef('user1', { name: 'U1' }, {
        publicMeta: new MockCollection([
          new MockDocRef('info', { emergencyEnabled: false, emergencyDeadline: { seconds: pastMs / 1000 } }),
        ]),
        nominees: new MockCollection([new MockDocRef('nom1', { email: 'nom1@test.com' })]),
      }),
    ]);
    await checkEmergencyStatus(db, async () => {
      fetchCount++;
      return { ok: true, status: 200, text: async () => 'OK' };
    });
    assert.strictEqual(fetchCount, 0);
  });

  test('2. Skips user with missing emergencyDeadline', async () => {
    let fetchCount = 0;
    const db = new MockFirestore([
      new MockDocRef('user2', { name: 'U2' }, {
        publicMeta: new MockCollection([new MockDocRef('info', { emergencyEnabled: true })]),
        nominees: new MockCollection([new MockDocRef('nom2', { email: 'nom2@test.com' })]),
      }),
    ]);
    await checkEmergencyStatus(db, async () => {
      fetchCount++;
      return { ok: true, status: 200, text: async () => 'OK' };
    });
    assert.strictEqual(fetchCount, 0);
  });

  test('3. Skips user before emergencyDeadline', async () => {
    let fetchCount = 0;
    const db = new MockFirestore([
      new MockDocRef('user3', { name: 'U3' }, {
        publicMeta: new MockCollection([
          new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: { seconds: futureMs / 1000 } }),
        ]),
        nominees: new MockCollection([new MockDocRef('nom3', { email: 'nom3@test.com' })]),
      }),
    ]);
    await checkEmergencyStatus(db, async () => {
      fetchCount++;
      return { ok: true, status: 200, text: async () => 'OK' };
    });
    assert.strictEqual(fetchCount, 0);
  });

  test('4. Sends email and records expired status + notifiedDeadlines after deadline', async () => {
    let fetchCount = 0;
    const nom4 = new MockDocRef('nom4', { email: 'nom4@test.com' });
    const userInfo4 = new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: { seconds: pastMs / 1000 } });
    const db = new MockFirestore([
      new MockDocRef('user4', { name: 'U4' }, {
        publicMeta: new MockCollection([userInfo4]),
        nominees: new MockCollection([nom4]),
      }),
    ]);
    await checkEmergencyStatus(db, async () => {
      fetchCount++;
      return { ok: true, status: 200, text: async () => 'OK' };
    });
    assert.strictEqual(fetchCount, 1);
    assert.strictEqual(userInfo4._updates.length, 1);
    assert.strictEqual(userInfo4._updates[0].data.emergencyStatus, 'expired');
    assert.strictEqual(nom4._updates.length, 1);
    assert.strictEqual(nom4._updates[0].data.notifiedDeadlines[pastMs], true);
  });

  test('5. Skips nominee already notified for same deadline', async () => {
    let fetchCount = 0;
    const nom7 = new MockDocRef('nom7', { email: 'nom7@test.com', notifiedDeadlines: { [pastMs]: true } });
    const db = new MockFirestore([
      new MockDocRef('user7', { name: 'U7' }, {
        publicMeta: new MockCollection([
          new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: { seconds: pastMs / 1000 } }),
        ]),
        nominees: new MockCollection([nom7]),
      }),
    ]);
    await checkEmergencyStatus(db, async () => {
      fetchCount++;
      return { ok: true, status: 200, text: async () => 'OK' };
    });
    assert.strictEqual(fetchCount, 0);
    assert.strictEqual(nom7._updates.length, 0);
  });

  test('6. Throws on partial email failure while still attempting all nominees and recording successes', async () => {
    let customFetchCallCount = 0;
    const nomA = new MockDocRef('nomA', { email: 'nomA@test.com' });
    const nomB = new MockDocRef('nomB', { email: 'nomB@test.com' });
    const nomC = new MockDocRef('nomC', { email: 'nomC@test.com' });
    const failingDb = new MockFirestore([
      new MockDocRef('userFail', { name: 'Fail' }, {
        publicMeta: new MockCollection([
          new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: { seconds: pastMs / 1000 } }),
        ]),
        nominees: new MockCollection([nomA, nomB, nomC]),
      }),
    ]);

    const customFetchMock = async (url, options) => {
      customFetchCallCount++;
      const payload = JSON.parse(options.body);
      if (payload.template_params.email === 'nomB@test.com') {
        return { ok: false, status: 500, text: async () => 'Error' };
      }
      return { ok: true, status: 200, text: async () => 'OK' };
    };

    await assert.rejects(
      () => checkEmergencyStatus(failingDb, customFetchMock),
      { message: 'One or more emails failed to send.' }
    );
    assert.strictEqual(customFetchCallCount, 3);
    assert.strictEqual(nomA._updates.length, 1);
    assert.strictEqual(nomB._updates.length, 0);
    assert.strictEqual(nomC._updates.length, 1);
  });

  test('7. Skips migratedToCanonical nominees and deduplicates case/whitespace emails', async () => {
    let fetchCountDedupe = 0;
    const nomMigrated = new MockDocRef('random123', { email: 'dup@test.com', migratedToCanonical: true });
    const nomDup1 = new MockDocRef('dup1', { email: 'dup@test.com' });
    const nomDup2 = new MockDocRef('dup2', { email: 'DUP@test.com ' });
    const dedupeDb = new MockFirestore([
      new MockDocRef('userDedupe', { name: 'Dedupe' }, {
        publicMeta: new MockCollection([
          new MockDocRef('info', { emergencyEnabled: true, emergencyDeadline: { seconds: pastMs / 1000 } }),
        ]),
        nominees: new MockCollection([nomMigrated, nomDup1, nomDup2]),
      }),
    ]);

    await checkEmergencyStatus(dedupeDb, async () => {
      fetchCountDedupe++;
      return { ok: true, status: 200, text: async () => 'OK' };
    });
    assert.strictEqual(fetchCountDedupe, 1);
  });
});
