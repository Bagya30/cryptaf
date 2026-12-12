const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');

let platform;
let available;
let share;
let directories;
let files;
let randomId = 0;

class Directory {
  constructor(parent, name) {
    this.uri = parent.uri + '/' + name;
  }

  get exists() {
    return directories.has(this.uri);
  }

  create() {
    directories.add(this.uri);
  }

  delete() {
    for (const path of directories) {
      if (path === this.uri || path.startsWith(this.uri + '/')) directories.delete(path);
    }
    for (const path of files.keys()) {
      if (path.startsWith(this.uri + '/')) files.delete(path);
    }
  }
}

class File {
  constructor(directory, name) {
    this.uri = directory.uri + '/' + name;
  }

  create() {
    files.set(this.uri, []);
  }

  async write(bytes) {
    files.set(this.uri, [...bytes]);
  }
}

const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'expo-crypto') return { randomUUID: () => 'fixture-' + ++randomId };
  if (name === 'expo-file-system') return { Directory, File, Paths: { cache: { uri: 'cache' } } };
  if (name === 'react-native') return { Platform: { get OS() { return platform; } } };
  if (name === 'expo-sharing') return { isAvailableAsync: async () => available, shareAsync: (...params) => share(...params) };
  return load.call(this, name, ...args);
};
const { shareDecryptedFile, clearPreviousExportCache } = require('../.test-dist/services/decryptedFileExport');
Module._load = load;

const cache = 'cache/cryptaf-decrypted-exports-v1';

function reset() {
  platform = 'android';
  available = true;
  share = async () => {};
  directories = new Set();
  files = new Map();
}

test('creates no plaintext before native availability and session checks pass', async () => {
  reset();
  available = false;
  await assert.rejects(shareDecryptedFile('file.txt', 'text/plain', Uint8Array.of(1), () => true));
  available = true;
  await shareDecryptedFile('file.txt', 'text/plain', Uint8Array.of(1), () => false);
  assert.equal(files.size, 0);
  assert.equal(directories.size, 0);
});

test('a failed or interrupted handoff removes the temporary copy', async () => {
  reset();
  share = async () => { throw new Error('fixture handoff failure'); };
  await assert.rejects(shareDecryptedFile('file.txt', 'text/plain', Uint8Array.of(2), () => true));
  assert.equal(files.size, 0);

  let checks = 0;
  share = async () => assert.fail('The session ended before handoff');
  await shareDecryptedFile('file.txt', 'text/plain', Uint8Array.of(2), () => ++checks === 1);
  assert.equal(files.size, 0);
});

test('gives the receiving app time to open a unique path and then removes it', async (t) => {
  reset();
  const pending = t.mock.method(globalThis, 'setTimeout', () => {});
  const uris = [];
  share = async (uri) => {
    uris.push(uri);
    assert.deepEqual(files.get(uri), [3, 4]);
    assert.match(uri, /fixture-[0-9]+\/_[a-z]+[.]pdf$/);
  };
  const bytes = Uint8Array.of(3, 4);
  await shareDecryptedFile('../test.pdf', 'application/pdf', bytes, () => true);
  await shareDecryptedFile('../test.pdf', 'application/pdf', bytes, () => true);
  assert.notEqual(uris[0], uris[1]);
  assert.deepEqual([...bytes], [3, 4]);
  for (const call of pending.mock.calls) {
    assert.equal(call.arguments[1], 60_000);
    call.arguments[0]();
  }
  assert.equal(files.size, 0);
});

test('launch cleanup is confined to the dedicated export directory', () => {
  reset();
  directories.add(cache);
  files.set(cache + '/export/plain.txt', [5]);
  files.set('cache/other-feature/plain.txt', [6]);
  clearPreviousExportCache();
  assert.deepEqual([...files.keys()], ['cache/other-feature/plain.txt']);
});
