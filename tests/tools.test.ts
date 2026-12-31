import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectRegistry } from '../src/host/registry.js';
import { VideoEditorService } from '../src/host/service.js';
import { createVideoTools } from '../src/host/tools.js';
import { VideoEditorEngine } from '../src/host/editor.js';
import { GUIDE_TOPICS } from '../src/host/guide.js';
import { VIDEO_TOOL_NAMES } from '../src/shared/contracts.js';
import { makeFakeAgent, makeFakeHost } from './helpers.js';
import { ffmpegPair, makeSampleVideo, SAMPLE_SRT } from './fixtures.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-video-editor-'));
  dirs.push(dir);
  const registry = new ProjectRegistry(join(dir, 'state.json'));
  const service = new VideoEditorService(registry);
  const { host, agents } = makeFakeHost({
    'sess-1': { workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' },
    'sess-2': { workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' },
  });
  const tools = createVideoTools(host, service);
  const tool = (name: string) => tools.find((item) => item.name === name)!;
  return { registry, service, host, agents, tools, tool };
}

describe('video_* agent tools', () => {
  it('declares all video tool names with JSON-schema parameters and JSON text output', () => {
    const { tools } = setup();
    expect(tools.map((t) => t.name)).toEqual([...VIDEO_TOOL_NAMES]);
    for (const t of tools) {
      expect(t.parameters).toMatchObject({ type: 'object' });
      expect(t.output.render({}, { ok: true })).toEqual([{ type: 'text', text: '{"ok":true}' }]);
    }
  });

  it('video_state returns ok inside an enabled project', async () => {
    const { registry, service, host, tool } = setup();
    registry.enable({ workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' });
    const result = await tool('video_state').execute({}, { agent: { id: 'sess-1' } });
    expect(result).toMatchObject({
      ok: true,
      enabled: true,
      project: { workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' },
      tools: [...VIDEO_TOOL_NAMES],
      guideTopics: [...GUIDE_TOPICS],
      selection: null,
    });

    const disabled = await tool('video_state').execute({}, { agent: { id: 'unknown' } });
    expect(disabled).toMatchObject({ ok: false, error: { code: 'E403' } });
    expect(host.agentsMap.size).toBe(0);
    expect(service.lastSelection('sess-1')).toBeNull();
  });

  it('video_state is forbidden for a session whose project is not enabled', async () => {
    const { host, tool } = setup();
    const result = await tool('video_state').execute({}, { agent: { id: 'sess-1' } });
    expect(result).toMatchObject({ ok: false, error: { code: 'E403' } });
    expect(host).toBeDefined();
  });

  it('video_guide serves overview and rejects unknown topics', async () => {
    const { registry, tool } = setup();
    registry.enable({ workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' });
    const overview = await tool('video_guide').execute({}, { agent: { id: 'sess-1' } });
    expect(overview).toMatchObject({ ok: true, topic: 'overview' });
    expect((overview as unknown as { text: string }).text).toContain('Video Editor');
    const workflow = await tool('video_guide').execute({ topic: 'workflow' }, { agent: { id: 'sess-1' } });
    expect(workflow).toMatchObject({ ok: true, topic: 'workflow' });
    expect((workflow as unknown as { text: string }).text).toContain('video_transcribe');

    const bad = await tool('video_guide').execute({ topic: 'unknown' }, { agent: { id: 'sess-1' } });
    expect(bad).toMatchObject({ ok: false, error: { code: 'E400' } });
  });

  it('video_selection_get reads the latest selection from session history after inject', async () => {
    const { registry, service, host, tool } = setup();
    registry.enable({ workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' });
    const agent = makeFakeAgent('sess-1');
    host.agentsMap.set('sess-1', agent);
    const { record, message } = (await import('../src/host/selection.js')).buildSelectionMessage('sess-1', { kind: 'demo', wordRange: [3, 7] });
    service.recordSelection(record);
    await agent.inject(message);

    const result = await tool('video_selection_get').execute({}, { agent: { id: 'sess-1', session: agent.session } });
    expect(result).toMatchObject({ ok: true, selection: { sessionId: 'sess-1', data: { kind: 'demo', wordRange: [3, 7] } } });

    const none = await tool('video_selection_get').execute({}, { agent: { id: 'sess-2', session: { deriveMessages: () => [] } } });
    expect(none).toMatchObject({ ok: false, error: { code: 'E404' } });
  });
});

describe('video_* agent tools with the real editing engine', () => {
  it('imports, cuts, styles, renders and extracts output frames', async (context) => {
    const pair = ffmpegPair();
    if (pair === null) {
      context.skip();
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'dsh-video-editor-tools-'));
    dirs.push(dir);
    const workspaceRoot = join(dir, 'workspace');
    mkdirSync(workspaceRoot, { recursive: true });
    await makeSampleVideo(pair, join(workspaceRoot, 'sample.mp4'));
    writeFileSync(join(workspaceRoot, 'subs.srt'), SAMPLE_SRT, 'utf8');
    const registry = new ProjectRegistry(join(dir, 'state.json'));
    const service = new VideoEditorService(registry);
    const { host } = makeFakeHost({
      'sess-int': { workspaceId: 'ws-int', path: workspaceRoot, title: 'Интеграция' },
    });
    registry.enable({ workspaceId: 'ws-int', path: workspaceRoot, title: 'Интеграция' });
    const engine = new VideoEditorEngine({
      dataDir: join(dir, 'data'),
      ffmpeg: { ffmpegPath: pair.ffmpeg, ffprobePath: pair.ffprobe },
      renderTimeoutMs: 120_000,
    });
    const tools = createVideoTools(host, service, engine);
    const tool = (name: string) => tools.find((item) => item.name === name)!;
    const exec = { agent: { id: 'sess-int' } };

    const forbidden = await tool('video_import').execute({ path: 'sample.mp4' }, { agent: { id: 'sess-2' } });
    expect(forbidden).toMatchObject({ ok: false, error: { code: 'E403' } });

    const initial = await tool('video_state').execute({}, exec);
    expect(initial).toMatchObject({ ok: true, editorAvailable: true, activeProject: null, projects: [] });

    const imported = await tool('video_import').execute({ path: 'sample.mp4', title: 'Ролик' }, exec) as Record<string, unknown>;
    expect(imported).toMatchObject({ ok: true, project: { title: 'Ролик', settings: { format: 'source', draft: true, subtitles: 'off' } } });
    const projectId = (imported.project as { id: string }).id;

    const transcript = await tool('video_transcript_import').execute({ path: 'subs.srt', projectId }, exec);
    expect(transcript).toMatchObject({
      ok: true,
      project: {
        id: projectId,
        settings: { subtitles: 'burn' },
        transcript: { lang: 'ru', source: 'import:srt', wordsCount: 0 },
      },
    });
    expect((transcript as unknown as { project: { transcript: { cues: unknown[] } } }).project.transcript.cues).toHaveLength(2);

    const cut = await tool('video_cut').execute({ action: 'add', start: 1.5, end: 2.5, why: 'пауза' }, exec);
    expect(cut).toMatchObject({
      ok: true,
      cuts: [{ id: 'cut-1', start: 1.5, end: 2.5, why: 'пауза' }],
      project: { id: projectId, cuts: [{ id: 'cut-1' }] },
    });
    expect((cut as unknown as { outputDuration: number }).outputDuration).toBeGreaterThan(2.7);

    const moved = await tool('video_cut').execute({ action: 'update', index: 1, start: 1.2, end: 2.2, why: 'сдвинут' }, exec);
    expect(moved).toMatchObject({ ok: true, cuts: [{ id: 'cut-1', start: 1.2, end: 2.2, why: 'сдвинут' }] });
    expect(await tool('video_history').execute({ action: 'undo' }, exec)).toMatchObject({
      ok: true, project: { cuts: [{ start: 1.5, end: 2.5 }] }, history: { undoCount: 1, redoCount: 1 },
    });
    expect(await tool('video_history').execute({ action: 'redo' }, exec)).toMatchObject({
      ok: true, project: { cuts: [{ start: 1.2, end: 2.2 }] }, history: { undoCount: 2, redoCount: 0 },
    });

    const badCut = await tool('video_cut').execute({ action: 'add', start: 0, end: 100 }, exec);
    expect(badCut).toMatchObject({ ok: false, error: { code: 'E400' } });
    const badAction = await tool('video_cut').execute({ action: 'trim' }, exec);
    expect(badAction).toMatchObject({ ok: false, error: { code: 'E400' } });

    const styled = await tool('video_style').execute({ format: 'square', draft: true, subtitles: 'burn', fontSize: 48, cropX: 25, cropY: -10 }, exec);
    expect(styled).toMatchObject({
      ok: true,
      project: { settings: { format: 'square', draft: true, subtitles: 'burn', cropX: 25, cropY: -10 }, style: { fontSize: 48 } },
    });

    const rendered = await tool('video_render').execute({}, exec) as Record<string, unknown>;
    expect(rendered).toMatchObject({
      ok: true,
      render: { format: 'square', draft: true, subtitles: 'burn', width: 540, height: 540, cuts: 1, cropX: 25, cropY: -10 },
      project: { id: projectId },
    });
    const render = rendered.render as { absolutePath: string; duration: number };
    expect(existsSync(render.absolutePath)).toBe(true);
    expect(rendered.srtPath).not.toBeNull();
    expect(rendered.assPath).not.toBeNull();

    const frames = await tool('video_frames').execute({ source: 'output', count: 2 }, exec) as Record<string, unknown>;
    expect(frames).toMatchObject({ ok: true, file: render.absolutePath });
    const frameList = frames.frames as Array<{ path: string; time: number }>;
    expect(frameList).toHaveLength(2);
    expect(existsSync(frameList[0]!.path)).toBe(true);
    expect(frameList[0]!.time).toBeLessThan(render.duration);

    const state = await tool('video_state').execute({}, exec);
    expect(state).toMatchObject({
      ok: true,
      activeProject: { id: projectId, lastRender: { absolutePath: render.absolutePath } },
    });

    const removed = await tool('video_cut').execute({ action: 'remove', index: 1 }, exec);
    expect(removed).toMatchObject({ ok: true, cuts: [] });
    expect((removed as unknown as { outputDuration: number }).outputDuration).toBeCloseTo(4, 1);

    expect(await tool('video_project').execute({ action: 'rename', title: 'Новый ролик' }, exec)).toMatchObject({
      ok: true, project: { title: 'Новый ролик' },
    });
    expect(await tool('video_history').execute({ action: 'undo' }, exec)).toMatchObject({ ok: true, project: { title: 'Ролик' } });
    expect(await tool('video_history').execute({ action: 'redo' }, exec)).toMatchObject({ ok: true, project: { title: 'Новый ролик' } });

    const deleted = await tool('video_project').execute({ action: 'delete', projectId }, exec);
    expect(deleted).toMatchObject({ ok: true, deleted: { id: projectId, title: 'Новый ролик' }, projects: [] });
    expect((await tool('video_project').execute({ action: 'delete' }, exec))).toMatchObject({ ok: false, error: { code: 'E400' } });
    expect(await tool('video_history').execute({ action: 'undo', projectId }, exec)).toMatchObject({ ok: false, error: { code: 'E404' } });
  }, 120_000);
});
