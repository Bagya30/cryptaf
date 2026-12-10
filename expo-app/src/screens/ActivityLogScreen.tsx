import React, { useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  ActivityLogEntry,
  fetchActivityLogs,
} from '../services/personalSecurityService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

export const ActivityLogScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);

  useEffect(() => {
    fetchActivityLogs(uid).then(setLogs).catch(() => setLogs([]));
  }, [uid]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Activity Logs</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.list}>
        {logs.length === 0 ? (
          <Text style={styles.empty}>No activity logs recorded yet.</Text>
        ) : (
          logs.map((l) => (
            <View key={l.id} style={styles.card}>
              <Text style={styles.action}>{l.action}</Text>
              <Text style={styles.details}>{l.details}</Text>
              {l.timestampIso ? (
                <Text style={styles.ts}>{l.timestampIso}</Text>
              ) : null}
            </View>
          ))
        )}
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
  headerTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  list: { padding: 16, gap: 10 },
  empty: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    textAlign: 'center',
    marginTop: 40,
  },
  card: {
    backgroundColor: CryptafColors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CryptafColors.goldSoft,
    padding: 14,
  },
  action: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 14,
  },
  details: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    marginTop: 4,
  },
  ts: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
    marginTop: 4,
  },
});
