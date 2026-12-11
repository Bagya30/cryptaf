import React, { useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import { Ionicons } from '@expo/vector-icons';
import { collection, getDocs } from 'firebase/firestore';
import { GlassContainer } from '../components/GlassContainer';
import { getFirebaseServices } from '../config/firebase';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

export const NotificationsScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [localEnabled, setLocalEnabled] = useState(false);
  const [items, setItems] = useState<{ id: string; title: string; body: string }[]>([]);

  useEffect(() => {
    Notifications.getPermissionsAsync()
      .then((p) => setLocalEnabled(p.status === 'granted'))
      .catch(() => {});

    const { db } = getFirebaseServices();
    if (!db) return;
    getDocs(collection(db, 'users', uid, 'notifications'))
      .then((snap) =>
        setItems(
          snap.docs.map((d) => ({
            id: d.id,
            title: String(d.data()?.title || 'Notification'),
            body: String(d.data()?.body || ''),
          }))
        )
      )
      .catch(() => {});
  }, [uid]);

  const handleToggle = async (next: boolean) => {
    if (next) {
      const res = await Notifications.requestPermissionsAsync();
      if (res.status !== 'granted') {
        Alert.alert('Permission Denied', 'Notification permission not granted.');
        setLocalEnabled(false);
        return;
      }
    }
    setLocalEnabled(next);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Notifications</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Local Alert Notifications</Text>
              <Text style={styles.sub}>
                Expo Go supports local alerts; remote FCM push requires a custom
                native build outside Expo Go.
              </Text>
            </View>
            <Switch
              value={localEnabled}
              onValueChange={handleToggle}
              trackColor={{ false: 'rgba(255,255,255,0.15)', true: CryptafColors.gold }}
            />
          </View>
        </GlassContainer>

        {items.length === 0 ? (
          <Text style={styles.empty}>No notifications in your inbox.</Text>
        ) : (
          items.map((n) => (
            <View key={n.id} style={styles.card}>
              <Text style={styles.cardTitle}>{n.title}</Text>
              <Text style={styles.cardBody}>{n.body}</Text>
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
  content: { padding: 16, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
  },
  sub: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
    marginTop: 2,
  },
  empty: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    textAlign: 'center',
    marginTop: 24,
  },
  card: {
    backgroundColor: CryptafColors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CryptafColors.goldSoft,
    padding: 14,
  },
  cardTitle: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 14,
  },
  cardBody: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    marginTop: 4,
  },
});
