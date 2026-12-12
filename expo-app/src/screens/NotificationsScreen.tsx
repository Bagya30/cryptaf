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
import { collection, deleteDoc, doc, getDocs, updateDoc, writeBatch } from 'firebase/firestore';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { getFirebaseServices } from '../config/firebase';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

export const NotificationsScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [localEnabled, setLocalEnabled] = useState(false);
  const [items, setItems] = useState<{ id: string; title: string; body: string; read: boolean }[]>([]);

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
            read: d.data()?.read === true,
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

  const handleMarkRead = async (id: string) => {
    const { db } = getFirebaseServices();
    if (!db) return;
    try {
      await updateDoc(doc(db, 'users', uid, 'notifications', id), { read: true });
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    } catch {
      Alert.alert('Update Failed', 'The notification could not be marked as read.');
    }
  };

  const handleDeleteOne = async (id: string) => {
    const { db } = getFirebaseServices();
    if (!db) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'notifications', id));
      setItems((prev) => prev.filter((n) => n.id !== id));
    } catch {
      Alert.alert('Delete Failed', 'The notification could not be removed.');
    }
  };

  const handleClearAll = () => {
    if (items.length === 0) return;
    Alert.alert('Clear All Notifications', 'Remove all notifications from your inbox?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear All',
        style: 'destructive',
        onPress: async () => {
          const { db } = getFirebaseServices();
          if (!db) return;
          const batch = writeBatch(db);
          items.forEach((n) => batch.delete(doc(db, 'users', uid, 'notifications', n.id)));
          try {
            await batch.commit();
            setItems((prev) => prev.filter((n) => !items.some((removed) => removed.id === n.id)));
          } catch {
            Alert.alert('Clear Failed', 'The notifications could not be removed.');
          }
        },
      },
    ]);
  };

  return (
    <AnimatedBackground>
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Notifications</Text>
        <TouchableOpacity onPress={handleClearAll} disabled={items.length === 0}>
          <Text style={{ color: items.length > 0 ? CryptafColors.gold : CryptafColors.textSubtle, fontFamily: CryptafFonts.semiBold, fontSize: 12 }}>
            Clear All
          </Text>
        </TouchableOpacity>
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
            <TouchableOpacity
              key={n.id}
              style={[styles.card, !n.read && { borderColor: CryptafColors.goldBorder }]}
              onPress={() => handleMarkRead(n.id)}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.cardTitle}>
                  {!n.read ? '● ' : ''}{n.title}
                </Text>
                <TouchableOpacity onPress={() => handleDeleteOne(n.id)}>
                  <Ionicons name="trash-outline" size={16} color={CryptafColors.danger} />
                </TouchableOpacity>
              </View>
              <Text style={styles.cardBody}>{n.body}</Text>
            </TouchableOpacity>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
    </AnimatedBackground>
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
