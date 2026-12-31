import type { IncomingMessage, ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, createWriteStream, rmSync, statSync } from 'node:fs';
import { ERROR_CODES, HostError, fail, ok, toEnvelope } from './errors.js';
import type { Envelope } from '../shared/contracts.js';
import type { AgentGate } from './gate.js';
import type { HostContextLike, VideoEditorService } from './service.js';
import type { VideoEditorEngine } from './editor.js';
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
  readonly editor: FetchHandler;
}

export interface UiRequest {
  readonly command: unknown;
  readonly args?: unknown;
  readonly sessionId?: unknown;
  readonly workspaceId?: unknown;
  readonly projectId?: unknown;
}

/** The single implementation behind POST /video-editor/ui (shared with tests). */
export async function runUiCommand(
  host: RoutesHost,
  service: VideoEditorService,
  gate: Pick<AgentGate, 'syncAll'>,
  request: UiRequest,
  editor?: VideoEditorEngine,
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
    const editorCommands: readonly UiCommandName[] = [
      'import', 'cut_add', 'cut_update', 'cut_remove', 'cut_clear', 'cut_suggest',
      'style_set', 'undo', 'redo', 'project_rename', 'project_delete', 'transcribe', 'render',
    ];
    if (editorCommands.includes(command)) {
      if (editor === undefined) throw new HostError(ERROR_CODES.INTERNAL, 'движок видеоредактора не инициализирован');
      const workspaceId = typeof request.workspaceId === 'string' ? request.workspaceId.trim() : '';
      if (workspaceId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'workspaceId: ожидается непустая строка');
      const workspaceInfo = service.requireWorkspace(host, workspaceId);
      const projectId = typeof request.projectId === 'string' && request.projectId.trim() !== '' ? request.projectId.trim() : null;
      let extra: Record<string, unknown> = {};
      let resultProjectId: string | null = projectId;
      if (command === 'import') {
        const imported = await editor.importVideo(workspaceId, workspaceInfo.path, args.path, args.title);
        resultProjectId = imported.id;
      } else if (command === 'cut_add') {
        editor.addCut(workspaceId, projectId, args.start, args.end, args.why);
      } else if (command === 'cut_update') {
        editor.updateCut(workspaceId, projectId, args.index, args.start, args.end, args.why);
      } else if (command === 'cut_remove') {
        editor.removeCut(workspaceId, projectId, args.index);
      } else if (command === 'cut_clear') {
        editor.clearCuts(workspaceId, projectId);
      } else if (command === 'cut_suggest') {
        editor.suggestCuts(workspaceId, projectId, args.silence);
      } else if (command === 'style_set') {
        editor.setSettings(workspaceId, projectId, args);
      } else if (command === 'undo') {
        editor.undo(workspaceId, projectId);
      } else if (command === 'redo') {
        editor.redo(workspaceId, projectId);
      } else if (command === 'project_rename') {
        editor.renameProject(workspaceId, projectId, args.title);
      } else if (command === 'project_delete') {
        const deleted = editor.deleteProject(workspaceId, projectId);
        resultProjectId = null;
        extra = { deleted: { id: deleted.deletedId, title: deleted.title } };
      } else if (command === 'transcribe') {
        await editor.transcribe(workspaceId, projectId, { force: args.force === true });
      } else {
        const patch: Record<string, unknown> = {};
        for (const key of ['format', 'draft', 'subtitles', 'cropX', 'cropY']) {
          if (args[key] !== undefined) patch[key] = args[key];
        }
        const rendered = await editor.render(workspaceId, projectId, patch, args.output);
        extra = {
          render: rendered.render,
          srtPath: rendered.srtPath,
          assPath: rendered.assPath,
        };
      }
      const state = editor.editorState(workspaceId, resultProjectId);
      return { status: 200, body: ok({ ...extra, editor: state }) };
    }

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

function createUiHandler(
  host: RoutesHost,
  service: VideoEditorService,
  gate: Pick<AgentGate, 'syncAll'>,
  editor?: VideoEditorEngine,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'POST') {
      return json(405, fail(ERROR_CODES.INVALID_ARGUMENT, 'метод не поддерживается: ожидается POST'), { allow: 'POST' });
    }
    try {
      const body = await readJsonBody(request);
      const result = await runUiCommand(host, service, gate, body as unknown as UiRequest, editor);
      return json(result.status, result.body);
    } catch (error) {
      return json(400, toEnvelope(error));
    }
  };
}

/** Fetch-level handler set shared by the Node adapter and the tests. */
export function createFetchHandlers(
  host: RoutesHost,
  service: VideoEditorService,
  gate: Pick<AgentGate, 'syncAll'>,
  editor?: VideoEditorEngine,
): FetchHandlers {
  const projects: FetchHandler = async (request) => {
    if (request.method !== 'GET') {
      return json(405, fail(ERROR_CODES.INVALID_ARGUMENT, 'метод не поддерживается: ожидается GET'), { allow: 'GET' });
    }
    return json(200, ok({ projects: service.listEnabled() }));
  };
  const editorHandler: FetchHandler = async (request) => {
    if (request.method !== 'GET') {
      return json(405, fail(ERROR_CODES.INVALID_ARGUMENT, 'метод не поддерживается: ожидается GET'), { allow: 'GET' });
    }
    try {
      if (editor === undefined) throw new HostError(ERROR_CODES.INTERNAL, 'движок видеоредактора не инициализирован');
      const url = new URL(request.url);
      const workspaceId = (url.searchParams.get('workspaceId') ?? '').trim();
      if (workspaceId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'workspaceId: ожидается непустая строка');
      service.requireWorkspace(host, workspaceId);
      const projectId = (url.searchParams.get('projectId') ?? '').trim();
      return json(200, ok({ editor: editor.editorState(workspaceId, projectId === '' ? null : projectId) }));
    } catch (error) {
      return json(200, toEnvelope(error));
    }
  };
  return { projects, ui: createUiHandler(host, service, gate, editor), editor: editorHandler };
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

export function createMediaHandler(host: RoutesHost, service: VideoEditorService, editor?: VideoEditorEngine): WebRouteDefinition['handler'] {
  return async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        sendNodeJson(res, 405, fail(ERROR_CODES.INVALID_ARGUMENT, 'метод не поддерживается: ожидаются GET или HEAD'), { allow: 'GET, HEAD' });
        return;
      }
      if (editor === undefined) throw new HostError(ERROR_CODES.INTERNAL, 'движок видеоредактора не инициализирован');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const workspaceId = (url.searchParams.get('workspaceId') ?? '').trim();
      const projectId = (url.searchParams.get('projectId') ?? '').trim();
      const kind = url.searchParams.get('kind') ?? 'source';
      if (workspaceId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'workspaceId: ожидается непустая строка');
      if (projectId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'projectId: ожидается непустая строка');
      service.requireWorkspace(host, workspaceId);
      const media = editor.mediaFile(workspaceId, projectId, kind);
      const stat = statSync(media.file);
      const size = stat.size;
      let start = 0;
      let end = size - 1;
      let status = 200;
      let contentRange: string | null = null;
      const rangeHeader = req.headers.range;
      if (typeof rangeHeader === 'string' && rangeHeader.trim() !== '') {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (match === null || (match[1] === '' && match[2] === '') || size === 0) {
          res.statusCode = 416;
          res.setHeader('content-range', `bytes */${size}`);
          res.end();
          return;
        }
        if (match[1] === '') {
          const suffix = Number(match[2]);
          start = Math.max(0, size - suffix);
        } else {
          start = Number(match[1]);
          if (match[2] !== '') end = Math.min(size - 1, Number(match[2]));
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
          res.statusCode = 416;
          res.setHeader('content-range', `bytes */${size}`);
          res.end();
          return;
        }
        status = 206;
        contentRange = `bytes ${start}-${end}/${size}`;
      }
      res.statusCode = status;
      res.setHeader('content-type', media.mediaType);
      res.setHeader('accept-ranges', 'bytes');
      res.setHeader('content-length', String(Math.max(0, end - start + 1)));
      res.setHeader('cache-control', 'no-store');
      res.setHeader('x-content-type-options', 'nosniff');
      if (contentRange !== null) res.setHeader('content-range', contentRange);
      if (method === 'HEAD' || size === 0) {
        res.end();
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const stream = createReadStream(media.file, { start, end });
        let done = false;
        const finish = (error?: unknown): void => {
          if (done) return;
          done = true;
          stream.destroy();
          if (error !== undefined) reject(error);
          else resolve();
        };
        stream.on('error', finish);
        res.on('error', finish);
        res.on('close', () => finish());
        res.on('finish', () => finish());
        stream.pipe(res);
      });
    } catch (error) {
      if (!res.headersSent) {
        const status = error instanceof HostError
          ? error.code === ERROR_CODES.NOT_FOUND ? 404 : error.code === ERROR_CODES.INVALID_ARGUMENT ? 400 : 500
          : 500;
        sendNodeJson(res, status, toEnvelope(error));
      } else {
        try { res.end(); } catch { /* response already gone */ }
      }
    }
  };
}

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024 * 1024;

/** Streams a browser file upload to disk, then imports it as a new video project. */
export function createUploadHandler(host: RoutesHost, service: VideoEditorService, editor?: VideoEditorEngine): WebRouteDefinition['handler'] {
  return async (req, res) => {
    let target: { file: string; name: string; title: string } | null = null;
    try {
      if ((req.method ?? 'GET').toUpperCase() !== 'POST') {
        sendNodeJson(res, 405, fail(ERROR_CODES.INVALID_ARGUMENT, 'метод не поддерживается: ожидается POST'), { allow: 'POST' });
        return;
      }
      if (editor === undefined) throw new HostError(ERROR_CODES.INTERNAL, 'движок видеоредактора не инициализирован');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const workspaceId = (url.searchParams.get('workspaceId') ?? '').trim();
      if (workspaceId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'workspaceId: ожидается непустая строка');
      const workspaceInfo = service.requireWorkspace(host, workspaceId);
      target = editor.uploadTarget(workspaceId, url.searchParams.get('name'));
      const requestedTitle = (url.searchParams.get('title') ?? '').trim();
      const out = createWriteStream(target.file, { flags: 'wx' });
      let total = 0;
      let tooLarge = false;
      try {
        for await (const rawChunk of req) {
          const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk as string);
          total += chunk.length;
          if (total > MAX_UPLOAD_BYTES) {
            tooLarge = true;
            break;
          }
          if (!out.write(chunk)) await once(out, 'drain');
        }
        if (tooLarge) {
          out.destroy();
        } else {
          await new Promise<void>((resolve, reject) => {
            out.once('error', reject);
            out.end(() => resolve());
          });
        }
      } catch (error) {
        out.destroy();
        try { rmSync(target.file, { force: true }); } catch { /* best-effort cleanup */ }
        throw error;
      }
      if (tooLarge) {
        try { rmSync(target.file, { force: true }); } catch { /* best-effort cleanup */ }
        sendNodeJson(res, 413, fail(ERROR_CODES.INVALID_ARGUMENT, `файл больше допустимого размера ${MAX_UPLOAD_BYTES} байт`));
        return;
      }
      if (total === 0) {
        try { rmSync(target.file, { force: true }); } catch { /* best-effort cleanup */ }
        throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'загруженный файл пуст');
      }
      const imported = await editor.importVideo(workspaceId, workspaceInfo.path, target.file, requestedTitle !== '' ? requestedTitle : target.title);
      const state = editor.editorState(workspaceId, imported.id);
      sendNodeJson(res, 200, ok({ editor: state, project: state.project, upload: { name: target.name, bytes: total } }));
    } catch (error) {
      if (target !== null) {
        try { rmSync(target.file, { force: true }); } catch { /* best-effort cleanup */ }
      }
      if (!res.headersSent) {
        const status = error instanceof HostError
          ? error.code === ERROR_CODES.NOT_FOUND ? 404 : error.code === ERROR_CODES.INVALID_ARGUMENT ? 400 : 500
          : 500;
        sendNodeJson(res, status, toEnvelope(error));
      } else {
        try { res.end(); } catch { /* response already gone */ }
      }
    }
  };
}

/**
 * Streams a fragmented-MP4 preview for MSE. ffmpeg writes to stdout and is
 * killed when the client disconnects; no full file is buffered in memory or on disk.
 */
export function createStreamHandler(host: RoutesHost, service: VideoEditorService, editor?: VideoEditorEngine): WebRouteDefinition['handler'] {
  return async (req, res) => {
    try {
      if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
        sendNodeJson(res, 405, fail(ERROR_CODES.INVALID_ARGUMENT, 'метод не поддерживается: ожидается GET'), { allow: 'GET' });
        return;
      }
      if (editor === undefined) throw new HostError(ERROR_CODES.INTERNAL, 'движок видеоредактора не инициализирован');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const workspaceId = (url.searchParams.get('workspaceId') ?? '').trim();
      const projectId = (url.searchParams.get('projectId') ?? '').trim();
      const kind = url.searchParams.get('kind') ?? 'source';
      if (workspaceId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'workspaceId: ожидается непустая строка');
      if (projectId === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'projectId: ожидается непустая строка');
      service.requireWorkspace(host, workspaceId);
      const startRaw = url.searchParams.has('start') ? Number(url.searchParams.get('start')) : 0;
      const plan = await editor.previewPlan(workspaceId, projectId, kind, startRaw);
      res.statusCode = 200;
      res.setHeader('content-type', 'video/mp4');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('accept-ranges', 'none');
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('x-mse-mime', plan.mime);
      res.setHeader('x-preview-transcode', plan.transcode ? '1' : '0');
      res.setHeader('x-preview-start', String(plan.start));
      const child = spawn(plan.ffmpeg, plan.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 8192) stderr += chunk.toString('utf8');
      });
      child.on('error', () => {
        if (!res.headersSent) sendNodeJson(res, 500, fail(ERROR_CODES.INTERNAL, 'не удалось запустить ffmpeg для потокового предпросмотра'));
        else res.destroy();
      });
      res.on('close', () => {
        if (!child.killed) {
          try { child.kill('SIGKILL'); } catch { /* already gone */ }
        }
      });
      child.on('close', (code) => {
        if (code !== 0 && code !== null && !res.writableEnded) res.destroy();
      });
      if (child.stdout !== null) child.stdout.pipe(res);
    } catch (error) {
      if (!res.headersSent) {
        const status = error instanceof HostError
          ? error.code === ERROR_CODES.NOT_FOUND ? 404 : error.code === ERROR_CODES.INVALID_ARGUMENT ? 400 : 500
          : 500;
        sendNodeJson(res, status, toEnvelope(error));
      } else {
        try { res.destroy(); } catch { /* response already gone */ }
      }
    }
  };
}

/** Registers the HTTP routes on the optional `webServer` service. */
export function registerRoutes(
  ctx: unknown,
  service: VideoEditorService,
  gate: Pick<AgentGate, 'syncAll'>,
  editor?: VideoEditorEngine,
): void {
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

  const handlers = createFetchHandlers(host, service, gate, editor);
  const routes: WebRouteDefinition[] = [
    { kind: 'exact', path: ROUTES.projects, auth: 'required', handler: toNodeHandler(handlers.projects) },
    { kind: 'exact', path: ROUTES.ui, auth: 'required', handler: toNodeHandler(handlers.ui) },
  ];
  if (editor !== undefined) {
    routes.push({ kind: 'exact', path: ROUTES.editor, auth: 'required', handler: toNodeHandler(handlers.editor) });
    routes.push({ kind: 'exact', path: ROUTES.media, auth: 'required', handler: createMediaHandler(host, service, editor) });
    routes.push({ kind: 'exact', path: ROUTES.stream, auth: 'required', handler: createStreamHandler(host, service, editor) });
    routes.push({ kind: 'exact', path: ROUTES.upload, auth: 'required', handler: createUploadHandler(host, service, editor) });
  }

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
