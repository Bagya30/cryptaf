import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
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
import { isValidSixDigitCode } from '../services/totpService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  factors: readonly { uid: string; displayName?: string | null }[];
  verify: (factorId: string, code: string) => Promise<void>;
  onCancel: () => void;
}

export const TwoFactorVerificationScreen: React.FC<Props> = ({
  factors,
  verify,
  onCancel,
}) => {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [factorId, selectFactor] = useState(factors[0]?.uid ?? '');

  const handleVerify = async () => {
    if (isVerifying) return;
    if (!isValidSixDigitCode(code)) {
      setError('Enter a valid 6-digit numeric authenticator code.');
      return;
    }
    setError('');
    setIsVerifying(true);
    try {
      await verify(factorId, code.trim());
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'auth/invalid-verification-code') {
        setError('Invalid authenticator code. Please try again.');
      } else {
        setError('Could not verify the code. Return to sign-in to try again.');
      }
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <ScrollView contentContainerStyle={styles.content}>
            <GlassContainer>
              <View style={styles.iconWrap}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={44}
                  color={CryptafColors.gold}
                />
              </View>
              <Text style={styles.title}>Two-Factor Verification</Text>
              <Text style={styles.subtitle}>
                Enter the 6-digit code from your authenticator app
              </Text>

              {error ? <Text style={styles.errorText}>{error}</Text> : null}

              {factors.length > 1 && factors.map((factor, index) => (
                <TouchableOpacity
                  key={factor.uid}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: factor.uid === factorId }}
                  disabled={isVerifying}
                  onPress={() => selectFactor(factor.uid)}
                >
                  <Text style={styles.cancelText}>
                    {factor.uid === factorId ? '✓ ' : ''}{factor.displayName || `Authenticator ${index + 1}`}
                  </Text>
                </TouchableOpacity>
              ))}
              <TextInput
                style={styles.codeInput}
                placeholder="000000"
                placeholderTextColor={CryptafColors.textSubtle}
                keyboardType="number-pad"
                maxLength={6}
                value={code}
                onChangeText={setCode}
              />

              <GradientButton text="Verify Code" onPressed={handleVerify} isLoading={isVerifying} />

              <TouchableOpacity style={styles.cancelBtn} disabled={isVerifying} onPress={onCancel}>
                <Text style={styles.cancelText}>Back to Sign In</Text>
              </TouchableOpacity>
            </GlassContainer>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: {
    flexGrow: 1,
    padding: 20,
    justifyContent: 'center',
  },
  iconWrap: {
    alignItems: 'center',
    marginBottom: 14,
  },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 22,
    textAlign: 'center',
    marginBottom: 6,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 20,
  },
  errorText: {
    color: CryptafColors.danger,
    fontFamily: CryptafFonts.medium,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 12,
  },
  codeInput: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.goldBorder,
    borderWidth: 1,
    borderRadius: 12,
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 26,
    letterSpacing: 10,
    textAlign: 'center',
    paddingVertical: 14,
    marginBottom: 20,
  },
  cancelBtn: {
    marginTop: 16,
    alignItems: 'center',
  },
  cancelText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
  },
});
