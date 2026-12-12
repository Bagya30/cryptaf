import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  VaultFileRecord,
  fetchUserVaultFiles,
  permanentlyDeleteVaultFile,
  softDeleteVaultFile,
} from '../services/vaultService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onBack: () => void;
}

export const TrashScreen: React.FC<Props> = ({ uid, onBack }) => {
  const [items, setItems] = useState<VaultFileRecord[]>([]);

  const loadTrash = useCallback(async () => {
    try {
      const list = await fetchUserVaultFiles(uid, true);
      setItems(list);
    } catch (err: any) {
      Alert.alert('Load Failed', err?.message || String(err));
    }
  }, [uid]);

  useEffect(() => {
    loadTrash();
  }, [loadTrash]);

  const handleRestore = async (id: string) => {
    try {
      await softDeleteVaultFile(uid, id, false);
      setItems((prev) => prev.filter((i) => i.id !== id));
    } catch (err: unknown) {
      Alert.alert('Restore Failed', err instanceof Error ? err.message : 'Could not restore this file.');
    }
  };

  const handlePermanentDelete = (id: string) => {
    Alert.alert('Delete Permanently', 'Remove this record permanently from your vault?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete Forever',
        style: 'destructive',
        onPress: async () => {
          try {
            await permanentlyDeleteVaultFile(uid, id);
            setItems((prev) => prev.filter((i) => i.id !== id));
          } catch (err: unknown) {
            Alert.alert('Delete Failed', err instanceof Error ? err.message : 'Could not delete this file.');
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.title}>Trash</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.list}>
        {items.length === 0 ? (
          <Text style={styles.empty}>Trash is empty.</Text>
        ) : (
          items.map((item) => (
            <View key={item.id} style={styles.card}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{item.fileName}</Text>
                <Text style={styles.meta}>{item.category}</Text>
              </View>
              <TouchableOpacity
                onPress={() => handleRestore(item.id)}
                style={styles.actionBtn}
              >
                <Text style={styles.restoreText}>Restore</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handlePermanentDelete(item.id)}
                style={styles.actionBtn}
              >
                <Text style={styles.deleteText}>Delete</Text>
              </TouchableOpacity>
            </View>
          ))
        )}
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
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  list: { padding: 16, gap: 10 },
  empty: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    textAlign: 'center',
    marginTop: 40,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: CryptafColors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
    padding: 14,
  },
  name: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  meta: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
  },
  actionBtn: { paddingHorizontal: 8, paddingVertical: 6 },
  restoreText: {
    color: CryptafColors.cyan,
    fontFamily: CryptafFonts.bold,
    fontSize: 12,
  },
  deleteText: {
    color: CryptafColors.danger,
    fontFamily: CryptafFonts.bold,
    fontSize: 12,
  },
});
