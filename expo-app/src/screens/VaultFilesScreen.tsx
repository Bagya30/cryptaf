import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
  softDeleteVaultFile,
} from '../services/vaultService';
import {
  CryptafCategories,
  CryptafColors,
  CryptafFonts,
} from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onOpenFile: (file: VaultFileRecord) => void;
  onOpenSearch: () => void;
  onBack: () => void;
}

export const VaultFilesScreen: React.FC<Props> = ({
  uid,
  onOpenFile,
  onOpenSearch,
  onBack,
}) => {
  const [files, setFiles] = useState<VaultFileRecord[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [loading, setLoading] = useState(true);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchUserVaultFiles(uid, false);
      setFiles(list);
    } catch (err: any) {
      Alert.alert('Load Failed', err?.message || 'Unable to load vault files.');
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  const filtered =
    selectedCategory === 'All'
      ? files
      : files.filter((f) => f.category === selectedCategory);

  const handleMoveToTrash = (file: VaultFileRecord) => {
    Alert.alert('Move to Trash', `Move "${file.fileName}" to Trash?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Move to Trash',
        style: 'destructive',
        onPress: async () => {
          try {
            await softDeleteVaultFile(uid, file.id, true);
            setFiles((prev) => prev.filter((f) => f.id !== file.id));
          } catch (err: any) {
            Alert.alert('Delete Failed', err?.message || String(err));
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.iconBtn}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.title}>Vault Files</Text>
        <View style={styles.headerRight}>
          <TouchableOpacity onPress={onOpenSearch} style={styles.iconBtn}>
            <Ionicons name="search" size={22} color={CryptafColors.white} />
          </TouchableOpacity>
          <TouchableOpacity onPress={loadFiles} style={styles.iconBtn}>
            <Ionicons name="refresh" size={20} color={CryptafColors.gold} />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsRow}
        style={styles.chipsScroll}
      >
        {['All', ...CryptafCategories].map((cat) => {
          const active = selectedCategory === cat;
          return (
            <TouchableOpacity
              key={cat}
              style={[styles.chip, active && styles.chipActive]}
              onPress={() => setSelectedCategory(cat)}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>
                {cat}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={CryptafColors.gold} size="large" />
        </View>
      ) : filtered.length === 0 ? (
        <View style={styles.center}>
          <Ionicons
            name="folder-open-outline"
            size={48}
            color={CryptafColors.textMuted}
          />
          <Text style={styles.emptyText}>No files in {selectedCategory}.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.listContent}>
          {filtered.map((file) => (
            <TouchableOpacity
              key={file.id}
              style={styles.fileCard}
              onPress={() => onOpenFile(file)}
            >
              <View style={styles.fileIcon}>
                <Ionicons
                  name="document-lock-outline"
                  size={24}
                  color={CryptafColors.gold}
                />
              </View>
              <View style={styles.fileInfo}>
                <Text style={styles.fileName} numberOfLines={1}>
                  {file.fileName}
                </Text>
                <Text style={styles.fileMeta}>
                  {file.category} • {file.sizeBytes} bytes •{' '}
                  {file.encryptionVersion === 2 ? 'AES-GCM' : 'Legacy'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => handleMoveToTrash(file)}
                style={styles.trashBtn}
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
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: CryptafColors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconBtn: { padding: 4 },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  chipsScroll: { maxHeight: 46 },
  chipsRow: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: CryptafColors.surface,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
  },
  chipActive: {
    backgroundColor: CryptafColors.goldSoft,
    borderColor: CryptafColors.gold,
  },
  chipText: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.medium,
    fontSize: 12,
  },
  chipTextActive: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    marginTop: 12,
  },
  listContent: { padding: 16, gap: 12 },
  fileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: CryptafColors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CryptafColors.goldSoft,
    padding: 14,
  },
  fileIcon: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: CryptafColors.goldSoft,
    marginRight: 12,
  },
  fileInfo: { flex: 1 },
  fileName: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 15,
  },
  fileMeta: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    marginTop: 2,
  },
  trashBtn: { padding: 6 },
});
