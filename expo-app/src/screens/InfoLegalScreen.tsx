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

export type LegalTopic = 'terms' | 'privacy' | 'gdpr' | 'info';

interface Props {
  topic: LegalTopic;
  onBack: () => void;
}

const CONTENT: Record<LegalTopic, { title: string; body: string }> = {
  terms: {
    title: 'Terms & Conditions',
    body: 'Cryptaf provides client-side encrypted digital vault storage and configurable nominee inheritance workflows. You are solely responsible for safeguarding your master passphrases, recovery phrases, and Nominee Offline Access Keys.',
  },
  privacy: {
    title: 'Privacy Policy',
    body: 'Vault documents are encrypted client-side with AES-256-GCM before leaving your device. Authentication metadata, nominee records, and emergency timer state are stored in Firebase Firestore under strict owner-only and verified-nominee security rules.',
  },
  gdpr: {
    title: 'GDPR & Data Management',
    body: 'You may export an encrypted backup of your vault metadata at any time via Backup & Recovery, move items to Trash, or permanently delete documents and nominee bindings under your account.',
  },
  info: {
    title: 'App Information',
    body: 'Cryptaf Mobile (Expo SDK 58)\nCipher: AES-256-GCM + PBKDF2-HMAC-SHA256 (100,000 iterations)\nBackend: Firebase Auth, Firestore Rules & Cloudinary Raw Storage.',
  },
};

export const InfoLegalScreen: React.FC<Props> = ({ topic, onBack }) => {
  const item = CONTENT[topic];

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{item.title}</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer>
          <Text style={styles.body}>{item.body}</Text>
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
  headerTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  content: { padding: 16 },
  body: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 14,
    lineHeight: 22,
  },
});
