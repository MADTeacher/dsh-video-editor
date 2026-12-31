import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectRegistry } from '../src/host/registry.js';
import { VideoEditorService } from '../src/host/service.js';
import { createFetchHandlers, registerRoutes, runUiCommand, type WebRouteDefinition } from '../src/host/routes.js';
import { ROUTES } from '../src/shared/contracts.js';
import { makeFakeAgent, makeFakeHost, selectionTextOf } from './helpers.js';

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
