const assert = require('assert');
const { askCryptafAssistant } = require('../.test-dist/services/assistantService');

async function run() {
  const endpoint = process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR === 'true'
    ? 'http://127.0.0.1:5001/askGemini'
    : 'https://us-central1-cryptaf-36296.cloudfunctions.net/askGemini';
  const original = process.env.EXPO_PUBLIC_ASK_GEMINI_URL;
  process.env.EXPO_PUBLIC_ASK_GEMINI_URL = endpoint;
  // 1. Rejects empty message
  await assert.rejects(() =>
    askCryptafAssistant({
      message: '   ',
      endpointUrl: endpoint,
      idToken: 'tok_1',
    })
  );

  // 2. Sends Authorization Bearer token and extracts Gemini text
  let capturedAuth = '';
  const reply = await askCryptafAssistant({
    message: 'How does Dead Man Switch work?',
    endpointUrl: endpoint,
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
      endpointUrl: endpoint,
      idToken: 'tok',
      fetchImpl: async () => ({ ok: false, status: 429 }),
    })
  );


  let attempts = 0;
  const noRequest = async () => { attempts++; throw new Error('Request should not be attempted'); };
  const token = 'synthetic_id_token';
  await assert.rejects(() => askCryptafAssistant({
    message: 'Hello', endpointUrl: 'http://example.test/askGemini', idToken: token, fetchImpl: noRequest,
  }), /endpoint/i);
  await assert.rejects(() => askCryptafAssistant({
    message: 'a'.repeat(20_000), endpointUrl: endpoint, idToken: token, fetchImpl: noRequest,
  }), /message/i);
  assert.equal(attempts, 0);

  const { mock } = require('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let signal;
    const pending = askCryptafAssistant({
      message: 'Timeout check', endpointUrl: endpoint, idToken: token,
      fetchImpl: async (_url, options) => {
        signal = options.signal;
        assert.equal(options.redirect, 'error');
        return new Promise(() => {});
      },
    });
    const timedOut = assert.rejects(pending, /timed out/i);
    mock.timers.tick(60_000);
    await timedOut;
    assert.equal(signal.aborted, true);
  } finally {
    mock.timers.reset();
  }
  if (original === undefined) delete process.env.EXPO_PUBLIC_ASK_GEMINI_URL;
  else process.env.EXPO_PUBLIC_ASK_GEMINI_URL = original;

  console.log('✅ Expo Phase 6 AI Assistant & endpoint auth tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
