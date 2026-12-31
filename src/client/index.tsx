/**
 * Client half of the Video Editor plugin (`@madteacher/dsh-video-editor`).
 *
 * Phase 0 scaffold. What it proves in the live DSH Web UI:
 *  - a tab in `conversation.view` next to Chat/Trajectory, registered
 *    dynamically only while the active session's project (DSH workspace) is
 *    enabled in the Host registry;
 *  - same-origin authenticated HTTP calls to the Host plugin routes;
 *  - the selection bridge: "Отправить выделение агенту" injects a structured
 *    selection into the agent context (without waking an idle agent), and the
 *    agent reads it with `video_selection_get`.
 *
 * The module is bundled by `scripts/build.mjs` into one lazy-CJS factory
 * understood by the DSH client loader; React comes from the loader's module
 * table (`require('react')`). No DSH Client package is imported at runtime.
 */
import React from 'react';
import type { ProjectRecord } from '../shared/contracts.js';

const NS = 'video-editor';
const PACKAGE_ID = '@madteacher/dsh-video-editor';
const TAB_ID = 'video-editor';
const TAB_ORDER = 30;
const PANEL_ORDER = 20;
const PROBE_ID = 'video-editor-probe';
const PROJECTS_URL = '/video-editor/projects';
const UI_URL = '/video-editor/ui';

type Dict = Record<string, string>;

const DICT: { ru: Dict; en: Dict } = {
  ru: {
    tab: 'Видео',
    title: 'Видеоредактор',
    subtitle: 'Агент монтирует видео по задачам в чате; вкладка нужна для проверки и точечных ручных действий.',
    enabledBadge: 'Включён для проекта',
    aboutTitle: 'Что уже работает',
    aboutBody: 'Каркас плагина подключён к чату: вкладка появляется только в этом проекте, а у агента есть инструменты видеоредактора.',
    toolState: 'video_state — состояние проекта и последнее выделение',
    toolGuide: 'video_guide — инструкции по работе с редактором',
    toolSelection: 'video_selection_get — выделение, отправленное из этой вкладки',
    pipelineNote: 'Монтажный пайплайн (транскрибация, резы, рилсы, субтитры, рендер) подключается следующими этапами.',
    projectTitle: 'Проект',
    projectName: 'Название',
    projectPath: 'Каталог',
    sendSelection: 'Отправить выделение агенту',
    sending: 'Отправка…',
    disableProject: 'Выключить для этого проекта',
    commandHint: 'Включить снова: выберите проект в панели «Видео» в левом меню или отправьте в чат команду /video_editor enable.',
    selectionSent: 'Выделение передано агенту. Он увидит его в следующем сообщении; если чат ждёт — напишите агенту задачу.',
    selectionFailed: 'Не удалось передать выделение',
    disableFailed: 'Не удалось выключить редактор',
    disabledNotice: 'Редактор выключен для проекта: вкладка сейчас закроется.',
    unknownError: 'неизвестная ошибка',
    noProject: 'Сессия не привязана к проекту DSH — редактор включается только для проектов (workspace).',
    panel: 'Видео',
    panelTitle: 'Видеоредактор',
    panelSubtitle: 'Подключите видеоредактор к проекту, открытому в Harness. Вкладка «Видео» рядом с Chat и инструменты агента появятся только в выбранном проекте.',
    panelConnectedCount: 'Подключено проектов',
    panelNoConnections: 'Проекты не подключены',
    panelLoading: 'Загрузка…',
    panelLoadErrorBadge: 'Плагин недоступен',
    panelProjectsLoading: 'Загружаю подключённые проекты…',
    panelLoadErrorTitle: 'Не удалось получить список подключённых проектов',
    panelConnectedUnavailable: 'Список подключённых проектов сейчас недоступен.',
    panelRetry: 'Повторить',
    panelStatusUnknown: 'Состояние неизвестно',
    panelProjectCard: 'Проект для видеоредактора',
    panelProjectIntro: 'Выберите уже открытый в Harness проект. В нём появится вкладка «Видео» рядом с Chat, а агент этого проекта получит инструменты видеоредактора.',
    panelNoWorkspacesTitle: 'В Harness нет открытых проектов',
    panelNoWorkspacesBody: 'Добавьте проект в левом меню Harness — он сразу появится в этом списке.',
    panelSelectLabel: 'Открытый проект',
    panelStatusEnabled: 'Вкладка подключена',
    panelStatusDisabled: 'Вкладка не подключена',
    panelEnable: 'Подключить вкладку «Видео»',
    panelDisable: 'Отключить видеоредактор',
    panelWorking: 'Применяю…',
    panelEnabledNotice: 'Вкладка «Видео» подключена к проекту',
    panelDisabledNotice: 'Вкладка «Видео» отключена от проекта',
    panelToggleFailed: 'Не удалось изменить подключение',
    panelConnectedTitle: 'Подключённые проекты',
    panelConnectedEmpty: 'Пока ни один проект не подключён.',
    panelSessions: 'Сессий в проекте',
    panelCommandHint: 'В чате проекта по-прежнему работают команды /video_editor enable, disable и status.',
    panelFootnote: 'Сейчас доступен каркас этапа 0: вкладка, инструменты состояния и передача выделения. Монтажный пайплайн появится следующими этапами.',
  },
  en: {
    tab: 'Video',
    title: 'Video editor',
    subtitle: 'The agent edits video from chat tasks; this tab is for review and occasional manual actions.',
    enabledBadge: 'Enabled for this project',
    aboutTitle: 'What works now',
    aboutBody: 'The plugin scaffold is wired into chat: the tab appears only in this project, and the agent has the video editor tools.',
    toolState: 'video_state — project state and the latest selection',
    toolGuide: 'video_guide — instructions for working with the editor',
    toolSelection: 'video_selection_get — the selection sent from this tab',
    pipelineNote: 'The editing pipeline (transcription, cuts, reels, subtitles, rendering) arrives in the next stages.',
    projectTitle: 'Project',
    projectName: 'Name',
    projectPath: 'Directory',
    sendSelection: 'Send selection to agent',
    sending: 'Sending…',
    disableProject: 'Disable for this project',
    commandHint: 'Enable again: select the project in the Video panel in the left sidebar or send /video_editor enable in chat.',
    selectionSent: 'Selection sent to the agent. It will see it on its next message; if the chat is idle, send the agent a task.',
    selectionFailed: 'Could not send the selection',
    disableFailed: 'Could not disable the editor',
    disabledNotice: 'The editor is disabled for this project; the tab is closing.',
    unknownError: 'unknown error',
    noProject: 'This session is not attached to a DSH project — the editor can be enabled for projects (workspaces) only.',
    panel: 'Video',
    panelTitle: 'Video editor',
    panelSubtitle: 'Connect the video editor to a project open in Harness. The Video tab beside Chat and the agent tools appear only in the selected project.',
    panelConnectedCount: 'Connected projects',
    panelNoConnections: 'No projects connected',
    panelLoading: 'Loading…',
    panelLoadErrorBadge: 'Plugin unavailable',
    panelProjectsLoading: 'Loading connected projects…',
    panelLoadErrorTitle: 'Could not load the connected projects',
    panelConnectedUnavailable: 'The connected projects list is unavailable right now.',
    panelRetry: 'Retry',
    panelStatusUnknown: 'Status unknown',
    panelProjectCard: 'Project for the video editor',
    panelProjectIntro: 'Choose a project that is already open in Harness. It gets the Video tab beside Chat, and its agent gets the video editor tools.',
    panelNoWorkspacesTitle: 'No open projects in Harness',
    panelNoWorkspacesBody: 'Add a project in the left Harness sidebar — it will appear in this list right away.',
    panelSelectLabel: 'Open project',
    panelStatusEnabled: 'Tab connected',
    panelStatusDisabled: 'Tab not connected',
    panelEnable: 'Connect the Video tab',
    panelDisable: 'Disconnect the video editor',
    panelWorking: 'Applying…',
    panelEnabledNotice: 'The Video tab is connected to project',
    panelDisabledNotice: 'The Video tab is disconnected from project',
    panelToggleFailed: 'Could not change the connection',
    panelConnectedTitle: 'Connected projects',
    panelConnectedEmpty: 'No project is connected yet.',
    panelSessions: 'Sessions in project',
    panelCommandHint: 'The /video_editor enable, disable and status commands still work in the project chat.',
    panelFootnote: 'Stage 0 scaffold is active: the tab, state tools and selection bridge. The editing pipeline arrives in the next stages.',
  },
};

type LocaleServiceLike = {
  register?: (...args: unknown[]) => (() => void) | void;
  getSnapshot?: () => unknown;
  getLocale?: () => unknown;
};

function localeIdOf(snapshot: unknown): string {
  if (typeof snapshot === 'string') return snapshot;
  if (typeof snapshot === 'object' && snapshot !== null) {
    const rec = snapshot as Record<string, unknown>;
    for (const key of ['id', 'locale', 'language', 'current']) {
      const value = rec[key];
      if (typeof value === 'string' && value !== '') return value;
    }
  }
  return 'ru';
}

function createTranslator(locale: LocaleServiceLike | null): (key: string) => string {
  const current = (): string => {
    try {
      const snapshot = typeof locale?.getSnapshot === 'function' ? locale.getSnapshot() : locale?.getLocale?.();
      const id = localeIdOf(snapshot);
      return id.toLowerCase().startsWith('en') ? 'en' : 'ru';
    } catch {
      return 'ru';
    }
  };
  return (key: string): string => {
    const lang = current();
    const table: Record<string, Dict> = { ru: DICT.ru, en: DICT.en };
    return table[lang]?.[key] ?? DICT.ru[key] ?? key;
  };
}

interface ActiveInfo {
  readonly sessionId: string;
  readonly workspaceId: string | null;
  readonly path: string;
  readonly title: string;
}

interface UiEnvelope {
  readonly ok?: boolean;
  readonly error?: { readonly code?: string; readonly message?: string };
  readonly [key: string]: unknown;
}

interface ProjectsState {
  readonly projects: readonly ProjectRecord[];
  readonly status: 'loading' | 'ready' | 'error';
  readonly error: string;
}

interface Bridge {
  setView(component: React.ComponentType<Record<string, unknown>>): void;
  start(): void;
  dispose(): void;
  report(token: symbol, info: ActiveInfo): void;
  unreport(token: symbol): void;
  sendSelection(sessionId: string, selection: Record<string, unknown>): Promise<UiEnvelope>;
  disableProject(sessionId: string): Promise<UiEnvelope>;
  enableWorkspace(workspaceId: string): Promise<UiEnvelope>;
  disableWorkspace(workspaceId: string): Promise<UiEnvelope>;
  subscribe(listener: () => void): () => void;
  getProjectState(): ProjectsState;
  refreshProjects(): Promise<void>;
}

interface SlotsLike {
  inject(key: string, callback: () => unknown): () => void;
  register(options: Record<string, unknown>, component: React.ComponentType<Record<string, unknown>>): () => void;
}

function createBridge(slots: SlotsLike, t: (key: string) => string): Bridge {
  const probes = new Map<symbol, ActiveInfo>();
  const listeners = new Set<() => void>();
  let enabledIds = new Set<string>();
  let projectsState: ProjectsState = { projects: [], status: 'loading', error: '' };
  let projectsKey = '[]';
  let viewComponent: React.ComponentType<Record<string, unknown>> | null = null;
  let disposeView: (() => void) | null = null;
  let disposed = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let clearTimer: ReturnType<typeof setTimeout> | null = null;
  let refreshSeq = 0;

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A single unmounted subscriber must not stop the rest from updating.
      }
    }
  };

  const setProjectsState = (
    next: readonly ProjectRecord[],
    status: ProjectsState['status'],
    error: string,
  ): void => {
    const key = JSON.stringify(next);
    enabledIds = new Set(next.map((project) => project.workspaceId));
    if (key === projectsKey && status === projectsState.status && error === projectsState.error) return;
    projectsKey = key;
    projectsState = { projects: next, status, error };
    notify();
  };

  const latest = (): ActiveInfo | null => {
    let last: ActiveInfo | null = null;
    for (const info of probes.values()) last = info;
    return last;
  };

  const sync = (): void => {
    const active = latest();
    const shouldShow =
      !disposed &&
      viewComponent !== null &&
      active !== null &&
      active.workspaceId !== null &&
      enabledIds.has(active.workspaceId);
    if (shouldShow && disposeView === null) {
      try {
        const component = viewComponent as React.ComponentType<Record<string, unknown>>;
        disposeView = slots.inject('conversation.view', () =>
          slots.register(
            {
              name: 'conversation.view',
              id: TAB_ID,
              order: TAB_ORDER,
              label: () => t('tab'),
            },
            component,
          ),
        );
      } catch (error) {
        console.warn(`[${PACKAGE_ID}] cannot register conversation.view:`, error);
      }
    } else if (!shouldShow && disposeView !== null) {
      const dispose = disposeView;
      disposeView = null;
      try {
        dispose();
      } catch {
        // slot collapse already disposed the registration
      }
    }
  };

  const refreshProjects = async (): Promise<void> => {
    if (disposed) return;
    const seq = ++refreshSeq;
    try {
      const response = await fetch(PROJECTS_URL, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as {
        ok?: boolean;
        projects?: unknown;
        error?: { message?: unknown };
      };
      if (disposed || seq !== refreshSeq) return;
      if (!body || body.ok !== true || !Array.isArray(body.projects)) {
        const detail = typeof body?.error?.message === 'string' ? body.error.message : 'некорректный ответ Host';
        throw new Error(detail);
      }
      const next: ProjectRecord[] = [];
      for (const item of body.projects as Array<Record<string, unknown>>) {
        if (item === null || typeof item !== 'object' || typeof item.workspaceId !== 'string' || item.workspaceId === '') continue;
        next.push({
          workspaceId: item.workspaceId,
          title: typeof item.title === 'string' ? item.title : '',
          path: typeof item.path === 'string' ? item.path : '',
          enabledAt: typeof item.enabledAt === 'string' ? item.enabledAt : '',
        });
      }
      setProjectsState(next, 'ready', '');
      sync();
    } catch (error) {
      if (disposed || seq !== refreshSeq) return;
      // Keep the last known list, but never present it as fresh after a failure.
      setProjectsState(projectsState.projects, 'error', error instanceof Error ? error.message : String(error));
    }
  };

  const postUi = async (payload: Record<string, unknown>): Promise<UiEnvelope> => {
    const response = await fetch(UI_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (typeof body === 'object' && body !== null) return body as UiEnvelope;
    return { ok: false, error: { message: `HTTP ${response.status}` } };
  };

  return {
    setView(component) {
      viewComponent = component;
      sync();
    },
    start() {
      disposed = false;
      void refreshProjects();
      pollTimer = setInterval(() => {
        void refreshProjects();
      }, 1500);
    },
    dispose() {
      disposed = true;
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (clearTimer !== null) {
        clearTimeout(clearTimer);
        clearTimer = null;
      }
      probes.clear();
      sync();
    },
    report(token, info) {
      if (disposed) return;
      probes.delete(token);
      probes.set(token, info);
      if (clearTimer !== null) {
        clearTimeout(clearTimer);
        clearTimer = null;
      }
      // Enablement may have changed since the last poll: refresh in the same tick.
      void refreshProjects();
      sync();
    },
    unreport(token) {
      probes.delete(token);
      if (probes.size > 0) {
        sync();
        return;
      }
      // Switching sessions unmounts the old probe before the new one mounts:
      // delay the collapse so the tab does not flicker, and cancel if a new
      // probe reports in the meantime.
      if (clearTimer !== null) clearTimeout(clearTimer);
      clearTimer = setTimeout(() => {
        clearTimer = null;
        if (probes.size === 0) sync();
      }, 120);
    },
    async sendSelection(sessionId, selection) {
      return postUi({ command: 'selection_set', args: { selection }, sessionId });
    },
    async disableProject(sessionId) {
      const envelope = await postUi({ command: 'project_disable', args: {}, sessionId });
      await refreshProjects();
      return envelope;
    },
    async enableWorkspace(workspaceId) {
      const envelope = await postUi({ command: 'workspace_enable', workspaceId });
      await refreshProjects();
      return envelope;
    },
    async disableWorkspace(workspaceId) {
      const envelope = await postUi({ command: 'workspace_disable', workspaceId });
      await refreshProjects();
      return envelope;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getProjectState() {
      return projectsState;
    },
    refreshProjects,
  };
}

function makeProbe(bridge: Bridge): React.ComponentType<Record<string, unknown>> {
  return function VideoEditorProbe(props: Record<string, unknown>): null {
    const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
    const useWorkspaces = props.useWorkspaces as ((selector: (snapshot: unknown) => string) => string) | undefined;
    const packed =
      typeof useWorkspaces === 'function'
        ? useWorkspaces((snapshot: unknown): string => {
            const items =
              typeof snapshot === 'object' && snapshot !== null
                ? ((snapshot as { items?: unknown }).items as Array<Record<string, unknown>> | undefined)
                : undefined;
            if (!Array.isArray(items)) return '';
            for (const item of items) {
              if (item !== null && typeof item === 'object' && Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId)) {
                const workspaceId = typeof item.workspaceId === 'string' ? item.workspaceId : '';
                const path = typeof item.path === 'string' ? item.path : '';
                const title = typeof item.title === 'string' ? item.title : '';
                return `${workspaceId}\u0000${path}\u0000${title}`;
              }
            }
            return '';
          })
        : '';
    const parts = typeof packed === 'string' && packed !== '' ? packed.split('\u0000') : [];
    const workspaceId = parts.length === 3 && parts[0] !== '' ? parts[0] : null;
    const path = parts.length === 3 ? parts[1] : '';
    const title = parts.length === 3 ? parts[2] : '';

    const tokenRef = React.useRef<symbol | null>(null);
    if (tokenRef.current === null) tokenRef.current = Symbol('video-editor-probe');

    React.useEffect(() => {
      if (tokenRef.current === null) return;
      bridge.report(tokenRef.current, { sessionId, workspaceId, path, title });
    }, [bridge, sessionId, workspaceId, path, title]);

    React.useEffect(() => {
      const token = tokenRef.current;
      return () => {
        if (token !== null) bridge.unreport(token);
      };
    }, [bridge]);

    return null;
  };
}

interface WorkspaceItem {
  readonly workspaceId: string;
  readonly title: string;
  readonly path: string;
  readonly sessionCount: number;
}

function projectTitle(value: unknown, path: string, workspaceId: string): string {
  if (typeof value === 'string' && value !== '') return value;
  if (path !== '') {
    const parts = path.split(/[\\/]/).filter(Boolean);
    const last = parts[parts.length - 1];
    if (last !== undefined && last !== '') return last;
  }
  return workspaceId;
}

/** The selector returns a primitive string, so React can compare snapshots by value. */
function workspacesForSnapshot(snapshot: unknown): string {
  const items =
    typeof snapshot === 'object' && snapshot !== null
      ? ((snapshot as { items?: unknown }).items as unknown[] | undefined)
      : undefined;
  if (!Array.isArray(items)) return '[]';
  const result: WorkspaceItem[] = [];
  for (const entry of items) {
    if (entry === null || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const workspaceId = typeof rec.workspaceId === 'string' ? rec.workspaceId : '';
    if (workspaceId === '') continue;
    const path = typeof rec.path === 'string' ? rec.path : '';
    result.push({
      workspaceId,
      path,
      title: projectTitle(rec.title, path, workspaceId),
      sessionCount: Array.isArray(rec.sessionIds) ? rec.sessionIds.length : 0,
    });
  }
  return JSON.stringify(result);
}

function parseWorkspaceItems(packed: string): WorkspaceItem[] {
  try {
    const raw = JSON.parse(packed) as unknown;
    if (!Array.isArray(raw)) return [];
    const result: WorkspaceItem[] = [];
    for (const entry of raw) {
      if (entry === null || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      if (typeof rec.workspaceId !== 'string' || rec.workspaceId === '') continue;
      result.push({
        workspaceId: rec.workspaceId,
        title: typeof rec.title === 'string' && rec.title !== '' ? rec.title : rec.workspaceId,
        path: typeof rec.path === 'string' ? rec.path : '',
        sessionCount: typeof rec.sessionCount === 'number' && Number.isFinite(rec.sessionCount) ? rec.sessionCount : 0,
      });
    }
    return result;
  } catch {
    return [];
  }
}

/** Global "Video" panel in the left sidebar: picks an open Harness project. */
function makePanelIcon(): React.ComponentType<Record<string, unknown>> {
  return function VideoEditorPanelIcon(props: Record<string, unknown>): React.ReactElement {
    const raw = props.size;
    const size = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 18;
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
        <path d="M3 9h18" />
        <path d="M7.2 4.5 9.3 9M12 4.5 14.1 9M16.8 4.5 18.9 9" />
        <path d="m10.2 12.4 4.4 2.6-4.4 2.6z" fill="currentColor" stroke="none" />
      </svg>
    );
  };
}

function makePanelPage(bridge: Bridge, t: (key: string) => string): React.ComponentType<Record<string, unknown>> {
  return function VideoEditorPanel(props: Record<string, unknown>): React.ReactElement {
    const useWorkspaces = props.useWorkspaces as ((selector: (snapshot: unknown) => string) => string) | undefined;
    const packed = typeof useWorkspaces === 'function' ? useWorkspaces(workspacesForSnapshot) : '[]';
    const workspaces = React.useMemo(() => parseWorkspaceItems(packed), [packed]);
    const subscribe = React.useCallback((listener: () => void) => bridge.subscribe(listener), [bridge]);
    const getSnapshot = React.useCallback(() => bridge.getProjectState(), [bridge]);
    const projectState = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    const enabledProjects = projectState.projects;
    const status = projectState.status;
    const loadError = projectState.error;
    const enabledIds = React.useMemo(
      () => new Set(enabledProjects.map((project) => project.workspaceId)),
      [enabledProjects],
    );
    const [selectedId, setSelectedId] = React.useState('');
    const [busyId, setBusyId] = React.useState<string | null>(null);
    const [notice, setNotice] = React.useState<{ tone: 'ok' | 'info' | 'error'; text: string } | null>(null);
    const selectRef = React.useRef<HTMLSelectElement | null>(null);
    const primaryActionRef = React.useRef<HTMLButtonElement | null>(null);
    const pendingFocusRef = React.useRef<'select' | 'primary' | null>(null);

    React.useEffect(() => {
      if (workspaces.length === 0) {
        if (selectedId !== '') setSelectedId('');
        return;
      }
      if (workspaces.some((workspace) => workspace.workspaceId === selectedId)) return;
      const preferred = workspaces.find((workspace) => enabledIds.has(workspace.workspaceId)) ?? workspaces[0];
      setSelectedId(preferred.workspaceId);
    }, [workspaces, enabledIds, selectedId]);

    React.useEffect(() => {
      void bridge.refreshProjects();
    }, [bridge]);

    // Disabling the last row removes its button from the DOM. Move focus to a
    // stable control after the operation settles instead of dropping it to body.
    React.useEffect(() => {
      if (busyId !== null) return;
      const target = pendingFocusRef.current;
      if (target === null) return;
      pendingFocusRef.current = null;
      if (target === 'select') selectRef.current?.focus();
      else primaryActionRef.current?.focus();
    }, [busyId, enabledProjects, selectedId]);

    const selected = workspaces.find((workspace) => workspace.workspaceId === selectedId) ?? null;
    const selectedEnabled = selected !== null && enabledIds.has(selected.workspaceId);
    const busy = busyId !== null;
    const statusUnknown = status === 'loading' || (status === 'error' && enabledProjects.length === 0);
    const canAct = status === 'ready' && !busy;

    const toggle = async (
      workspaceId: string,
      title: string,
      enable: boolean,
      focusAfter: 'select' | 'primary',
    ): Promise<void> => {
      if (busyId !== null) return;
      pendingFocusRef.current = focusAfter;
      setBusyId(workspaceId);
      setNotice(null);
      try {
        const envelope = enable
          ? await bridge.enableWorkspace(workspaceId)
          : await bridge.disableWorkspace(workspaceId);
        if (envelope.ok === true) {
          const base = enable ? t('panelEnabledNotice') : t('panelDisabledNotice');
          setNotice({ tone: enable ? 'ok' : 'info', text: `${base} «${title}».` });
        } else {
          setNotice({
            tone: 'error',
            text: `${t('panelToggleFailed')}: ${envelope.error?.message ?? t('unknownError')}`,
          });
        }
      } catch (error) {
        setNotice({
          tone: 'error',
          text: `${t('panelToggleFailed')}: ${error instanceof Error ? error.message : String(error)}`,
        });
      } finally {
        setBusyId(null);
      }
    };

    const headerBadgeText = status === 'error'
      ? t('panelLoadErrorBadge')
      : status === 'loading' && enabledProjects.length === 0
        ? t('panelLoading')
        : enabledProjects.length > 0
          ? `${t('panelConnectedCount')}: ${enabledProjects.length}`
          : t('panelNoConnections');
    const headerBadgeClass = status === 'error'
      ? 'dsh-ve-badge dsh-ve-badge-error'
      : enabledProjects.length > 0 && status === 'ready'
        ? 'dsh-ve-badge'
        : 'dsh-ve-badge dsh-ve-badge-muted';
    const selectedBadgeText = statusUnknown
      ? status === 'loading'
        ? t('panelLoading')
        : t('panelStatusUnknown')
      : selectedEnabled
        ? t('panelStatusEnabled')
        : t('panelStatusDisabled');
    const selectedBadgeClass = !statusUnknown && selectedEnabled
      ? 'dsh-ve-badge'
      : 'dsh-ve-badge dsh-ve-badge-muted';

    return (
      <div className="dsh-ve-root">
        <style>{CSS}</style>
        <div className="dsh-ve-inner dsh-ve-panel">
          <header className="dsh-ve-page-head">
            <div>
              <h1 className="dsh-ve-page-title">{t('panelTitle')}</h1>
              <p className="dsh-ve-subtitle">{t('panelSubtitle')}</p>
            </div>
            <span className={headerBadgeClass}>{headerBadgeText}</span>
          </header>

          {status === 'error' ? (
            <div className="dsh-ve-alert" role="alert">
              <div className="dsh-ve-alert-text">
                <span className="dsh-ve-alert-title">{t('panelLoadErrorTitle')}</span>
                {loadError !== '' ? <span className="dsh-ve-alert-detail">{loadError}</span> : null}
              </div>
              <button
                type="button"
                className="dsh-ve-btn dsh-ve-btn-small"
                onClick={() => void bridge.refreshProjects()}
              >
                {t('panelRetry')}
              </button>
            </div>
          ) : null}

          <section className="dsh-ve-card">
            <h2>{t('panelProjectCard')}</h2>
            <p>{t('panelProjectIntro')}</p>
            {workspaces.length === 0 ? (
              <div className="dsh-ve-empty">
                <div className="dsh-ve-empty-title">{t('panelNoWorkspacesTitle')}</div>
                <p className="dsh-ve-note">{t('panelNoWorkspacesBody')}</p>
              </div>
            ) : selected !== null ? (
              <>
                <label className="dsh-ve-field">
                  <span className="dsh-ve-field-label">{t('panelSelectLabel')}</span>
                  <select
                    ref={selectRef}
                    className="dsh-ve-select"
                    value={selected.workspaceId}
                    disabled={busy}
                    onChange={(event) => {
                      setSelectedId(event.target.value);
                      setNotice(null);
                    }}
                  >
                    {workspaces.map((workspace) => (
                      <option key={workspace.workspaceId} value={workspace.workspaceId}>
                        {workspace.path !== '' ? `${workspace.title} — ${workspace.path}` : workspace.title}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="dsh-ve-selected">
                  <div className="dsh-ve-selected-main">
                    <div className="dsh-ve-ws-title">{selected.title}</div>
                    <div className="dsh-ve-ws-path dsh-ve-mono">{selected.path !== '' ? selected.path : '—'}</div>
                    <div className="dsh-ve-meta">{`${t('panelSessions')}: ${selected.sessionCount}`}</div>
                  </div>
                  <span className={selectedBadgeClass}>{selectedBadgeText}</span>
                </div>
                <div className="dsh-ve-actions">
                  <button
                    ref={primaryActionRef}
                    type="button"
                    className={selectedEnabled ? 'dsh-ve-btn' : 'dsh-ve-btn dsh-ve-btn-primary'}
                    disabled={!canAct}
                    onClick={() => void toggle(selected.workspaceId, selected.title, !selectedEnabled, 'primary')}
                  >
                    {busyId === selected.workspaceId
                      ? t('panelWorking')
                      : selectedEnabled
                        ? t('panelDisable')
                        : t('panelEnable')}
                  </button>
                </div>
              </>
            ) : null}
          </section>

          {notice !== null ? (
            <p className={`dsh-ve-notice dsh-ve-notice-${notice.tone}`} role="status">
              {notice.text}
            </p>
          ) : null}

          <section className="dsh-ve-card">
            <h2>{t('panelConnectedTitle')}</h2>
            {status === 'loading' && enabledProjects.length === 0 ? (
              <p className="dsh-ve-note" role="status">{t('panelProjectsLoading')}</p>
            ) : status === 'error' && enabledProjects.length === 0 ? (
              <p className="dsh-ve-note">{t('panelConnectedUnavailable')}</p>
            ) : enabledProjects.length === 0 ? (
              <p className="dsh-ve-note">{t('panelConnectedEmpty')}</p>
            ) : (
              <ul className="dsh-ve-conn-list">
                {enabledProjects.map((project) => (
                  <li key={project.workspaceId} className="dsh-ve-conn-row">
                    <div className="dsh-ve-conn-main">
                      <div className="dsh-ve-ws-title">{project.title !== '' ? project.title : project.workspaceId}</div>
                      <div className="dsh-ve-ws-path dsh-ve-mono">{project.path !== '' ? project.path : '—'}</div>
                    </div>
                    <button
                      type="button"
                      className="dsh-ve-btn dsh-ve-btn-small"
                      disabled={!canAct}
                      onClick={() => void toggle(project.workspaceId, project.title !== '' ? project.title : project.workspaceId, false, 'select')}
                    >
                      {busyId === project.workspaceId ? t('panelWorking') : t('panelDisable')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="dsh-ve-footnote">{t('panelCommandHint')}</p>
          <p className="dsh-ve-footnote">{t('panelFootnote')}</p>
        </div>
      </div>
    );
  };
}

const CSS = `
.dsh-ve-root {
  box-sizing: border-box;
  height: 100%;
  overflow: auto;
  padding: 24px 28px 40px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-base);
  font-family: inherit;
}
.dsh-ve-inner { max-width: 880px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.dsh-ve-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.dsh-ve-title { margin: 0 0 4px; font-size: 22px; font-weight: 650; letter-spacing: -0.01em; }
.dsh-ve-subtitle { margin: 0; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-secondary); max-width: 620px; }
.dsh-ve-badge {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600;
  color: var(--dsw-alias-state-success-primary);
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  white-space: nowrap;
}
.dsh-ve-badge::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-success-primary); }
.dsh-ve-card {
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  padding: 16px 18px;
}
.dsh-ve-card h3, .dsh-ve-card h2 { margin: 0 0 8px; font-size: 14px; font-weight: 650; }
.dsh-ve-card p { margin: 0 0 8px; font-size: 13px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.dsh-ve-list { margin: 0 0 8px; padding-left: 18px; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-primary); }
.dsh-ve-note { margin: 8px 0 0; font-size: 12.5px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-ve-dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 14px; margin: 0 0 14px; font-size: 13px; }
.dsh-ve-dl dt { color: var(--dsw-alias-label-secondary); }
.dsh-ve-dl dd { margin: 0; overflow-wrap: anywhere; }
.dsh-ve-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
.dsh-ve-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 12px; }
.dsh-ve-btn {
  appearance: none; cursor: pointer;
  padding: 7px 14px; border-radius: 8px; font-size: 13px; font-weight: 550; font-family: inherit;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l2);
}
.dsh-ve-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary); }
.dsh-ve-btn:disabled { opacity: 0.55; cursor: default; }
.dsh-ve-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-ve-btn-primary { color: var(--dsw-alias-bg-base); background: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-primary); }
.dsh-ve-btn-primary:hover:not(:disabled) { border-color: var(--dsw-alias-label-primary); opacity: 0.9; }
.dsh-ve-btn-small { padding: 5px 10px; border-radius: 7px; font-size: 12.5px; }
.dsh-ve-hint { margin: 0 0 4px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); }
.dsh-ve-notice { margin: 10px 0 0; padding: 8px 10px; border-radius: 8px; font-size: 13px; line-height: 1.5; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.dsh-ve-notice-ok { color: var(--dsw-alias-state-success-primary); }
.dsh-ve-notice-error { color: var(--dsw-alias-state-error-primary); }
.dsh-ve-panel { max-width: 920px; }
.dsh-ve-page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.dsh-ve-page-title { margin: 0 0 6px; font-size: 20px; line-height: 28px; font-weight: 500; letter-spacing: 0; }
.dsh-ve-badge-muted { color: var(--dsw-alias-label-secondary); }
.dsh-ve-badge-muted::before { background: var(--dsw-alias-label-secondary); }
.dsh-ve-badge-error { color: var(--dsw-alias-state-error-primary); }
.dsh-ve-badge-error::before { background: var(--dsw-alias-state-error-primary); }
.dsh-ve-alert {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 10px 12px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-ve-alert-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 280px; }
.dsh-ve-alert-title { font-size: 13px; font-weight: 600; color: var(--dsw-alias-state-error-primary); }
.dsh-ve-alert-detail { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-ve-field { display: flex; flex-direction: column; gap: 6px; margin: 12px 0 14px; }
.dsh-ve-field-label { font-size: 12.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.dsh-ve-select {
  box-sizing: border-box; width: 100%; height: 38px;
  padding: 0 10px 0 12px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: inherit; font-size: 13.5px;
}
.dsh-ve-select:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-ve-select:disabled { opacity: 0.6; }
.dsh-ve-selected {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; flex-wrap: wrap;
  padding: 12px 14px; margin-bottom: 14px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-ve-selected-main { flex: 1 1 320px; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.dsh-ve-selected .dsh-ve-badge { flex: none; }
.dsh-ve-ws-title { font-size: 13.5px; font-weight: 600; overflow-wrap: anywhere; }
.dsh-ve-ws-path { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-ve-meta { margin-top: 2px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dsh-ve-empty {
  padding: 14px; border-radius: 10px;
  border: 1px dashed var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
}
.dsh-ve-empty-title { margin: 0 0 4px; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsh-ve-conn-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; }
.dsh-ve-conn-row {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  padding: 11px 0; border-top: 1px solid var(--dsw-alias-border-l1);
}
.dsh-ve-conn-row:first-child { border-top: 0; padding-top: 4px; }
.dsh-ve-conn-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dsh-ve-footnote { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
`;

function makeView(bridge: Bridge, t: (key: string) => string): React.ComponentType<Record<string, unknown>> {
  return function VideoEditorView(props: Record<string, unknown>): React.ReactElement {
    const sessionId = typeof props.sessionId === 'string' ? props.sessionId : '';
    const useWorkspaces = props.useWorkspaces as ((selector: (snapshot: unknown) => string) => string) | undefined;
    const packed =
      typeof useWorkspaces === 'function'
        ? useWorkspaces((snapshot: unknown): string => {
            const items =
              typeof snapshot === 'object' && snapshot !== null
                ? ((snapshot as { items?: unknown }).items as Array<Record<string, unknown>> | undefined)
                : undefined;
            if (!Array.isArray(items)) return '';
            for (const item of items) {
              if (item !== null && typeof item === 'object' && Array.isArray(item.sessionIds) && item.sessionIds.includes(sessionId)) {
                return `${typeof item.title === 'string' ? item.title : ''}\u0000${typeof item.path === 'string' ? item.path : ''}`;
              }
            }
            return '';
          })
        : '';
    const parts = typeof packed === 'string' && packed !== '' ? packed.split('\u0000') : [];
    const title = parts.length === 2 ? parts[0] : '';
    const path = parts.length === 2 ? parts[1] : '';

    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState('');
    const [tone, setTone] = React.useState<'ok' | 'error' | 'info'>('info');

    const sendSelection = async (): Promise<void> => {
      if (busy || sessionId === '') return;
      setBusy(true);
      setNotice('');
      try {
        const envelope = await bridge.sendSelection(sessionId, {
          kind: 'demo',
          timeRange: { from: 12.5, to: 18, unit: 'seconds' },
          note: 'Тестовое выделение из вкладки «Видеоредактор»',
        });
        if (envelope.ok === true) {
          setTone('ok');
          setNotice(t('selectionSent'));
        } else {
          setTone('error');
          setNotice(`${t('selectionFailed')}: ${envelope.error?.message ?? t('unknownError')}`);
        }
      } catch (error) {
        setTone('error');
        setNotice(`${t('selectionFailed')}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setBusy(false);
      }
    };

    const disableProject = async (): Promise<void> => {
      if (busy || sessionId === '') return;
      setBusy(true);
      setNotice('');
      try {
        const envelope = await bridge.disableProject(sessionId);
        if (envelope.ok === true) {
          setTone('info');
          setNotice(t('disabledNotice'));
        } else {
          setTone('error');
          setNotice(`${t('disableFailed')}: ${envelope.error?.message ?? t('unknownError')}`);
          setBusy(false);
        }
      } catch (error) {
        setTone('error');
        setNotice(`${t('disableFailed')}: ${error instanceof Error ? error.message : String(error)}`);
        setBusy(false);
      }
    };

    return (
      <div className="dsh-ve-root">
        <style>{CSS}</style>
        <div className="dsh-ve-inner">
          <div className="dsh-ve-head">
            <div>
              <h2 className="dsh-ve-title">{t('title')}</h2>
              <p className="dsh-ve-subtitle">{t('subtitle')}</p>
            </div>
            <span className="dsh-ve-badge">{t('enabledBadge')}</span>
          </div>

          <section className="dsh-ve-card">
            <h3>{t('aboutTitle')}</h3>
            <p>{t('aboutBody')}</p>
            <ul className="dsh-ve-list">
              <li>{t('toolState')}</li>
              <li>{t('toolGuide')}</li>
              <li>{t('toolSelection')}</li>
            </ul>
            <p className="dsh-ve-note">{t('pipelineNote')}</p>
          </section>

          <section className="dsh-ve-card">
            <h3>{t('projectTitle')}</h3>
            {parts.length === 2 ? (
              <dl className="dsh-ve-dl">
                <dt>{t('projectName')}</dt>
                <dd>{title !== '' ? title : '—'}</dd>
                <dt>{t('projectPath')}</dt>
                <dd className="dsh-ve-mono">{path !== '' ? path : '—'}</dd>
              </dl>
            ) : (
              <p className="dsh-ve-note">{t('noProject')}</p>
            )}
            <div className="dsh-ve-actions">
              <button type="button" className="dsh-ve-btn dsh-ve-btn-primary" disabled={busy || sessionId === ''} onClick={() => void sendSelection()}>
                {busy ? t('sending') : t('sendSelection')}
              </button>
              <button type="button" className="dsh-ve-btn" disabled={busy || sessionId === ''} onClick={() => void disableProject()}>
                {t('disableProject')}
              </button>
            </div>
            <p className="dsh-ve-hint">{t('commandHint')}</p>
            {notice !== '' ? (
              <p className={`dsh-ve-notice dsh-ve-notice-${tone}`} role="status">
                {notice}
              </p>
            ) : null}
          </section>
        </div>
      </div>
    );
  };
}

export interface ClientPlugin {
  readonly name: string;
  readonly inject: readonly string[];
  apply(ctx: unknown): void;
}

const plugin: ClientPlugin = {
  name: 'video-editor',
  inject: ['slots'],
  apply(ctx: unknown): void {
    const context = ctx as {
      slots?: SlotsLike;
      locale?: LocaleServiceLike | null;
      get?: (name: string) => unknown;
      effect?: (callback: () => unknown, label?: string) => unknown;
    };
    const slots =
      context.slots ??
      (typeof context.get === 'function' ? (context.get('slots') as SlotsLike | undefined) : undefined);
    if (slots === undefined || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
      throw new Error('Video Editor client: slots service is unavailable');
    }
    const locale =
      (typeof context.get === 'function' ? (context.get('locale') as LocaleServiceLike | undefined) : undefined) ??
      context.locale ??
      null;
    const effect = typeof context.effect === 'function' ? context.effect.bind(context) : (cb: () => unknown) => cb();

    if (locale !== null && typeof locale.register === 'function') {
      try {
        const disposers: Array<(() => void) | void> = [];
        disposers.push(locale.register(NS, 'ru', DICT.ru));
        disposers.push(locale.register(NS, 'en', DICT.en));
        effect(() => () => {
          for (const dispose of disposers) {
            if (typeof dispose === 'function') {
              try { dispose(); } catch { /* best-effort */ }
            }
          }
        }, 'video-editor: locale');
      } catch {
        // Local dictionaries in the closure still work if locale registration is refused.
      }
    }

    const t = createTranslator(locale);
    const bridge = createBridge(slots, t);
    const View = makeView(bridge, t);
    const Probe = makeProbe(bridge);
    const PanelIcon = makePanelIcon();
    const PanelPage = makePanelPage(bridge, t);
    bridge.setView(View);

    effect(() => {
      bridge.start();
      return () => bridge.dispose();
    }, 'video-editor: bridge');

    // The plugin's own global page in the left sidebar: always present while the
    // plugin is active, independent of the currently open project.
    effect(
      () =>
        slots.inject('sidebar.panellist', () =>
          slots.register(
            {
              name: 'sidebar.panellist',
              id: TAB_ID,
              order: PANEL_ORDER,
              label: () => t('panel'),
            },
            PanelIcon,
          ),
        ),
      'video-editor: sidebar panel icon',
    );
    effect(
      () =>
        slots.inject('main', () =>
          slots.register({ name: 'main', key: TAB_ID }, PanelPage),
        ),
      'video-editor: sidebar panel page',
    );

    effect(
      () =>
        slots.inject('conversation.input.dock', () =>
          slots.register(
            { name: 'conversation.input.dock', id: PROBE_ID, order: 0 },
            Probe,
          ),
        ),
      'video-editor: probe',
    );
  },
};

export default plugin;
