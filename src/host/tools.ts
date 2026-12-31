import { ERROR_CODES, fail, ok, toEnvelope } from './errors.js';
import type { ErrorEnvelope, OkEnvelope } from '../shared/contracts.js';
import { GUIDE_TOPICS, GUIDES } from './guide.js';
import type { HostContextLike, VideoEditorService } from './service.js';
import { VIDEO_TOOL_NAMES } from '../shared/contracts.js';

export interface ToolTextBlock {
  readonly type: 'text';
  readonly text: string;
}

export interface ToolRunContext {
  readonly agent?: { readonly id?: string; readonly session?: unknown } | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface VideoTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly output: {
    readonly schema: { readonly type: 'object' };
    render(args: unknown, value: unknown): ToolTextBlock[];
  };
  execute(args: unknown, exec?: ToolRunContext): Promise<OkEnvelope | ErrorEnvelope>;
}

const OUTPUT = {
  schema: { type: 'object' as const },
  render(_args: unknown, value: unknown): ToolTextBlock[] {
    return [{ type: 'text', text: JSON.stringify(value) ?? 'null' }];
  },
};

const NO_ARGS_PARAMETERS = { type: 'object', properties: {}, additionalProperties: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sessionIdOf(exec: ToolRunContext | undefined): string {
  const id = exec?.agent?.id;
  return typeof id === 'string' ? id : '';
}

/** Enforces enabled-project access inside a tool (defense in depth on top of per-agent registration). */
function requireEnabled(service: VideoEditorService, host: HostContextLike, sessionId: string): ErrorEnvelope | null {
  if (sessionId === '') return fail(ERROR_CODES.NOT_FOUND, 'нет активной сессии агента');
  if (!service.isSessionEnabled(host, sessionId)) {
    return fail(ERROR_CODES.FORBIDDEN, 'видеоредактор не включён для этого проекта; попросите пользователя выполнить /video_editor enable');
  }
  return null;
}

/** Builds the tool definitions without requiring a DSH context (used by tests). */
export function createVideoTools(host: HostContextLike, service: VideoEditorService): VideoTool[] {
  const videoState: VideoTool = {
    name: 'video_state',
    description:
      'Состояние видеоредактора в текущем проекте: включён ли он, путь проекта и последнее выделение пользователя из вкладки. ' +
      'Вызывайте первым в задаче по видео.',
    parameters: NO_ARGS_PARAMETERS,
    output: OUTPUT,
    async execute(_args, exec) {
      try {
        const sessionId = sessionIdOf(exec);
        const denied = requireEnabled(service, host, sessionId);
        if (denied !== null) return denied;
        const state = service.projectState(host, sessionId);
        const selection = service.lastSelection(sessionId);
        return ok({
          enabled: state.enabled,
          project: state.project,
          tools: [...VIDEO_TOOL_NAMES],
          guideTopics: [...GUIDE_TOPICS],
          selection,
          note: 'Этап 0 плагина: доступен каркас (состояние, гайд, выделение из вкладки). Монтажный пайплайн ещё не подключён.',
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoGuide: VideoTool = {
    name: 'video_guide',
    description:
      'Подробная инструкция по работе с видеоредактором. Загружайте по необходимости, начиная с темы overview.',
    parameters: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          enum: [...GUIDE_TOPICS],
          description: 'Тема гайда; по умолчанию overview',
        },
      },
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const sessionId = sessionIdOf(exec);
        const denied = requireEnabled(service, host, sessionId);
        if (denied !== null) return denied;
        let topic = 'overview';
        if (isRecord(args) && args.topic !== undefined) {
          if (typeof args.topic !== 'string' || !Object.prototype.hasOwnProperty.call(GUIDES, args.topic)) {
            return fail(ERROR_CODES.INVALID_ARGUMENT, `неизвестная тема гайда; доступны: ${GUIDE_TOPICS.join(', ')}`);
          }
          topic = args.topic;
        }
        return ok({ topic, text: GUIDES[topic] });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoSelectionGet: VideoTool = {
    name: 'video_selection_get',
    description:
      'Структурированное выделение, которое пользователь отправил агенту из вкладки «Видеоредактор» ' +
      '(слова, диапазон времени, рез или кадр). Читает durable-историю сессии, поэтому работает и после перезагрузки плагина.',
    parameters: NO_ARGS_PARAMETERS,
    output: OUTPUT,
    async execute(_args, exec) {
      try {
        const sessionId = sessionIdOf(exec);
        const denied = requireEnabled(service, host, sessionId);
        if (denied !== null) return denied;
        const agent = exec?.agent as { id?: string; session?: import('./selection.js').SelectionSessionLike | null } | undefined;
        const selection = await service.findSelection(agent);
        if (selection === null) {
          return fail(ERROR_CODES.NOT_FOUND, 'выделение ещё не отправлялось: попросите пользователя нажать «Отправить выделение агенту» во вкладке «Видеоредактор»');
        }
        return ok({ selection });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  return [videoState, videoGuide, videoSelectionGet];
}
