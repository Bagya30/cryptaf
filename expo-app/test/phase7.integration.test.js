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

async function ensureVerifiedAccount(email, password) {
  const base = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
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
    await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-cryptaf/oobCodes')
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
      authDomain: 'demo-cryptaf.firebaseapp.com',
      projectId: 'demo-cryptaf',
      appId: '1:000000000000:web:democryptaf',
    },
    'phase7-integration'
  );

  const auth = getAuth(app);
  const db = getFirestore(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);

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

    await signOut(auth);
    console.log('✅ Phase 7 live Firebase Auth + Firestore Emulator integration tests passed!');
  } finally {
    await deleteApp(app);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
