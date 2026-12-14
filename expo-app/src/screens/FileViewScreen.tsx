import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { IS_ACADEMIC_REVIEW } from '../config/firebase';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { CryptoService, bytesToBase64 } from '../services/cryptoService';
import { shareDecryptedFile } from '../services/decryptedFileExport';
import { getActiveStorageAdapter } from '../services/cloudinaryService';
import {
  VaultFileRecord,
  decryptVaultFileForOwner,
  fetchActiveVaultFile,
  ownerFileEncryption,
  updateVaultFileDetails,
  softDeleteVaultFile,
  FileDetailsChange,
} from '../services/vaultService';
import { CryptafCategories, CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  file: VaultFileRecord;
  ownerRootDEKBase64: string | null;
  onRequireKeyUnlock: () => void;
  onBack: () => void;
}

const crypto = new CryptoService();
const showBenchmark = __DEV__ && process.env.EXPO_PUBLIC_ENABLE_CRYPTO_BENCHMARK === 'true';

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
  file: initialFile,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
  onBack,
}) => {
  const [file, setFile] = useState(initialFile);
  const [dialog, setDialog] = useState<'rename' | 'move' | null>(null);
  const [newName, setNewName] = useState('');
  const [changing, setChanging] = useState(false);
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
  const requiresLegacyPassword = encryption === 'passwordV2' || encryption === 'legacyGcm' || encryption === 'legacyPasswordCbc';
  const cipherLabel = encryption === 'v2' || encryption === 'passwordV2' || encryption === 'legacyGcm' ? 'AES-256-GCM' :
    encryption === 'plaintext' ? 'Unencrypted' : encryption ? 'Legacy CBC' : 'Unavailable';
  const mime = detectMimeType(file.fileName, file.fileType);
  const isImage = mime.startsWith('image/');
  const isText =
    mime.startsWith('text/') || mime === 'application/json';

  const handleDecrypt = async () => {
    if (busy || changing || sharing.current) return;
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

  const brokerManaged = !!file.brokerAssetId || file.downloadUrl.startsWith('cryptaf-asset:');
  const canDelete = !brokerManaged || !IS_ACADEMIC_REVIEW;
  const actionsBusy = busy || changing;

  const changeDetails = async (change: FileDetailsChange) => {
    if (actionsBusy) return;
    setChanging(true);
    try {
      const updated = await updateVaultFileDetails(uid, file.id, change);
      if (mounted.current) {
        setFile(updated);
        setDialog(null);
      }
    } catch (err) {
      if (mounted.current) Alert.alert('File update failed', err instanceof Error ? err.message : 'Try again.');
    } finally {
      if (mounted.current) setChanging(false);
    }
  };

  const confirmDelete = () => Alert.alert('Delete File', 'Move this file to Trash?', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      if (actionsBusy || sharing.current) return;
      setChanging(true);
      try {
        await softDeleteVaultFile(uid, file.id, true);
        if (mounted.current) onBack();
      } catch (err) {
        if (mounted.current) Alert.alert('Could not move file to Trash', err instanceof Error ? err.message : 'Try again.');
      } finally {
        if (mounted.current) setChanging(false);
      }
    } },
  ]);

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
            <View style={styles.passwordSection}>
              <Text style={styles.previewTitle}>Vault Decryption Password</Text>
              <Text style={styles.metaLine}>Enter your vault password to decrypt this file locally.</Text>
              <TextInput
              accessibilityLabel="Vault Decryption Password"
              placeholder="Enter your vault password"
              placeholderTextColor={CryptafColors.textSecondary}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              style={styles.passwordInput}
              value={legacyVaultPassword}
              onChangeText={setLegacyVaultPassword}
              />
            </View>
          ) : null}
          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={{ height: 14 }} />
          <TouchableOpacity style={styles.decryptButton} disabled={actionsBusy} onPress={handleDecrypt}>
            <Text style={styles.decryptLabel}>
              {busy ? 'Opening…' : encryption === 'plaintext' ? 'View File' : 'Decrypt & View'}
            </Text>
          </TouchableOpacity>
        </GlassContainer>

        <GlassContainer style={{ marginBottom: 16 }}>
          <View style={styles.actions}>
            <TouchableOpacity disabled={actionsBusy || brokerManaged} onPress={() => { setNewName(file.fileName); setDialog('rename'); }}>
              <Text style={styles.actionLabel}>Rename</Text>
            </TouchableOpacity>
            <TouchableOpacity disabled={actionsBusy || brokerManaged} onPress={() => setDialog('move')}>
              <Text style={styles.actionLabel}>Move</Text>
            </TouchableOpacity>
            <TouchableOpacity disabled={actionsBusy || !canDelete} onPress={confirmDelete}>
              <Text style={[styles.actionLabel, { color: CryptafColors.danger }]}>Delete</Text>
            </TouchableOpacity>
            <TouchableOpacity disabled={actionsBusy || brokerManaged} onPress={() => void changeDetails({ kind: 'favorite' })}>
              <Text style={styles.actionLabel}>{file.favorite ? 'Remove Favourite' : 'Favourite'}</Text>
            </TouchableOpacity>
          </View>
          {brokerManaged ? <Text style={styles.metaLine}>This broker does not support Rename, Move or Favourite for this file. {!canDelete ? 'Delete is also unavailable in review mode.' : null}</Text> : null}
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

        {showBenchmark ? <GlassContainer>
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
        </GlassContainer> : null}
      </ScrollView>
      <Modal visible={dialog !== null} transparent animationType="fade" onRequestClose={() => { if (!changing) setDialog(null); }}>
        <View style={styles.dialogBackdrop}>
          <GlassContainer>
            <Text style={styles.previewTitle}>{dialog === 'rename' ? 'Rename File' : 'Move File'}</Text>
            {dialog === 'rename' ? (
              <>
                <TextInput accessibilityLabel="New file name" style={styles.passwordInput} value={newName} onChangeText={setNewName} maxLength={255} />
                <TouchableOpacity disabled={changing || !newName.trim()} onPress={() => void changeDetails({ kind: 'rename', name: newName })}>
                  <Text style={styles.actionLabel}>Save</Text>
                </TouchableOpacity>
              </>
            ) : CryptafCategories.map(category => (
              <TouchableOpacity disabled={changing || category === file.category} key={category} onPress={() => void changeDetails({ kind: 'move', category })}>
                <Text style={styles.actionLabel}>{category}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity disabled={changing} onPress={() => setDialog(null)}>
              <Text style={styles.actionLabel}>Cancel</Text>
            </TouchableOpacity>
          </GlassContainer>
        </View>
      </Modal>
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
  passwordSection: { marginTop: 14, borderWidth: 1, borderColor: CryptafColors.borderSubtle, borderRadius: 12, padding: 12 },
  decryptButton: { backgroundColor: CryptafColors.cyan, borderRadius: 12, padding: 13, alignItems: 'center' },
  decryptLabel: { color: CryptafColors.background, fontFamily: CryptafFonts.bold },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  actionLabel: { color: CryptafColors.gold, fontFamily: CryptafFonts.semiBold, paddingVertical: 8 },
  dialogBackdrop: { flex: 1, justifyContent: 'center', padding: 22, backgroundColor: 'rgba(0,0,0,0.75)' },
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
