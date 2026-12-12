const { createHash, randomBytes } = require('node:crypto');

function hashShareToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new Error('Invalid share capability');
  }
  return createHash('sha256').update(token).digest('hex');
}

function newShareCapability() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashShareToken(token) };
}

// The caller must read the grant by the token hash and fetch the current owner
// and file from the same trusted transaction before authorizing delivery.
function permitsExternalDelivery({ grant, owner, file, nowMs }) {
  return grant?.state === 'active' &&
    Number.isSafeInteger(nowMs) && Number.isSafeInteger(grant.expiresAtMs) &&
    nowMs < grant.expiresAtMs &&
    typeof grant.ownerId === 'string' && grant.ownerId.length > 0 &&
    typeof grant.fileId === 'string' && grant.fileId.length > 0 &&
    owner?.state === 'active' && owner.id === grant.ownerId &&
    file?.state === 'active' && file.ownerId === grant.ownerId &&
    file.id === grant.fileId &&
    typeof file.assetId === 'string' && /^[a-f0-9]{32}$/.test(file.assetId) &&
    file.assetId === grant.assetId;
}

module.exports = { hashShareToken, newShareCapability, permitsExternalDelivery };
