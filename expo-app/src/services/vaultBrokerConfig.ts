export const BROKER_MAX_CIPHERTEXT_BYTES = 10_000_000;
export const BROKER_MAX_PLAINTEXT_BYTES = BROKER_MAX_CIPHERTEXT_BYTES - 16;

export function parseUnifiedVaultEndpoint(value: string): URL {
  const endpoint = new URL(value);
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/.test(endpoint.hostname) ||
      value !== 'https://' + endpoint.hostname + '/vaultAssets') {
    throw new Error('Configure the exact HTTPS Vercel vault endpoint.');
  }
  return endpoint;
}
