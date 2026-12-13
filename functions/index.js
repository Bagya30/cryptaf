const functions = require('firebase-functions/v1');
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { firebaseAssistant } = require('./assistantProvider');

initializeApp();

exports.askGemini = functions.runWith({ secrets: ['GEMINI_API_KEY'] }).https.onRequest(
  firebaseAssistant({
    verifyUser: (token) => getAuth().verifyIdToken(token, true),
  })
);

// NOTE: checkDeadMansSwitch has been retired in favor of scripts/check-emergency-status.js
// (GitHub Actions). Removing this export from source does not automatically delete or
// disable an already-deployed Cloud Function; delete it in Firebase/GCP Console if deployed.

const { createVaultHttpHandler } = require('./vaultHttpHandler');

exports.vaultAssets = functions.runWith({
  secrets: ['CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
}).https.onRequest(createVaultHttpHandler());
