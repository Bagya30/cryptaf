const assert = require('assert');
const {
  encodeBase32,
  decodeBase32,
  generateTotpCode,
  isValidSixDigitCode,
  verifyTotpCode,
} = require('../.test-dist/services/totpService');
const { InactivityMonitor } = require('../.test-dist/services/inactivityService');
const {
  PIN_MAX_ATTEMPTS,
  bytesToHex,
  computeLockoutUntilMs,
  derivePinHashHex,
  verifyPinRecord,
} = require('../.test-dist/services/pinKdf');
const {
  createInitialAuthSnapshot,
  isSecurityResultCurrent,
  resolveAuthGateStatus,
  requiresLegacyTotp,
} = require('../.test-dist/services/authStateMachine');

async function run() {
  // 1. RFC 6238 test vector derived dynamically (avoids static secret literal)
  const rfcSecret = encodeBase32(Buffer.from('12345678901234567890', 'ascii'));
  assert.strictEqual(decodeBase32(rfcSecret).length, 20, 'Base32 decode length must be 20 bytes');
  assert.strictEqual(generateTotpCode(rfcSecret, 59 * 1000), '287082', 'RFC 6238 t=59s 6-digit TOTP must match');
  assert.strictEqual(verifyTotpCode(rfcSecret, '287082', 59 * 1000), true);
  assert.strictEqual(verifyTotpCode(rfcSecret, '287082', 89 * 1000, 1), true);
  assert.strictEqual(verifyTotpCode(rfcSecret, '000000', 59 * 1000), false);

  assert.strictEqual(isValidSixDigitCode('123456'), true);
  assert.strictEqual(isValidSixDigitCode('12345a'), false);

  // 2. PBKDF2 PIN KDF & attempt throttling
  const saltHex = bytesToHex(Buffer.from('0123456789abcdef', 'ascii'));
  const hashHex = derivePinHashHex('246810', saltHex);
  const record = `pbkdf2_sha256:${saltHex}:${hashHex}`;
  assert.strictEqual(verifyPinRecord('246810', record), true, 'Correct PIN must verify');
  assert.strictEqual(verifyPinRecord('000000', record), false, 'Wrong PIN must fail');
  assert.strictEqual(verifyPinRecord('246810', 'sha256:bad:format'), false, 'Legacy/malformed format must fail');

  assert.strictEqual(computeLockoutUntilMs(PIN_MAX_ATTEMPTS - 1, 1000), 0, 'Below max attempts should not lock');
  const lock1 = computeLockoutUntilMs(PIN_MAX_ATTEMPTS, 1000);
  const lock2 = computeLockoutUntilMs(PIN_MAX_ATTEMPTS + 1, 1000);
  assert(lock1 > 1000, 'At max attempts must trigger lockout');
  assert(lock2 > lock1, 'Additional failures must increase lockout');

  // 3. Fail-closed AuthStateMachine & stale-race protection
  const base = createInitialAuthSnapshot();
  assert.strictEqual(resolveAuthGateStatus(base), 'unauthenticated');

  const loading = {
    ...base,
    epoch: 1,
    uid: 'userA',
    emailVerified: true,
    securityStatus: 'loading',
  };
  assert.strictEqual(resolveAuthGateStatus(loading), 'loading_security', 'Must fail closed while loading');

  const errored = { ...loading, securityStatus: 'error', securityError: 'offline' };
  assert.strictEqual(resolveAuthGateStatus(errored), 'security_error', 'Must fail closed on error');

  const switchedToB = { ...loading, epoch: 2, uid: 'userB' };
  assert.strictEqual(isSecurityResultCurrent(switchedToB, 1, 'userA'), false, 'Stale userA result must be discarded');
  assert.strictEqual(isSecurityResultCurrent(switchedToB, 2, 'userB'), true);

  const ready = {
    ...switchedToB,
    securityStatus: 'loaded',
    twoFactorEnabled: true,
    twoFactorPassed: false,
    pinConfigured: true,
    pinUnlocked: false,
  };
  assert.strictEqual(resolveAuthGateStatus(ready), 'totp_required');
  assert.strictEqual(resolveAuthGateStatus({ ...ready, twoFactorPassed: true }), 'pin_locked');
  assert.strictEqual(
    resolveAuthGateStatus({ ...ready, twoFactorPassed: true, pinUnlocked: true }),
    'authenticated'
  );

  assert.throws(() => requiresLegacyTotp(undefined), /security settings are unavailable/);
  assert.throws(() => requiresLegacyTotp({ twoFactorEnabled: 'false' }), /authenticator setup/);
  assert.throws(() => requiresLegacyTotp({ twoFactorEnabled: null }), /authenticator setup/);
  assert.throws(() => requiresLegacyTotp({ totpSecret: 'legacy fixture' }), /authenticator setup/);
  assert.strictEqual(requiresLegacyTotp({ twoFactorEnabled: true }), true);
  assert.strictEqual(requiresLegacyTotp({ twoFactorEnabled: false, totpSecret: 'retained' }), false);
  assert.strictEqual(requiresLegacyTotp({}), false);

  // 4. Elapsed-time InactivityMonitor across background/resume
  let clockMs = 10_000;
  let lockedCount = 0;
  const monitor = new InactivityMonitor(
    () => {
      lockedCount++;
    },
    60_000,
    () => clockMs
  );
  monitor.start();
  clockMs += 30_000;
  assert.strictEqual(monitor.checkElapsed(), false, '30s < 60s should not lock');
  clockMs += 35_000; // simulated background sleep past 60s total
  assert.strictEqual(monitor.checkElapsed(), true, 'Resume after elapsed timeout must lock immediately');
  assert.strictEqual(lockedCount, 1);
  monitor.stop();

  console.log('✅ Expo Phase 2B hardened auth, KDF, race, and inactivity tests passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

// A foreground event cannot revive notes opened in a previous view/session.
{
  const { canShowPrivateView, changePrivateViewScope } =
    require('../.test-dist/services/authStateMachine');
  const opened = { active: true, epoch: 0 };
  const suspended = changePrivateViewScope(opened, false);
  const resumed = changePrivateViewScope(suspended, true);
  assert.equal(canShowPrivateView(opened, 0, 'note-owner', 'note-owner'), true);
  assert.equal(canShowPrivateView(suspended, 0, 'note-owner', 'note-owner'), false);
  assert.equal(canShowPrivateView(resumed, 0, 'note-owner', 'note-owner'), false);
  assert.equal(canShowPrivateView(resumed, resumed.epoch, 'note-owner', undefined), false);
  assert.equal(canShowPrivateView(resumed, resumed.epoch, 'note-owner', 'next-user'), false);
}
