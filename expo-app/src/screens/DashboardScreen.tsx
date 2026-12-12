import React, { useEffect, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { fetchUserKeyBundle, VaultKeyBundleLookup } from '../services/vaultKeySessionService';
import { VaultFileRecord } from '../services/vaultService';
import {
  isBiometricAvailable,
  isBiometricEnabled,
  isPinConfigured,
  setBiometricEnabled,
  setVaultPin,
} from '../services/pinBiometricService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';
import { VaultFilesScreen } from './VaultFilesScreen';
import { FileUploadScreen } from './FileUploadScreen';
import { FileViewScreen } from './FileViewScreen';
import { SearchScreen } from './SearchScreen';
import { TrashScreen } from './TrashScreen';
import { SetupWizardScreen } from './SetupWizardScreen';
import { VaultKeyGateScreen } from './VaultKeyGateScreen';
import { NomineeScreen } from './NomineeScreen';
import { AddNomineeScreen } from './AddNomineeScreen';
import { EmergencyScreen } from './EmergencyScreen';
import { NomineePortalScreen } from './NomineePortalScreen';
import { PasswordManagerScreen } from './PasswordManagerScreen';
import { SecureNotesScreen } from './SecureNotesScreen';
import { DigitalWillScreen } from './DigitalWillScreen';
import { DocumentExpiryScreen } from './DocumentExpiryScreen';
import { VaultHealthScreen } from './VaultHealthScreen';
import { ActivityLogScreen } from './ActivityLogScreen';
import { BackupScreen } from './BackupScreen';
import { SecuritySettingsScreen } from './SecuritySettingsScreen';
import { ScanScreen } from './ScanScreen';
import { MedicalEmergencyScreen } from './MedicalEmergencyScreen';
import { AssistantScreen } from './AssistantScreen';
import { NotificationsScreen } from './NotificationsScreen';
import { InfoLegalScreen, LegalTopic } from './InfoLegalScreen';

interface Props {
  uid: string;
  userEmail: string;
  onLockNow: () => void;
  onSignOut: () => void;
}

type KeyBundleStatus = VaultKeyBundleLookup | { state: 'loading' } | { state: 'failed' };

type TabKey = 'vault' | 'upload' | 'nominees' | 'passwords' | 'profile';

const TAB_TITLES: Record<TabKey, string> = {
  vault: 'Cryptaf Vault',
  upload: 'Upload Document',
  nominees: 'Nominees',
  passwords: 'Passwords',
  profile: 'Profile & Settings',
};

const QUICK_MODULES = [
  {
    key: 'documents',
    label: 'Vault Files',
    icon: 'folder-open-outline' as const,
    flutterSource: 'vault_view_screen.dart',
  },
  {
    key: 'scan',
    label: 'Scan Document',
    icon: 'scan-outline' as const,
    flutterSource: 'scan_screen.dart',
  },
  {
    key: 'notes',
    label: 'Secure Notes',
    icon: 'document-text-outline' as const,
    flutterSource: 'secure_notes_screen.dart',
  },
  {
    key: 'will',
    label: 'Digital Will',
    icon: 'ribbon-outline' as const,
    flutterSource: 'digital_will_screen.dart',
  },
  {
    key: 'emergency',
    label: "Dead Man's Switch",
    icon: 'timer-outline' as const,
    flutterSource: 'emergency_screen.dart',
  },
  {
    key: 'expiry',
    label: 'Doc Expiry',
    icon: 'calendar-outline' as const,
    flutterSource: 'document_expiry_screen.dart',
  },
  {
    key: 'health',
    label: 'Vault Health',
    icon: 'shield-checkmark-outline' as const,
    flutterSource: 'vault_health_screen.dart',
  },
  {
    key: 'assistant',
    label: 'AI Assistant',
    icon: 'sparkles-outline' as const,
    flutterSource: 'assistant_screen.dart',
  },
  {
    key: 'medical',
    label: 'Medical QR',
    icon: 'medkit-outline' as const,
    flutterSource: 'medical_emergency_screen.dart',
  },
  {
    key: 'trash',
    label: 'Trash',
    icon: 'trash-outline' as const,
    flutterSource: 'trash_screen.dart',
  },
];

export const DashboardScreen: React.FC<Props> = ({
  uid,
  userEmail,
  onLockNow,
  onSignOut,
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>('vault');
  const [pinConfigured, setPinConfigured] = useState(false);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioEnabled, setBioEnabled] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [keyBundleStatus, setKeyBundleStatus] = useState<KeyBundleStatus>({ state: 'loading' });
  const [keyLookupAttempt, setKeyLookupAttempt] = useState(0);
  const keyBundle = keyBundleStatus.state === 'ready' ? keyBundleStatus.bundle : null;
  const [ownerRootDEK, setOwnerRootDEK] = useState<string | null>(null);
  const [subScreen, setSubScreen] = useState<
    | null
    | 'files'
    | 'view'
    | 'search'
    | 'trash'
    | 'wizard'
    | 'keyGate'
    | 'fileKeyGate'
    | 'addNominee'
    | 'emergency'
    | 'nomineePortal'
    | 'notes'
    | 'will'
    | 'expiry'
    | 'health'
    | 'logs'
    | 'backup'
    | 'securitySettings'
    | 'scan'
    | 'medical'
    | 'assistant'
    | 'notifications'
    | 'legal'
  >(null);
  const [legalTopic, setLegalTopic] = useState<LegalTopic>('info');
  const [selectedFile, setSelectedFile] = useState<VaultFileRecord | null>(null);

  useEffect(() => {
    (async () => {
      const [hasPin, avail, enabled] = await Promise.all([
        isPinConfigured(uid),
        isBiometricAvailable(),
        isBiometricEnabled(uid),
      ]);
      setPinConfigured(hasPin);
      setBioAvailable(avail);
      setBioEnabled(enabled);
    })();
  }, [uid]);

  useEffect(() => {
    let active = true;
    fetchUserKeyBundle(uid).then(
      (status) => { if (active) setKeyBundleStatus(status); },
      () => { if (active) setKeyBundleStatus({ state: 'failed' }); }
    );
    return () => { active = false; };
  }, [uid, keyLookupAttempt]);

  const retryKeyLookup = () => {
    setKeyBundleStatus({ state: 'loading' });
    setKeyLookupAttempt((attempt) => attempt + 1);
  };

  const handleSavePin = async () => {
    if (!/^[0-9]{4,6}$/.test(newPin)) {
      Alert.alert('Invalid PIN', 'PIN must be 4 to 6 digits.');
      return;
    }
    if (newPin !== confirmPin) {
      Alert.alert('Mismatch', 'PIN and confirmation do not match.');
      return;
    }
    setSavingPin(true);
    try {
      await setVaultPin(uid, newPin);
      setPinConfigured(true);
      setNewPin('');
      setConfirmPin('');
      Alert.alert('PIN Saved', 'Your UID-scoped PBKDF2 Vault PIN is active.');
    } catch (err: any) {
      Alert.alert('PIN Error', err?.message || String(err));
    } finally {
      setSavingPin(false);
    }
  };

  const handleToggleBiometrics = async (next: boolean) => {
    if (next && !pinConfigured) {
      Alert.alert(
        'Set PIN First',
        'Configure a 4 to 6 digit Vault PIN before enabling biometric unlock.'
      );
      return;
    }
    await setBiometricEnabled(uid, next);
    setBioEnabled(next);
  };

  const notifyPendingModule = (title: string, flutterSource: string) => {
    Alert.alert(
      `${title} — Pending Migration`,
      `UI shell matches Flutter dashboard. Full implementation will migrate ${flutterSource} and connect to Firebase/Crypto services in the next phases.`
    );
  };

  const renderPendingTab = (tabLabel: string, sourceFile: string, desc: string) => (
    <View style={styles.pendingTabWrap}>
      <GlassContainer>
        <View style={styles.pendingHeader}>
          <Ionicons name="construct-outline" size={28} color={CryptafColors.gold} />
          <Text style={styles.pendingTitle}>{tabLabel}</Text>
        </View>
        <Text style={styles.pendingDesc}>{desc}</Text>
        <View style={styles.pendingMetaBox}>
          <Text style={styles.pendingMetaLabel}>Flutter Source of Truth:</Text>
          <Text style={styles.pendingMetaValue}>{sourceFile}</Text>
        </View>
      </GlassContainer>
    </View>
  );

  if (subScreen === 'keyGate' || subScreen === 'fileKeyGate') {
    const openingFile = subScreen === 'fileKeyGate';
    const returnScreen = openingFile ? 'view' : null;
    if (openingFile && keyBundleStatus.state === 'absent') {
      return (
        <SafeAreaView style={styles.pendingTabWrap}>
          <GlassContainer>
            <Text style={styles.pendingTitle}>Vault Key</Text>
            <Text style={styles.pendingDesc}>The key for this file is unavailable.</Text>
            <GradientButton text="Try Again" onPressed={retryKeyLookup} />
            <GradientButton text="Back" onPressed={() => setSubScreen('view')} />
          </GlassContainer>
        </SafeAreaView>
      );
    }
    if (keyBundleStatus.state === 'ready' || keyBundleStatus.state === 'absent') {
      return (
        <VaultKeyGateScreen
          key={keyBundleStatus.state}
          uid={uid}
          existingBundle={keyBundle}
          onUnlocked={(bundle, dek) => {
            setKeyBundleStatus({ state: 'ready', bundle });
            setOwnerRootDEK(dek);
            setSubScreen(returnScreen);
          }}
          onBack={() => setSubScreen(returnScreen)}
          onBundleConflict={retryKeyLookup}
        />
      );
    }

    const statusMessage = {
      loading: 'Checking whether your account has a vault key.',
      failed: 'Your vault key status is unavailable. Check your connection and try again.',
      unsupported: 'This version of Cryptaf cannot open the vault key saved on your account.',
    }[keyBundleStatus.state];
    return (
      <SafeAreaView style={styles.pendingTabWrap}>
        <GlassContainer>
          <Text style={styles.pendingTitle}>Vault Key</Text>
          <Text accessibilityLiveRegion="polite" style={styles.pendingDesc}>{statusMessage}</Text>
          {keyBundleStatus.state === 'failed' && (
            <GradientButton text="Try Again" onPressed={retryKeyLookup} />
          )}
          <GradientButton text="Back" onPressed={() => setSubScreen(returnScreen)} />
        </GlassContainer>
      </SafeAreaView>
    );
  }
  if (subScreen === 'files') {
    return (
      <VaultFilesScreen
        uid={uid}
        onOpenFile={(f) => {
          setSelectedFile(f);
          setSubScreen('view');
        }}
        onOpenSearch={() => setSubScreen('search')}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'view' && selectedFile) {
    return (
      <FileViewScreen
        uid={uid}
        file={selectedFile}
        ownerRootDEKBase64={ownerRootDEK}
        onRequireKeyUnlock={() => setSubScreen('fileKeyGate')}
        onBack={() => setSubScreen('files')}
      />
    );
  }
  if (subScreen === 'search') {
    return (
      <SearchScreen
        uid={uid}
        onSelectFile={(f) => {
          setSelectedFile(f);
          setSubScreen('view');
        }}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'trash') {
    return <TrashScreen uid={uid} onBack={() => setSubScreen(null)} />;
  }
  if (subScreen === 'wizard') {
    return (
      <SetupWizardScreen
        emailVerified={true}
        rootKeyStatus={keyBundleStatus.state}
        pinConfigured={pinConfigured}
        onEnrollKey={() => setSubScreen('keyGate')}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'addNominee') {
    return (
      <AddNomineeScreen
        uid={uid}
        onAdded={() => setSubScreen(null)}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'emergency') {
    return <EmergencyScreen uid={uid} onBack={() => setSubScreen(null)} />;
  }
  if (subScreen === 'nomineePortal') {
    return (
      <NomineePortalScreen
        nomineeUid={uid}
        nomineeEmail={userEmail}
        emailVerified={true}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'notes') {
    return (
      <SecureNotesScreen
        uid={uid}
        ownerRootDEKBase64={ownerRootDEK}
        onRequireKeyUnlock={() => setSubScreen('keyGate')}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'will') {
    return (
      <DigitalWillScreen
        uid={uid}
        ownerRootDEKBase64={ownerRootDEK}
        onRequireKeyUnlock={() => setSubScreen('keyGate')}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'expiry') {
    return <DocumentExpiryScreen uid={uid} onBack={() => setSubScreen(null)} />;
  }
  if (subScreen === 'health') {
    return <VaultHealthScreen uid={uid} onBack={() => setSubScreen(null)} />;
  }
  if (subScreen === 'logs') {
    return <ActivityLogScreen uid={uid} onBack={() => setSubScreen(null)} />;
  }
  if (subScreen === 'backup') {
    return <BackupScreen uid={uid} onBack={() => setSubScreen(null)} />;
  }
  if (subScreen === 'securitySettings') {
    return (
      <SecuritySettingsScreen
        uid={uid}
        keyBundle={keyBundle}
        onBundleUpdated={(bundle) => setKeyBundleStatus({ state: 'ready', bundle })}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'scan') {
    return (
      <ScanScreen
        uid={uid}
        ownerRootDEKBase64={ownerRootDEK}
        onRequireKeyUnlock={() => setSubScreen('keyGate')}
        onScanUploaded={() => setSubScreen('files')}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'medical') {
    return (
      <MedicalEmergencyScreen uid={uid} onBack={() => setSubScreen(null)} />
    );
  }
  if (subScreen === 'assistant') {
    return <AssistantScreen onBack={() => setSubScreen(null)} />;
  }
  if (subScreen === 'notifications') {
    return <NotificationsScreen uid={uid} onBack={() => setSubScreen(null)} />;
  }
  if (subScreen === 'legal') {
    return (
      <InfoLegalScreen
        topic={legalTopic}
        onBack={() => setSubScreen(null)}
      />
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Original Flutter AppBar */}
      <View style={styles.appBar}>
        <Text
          style={[
            styles.appBarTitle,
            activeTab === 'vault' && { color: CryptafColors.gold },
          ]}
        >
          {TAB_TITLES[activeTab]}
        </Text>
        <View style={styles.appBarActions}>
          <TouchableOpacity
            style={styles.iconAction}
            onPress={() => setSubScreen('search')}
          >
            <Ionicons name="search" size={22} color={CryptafColors.textSecondary} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.iconAction}
            onPress={() => setSubScreen('notifications')}
          >
            <Ionicons
              name="notifications-outline"
              size={22}
              color={CryptafColors.textSecondary}
            />
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconAction} onPress={onSignOut}>
            <MaterialIcons
              name="logout"
              size={22}
              color={CryptafColors.textSecondary}
            />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {activeTab === 'vault' ? (
          <>
            {/* Setup Wizard Progress Card */}
            <GlassContainer style={{ marginBottom: 20 }} contentStyle={{ padding: 16 }}>
              <View style={styles.setupHeader}>
                <Text style={styles.setupTitle}>Vault Setup Progress</Text>
                <Text style={styles.setupPercent}>Pending Sync</Text>
              </View>
              <View style={styles.progressTrack}>
                <View style={styles.progressFill} />
              </View>
              <Text style={styles.setupDesc}>
                Complete the setup wizard checklist to fully secure your account.
              </Text>
              <TouchableOpacity
                style={styles.wizardBtn}
                onPress={() => setSubScreen('wizard')}
              >
                <Ionicons name="sparkles" size={16} color={CryptafColors.cyan} />
                <Text style={styles.wizardBtnText}>Open Setup Wizard</Text>
              </TouchableOpacity>
            </GlassContainer>

            {/* VAULT SECURED Card + Security Score Ring */}
            <View style={styles.vaultCard}>
              <View style={styles.lockCircle}>
                <Ionicons
                  name="lock-closed-outline"
                  size={22}
                  color={CryptafColors.gold}
                />
              </View>
              <View style={styles.vaultCardCenter}>
                <Text style={styles.vaultSecuredTitle}>
                  {ownerRootDEK ? 'VAULT SECURED' : 'VAULT LOCKED'}
                </Text>
                <Text style={styles.vaultSyncText}>
                  {ownerRootDEK
                    ? 'Per-user AES-256-GCM key active'
                    : 'Tap Vault Files or Upload to unlock Root Key'}
                </Text>
                <View style={styles.securedPill}>
                  <View style={styles.securedDot} />
                  <Text style={styles.securedPillText}>
                    {ownerRootDEK ? 'SECURED' : 'KEY LOCKED'}
                  </Text>
                </View>
              </View>
              <View style={styles.scoreRing}>
                <Text style={styles.scoreNumber}>—</Text>
                <Text style={styles.scoreLabel}>SCORE</Text>
              </View>
            </View>

            {/* Vault Modules Grid */}
            <Text style={styles.sectionHeading}>Vault Modules</Text>
            <View style={styles.grid}>
              {QUICK_MODULES.map((mod) => (
                <TouchableOpacity
                  key={mod.key}
                  style={styles.gridCard}
                  onPress={() => {
                    if (mod.key === 'documents') setSubScreen('files');
                    else if (mod.key === 'trash') setSubScreen('trash');
                    else if (mod.key === 'emergency') setSubScreen('emergency');
                    else if (mod.key === 'notes') setSubScreen('notes');
                    else if (mod.key === 'will') setSubScreen('will');
                    else if (mod.key === 'expiry') setSubScreen('expiry');
                    else if (mod.key === 'health') setSubScreen('health');
                    else if (mod.key === 'scan') setSubScreen('scan');
                    else if (mod.key === 'medical') setSubScreen('medical');
                    else if (mod.key === 'assistant') setSubScreen('assistant');
                    else notifyPendingModule(mod.label, mod.flutterSource);
                  }}
                >
                  <View style={styles.gridIconWrap}>
                    <Ionicons
                      name={mod.icon}
                      size={22}
                      color={CryptafColors.gold}
                    />
                  </View>
                  <Text style={styles.gridLabel}>{mod.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        ) : activeTab === 'upload' ? (
          <FileUploadScreen
            uid={uid}
            ownerRootDEKBase64={ownerRootDEK}
            onRequireKeyUnlock={() => setSubScreen('keyGate')}
            onUploadComplete={() => setSubScreen('files')}
          />
        ) : activeTab === 'nominees' ? (
          <NomineeScreen
            uid={uid}
            onAddNominee={() => setSubScreen('addNominee')}
            onOpenPortal={() => setSubScreen('nomineePortal')}
          />
        ) : activeTab === 'passwords' ? (
          <PasswordManagerScreen
            uid={uid}
            ownerRootDEKBase64={ownerRootDEK}
            onRequireKeyUnlock={() => setSubScreen('keyGate')}
          />
        ) : (
          <View style={styles.pendingTabWrap}>
            <GlassContainer style={{ marginBottom: 16 }}>
              <Text style={styles.pendingTitle}>Account &amp; Security</Text>
              <Text style={styles.profileEmail}>{userEmail}</Text>
              <Text style={styles.profileUid}>UID: {uid}</Text>
            </GlassContainer>

            <GlassContainer style={{ marginBottom: 16 }}>
              <View style={styles.settingRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>Vault PIN Lock</Text>
                  <Text style={styles.settingSub}>
                    {pinConfigured
                      ? 'Configured (PBKDF2-HMAC-SHA256)'
                      : 'Not configured'}
                  </Text>
                </View>
                {pinConfigured ? (
                  <TouchableOpacity
                    style={styles.lockNowBtn}
                    onPress={onLockNow}
                  >
                    <Text style={styles.lockNowText}>Lock Now</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <TextInput
                style={styles.pinField}
                placeholder="New PIN (4-6 digits)"
                placeholderTextColor={CryptafColors.textSubtle}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={6}
                value={newPin}
                onChangeText={setNewPin}
              />
              <TextInput
                style={styles.pinField}
                placeholder="Confirm PIN"
                placeholderTextColor={CryptafColors.textSubtle}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={6}
                value={confirmPin}
                onChangeText={setConfirmPin}
              />
              <GradientButton
                text={pinConfigured ? 'Update Vault PIN' : 'Enable Vault PIN'}
                isLoading={savingPin}
                onPressed={handleSavePin}
              />
            </GlassContainer>

            <GlassContainer style={{ marginBottom: 16 }}>
              <View style={styles.settingRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingTitle}>Biometric Unlock</Text>
                  <Text style={styles.settingSub}>
                    {bioAvailable
                      ? 'Device biometrics available'
                      : 'No enrolled device biometrics detected'}
                  </Text>
                </View>
                <Switch
                  value={bioEnabled}
                  disabled={!bioAvailable}
                  onValueChange={handleToggleBiometrics}
                  trackColor={{
                    false: 'rgba(255,255,255,0.15)',
                    true: CryptafColors.gold,
                  }}
                />
              </View>
            </GlassContainer>

            <View style={{ gap: 10 }}>
              <TouchableOpacity
                style={styles.profileLinkBtn}
                onPress={() => setSubScreen('securitySettings')}
              >
                <Text style={styles.profileLinkText}>Security Settings (Rewrap Root Key)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.profileLinkBtn}
                onPress={() => setSubScreen('backup')}
              >
                <Text style={styles.profileLinkText}>Backup &amp; Recovery</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.profileLinkBtn}
                onPress={() => setSubScreen('logs')}
              >
                <Text style={styles.profileLinkText}>Activity Logs</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.profileLinkBtn}
                onPress={() => {
                  setLegalTopic('terms');
                  setSubScreen('legal');
                }}
              >
                <Text style={styles.profileLinkText}>Terms &amp; Conditions</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.profileLinkBtn}
                onPress={() => {
                  setLegalTopic('privacy');
                  setSubScreen('legal');
                }}
              >
                <Text style={styles.profileLinkText}>Privacy Policy</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.profileLinkBtn}
                onPress={() => {
                  setLegalTopic('gdpr');
                  setSubScreen('legal');
                }}
              >
                <Text style={styles.profileLinkText}>GDPR &amp; Data Management</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.profileLinkBtn}
                onPress={() => {
                  setLegalTopic('info');
                  setSubScreen('legal');
                }}
              >
                <Text style={styles.profileLinkText}>App Information</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </ScrollView>

      {/* Original 5-Tab Bottom Navigation Bar */}
      <View style={styles.bottomNav}>
        {(
          [
            { key: 'vault', label: 'Vault', icon: 'home-outline', activeIcon: 'home' },
            {
              key: 'upload',
              label: 'Upload',
              icon: 'cloud-upload-outline',
              activeIcon: 'cloud-upload',
            },
            {
              key: 'nominees',
              label: 'Nominees',
              icon: 'people-outline',
              activeIcon: 'people',
            },
            {
              key: 'passwords',
              label: 'Passwords',
              icon: 'key-outline',
              activeIcon: 'key',
            },
            {
              key: 'profile',
              label: 'Profile',
              icon: 'person-outline',
              activeIcon: 'person',
            },
          ] as const
        ).map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={styles.navItem}
              onPress={() => setActiveTab(tab.key)}
            >
              <Ionicons
                name={isActive ? tab.activeIcon : tab.icon}
                size={22}
                color={isActive ? CryptafColors.gold : CryptafColors.textMuted}
              />
              <Text
                style={[
                  styles.navLabel,
                  isActive && { color: CryptafColors.gold, fontWeight: '700' },
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: CryptafColors.background,
  },
  appBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: CryptafColors.background,
  },
  appBarTitle: {
    color: CryptafColors.white,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  appBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconAction: {
    padding: 4,
  },
  statusStrip: {
    backgroundColor: 'rgba(201, 168, 76, 0.1)',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: 'rgba(201, 168, 76, 0.25)',
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  statusStripText: {
    color: CryptafColors.gold,
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 32,
  },
  setupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  setupTitle: {
    color: CryptafColors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  setupPercent: {
    color: CryptafColors.cyan,
    fontSize: 13,
    fontWeight: '700',
  },
  progressTrack: {
    height: 6,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.1)',
    overflow: 'hidden',
    marginBottom: 10,
  },
  progressFill: {
    width: '20%',
    height: '100%',
    backgroundColor: CryptafColors.cyan,
  },
  setupDesc: {
    color: CryptafColors.textSecondary,
    fontSize: 13,
    marginBottom: 12,
  },
  wizardBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wizardBtnText: {
    color: CryptafColors.cyan,
    fontSize: 13,
    fontWeight: '700',
  },
  vaultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderRadius: 24,
    borderWidth: 0.8,
    borderColor: CryptafColors.gold,
    backgroundColor: CryptafColors.surface,
    marginBottom: 24,
  },
  lockCircle: {
    padding: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginRight: 12,
  },
  vaultCardCenter: {
    flex: 1,
  },
  vaultSecuredTitle: {
    color: CryptafColors.white,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 1,
  },
  vaultSyncText: {
    color: CryptafColors.textMuted,
    fontSize: 11,
    marginTop: 2,
    marginBottom: 8,
  },
  securedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    backgroundColor: 'rgba(201, 168, 76, 0.15)',
    borderWidth: 1,
    borderColor: CryptafColors.goldBorder,
    gap: 5,
  },
  securedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: CryptafColors.gold,
  },
  securedPillText: {
    color: CryptafColors.gold,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  scoreRing: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 3,
    borderColor: CryptafColors.gold,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },
  scoreNumber: {
    color: CryptafColors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  scoreLabel: {
    color: CryptafColors.textMuted,
    fontSize: 9,
    fontWeight: '600',
  },
  sectionHeading: {
    color: CryptafColors.white,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 14,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  gridCard: {
    width: '48%',
    backgroundColor: CryptafColors.surface,
    borderColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    alignItems: 'flex-start',
  },
  gridIconWrap: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(201, 168, 76, 0.12)',
    marginBottom: 10,
  },
  gridLabel: {
    color: CryptafColors.white,
    fontSize: 14,
    fontWeight: '600',
  },
  pendingTabWrap: {
    paddingTop: 12,
  },
  pendingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  pendingTitle: {
    color: CryptafColors.white,
    fontSize: 18,
    fontWeight: '700',
  },
  pendingDesc: {
    color: CryptafColors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 16,
  },
  pendingMetaBox: {
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderRadius: 10,
    padding: 12,
  },
  pendingMetaLabel: {
    color: CryptafColors.textMuted,
    fontSize: 11,
    marginBottom: 4,
  },
  pendingMetaValue: {
    color: CryptafColors.gold,
    fontSize: 12,
    fontWeight: '600',
  },
  bottomNav: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 10,
    paddingHorizontal: 8,
    backgroundColor: CryptafColors.background,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.07)',
  },
  navItem: {
    alignItems: 'center',
    gap: 4,
  },
  navLabel: {
    color: CryptafColors.textMuted,
    fontSize: 11,
  },
  profileEmail: {
    color: CryptafColors.gold,
    fontSize: 14,
    fontWeight: '600',
    marginTop: 6,
  },
  profileUid: {
    color: CryptafColors.textMuted,
    fontSize: 11,
    marginTop: 4,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  settingTitle: {
    color: CryptafColors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  settingSub: {
    color: CryptafColors.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  lockNowBtn: {
    borderColor: CryptafColors.gold,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  lockNowText: {
    color: CryptafColors.gold,
    fontSize: 12,
    fontWeight: '700',
  },
  pinField: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 10,
    color: CryptafColors.white,
    paddingHorizontal: 12,
    height: 46,
    marginBottom: 12,
  },
  profileLinkBtn: {
    backgroundColor: CryptafColors.surface,
    borderColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
  },
  profileLinkText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
  },
});
