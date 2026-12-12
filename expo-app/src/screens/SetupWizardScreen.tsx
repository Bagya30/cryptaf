import React from 'react';
import {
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
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  emailVerified: boolean;
  rootKeyStatus: 'loading' | 'failed' | 'unsupported' | 'absent' | 'ready';
  pinConfigured: boolean;
  hasBoundNominee: boolean;
  emergencyEnabled: boolean;
  onEnrollKey: () => void;
  onConfigurePin: () => void;
  onAddNominee: () => void;
  onOpenEmergency: () => void;
  onBack: () => void;
}

export const SetupWizardScreen: React.FC<Props> = ({
  emailVerified,
  rootKeyStatus,
  pinConfigured,
  hasBoundNominee,
  emergencyEnabled,
  onEnrollKey,
  onConfigurePin,
  onAddNominee,
  onOpenEmergency,
  onBack,
}) => {
  const steps = [
    {
      title: 'Verify Email Address',
      subtitle: 'Confirm ownership of your primary account email',
      icon: 'mail-outline' as const,
      done: emailVerified,
      action: undefined,
    },
    {
      title: rootKeyStatus === 'absent' ? 'Enroll Vault Root Key' : 'Check Vault Key Status',
      subtitle: 'Initialize per-user AES-256-GCM encryption & recovery phrase',
      icon: 'key-outline' as const,
      done: rootKeyStatus === 'ready',
      action: onEnrollKey,
    },
    {
      title: 'Configure Vault PIN Lock',
      subtitle: 'Protect mobile access with a 4–6 digit PIN & biometrics',
      icon: 'keypad-outline' as const,
      done: pinConfigured,
      action: onConfigurePin,
    },
    {
      title: 'Add Trusted Nominee',
      subtitle: 'Invite a contact to sign in with their verified email',
      icon: 'people-outline' as const,
      done: hasBoundNominee,
      action: onAddNominee,
    },
    {
      title: "Arm Dead Man's Switch",
      subtitle: 'Set your inactivity threshold for automated legacy release',
      icon: 'shield-checkmark-outline' as const,
      done: emergencyEnabled,
      action: onOpenEmergency,
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  const pct = Math.round((completedCount / steps.length) * 100);

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
            <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
          </TouchableOpacity>
          <Text style={styles.title}>Vault Setup Wizard</Text>
          <View style={{ width: 30 }} />
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          <GlassContainer style={styles.heroCard}>
            <View style={styles.heroIconWrap}>
              <Ionicons
                name="shield-checkmark"
                size={34}
                color={CryptafColors.gold}
              />
            </View>
            <Text style={styles.heroTitle}>Secure Your Digital Legacy</Text>
            <Text style={styles.heroSubtitle}>
              Complete these steps to activate client-side AES-256-GCM file
              encryption and emergency inheritance protection.
            </Text>
          </GlassContainer>

          <GlassContainer style={styles.progressCard}>
            <View style={styles.progressHeader}>
              <Text style={styles.progressLabel}>Setup Completion</Text>
              <Text style={styles.progressPct}>{pct}%</Text>
            </View>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${pct}%` }]} />
            </View>
            <Text style={styles.progressSub}>
              {completedCount} of {steps.length} security steps completed
            </Text>
          </GlassContainer>

          {steps.map((s, idx) => (
            <TouchableOpacity
              key={idx}
              disabled={!s.action}
              onPress={s.action}
              activeOpacity={0.75}
              style={{ marginBottom: 12 }}
            >
              <GlassContainer
                style={[styles.stepCard, s.done ? styles.stepCardDone : null]}
              >
                <View style={styles.stepRow}>
                  <View
                    style={[
                      styles.stepIconWrap,
                      s.done ? styles.stepIconDone : null,
                    ]}
                  >
                    <Ionicons
                      name={s.done ? 'checkmark-circle' : s.icon}
                      size={22}
                      color={s.done ? '#4ADE80' : CryptafColors.gold}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.stepTitle,
                        s.done ? styles.stepTitleDone : null,
                      ]}
                    >
                      {s.title}
                    </Text>
                    <Text style={styles.stepSubtitle}>{s.subtitle}</Text>
                  </View>
                  {s.action ? (
                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={CryptafColors.textMuted}
                    />
                  ) : null}
                </View>
              </GlassContainer>
            </TouchableOpacity>
          ))}

          <View style={{ marginTop: 8 }}>
            <GradientButton
              text={pct === 100 ? 'Go to Dashboard' : 'Skip & Go to Dashboard'}
              onPressed={onBack}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
  },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  content: { padding: 16, paddingBottom: 32 },
  heroCard: {
    alignItems: 'center',
    marginBottom: 14,
  },
  heroIconWrap: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderColor: CryptafColors.goldBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  heroTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 20,
    textAlign: 'center',
    marginBottom: 6,
  },
  heroSubtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  progressCard: {
    marginBottom: 16,
  },
  progressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  progressLabel: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  progressPct: {
    color: CryptafColors.cyan,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.08)',
    overflow: 'hidden',
    marginBottom: 8,
  },
  progressFill: {
    height: 7,
    borderRadius: 4,
    backgroundColor: CryptafColors.cyan,
  },
  progressSub: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
  },
  stepCard: {
    paddingVertical: 14,
  },
  stepCardDone: {
    borderColor: 'rgba(74, 222, 128, 0.35)',
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  stepIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: CryptafColors.goldSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepIconDone: {
    backgroundColor: 'rgba(74, 222, 128, 0.14)',
  },
  stepTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  stepTitleDone: {
    textDecorationLine: 'line-through',
    color: CryptafColors.textSecondary,
  },
  stepSubtitle: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    marginTop: 2,
  },
});
