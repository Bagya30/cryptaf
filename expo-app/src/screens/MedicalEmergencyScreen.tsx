import React, { useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import QRCode from 'react-native-qrcode-svg';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { getFirebaseServices } from '../config/firebase';
import { CryptoService } from '../services/cryptoService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

const crypto = new CryptoService();

export const MedicalEmergencyScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [bloodGroup, setBloodGroup] = useState('');
  const [allergies, setAllergies] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [publicEnabled, setPublicEnabled] = useState(false);
  const [publicToken, setPublicToken] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const { db } = getFirebaseServices();
    if (!db) return;
    getDoc(doc(db, 'users', uid, 'medicalProfile', 'profile'))
      .then((snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setBloodGroup(String(d?.bloodGroup || ''));
          setAllergies(String(d?.allergies || ''));
          setEmergencyContact(String(d?.emergencyContact || ''));
          setPublicEnabled(d?.publicEmergencyEnabled === true);
          setPublicToken(String(d?.publicToken || ''));
        }
      })
      .catch(() => {});
  }, [uid]);

  const handleSave = async (rotateToken: boolean = false) => {
    const { db } = getFirebaseServices();
    if (!db) return;
    setSaving(true);
    try {
      const prevToken = publicToken;
      const token =
        rotateToken || !publicToken ? crypto.generateSalt().replace(/[^a-zA-Z0-9]/g, '').slice(0, 20) : publicToken;
      await setDoc(doc(db, 'users', uid, 'medicalProfile', 'profile'), {
        bloodGroup: bloodGroup.trim(),
        allergies: allergies.trim(),
        emergencyContact: emergencyContact.trim(),
        publicEmergencyEnabled: publicEnabled,
        publicToken: token,
        updatedAt: serverTimestamp(),
      });
      if (rotateToken && prevToken && prevToken !== token) {
        await deleteDoc(doc(db, 'users', uid, 'publicMedical', prevToken)).catch(() => {});
      }
      if (publicEnabled && token) {
        await setDoc(doc(db, 'users', uid, 'publicMedical', token), {
          bloodGroup: bloodGroup.trim() || 'N/A',
          allergies: allergies.trim() || 'None reported',
          ice: emergencyContact.trim() || 'N/A',
          publicEmergencyEnabled: true,
          updatedAt: serverTimestamp(),
        });
      } else if (token) {
        await deleteDoc(doc(db, 'users', uid, 'publicMedical', token)).catch(() => {});
      }
      setPublicToken(token);
      Alert.alert(
        'Medical Profile Saved',
        rotateToken ? 'Emergency QR token rotated.' : 'Medical emergency profile updated.'
      );
    } catch (err: any) {
      Alert.alert('Save Failed', err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  // Opaque, revocable QR payload — never embeds sensitive medical data directly in the QR code
  const qrPayload =
    publicEnabled && publicToken
      ? JSON.stringify({
          type: 'cryptaf_medical_v2',
          uid,
          token: publicToken,
        })
      : '';

  return (
    <AnimatedBackground>
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Medical Emergency QR</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>Enable Emergency QR</Text>
              <Text style={styles.switchSub}>
                Owner-controlled &amp; revocable; shares minimal emergency fields only
              </Text>
            </View>
            <Switch
              value={publicEnabled}
              onValueChange={setPublicEnabled}
              trackColor={{ false: 'rgba(255,255,255,0.15)', true: CryptafColors.gold }}
            />
          </View>

          <TextInput
            style={styles.input}
            placeholder="Blood Group (e.g. O+)"
            placeholderTextColor={CryptafColors.textSubtle}
            value={bloodGroup}
            onChangeText={setBloodGroup}
          />
          <TextInput
            style={styles.input}
            placeholder="Allergies / Critical Conditions"
            placeholderTextColor={CryptafColors.textSubtle}
            value={allergies}
            onChangeText={setAllergies}
          />
          <TextInput
            style={styles.input}
            placeholder="Emergency ICE Contact"
            placeholderTextColor={CryptafColors.textSubtle}
            value={emergencyContact}
            onChangeText={setEmergencyContact}
          />
          <GradientButton
            text="Save Medical Profile"
            isLoading={saving}
            onPressed={() => handleSave(false)}
          />
        </GlassContainer>

        {publicEnabled && qrPayload ? (
          <GlassContainer>
            <View style={styles.qrWrap}>
              <QRCode value={qrPayload} size={180} />
            </View>
            <TouchableOpacity
              style={styles.rotateBtn}
              onPress={() => handleSave(true)}
            >
              <Text style={styles.rotateText}>Revoke &amp; Rotate QR Token</Text>
            </TouchableOpacity>
          </GlassContainer>
        ) : null}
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
  content: { padding: 16 },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  switchTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
  },
  switchSub: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    paddingHorizontal: 14,
    height: 46,
    marginBottom: 12,
  },
  qrWrap: {
    alignSelf: 'center',
    padding: 14,
    backgroundColor: CryptafColors.white,
    borderRadius: 14,
    marginBottom: 14,
  },
  rotateBtn: { alignItems: 'center', paddingVertical: 8 },
  rotateText: {
    color: CryptafColors.danger,
    fontFamily: CryptafFonts.bold,
    fontSize: 13,
  },
});
