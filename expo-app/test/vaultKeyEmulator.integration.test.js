const assert = require('node:assert/strict');
const { randomFillSync, randomUUID } = require('node:crypto');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const Module = require('node:module');
const { initializeApp, deleteApp } = require('firebase/app');
const {
  connectAuthEmulator, createUserWithEmailAndPassword, getAuth,
  signInWithEmailAndPassword,
} = require('firebase/auth');
const {
  connectFirestoreEmulator, deleteField, doc, getDocFromServer,
  getFirestore, runTransaction, setDoc,
} = require('firebase/firestore');
const { CryptoService } = require('../.test-dist/services/cryptoService');
const { createUserKeyBundle } = require('../.test-dist/services/userKeyMigrationService');
const { decryptFieldV2 } = require('../.test-dist/services/personalSecurityService');

const project = 'demo-cryptaf-key-remediation';
const authHost = '127.0.0.1:18875';
const firestoreHost = '127.0.0.1:19875';
const password = ' Synthetic vault passphrase ';
const authPassword = 'Synthetic emulator sign-in 72';
const legacyPhrase = 'legacy enrollment shared test fixture';
const repo = resolve(__dirname, '../..');

function loadSession(services) {
  const sessionId = require.resolve('../.test-dist/services/vaultKeySessionService');
  delete require.cache[sessionId];
  const originalLoad = Module._load;
  Module._load = function (id, parent, isMain) {
    if (id === 'expo-crypto') return { getRandomValues: randomFillSync };
    if (id === '../config/firebase') return { getFirebaseServices: () => services };
    return originalLoad.call(this, id, parent, isMain);
  };
  try {
    return require(sessionId);
  } finally {
    Module._load = originalLoad;
  }
}

function isolatedClient(name) {
  const app = initializeApp({ projectId: project, apiKey: 'fake-api-key' }, name);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 19875);
  return { app, auth, db, vault: loadSession({ auth, db }) };
}

function runFlutter(fixture) {
  const folder = mkdtempSync(join(tmpdir(), 'cryptaf-synthetic-key-fixture-'));
  const input = join(folder, 'input.json');
  const output = join(folder, 'output.json');
  writeFileSync(input, JSON.stringify(fixture), { mode: 0o600 });
  try {
    const result = spawnSync(
      'flutter',
      ['test', '--no-pub', '-r', 'expanded', 'test/vault_key_emulator_bridge_test.dart'],
      {
        cwd: repo,
        shell: process.platform === 'win32',
        stdio: 'inherit',
        timeout: 180_000,
        env: { ...process.env, CRYPTAF_VAULT_FIXTURE_IN: input, CRYPTAF_VAULT_FIXTURE_OUT: output },
      }
    );
    assert.equal(result.status, 0, 'Flutter crypto fixture bridge must pass');
    return JSON.parse(readFileSync(output, 'utf8'));
  } finally {
    // Only overwrite files in this invocation's newly created fixture directory.
    writeFileSync(input, '');
    writeFileSync(output, '');
  }
}

async function run() {
  if (process.env.CRYPTAF_VAULT_TEST_PROJECT !== project ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST !== authHost ||
      process.env.FIRESTORE_EMULATOR_HOST !== firestoreHost ||
      (process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== project)) {
    throw new Error('Start the dedicated loopback vault-key emulator harness first.');
  }

  const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
  const testEnv = await initializeTestEnvironment({
    projectId: project, firestore: { host: '127.0.0.1', port: 19875 },
  });
  const owner = isolatedClient('vault-owner');
  const second = isolatedClient('vault-owner-second-device');
  const other = isolatedClient('vault-other-account');
  try {
    const email = `owner-${randomUUID()}@cryptaf.test`;
    const { user } = await createUserWithEmailAndPassword(owner.auth, email, authPassword);
    await signInWithEmailAndPassword(second.auth, email, authPassword);
    const { user: otherUser } = await createUserWithEmailAndPassword(
      other.auth, `other-${randomUUID()}@cryptaf.test`, authPassword
    );

    const ref = doc(owner.db, 'users', user.uid, 'privateInheritanceKeys', 'rootBundle');
    const previous = await createUserKeyBundle(password, legacyPhrase);
    await setDoc(ref, { ...previous.bundle, fixture: 'preserve unrelated metadata' });
    const original = await owner.vault.fetchUserKeyBundle(user.uid);
    assert.equal(original.state, 'ready');
    const rotate = (device, newRecoveryPhrase, extra = {}) => device.vault.rotateVaultRecoveryPhrase({
      uid: user.uid,
      expectedBundle: original.bundle,
      masterPassword: password,
      newRecoveryPhrase,
      savedOffline: true,
      ...extra,
    });
    const firstPhrase = owner.vault.generateVaultRecoveryPhrase();
    const secondPhrase = second.vault.generateVaultRecoveryPhrase();
    assert.equal(Buffer.from(firstPhrase, 'base64url').length, 32);
    assert.equal(firstPhrase !== secondPhrase, true);
    await assert.rejects(rotate(owner, firstPhrase, { savedOffline: false }));
    await assert.rejects(rotate(owner, firstPhrase, { masterPassword: 'wrong value' }));
    assert.deepEqual(await owner.vault.fetchUserKeyBundle(user.uid), original);
    const cutoverPath = 'users/' + user.uid + '/privateInheritanceKeys/cutoverPolicy';
    const policy = { schemaVersion: 1, compatibleReaders: true, migratePersonalRecords: true,
      migratePins: true, mutateRootCredentials: true };
    await assert.rejects(rotate(owner, firstPhrase), { name: 'VaultKeyCutoverPendingError' });
    await assert.rejects(setDoc(doc(owner.db, cutoverPath), policy), { code: 'permission-denied' });
    await assert.rejects(setDoc(ref, { ...previous.bundle, recoverySalt: 'stale-client' }), {
      code: 'permission-denied',
    });
    await testEnv.withSecurityRulesDisabled((context) => context.firestore().doc(cutoverPath).set(policy));


    await assert.rejects(owner.vault.enrollUserKeyBundle(user.uid, password, firstPhrase, true));
    const races = await Promise.allSettled([rotate(owner, firstPhrase), rotate(second, secondPhrase)]);
    assert.equal(races.filter(({ status }) => status === 'fulfilled').length, 1);
    const rotatedPhrase = races[0].status === 'fulfilled' ? firstPhrase : secondPhrase;
    const rotated = await owner.vault.fetchUserKeyBundle(user.uid);
    assert.equal(rotated.state, 'ready');
    assert.equal((await getDocFromServer(ref)).data().fixture, 'preserve unrelated metadata');
    assert.deepEqual(rotated.bundle.passwordWrappedRootDEK, original.bundle.passwordWrappedRootDEK);
    assert.equal(rotated.bundle.passwordSalt, original.bundle.passwordSalt);
    assert.equal(await owner.vault.unlockUserRootKey(rotated.bundle, rotatedPhrase, 'recovery') === previous.rootDEKBase64, true);
    assert.equal(await owner.vault.unlockUserRootKey(rotated.bundle, password, 'password') === previous.rootDEKBase64, true);
    await assert.rejects(owner.vault.unlockUserRootKey(rotated.bundle, legacyPhrase, 'recovery'));
    console.log('PASS: Seeded bundle protection, optional rotation, interruption and concurrent writes');

    const crypto = new CryptoService();
    const legacyKey = crypto.generateDEK();
    const noteRef = doc(owner.db, 'users', user.uid, 'notes', 'legacy-note');
    const noteTitle = 'Fixture label';
    const noteContent = 'Fixture content';
    await testEnv.withSecurityRulesDisabled((context) => context.firestore().doc(noteRef.path).set({
      title: crypto.encryptString(noteTitle, legacyKey),
      content: crypto.encryptString(noteContent, legacyKey),
    }));
    const legacyNote = (await getDocFromServer(noteRef)).data();
    const bridge = runFlutter({
      password, legacyPhrase, rotatedPhrase, rootDEKBase64: previous.rootDEKBase64,
      originalBundle: original.bundle, rotatedBundle: rotated.bundle,
      legacyNote, legacyKey, noteTitle, noteContent,
    });

    const commitNote = (interrupt) => runTransaction(owner.db, async (transaction) => {
      const current = (await transaction.get(noteRef)).data();
      if (current.cryptoVersion === 2) return false;
      assert.deepEqual(current, legacyNote);
      transaction.update(noteRef, {
        ...bridge.noteUpdates, title: deleteField(), content: deleteField(),
      });
      if (interrupt) throw new Error('fixture interruption before commit');
      return true;
    });
    await assert.rejects(commitNote(true), /fixture interruption/);
    assert.deepEqual((await getDocFromServer(noteRef)).data(), legacyNote);
    assert.equal(await commitNote(false), true);
    assert.equal(await commitNote(false), false);
    const note = (await getDocFromServer(noteRef)).data();
    assert.equal(note.title, undefined);
    assert.equal(note.content, undefined);
    assert.equal(decryptFieldV2(note.encryptedTitle, previous.rootDEKBase64), noteTitle);
    assert.equal(decryptFieldV2(note.encryptedContent, previous.rootDEKBase64), noteContent);
    await assert.rejects(setDoc(noteRef, legacyNote), { code: 'permission-denied' });
    const profile = doc(owner.db, 'users', user.uid);
    const verifier = 'pbkdf2_sha256:' + 'A'.repeat(22) + '==:' + 'A'.repeat(43) + '=';
    await setDoc(profile, { pinHash: verifier });
    await assert.rejects(setDoc(profile, { vaultPin: 'legacy' }), { code: 'permission-denied' });
    assert.equal((await getDocFromServer(profile)).data().pinHash, verifier);

    console.log('PASS: Flutter-prepared migration survives interruption and Expo reads committed v2 fields');

    const flutterRef = doc(other.db, 'users', otherUser.uid, 'privateInheritanceKeys', 'rootBundle');
    await setDoc(flutterRef, bridge.flutterBundle);
    const flutter = await other.vault.fetchUserKeyBundle(otherUser.uid);
    assert.equal(flutter.state, 'ready');
    assert.equal(await other.vault.unlockUserRootKey(flutter.bundle, password, 'password') === bridge.flutterRoot, true);
    assert.equal(await other.vault.unlockUserRootKey(flutter.bundle, bridge.flutterPhrase, 'recovery') === bridge.flutterRoot, true);
    await assert.rejects(owner.vault.fetchUserKeyBundle(otherUser.uid), { code: 'permission-denied' });
    console.log('PASS: Expo unlocks Flutter-produced bundle by password and recovery, and rules reject another account');

    const freshEmail = `fresh-${randomUUID()}@cryptaf.test`;
    const { user: fresh } = await createUserWithEmailAndPassword(owner.auth, freshEmail, authPassword);
    await signInWithEmailAndPassword(second.auth, freshEmail, authPassword);
    assert.equal((await owner.vault.fetchUserKeyBundle(fresh.uid)).state, 'absent');
    const phrases = [owner.vault.generateVaultRecoveryPhrase(), second.vault.generateVaultRecoveryPhrase()];
    const enrollments = await Promise.allSettled([owner, second].map((device, index) =>
      device.vault.enrollUserKeyBundle(fresh.uid, password, phrases[index], true)
    ));
    assert.equal(enrollments.filter(({ status }) => status === 'fulfilled').length, 1);
    const winningIndex = enrollments.findIndex(({ status }) => status === 'fulfilled');
    const freshBundle = await owner.vault.fetchUserKeyBundle(fresh.uid);
    assert.equal(freshBundle.state, 'ready');
    const freshRoot = enrollments[winningIndex].value.rootDEKBase64;
    assert.equal(await owner.vault.unlockUserRootKey(freshBundle.bundle, phrases[winningIndex], 'recovery') === freshRoot, true);
    await assert.rejects(owner.vault.unlockUserRootKey(freshBundle.bundle, phrases[1 - winningIndex], 'recovery'));
    console.log('PASS: Two real Firestore clients racing enrollment preserve the single committed bundle');
  } finally {
    await Promise.all([deleteApp(owner.app), deleteApp(second.app), deleteApp(other.app)]);
    await testEnv.cleanup();
  }
}
run().catch((error) => {
  console.error(error.name, error.code || '', error.message);
  process.exitCode = 1;
});
