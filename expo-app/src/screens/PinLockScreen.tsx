import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GradientButton } from '../components/GradientButton';
import {
  authenticateWithBiometrics,
  isBiometricAvailable,
  isBiometricEnabled,
  verifyVaultPin,
} from '../services/pinBiometricService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onUnlock: () => void;
  onSignOut: () => void;
}

function formatCountdown(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const PinLockScreen: React.FC<Props> = ({ uid, onUnlock, onSignOut }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [lockedRemainingSec, setLockedRemainingSec] = useState(0);
  const [bioReady, setBioReady] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const shakeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    (async () => {
      const avail = await isBiometricAvailable();
      const enabled = await isBiometricEnabled(uid);
      setBioReady(avail && enabled);
    })();
  }, [uid]);

  useEffect(() => {
    if (lockedRemainingSec <= 0) return;
    const t = setInterval(() => {
      setLockedRemainingSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [lockedRemainingSec]);

  const triggerShake = () => {
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: -12, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 12, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -8, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 8, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 55, useNativeDriver: true }),
    ]).start();
  };

  const handleDigitPress = (digit: string) => {
    if (lockedRemainingSec > 0 || verifying || pin.length >= 6) return;
    setError('');
    setPin((prev) => prev + digit);
  };

  const handleBackspace = () => {
    if (lockedRemainingSec > 0 || verifying) return;
    setError('');
    setPin((prev) => prev.slice(0, -1));
  };

  const handlePinUnlock = async () => {
    if (lockedRemainingSec > 0 || verifying) return;
    if (!/^[0-9]{4,6}$/.test(pin)) {
      setError('Enter your 4 to 6 digit vault PIN.');
      triggerShake();
      return;
    }
    setVerifying(true);
    try {
      const res = await verifyVaultPin(uid, pin);
      if (!res.ok) {
        triggerShake();
        if (res.lockedRemainingSec > 0) {
          setLockedRemainingSec(res.lockedRemainingSec);
          setError('Too many failed attempts.');
        } else {
          setError('Incorrect PIN. Please try again.');
        }
        setPin('');
        return;
      }
      setError('');
      onUnlock();
    } finally {
      setVerifying(false);
    }
  };

  const handleBiometric = async () => {
    const ok = await authenticateWithBiometrics();
    if (ok) {
      onUnlock();
    } else {
      setError('Biometric authentication failed or canceled.');
    }
  };

  const dotCount = pin.length > 4 ? 6 : 4;

  const renderKey = (label: string, onPress: () => void) => (
    <TouchableOpacity
      key={label}
      style={styles.keyBtn}
      activeOpacity={0.7}
      disabled={lockedRemainingSec > 0 || verifying}
      onPress={onPress}
    >
      <Text style={styles.keyText}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.container}>
          <View style={styles.iconRing}>
            <Ionicons name="lock-closed" size={34} color={CryptafColors.gold} />
          </View>
          <Text style={styles.title}>Vault Locked</Text>
          <Text style={styles.subtitle}>Enter your Cryptaf PIN to unlock</Text>

          <Animated.View
            style={[styles.dotsRow, { transform: [{ translateX: shakeAnim }] }]}
          >
            {Array.from({ length: dotCount }).map((_, idx) => {
              const filled = idx < pin.length;
              return (
                <View
                  key={idx}
                  style={[
                    styles.dot,
                    filled ? styles.dotFilled : styles.dotEmpty,
                    error ? styles.dotError : null,
                  ]}
                />
              );
            })}
          </Animated.View>

          {lockedRemainingSec > 0 ? (
            <View style={styles.lockoutBadge}>
              <Ionicons name="time-outline" size={16} color={CryptafColors.danger} />
              <Text style={styles.lockoutText}>
                Locked for {formatCountdown(lockedRemainingSec)}
              </Text>
            </View>
          ) : error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : (
            <View style={styles.errorSpacer} />
          )}

          <View style={styles.keypad}>
            <View style={styles.keyRow}>
              {['1', '2', '3'].map((d) => renderKey(d, () => handleDigitPress(d)))}
            </View>
            <View style={styles.keyRow}>
              {['4', '5', '6'].map((d) => renderKey(d, () => handleDigitPress(d)))}
            </View>
            <View style={styles.keyRow}>
              {['7', '8', '9'].map((d) => renderKey(d, () => handleDigitPress(d)))}
            </View>
            <View style={styles.keyRow}>
              {bioReady ? (
                <TouchableOpacity
                  style={styles.keyBtnAction}
                  onPress={handleBiometric}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name="finger-print-outline"
                    size={26}
                    color={CryptafColors.gold}
                  />
                </TouchableOpacity>
              ) : (
                <View style={styles.keySpacer} />
              )}
              {renderKey('0', () => handleDigitPress('0'))}
              <TouchableOpacity
                style={styles.keyBtnAction}
                onPress={handleBackspace}
                activeOpacity={0.7}
                disabled={lockedRemainingSec > 0 || verifying}
              >
                <Ionicons
                  name="backspace-outline"
                  size={24}
                  color={CryptafColors.textSecondary}
                />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.unlockWrap}>
            <GradientButton
              text="Unlock Vault"
              isLoading={verifying}
              onPressed={handlePinUnlock}
            />
          </View>

          <TouchableOpacity style={styles.signOutBtn} onPress={onSignOut}>
            <Text style={styles.signOutText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: {
    flex: 1,
    paddingHorizontal: 24,
    paddingVertical: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1.5,
    borderColor: CryptafColors.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 24,
    textAlign: 'center',
    marginBottom: 4,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 22,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 16,
    marginBottom: 14,
  },
  dot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
  },
  dotEmpty: {
    borderColor: 'rgba(255,255,255,0.28)',
    backgroundColor: 'transparent',
  },
  dotFilled: {
    borderColor: CryptafColors.gold,
    backgroundColor: CryptafColors.gold,
    shadowColor: CryptafColors.gold,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 8,
  },
  dotError: {
    borderColor: CryptafColors.danger,
  },
  lockoutBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 82, 82, 0.14)',
    borderColor: 'rgba(255, 82, 82, 0.35)',
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
    marginBottom: 16,
  },
  lockoutText: {
    color: CryptafColors.danger,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
  },
  errorText: {
    color: CryptafColors.danger,
    fontFamily: CryptafFonts.medium,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 16,
    height: 20,
  },
  errorSpacer: {
    height: 20,
    marginBottom: 16,
  },
  keypad: {
    gap: 14,
    marginBottom: 22,
  },
  keyRow: {
    flexDirection: 'row',
    gap: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  keyBtn: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyBtnAction: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keySpacer: {
    width: 72,
    height: 72,
  },
  keyText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 26,
  },
  unlockWrap: {
    width: '100%',
    maxWidth: 300,
  },
  signOutBtn: {
    marginTop: 14,
    paddingVertical: 8,
  },
  signOutText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.medium,
    fontSize: 13,
  },
});
