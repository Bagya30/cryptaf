import React, { useEffect, useState } from 'react';
import {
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
import {
  authenticateWithBiometrics,
  isBiometricAvailable,
  isBiometricEnabled,
  verifyVaultPin,
} from '../services/pinBiometricService';
import { CryptafColors } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onUnlock: () => void;
  onSignOut: () => void;
}

export const PinLockScreen: React.FC<Props> = ({ uid, onUnlock, onSignOut }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [bioReady, setBioReady] = useState(false);

  useEffect(() => {
    (async () => {
      const avail = await isBiometricAvailable();
      const enabled = await isBiometricEnabled(uid);
      setBioReady(avail && enabled);
    })();
  }, [uid]);

  const handlePinUnlock = async () => {
    if (!/^[0-9]{4,6}$/.test(pin)) {
      setError('Enter your 4 to 6 digit vault PIN.');
      return;
    }
    const res = await verifyVaultPin(uid, pin);
    if (!res.ok) {
      setError(
        res.lockedRemainingSec > 0
          ? `Too many failed attempts. Try again in ${res.lockedRemainingSec}s.`
          : 'Incorrect PIN.'
      );
      setPin('');
      return;
    }
    setError('');
    onUnlock();
  };

  const handleBiometric = async () => {
    const ok = await authenticateWithBiometrics();
    if (ok) {
      onUnlock();
    } else {
      setError('Biometric authentication failed or canceled.');
    }
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.container}>
          <GlassContainer>
            <View style={styles.iconWrap}>
              <Ionicons
                name="lock-closed"
                size={44}
                color={CryptafColors.gold}
              />
            </View>
            <Text style={styles.title}>Vault Locked</Text>
            <Text style={styles.subtitle}>
              Enter your Cryptaf PIN to unlock
            </Text>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            <TextInput
              style={styles.pinInput}
              placeholder="••••"
              placeholderTextColor={CryptafColors.textSubtle}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={6}
              value={pin}
              onChangeText={setPin}
            />

            <GradientButton text="Unlock Vault" onPressed={handlePinUnlock} />

            {bioReady ? (
              <TouchableOpacity
                style={styles.bioBtn}
                onPress={handleBiometric}
              >
                <Ionicons
                  name="finger-print-outline"
                  size={22}
                  color={CryptafColors.gold}
                />
                <Text style={styles.bioText}>Unlock with Biometrics</Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity style={styles.signOutBtn} onPress={onSignOut}>
              <Text style={styles.signOutText}>Sign Out</Text>
            </TouchableOpacity>
          </GlassContainer>
        </View>
      </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: {
    flex: 1,
    padding: 20,
    justifyContent: 'center',
  },
  iconWrap: {
    alignItems: 'center',
    marginBottom: 14,
  },
  title: {
    color: CryptafColors.white,
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 6,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 20,
  },
  errorText: {
    color: CryptafColors.danger,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 12,
  },
  pinInput: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.goldBorder,
    borderWidth: 1,
    borderRadius: 12,
    color: CryptafColors.white,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: 8,
    textAlign: 'center',
    paddingVertical: 14,
    marginBottom: 20,
  },
  bioBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 16,
    paddingVertical: 10,
  },
  bioText: {
    color: CryptafColors.gold,
    fontSize: 14,
    fontWeight: '600',
  },
  signOutBtn: {
    marginTop: 12,
    alignItems: 'center',
  },
  signOutText: {
    color: CryptafColors.textMuted,
    fontSize: 13,
  },
});
