const axios = require('axios');
const { getAuth: defaultGetAuth } = require('firebase-admin/auth');
const { getFirestore: defaultGetFirestore } = require('firebase-admin/firestore');
const { createCloudinaryAuthorization } = require('./cloudinaryAuthorization');
const { createVaultBroker, VaultError } = require('./vaultBroker');

function createVaultHttpHandler({ reviewGuard, getAuth = defaultGetAuth, getFirestore = defaultGetFirestore,
  rulesCredential, env = process.env, requireExplicitWriteEnable = false, syntheticScope, verifySyntheticRules } = {}) {
  return async (req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      const allowed = (env.CRYPTAF_WEB_ORIGINS || '').split(',').map(value => value.trim());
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
      if (bearer) user = await getAuth().verifyIdToken(bearer[1], !reviewGuard);
    } catch {
      return res.status(401).send({ error: 'Sign-in required' });
    }
    if (!user?.email_verified) return res.status(403).send({ error: 'Verified sign-in required' });
    try {
      if (syntheticScope) {
        syntheticScope.assertRequest(user.uid, user, req.body);
        if (!verifySyntheticRules) throw new VaultError(503, 'Deployed Firestore rules could not be verified');
        await verifySyntheticRules();
      }
      if (reviewGuard) {
        await reviewGuard(user, req.body);
        try {
          user = await getAuth().verifyIdToken(bearer[1], true);
        } catch {
          return res.status(401).send({ error: 'Sign-in required' });
        }
        if (user.email_verified !== true) {
          return res.status(403).send({ error: 'Verified sign-in required' });
        }
      }
      const db = getFirestore();
      if (syntheticScope) await syntheticScope.assertEnrollment(db);
      const policy = await db.doc('users/' + user.uid + '/privateInheritanceKeys/cutoverPolicy').get();
      if (policy.get('enforceProviderMfa') === true && user.firebase?.sign_in_second_factor !== 'totp') {
        return res.status(403).send({ error: 'Authenticator verification required' });
      }
      const cloudName = env.CLOUDINARY_CLOUD_NAME;
      const apiKey = env.CLOUDINARY_API_KEY;
      const apiSecret = env.CLOUDINARY_API_SECRET;
      if (!cloudName || !apiKey || !apiSecret) {
        return res.status(503).send({ error: 'Authorized vault storage is unavailable' });
      }
      const signing = createCloudinaryAuthorization({ cloudName, apiKey, apiSecret, syntheticScope });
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
      const allowUnifiedVault = env.CRYPTAF_UNIFIED_VAULT_APPROVED === 'yes';
      if (!reviewGuard && !allowUnifiedVault &&
          (req.body?.action === 'password-upload-capability' || req.body?.ownerKeyMode === 'password-v1')) {
        return res.status(503).send({ error: 'Unified vault access is not enabled' });
      }
      if (allowUnifiedVault && !reviewGuard &&
          (env.CRYPTAF_UNIFIED_WRITES_PAUSED === 'yes' ||
            (requireExplicitWriteEnable && env.CRYPTAF_UNIFIED_WRITES_PAUSED !== 'no')) &&
          ['begin', 'password-upload-capability'].includes(req.body?.action)) {
        return res.status(503).send({ error: 'New vault uploads are temporarily paused' });
      }
      if (allowUnifiedVault && !reviewGuard && !syntheticScope) {
        const expected = env.CRYPTAF_UNIFIED_RULES_SHA256;
        if (env.GCLOUD_PROJECT !== 'cryptaf-36296' ||
            !/^[a-f0-9]{64}$/.test(expected || '')) {
          return res.status(503).send({ error: 'Unified vault rules could not be verified' });
        }
        const { applicationDefault } = require('firebase-admin/app');
        const { rulesVerifier } = require('./reviewBroker');
        await rulesVerifier(rulesCredential ?? applicationDefault(), expected)();
      }
      const execute = createVaultBroker({ db, signing, provider, allowUnifiedVault, syntheticScope });
      return res.status(200).send(await execute(user.uid, req.body, user));
    } catch (error) {
      if (error instanceof VaultError) return res.status(error.status).send({ error: error.message });
      return res.status(502).send({ error: 'Vault provider operation could not be confirmed' });
    }
  };
}

module.exports = { createVaultHttpHandler };
