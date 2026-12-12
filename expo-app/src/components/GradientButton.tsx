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
  onPressed: (() => void) | null;
  isLoading?: boolean;
}

export const GradientButton: React.FC<Props> = ({
  text,
  onPressed,
  isLoading = false,
}) => {
  const isDisabled = onPressed === null || isLoading;

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      disabled={isDisabled}
      onPress={onPressed ?? undefined}
      style={[styles.button, isDisabled && styles.buttonDisabled]}
    >
      {isLoading ? (
        <ActivityIndicator color={CryptafColors.white} size="small" />
      ) : (
        <Text style={[styles.text, isDisabled && styles.textDisabled]}>
          {text}
        </Text>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  button: {
    width: '100%',
    height: 56,
    borderRadius: 16,
    backgroundColor: CryptafColors.background,
    borderWidth: 1.5,
    borderColor: CryptafColors.gold,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: CryptafColors.gold,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
    elevation: 6,
  },
  buttonDisabled: {
    borderColor: 'transparent',
    shadowOpacity: 0,
    elevation: 0,
  },
  text: {
    color: CryptafColors.gold,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
    letterSpacing: 1.2,
  },
  textDisabled: {
    color: CryptafColors.textSubtle,
  },
});
