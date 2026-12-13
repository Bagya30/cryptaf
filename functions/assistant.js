const MAX_INPUT = 4000;
const MAX_REQUESTS_PER_MINUTE = 10;

function createAssistantHandler({ verifyUser, reserveRequest, generate, environment }) {
  return async (req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      const allowed = (environment.CRYPTAF_WEB_ORIGINS || '').split(',').map((value) => value.trim());
      if (!allowed.includes(origin)) {
        return res.status(403).send({ error: 'Origin is not allowed' });
      }
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }

    if (req.method === 'OPTIONS') return res.status(204).send();
    if (req.method !== 'POST') return res.status(405).send({ error: 'Method not allowed' });

    const bearer = /^Bearer ([^\s]+)$/.exec(req.headers.authorization || '');
    if (!bearer) return res.status(401).send({ error: 'Sign-in required' });

    let user;
    try {
      user = await verifyUser(bearer[1]);
    } catch {
      return res.status(401).send({ error: 'Sign-in required' });
    }
    if (user.email_verified !== true) {
      return res.status(403).send({ error: 'Verified email required' });
    }
    const message = req.body?.message;
    if (typeof message !== 'string' || message.length > MAX_INPUT || !message.trim()) {
      return res.status(400).send({ error: 'Enter between 1 and 4000 characters' });
    }

    const model = environment.GEMINI_MODEL;
    const apiKey = environment.GEMINI_API_KEY;
    if (!apiKey || !/^gemini-[a-z0-9][a-z0-9.-]{1,63}$/.test(model || '')) {
      return res.status(503).send({ error: 'Assistant provider unavailable' });
    }

    try {
      const admission = await reserveRequest(user, MAX_REQUESTS_PER_MINUTE);
      if (admission === 'denied') {
        return res.status(403).send({ error: 'Account is outside this review' });
      }
      if (admission === 'factor') {
        return res.status(403).send({ error: 'Authenticator verification required' });
      }
      if (admission === 'limit') {
        return res.status(429).send({ error: 'Too many requests' });
      }
      if (admission !== 'allowed') {
        throw new Error('Assistant admission could not be verified.');
      }
      const response = await generate({ model, apiKey, message: message.trim() });
      return res.status(200).send(response);
    } catch {
      return res.status(502).send({ error: 'Assistant provider request failed' });
    }
  };
}

module.exports = { createAssistantHandler };
