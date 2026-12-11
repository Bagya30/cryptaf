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
import { GlassContainer } from '../components/GlassContainer';
import { GradientButton } from '../components/GradientButton';
import { askCryptafAssistant } from '../services/assistantService';
import { CryptafColors, CryptafFonts } from '../theme/cryptafTheme';

interface Props {
  onBack: () => void;
}

export const AssistantScreen: React.FC<Props> = ({ onBack }) => {
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<{ role: 'user' | 'ai'; text: string }[]>([]);
  const [busy, setBusy] = useState(false);

  const handleSend = async () => {
    if (!prompt.trim() || busy) return;
    const text = prompt.trim();
    setPrompt('');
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
    <SafeAreaView style={styles.container}>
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
              vault security (authenticated askGemini backend).
            </Text>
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
          <GradientButton text="Ask" isLoading={busy} onPressed={handleSend} />
        </View>
      </View>
    </SafeAreaView>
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
