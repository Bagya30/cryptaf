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
import { Ionicons } from '@expo/vector-icons';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import {
  NomineeRecord,
  fetchNominees,
  removeNominee,
} from '../services/emergencyNomineeService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  uid: string;
  onAddNominee: () => void;
  onOpenPortal: () => void;
}

export const NomineeScreen: React.FC<Props> = ({
  uid,
  onAddNominee,
  onOpenPortal,
}) => {
  const [nominees, setNominees] = useState<NomineeRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchNominees(uid);
      setNominees(list);
    } catch (err: any) {
      Alert.alert('Load Failed', err?.message || String(err));
    } finally {
      setLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRemove = async (id: string) => {
    try {
      await removeNominee(uid, id);
      setNominees((prev) => prev.filter((n) => n.id !== id));
    } catch (err: any) {
      Alert.alert('Remove Failed', err?.message || String(err));
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <GlassContainer style={{ marginBottom: 16 }}>
        <Text style={styles.title}>Trusted Nominees</Text>
        <Text style={styles.subtitle}>
          Designated contacts eligible to decrypt inheritable vault documents
          after your Dead Man&apos;s Switch expires.
        </Text>
        <GradientButton text="Add Trusted Nominee" onPressed={onAddNominee} />
        <TouchableOpacity style={styles.portalBtn} onPress={onOpenPortal}>
          <Ionicons
            name="shield-checkmark-outline"
            size={18}
            color={CryptafColors.cyan}
          />
          <Text style={styles.portalText}>Open Nominee Portal</Text>
        </TouchableOpacity>
      </GlassContainer>

      {loading ? (
        <ActivityIndicator
          color={CryptafColors.gold}
          size="large"
          style={{ marginTop: 24 }}
        />
      ) : nominees.length === 0 ? (
        <GlassContainer>
          <Text style={styles.emptyText}>No nominees added yet.</Text>
        </GlassContainer>
      ) : (
        nominees.map((nom) => (
          <View key={nom.id} style={styles.nomCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.nomName}>{nom.name}</Text>
              <Text style={styles.nomEmail}>{nom.email}</Text>
              <Text style={styles.nomMeta}>
                {nom.relationship} • {nom.uid ? 'UID Bound' : 'Pending Sign-In'}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => handleRemove(nom.id)}
              style={{ padding: 6 }}
            >
              <Ionicons
                name="trash-outline"
                size={20}
                color={CryptafColors.danger}
              />
            </TouchableOpacity>
          </View>
        ))
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  title: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 20,
    marginBottom: 6,
  },
  subtitle: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    marginBottom: 16,
    lineHeight: 19,
  },
  portalBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: CryptafColors.cyan,
  },
  portalText: {
    color: CryptafColors.cyan,
    fontFamily: CryptafFonts.bold,
    fontSize: 13,
  },
  emptyText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    textAlign: 'center',
  },
  nomCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: CryptafColors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CryptafColors.goldSoft,
    padding: 16,
  },
  nomName: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 15,
  },
  nomEmail: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.medium,
    fontSize: 13,
    marginTop: 2,
  },
  nomMeta: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
    marginTop: 4,
  },
});
