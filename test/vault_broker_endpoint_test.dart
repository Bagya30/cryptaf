import 'package:cryptaf/services/vault_broker_client.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('accepts only canonical HTTPS Vercel broker URLs', () {
    const valid = 'https://cryptaf-vault.vercel.app/vaultAssets';
    expect(parseUnifiedVaultEndpoint(valid).toString(), valid);
    for (final value in [
      '',
      'http://cryptaf-vault.vercel.app/vaultAssets',
      'https://cryptaf-vault.vercel.app:443/vaultAssets',
      'https://cryptaf-vault.vercel.app.evil.test/vaultAssets',
      'https://cryptaf-vault.vercel.app@evil.test/vaultAssets',
      'https://user@cryptaf-vault.vercel.app/vaultAssets',
      'https://cryptaf-vault.vercel.app/vaultAssets?x=1',
      'https://cryptaf-vault.vercel.app/vaultAssets#fragment',
      'https://cryptaf-vault.vercel.app/api/vault-assets',
    ]) {
      expect(() => parseUnifiedVaultEndpoint(value), throwsStateError);
    }
  });

  test('reserves the GCM tag inside the Cloudinary Free upload limit', () {
    expect(VaultBrokerClient.maxUploadCiphertextBytes, 10000000);
    expect(VaultBrokerClient.maxUploadPlaintextBytes, 9999984);
  });
}
