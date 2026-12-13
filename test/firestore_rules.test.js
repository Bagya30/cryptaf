const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { increment, setLogLevel, serverTimestamp, Timestamp } = require('firebase/firestore');
const fs = require('fs');
const path = require('path');

let testEnv;

beforeAll(async () => {
  setLogLevel('error');
  testEnv = await initializeTestEnvironment({
    projectId: process.env.CRYPTAF_TEST_PROJECT || 'demo-cryptaf',
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, '../firestore.rules'), 'utf8'),
      host: '127.0.0.1',
      port: Number(process.env.FIRESTORE_EMULATOR_HOST?.split(':').at(-1) || 8080),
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

  async function setupVaultState(isExpired = false, missingAnchor = false, isEnabled = true, legacyOnly = false) {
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
        emergencyStatus: isEnabled ? 'active' : 'disabled',
        emergencyDurationHours: 168,
      };
      
      if (!missingAnchor) {
        if (legacyOnly) {
          publicMeta.emergencyDeadline = Timestamp.fromDate(deadline);
        } else {
          publicMeta.emergencyResetAt = Timestamp.fromDate(resetAt);
        }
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

  it('P0 denies old lifecycle resets, unauthenticated check-ins and forged duration anchors', async () => {
    const owner = testEnv.authenticatedContext(ownerId).firestore();
    const guest = testEnv.unauthenticatedContext().firestore();
    const ref = owner.doc('users/' + ownerId + '/publicMeta/info');
    const armed = {
      emergencySchemaVersion: 2, emergencyAction: 'arm', emergencyActionAt: serverTimestamp(),
      emergencyEnabled: true, emergencyStatus: 'active', emergencyDurationHours: 168,
      emergencyResetAt: serverTimestamp(),
    };
    await assertSucceeds(ref.set(armed));
    await assertFails(ref.update({ emergencyResetAt: serverTimestamp() }));
    const checkIn = { ...armed, emergencyAction: 'checkIn' };
    await assertFails(guest.doc(ref.path).set(checkIn));
    await assertFails(ref.update({ ...checkIn, emergencyAction: 'duration' }));
    await assertSucceeds(ref.update({ emergencySchemaVersion: 2, emergencyAction: 'duration',
      emergencyDurationHours: 72, emergencyActionAt: serverTimestamp() }));
    await assertSucceeds(ref.set(checkIn));
  });

  it('P0 requires verified Firebase identity to bind a nominee and seals obsolete OTP collections', async () => {
    const owner = testEnv.authenticatedContext(ownerId).firestore();
    const nominee = testEnv.authenticatedContext(nomineeUid,
      { email: nomineeEmail, email_verified: true }).firestore();
    const unverified = testEnv.authenticatedContext(nomineeUid,
      { email: nomineeEmail, email_verified: false }).firestore();
    const path = 'users/' + ownerId + '/nominees/' + nomineeEmail;
    await assertFails(owner.doc(path).set({ email: nomineeEmail, uid: nomineeUid }));
    await assertSucceeds(owner.doc(path).set({ email: nomineeEmail, uid: null }));
    await assertFails(owner.doc(path).update({ emailVerified: true }));
    await assertFails(owner.doc(path).update({ uid: nomineeUid }));
    await assertFails(unverified.doc(path).update({ uid: nomineeUid }));
    await assertFails(owner.doc('users/' + ownerId + '/pendingOTPs/fixture').set({ otp: 'test' }));
    await assertSucceeds(nominee.doc(path).update({ uid: nomineeUid }));
    await assertSucceeds(owner.doc(path).update({ uid: null }));
  });

  it('P0 trusted provider MFA policy denies protected reads with a first-factor token', async () => {
    const note = 'users/' + ownerId + '/notes/mfa-fixture';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().doc('users/' + ownerId + '/privateInheritanceKeys/cutoverPolicy')
        .set({ schemaVersion: 1, enforceProviderMfa: true });
      await context.firestore().doc(note).set({ title: 'fixture' });
    });
    const first = testEnv.authenticatedContext(ownerId, { email_verified: true }).firestore();
    const second = testEnv.authenticatedContext(ownerId, {
      email_verified: true, firebase: { sign_in_provider: 'password', sign_in_second_factor: 'totp' },
    }).firestore();
    await assertFails(first.doc(note).get());
    await assertSucceeds(second.doc(note).get());
  });

  it('1. Valid server-anchored atomic write -> ALLOW owner write', async () => {
    const db = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    
    await assertSucceeds(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
      emergencySchemaVersion: 2, emergencyAction: 'arm', emergencyActionAt: serverTimestamp(),
      emergencyEnabled: true,
      emergencyStatus: 'active',
      emergencyResetAt: serverTimestamp(),
      emergencyDurationHours: 168
    }));
  });

  it('2. Client-supplied emergencyDeadline -> DENY', async () => {
    const db = testEnv.authenticatedContext(ownerId).firestore();
    const forgedDeadline = new Date();
    forgedDeadline.setHours(forgedDeadline.getHours() + 1);
    
    await assertFails(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
      emergencyEnabled: true,
      emergencyStatus: 'active',
      emergencyResetAt: serverTimestamp(),
      emergencyDurationHours: 168,
      emergencyDeadline: Timestamp.fromDate(forgedDeadline)
    }));
  });

  it('3. Invalid duration or non-integer duration -> DENY', async () => {
    const db = testEnv.authenticatedContext(ownerId).firestore();
    for (const badDuration of [0, -5, 87601, '168', 12.5]) {
      await assertFails(db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyEnabled: true,
        emergencyStatus: 'active',
        emergencyResetAt: serverTimestamp(),
        emergencyDurationHours: badDuration
      }));
    }
  });

  it('4. Missing anchor and deadline -> nominee DENY', async () => {
    await setupVaultState(true, true); // missing both resetAt and deadline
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

  it('22. Legacy emergencyDeadline fallback works when emergencyResetAt is null, fails closed when malformed', async () => {
    await setupVaultState(true, false, true, true); // legacy expired
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertSucceeds(nomineeDb.collection('users').doc(ownerId).collection('files').doc('file1').get());

    // Malformed emergencyResetAt (string) + invalid duration fails closed even if legacy deadline exists
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.firestore().collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyEnabled: true,
        emergencyResetAt: 'not-a-timestamp',
        emergencyDurationHours: 168,
        emergencyDeadline: Timestamp.fromDate(new Date(Date.now() - 3600000)),
      });
    });
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });

  it('23. Re-arming expired switch via serverTimestamp blocks subsequent nominee access', async () => {
    await setupVaultState(true, false, true); // expired
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertSucceeds(nomineeDb.collection('users').doc(ownerId).collection('files').doc('file1').get());

    const ownerDb = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
      emergencySchemaVersion: 2, emergencyAction: 'checkIn', emergencyActionAt: serverTimestamp(),
      emergencyEnabled: true,
      emergencyStatus: 'active',
      emergencyResetAt: serverTimestamp(),
      emergencyDurationHours: 168,
    }));

    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });

  it('24. Removed nominee and unauthorized writers cannot read files or write publicMeta', async () => {
    await setupVaultState(true, false, true);
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    const unrelatedDb = testEnv.authenticatedContext(unrelatedUid, { email: 'other@example.com', email_verified: true }).firestore();
    const unauthDb = testEnv.unauthenticatedContext().firestore();

    await assertFails(unrelatedDb.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
      emergencyEnabled: false,
      emergencyStatus: 'disabled',
    }));
    await assertFails(unauthDb.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
      emergencyEnabled: false,
      emergencyStatus: 'disabled',
    }));

    // Owner removes nominee
    const ownerDb = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).delete());
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });

  it('25. Exact deadline boundary and disabled state behavior', async () => {
    // Active right before deadline (reset 1h ago, duration 1h? No: reset 59m ago, duration 1h -> NOT expired)
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyEnabled: true,
        emergencyStatus: 'active',
        emergencyDurationHours: 1,
        emergencyResetAt: Timestamp.fromDate(new Date(Date.now() - 59 * 60 * 1000)),
      });
      await db.collection('users').doc(ownerId).collection('files').doc('file1').set({ isInheritable: true });
      await db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).set({ email: nomineeEmail, uid: nomineeUid });
    });

    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('files').doc('file1').get());

    // Disable switch atomically -> DENY
    const ownerDb = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
      emergencySchemaVersion: 2, emergencyAction: 'disarm', emergencyActionAt: serverTimestamp(),
      emergencyEnabled: false,
      emergencyStatus: 'disabled',
      emergencyDurationHours: 1,
    }));
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('files').doc('file1').get());
  });

  it('26. Notification outbox is server-only and denies all client reads/writes', async () => {
    const ownerId = 'owner_outbox';
    const nomineeUid = 'nominee_outbox';

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc(ownerId).collection('notificationOutbox').doc('cycle_123').set({
        status: 'sent',
        cycleMs: 123,
      });
    });

    const ownerDb = testEnv.authenticatedContext(ownerId, { email: 'owner@example.com' }).firestore();
    const nomineeDb = testEnv.authenticatedContext(nomineeUid, { email: 'nominee@example.com', email_verified: true }).firestore();
    const unauthDb = testEnv.unauthenticatedContext().firestore();

    await assertFails(ownerDb.collection('users').doc(ownerId).collection('notificationOutbox').doc('cycle_123').get());
    await assertFails(ownerDb.collection('users').doc(ownerId).collection('notificationOutbox').doc('cycle_new').set({ status: 'claimed' }));
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('notificationOutbox').doc('cycle_123').get());
    await assertFails(nomineeDb.collection('users').doc(ownerId).collection('notificationOutbox').doc('cycle_new').set({ status: 'claimed' }));
    await assertFails(unauthDb.collection('users').doc(ownerId).collection('notificationOutbox').doc('cycle_123').get());
  });

  it('27. Unverified nominee cannot read nominee metadata; migrated nominee cannot read files; conflicting deadlines fail closed; inheritable write requires encryption metadata', async () => {
    const ownerId = 'owner_5c';
    const nomineeUid = 'nominee_5c';
    const nomineeEmail = 'nom5c@example.com';

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.collection('users').doc(ownerId).collection('publicMeta').doc('info').set({
        emergencyEnabled: true,
        emergencyResetAt: Timestamp.fromDate(new Date(Date.now() - 2 * 3600 * 1000)),
        emergencyDurationHours: 1,
        emergencyDeadline: Timestamp.fromDate(new Date(Date.now() - 3600 * 1000)),
      });
      await db.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).set({
        email: nomineeEmail,
        uid: nomineeUid,
        migratedToCanonical: true,
      });
      await db.collection('users').doc(ownerId).collection('files').doc('file_5c').set({
        isInheritable: true,
      });
    });

    const unverifiedNomDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: false }).firestore();
    await assertFails(unverifiedNomDb.collection('users').doc(ownerId).collection('nominees').doc(nomineeEmail).get());

    const verifiedNomDb = testEnv.authenticatedContext(nomineeUid, { email: nomineeEmail, email_verified: true }).firestore();
    await assertFails(verifiedNomDb.collection('users').doc(ownerId).collection('files').doc('file_5c').get());

    const ownerDb = testEnv.authenticatedContext(ownerId, { email: 'owner5c@example.com' }).firestore();
    await assertFails(ownerDb.collection('users').doc(ownerId).collection('files').doc('bad_inherit').set({
      isInheritable: true,
      isEncrypted: false,
    }));
    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('files').doc('good_inherit').set({
      isInheritable: true,
      isEncrypted: true,
      ownerWrappedDEK: 'b3duZXI=',
      nomineeWrappedDEK: 'bm9taW5lZQ==',
      ownerWrapIv: 'b3duZXJpdiA=',
      nomineeWrapIv: 'bm9taW5lZWl2',
      nomineeSalt: 'c2FsdA==',
      iv: 'bm9uY2U=',
      downloadUrl: 'https://res.cloudinary.com/example/raw/upload/document.enc',
    }));
  });


  it('allows owned share-link creation and rejects missing or changed ownership', async () => {
    const fixture = (userId) => ({
      userId,
      fileUrl: 'https://res.cloudinary.com/example/raw/upload/document.enc',
      fileName: 'document.enc',
      expiryTime: Timestamp.fromMillis(Date.now() + 60_000),
      createdAt: serverTimestamp(),
      downloadCount: 0,
    });
    const owner = testEnv.authenticatedContext(ownerId).firestore();
    const stranger = testEnv.authenticatedContext(unrelatedUid).firestore();
    const link = owner.collection('share_links').doc('valid-link');
    await assertSucceeds(link.set(fixture(ownerId)));
    await assertSucceeds(link.get());
    await assertSucceeds(link.update({ downloadCount: increment(1) }));
    const strangerLink = stranger.collection('share_links').doc('valid-link');
    await assertFails(strangerLink.get());
    await assertFails(strangerLink.update({ downloadCount: increment(1) }));
    await assertFails(link.update({ userId: unrelatedUid }));
    await assertFails(stranger.collection('share_links').doc('forged-link').set(fixture(ownerId)));
    const { userId, ...withoutOwner } = fixture(ownerId);
    await assertFails(owner.collection('share_links').doc('ownerless-link').set(withoutOwner));
  });

  it('accepts Flutter encryption envelopes and permits safe changes to legacy records', async () => {
    await setupVaultState(true);
    const owner = testEnv.authenticatedContext(ownerId).firestore();
    const files = owner.collection('users').doc(ownerId).collection('files');
    const wrap = { ciphertext: 'ZmFrZQ==', iv: 'bm9uY2U=', v: 1 };
    await assertSucceeds(files.doc('flutter-envelope').set({
      isInheritable: true, encrypted: true, iv: 'bm9uY2U=',
      ownerWrappedDEK: wrap, nomineeWrappedDEK: wrap,
      downloadUrl: 'https://res.cloudinary.com/example/raw/upload/document.enc',
    }));
    await assertFails(files.doc('flutter-envelope').update({ iv: 100 }));
    await assertFails(files.doc('flutter-envelope').update({ isEncrypted: false }));
    await assertSucceeds(files.doc('file1').update({ name: 'Renamed.pdf' }));
    await assertFails(files.doc('file1').update({ iv: 'new' }));
    await assertFails(files.doc('file1').update({ nomineeSalt: 'c2FsdA==' }));
    await assertFails(files.doc('file1').update({ downloadUrl: 'https://example.test/replacement' }));
    await assertFails(files.doc('file1').update({ isInheritable: false, iv: 'new', fileUrl: 'https://example.test/changed' }));
  });

  it('28. Medical profile is owner-only; publicMedical requires exact token and publicEmergencyEnabled == true', async () => {
    const ownerId = 'owner_med';
    const ownerDb = testEnv.authenticatedContext(ownerId, { email: 'med@example.com' }).firestore();
    const unauthDb = testEnv.unauthenticatedContext().firestore();

    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('medicalProfile').doc('profile').set({
      bloodGroup: 'O+',
    }));
    await assertFails(unauthDb.collection('users').doc(ownerId).collection('medicalProfile').doc('profile').get());

    // Public token doc: list denied for unauth, get allowed only when enabled
    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('publicMedical').doc('tok_abc').set({
      bloodGroup: 'O+',
      publicEmergencyEnabled: false,
    }));
    await assertFails(unauthDb.collection('users').doc(ownerId).collection('publicMedical').doc('tok_abc').get());
    await assertFails(unauthDb.collection('users').doc(ownerId).collection('publicMedical').get());

    await assertSucceeds(ownerDb.collection('users').doc(ownerId).collection('publicMedical').doc('tok_abc').set({
      bloodGroup: 'O+',
      publicEmergencyEnabled: true,
    }));
    await assertSucceeds(unauthDb.collection('users').doc(ownerId).collection('publicMedical').doc('tok_abc').get());
  });
});

test('clients cannot access server-only asset and share state', async () => {
  const owner = testEnv.authenticatedContext('vault-owner').firestore();
  for (const path of [
    'internalVaultOwners/vault-owner',
    'internalVaultOwners/vault-owner/assets/example',
    'internalExternalShares/example',
  ]) {
    const record = owner.doc(path);
    await assertFails(record.get());
    await assertFails(record.set({ state: 'active' }));
  }
});

test('broker-owned metadata cannot be forged or moved directly by the owner', async () => {
  const path = 'users/broker-owner/files/broker-file';
  await testEnv.withSecurityRulesDisabled(context => context.firestore().doc(path)
    .set({ brokerAssetId: 'trusted', schemaVersion: 2, deleted: false }));
  const db = testEnv.authenticatedContext('broker-owner').firestore();
  await assertSucceeds(db.doc(path).get());
  await assertFails(db.doc(path).update({ deleted: true }));
  await assertFails(db.doc(path).delete());
  await assertFails(db.doc('users/broker-owner/trash/broker-file')
    .set({ brokerAssetId: 'trusted', deleted: true }));
});
