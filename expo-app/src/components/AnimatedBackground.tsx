import React, { useEffect, useRef } from 'react';
import { Animated, Dimensions, StyleSheet, View } from 'react-native';
import { CryptafColors } from '../theme/cryptafTheme';

interface Props {
  children: React.ReactNode;
}

const { width, height } = Dimensions.get('window');

export const AnimatedBackground: React.FC<Props> = ({ children }) => {
  const orb1 = useRef(new Animated.Value(0)).current;
  const orb2 = useRef(new Animated.Value(0)).current;
  const orb3 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loopOrb = (anim: Animated.Value, duration: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(anim, {
            toValue: 1,
            duration: duration / 2,
            useNativeDriver: true,
          }),
          Animated.timing(anim, {
            toValue: 0,
            duration: duration / 2,
            useNativeDriver: true,
          }),
        ])
      );

    const a1 = loopOrb(orb1, 9000);
    const a2 = loopOrb(orb2, 11000);
    const a3 = loopOrb(orb3, 7000);
    a1.start();
    a2.start();
    a3.start();
    return () => {
      a1.stop();
      a2.stop();
      a3.stop();
    };
  }, [orb1, orb2, orb3]);

  return (
    <View style={styles.container}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {/* Orb 1: Gold - top left */}
        <Animated.View
          style={[
            styles.orb,
            {
              width: 380,
              height: 380,
              borderRadius: 190,
              backgroundColor: CryptafColors.auroraGold,
              top: height * 0.08,
              left: width * 0.05,
              transform: [
                {
                  translateX: orb1.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-30, 40],
                  }),
                },
                {
                  translateY: orb1.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-20, 35],
                  }),
                },
              ],
            },
          ]}
        />
        {/* Orb 2: Cyan - bottom right */}
        <Animated.View
          style={[
            styles.orb,
            {
              width: 320,
              height: 320,
              borderRadius: 160,
              backgroundColor: CryptafColors.auroraCyan,
              bottom: height * 0.08,
              right: width * 0.02,
              transform: [
                {
                  translateX: orb2.interpolate({
                    inputRange: [0, 1],
                    outputRange: [25, -35],
                  }),
                },
                {
                  translateY: orb2.interpolate({
                    inputRange: [0, 1],
                    outputRange: [30, -25],
                  }),
                },
              ],
            },
          ]}
        />
        {/* Orb 3: Purple - middle right */}
        <Animated.View
          style={[
            styles.orb,
            {
              width: 280,
              height: 280,
              borderRadius: 140,
              backgroundColor: CryptafColors.auroraPurple,
              top: height * 0.4,
              right: width * 0.1,
              transform: [
                {
                  translateX: orb3.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-25, 25],
                  }),
                },
                {
                  translateY: orb3.interpolate({
                    inputRange: [0, 1],
                    outputRange: [20, -25],
                  }),
                },
              ],
            },
          ]}
        />
      </View>
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: CryptafColors.background,
  },
  orb: {
    position: 'absolute',
  },
});
