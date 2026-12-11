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
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { UserKeyBundle } from '../services/userKeyMigrationService';
import {
  enrollUserKeyBundle,
  unlockUserRootKey,
} from '../services/vaultKeySessionService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  existingBundle: UserKeyBundle | null;
  onUnlocked: (bundle: UserKeyBundle, rootDEKBase64: string) => void;
  onBack: () => void;
}

export const VaultKeyGateScreen: React.FC<Props> = ({
  uid,
  existingBundle,
  onUnlocked,
  onBack,
}) => {
  const [mode, setMode] = useState<'password' | 'recovery'>('password');
  const [secret, setSecret] = useState('');
  const [recoveryPhrase, setRecoveryPhrase] = useState(
    'vault anchor shield legacy cipher token'
  );
  const [busy, setBusy] = useState(false);

  const handleAction = async () => {
    if (!secret.trim()) {
      Alert.alert('Required', 'Please enter your vault key passphrase.');
      return;
    }
    setBusy(true);
    try {
      if (!existingBundle) {
        if (secret.trim().length < 8) {
          Alert.alert('Weak Passphrase', 'Use at least 8 characters.');
          setBusy(false);
          return;
        }
        const { bundle, rootDEKBase64 } = await enrollUserKeyBundle(
          uid,
          secret.trim(),
          recoveryPhrase.trim()
        );
        onUnlocked(bundle, rootDEKBase64);
      } else {
        const rootDEK = await unlockUserRootKey(
          existingBundle,
          secret.trim(),
          mode
        );
        onUnlocked(existingBundle, rootDEK);
      }
    } catch (err: any) {
      Alert.alert('Key Error', err?.message || 'Failed to unlock vault key.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <TouchableOpacity onPress={onBack} style={styles.backBtn}>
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
                ? 'Unwrap your per-user AES-256 root DEK using PBKDF2-HMAC-SHA256.'
                : 'Generate a per-user 256-bit root DEK wrapped by your vault password and recovery phrase (no shared MASTER_APP_KEY).'}
            </Text>

            {existingBundle ? (
              <View style={styles.modeRow}>
                <TouchableOpacity
                  style={[
                    styles.modeChip,
                    mode === 'password' && styles.modeChipActive,
                  ]}
                  onPress={() => setMode('password')}
                >
                  <Text style={styles.modeText}>Password</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modeChip,
                    mode === 'recovery' && styles.modeChipActive,
                  ]}
                  onPress={() => setMode('recovery')}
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
              secureTextEntry={mode === 'password'}
              value={secret}
              onChangeText={setSecret}
            />

            {!existingBundle ? (
              <>
                <Text style={styles.label}>Recovery Phrase (Save Offline)</Text>
                <TextInput
                  style={styles.input}
                  value={recoveryPhrase}
                  onChangeText={setRecoveryPhrase}
                />
              </>
            ) : null}

            <GradientButton
              text={existingBundle ? 'Unlock Root DEK' : 'Enroll & Unlock'}
              isLoading={busy}
              onPressed={handleAction}
            />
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
