export const CryptafColors = {
  background: '#0A0A0A',
  surface: '#111111',
  surfaceElevated: '#1A1A1A',
  gold: '#C9A84C',
  goldSoft: 'rgba(201, 168, 76, 0.12)',
  goldBorder: 'rgba(201, 168, 76, 0.5)',
  auroraGold: 'rgba(212, 168, 83, 0.10)',
  auroraCyan: 'rgba(6, 182, 212, 0.10)',
  auroraPurple: 'rgba(168, 85, 247, 0.09)',
  cyan: '#06B6D4',
  cyanLight: '#67E8F9',
  white: '#FFFFFF',
  textSecondary: 'rgba(255, 255, 255, 0.70)',
  textMuted: 'rgba(255, 255, 255, 0.54)',
  textSubtle: 'rgba(255, 255, 255, 0.38)',
  borderSubtle: 'rgba(255, 255, 255, 0.12)',
  danger: '#FF5252',
  warning: '#FFAB40',
} as const;

export const CryptafFonts = {
  regular: 'Oxanium_400Regular',
  medium: 'Oxanium_500Medium',
  semiBold: 'Oxanium_600SemiBold',
  bold: 'Oxanium_700Bold',
} as const;

export const CryptafCategories = [
  'Documents',
  'Medical',
  'Financial',
  'Legal',
  'Personal',
] as const;

export type CryptafCategory = (typeof CryptafCategories)[number];
