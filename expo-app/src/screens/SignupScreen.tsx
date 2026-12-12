import React, { useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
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
import { User } from 'firebase/auth';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { USE_FIREBASE_EMULATOR } from '../config/firebase';
import { signUpWithEmail } from '../services/authService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';
import { InfoLegalScreen, LegalTopic } from './InfoLegalScreen';

interface Props {
  onSignupSuccess: (user: User) => void;
  onGoLogin: () => void;
}

export const SignupScreen: React.FC<Props> = ({
  onSignupSuccess,
  onGoLogin,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [obscurePassword, setObscurePassword] = useState(true);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [legalTopic, setLegalTopic] = useState<LegalTopic | null>(null);

  const strengthScore =
    (password.length >= 8 ? 0.25 : 0) +
    (/[A-Z]/.test(password) ? 0.25 : 0) +
    (/[0-9]/.test(password) ? 0.25 : 0) +
    (/[^A-Za-z0-9]/.test(password) ? 0.25 : 0);
  const strengthLabel =
    strengthScore <= 0.25 ? 'Weak' : strengthScore <= 0.5 ? 'Fair' : strengthScore <= 0.75 ? 'Good' : 'Strong';
  const strengthColor =
    strengthScore <= 0.25 ? CryptafColors.danger : strengthScore <= 0.5 ? '#FB923C' : strengthScore <= 0.75 ? CryptafColors.gold : '#4ADE80';

  const handleSignup = async () => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setError('');
    setIsLoading(true);
    try {
      const user = await signUpWithEmail(trimmed, password);
      onSignupSuccess(user);
    } catch (err: any) {
      setError(err?.message || 'Registration failed.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <View style={styles.brandHeader}>
              <Image
                source={require('../../assets/logo.png')}
                style={styles.logo}
                resizeMode="contain"
              />
              <Text style={styles.brandTitle}>Create Account</Text>
              <Text style={styles.brandSubtitle}>
                Initialize your encrypted digital vault
              </Text>
            </View>

            <GlassContainer>
              {error ? (
                <View style={styles.errorBox}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={18}
                    color={CryptafColors.danger}
                  />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              <Text style={styles.inputLabel}>Email</Text>
              <View style={styles.inputWrap}>
                <Ionicons
                  name="mail-outline"
                  size={18}
                  color={CryptafColors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Enter your email"
                  placeholderTextColor={CryptafColors.textSubtle}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  value={email}
                  onChangeText={setEmail}
                />
              </View>

              <Text style={styles.inputLabel}>Master Password</Text>
              <View style={styles.inputWrap}>
                <Ionicons
                  name="lock-closed-outline"
                  size={18}
                  color={CryptafColors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Minimum 8 characters"
                  placeholderTextColor={CryptafColors.textSubtle}
                  secureTextEntry={obscurePassword}
                  value={password}
                  onChangeText={setPassword}
                />
                <TouchableOpacity
                  onPress={() => setObscurePassword(!obscurePassword)}
                  style={styles.eyeBtn}
                >
                  <Ionicons
                    name={obscurePassword ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color={CryptafColors.textMuted}
                  />
                </TouchableOpacity>
              </View>

              <Text style={styles.inputLabel}>Confirm Password</Text>
              <View style={styles.inputWrap}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={18}
                  color={CryptafColors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Re-enter password"
                  placeholderTextColor={CryptafColors.textSubtle}
                  secureTextEntry={obscurePassword}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                />
              </View>

              <View style={styles.termsRow}>
                <Text style={styles.termsText}>
                  By creating an account you agree to the{' '}
                  <Text
                    style={styles.termsLink}
                    onPress={() => setLegalTopic('terms')}
                  >
                    Terms of Service
                  </Text>{' '}
                  and{' '}
                  <Text
                    style={styles.termsLink}
                    onPress={() => setLegalTopic('privacy')}
                  >
                    Privacy Policy
                  </Text>
                  .
                </Text>
              </View>

              {password.length > 0 ? (
                <View style={styles.strengthWrap}>
                  <View style={styles.strengthTrack}>
                    <View
                      style={[
                        styles.strengthFill,
                        { width: `${strengthScore * 100}%`, backgroundColor: strengthColor },
                      ]}
                    />
                  </View>
                  <Text style={[styles.strengthText, { color: strengthColor }]}>
                    Strength: {strengthLabel}
                  </Text>
                </View>
              ) : null}

              <GradientButton
                text="Create Account"
                isLoading={isLoading}
                onPressed={handleSignup}
              />

              <View style={styles.backendNotice}>
                <Text style={styles.backendNoticeText}>
                  {USE_FIREBASE_EMULATOR
                    ? 'Firebase Auth active (Local Emulator: demo-cryptaf). Email verification is sent on registration.'
                    : 'Firebase Auth active (cryptaf-36296). Email verification is sent automatically on registration.'}
                </Text>
              </View>
            </GlassContainer>

            <Modal visible={legalTopic !== null} animationType="slide">
              {legalTopic ? (
                <InfoLegalScreen
                  topic={legalTopic}
                  onBack={() => setLegalTopic(null)}
                />
              ) : null}
            </Modal>

            <View style={styles.footerLinks}>
              <TouchableOpacity onPress={onGoLogin}>
                <Text style={styles.footerText}>
                  Already have an account?{' '}
                  <Text style={styles.footerGold}>Login</Text>
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    padding: 20,
    justifyContent: 'center',
  },
  brandHeader: {
    alignItems: 'center',
    marginBottom: 22,
  },
  logo: {
    width: 64,
    height: 64,
    marginBottom: 10,
  },
  brandTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 26,
  },
  brandSubtitle: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.medium,
    fontSize: 13,
    marginTop: 4,
    textAlign: 'center',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 82, 82, 0.12)',
    borderColor: 'rgba(255, 82, 82, 0.4)',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginBottom: 14,
  },
  errorText: {
    color: CryptafColors.danger,
    fontFamily: CryptafFonts.medium,
    fontSize: 13,
    flex: 1,
  },
  strengthWrap: {
    marginBottom: 14,
  },
  strengthTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.1)',
    overflow: 'hidden',
    marginBottom: 4,
  },
  strengthFill: {
    height: 6,
    borderRadius: 3,
  },
  strengthText: {
    fontFamily: CryptafFonts.semiBold,
    fontSize: 11,
  },
  inputLabel: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
    marginBottom: 6,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
    borderRadius: 12,
    paddingHorizontal: 12,
    marginBottom: 14,
    height: 50,
  },
  inputIcon: {
    marginRight: 10,
  },
  input: {
    flex: 1,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    fontSize: 15,
  },
  eyeBtn: { padding: 4 },
  termsRow: {
    marginBottom: 16,
  },
  termsText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    lineHeight: 18,
  },
  termsLink: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    textDecorationLine: 'underline',
  },
  backendNotice: {
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.06)',
  },
  backendNoticeText: {
    color: CryptafColors.textSubtle,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
    textAlign: 'center',
  },
  footerLinks: {
    alignItems: 'center',
    marginTop: 20,
  },
  footerText: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 14,
  },
  footerGold: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
  },
});
