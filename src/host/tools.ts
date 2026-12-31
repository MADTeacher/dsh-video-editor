import { ERROR_CODES, fail, ok, toEnvelope } from './errors.js';
import type { ErrorEnvelope, OkEnvelope, ProjectInfo } from '../shared/contracts.js';
import { GUIDE_TOPICS, GUIDES } from './guide.js';
import type { HostContextLike, VideoEditorService } from './service.js';
import type { VideoEditorEngine } from './editor.js';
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

const PROJECT_ID_PROPERTY = {
  type: 'string',
  description: 'id видео-проекта из video_state; по умолчанию последний активный',
};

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
    return fail(ERROR_CODES.FORBIDDEN, 'видеоредактор не включён для этого проекта; попросите пользователя выполнить /video_editor enable или включить проект в панели «Видео»');
  }
  return null;
}

type ToolContext = { readonly workspace: ProjectInfo; readonly sessionId: string } | { readonly denied: ErrorEnvelope };

function toolContext(service: VideoEditorService, host: HostContextLike, exec: ToolRunContext | undefined): ToolContext {
  const sessionId = sessionIdOf(exec);
  const denied = requireEnabled(service, host, sessionId);
  if (denied !== null) return { denied };
  const state = service.projectState(host, sessionId);
  if (state.project === null) return { denied: fail(ERROR_CODES.NOT_FOUND, 'сессия не привязана к проекту (workspace) DSH') };
  return { workspace: state.project, sessionId };
}

function editorUnavailable(): ErrorEnvelope {
  return fail(ERROR_CODES.INTERNAL, 'движок видеоредактора не инициализирован в плагине');
}

/** Builds the tool definitions without requiring a DSH context (used by tests). */
export function createVideoTools(host: HostContextLike, service: VideoEditorService, editor?: VideoEditorEngine): VideoTool[] {
  const videoState: VideoTool = {
    name: 'video_state',
    description:
      'Состояние видеоредактора в текущем проекте: включён ли он, DSH-проект, список и активный видео-проект ' +
      '(медиа, транскрипт, резы, настройки, последний рендер) и последнее выделение пользователя из вкладки. Вызывайте первым в задаче по видео.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID_PROPERTY },
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : undefined;
        const selection = service.lastSelection(context.sessionId);
        if (editor === undefined) {
          return ok({
            enabled: true,
            project: context.workspace,
            tools: [...VIDEO_TOOL_NAMES],
            guideTopics: [...GUIDE_TOPICS],
            selection,
            projects: [],
            activeProject: null,
            editorAvailable: false,
            note: 'Движок видеоредактора не инициализирован; доступны состояние, справка и выделение.',
          });
        }
        const state = editor.editorState(context.workspace.workspaceId, projectId);
        return ok({
          enabled: true,
          project: context.workspace,
          tools: [...VIDEO_TOOL_NAMES],
          guideTopics: [...GUIDE_TOPICS],
          selection,
          editorAvailable: true,
          projects: state.projects,
          activeProject: state.project,
          note: state.project === null
            ? 'В этом проекте DSH ещё нет импортированного видео. Вызовите video_import {path}.'
            : 'Проект готов к монтажу. Если нужно распознать речь — video_transcribe, затем video_cut / video_style / video_render / video_frames.',
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoGuide: VideoTool = {
    name: 'video_guide',
    description:
      'Подробная инструкция по работе с видеоредактором. Загружайте по необходимости, начиная с темы overview, затем workflow; темы: ' + GUIDE_TOPICS.join(', ') + '.',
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
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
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
      'Структурированное выделение, которое пользователь отправил агенту из вкладки «Видео» ' +
      '(диапазон времени, заметка и т.п.). Читает durable-историю сессии, поэтому работает и после перезагрузки плагина.',
    parameters: NO_ARGS_PARAMETERS,
    output: OUTPUT,
    async execute(_args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        const agent = exec?.agent as { id?: string; session?: import('./selection.js').SelectionSessionLike | null } | undefined;
        const selection = await service.findSelection(agent);
        if (selection === null) {
          return fail(ERROR_CODES.NOT_FOUND, 'выделение ещё не отправлялось: попросите пользователя нажать «Отправить выделение агенту» во вкладке «Видео»');
        }
        return ok({ selection });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoImport: VideoTool = {
    name: 'video_import',
    description:
      'Импортировать видеофайл в видеоредактор текущего проекта DSH. Файл не копируется и не изменяется. ' +
      'Путь абсолютный или относительно корня проекта DSH. Создаёт новый видео-проект и делает его активным.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Путь к видеофайлу (mp4, mov, mkv, webm и др.)' },
        title: { type: 'string', description: 'Название видео-проекта; по умолчанию имя файла без расширения' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const project = await editor.importVideo(context.workspace.workspaceId, context.workspace.path, a.path, a.title);
        const state = editor.editorState(context.workspace.workspaceId, project.id);
        return ok({
          project: state.project,
          projects: state.projects,
          note: `Видео импортировано: ${project.media.duration.toFixed(1)} с, ${project.media.width}×${project.media.height}, ${project.media.hasAudio ? 'со звуком' : 'без звука'}. Следующий шаг — video_transcribe или video_transcript_import.`,
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoTranscribe: VideoTool = {
    name: 'video_transcribe',
    description:
      'Распознать речь в активном видео локальным GigaAM-v4 (ONNX Runtime; CPU по умолчанию, DirectML на Windows опционально). ' +
      'Плагин сам готовит Python-рантайм и экспортирует модели GigaAM в свой каталог данных (~1,2 ГБ): при первом запуске на новой машине ' +
      'нужна сеть, и первый вызов может занять несколько минут; последующие — секунды на коротких роликах. ' +
      'Возвращает обновлённый проект с транскриптом (слова, таймкоды, реплики). Дождитесь ответа.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID_PROPERTY,
        force: { type: 'boolean', description: 'Перезаписать существующий транскрипт; по умолчанию false' },
      },
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : undefined;
        const force = a.force === true;
        const before = editor.getProject(context.workspace.workspaceId, projectId ?? null);
        if (before === null) {
          return fail(ERROR_CODES.NOT_FOUND, projectId ? `проект видео не найден: ${projectId}` : 'в этом проекте DSH ещё нет видео; импортируйте его через video_import');
        }
        const hadTranscript = before.transcript !== null;
        const project = await editor.transcribe(context.workspace.workspaceId, before.id, { force });
        const state = editor.editorState(context.workspace.workspaceId, project.id);
        return ok({
          project: state.project,
          cached: hadTranscript && !force,
          note: hadTranscript && !force
            ? 'Транскрипт уже был готов и возвращён без повторного распознавания; передайте force:true для перезаписи.'
            : 'Транскрипт готов. Проверьте transcript.cues и при необходимости примените video_cut {action:"suggest"} или добавьте резы вручную.',
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoTranscriptImport: VideoTool = {
    name: 'video_transcript_import',
    description:
      'Импортировать готовый транскрипт: .srt, .json (words [{w,s,e,p?}] или segments [{start,end,text}]) или .txt. ' +
      'Путь абсолютный или относительно корня проекта DSH.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Путь к файлу транскрипта' },
        projectId: PROJECT_ID_PROPERTY,
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : undefined;
        const project = editor.importTranscript(context.workspace.workspaceId, context.workspace.path, projectId ?? null, a.path);
        const state = editor.editorState(context.workspace.workspaceId, project.id);
        return ok({
          project: state.project,
          note: 'Транскрипт импортирован; субтитры включены (burn), если были выключены.',
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoCut: VideoTool = {
    name: 'video_cut',
    description:
      'Управление резами (удаляемыми интервалами исходного видео, секунды). action=add {start,end,why?}; ' +
      'update {index,start,end,why?}; remove {index с 1}; clear {}; suggest {silence?} — резы по длинным паузам транскрипта. ' +
      'Возвращает обновлённый проект, keepSegments и outputDuration. Правки обратимы через video_history.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'update', 'remove', 'clear', 'suggest'] },
        projectId: PROJECT_ID_PROPERTY,
        start: { type: 'number', description: 'Начало удаляемого интервала, секунды от начала исходника' },
        end: { type: 'number', description: 'Конец удаляемого интервала (не включается), секунды' },
        why: { type: 'string', description: 'Причина/комментарий к резу' },
        index: { type: 'integer', description: 'Номер реза для update/remove, начиная с 1 (в порядке project.cuts)' },
        silence: { type: 'number', description: 'Для suggest: минимальная длительность паузы в секундах (по умолчанию 0.6)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : null;
        const ws = context.workspace.workspaceId;
        let project;
        if (a.action === 'add') project = editor.addCut(ws, projectId, a.start, a.end, a.why);
        else if (a.action === 'update') project = editor.updateCut(ws, projectId, a.index, a.start, a.end, a.why);
        else if (a.action === 'remove') project = editor.removeCut(ws, projectId, a.index);
        else if (a.action === 'clear') project = editor.clearCuts(ws, projectId);
        else if (a.action === 'suggest') project = editor.suggestCuts(ws, projectId, a.silence);
        else return fail(ERROR_CODES.INVALID_ARGUMENT, 'action: add | update | remove | clear | suggest');
        const state = editor.editorState(ws, project.id);
        return ok({
          project: state.project,
          cuts: project.cuts,
          keepSegments: state.project?.keepSegments ?? [],
          outputDuration: state.project?.outputDuration ?? 0,
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoStyle: VideoTool = {
    name: 'video_style',
    description:
      'Настройки видео-проекта: формат кадра (source/landscape/vertical/square), draft, режим субтитров (off/srt/burn), ' +
      'смещение окна кадрирования cropX/cropY (проценты доступного хода -50…50; 0 — центр, + вправо/вниз), ' +
      'и стиль субтитров (fontName, fontSize, marginV, outline, textColor, outlineColor, bold). Не рендерит.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID_PROPERTY,
        format: { type: 'string', enum: ['source', 'landscape', 'vertical', 'square'] },
        draft: { type: 'boolean' },
        subtitles: { type: 'string', enum: ['off', 'srt', 'burn'] },
        fontName: { type: 'string', enum: ['Segoe UI', 'Arial', 'Verdana', 'Trebuchet MS', 'Georgia', 'Impact', 'Consolas'] },
        fontSize: { type: 'integer', minimum: 24, maximum: 200 },
        marginV: { type: 'integer', minimum: 0, maximum: 1600 },
        outline: { type: 'integer', minimum: 0, maximum: 12 },
        textColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        outlineColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        bold: { type: 'boolean' },
        cropX: { type: 'number', minimum: -50, maximum: 50, description: 'Горизонтальное смещение окна кадрирования, % хода (-50…50; 0 — центр)' },
        cropY: { type: 'number', minimum: -50, maximum: 50, description: 'Вертикальное смещение окна кадрирования, % хода (-50…50; 0 — центр)' },
      },
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : null;
        const patch: Record<string, unknown> = {};
        for (const key of ['format', 'draft', 'subtitles', 'fontName', 'fontSize', 'marginV', 'outline', 'textColor', 'outlineColor', 'bold', 'cropX', 'cropY']) {
          if (a[key] !== undefined) patch[key] = a[key];
        }
        const project = editor.setSettings(context.workspace.workspaceId, projectId, patch);
        const state = editor.editorState(context.workspace.workspaceId, project.id);
        return ok({
          project: state.project,
          note: 'Настройки сохранены. Для применения изменений кадра и субтитров запустите video_render.',
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoRender: VideoTool = {
    name: 'video_render',
    description:
      'Отрендерить MP4 из активного видео-проекта через ffmpeg: применить резы, кадрирование формата (в т.ч. cropX/cropY), субтитры (off/srt/burn). ' +
      'По умолчанию рендер черновой; draft:false (финальный) — только с явного согласия пользователя. Возвращает render и пути субтитров.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID_PROPERTY,
        format: { type: 'string', enum: ['source', 'landscape', 'vertical', 'square'] },
        draft: { type: 'boolean', description: 'true — черновик (быстрее, половина размера); false — финальный рендер' },
        subtitles: { type: 'string', enum: ['off', 'srt', 'burn'] },
        output: { type: 'string', description: 'Необязательное имя/путь результата внутри каталога видео-проекта' },
        cropX: { type: 'number', minimum: -50, maximum: 50 },
        cropY: { type: 'number', minimum: -50, maximum: 50 },
      },
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : null;
        const patch: Record<string, unknown> = {};
        for (const key of ['format', 'draft', 'subtitles', 'cropX', 'cropY']) {
          if (a[key] !== undefined) patch[key] = a[key];
        }
        const result = await editor.render(context.workspace.workspaceId, projectId, patch, a.output);
        const state = editor.editorState(context.workspace.workspaceId, result.project.id);
        return ok({
          project: state.project,
          render: result.render,
          srtPath: result.srtPath,
          assPath: result.assPath,
          note: 'Рендер готов. Проверьте результат через video_frames {source:"output"} и сообщите пользователю путь и параметры; финальный рендер — только по явному согласию.',
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoFrames: VideoTool = {
    name: 'video_frames',
    description:
      'Извлечь PNG-кадры для проверки результата. source:"source" (по умолчанию) — исходник, source:"output" — последний рендер. ' +
      'times — секунды в шкале выбранного файла; иначе count равномерных кадров (по умолчанию 4).',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID_PROPERTY,
        times: { type: 'array', items: { type: 'number' }, minItems: 1, maxItems: 12, description: 'Моменты времени в секундах' },
        count: { type: 'integer', minimum: 1, maximum: 12, description: 'Число равномерных кадров, если times не задан' },
        source: { type: 'string', enum: ['source', 'output'], description: 'Откуда брать кадры; output — последний рендер' },
      },
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : null;
        const result = await editor.extractFrames(context.workspace.workspaceId, projectId, {
          times: a.times,
          count: a.count,
          source: a.source,
        });
        return ok({
          file: result.file,
          frames: result.frames,
          note: 'Откройте PNG-кадры и проверьте кадрирование, субтитры и стыки; при необходимости поправьте резы/стиль и отрендерите снова.',
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoProject: VideoTool = {
    name: 'video_project',
    description:
      'Управление видео-проектом: action=rename {projectId?,title} — переименовать; action=delete {projectId} — удалить проект ' +
      'вместе с его рендерами и кадрами (исходное видео пользователя не удаляется; удалённый проект не восстановить).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['rename', 'delete'] },
        projectId: PROJECT_ID_PROPERTY,
        title: { type: 'string', description: 'Новое название для rename' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : null;
        const ws = context.workspace.workspaceId;
        if (a.action === 'rename') {
          const project = editor.renameProject(ws, projectId, a.title);
          const state = editor.editorState(ws, project.id);
          return ok({ project: state.project, projects: state.projects, history: state.history, note: 'Проект переименован.' });
        }
        if (a.action === 'delete') {
          if (projectId === null) return fail(ERROR_CODES.INVALID_ARGUMENT, 'projectId обязателен для удаления проекта');
          const deleted = editor.deleteProject(ws, projectId);
          return ok({
            deleted: { id: deleted.deletedId, title: deleted.title },
            projects: deleted.state.projects,
            activeProject: deleted.state.project,
            note: 'Видео-проект удалён вместе с рендерами и кадрами. Исходный файл пользователя сохранён.',
          });
        }
        return fail(ERROR_CODES.INVALID_ARGUMENT, 'action: rename | delete');
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  const videoHistory: VideoTool = {
    name: 'video_history',
    description:
      'Отменить или повторить последнюю правку проекта (резы, настройки/стиль/кадрирование, переименование). ' +
      'action=undo | redo. История хранится в проекте (до 50 шагов) и переживает перезагрузку плагина.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['undo', 'redo'] },
        projectId: PROJECT_ID_PROPERTY,
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: OUTPUT,
    async execute(args, exec) {
      try {
        const context = toolContext(service, host, exec);
        if ('denied' in context) return context.denied;
        if (editor === undefined) return editorUnavailable();
        const a = isRecord(args) ? args : {};
        const projectId = typeof a.projectId === 'string' && a.projectId.trim() !== '' ? a.projectId.trim() : null;
        const ws = context.workspace.workspaceId;
        const project = a.action === 'undo'
          ? editor.undo(ws, projectId)
          : a.action === 'redo'
            ? editor.redo(ws, projectId)
            : null;
        if (project === null) return fail(ERROR_CODES.INVALID_ARGUMENT, 'action: undo | redo');
        const state = editor.editorState(ws, project.id);
        return ok({
          project: state.project,
          history: state.history,
          note: a.action === 'undo' ? 'Последняя правка отменена.' : 'Правка повторена.',
        });
      } catch (error) {
        return toEnvelope(error);
      }
    },
  };

  return [
    videoState,
    videoGuide,
    videoSelectionGet,
    videoImport,
    videoTranscribe,
    videoTranscriptImport,
    videoCut,
    videoStyle,
    videoRender,
    videoFrames,
    videoProject,
    videoHistory,
  ];
}
