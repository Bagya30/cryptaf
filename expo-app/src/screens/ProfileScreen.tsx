import React, { useState } from 'react';
import {
  Alert,
  Image,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { updateProfile } from 'firebase/auth';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { getFirebaseServices } from '../config/firebase';
import { isPinConfigured, setBiometricEnabled, setVaultPin, verifyVaultPin } from '../services/pinBiometricService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';
import { LegalTopic } from './InfoLegalScreen';

interface Props {
  uid: string;
  userEmail: string;
  pinConfigured: boolean;
  bioAvailable: boolean;
  bioEnabled: boolean;
  onPinUpdated: () => void;
  onBioChanged: (val: boolean) => void;
  onLockNow: () => void;
  onOpenSubScreen: (
    screen: 'securitySettings' | 'backup' | 'logs' | 'assistant' | 'legal',
    topic?: LegalTopic
  ) => void;
}

export const ProfileScreen: React.FC<Props> = ({
  uid,
  userEmail,
  pinConfigured,
  bioAvailable,
  bioEnabled,
  onPinUpdated,
  onBioChanged,
  onLockNow,
  onOpenSubScreen,
}) => {
  const { auth } = getFirebaseServices();
  const currentUser = auth?.currentUser;

  const [displayName, setDisplayName] = useState(currentUser?.displayName || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  const initials = (displayName.trim() || userEmail || 'C')
    .slice(0, 2)
    .toUpperCase();

  const handleSaveDisplayName = async () => {
    if (currentUser?.uid !== uid) return;
    setSavingProfile(true);
    try {
      await updateProfile(currentUser, { displayName: displayName.trim() });
      Alert.alert('Profile Updated', 'Your display name has been updated.');
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || String(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePin = async () => {
    if (savingPin || auth?.currentUser?.uid !== uid) return;
    if (!/^[0-9]{4,6}$/.test(newPin)) {
      Alert.alert('Invalid PIN', 'PIN must be 4 to 6 digits.');
      return;
    }
    if (newPin !== confirmPin) {
      Alert.alert('Mismatch', 'PIN and confirmation do not match.');
      return;
    }
    setSavingPin(true);
    try {
      if (await isPinConfigured(uid)) {
        if (!/^[0-9]{4,6}$/.test(currentPin)) {
          Alert.alert('Current PIN Required', 'Enter the current device PIN to change it.');
          return;
        }
        const verification = await verifyVaultPin(uid, currentPin);
        if (!verification.ok) {
          Alert.alert('PIN Verification Failed', verification.lockedRemainingSec
            ? 'Wait for the lockout to end before trying again.'
            : 'The current device PIN is incorrect.');
          return;
        }
      }
      if (auth?.currentUser?.uid !== uid) return;
      await setVaultPin(uid, newPin);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      onPinUpdated();
      Alert.alert('PIN Saved', 'Your Vault PIN Lock is now active.');
    } catch (err: any) {
      Alert.alert('Failed to Save PIN', err?.message || String(err));
    } finally {
      setSavingPin(false);
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete Account',
      'Full account deletion requires server-coordinated Firestore subcollection & Cloudinary cleanup (pending backend release). Use the hosted Web profile once backend cleanup is approved.',
      [{ text: 'OK' }]
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {/* Avatar & Identity Card */}
      <GlassContainer style={{ marginBottom: 16 }}>
        <View style={styles.avatarRow}>
          {currentUser?.photoURL ? (
            <Image source={{ uri: currentUser.photoURL }} style={styles.avatarImg} />
          ) : (
            <View style={styles.avatarFallback}>
              <Text style={styles.avatarInitials}>{initials}</Text>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.profileTitle}>
              {displayName.trim() || 'Cryptaf Vault Owner'}
            </Text>
            <Text style={styles.profileEmail}>{userEmail}</Text>
            <Text style={styles.profileUid} numberOfLines={1}>
              UID: {uid}
            </Text>
          </View>
        </View>

        <Text style={styles.fieldLabel}>Display Name</Text>
        <TextInput
          style={styles.input}
          placeholder="Enter display name"
          placeholderTextColor={CryptafColors.textSubtle}
          value={displayName}
          onChangeText={setDisplayName}
        />
        <GradientButton
          text="Update Profile"
          isLoading={savingProfile}
          onPressed={handleSaveDisplayName}
        />
      </GlassContainer>

      {/* Vault PIN Lock */}
      <GlassContainer style={{ marginBottom: 16 }}>
        <View style={styles.settingRow}>
          <View>
            <Text style={styles.settingTitle}>Vault PIN Lock</Text>
            <Text style={styles.settingSub}>
              {pinConfigured ? '4–6 digit PIN configured' : 'Not configured yet'}
            </Text>
          </View>
          {pinConfigured ? (
            <TouchableOpacity style={styles.lockNowBtn} onPress={onLockNow}>
              <Text style={styles.lockNowText}>Lock Now</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        {pinConfigured ? (
          <TextInput
            style={styles.input}
            placeholder="Current PIN"
            placeholderTextColor={CryptafColors.textSubtle}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={6}
            value={currentPin}
            onChangeText={setCurrentPin}
          />
        ) : null}
        <TextInput
          style={styles.input}
          placeholder="New PIN (4-6 digits)"
          placeholderTextColor={CryptafColors.textSubtle}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={6}
          value={newPin}
          onChangeText={setNewPin}
        />
        <TextInput
          style={styles.input}
          placeholder="Confirm PIN"
          placeholderTextColor={CryptafColors.textSubtle}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={6}
          value={confirmPin}
          onChangeText={setConfirmPin}
        />
        <GradientButton
          text={pinConfigured ? 'Update Vault PIN' : 'Enable Vault PIN'}
          isLoading={savingPin}
          onPressed={handleSavePin}
        />
      </GlassContainer>

      {/* Biometrics */}
      <GlassContainer style={{ marginBottom: 16 }}>
        <View style={styles.settingRow}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={styles.settingTitle}>Biometric Unlock</Text>
            <Text style={styles.settingSub}>
              {bioAvailable
                ? 'Use Fingerprint / Face ID to unlock PIN screen'
                : 'No biometric hardware enrolled on this device'}
            </Text>
          </View>
          <Switch
            value={bioEnabled}
            disabled={!bioAvailable || !pinConfigured}
            onValueChange={async (val) => {
              await setBiometricEnabled(uid, val);
              onBioChanged(val);
            }}
            trackColor={{ false: 'rgba(255,255,255,0.15)', true: CryptafColors.gold }}
          />
        </View>
      </GlassContainer>

      {/* Security, Tools & Legal Links */}
      <View style={styles.linksWrap}>
        {(
          [
            { label: 'Security Settings (Rewrap Root Key)', screen: 'securitySettings' as const },
            { label: 'Backup & Recovery', screen: 'backup' as const },
            { label: 'Activity Logs', screen: 'logs' as const },
            { label: 'AI Security Assistant', screen: 'assistant' as const },
            { label: 'Terms & Conditions', screen: 'legal' as const, topic: 'terms' as LegalTopic },
            { label: 'Privacy Policy', screen: 'legal' as const, topic: 'privacy' as LegalTopic },
            { label: 'GDPR & Data Management', screen: 'legal' as const, topic: 'gdpr' as LegalTopic },
            { label: 'App Information', screen: 'legal' as const, topic: 'info' as LegalTopic },
          ] as const
        ).map((item, idx) => (
          <TouchableOpacity
            key={idx}
            style={styles.linkBtn}
            onPress={() => onOpenSubScreen(item.screen, 'topic' in item ? item.topic : undefined)}
          >
            <Text style={styles.linkText}>{item.label}</Text>
            <Ionicons name="chevron-forward" size={16} color={CryptafColors.gold} />
          </TouchableOpacity>
        ))}

        <TouchableOpacity style={styles.deleteBtn} onPress={handleDeleteAccount}>
          <Ionicons name="trash-outline" size={18} color={CryptafColors.danger} />
          <Text style={styles.deleteText}>Delete Account</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  content: { padding: 20, paddingBottom: 36 },
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 16 },
  avatarImg: { width: 58, height: 58, borderRadius: 29, borderWidth: 1.5, borderColor: CryptafColors.gold },
  avatarFallback: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1.5,
    borderColor: CryptafColors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: { color: CryptafColors.gold, fontFamily: CryptafFonts.bold, fontSize: 20 },
  profileTitle: { color: CryptafColors.white, fontFamily: CryptafFonts.bold, fontSize: 16 },
  profileEmail: { color: CryptafColors.gold, fontFamily: CryptafFonts.medium, fontSize: 13, marginTop: 2 },
  profileUid: { color: CryptafColors.textMuted, fontFamily: CryptafFonts.regular, fontSize: 11, marginTop: 2 },
  fieldLabel: { color: CryptafColors.textSecondary, fontFamily: CryptafFonts.semiBold, fontSize: 12, marginBottom: 6 },
  input: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 10,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    paddingHorizontal: 12,
    height: 46,
    marginBottom: 12,
  },
  settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  settingTitle: { color: CryptafColors.white, fontFamily: CryptafFonts.bold, fontSize: 16 },
  settingSub: { color: CryptafColors.textMuted, fontFamily: CryptafFonts.regular, fontSize: 12, marginTop: 2 },
  lockNowBtn: {
    borderColor: CryptafColors.gold,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  lockNowText: { color: CryptafColors.gold, fontFamily: CryptafFonts.bold, fontSize: 12 },
  linksWrap: { gap: 10 },
  linkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: CryptafColors.surface,
    borderColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
  },
  linkText: { color: CryptafColors.gold, fontFamily: CryptafFonts.semiBold, fontSize: 13 },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderColor: 'rgba(255, 82, 82, 0.45)',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginTop: 8,
  },
  deleteText: { color: CryptafColors.danger, fontFamily: CryptafFonts.bold, fontSize: 14 },
});
