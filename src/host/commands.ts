import { ERROR_CODES, HostError } from './errors.js';
import type { AgentGate } from './gate.js';
import type { VideoEditorService } from './service.js';

export const COMMAND_NAME = 'video_editor';

export interface CommandInvocation {
  readonly agent?: { readonly id?: string | undefined; readonly status?: string | undefined } | null | undefined;
  readonly rawInput?: unknown;
}

export interface CommandResult {
  readonly kind: 'success' | 'error';
  readonly text: string;
}

export interface CommandDefinition {
  readonly name: string;
  readonly description: string;
  readonly recordInput: false;
  readonly handler: (invocation: CommandInvocation) => Promise<CommandResult>;
}

export interface CommandsHost {
  readonly commands: { register(definition: CommandDefinition): () => void };
  effect(callback: () => unknown, label?: string): unknown;
}

const USAGE = 'Использование: /video_editor enable | disable | status';

/**
 * Runs `/video_editor <enable|disable|status>` for the project of the invoking session.
 * Enabling and disabling are user authority: agent tools cannot call this path.
 */
export function runVideoEditorCommand(
  host: Parameters<VideoEditorService['projectState']>[0],
  service: VideoEditorService,
  gate: Pick<AgentGate, 'syncAll'>,
  invocation: CommandInvocation | null | undefined,
): CommandResult {
  const sessionId = typeof invocation?.agent?.id === 'string' ? invocation.agent.id : '';
  const input = String(invocation?.rawInput ?? '').trim().toLowerCase();
  try {
    if (sessionId === '') throw new HostError(ERROR_CODES.NOT_FOUND, 'нет активной сессии');
    if (input === 'enable' || input === 'включить' || input === 'on') {
      const project = service.enableSession(host, sessionId);
      gate.syncAll();
      return {
        kind: 'success',
        text: `Видеоредактор включён для проекта «${project.title}». Вкладка «Видеоредактор» появится рядом с Chat; инструменты video_* доступны агенту.`,
      };
    }
    if (input === 'disable' || input === 'выключить' || input === 'off') {
      const project = service.disableSession(host, sessionId);
      gate.syncAll();
      return { kind: 'success', text: `Видеоредактор выключен для проекта «${project.title}».` };
    }
    if (input === '' || input === 'status' || input === 'статус') {
      const state = service.projectState(host, sessionId);
      if (state.project === null) return { kind: 'error', text: 'Сессия не привязана к проекту DSH.' };
      return {
        kind: 'success',
        text: `Проект «${state.project.title}»: видеоредактор ${state.enabled ? 'включён' : 'выключен'}. ${USAGE}`,
      };
    }
    return { kind: 'error', text: USAGE };
  } catch (error) {
    return { kind: 'error', text: error instanceof Error ? error.message : String(error) };
  }
}

/** Registers the slash command on `ctx.commands`, owned by `ctx.effect`. */
export function registerCommands(ctx: unknown, host: Parameters<VideoEditorService['projectState']>[0], service: VideoEditorService, gate: Pick<AgentGate, 'syncAll'>): void {
  const h = ctx as CommandsHost;
  h.effect(
    () =>
      h.commands.register({
        name: COMMAND_NAME,
        description: 'Video Editor: enable or disable the plugin for the current project (enable | disable | status)',
        recordInput: false,
        async handler(invocation: CommandInvocation): Promise<CommandResult> {
          return runVideoEditorCommand(host, service, gate, invocation);
        },
      }),
    'video-editor: command',
  );
}
