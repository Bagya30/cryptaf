import React, { useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import {
  reloadCurrentUser,
  sendVerificationEmailToCurrentUser,
} from '../services/authService';
import { CryptafColors } from '../theme/cryptafTheme';

interface Props {
  email: string;
  onVerified: () => void;
  onSignOut: () => void;
}

export const EmailVerificationScreen: React.FC<Props> = ({
  email,
  onVerified,
  onSignOut,
}) => {
  const [isChecking, setIsChecking] = useState(false);
  const [isResending, setIsResending] = useState(false);

  const handleCheckVerified = async () => {
    setIsChecking(true);
    try {
      const refreshed = await reloadCurrentUser();
      if (refreshed?.emailVerified) {
        onVerified();
      } else {
        Alert.alert(
          'Not Verified Yet',
          'Please click the verification link in your inbox, then tap refresh.'
        );
      }
    } catch (err: any) {
      Alert.alert('Verification Check Failed', err?.message || String(err));
    } finally {
      setIsChecking(false);
    }
  };

  const handleResend = async () => {
    setIsResending(true);
    try {
      await sendVerificationEmailToCurrentUser();
      Alert.alert('Email Sent', `Verification email sent to ${email}.`);
    } catch (err: any) {
      Alert.alert('Resend Failed', err?.message || String(err));
    } finally {
      setIsResending(false);
    }
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <GlassContainer>
            <View style={styles.iconWrap}>
              <Ionicons
                name="mail-unread-outline"
                size={48}
                color={CryptafColors.gold}
              />
            </View>
            <Text style={styles.title}>Verify Your Email</Text>
            <Text style={styles.subtitle}>
              A verification link has been sent to{' '}
              <Text style={styles.emailHighlight}>{email}</Text>. Verify your
              email before unlocking your vault.
            </Text>

            <GradientButton
              text="I've Verified — Continue"
              isLoading={isChecking}
              onPressed={handleCheckVerified}
            />

            <TouchableOpacity
              style={styles.resendBtn}
              disabled={isResending}
              onPress={handleResend}
            >
              <Text style={styles.resendText}>
                {isResending ? 'Sending...' : 'Resend Verification Email'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.signOutBtn} onPress={onSignOut}>
              <Text style={styles.signOutText}>Sign Out</Text>
            </TouchableOpacity>
          </GlassContainer>
        </ScrollView>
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
    marginBottom: 16,
  },
  title: {
    color: CryptafColors.white,
    fontSize: 22,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 24,
  },
  emailHighlight: {
    color: CryptafColors.gold,
    fontWeight: '700',
  },
  resendBtn: {
    marginTop: 18,
    alignItems: 'center',
    paddingVertical: 10,
  },
  resendText: {
    color: CryptafColors.gold,
    fontSize: 14,
    fontWeight: '600',
  },
  signOutBtn: {
    marginTop: 8,
    alignItems: 'center',
    paddingVertical: 8,
  },
  signOutText: {
    color: CryptafColors.textMuted,
    fontSize: 13,
  },
});
