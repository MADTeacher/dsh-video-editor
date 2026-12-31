import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ProjectRecord } from '../shared/contracts.js';

interface StateFile {
  version: 1;
  projects: Record<string, ProjectRecord>;
}

function isProjectRecord(value: unknown, workspaceId: string): value is ProjectRecord {
  if (typeof value !== 'object' || value === null) return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.workspaceId === workspaceId &&
    typeof rec.workspaceId === 'string' &&
    rec.workspaceId !== '' &&
    typeof rec.path === 'string' &&
    typeof rec.title === 'string' &&
    typeof rec.enabledAt === 'string'
  );
}

/**
 * Per-profile list of enabled DSH projects (workspaces). The JSON file is the
 * only durable state of Phase 0: a project is enabled iff it has a record.
 * Writes are atomic (tmp + rename); a corrupt file is treated as "nothing
 * enabled" rather than crashing plugin activation.
 */
export class ProjectRegistry {
  private readonly projects = new Map<string, ProjectRecord>();
  private readonly stateFile: string;

  constructor(stateFile: string) {
    this.stateFile = stateFile;
    this.load();
  }

  private load(): void {
    try {
      if (!existsSync(this.stateFile)) return;
      // Tolerate a UTF-8 BOM: hand-edited state files on Windows often carry one.
      const raw = JSON.parse(readFileSync(this.stateFile, 'utf8').replace(/^\uFEFF/, '')) as unknown;
      if (typeof raw !== 'object' || raw === null) return;
      const projects = (raw as { projects?: unknown }).projects;
      if (typeof projects !== 'object' || projects === null || Array.isArray(projects)) return;
      for (const [workspaceId, record] of Object.entries(projects as Record<string, unknown>)) {
        if (isProjectRecord(record, workspaceId)) this.projects.set(workspaceId, record);
      }
    } catch {
      // Corrupt state must never block the plugin; the user can simply enable again.
    }
  }

  private save(): void {
    mkdirSync(dirname(this.stateFile), { recursive: true });
    const data: StateFile = {
      version: 1,
      projects: Object.fromEntries([...this.projects.entries()]),
    };
    const tmp = `${this.stateFile}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    renameSync(tmp, this.stateFile);
  }

  /** A project is enabled iff it has a record. */
  isEnabled(workspaceId: string): boolean {
    return this.projects.has(workspaceId);
  }

  get(workspaceId: string): ProjectRecord | undefined {
    return this.projects.get(workspaceId);
  }

  listEnabled(): ProjectRecord[] {
    return [...this.projects.values()].sort((a, b) => a.enabledAt.localeCompare(b.enabledAt));
  }

  enable(input: { workspaceId: string; path: string; title: string; enabledAt?: string }): ProjectRecord {
    if (typeof input.workspaceId !== 'string' || input.workspaceId.trim() === '') {
      throw new Error('workspaceId: ожидается непустая строка');
    }
    const record: ProjectRecord = {
      workspaceId: input.workspaceId,
      path: typeof input.path === 'string' ? input.path : '',
      title: typeof input.title === 'string' && input.title !== '' ? input.title : input.workspaceId,
      enabledAt: input.enabledAt ?? new Date().toISOString(),
    };
    this.projects.set(record.workspaceId, record);
    this.save();
    return record;
  }

  disable(workspaceId: string): boolean {
    const removed = this.projects.delete(workspaceId);
    if (removed) this.save();
    return removed;
  }
}
