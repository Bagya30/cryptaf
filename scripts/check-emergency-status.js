const admin = require('firebase-admin');
const crypto = require('crypto');

function hashIdentifier(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 12);
}

function parseTimestampStrict(raw, allowMock = false) {
  if (raw == null || typeof raw !== 'object') return null;
  if (raw instanceof admin.firestore.Timestamp) {
    const d = raw.toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d : null;
  }
  if (allowMock && typeof raw.toDate === 'function' && typeof raw.seconds === 'number' && Number.isFinite(raw.seconds)) {
    const d = raw.toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d : null;
  }
  return null;
}

function resolveEffectiveDeadline(infoData, allowMock = false) {
  if (!infoData || infoData.emergencyEnabled !== true) return null;

  // Fail closed if conflicting legacy and new deadline fields coexist
  if (infoData.emergencyResetAt != null && infoData.emergencyDeadline != null) {
    return null;
  }

  if (infoData.emergencyResetAt != null) {
    const resetDate = parseTimestampStrict(infoData.emergencyResetAt, allowMock);
    if (!resetDate) return null;

    const hours = infoData.emergencyDurationHours;
    if (!Number.isInteger(hours) || hours <= 0 || hours > 87600) {
      return null;
    }
    return new Date(resetDate.getTime() + hours * 3600 * 1000);
  }

  // Legacy fallback only when emergencyResetAt is absent
  if (infoData.emergencyDeadline != null) {
    return parseTimestampStrict(infoData.emergencyDeadline, allowMock);
  }

  return null;
}

function validateEmailJsConfig() {
  const required = [
    'EMAILJS_SERVICE_ID',
    'EMAILJS_TEMPLATE_ID_DEFAULT',
    'EMAILJS_USER_ID',
    'EMAILJS_PRIVATE_KEY',
  ];
  const missing = required.filter((k) => !process.env[k] || !process.env[k].trim());
  if (missing.length > 0) {
    throw new Error(`Missing required EmailJS configuration: ${missing.join(', ')}`);
  }
  return {
    serviceId: process.env.EMAILJS_SERVICE_ID.trim(),
    templateId: process.env.EMAILJS_TEMPLATE_ID_DEFAULT.trim(),
    userId: process.env.EMAILJS_USER_ID.trim(),
    privateKey: process.env.EMAILJS_PRIVATE_KEY.trim(),
  };
}

async function runTx(db, fn) {
  if (typeof db.runTransaction === 'function') {
    return db.runTransaction(fn);
  }
  // Fallback for minimal mock DBs without runTransaction
  const tx = {
    get: (ref) => ref.get(),
    set: (ref, data, opts) => ref.set(data, opts),
    update: (ref, data) => ref.update(data),
  };
  return fn(tx);
}

async function checkEmergencyStatus(dbMock = null, fetchMock = null) {
  console.log('Starting Emergency Status Check...');

  let db = dbMock;
  const customFetch = fetchMock || (typeof fetch !== 'undefined' ? fetch : null);

  let emailConfig;
  if (!fetchMock) {
    try {
      emailConfig = validateEmailJsConfig();
    } catch (cfgErr) {
      console.error(cfgErr.message);
      if (!dbMock) process.exit(1);
      throw cfgErr;
    }
  } else {
    emailConfig = {
      serviceId: process.env.EMAILJS_SERVICE_ID || 'test_service',
      templateId: process.env.EMAILJS_TEMPLATE_ID_DEFAULT || 'test_template',
      userId: process.env.EMAILJS_USER_ID || 'test_user',
      privateKey: process.env.EMAILJS_PRIVATE_KEY || 'test_private_key',
    };
  }

  if (!dbMock) {
    try {
      if (process.env.FIREBASE_SERVICE_ACCOUNT) {
        const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
        if (admin.apps.length === 0) {
          admin.initializeApp({
            credential: admin.credential.cert(serviceAccount),
          });
        }
      } else if (admin.apps.length === 0) {
        admin.initializeApp();
      }
      console.log('Firebase Admin initialized successfully.');
      db = admin.firestore();
    } catch (error) {
      console.error('Failed to initialize Firebase Admin:', error.message);
      process.exit(1);
    }
  }

  let hasErrors = false;

  try {
    const snapshot = await db.collection('users').get();
    if (snapshot.empty) {
      console.log('No users found.');
      return;
    }

    const now = new Date();
    console.log(`Checking ${snapshot.size} total users...`);

    for (const doc of snapshot.docs) {
      const userTag = hashIdentifier(doc.id);
      const data = doc.data();
      const userName = data.name || 'Vault Owner';

      const infoRef = doc.ref.collection('publicMeta').doc('info');
      const infoSnapshot = await infoRef.get();
      if (!infoSnapshot.exists) continue;

      const infoData = infoSnapshot.data();
      if (infoData.emergencyEnabled !== true) continue;

      const deadlineDate = resolveEffectiveDeadline(infoData, !!dbMock);
      if (!deadlineDate) {
        console.log(`User [${userTag}] - Missing or invalid emergency deadline/reset anchor. Skipping.`);
        continue;
      }

      const cycleMs = deadlineDate.getTime();
      const anchorTs = infoData.emergencyResetAt || infoData.emergencyDeadline;
      const cycleNs = anchorTs && typeof anchorTs.nanoseconds === 'number' ? anchorTs.nanoseconds : 0;
      const cycleId = `${cycleMs}_${cycleNs}`;
      if (now < deadlineDate) {
        continue;
      }

      const nomineesSnapshot = await doc.ref.collection('nominees').get();
      const processedEmails = new Set();

      for (const nomineeDoc of nomineesSnapshot.docs) {
        const nomineeData = nomineeDoc.data();
        if (nomineeData.migratedToCanonical === true) continue;

        const nomineeEmail = nomineeData.email;
        if (typeof nomineeEmail !== 'string' || !nomineeEmail.trim()) continue;

        const normalizedEmail = nomineeEmail.toLowerCase().trim();
        if (processedEmails.has(normalizedEmail)) continue;
        processedEmails.add(normalizedEmail);

        const emailHash = crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 24);
        const outboxId = `${cycleMs}_${emailHash}`;
        const outboxRef = doc.ref.collection('notificationOutbox').doc(outboxId);
        const nomineeRef = doc.ref.collection('nominees').doc(nomineeDoc.id);

        // Transactional claim before any external HTTP call
        let claimed = false;
        try {
          claimed = await runTx(db, async (tx) => {
            const latestInfoSnap = await tx.get(infoRef);
            if (!latestInfoSnap.exists) return false;
            const latestInfo = latestInfoSnap.data();
            const latestDeadline = resolveEffectiveDeadline(latestInfo, !!dbMock);
            if (!latestDeadline || latestDeadline.getTime() !== cycleMs || new Date() < latestDeadline) {
              return false;
            }

            const latestNomSnap = await tx.get(nomineeRef);
            if (!latestNomSnap.exists) return false;
            const latestNom = latestNomSnap.data();
            if (!latestNom || latestNom.migratedToCanonical === true) return false;
            if (typeof latestNom.email !== 'string' || latestNom.email.toLowerCase().trim() !== normalizedEmail) {
              return false;
            }

            const notifiedMap = latestNom.notifiedDeadlines || {};
            if (notifiedMap[cycleMs] === true || notifiedMap[cycleId] === true) return false;

            const outboxSnap = await tx.get(outboxRef);
            if (outboxSnap.exists) return false;

            await tx.set(outboxRef, {
              status: 'claimed',
              cycleMs,
              cycleId,
              claimedAt: new Date().toISOString(),
            }, { merge: false });
            return true;
          });
        } catch (claimErr) {
          console.error(`User [${userTag}] - Outbox claim error:`, claimErr.message);
          hasErrors = true;
          continue;
        }

        if (!claimed) continue;

        // Revalidate both emergency state and nominee eligibility immediately before external HTTP request
        const [preSendInfoSnap, preSendNomSnap] = await Promise.all([
          infoRef.get(),
          nomineeRef.get(),
        ]);
        const preSendDeadline = preSendInfoSnap.exists ? resolveEffectiveDeadline(preSendInfoSnap.data(), !!dbMock) : null;
        const preSendNom = preSendNomSnap.exists ? preSendNomSnap.data() : null;
        const preSendEmail = preSendNom && typeof preSendNom.email === 'string' ? preSendNom.email.trim() : '';
        if (
          !preSendDeadline ||
          preSendDeadline.getTime() !== cycleMs ||
          !preSendNom ||
          preSendNom.migratedToCanonical === true ||
          preSendEmail.toLowerCase() !== normalizedEmail
        ) {
          await outboxRef.set({ status: 'aborted_state_changed', cycleMs }, { merge: true });
          continue;
        }

        const message = `The vault owner (${userName}) has been inactive and emergency access has been granted. Eligible inherited files are now available. Visit https://cryptaf-36296.web.app/nominee-access?vaultOwner=${doc.id} to request access.`;
        const payload = {
          service_id: emailConfig.serviceId,
          template_id: emailConfig.templateId,
          user_id: emailConfig.userId,
          accessToken: emailConfig.privateKey,
          template_params: {
            email: preSendEmail,
            message,
            passcode: message,
          },
        };

        try {
          if (!customFetch) throw new Error('Fetch API not available');
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          let response;
          try {
            response = await customFetch('https://api.emailjs.com/api/v1.0/email/send', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timeoutId);
          }

          if (response.ok) {
            try {
              await outboxRef.set({ status: 'sent', sentAt: new Date().toISOString() }, { merge: true });
              await nomineeRef.update({ [`notifiedDeadlines.${cycleMs}`]: true });
            } catch (postErr) {
              // Email succeeded; leave outbox claimed to block auto-resend (manual reconciliation required)
              console.error(`User [${userTag}] - Email sent but post-send Firestore update failed (manual reconciliation required):`, postErr.message);
              hasErrors = true;
            }
          } else {
            const isDefiniteRejection = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
            await outboxRef.set({
              status: isDefiniteRejection ? 'rejected' : 'uncertain',
              httpStatus: response.status,
              updatedAt: new Date().toISOString(),
            }, { merge: true });
            console.error(`User [${userTag}] - EmailJS returned HTTP ${response.status} (${isDefiniteRejection ? 'definite rejection' : 'uncertain delivery'}).`);
            hasErrors = true;
          }
        } catch (emailErr) {
          try {
            await outboxRef.set({
              status: 'uncertain',
              errorType: emailErr.name || 'NetworkError',
              updatedAt: new Date().toISOString(),
            }, { merge: true });
          } catch (_) {
            // Best-effort uncertain marker
          }
          console.error(`User [${userTag}] - Uncertain email delivery exception:`, emailErr.message);
          hasErrors = true;
        }
      }

      // Conditional emergencyStatus update inside transaction confirming cycleMs is still current
      await runTx(db, async (tx) => {
        const latestSnap = await tx.get(infoRef);
        if (!latestSnap.exists) return;
        const latestInfo = latestSnap.data();
        const latestDeadline = resolveEffectiveDeadline(latestInfo, !!dbMock);
        if (
          latestInfo.emergencyEnabled === true &&
          latestDeadline &&
          latestDeadline.getTime() === cycleMs &&
          new Date() >= latestDeadline &&
          latestInfo.emergencyStatus !== 'expired'
        ) {
          await tx.set(infoRef, { emergencyStatus: 'expired' }, { merge: true });
        }
      });
    }

    console.log('Emergency Status Check complete.');
    if (hasErrors) {
      throw new Error('One or more notifications failed or had uncertain delivery.');
    }
  } catch (error) {
    console.error('Error during Emergency Status Check:', error.message);
    if (!dbMock) {
      process.exit(1);
    }
    throw error;
  }
}

if (require.main === module) {
  checkEmergencyStatus();
}

module.exports = { checkEmergencyStatus, resolveEffectiveDeadline, parseTimestampStrict };
