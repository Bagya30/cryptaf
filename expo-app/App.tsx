import React, { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { User } from 'firebase/auth';
import { SplashScreen } from './src/screens/SplashScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { SignupScreen } from './src/screens/SignupScreen';
import { EmailVerificationScreen } from './src/screens/EmailVerificationScreen';
import { TwoFactorVerificationScreen } from './src/screens/TwoFactorVerificationScreen';
import { PinLockScreen } from './src/screens/PinLockScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import {
  fetchUserSecurityState,
  signOutUser,
  subscribeAuthChanges,
} from './src/services/authService';
import { InactivityMonitor } from './src/services/inactivityService';
import { isPinConfigured } from './src/services/pinBiometricService';

type UnauthRoute = 'splash' | 'onboarding' | 'login' | 'signup';

export default function App() {
  const [unauthRoute, setUnauthRoute] = useState<UnauthRoute>('splash');
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [twoFactorPassed, setTwoFactorPassed] = useState(false);
  const [pinLocked, setPinLocked] = useState(false);

  const monitorRef = useRef<InactivityMonitor | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeAuthChanges(async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setEmailVerified(false);
        setTwoFactorRequired(false);
        setTwoFactorPassed(false);
        setPinLocked(false);
        monitorRef.current?.stop();
        return;
      }

      setEmailVerified(nextUser.emailVerified);
      const secState = await fetchUserSecurityState(nextUser.uid);
      setTwoFactorRequired(secState.twoFactorEnabled);
      setTwoFactorPassed(!secState.twoFactorEnabled);

      const hasPin = await isPinConfigured();
      setPinLocked(hasPin);
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!user || !emailVerified || (twoFactorRequired && !twoFactorPassed) || pinLocked) {
      monitorRef.current?.stop();
      return;
    }

    const monitor = new InactivityMonitor(async () => {
      const hasPin = await isPinConfigured();
      if (hasPin) {
        setPinLocked(true);
      } else {
        await signOutUser();
        setUnauthRoute('login');
      }
    }, 5 * 60 * 1000);

    monitorRef.current = monitor;
    monitor.start();

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        monitor.reset();
      }
    });

    return () => {
      monitor.stop();
      appStateSub.remove();
    };
  }, [user, emailVerified, twoFactorRequired, twoFactorPassed, pinLocked]);

  const handleSignOut = async () => {
    await signOutUser();
    setUser(null);
    setUnauthRoute('login');
  };

  let activeScreen: React.ReactNode;

  if (!user) {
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
            setEmailVerified(u.emailVerified);
          }}
          onGoLogin={() => setUnauthRoute('login')}
        />
      );
    } else {
      activeScreen = (
        <LoginScreen
          onLoginSuccess={(u) => {
            setUser(u);
            setEmailVerified(u.emailVerified);
          }}
          onGoSignup={() => setUnauthRoute('signup')}
          onGoOnboarding={() => setUnauthRoute('onboarding')}
        />
      );
    }
  } else if (!emailVerified) {
    activeScreen = (
      <EmailVerificationScreen
        email={user.email || ''}
        onVerified={() => setEmailVerified(true)}
        onSignOut={handleSignOut}
      />
    );
  } else if (twoFactorRequired && !twoFactorPassed) {
    activeScreen = (
      <TwoFactorVerificationScreen
        totpSecret={null}
        onSuccess={() => setTwoFactorPassed(true)}
        onCancel={handleSignOut}
      />
    );
  } else if (pinLocked) {
    activeScreen = (
      <PinLockScreen
        onUnlock={() => setPinLocked(false)}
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
          userEmail={user.email || user.uid}
          onSignOut={handleSignOut}
        />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {activeScreen}
    </SafeAreaProvider>
  );
}
