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

const { createVaultHttpHandler } = require('./vaultHttpHandler');

exports.vaultAssets = functions.runWith({
  secrets: ['CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
}).https.onRequest(createVaultHttpHandler());
