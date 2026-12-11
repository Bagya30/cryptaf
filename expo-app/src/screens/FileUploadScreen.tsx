import React, { useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File as ExpoFile } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { CryptoService } from '../services/cryptoService';
import { getActiveStorageAdapter } from '../services/cloudinaryService';
import {
  BatchUploadItem,
  executeBatchEncryptedUpload,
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
  const [items, setItems] = useState<BatchUploadItem[]>([]);
  const [category, setCategory] = useState<CryptafCategory>('Documents');
  const [isInheritable, setIsInheritable] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [batchNomineeKey, setBatchNomineeKey] = useState<string | null>(null);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [succeededIds, setSucceededIds] = useState<Set<string>>(new Set());

  const handlePickFiles = async () => {
    if (uploading) return;
    try {
      const res = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (res.canceled || !res.assets) return;

      const picked: BatchUploadItem[] = [];
      for (let i = 0; i < res.assets.length; i++) {
        const a = res.assets[i];
        const fileHandle = new ExpoFile(a.uri);
        const bytes = await fileHandle.bytes();
        picked.push({
          localId: `${Date.now()}_${i}_${a.name}`,
          fileName: a.name,
          fileType: a.mimeType || 'application/octet-stream',
          bytes: new Uint8Array(bytes),
        });
      }
      setItems(picked);
      setSucceededIds(new Set());
      setBatchNomineeKey(null);
    } catch (err: any) {
      Alert.alert(
        'File Read Error',
        err?.message || 'Unable to read the selected document.'
      );
    }
  };

  const runBatchUpload = async (confirmedKey?: string) => {
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    setUploading(true);
    try {
      const outcome = await executeBatchEncryptedUpload({
        uid,
        items,
        alreadySucceededIds: succeededIds,
        category,
        ownerRootDEKBase64,
        isInheritable,
        nomineeOfflineKey: confirmedKey ?? batchNomineeKey ?? undefined,
        storage: getActiveStorageAdapter(),
      });

      setSucceededIds(new Set(outcome.succeededIds));
      if (
        outcome.definiteFailedIds.length === 0 &&
        outcome.uncertainIds.length === 0
      ) {
        Alert.alert(
          'Upload Complete',
          `${outcome.succeededIds.length} encrypted file(s) stored in emulator + synthetic storage.`
        );
        setItems([]);
        setBatchNomineeKey(null);
        onUploadComplete();
      } else {
        Alert.alert(
          'Partial Batch Result',
          `Succeeded: ${outcome.succeededIds.length}\nFailed: ${outcome.definiteFailedIds.length}\nUncertain: ${outcome.uncertainIds.length}\nTap Upload again to retry failed items with the same batch key.`
        );
      }
    } finally {
      setUploading(false);
    }
  };

  const handleStartUpload = () => {
    if (uploading) return;
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    if (items.length === 0) {
      Alert.alert('No Files', 'Select at least one file to encrypt and upload.');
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
    <ScrollView contentContainerStyle={styles.content}>
      <GlassContainer style={{ marginBottom: 16 }}>
        <Text style={styles.title}>Encrypted File Upload</Text>
        <Text style={styles.subtitle}>
          Client-side AES-256-GCM encryption (synthetic storage adapter +
          Firestore emulator).
        </Text>

        {!ownerRootDEKBase64 ? (
          <TouchableOpacity
            style={styles.unlockWarn}
            onPress={onRequireKeyUnlock}
          >
            <Ionicons name="key-outline" size={18} color={CryptafColors.gold} />
            <Text style={styles.unlockWarnText}>
              Vault Root Key locked — Tap to unlock before encrypting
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
            size={28}
            color={CryptafColors.gold}
          />
          <Text style={styles.pickBtnText}>
            {items.length > 0
              ? `${items.length} file(s) selected`
              : 'Select Documents to Encrypt'}
          </Text>
        </TouchableOpacity>

        <Text style={styles.label}>Category</Text>
        <View style={styles.catGrid}>
          {CryptafCategories.map((cat) => (
            <TouchableOpacity
              key={cat}
              disabled={uploading}
              style={[
                styles.catChip,
                category === cat && styles.catChipActive,
              ]}
              onPress={() => setCategory(cat)}
            >
              <Text
                style={[
                  styles.catText,
                  category === cat && styles.catTextActive,
                ]}
              >
                {cat}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.switchTitle}>Enable Nominee Inheritance</Text>
            <Text style={styles.switchSub}>
              Wraps DEK with a Nominee Offline Access Key before upload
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

        <GradientButton
          text="Encrypt & Upload"
          isLoading={uploading}
          onPressed={handleStartUpload}
        />
      </GlassContainer>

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
  content: { padding: 16 },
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
    borderStyle: 'dashed',
    borderColor: CryptafColors.goldBorder,
    borderRadius: 16,
    paddingVertical: 24,
    alignItems: 'center',
    gap: 8,
    marginBottom: 18,
  },
  pickBtnText: {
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
  catGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 },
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
