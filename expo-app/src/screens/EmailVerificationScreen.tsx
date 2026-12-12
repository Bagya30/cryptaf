import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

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
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  useEffect(() => {
    const poll = setInterval(async () => {
      try {
        const refreshed = await reloadCurrentUser();
        if (refreshed?.emailVerified) {
          clearInterval(poll);
          onVerified();
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3000);
    return () => clearInterval(poll);
  }, [onVerified]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const t = setTimeout(() => setCooldownSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldownSeconds]);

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
    if (cooldownSeconds > 0) return;
    setIsResending(true);
    try {
      await sendVerificationEmailToCurrentUser();
      setCooldownSeconds(30);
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

            <View style={styles.waitingRow}>
              <ActivityIndicator size="small" color={CryptafColors.gold} />
              <Text style={styles.waitingText}>Waiting for verification...</Text>
            </View>

            <GradientButton
              text="I've Verified — Continue"
              isLoading={isChecking}
              onPressed={handleCheckVerified}
            />

            <TouchableOpacity
              style={styles.resendBtn}
              disabled={isResending || cooldownSeconds > 0}
              onPress={handleResend}
            >
              <Text
                style={[
                  styles.resendText,
                  (isResending || cooldownSeconds > 0) && { opacity: 0.5 },
                ]}
              >
                {isResending
                  ? 'Sending...'
                  : cooldownSeconds > 0
                    ? `Resend Email (${cooldownSeconds}s)`
                    : 'Resend Verification Email'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.signOutBtn} onPress={onSignOut}>
              <Text style={styles.signOutText}>Sign Out / Back to Login</Text>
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
    fontFamily: CryptafFonts.bold,
    fontSize: 22,
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 16,
  },
  waitingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 20,
  },
  waitingText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
  },
  emailHighlight: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
  },
  resendBtn: {
    marginTop: 18,
    alignItems: 'center',
    paddingVertical: 10,
  },
  resendText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  signOutBtn: {
    marginTop: 8,
    alignItems: 'center',
    paddingVertical: 8,
  },
  signOutText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
  },
});
