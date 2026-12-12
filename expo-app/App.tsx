import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  Oxanium_400Regular,
  Oxanium_500Medium,
  Oxanium_600SemiBold,
  Oxanium_700Bold,
  useFonts,
} from '@expo-google-fonts/oxanium';
import { User } from 'firebase/auth';
import { AnimatedBackground } from './src/components/AnimatedBackground';
import { GlassContainer } from './src/components/GlassContainer';
import { GradientButton } from './src/components/GradientButton';
import { SplashScreen } from './src/screens/SplashScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { SignupScreen } from './src/screens/SignupScreen';
import { EmailVerificationScreen } from './src/screens/EmailVerificationScreen';
import { PinLockScreen } from './src/screens/PinLockScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import {
  fetchUserSecurityState,
  hasProviderTotp,
  isInvalidSessionError,
  signOutUser,
  subscribeAuthChanges,
  validateCurrentSession,
} from './src/services/authService';
import {
  AuthSessionSnapshot,
  createInitialAuthSnapshot,
  isSecurityResultCurrent,
  resolveAuthGateStatus,
} from './src/services/authStateMachine';
import { clearPreviousExportCache } from './src/services/decryptedFileExport';
import { InactivityMonitor } from './src/services/inactivityService';
import {
  isPinConfigured,
} from './src/services/pinBiometricService';
import { CryptafColors } from './src/theme/cryptafTheme';

type UnauthRoute = 'splash' | 'onboarding' | 'login' | 'signup';

export default function App() {
  const [fontsLoaded] = useFonts({
    Oxanium_400Regular,
    Oxanium_500Medium,
    Oxanium_600SemiBold,
    Oxanium_700Bold,
  });
  const [unauthRoute, setUnauthRoute] = useState<UnauthRoute>('splash');
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<AuthSessionSnapshot>(
    createInitialAuthSnapshot
  );

  const sessionRef = useRef<AuthSessionSnapshot>(session);
  sessionRef.current = session;
  const monitorRef = useRef<InactivityMonitor | null>(null);

  useEffect(() => {
    clearPreviousExportCache();
  }, []);

  const loadSecurityForUser = useCallback(async (u: User) => {
    const nextEpoch = sessionRef.current.epoch + 1;
    const loadingSnap: AuthSessionSnapshot = {
      epoch: nextEpoch,
      uid: u.uid,
      emailVerified: u.emailVerified,
      twoFactorEnabled: false,
      twoFactorPassed: false,
      pinConfigured: false,
      pinUnlocked: false,
      securityStatus: 'loading',
      securityError: null,
    };
    sessionRef.current = loadingSnap;
    setSession(loadingSnap);

    try {
      if (!(await validateCurrentSession(u))) {
        if (isSecurityResultCurrent(sessionRef.current, nextEpoch, u.uid)) {
          const clearedSnap: AuthSessionSnapshot = {
            ...createInitialAuthSnapshot(),
            epoch: nextEpoch + 1,
          };
          sessionRef.current = clearedSnap;
          setSession(clearedSnap);
          setUser(null);
          setUnauthRoute('login');
        }
        return;
      }
      if (!isSecurityResultCurrent(sessionRef.current, nextEpoch, u.uid)) return;
      if (u.emailVerified !== sessionRef.current.emailVerified) {
        const refreshedSnap = { ...sessionRef.current, emailVerified: u.emailVerified };
        sessionRef.current = refreshedSnap;
        setSession(refreshedSnap);
      }
      if (!u.emailVerified) return;

      const [secState, hasPin, providerTotp] = await Promise.all([
        fetchUserSecurityState(u.uid),
        isPinConfigured(u.uid),
        hasProviderTotp(u),
      ]);

      if (!isSecurityResultCurrent(sessionRef.current, nextEpoch, u.uid)) {
        return; // Discard stale async result from previous account/epoch
      }

      const loadedSnap: AuthSessionSnapshot = {
        ...sessionRef.current,
        twoFactorEnabled: secState.twoFactorEnabled,
        twoFactorPassed: providerTotp,
        pinConfigured: hasPin,
        pinUnlocked: !hasPin,
        securityStatus: 'loaded',
        securityError: null,
      };
      sessionRef.current = loadedSnap;
      setSession(loadedSnap);
    } catch (err: any) {
      if (!isSecurityResultCurrent(sessionRef.current, nextEpoch, u.uid)) {
        return;
      }
      if (isInvalidSessionError(err)) {
        await signOutUser().catch(() => {});
        if (!isSecurityResultCurrent(sessionRef.current, nextEpoch, u.uid)) return;
        const clearedSnap: AuthSessionSnapshot = {
          ...createInitialAuthSnapshot(),
          epoch: sessionRef.current.epoch + 1,
        };
        sessionRef.current = clearedSnap;
        setSession(clearedSnap);
        setUser(null);
        setUnauthRoute('login');
        return;
      }
      const errSnap: AuthSessionSnapshot = {
        ...sessionRef.current,
        securityStatus: 'error',
        securityError:
          err?.message || 'Unable to verify account security settings.',
      };
      sessionRef.current = errSnap;
      setSession(errSnap);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeAuthChanges((nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        const empty: AuthSessionSnapshot = {
          ...createInitialAuthSnapshot(),
          epoch: sessionRef.current.epoch + 1,
        };
        sessionRef.current = empty;
        setSession(empty);
        monitorRef.current?.stop();
        return;
      }
      loadSecurityForUser(nextUser);
    });

    return unsubscribe;
  }, [loadSecurityForUser]);

  const gateStatus = session.uid === user?.uid
    ? resolveAuthGateStatus(session)
    : user ? 'loading_security' : 'unauthenticated';

  const handleSignOut = useCallback(async () => {
    const previous = sessionRef.current;
    const pending = { ...createInitialAuthSnapshot(), epoch: previous.epoch + 1 };
    sessionRef.current = pending;
    setSession(pending);
    setUser(null);
    setUnauthRoute('login');
    try {
      await signOutUser();
    } catch {
      Alert.alert('Sign-out incomplete', 'The vault is closed. Sign in again to proceed.');
    }
  }, []);

  useEffect(() => {
    if (gateStatus !== 'authenticated' || !user) {
      monitorRef.current?.stop();
      return;
    }

    const activeUid = user.uid;
    const monitor = new InactivityMonitor(async () => {
      const lockEpoch = sessionRef.current.epoch;
      const hasPin = await isPinConfigured(activeUid).catch(() => false);
      if (sessionRef.current.uid !== activeUid || sessionRef.current.epoch !== lockEpoch) return;
      if (hasPin) {
        setSession((prev) =>
          prev.uid === activeUid ? { ...prev, pinUnlocked: false } : prev
        );
      } else {
        await handleSignOut();
      }
    }, 5 * 60 * 1000);

    monitorRef.current = monitor;
    monitor.start();

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        monitor.checkElapsed();
      }
    });

    return () => {
      monitor.stop();
      appStateSub.remove();
    };
  }, [gateStatus, user, handleSignOut]);

  let activeScreen: React.ReactNode;

  if (gateStatus === 'unauthenticated' || !user) {
    if (unauthRoute === 'splash') {
      activeScreen = (
        <SplashScreen onComplete={(next) => setUnauthRoute(next)} />
      );
    } else if (unauthRoute === 'onboarding') {
      activeScreen = (
        <OnboardingScreen onNavigate={(next) => setUnauthRoute(next)} />
      );
    } else if (unauthRoute === 'signup') {
      activeScreen = (
        <SignupScreen
          onSignupSuccess={(u) => {
            setUser(u);
            loadSecurityForUser(u);
          }}
          onGoLogin={() => setUnauthRoute('login')}
        />
      );
    } else {
      activeScreen = (
        <LoginScreen
          onLoginSuccess={(u) => {
            setUser(u);
            loadSecurityForUser(u);
          }}
          onGoSignup={() => setUnauthRoute('signup')}
          onGoOnboarding={() => setUnauthRoute('onboarding')}
        />
      );
    }
  } else if (gateStatus === 'email_unverified') {
    activeScreen = (
      <EmailVerificationScreen
        email={user.email || ''}
        onVerified={() => loadSecurityForUser(user)}
        onSignOut={handleSignOut}
      />
    );
  } else if (gateStatus === 'loading_security') {
    activeScreen = (
      <AnimatedBackground>
        <View style={styles.gateCenter}>
          <ActivityIndicator size="large" color={CryptafColors.gold} />
          <Text style={styles.gateText}>Verifying vault security state...</Text>
        </View>
      </AnimatedBackground>
    );
  } else if (gateStatus === 'security_error') {
    activeScreen = (
      <AnimatedBackground>
        <View style={styles.gateCenter}>
          <GlassContainer>
            <Text style={styles.errorTitle}>Security Verification Failed</Text>
            <Text style={styles.errorDesc}>
              {session.securityError ||
                'Unable to load security settings. Vault access is blocked.'}
            </Text>
            <GradientButton
              text="Retry"
              onPressed={() => loadSecurityForUser(user)}
            />
            <TouchableOpacity style={styles.signOutLink} onPress={handleSignOut}>
              <Text style={styles.signOutText}>Sign Out</Text>
            </TouchableOpacity>
          </GlassContainer>
        </View>
      </AnimatedBackground>
    );
  } else if (gateStatus === 'totp_required') {
    activeScreen = (
      <AnimatedBackground>
        <View style={styles.gateCenter}>
          <GlassContainer>
            <Text style={styles.errorTitle}>Authenticator Setup Required</Text>
            <Text style={styles.errorDesc}>
              This account uses a legacy authenticator. Sign in with Flutter or contact support to move to a supported authenticator.
            </Text>
            <GradientButton text="Sign Out" onPressed={handleSignOut} />
          </GlassContainer>
        </View>
      </AnimatedBackground>
    );
  } else if (gateStatus === 'pin_locked') {
    activeScreen = (
      <PinLockScreen
        uid={user.uid}
        onUnlock={() => setSession((prev) =>
          isSecurityResultCurrent(prev, session.epoch, user.uid)
            ? { ...prev, pinUnlocked: true }
            : prev
        )}
        onSignOut={handleSignOut}
      />
    );
  } else {
    activeScreen = (
      <View
        style={{ flex: 1 }}
        onTouchStart={() => monitorRef.current?.reset()}
      >
        <DashboardScreen
          key={user.uid}
          uid={user.uid}
          userEmail={user.email || user.uid}
          onLockNow={() => {
            if (!session.pinConfigured) {
              void handleSignOut();
              return;
            }
            setSession((prev) => ({ ...prev, pinUnlocked: false }));
          }}
          onSignOut={handleSignOut}
        />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {fontsLoaded ? (
        activeScreen
      ) : (
        <View style={styles.gateCenter}>
          <ActivityIndicator size="large" color={CryptafColors.gold} />
        </View>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  gateCenter: {
    flex: 1,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gateText: {
    color: CryptafColors.gold,
    marginTop: 14,
    fontSize: 14,
    fontWeight: '600',
  },
  errorTitle: {
    color: CryptafColors.white,
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 8,
  },
  errorDesc: {
    color: CryptafColors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 20,
  },
  signOutLink: {
    marginTop: 16,
    alignItems: 'center',
  },
  signOutText: {
    color: CryptafColors.textMuted,
    fontSize: 13,
  },
});
