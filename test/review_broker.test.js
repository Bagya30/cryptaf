const assert = require('node:assert/strict');
const { test } = require('node:test');
const { reviewConfig, createReviewGuard, hashRules } = require('../functions/reviewBroker');

const env = {
  CLOUDINARY_CLOUD_NAME: 'dbkwa74hv',
  CRYPTAF_REVIEW_RUN_ID: 'review_academic2026_',
  CRYPTAF_WEB_ORIGINS: 'https://review.example.test',
};

test('rejects unscoped review settings', () => {
  for (const values of [
    { FIRESTORE_EMULATOR_HOST: 'localhost:8080' },
    { CRYPTAF_WEB_ORIGINS: 'http://review.example.test' },
    { CLOUDINARY_CLOUD_NAME: 'other' },
    { CRYPTAF_REVIEW_RUN_ID: 'any' },
  ]) assert.throws(() => reviewConfig({ ...env, ...values }));
});

test('review authorization verifies rules only after rejecting out-of-scope requests', async () => {
  let checks = 0;
  const guard = createReviewGuard({ ...reviewConfig(env), verifyRules: async () => {
    checks++;
    throw Error('Fixture: deployed rules changed');
  } });
  const id = 'review_academic2026_operation';
  await assert.rejects(guard({ uid: 'review-owner' }, { action: 'begin', id: 'historical' }), { status: 403 });
  await assert.rejects(guard({ uid: 'review-owner' }, { action: 'delete', id }), { status: 403 });
  assert.equal(checks, 0);
  await assert.rejects(guard({ uid: 'review-owner' }, { action: 'begin', id }), /rules changed/);
  assert.equal(checks, 1);
  assert.equal(hashRules('rule\r\nmore\r\n'), hashRules('rule\nmore'));
});

test('requires active server enrollment for the exact run and observes revocation', async () => {
  const enrollment = { active: true, runId: env.CRYPTAF_REVIEW_RUN_ID };
  const guard = createReviewGuard({ ...reviewConfig(env), verifyRules: async () => {},
    readEnrollment: async uid => uid === 'review-owner' ? enrollment : undefined });
  const body = { action: 'begin', id: env.CRYPTAF_REVIEW_RUN_ID + 'operation' };
  await assert.rejects(guard({ uid: 'new-unapproved' }, body), { status: 403 });
  await guard({ uid: 'review-owner' }, body);
  enrollment.active = false;
  await assert.rejects(guard({ uid: 'review-owner' }, body), { status: 403 });
  enrollment.active = true;
  enrollment.runId = 'review_other2026_';
  await assert.rejects(guard({ uid: 'review-owner' }, body), { status: 403 });
});
