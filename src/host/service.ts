import type { ProjectInfo, ProjectRecord, SelectionEnvelope, JsonValue } from '../shared/contracts.js';
import { ERROR_CODES, HostError } from './errors.js';
import type { ProjectRegistry } from './registry.js';
import { selectionFromSession, type SelectionSessionLike } from './selection.js';

/** Minimal structural Host context: real Cordis ctx and test fakes satisfy it. */
export interface HostContextLike {
  get?(name: string): unknown;
  workspaceRegistry?: unknown;
  agents?: unknown;
}

type WorkspaceRegistryLike = {
  resolveBySession?(sessionId: string): unknown;
  environments?: {
    mainDirectory?(environmentId: string): string | undefined;
    get?(environmentId: string): { resources?: Array<{ path?: string }>; path?: string } | undefined;
  };
};

type AgentLookupLike = {
  get?(sessionId: string): SelectionAgentLike | undefined;
};

export interface SelectionAgentLike {
  readonly id: string;
  readonly session?: SelectionSessionLike | null;
  inject(message: unknown): void | Promise<void>;
}

function pickService(host: HostContextLike | null | undefined, name: string): unknown {
  if (host === null || host === undefined) return undefined;
  if (typeof host.get === 'function') {
    try {
      const value = host.get(name);
      if (value !== undefined) return value;
    } catch {
      // fall through to the direct property
    }
  }
  return (host as unknown as Record<string, unknown>)[name];
}

/** Domain service shared by agent tools, slash commands, HTTP routes, and the Client tab. */
export class VideoEditorService {
  private readonly selections = new Map<string, SelectionEnvelope>();

  constructor(private readonly registry: ProjectRegistry) {}

  /**
   * Resolves the DSH workspace that accounts the session. A session belongs to
   * the project that accounts its id; its working directory decides nothing.
   */
  resolveProject(host: HostContextLike, sessionId: string): ProjectInfo | null {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') return null;
    const wr = pickService(host, 'workspaceRegistry') as WorkspaceRegistryLike | undefined;
    if (wr === undefined || typeof wr.resolveBySession !== 'function') return null;
    let workspace: Record<string, unknown> | undefined;
    try {
      const found = wr.resolveBySession(sessionId);
      if (typeof found === 'object' && found !== null) workspace = found as Record<string, unknown>;
    } catch {
      workspace = undefined;
    }
    if (workspace === undefined) return null;
    const workspaceId =
      typeof workspace.id === 'string' && workspace.id !== ''
        ? workspace.id
        : typeof workspace.workspaceId === 'string'
          ? workspace.workspaceId
          : '';
    if (workspaceId === '') return null;
    const environmentId = typeof workspace.defaultEnvironmentId === 'string' ? workspace.defaultEnvironmentId : '';
    let path = '';
    try {
      const environments = wr.environments;
      if (environments !== undefined && environmentId !== '') {
        if (typeof environments.mainDirectory === 'function') {
          const main = environments.mainDirectory(environmentId);
          if (typeof main === 'string') path = main;
        }
        if (path === '' && typeof environments.get === 'function') {
          const env = environments.get(environmentId);
          const first = env?.resources?.[0]?.path;
          if (typeof first === 'string') path = first;
          else if (typeof env?.path === 'string') path = env.path;
        }
      }
    } catch {
      path = '';
    }
    const title =
      typeof workspace.title === 'string' && workspace.title !== ''
        ? workspace.title
        : path !== ''
          ? path.split(/[\\/]/).filter(Boolean).pop() ?? path
          : workspaceId;
    return { workspaceId, path, title };
  }

  projectState(host: HostContextLike, sessionId: string): { project: ProjectInfo | null; enabled: boolean } {
    const project = this.resolveProject(host, sessionId);
    return { project, enabled: project !== null && this.registry.isEnabled(project.workspaceId) };
  }

  listEnabled(): ProjectRecord[] {
    return this.registry.listEnabled();
  }

  enableSession(host: HostContextLike, sessionId: string): ProjectInfo {
    const project = this.requireProject(host, sessionId);
    this.registry.enable({ workspaceId: project.workspaceId, path: project.path, title: project.title });
    return project;
  }

  disableSession(host: HostContextLike, sessionId: string): ProjectInfo {
    const project = this.requireProject(host, sessionId);
    this.registry.disable(project.workspaceId);
    return project;
  }

  requireProject(host: HostContextLike, sessionId: string): ProjectInfo {
    const project = this.resolveProject(host, sessionId);
    if (project === null) {
      throw new HostError(ERROR_CODES.NOT_FOUND, 'сессия не привязана к проекту (workspace) DSH');
    }
    return project;
  }

  isSessionEnabled(host: HostContextLike, sessionId: string): boolean {
    return this.projectState(host, sessionId).enabled;
  }

  recordSelection(selection: SelectionEnvelope): void {
    this.selections.set(selection.sessionId, selection);
  }

  lastSelection(sessionId: string): SelectionEnvelope | null {
    return this.selections.get(sessionId) ?? null;
  }

  /** Latest selection: durable session history first, in-memory cache as fallback. */
  async findSelection(agent: { id?: string; session?: SelectionSessionLike | null } | null | undefined): Promise<SelectionEnvelope | null> {
    if (agent === null || agent === undefined) return null;
    const fromSession = await selectionFromSession(agent.session);
    if (fromSession !== null) return fromSession;
    return typeof agent.id === 'string' ? this.lastSelection(agent.id) : null;
  }

  /** Live agent of a session, if any. */
  agentOf(host: HostContextLike, sessionId: string): SelectionAgentLike | undefined {
    const agents = pickService(host, 'agents') as AgentLookupLike | undefined;
    if (agents === undefined || typeof agents.get !== 'function') return undefined;
    try {
      return agents.get(sessionId) ?? undefined;
    } catch {
      return undefined;
    }
  }
}

export type { JsonValue };
