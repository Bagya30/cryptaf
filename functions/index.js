const functions = require('firebase-functions/v1');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const axios = require('axios');
const { createAssistantHandler } = require('./assistant');

initializeApp();

exports.askGemini = functions.runWith({ secrets: ['GEMINI_API_KEY'] }).https.onRequest(
  createAssistantHandler({
    environment: process.env,
    verifyUser: (token) => getAuth().verifyIdToken(token, true),
    async reserveRequest(user, limit) {
      const db = getFirestore();
      const policy = db.doc('users/' + user.uid + '/privateInheritanceKeys/cutoverPolicy');
      const quota = db.collection('internalAssistantQuotas').doc(user.uid);
      return db.runTransaction(async (transaction) => {
        const policySnapshot = await transaction.get(policy);
        if (policySnapshot.get('enforceProviderMfa') === true &&
            user.firebase?.sign_in_second_factor !== 'totp') return 'factor';
        const current = await transaction.get(quota);
        const minute = Math.floor(Date.now() / 60000);
        const count = current.get('minute') === minute ? current.get('count') : 0;
        if (!Number.isInteger(count) || count < 0 || count >= limit) return 'limit';
        transaction.set(quota, { minute, count: count + 1 });
        return 'allowed';
      });
    },
    async generate({ model, apiKey, message }) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const response = await axios.post(url, {
        contents: [{ parts: [{ text: message }] }],
      }, {
        headers: { 'x-goog-api-key': apiKey },
        timeout: 12000,
        maxRedirects: 0,
        maxContentLength: 512 * 1024,
      });
      return response.data;
    },
  })
);

// NOTE: checkDeadMansSwitch has been retired in favor of scripts/check-emergency-status.js
// (GitHub Actions). Removing this export from source does not automatically delete or
// disable an already-deployed Cloud Function; delete it in Firebase/GCP Console if deployed.

const { createCloudinaryAuthorization } = require('./cloudinaryAuthorization');
const { createVaultBroker, VaultError } = require('./vaultBroker');

exports.vaultAssets = functions.runWith({
  secrets: ['CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
}).https.onRequest(async (req, res) => {
  const origin = req.headers.origin;
  if (origin) {
    const allowed = (process.env.CRYPTAF_WEB_ORIGINS || '').split(',').map(value => value.trim());
    if (!allowed.includes(origin)) return res.status(403).send({ error: 'Origin is not allowed' });
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  }
  if (req.method === 'OPTIONS') return res.status(204).send();
  if (req.method !== 'POST') return res.status(405).send({ error: 'Method not allowed' });
  res.set('Cache-Control', 'no-store');
  const bearer = /^Bearer ([^\s]+)$/.exec(req.headers.authorization || '');
  let user;
  try {
    if (bearer) user = await getAuth().verifyIdToken(bearer[1], true);
  } catch {
    return res.status(401).send({ error: 'Sign-in required' });
  }
  if (!user?.email_verified) return res.status(403).send({ error: 'Verified sign-in required' });
  try {
    const db = getFirestore();
    const policy = await db.doc('users/' + user.uid + '/privateInheritanceKeys/cutoverPolicy').get();
    if (policy.get('enforceProviderMfa') === true && user.firebase?.sign_in_second_factor !== 'totp') {
      return res.status(403).send({ error: 'Authenticator verification required' });
    }
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (!cloudName || !apiKey || !apiSecret) {
      return res.status(503).send({ error: 'Authorized vault storage is unavailable' });
    }
    const signing = createCloudinaryAuthorization({ cloudName, apiKey, apiSecret });
    const http = { timeout: 12000, maxRedirects: 0, maxContentLength: 128 * 1024 };
    const provider = {
      async lookup(publicId) {
        const url = 'https://api.cloudinary.com/v1_1/' + cloudName +
          '/resources/raw/authenticated/' + encodeURIComponent(publicId);
        try {
          return (await axios.get(url, { ...http, auth: { username: apiKey, password: apiSecret } })).data;
        } catch (error) {
          if (error.response?.status === 404) return null;
          throw error;
        }
      },
      async destroy({ url, fields }) {
        const result = (await axios.post(url, new URLSearchParams(fields).toString(), {
          ...http, headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        })).data?.result;
        if (result !== 'ok' && result !== 'not found') throw new Error('Deletion unconfirmed');
      },
    };
    if (req.body?.action === 'delete' &&
        (!Number.isSafeInteger(user.auth_time) || user.auth_time > Math.floor(Date.now() / 1000) ||
          Math.floor(Date.now() / 1000) - user.auth_time > 300)) {
      return res.status(403).send({ error: 'Recent sign-in required to delete an asset' });
    }
    const execute = createVaultBroker({ db, signing, provider });
    return res.status(200).send(await execute(user.uid, req.body, user));
  } catch (error) {
    if (error instanceof VaultError) return res.status(error.status).send({ error: error.message });
    return res.status(502).send({ error: 'Vault provider operation could not be confirmed' });
  }
});
