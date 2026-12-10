import React, { useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { VaultFileRecord, fetchUserVaultFiles } from '../services/vaultService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onSelectFile: (file: VaultFileRecord) => void;
  onBack: () => void;
}

export const SearchScreen: React.FC<Props> = ({
  uid,
  onSelectFile,
  onBack,
}) => {
  const [queryText, setQueryText] = useState('');
  const [files, setFiles] = useState<VaultFileRecord[]>([]);

  useEffect(() => {
    fetchUserVaultFiles(uid, false)
      .then(setFiles)
      .catch(() => setFiles([]));
  }, [uid]);

  const trimmed = queryText.trim().toLowerCase();
  const results = trimmed
    ? files.filter(
        (f) =>
          f.fileName.toLowerCase().includes(trimmed) ||
          String(f.category).toLowerCase().includes(trimmed)
      )
    : files;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.searchBar}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <TextInput
          style={styles.input}
          placeholder="Search vault files or categories..."
          placeholderTextColor={CryptafColors.textSubtle}
          value={queryText}
          onChangeText={setQueryText}
          autoFocus
        />
      </View>

      <ScrollView contentContainerStyle={styles.list}>
        {results.map((file) => (
          <TouchableOpacity
            key={file.id}
            style={styles.row}
            onPress={() => onSelectFile(file)}
          >
            <Ionicons
              name="document-outline"
              size={20}
              color={CryptafColors.gold}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{file.fileName}</Text>
              <Text style={styles.cat}>{file.category}</Text>
            </View>
          </TouchableOpacity>
        ))}
        {results.length === 0 ? (
          <Text style={styles.empty}>No matching files found.</Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: CryptafColors.background },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: CryptafColors.borderSubtle,
  },
  input: {
    flex: 1,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    fontSize: 15,
  },
  list: { padding: 16, gap: 10 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    backgroundColor: CryptafColors.surface,
    borderWidth: 1,
    borderColor: CryptafColors.goldSoft,
  },
  name: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  cat: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
  },
  empty: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    textAlign: 'center',
    marginTop: 40,
  },
});
