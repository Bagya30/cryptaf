import React, { useState } from 'react';
import {
  Alert,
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
import { loadNomineePortalFiles, openNomineePortalFile } from '../services/emergencyNomineeService';
import { VaultFileRecord } from '../services/vaultService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  nomineeUid: string;
  nomineeEmail: string;
  emailVerified: boolean;
  onBack: () => void;
}

export const NomineePortalScreen: React.FC<Props> = ({
  nomineeUid,
  nomineeEmail,
  emailVerified,
  onBack,
}) => {
  const [ownerUid, setOwnerUid] = useState('');
  const [offlineKey, setOfflineKey] = useState('');
  const [loadedOwnerUid, setLoadedOwnerUid] = useState('');
  const [files, setFiles] = useState<VaultFileRecord[]>([]);
  const [decryptedText, setDecryptedText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleLoadInheritance = async () => {
    if (!ownerUid.trim()) {
      Alert.alert('Required', 'Enter the Vault Owner UID.');
      return;
    }
    setBusy(true);
    setDecryptedText(null);
    const owner = ownerUid.trim();
    try {
      const list = await loadNomineePortalFiles({
        ownerUid: owner,
        nomineeUid,
        nomineeEmail,
        emailVerified,
      });
      setLoadedOwnerUid(owner);
      setFiles(list);
      if (list.length === 0) {
        Alert.alert('No Files', 'No inheritable files found for this vault.');
      }
    } catch (err: any) {
      setFiles([]);
      Alert.alert('Access Denied', err?.message || 'Unable to access vault.');
    } finally {
      setBusy(false);
    }
  };

  const handleDecryptFile = async (file: VaultFileRecord) => {
    if (!offlineKey.trim()) {
      Alert.alert('Key Required', 'Enter the Nominee Offline Access Key.');
      return;
    }
    if (!loadedOwnerUid || busy) return;
    setDecryptedText(null);
    try {
      const plain = await openNomineePortalFile({
        ownerUid: loadedOwnerUid,
        nomineeUid,
        fileId: file.id,
        offlineKey: offlineKey.trim(),
      });
      const text = new TextDecoder('utf-8', { fatal: false }).decode(
        plain.slice(0, 2000)
      );
      setDecryptedText(`${file.fileName}:\n${text}`);
    } catch (err: any) {
      Alert.alert('Decryption Failed', err?.message || 'Invalid Offline Key.');
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.title}>Nominee Portal</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <Text style={styles.label}>Vault Owner UID</Text>
          <TextInput
            style={styles.input}
            placeholder="Paste owner UID"
            placeholderTextColor={CryptafColors.textSubtle}
            value={ownerUid}
            onChangeText={setOwnerUid}
          />
          <Text style={styles.label}>Nominee Offline Access Key</Text>
          <TextInput
            style={styles.input}
            placeholder="12-character offline key"
            placeholderTextColor={CryptafColors.textSubtle}
            value={offlineKey}
            onChangeText={setOfflineKey}
          />
          <GradientButton
            text="Verify & Load Inherited Files"
            isLoading={busy}
            onPressed={handleLoadInheritance}
          />
        </GlassContainer>

        {files.map((f) => (
          <TouchableOpacity
            key={f.id}
            style={styles.fileCard}
            onPress={() => handleDecryptFile(f)}
          >
            <Ionicons
              name="document-lock-outline"
              size={22}
              color={CryptafColors.gold}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.fileName}>{f.fileName}</Text>
              <Text style={styles.fileMeta}>{f.category} • Tap to decrypt</Text>
            </View>
          </TouchableOpacity>
        ))}

        {decryptedText ? (
          <GlassContainer style={{ marginTop: 12 }}>
            <Text style={styles.decTitle}>Decrypted Inherited Content</Text>
            <Text style={styles.decBody}>{decryptedText}</Text>
          </GlassContainer>
        ) : null}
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
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  content: { padding: 16 },
  label: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
    marginBottom: 6,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    paddingHorizontal: 14,
    height: 46,
    marginBottom: 14,
  },
  fileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: CryptafColors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CryptafColors.goldSoft,
    padding: 14,
    marginBottom: 10,
  },
  fileName: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  fileMeta: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
  },
  decTitle: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
    marginBottom: 8,
  },
  decBody: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
  },
});
