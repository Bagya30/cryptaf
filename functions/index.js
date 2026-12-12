const functions = require("firebase-functions/v1");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const cors = require("cors")({ origin: true });
const axios = require("axios");

initializeApp();

const rateLimits = {};

exports.askGemini = functions.https.onRequest((req, res) => {
  cors(req, res, async () => {
    if (req.method !== 'POST') {
      return res.status(405).send('Method Not Allowed');
    }

    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).send({ error: 'Unauthorized: Missing or invalid token' });
      }

      const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
      const nowMs = Date.now();
      if (!rateLimits[ip]) {
        rateLimits[ip] = { count: 1, firstRequest: nowMs };
      } else {
        if (nowMs - rateLimits[ip].firstRequest > 60000) {
          rateLimits[ip] = { count: 1, firstRequest: nowMs };
        } else {
          rateLimits[ip].count++;
          if (rateLimits[ip].count > 10) {
            return res.status(429).send({ error: 'Too Many Requests' });
          }
        }
      }

      const idToken = authHeader.split('Bearer ')[1];
      try {
        await getAuth().verifyIdToken(idToken);
      } catch (error) {
        return res.status(401).send({ error: 'Unauthorized: Invalid token' });
      }

      const userMessage = req.body.message;
      if (!userMessage) {
        return res.status(400).send({ error: "Message is required" });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).send({ error: "Gemini API key is not configured" });
      }
      
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
      
      const payload = {
        contents: [
          {
            parts: [{ text: userMessage }]
          }
        ]
      };

      const geminiResponse = await axios.post(url, payload, {
        headers: { 'Content-Type': 'application/json' }
      });

      res.status(200).send(geminiResponse.data);
    } catch (error) {
      console.error("Gemini Error:", error.response ? JSON.stringify(error.response.data) : error.message);
      res.status(500).send({ 
        error: "Failed to connect to Gemini API", 
        details: error.response ? error.response.data : error.message 
      });
    }
  });
});

// NOTE: checkDeadMansSwitch has been retired in favor of scripts/check-emergency-status.js
// (GitHub Actions). Removing this export from source does not automatically delete or
// disable an already-deployed Cloud Function; delete it in Firebase/GCP Console if deployed.

