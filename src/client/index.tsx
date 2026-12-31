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

const NS = 'video-editor';
const PACKAGE_ID = '@madteacher/dsh-video-editor';
const TAB_ID = 'video-editor';
const TAB_ORDER = 30;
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
    commandHint: 'Включить снова: отправьте в чат команду /video_editor enable. Статус: /video_editor status.',
    selectionSent: 'Выделение передано агенту. Он увидит его в следующем сообщении; если чат ждёт — напишите агенту задачу.',
    selectionFailed: 'Не удалось передать выделение',
    disableFailed: 'Не удалось выключить редактор',
    disabledNotice: 'Редактор выключен для проекта: вкладка сейчас закроется.',
    unknownError: 'неизвестная ошибка',
    noProject: 'Сессия не привязана к проекту DSH — редактор включается только для проектов (workspace).',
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
    commandHint: 'Enable again: send /video_editor enable in chat. Status: /video_editor status.',
    selectionSent: 'Selection sent to the agent. It will see it on its next message; if the chat is idle, send the agent a task.',
    selectionFailed: 'Could not send the selection',
    disableFailed: 'Could not disable the editor',
    disabledNotice: 'The editor is disabled for this project; the tab is closing.',
    unknownError: 'unknown error',
    noProject: 'This session is not attached to a DSH project — the editor can be enabled for projects (workspaces) only.',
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

interface Bridge {
  setView(component: React.ComponentType<Record<string, unknown>>): void;
  start(): void;
  dispose(): void;
  report(token: symbol, info: ActiveInfo): void;
  unreport(token: symbol): void;
  sendSelection(sessionId: string, selection: Record<string, unknown>): Promise<UiEnvelope>;
  disableProject(sessionId: string): Promise<UiEnvelope>;
  refreshProjects(): Promise<void>;
}

interface SlotsLike {
  inject(key: string, callback: () => unknown): () => void;
  register(options: Record<string, unknown>, component: React.ComponentType<Record<string, unknown>>): () => void;
}

function createBridge(slots: SlotsLike, t: (key: string) => string): Bridge {
  const probes = new Map<symbol, ActiveInfo>();
  let enabledIds = new Set<string>();
  let viewComponent: React.ComponentType<Record<string, unknown>> | null = null;
  let disposeView: (() => void) | null = null;
  let disposed = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let clearTimer: ReturnType<typeof setTimeout> | null = null;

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
    try {
      const response = await fetch(PROJECTS_URL, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      });
      if (!response.ok) return;
      const body = (await response.json()) as { ok?: boolean; projects?: Array<{ workspaceId?: unknown }> };
      if (body && body.ok === true && Array.isArray(body.projects)) {
        enabledIds = new Set(
          body.projects
            .map((item) => (typeof item?.workspaceId === 'string' ? item.workspaceId : ''))
            .filter((id) => id !== ''),
        );
        sync();
      }
    } catch {
      // Host may be restarting; the next poll retries.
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
.dsh-ve-card h3 { margin: 0 0 8px; font-size: 14px; font-weight: 650; }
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
.dsh-ve-btn-primary { color: var(--dsw-alias-bg-base); background: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-label-primary); }
.dsh-ve-btn-primary:hover:not(:disabled) { border-color: var(--dsw-alias-label-primary); opacity: 0.9; }
.dsh-ve-hint { margin: 0 0 4px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); }
.dsh-ve-notice { margin: 10px 0 0; padding: 8px 10px; border-radius: 8px; font-size: 13px; line-height: 1.5; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.dsh-ve-notice-ok { color: var(--dsw-alias-state-success-primary); }
.dsh-ve-notice-error { color: var(--dsw-alias-state-error-primary); }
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
    bridge.setView(View);

    effect(() => {
      bridge.start();
      return () => bridge.dispose();
    }, 'video-editor: bridge');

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
