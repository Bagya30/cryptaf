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
  ExpiryDocEntry,
  addExpiryDoc,
  deleteExpiryDoc,
  fetchExpiryDocs,
} from '../services/personalSecurityService';
import {
  CryptafCategories,
  CryptafColors,
  CryptafFonts,
} from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

export const DocumentExpiryScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [docs, setDocs] = useState<ExpiryDocEntry[]>([]);
  const [docName, setDocName] = useState('');
  const [category, setCategory] = useState<string>(CryptafCategories[0]);
  const [expiryDateIso, setExpiryDateIso] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setDocs(await fetchExpiryDocs(uid));
    } catch (err: any) {
      Alert.alert('Load Error', err?.message || String(err));
    }
  }, [uid]);

  useEffect(() => {
    load();
  }, [load]);

  const handleAdd = async () => {
    if (!docName.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDateIso.trim())) {
      Alert.alert('Invalid Input', 'Enter document name and date (YYYY-MM-DD).');
      return;
    }
    setSaving(true);
    try {
      await addExpiryDoc(uid, {
        docName: docName.trim(),
        category,
        expiryDateIso: expiryDateIso.trim(),
      });
      setDocName('');
      setExpiryDateIso('');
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
        <Text style={styles.headerTitle}>Document Expiry</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <GlassContainer style={{ marginBottom: 16 }}>
          <TextInput
            style={styles.input}
            placeholder="Document Name (e.g. Passport)"
            placeholderTextColor={CryptafColors.textSubtle}
            value={docName}
            onChangeText={setDocName}
          />
          <TextInput
            style={styles.input}
            placeholder="Expiry Date (YYYY-MM-DD)"
            placeholderTextColor={CryptafColors.textSubtle}
            value={expiryDateIso}
            onChangeText={setExpiryDateIso}
          />
          <View style={styles.catRow}>
            {CryptafCategories.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.chip, category === c && styles.chipActive]}
                onPress={() => setCategory(c)}
              >
                <Text style={styles.chipText}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <GradientButton
            text="Track Expiry"
            isLoading={saving}
            onPressed={handleAdd}
          />
        </GlassContainer>

        {docs.map((d) => (
          <View key={d.id} style={styles.card}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>{d.docName}</Text>
              <Text style={styles.cardSub}>
                {d.category} • {d.expiryDateIso ? 'Expires ' + d.expiryDateIso : 'Expiry date unavailable'}
              </Text>
            </View>
            <TouchableOpacity
              onPress={async () => {
                await deleteExpiryDoc(uid, d.id);
                setDocs((prev) => prev.filter((item) => item.id !== d.id));
              }}
            >
              <Ionicons
                name="trash-outline"
                size={20}
                color={CryptafColors.danger}
              />
            </TouchableOpacity>
          </View>
        ))}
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
  catRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
  },
  chipActive: {
    borderColor: CryptafColors.gold,
    backgroundColor: CryptafColors.goldSoft,
  },
  chipText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.medium,
    fontSize: 11,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: CryptafColors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CryptafColors.goldSoft,
    padding: 14,
  },
  cardTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
  },
  cardSub: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    marginTop: 2,
  },
});
