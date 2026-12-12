import React, { useEffect, useRef, useState } from 'react';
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
  canChangeVaultCredentials,
  changeVaultRootPassword,
  fetchUserKeyBundle,
  generateVaultRecoveryPhrase,
  rotateVaultRecoveryPhrase,
  VaultKeyBundleConflictError,
  VaultKeyCutoverPendingError,
} from '../services/vaultKeySessionService';
import { UserKeyBundle } from '../services/userKeyMigrationService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  keyBundle: UserKeyBundle | null;
  onBundleUpdated: (bundle: UserKeyBundle) => void;
  onBack: () => void;
}

type RecoveryDraft = { bundle: UserKeyBundle; phrase: string };
type Action = 'password' | 'prepareRecovery' | 'rotateRecovery';

export const SecuritySettingsScreen: React.FC<Props> = ({
  uid,
  keyBundle,
  onBundleUpdated,
  onBack,
}) => {
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [busy, setBusy] = useState<Action | null>(null);
  const [recovery, setRecovery] = useState<RecoveryDraft | null>(null);
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [savedOffline, setSavedOffline] = useState(false);
  const mounted = useRef(false);
  const inProgress = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const clearRecovery = () => {
    setRecovery(null);
    setRecoveryPassword('');
    setSavedOffline(false);
  };

  const runAction = async (action: Action, perform: () => Promise<void>) => {
    if (inProgress.current) return;
    inProgress.current = true;
    setBusy(action);
    try {
      await perform();
    } finally {
      inProgress.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  const handleChangeRootPassword = () => runAction('password', async () => {
    try {
      if (!await canChangeVaultCredentials(uid)) throw new VaultKeyCutoverPendingError();
      const current = await fetchUserKeyBundle(uid);
      if (current.state !== 'ready') {
        throw new Error('Vault key unavailable.');
      }
      const updated = await changeVaultRootPassword({
        uid,
        currentBundle: current.bundle,
        oldPassword: oldPw,
        newPassword: newPw,
      });
      if (!mounted.current) return;
      onBundleUpdated(updated);
      setOldPw('');
      setNewPw('');
      Alert.alert('Vault Passphrase Updated', 'Your encrypted data and recovery phrase are unchanged.');
    } catch (error) {
      if (!mounted.current) return;
      Alert.alert(
        'Could Not Update Passphrase',
        error instanceof VaultKeyCutoverPendingError ? error.message :
        error instanceof VaultKeyBundleConflictError
          ? 'The vault key changed on another device. Try again.'
          : 'Check your current passphrase and connection and try again.'
      );
    }
  });

  const prepareRecovery = () => runAction('prepareRecovery', async () => {
    try {
      if (!await canChangeVaultCredentials(uid)) throw new VaultKeyCutoverPendingError();
      const current = await fetchUserKeyBundle(uid);
      if (current.state !== 'ready') {
        throw new Error('Vault key unavailable.');
      }
      if (!mounted.current) return;
      setRecovery({ bundle: current.bundle, phrase: generateVaultRecoveryPhrase() });
    } catch (error) {
      if (mounted.current) {
        Alert.alert('Recovery Phrase Unavailable', error instanceof VaultKeyCutoverPendingError
          ? error.message : 'Check your connection and try again.');
      }
    }
  });

  const confirmRecovery = () => {
    if (!recovery || !savedOffline || !recoveryPassword.trim()) return;

    return runAction('rotateRecovery', async () => {
      try {
        const updated = await rotateVaultRecoveryPhrase({
          uid,
          expectedBundle: recovery.bundle,
          masterPassword: recoveryPassword,
          newRecoveryPhrase: recovery.phrase,
          savedOffline,
        });
        if (!mounted.current) return;
        onBundleUpdated(updated);
        Alert.alert('Recovery Phrase Replaced', 'Your passphrase and encrypted data are unchanged.');
      } catch (error) {
        if (!mounted.current) return;
        Alert.alert(
          'Could Not Confirm Replacement',
          error instanceof VaultKeyCutoverPendingError ? error.message :
          error instanceof VaultKeyBundleConflictError
            ? 'The vault key changed on another device. Verify your current recovery phrase before starting again.'
            : 'Keep both phrases until you verify which one opens your vault. Check your passphrase and connection before trying again.'
        );
      } finally {
        if (mounted.current) clearRecovery();
      }
    });
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity disabled={busy !== null} onPress={onBack} style={{ padding: 4 }}>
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
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy && !recovery}
            value={oldPw}
            onChangeText={setOldPw}
          />
          <TextInput
            style={styles.input}
            placeholder="New Vault Passphrase (min 8 chars)"
            placeholderTextColor={CryptafColors.textSubtle}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy && !recovery}
            value={newPw}
            onChangeText={setNewPw}
          />
          <GradientButton
            text="Rewrap Vault Root Key"
            isLoading={busy === 'password'}
            onPressed={!busy && !recovery && keyBundle && oldPw.trim() && newPw.trim().length >= 8
              ? handleChangeRootPassword
              : null}
          />
        </GlassContainer>
        <View style={styles.recoveryPanel}>
          <GlassContainer>
            <Text style={styles.title}>Replace Recovery Phrase</Text>
            <Text style={styles.subtitle}>
              Use your current vault passphrase to replace the phrase. The vault key and encrypted data stay the same.
            </Text>
            {recovery ? (
              <>
                <Text style={styles.phrase}>{recovery.phrase}</Text>
                <Text style={styles.subtitle}>
                  Save this phrase offline exactly as shown. Keep the old phrase until you confirm the new one opens your vault.
                </Text>
                <TouchableOpacity
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: savedOffline, disabled: busy !== null }}
                  disabled={busy !== null}
                  onPress={() => setSavedOffline((saved) => !saved)}
                  style={styles.checkbox}
                >
                  <Ionicons
                    name={savedOffline ? 'checkbox-outline' : 'square-outline'}
                    size={22}
                    color={CryptafColors.gold}
                    accessible={false}
                  />
                  <Text style={styles.checkboxText}>I saved the new phrase offline</Text>
                </TouchableOpacity>
                <TextInput
                  style={styles.input}
                  placeholder="Current Vault Passphrase"
                  placeholderTextColor={CryptafColors.textSubtle}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!busy}
                  value={recoveryPassword}
                  onChangeText={setRecoveryPassword}
                />
                <GradientButton
                  text="Replace Recovery Phrase"
                  isLoading={busy === 'rotateRecovery'}
                  onPressed={!busy && savedOffline && recoveryPassword.trim() ? confirmRecovery : null}
                />
                <TouchableOpacity
                  accessibilityRole="button"
                  disabled={busy !== null}
                  onPress={clearRecovery}
                  style={styles.cancel}
                >
                  <Text style={styles.checkboxText}>Cancel</Text>
                </TouchableOpacity>
              </>
            ) : (
              <GradientButton
                text="Generate New Phrase"
                isLoading={busy === 'prepareRecovery'}
                onPressed={!busy && keyBundle ? prepareRecovery : null}
              />
            )}
          </GlassContainer>
        </View>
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
  recoveryPanel: { marginTop: 16 },
  phrase: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 16,
    marginBottom: 12,
  },
  checkbox: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  checkboxText: { color: CryptafColors.white, fontFamily: CryptafFonts.regular },
  cancel: { alignItems: 'center', padding: 12 },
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
