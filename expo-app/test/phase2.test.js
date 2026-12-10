const assert = require('assert');
const {
  decodeBase32,
  generateTotpCode,
  isValidSixDigitCode,
  verifyTotpCode,
} = require('../.test-dist/totpService');
const { InactivityMonitor } = require('../.test-dist/inactivityService');

async function run() {
  // 1. RFC 6238 test vector: Base32('12345678901234567890') = GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.strictEqual(decodeBase32(secret).length, 20, 'Base32 decode length must be 20 bytes');

  // At t = 59s -> RFC 6238 SHA1 8-digit = 94287082 -> 6-digit = 287082
  const code59 = generateTotpCode(secret, 59 * 1000);
  assert.strictEqual(code59, '287082', 'RFC 6238 t=59s 6-digit TOTP must match');
  assert.strictEqual(verifyTotpCode(secret, '287082', 59 * 1000), true, 'Exact TOTP code must verify');
  assert.strictEqual(verifyTotpCode(secret, '287082', 89 * 1000, 1), true, 'Adjacent 30s window must verify');
  assert.strictEqual(verifyTotpCode(secret, '000000', 59 * 1000), false, 'Wrong TOTP code must fail');

  // 2. Strict 6-digit validation
  assert.strictEqual(isValidSixDigitCode('123456'), true);
  assert.strictEqual(isValidSixDigitCode(' 123456 '), true);
  assert.strictEqual(isValidSixDigitCode('12345'), false);
  assert.strictEqual(isValidSixDigitCode('12345a'), false);
  assert.strictEqual(isValidSixDigitCode(''), false);

  // 3. InactivityMonitor triggers after timeout and respects reset/stop
  let lockedCount = 0;
  const monitor = new InactivityMonitor(() => {
    lockedCount++;
  }, 40);
  monitor.start();
  await new Promise((r) => setTimeout(r, 25));
  monitor.reset();
  await new Promise((r) => setTimeout(r, 25));
  assert.strictEqual(lockedCount, 0, 'Reset must extend inactivity deadline');
  await new Promise((r) => setTimeout(r, 35));
  assert.strictEqual(lockedCount, 1, 'Inactivity timeout must trigger lock callback');

  monitor.stop();
  await new Promise((r) => setTimeout(r, 60));
  assert.strictEqual(lockedCount, 1, 'Stopped monitor must not fire');

  console.log('✅ Expo Phase 2 TOTP & InactivityMonitor tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
