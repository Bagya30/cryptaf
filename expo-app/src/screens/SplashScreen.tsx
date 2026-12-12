import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  onComplete: (next: 'onboarding' | 'login') => void;
}

const APP_NAME = 'Cryptaf';

export const SplashScreen: React.FC<Props> = ({ onComplete }) => {
  const pulseAnim = useRef(new Animated.Value(0.95)).current;
  const taglineOpacity = useRef(new Animated.Value(0)).current;
  const [typedCount, setTypedCount] = useState(0);

  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.05,
          duration: 1500,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0.95,
          duration: 1500,
          useNativeDriver: true,
        }),
      ])
    );
    pulse.start();

    const stepMs = Math.floor(1000 / APP_NAME.length);
    const typeTimer = setInterval(() => {
      setTypedCount((prev) => {
        if (prev >= APP_NAME.length) {
          clearInterval(typeTimer);
          return prev;
        }
        return prev + 1;
      });
    }, stepMs);

    const taglineTimer = setTimeout(() => {
      Animated.timing(taglineOpacity, {
        toValue: 1,
        duration: 800,
        useNativeDriver: true,
      }).start();
    }, 1000);

    let navigated = false;
    const navTimer = setTimeout(async () => {
      if (navigated) return;
      navigated = true;
      try {
        const done = await AsyncStorage.getItem('onboarding_done');
        onComplete(done === 'true' ? 'login' : 'onboarding');
      } catch {
        onComplete('onboarding');
      }
    }, 3000);

    return () => {
      pulse.stop();
      clearInterval(typeTimer);
      clearTimeout(taglineTimer);
      clearTimeout(navTimer);
    };
  }, [onComplete, pulseAnim, taglineOpacity]);

  return (
    <View style={styles.container}>
      <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
        <Image
          source={require('../../assets/logo.png')}
          style={styles.logo}
          resizeMode="contain"
        />
      </Animated.View>
      <View style={styles.spacer30} />
      <Text style={styles.title}>{APP_NAME.slice(0, typedCount)}</Text>
      <View style={styles.spacer10} />
      <Animated.Text style={[styles.tagline, { opacity: taglineOpacity }]}>
        Encrypted Digital Vault
      </Animated.Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: CryptafColors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    width: 150,
    height: 150,
  },
  spacer30: {
    height: 30,
  },
  spacer10: {
    height: 10,
  },
  title: {
    fontSize: 42,
    fontFamily: CryptafFonts.bold,
    color: CryptafColors.white,
    letterSpacing: 2,
  },
  tagline: {
    fontSize: 16,
    fontFamily: CryptafFonts.medium,
    color: CryptafColors.gold,
    letterSpacing: 1.2,
  },
});
