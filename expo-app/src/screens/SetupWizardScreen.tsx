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
import { GlassContainer } from '../components/GlassContainer';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  emailVerified: boolean;
  rootKeyStatus: 'loading' | 'failed' | 'unsupported' | 'absent' | 'ready';
  pinConfigured: boolean;
  onEnrollKey: () => void;
  onBack: () => void;
}

export const SetupWizardScreen: React.FC<Props> = ({
  emailVerified,
  rootKeyStatus,
  pinConfigured,
  onEnrollKey,
  onBack,
}) => {
  const steps = [
    { label: '1. Verify Email Address', done: emailVerified },
    {
      label: rootKeyStatus === 'absent'
        ? '2. Enroll Vault Key'
        : '2. Check Vault Key Status',
      done: rootKeyStatus === 'ready',
      action: onEnrollKey,
    },
    { label: '3. Configure Vault PIN Lock', done: pinConfigured },
    { label: '4. Add Trusted Nominee (Phase 4)', done: false },
    { label: "5. Arm Dead Man's Switch (Phase 4)", done: false },
  ];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.title}>Vault Setup Wizard</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer>
          <Text style={styles.cardTitle}>Security Checklist</Text>
          {steps.map((s, idx) => (
            <TouchableOpacity
              key={idx}
              disabled={!s.action || s.done}
              onPress={s.action}
              style={styles.stepRow}
            >
              <Ionicons
                name={s.done ? 'checkmark-circle' : 'ellipse-outline'}
                size={22}
                color={s.done ? CryptafColors.cyan : CryptafColors.gold}
              />
              <Text style={styles.stepText}>{s.label}</Text>
            </TouchableOpacity>
          ))}
        </GlassContainer>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: CryptafColors.background },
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
  content: { padding: 16 },
  cardTitle: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 16,
    marginBottom: 16,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  stepText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.medium,
    fontSize: 14,
    flex: 1,
  },
});
