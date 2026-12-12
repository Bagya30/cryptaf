import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Modal,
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
import {
  SecureNoteEntry,
  addSecureNote,
  decryptFieldV2,
  deleteSecureNote,
  fetchSecureNotes,
} from '../services/personalSecurityService';
import { canShowPrivateView, changePrivateViewScope } from '../services/authStateMachine';
import { getFirebaseServices } from '../config/firebase';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  ownerRootDEKBase64: string | null;
  onRequireKeyUnlock: () => void;
  onBack: () => void;
}

export const SecureNotesScreen: React.FC<Props> = (props) => {
  const [visibility, setVisibility] = useState(() => ({
    active: AppState.currentState === 'active',
    epoch: 0,
  }));
  const foreground = useRef(visibility);
  useEffect(() => {
    const updateVisibility = (state: typeof AppState.currentState) => {
      const next = changePrivateViewScope(foreground.current, state === 'active');
      if (next === foreground.current) return;
      foreground.current = next;
      setVisibility(next);
    };
    const subscription = AppState.addEventListener('change', updateVisibility);
    updateVisibility(AppState.currentState);
    return () => subscription.remove();
  }, []);

  const currentUid = getFirebaseServices().auth?.currentUser?.uid;
  if (!props.ownerRootDEKBase64 || !visibility.active || currentUid !== props.uid) {
    return (
      <AnimatedBackground>
        <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
          <View style={styles.header}>
            <TouchableOpacity onPress={props.onBack} style={{ padding: 4 }}>
              <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Secure Notes</Text>
            <View style={{ width: 30 }} />
          </View>
          <TouchableOpacity style={styles.warnBox} onPress={props.onRequireKeyUnlock}
            disabled={!visibility.active || currentUid !== props.uid}>
            <Text style={styles.warnText}>Unlock Vault Root Key to encrypt/decrypt notes</Text>
          </TouchableOpacity>
        </SafeAreaView>
      </AnimatedBackground>
    );
  }

  const { epoch } = visibility;
  return <UnlockedNotes key={props.uid + ':' + epoch} uid={props.uid}
    rootKey={props.ownerRootDEKBase64} onBack={props.onBack}
    isCurrent={() => canShowPrivateView(
      foreground.current, epoch, props.uid, getFirebaseServices().auth?.currentUser?.uid
    )} />;
};

function UnlockedNotes({ uid, rootKey, onBack, isCurrent }: {
  uid: string;
  rootKey: string;
  onBack: () => void;
  isCurrent: () => boolean;
}) {
  const [notes, setNotes] = useState<SecureNoteEntry[]>([]);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [selectedNote, setSelectedNote] = useState<{ title: string; body: string } | null>(null);

  const mounted = useRef(false);
  const checkScope = useRef(isCurrent);
  checkScope.current = isCurrent;
  const canShow = useCallback(() => mounted.current && checkScope.current(), []);
  const load = useCallback(async () => {
    try {
      const records = await fetchSecureNotes(uid);
      if (canShow()) setNotes(records);
    } catch {
      if (canShow()) Alert.alert('Load Error', 'Could not load encrypted notes.');
    }
  }, [uid, canShow]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, [load]);

  const handleSave = async () => {
    if (saving || !canShow()) return;
    if (!title.trim() || !content.trim()) {
      Alert.alert('Required', 'Enter both title and note content.');
      return;
    }
    setSaving(true);
    try {
      await addSecureNote(uid, rootKey, { title, content });
      if (!canShow()) return;
      setTitle('');
      setContent('');
      await load();
    } catch {
      if (canShow()) Alert.alert('Save Failed', 'Could not save the encrypted note.');
    } finally {
      if (canShow()) setSaving(false);
    }
  };

  return (
    <AnimatedBackground>
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Secure Notes</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <TextInput
            style={styles.input}
            placeholder="Note Title"
            placeholderTextColor={CryptafColors.textSubtle}
            autoCorrect={false}
            autoComplete="off"
            value={title}
            onChangeText={setTitle}
          />
          <TextInput
            style={[styles.input, { height: 96, textAlignVertical: 'top', paddingTop: 12 }]}
            placeholder="Encrypted note content..."
            placeholderTextColor={CryptafColors.textSubtle}
            multiline
            autoCorrect={false}
            autoComplete="off"
            value={content}
            onChangeText={setContent}
          />
          <GradientButton
            text="Save Encrypted Note"
            isLoading={saving}
            onPressed={handleSave}
          />
        </GlassContainer>

        {notes.map((n) => (
          <TouchableOpacity
            key={n.id}
            style={styles.noteCard}
            onPress={() => {
              if (!canShow()) return;
              try {
                if (n.cryptoVersion !== undefined && n.cryptoVersion !== 2) {
                  Alert.alert('Older Note', 'Open this note in Flutter to read the stored copy.');
                  return;
                }
                setSelectedNote({
                  title: decryptFieldV2(n.encryptedTitle, rootKey),
                  body: decryptFieldV2(n.encryptedContent, rootKey),
                });
              } catch {
                Alert.alert('Decryption Error', 'Key mismatch or tampered record.');
              }
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.noteTitle}>••••••••••••</Text>
              <Text style={styles.noteBody}>Tap to decrypt &amp; view secure note</Text>
            </View>
            <Ionicons name="eye-outline" size={20} color={CryptafColors.gold} style={{ marginRight: 10 }} />
            <TouchableOpacity
              onPress={() => {
                Alert.alert('Delete Note', 'Delete this encrypted note?', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete',
                    style: 'destructive',
                    onPress: async () => {
                      if (!canShow()) return;
                      try {
                        await deleteSecureNote(uid, n.id);
                        if (canShow()) setNotes((prev) => prev.filter((item) => item.id !== n.id));
                      } catch {
                        if (canShow()) Alert.alert('Delete Failed', 'Could not remove the encrypted note.');
                      }
                    },
                  },
                ]);
              }}
            >
              <Ionicons
                name="trash-outline"
                size={20}
                color={CryptafColors.danger}
              />
            </TouchableOpacity>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <Modal visible={selectedNote !== null} transparent animationType="none"
        onRequestClose={() => setSelectedNote(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', padding: 20 }}>
          <GlassContainer>
            <Text style={{ color: CryptafColors.gold, fontFamily: CryptafFonts.bold, fontSize: 18, marginBottom: 10 }}>
              {selectedNote?.title}
            </Text>
            <ScrollView style={{ maxHeight: 280, marginBottom: 16 }}>
              <Text selectable style={{ color: CryptafColors.white, fontFamily: CryptafFonts.regular, fontSize: 14, lineHeight: 21 }}>
                {selectedNote?.body}
              </Text>
            </ScrollView>
            <GradientButton text="Close" onPressed={() => setSelectedNote(null)} />
          </GlassContainer>
        </View>
      </Modal>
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
