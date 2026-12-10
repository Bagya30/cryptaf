import React, { useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { addNominee } from '../services/emergencyNomineeService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onAdded: () => void;
  onBack: () => void;
}

export const AddNomineeScreen: React.FC<Props> = ({
  uid,
  onAdded,
  onBack,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!name.trim() || !email.trim().includes('@')) {
      Alert.alert('Invalid Input', 'Enter a valid nominee name and email.');
      return;
    }
    setSaving(true);
    try {
      await addNominee(uid, { name, email, relationship });
      Alert.alert('Nominee Added', `${email.trim().toLowerCase()} added.`);
      onAdded();
    } catch (err: any) {
      Alert.alert('Save Failed', err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.content}>
          <TouchableOpacity onPress={onBack} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
            <Text style={styles.backText}>Back</Text>
          </TouchableOpacity>

          <GlassContainer>
            <Text style={styles.title}>Add Trusted Nominee</Text>
            <Text style={styles.subtitle}>
              Nominee must sign in with a verified email matching this address.
            </Text>

            <Text style={styles.label}>Full Name</Text>
            <TextInput
              style={styles.input}
              placeholder="Nominee name"
              placeholderTextColor={CryptafColors.textSubtle}
              value={name}
              onChangeText={setName}
            />

            <Text style={styles.label}>Email Address</Text>
            <TextInput
              style={styles.input}
              placeholder="nominee@example.com"
              placeholderTextColor={CryptafColors.textSubtle}
              keyboardType="email-address"
              autoCapitalize="none"
              value={email}
              onChangeText={setEmail}
            />

            <Text style={styles.label}>Relationship</Text>
            <TextInput
              style={styles.input}
              placeholder="Spouse, Sibling, Attorney..."
              placeholderTextColor={CryptafColors.textSubtle}
              value={relationship}
              onChangeText={setRelationship}
            />

            <GradientButton
              text="Save Nominee"
              isLoading={saving}
              onPressed={handleSave}
            />
          </GlassContainer>
        </ScrollView>
      </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  content: { flexGrow: 1, padding: 20, justifyContent: 'center' },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 16,
  },
  backText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 15,
  },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 22,
    marginBottom: 6,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    marginBottom: 18,
  },
  label: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
    marginBottom: 6,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    paddingHorizontal: 14,
    height: 48,
    marginBottom: 14,
  },
});
