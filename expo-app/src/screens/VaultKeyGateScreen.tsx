import React, { useRef, useState } from 'react';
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
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { UserKeyBundle } from '../services/userKeyMigrationService';
import {
  enrollUserKeyBundle,
  generateVaultRecoveryPhrase,
  unlockUserRootKey,
  VaultKeyBundleAlreadyExistsError,
} from '../services/vaultKeySessionService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  existingBundle: UserKeyBundle | null;
  onUnlocked: (bundle: UserKeyBundle, rootDEKBase64: string) => void;
  onBack: () => void;
  onBundleConflict: () => void;
}

export const VaultKeyGateScreen: React.FC<Props> = ({
  uid,
  existingBundle,
  onUnlocked,
  onBack,
  onBundleConflict,
}) => {
  const [mode, setMode] = useState<'password' | 'recovery'>('password');
  const [secret, setSecret] = useState('');
  const [recoveryPhrase, setRecoveryPhrase] = useState<string | null>(null);
  const [savedOffline, setSavedOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const inProgress = useRef(false);

  const showRecoveryPhrase = () => {
    try {
      setRecoveryPhrase(generateVaultRecoveryPhrase());
    } catch {
      Alert.alert('Recovery Phrase Unavailable', 'Try generating your recovery phrase again.');
    }
  };

  const changeMode = (nextMode: 'password' | 'recovery') => {
    setMode(nextMode);
    setSecret('');
  };

  const handleAction = async () => {
    if (inProgress.current) return;

    const credential = mode === 'recovery' ? secret.trim() : secret;
    if (!credential.trim()) {
      Alert.alert('Required', mode === 'recovery'
        ? 'Enter your recovery phrase.'
        : 'Enter your vault passphrase.');
      return;
    }
    if (!existingBundle && credential.trim().length < 8) {
      Alert.alert('Weak Passphrase', 'Use at least 8 characters.');
      return;
    }

    inProgress.current = true;
    setBusy(true);
    try {
      if (existingBundle) {
        const rootDEK = await unlockUserRootKey(existingBundle, credential, mode);
        setSecret('');
        onUnlocked(existingBundle, rootDEK);
      } else if (recoveryPhrase && savedOffline) {
        const { bundle, rootDEKBase64 } = await enrollUserKeyBundle(
          uid, credential, recoveryPhrase, savedOffline
        );
        setSecret('');
        setRecoveryPhrase(null);
        setSavedOffline(false);
        onUnlocked(bundle, rootDEKBase64);
      }
    } catch (error) {
      if (error instanceof VaultKeyBundleAlreadyExistsError) {
        setSecret('');
        setRecoveryPhrase(null);
        setSavedOffline(false);
        onBundleConflict();
      } else {
        Alert.alert(
          'Vault Key Error',
          existingBundle
            ? 'Check your credentials and try unlocking again.'
            : 'Could not save your vault key. Check your connection and try again.'
        );
      }
    } finally {
      inProgress.current = false;
      setBusy(false);
    }
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <TouchableOpacity disabled={busy} onPress={onBack} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
            <Text style={styles.backText}>Back</Text>
          </TouchableOpacity>

          <GlassContainer>
            <View style={styles.iconWrap}>
              <Ionicons
                name="key-outline"
                size={42}
                color={CryptafColors.gold}
              />
            </View>
            <Text style={styles.title}>
              {existingBundle ? 'Unlock Vault Key' : 'Enroll Per-User Vault Key'}
            </Text>
            <Text style={styles.subtitle}>
              {existingBundle
                ? 'Use your vault passphrase or recovery phrase to unlock your vault key.'
                : 'Set a vault passphrase and save your recovery phrase so you can unlock your vault later.'}
            </Text>

            {existingBundle ? (
              <View style={styles.modeRow}>
                <TouchableOpacity
                  style={[
                    styles.modeChip,
                    mode === 'password' && styles.modeChipActive,
                  ]}
                  disabled={busy}
                  onPress={() => changeMode('password')}
                >
                  <Text style={styles.modeText}>Password</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modeChip,
                    mode === 'recovery' && styles.modeChipActive,
                  ]}
                  disabled={busy}
                  onPress={() => changeMode('recovery')}
                >
                  <Text style={styles.modeText}>Recovery Phrase</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <Text style={styles.label}>
              {mode === 'recovery' ? 'Recovery Phrase' : 'Vault Passphrase'}
            </Text>
            <TextInput
              style={styles.input}
              placeholder={
                mode === 'recovery'
                  ? 'Enter your recovery phrase'
                  : 'Minimum 8 characters'
              }
              placeholderTextColor={CryptafColors.textSubtle}
              secureTextEntry
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              value={secret}
              onChangeText={setSecret}
            />

            {!existingBundle && recoveryPhrase ? (
              <>
                <Text style={styles.label}>Recovery Phrase</Text>
                <Text style={styles.recoveryPhrase}>{recoveryPhrase}</Text>
                <Text style={styles.label}>
                  Write this down exactly as shown and keep it somewhere safe offline.
                </Text>
                <TouchableOpacity
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: savedOffline, disabled: busy }}
                  disabled={busy}
                  onPress={() => setSavedOffline((saved) => !saved)}
                  style={styles.acknowledgment}
                >
                  <Ionicons
                    name={savedOffline ? 'checkbox-outline' : 'square-outline'}
                    size={22}
                    color={CryptafColors.gold}
                    accessible={false}
                  />
                  <Text style={styles.modeText}>I saved my recovery phrase offline</Text>
                </TouchableOpacity>
              </>
            ) : null}

            {!existingBundle && !recoveryPhrase ? (
              <GradientButton text="Generate Recovery Phrase" onPressed={showRecoveryPhrase} />
            ) : (
              <GradientButton
                text={existingBundle ? 'Unlock Vault Key' : 'Enroll & Unlock'}
                isLoading={busy}
                onPressed={existingBundle || savedOffline ? handleAction : null}
              />
            )}
          </GlassContainer>
        </ScrollView>
      </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: 20, justifyContent: 'center' },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 16,
  },
  backText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 15,
  },
  iconWrap: { alignItems: 'center', marginBottom: 12 },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 22,
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 20,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  modeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
    alignItems: 'center',
  },
  modeChipActive: {
    borderColor: CryptafColors.gold,
    backgroundColor: CryptafColors.goldSoft,
  },
  modeText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 12,
  },
  label: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
    marginBottom: 6,
  },
  recoveryPhrase: {
    color: CryptafColors.white,
    fontSize: 16,
    fontFamily: CryptafFonts.semiBold,
    lineHeight: 24,
    paddingVertical: 12,
    marginBottom: 10,
  },
  acknowledgment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    marginBottom: 12,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    paddingHorizontal: 14,
    height: 48,
    marginBottom: 16,
  },
});
