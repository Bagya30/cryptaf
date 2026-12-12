import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import {
  PasswordEntry,
  addPasswordEntry,
  decryptFieldV2,
  deletePasswordEntry,
  fetchPasswords,
} from '../services/personalSecurityService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  ownerRootDEKBase64: string | null;
  onRequireKeyUnlock: () => void;
}

function generateStrongPassword(opts: {
  length: number;
  upper: boolean;
  lower: boolean;
  digits: boolean;
  symbols: boolean;
}): string {
  let charset = '';
  if (opts.upper) charset += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (opts.lower) charset += 'abcdefghijklmnopqrstuvwxyz';
  if (opts.digits) charset += '0123456789';
  if (opts.symbols) charset += '!@#$%^&*()-_=+[]{}';
  if (!charset) charset = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const buf = new Uint32Array(opts.length);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (n) => charset[n % charset.length]).join('');
}

export const PasswordManagerScreen: React.FC<Props> = ({
  uid,
  ownerRootDEKBase64,
  onRequireKeyUnlock,
}) => {
  const [entries, setEntries] = useState<PasswordEntry[]>([]);
  const [revealedIds, setRevealedIds] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [showGen, setShowGen] = useState(false);
  const [genLen, setGenLen] = useState(16);
  const [genUpper, setGenUpper] = useState(true);
  const [genLower, setGenLower] = useState(true);
  const [genDigits, setGenDigits] = useState(true);
  const [genSymbols, setGenSymbols] = useState(true);
  const [generated, setGenerated] = useState(() =>
    generateStrongPassword({ length: 16, upper: true, lower: true, digits: true, symbols: true })
  );

  const load = useCallback(async () => {
    try {
      setEntries(await fetchPasswords(uid));
    } catch (err: any) {
      Alert.alert('Load Error', err?.message || String(err));
    }
  }, [uid]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setRevealedIds({});
  }, [uid, ownerRootDEKBase64]);

  const handleAdd = async () => {
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    if (!title.trim() || !password) {
      Alert.alert('Required', 'Enter a title and password.');
      return;
    }
    setSaving(true);
    try {
      await addPasswordEntry(uid, ownerRootDEKBase64, {
        title,
        username,
        password,
      });
      setTitle('');
      setUsername('');
      setPassword('');
      await load();
    } catch (err: any) {
      Alert.alert('Save Failed', err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleReveal = (entry: PasswordEntry) => {
    if (revealedIds[entry.id]) {
      const next = { ...revealedIds };
      delete next[entry.id];
      setRevealedIds(next);
      return;
    }
    if (!ownerRootDEKBase64) {
      onRequireKeyUnlock();
      return;
    }
    if (typeof entry.encryptedPassword === 'string' &&
        (entry.cryptoVersion === undefined || entry.cryptoVersion === 1)) {
      Alert.alert('Older password', 'Open this password in Flutter to read its stored copy.');
      return;
    }
    try {
      if (entry.cryptoVersion !== 2 || typeof entry.encryptedPassword === 'string') {
        throw new Error('Unsupported encrypted password record.');
      }
      const plain = decryptFieldV2(entry.encryptedPassword, ownerRootDEKBase64);
      setRevealedIds((prev) => ({ ...prev, [entry.id]: plain }));
    } catch (err: any) {
      Alert.alert('Decrypt Failed', err?.message || 'Unable to decrypt password.');
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <GlassContainer style={{ marginBottom: 16 }}>
        <Text style={styles.title}>Password Manager</Text>
        <Text style={styles.subtitle}>
          Encrypted with your per-user AES-256-GCM root DEK.
        </Text>

        {!ownerRootDEKBase64 ? (
          <TouchableOpacity style={styles.warnBox} onPress={onRequireKeyUnlock}>
            <Text style={styles.warnText}>
              Vault Root Key locked — Tap to unlock
            </Text>
          </TouchableOpacity>
        ) : null}

        <TextInput
          style={styles.input}
          placeholder="Service / Title"
          placeholderTextColor={CryptafColors.textSubtle}
          value={title}
          onChangeText={setTitle}
        />
        <TextInput
          style={styles.input}
          placeholder="Username / Email"
          placeholderTextColor={CryptafColors.textSubtle}
          autoCapitalize="none"
          value={username}
          onChangeText={setUsername}
        />
        <TextInput
          style={styles.input}
          placeholder="Password"
          placeholderTextColor={CryptafColors.textSubtle}
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />
        <TouchableOpacity
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 }}
          onPress={() => {
            setGenerated(generateStrongPassword({ length: genLen, upper: genUpper, lower: genLower, digits: genDigits, symbols: genSymbols }));
            setShowGen(true);
          }}
        >
          <Ionicons name="key-outline" size={16} color={CryptafColors.gold} />
          <Text style={{ color: CryptafColors.gold, fontFamily: CryptafFonts.semiBold, fontSize: 12 }}>
            Generate Strong Password
          </Text>
        </TouchableOpacity>
        <GradientButton
          text="Save Encrypted Password"
          isLoading={saving}
          onPressed={handleAdd}
        />
      </GlassContainer>

      <Modal visible={showGen} transparent animationType="fade">
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', padding: 20 }}>
          <GlassContainer>
            <Text style={styles.title}>Password Generator</Text>
            <View style={{ padding: 12, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.06)', marginVertical: 10 }}>
              <Text selectable style={{ color: CryptafColors.gold, fontFamily: CryptafFonts.bold, fontSize: 15, textAlign: 'center' }}>
                {generated}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <Text style={{ color: CryptafColors.white, fontFamily: CryptafFonts.semiBold, fontSize: 13 }}>
                Length: {genLen}
              </Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity onPress={() => setGenLen((l) => Math.max(8, l - 2))} style={styles.iconBtn}>
                  <Ionicons name="remove-circle-outline" size={22} color={CryptafColors.gold} />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setGenLen((l) => Math.min(32, l + 2))} style={styles.iconBtn}>
                  <Ionicons name="add-circle-outline" size={22} color={CryptafColors.gold} />
                </TouchableOpacity>
              </View>
            </View>
            {(
              [
                ['Uppercase (A-Z)', genUpper, setGenUpper],
                ['Lowercase (a-z)', genLower, setGenLower],
                ['Numbers (0-9)', genDigits, setGenDigits],
                ['Symbols (!@#$)', genSymbols, setGenSymbols],
              ] as const
            ).map(([label, val, setter]) => (
              <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text style={{ color: CryptafColors.textSecondary, fontFamily: CryptafFonts.regular, fontSize: 13 }}>{label}</Text>
                <Switch value={val} onValueChange={setter} trackColor={{ false: 'rgba(255,255,255,0.15)', true: CryptafColors.gold }} />
              </View>
            ))}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              <TouchableOpacity
                onPress={() => setGenerated(generateStrongPassword({ length: genLen, upper: genUpper, lower: genLower, digits: genDigits, symbols: genSymbols }))}
                style={{ flex: 1, borderWidth: 1, borderColor: CryptafColors.goldBorder, borderRadius: 10, padding: 12, alignItems: 'center' }}
              >
                <Text style={{ color: CryptafColors.gold, fontFamily: CryptafFonts.bold, fontSize: 13 }}>Regenerate</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  setPassword(generated);
                  setShowGen(false);
                }}
                style={{ flex: 1, backgroundColor: CryptafColors.gold, borderRadius: 10, padding: 12, alignItems: 'center' }}
              >
                <Text style={{ color: '#0A0A0A', fontFamily: CryptafFonts.bold, fontSize: 13 }}>Use Password</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity onPress={() => setShowGen(false)} style={{ marginTop: 12, alignItems: 'center' }}>
              <Text style={{ color: CryptafColors.textMuted, fontFamily: CryptafFonts.regular, fontSize: 13 }}>Close</Text>
            </TouchableOpacity>
          </GlassContainer>
        </View>
      </Modal>

      {entries.map((item) => (
        <View key={item.id} style={styles.card}>
          <View style={{ flex: 1 }}>
            <Text style={styles.cardTitle}>{item.title}</Text>
            <Text style={styles.cardSub}>{item.username}</Text>
            <Text style={styles.secretText}>
              {revealedIds[item.id] ? revealedIds[item.id] : '••••••••••••'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => toggleReveal(item)}
            style={styles.iconBtn}
          >
            <Ionicons
              name={revealedIds[item.id] ? 'eye-off-outline' : 'eye-outline'}
              size={20}
              color={CryptafColors.gold}
            />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              Alert.alert('Delete Password', `Delete entry "${item.title}"?`, [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: async () => {
                    await deletePasswordEntry(uid, item.id);
                    setEntries((prev) => prev.filter((p) => p.id !== item.id));
                  },
                },
              ]);
            }}
            style={styles.iconBtn}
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
  );
};

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 20,
    marginBottom: 4,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    marginBottom: 14,
  },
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
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
  },
  secretText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
    marginTop: 4,
  },
  iconBtn: { padding: 6 },
});
