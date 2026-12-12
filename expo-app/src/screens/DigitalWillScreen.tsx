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
  LoadedDigitalWill,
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
  const [loaded, setLoaded] = useState<LoadedDigitalWill & { uid: string; root: string }>();
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const current = loaded?.uid === uid && loaded.root === ownerRootDEKBase64 ? loaded : undefined;

  useEffect(() => {
    let active = true;
    setLoaded(undefined);
    setContent('');
    setLoadError('');
    if (ownerRootDEKBase64) {
      fetchDigitalWill(uid, ownerRootDEKBase64).then((result) => {
        if (!active) return;
        setLoaded({ ...result, uid, root: ownerRootDEKBase64 });
        setContent(result.content.text);
      }).catch((error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : 'Could not read the stored will.');
      });
    }
    return () => { active = false; };
  }, [uid, ownerRootDEKBase64, reload]);

  const handleSave = async () => {
    if (!ownerRootDEKBase64 || !current || current.content.formatted || saving) return;
    setSaving(true);
    try {
      const result = await saveDigitalWill(uid, ownerRootDEKBase64, content, current);
      setLoaded((value) => value === current ? { ...result, uid, root: ownerRootDEKBase64 } : value);
      Alert.alert('Saved', 'Digital Will encrypted and saved.');
    } catch (err: unknown) {
      Alert.alert('Save Failed', err instanceof Error ? err.message : 'Could not save the will.');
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
          {loadError ? (
            <Text style={styles.warnText}>{loadError}</Text>
          ) : !current && ownerRootDEKBase64 ? (
            <Text style={styles.warnText}>Loading Digital Will…</Text>
          ) : null}
          {current?.content.formatted ? (
            <>
              <Text style={styles.editor} selectable>
                {current.content.operations.map(({ insert, attributes }, index) => (
                  <Text key={index} style={{
                    fontWeight: attributes?.bold ? 'bold' : undefined,
                    fontStyle: attributes?.italic ? 'italic' : undefined,
                    textDecorationLine: attributes?.underline && attributes?.strike ? 'underline line-through'
                      : attributes?.underline ? 'underline' : attributes?.strike ? 'line-through' : undefined,
                  }}>
                    {typeof insert === 'string' ? insert : '[Embedded content]'}
                  </Text>
                ))}
              </Text>
              <Text style={styles.warnText}>Open in Flutter to view all formatting and edit this will.</Text>
            </>
          ) : (
            <TextInput
              style={styles.editor}
              placeholder="Write your encrypted digital will instructions..."
              placeholderTextColor={CryptafColors.textSubtle}
              multiline
              editable={!!current && !saving}
              value={current ? content : ''}
              onChangeText={setContent}
            />
          )}
          <GradientButton
            text="Save Encrypted Digital Will"
            isLoading={saving}
            onPressed={current && !current.content.formatted ? handleSave : null}
          />
          {ownerRootDEKBase64 && (loadError || current) ? (
            <TouchableOpacity disabled={saving} onPress={() => setReload((value) => value + 1)}>
              <Text style={styles.warnText}>Reload stored will</Text>
            </TouchableOpacity>
          ) : null}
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
