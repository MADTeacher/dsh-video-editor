import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectRegistry } from '../src/host/registry.js';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-video-editor-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('ProjectRegistry', () => {
  it('starts empty and treats presence as enabled', () => {
    const registry = new ProjectRegistry(join(tempDir(), 'state.json'));
    expect(registry.isEnabled('ws-1')).toBe(false);
    expect(registry.listEnabled()).toEqual([]);
  });

  it('enables a project, persists, and reloads from disk', () => {
    const file = join(tempDir(), 'nested', 'state.json');
    const registry = new ProjectRegistry(file);
    const record = registry.enable({ workspaceId: 'ws-1', path: 'C:/video', title: 'Видео', enabledAt: '2026-12-31T00:00:00.000Z' });
    expect(record).toEqual({ workspaceId: 'ws-1', path: 'C:/video', title: 'Видео', enabledAt: '2026-12-31T00:00:00.000Z' });
    expect(registry.isEnabled('ws-1')).toBe(true);

    const saved = JSON.parse(readFileSync(file, 'utf8')) as { version: number; projects: Record<string, unknown> };
    expect(saved.version).toBe(1);
    expect(saved.projects['ws-1']).toBeDefined();

    const reloaded = new ProjectRegistry(file);
    expect(reloaded.isEnabled('ws-1')).toBe(true);
    expect(reloaded.listEnabled()).toHaveLength(1);
  });

  it('disables a project and removes it from the file', () => {
    const file = join(tempDir(), 'state.json');
    const registry = new ProjectRegistry(file);
    registry.enable({ workspaceId: 'ws-1', path: 'C:/a', title: 'A' });
    expect(registry.disable('ws-1')).toBe(true);
    expect(registry.disable('ws-1')).toBe(false);
    expect(new ProjectRegistry(file).isEnabled('ws-1')).toBe(false);
  });

  it('tolerates a corrupt state file and invalid records', () => {
    const dir = tempDir();
    const file = join(dir, 'state.json');
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, '{ not json', 'utf8');
    expect(new ProjectRegistry(file).listEnabled()).toEqual([]);

    writeFileSync(file, JSON.stringify({ version: 1, projects: { 'ws-1': { workspaceId: 'ws-1', path: 42 } } }), 'utf8');
    expect(new ProjectRegistry(file).listEnabled()).toEqual([]);
  });

  it('rejects an empty workspaceId', () => {
    const registry = new ProjectRegistry(join(tempDir(), 'state.json'));
    expect(() => registry.enable({ workspaceId: '  ', path: 'C:/a', title: 'A' })).toThrow();
  });

  it('loads a state file saved with a UTF-8 BOM', () => {
    const file = join(tempDir(), 'state.json');
    const record = { workspaceId: 'ws-1', path: 'C:/a', title: 'A', enabledAt: '2026-12-31T00:00:00.000Z' };
    writeFileSync(file, `\uFEFF${JSON.stringify({ version: 1, projects: { 'ws-1': record } })}`, 'utf8');
    expect(new ProjectRegistry(file).get('ws-1')).toEqual(record);
  });
});
