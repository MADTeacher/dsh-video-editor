import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectRegistry } from '../src/host/registry.js';
import { VideoEditorService } from '../src/host/service.js';
import { createFetchHandlers, createMediaHandler, createStreamHandler, createUploadHandler, registerRoutes, runUiCommand, type WebRouteDefinition } from '../src/host/routes.js';
import { VideoEditorEngine } from '../src/host/editor.js';
import { ROUTES } from '../src/shared/contracts.js';
import { makeFakeAgent, makeFakeHost, selectionTextOf } from './helpers.js';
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
  });
  const synced: number[] = [];
  const gate = { syncAll: () => { synced.push(1); } };
  return { registry, service, host, agents, gate, synced };
}

describe('UI commands (runUiCommand)', () => {
  it('returns the state of a session project', async () => {
    const { service, host, gate } = setup();
    const result = await runUiCommand(host, service, gate, { command: 'state', sessionId: 'sess-1' });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      ok: true,
      enabled: false,
      project: { workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' },
      selection: null,
    });
  });

  it('enables and disables a project and syncs the agent gate', async () => {
    const { service, host, gate, synced } = setup();
    const enabled = await runUiCommand(host, service, gate, { command: 'project_enable', sessionId: 'sess-1' });
    expect(enabled.body).toMatchObject({ ok: true, enabled: true });
    expect(synced).toHaveLength(1);
    expect(service.isSessionEnabled(host, 'sess-1')).toBe(true);

    const disabled = await runUiCommand(host, service, gate, { command: 'project_disable', sessionId: 'sess-1' });
    expect(disabled.body).toMatchObject({ ok: true, enabled: false });
    expect(synced).toHaveLength(2);
  });

  it('enables and disables an open workspace by id without a session', async () => {
    const { service, host, gate, synced } = setup();
    const enabled = await runUiCommand(host, service, gate, { command: 'workspace_enable', workspaceId: 'ws-1' });
    expect(enabled.status).toBe(200);
    expect(enabled.body).toMatchObject({
      ok: true,
      enabled: true,
      project: { workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' },
    });
    expect(synced).toHaveLength(1);
    expect(service.isSessionEnabled(host, 'sess-1')).toBe(true);

    const disabled = await runUiCommand(host, service, gate, { command: 'workspace_disable', workspaceId: 'ws-1' });
    expect(disabled.body).toMatchObject({ ok: true, enabled: false, project: { workspaceId: 'ws-1' } });
    expect(synced).toHaveLength(2);
    expect(service.isSessionEnabled(host, 'sess-1')).toBe(false);

    const missing = await runUiCommand(host, service, gate, { command: 'workspace_enable', workspaceId: '' });
    expect(missing.status).toBe(400);
    expect(missing.body).toMatchObject({ ok: false, error: { code: 'E400' } });

    const unknown = await runUiCommand(host, service, gate, { command: 'workspace_enable', workspaceId: 'missing' });
    expect(unknown.body).toMatchObject({ ok: false, error: { code: 'E404' } });
    expect(synced).toHaveLength(2);
  });

  it('injects a selection into the live agent and records it', async () => {
    const { service, host, gate, agents } = setup();
    await runUiCommand(host, service, gate, { command: 'project_enable', sessionId: 'sess-1' });
    const agent = makeFakeAgent('sess-1');
    agents.set('sess-1', agent);

    const result = await runUiCommand(host, service, gate, {
      command: 'selection_set',
      sessionId: 'sess-1',
      args: { selection: { kind: 'demo', timeRange: { from: 12.5, to: 18 } } },
    });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ ok: true, injected: true, wakes: false });
    expect(agent.injected).toHaveLength(1);
    expect(selectionTextOf(agent.injected[0])).toContain('[video-editor selection]');
    expect(service.lastSelection('sess-1')?.data).toEqual({ kind: 'demo', timeRange: { from: 12.5, to: 18 } });
  });

  it('rejects selection when the project is disabled or the agent is absent', async () => {
    const { service, host, gate, agents } = setup();
    const disabled = await runUiCommand(host, service, gate, { command: 'selection_set', sessionId: 'sess-1', args: { selection: { kind: 'demo' } } });
    expect(disabled.body).toMatchObject({ ok: false, error: { code: 'E403' } });

    await runUiCommand(host, service, gate, { command: 'project_enable', sessionId: 'sess-1' });
    const noAgent = await runUiCommand(host, service, gate, { command: 'selection_set', sessionId: 'sess-1', args: { selection: { kind: 'demo' } } });
    expect(noAgent.body).toMatchObject({ ok: false, error: { code: 'E404' } });

    agents.set('sess-1', makeFakeAgent('sess-1'));
    const bad = await runUiCommand(host, service, gate, { command: 'selection_set', sessionId: 'sess-1', args: { selection: 'nope' } });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ ok: false, error: { code: 'E400' } });
  });

  it('rejects unknown commands and missing sessionId', async () => {
    const { service, host, gate } = setup();
    const unknown = await runUiCommand(host, service, gate, { command: 'nope', sessionId: 'sess-1' });
    expect(unknown.status).toBe(400);
    expect(unknown.body).toMatchObject({ ok: false, error: { code: 'E400' } });
    const noSession = await runUiCommand(host, service, gate, { command: 'state', sessionId: '' });
    expect(noSession.body).toMatchObject({ ok: false, error: { code: 'E400' } });
  });
});

describe('HTTP routes registration', () => {
  function fakeWebServer(): { webServer: { register(route: WebRouteDefinition): () => void }; routes: WebRouteDefinition[] } {
    const routes: WebRouteDefinition[] = [];
    return {
      webServer: {
        register(route: WebRouteDefinition) {
          routes.push(route);
          return () => {
            const at = routes.indexOf(route);
            if (at >= 0) routes.splice(at, 1);
          };
        },
      },
      routes,
    };
  }

  it('registers projects and ui routes with auth required', async () => {
    const { service, host, gate } = setup();
    const { webServer, routes } = fakeWebServer();
    const calls: string[] = [];
    const ctx = {
      get: (name: string) => (name === 'webServer' ? webServer : host.get?.(name)),
      effect: (cb: () => unknown) => cb(),
      command: () => undefined,
      set calls(value: string) { calls.push(...value); },
    } as unknown as Record<string, unknown>;
    registerRoutes(ctx, service, gate);
    expect(routes.map((r) => r.path)).toEqual([ROUTES.projects, ROUTES.ui]);
    expect(routes.every((r) => r.auth === 'required' && r.kind === 'exact')).toBe(true);
    // POST needs the Node `handler` form: DSH `resource` routes answer GET/HEAD only.
    expect(routes.every((r) => typeof r.handler === 'function')).toBe(true);

    const handlers = createFetchHandlers(host, service, gate);
    const projectsResponse = await handlers.projects(new Request('http://127.0.0.1:1/video-editor/projects'));
    expect(projectsResponse.status).toBe(200);
    expect(projectsResponse.headers.get('cache-control')).toBe('no-store');
    expect(await projectsResponse.json()).toEqual({ ok: true, projects: [] });

    const methodResponse = await handlers.ui(new Request('http://127.0.0.1:1/video-editor/ui', { method: 'GET' }));
    expect(methodResponse.status).toBe(405);

    const uiResponse = await handlers.ui(new Request('http://127.0.0.1:1/video-editor/ui', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'project_enable', sessionId: 'sess-1' }),
    }));
    expect(await uiResponse.json()).toMatchObject({ ok: true, enabled: true });

    const workspaceResponse = await handlers.ui(new Request('http://127.0.0.1:1/video-editor/ui', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'workspace_disable', workspaceId: 'ws-1' }),
    }));
    expect(await workspaceResponse.json()).toMatchObject({ ok: true, enabled: false });

    const invalidJson = await handlers.ui(new Request('http://127.0.0.1:1/video-editor/ui', {
      method: 'POST',
      body: '{oops',
    }));
    expect(invalidJson.status).toBe(400);
    expect(calls).toEqual([]);
  });
});

describe('editor HTTP routes and UI commands (real ffmpeg)', () => {
  it('serves editor state, applies cuts and render via UI, and streams bounded media ranges', async (context) => {
    const pair = ffmpegPair();
    if (pair === null) {
      context.skip();
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'dsh-video-editor-routes-'));
    dirs.push(dir);
    const workspaceRoot = join(dir, 'workspace');
    mkdirSync(workspaceRoot, { recursive: true });
    const videoPath = join(workspaceRoot, 'sample.mp4');
    await makeSampleVideo(pair, videoPath);
    writeFileSync(join(workspaceRoot, 'subs.srt'), SAMPLE_SRT, 'utf8');
    const registry = new ProjectRegistry(join(dir, 'state.json'));
    const service = new VideoEditorService(registry);
    registry.enable({ workspaceId: 'ws-1', path: workspaceRoot, title: 'Видео' });
    const { host } = makeFakeHost({
      'sess-1': { workspaceId: 'ws-1', path: workspaceRoot, title: 'Видео' },
    });
    const gate = { syncAll: () => undefined };
    const engine = new VideoEditorEngine({
      dataDir: join(dir, 'data'),
      ffmpeg: { ffmpegPath: pair.ffmpeg, ffprobePath: pair.ffprobe },
      renderTimeoutMs: 120_000,
    });
    const handlers = createFetchHandlers(host, service, gate, engine);
    const postUi = async (body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> => {
      const response = await handlers.ui(new Request('http://127.0.0.1:1/video-editor/ui', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }));
      return { status: response.status, body: await response.json() as Record<string, unknown> };
    };

    const imported = await postUi({ command: 'import', workspaceId: 'ws-1', args: { path: 'sample.mp4', title: 'Ролик' } });
    expect(imported.status).toBe(200);
    expect(imported.body).toMatchObject({
      ok: true,
      editor: { project: { title: 'Ролик', sourcePath: videoPath, transcript: null, cuts: [] } },
    });
    const projectId = (imported.body.editor as { activeProjectId: string }).activeProjectId;
    expect(projectId).toBeTruthy();
    const badImport = await postUi({ command: 'import', workspaceId: 'ws-1', args: { path: 'missing.mp4' } });
    expect(badImport.body).toMatchObject({ ok: false, error: { code: 'E404' } });
    engine.importTranscript('ws-1', workspaceRoot, projectId, 'subs.srt');
    const project = { id: projectId };

    const stateResponse = await handlers.editor(new Request(`http://127.0.0.1:1/video-editor/editor?workspaceId=ws-1`));
    expect(stateResponse.status).toBe(200);
    expect(await stateResponse.json()).toMatchObject({
      ok: true,
      editor: {
        workspaceId: 'ws-1',
        activeProjectId: project.id,
        project: { id: project.id, title: 'Ролик', cuts: [], transcript: { cues: [{ text: 'Привет, мир' }, { text: 'Второй кадр' }] } },
      },
    });
    const missingProject = await handlers.editor(new Request(`http://127.0.0.1:1/video-editor/editor?workspaceId=ws-1&projectId=missing`));
    expect(await missingProject.json()).toMatchObject({ ok: false, error: { code: 'E404' } });
    const noWorkspace = await handlers.editor(new Request('http://127.0.0.1:1/video-editor/editor'));
    expect(await noWorkspace.json()).toMatchObject({ ok: false, error: { code: 'E400' } });
    const wrongMethod = await handlers.editor(new Request('http://127.0.0.1:1/video-editor/editor', { method: 'POST' }));
    expect(wrongMethod.status).toBe(405);

    const added = await postUi({ command: 'cut_add', workspaceId: 'ws-1', projectId: project.id, args: { start: 1.5, end: 2.5, why: 'из UI' } });
    expect(added.status).toBe(200);
    expect(added.body).toMatchObject({
      ok: true,
      editor: { project: { id: project.id, cuts: [{ start: 1.5, end: 2.5, why: 'из UI' }] } },
    });
    const bad = await postUi({ command: 'cut_add', workspaceId: 'ws-1', projectId: project.id, args: { start: 2, end: 1 } });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ ok: false, error: { code: 'E400' } });
    const noWorkspaceUi = await postUi({ command: 'cut_add', args: { start: 1, end: 2 } });
    expect(noWorkspaceUi.status).toBe(400);

    const rendered = await postUi({
      command: 'render',
      workspaceId: 'ws-1',
      projectId: project.id,
      args: { format: 'landscape', draft: true, subtitles: 'off' },
    });
    expect(rendered.status).toBe(200);
    expect(rendered.body).toMatchObject({
      ok: true,
      render: { format: 'landscape', draft: true, subtitles: 'off', width: 640, height: 360, cuts: 1 },
      srtPath: null,
      assPath: null,
      editor: { project: { id: project.id, settings: { format: 'landscape', draft: true, subtitles: 'off' } } },
    });
    const render = rendered.body.render as { absolutePath: string; size: number };
    const outputFile = render.absolutePath;

    const removed = await postUi({ command: 'cut_remove', workspaceId: 'ws-1', projectId: project.id, args: { index: 1 } });
    expect(removed.body).toMatchObject({ ok: true, editor: { project: { cuts: [] } } });
    const cleared = await postUi({ command: 'cut_clear', workspaceId: 'ws-1', projectId: project.id, args: {} });
    expect(cleared.body).toMatchObject({ ok: true, editor: { project: { cuts: [] } } });
    const suggested = await postUi({ command: 'cut_suggest', workspaceId: 'ws-1', projectId: project.id, args: {} });
    expect(suggested.body).toMatchObject({ ok: true, editor: { project: { cuts: [{ start: 1.65, end: 2.35 }] } } });

    const mediaHandler = createMediaHandler(host, service, engine);
    const streamHandler = createStreamHandler(host, service, engine);
    const uploadHandler = createUploadHandler(host, service, engine);
    const server = createServer((req, res) => {
      const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      const handler = pathname === ROUTES.stream ? streamHandler : pathname === ROUTES.upload ? uploadHandler : mediaHandler;
      void Promise.resolve(handler(req, res)).catch(() => {
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}/video-editor/media`;
    try {
      const sourceUrl = `${base}?workspaceId=ws-1&projectId=${project.id}&kind=source`;
      const head = await fetch(sourceUrl, { method: 'HEAD' });
      expect(head.status).toBe(200);
      expect(head.headers.get('content-type')).toBe('video/mp4');
      expect(head.headers.get('accept-ranges')).toBe('bytes');
      expect(head.headers.get('cache-control')).toBe('no-store');
      expect(Number(head.headers.get('content-length'))).toBeGreaterThan(1000);
      expect((await head.arrayBuffer()).byteLength).toBe(0);

      const partial = await fetch(sourceUrl, { headers: { range: 'bytes=0-99' } });
      expect(partial.status).toBe(206);
      expect(partial.headers.get('content-range')).toMatch(/^bytes 0-99\/\d+$/);
      expect(partial.headers.get('content-length')).toBe('100');
      expect((await partial.arrayBuffer()).byteLength).toBe(100);

      const suffix = await fetch(sourceUrl, { headers: { range: 'bytes=-50' } });
      expect(suffix.status).toBe(206);
      expect(suffix.headers.get('content-range')).toMatch(/^bytes \d+-\d+\/\d+$/);
      expect(suffix.headers.get('content-length')).toBe('50');
      expect((await suffix.arrayBuffer()).byteLength).toBe(50);

      const outputUrl = `${base}?workspaceId=ws-1&projectId=${project.id}&kind=output`;
      const output = await fetch(outputUrl, { headers: { range: 'bytes=0-31' } });
      expect(output.status).toBe(206);
      expect(output.headers.get('content-range')).toMatch(new RegExp(`^bytes 0-31/${render.size}$`));
      expect((await output.arrayBuffer()).byteLength).toBe(32);

      const badRange = await fetch(sourceUrl, { headers: { range: 'bytes=999999999-' } });
      expect(badRange.status).toBe(416);
      expect(badRange.headers.get('content-range')).toMatch(/^bytes \*\/\d+$/);

      const traversal = await fetch(`${base}?workspaceId=ws-1&projectId=${encodeURIComponent('../../state')}&kind=source`);
      expect(traversal.status).toBe(404);
      expect(await traversal.json()).toMatchObject({ ok: false, error: { code: 'E404' } });

      const unknownKind = await fetch(`${base}?workspaceId=ws-1&projectId=${project.id}&kind=other`);
      expect(unknownKind.status).toBe(400);

      const postMedia = await fetch(sourceUrl, { method: 'POST' });
      expect(postMedia.status).toBe(405);

      const origin = `http://127.0.0.1:${port}`;
      const stream = await fetch(`${origin}/video-editor/stream?workspaceId=ws-1&projectId=${project.id}&kind=source&start=1`);
      expect(stream.status).toBe(200);
      expect(stream.headers.get('content-type')).toBe('video/mp4');
      expect(stream.headers.get('x-mse-mime')).toMatch(/^video\/mp4; codecs="avc1\.[0-9A-F]{6},mp4a\.40\.2"$/);
      const streamBytes = Buffer.from(await stream.arrayBuffer());
      expect(streamBytes.length).toBeGreaterThan(1000);
      expect(streamBytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
      expect(streamBytes.includes(Buffer.from('moov'))).toBe(true);
      expect(streamBytes.includes(Buffer.from('moof'))).toBe(true);

      const uploadResponse = await fetch(`${origin}/video-editor/upload?workspaceId=ws-1&name=${encodeURIComponent('загрузка.mp4')}&title=${encodeURIComponent('Из браузера')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: readFileSync(videoPath),
      });
      expect(uploadResponse.status).toBe(200);
      const uploadBody = await uploadResponse.json() as {
        ok: boolean;
        project: { id: string; title: string; sourcePath: string };
        upload: { name: string; bytes: number };
      };
      expect(uploadBody).toMatchObject({ ok: true, project: { title: 'Из браузера' }, upload: { name: 'загрузка.mp4', bytes: readFileSync(videoPath).length } });
      expect(uploadBody.project.sourcePath).toContain('uploads');
      expect(existsSync(uploadBody.project.sourcePath)).toBe(true);
      expect(engine.listProjects('ws-1')).toHaveLength(2);

      const badUpload = await fetch(`${origin}/video-editor/upload?workspaceId=ws-1&name=evil.exe`, { method: 'POST', body: 'x' });
      expect(badUpload.status).toBe(400);

      const deletedUpload = await postUi({ command: 'project_delete', workspaceId: 'ws-1', projectId: uploadBody.project.id, args: {} });
      expect(deletedUpload.body).toMatchObject({ ok: true, deleted: { id: uploadBody.project.id, title: 'Из браузера' } });
      expect(existsSync(uploadBody.project.sourcePath)).toBe(false);
      expect(existsSync(videoPath)).toBe(true);
      expect(engine.listProjects('ws-1')).toHaveLength(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const noEditorHandlers = createFetchHandlers(host, service, gate);
    const unavailable = await noEditorHandlers.editor(new Request('http://127.0.0.1:1/video-editor/editor?workspaceId=ws-1'));
    expect(await unavailable.json()).toMatchObject({ ok: false, error: { code: 'E500' } });

    const routes: WebRouteDefinition[] = [];
    const webServer = { register(route: WebRouteDefinition) { routes.push(route); return () => undefined; } };
    const ctx = {
      get: (name: string) => (name === 'webServer' ? webServer : host.get?.(name)),
      effect: (cb: () => unknown) => cb(),
    } as unknown as Record<string, unknown>;
    registerRoutes(ctx, service, gate, engine);
    expect(routes.map((route) => route.path)).toEqual([ROUTES.projects, ROUTES.ui, ROUTES.editor, ROUTES.media, ROUTES.stream, ROUTES.upload]);
    expect(routes.every((route) => route.auth === 'required' && route.kind === 'exact')).toBe(true);
  }, 120_000);
});
