import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
} from 'react-native';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  text: string;
  onPressed: () => void;
  isLoading?: boolean;
}

export const SolidButton: React.FC<Props> = ({
  text,
  onPressed,
  isLoading = false,
}) => {
  return (
    <TouchableOpacity
      activeOpacity={0.8}
      disabled={isLoading}
      onPress={onPressed}
      style={styles.button}
    >
      {isLoading ? (
        <ActivityIndicator color={CryptafColors.gold} size="small" />
      ) : (
        <Text style={styles.text}>{text}</Text>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  button: {
    width: '100%',
    height: 52,
    borderRadius: 12,
    backgroundColor: CryptafColors.background,
    borderWidth: 1.5,
    borderColor: CryptafColors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.semiBold,
    fontSize: 16,
    letterSpacing: 0.5,
  },
});
