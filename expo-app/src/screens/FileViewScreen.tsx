import React, { useState } from 'react';
import {
  Alert,
  Image,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { File as ExpoFile, Paths } from 'expo-file-system';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { CryptoService, bytesToBase64 } from '../services/cryptoService';
import { getActiveStorageAdapter } from '../services/cloudinaryService';
import {
  VaultFileRecord,
  decryptVaultFileForOwner,
} from '../services/vaultService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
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
  file,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
  onBack,
}) => {
  const [decryptedBytes, setDecryptedBytes] = useState<Uint8Array | null>(null);
  const [decryptedText, setDecryptedText] = useState<string | null>(null);
  const [imageDataUri, setImageDataUri] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [benchResult, setBenchResult] = useState<string | null>(null);

  const mime = detectMimeType(file.fileName, file.fileType);
  const isImage = mime.startsWith('image/');
  const isText =
    mime.startsWith('text/') || mime === 'application/json';

  const handleDecrypt = async () => {
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    setBusy(true);
    setError('');
    try {
      const plainBytes = await decryptVaultFileForOwner({
        record: file,
        ownerRootDEKBase64,
        storage: getActiveStorageAdapter(),
      });
      setDecryptedBytes(plainBytes);
      if (isImage) {
        setImageDataUri(`data:${mime};base64,${bytesToBase64(plainBytes)}`);
        setDecryptedText(null);
      } else if (isText) {
        setDecryptedText(new TextDecoder('utf-8', { fatal: false }).decode(plainBytes));
        setImageDataUri(null);
      } else {
        setImageDataUri(null);
        setDecryptedText(null);
      }
    } catch (err: any) {
      setError(err?.message || 'Decryption failed (authentication mismatch).');
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    if (!decryptedBytes) return;
    try {
      const safeName = file.fileName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'vault_file';
      const outFile = new ExpoFile(Paths.cache, safeName);
      outFile.write(decryptedBytes);
      await Share.share({
        title: file.fileName,
        url: outFile.uri,
        message: `Decrypted Cryptaf file: ${file.fileName}`,
      });
    } catch (err: any) {
      Alert.alert('Export Failed', err?.message || String(err));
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
            {file.encryptionVersion === 2 ? 'AES-256-GCM' : 'LEGACY CBC'}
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

          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={{ height: 14 }} />
          <GradientButton
            text="Decrypt & View File"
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
