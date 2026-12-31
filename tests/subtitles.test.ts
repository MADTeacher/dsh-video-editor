import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildCuesFromSegments,
  buildCuesFromWords,
  keepSegments,
  parseSrt,
  parseSrtTime,
  remapSegments,
  remapWords,
  srtTime,
  writeAss,
  writeSrt,
  type SubtitleStyle,
} from '../src/host/subtitles.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('subtitle cue building', () => {
  it('splits words into sentence cues and pads short cues without overlaps', () => {
    const cues = buildCuesFromWords([
      { w: 'Привет', s: 0, e: 0.3, p: 'Привет,' },
      { w: 'мир', s: 0.35, e: 0.6, p: 'мир.' },
      { w: 'Как', s: 1.5, e: 1.7, p: 'Как' },
      { w: 'дела', s: 1.75, e: 2.0, p: 'дела?' },
    ]);
    expect(cues).toEqual([
      { start: 0, end: 0.6, text: 'Привет, мир.' },
      { start: 1.5, end: 2.0, text: 'Как дела?' },
    ]);

    const short = buildCuesFromWords([
      { w: 'Да', s: 0, e: 0.1, p: 'Да.' },
      { w: 'Нет', s: 1.0, e: 1.2, p: 'Нет.' },
    ]);
    expect(short[0]).toMatchObject({ start: 0, end: 0.5 });
    expect(short[1]!.end).toBeCloseTo(1.5, 3);
  });

  it('wraps long segments into at most two lines', () => {
    const cues = buildCuesFromSegments([{ start: 0, end: 2, text: 'один два три четыре пять шесть семь восемь девять десять' }], 10, 2);
    expect(cues).toHaveLength(1);
    expect(cues[0]!.text.split('\n')).toHaveLength(2);
    expect(cues[0]!.text).toContain('десять');
  });
});

describe('timeline math', () => {
  it('merges overlapping cuts and keeps the remaining segments', () => {
    expect(keepSegments(10, [{ start: 2, end: 4 }, { start: 3, end: 5 }, { start: 8.5, end: 9.99 }])).toEqual([
      { start: 0, end: 2 },
      { start: 5, end: 8.5 },
    ]);
    expect(keepSegments(10, [{ start: 0, end: 10 }])).toEqual([]);
    expect(keepSegments(10, [])).toEqual([{ start: 0, end: 10 }]);
  });

  it('remaps words and segments onto the output timeline, dropping removed parts', () => {
    const words = remapWords(
      [
        { w: 'a', s: 0, e: 0.5 },
        { w: 'b', s: 0.6, e: 1.2 },
        { w: 'c', s: 2.0, e: 2.5 },
        { w: 'd', s: 3.0, e: 3.5 },
      ],
      [{ start: 0, end: 1.0 }, { start: 2.2, end: 3.6 }],
    );
    expect(words.map((word) => [word.w, word.s, word.e])).toEqual([
      ['a', 0, 0.5],
      ['b', 0.6, 1.0],
      ['c', 1.0, 1.3],
      ['d', 1.8, 2.3],
    ]);

    const segments = remapSegments(
      [{ start: 0, end: 1.5, text: 'A' }, { start: 1.6, end: 3, text: 'B' }],
      [{ start: 0, end: 1.0 }, { start: 2.0, end: 3.0 }],
    );
    expect(segments).toEqual([
      { start: 0, end: 1, text: 'A' },
      { start: 1, end: 2, text: 'B' },
    ]);
  });
});

describe('SRT and ASS', () => {
  it('parses BOM/CRLF SRT with multiline text and round-trips times', () => {
    const text = '\uFEFF1\r\n00:00:00,000 --> 00:00:01,500\r\nПервая\r\nстрока\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,250\r\nВторая\r\n';
    const segments = parseSrt(text);
    expect(segments).toEqual([
      { start: 0, end: 1.5, text: 'Первая\nстрока' },
      { start: 2, end: 3.25, text: 'Вторая' },
    ]);
    expect(parseSrtTime('01:02:03,004')).toBeCloseTo(3723.004, 3);
    expect(srtTime(3723.004)).toBe('01:02:03,004');
    const dir = mkdtempSync(join(tmpdir(), 'dsh-ve-subs-'));
    dirs.push(dir);
    const file = join(dir, 'out.srt');
    writeSrt(file, segments);
    expect(parseSrt(readFileSync(file, 'utf8'))).toEqual(segments);
  });

  it('writes ASS with selected style, BGR colors, resolution and escaped text', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-ve-subs-'));
    dirs.push(dir);
    const file = join(dir, 'out.ass');
    const style: SubtitleStyle = {
      fontName: 'Arial',
      fontSize: 64,
      marginV: 120,
      outline: 4,
      textColor: '#FFEEDD',
      outlineColor: '#112233',
      bold: true,
    };
    writeAss(file, [{ start: 0.5, end: 1.25, text: 'Привет\nмир {реплика}' }], 1080, 1920, style);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('PlayResX: 1080');
    expect(text).toContain('PlayResY: 1920');
    expect(text).toContain('Style: Default,Arial,64,&H00DDEEFF,&H000000FF,&H00332211,&H00332211,-1,');
    expect(text).toContain(',1,4,0,2,64,64,120,1');
    expect(text).toContain('Dialogue: 0,0:00:00.50,0:00:01.25,Default,,0,0,0,,Привет\\Nмир (реплика)');
  });
});
