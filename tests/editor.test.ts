import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { VideoEditorEngine } from '../src/host/editor.js';
import { probeMedia, runProcess } from '../src/host/ffmpeg.js';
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
    expect(styled.settings).toEqual({ format: 'vertical', draft: true, subtitles: 'burn', cropX: 0, cropY: 0 });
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

  it('supports manual crop offsets, undo/redo, rename/delete and MSE preview plan', async (context) => {
    const pair = ffmpegPair();
    if (pair === null) {
      context.skip();
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'dsh-ve-features-'));
    dirs.push(dir);
    const workspaceRoot = join(dir, 'workspace');
    mkdirSync(workspaceRoot, { recursive: true });
    const videoPath = join(workspaceRoot, 'sample.mp4');
    await makeSampleVideo(pair, videoPath);
    const engine = new VideoEditorEngine({
      dataDir: join(dir, 'data'),
      ffmpeg: { ffmpegPath: pair.ffmpeg, ffprobePath: pair.ffprobe },
      renderTimeoutMs: 120_000,
    });
    const imported = await engine.importVideo('ws-1', workspaceRoot, videoPath, 'Исходное имя');
    expect(engine.editorState('ws-1', imported.id).history).toEqual({ undoCount: 0, redoCount: 0 });

    const plan = await engine.previewPlan('ws-1', imported.id, 'source', 1);
    expect(plan.transcode).toBe(false);
    expect(plan.mime).toMatch(/^video\/mp4; codecs="avc1\.[0-9A-F]{6},mp4a\.40\.2"$/);
    expect(plan.args).toContain('frag_keyframe+empty_moov+default_base_moof');
    expect(plan.args).toContain('pipe:1');

    const centered = await engine.render('ws-1', imported.id, { format: 'square', draft: true, subtitles: 'off', cropX: 0, cropY: 0 });
    expect(centered.render).toMatchObject({ format: 'square', width: 540, height: 540, cropX: 0, cropY: 0 });
    const centeredFrame = (await engine.extractFrames('ws-1', imported.id, { source: 'output', times: [0.5] })).frames[0].path;
    const centeredBytes = readFileSync(centeredFrame);

    const shifted = await engine.render('ws-1', imported.id, { format: 'square', draft: true, subtitles: 'off', cropX: 50, cropY: -50 });
    expect(shifted.render).toMatchObject({ cropX: 50, cropY: -50 });
    expect(engine.editorState('ws-1', imported.id).project?.settings).toMatchObject({ cropX: 50, cropY: -50 });
    const shiftedFrame = (await engine.extractFrames('ws-1', imported.id, { source: 'output', times: [0.5] })).frames[0].path;
    expect(readFileSync(shiftedFrame).equals(centeredBytes)).toBe(false);

    const undoneCrop = engine.undo('ws-1', imported.id);
    expect(undoneCrop.settings).toMatchObject({ format: 'square', cropX: 0, cropY: 0 });
    const undoneFormat = engine.undo('ws-1', imported.id);
    expect(undoneFormat.settings).toMatchObject({ format: 'source', cropX: 0, cropY: 0 });
    expect(engine.redo('ws-1', imported.id).settings.format).toBe('square');
    expect(engine.redo('ws-1', imported.id).settings).toMatchObject({ cropX: 50, cropY: -50 });
    expect(engine.editorState('ws-1', imported.id).history).toEqual({ undoCount: 2, redoCount: 0 });

    engine.addCut('ws-1', imported.id, 1, 2, 'ручной рез');
    const moved = engine.updateCut('ws-1', imported.id, 1, 0.5, 1.2, 'перетаскивание');
    expect(moved.cuts).toEqual([{ id: 'cut-1', start: 0.5, end: 1.2, why: 'перетаскивание' }]);
    expect(() => engine.updateCut('ws-1', imported.id, 1, 0, 4)).toThrowError(/весь ролик/);
    const undoMove = engine.undo('ws-1', imported.id);
    expect(undoMove.cuts).toEqual([{ id: 'cut-1', start: 1, end: 2, why: 'ручной рез' }]);
    expect(engine.redo('ws-1', imported.id).cuts[0]).toMatchObject({ start: 0.5, end: 1.2 });

    expect(engine.renameProject('ws-1', imported.id, 'Новое название').title).toBe('Новое название');
    expect(engine.editorState('ws-1', imported.id).projects[0]?.title).toBe('Новое название');
    expect(engine.undo('ws-1', imported.id).title).toBe('Исходное имя');
    expect(engine.redo('ws-1', imported.id).title).toBe('Новое название');

    const deleted = engine.deleteProject('ws-1', imported.id);
    expect(deleted.deletedId).toBe(imported.id);
    expect(engine.getProject('ws-1', imported.id)).toBeNull();
    expect(existsSync(videoPath)).toBe(true);

    // A portrait source has slack only along the vertical axis; verify cropY
    // alone actually moves the crop window in the rendered pixels.
    const portraitPath = join(workspaceRoot, 'portrait.mp4');
    const transposed = await runProcess(
      pair.ffmpeg,
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', videoPath, '-vf', 'transpose=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'copy', portraitPath],
      { timeoutMs: 60_000 },
    );
    expect(transposed.code).toBe(0);
    const portrait = await engine.importVideo('ws-1', workspaceRoot, portraitPath, 'Портрет');
    expect(portrait.media.width).toBeLessThan(portrait.media.height);
    const top = await engine.render('ws-1', portrait.id, { format: 'square', draft: true, subtitles: 'off', cropX: 0, cropY: -50 });
    expect(top.render).toMatchObject({ width: 540, height: 540, cropX: 0, cropY: -50 });
    const topFrame = (await engine.extractFrames('ws-1', portrait.id, { source: 'output', times: [0.5] })).frames[0].path;
    const topBytes = readFileSync(topFrame);
    const bottom = await engine.render('ws-1', portrait.id, { format: 'square', draft: true, subtitles: 'off', cropX: 0, cropY: 50 });
    expect(bottom.render).toMatchObject({ cropX: 0, cropY: 50 });
    const bottomFrame = (await engine.extractFrames('ws-1', portrait.id, { source: 'output', times: [0.5] })).frames[0].path;
    expect(readFileSync(bottomFrame).equals(topBytes)).toBe(false);
  }, 120_000);
});
