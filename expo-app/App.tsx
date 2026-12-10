import React, { useState } from 'react';
import {
  Image,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';

type Screen = 'welcome' | 'dashboard';

interface DemoVaultItem {
  id: string;
  name: string;
  category: string;
  encryption: string;
  inheritable: boolean;
}

const SYNTHETIC_VAULT_ITEMS: DemoVaultItem[] = [
  {
    id: 'demo-1',
    name: 'Synthetic_Passport_Demo.pdf',
    category: 'Identity Documents',
    encryption: 'AES-256-GCM (Demo)',
    inheritable: true,
  },
  {
    id: 'demo-2',
    name: 'Synthetic_Will_Draft.txt',
    category: 'Legal & Wills',
    encryption: 'AES-256-GCM (Demo)',
    inheritable: true,
  },
  {
    id: 'demo-3',
    name: 'Synthetic_Insurance_Policy.pdf',
    category: 'Financial',
    encryption: 'AES-256-GCM (Demo)',
    inheritable: false,
  },
];

export default function App() {
  const [screen, setScreen] = useState<Screen>('welcome');
  const sdkVersion = '58';

  if (screen === 'dashboard') {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.demoBanner}>
            <Text style={styles.demoBannerText}>
              DEMONSTRATION MODE — SYNTHETIC DATA ONLY
            </Text>
          </View>

          <View style={styles.headerRow}>
            <View style={styles.headerBrand}>
              <Image
                source={require('./assets/logo.png')}
                style={styles.smallLogo}
                resizeMode="contain"
              />
              <View>
                <Text style={styles.dashboardTitle}>Cryptaf Vault</Text>
                <Text style={styles.dashboardSubtitle}>
                  Digital Vault &amp; Secure Inheritance
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() => setScreen('welcome')}
            >
              <Text style={styles.secondaryButtonText}>Welcome</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.metricsRow}>
            <View style={styles.metricCard}>
              <Text style={styles.metricValue}>3</Text>
              <Text style={styles.metricLabel}>Synthetic Files</Text>
            </View>
            <View style={styles.metricCard}>
              <Text style={styles.metricValue}>30d</Text>
              <Text style={styles.metricLabel}>Demo Switch</Text>
            </View>
            <View style={styles.metricCard}>
              <Text style={styles.metricValue}>GCM</Text>
              <Text style={styles.metricLabel}>Target Cipher</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Synthetic Vault Records</Text>
            {SYNTHETIC_VAULT_ITEMS.map((item) => (
              <View key={item.id} style={styles.itemRow}>
                <View style={styles.itemInfo}>
                  <Text style={styles.itemName}>{item.name}</Text>
                  <Text style={styles.itemMeta}>
                    {item.category} • {item.encryption}
                  </Text>
                </View>
                <View
                  style={[
                    styles.badge,
                    item.inheritable ? styles.badgeGold : styles.badgeMuted,
                  ]}
                >
                  <Text
                    style={[
                      styles.badgeText,
                      item.inheritable
                        ? styles.badgeTextGold
                        : styles.badgeTextMuted,
                    ]}
                  >
                    {item.inheritable ? 'Inheritable' : 'Owner Only'}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Synthetic Nominee Status</Text>
            <Text style={styles.statusRow}>
              Nominee: demo.nominee@example.com
            </Text>
            <Text style={styles.statusRow}>
              Dead Man&apos;s Switch: Armed (Synthetic 30-day timer)
            </Text>
            <Text style={styles.statusNote}>
              No production Firebase or Cloudinary calls are made in Phase 0.
            </Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.welcomeContent}>
        <View style={styles.demoBanner}>
          <Text style={styles.demoBannerText}>
            DEMONSTRATION MODE — SYNTHETIC DATA ONLY
          </Text>
        </View>

        <View style={styles.heroSection}>
          <Image
            source={require('./assets/logo.png')}
            style={styles.logo}
            resizeMode="contain"
          />
          <Text style={styles.brandTitle}>CRYPTAF</Text>
          <Text style={styles.brandTagline}>
            Digital Vault &amp; Secure Inheritance
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Expo Go Compatibility Status</Text>
          <View style={styles.statusList}>
            <Text style={styles.statusItem}>
              • Runtime: Official Expo Go (Managed Workflow)
            </Text>
            <Text style={styles.statusItem}>
              • Expo SDK: {sdkVersion} (TypeScript)
            </Text>
            <Text style={styles.statusItem}>
              • Mode: Phase 0 Physical Device Smoke Test
            </Text>
            <Text style={styles.statusItem}>
              • Network: Isolated (No Production Firebase/Cloudinary)
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={styles.primaryButton}
          onPress={() => setScreen('dashboard')}
        >
          <Text style={styles.primaryButtonText}>
            Open Demonstration Dashboard
          </Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0E1A',
  },
  welcomeContent: {
    flexGrow: 1,
    padding: 20,
    justifyContent: 'center',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  demoBanner: {
    backgroundColor: 'rgba(212, 175, 55, 0.14)',
    borderColor: '#D4AF37',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 20,
    alignItems: 'center',
  },
  demoBannerText: {
    color: '#F5D061',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  heroSection: {
    alignItems: 'center',
    marginBottom: 28,
  },
  logo: {
    width: 96,
    height: 96,
    marginBottom: 14,
  },
  smallLogo: {
    width: 40,
    height: 40,
    marginRight: 12,
  },
  brandTitle: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: 4,
  },
  brandTagline: {
    color: '#D4AF37',
    fontSize: 15,
    fontWeight: '600',
    marginTop: 6,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  headerBrand: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dashboardTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
  },
  dashboardSubtitle: {
    color: '#94A3B8',
    fontSize: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 18,
    gap: 10,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#12192B',
    borderColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
  },
  metricValue: {
    color: '#D4AF37',
    fontSize: 20,
    fontWeight: '800',
  },
  metricLabel: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 4,
  },
  card: {
    backgroundColor: '#12192B',
    borderColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderRadius: 14,
    padding: 18,
    marginBottom: 18,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  statusList: {
    gap: 8,
  },
  statusItem: {
    color: '#CBD5E1',
    fontSize: 14,
    lineHeight: 20,
  },
  statusRow: {
    color: '#CBD5E1',
    fontSize: 14,
    marginBottom: 6,
  },
  statusNote: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 6,
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomColor: 'rgba(255,255,255,0.06)',
    borderBottomWidth: 1,
  },
  itemInfo: {
    flex: 1,
    paddingRight: 10,
  },
  itemName: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '600',
  },
  itemMeta: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  badge: {
    borderRadius: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  badgeGold: {
    backgroundColor: 'rgba(212, 175, 55, 0.16)',
  },
  badgeMuted: {
    backgroundColor: 'rgba(148, 163, 184, 0.15)',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  badgeTextGold: {
    color: '#F5D061',
  },
  badgeTextMuted: {
    color: '#94A3B8',
  },
  primaryButton: {
    backgroundColor: '#D4AF37',
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 6,
  },
  primaryButtonText: {
    color: '#0A0E1A',
    fontSize: 16,
    fontWeight: '800',
  },
  secondaryButton: {
    borderColor: '#D4AF37',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  secondaryButtonText: {
    color: '#D4AF37',
    fontSize: 13,
    fontWeight: '700',
  },
});
