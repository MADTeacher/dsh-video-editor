import type { IncomingMessage, ServerResponse } from 'node:http';
import { ERROR_CODES, HostError, fail, ok, toEnvelope } from './errors.js';
import type { Envelope } from '../shared/contracts.js';
import type { AgentGate } from './gate.js';
import type { HostContextLike, VideoEditorService } from './service.js';
import { buildSelectionMessage, normalizeSelectionData } from './selection.js';
import { ROUTES, UI_COMMANDS, type UiCommandName } from '../shared/contracts.js';

export interface WebRouteDefinition {
  readonly kind: 'exact' | 'prefix';
  readonly path: string;
  readonly auth: 'required';
  /**
   * DSH routes registered with `handler` own the Node response and accept any
   * method. (`resource` routes answer only GET/HEAD and return 405 for POST.)
   */
  readonly handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
}

export interface WebServerLike {
  register(route: WebRouteDefinition): () => void;
}

export interface RoutesHost extends HostContextLike {
  effect?(callback: () => unknown, label?: string): unknown;
  inject?(deps: readonly string[], callback: (fork: Record<string, unknown>) => unknown): unknown;
}

export const MAX_BODY_BYTES = 64 * 1024;

function json(status: number, body: unknown, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `тело запроса больше ${MAX_BODY_BYTES} байт`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'невалидный JSON в теле запроса');
  }
  if (!isRecord(parsed)) throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'тело запроса: ожидается JSON-объект');
  return parsed;
}

export type FetchHandler = (request: Request) => Promise<Response>;

export interface FetchHandlers {
  readonly projects: FetchHandler;
  readonly ui: FetchHandler;
}

export interface UiRequest {
  readonly command: unknown;
  readonly args?: unknown;
  readonly sessionId?: unknown;
  readonly workspaceId?: unknown;
}

/** The single implementation behind POST /video-editor/ui (shared with tests). */
export async function runUiCommand(
  host: RoutesHost,
  service: VideoEditorService,
  gate: Pick<AgentGate, 'syncAll'>,
  request: UiRequest,
): Promise<{ status: number; body: Envelope }> {
  try {
    const command = typeof request.command === 'string' ? (request.command as UiCommandName) : null;
    if (command === null || !(UI_COMMANDS as readonly string[]).includes(command)) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `неизвестная команда; доступны: ${UI_COMMANDS.join(', ')}`);
    }
    const args = isRecord(request.args) ? request.args : {};

    // The global Video panel knows the selected Harness project (workspace) by
    // id and does not depend on any particular active session.
    if (command === 'workspace_enable' || command === 'workspace_disable') {
      const workspaceId = typeof request.workspaceId === 'string' ? request.workspaceId.trim() : '';
      if (workspaceId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'workspaceId: ожидается непустая строка');
      const project = command === 'workspace_enable'
        ? service.enableWorkspace(host, workspaceId)
        : service.disableWorkspace(host, workspaceId);
      gate.syncAll();
      return {
        status: 200,
        body: ok({ project, enabled: command === 'workspace_enable' }),
      };
    }

    const sessionId = typeof request.sessionId === 'string' ? request.sessionId.trim() : '';
    if (sessionId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'sessionId: ожидается непустая строка');

    if (command === 'state') {
      const state = service.projectState(host, sessionId);
      return {
        status: 200,
        body: ok({
          project: state.project,
          enabled: state.enabled,
          selection: service.lastSelection(sessionId),
        }),
      };
    }

    if (command === 'project_enable' || command === 'project_disable') {
      const project = command === 'project_enable'
        ? service.enableSession(host, sessionId)
        : service.disableSession(host, sessionId);
      gate.syncAll();
      return {
        status: 200,
        body: ok({ project, enabled: command === 'project_enable' }),
      };
    }

    // command === 'selection_set'
    const state = service.projectState(host, sessionId);
    if (!state.enabled) {
      throw new HostError(ERROR_CODES.FORBIDDEN, 'видеоредактор не включён для этого проекта');
    }
    const data = normalizeSelectionData(args.selection);
    const agent = service.agentOf(host, sessionId);
    if (agent === undefined) {
      throw new HostError(ERROR_CODES.NOT_FOUND, 'агент сессии не активен: откройте чат этого проекта и повторите');
    }
    const { record, message } = buildSelectionMessage(sessionId, data);
    try {
      await agent.inject(message);
    } catch (error) {
      throw new HostError(ERROR_CODES.INTERNAL, `не удалось передать выделение агенту: ${error instanceof Error ? error.message : String(error)}`);
    }
    service.recordSelection(record);
    return {
      status: 200,
      body: ok({ selection: record, injected: true, wakes: false }),
    };
  } catch (error) {
    const envelope = toEnvelope(error);
    const status = error instanceof HostError && error.code === ERROR_CODES.INVALID_ARGUMENT ? 400 : 200;
    return { status, body: envelope };
  }
}

function createUiHandler(host: RoutesHost, service: VideoEditorService, gate: Pick<AgentGate, 'syncAll'>): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      return json(405, fail(ERROR_CODES.INVALID_ARGUMENT, 'метод не поддерживается: ожидается POST'), { allow: 'POST' });
    }
    try {
      const body = await readJsonBody(request);
      const result = await runUiCommand(host, service, gate, body as unknown as UiRequest);
      return json(result.status, result.body);
    } catch (error) {
      return json(400, toEnvelope(error));
    }
  };
}

/** Fetch-level handler set shared by the Node adapter and the tests. */
export function createFetchHandlers(host: RoutesHost, service: VideoEditorService, gate: Pick<AgentGate, 'syncAll'>): FetchHandlers {
  const projects: FetchHandler = async (request) => {
    if (request.method !== 'GET') {
      return json(405, fail(ERROR_CODES.INVALID_ARGUMENT, 'метод не поддерживается: ожидается GET'), { allow: 'GET' });
    }
    return json(200, ok({ projects: service.listEnabled() }));
  };
  return { projects, ui: createUiHandler(host, service, gate) };
}

type BodyRead = { readonly ok: true; readonly body: Buffer } | { readonly ok: false; readonly tooLarge: boolean; readonly message: string };

/** Reads a Node request body with a hard byte limit (a 413 is answered by the adapter). */
function readNodeBody(req: IncomingMessage, maxBytes: number): Promise<BodyRead> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const finish = (result: BodyRead): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) {
        finish({ ok: false, tooLarge: true, message: `тело запроса больше ${maxBytes} байт` });
        try { (req as unknown as { resume?: () => void }).resume?.(); } catch { /* best-effort drain */ }
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => finish({ ok: true, body: Buffer.concat(chunks) }));
    req.on('error', () => finish({ ok: false, tooLarge: false, message: 'не удалось прочитать тело запроса' }));
  });
}

function sendNodeJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  if (extraHeaders !== undefined) {
    for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  }
  res.end(JSON.stringify(body));
}

/**
 * Adapts a Fetch-style handler to DSH's Node `handler` route. DSH `resource`
 * routes only answer GET/HEAD, so the POST UI bridge must use `handler`.
 */
function toNodeHandler(fetchHandler: FetchHandler): WebRouteDefinition['handler'] {
  return async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase();
      let body: Buffer | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        const read = await readNodeBody(req, MAX_BODY_BYTES);
        if (!read.ok) {
          sendNodeJson(res, read.tooLarge ? 413 : 400, fail(ERROR_CODES.INVALID_ARGUMENT, read.message));
          return;
        }
        body = read.body;
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers.set(name, value);
        else if (Array.isArray(value)) for (const item of value) headers.append(name, item);
      }
      const init: RequestInit = { method, headers };
      if (body !== undefined && body.length > 0) init.body = new Uint8Array(body);
      const response = await fetchHandler(new Request(`http://127.0.0.1${req.url ?? '/'}`, init));
      res.statusCode = response.status;
      response.headers.forEach((value, name) => res.setHeader(name, value));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      if (!res.headersSent) sendNodeJson(res, 500, toEnvelope(error));
      else { try { res.end(); } catch { /* response already gone */ } }
    }
  };
}

/** Registers the HTTP routes on the optional `webServer` service. */
export function registerRoutes(ctx: unknown, service: VideoEditorService, gate: Pick<AgentGate, 'syncAll'>): void {
  const host = ctx as RoutesHost;
  const getService = (context: Record<string, unknown>, name: string): unknown => {
    const get = context.get;
    if (typeof get === 'function') {
      try {
        const value = (get as (key: string) => unknown).call(context, name);
        if (value !== undefined) return value;
      } catch {
        // fall through
      }
    }
    return context[name];
  };

  const handlers = createFetchHandlers(host, service, gate);
  const routes: WebRouteDefinition[] = [
    { kind: 'exact', path: ROUTES.projects, auth: 'required', handler: toNodeHandler(handlers.projects) },
    { kind: 'exact', path: ROUTES.ui, auth: 'required', handler: toNodeHandler(handlers.ui) },
  ];

  const registerOn = (context: Record<string, unknown>, webServer: WebServerLike): void => {
    const effect = typeof context.effect === 'function'
      ? (context.effect as (cb: () => unknown, label?: string) => unknown).bind(context)
      : (cb: () => unknown): unknown => cb();
    for (const route of routes) {
      effect(() => webServer.register(route), `video-editor: route ${route.path}`);
    }
  };

  const immediate = getService(host as unknown as Record<string, unknown>, 'webServer');
  if (isRecord(immediate) && typeof (immediate as unknown as WebServerLike).register === 'function') {
    registerOn(host as unknown as Record<string, unknown>, immediate as unknown as WebServerLike);
    return;
  }
  if (typeof host.inject === 'function') {
    host.inject(['webServer'], (fork) => {
      const webServer = getService(fork, 'webServer');
      if (isRecord(webServer) && typeof (webServer as unknown as WebServerLike).register === 'function') {
        registerOn(fork, webServer as unknown as WebServerLike);
      }
    });
  }
}
