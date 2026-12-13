const fs = require('node:fs');
const path = require('node:path');
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { hashRules, rulesVerifier } = require('./reviewBroker');

async function main() {
  const [uid, command] = process.argv.slice(2);
  const runId = process.env.CRYPTAF_REVIEW_RUN_ID;
  if (process.argv.length !== 4 || !/^[A-Za-z0-9_-]{1,128}$/.test(uid || '') ||
      !['enroll', 'revoke'].includes(command) || !/^review_[a-z0-9]{8,24}_$/.test(runId || '') ||
      process.env.CRYPTAF_REVIEW_ENROLLMENT_APPROVED !== uid ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST) {
    throw Error('A single explicitly approved Firebase UID and review run are required.');
  }

  const credential = applicationDefault();
  const proposal = fs.readFileSync(path.join(__dirname, '../review-rules/proposed.firestore.rules'), 'utf8');
  await rulesVerifier(credential, hashRules(proposal))();
  const app = initializeApp({ credential, projectId: 'cryptaf-36296' });
  if (command === 'enroll') {
    const user = await getAuth(app).getUser(uid);
    if (!user.emailVerified || user.disabled) throw Error('The review account must be verified and enabled.');
  }
  const database = getFirestore(app);
  const enrollment = database.collection('internalReviewEnrollments').doc(uid);
  await database.runTransaction(async tx => {
    const current = (await tx.get(enrollment)).data();
    if ((current && current.runId !== runId) || (!current && command === 'revoke')) {
      throw Error('The enrollment does not belong to this review run.');
    }
    if (current?.active === (command === 'enroll')) return;
    tx.set(enrollment, { runId, active: command === 'enroll' }, { merge: true });
  });
  console.log(command === 'enroll' ? 'Verified review UID enrolled.' : 'Review UID revoked.');
}

if (require.main === module) {
  main().catch(() => {
    console.error('Review enrollment could not be completed. Check the approved UID, rules, review run and local Firebase credentials.');
    process.exitCode = 1;
  });
}
