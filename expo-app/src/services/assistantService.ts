declare var process: { env: Record<string, string | undefined> };

import { IS_ACADEMIC_REVIEW, IS_PROVIDER_STAGING, USE_FIREBASE_EMULATOR, getFirebaseServices, stagingProjectId } from '../config/firebase';

const PRODUCTION_GEMINI_ORIGIN = 'https://us-central1-cryptaf-36296.cloudfunctions.net';
const MAX_MESSAGE_LENGTH = 4000;
const ASSISTANT_TIMEOUT_MS = 15_000;

function validateAssistantEndpoint(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('A valid AI Assistant endpoint (EXPO_PUBLIC_ASK_GEMINI_URL) is required.');
  }
  if (url.username || url.password || url.hash || url.search) {
    throw new Error('Invalid AI Assistant endpoint.');
  }
  if (IS_ACADEMIC_REVIEW) {
    const broker = new URL(process.env.EXPO_PUBLIC_CRYPTAF_REVIEW_BROKER_URL || '');
    if (broker.protocol === 'https:' && !broker.username && !broker.password &&
        !broker.search && !broker.hash && !broker.port && broker.pathname === '/vaultAssets' &&
        url.origin === broker.origin && url.pathname === '/askGemini') return url;
  } else if (IS_PROVIDER_STAGING) {
    const origin = `https://us-central1-${stagingProjectId()}.cloudfunctions.net`;
    if (url.origin === origin && url.pathname === '/askGemini') return url;
  } else if (USE_FIREBASE_EMULATOR) {
    const host = url.hostname;
    // A device can reach a LAN emulator when it uses the same explicitly configured host as Firebase.
    const configuredHost = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST;
    const privateIp = /^(?:10\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|192\.168\.)\d+(?:\.\d+){1,2}$/.test(host);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(host) ||
      (privateIp && host === configuredHost);
    if (local && ['http:', 'https:'].includes(url.protocol)) return url;
  } else if (url.origin === PRODUCTION_GEMINI_ORIGIN && url.pathname === '/askGemini') {
    return url;
  }
  throw new Error('AI Assistant endpoint is outside the allowed Firebase environment.');
}

export async function askCryptafAssistant(params: {
  message: string;
  endpointUrl?: string;
  idToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  if (params.message.length > MAX_MESSAGE_LENGTH) {
    throw new Error('Message cannot exceed 4000 characters.');
  }
  const message = params.message.trim();
  if (!message) throw new Error('Message cannot be empty.');

  const configured = IS_ACADEMIC_REVIEW
    ? new URL('/askGemini', process.env.EXPO_PUBLIC_CRYPTAF_REVIEW_BROKER_URL || '').href
    : process.env.EXPO_PUBLIC_ASK_GEMINI_URL || '';
  const endpoint = validateAssistantEndpoint(params.endpointUrl || configured);
  if (!params.fetchImpl && process.env.EXPO_PUBLIC_USE_RN_FETCH === '1') {
    throw new Error('The AI Assistant requires the standard Expo fetch implementation.');
  }

  let token = params.idToken;
  if (!token) {
    const { auth } = getFirebaseServices();
    if (!auth?.currentUser) {
      throw new Error('Authentication required to use the AI Assistant.');
    }
    token = await auth.currentUser.getIdToken();
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('AI Assistant request timed out.'));
        controller.abort();
      }, ASSISTANT_TIMEOUT_MS);
    });
    const request = async () => {
      const fetchFn = params.fetchImpl || fetch;
      const res = await fetchFn(endpoint.href, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
        },
        body: JSON.stringify({ message }),
      });
      if (!res.ok || res.redirected) throw new Error('Assistant request failed (' + res.status + ').');
      const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] };
      const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof reply !== 'string' || !reply.trim()) throw new Error('Assistant returned an empty response.');
      return reply.trim();
    };
    return await Promise.race([request(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
