const assert = require('node:assert/strict');
const { randomBytes, randomFillSync } = require('node:crypto');
const Module = require('node:module');
const { test } = require('node:test');
const { base64ToBytes } = require('../.test-dist/services/cryptoService');
const {
  createUserKeyBundle,
  rewrapRootDEKForPasswordChange,
  unwrapRootDEKWithRecovery,
} = require('../.test-dist/services/userKeyMigrationService');

const owner = 'test-owner';
const path = ['users', owner, 'privateInheritanceKeys', 'rootBundle'].join('/');
const policyPath = ['users', owner, 'privateInheritanceKeys', 'cutoverPolicy'].join('/');
const enabledPolicy = { schemaVersion: 1, compatibleReaders: true, mutateRootCredentials: true };
const password = 'Synthetic test passphrase';
const oldPhrase = 'vault anchor shield legacy cipher token';
const db = {};
const serverTime = 'test server timestamp';
const documents = new Map();
let readError;
let hasPendingWrites = false;
let forceTransactionRetry = false;
let concurrentBundle;
let beforeCommitError;
const auth = { currentUser: { uid: owner } };

function snapshot(ref) {
  const data = documents.get(ref);
  return { exists: () => data !== undefined, data: () => data, metadata: { hasPendingWrites } };
}

const firestore = {
  doc: (database, ...parts) => {
    assert.equal(database, db);
    return parts.join('/');
  },
  getDoc: async (ref) => snapshot(ref),
  getDocFromServer: async (ref) => {
    if (readError) throw readError;
    return snapshot(ref);
  },
  serverTimestamp: () => serverTime,
  setDoc: async (ref, value) => {
    documents.set(ref, value);
  },
  runTransaction: async (database, callback) => {
    assert.equal(database, db);
    for (;;) {
      const writes = new Map();
      const result = await callback({
        get: async (ref) => snapshot(ref),
        set: (ref, value) => writes.set(ref, value),
        update: (ref, value) => writes.set(ref, { ...documents.get(ref), ...value }),
      });
      if (forceTransactionRetry) {
        forceTransactionRetry = false;
        documents.set(path, concurrentBundle);
        continue;
      }
      if (beforeCommitError) throw beforeCommitError;
      for (const [ref, value] of writes) documents.set(ref, value);
      return result;
    }
  },
};

// Use real bundle cryptography while isolating the remote database.
const originalLoad = Module._load;
Module._load = function (id, parent, isMain) {
  if (id === 'firebase/firestore') return firestore;
  if (id === 'expo-crypto') return { getRandomValues: randomFillSync };
  if (id === '../config/firebase') return { getFirebaseServices: () => ({ db, auth }) };
  return originalLoad.call(this, id, parent, isMain);
};
let session;
try {
  session = require('../.test-dist/services/vaultKeySessionService');
} finally {
  Module._load = originalLoad;
}

test('generates a distinct, offline-copyable 256-bit recovery phrase per enrollment', () => {
  assert.equal(typeof session.generateVaultRecoveryPhrase, 'function');
  const phrases = new Set();
  for (let i = 0; i < 16; i++) {
    const phrase = session.generateVaultRecoveryPhrase();
    assert.match(phrase, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(phrase, 'base64url').length, 32);
    phrases.add(phrase);
  }
  assert.equal(phrases.size, 16);
});

test('refuses enrollment before the user confirms saving the phrase offline', async () => {
  documents.clear();
  const phrase = randomBytes(32).toString('base64url');
  await assert.rejects(
    session.enrollUserKeyBundle(owner, password, phrase, false),
    /save.*offline/i
  );
  assert.equal(documents.has(path), false);
});

test('rejects the old shared recovery phrase for new enrollment', async () => {
  documents.clear();
  await assert.rejects(
    session.enrollUserKeyBundle(owner, password, oldPhrase, true),
    /generated recovery phrase/i
  );
  assert.equal(documents.has(path), false);
});

test('persists encrypted envelopes and the saved phrase unlocks the same root key', async () => {
  documents.clear();
  const phrase = randomBytes(32).toString('base64url');
  const { bundle, rootDEKBase64 } = await session.enrollUserKeyBundle(owner, password, phrase, true);
  assert.equal(base64ToBytes(rootDEKBase64).length, 32);
  assert.deepEqual(documents.get(path), { ...bundle, enrolledAt: serverTime });
  assert.equal(JSON.stringify(documents.get(path)).includes(phrase), false);
  assert.equal(await unwrapRootDEKWithRecovery(bundle, phrase), rootDEKBase64);
});

test('uses the Expo secure RNG for enrollment when the runtime has no Web Crypto global', async () => {
  documents.clear();
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  try {
    const phrase = session.generateVaultRecoveryPhrase();
    const { bundle, rootDEKBase64 } = await session.enrollUserKeyBundle(owner, password, phrase, true);
    assert.deepEqual(documents.get(path), { ...bundle, enrolledAt: serverTime });
    assert.equal(await session.unlockUserRootKey(bundle, phrase, 'recovery'), rootDEKBase64);
  } finally {
    Object.defineProperty(globalThis, 'crypto', originalCrypto);
  }
});

test('preserves an existing document even when its bundle format is unsupported', async () => {
  const unsupported = { keyVersion: 99, existingField: 'preserve' };
  documents.set(path, unsupported);
  await assert.rejects(
    session.enrollUserKeyBundle(owner, password, randomBytes(32).toString('base64url'), true),
    { name: 'VaultKeyBundleAlreadyExistsError' }
  );
  assert.deepEqual(documents.get(path), unsupported);
});

test('preserves the bundle created by another device during transaction retry', async () => {
  documents.clear();
  const previous = await createUserKeyBundle(password, oldPhrase);
  concurrentBundle = { ...previous.bundle, enrolledAt: serverTime };
  forceTransactionRetry = true;
  try {
    await assert.rejects(
      session.enrollUserKeyBundle(owner, password, randomBytes(32).toString('base64url'), true),
      { name: 'VaultKeyBundleAlreadyExistsError' }
    );
    assert.deepEqual(documents.get(path), concurrentBundle);
    assert.equal(await session.unlockUserRootKey(previous.bundle, oldPhrase, 'recovery'), previous.rootDEKBase64);
  } finally {
    forceTransactionRetry = false;
  }
});

test('reports confirmed server absence separately from unsupported data and read failures', async () => {
  documents.clear();
  assert.deepEqual(await session.fetchUserKeyBundle(owner), { state: 'absent' });

  documents.set(path, { keyVersion: 2, passwordWrappedRootDEK: {} });
  assert.deepEqual(await session.fetchUserKeyBundle(owner), { state: 'unsupported' });

  readError = new Error('server unavailable');
  try {
    await assert.rejects(session.fetchUserKeyBundle(owner), readError);
  } finally {
    readError = undefined;
  }
});

test('does not treat a pending local deletion as confirmed server absence', async () => {
  documents.clear();
  hasPendingWrites = true;
  try {
    await assert.rejects(session.fetchUserKeyBundle(owner), /pending/i);
  } finally {
    hasPendingWrites = false;
  }
});

async function seedLegacyBundle() {
  documents.set(policyPath, enabledPolicy);
  const seeded = await createUserKeyBundle(password, oldPhrase);
  documents.set(path, { ...seeded.bundle, enrolledAt: serverTime, preserve: { fixture: true } });
  return seeded;
}

function rotate(expectedBundle, overrides = {}) {
  return session.rotateVaultRecoveryPhrase({
    uid: owner,
    expectedBundle,
    masterPassword: password,
    newRecoveryPhrase: session.generateVaultRecoveryPhrase(),
    savedOffline: true,
    ...overrides,
  });
}

test('rotates just the recovery wrapper and preserves the same encrypted vault', async () => {
  const { bundle, rootDEKBase64 } = await seedLegacyBundle();
  const original = structuredClone(documents.get(path));
  const newRecoveryPhrase = session.generateVaultRecoveryPhrase();
  const rotated = await rotate(bundle, { newRecoveryPhrase });
  assert.deepEqual(documents.get(path), {
    ...original,
    recoverySalt: rotated.recoverySalt,
    recoveryWrappedRootDEK: rotated.recoveryWrappedRootDEK,
  });
  assert.notEqual(rotated.recoverySalt, bundle.recoverySalt);
  assert.equal(await session.unlockUserRootKey(rotated, password, 'password'), rootDEKBase64);
  assert.equal(await session.unlockUserRootKey(rotated, newRecoveryPhrase, 'recovery'), rootDEKBase64);
  await assert.rejects(session.unlockUserRootKey(rotated, oldPhrase, 'recovery'));
  assert.equal(JSON.stringify(documents.get(path)).includes(newRecoveryPhrase), false);
});

test('rotation rejects missing acknowledgement, a legacy phrase and the wrong passphrase without writes', async () => {
  const { bundle } = await seedLegacyBundle();
  const original = structuredClone(documents.get(path));
  await assert.rejects(rotate(bundle, { savedOffline: false }), /offline/i);
  await assert.rejects(rotate(bundle, { newRecoveryPhrase: oldPhrase }), /generated/i);
  await assert.rejects(rotate(bundle, { masterPassword: 'Wrong synthetic passphrase' }));
  assert.deepEqual(documents.get(path), original);
});

test('a transaction retry never clobbers a concurrent password change', async () => {
  const { bundle, rootDEKBase64 } = await seedLegacyBundle();
  const changed = await rewrapRootDEKForPasswordChange(bundle, password, 'Changed synthetic password');
  concurrentBundle = { ...documents.get(path), ...changed };
  forceTransactionRetry = true;
  try {
    await assert.rejects(rotate(bundle), { name: 'VaultKeyBundleConflictError' });
    assert.deepEqual(documents.get(path), concurrentBundle);
    assert.equal(await session.unlockUserRootKey(changed, oldPhrase, 'recovery'), rootDEKBase64);
  } finally {
    forceTransactionRetry = false;
  }
});

test('a stale password change or rotation cannot undo a recovery rotation', async () => {
  const { bundle } = await seedLegacyBundle();
  const rotated = await rotate(bundle);
  const current = structuredClone(documents.get(path));
  await assert.rejects(rotate(bundle), { name: 'VaultKeyBundleConflictError' });
  await assert.rejects(session.changeVaultRootPassword({
    uid: owner,
    currentBundle: bundle,
    oldPassword: password,
    newPassword: 'Changed synthetic password',
  }), { name: 'VaultKeyBundleConflictError' });
  const updated = await session.changeVaultRootPassword({
    uid: owner,
    currentBundle: rotated,
    oldPassword: password,
    newPassword: 'Changed synthetic password',
  });
  assert.deepEqual(documents.get(path), {
    ...current,
    passwordSalt: updated.passwordSalt,
    passwordWrappedRootDEK: updated.passwordWrappedRootDEK,
  });
});

test('interruption before commit preserves the old recovery path', async () => {
  const { bundle, rootDEKBase64 } = await seedLegacyBundle();
  const original = structuredClone(documents.get(path));
  beforeCommitError = new Error('Synthetic pre-commit disconnect');
  try {
    await assert.rejects(rotate(bundle), beforeCommitError);
    assert.deepEqual(documents.get(path), original);
    assert.equal(await session.unlockUserRootKey(bundle, oldPhrase, 'recovery'), rootDEKBase64);
  } finally {
    beforeCommitError = undefined;
  }
});

test('rotation stops when the active account changes', async () => {
  const { bundle } = await seedLegacyBundle();
  const original = structuredClone(documents.get(path));
  auth.currentUser = { uid: 'different-synthetic-account' };
  try {
    await assert.rejects(rotate(bundle), /account changed/i);
    assert.deepEqual(documents.get(path), original);
  } finally {
    auth.currentUser = { uid: owner };
  }
});

test('enrollment, rotation and password change honor exact passphrase bytes', async () => {
  documents.clear();
  documents.set(policyPath, enabledPolicy);
  const originalPassword = '  Vault synthetic café password  ';
  const newPassword = '  Another synthetic vault password ';
  const { bundle, rootDEKBase64 } = await session.enrollUserKeyBundle(
    owner, originalPassword, session.generateVaultRecoveryPhrase(), true
  );
  await assert.rejects(rotate(bundle, { masterPassword: originalPassword.trim() }));
  await assert.rejects(rotate(bundle, { masterPassword: originalPassword.normalize('NFD') }));
  const rotated = await rotate(bundle, { masterPassword: originalPassword });
  const changed = await session.changeVaultRootPassword({
    uid: owner,
    currentBundle: rotated,
    oldPassword: originalPassword,
    newPassword,
  });
  assert.equal(await session.unlockUserRootKey(changed, newPassword, 'password'), rootDEKBase64);
  await assert.rejects(session.unlockUserRootKey(changed, newPassword.trim(), 'password'));
});


test('missing or incompatible rollout policy preserves the existing bundle', async () => {
  const { bundle } = await seedLegacyBundle();
  const existing = structuredClone(documents.get(path));
  for (const policy of [undefined, { ...enabledPolicy, compatibleReaders: false }]) {
    documents.set(policyPath, policy);
    await assert.rejects(rotate(bundle), { name: 'VaultKeyCutoverPendingError' });
    assert.deepEqual(documents.get(path), existing);
  }
});
