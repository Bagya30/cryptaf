const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, collection, getDocs, query, where, getDoc, setDoc, updateDoc, deleteDoc, deleteField, Timestamp } = require('firebase/firestore');
const fs = require('node:fs');
const path = require('node:path');
const { before, after, test } = require('node:test');
let env;
const reviewId = 'review_academic2026_example';
const ownerDoc = (db, suffix) => doc(db, 'users/owner/' + suffix);
const owner = () => env.authenticatedContext('owner').firestore();
const other = () => env.authenticatedContext('other').firestore();

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-cryptaf-academic-rules',
    firestore: { host: '127.0.0.1', port: Number(process.env.CRYPTAF_REVIEW_EMULATOR_PORT || 19843),
      rules: fs.readFileSync(path.join(__dirname, process.env.CRYPTAF_TEST_UNIFIED_RULES === 'yes' ? 'unified.firestore.rules' : 'proposed.firestore.rules'), 'utf8') },
  });
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    const record = { brokerAssetId: 'asset', downloadUrl: 'cryptaf-asset:' + reviewId, isInheritable: true };
    await Promise.all([
      setDoc(doc(db, 'internalReviewEnrollments/owner'), { active: true, runId: 'review_academic2026_' }),
      setDoc(doc(db, 'users/legacyOwner/files/legacy'), { isInheritable: true }),
      setDoc(doc(db, 'users/legacyOwner/publicMeta/info'), { emergencyEnabled: true, emergencyDeadline: Timestamp.fromMillis(1) }),
      setDoc(doc(db, 'users/legacyOwner/nominees/nominee@example.test'), { uid: 'nominee' }),
      setDoc(ownerDoc(db, 'files/' + reviewId), record),
      setDoc(ownerDoc(db, 'trash/' + reviewId), record),
      setDoc(ownerDoc(db, 'files/oldBrokerId'), record),
      setDoc(ownerDoc(db, 'files/legacyInheritance'), { isInheritable: true }),
      setDoc(ownerDoc(db, 'privateInheritanceKeys/cutoverPolicy'), { enforceProviderMfa: true }),
      setDoc(ownerDoc(db, 'publicMeta/info'), { emergencyEnabled: true, emergencyDeadline: Timestamp.fromMillis(1) }),
      setDoc(ownerDoc(db, 'nominees/nominee@example.test'), { uid: 'nominee' }),
    ]);
  });
});
after(async () => { await env?.cleanup(); });

for (const collection of ['files', 'trash']) {
  test(collection + ' permits legacy owner CRUD and denies another account', async () => {
    const target = ownerDoc(owner(), collection + '/legacy');
    await assertSucceeds(setDoc(target, { downloadUrl: 'https://example.test/legacy' }));
    await assertSucceeds(updateDoc(target, { fileName: 'updated' }));
    await assertFails(getDoc(ownerDoc(other(), collection + '/legacy')));
    await assertFails(deleteDoc(ownerDoc(other(), collection + '/legacy')));
    await assertSucceeds(deleteDoc(target));
  });

  test(collection + ' prevents bypass and allows owner reconciliation reads', async () => {
    const target = ownerDoc(owner(), collection + '/' + reviewId);
    await assertSucceeds(getDoc(target));
    await assertFails(getDoc(ownerDoc(other(), collection + '/' + reviewId)));
    await assertFails(updateDoc(target, { brokerAssetId: deleteField(), downloadUrl: deleteField() }));
    await assertFails(deleteDoc(target));
    await assertFails(setDoc(ownerDoc(owner(), collection + '/review_academic2026_forged'), { fileName: 'forged' }));
    await assertFails(setDoc(ownerDoc(owner(), collection + '/forgedMarker'), { brokerAssetId: 'forged' }));
    await assertFails(setDoc(ownerDoc(owner(), collection + '/forgedUrl'), { downloadUrl: 'cryptaf-asset:forged' }));
  });
}

test('legacy nominee gets eligible legacy document but broker ciphertext requires broker authorization', async () => {
  const nominee = env.authenticatedContext('nominee', { email: 'nominee@example.test', email_verified: true }).firestore();
  await assertSucceeds(getDoc(ownerDoc(nominee, 'files/legacyInheritance')));
  await assertFails(getDoc(ownerDoc(nominee, 'files/' + reviewId)));
  await assertFails(getDoc(ownerDoc(nominee, 'files/oldBrokerId')));
});

test('broker internals and factor policy cannot be changed by clients', async () => {
  for (const path of ['internalVaultOwners/owner/assets/example', 'internalExternalShares/example', 'internalReviewEnrollments/owner', 'internalReviewEnrollments/other']) {
    await assertFails(getDoc(doc(owner(), path)));
    await assertFails(setDoc(doc(owner(), path), { state: 'active' }));
  }
  const policy = ownerDoc(owner(), 'privateInheritanceKeys/cutoverPolicy');
  await assertFails(updateDoc(policy, { enforceProviderMfa: false }));
  await assertFails(deleteDoc(policy));
  await assertSucceeds(setDoc(ownerDoc(owner(), 'privateInheritanceKeys/rootBundle'), { legacy: true }));
});



test('owner can list the synced vault and legacy nominee list requires a compatible query', async () => {
  await assertSucceeds(getDocs(collection(owner(), 'users/owner/files')));
  const nominee = env.authenticatedContext('nominee', { email: 'nominee@example.test', email_verified: true }).firestore();
  const list = query(collection(nominee, 'users/owner/files'), where('isInheritable', '==', true));
  await assertFails(getDocs(list));
  await assertSucceeds(getDocs(query(collection(nominee, 'users/legacyOwner/files'), where('isInheritable', '==', true))));
  const enrollment = doc(owner(), 'internalReviewEnrollments/owner');
  await assertFails(updateDoc(enrollment, { active: false }));
  await assertFails(deleteDoc(enrollment));
});

test('new and legacy auth accounts can read only their own security documents', async () => {
  const newUser = env.authenticatedContext('new-user', { email_verified: true }).firestore();
  const legacy = env.authenticatedContext('legacy-login', { email_verified: true }).firestore();
  const newProfile = doc(newUser, 'users/new-user');
  const legacyProfile = doc(legacy, 'users/legacy-login');
  await assertSucceeds(setDoc(newProfile, { email: 'new@example.test' }));
  await assertSucceeds(getDoc(newProfile));
  const absentPolicy = await assertSucceeds(getDoc(doc(newUser, 'users/new-user/privateInheritanceKeys/cutoverPolicy')));
  if (absentPolicy.exists()) throw Error('Expected no policy for new account');
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'users/legacy-login'), { twoFactorEnabled: true, totpSecret: 'fixture-only' }));
  await assertSucceeds(getDoc(legacyProfile));
  await assertFails(getDoc(doc(newUser, 'users/legacy-login')));
  await assertFails(getDoc(doc(newUser, 'users/legacy-login/privateInheritanceKeys/cutoverPolicy')));
});

test('unified cutover preserves owner reads and requires broker access for nominees', {
  skip: process.env.CRYPTAF_TEST_UNIFIED_RULES !== 'yes',
}, async () => {
  const nominee = env.authenticatedContext('nominee', { email: 'nominee@example.test', email_verified: true }).firestore();
  const legacyOwner = env.authenticatedContext('legacyOwner').firestore();
  const file = 'users/legacyOwner/files/legacy';
  const marker = 'internalVaultOwners/legacyOwner';
  await assertSucceeds(getDoc(doc(nominee, file)));
  await assertFails(setDoc(doc(legacyOwner, marker), { brokerNomineeAccess: true }));
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), marker), { brokerNomineeAccess: true }));
  await assertSucceeds(getDoc(doc(legacyOwner, file)));
  await assertFails(getDoc(doc(nominee, file)));
  await assertFails(deleteDoc(doc(legacyOwner, marker)));
});