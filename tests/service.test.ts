import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectRegistry } from '../src/host/registry.js';
import { VideoEditorService } from '../src/host/service.js';
import { buildSelectionMessage } from '../src/host/selection.js';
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
  const { host, agents } = makeFakeHost({
    'sess-1': { workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' },
    'sess-2': { workspaceId: 'ws-2', path: 'D:/other', title: 'Другое' },
  });
  return { registry, service, host, agents };
}

describe('VideoEditorService', () => {
  it('resolves a session to its workspace and path, not to its cwd', () => {
    const { service, host } = setup();
    expect(service.resolveProject(host, 'sess-1')).toEqual({ workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' });
    expect(service.resolveProject(host, 'unknown')).toBeNull();
  });

  it('enables and disables per project', () => {
    const { service, host, registry } = setup();
    expect(service.projectState(host, 'sess-1')).toEqual({
      project: { workspaceId: 'ws-1', path: 'C:/projects/video', title: 'Видео' },
      enabled: false,
    });
    const project = service.enableSession(host, 'sess-1');
    expect(project.workspaceId).toBe('ws-1');
    expect(service.isSessionEnabled(host, 'sess-1')).toBe(true);
    expect(service.isSessionEnabled(host, 'sess-2')).toBe(false);
    expect(registry.isEnabled('ws-1')).toBe(true);

    service.disableSession(host, 'sess-1');
    expect(service.isSessionEnabled(host, 'sess-1')).toBe(false);
  });

  it('throws a domain error when the session has no project', () => {
    const { service, host } = setup();
    expect(() => service.enableSession(host, 'unknown')).toThrowError(/не привязана к проекту/);
  });

  it('enables and disables a known workspace by id without a session', () => {
    const { service, host, registry } = setup();
    const project = service.enableWorkspace(host, 'ws-2');
    expect(project).toEqual({ workspaceId: 'ws-2', path: 'D:/other', title: 'Другое' });
    expect(registry.isEnabled('ws-2')).toBe(true);
    expect(registry.isEnabled('ws-1')).toBe(false);
    expect(service.listEnabled().map((item) => item.workspaceId)).toEqual(['ws-2']);

    expect(service.disableWorkspace(host, 'ws-2')).toMatchObject({ workspaceId: 'ws-2', title: 'Другое' });
    expect(registry.isEnabled('ws-2')).toBe(false);
  });

  it('rejects an unknown workspace on enable, but can clean up a stale disabled record', () => {
    const { service, host, registry } = setup();
    expect(() => service.enableWorkspace(host, 'missing')).toThrowError(/не найден/);
    expect(() => service.enableWorkspace(host, '  ')).toThrowError(/workspaceId/);

    registry.enable({ workspaceId: 'stale', path: 'C:/old', title: 'Старый' });
    expect(service.disableWorkspace(host, 'stale')).toEqual({ workspaceId: 'stale', path: 'C:/old', title: 'Старый' });
    expect(registry.isEnabled('stale')).toBe(false);
    expect(() => service.disableWorkspace(host, 'missing')).toThrowError(/не найден/);
  });

  it('finds the latest selection in durable session history first', async () => {
    const { service, host, agents } = setup();
    const { record, message } = buildSelectionMessage('sess-1', { kind: 'from-history' });
    const agent = {
      id: 'sess-1',
      session: { deriveMessages: () => [message] },
      inject: async () => undefined,
    };
    expect(await service.findSelection(agent)).toEqual(record);
    service.recordSelection({ sessionId: 'sess-1', at: 1, data: { kind: 'from-memory' } });
    expect(await service.findSelection(agent)).toEqual(record);
    expect(await service.findSelection({ id: 'sess-1' })).toEqual({ sessionId: 'sess-1', at: 1, data: { kind: 'from-memory' } });
    expect(await service.findSelection(null)).toBeNull();
    expect(agents.get('sess-1')).toBeUndefined();
    expect(service.agentOf(host, 'sess-1')).toBeUndefined();
  });
});
