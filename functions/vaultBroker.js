const { hashShareToken, newShareCapability, permitsExternalDelivery } = require('./externalShareAuthorization');

const MAX_BYTES = 10_000_000; // Cloudinary Free raw ciphertext limit.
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

function matchesRecord(record, asset) {
  return !!record && !!asset && record.schemaVersion === 2 &&
    record.brokerAssetId === asset.assetId && record.downloadUrl === 'cryptaf-asset:' + asset.id;
}

function canonicalMetadata(input, asset, assetId, uploadedAt) {
  if (!input || typeof input.isInheritable !== 'boolean') throw new VaultError(400, 'Invalid file metadata');
  const text = (key, max) => {
    const value = input[key];
    if (typeof value !== 'string' || !value.trim() || value.length > max) {
      throw new VaultError(400, 'Invalid file metadata');
    }
    return value;
  };
  const envelope = (key, bytes) => {
    const value = text(key, 128);
    const decoded = Buffer.from(value, 'base64');
    if (decoded.length !== bytes || decoded.toString('base64') !== value) {
      throw new VaultError(400, 'Invalid encryption envelope');
    }
    return value;
  };
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 0 ||
      input.sizeBytes + 16 !== asset.bytes) throw new VaultError(400, 'Invalid file size');
  if (input.ownerKeyMode !== asset.ownerKeyMode ||
      (input.ownerKeyMode === undefined && input.ownerPasswordSalt !== undefined) ||
      (input.ownerKeyMode !== undefined && input.ownerKeyMode !== 'password-v1')) {
    throw new VaultError(400, 'Invalid encryption envelope');
  }
  return {
    ...(input.ownerKeyMode === 'password-v1' ? {
      ownerKeyMode: input.ownerKeyMode, ownerPasswordSalt: envelope('ownerPasswordSalt', 16),
    } : {}),
    fileName: text('fileName', 255), fileType: text('fileType', 127),
    category: text('category', 80), sizeBytes: input.sizeBytes,
    downloadUrl: 'cryptaf-asset:' + asset.id, brokerAssetId: assetId,
    schemaVersion: 2, isEncrypted: true, encryptionVersion: 2, deleted: false,
    uploadedAt, iv: envelope('iv', 12), ownerWrapIv: envelope('ownerWrapIv', 12),
    ownerWrappedDEK: envelope('ownerWrappedDEK', 48),
    isInheritable: input.isInheritable,
    ...(input.isInheritable ? {
      nomineeWrappedDEK: envelope('nomineeWrappedDEK', 48),
      nomineeWrapIv: envelope('nomineeWrapIv', 12),
      nomineeSalt: envelope('nomineeSalt', 16),
    } : {}),
  };
}

function confirmReplay(record, request, asset) {
  const expected = canonicalMetadata(request, asset, asset.assetId, record.uploadedAt);
  if (record.ownerKeyMode !== expected.ownerKeyMode || Object.keys(expected).some(key => key !== 'uploadedAt' && expected[key] !== record[key])) {
    throw new VaultError(409, 'Finalized file metadata differs');
  }
}

function deadlinePassed(info, nowMs) {
  if (info?.emergencyEnabled !== true || !Number.isSafeInteger(nowMs)) return false;
  const { emergencyResetAt: reset, emergencyDeadline: legacy, emergencyDurationHours: hours } = info;
  if (reset != null && legacy != null) return false;
  if (reset != null && (!Number.isInteger(hours) || hours < 1 || hours > 87600)) return false;
  const anchor = reset ?? legacy;
  if (typeof anchor?.toMillis !== 'function' || !Number.isSafeInteger(anchor.seconds) || !Number.isInteger(anchor.nanoseconds) ||
      anchor.nanoseconds < 0 || anchor.nanoseconds >= 1000000000) return false;
  const end = BigInt(anchor.seconds + (reset != null ? hours * 3600 : 0)) * 1000000000n +
    BigInt(anchor.nanoseconds);
  return BigInt(nowMs) * 1000000n >= end;
}

function createVaultBroker({ db, signing, provider, allowUnifiedVault = true, syntheticScope, now = Date.now }) {
  function controlFor(uid) {
    const owner = db.collection('internalVaultOwners').doc(uid);
    return syntheticScope ? owner.collection('syntheticRuns').doc(syntheticScope.prefix) : owner;
  }

  return async function execute(uid, body, claims = {}) {
    const { action, id } = body ?? {};
    if (syntheticScope) syntheticScope.assertRequest(uid, claims, body);
    const owner = controlFor(uid);
    if (!allowUnifiedVault && ['nominee-list', 'nominee-file'].includes(action)) {
      throw new VaultError(503, 'Unified vault access is not enabled');
    }
    if (['nominee-list', 'nominee-file', 'nominee-download'].includes(action)) {
      const email = claims.email;
      const ownerUid = body.ownerUid;
      const deny = () => { throw new VaultError(404, 'Nominee file unavailable'); };
      const safeId = value => typeof value === 'string' &&
        value.length > 0 && value.length <= 128 && /^[A-Za-z0-9_-]+$/.test(value);
      if (claims.uid !== uid || claims.email_verified !== true ||
          typeof email !== 'string' || email !== email.toLowerCase() ||
          !/^[^/@\s]+@[^/@\s]+$/.test(email) ||
          !safeId(ownerUid) || ownerUid === uid ||
          (action !== 'nominee-list' && !safeId(id)) ||
          (action === 'nominee-list' && body.cursor !== undefined && !safeId(body.cursor))) return deny();
      const profile = db.collection('users').doc(ownerUid);
      const vault = controlFor(ownerUid);
      const files = profile.collection('files');

      const result = await db.runTransaction(async tx => {
        const ownerAccount = (await tx.get(vault)).data();
        const invite = (await tx.get(profile.collection('nominees').doc(email))).data();
        const info = (await tx.get(profile.collection('publicMeta').doc('info'))).data();
        if ((ownerAccount && (ownerAccount.id !== ownerUid || ownerAccount.state !== 'active')) ||
            invite?.uid !== uid || invite.migratedToCanonical === true ||
            invite.revoked === true || !deadlinePassed(info, now())) return null;

        const metadata = async (fileId, active, envelope) => {
          if (!safeId(fileId) || !active || active.deleted === true || active.isInheritable !== true ||
              !active.nomineeWrappedDEK ||
              (await tx.get(profile.collection('trash').doc(fileId))).exists) return null;
          const url = active.downloadUrl;
          const assetRef = !!active.brokerAssetId || (typeof url === 'string' && url.startsWith('cryptaf-asset:'));
          if (syntheticScope && (!syntheticScope.permitsId(fileId) || !assetRef)) return null;
          let assetId;
          if (assetRef) {
            const asset = (await tx.get(vault.collection('assets').doc(fileId))).data();
            if (syntheticScope) syntheticScope.assertAsset(asset, ownerUid, fileId);
            if (!ownerAccount || asset?.ownerId !== ownerUid || asset.state !== 'active' ||
                active.deleted !== false || !matchesRecord(active, asset)) return null;
            assetId = asset.assetId;
          } else {
            let legacy;
            try { legacy = new URL(url); } catch { return null; }
            if (legacy.origin !== 'https://res.cloudinary.com' || legacy.username ||
                legacy.password || legacy.hash || !signing.cloudName) return null;
            const [, cloud, resource, delivery, ...path] = legacy.pathname.split('/');
            if (cloud !== signing.cloudName || !['raw', 'image', 'video'].includes(resource) ||
                !['upload', 'authenticated', 'private'].includes(delivery) || !path.some(Boolean)) return null;
          }
          const record = {
            id: fileId, fileName: String(active.fileName ?? active.name ?? 'File').slice(0, 255),
            fileType: String(active.fileType ?? active.type ?? 'Unknown').slice(0, 127),
            category: String(active.category ?? 'Documents').slice(0, 80),
          };
          if (!envelope) return record;
          const result = { ...record, isInheritable: true, downloadUrl: url };
          for (const key of ['iv','salt','encrypted','isEncrypted','encryptionVersion','nomineeWrappedDEK','nomineeWrapIv','nomineeSalt']) {
            if (active[key] !== undefined) result[key] = active[key];
          }
          return { record: result, assetId };
        };

        if (action === 'nominee-list') {
          let query = syntheticScope
            ? vault.collection('assets').orderBy('__name__')
            : files.where('isInheritable', '==', true).orderBy('__name__');
          if (body.cursor) query = query.startAfter(body.cursor);
          const pageSize = 25;
          const rows = (await tx.get(query.limit(pageSize + 1))).docs;
          const items = [];
          for (const row of rows.slice(0, pageSize)) {
            if (syntheticScope) {
              syntheticScope.assertAsset(row.data(), ownerUid, row.id);
              if (!syntheticScope.permitsId(row.id) || row.data().state !== 'active') continue;
            }
            const active = syntheticScope ? (await tx.get(files.doc(row.id))).data() : row.data();
            const item = await metadata(row.id, active, false);
            if (item) items.push(item);
          }
          return { files: items, nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null };
        }
        if (syntheticScope) {
          const runAsset = (await tx.get(vault.collection('assets').doc(id))).data();
          if (runAsset?.state !== 'active') return null;
          syntheticScope.assertAsset(runAsset, ownerUid, id);
        }
        return metadata(id, (await tx.get(files.doc(id))).data(), true);
      });
      if (!result) return deny();
      if (action === 'nominee-list') return result;
      if (action === 'nominee-file') return result.record;
      if (!result.assetId) return deny();
      return { url: signing.downloadByAssetId(result.assetId) };
    }
    if (action === 'redeem') {
      let hash;
      try { hash = hashShareToken(body.token); } catch { throw new VaultError(404, 'Share unavailable'); }
      const authorized = await db.runTransaction(async transaction => {
        const grant = (await transaction.get(db.collection('internalExternalShares').doc(hash))).data();
        if (!grant || grant.recipientUid !== uid) return null;
        const target = db.collection('internalVaultOwners').doc(grant.ownerId);
        const account = (await transaction.get(target)).data();
        const file = (await transaction.get(target.collection('assets').doc(grant.fileId))).data();
        const profile = db.collection('users').doc(grant.ownerId);
        const active = (await transaction.get(profile.collection('files').doc(grant.fileId))).data();
        const trash = (await transaction.get(profile.collection('trash').doc(grant.fileId))).data();
        if (trash || active?.deleted !== false || !matchesRecord(active, file) ||
            file.accessEpoch !== grant.accessEpoch) return null;
        if (!permitsExternalDelivery({ grant, owner: account, file, nowMs: now() })) return null;
        return file;
      });
      if (!authorized) throw new VaultError(404, 'Share unavailable');
      return { url: signing.downloadByAssetId(authorized.assetId) };
    }

    requireId(id);
    const ref = owner.collection('assets').doc(id);
    const profile = db.collection('users').doc(uid);
    const activeRef = profile.collection('files').doc(id);
    const trashRef = profile.collection('trash').doc(id);
    async function withAsset(callback) {
      return db.runTransaction(async transaction => {
        const account = (await transaction.get(owner)).data();
        if (account && account.state !== 'active') throw new VaultError(403, 'Vault unavailable');
        const asset = (await transaction.get(ref)).data();
        if (syntheticScope) {
          if (!asset && action !== 'begin') throw new VaultError(404, 'Asset is unavailable');
          syntheticScope.assertAsset(asset, uid, id);
        }
        const active = (await transaction.get(activeRef)).data();
        const trash = (await transaction.get(trashRef)).data();
        return callback(transaction, asset, account, active, trash);
      });
    }

    if (action === 'password-upload-capability') return { ownerKeyMode: 'password-v1' };

    if (action === 'begin') {
      const { bytes, ownerKeyMode } = body;
      if (ownerKeyMode !== undefined && ownerKeyMode !== 'password-v1') {
        throw new VaultError(400, 'Invalid encryption envelope');
      }
      if (!Number.isSafeInteger(bytes) || bytes <= 16 || bytes > MAX_BYTES) {
        throw new VaultError(400, 'Invalid encrypted size');
      }
      const intent = await withAsset((tx, current, account, active, trash) => {
        if (active || trash) throw new VaultError(409, 'File identifier already in use');
        if (current) {
          if (current.state !== 'pending' || current.bytes !== bytes || current.ownerKeyMode !== ownerKeyMode || now() >= current.expiresAtMs) {
            throw new VaultError(409, 'Upload intent unavailable');
          }
          return current;
        }
        const intent = { id, ownerId: uid, bytes, ...(ownerKeyMode ? { ownerKeyMode } : {}), publicId: signing.newPublicId(),
          state: 'pending', issuedAt: Math.floor(now() / 1000), expiresAtMs: now() + HOUR,
          ...(syntheticScope ? { syntheticRun: syntheticScope.prefix } : {}) };
        const minute = Math.floor(now() / 60000);
        const count = account?.uploadMinute === minute ? account.uploadCount : 0;
        if (count >= 8) throw new VaultError(429, 'Too many new upload intents');
        tx.set(owner, { id: uid, state: 'active', uploadMinute: minute, uploadCount: count + 1 },
          { merge: true });
        tx.create(ref, intent);
        return intent;
      });
      return { upload: signing.upload(intent.publicId, intent.issuedAt), expiresAtMs: intent.expiresAtMs };
    }
    if (action === 'reconcile') {
      const orphan = await withAsset((tx, asset, _account, active, trash) => {
        if (!asset || active || trash) throw new VaultError(409, 'Upload reconciliation unavailable');
        if (asset.state === 'abandoned') return null;
        if (!['pending', 'reconciling'].includes(asset.state) || now() < asset.expiresAtMs + HOUR) {
          throw new VaultError(409, 'Upload reconciliation unavailable');
        }
        if (asset.state === 'pending') tx.update(ref, { state: 'reconciling' });
        return asset;
      });
      if (orphan) {
        const found = await provider.lookup(orphan.publicId);
        if (found) {
          if (found.public_id !== orphan.publicId || found.resource_type !== 'raw' ||
              found.type !== 'authenticated' || !/^[a-f0-9]{32}$/.test(found.asset_id || '')) {
            throw new VaultError(409, 'Orphan asset could not be verified');
          }
          await provider.destroy(signing.destroy(found.asset_id));
        }
        await withAsset((tx, asset, _account, active, trash) => {
          if (active || trash) throw new VaultError(409, 'Upload reconciliation unavailable');
          if (asset?.state === 'abandoned') return;
          if (asset?.state !== 'reconciling') throw new VaultError(409, 'Upload reconciliation changed');
          tx.update(ref, { state: 'abandoned' });
        });
      }
      return { state: 'abandoned' };
    }

    if (action === 'finalize') {
      const current = await withAsset((_tx, asset, _account, active, trash) => {
        if (asset?.state === 'active' && (!matchesRecord(active, asset) || trash || active.deleted !== false)) {
          throw new VaultError(409, 'File is no longer active');
        }
        if (asset?.state === 'active') confirmReplay(active, body.record, asset);
        return asset;
      });
      if (!current) throw new VaultError(404, 'Upload unavailable');
      if (current.state === 'active') return { id, state: 'active' };
      if (current.state !== 'pending' || now() >= current.expiresAtMs) {
        throw new VaultError(409, 'Upload intent unavailable');
      }
      const found = await provider.lookup(current.publicId);
      if (!found || found.public_id !== current.publicId || found.resource_type !== 'raw' ||
          found.type !== 'authenticated' || found.bytes !== current.bytes ||
          typeof found.asset_id !== 'string' || !/^[a-f0-9]{32}$/.test(found.asset_id)) {
        throw new VaultError(409, 'Provider asset does not match the upload intent');
      }
      return withAsset((tx, asset, _account, active, trash) => {
        if (asset?.state === 'active' && asset.assetId === found.asset_id &&
            matchesRecord(active, asset) && !trash && active.deleted === false) {
          confirmReplay(active, body.record, asset);
          return { id, state: 'active' };
        }
        if (active || trash) throw new VaultError(409, 'File identifier already in use');
        if (asset?.state !== 'pending' || asset.publicId !== current.publicId || now() >= asset.expiresAtMs) {
          throw new VaultError(409, 'Upload intent changed');
        }
        tx.create(activeRef, canonicalMetadata(body.record, asset, found.asset_id, new Date(now())));
        tx.update(ref, { state: 'active', assetId: found.asset_id, accessEpoch: 0 });
        if (allowUnifiedVault && !syntheticScope) tx.set(owner, { brokerNomineeAccess: true }, { merge: true });
        return { id, state: 'active' };
      });
    }
    if (action === 'trash' || action === 'restore') {
      return withAsset((tx, asset, _account, active, trash) => {
        if (asset?.state !== 'active' || (active && trash)) throw new VaultError(409, 'File unavailable');
        if (action === 'trash') {
          if (matchesRecord(trash, asset) && trash.deleted === true) return { state: 'trashed' };
          if (!matchesRecord(active, asset) || active.deleted !== false) throw new VaultError(409, 'File unavailable');
          tx.create(trashRef, { ...active, deleted: true, deletedAt: new Date(now()) });
          tx.delete(activeRef);
          tx.update(ref, { accessEpoch: asset.accessEpoch + 1 });
          return { state: 'trashed' };
        }
        if (matchesRecord(active, asset) && active.deleted === false) return { state: 'active' };
        if (!matchesRecord(trash, asset) || trash.deleted !== true) throw new VaultError(409, 'File unavailable');
        const { deletedAt, ...record } = trash;
        tx.create(activeRef, { ...record, deleted: false });
        tx.delete(trashRef);
        return { state: 'active' };
      });
    }
    if (action === 'delete') {
      const deleting = await withAsset((tx, asset, _account, active, trash) => {
        if (!asset) throw new VaultError(404, 'Asset unavailable');
        if (asset.state === 'deleted') return null;
        if (active || !matchesRecord(trash, asset) || trash.deleted !== true || !['active', 'deleting'].includes(asset.state)) throw new VaultError(409, 'Asset unavailable');
        if (asset.state === 'active') tx.update(ref, { state: 'deleting' });
        return asset;
      });
      if (deleting) {
        await provider.destroy(signing.destroy(deleting.assetId));
        await withAsset((tx, asset, _account, active, trash) => {
          if (asset?.state === 'deleted') return;
          if (asset?.state !== 'deleting' || asset.assetId !== deleting.assetId) {
            throw new VaultError(409, 'Asset changed');
          }
          if (active || !matchesRecord(trash, asset)) throw new VaultError(409, 'Trash record changed');
          tx.delete(trashRef);
          tx.update(ref, { state: 'deleted', deletedAtMs: now() });
        });
      }
      return { id, state: 'deleted' };
    }
    if (action === 'download') {
      const asset = await withAsset((_tx, asset, _account, active, trash) =>
        !trash && matchesRecord(active, asset) && active.deleted === false ? asset : null);
      if (asset?.state !== 'active') throw new VaultError(404, 'Asset unavailable');
      return { url: signing.downloadByAssetId(asset.assetId) };
    }
    if (action === 'share') {
      if (typeof body.recipientUid !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.recipientUid)) {
        throw new VaultError(400, 'An explicit recipient account is required');
      }
      const capability = newShareCapability();
      return withAsset((tx, asset, _account, active, trash) => {
        if (trash || !matchesRecord(active, asset) || active.deleted !== false || asset?.state !== 'active') throw new VaultError(404, 'Asset unavailable');
        const expiresAtMs = now() + HOUR;
        tx.create(db.collection('internalExternalShares').doc(capability.hash), {
          ownerId: uid, fileId: id, assetId: asset.assetId, expiresAtMs, state: 'active',
          recipientUid: body.recipientUid, accessEpoch: asset.accessEpoch,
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
