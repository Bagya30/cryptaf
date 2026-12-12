import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { CryptoService } from '../services/cryptoService';
import { getActiveStorageAdapter } from '../services/cloudinaryService';
import {
  VaultFileRecord,
  decryptVaultFileForOwner,
  fetchActiveVaultFile,
  ownerFileEncryption,
} from '../services/vaultService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  file: VaultFileRecord;
  ownerRootDEKBase64: string | null;
  onRequireKeyUnlock: () => void;
  onBack: () => void;
}

const crypto = new CryptoService();

export const FileViewScreen: React.FC<Props> = ({
  uid,
  file,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
  onBack,
}) => {
  const [decryptedPreview, setDecryptedPreview] = useState<string | null>(null);
  const [legacyVaultPassword, setLegacyVaultPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [benchResult, setBenchResult] = useState<string | null>(null);

  let encryption: ReturnType<typeof ownerFileEncryption> | undefined;
  try {
    encryption = ownerFileEncryption(file);
  } catch {
    // Invalid metadata can be reported after reloading the document.
  }
  const requiresLegacyPassword = encryption === 'legacyGcm' || encryption === 'legacyPasswordCbc';
  const handleDecrypt = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    setDecryptedPreview(null);
    try {
      const record = await fetchActiveVaultFile(uid, file.id);
      const mode = ownerFileEncryption(record);
      if ((mode === 'v2' || mode === 'legacyRootCbc') && !ownerRootDEKBase64) {
        onRequireKeyUnlock();
        return;
      }
      const plainBytes = await decryptVaultFileForOwner({
        record,
        ownerRootDEKBase64,
        legacyVaultPassword,
        storage: getActiveStorageAdapter(),
      });
      const text = new TextDecoder('utf-8', { fatal: false }).decode(
        plainBytes.slice(0, 2000)
      );
      setLegacyVaultPassword('');
      setDecryptedPreview(text || `[Binary payload: ${plainBytes.length} bytes]`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not open this file.');
    } finally {
      setBusy(false);
    }
  };

  const handleHermesBenchmark = async () => {
    const t0 = Date.now();
    await crypto.deriveKeyV2('HermesBenchPass!', 'HermesSalt');
    const pbkdfMs = Date.now() - t0;

    const dek = crypto.generateDEK();
    const payload = new Uint8Array(1024 * 1024);
    const t1 = Date.now();
    const env = crypto.encryptFileGCM(payload, dek);
    crypto.decryptFileGCM(env.ciphertext, dek, env.ivBase64);
    const gcmMs = Date.now() - t1;

    setBenchResult(
      `Hermes Device Benchmark:\n• PBKDF2-SHA256 (100k): ${pbkdfMs} ms\n• AES-256-GCM 1MB roundtrip: ${gcmMs} ms`
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.title} numberOfLines={1}>
          {file.fileName}
        </Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <Text style={styles.metaLine}>Category: {file.category}</Text>
          <Text style={styles.metaLine}>Size: {file.sizeBytes} bytes</Text>
          <Text style={styles.metaLine}>
            Cipher: {encryption === 'v2' || encryption === 'legacyGcm' ? 'AES-256-GCM' :
              encryption === 'plaintext' ? 'Unencrypted' : encryption ? 'Legacy CBC' : 'Unavailable'}
          </Text>
          <Text style={styles.metaLine}>
            Inheritable: {file.isInheritable ? 'Yes' : 'Owner Only'}
          </Text>

          {requiresLegacyPassword ? (
            <TextInput
              accessibilityLabel="Original file password"
              placeholder="Original file password"
              placeholderTextColor={CryptafColors.textSecondary}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              style={styles.passwordInput}
              value={legacyVaultPassword}
              onChangeText={setLegacyVaultPassword}
            />
          ) : null}
          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={{ height: 14 }} />
          <GradientButton
            text={encryption === 'plaintext' ? 'View File' : 'Decrypt & View File'}
            isLoading={busy}
            onPressed={handleDecrypt}
          />
        </GlassContainer>

        {decryptedPreview !== null ? (
          <GlassContainer style={{ marginBottom: 16 }}>
            <Text style={styles.previewTitle}>Decrypted Content Preview</Text>
            <Text style={styles.previewText}>{decryptedPreview}</Text>
          </GlassContainer>
        ) : null}

        <GlassContainer>
          <Text style={styles.previewTitle}>On-Device Hermes Benchmark</Text>
          <TouchableOpacity
            style={styles.benchBtn}
            onPress={handleHermesBenchmark}
          >
            <Text style={styles.benchBtnText}>Run Crypto Benchmark</Text>
          </TouchableOpacity>
          {benchResult ? (
            <Text style={styles.benchResult}>{benchResult}</Text>
          ) : null}
        </GlassContainer>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: CryptafColors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
  },
  backBtn: { padding: 4 },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 17,
    flex: 1,
    textAlign: 'center',
  },
  content: { padding: 16 },
  metaLine: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    marginBottom: 6,
  },
  passwordInput: {
    color: CryptafColors.white,
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginTop: 8,
  },
  errorText: {
    color: CryptafColors.danger,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
    marginTop: 10,
  },
  previewTitle: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
    marginBottom: 10,
  },
  previewText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    lineHeight: 20,
  },
  benchBtn: {
    borderWidth: 1,
    borderColor: CryptafColors.cyan,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  benchBtnText: {
    color: CryptafColors.cyan,
    fontFamily: CryptafFonts.bold,
    fontSize: 13,
  },
  benchResult: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    marginTop: 10,
    lineHeight: 18,
  },
});
