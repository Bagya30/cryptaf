const assert = require('node:assert/strict');
const test = require('node:test');
const { checkDocumentExpiry } = require('../scripts/check-document-expiry');

test('checks both expiry document formats and skips invalid or previously alerted rows', async () => {
  const now = new Date();
  const due = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  const iso = new Date(Date.UTC(due.getFullYear(), due.getMonth(), due.getDate()))
    .toISOString().slice(0, 10);

  const updates = [];
  const records = [
    { title: 'Canonical fixture', type: 'Passport', expiryDate: { toDate: () => due } },
    { docName: 'Expo fixture', category: 'Travel', expiryDateIso: iso },
    { docName: 'Invalid fixture', expiryDateIso: '2027-02-29' },
    { title: 'Alerted fixture', expiryDateIso: iso, alertSent: true },
  ];
  const docs = records.map((record, id) => ({
    id,
    data: () => record,
    ref: { update: async (patch) => updates.push({ id, patch }) },
  }));
  const db = {
    collection: () => ({ get: async () => ({
      size: 1,
      docs: [{
        data: () => ({ email: 'fixture@example.test' }),
        ref: { collection: () => ({ get: async () => ({ docs }) }) },
      }],
    }) }),
  };

  const messages = [];
  await checkDocumentExpiry(db, async (_url, request) => {
    messages.push(JSON.parse(request.body).template_params.message);
    return { ok: true };
  });

  assert.match(messages[0], /Passport document "Canonical fixture"/);
  assert.match(messages[1], /Travel document "Expo fixture"/);
  assert.deepEqual(updates, [0, 1].map((id) => ({ id, patch: { alertSent: true } })));
});
