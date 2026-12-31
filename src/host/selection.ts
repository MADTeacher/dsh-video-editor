import { randomUUID } from 'node:crypto';
import type { JsonValue, SelectionEnvelope } from '../shared/contracts.js';
import { ERROR_CODES, HostError } from './errors.js';

export const SELECTION_SOURCE_KIND = 'video-editor';
export const SELECTION_MARKER = '[video-editor selection]';
export const MAX_SELECTION_BYTES = 8 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses a plain JSON object from untrusted UI input; rejects non-objects and oversized payloads. */
export function normalizeSelectionData(input: unknown): Record<string, JsonValue> {
  if (!isRecord(input)) {
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'selection: ожидается JSON-объект с описанием выделения');
  }
  let text: string;
  try {
    text = JSON.stringify(input);
  } catch {
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'selection: значение не сериализуется в JSON');
  }
  if (typeof text !== 'string') {
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'selection: значение не сериализуется в JSON');
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_SELECTION_BYTES) {
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `selection: слишком большое выделение (лимит ${MAX_SELECTION_BYTES} байт)`);
  }
  // Round-trip through JSON removes functions/undefined and guarantees plain JSON values.
  return JSON.parse(text) as Record<string, JsonValue>;
}

export interface SelectionMessageTextBlock {
  readonly type: 'text';
  readonly text: string;
}

/** Structural subset of the DSH `UserMessage` shape accepted by `agent.inject`. */
export interface SelectionMessage {
  readonly id: string;
  readonly role: 'user';
  readonly content: readonly [SelectionMessageTextBlock];
  readonly source: { readonly kind: typeof SELECTION_SOURCE_KIND };
}

export function selectionText(record: SelectionEnvelope): string {
  return (
    'Пользователь выделил фрагмент в видеоредакторе (Video Editor) и передал его агенту. ' +
    'Прочитайте структурированное выделение инструментом video_selection_get.\n' +
    `${SELECTION_MARKER} ${JSON.stringify(record)}`
  );
}

export function buildSelectionMessage(
  sessionId: string,
  data: Record<string, JsonValue>,
): { record: SelectionEnvelope; message: SelectionMessage } {
  const record: SelectionEnvelope = { sessionId, at: Date.now(), data };
  const message: SelectionMessage = {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: selectionText(record) }],
    source: { kind: SELECTION_SOURCE_KIND },
  };
  return { record, message };
}

/** Parses the last selection injected into a session message list; tolerant to foreign messages. */
export function parseSelectionFromText(text: unknown): SelectionEnvelope | null {
  if (typeof text !== 'string') return null;
  const at = text.lastIndexOf(SELECTION_MARKER);
  if (at < 0) return null;
  let tail = text.slice(at + SELECTION_MARKER.length).trim();
  // The marker line carries the JSON; cut at the first newline if any trailing prose was appended.
  const nl = tail.indexOf('\n');
  if (nl >= 0) tail = tail.slice(0, nl).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(tail);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (typeof parsed.sessionId !== 'string' || parsed.sessionId === '') return null;
  if (typeof parsed.at !== 'number' || !Number.isFinite(parsed.at)) return null;
  if (!isRecord(parsed.data)) return null;
  return parsed as unknown as SelectionEnvelope;
}

function selectionFromMessage(message: unknown): SelectionEnvelope | null {
  if (!isRecord(message)) return null;
  if (message.role !== 'user') return null;
  const source = message.source;
  if (!isRecord(source) || source.kind !== SELECTION_SOURCE_KIND) return null;
  const content = message.content;
  if (!Array.isArray(content)) return null;
  const texts: string[] = [];
  for (const block of content) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
  }
  return texts.length > 0 ? parseSelectionFromText(texts.join('\n')) : null;
}

/** Extracts the latest Video Editor selection from a list of derived messages. */
export function selectionFromMessages(messages: readonly unknown[]): SelectionEnvelope | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const found = selectionFromMessage(messages[i]);
    if (found !== null) return found;
  }
  return null;
}

/** Structural subset of the DSH Agent's durable Session read surface. */
export interface SelectionSessionLike {
  deriveMessages?(): readonly unknown[];
  snapshotEvents?(): readonly unknown[];
  readEvents?(): Promise<readonly unknown[]>;
}

/**
 * Reads the latest selection from the agent's own durable session history, so
 * `video_selection_get` survives a plugin reload or DSH restart.
 */
export async function selectionFromSession(session: SelectionSessionLike | null | undefined): Promise<SelectionEnvelope | null> {
  if (session === null || session === undefined) return null;
  let messages: readonly unknown[] | null = null;
  try {
    if (typeof session.deriveMessages === 'function') {
      const derived = session.deriveMessages();
      if (Array.isArray(derived)) messages = derived;
    }
  } catch {
    messages = null;
  }
  if (messages !== null) return selectionFromMessages(messages);
  try {
    let events: readonly unknown[] | null = null;
    if (typeof session.snapshotEvents === 'function') {
      const snapshot = session.snapshotEvents();
      if (Array.isArray(snapshot)) events = snapshot;
    } else if (typeof session.readEvents === 'function') {
      const read = await session.readEvents();
      if (Array.isArray(read)) events = read;
    }
    if (events === null) return null;
    const collected: unknown[] = [];
    for (const event of events) {
      if (isRecord(event) && event.type === 'user/message') collected.push(event.data);
    }
    return selectionFromMessages(collected);
  } catch {
    return null;
  }
}
