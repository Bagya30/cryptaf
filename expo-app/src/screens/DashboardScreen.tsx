import React, { useCallback, useEffect, useState } from 'react';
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
import { collection, getDocs, query, where } from 'firebase/firestore';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { getFirebaseServices, IS_PROVIDER_STAGING } from '../config/firebase';
import { fetchUserSecurityState } from '../services/authService';
import {
  EmergencySettingsState,
  NomineeRecord,
  fetchEmergencySettings,
  fetchNominees,
  hasCanonicalNomineeBinding,
} from '../services/emergencyNomineeService';
import {
  calculateSecurityScore,
  fetchActivityLogs,
  getSecurityRecommendations,
} from '../services/personalSecurityService';
import { fetchUserKeyBundle, VaultKeyBundleLookup } from '../services/vaultKeySessionService';
import { VaultFileRecord, fetchUserVaultFiles } from '../services/vaultService';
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
import { ProfileScreen } from './ProfileScreen';

interface Props {
  uid: string;
  userEmail: string;
  onLockNow: () => void;
  onSignOut: () => void;
}

type KeyBundleStatus = VaultKeyBundleLookup | { state: 'loading' } | { state: 'failed' };

type TabKey = 'vault' | 'upload' | 'nominees' | 'passwords' | 'profile';

const TAB_TITLES: Record<TabKey, string> = {
  vault: 'Cryptaf',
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
  const [vaultFiles, setVaultFiles] = useState<VaultFileRecord[]>([]);
  const [nominees, setNominees] = useState<NomineeRecord[]>([]);
  const [emergencyState, setEmergencyState] = useState<EmergencySettingsState>({
    emergencyEnabled: false,
    emergencyStatus: 'disabled',
    emergencyDurationHours: 72,
    effectiveDeadline: null,
  });
  const [activityLogs, setActivityLogs] = useState<
    Awaited<ReturnType<typeof fetchActivityLogs>>
  >([]);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [emailVerified, setEmailVerified] = useState(false);
  const [subScreen, setSubScreen] = useState<
    | null
    | 'files'
    | 'view'
    | 'search'
    | 'trash'
    | 'wizard'
    | 'wizardUpload'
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
  const [wizardDestination, setWizardDestination] = useState<null | "wizardUpload" | "addNominee" | "securitySettings" | "notes">(null);
  const finishWizardDestination = () => {
    setSubScreen(wizardDestination ? 'wizard' : null);
    setWizardDestination(null);
  };
  const [legalTopic, setLegalTopic] = useState<LegalTopic>('info');
  const [selectedFile, setSelectedFile] = useState<VaultFileRecord | null>(null);

  const loadDashboardData = useCallback(async () => {
    const { auth, db } = getFirebaseServices();
    setEmailVerified(Boolean(auth?.currentUser?.emailVerified));
    const [hasPin, avail, enabled, files, noms, emg, logs, sec] =
      await Promise.all([
        isPinConfigured(uid),
        isBiometricAvailable(),
        isBiometricEnabled(uid),
        fetchUserVaultFiles(uid, false).catch(() => []),
        fetchNominees(uid).catch(() => []),
        fetchEmergencySettings(uid).catch(() => ({
          emergencyEnabled: false,
          emergencyStatus: 'disabled',
          emergencyDurationHours: 72,
          effectiveDeadline: null,
        })),
        fetchActivityLogs(uid).catch(() => []),
        fetchUserSecurityState(uid).catch(() => ({
          twoFactorEnabled: false,
          biometricsEnabled: false,
        })),
      ]);
    setPinConfigured(hasPin);
    setBioAvailable(avail);
    setBioEnabled(enabled);
    setVaultFiles(files);
    setNominees(noms);
    setEmergencyState(emg);
    setActivityLogs(logs);
    setTwoFactorEnabled(sec.twoFactorEnabled);

    if (db) {
      getDocs(
        query(
          collection(db, 'users', uid, 'notifications'),
          where('read', '==', false)
        )
      )
        .then((snap) => setUnreadNotifications(snap.size))
        .catch(() => setUnreadNotifications(0));
    }
  }, [uid]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData, subScreen, activeTab]);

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
    const returnScreen = openingFile ? 'view' : wizardDestination;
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
        key={selectedFile.id}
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
  const boundNominees = nominees.filter(hasCanonicalNomineeBinding).length;
  if (subScreen === 'wizardUpload') {
    return (
      <SafeAreaView style={{ flex: 1 }}>
        <GradientButton text="Back" onPressed={finishWizardDestination} />
        <FileUploadScreen
          uid={uid}
          ownerRootDEKBase64={ownerRootDEK}
          onRequireKeyUnlock={() => setSubScreen('keyGate')}
          onUploadComplete={finishWizardDestination}
        />
      </SafeAreaView>
    );
  }
  if (subScreen === 'wizard') {
    return (
      <SetupWizardScreen
        uid={uid}
        onUploadFile={() => { setWizardDestination('wizardUpload'); setSubScreen('wizardUpload'); }}
        onAddNominee={() => { setWizardDestination('addNominee'); setSubScreen('addNominee'); }}
        onOpenSecurity={() => { setWizardDestination('securitySettings'); setSubScreen('securitySettings'); }}
        onWriteNote={() => { setWizardDestination('notes'); setSubScreen('notes'); }}
        onBack={() => setSubScreen(null)}
      />
    );
  }
  if (subScreen === 'addNominee') {
    return (
      <AddNomineeScreen
        uid={uid}
        onAdded={finishWizardDestination}
        onBack={finishWizardDestination}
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
        emailVerified={emailVerified}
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
        onBack={finishWizardDestination}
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
        onBack={finishWizardDestination}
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

  const totalBytes = vaultFiles.reduce((acc, f) => acc + (f.sizeBytes || 0), 0);
  const usedMb = totalBytes / (1024 * 1024);
  const quotaPct = Math.min(100, (totalBytes / (1024 * 1024 * 1024)) * 100);
  const setupDoneCount = [
    emailVerified,
    Boolean(keyBundle),
    pinConfigured,
    nominees.length > 0,
    emergencyState.emergencyEnabled,
  ].filter(Boolean).length;
  const setupPct = Math.round((setupDoneCount / 5) * 100);
  const vaultStatus = {
    absent: { title: 'VAULT UNENROLLED', detail: 'Enroll your Root Key in Setup Wizard to encrypt files', badge: 'UNENROLLED', score: 'SETUP' },
    loading: { title: 'CHECKING VAULT KEY', detail: 'Looking up your existing vault key', badge: 'CHECKING', score: 'KEY' },
    failed: { title: 'VAULT KEY UNAVAILABLE', detail: 'Reconnect and retry the key check in Setup Wizard', badge: 'UNAVAILABLE', score: 'KEY' },
    unsupported: { title: 'VAULT KEY UNSUPPORTED', detail: 'Update the app to open your existing vault key', badge: 'UNSUPPORTED', score: 'KEY' },
    ready: ownerRootDEK
      ? { title: 'VAULT SECURED', detail: 'Per-user AES-256-GCM key unlocked', badge: 'KEY UNLOCKED', score: 'SCORE' }
      : { title: 'VAULT LOCKED', detail: 'Tap Vault Files or Upload to unlock Root Key', badge: 'KEY LOCKED', score: 'SCORE' },
  }[keyBundleStatus.state];
  const securityScore = calculateSecurityScore({
    has2FA: twoFactorEnabled,
    hasEmergencyProtocol: emergencyState.emergencyEnabled,
    nomineeCount: nominees.length,
    fileCount: vaultFiles.length,
  });
  const insights = getSecurityRecommendations({
    has2FA: twoFactorEnabled,
    hasEmergencyProtocol: emergencyState.emergencyEnabled,
    nomineeCount: nominees.length,
    fileCount: vaultFiles.length,
  });

  const handleOpenModule = (key: string) => {
    if (key === 'documents') setSubScreen('files');
    else if (key === 'trash') setSubScreen('trash');
    else if (key === 'emergency') setSubScreen('emergency');
    else if (key === 'notes') setSubScreen('notes');
    else if (key === 'will') setSubScreen('will');
    else if (key === 'expiry') setSubScreen('expiry');
    else if (key === 'health') setSubScreen('health');
    else if (key === 'scan') setSubScreen('scan');
    else if (key === 'medical') setSubScreen('medical');
    else if (key === 'assistant') setSubScreen('assistant');
    else if (key === 'upload') setActiveTab('upload');
    else notifyPendingModule(key, '');
  };

  const confirmSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out of Cryptaf?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: onSignOut },
    ]);
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.container}>
        {/* Original Flutter AppBar */}
        <View style={styles.appBar}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            ellipsizeMode="tail"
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
              accessibilityRole="button" accessibilityLabel="Search"
              onPress={() => setSubScreen('search')}
            >
              <Ionicons name="search" size={22} color={CryptafColors.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconAction}
              accessibilityRole="button" accessibilityLabel="Notifications"
              onPress={() => setSubScreen('notifications')}
            >
              <Ionicons
                name="notifications-outline"
                size={22}
                color={CryptafColors.textSecondary}
              />
              {unreadNotifications > 0 ? (
                <View style={styles.unreadBadge}>
                  <Text style={styles.unreadBadgeText}>
                    {unreadNotifications > 9 ? '9+' : unreadNotifications}
                  </Text>
                </View>
              ) : null}
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Sign out" style={styles.iconAction} onPress={confirmSignOut}>
              <MaterialIcons
                name="logout"
                size={22}
                color={CryptafColors.textSecondary}
              />
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContent}>
          {activeTab === 'vault' ? (
            <>
              {/* 1. Setup Wizard Progress Card (auto-hides at 100%) */}
              {setupPct < 100 ? (
                <GlassContainer style={{ marginBottom: 18 }} contentStyle={{ padding: 16 }}>
                  <View style={styles.setupHeader}>
                    <Text style={styles.setupTitle}>Vault Setup Progress</Text>
                    <Text style={styles.setupPercent}>{setupPct}% Complete</Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${setupPct}%` }]} />
                  </View>
                  <Text style={styles.setupDesc}>
                    {setupDoneCount} of 5 security steps completed to protect your vault.
                  </Text>
                  <TouchableOpacity
                    style={styles.wizardBtn}
                    onPress={() => setSubScreen('wizard')}
                  >
                    <Ionicons name="sparkles" size={16} color={CryptafColors.cyan} />
                    <Text style={styles.wizardBtnText}>Continue Setup Wizard</Text>
                  </TouchableOpacity>
                </GlassContainer>
              ) : null}

              {/* 2. VAULT STATUS Card + Derived Security Score Ring */}
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => setSubScreen('health')}
                style={styles.vaultCard}
              >
                <View style={styles.lockCircle}>
                  <Ionicons
                    name={
                      !keyBundle
                        ? 'shield-outline'
                        : ownerRootDEK
                          ? 'lock-closed'
                          : 'lock-open-outline'
                    }
                    size={22}
                    color={!keyBundle ? CryptafColors.warning : CryptafColors.gold}
                  />
                </View>
                <View style={styles.vaultCardCenter}>
                  <Text style={styles.vaultSecuredTitle}>
                    {vaultStatus.title}
                  </Text>
                  <Text style={styles.vaultSyncText}>
                    {vaultStatus.detail}
                  </Text>
                  <View
                    style={[
                      styles.securedPill,
                      !keyBundle && {
                        backgroundColor: 'rgba(255, 171, 64, 0.14)',
                        borderColor: 'rgba(255, 171, 64, 0.45)',
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.securedDot,
                        !keyBundle && { backgroundColor: CryptafColors.warning },
                      ]}
                    />
                    <Text
                      style={[
                        styles.securedPillText,
                        !keyBundle && { color: CryptafColors.warning },
                      ]}
                    >
                      {vaultStatus.badge}
                    </Text>
                  </View>
                </View>
                <View
                  style={[
                    styles.scoreRing,
                    !keyBundle && { borderColor: CryptafColors.warning },
                  ]}
                >
                  <Text style={styles.scoreNumber}>
                    {keyBundle ? securityScore : '—'}
                  </Text>
                  <Text style={styles.scoreLabel}>
                    {vaultStatus.score}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* 3. Three Stat Cards */}
              <View style={styles.statsRow}>
                <GlassContainer style={styles.statCard} contentStyle={styles.statInner}>
                  <Ionicons name="document-text-outline" size={20} color={CryptafColors.gold} />
                  <Text style={styles.statVal}>{vaultFiles.length}</Text>
                  <Text style={styles.statLbl}>Total Files</Text>
                </GlassContainer>
                <GlassContainer style={styles.statCard} contentStyle={styles.statInner}>
                  <Ionicons name="people-outline" size={20} color={CryptafColors.cyan} />
                  <Text style={styles.statVal}>{nominees.length}</Text>
                  <Text style={styles.statLbl}>Nominees</Text>
                </GlassContainer>
                <GlassContainer style={styles.statCard} contentStyle={styles.statInner}>
                  <Ionicons name="cloud-outline" size={20} color={CryptafColors.gold} />
                  <Text style={styles.statVal}>{usedMb.toFixed(1)}</Text>
                  <Text style={styles.statLbl}>MB Used</Text>
                </GlassContainer>
              </View>

              {/* 4. Storage Status Card */}
              <GlassContainer style={{ marginBottom: 20 }} contentStyle={{ padding: 16 }}>
                <View style={styles.setupHeader}>
                  <Text style={styles.cardSubHeading}>Storage Status</Text>
                  <Text style={styles.storageQuota}>
                    {usedMb.toFixed(2)} MB stored · {IS_PROVIDER_STAGING ? '10 MB encrypted file cap' : '25 MB/file cap'}
                  </Text>
                </View>
                <View style={styles.progressTrack}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${Math.max(2, quotaPct)}%`, backgroundColor: CryptafColors.gold },
                    ]}
                  />
                </View>
              </GlassContainer>

              {/* 5. Quick Actions Horizontal Pills */}
              <Text style={styles.sectionHeading}>Quick Actions</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.pillsRow}
                style={{ marginBottom: 22 }}
              >
                {QUICK_MODULES.map((mod) => (
                  <TouchableOpacity
                    key={mod.key}
                    style={styles.quickPill}
                    onPress={() => handleOpenModule(mod.key)}
                  >
                    <Ionicons name={mod.icon} size={17} color={CryptafColors.gold} />
                    <Text style={styles.quickPillText}>{mod.label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* 6. Recent Files Carousel */}
              <View style={styles.sectionRow}>
                <Text style={styles.sectionHeading}>Recent Files</Text>
                <TouchableOpacity onPress={() => setSubScreen('files')}>
                  <Text style={styles.viewAllText}>View All</Text>
                </TouchableOpacity>
              </View>
              {vaultFiles.length === 0 ? (
                <GlassContainer style={{ marginBottom: 22 }} contentStyle={{ padding: 16 }}>
                  <Text style={styles.emptyText}>
                    No encrypted files yet. Tap Upload or Scan to add your first document.
                  </Text>
                </GlassContainer>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.recentRow}
                  style={{ marginBottom: 22 }}
                >
                  {vaultFiles.slice(0, 3).map((file) => (
                    <TouchableOpacity
                      key={file.id}
                      style={styles.recentCard}
                      onPress={() => {
                        setSelectedFile(file);
                        setSubScreen('view');
                      }}
                    >
                      <Ionicons name="lock-closed" size={20} color={CryptafColors.gold} />
                      <Text style={styles.recentName} numberOfLines={1}>
                        {file.fileName}
                      </Text>
                      <Text style={styles.recentMeta}>{file.category}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}

              {/* 7. Categories 2x2 Grid */}
              <Text style={styles.sectionHeading}>Categories</Text>
              <View style={styles.grid}>
                {(
                  [
                    { name: 'Documents', icon: 'document-outline' as const },
                    { name: 'Medical', icon: 'medkit-outline' as const },
                    { name: 'Financial', icon: 'card-outline' as const },
                    { name: 'Legal', icon: 'briefcase-outline' as const },
                  ] as const
                ).map((cat) => {
                  const count = vaultFiles.filter((f) => f.category === cat.name).length;
                  return (
                    <TouchableOpacity
                      key={cat.name}
                      style={styles.gridCard}
                      onPress={() => setSubScreen('files')}
                    >
                      <View style={styles.gridIconWrap}>
                        <Ionicons name={cat.icon} size={22} color={CryptafColors.gold} />
                      </View>
                      <Text style={styles.gridLabel}>{cat.name}</Text>
                      <Text style={styles.catCount}>{count} files</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* 8. Dead Man's Switch Status Card */}
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => setSubScreen('emergency')}
                style={{ marginTop: 22 }}
              >
                <GlassContainer contentStyle={{ padding: 16 }}>
                  <View style={styles.setupHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Ionicons
                        name="timer-outline"
                        size={20}
                        color={emergencyState.emergencyEnabled ? '#4ADE80' : CryptafColors.gold}
                      />
                      <Text style={styles.cardSubHeading}>Dead Man&apos;s Switch</Text>
                    </View>
                    <Text
                      style={[
                        styles.dmsBadge,
                        { color: emergencyState.emergencyEnabled ? '#4ADE80' : CryptafColors.textMuted },
                      ]}
                    >
                      {emergencyState.emergencyEnabled
                        ? `ARMED (${emergencyState.emergencyDurationHours}h)`
                        : 'DISABLED'}
                    </Text>
                  </View>
                  <Text style={styles.emptyText}>
                    {emergencyState.emergencyEnabled && emergencyState.effectiveDeadline
                      ? `Next deadline: ${emergencyState.effectiveDeadline.toLocaleDateString()}`
                      : 'Tap to configure automated emergency inheritance.'}
                  </Text>
                </GlassContainer>
              </TouchableOpacity>

              {/* 9. Nominee Verification Card */}
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => setActiveTab('nominees')}
                style={{ marginTop: 14 }}
              >
                <GlassContainer contentStyle={{ padding: 16 }}>
                  <View style={styles.setupHeader}>
                    <Text style={styles.cardSubHeading}>Nominee Verification</Text>
                    <Text style={styles.setupPercent}>
                      {boundNominees} / {nominees.length} Bound
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${nominees.length > 0 ? (boundNominees / nominees.length) * 100 : 0}%`,
                        },
                      ]}
                    />
                  </View>
                </GlassContainer>
              </TouchableOpacity>

              {/* 10. Recent Activity Feed */}
              <View style={[styles.sectionRow, { marginTop: 22 }]}>
                <Text style={styles.sectionHeading}>Recent Activity</Text>
                <TouchableOpacity onPress={() => setSubScreen('logs')}>
                  <Text style={styles.viewAllText}>View All</Text>
                </TouchableOpacity>
              </View>
              <GlassContainer style={{ marginBottom: 16 }} contentStyle={{ padding: 14 }}>
                {activityLogs.length === 0 ? (
                  <Text style={styles.emptyText}>No recent vault activity recorded.</Text>
                ) : (
                  activityLogs.slice(0, 5).map((log) => {
                    const eventTitle =
                      log.action || (log as { type?: string }).type || 'Vault Event';
                    const timeStr = log.timestampIso
                      ? new Date(log.timestampIso).toLocaleString()
                      : '';
                    return (
                      <View key={log.id} style={styles.activityRow}>
                        <Ionicons name="pulse-outline" size={16} color={CryptafColors.gold} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.activityTitle}>{eventTitle}</Text>
                          <Text style={styles.activitySub} numberOfLines={1}>
                            {log.details}
                            {timeStr ? ` · ${timeStr}` : ''}
                          </Text>
                        </View>
                      </View>
                    );
                  })
                )}
              </GlassContainer>

              {/* 11. Security Insights */}
              <Text style={styles.sectionHeading}>Security Insights</Text>
              <GlassContainer contentStyle={{ padding: 14 }}>
                {insights.slice(0, 3).map((tip, idx) => (
                  <View key={idx} style={styles.insightRow}>
                    <Ionicons
                      name="shield-checkmark-outline"
                      size={16}
                      color={CryptafColors.cyan}
                    />
                    <Text style={styles.insightText}>{tip}</Text>
                  </View>
                ))}
              </GlassContainer>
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
          <ProfileScreen
            uid={uid}
            userEmail={userEmail}
            pinConfigured={pinConfigured}
            bioAvailable={bioAvailable}
            bioEnabled={bioEnabled}
            onPinUpdated={loadDashboardData}
            onBioChanged={setBioEnabled}
            onLockNow={onLockNow}
            onOpenSubScreen={(screen, topic) => {
              if (topic) setLegalTopic(topic);
              setSubScreen(screen);
            }}
          />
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
              style={[styles.navItem, isActive && styles.navItemActive]}
              onPress={() => setActiveTab(tab.key)}
            >
              <Ionicons
                name={isActive ? tab.activeIcon : tab.icon}
                size={21}
                color={isActive ? CryptafColors.white : CryptafColors.textMuted}
              />
              <Text
                style={[
                  styles.navLabel,
                  isActive && { color: CryptafColors.white, fontFamily: CryptafFonts.bold },
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  appBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: 'rgba(10, 10, 10, 0.72)',
  },
  appBarTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 20,
    letterSpacing: 0.4,
    flex: 1,
    minWidth: 0,
    marginRight: 8,
  },
  appBarActions: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 2,
  },
  iconAction: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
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
    fontFamily: CryptafFonts.semiBold,
    fontSize: 11,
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
    fontFamily: CryptafFonts.bold,
    fontSize: 16,
  },
  setupPercent: {
    color: CryptafColors.cyan,
    fontFamily: CryptafFonts.bold,
    fontSize: 13,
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
    fontFamily: CryptafFonts.regular,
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
    fontFamily: CryptafFonts.bold,
    fontSize: 13,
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
    fontFamily: CryptafFonts.bold,
    fontSize: 14,
    letterSpacing: 1,
  },
  vaultSyncText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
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
    fontFamily: CryptafFonts.bold,
    fontSize: 10,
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
    fontFamily: CryptafFonts.bold,
    fontSize: 16,
  },
  scoreLabel: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 9,
  },
  sectionHeading: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 16,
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
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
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
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    gap: 3,
  },
  navItemActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  navLabel: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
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
  unreadBadge: {
    position: 'absolute',
    top: 2,
    right: 1,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    backgroundColor: CryptafColors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  unreadBadgeText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 9,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 16,
  },
  statCard: {
    flex: 1,
  },
  statInner: {
    padding: 12,
    alignItems: 'center',
  },
  statVal: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
    marginTop: 6,
  },
  statLbl: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
    marginTop: 2,
  },
  cardSubHeading: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 14,
  },
  storageQuota: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 12,
  },
  pillsRow: {
    gap: 10,
    paddingRight: 8,
  },
  quickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: 'rgba(201, 168, 76, 0.12)',
    borderWidth: 1,
    borderColor: CryptafColors.goldBorder,
  },
  quickPillText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 12,
  },
  sectionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  viewAllText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
  },
  emptyText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    lineHeight: 18,
  },
  recentRow: {
    gap: 12,
    paddingRight: 8,
  },
  recentCard: {
    width: 148,
    padding: 14,
    borderRadius: 16,
    backgroundColor: CryptafColors.surface,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
    gap: 6,
  },
  recentName: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 13,
  },
  recentMeta: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
  },
  catCount: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
    marginTop: 2,
  },
  dmsBadge: {
    fontFamily: CryptafFonts.bold,
    fontSize: 12,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  activityTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 12,
  },
  activitySub: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.regular,
    fontSize: 11,
  },
  insightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingVertical: 6,
  },
  insightText: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 12,
    flex: 1,
    lineHeight: 17,
  },
});
