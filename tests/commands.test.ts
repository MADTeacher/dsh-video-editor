import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectRegistry } from '../src/host/registry.js';
import { VideoEditorService } from '../src/host/service.js';
import { COMMAND_NAME, registerCommands, runVideoEditorCommand, type CommandDefinition } from '../src/host/commands.js';
import { makeFakeHost } from './helpers.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-video-editor-'));
  dirs.push(dir);
  const registry = new ProjectRegistry(join(dir, 'state.json'));
  const service = new VideoEditorService(registry);
  const { host } = makeFakeHost({ 'sess-1': { workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' } });
  const syncs: number[] = [];
  const gate = { syncAll: () => { syncs.push(1); } };
  return { registry, service, host, gate, syncs };
}

describe('/video_editor command', () => {
  it('enables and disables the current project and syncs the gate', () => {
    const { service, host, gate, syncs } = setup();
    const enabled = runVideoEditorCommand(host, service, gate, { agent: { id: 'sess-1' }, rawInput: 'enable' });
    expect(enabled.kind).toBe('success');
    expect(enabled.text).toContain('включён');
    expect(service.isSessionEnabled(host, 'sess-1')).toBe(true);
    expect(syncs).toHaveLength(1);

    const status = runVideoEditorCommand(host, service, gate, { agent: { id: 'sess-1' }, rawInput: 'status' });
    expect(status.text).toContain('включён');

    const disabled = runVideoEditorCommand(host, service, gate, { agent: { id: 'sess-1' }, rawInput: 'disable' });
    expect(disabled.kind).toBe('success');
    expect(service.isSessionEnabled(host, 'sess-1')).toBe(false);
    expect(syncs).toHaveLength(2);
  });

  it('reports usage errors and sessions without a project', () => {
    const { service, host, gate } = setup();
    expect(runVideoEditorCommand(host, service, gate, { agent: { id: 'sess-1' }, rawInput: 'nonsense' })).toMatchObject({ kind: 'error' });
    expect(runVideoEditorCommand(host, service, gate, { agent: { id: 'unknown' }, rawInput: 'status' })).toMatchObject({ kind: 'error' });
    expect(runVideoEditorCommand(host, service, gate, { agent: null, rawInput: 'status' })).toMatchObject({ kind: 'error' });
  });

  it('registers the command with recordInput false', async () => {
    const { service, host, gate } = setup();
    let definition: CommandDefinition | null = null;
    const ctx = {
      commands: {
        register(def: CommandDefinition) {
          definition = def;
          return () => undefined;
        },
      },
      effect: (cb: () => unknown) => cb(),
    };
    registerCommands(ctx, host, service, gate);
    expect(definition).not.toBeNull();
    expect(definition!.name).toBe(COMMAND_NAME);
    expect(definition!.recordInput).toBe(false);
    const result = await definition!.handler({ agent: { id: 'sess-1' }, rawInput: 'enable' });
    expect(result.kind).toBe('success');
    expect(service.isSessionEnabled(host, 'sess-1')).toBe(true);
  });
});
