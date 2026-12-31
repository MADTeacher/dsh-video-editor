import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { VideoEditorEngine } from '../src/host/editor.js';
import { probeMedia } from '../src/host/ffmpeg.js';
import { ffmpegPair, makeSampleVideo, SAMPLE_SRT } from './fixtures.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('VideoEditorEngine (real ffmpeg)', () => {
  it('imports, transcribes from SRT, cuts, renders draft/final formats and extracts frames', async (context) => {
    const pair = ffmpegPair();
    if (pair === null) {
      context.skip();
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'dsh-ve-editor-'));
    dirs.push(dir);
    const workspaceRoot = join(dir, 'workspace');
    const dataDir = join(dir, 'data');
    mkdirSync(workspaceRoot, { recursive: true });
    const videoPath = join(workspaceRoot, 'sample.mp4');
    await makeSampleVideo(pair, videoPath);
    writeFileSync(join(workspaceRoot, 'subs.srt'), SAMPLE_SRT, 'utf8');
    const engine = new VideoEditorEngine({
      dataDir,
      ffmpeg: { ffmpegPath: pair.ffmpeg, ffprobePath: pair.ffprobe },
      renderTimeoutMs: 120_000,
    });

    const imported = await engine.importVideo('ws-1', workspaceRoot, 'sample.mp4', 'Тестовый ролик');
    expect(imported).toMatchObject({
      title: 'Тестовый ролик',
      sourcePath: resolve(videoPath),
      settings: { format: 'source', draft: true, subtitles: 'off' },
      transcript: null,
      cuts: [],
    });
    expect(imported.media).toMatchObject({ width: 320, height: 240, hasAudio: true });
    expect(imported.media.duration).toBeGreaterThan(3.5);
    expect(existsSync(join(dataDir, 'editor', 'ws-1', 'projects', imported.id, 'project.json'))).toBe(true);

    const empty = engine.editorState('ws-1');
    expect(empty.activeProjectId).toBe(imported.id);
    expect(empty.projects).toHaveLength(1);
    expect(empty.project?.transcript).toBeNull();
    expect(empty.project?.outputDuration).toBeCloseTo(imported.media.duration, 2);
    expect(() => engine.editorState('ws-1', 'missing-project')).toThrowError(/не найден/);

    await expect(engine.importVideo('ws-1', workspaceRoot, 'nope.mp4')).rejects.toMatchObject({ code: 'E404' });
    expect(() => engine.addCut('ws-1', imported.id, 0, 100)).toThrowError(/весь ролик/);
    expect(() => engine.addCut('ws-1', imported.id, 2, 1)).toThrowError(/end должен быть больше/);

    const withSubs = engine.importTranscript('ws-1', workspaceRoot, imported.id, 'subs.srt');
    expect(withSubs.settings.subtitles).toBe('burn');
    expect(withSubs.transcript?.segments).toEqual([
      { start: 0, end: 1.5, text: 'Привет, мир' },
      { start: 2.5, end: 3.9, text: 'Второй кадр' },
    ]);
    const publicWithSubs = engine.editorState('ws-1', imported.id).project;
    expect(publicWithSubs?.transcript).toMatchObject({ lang: 'ru', source: 'import:srt', wordsCount: 0 });
    expect(publicWithSubs?.transcript?.cues).toHaveLength(2);
    expect(publicWithSubs?.transcript?.cues[1]?.text).toBe('Второй кадр');

    const suggested = engine.suggestCuts('ws-1', imported.id, 0.6);
    expect(suggested.cuts).toHaveLength(1);
    expect(suggested.cuts[0]).toMatchObject({ id: 'cut-1', start: 1.65, end: 2.35, why: 'пауза 1.0 с' });
    expect(engine.suggestCuts('ws-1', imported.id, 0.6).cuts).toHaveLength(1);
    expect(engine.clearCuts('ws-1', imported.id).cuts).toHaveLength(0);

    const cut = engine.addCut('ws-1', imported.id, 1.5, 2.5, 'тест');
    expect(cut.cuts).toEqual([{ id: 'cut-1', start: 1.5, end: 2.5, why: 'тест' }]);
    const cutState = engine.editorState('ws-1', imported.id).project!;
    expect(cutState.keepSegments).toEqual([
      { start: 0, end: 1.5 },
      { start: 2.5, end: cutState.media.duration },
    ]);
    expect(cutState.outputDuration).toBeCloseTo(cutState.media.duration - 1, 2);
    expect(() => engine.removeCut('ws-1', imported.id, 2)).toThrowError(/номер реза/);
    expect(engine.removeCut('ws-1', imported.id, 1).cuts).toHaveLength(0);
    engine.addCut('ws-1', imported.id, 1.5, 2.5, 'тест');

    expect(() => engine.setSettings('ws-1', imported.id, { format: 'wide' })).toThrowError(/format/);
    expect(() => engine.setSettings('ws-1', imported.id, { textColor: 'white' })).toThrowError(/#RRGGBB/);
    const styled = engine.setSettings('ws-1', imported.id, {
      format: 'vertical',
      draft: true,
      subtitles: 'burn',
      fontName: 'Arial',
      fontSize: 50,
      marginV: 100,
      outline: 4,
      textColor: '#FFEEDD',
      outlineColor: '#112233',
    });
    expect(styled.settings).toEqual({ format: 'vertical', draft: true, subtitles: 'burn' });
    expect(styled.style).toMatchObject({ fontName: 'Arial', fontSize: 50, marginV: 100, outline: 4, textColor: '#FFEEDD' });

    const first = await engine.render('ws-1', imported.id);
    expect(first.render).toMatchObject({
      format: 'vertical',
      draft: true,
      subtitles: 'burn',
      width: 540,
      height: 960,
      cuts: 1,
    });
    expect(first.render.duration).toBeGreaterThan(2.7);
    expect(first.render.duration).toBeLessThan(3.3);
    expect(first.render.size).toBeGreaterThan(1000);
    expect(existsSync(first.render.absolutePath)).toBe(true);
    expect(first.srtPath).not.toBeNull();
    expect(first.assPath).not.toBeNull();
    const outputInfo = await probeMedia(pair.ffprobe, first.render.absolutePath);
    expect(outputInfo).toMatchObject({ width: 540, height: 960, hasAudio: true, videoCodec: 'h264', audioCodec: 'aac' });

    const srt = readFileSync(first.srtPath!, 'utf8');
    expect(srt).toContain('00:00:00,000 --> 00:00:01,500');
    expect(srt).toMatch(/00:00:01,500 --> 00:00:02,900\r?\nВторой кадр/);
    const ass = readFileSync(first.assPath!, 'utf8');
    expect(ass).toContain('PlayResX: 540');
    expect(ass).toContain('PlayResY: 960');
    // Draft halves the frame; subtitle metrics shrink with it (50 -> 25, outline 4 -> 2).
    expect(ass).toContain('Style: Default,Arial,25,&H00DDEEFF');
    expect(ass).toContain('&H00332211');
    expect(ass).toContain(',1,2,0,2,64,64,50,1');
    expect(ass).toContain('Dialogue: 0,');

    const stateAfterRender = engine.editorState('ws-1', imported.id);
    expect(stateAfterRender.project?.lastRender?.id).toBe(first.render.id);
    expect(stateAfterRender.project?.lastRender?.absolutePath).toBe(first.render.absolutePath);

    const frames = await engine.extractFrames('ws-1', imported.id, { count: 2, source: 'output' });
    expect(frames.file).toBe(first.render.absolutePath);
    expect(frames.frames).toHaveLength(2);
    for (const frame of frames.frames) {
      expect(existsSync(frame.path)).toBe(true);
      const bytes = readFileSync(frame.path);
      expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
      expect(bytes.length).toBeGreaterThan(1000);
      expect(frame.time).toBeGreaterThan(0);
      expect(frame.time).toBeLessThan(first.render.duration);
    }
    const sourceFrame = await engine.extractFrames('ws-1', imported.id, { times: [0.5] });
    expect(sourceFrame.frames).toHaveLength(1);
    expect(sourceFrame.frames[0]).toMatchObject({ index: 1, time: 0.5 });
    expect(engine.mediaFile('ws-1', imported.id, 'output').file).toBe(first.render.absolutePath);
    expect(engine.mediaFile('ws-1', imported.id, 'source').file).toBe(resolve(videoPath));
    expect(() => engine.mediaFile('ws-1', imported.id, 'other')).toThrowError(/kind/);

    const second = await engine.render('ws-1', imported.id, { format: 'landscape', draft: true, subtitles: 'off' });
    expect(second.render).toMatchObject({ format: 'landscape', width: 640, height: 360, subtitles: 'off' });
    expect(second.srtPath).toBeNull();
    expect(second.assPath).toBeNull();
    const secondState = engine.editorState('ws-1', imported.id).project!;
    expect(secondState.renders).toHaveLength(2);
    expect(secondState.lastRender?.id).toBe(second.render.id);

    const finalRender = await engine.render('ws-1', imported.id, { format: 'landscape', draft: false, subtitles: 'off' });
    expect(finalRender.render).toMatchObject({ format: 'landscape', draft: false, width: 1280, height: 720 });
    expect(finalRender.render.size).toBeGreaterThan(1000);
    expect(existsSync(finalRender.render.absolutePath)).toBe(true);
    const finalState = engine.editorState('ws-1', imported.id).project!;
    expect(finalState.renders).toHaveLength(3);
    expect(finalState.lastRender?.id).toBe(finalRender.render.id);
  }, 120_000);
});
