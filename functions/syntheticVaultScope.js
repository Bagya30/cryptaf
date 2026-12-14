const { randomUUID } = require('node:crypto');
const { VaultError } = require('./vaultBroker');

const REVIEW_RULES_SHA256 = 'eb24f46b649ecec8583aa8dcff3ec1030583233397fe9016ad1f1fbc06300992';
const PREFIX = /^review_[a-z0-9]{8,24}_$/;
const UID = /^[A-Za-z0-9_-]{1,128}$/;
const OWNER_ACTIONS = new Set([
  'password-upload-capability', 'begin', 'finalize', 'reconcile',
  'download', 'trash', 'restore', 'delete',
]);
const NOMINEE_ACTIONS = new Set(['nominee-list', 'nominee-file', 'nominee-download']);
const SYNTHETIC_ACTIONS = new Set([...OWNER_ACTIONS, ...NOMINEE_ACTIONS]);

function createSyntheticScope(env) {
  const { CRYPTAF_REVIEW_RUN_ID: prefix, CRYPTAF_SYNTHETIC_OWNER_UID: ownerUid,
    CRYPTAF_SYNTHETIC_NOMINEE_UID: nomineeUid } = env;
  if (env.CRYPTAF_SYNTHETIC_ONLY !== 'yes' || !PREFIX.test(prefix ?? '') ||
      !UID.test(ownerUid ?? '') || !UID.test(nomineeUid ?? '') || ownerUid === nomineeUid ||
      env.CRYPTAF_UNIFIED_RULES_SHA256 !== REVIEW_RULES_SHA256) {
    throw new Error('Synthetic broker configuration is invalid');
  }

  function permitsId(id) {
    return typeof id === 'string' && id.length <= 80 && id.startsWith(prefix) &&
      /^[A-Za-z0-9_-]{16,}$/.test(id.slice(prefix.length));
  }

  function permitsPublicId(publicId) {
    return typeof publicId === 'string' && publicId.startsWith(prefix) &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(publicId.slice(prefix.length));
  }

  return {
    prefix, ownerUid, nomineeUid, permitsId, permitsPublicId,
    newPublicId: () => prefix + randomUUID(),
    assertRequest(uid, claims, body) {
      if (claims?.uid !== uid || claims.email_verified !== true ||
          (uid !== ownerUid && uid !== nomineeUid)) {
        throw new VaultError(403, 'Account is outside this synthetic run');
      }
      const { action, id, cursor, ownerUid: requestedOwner } = body ?? {};
      const nominee = NOMINEE_ACTIONS.has(action);
      const allowed = nominee
        ? uid === nomineeUid && requestedOwner === ownerUid &&
          (action === 'nominee-list' ? id === undefined && (cursor === undefined || permitsId(cursor))
            : permitsId(id) && cursor === undefined)
        : uid === ownerUid && OWNER_ACTIONS.has(action) && permitsId(id) &&
          requestedOwner === undefined && cursor === undefined;
      if (!allowed) throw new VaultError(403, 'Operation is outside this synthetic run');
    },
    async assertEnrollment(db) {
      const enrollments = db.collection('internalReviewEnrollments');
      const documents = await Promise.all([enrollments.doc(ownerUid).get(), enrollments.doc(nomineeUid).get()]);
      if (documents.some(doc => {
        const entry = doc.data();
        return entry?.active !== true || entry.runId !== prefix;
      })) throw new VaultError(403, 'Synthetic run enrollment is unavailable');
    },
    assertAsset(asset, uid, id) {
      if (asset && (asset.id !== id || asset.ownerId !== uid ||
          asset.syntheticRun !== prefix || !permitsPublicId(asset.publicId))) {
        throw new VaultError(404, 'Asset is unavailable');
      }
    },
  };
}

module.exports = { createSyntheticScope, REVIEW_RULES_SHA256, SYNTHETIC_ACTIONS };
