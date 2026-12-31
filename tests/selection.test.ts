import { describe, expect, it } from 'vitest';
import {
  MAX_SELECTION_BYTES,
  SELECTION_MARKER,
  SELECTION_SOURCE_KIND,
  buildSelectionMessage,
  normalizeSelectionData,
  parseSelectionFromText,
  selectionFromMessages,
  selectionFromSession,
  selectionText,
} from '../src/host/selection.js';
import { HostError } from '../src/host/errors.js';

describe('selection bridge', () => {
  it('normalizes a plain JSON object and rejects non-objects', () => {
    expect(normalizeSelectionData({ kind: 'demo', range: [1, 2] })).toEqual({ kind: 'demo', range: [1, 2] });
    expect(() => normalizeSelectionData(null)).toThrow(HostError);
    expect(() => normalizeSelectionData([])).toThrow(HostError);
    expect(() => normalizeSelectionData('text')).toThrow(HostError);
  });

  it('rejects an oversized selection', () => {
    const big = { kind: 'demo', note: 'x'.repeat(MAX_SELECTION_BYTES + 10) };
    expect(() => normalizeSelectionData(big)).toThrow(/слишком большое/);
  });

  it('builds a message with marker, JSON payload, and source kind', () => {
    const { record, message } = buildSelectionMessage('sess-1', { kind: 'demo', words: [1, 2, 3] });
    expect(record.sessionId).toBe('sess-1');
    expect(record.data).toEqual({ kind: 'demo', words: [1, 2, 3] });
    expect(message.role).toBe('user');
    expect(message.source.kind).toBe(SELECTION_SOURCE_KIND);
    expect(message.content[0].text).toContain(SELECTION_MARKER);
    expect(parseSelectionFromText(message.content[0].text)).toEqual(record);
  });

  it('round-trips through selectionText/parseSelectionFromText', () => {
    const record = { sessionId: 's', at: 123, data: { kind: 'time-range', from: 1.5, to: 2.5 } };
    expect(parseSelectionFromText(selectionText(record))).toEqual(record);
  });

  it('ignores foreign or malformed messages', () => {
    expect(parseSelectionFromText('обычный текст')).toBeNull();
    expect(parseSelectionFromText(`${SELECTION_MARKER} {not json`)).toBeNull();
    expect(selectionFromMessages([
      { role: 'user', source: { kind: 'other' }, content: [{ type: 'text', text: selectionText({ sessionId: 's', at: 1, data: {} }) }] },
      null,
      { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
    ])).toBeNull();
  });

  it('returns the latest selection from messages', () => {
    const first = buildSelectionMessage('s', { kind: 'first' }).message;
    const second = buildSelectionMessage('s', { kind: 'second' }).message;
    const found = selectionFromMessages([first, { role: 'assistant', content: [] }, second]);
    expect(found?.data).toEqual({ kind: 'second' });
  });

  it('reads durable session history and falls back to user/message events', async () => {
    const { record, message } = buildSelectionMessage('s', { kind: 'durable' });
    expect(await selectionFromSession({ deriveMessages: () => [message] })).toEqual(record);
    expect(await selectionFromSession({ snapshotEvents: () => [{ type: 'user/message', data: message }] })).toEqual(record);
    expect(await selectionFromSession({})).toBeNull();
    expect(await selectionFromSession(undefined)).toBeNull();
  });
});
