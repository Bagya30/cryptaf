const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reviewEmergencyConfig } = require('../scripts/check-emergency-status');

test('review emergency scope requires explicit opt-in, distinct UIDs, and a valid run', () => {
  const valid = {
    CRYPTAF_REVIEW_EMERGENCY_APPROVED: 'yes',
    CRYPTAF_REVIEW_EMERGENCY_OWNER: 'owner',
    CRYPTAF_REVIEW_EMERGENCY_NOMINEE: 'nominee',
    CRYPTAF_REVIEW_RUN_ID: 'review_academic2026_',
  };
  assert.deepEqual(reviewEmergencyConfig(valid), {
    ownerUid: 'owner', nomineeUid: 'nominee', runId: 'review_academic2026_',
  });
  for (const invalid of [
    { CRYPTAF_REVIEW_EMERGENCY_APPROVED: '' },
    { CRYPTAF_REVIEW_EMERGENCY_NOMINEE: 'owner' },
    { CRYPTAF_REVIEW_EMERGENCY_OWNER: '../owner' },
    { CRYPTAF_REVIEW_RUN_ID: 'unscoped' },
    { FIRESTORE_EMULATOR_HOST: 'localhost:8080' },
    { FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099' },
  ]) assert.throws(() => reviewEmergencyConfig({ ...valid, ...invalid }));
});
