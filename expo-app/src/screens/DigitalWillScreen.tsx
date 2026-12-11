import React, { useEffect, useState } from 'react';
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
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import {
  fetchDigitalWill,
  saveDigitalWill,
} from '../services/personalSecurityService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  ownerRootDEKBase64: string | null;
  onRequireKeyUnlock: () => void;
  onBack: () => void;
}

export const DigitalWillScreen: React.FC<Props> = ({
  uid,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
  onBack,
}) => {
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!ownerRootDEKBase64) return;
    fetchDigitalWill(uid, ownerRootDEKBase64)
      .then(setContent)
      .catch(() => {});
  }, [uid, ownerRootDEKBase64]);

  const handleSave = async () => {
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    setSaving(true);
    try {
      await saveDigitalWill(uid, ownerRootDEKBase64, content);
      Alert.alert('Saved', 'Digital Will encrypted and saved.');
    } catch (err: any) {
      Alert.alert('Save Failed', err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Digital Will</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer>
          {!ownerRootDEKBase64 ? (
            <TouchableOpacity style={styles.warnBox} onPress={onRequireKeyUnlock}>
              <Text style={styles.warnText}>
                Unlock Vault Root Key to view or edit your Digital Will
              </Text>
            </TouchableOpacity>
          ) : null}
          <Text style={styles.label}>Last Wishes &amp; Asset Instructions</Text>
          <TextInput
            style={styles.editor}
            placeholder="Write your encrypted digital will instructions..."
            placeholderTextColor={CryptafColors.textSubtle}
            multiline
            value={content}
            onChangeText={setContent}
          />
          <GradientButton
            text="Save Encrypted Digital Will"
            isLoading={saving}
            onPressed={handleSave}
          />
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
  warnBox: {
    padding: 10,
    borderRadius: 10,
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderColor: CryptafColors.gold,
    marginBottom: 14,
  },
  warnText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 12,
    textAlign: 'center',
  },
  label: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
    marginBottom: 10,
  },
  editor: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    padding: 14,
    minHeight: 200,
    textAlignVertical: 'top',
    marginBottom: 16,
  },
});
