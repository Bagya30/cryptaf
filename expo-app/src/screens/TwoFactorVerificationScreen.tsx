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
import { isValidSixDigitCode, verifyTotpCode } from '../services/totpService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  totpSecret: string | null;
  onSuccess: () => void;
  onCancel: () => void;
}

export const TwoFactorVerificationScreen: React.FC<Props> = ({
  totpSecret,
  onSuccess,
  onCancel,
}) => {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const handleVerify = () => {
    if (!isValidSixDigitCode(code)) {
      setError('Enter a valid 6-digit numeric authenticator code.');
      return;
    }
    if (!totpSecret) {
      setError(
        'TOTP secret is not provisioned locally. Server-side 2FA verification or re-enrollment is required.'
      );
      return;
    }
    if (!verifyTotpCode(totpSecret, code)) {
      setError('Invalid 2FA code. Please try again.');
      return;
    }
    setError('');
    onSuccess();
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

              <TextInput
                style={styles.codeInput}
                placeholder="000000"
                placeholderTextColor={CryptafColors.textSubtle}
                keyboardType="number-pad"
                maxLength={6}
                value={code}
                onChangeText={setCode}
              />

              <GradientButton text="Verify Code" onPressed={handleVerify} />

              <TouchableOpacity style={styles.cancelBtn} onPress={onCancel}>
                <Text style={styles.cancelText}>Sign Out</Text>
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
