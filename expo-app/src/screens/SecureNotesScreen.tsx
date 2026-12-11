import React, { useCallback, useEffect, useState } from 'react';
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
  SecureNoteEntry,
  addSecureNote,
  decryptFieldV2,
  deleteSecureNote,
  fetchSecureNotes,
} from '../services/personalSecurityService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  ownerRootDEKBase64: string | null;
  onRequireKeyUnlock: () => void;
  onBack: () => void;
}

export const SecureNotesScreen: React.FC<Props> = ({
  uid,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
  onBack,
}) => {
  const [notes, setNotes] = useState<SecureNoteEntry[]>([]);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setNotes(await fetchSecureNotes(uid));
    } catch (err: any) {
      Alert.alert('Load Error', err?.message || String(err));
    }
  }, [uid]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async () => {
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    if (!title.trim() || !content.trim()) {
      Alert.alert('Required', 'Enter both title and note content.');
      return;
    }
    setSaving(true);
    try {
      await addSecureNote(uid, ownerRootDEKBase64, { title, content });
      setTitle('');
      setContent('');
      await load();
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
        <Text style={styles.headerTitle}>Secure Notes</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          {!ownerRootDEKBase64 ? (
            <TouchableOpacity style={styles.warnBox} onPress={onRequireKeyUnlock}>
              <Text style={styles.warnText}>
                Unlock Vault Root Key to encrypt/decrypt notes
              </Text>
            </TouchableOpacity>
          ) : null}
          <TextInput
            style={styles.input}
            placeholder="Note Title"
            placeholderTextColor={CryptafColors.textSubtle}
            value={title}
            onChangeText={setTitle}
          />
          <TextInput
            style={[styles.input, { height: 96, textAlignVertical: 'top', paddingTop: 12 }]}
            placeholder="Encrypted note content..."
            placeholderTextColor={CryptafColors.textSubtle}
            multiline
            value={content}
            onChangeText={setContent}
          />
          <GradientButton
            text="Save Encrypted Note"
            isLoading={saving}
            onPressed={handleSave}
          />
        </GlassContainer>

        {notes.map((n) => {
          let decTitle = 'Locked Note';
          let decBody = 'Unlock Root DEK to view';
          if (ownerRootDEKBase64) {
            try {
              decTitle = decryptFieldV2(n.encryptedTitle, ownerRootDEKBase64);
              decBody = decryptFieldV2(n.encryptedContent, ownerRootDEKBase64);
            } catch {
              decTitle = 'Decryption Error';
              decBody = 'Key mismatch or tampered record';
            }
          }
          return (
            <View key={n.id} style={styles.noteCard}>
              <View style={{ flex: 1 }}>
                <Text style={styles.noteTitle}>{decTitle}</Text>
                <Text style={styles.noteBody}>{decBody}</Text>
              </View>
              <TouchableOpacity
                onPress={async () => {
                  await deleteSecureNote(uid, n.id);
                  setNotes((prev) => prev.filter((item) => item.id !== n.id));
                }}
              >
                <Ionicons
                  name="trash-outline"
                  size={20}
                  color={CryptafColors.danger}
                />
              </TouchableOpacity>
            </View>
          );
        })}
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
  warnBox: {
    padding: 10,
    borderRadius: 10,
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderColor: CryptafColors.gold,
    marginBottom: 12,
  },
  warnText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 12,
    textAlign: 'center',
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
  noteCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: CryptafColors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CryptafColors.goldSoft,
    padding: 14,
    gap: 10,
  },
  noteTitle: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
    marginBottom: 4,
  },
  noteBody: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
  },
});
