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
import { changeVaultRootPassword } from '../services/personalSecurityService';
import { UserKeyBundle } from '../services/userKeyMigrationService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  keyBundle: UserKeyBundle | null;
  onBundleUpdated: (bundle: UserKeyBundle) => void;
  onBack: () => void;
}

export const SecuritySettingsScreen: React.FC<Props> = ({
  uid,
  keyBundle,
  onBundleUpdated,
  onBack,
}) => {
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [busy, setBusy] = useState(false);

  const handleChangeRootPassword = async () => {
    if (!keyBundle) {
      Alert.alert('Not Enrolled', 'Enroll your per-user Root Key first.');
      return;
    }
    if (newPw.length < 8) {
      Alert.alert('Weak Password', 'New password must be >= 8 characters.');
      return;
    }
    setBusy(true);
    try {
      const updated = await changeVaultRootPassword({
        uid,
        currentBundle: keyBundle,
        oldPassword: oldPw,
        newPassword: newPw,
      });
      onBundleUpdated(updated);
      setOldPw('');
      setNewPw('');
      Alert.alert('Success', 'Per-user Root DEK rewrapped with new password.');
    } catch (err: any) {
      Alert.alert('Rewrap Failed', err?.message || 'Incorrect old password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Security Settings</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer>
          <Text style={styles.title}>Change Vault Root Password</Text>
          <Text style={styles.subtitle}>
            Rewraps your per-user root DEK without re-encrypting every file.
          </Text>
          <TextInput
            style={styles.input}
            placeholder="Current Vault Passphrase"
            placeholderTextColor={CryptafColors.textSubtle}
            secureTextEntry
            value={oldPw}
            onChangeText={setOldPw}
          />
          <TextInput
            style={styles.input}
            placeholder="New Vault Passphrase (min 8 chars)"
            placeholderTextColor={CryptafColors.textSubtle}
            secureTextEntry
            value={newPw}
            onChangeText={setNewPw}
          />
          <GradientButton
            text="Rewrap Vault Root Key"
            isLoading={busy}
            onPressed={handleChangeRootPassword}
          />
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
    marginBottom: 12,
  },
});
