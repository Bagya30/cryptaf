import React, { useState } from 'react';
import {
  Alert,
  Image,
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
import { User } from 'firebase/auth';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { USE_FIREBASE_EMULATOR } from '../config/firebase';
import { getTotpSignInChallenge, sendPasswordReset, signInWithEmail } from '../services/authService';
import { TwoFactorVerificationScreen } from './TwoFactorVerificationScreen';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  onLoginSuccess: (user: User) => void;
  onGoSignup: () => void;
  onGoOnboarding: () => void;
}

export const LoginScreen: React.FC<Props> = ({
  onLoginSuccess,
  onGoSignup,
  onGoOnboarding,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [obscurePassword, setObscurePassword] = useState(true);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [challenge, setChallenge] = useState<ReturnType<typeof getTotpSignInChallenge>>(null);

  const handleSignIn = async () => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setError('');
    setIsLoading(true);
    try {
      const user = await signInWithEmail(trimmed, password);
      onLoginSuccess(user);
    } catch (err: any) {
      try {
        const nextChallenge = getTotpSignInChallenge(err);
        if (nextChallenge) {
          setPassword('');
          setChallenge(nextChallenge);
          return;
        }
        setError(err?.message || 'Authentication failed.');
      } catch (challengeError) {
        setError(challengeError instanceof Error ? challengeError.message : 'Authenticator is unavailable.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      Alert.alert(
        'Enter Email First',
        'Please enter your account email address in the Email field, then tap Forgot Password.'
      );
      return;
    }
    try {
      await sendPasswordReset(trimmed);
      Alert.alert(
        'Password Reset Requested',
        `If an email/password account exists for ${trimmed}, a password reset link has been sent. Google-only accounts must first set a password in Web Security Settings.`
      );
    } catch (err: any) {
      Alert.alert('Password Reset Failed', err?.message || String(err));
    }
  };

  if (challenge) {
    return (
      <TwoFactorVerificationScreen
        factors={challenge.factors}
        verify={async (factorId, code) => {
          const verifiedUser = await challenge.verify(factorId, code);
          setChallenge(null);
          onLoginSuccess(verifiedUser);
        }}
        onCancel={() => setChallenge(null)}
      />
    );
  }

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
              <Text style={styles.brandTitle}>Cryptaf</Text>
              <Text style={styles.brandSubtitle}>Encrypted Digital Vault</Text>
            </View>

            <GlassContainer>
              <Text style={styles.cardTitle}>Welcome Back</Text>
              <Text style={styles.cardSubtitle}>
                Sign in to unlock your encrypted vault
              </Text>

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
                  placeholder="Enter your password"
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

              <TouchableOpacity
                style={styles.forgotRow}
                onPress={handleForgotPassword}
              >
                <Text style={styles.forgotText}>Forgot Password?</Text>
              </TouchableOpacity>

              <GradientButton
                text="Sign In"
                isLoading={isLoading}
                onPressed={handleSignIn}
              />

              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>OR</Text>
                <View style={styles.dividerLine} />
              </View>

              <TouchableOpacity
                style={styles.googleBtn}
                onPress={() =>
                  Alert.alert(
                    'Not Available in Expo Go',
                    'Google OAuth redirects are not enabled in Expo Go. Use Email Sign In to inspect the migrated Vault Dashboard UI.'
                  )
                }
              >
                <Ionicons
                  name="logo-google"
                  size={18}
                  color={CryptafColors.white}
                />
                <Text style={styles.googleBtnText}>Continue with Google</Text>
              </TouchableOpacity>

              <View style={styles.backendNotice}>
                <Text style={styles.backendNoticeText}>
                  {USE_FIREBASE_EMULATOR
                    ? 'Firebase Auth active (Local Emulator: demo-cryptaf). Google Sign-In requires a custom build with registered OAuth redirect URIs.'
                    : 'Firebase Auth active (cryptaf-36296). Shared account & vault sync with the hosted Cryptaf web app. Google Sign-In requires a custom build with registered OAuth redirect URIs.'}
                </Text>
              </View>
            </GlassContainer>

            <View style={styles.footerLinks}>
              <TouchableOpacity onPress={onGoSignup}>
                <Text style={styles.footerText}>
                  Don&apos;t have an account?{' '}
                  <Text style={styles.footerGold}>Sign Up</Text>
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={onGoOnboarding}
                style={{ marginTop: 12 }}
              >
                <Text style={styles.replayText}>Replay Onboarding</Text>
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
    marginBottom: 24,
  },
  logo: {
    width: 72,
    height: 72,
    marginBottom: 10,
  },
  brandTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 28,
    letterSpacing: 1.5,
  },
  brandSubtitle: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.medium,
    fontSize: 13,
    marginTop: 2,
  },
  cardTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 22,
    marginBottom: 4,
  },
  cardSubtitle: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    marginBottom: 20,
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
  eyeBtn: {
    padding: 4,
  },
  forgotRow: {
    alignSelf: 'flex-end',
    marginBottom: 18,
  },
  forgotText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: CryptafColors.borderSubtle,
  },
  dividerText: {
    color: CryptafColors.textSubtle,
    fontFamily: CryptafFonts.bold,
    fontSize: 12,
    marginHorizontal: 14,
  },
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    height: 50,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  googleBtnText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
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
  replayText: {
    color: CryptafColors.textSubtle,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    textDecorationLine: 'underline',
  },
});
