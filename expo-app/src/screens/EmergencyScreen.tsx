import React, { useCallback, useEffect, useState } from 'react';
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
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import {
  EmergencySettingsState,
  disableEmergencySwitch,
  enableOrResetEmergencySwitch,
  fetchEmergencySettings,
} from '../services/emergencyNomineeService';
import { IS_ACADEMIC_REVIEW } from '../config/firebase';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

const DURATION_OPTIONS = [
  ...(IS_ACADEMIC_REVIEW ? [{ label: '1 Hour (Review)', hours: 1 }] : []),
  { label: '24 Hours', hours: 24 },
  { label: '72 Hours', hours: 72 },
  { label: '7 Days', hours: 168 },
  { label: '30 Days', hours: 720 },
];

export const EmergencyScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [state, setState] = useState<EmergencySettingsState>({
    emergencyEnabled: false,
    emergencyStatus: 'disabled',
    emergencyDurationHours: 72,
    effectiveDeadline: null,
  });
  const [selectedHours, setSelectedHours] = useState(72);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const formatCountdown = (deadline: Date | null): string => {
    if (!state.emergencyEnabled || !deadline) return 'Not armed';
    const diffMs = deadline.getTime() - nowMs;
    if (diffMs <= 0) return 'EXPIRED — Inheritance Eligible';
    const totalMins = Math.floor(diffMs / 60_000);
    const days = Math.floor(totalMins / (60 * 24));
    const hours = Math.floor((totalMins % (60 * 24)) / 60);
    const mins = totalMins % 60;
    return `${days}d ${hours}h ${mins}m remaining`;
  };

  const load = useCallback(async () => {
    try {
      const s = await fetchEmergencySettings(uid);
      setState(s);
      setSelectedHours(s.emergencyDurationHours || 72);
    } catch (err: any) {
      Alert.alert('Load Error', err?.message || String(err));
    }
  }, [uid]);

  useEffect(() => {
    load();
  }, [load]);

  const handleEnableOrCheckIn = async () => {
    setBusy(true);
    try {
      await enableOrResetEmergencySwitch(uid, selectedHours);
      await load();
      Alert.alert(
        'Check-In Recorded',
        `Server-anchored timer reset for ${selectedHours} hours.`
      );
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    try {
      await disableEmergencySwitch(uid, selectedHours);
      await load();
    } catch (err: any) {
      Alert.alert('Disable Failed', err?.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.title}>Dead Man&apos;s Switch</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <Text style={styles.statusTitle}>
            Status:{' '}
            <Text style={{ color: state.emergencyEnabled ? CryptafColors.gold : CryptafColors.textMuted }}>
              {state.emergencyEnabled ? 'ARMED (ACTIVE)' : 'DISABLED'}
            </Text>
          </Text>
          <Text style={styles.metaText}>
            Duration: {state.emergencyDurationHours} hours
          </Text>
          <Text style={styles.metaText}>
            Effective Deadline:{' '}
            {state.effectiveDeadline
              ? state.effectiveDeadline.toISOString()
              : 'Not armed'}
          </Text>
          <Text style={[styles.metaText, { color: CryptafColors.gold }]}>
            Countdown: {formatCountdown(state.effectiveDeadline)}
          </Text>
        </GlassContainer>

        <GlassContainer>
          <Text style={styles.sectionTitle}>Inactivity Duration</Text>
          <View style={styles.durGrid}>
            {DURATION_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt.hours}
                style={[
                  styles.durChip,
                  selectedHours === opt.hours && styles.durChipActive,
                ]}
                onPress={() => setSelectedHours(opt.hours)}
              >
                <Text
                  style={[
                    styles.durText,
                    selectedHours === opt.hours && styles.durTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <GradientButton
            text={state.emergencyEnabled ? 'Check In & Reset Timer' : 'Arm Emergency Switch'}
            isLoading={busy}
            onPressed={handleEnableOrCheckIn}
          />

          {state.emergencyEnabled ? (
            <TouchableOpacity
              style={styles.disableBtn}
              disabled={busy}
              onPress={handleDisable}
            >
              <Text style={styles.disableText}>Disable Emergency Switch</Text>
            </TouchableOpacity>
          ) : null}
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
  statusTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 17,
    marginBottom: 8,
  },
  metaText: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    marginBottom: 4,
  },
  sectionTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
    marginBottom: 12,
  },
  durGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 20 },
  durChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
  },
  durChipActive: {
    borderColor: CryptafColors.gold,
    backgroundColor: CryptafColors.goldSoft,
  },
  durText: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.medium,
    fontSize: 12,
  },
  durTextActive: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
  },
  disableBtn: {
    marginTop: 14,
    alignItems: 'center',
    paddingVertical: 10,
  },
  disableText: {
    color: CryptafColors.danger,
    fontFamily: CryptafFonts.bold,
    fontSize: 13,
  },
});
