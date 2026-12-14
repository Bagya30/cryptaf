const { createHash, randomUUID } = require('node:crypto');

const opaqueId = /^cryptaf_[a-f0-9-]{36}$/;

function createCloudinaryAuthorization({ cloudName, apiKey, apiSecret, syntheticScope }) {
  if (!/^[a-z0-9_-]+$/.test(cloudName || '') || !/^\d+$/.test(apiKey || '') || !apiSecret) {
    throw new Error('Dedicated Cloudinary credentials are required');
  }

  function signed(params) {
    const canonical = Object.keys(params).sort().map(key => key + '=' + params[key]).join('&');
    const signature = createHash('sha256').update(canonical + apiSecret).digest('hex');
    return { ...params, api_key: apiKey, signature };
  }

  function asset(publicId) {
    if (typeof publicId !== 'string' ||
        !(syntheticScope ? syntheticScope.permitsPublicId(publicId) : opaqueId.test(publicId))) {
      throw new Error('An opaque Cryptaf asset ID is required');
    }
    return { public_id: publicId, type: 'authenticated' };
  }

  const endpoint = 'https://api.cloudinary.com/v1_1/' + cloudName + '/raw/';
  const timestamp = () => Math.floor(Date.now() / 1000);

  return {
    cloudName,
    // Call only after persisting an owner-bound upload intent.
    newPublicId: syntheticScope ? syntheticScope.newPublicId : () => 'cryptaf_' + randomUUID(),
    upload(publicId, issuedAt = timestamp()) {
      return { url: endpoint + 'upload', fields: signed({
        ...asset(publicId), overwrite: false, timestamp: issuedAt,
      }) };
    },
    // Call server-side only, after rechecking the current access grant.
    download(publicId) {
      const now = timestamp();
      const params = signed({ ...asset(publicId), timestamp: now, expires_at: now + 60 });
      return endpoint + 'download?' + new URLSearchParams(params);
    },
    downloadByAssetId(assetId) {
      if (typeof assetId !== 'string' || !/^[a-f0-9]{32}$/.test(assetId)) {
        throw new Error('A verified Cloudinary asset ID is required');
      }
      const now = timestamp();
      const params = signed({ asset_id: assetId, timestamp: now, expires_at: now + 60 });
      return 'https://api.cloudinary.com/v1_1/' + cloudName + '/asset/download?' + new URLSearchParams(params);
    },
    // Call server-side only using the provider asset_id stored at finalize.
    destroy(assetId) {
      if (typeof assetId !== 'string' || !/^[a-f0-9]{32}$/.test(assetId)) {
        throw new Error('A verified Cloudinary asset ID is required');
      }
      return { url: endpoint + 'destroy', fields: signed({
        asset_id: assetId, invalidate: true, timestamp: timestamp(),
      }) };
    },
  };
}

module.exports = { createCloudinaryAuthorization };
