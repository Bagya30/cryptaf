const { hashShareToken, newShareCapability, permitsExternalDelivery } = require('./externalShareAuthorization');

const MAX_BYTES = 25 * 1024 * 1024;
const HOUR = 60 * 60 * 1000;
const ID = /^[a-zA-Z0-9_-]{16,80}$/;

class VaultError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireId(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new VaultError(400, 'Invalid operation identifier');
}

function createVaultBroker({ db, signing, provider, now = Date.now }) {
  return async function execute(uid, body) {
    const { action, id } = body ?? {};
    const owner = db.collection('internalVaultOwners').doc(uid);
    if (action === 'redeem') {
      let hash;
      try { hash = hashShareToken(body.token); } catch { throw new VaultError(404, 'Share unavailable'); }
      const authorized = await db.runTransaction(async transaction => {
        const grant = (await transaction.get(db.collection('internalExternalShares').doc(hash))).data();
        if (!grant) return null;
        const target = db.collection('internalVaultOwners').doc(grant.ownerId);
        const account = (await transaction.get(target)).data();
        const file = (await transaction.get(target.collection('assets').doc(grant.fileId))).data();
        if (!permitsExternalDelivery({ grant, owner: account, file, nowMs: now() })) return null;
        return file;
      });
      if (!authorized) throw new VaultError(404, 'Share unavailable');
      return { url: signing.downloadByAssetId(authorized.assetId) };
    }

    requireId(id);
    const ref = owner.collection('assets').doc(id);
    async function withAsset(callback) {
      return db.runTransaction(async transaction => {
        const account = (await transaction.get(owner)).data();
        if (account && account.state !== 'active') throw new VaultError(403, 'Vault unavailable');
        const asset = (await transaction.get(ref)).data();
        return callback(transaction, asset, account);
      });
    }

    if (action === 'begin') {
      const { bytes } = body;
      if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_BYTES) {
        throw new VaultError(400, 'Invalid encrypted size');
      }
      const intent = await withAsset((tx, current, account) => {
        if (current) {
          if (current.state !== 'pending' || current.bytes !== bytes || now() >= current.expiresAtMs) {
            throw new VaultError(409, 'Upload intent unavailable');
          }
          return current;
        }
        const intent = { id, ownerId: uid, bytes, publicId: signing.newPublicId(),
          state: 'pending', issuedAt: Math.floor(now() / 1000), expiresAtMs: now() + HOUR };
        if (!account) tx.create(owner, { id: uid, state: 'active' });
        tx.create(ref, intent);
        return intent;
      });
      return { upload: signing.upload(intent.publicId, intent.issuedAt), expiresAtMs: intent.expiresAtMs };
    }
    if (action === 'finalize') {
      const current = await withAsset((_tx, asset) => asset);
      if (!current) throw new VaultError(404, 'Upload unavailable');
      if (current.state === 'active') return { id, state: 'active' };
      if (current.state !== 'pending' || now() >= current.expiresAtMs) {
        throw new VaultError(409, 'Upload intent unavailable');
      }
      const found = await provider.lookup(current.publicId);
      if (found.public_id !== current.publicId || found.resource_type !== 'raw' ||
          found.type !== 'authenticated' || found.bytes !== current.bytes ||
          typeof found.asset_id !== 'string' || !/^[a-f0-9]{32}$/.test(found.asset_id)) {
        throw new VaultError(409, 'Provider asset does not match the upload intent');
      }
      return withAsset((tx, asset) => {
        if (asset?.state === 'active' && asset.assetId === found.asset_id) return { id, state: 'active' };
        if (asset?.state !== 'pending' || asset.publicId !== current.publicId || now() >= asset.expiresAtMs) {
          throw new VaultError(409, 'Upload intent changed');
        }
        tx.update(ref, { state: 'active', assetId: found.asset_id });
        return { id, state: 'active' };
      });
    }
    if (action === 'delete') {
      const deleting = await withAsset((tx, asset) => {
        if (!asset) throw new VaultError(404, 'Asset unavailable');
        if (asset.state === 'deleted') return null;
        if (!['active', 'deleting'].includes(asset.state)) throw new VaultError(409, 'Asset unavailable');
        if (asset.state === 'active') tx.update(ref, { state: 'deleting' });
        return asset;
      });
      if (deleting) {
        await provider.destroy(signing.destroy(deleting.assetId));
        await withAsset((tx, asset) => {
          if (asset?.state === 'deleted') return;
          if (asset?.state !== 'deleting' || asset.assetId !== deleting.assetId) {
            throw new VaultError(409, 'Asset changed');
          }
          tx.update(ref, { state: 'deleted', deletedAtMs: now() });
        });
      }
      return { id, state: 'deleted' };
    }
    if (action === 'download') {
      const asset = await withAsset((_tx, asset) => asset);
      if (asset?.state !== 'active') throw new VaultError(404, 'Asset unavailable');
      return { url: signing.downloadByAssetId(asset.assetId) };
    }
    if (action === 'share') {
      const capability = newShareCapability();
      return withAsset((tx, asset) => {
        if (asset?.state !== 'active') throw new VaultError(404, 'Asset unavailable');
        const expiresAtMs = now() + HOUR;
        tx.create(db.collection('internalExternalShares').doc(capability.hash), {
          ownerId: uid, fileId: id, assetId: asset.assetId, expiresAtMs, state: 'active',
        });
        return { ...capability, expiresAtMs };
      });
    }
    if (action === 'revoke') {
      const target = db.collection('internalExternalShares').doc(id);
      return db.runTransaction(async tx => {
        const grant = (await tx.get(target)).data();
        if (grant?.ownerId !== uid) throw new VaultError(404, 'Share unavailable');
        if (grant.state !== 'revoked') tx.update(target, { state: 'revoked' });
        return { state: 'revoked' };
      });
    }
    throw new VaultError(400, 'Unsupported vault operation');
  };
}

module.exports = { createVaultBroker, VaultError };
