import type { HostContextLike, SelectionAgentLike } from '../src/host/service.js';
import type { SelectionMessage } from '../src/host/selection.js';
import type { GateAgent } from '../src/host/gate.js';
import type { VideoTool } from '../src/host/tools.js';

export interface FakeSession {
  workspaceId: string;
  path: string;
  title: string;
}

export interface InjectedMessage {
  readonly message: unknown;
}

export interface FakeAgent extends GateAgent, SelectionAgentLike {
  readonly id: string;
  readonly injected: unknown[];
  readonly ctx: GateAgent['ctx'] & {
    readonly calls: {
      restrict: Array<{ deny?: readonly string[] }>;
      tools: VideoTool[];
      sections: Array<{ name: string; order: number; text: string }>;
      skills: Array<Record<string, unknown>>;
    };
    disposeRestriction(index: number): void;
  };
}

export interface FakeHost extends HostContextLike {
  readonly agentsMap: Map<string, FakeAgent>;
  readonly injected: InjectedMessage[];
}

export function makeFakeHost(sessions: Record<string, FakeSession>): { host: FakeHost; agents: Map<string, FakeAgent> } {
  const agentsMap = new Map<string, FakeAgent>();

  const toolRegistry = {
    register() {
      return () => undefined;
    },
    restrict(_filter: { deny?: readonly string[] }) {
      return () => undefined;
    },
  };

  const host: FakeHost = {
    agentsMap,
    injected: [],
    workspaceRegistry: {
      resolveBySession(sessionId: string) {
        const entry = sessions[sessionId];
        if (entry === undefined) return undefined;
        return {
          id: entry.workspaceId,
          title: entry.title,
          defaultEnvironmentId: `env-${entry.workspaceId}`,
        };
      },
      get(workspaceId: string) {
        for (const entry of Object.values(sessions)) {
          if (entry.workspaceId === workspaceId) {
            return {
              id: entry.workspaceId,
              title: entry.title,
              defaultEnvironmentId: `env-${entry.workspaceId}`,
            };
          }
        }
        return undefined;
      },
      environments: {
        mainDirectory(environmentId: string): string | undefined {
          const id = environmentId.replace(/^env-/, '');
          for (const entry of Object.values(sessions)) {
            if (entry.workspaceId === id) return entry.path;
          }
          return undefined;
        },
      },
    },
    agents: {
      get(sessionId: string) {
        return agentsMap.get(sessionId);
      },
    },
    get(name: string): unknown {
      if (name === 'workspaceRegistry') return host.workspaceRegistry;
      if (name === 'agents') return host.agents;
      if (name === 'tools') return toolRegistry;
      return undefined;
    },
  };

  return { host, agents: agentsMap };
}

export function makeFakeAgent(id: string, initialMessages: unknown[] = []): FakeAgent {
  const messages = [...initialMessages];
  const calls: FakeAgent['ctx']['calls'] = { restrict: [], tools: [], sections: [], skills: [] };
  const disposers = new Map<number, () => void>();
  let nextDisposer = 0;

  const toolsService = {
    register(tool: VideoTool) {
      calls.tools.push(tool);
      return () => {
        const at = calls.tools.indexOf(tool);
        if (at >= 0) calls.tools.splice(at, 1);
      };
    },
    restrict(filter: { deny?: readonly string[] }) {
      calls.restrict.push(filter);
      const index = nextDisposer++;
      let disposed = false;
      const dispose = (): void => {
        if (disposed) return;
        disposed = true;
        const at = calls.restrict.indexOf(filter);
        if (at >= 0) calls.restrict.splice(at, 1);
      };
      disposers.set(index, dispose);
      return dispose;
    },
  };
  const systemPromptService = {
    section(section: { name: string; order: number; text: string }) {
      calls.sections.push(section);
      return () => {
        const at = calls.sections.indexOf(section);
        if (at >= 0) calls.sections.splice(at, 1);
      };
    },
  };
  const skillsService = {
    register(skill: Record<string, unknown>) {
      calls.skills.push(skill);
      return () => {
        const at = calls.skills.indexOf(skill);
        if (at >= 0) calls.skills.splice(at, 1);
      };
    },
  };

  const agent: FakeAgent = {
    id,
    injected: [],
    session: {
      deriveMessages: () => messages,
    },
    async inject(message: unknown) {
      agent.injected.push(message);
      messages.push(message);
    },
    ctx: {
      calls,
      // Mirrors Cordis: agent-scoped services are read through ctx.get(...).
      get(name: string): unknown {
        if (name === 'tools') return toolsService;
        if (name === 'systemPrompt') return systemPromptService;
        if (name === 'skills') return skillsService;
        return undefined;
      },
      disposeRestriction() {
        for (const dispose of disposers.values()) dispose();
      },
    },
  };
  return agent;
}

export function selectionTextOf(message: unknown): string {
  const rec = message as SelectionMessage | undefined;
  return rec?.content?.[0]?.text ?? '';
}
