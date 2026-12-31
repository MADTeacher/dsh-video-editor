import { GUIDE_TOPICS, PROMPT_SECTION_NAME, PROMPT_SECTION_ORDER, PROMPT_TEXT, SKILL_CONTENT, SKILL_DESCRIPTION } from './guide.js';
import type { VideoEditorService } from './service.js';
import type { VideoTool } from './tools.js';

/** Minimal structural agent accepted by the gate (DSH Agent satisfies it). */
export interface GateAgent {
  readonly id: string;
  readonly ctx: {
    effect?(callback: () => unknown, label?: string): unknown;
    /**
     * Cordis service lookup on the agent scope. Direct property access to a
     * service that was not injected into the agent throws ("cannot get
     * property ... without inject"), while `get` returns it or `undefined`.
     */
    get?(name: string): unknown;
    tools?: { restrict(filter: { deny?: readonly string[] }): () => void };
    toolsRegistry?: { register(tool: VideoTool): () => void };
    systemPrompt?: { section(section: { name: string; order: number; text: string }): () => void };
    skills?: { register(skill: Record<string, unknown>): () => void };
  };
}

interface AgentState {
  tools?: Array<() => void>;
  deny?: () => void;
  prompt?: () => void;
  skill?: () => void;
}

/**
 * Gate bookkeeping survives plugin reloads inside the Host process. Without
 * this, a reloaded plugin would forget the disposers of capabilities it
 * attached to an already-live agent (tool registrations, prompt sections,
 * skills, deny masks) and could not clean them up.
 */
const STATES_KEY = Symbol.for('@madteacher/dsh-video-editor/agent-gate-states');
function sharedStates(): Map<string, AgentState> {
  const global = globalThis as unknown as Record<symbol, unknown>;
  const existing = global[STATES_KEY];
  if (existing instanceof Map) return existing as Map<string, AgentState>;
  const fresh = new Map<string, AgentState>();
  global[STATES_KEY] = fresh;
  return fresh;
}

const warned = new Set<string>();
function warnOnce(key: string, error: unknown): void {
  if (warned.has(key)) return;
  warned.add(key);
  const message = error instanceof Error ? error.message : String(error);
  console.warn(`[video-editor] ${key}: ${message}`);
}

/** Reads an agent-scoped service without tripping Cordis' inject guard. */
function agentService<T>(ctx: GateAgent['ctx'], name: string): T | undefined {
  if (typeof ctx.get === 'function') {
    try {
      const value = ctx.get(name);
      if (value !== undefined && value !== null) return value as T;
    } catch {
      // fall through to the structural property for test fakes
    }
  }
  try {
    return (ctx as unknown as Record<string, unknown>)[name] as T | undefined;
  } catch {
    return undefined;
  }
}

/**
 * Per-agent capability gate. Tools are registered globally; any agent that is
 * not inside an enabled project gets a scoped deny mask, no Video Editor
 * prompt section, and no Video Editor skill. Agents in enabled projects get
 * the prompt section and skill registered on their own scoped context.
 */
export class AgentGate {
  private readonly states = sharedStates();

  constructor(
    private readonly ctx: Record<string, unknown> & {
      on?(event: string, listener: (...args: unknown[]) => unknown): () => void;
      effect?(callback: () => unknown, label?: string): unknown;
      agents?: { list?(): unknown[] };
    },
    private readonly service: VideoEditorService,
    private readonly videoTools: readonly VideoTool[] = [],
  ) {}

  install(): void {
    const on = this.ctx.on;
    if (typeof on !== 'function') return;
    const subscribe = (event: string, listener: (payload: unknown) => void): void => {
      const register = (): unknown => on.call(this.ctx, event, listener);
      if (typeof this.ctx.effect === 'function') this.ctx.effect(register, `video-editor: ${event}`);
      else register();
    };
    subscribe('agent/created', (payload) => {
      const agent = (payload as { agent?: GateAgent } | null)?.agent ?? (payload as GateAgent | null);
      if (agent !== null && agent !== undefined && typeof agent.id === 'string' && agent.id !== '') this.sync(agent);
    });
    subscribe('agent/disposed', (payload) => {
      const raw = payload as { agent?: { id?: unknown }; id?: unknown } | null;
      const id = raw?.agent?.id ?? raw?.id;
      if (typeof id === 'string' && id !== '') this.release(id);
    });
    if (typeof this.ctx.effect === 'function') {
      this.ctx.effect(() => () => this.dispose(), 'video-editor: gate cleanup');
    }
  }

  syncAll(): void {
    const agents = this.ctx.agents?.list?.() ?? [];
    for (const agent of agents) {
      if (agent !== null && typeof agent === 'object' && typeof (agent as GateAgent).id === 'string') {
        this.sync(agent as GateAgent);
      }
    }
  }

  /** Applies the current enabled/disabled state to one live agent; idempotent. */
  sync(agent: GateAgent): void {
    const id = agent.id;
    let state = this.states.get(id);
    if (state === undefined) {
      state = {};
      this.states.set(id, state);
    }
    const enabled = this.service.isSessionEnabled(this.ctx, id);
    const ctx = agent.ctx;
    // `agent.ctx.get('tools')` returns the tools service bound to the agent
    // scope, so registrations made through it are the agent's own and stay
    // visible regardless of inherited masks.
    const toolRegistry = agentService<GateAgent['ctx']['toolsRegistry']>(ctx, 'tools');
    const systemPrompt = agentService<GateAgent['ctx']['systemPrompt']>(ctx, 'systemPrompt');
    const skills = agentService<GateAgent['ctx']['skills']>(ctx, 'skills');

    if (enabled) {
      if (state.deny !== undefined) {
        try { state.deny(); } catch { /* agent ctx may already be disposed */ }
        delete state.deny;
      }
      if (state.tools === undefined && toolRegistry !== undefined && typeof toolRegistry.register === 'function' && this.videoTools.length > 0) {
        const registered: Array<() => void> = [];
        try {
          for (const tool of this.videoTools) registered.push(toolRegistry.register(tool));
          state.tools = registered;
        } catch (error) {
          for (const dispose of registered) {
            try { dispose(); } catch { /* ignore */ }
          }
          warnOnce('agent tools registration', error);
        }
      }
      if (state.prompt === undefined && systemPrompt !== undefined) {
        try {
          state.prompt = systemPrompt.section({ name: PROMPT_SECTION_NAME, order: PROMPT_SECTION_ORDER, text: PROMPT_TEXT });
        } catch (error) {
          warnOnce('prompt section', error);
        }
      }
      if (state.skill === undefined && skills !== undefined) {
        try {
          state.skill = skills.register({
            name: 'video-editor',
            description: SKILL_DESCRIPTION,
            whenToUse: 'Когда пользователь просит смонтировать видео, вырезать фрагменты по транскрипту, сделать рилс или субтитры в проекте с включённым видеоредактором.',
            content: SKILL_CONTENT,
            source: 'bundled',
            invocation: { modelInvocable: true, userInvocable: true },
          });
        } catch (error) {
          warnOnce('skill register', error);
        }
      }
    } else {
      if (state.tools !== undefined) {
        for (const dispose of state.tools) {
          try { dispose(); } catch { /* ignore */ }
        }
        delete state.tools;
      }
      if (state.prompt !== undefined) {
        try { state.prompt(); } catch { /* ignore */ }
        delete state.prompt;
      }
      if (state.skill !== undefined) {
        try { state.skill(); } catch { /* ignore */ }
        delete state.skill;
      }
    }
  }

  /** Releases everything this plugin attached to one live agent. */
  private release(id: string): void {
    const state = this.states.get(id);
    if (state === undefined) return;
    this.states.delete(id);
    if (state.tools !== undefined) {
      for (const dispose of state.tools) {
        try { dispose(); } catch { /* ignore */ }
      }
    }
    for (const dispose of [state.deny, state.prompt, state.skill]) {
      if (dispose !== undefined) {
        try { dispose(); } catch { /* ignore */ }
      }
    }
  }

  /** Plugin unload: live agents stay, so remove every scoped capability we attached. */
  dispose(): void {
    for (const id of [...this.states.keys()]) this.release(id);
  }
}

export { GUIDE_TOPICS };
