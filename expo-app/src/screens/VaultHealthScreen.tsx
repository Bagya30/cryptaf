import React, { useEffect, useState } from 'react';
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
import { GlassContainer } from '../components/GlassContainer';
import { fetchUserSecurityState } from '../services/authService';
import {
  fetchEmergencySettings,
  fetchNominees,
} from '../services/emergencyNomineeService';
import {
  calculateSecurityScore,
  getSecurityRecommendations,
} from '../services/personalSecurityService';
import { fetchUserVaultFiles } from '../services/vaultService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

export const VaultHealthScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [score, setScore] = useState(50);
  const [recs, setRecs] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const [sec, emerg, noms, files] = await Promise.all([
          fetchUserSecurityState(uid),
          fetchEmergencySettings(uid),
          fetchNominees(uid),
          fetchUserVaultFiles(uid, false),
        ]);
        const args = {
          has2FA: sec.twoFactorEnabled,
          hasEmergencyProtocol: emerg.emergencyEnabled,
          nomineeCount: noms.length,
          fileCount: files.length,
        };
        setScore(calculateSecurityScore(args));
        setRecs(getSecurityRecommendations(args));
      } finally {
        setLoading(false);
      }
    })();
  }, [uid]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Vault Health</Text>
        <View style={{ width: 30 }} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={CryptafColors.gold} size="large" />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <GlassContainer style={{ marginBottom: 16 }}>
            <View style={styles.scoreCircle}>
              <Text style={styles.scoreVal}>{score}</Text>
              <Text style={styles.scoreMax}>/ 100</Text>
            </View>
            <Text style={styles.scoreTitle}>Security Health Score</Text>
          </GlassContainer>

          <GlassContainer>
            <Text style={styles.recHeader}>Recommendations</Text>
            {recs.map((r, i) => (
              <View key={i} style={styles.recRow}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={18}
                  color={CryptafColors.gold}
                />
                <Text style={styles.recText}>{r}</Text>
              </View>
            ))}
          </GlassContainer>
        </ScrollView>
      )}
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
  headerTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16 },
  scoreCircle: {
    width: 110,
    height: 110,
    borderRadius: 55,
    borderWidth: 4,
    borderColor: CryptafColors.gold,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  scoreVal: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 32,
  },
  scoreMax: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.medium,
    fontSize: 12,
  },
  scoreTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 16,
    textAlign: 'center',
  },
  recHeader: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
    marginBottom: 12,
  },
  recRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  recText: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    flex: 1,
  },
});
