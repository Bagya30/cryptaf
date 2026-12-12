import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { CryptoService, bytesToBase64 } from '../services/cryptoService';
import { shareDecryptedFile } from '../services/decryptedFileExport';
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

function detectMimeType(fileName: string, fileType?: string): string {
  if (fileType && fileType.includes('/')) return fileType;
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'json') return 'application/json';
  if (ext === 'csv') return 'text/csv';
  if (ext === 'txt' || ext === 'md' || ext === 'log') return 'text/plain';
  return 'application/octet-stream';
}

export const FileViewScreen: React.FC<Props> = ({
  uid,
  file,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
  onBack,
}) => {
  const [legacyVaultPassword, setLegacyVaultPassword] = useState('');
  const [decryptedBytes, setDecryptedBytes] = useState<Uint8Array | null>(null);
  const [decryptedText, setDecryptedText] = useState<string | null>(null);
  const [imageDataUri, setImageDataUri] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [benchResult, setBenchResult] = useState<string | null>(null);
  const mounted = useRef(false);
  const sensitiveBytes = useRef<Uint8Array | null>(null);
  const sharing = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sensitiveBytes.current?.fill(0);
      sensitiveBytes.current = null;
    };
  }, []);

  const setPreviewBytes = (bytes: Uint8Array | null) => {
    sensitiveBytes.current?.fill(0);
    sensitiveBytes.current = bytes;
    setDecryptedBytes(bytes);
  };

  let encryption: ReturnType<typeof ownerFileEncryption> | undefined;
  try {
    encryption = ownerFileEncryption(file);
  } catch {
    // Invalid metadata can be reported after reloading the document.
  }
  const requiresLegacyPassword = encryption === 'legacyGcm' || encryption === 'legacyPasswordCbc';
  const cipherLabel = encryption === 'v2' || encryption === 'legacyGcm' ? 'AES-256-GCM' :
    encryption === 'plaintext' ? 'Unencrypted' : encryption ? 'Legacy CBC' : 'Unavailable';
  const mime = detectMimeType(file.fileName, file.fileType);
  const isImage = mime.startsWith('image/');
  const isText =
    mime.startsWith('text/') || mime === 'application/json';

  const handleDecrypt = async () => {
    if (busy || sharing.current) return;
    setBusy(true);
    setError('');
    setPreviewBytes(null);
    setDecryptedText(null);
    setImageDataUri(null);
    try {
      const record = await fetchActiveVaultFile(uid, file.id);
      if (!mounted.current) return;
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
      if (!mounted.current) {
        plainBytes.fill(0);
        return;
      }
      setLegacyVaultPassword('');
      setPreviewBytes(plainBytes);
      if (isImage) {
        setImageDataUri(`data:${mime};base64,${bytesToBase64(plainBytes)}`);
        setDecryptedText(null);
      } else if (isText) {
        setDecryptedText(new TextDecoder('utf-8', { fatal: false }).decode(plainBytes.subarray(0, 16_384)));
        setImageDataUri(null);
      } else {
        setImageDataUri(null);
        setDecryptedText(null);
      }
    } catch (err: unknown) {
      if (mounted.current) {
        setError(err instanceof Error ? err.message : 'Could not open this file.');
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const handleExport = () => {
    if (!decryptedBytes || sharing.current) return;
    Alert.alert(
      'Export decrypted file',
      'This creates an unencrypted copy for sharing. Apps you choose may retain their own copy.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          onPress: async () => {
            if (!mounted.current || sensitiveBytes.current !== decryptedBytes || sharing.current) return;
            sharing.current = true;
            try {
              await shareDecryptedFile(file.fileName, mime, decryptedBytes, () => mounted.current);
            } catch {
              if (mounted.current) Alert.alert('Export Failed', 'Could not share the decrypted file on this device.');
            } finally {
              sharing.current = false;
            }
          },
        },
      ]
    );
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
    <AnimatedBackground>
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.title} numberOfLines={1}>
          {file.fileName}
        </Text>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>
            {cipherLabel}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <Text style={styles.metaLine}>Category: {file.category}</Text>
          <Text style={styles.metaLine}>Type: {mime}</Text>
          <Text style={styles.metaLine}>Size: {file.sizeBytes} bytes</Text>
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

        {decryptedBytes !== null ? (
          <GlassContainer style={{ marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <Text style={styles.previewTitle}>Decrypted Preview</Text>
              <TouchableOpacity style={styles.exportBtn} onPress={handleExport}>
                <Ionicons name="download-outline" size={16} color={CryptafColors.gold} />
                <Text style={styles.exportText}>Export / Save</Text>
              </TouchableOpacity>
            </View>
            {imageDataUri ? (
              <Image
                source={{ uri: imageDataUri }}
                style={{ width: '100%', height: 280, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.4)' }}
                resizeMode="contain"
              />
            ) : decryptedText !== null ? (
              <Text selectable style={styles.previewText}>{decryptedText}</Text>
            ) : (
              <Text style={styles.previewText}>
                Decrypted {decryptedBytes.length} bytes ({mime}). Tap Export / Save to open in a compatible viewer.
              </Text>
            )}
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
    </AnimatedBackground>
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
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderColor: CryptafColors.goldBorder,
  },
  badgeText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 10,
  },
  exportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderColor: CryptafColors.goldBorder,
  },
  exportText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 12,
  },
});
