const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { validateWebArtifact } = require('../scripts/check-web-artifact');

test('allows a sanitized Flutter artifact and rejects runtime secret files', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cryptaf-artifact-'));
  const file = (name) => path.join(root, name);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(file('index.html'), '');
  fs.writeFileSync(file('main.dart.js'), '');
  fs.mkdirSync(file('assets'));
  fs.writeFileSync(file('assets/app_config.txt'), '# Public compile-time configuration');
  assert.doesNotThrow(() => validateWebArtifact(root));

  fs.writeFileSync(file('assets/app_config.txt'), 'MASTER_APP_KEY=fixture');
  assert.throws(() => validateWebArtifact(root), /must contain comments/);
  fs.writeFileSync(file('assets/app_config.txt'), '');
  fs.writeFileSync(file('assets/config.json'), '{"private_key":"fixture"}');
  assert.throws(() => validateWebArtifact(root), /Forbidden runtime configuration/);
  fs.unlinkSync(file('assets/config.json'));
  fs.writeFileSync(file('.env'), 'CLOUDINARY_API_SECRET=fixture');
  assert.throws(() => validateWebArtifact(root), /Forbidden web artifact entry/);
});
