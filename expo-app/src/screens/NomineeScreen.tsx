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
  hasCanonicalNomineeBinding,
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

  const handleRemove = (id: string) => {
    Alert.alert(
      'Remove Nominee',
      'Are you sure you want to remove this nominee and revoke their access?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await removeNominee(uid, id);
              setNominees((prev) => prev.filter((n) => n.id !== id));
            } catch (err: any) {
              Alert.alert('Remove Failed', err?.message || String(err));
            }
          },
        },
      ]
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <GlassContainer style={{ marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={styles.title}>Trusted Nominees</Text>
          <Text style={{ color: CryptafColors.gold, fontFamily: CryptafFonts.bold, fontSize: 13 }}>
            {nominees.length} / 5
          </Text>
        </View>
        <Text style={styles.subtitle}>
          Designated contacts eligible to decrypt inheritable vault documents
          after your Dead Man&apos;s Switch expires.
        </Text>
        <GradientButton
          text={nominees.length >= 5 ? 'Maximum 5 Nominees Reached' : 'Add Trusted Nominee'}
          onPressed={() => {
            if (nominees.length >= 5) {
              Alert.alert('Limit Reached', 'You can designate up to 5 trusted nominees.');
              return;
            }
            onAddNominee();
          }}
        />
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
        nominees.map((nom, idx) => (
          <View key={nom.id} style={styles.nomCard}>
            <View style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              backgroundColor: CryptafColors.goldSoft,
              borderWidth: 1,
              borderColor: CryptafColors.goldBorder,
              alignItems: 'center',
              justifyContent: 'center',
              marginRight: 10,
            }}>
              <Text style={{ color: CryptafColors.gold, fontFamily: CryptafFonts.bold, fontSize: 12 }}>
                #{idx + 1}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={styles.nomName}>{nom.name}</Text>
                <View style={{
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 8,
                  backgroundColor: hasCanonicalNomineeBinding(nom) ? 'rgba(74, 222, 128, 0.14)' : 'rgba(251, 146, 60, 0.14)',
                }}>
                  <Text style={{
                    color: hasCanonicalNomineeBinding(nom) ? '#4ADE80' : '#FB923C',
                    fontFamily: CryptafFonts.bold,
                    fontSize: 10,
                  }}>
                    {hasCanonicalNomineeBinding(nom) ? 'BOUND' : 'PENDING'}
                  </Text>
                </View>
              </View>
              <Text style={styles.nomEmail}>{nom.email}</Text>
              <Text style={styles.nomMeta}>
                {nom.relationship} • {hasCanonicalNomineeBinding(nom) ? 'Account Bound' : 'Pending Sign-In'}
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
