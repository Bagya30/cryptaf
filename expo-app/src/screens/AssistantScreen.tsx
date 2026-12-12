import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AnimatedBackground } from '../components/AnimatedBackground';
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { askCryptafAssistant } from '../services/assistantService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  onBack: () => void;
}

const QUICK_PROMPTS = [
  'How does encryption work?',
  "Explain Dead Man's Switch",
  'How to add a nominee?',
  'Vault security tips',
];

export const AssistantScreen: React.FC<Props> = ({ onBack }) => {
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<{ role: 'user' | 'ai'; text: string }[]>([]);
  const [busy, setBusy] = useState(false);

  const handleSend = async (overrideText?: string) => {
    const raw = overrideText ?? prompt;
    if (!raw.trim() || busy) return;
    const text = raw.trim();
    if (!overrideText) setPrompt('');
    setMessages((prev) => [...prev, { role: 'user', text }]);
    setBusy(true);
    try {
      const reply = await askCryptafAssistant({ message: text });
      setMessages((prev) => [...prev, { role: 'ai', text: reply }]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        { role: 'ai', text: err?.message || 'Assistant unavailable.' },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatedBackground>
    <SafeAreaView style={[styles.container, { backgroundColor: 'transparent' }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={{ padding: 4 }}>
          <Ionicons name="arrow-back" size={22} color={CryptafColors.gold} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Cryptaf AI Assistant</Text>
        <View style={{ width: 30 }} />
      </View>

      <ScrollView contentContainerStyle={styles.chat}>
        {messages.length === 0 ? (
          <GlassContainer>
            <Text style={styles.empty}>
              Ask questions about digital legacy planning, document organization, or
              vault security.
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
              {QUICK_PROMPTS.map((q) => (
                <TouchableOpacity
                  key={q}
                  onPress={() => handleSend(q)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 16,
                    backgroundColor: CryptafColors.goldSoft,
                    borderWidth: 1,
                    borderColor: CryptafColors.goldBorder,
                  }}
                >
                  <Text style={{ color: CryptafColors.gold, fontFamily: CryptafFonts.semiBold, fontSize: 12 }}>
                    {q}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </GlassContainer>
        ) : (
          messages.map((m, i) => (
            <View
              key={i}
              style={[
                styles.bubble,
                m.role === 'user' ? styles.userBubble : styles.aiBubble,
              ]}
            >
              <Text style={styles.bubbleText}>{m.text}</Text>
            </View>
          ))
        )}
        {busy ? (
          <View style={[styles.bubble, styles.aiBubble]}>
            <Text style={[styles.bubbleText, { color: CryptafColors.gold }]}>
              Assistant is thinking...
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.inputBar}>
        <TextInput
          style={styles.input}
          placeholder="Ask Cryptaf Assistant..."
          placeholderTextColor={CryptafColors.textSubtle}
          value={prompt}
          onChangeText={setPrompt}
        />
        <View style={{ width: 110 }}>
          <GradientButton text="Ask" isLoading={busy} onPressed={() => handleSend()} />
        </View>
      </View>
    </SafeAreaView>
    </AnimatedBackground>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: CryptafColors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
  },
  headerTitle: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.bold,
    fontSize: 18,
  },
  chat: { padding: 16, gap: 10 },
  empty: {
    color: CryptafColors.textSecondary,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
    lineHeight: 20,
  },
  bubble: {
    padding: 12,
    borderRadius: 14,
    maxWidth: '88%',
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: CryptafColors.goldSoft,
    borderWidth: 1,
    borderColor: CryptafColors.gold,
  },
  aiBubble: {
    alignSelf: 'flex-start',
    backgroundColor: CryptafColors.surface,
    borderWidth: 1,
    borderColor: CryptafColors.borderSubtle,
  },
  bubbleText: {
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    fontSize: 13,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderTopWidth: 1,
    borderTopColor: CryptafColors.borderSubtle,
  },
  input: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderColor: CryptafColors.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    color: CryptafColors.white,
    fontFamily: CryptafFonts.regular,
    paddingHorizontal: 14,
    height: 52,
  },
});
