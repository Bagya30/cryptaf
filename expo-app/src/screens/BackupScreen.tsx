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
import {
  EncryptedBackupPayload,
  exportEncryptedBackup,
  fetchExpiryDocs,
  fetchPasswords,
  fetchSecureNotes,
  restoreEncryptedBackup,
} from '../services/personalSecurityService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

export const BackupScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [backupPassword, setBackupPassword] = useState('');
  const [exportedJson, setExportedJson] = useState('');
  const [busy, setBusy] = useState(false);

  const handleExport = async () => {
    if (backupPassword.length < 8) {
      Alert.alert('Weak Password', 'Backup password must be >= 8 chars.');
      return;
    }
    setBusy(true);
    try {
      const [passwords, notes, expiry] = await Promise.all([
        fetchPasswords(uid),
        fetchSecureNotes(uid),
        fetchExpiryDocs(uid),
      ]);
      const payload = await exportEncryptedBackup(
        { uid, exportedAt: new Date().toISOString(), passwords, notes, expiry },
        backupPassword
      );
      setExportedJson(JSON.stringify(payload, null, 2));
      Alert.alert('Backup Created', 'AES-256-GCM encrypted backup generated.');
    } catch (err: any) {
      Alert.alert('Export Failed', err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRestore = async () => {
    if (!exportedJson.trim() || !backupPassword) {
      Alert.alert('Required', 'Paste backup JSON and enter backup password.');
      return;
    }
    try {
      const parsed = JSON.parse(exportedJson) as EncryptedBackupPayload;
      const restored = await restoreEncryptedBackup(parsed, backupPassword);
      Alert.alert(
        'Backup Verified',
        `Restored snapshot for UID ${String(restored.uid || '')}.`
      );
    } catch (err: any) {
      Alert.alert('Restore Failed', err?.message || 'Invalid key or tampered backup.');
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Backup &amp; Recovery</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <Text style={styles.title}>Encrypted Vault Backup</Text>
          <Text style={styles.subtitle}>
            Uses PBKDF2 v2 (100k) + AES-256-GCM (never MASTER_APP_KEY).
          </Text>
          <TextInput
            style={styles.input}
            placeholder="Backup Passphrase (min 8 chars)"
            placeholderTextColor={CryptafColors.textSubtle}
            secureTextEntry
            value={backupPassword}
            onChangeText={setBackupPassword}
          />
          <GradientButton
            text="Generate Encrypted Backup"
            isLoading={busy}
            onPressed={handleExport}
          />
        </GlassContainer>

        {exportedJson ? (
          <GlassContainer>
            <Text style={styles.title}>Encrypted Backup Payload</Text>
            <TextInput
              style={styles.jsonBox}
              multiline
              value={exportedJson}
              onChangeText={setExportedJson}
            />
            <GradientButton
              text="Verify / Test Restore"
              onPressed={handleVerifyRestore}
            />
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
  headerTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  content: { padding: 16 },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 16,
    marginBottom: 6,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    marginBottom: 14,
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
  jsonBox: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderRadius: 10,
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
    padding: 10,
    maxHeight: 160,
    marginBottom: 14,
  },
});
