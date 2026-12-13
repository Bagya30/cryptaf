import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
  fetchAndSyncSetupProgress,
  SetupProgressMap,
} from '../services/personalSecurityService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  pinConfigured: boolean;
  onUploadFile: () => void;
  onAddNominee: () => void;
  onOpenSecurity: () => void;
  onWriteNote: () => void;
  onBack: () => void;
}

export const SetupWizardScreen: React.FC<Props> = ({
  uid,
  pinConfigured,
  onUploadFile,
  onAddNominee,
  onOpenSecurity,
  onWriteNote,
  onBack,
}) => {
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<SetupProgressMap>({
    uploadFirstFile: false,
    addNominee: false,
    enable2FA: false,
    setVaultPin: pinConfigured,
    writeSecureNote: false,
  });

  const loadProgress = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchAndSyncSetupProgress(uid, pinConfigured);
      setProgress(next);
    } finally {
      setLoading(false);
    }
  }, [uid, pinConfigured]);

  useEffect(() => {
    loadProgress();
  }, [loadProgress]);

  const steps = [
    {
      key: 'uploadFirstFile',
      title: 'Upload your first file',
      subtitle: 'Securely backup a document, ID or finance statement.',
      icon: 'cloud-upload-outline' as const,
      done: progress.uploadFirstFile,
      action: onUploadFile,
    },
    {
      key: 'addNominee',
      title: 'Add a nominee',
      subtitle: 'Assign a trusted contact for emergency access transfers.',
      icon: 'person-add-outline' as const,
      done: progress.addNominee,
      action: onAddNominee,
    },
    {
      key: 'enable2FA',
      title: 'Enable 2FA',
      subtitle: 'Add an authenticator OTP layer to guard your account.',
      icon: 'shield-outline' as const,
      done: progress.enable2FA,
      action: onOpenSecurity,
    },
    {
      key: 'setVaultPin',
      title: 'Set vault PIN',
      subtitle: 'Create a fast 4-digit PIN for quick app unlocking.',
      icon: 'keypad-outline' as const,
      done: progress.setVaultPin,
      action: onOpenSecurity,
    },
    {
      key: 'writeSecureNote',
      title: 'Write a secure note',
      subtitle: 'Encrypt private logins, recovery words, or secret keys.',
      icon: 'document-text-outline' as const,
      done: progress.writeSecureNote,
      action: onWriteNote,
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
          <Text style={styles.title}>Security Setup Wizard</Text>
          <View style={{ width: 30 }} />
        </View>

        {loading ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color={CryptafColors.gold} />
          </View>
        ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <GlassContainer style={styles.heroCard}>
            <View style={styles.heroIconWrap}>
              <Ionicons
                name="shield-outline"
                size={34}
                color={CryptafColors.gold}
              />
            </View>
            <Text style={styles.heroTitle}>Secure Your Digital Legacy</Text>
            <Text style={styles.heroSubtitle}>
              Establish trust protocols, encryption PINs, and designate key
              nominees to protect your assets with client-side encryption.
            </Text>
          </GlassContainer>

          <GlassContainer style={styles.progressCard}>
            <View style={styles.progressHeader}>
              <Text style={styles.progressLabel}>
                Your vault setup is {pct}% complete
              </Text>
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
                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={CryptafColors.textMuted}
                  />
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
        )}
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
