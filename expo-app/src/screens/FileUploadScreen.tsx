import React, { useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { readUploadBytes, removeOwnedUploadCacheFile } from '../services/uploadFileReader';
import { Ionicons } from '@expo/vector-icons';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { CryptoService } from '../services/cryptoService';
import { BrokerStorageAdapter, getActiveStorageAdapter } from '../services/cloudinaryService';
import { USE_FIREBASE_EMULATOR } from '../config/firebase';
import {
  BatchUploadItem,
  executeBatchEncryptedUpload,
  PersistentExpoFileStorageAdapter,
} from '../services/vaultService';
import {
  CryptafCategories,
  CryptafCategory,
  CryptafColors,
  CryptafFonts,
} from '../theme/cryptafTheme';

interface Props {
  uid: string;
  ownerRootDEKBase64: string | null;
  onRequireKeyUnlock: () => void;
  onUploadComplete: () => void;
}

const crypto = new CryptoService();

export const FileUploadScreen: React.FC<Props> = ({
  uid,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
  onUploadComplete,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [passwordMode, setPasswordMode] = useState(true);
  const [uploadPassword, setUploadPassword] = useState('');
  const [items, setItems] = useState<BatchUploadItem[]>([]);
  const [category, setCategory] = useState<CryptafCategory>('Documents');
  const [showCategories, setShowCategories] = useState(false);
  const [isInheritable, setIsInheritable] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadInFlight = useRef(false);
  const [batchNomineeKey, setBatchNomineeKey] = useState<string | null>(null);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [uncertainIds, setUncertainIds] = useState<Set<string>>(new Set());
  const [succeededIds, setSucceededIds] = useState<Set<string>>(new Set());

  const storageDescription = (() => {
    try {
      const adapter = getActiveStorageAdapter();
      const firestore = USE_FIREBASE_EMULATOR ? 'Firestore emulator' : 'Firebase Firestore';
      if (adapter instanceof BrokerStorageAdapter) return firestore + ' and Cloudinary via the upload broker';
      if (adapter instanceof PersistentExpoFileStorageAdapter) return firestore + ' and local device test storage';
      return firestore + ' and Cloudinary';
    } catch {
      return 'Upload storage is unavailable';
    }
  })();

  const handlePickFiles = async () => {
    if (uploadInFlight.current) return;
    const picked: BatchUploadItem[] = [];
    let cacheUris: string[] = [];
    try {
      const res = await DocumentPicker.getDocumentAsync({
        multiple: true,
        // Android Expo Go's DocumentPicker may copy into the host cache, outside
        // this project's filesystem scope. Keep its content grant and copy once ourselves.
        copyToCacheDirectory: Platform.OS !== 'android',
      });
      if (res.canceled || !res.assets) return;

      cacheUris = res.assets.map(asset => asset.uri);
      for (let i = 0; i < res.assets.length; i++) {
        const a = res.assets[i];
        const bytes = await readUploadBytes(a.uri);
        picked.push({
          localId: `${Date.now()}_${i}_${a.name}`,
          fileName: a.name,
          fileType: a.mimeType || 'application/octet-stream',
          bytes,
        });
      }
      setItems(picked);
      setSucceededIds(new Set());
      setUncertainIds(new Set());
      setBatchNomineeKey(null);
    } catch (err: any) {
      for (const item of picked) item.bytes.fill(0);
      Alert.alert(
        'File Read Error',
        err?.message || 'Unable to read the selected document.'
      );
    } finally {
      await Promise.all(cacheUris.map(removeOwnedUploadCacheFile));
    }
  };

  const runBatchUpload = async (confirmedKey?: string) => {
    if (uploadInFlight.current) return;
    if (!passwordMode && !ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    uploadInFlight.current = true;
    setUploading(true);
    try {
      // Paint the busy indicator before the password derivation uses the JS thread.
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const storage = getActiveStorageAdapter();
      const outcome = await executeBatchEncryptedUpload({
        uid,
        items,
        alreadySucceededIds: succeededIds,
        alreadyUncertainIds: uncertainIds,
        category,
        ownerRootDEKBase64: passwordMode ? undefined : ownerRootDEKBase64 ?? undefined,
        uploadPassword: passwordMode ? uploadPassword : undefined,
        isInheritable,
        nomineeOfflineKey: confirmedKey ?? batchNomineeKey ?? undefined,
        storage,
      });

      setSucceededIds(new Set(outcome.succeededIds));
      setUncertainIds(new Set(outcome.uncertainIds));
      for (const failure of outcome.failures) console.warn("[Vault upload] " + failure.message);
      if (
        outcome.definiteFailedIds.length === 0 &&
        outcome.uncertainIds.length === 0
      ) {
        Alert.alert(
          'Upload Complete',
          `${outcome.succeededIds.length} encrypted file(s) saved using ${storageDescription}.`
        );
        setItems([]);
        setUploadPassword('');
        setBatchNomineeKey(null);
        onUploadComplete();
      } else {
        Alert.alert(
          'Partial Batch Result',
          [
            'Succeeded: ' + outcome.succeededIds.length,
            'Failed: ' + outcome.definiteFailedIds.length,
            'Uncertain: ' + outcome.uncertainIds.length,
            ...outcome.failures.slice(0, 3).map(failure => 'File ' + failure.itemNumber + ': ' + failure.message),
            ...(outcome.uncertainIds.length ? ['Check the vault before reselecting uncertain files. They will not be retried in this batch.'] : []),
            ...(outcome.definiteFailedIds.length ? ['Tap Upload again to retry rejected files.'] : []),
          ].join('\n')
        );
      }
    } catch (err) {
      Alert.alert('Upload failed', err instanceof Error ? err.message : 'Could not upload the files.');
    } finally {
      uploadInFlight.current = false;
      setUploading(false);
    }
  };

  const handleStartUpload = () => {
    if (uploadInFlight.current) return;
    Keyboard.dismiss();
    setShowPassword(false);
    if (!passwordMode && !ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    if (items.length === 0) {
      Alert.alert('No Files', 'Select at least one file to encrypt and upload.');
      return;
    }
    if (passwordMode && (uploadPassword.length < 12 || uploadPassword.length > 256 || !uploadPassword.trim())) {
      Alert.alert('Vault Encryption Password', 'Enter a strong password of at least 12 characters.');
      return;
    }
    if (isInheritable && !batchNomineeKey) {
      const key = crypto.generateOfflineNomineeKey();
      setBatchNomineeKey(key);
      setShowKeyModal(true);
      return;
    }
    runBatchUpload();
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <View style={styles.form}>
        <Text accessibilityRole="header" style={styles.title}>Secure your documents</Text>
        <Text style={styles.subtitle}>Files are encrypted on your device before upload.</Text>

        {!passwordMode && !ownerRootDEKBase64 ? (
          <TouchableOpacity
            style={styles.unlockWarn}
            onPress={onRequireKeyUnlock}
          >
            <Ionicons name="key-outline" size={18} color={CryptafColors.gold} />
            <Text style={styles.unlockWarnText}>
              Unlock your vault to encrypt new uploads
            </Text>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={[styles.pickBtn, uploading && { opacity: 0.5 }]}
          disabled={uploading}
          onPress={handlePickFiles}
        >
          <Ionicons
            name="cloud-upload-outline"
            size={52}
            color={CryptafColors.gold}
          />
          <Text style={styles.pickBtnText}>
            {items.length > 0
              ? `${items.length} files selected`
              : 'Tap to select files (Bulk Upload)'}
          </Text>
        </TouchableOpacity>

        {items.length > 0 && (
          <>
            <Text style={styles.label}>Selected Files</Text>
            <View style={styles.fileList}>
              {items.map(item => (
                <View key={item.localId} style={styles.fileRow}>
                  <Ionicons name="document-outline" size={17} color={CryptafColors.gold} />
                  <Text numberOfLines={1} style={styles.selectedFile}>{item.fileName}</Text>
                  <Text style={styles.fileStatus}>
                    {succeededIds.has(item.localId) ? 'Completed' : uncertainIds.has(item.localId) ? 'Check vault' : 'Pending'}
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
        <Text style={styles.label}>Category</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={'Category: ' + category}
          accessibilityState={{ expanded: showCategories, disabled: uploading }}
          disabled={uploading}
          style={[styles.catChip, styles.selector]}
          onPress={() => setShowCategories(!showCategories)}
        >
          <Text style={styles.catText}>{category}</Text>
          <Ionicons name="chevron-down" size={18} color={CryptafColors.gold} />
        </TouchableOpacity>
        {showCategories && (
          <View style={styles.catGrid}>
            {CryptafCategories.map((cat) => (
              <TouchableOpacity
                key={cat} disabled={uploading}
                accessibilityRole="button" accessibilityState={{ selected: category === cat }}
                style={[styles.categoryOption, category === cat && styles.catChipActive]}
                onPress={() => { setCategory(cat); setShowCategories(false); }}
              >
                <Text style={[styles.catText, category === cat && styles.catTextActive]}>{cat}</Text>
                {category === cat && <Ionicons name="checkmark" size={18} color={CryptafColors.gold} />}
              </TouchableOpacity>
            ))}
          </View>
        )}

        <View style={styles.switchRow}>
          <View style={styles.toggleText}>
            <Text style={styles.switchTitle}>Zero Knowledge Encrypted</Text>
            <Text style={styles.switchSub}>Required for secure uploads.</Text>
          </View>
          <Switch accessibilityLabel="Zero Knowledge Encrypted" value disabled />
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.switchTitle}>Allow Nominee Auto-Inheritance</Text>
            <Text style={styles.switchSub}>
              Save the nominee access key when prompted.
            </Text>
          </View>
          <Switch
            value={isInheritable}
            disabled={uploading}
            onValueChange={setIsInheritable}
            trackColor={{
              false: 'rgba(255,255,255,0.15)',
              true: CryptafColors.gold,
            }}
          />
        </View>

        {passwordMode && (
          <>
            <Text style={styles.label}>Vault Encryption Password</Text>
            <View style={styles.passwordField}>
              <TextInput
                accessibilityLabel="Vault Encryption Password"
                placeholder="Enter your vault password"
                placeholderTextColor={CryptafColors.textMuted}
                secureTextEntry={!showPassword} autoCapitalize="none" autoCorrect={false} maxLength={256}
                style={styles.passwordInput}
                value={uploadPassword} editable={!uploading}
                onChangeText={setUploadPassword}
                onBlur={() => setShowPassword(false)}
              />
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                style={styles.eyeButton}
                onPress={() => setShowPassword(!showPassword)}
              >
                <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={21} color={CryptafColors.gold} />
              </TouchableOpacity>
            </View>
            <Text style={styles.passwordWarning}>Keep this password. It cannot be recovered.</Text>
          </>
        )}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ expanded: showAdvanced }}
          disabled={uploading}
          style={styles.advanced}
          onPress={() => setShowAdvanced(!showAdvanced)}
        >
          <Text style={styles.switchSub}>Advanced upload options</Text>
          <Ionicons name={showAdvanced ? 'chevron-up' : 'chevron-down'} size={16} color={CryptafColors.textMuted} />
        </TouchableOpacity>
        {showAdvanced && (
          <TouchableOpacity style={styles.advancedChoice} disabled={uploading} onPress={() => {
            setUploadPassword('');
            setShowPassword(false);
            setPasswordMode(!passwordMode);
          }}>
            <Text style={styles.catText}>{passwordMode ? 'Use account vault key instead' : 'Use a file password instead'}</Text>
          </TouchableOpacity>
        )}
        <GradientButton
          text="Encrypt & Upload"
          isLoading={uploading}
          onPressed={items.length ? handleStartUpload : null}
        />
      </View>

      <Modal visible={showKeyModal} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <GlassContainer>
            <Text style={styles.modalTitle}>Save Nominee Offline Key</Text>
            <Text style={styles.modalDesc}>
              Confirm you have saved this key offline before uploading
              inheritable files:
            </Text>
            <View style={styles.keyBox}>
              <Text style={styles.keyText}>{batchNomineeKey}</Text>
            </View>
            <GradientButton
              text="I Have Saved This Key — Upload"
              onPressed={() => {
                setShowKeyModal(false);
                if (batchNomineeKey) {
                  runBatchUpload(batchNomineeKey);
                }
              }}
            />
            <TouchableOpacity
              style={styles.cancelLink}
              onPress={() => {
                setShowKeyModal(false);
                setBatchNomineeKey(null);
              }}
            >
              <Text style={styles.cancelText}>Cancel Upload</Text>
            </TouchableOpacity>
          </GlassContainer>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 18, paddingBottom: 32 },
  form: { width: '100%', maxWidth: 640, alignSelf: 'center' },
  fileList: { borderWidth: 1, borderColor: CryptafColors.borderSubtle, borderRadius: 12, marginBottom: 18, paddingHorizontal: 12 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 42 },
  selectedFile: { flex: 1, minWidth: 0, color: CryptafColors.white, fontFamily: CryptafFonts.medium },
  fileStatus: { flexShrink: 0, color: CryptafColors.textMuted, fontSize: 12 },
  selector: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  passwordField: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: CryptafColors.borderSubtle, backgroundColor: 'rgba(255,255,255,0.04)' },
  passwordInput: { flex: 1, minWidth: 0, minHeight: 52, paddingHorizontal: 14, color: CryptafColors.white, fontFamily: CryptafFonts.regular },
  eyeButton: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  passwordWarning: { color: CryptafColors.textSecondary, fontSize: 12, marginTop: 6 },
  advanced: { flexDirection: 'row', gap: 8, alignItems: 'center', minHeight: 44, marginVertical: 6 },
  advancedChoice: { minHeight: 44, justifyContent: 'center', marginBottom: 8 },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 20,
    marginBottom: 6,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    marginBottom: 16,
  },
  unlockWarn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderColor: CryptafColors.gold,
    marginBottom: 14,
  },
  unlockWarnText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 12,
    flex: 1,
  },
  pickBtn: {
    borderWidth: 1.5,
    borderColor: CryptafColors.goldBorder,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 16,
    paddingVertical: 24,
    alignItems: 'center',
    gap: 8,
    marginBottom: 18,
  },
  pickBtnText: {
    textAlign: 'center',
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  label: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
    marginBottom: 8,
  },
  catGrid: { borderRadius: 12, borderWidth: 1, borderColor: CryptafColors.borderSubtle, marginBottom: 12, overflow: 'hidden' },
  categoryOption: { minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
  },
  catChipActive: {
    borderColor: CryptafColors.gold,
    backgroundColor: CryptafColors.goldSoft,
  },
  catText: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.medium,
    fontSize: 12,
  },
  catTextActive: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
  },
  toggleText: { flex: 1, minWidth: 0, paddingRight: 10 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 20,
  },
  switchTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  switchSub: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    padding: 20,
  },
  modalTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalDesc: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 16,
  },
  keyBox: {
    backgroundColor: CryptafColors.goldSoft,
    borderColor: CryptafColors.gold,
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    marginBottom: 18,
    alignItems: 'center',
  },
  keyText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
    letterSpacing: 1.5,
  },
  cancelLink: { marginTop: 14, alignItems: 'center' },
  cancelText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
  },
});
