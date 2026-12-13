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
import { WillOperation } from '../services/personalRecordSchema';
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
  const [operations, setOperations] = useState<WillOperation[]>([]);
  const [selection, setSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [activeFormats, setActiveFormats] = useState<Record<string, boolean>>({});
  const [loaded, setLoaded] = useState<LoadedDigitalWill & { uid: string; root: string }>();
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const current = loaded?.uid === uid && loaded.root === ownerRootDEKBase64 ? loaded : undefined;

  useEffect(() => {
    let active = true;
    setLoaded(undefined);
    setContent('');
    setOperations([]);
    setLoadError('');
    if (ownerRootDEKBase64) {
      fetchDigitalWill(uid, ownerRootDEKBase64).then((result) => {
        if (!active) return;
        setLoaded({ ...result, uid, root: ownerRootDEKBase64 });
        setContent(result.content.text);
        setOperations(result.content.operations);
      }).catch((error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : 'Could not read the stored will.');
      });
    }
    return () => { active = false; };
  }, [uid, ownerRootDEKBase64, reload]);

  const toggleFormat = (key: 'bold' | 'italic' | 'underline' | 'strike') => {
    const nextActive = !activeFormats[key];
    setActiveFormats((prev) => ({ ...prev, [key]: nextActive }));
    if (selection.end > selection.start) {
      const selStart = selection.start;
      const selEnd = selection.end;
      const updated: WillOperation[] = [];
      let offset = 0;
      for (const op of operations) {
        if (typeof op.insert !== 'string') {
          updated.push(op);
          continue;
        }
        const opLen = op.insert.length;
        const opStart = offset;
        const opEnd = offset + opLen;
        offset = opEnd;
        if (opEnd <= selStart || opStart >= selEnd) {
          updated.push(op);
          continue;
        }
        const preLen = Math.max(0, selStart - opStart);
        const postLen = Math.max(0, opEnd - selEnd);
        if (preLen > 0) {
          updated.push({ insert: op.insert.slice(0, preLen), ...(op.attributes ? { attributes: op.attributes } : {}) });
        }
        const midText = op.insert.slice(preLen, opLen - postLen);
        const nextAttrs = { ...(op.attributes || {}) };
        if (nextActive) nextAttrs[key] = true;
        else delete nextAttrs[key];
        updated.push({
          insert: midText,
          ...(Object.keys(nextAttrs).length > 0 ? { attributes: nextAttrs } : {}),
        });
        if (postLen > 0) {
          updated.push({ insert: op.insert.slice(opLen - postLen), ...(op.attributes ? { attributes: op.attributes } : {}) });
        }
      }
      setOperations(updated);
    }
  };

  const handleTextChange = (nextText: string) => {
    setContent(nextText);
    const activeAttrs: Record<string, boolean> = {};
    (['bold', 'italic', 'underline', 'strike'] as const).forEach((k) => {
      if (activeFormats[k]) activeAttrs[k] = true;
    });
    if (operations.length === 0 || (!current?.content.formatted && Object.keys(activeAttrs).length === 0)) {
      setOperations([{ insert: nextText + '\n' }]);
    } else {
      const prevText = content;
      if (nextText.startsWith(prevText)) {
        const added = nextText.slice(prevText.length);
        if (added.length > 0) {
          const base = operations.map((o) => ({ ...o }));
          const last = base[base.length - 1];
          if (last && typeof last.insert === 'string' && last.insert.endsWith('\n')) {
            last.insert = last.insert.slice(0, -1);
            if (!last.insert) base.pop();
          }
          base.push({
            insert: added + '\n',
            ...(Object.keys(activeAttrs).length > 0 ? { attributes: activeAttrs } : {}),
          });
          setOperations(base);
        }
      } else {
        setOperations([
          {
            insert: nextText + '\n',
            ...(Object.keys(activeAttrs).length > 0 ? { attributes: activeAttrs } : {}),
          },
        ]);
      }
    }
  };

  const handleSave = async () => {
    if (!ownerRootDEKBase64 || !current || saving) return;
    setSaving(true);
    try {
      const payload = operations.length > 0 ? operations : content;
      const result = await saveDigitalWill(uid, ownerRootDEKBase64, payload, current);
      setLoaded((value) => value === current ? { ...result, uid, root: ownerRootDEKBase64 } : value);
      setOperations(result.content.operations);
      setContent(result.content.text);
      Alert.alert('Saved', 'Digital Will encrypted and saved (Quill Delta v1).');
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
          <View style={styles.toolbar}>
            {(['bold', 'italic', 'underline', 'strike'] as const).map((fmt) => {
              const label = fmt === 'bold' ? 'B' : fmt === 'italic' ? 'I' : fmt === 'underline' ? 'U' : 'S';
              const active = !!activeFormats[fmt];
              return (
                <TouchableOpacity
                  key={fmt}
                  style={[styles.fmtBtn, active && styles.fmtBtnActive]}
                  onPress={() => toggleFormat(fmt)}
                >
                  <Text style={[styles.fmtText, active && styles.fmtTextActive]}>{label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {operations.some((op) => op.attributes && Object.keys(op.attributes).length > 0) ? (
            <Text style={styles.previewBox} selectable>
              {operations.map(({ insert, attributes }, index) => (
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
          ) : null}
          <TextInput
            style={styles.editor}
            placeholder="Write your encrypted digital will instructions..."
            placeholderTextColor={CryptafColors.textSubtle}
            multiline
            editable={!!current && !saving}
            value={current ? content : ''}
            onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
            onChangeText={handleTextChange}
          />
          <GradientButton
            text="Save Encrypted Digital Will"
            isLoading={saving}
            onPressed={current && !saving ? handleSave : null}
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
  toolbar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  fmtBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  fmtBtnActive: {
    borderColor: CryptafColors.gold,
    backgroundColor: CryptafColors.goldSoft,
  },
  fmtText: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.bold,
    fontSize: 13,
  },
  fmtTextActive: {
    color: CryptafColors.gold,
  },
  previewBox: {
    backgroundColor: 'rgba(201,168,76,0.06)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 10,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    padding: 12,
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
