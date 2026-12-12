import React, { useRef, useState } from 'react';
import {
  Dimensions,
  Image,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { SolidButton } from '../components/SolidButton';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  onNavigate: (next: 'login' | 'signup') => void;
}

const { width } = Dimensions.get('window');

const SLIDES = [
  {
    icon: 'shield-outline' as const,
    title: 'Your Digital Legacy, Secured',
    subtitle:
      'Store your most important documents with military-grade AES-256 encryption',
  },
  {
    icon: 'lock-closed-outline' as const,
    secondIcon: 'finger-print-outline' as const,
    title: 'Client-Side File Encryption',
    subtitle:
      'Encrypt your sensitive vault documents on your device with AES-256-GCM before upload',
  },
  {
    icon: 'people-outline' as const,
    title: 'Nominee Management',
    subtitle:
      "Designate trusted nominees who can access your vault with our 72-hour Dead Man's Switch",
  },
  {
    icon: 'rocket-outline' as const,
    title: 'Get Started',
    subtitle: 'Join thousands securing their digital legacy',
  },
];

export const OnboardingScreen: React.FC<Props> = ({ onNavigate }) => {
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [currentPage, setCurrentPage] = useState(0);

  const handleScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const page = Math.round(e.nativeEvent.contentOffset.x / width);
    setCurrentPage(page);
  };

  const goToPage = (page: number) => {
    scrollRef.current?.scrollTo({ x: page * width, animated: true });
    setCurrentPage(page);
  };

  const completeOnboarding = async (next: 'login' | 'signup') => {
    try {
      await AsyncStorage.setItem('onboarding_done', 'true');
    } catch {
      // Non-fatal in Expo Go
    }
    onNavigate(next);
  };

  return (
    <AnimatedBackground>
      <SafeAreaView style={styles.safeArea}>
        {/* Top Bar with Logo + Skip */}
        <View style={styles.topBar}>
          <Image
            source={require('../../assets/logo.png')}
            style={styles.topLogo}
            resizeMode="contain"
          />
          {currentPage < 3 ? (
            <TouchableOpacity onPress={() => goToPage(3)} style={styles.skipBtn}>
              <Text style={styles.skipText}>Skip</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ height: 48 }} />
          )}
        </View>

        {/* Horizontal Slides */}
        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={handleScrollEnd}
          style={styles.pager}
        >
          {SLIDES.map((slide, idx) => (
            <View key={idx} style={[styles.slide, { width }]}>
              <View style={styles.iconCircle}>
                {slide.secondIcon ? (
                  <View style={styles.dualIconRow}>
                    <Ionicons
                      name={slide.icon}
                      size={54}
                      color={CryptafColors.gold}
                    />
                    <Ionicons
                      name={slide.secondIcon}
                      size={54}
                      color={CryptafColors.gold}
                    />
                  </View>
                ) : (
                  <Ionicons
                    name={slide.icon}
                    size={72}
                    color={CryptafColors.gold}
                  />
                )}
              </View>
              <Text style={styles.slideTitle}>{slide.title}</Text>
              <Text style={styles.slideSubtitle}>{slide.subtitle}</Text>
            </View>
          ))}
        </ScrollView>

        {/* Bottom Indicators & Action Buttons */}
        <View style={styles.bottomSection}>
          <View style={styles.dotsRow}>
            {SLIDES.map((_, idx) => (
              <View
                key={idx}
                style={[
                  styles.dot,
                  currentPage === idx ? styles.dotActive : styles.dotInactive,
                ]}
              />
            ))}
          </View>

          {currentPage < 3 ? (
            <SolidButton
              text="Next"
              onPressed={() => goToPage(currentPage + 1)}
            />
          ) : (
            <View style={styles.finalButtons}>
              <SolidButton
                text="Create Account"
                onPressed={() => completeOnboarding('signup')}
              />
              <View style={{ height: 16 }} />
              <TouchableOpacity
                style={styles.outlinedLoginBtn}
                onPress={() => completeOnboarding('login')}
              >
                <Text style={styles.outlinedLoginText}>Login</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  topLogo: {
    width: 40,
    height: 40,
  },
  skipBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  skipText: {
    color: CryptafColors.textMuted,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 16,
  },
  pager: {
    flex: 1,
  },
  slide: {
    paddingHorizontal: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircle: {
    width: 160,
    height: 160,
    borderRadius: 80,
    backgroundColor: 'rgba(201, 168, 76, 0.1)',
    borderWidth: 2,
    borderColor: 'rgba(201, 168, 76, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 48,
    shadowColor: CryptafColors.gold,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 30,
  },
  dualIconRow: {
    flexDirection: 'row',
    gap: 8,
  },
  slideTitle: {
    fontSize: 28,
    fontFamily: CryptafFonts.bold,
    color: CryptafColors.white,
    letterSpacing: 0.5,
    textAlign: 'center',
    marginBottom: 16,
  },
  slideSubtitle: {
    fontSize: 16,
    fontFamily: CryptafFonts.regular,
    color: CryptafColors.textSecondary,
    lineHeight: 24,
    textAlign: 'center',
  },
  bottomSection: {
    padding: 24,
  },
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginBottom: 32,
  },
  dot: {
    height: 8,
    borderRadius: 4,
    marginHorizontal: 4,
  },
  dotActive: {
    width: 24,
    backgroundColor: CryptafColors.gold,
  },
  dotInactive: {
    width: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  finalButtons: {
    width: '100%',
  },
  outlinedLoginBtn: {
    width: '100%',
    height: 52,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: CryptafColors.goldBorder,
    backgroundColor: 'rgba(201, 168, 76, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlinedLoginText: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 16,
    letterSpacing: 0.5,
  },
});
