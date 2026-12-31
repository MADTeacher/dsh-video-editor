import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectRegistry } from '../src/host/registry.js';
import { VideoEditorService } from '../src/host/service.js';
import { createVideoTools } from '../src/host/tools.js';
import { VIDEO_TOOL_NAMES } from '../src/shared/contracts.js';
import { makeFakeAgent, makeFakeHost } from './helpers.js';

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
  it('declares the Phase 0 tool names with JSON-schema parameters and JSON text output', () => {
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
      guideTopics: ['overview'],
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
