import { writeFileSync } from 'node:fs';
import { ERROR_CODES, HostError } from './errors.js';

export interface TranscriptWord {
  readonly w: string;
  readonly s: number;
  readonly e: number;
  readonly p?: string;
}

export interface TranscriptSegment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface Cue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface SubtitleStyle {
  readonly fontName: string;
  readonly fontSize: number;
  readonly marginV: number;
  readonly outline: number;
  readonly textColor: string;
  readonly outlineColor: string;
  readonly bold: boolean;
}

export interface KeepSegment {
  readonly start: number;
  readonly end: number;
}

export const SUBTITLE_FONTS = ['Segoe UI', 'Arial', 'Verdana', 'Trebuchet MS', 'Georgia', 'Impact', 'Consolas'] as const;

const BASE_STYLE: SubtitleStyle = {
  fontName: 'Segoe UI',
  fontSize: 58,
  marginV: 70,
  outline: 3,
  textColor: '#FFFFFF',
  outlineColor: '#000000',
  bold: true,
};

/** Default subtitle style tuned for the target frame height. */
export function defaultStyleFor(format: 'source' | 'landscape' | 'vertical' | 'square'): SubtitleStyle {
  if (format === 'vertical') return { ...BASE_STYLE, fontSize: 84, marginV: 420 };
  if (format === 'square') return { ...BASE_STYLE, fontSize: 64, marginV: 140 };
  return BASE_STYLE;
}

export function cloneStyle(style: SubtitleStyle): SubtitleStyle {
  return { ...style };
}

function displayWord(word: TranscriptWord): string {
  return (word.p ?? word.w).trim();
}

function wrapTokens(tokens: readonly string[], maxChars: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const token of tokens) {
    if (line === '') {
      line = token;
    } else if (line.length + 1 + token.length <= maxChars) {
      line += ` ${token}`;
    } else {
      lines.push(line);
      line = token;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/** Groups timed words into readable cues; preserves model punctuation and case. */
export function buildCuesFromWords(
  words: readonly TranscriptWord[],
  maxChars = 42,
  maxLines = 2,
  minDur = 0.5,
): Cue[] {
  const usable = words
    .filter((word) => Number.isFinite(word.s) && Number.isFinite(word.e) && word.e > word.s && displayWord(word) !== '')
    .toSorted((a, b) => a.s - b.s);
  const cues: Cue[] = [];
  let bucket: TranscriptWord[] = [];

  const flush = (): void => {
    if (bucket.length === 0) return;
    const tokens = bucket.map(displayWord);
    const lines = wrapTokens(tokens, maxChars);
    const limited: string[] = [];
    for (const line of lines) {
      if (limited.length < maxLines) {
        limited.push(line);
      } else {
        limited[limited.length - 1] = `${limited[limited.length - 1]} ${line}`;
      }
    }
    cues.push({ start: bucket[0].s, end: bucket[bucket.length - 1].e, text: limited.join('\n') });
    bucket = [];
  };

  for (const word of usable) {
    const previous = bucket[bucket.length - 1];
    const token = displayWord(word);
    if (previous !== undefined) {
      const gap = word.s - previous.e;
      const currentChars = bucket.reduce((sum, item) => sum + displayWord(item).length + 1, -1);
      if (gap >= 0.7 || currentChars + 1 + token.length > maxChars * maxLines) flush();
    }
    bucket.push(word);
    if (/[.!?…]["»)]?$/.test(token)) flush();
  }
  flush();

  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    if (cue.end - cue.start >= minDur) continue;
    const limit = i + 1 < cues.length ? cues[i + 1].start - 0.02 : cue.end + minDur;
    const end = Math.min(limit, cue.start + minDur);
    if (end > cue.end) cues[i] = { ...cue, end };
  }
  return cues;
}

/** Wraps already timed segments (e.g. imported SRT) into display lines. */
export function buildCuesFromSegments(segments: readonly TranscriptSegment[], maxChars = 42, maxLines = 2): Cue[] {
  const cues: Cue[] = [];
  for (const segment of segments) {
    if (!(segment.end > segment.start) || segment.text.trim() === '') continue;
    const lines = wrapTokens(segment.text.trim().split(/\s+/), maxChars);
    const limited: string[] = [];
    for (const line of lines) {
      if (limited.length < maxLines) limited.push(line);
      else limited[limited.length - 1] = `${limited[limited.length - 1]} ${line}`;
    }
    cues.push({ start: segment.start, end: segment.end, text: limited.join('\n') });
  }
  return cues.sort((a, b) => a.start - b.start);
}

function roundTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Maps transcript words onto the output timeline, dropping removed ranges. */
export function remapWords(words: readonly TranscriptWord[], keep: readonly KeepSegment[]): TranscriptWord[] {
  const out: TranscriptWord[] = [];
  let offset = 0;
  for (const segment of keep) {
    for (const word of words) {
      const mid = (word.s + word.e) / 2;
      if (mid < segment.start || mid >= segment.end) continue;
      const start = Math.max(word.s, segment.start) - segment.start + offset;
      const end = Math.min(word.e, segment.end) - segment.start + offset;
      if (end <= start) continue;
      out.push({ ...word, s: roundTime(start), e: roundTime(end) });
    }
    offset += segment.end - segment.start;
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Maps timed segments onto the kept output timeline, clipping crossing cues. */
export function remapSegments(segments: readonly TranscriptSegment[], keep: readonly KeepSegment[]): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  let offset = 0;
  for (const segment of keep) {
    for (const cue of segments) {
      const start = Math.max(cue.start, segment.start);
      const end = Math.min(cue.end, segment.end);
      if (end <= start) continue;
      out.push({
        start: roundTime(start - segment.start + offset),
        end: roundTime(end - segment.start + offset),
        text: cue.text,
      });
    }
    offset += segment.end - segment.start;
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Subtracts removed ranges from [0, duration], merging overlaps. */
export function keepSegments(duration: number, cuts: readonly { start: number; end: number }[], minKeep = 0.01): KeepSegment[] {
  if (!(duration > 0)) return [];
  const spans: Array<[number, number]> = [];
  for (const cut of cuts) {
    const start = Math.min(Math.max(cut.start, 0), duration);
    const end = Math.min(Math.max(cut.end, 0), duration);
    if (end > start) spans.push([start, end]);
  }
  if (spans.length === 0) return [{ start: 0, end: duration }];
  spans.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of spans) {
    const last = merged[merged.length - 1];
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  const kept: KeepSegment[] = [];
  let position = 0;
  for (const [start, end] of merged) {
    if (start - position > minKeep) kept.push({ start: roundTime(position), end: roundTime(start) });
    position = end;
  }
  if (duration - position > minKeep) kept.push({ start: roundTime(position), end: roundTime(duration) });
  return kept;
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

export function srtTime(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

export function parseSrtTime(raw: string): number {
  const match = /^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(raw.trim());
  if (match === null) return Number.NaN;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4].padEnd(3, '0')) / 1000;
}

/** Parses SRT into timed segments; tolerant of BOM, CRLF and missing indices. */
export function parseSrt(text: string): TranscriptSegment[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (normalized === '') return [];
  const segments: TranscriptSegment[] = [];
  for (const block of normalized.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const timingAt = lines.findIndex((line) => line.includes('-->'));
    if (timingAt < 0) continue;
    const timing = lines[timingAt].split('-->');
    if (timing.length < 2) continue;
    const start = parseSrtTime(timing[0]);
    const end = parseSrtTime(timing[1].trim().split(/\s+/)[0] ?? '');
    const body = lines.slice(timingAt + 1).join('\n').trim();
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && body !== '') {
      segments.push({ start: roundTime(start), end: roundTime(end), text: body });
    }
  }
  return segments;
}

export function writeSrt(path: string, cues: readonly Cue[]): void {
  const blocks = cues.map((cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n`);
  writeFileSync(path, blocks.join('\n'), 'utf8');
}

function hexToAss(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `цвет должен быть в формате #RRGGBB: ${hex}`);
  }
  return `&H00${clean.slice(4, 6)}${clean.slice(2, 4)}${clean.slice(0, 2)}`.toUpperCase();
}

function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100));
  const h = Math.floor(cs / 360_000);
  const m = Math.floor((cs % 360_000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs % 100)}`;
}

function escapeAssText(text: string): string {
  return text.replace(/[{}]/g, (char) => (char === '{' ? '(' : ')')).replace(/\r?\n/g, '\\N');
}

/** Writes ASS with the selected font, size, margins, outline and colors. */
export function writeAss(
  path: string,
  cues: readonly Cue[],
  width: number,
  height: number,
  style: SubtitleStyle,
): void {
  const primary = hexToAss(style.textColor);
  const outline = hexToAss(style.outlineColor);
  const header = [
    '[Script Info]',
    '; Generated by dsh-video-editor',
    'ScriptType: v4.00+',
    `PlayResX: ${Math.round(width)}`,
    `PlayResY: ${Math.round(height)}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,${style.fontName},${style.fontSize},${primary},&H000000FF,${outline},${outline},${style.bold ? -1 : 0},0,0,0,100,100,0,0,1,${style.outline},0,2,64,64,${style.marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const events = cues.map((cue) => `Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},Default,,0,0,0,,${escapeAssText(cue.text)}`);
  writeFileSync(path, `${header.join('\n')}\n${events.join('\n')}\n`, 'utf8');
}
