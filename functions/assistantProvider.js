const axios = require('axios');
const { getFirestore } = require('firebase-admin/firestore');
const { createAssistantHandler } = require('./assistant');

function firebaseAssistant({ verifyUser, authorize }) {
  return createAssistantHandler({
    environment: process.env,
    verifyUser,
    async reserveRequest(user, limit) {
      const db = getFirestore();
      const policy = db.doc('users/' + user.uid + '/privateInheritanceKeys/cutoverPolicy');
      const quota = db.collection('internalAssistantQuotas').doc(user.uid);
      return db.runTransaction(async (transaction) => {
        const policySnapshot = await transaction.get(policy);
        if (policySnapshot.get('enforceProviderMfa') === true &&
            user.firebase?.sign_in_second_factor !== 'totp') return 'factor';
        if (authorize && !(await authorize(transaction, db, user.uid))) return 'denied';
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
  });
}

module.exports = { firebaseAssistant };
