const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { setLogLevel, serverTimestamp, Timestamp } = require('firebase/firestore');
const fs = require('fs');
const path = require('path');

let testEnv;

beforeAll(async () => {
  setLogLevel('error');
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-cryptaf',
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

describe('Cryptaf Firestore Security Rules - Deadline & Nominee Auth', () => {

  const ownerId = 'owner123';
  const nomineeUid = 'nominee456';
  const nomineeEmail = 'nominee@example.com';
  const unrelatedUid = 'unrelated789';

  async function setupVaultState(isExpired = false, missingDeadline = false, isEnabled = true) {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      
      const resetAt = new Date();
      if (isExpired) {
        resetAt.setHours(resetAt.getHours() - 170); // Reset was 170 hours ago
      } else {
        resetAt.setHours(resetAt.getHours() - 10);  // Reset was 10 hours ago
      }
      
      const deadline = new Date(resetAt);
      deadline.setHours(deadline.getHours() + 168); // 168 hours duration
      
      const publicMeta = {
        emergencyEnabled: isEnabled,
        emergencyDurationHours: 168,
        emergencyResetAt: Timestamp.fromDate(resetAt),
      };
      
      if (!missingDeadline) {
        publicMeta.emergencyDeadline = Timestamp.fromDate(deadline);
      }

      await db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set(publicMeta);

      // Setup File
      await db.collection('users').doc(ownerId).collection('files').doc('file1').set({
        isInheritable: true,
        name: 'Secret.pdf'
      });

      // Setup Nominee
      await db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).set({
        email: nomineeEmail,
        uid: nomineeUid
      });
    });
  }

  it('1. Valid server-anchored deadline -> ALLOW owner write', async () => {
    const db = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    
    // Step 1: Write server timestamp
    await assertSucceeds(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
      emergencyResetAt: serverTimestamp(),
      emergencyDurationHours: 168
    }));

    // To simulate step 2 securely, we read back in a real app, but here we just write an exactly matching deadline
    // Since we don't have the exact server timestamp value on client in this test before the write, 
    // we bypass by simulating a write that matches the rule exactly using a known timestamp
    const exactTime = Timestamp.now();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyResetAt: exactTime,
        emergencyDurationHours: 168
      });
    });
    
    // Now write the exact permitted deadline
    const deadline = new Date(exactTime.toDate());
    deadline.setHours(deadline.getHours() + 168);
    
    await assertSucceeds(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').update({
      emergencyDeadline: Timestamp.fromDate(deadline)
    }));
  });

  it('2. Forged earlier deadline -> DENY', async () => {
    const db = testEnv.authenticatedContext(ownerId).firestore();
    const exactTime = Timestamp.now();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyResetAt: exactTime,
        emergencyDurationHours: 168
      });
    });
    
    const forgedDeadline = new Date(exactTime.toDate());
    forgedDeadline.setHours(forgedDeadline.getHours() + 167); // One hour too early
    
    await assertFails(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').update({
      emergencyDeadline: Timestamp.fromDate(forgedDeadline)
    }));
  });

  it('3. Forged later/arbitrary deadline -> DENY', async () => {
    const db = testEnv.authenticatedContext(ownerId).firestore();
    const exactTime = Timestamp.now();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyResetAt: exactTime,
        emergencyDurationHours: 168
      });
    });
    
    const forgedDeadline = new Date(exactTime.toDate());
    forgedDeadline.setHours(forgedDeadline.getHours() + 999); 
    
    await assertFails(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').update({
      emergencyDeadline: Timestamp.fromDate(forgedDeadline)
    }));
  });

  it('4. Missing deadline -> nominee DENY', async () => {
    await setupVaultState(true, true); // Expired but missing deadline
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(db.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });

  it('5. Nominee before deadline -> DENY', async () => {
    await setupVaultState(false); // Active (not expired)
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(db.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });

  it('6. Nominee exactly/after deadline -> ALLOW', async () => {
    await setupVaultState(true, false, true); // Expired, with deadline, enabled
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertSucceeds(db.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });
  
  it('6a. Nominee exactly/after deadline BUT switch disabled -> DENY', async () => {
    await setupVaultState(true, false, false); // Expired, with deadline, disabled
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(db.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });
  
  it('6b. Nominee email not verified -> DENY', async () => {
    await setupVaultState(true); // Expired
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: false }).firestore();
    await assertFails(db.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });

  it('7. Different authenticated UID -> DENY', async () => {
    await setupVaultState(true);
    const db = testEnv.authenticatedContext(unrelatedUid, { email: 'other@example.com', email_verified: true }).firestore();
    await assertFails(db.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });

  it('8. Nominee attempts deadline modification -> DENY', async () => {
    await setupVaultState(true);
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').update({
      emergencyDeadline: Timestamp.fromDate(new Date())
    }));
  });

  it('9. Forged consistent timestamps -> DENY', async () => {
    const db = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    
    // Malicious client tries to write a forged old reset time + mathematically correct deadline in a single write
    const forgedReset = new Date();
    forgedReset.setHours(forgedReset.getHours() - 170); // 170 hours ago
    const forgedDeadline = new Date(forgedReset);
    forgedDeadline.setHours(forgedDeadline.getHours() + 168);
    
    await assertFails(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
      emergencyResetAt: Timestamp.fromDate(forgedReset),
      emergencyDurationHours: 168,
      emergencyDeadline: Timestamp.fromDate(forgedDeadline)
    }));
  });
  it('10. Unauthenticated cannot read nominee/file data', async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).get());
    await assertFails(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').get());
  });

  it('11. Valid Firebase email-link user can read their deterministic nominee document', async () => {
    await setupVaultState(false);
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertSucceeds(db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).get());
  });

  it('12. Email mismatch is rejected for nominee read', async () => {
    await setupVaultState(false);
    const db = testEnv.authenticatedContext(unrelatedUid, { email: 'other@example.com', email_verified: true }).firestore();
    await assertFails(db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).get());
  });

  it('13. First valid sign-in binds only uid', async () => {
    await setupVaultState(false);
    
    // First, clear the UID to simulate an unbound nominee
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).update({ uid: null });
    });

    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    
    // Should be able to update only uid to their own uid
    await assertSucceeds(db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).update({
      uid: nomineeUid
    }));
    
    // Cannot update anything else
    await assertFails(db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).update({
      email: 'hacked@example.com',
      uid: nomineeUid
    }));
  });

  it('14. Authorized nominee can read publicMeta', async () => {
    await setupVaultState(false); // nominee is bound
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertSucceeds(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').get());
  });

  it('15. Different UID cannot overwrite binding', async () => {
    await setupVaultState(false); // already bound to nomineeUid
    const db = testEnv.authenticatedContext(unrelatedUid, { email: nomineeEmail, email_verified: true }).firestore();
    
    await assertFails(db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).update({
      uid: unrelatedUid
    }));
  });

  it('16. Owner can read/write privateInheritanceKeys', async () => {
    const db = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    const docRef = db.collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('test1234');
    
    // Write
    await assertSucceeds(docRef.set({ testKey: "testValue" }));
    
    // Read
    await assertSucceeds(docRef.get());
  });

  it('17. Nominee cannot read/write privateInheritanceKeys', async () => {
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail }).firestore();
    const docRef = db.collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('test1234');
    
    // Write
    await assertFails(docRef.set({ testKey: "testValue" }));
    
    // Read
    await assertFails(docRef.get());
  });

  it('18. Unauthenticated user cannot read/write privateInheritanceKeys', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('key1').set({ secret: 'abc' });
    });
    const db = testEnv.unauthenticatedContext().firestore();
    const docRef = db.collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('key1');
    await assertFails(docRef.get());
    await assertFails(docRef.set({ secret: 'overwrite' }));
    await assertFails(docRef.update({ secret: 'tamper' }));
    await assertFails(docRef.delete());
  });

  it('19. Unrelated authenticated user cannot read/write privateInheritanceKeys', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('key1').set({ secret: 'abc' });
    });
    const db = testEnv.authenticatedContext(unrelatedUid, { email: 'other@example.com', email_verified: true }).firestore();
    const docRef = db.collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('key1');
    await assertFails(docRef.get());
    await assertFails(docRef.set({ secret: 'overwrite' }));
    await assertFails(docRef.update({ secret: 'tamper' }));
    await assertFails(docRef.delete());
  });

  it('20. Nominee cannot update or delete existing privateInheritanceKeys', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('key1').set({ secret: 'abc' });
    });
    const db = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    const docRef = db.collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('key1');
    await assertFails(docRef.update({ secret: 'tamper' }));
    await assertFails(docRef.delete());
  });

  it('21. Only owner can query privateInheritanceKeys collection', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('privateInheritanceKeys').doc('key1').set({ secret: 'abc' });
    });
    const ownerDb = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    const unauthDb = testEnv.unauthenticatedContext().firestore();

    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('privateInheritanceKeys').get());
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('privateInheritanceKeys').get());
    await assertFails(unauthDb.collection('users').doc(ownerId).collection('privateInheritanceKeys').get());
  });

  it('22. Disabled switch with expired timestamp denies nominee file read', async () => {
    const past = Timestamp.fromDate(new Date(Date.now() - 3600000));
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyEnabled: false,
        emergencyDeadline: past,
      });
      await db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).set({
        email: nomineeEmail,
        uid: nomineeUid,
      });
      await db.collection('users').doc(ownerId).collection('files').doc('f1').set({ isInheritable: true });
    });
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('files').doc('f1').get());
  });

  it('23. Non-inheritable file is denied to nominee even after expiry', async () => {
    const past = Timestamp.fromDate(new Date(Date.now() - 3600000));
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyEnabled: true,
        emergencyDeadline: past,
      });
      await db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).set({
        email: nomineeEmail,
        uid: nomineeUid,
      });
      await db.collection('users').doc(ownerId).collection('files').doc('f2').set({ isInheritable: false });
    });
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('files').doc('f2').get());
  });

  for (const col of ['files', 'passwords', 'notes', 'digital_will', 'activity_logs']) {
    it(`24+. Nominee cannot write to owner ${col} collection`, async () => {
      const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
      await assertFails(nomineeDb.collection('users').doc(ownerId).collection(col).doc('doc1').set({ test: true }));
    });
  }

  for (const col of ['files', 'passwords', 'notes', 'nominees', 'publicMeta']) {
    it(`29+. Unrelated authenticated user cannot read or write owner ${col}`, async () => {
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.firestore().collection('users').doc(ownerId).collection(col).doc('item1').set({ test: true });
      });
      const otherDb = testEnv.authenticatedContext('unrelated_uid', { email: 'other@example.com', email_verified: true }).firestore();
      await assertFails(otherDb.collection('users').doc(ownerId).collection(col).doc('item1').get());
      await assertFails(otherDb.collection('users').doc(ownerId).collection(col).doc('item1').set({ tamper: true }));
    });
  }

  it('34. Nominee cannot delete owner nominee record', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).set({
        email: nomineeEmail,
        uid: nomineeUid,
      });
    });
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).delete());
  });

  it('35. Owner can read and write their own passwords and notes', async () => {
    const ownerDb = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com', email_verified: true }).firestore();
    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('passwords').doc('p1').set({ title: 'Test' }));
    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('notes').doc('n1').set({ title: 'Note' }));
  });

  for (const col of ['files', 'passwords', 'notes', 'nominees', 'publicMeta', 'digital_will', 'activity_logs']) {
    it(`36+. Unauthenticated user cannot write to ${col}`, async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(unauthDb.collection('users').doc(ownerId).collection(col).doc('x1').set({ test: true }));
    });
  }

  it('43. Nominee cannot update owner root user document', async () => {
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(nomineeDb.collection('users').doc(ownerId).set({ twoFactorEnabled: false }));
  });
});
