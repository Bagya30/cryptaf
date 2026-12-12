import React, { useEffect, useRef } from 'react';
import { Animated, Dimensions, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { CryptafColors } from '../theme/cryptafTheme';

interface Props {
  children: React.ReactNode;
}

const { width, height } = Dimensions.get('window');

const AuroraOrb: React.FC<{
  id: string;
  size: number;
  color: string;
  opacity: number;
}> = ({ id, size, color, opacity }) => (
  <Svg width={size} height={size}>
    <Defs>
      <RadialGradient id={id} cx="50%" cy="50%" r="50%">
        <Stop offset="0%" stopColor={color} stopOpacity={opacity} />
        <Stop offset="55%" stopColor={color} stopOpacity={opacity * 0.35} />
        <Stop offset="100%" stopColor={color} stopOpacity={0} />
      </RadialGradient>
    </Defs>
    <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
  </Svg>
);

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
        {/* Orb 1: Subtle Gold Aurora - top left */}
        <Animated.View
          style={[
            styles.orb,
            {
              top: -60,
              left: -80,
              transform: [
                {
                  translateX: orb1.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-20, 30],
                  }),
                },
                {
                  translateY: orb1.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-15, 25],
                  }),
                },
              ],
            },
          ]}
        >
          <AuroraOrb id="auroraGold" size={440} color="#D4A853" opacity={0.14} />
        </Animated.View>

        {/* Orb 2: Subtle Cyan Aurora - bottom right */}
        <Animated.View
          style={[
            styles.orb,
            {
              bottom: -60,
              right: -70,
              transform: [
                {
                  translateX: orb2.interpolate({
                    inputRange: [0, 1],
                    outputRange: [20, -30],
                  }),
                },
                {
                  translateY: orb2.interpolate({
                    inputRange: [0, 1],
                    outputRange: [25, -20],
                  }),
                },
              ],
            },
          ]}
        >
          <AuroraOrb id="auroraCyan" size={400} color="#06B6D4" opacity={0.12} />
        </Animated.View>

        {/* Orb 3: Subtle Purple Aurora - middle */}
        <Animated.View
          style={[
            styles.orb,
            {
              top: height * 0.32,
              right: width * 0.05 - 60,
              transform: [
                {
                  translateX: orb3.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-20, 20],
                  }),
                },
                {
                  translateY: orb3.interpolate({
                    inputRange: [0, 1],
                    outputRange: [15, -20],
                  }),
                },
              ],
            },
          ]}
        >
          <AuroraOrb id="auroraPurple" size={340} color="#A855F7" opacity={0.10} />
        </Animated.View>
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
