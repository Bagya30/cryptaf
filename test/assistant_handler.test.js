const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createAssistantHandler } = require('../functions/assistant');

test('assistant checks its origin, identity, input, factor and quota before Gemini', async () => {
  let verified;
  let admission = 'allowed';
  let outbound = 0;
  const environment = {
    GEMINI_MODEL: 'gemini-staging-fixture',
    GEMINI_API_KEY: 'fixture-only',
    CRYPTAF_WEB_ORIGINS: 'https://staging.example.test',
  };
  const handler = createAssistantHandler({
    environment,
    verifyUser: async (token) => {
      if (token === 'revoked') throw Error('revoked');
      return { uid: 'fixture', email_verified: verified };
    },
    reserveRequest: async () => admission,
    generate: async () => { outbound++; throw Error('internal provider diagnostic'); },
  });

  async function request({ token, origin, message = 'Test', method = 'POST' } = {}) {
    const response = {
      status(value) { this.code = value; return this; },
      send(body) { this.body = body; return this; },
      set() {},
    };
    await handler({
      method, headers: { authorization: token && 'Bearer ' + token, origin }, body: { message },
    }, response);
    return response;
  }

  assert.equal((await request({ token: 'ok', origin: 'https://unexpected.example.test' })).code, 403);
  assert.equal((await request({ method: 'OPTIONS', origin: environment.CRYPTAF_WEB_ORIGINS })).code, 204);
  assert.equal((await request()).code, 401);
  assert.equal((await request({ token: 'revoked' })).code, 401);
  assert.equal((await request({ token: 'ok' })).code, 403);
  verified = true;
  assert.equal((await request({ token: 'ok', message: ['invalid'] })).code, 400);
  assert.equal((await request({ token: 'ok', message: 'x'.repeat(4001) })).code, 400);
  admission = 'denied';
  assert.equal((await request({ token: 'ok' })).code, 403);
  assert.equal(outbound, 0);
  admission = 'factor';
  assert.equal((await request({ token: 'ok' })).code, 403);
  admission = 'limit';
  assert.equal((await request({ token: 'ok' })).code, 429);
  assert.equal(outbound, 0);
  admission = 'allowed';
  const error = await request({ token: 'ok' });
  assert.equal(error.code, 502);
  assert.deepEqual(error.body, { error: 'Assistant provider request failed' });
  assert.equal(outbound, 1);
  delete environment.GEMINI_API_KEY;
  assert.equal((await request({ token: 'ok' })).code, 503);
  assert.equal(outbound, 1);
});
