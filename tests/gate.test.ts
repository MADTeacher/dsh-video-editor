import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectRegistry } from '../src/host/registry.js';
import { VideoEditorService } from '../src/host/service.js';
import { AgentGate } from '../src/host/gate.js';
import { createVideoTools } from '../src/host/tools.js';
import { VIDEO_TOOL_NAMES } from '../src/shared/contracts.js';
import { makeFakeAgent, makeFakeHost } from './helpers.js';

const dirs: string[] = [];
const gates: AgentGate[] = [];
afterEach(() => {
  for (const gate of gates.splice(0)) gate.dispose();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

let sequence = 0;
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-video-editor-'));
  dirs.push(dir);
  const n = ++sequence;
  const ids = {
    session: `sess-${n}`,
    otherSession: `sess-${n}-other`,
    workspace: `ws-${n}`,
    otherWorkspace: `ws-${n}-other`,
  };
  const registry = new ProjectRegistry(join(dir, 'state.json'));
  const service = new VideoEditorService(registry);
  const { host } = makeFakeHost({
    [ids.session]: { workspaceId: ids.workspace, path: 'C:/projects/video', title: 'Видео' },
    [ids.otherSession]: { workspaceId: ids.otherWorkspace, path: 'C:/other', title: 'Другое' },
  });
  const agent = makeFakeAgent(ids.session);
  const tools = createVideoTools(host, service);
  const gate = new AgentGate(host as never, service, tools);
  gates.push(gate);
  return { registry, service, host, agent, tools, gate, ids };
}

describe('AgentGate', () => {
  it('registers no tools and omits prompt/skill for a disabled project', () => {
    const { agent, gate } = setup();
    gate.sync(agent);
    expect(agent.ctx.calls.tools).toHaveLength(0);
    expect(agent.ctx.calls.restrict).toHaveLength(0);
    expect(agent.ctx.calls.sections).toHaveLength(0);
    expect(agent.ctx.calls.skills).toHaveLength(0);
  });

  it('registers the video_* tools, prompt, and skill on the agent of an enabled project', () => {
    const { registry, agent, gate, ids } = setup();
    gate.sync(agent);
    registry.enable({ workspaceId: ids.workspace, path: 'C:/projects/video', title: 'Видео' });
    gate.sync(agent);
    expect(agent.ctx.calls.tools.map((tool) => tool.name)).toEqual([...VIDEO_TOOL_NAMES]);
    expect(agent.ctx.calls.sections).toHaveLength(1);
    expect(agent.ctx.calls.sections[0]?.name).toBe('video-editor');
    expect(agent.ctx.calls.skills).toHaveLength(1);
    expect(agent.ctx.calls.skills[0]?.name).toBe('video-editor');

    // idempotent: no duplicate registrations on repeated sync
    gate.sync(agent);
    expect(agent.ctx.calls.tools).toHaveLength(VIDEO_TOOL_NAMES.length);
    expect(agent.ctx.calls.sections).toHaveLength(1);
    expect(agent.ctx.calls.skills).toHaveLength(1);
  });

  it('removes tools, prompt, and skill when the project is disabled again', () => {
    const { registry, agent, gate, ids } = setup();
    registry.enable({ workspaceId: ids.workspace, path: 'C:/projects/video', title: 'Видео' });
    gate.sync(agent);
    expect(agent.ctx.calls.tools).toHaveLength(VIDEO_TOOL_NAMES.length);
    registry.disable(ids.workspace);
    gate.sync(agent);
    expect(agent.ctx.calls.tools).toHaveLength(0);
    expect(agent.ctx.calls.sections).toHaveLength(0);
    expect(agent.ctx.calls.skills).toHaveLength(0);
    expect(agent.ctx.calls.restrict).toHaveLength(0);
  });

  it('does not expose capabilities to agents in other disabled projects', () => {
    const { registry, host, gate, ids } = setup();
    registry.enable({ workspaceId: ids.workspace, path: 'C:/projects/video', title: 'Видео' });
    const other = makeFakeAgent(ids.otherSession);
    host.agentsMap.set(ids.otherSession, other);
    gate.sync(other);
    expect(other.ctx.calls.tools).toHaveLength(0);
    expect(other.ctx.calls.restrict).toHaveLength(0);
    expect(other.ctx.calls.sections).toHaveLength(0);
    expect(other.ctx.calls.skills).toHaveLength(0);
  });

  it('cleans up agent-scoped capabilities on plugin unload and re-registers once after reload', () => {
    const { registry, host, agent, gate, tools, ids } = setup();
    registry.enable({ workspaceId: ids.workspace, path: 'C:/projects/video', title: 'Видео' });
    gate.sync(agent);
    expect(agent.ctx.calls.tools).toHaveLength(VIDEO_TOOL_NAMES.length);

    gate.dispose();
    expect(agent.ctx.calls.tools).toHaveLength(0);
    expect(agent.ctx.calls.sections).toHaveLength(0);
    expect(agent.ctx.calls.skills).toHaveLength(0);

    const reloaded = new AgentGate(host as never, new VideoEditorService(registry), tools);
    gates.push(reloaded);
    reloaded.sync(agent);
    expect(agent.ctx.calls.tools).toHaveLength(VIDEO_TOOL_NAMES.length);
    expect(agent.ctx.calls.sections).toHaveLength(1);
    expect(agent.ctx.calls.skills).toHaveLength(1);
  });
});
