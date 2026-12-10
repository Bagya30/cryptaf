declare var process: { env: Record<string, string | undefined> };

import { USE_FIREBASE_EMULATOR, getFirebaseServices } from '../config/firebase';

export async function askCryptafAssistant(params: {
  message: string;
  endpointUrl?: string;
  idToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const trimmed = params.message.trim();
  if (!trimmed) {
    throw new Error('Message cannot be empty.');
  }

  const endpoint =
    params.endpointUrl || process.env.EXPO_PUBLIC_ASK_GEMINI_URL || '';
  if (!endpoint) {
    throw new Error(
      'AI Assistant endpoint (EXPO_PUBLIC_ASK_GEMINI_URL) is not configured in isolated emulator mode.'
    );
  }
  if (
    USE_FIREBASE_EMULATOR &&
    !endpoint.includes('127.0.0.1') &&
    !endpoint.includes('localhost') &&
    !endpoint.includes('192.168.') &&
    !params.fetchImpl
  ) {
    throw new Error('Production AI Assistant endpoint blocked in emulator mode.');
  }

  let token = params.idToken;
  if (!token) {
    const { auth } = getFirebaseServices();
    if (!auth?.currentUser) {
      throw new Error('Authentication required to use the AI Assistant.');
    }
    token = await auth.currentUser.getIdToken();
  }

  const fetchFn = params.fetchImpl || fetch;
  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message: trimmed }),
  });

  if (!res.ok) {
    throw new Error(`Assistant request failed (${res.status}).`);
  }

  const data = (await res.json()) as any;
  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof reply !== 'string' || !reply.trim()) {
    throw new Error('Assistant returned an empty response.');
  }
  return reply.trim();
}
