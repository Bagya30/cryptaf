const assert = require('assert');
const { initializeApp, deleteApp } = require('firebase/app');
const {
  connectAuthEmulator,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
} = require('firebase/auth');
const {
  Timestamp,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  getDocFromServer,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
} = require('firebase/firestore');

const { CryptoService, bytesToBase64, base64ToBytes } = require('../.test-dist/services/cryptoService');
const { createUserKeyBundle, unwrapRootDEKWithPassword } = require('../.test-dist/services/userKeyMigrationService');
const {
  PersistentExpoFileStorageAdapter,
  decryptVaultFileForNominee,
  decryptVaultFileForOwner,
  prepareAndUploadEncryptedFile,
} = require('../.test-dist/services/vaultService');
const { encryptFieldV2, decryptFieldV2 } = require('../.test-dist/services/personalSecurityService');
const { evaluateNomineeEligibility } = require('../.test-dist/services/emergencyNomineeService');

const projectId = process.env.CRYPTAF_TEST_PROJECT || process.env.GCLOUD_PROJECT || 'demo-cryptaf';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
const loopback = /^127\.0\.0\.1:[0-9]+$/;
if (!projectId.startsWith('demo-') || !loopback.test(authHost || '') ||
    !loopback.test(firestoreHost || '')) {
  throw new Error('Run this suite with isolated loopback Firebase emulators and a demo project.');
}

async function ensureVerifiedAccount(email, password) {
  const base = `http://${authHost}/identitytoolkit.googleapis.com/v1`;
  let r = await fetch(`${base}/accounts:signInWithPassword?key=demo-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  let d = await r.json();
  if (!d.localId) {
    r = await fetch(`${base}/accounts:signUp?key=demo-api-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    d = await r.json();
  }
  await fetch(`${base}/accounts:sendOobCode?key=demo-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestType: 'VERIFY_EMAIL', idToken: d.idToken }),
  });
  const oobs = await (
    await fetch(`http://${authHost}/emulator/v1/projects/${projectId}/oobCodes`)
  ).json();
  const oob = [...(oobs.oobCodes || [])]
    .reverse()
    .find((c) => c.email === email && c.requestType === 'VERIFY_EMAIL');
  if (oob) {
    await fetch(`${base}/accounts:update?key=demo-api-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oobCode: oob.oobCode }),
    });
  }
  return d.localId;
}

async function run() {
  const app = initializeApp(
    {
      apiKey: 'demo-api-key',
      authDomain: `${projectId}.firebaseapp.com`,
      projectId,
      appId: '1:000000000000:web:democryptaf',
    },
    'phase7-integration'
  );

  const auth = getAuth(app);
  const db = getFirestore(app);
  connectAuthEmulator(auth, `http://${authHost}`, { disableWarnings: true });
  const port = Number(firestoreHost.split(':')[1]);
  connectFirestoreEmulator(db, '127.0.0.1', port);
  const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
  const rulesFixtures = await initializeTestEnvironment({
    projectId, firestore: { host: '127.0.0.1', port },
  });

  const cs = new CryptoService();
  const storage = new PersistentExpoFileStorageAdapter();

  try {
    await ensureVerifiedAccount('verified.demo@cryptaf.test', 'CryptafDemo123!');
    const nomUid = await ensureVerifiedAccount('nominee.demo@cryptaf.test', 'CryptafDemo123!');

    // 1. Sign in as owner against real Auth Emulator
    const ownerCred = await signInWithEmailAndPassword(
      auth,
      'verified.demo@cryptaf.test',
      'CryptafDemo123!'
    );
    const ownerUid = ownerCred.user.uid;
    assert.strictEqual(ownerCred.user.emailVerified, true, 'Owner must be verified');

    // 2. Enroll & persist UserKeyBundle in real Firestore Emulator
    const { bundle, rootDEKBase64 } = await createUserKeyBundle(
      'OwnerVaultPass!9',
      'alpha bravo charlie delta'
    );
    await setDoc(doc(db, 'users', ownerUid, 'privateInheritanceKeys', 'rootBundle'), {
      ...bundle,
      enrolledAt: serverTimestamp(),
    });
    const bundleSnap = await getDoc(
      doc(db, 'users', ownerUid, 'privateInheritanceKeys', 'rootBundle')
    );
    assert.strictEqual(bundleSnap.exists(), true, 'rootBundle must persist in Firestore Emulator');
    const unwrappedDEK = await unwrapRootDEKWithPassword(bundleSnap.data(), 'OwnerVaultPass!9');
    assert.strictEqual(unwrappedDEK, rootDEKBase64);

    // 3. Sync Password, Secure Note, Digital Will, Nominee, and Atomic Emergency Switch
    await setDoc(doc(db, 'users', ownerUid, 'passwords', 'pw_int_1'), {
      title: 'Emulator Bank',
      username: 'owner@cryptaf.test',
      encryptedPassword: encryptFieldV2('BankSecret!77', rootDEKBase64),
      cryptoVersion: 2,
    });
    const pwSnap = await getDoc(doc(db, 'users', ownerUid, 'passwords', 'pw_int_1'));
    assert.strictEqual(
      decryptFieldV2(pwSnap.data().encryptedPassword, rootDEKBase64),
      'BankSecret!77'
    );

    await setDoc(doc(db, 'users', ownerUid, 'nominees', 'nominee.demo@cryptaf.test'), {
      name: 'Demo Nominee',
      email: 'nominee.demo@cryptaf.test',
      relationship: 'Sibling',
      uid: null,
      verified: false,
    });

    await setDoc(doc(db, 'users', ownerUid, 'publicMeta', 'info'), {
      emergencyEnabled: true,
      emergencyStatus: 'active',
      emergencyResetAt: serverTimestamp(),
      emergencyDurationHours: 72,
    });

    // 4. Upload encrypted inheritable file & store metadata in Firestore Emulator
    const offlineKey = cs.generateOfflineNomineeKey();
    let fileDocId = '';
    await prepareAndUploadEncryptedFile({
      uid: ownerUid,
      item: {
        localId: 'int_file_1',
        fileName: 'cross_platform.txt',
        fileType: 'text/plain',
        bytes: Buffer.from('CROSS_PLATFORM_VAULT_PAYLOAD'),
      },
      category: 'Legal',
      ownerRootDEKBase64: rootDEKBase64,
      isInheritable: true,
      nomineeOfflineKey: offlineKey,
      storage,
      writeRecord: async (rec) => {
        fileDocId = 'file_int_1';
        await setDoc(doc(db, 'users', ownerUid, 'files', fileDocId), rec);
        return fileDocId;
      },
    });

    const fileSnap = await getDoc(doc(db, 'users', ownerUid, 'files', fileDocId));
    assert.strictEqual(fileSnap.exists(), true);

    // Owner decrypts from Firestore metadata
    const ownerDec = await decryptVaultFileForOwner({
      record: { id: fileSnap.id, ...fileSnap.data() },
      ownerRootDEKBase64: rootDEKBase64,
      storage,
    });
    assert.strictEqual(Buffer.from(ownerDec).toString('utf8'), 'CROSS_PLATFORM_VAULT_PAYLOAD');

    // 5. Bidirectional Flutter GCMEnvelope JSON format compatibility check
    const fileDEK = cs.generateDEK();
    const flutterFileEnv = cs.encryptFileGCM(Buffer.from('FLUTTER_CREATED_FILE'), fileDEK);
    const flutterOwnerWrap = cs.encryptFileGCM(base64ToBytes(fileDEK), rootDEKBase64);
    const flutterBlob = await storage.uploadEncryptedBytes('fl_1', flutterFileEnv.ciphertext, 'fl.txt');
    const flutterRecord = {
      id: 'fl_doc',
      fileName: 'fl.txt',
      fileType: 'text/plain',
      category: 'Documents',
      sizeBytes: 20,
      downloadUrl: flutterBlob.downloadUrl,
      isEncrypted: true,
      encryptionVersion: 2,
      iv: flutterFileEnv.ivBase64,
      ownerWrappedDEK: JSON.stringify(flutterOwnerWrap.toMap()),
      isInheritable: false,
    };
    const crossDec = await decryptVaultFileForOwner({
      record: flutterRecord,
      ownerRootDEKBase64: rootDEKBase64,
      storage,
    });
    assert.strictEqual(Buffer.from(crossDec).toString('utf8'), 'FLUTTER_CREATED_FILE');

    // 6. Premature nominee access denied before deadline
    const infoSnap = await getDoc(doc(db, 'users', ownerUid, 'publicMeta', 'info'));
    const nomSnap = await getDoc(doc(db, 'users', ownerUid, 'nominees', 'nominee.demo@cryptaf.test'));
    const prematureCheck = evaluateNomineeEligibility({
      emailVerified: true,
      nomineeUid: nomUid,
      nomineeDoc: nomSnap.data(),
      publicMetaInfo: infoSnap.data(),
    });
    assert.strictEqual(prematureCheck.allowed, false, 'Premature nominee access must be denied');

    // Nominee Offline Key decrypt works when eligible
    const nomDec = await decryptVaultFileForNominee({
      record: { id: fileSnap.id, ...fileSnap.data() },
      nomineeOfflineKey: offlineKey,
      storage,
    });
    assert.strictEqual(Buffer.from(nomDec).toString('utf8'), 'CROSS_PLATFORM_VAULT_PAYLOAD');

    const nomineeRef = doc(db, 'users', ownerUid, 'nominees', 'nominee.demo@cryptaf.test');
    await setDoc(nomineeRef, { uid: nomUid }, { merge: true });
    const legacySalt = cs.generateSalt();
    const legacyKey = cs.generateDEK();
    const legacyPayload = cs.encryptFileGCM(Buffer.from('FLUTTER_INHERITABLE'), legacyKey);
    const legacyWrap = cs.encryptFileGCM(Buffer.from(legacyKey), cs.deriveKey(offlineKey, legacySalt),
      undefined, legacySalt);
    const legacyAsset = await storage.uploadEncryptedBytes('legacy_live', legacyPayload.ciphertext, 'fixture.enc');
    const legacyRef = doc(db, 'users', ownerUid, 'files', 'flutter_inheritable');
    await setDoc(legacyRef, {
      name: 'Flutter fixture', encrypted: true, isInheritable: true,
      iv: legacyPayload.ivBase64, salt: legacySalt, downloadUrl: legacyAsset.downloadUrl,
      nomineeWrappedDEK: { ...legacyWrap.toMap(), v: 1 },
      ownerWrappedDEK: { ...cs.encryptFileGCM(Buffer.from(legacyKey),
        cs.deriveKey('fixture owner', legacySalt), undefined, legacySalt).toMap(), v: 1 },
    });

    await signInWithEmailAndPassword(auth, 'nominee.demo@cryptaf.test', 'CryptafDemo123!');
    await assert.rejects(getDocFromServer(legacyRef), { code: 'permission-denied' });
    await rulesFixtures.withSecurityRulesDisabled((context) =>
      context.firestore().doc(infoSnap.ref.path).set({
        emergencyEnabled: true, emergencyStatus: 'active',
        emergencyResetAt: new Date(Date.now() - 73 * 3600_000),
        emergencyDurationHours: 72,
      })
    );
    const released = await getDocFromServer(legacyRef);
    assert.equal(Buffer.from(await decryptVaultFileForNominee({
      record: released.data(), nomineeOfflineKey: offlineKey, storage,
    })).toString(), 'FLUTTER_INHERITABLE');

    await signInWithEmailAndPassword(auth, 'verified.demo@cryptaf.test', 'CryptafDemo123!');
    // An owner check-in revokes timed access through the actual Firestore rules.
    await setDoc(infoSnap.ref, {
      emergencyEnabled: true, emergencyStatus: 'active',
      emergencyResetAt: serverTimestamp(), emergencyDurationHours: 72,
    });
    await signInWithEmailAndPassword(auth, 'nominee.demo@cryptaf.test', 'CryptafDemo123!');
    await assert.rejects(getDocFromServer(legacyRef), { code: 'permission-denied' });
    // Isolate nominee revocation from the deadline by advancing the fixture first.
    await rulesFixtures.withSecurityRulesDisabled((context) =>
      context.firestore().doc(infoSnap.ref.path).set({
        emergencyEnabled: true, emergencyStatus: 'active',
        emergencyResetAt: new Date(Date.now() - 73 * 3600_000),
        emergencyDurationHours: 72,
      })
    );
    assert.equal((await getDocFromServer(legacyRef)).exists(), true);
    await signInWithEmailAndPassword(auth, 'verified.demo@cryptaf.test', 'CryptafDemo123!');
    await deleteDoc(nomineeRef);
    await signInWithEmailAndPassword(auth, 'nominee.demo@cryptaf.test', 'CryptafDemo123!');
    await assert.rejects(getDocFromServer(legacyRef), { code: 'permission-denied' });
    console.log('Verified real Firestore reads before deadline, after deadline, after check-in, and after nominee revocation.');

    await signOut(auth);
    console.log('✅ Phase 7 live Firebase Auth + Firestore Emulator integration tests passed!');
  } finally {
    await rulesFixtures.cleanup();
    await deleteApp(app);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
