const assert = require('assert');
const { askCryptafAssistant } = require('../.test-dist/services/assistantService');

async function run() {
  // 1. Rejects empty message
  await assert.rejects(() =>
    askCryptafAssistant({
      message: '   ',
      endpointUrl: 'https://example.test/askGemini',
      idToken: 'tok_1',
    })
  );

  // 2. Sends Authorization Bearer token and extracts Gemini text
  let capturedAuth = '';
  const reply = await askCryptafAssistant({
    message: 'How does Dead Man Switch work?',
    endpointUrl: 'https://example.test/askGemini',
    idToken: 'fake_firebase_id_token',
    fetchImpl: async (_url, opts) => {
      capturedAuth = opts.headers.Authorization;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'It uses a server-anchored timer.' }] } }],
        }),
      };
    },
  });
  assert.strictEqual(capturedAuth, 'Bearer fake_firebase_id_token');
  assert.strictEqual(reply, 'It uses a server-anchored timer.');

  // 3. Rejects HTTP error response cleanly
  await assert.rejects(() =>
    askCryptafAssistant({
      message: 'Hello',
      endpointUrl: 'https://example.test/askGemini',
      idToken: 'tok',
      fetchImpl: async () => ({ ok: false, status: 429 }),
    })
  );

  console.log('✅ Expo Phase 6 AI Assistant & endpoint auth tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
