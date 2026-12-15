const { initializeTestEnvironment, assertFails } = require('@firebase/rules-unit-testing');
const { doc, getDocFromServer, setDoc, deleteDoc } = require('firebase/firestore');
const fs = require('node:fs');

let env;
beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-cryptaf',
    firestore: { host: '127.0.0.1', port: 19854,
      rules: fs.readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => { if (env) await env.cleanup(); });

test.each(['files', 'notes', 'passwords', 'digital_will', 'expiry_docs'])(
  '%s: two owner sessions, isolation and deletion',
  async (collection) => {
    const first = env.authenticatedContext('owner-fixture').firestore();
    const second = env.authenticatedContext('owner-fixture').firestore();
    const other = env.authenticatedContext('other-fixture').firestore();
    const route = ['users', 'owner-fixture', collection, 'synthetic-1'];
    const owner = doc(first, ...route);
    const sameAccount = doc(second, ...route);
    const otherAccount = doc(other, ...route);
    await setDoc(owner, { evidence: 'synthetic-initial' });
    expect((await getDocFromServer(sameAccount)).data().evidence).toBe('synthetic-initial');
    await assertFails(getDocFromServer(otherAccount));
    await assertFails(setDoc(otherAccount, { evidence: 'synthetic-forbidden' }));
    await setDoc(sameAccount, { evidence: 'synthetic-updated' });
    expect((await getDocFromServer(owner)).data().evidence).toBe('synthetic-updated');
    await deleteDoc(owner);
    expect((await getDocFromServer(sameAccount)).exists()).toBe(false);
  }
);
