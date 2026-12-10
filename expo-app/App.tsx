import React, { useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SplashScreen } from './src/screens/SplashScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { LoginScreen } from './src/screens/LoginScreen';
import { SignupScreen } from './src/screens/SignupScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';

type AppRoute = 'splash' | 'onboarding' | 'login' | 'signup' | 'dashboard';

export default function App() {
  const [route, setRoute] = useState<AppRoute>('splash');
  const [userEmail, setUserEmail] = useState<string>('');

  return (
    <>
      <StatusBar style="light" />
      {route === 'splash' && (
        <SplashScreen onComplete={(next) => setRoute(next)} />
      )}
      {route === 'onboarding' && (
        <OnboardingScreen onNavigate={(next) => setRoute(next)} />
      )}
      {route === 'login' && (
        <LoginScreen
          onLoginSuccess={(email) => {
            setUserEmail(email);
            setRoute('dashboard');
          }}
          onGoSignup={() => setRoute('signup')}
          onGoOnboarding={() => setRoute('onboarding')}
        />
      )}
      {route === 'signup' && (
        <SignupScreen
          onSignupSuccess={(email) => {
            setUserEmail(email);
            setRoute('dashboard');
          }}
          onGoLogin={() => setRoute('login')}
        />
      )}
      {route === 'dashboard' && (
        <DashboardScreen
          userEmail={userEmail}
          onSignOut={() => {
            setUserEmail('');
            setRoute('login');
          }}
        />
      )}
    </>
  );
}
