import { sha256 } from '@noble/hashes/sha2.js';

type StoredRecord = Record<string, unknown>;
export type WillOperation = { insert: string | StoredRecord; attributes?: StoredRecord };

export type WillContent = { operations: WillOperation[]; text: string; formatted: boolean };
export type WillRevision = { canonical: string | null; legacy: string | null };

function isRecord(value: unknown): value is StoredRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function firstText(...values: unknown[]): string {
  return (values.find((value) => typeof value === 'string' && value.trim()) as string) ?? '';
}

export function dateOnly(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
  const date = new Date(value + 'T00:00:00.000Z');
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value &&
      value >= '0001-01-01') return value;
}

function timestampDate(value: unknown): Date | undefined {
  if (isRecord(value) && typeof value.toDate === 'function') {
    const date: unknown = value.toDate();
    if (date instanceof Date && Number.isFinite(date.getTime())) return date;
  }
}

export function expiryDay(data: StoredRecord): string | undefined {
  const explicitDay = dateOnly(data.expiryDateIso);
  if (explicitDay) return explicitDay;
  const date = timestampDate(data.expiryDate);
  if (!date) return;
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-');
}

export function activityTime(data: StoredRecord): string | undefined {
  const iso = data.timestampIso;
  const legacy = typeof iso === 'string' ? new Date(iso) : undefined;
  return (timestampDate(data.timestamp) ??
    (legacy && Number.isFinite(legacy.getTime()) ? legacy : undefined) ??
    timestampDate(data.createdAt))?.toISOString();
}

export function plainWill(text: string): WillContent {
  return { operations: [{ insert: text + '\n' }], text, formatted: false };
}

/**
 * Normalizes a Quill Delta operation list so it is valid for canonical
 * quill-delta-v1 storage (non-empty, trailing newline on last string insert).
 */
export function normalizeWillOperations(ops: WillOperation[]): WillContent {
  const cleaned = ops.filter((op) =>
    typeof op.insert === 'string' ? op.insert.length > 0 : true
  );
  if (cleaned.length === 0) {
    return plainWill('');
  }
  const last = cleaned[cleaned.length - 1];
  if (typeof last.insert !== 'string') {
    cleaned.push({ insert: '\n' });
  } else if (!last.insert.endsWith('\n')) {
    cleaned[cleaned.length - 1] = { ...last, insert: last.insert + '\n' };
  }
  return readWillDelta(JSON.stringify(cleaned));
}

export function readWillDelta(plaintext: string): WillContent {
  const operations: unknown = JSON.parse(plaintext);
  if (!Array.isArray(operations) || operations.length === 0 || !operations.every((op) =>
    isRecord(op) && Object.keys(op).every((key) => key === 'insert' || key === 'attributes') &&
    (typeof op.insert === 'string' && op.insert.length > 0 ||
      isRecord(op.insert) && Object.keys(op.insert).length === 1) &&
    (op.attributes === undefined || isRecord(op.attributes)))) {
    throw new Error('The stored Digital Will format is unsupported.');
  }
  const delta = operations as WillOperation[];
  const last = delta[delta.length - 1].insert;
  if (typeof last !== 'string' || !last.endsWith('\n')) throw new Error('The stored Digital Will is incomplete.');
  return {
    operations: delta,
    text: delta.map((op) => typeof op.insert === 'string' ? op.insert : '[Embedded content]').join('').slice(0, -1),
    formatted: delta.some((op) => typeof op.insert !== 'string' || Object.keys(op.attributes ?? {}).length > 0),
  };
}

export function willRecordRevision(data: StoredRecord | undefined): string | null {
  if (!data) return null;
  const field = data.encryptedContent;
  if (data.cryptoVersion === 2 && isRecord(field) && field.v === 2 &&
      typeof field.iv === 'string' && typeof field.ciphertext === 'string') {
    return Array.from(
      sha256(new TextEncoder().encode(field.iv + ':' + field.ciphertext)),
      (byte) => byte.toString(16).padStart(2, '0'),
    ).join('');
  }
  throw new Error('Open this older Digital Will in Flutter to unlock its stored content.');
}

export function selectWill(
  canonical: WillContent | undefined, legacy: WillContent | undefined,
  revision: WillRevision, recordedLegacy: unknown,
): WillContent {
  if (canonical && legacy && recordedLegacy !== revision.legacy &&
      (canonical.formatted || canonical.text !== legacy.text)) {
    throw new Error('Two different Digital Wills were found. Both copies have been preserved.');
  }
  return canonical ?? legacy ?? plainWill('');
}
