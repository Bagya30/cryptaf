import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { CryptafColors } from '../theme/cryptafTheme';

interface Props {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  borderRadius?: number;
  borderColor?: string;
}

export const GlassContainer: React.FC<Props> = ({
  children,
  style,
  contentStyle,
  borderRadius = 24,
  borderColor,
}) => {
  return (
    <View
      style={[
        styles.outer,
        {
          borderRadius,
          borderColor: borderColor ?? CryptafColors.goldSoft,
        },
        style,
      ]}
    >
      <View style={styles.topShimmer} />
      <View style={[styles.inner, contentStyle]}>{children}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  outer: {
    backgroundColor: CryptafColors.surface,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.4,
    shadowRadius: 30,
    elevation: 8,
  },
  topShimmer: {
    height: 1.5,
    width: '60%',
    alignSelf: 'center',
    backgroundColor: 'rgba(201, 168, 76, 0.7)',
  },
  inner: {
    padding: 24,
  },
});
