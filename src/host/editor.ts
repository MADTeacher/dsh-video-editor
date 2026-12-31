import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_CODES, HostError } from './errors.js';
import {
  ffmpegError,
  probeMedia,
  resolveFfmpeg,
  runProcess,
  type FfmpegOptions,
  type MediaInfo,
} from './ffmpeg.js';
import {
  buildCuesFromSegments,
  buildCuesFromWords,
  defaultStyleFor,
  keepSegments,
  parseSrt,
  remapSegments,
  remapWords,
  SUBTITLE_FONTS,
  writeAss,
  writeSrt,
  type Cue,
  type KeepSegment,
  type SubtitleStyle,
  type TranscriptSegment,
  type TranscriptWord,
} from './subtitles.js';

export type RenderFormat = 'source' | 'landscape' | 'vertical' | 'square';
export type SubtitlesMode = 'off' | 'burn' | 'srt';

export interface EditCut {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly why: string;
}

export interface RenderSettings {
  readonly format: RenderFormat;
  readonly draft: boolean;
  readonly subtitles: SubtitlesMode;
}

export interface TranscriptData {
  readonly lang: string;
  readonly source: string;
  readonly createdAt: string;
  readonly words?: readonly TranscriptWord[];
  readonly segments?: readonly TranscriptSegment[];
  readonly text: string;
}

export interface RenderRecord {
  readonly id: string;
  readonly absolutePath: string;
  readonly relativePath: string;
  readonly createdAt: string;
  readonly format: RenderFormat;
  readonly draft: boolean;
  readonly subtitles: SubtitlesMode;
  readonly width: number;
  readonly height: number;
  readonly duration: number;
  readonly size: number;
  readonly cuts: number;
}

export interface EditProject {
  readonly version: 1;
  readonly id: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly sourcePath: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly media: MediaInfo;
  readonly transcript: TranscriptData | null;
  readonly cuts: readonly EditCut[];
  readonly style: SubtitleStyle | null;
  readonly settings: RenderSettings;
  readonly renders: readonly RenderRecord[];
  readonly lastRender: RenderRecord | null;
}

export interface EditorOptions {
  readonly dataDir: string;
  readonly ffmpeg?: FfmpegOptions;
  readonly madvoicePath?: string;
  readonly pythonPath?: string;
  readonly asrProvider?: 'auto' | 'dml' | 'cpu';
  readonly transcribeScriptPath?: string;
  readonly renderTimeoutMs?: number;
  readonly transcribeTimeoutMs?: number;
}

export interface ProjectSummary {
  readonly id: string;
  readonly title: string;
  readonly sourcePath: string;
  readonly duration: number;
  readonly updatedAt: string;
  readonly hasTranscript: boolean;
  readonly cuts: number;
  readonly lastRender: RenderRecord | null;
}

export interface PublicProject extends Omit<EditProject, 'transcript'> {
  readonly transcript: {
    readonly lang: string;
    readonly source: string;
    readonly createdAt: string;
    readonly wordsCount: number;
    readonly text: string;
    readonly cues: readonly Cue[];
  } | null;
  readonly keepSegments: readonly KeepSegment[];
  readonly outputDuration: number;
}

export interface EditorState {
  readonly workspaceId: string;
  readonly activeProjectId: string | null;
  readonly projects: readonly ProjectSummary[];
  readonly project: PublicProject | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function safeSegment(value: string, label: string): string {
  var trimmed = value.trim();
  if (trimmed === '') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `${label}: ожидается непустая строка`);
  return trimmed;
}

function workspaceKey(workspaceId: string): string {
  const clean = workspaceId.trim();
  if (/^[A-Za-z0-9_-]{1,80}$/.test(clean)) return clean;
  return createHash('sha1').update(clean).digest('hex');
}

function projectTitleFromPath(sourcePath: string): string {
  const name = basename(sourcePath, extname(sourcePath));
  return name !== '' ? name : 'Видео';
}

function ensureDir(directory: string): void {
  mkdirSync(directory, { recursive: true });
}

function atomicWriteJson(path: string, value: unknown): void {
  ensureDir(dirname(path));
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(tmp, path);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function even(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

function formatTarget(format: RenderFormat, source: { width: number; height: number }, draft: boolean): { width: number; height: number } {
  let width: number;
  let height: number;
  if (format === 'source') {
    width = source.width;
    height = source.height;
  } else if (format === 'vertical') {
    width = 1080;
    height = 1920;
  } else if (format === 'square') {
    width = 1080;
    height = 1080;
  } else {
    width = 1280;
    height = 720;
  }
  if (draft) {
    width *= 0.5;
    height *= 0.5;
  }
  return { width: even(width), height: even(height) };
}

function sourceCues(project: EditProject): Cue[] {
  const transcript = project.transcript;
  if (transcript === null) return [];
  if (transcript.words !== undefined && transcript.words.length > 0) return buildCuesFromWords(transcript.words);
  if (transcript.segments !== undefined && transcript.segments.length > 0) return buildCuesFromSegments(transcript.segments);
  return [];
}

function outputCues(project: EditProject, keep: readonly KeepSegment[]): Cue[] {
  const transcript = project.transcript;
  if (transcript === null) return [];
  if (transcript.words !== undefined && transcript.words.length > 0) {
    return buildCuesFromWords(remapWords(transcript.words, keep));
  }
  if (transcript.segments !== undefined && transcript.segments.length > 0) {
    return buildCuesFromSegments(remapSegments(transcript.segments, keep));
  }
  return [];
}

function totalKept(keep: readonly KeepSegment[]): number {
  return round3(keep.reduce((sum, segment) => sum + (segment.end - segment.start), 0));
}

function publicProject(project: EditProject): PublicProject {
  const keep = keepSegments(project.media.duration, project.cuts);
  const transcript = project.transcript;
  return {
    ...project,
    transcript: transcript === null
      ? null
      : {
          lang: transcript.lang,
          source: transcript.source,
          createdAt: transcript.createdAt,
          wordsCount: transcript.words?.length ?? 0,
          text: transcript.text,
          cues: sourceCues(project),
        },
    keepSegments: keep,
    outputDuration: totalKept(keep),
  };
}

function summary(project: EditProject): ProjectSummary {
  return {
    id: project.id,
    title: project.title,
    sourcePath: project.sourcePath,
    duration: project.media.duration,
    updatedAt: project.updatedAt,
    hasTranscript: project.transcript !== null,
    cuts: project.cuts.length,
    lastRender: project.lastRender,
  };
}

function validateStylePatch(style: SubtitleStyle, patch: Record<string, unknown>): SubtitleStyle {
  const next: { -readonly [K in keyof SubtitleStyle]: SubtitleStyle[K] } = { ...style };
  if (patch.fontName !== undefined) {
    if (typeof patch.fontName !== 'string' || !(SUBTITLE_FONTS as readonly string[]).includes(patch.fontName)) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `неизвестный шрифт; доступны: ${SUBTITLE_FONTS.join(', ')}`);
    }
    next.fontName = patch.fontName;
  }
  const integer = (key: 'fontSize' | 'marginV' | 'outline', min: number, max: number): void => {
    const raw = patch[key];
    if (raw === undefined) return;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `${key}: целое число от ${min} до ${max}`);
    }
    next[key] = raw;
  };
  integer('fontSize', 24, 200);
  integer('marginV', 0, 1600);
  integer('outline', 0, 12);
  const color = (key: 'textColor' | 'outlineColor'): void => {
    const raw = patch[key];
    if (raw === undefined) return;
    if (typeof raw !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(raw)) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `${key}: цвет в формате #RRGGBB`);
    }
    next[key] = raw.toUpperCase();
  };
  color('textColor');
  color('outlineColor');
  if (patch.bold !== undefined) {
    if (typeof patch.bold !== 'boolean') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'bold: ожидается boolean');
    next.bold = patch.bold;
  }
  return next;
}

function resolveMadvoice(options: EditorOptions): { dir: string; python: string; models: string } {
  const configured = options.madvoicePath ?? process.env.DSH_VIDEO_EDITOR_MADVOICE_DIR;
  const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const candidates = [
    configured,
    join(pluginRoot, '..', 'madvoice'),
    join(homedir(), 'Documents', 'GitHub', 'madvoice'),
  ].filter((value): value is string => typeof value === 'string' && value.trim() !== '');
  const dir = candidates.map((value) => resolve(value)).find((value) => existsSync(join(value, 'models')));
  if (dir === undefined) {
    throw new HostError(
      ERROR_CODES.INTERNAL,
      'каталог madvoice с моделями GigaAM не найден; укажите madvoicePath в cordis.patch.yml или DSH_VIDEO_EDITOR_MADVOICE_DIR',
    );
  }
  const configuredPython = options.pythonPath ?? process.env.DSH_VIDEO_EDITOR_PYTHON;
  const pythonCandidates = [
    configuredPython,
    join(dir, '.venv', 'Scripts', 'python.exe'),
    join(dir, '.venv', 'bin', 'python'),
  ].filter((value): value is string => typeof value === 'string' && value.trim() !== '');
  const python = pythonCandidates.find((value) => existsSync(value));
  if (python === undefined) {
    throw new HostError(ERROR_CODES.INTERNAL, 'Python-окружение madvoice (.venv с numpy и onnxruntime) не найдено; укажите pythonPath в конфиге');
  }
  return { dir, python, models: join(dir, 'models') };
}

function renderTarget(format: RenderFormat, source: { width: number; height: number }, draft: boolean): { width: number; height: number } {
  return formatTarget(format, source, draft);
}

/** Draft halves the frame, so subtitle metrics must shrink with it to keep proportions. */
function scaleStyleForDraft(style: SubtitleStyle): SubtitleStyle {
  return {
    ...style,
    fontSize: Math.max(12, Math.round(style.fontSize / 2)),
    marginV: Math.round(style.marginV / 2),
    outline: style.outline === 0 ? 0 : Math.max(1, Math.round(style.outline / 2)),
  };
}

/** Video editing engine: project store, ASR sidecar, cuts, subtitles, ffmpeg render and frames. */
export class VideoEditorEngine {
  constructor(private readonly options: EditorOptions) {}

  private workspaceDir(workspaceId: string): string {
    return join(this.options.dataDir, 'editor', workspaceKey(workspaceId));
  }

  private projectDir(workspaceId: string, projectId: string): string {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(projectId)) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'некорректный projectId');
    }
    return join(this.workspaceDir(workspaceId), 'projects', projectId);
  }

  private projectFile(workspaceId: string, projectId: string): string {
    return join(this.projectDir(workspaceId, projectId), 'project.json');
  }

  private save(workspaceId: string, project: EditProject): void {
    atomicWriteJson(this.projectFile(workspaceId, project.id), project);
  }

  private read(workspaceId: string, projectId: string): EditProject | null {
    try {
      const path = this.projectFile(workspaceId, projectId);
      if (!existsSync(path)) return null;
      const parsed = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as unknown;
      if (!isRecord(parsed) || typeof parsed.id !== 'string' || !isRecord(parsed.media)) return null;
      return parsed as unknown as EditProject;
    } catch {
      return null;
    }
  }

  listProjects(workspaceId: string): EditProject[] {
    const root = join(this.workspaceDir(workspaceId), 'projects');
    if (!existsSync(root)) return [];
    const projects: EditProject[] = [];
    try {
      for (const entry of readdirSync(root)) {
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(entry)) continue;
        const project = this.read(workspaceId, entry);
        if (project !== null) projects.push(project);
      }
    } catch {
      return [];
    }
    return projects.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getProject(workspaceId: string, projectId?: string | null): EditProject | null {
    if (typeof projectId === 'string' && projectId.trim() !== '') {
      return this.read(workspaceId, projectId.trim());
    }
    return this.listProjects(workspaceId)[0] ?? null;
  }

  private requireProject(workspaceId: string, projectId?: string | null): EditProject {
    const project = this.getProject(workspaceId, projectId);
    if (project === null) {
      throw new HostError(
        ERROR_CODES.NOT_FOUND,
        typeof projectId === 'string' && projectId.trim() !== ''
          ? `проект видео не найден: ${projectId}`
          : 'в этом проекте DSH ещё нет видео; импортируйте его через video_import',
      );
    }
    return project;
  }

  editorState(workspaceId: string, projectId?: string | null): EditorState {
    const projects = this.listProjects(workspaceId);
    const active = this.getProject(workspaceId, projectId);
    if (active === null && typeof projectId === 'string' && projectId.trim() !== '') {
      throw new HostError(ERROR_CODES.NOT_FOUND, `проект видео не найден: ${projectId}`);
    }
    return {
      workspaceId,
      activeProjectId: active?.id ?? null,
      projects: projects.map(summary),
      project: active === null ? null : publicProject(active),
    };
  }

  private resolveSourcePath(workspaceRoot: string, rawPath: unknown): string {
    if (typeof rawPath !== 'string' || rawPath.trim() === '') {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'path: ожидается путь к видеофайлу');
    }
    const candidate = isAbsolute(rawPath) ? resolve(rawPath) : resolve(workspaceRoot, rawPath);
    if (!existsSync(candidate) || !statSync(candidate).isFile()) {
      throw new HostError(ERROR_CODES.NOT_FOUND, `видеофайл не найден: ${candidate}`);
    }
    return candidate;
  }

  async importVideo(
    workspaceId: string,
    workspaceRoot: string,
    rawPath: unknown,
    title?: unknown,
  ): Promise<EditProject> {
    const sourcePath = this.resolveSourcePath(workspaceRoot, rawPath);
    const { ffprobe } = resolveFfmpeg(this.options.ffmpeg);
    const media = await probeMedia(ffprobe, sourcePath);
    const id = `p-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`;
    const createdAt = nowIso();
    ensureDir(this.projectDir(workspaceId, id));
    const project: EditProject = {
      version: 1,
      id,
      workspaceId,
      title: typeof title === 'string' && title.trim() !== '' ? title.trim() : projectTitleFromPath(sourcePath),
      sourcePath,
      createdAt,
      updatedAt: createdAt,
      media,
      transcript: null,
      cuts: [],
      style: null,
      settings: { format: 'source', draft: true, subtitles: 'off' },
      renders: [],
      lastRender: null,
    };
    this.save(workspaceId, project);
    return project;
  }

  async transcribe(workspaceId: string, projectId?: string | null, options: { language?: string; force?: boolean } = {}): Promise<EditProject> {
    const project = this.requireProject(workspaceId, projectId);
    if (project.transcript !== null && options.force !== true) return project;
    if (!project.media.hasAudio) throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'в видео нет звуковой дорожки для транскрибации');
    const { ffmpeg } = resolveFfmpeg(this.options.ffmpeg);
    const madvoice = resolveMadvoice(this.options);
    const scriptPath = this.options.transcribeScriptPath ??
      process.env.DSH_VIDEO_EDITOR_TRANSCRIBE_SCRIPT ??
      join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'python', 'gigaam_transcribe.py');
    if (!existsSync(scriptPath)) {
      throw new HostError(ERROR_CODES.INTERNAL, `скрипт транскрибации не найден: ${scriptPath}`);
    }
    const dir = this.projectDir(workspaceId, project.id);
    ensureDir(dir);
    const audio = await runProcess(
      ffmpeg,
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', project.sourcePath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', 'audio.wav'],
      { cwd: dir, timeoutMs: 5 * 60 * 1000 },
    );
    if (audio.code !== 0) throw ffmpegError(audio);
    const provider = this.options.asrProvider ?? (process.env.DSH_VIDEO_EDITOR_ASR_PROVIDER as 'auto' | 'dml' | 'cpu' | undefined) ?? 'cpu';
    const result = await runProcess(
      madvoice.python,
      [scriptPath, '--wav', join(dir, 'audio.wav'), '--models', madvoice.models, '--provider', provider],
      { cwd: dir, timeoutMs: this.options.transcribeTimeoutMs ?? 45 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 },
    );
    type SidecarResponse = { ok?: boolean; error?: unknown; lang?: unknown; asr?: unknown; words?: unknown };
    let parsed: SidecarResponse | null = null;
    try {
      const line = result.stdout.trim().split(/\r?\n/).filter((item) => item.trim() !== '').pop() ?? '';
      parsed = JSON.parse(line) as SidecarResponse;
    } catch {
      parsed = null;
    }
    if (result.code !== 0 || parsed === null || parsed.ok !== true || !Array.isArray(parsed.words)) {
      const detail = parsed !== null && typeof parsed.error === 'string'
        ? parsed.error
        : (result.stderr.trim() || result.stdout.trim()).split(/\r?\n/).slice(-3).join(' | ') || `код выхода ${result.code}`;
      throw new HostError(ERROR_CODES.INTERNAL, `транскрибация GigaAM не удалась: ${detail}`);
    }
    const words: TranscriptWord[] = [];
    for (const item of parsed.words as Array<Record<string, unknown>>) {
      if (typeof item.w !== 'string' || typeof item.s !== 'number' || typeof item.e !== 'number') continue;
      words.push({ w: item.w, s: item.s, e: item.e, ...(typeof item.p === 'string' ? { p: item.p } : {}) });
    }
    if (words.length === 0) throw new HostError(ERROR_CODES.INTERNAL, 'GigaAM не распознал речь в этом видео');
    const transcript: TranscriptData = {
      lang: typeof parsed.lang === 'string' ? parsed.lang : (typeof options.language === 'string' ? options.language : 'ru'),
      source: typeof parsed.asr === 'string' ? parsed.asr : 'gigaam-v4',
      createdAt: nowIso(),
      words,
      text: words.map((word) => word.p ?? word.w).join(' '),
    };
    const updated: EditProject = {
      ...project,
      updatedAt: nowIso(),
      transcript,
      settings: project.settings.subtitles === 'off' ? { ...project.settings, subtitles: 'burn' } : project.settings,
    };
    const cues = buildCuesFromWords(words);
    writeSrt(join(dir, 'transcript.srt'), cues);
    this.save(workspaceId, updated);
    return updated;
  }

  importTranscript(workspaceId: string, workspaceRoot: string, projectId: string | null | undefined, rawPath: unknown): EditProject {
    const project = this.requireProject(workspaceId, projectId);
    const path = this.resolveSourcePath(workspaceRoot, rawPath);
    let text: string;
    try {
      text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    } catch (error) {
      throw new HostError(ERROR_CODES.INTERNAL, `не удалось прочитать транскрипт: ${error instanceof Error ? error.message : String(error)}`);
    }
    let transcript: TranscriptData;
    let segments: TranscriptSegment[] | undefined;
    let words: TranscriptWord[] | undefined;
    const extension = extname(path).toLowerCase();
    if (extension === '.json') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'невалидный JSON транскрипта');
      }
      const record = Array.isArray(parsed) ? { segments: parsed } : isRecord(parsed) ? parsed : {};
      if (Array.isArray(record.words)) {
        words = [];
        for (const item of record.words as unknown[]) {
          if (!isRecord(item) || typeof item.w !== 'string' || typeof item.s !== 'number' || typeof item.e !== 'number') continue;
          words.push({ w: item.w, s: item.s, e: item.e, ...(typeof item.p === 'string' ? { p: item.p } : {}) });
        }
      }
      const rawSegments = Array.isArray(record.segments) ? record.segments : Array.isArray(parsed) ? parsed : null;
      if (words === undefined && rawSegments !== null) {
        segments = [];
        for (const item of rawSegments as unknown[]) {
          if (!isRecord(item)) continue;
          const start = typeof item.start === 'number' ? item.start : item.s;
          const end = typeof item.end === 'number' ? item.end : item.e;
          const body = typeof item.text === 'string' ? item.text : item.w;
          if (typeof start === 'number' && typeof end === 'number' && typeof body === 'string' && end > start) {
            segments.push({ start, end, text: body });
          }
        }
      }
      if (words === undefined && segments === undefined) {
        throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'JSON транскрипта: ожидаются массивы words или segments');
      }
      transcript = {
        lang: typeof record.lang === 'string' ? record.lang : 'ru',
        source: typeof record.asr === 'string' ? `import:${record.asr}` : 'import:json',
        createdAt: nowIso(),
        ...(words !== undefined ? { words } : {}),
        ...(segments !== undefined ? { segments } : {}),
        text: words !== undefined
          ? words.map((word) => word.p ?? word.w).join(' ')
          : (segments ?? []).map((segment) => segment.text).join(' '),
      };
    } else if (extension === '.srt') {
      segments = parseSrt(text);
      transcript = { lang: 'ru', source: 'import:srt', createdAt: nowIso(), segments, text: segments.map((segment) => segment.text).join(' ') };
    } else if (extension === '.txt') {
      segments = [{ start: 0, end: project.media.duration, text: text.trim() }];
      transcript = { lang: 'ru', source: 'import:txt', createdAt: nowIso(), segments, text: text.trim() };
    } else {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'поддерживаются транскрипты .srt, .json (words/segments) и .txt');
    }
    const cueCount = transcript.words !== undefined ? buildCuesFromWords(transcript.words).length : buildCuesFromSegments(transcript.segments ?? []).length;
    if (cueCount === 0) throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'в файле не найдено ни одной реплики транскрипта');
    const updated: EditProject = {
      ...project,
      updatedAt: nowIso(),
      transcript,
      settings: project.settings.subtitles === 'off' ? { ...project.settings, subtitles: 'burn' } : project.settings,
    };
    this.save(workspaceId, updated);
    return updated;
  }

  addCut(workspaceId: string, projectId: string | null | undefined, start: unknown, end: unknown, why?: unknown): EditProject {
    const project = this.requireProject(workspaceId, projectId);
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'start и end: ожидаются числа в секундах');
    }
    const s = round3(Math.max(0, Math.min(start, project.media.duration)));
    const e = round3(Math.max(0, Math.min(end, project.media.duration)));
    if (e <= s) throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'end должен быть больше start');
    const candidateCuts = [...project.cuts, { id: 'tmp', start: s, end: e, why: typeof why === 'string' ? why : '' }];
    if (keepSegments(project.media.duration, candidateCuts).length === 0) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'нельзя вырезать весь ролик целиком');
    }
    const nextNumber = project.cuts.reduce((max, cut) => {
      const match = /^cut-(\d+)$/.exec(cut.id);
      return match === null ? max : Math.max(max, Number(match[1]));
    }, 0) + 1;
    const next: EditProject = {
      ...project,
      updatedAt: nowIso(),
      cuts: [...project.cuts, { id: `cut-${nextNumber}`, start: s, end: e, why: typeof why === 'string' ? why : '' }].toSorted((a, b) => a.start - b.start),
    };
    this.save(workspaceId, next);
    return next;
  }

  removeCut(workspaceId: string, projectId: string | null | undefined, index: unknown): EditProject {
    const project = this.requireProject(workspaceId, projectId);
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > project.cuts.length) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `index: номер реза от 1 до ${project.cuts.length}`);
    }
    const cuts = project.cuts.filter((_cut, position) => position !== index - 1);
    const next: EditProject = { ...project, updatedAt: nowIso(), cuts };
    this.save(workspaceId, next);
    return next;
  }

  clearCuts(workspaceId: string, projectId: string | null | undefined): EditProject {
    const project = this.requireProject(workspaceId, projectId);
    const next: EditProject = { ...project, updatedAt: nowIso(), cuts: [] };
    this.save(workspaceId, next);
    return next;
  }

  suggestCuts(workspaceId: string, projectId: string | null | undefined, silenceSeconds: unknown): EditProject {
    const project = this.requireProject(workspaceId, projectId);
    const transcript = project.transcript;
    if (transcript === null) throw new HostError(ERROR_CODES.BUSY, 'сначала получите транскрипт (video_transcribe или video_transcript_import)');
    const silence = typeof silenceSeconds === 'number' && Number.isFinite(silenceSeconds) ? Math.max(0.2, silenceSeconds) : 0.6;
    const gaps: Array<{ start: number; end: number; why: string }> = [];
    if (transcript.words !== undefined && transcript.words.length > 1) {
      for (let i = 1; i < transcript.words.length; i += 1) {
        const previous = transcript.words[i - 1];
        const next = transcript.words[i];
        const gap = next.s - previous.e;
        if (gap >= Math.max(0.8, silence + 0.35)) {
          const start = round3(previous.e + 0.15);
          const end = round3(next.s - 0.15);
          if (end - start > 0.15) gaps.push({ start, end, why: `пауза ${gap.toFixed(1)} с` });
        }
      }
    } else if (transcript.segments !== undefined && transcript.segments.length > 1) {
      for (let i = 1; i < transcript.segments.length; i += 1) {
        const previous = transcript.segments[i - 1];
        const next = transcript.segments[i];
        const gap = next.start - previous.end;
        if (gap >= Math.max(0.8, silence + 0.35)) {
          const start = round3(previous.end + 0.15);
          const end = round3(next.start - 0.15);
          if (end - start > 0.15) gaps.push({ start, end, why: `пауза ${gap.toFixed(1)} с` });
        }
      }
    }
    let next = project;
    for (const gap of gaps) {
      const covered = next.cuts.some((cut) => cut.start <= gap.start && cut.end >= gap.end);
      if (!covered) next = this.addCut(workspaceId, project.id, gap.start, gap.end, gap.why);
    }
    return next;
  }

  setSettings(workspaceId: string, projectId: string | null | undefined, patch: Record<string, unknown>): EditProject {
    const project = this.requireProject(workspaceId, projectId);
    let settings = project.settings;
    if (patch.format !== undefined) {
      if (!['source', 'landscape', 'vertical', 'square'].includes(String(patch.format))) {
        throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'format: source | landscape | vertical | square');
      }
      settings = { ...settings, format: patch.format as RenderFormat };
    }
    if (patch.draft !== undefined) {
      if (typeof patch.draft !== 'boolean') throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'draft: ожидается boolean');
      settings = { ...settings, draft: patch.draft };
    }
    if (patch.subtitles !== undefined) {
      if (!['off', 'burn', 'srt'].includes(String(patch.subtitles))) {
        throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'subtitles: off | burn | srt');
      }
      settings = { ...settings, subtitles: patch.subtitles as SubtitlesMode };
    }
    const stylePatch: Record<string, unknown> = {};
    for (const key of ['fontName', 'fontSize', 'marginV', 'outline', 'textColor', 'outlineColor', 'bold']) {
      if (patch[key] !== undefined) stylePatch[key] = patch[key];
    }
    const style = Object.keys(stylePatch).length > 0
      ? validateStylePatch(project.style ?? defaultStyleFor(settings.format), stylePatch)
      : project.style;
    const next: EditProject = { ...project, updatedAt: nowIso(), settings, style };
    this.save(workspaceId, next);
    return next;
  }

  async render(
    workspaceId: string,
    projectId: string | null | undefined,
    patch: Record<string, unknown> = {},
    output?: unknown,
  ): Promise<{ project: EditProject; render: RenderRecord; srtPath: string | null; assPath: string | null }> {
    let project = this.setSettings(workspaceId, projectId, patch);
    const { ffmpeg, ffprobe } = resolveFfmpeg(this.options.ffmpeg);
    const dir = this.projectDir(workspaceId, project.id);
    const keep = keepSegments(project.media.duration, project.cuts);
    if (keep.length === 0) throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'в монтаже не осталось видео: уберите часть резов');
    const settings = project.settings;
    const style = settings.draft
      ? scaleStyleForDraft(project.style ?? defaultStyleFor(settings.format))
      : (project.style ?? defaultStyleFor(settings.format));
    const { width, height } = renderTarget(settings.format, project.media, settings.draft);
    const cues = outputCues(project, keep);
    if (settings.subtitles === 'burn' && cues.length === 0) {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'для вшитых субтитров нужен транскрипт или импортированный SRT');
    }
    const srtPath = cues.length > 0 && settings.subtitles !== 'off' ? join(dir, 'subs.srt') : null;
    const assPath = settings.subtitles === 'burn' ? join(dir, 'subs.ass') : null;
    if (srtPath !== null) writeSrt(srtPath, cues);
    if (assPath !== null) writeAss(assPath, cues, width, height, style);

    const videoChain = [
      `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos`,
      `crop=${width}:${height}`,
      'setsar=1',
      'format=yuv420p',
      ...(settings.subtitles === 'burn' ? ['ass=subs.ass'] : []),
    ].join(',');
    const parts: string[] = [];
    const maps: string[] = ['-map', '[vout]'];
    if (project.media.hasAudio) {
      if (keep.length === 1) {
        const s = keep[0].start.toFixed(6);
        const e = keep[0].end.toFixed(6);
        parts.push(`[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS,${videoChain}[vout]`);
        parts.push(`[0:a]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS[aout]`);
        maps.push('-map', '[aout]');
      } else {
        for (let i = 0; i < keep.length; i += 1) {
          const s = keep[i].start.toFixed(6);
          const e = keep[i].end.toFixed(6);
          parts.push(`[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS[v${i}]`);
          parts.push(`[0:a]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS[a${i}]`);
        }
        const pairs = keep.map((_segment, i) => `[v${i}][a${i}]`).join('');
        parts.push(`${pairs}concat=n=${keep.length}:v=1:a=1[vcat][acat]`);
        parts.push(`[vcat]${videoChain}[vout]`);
        maps.push('-map', '[acat]');
      }
    } else if (keep.length === 1) {
      const s = keep[0].start.toFixed(6);
      const e = keep[0].end.toFixed(6);
      parts.push(`[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS,${videoChain}[vout]`);
    } else {
      for (let i = 0; i < keep.length; i += 1) {
        const s = keep[i].start.toFixed(6);
        const e = keep[i].end.toFixed(6);
        parts.push(`[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS[v${i}]`);
      }
      const inputs = keep.map((_segment, i) => `[v${i}]`).join('');
      parts.push(`${inputs}concat=n=${keep.length}:v=1:a=0[vcat]`);
      parts.push(`[vcat]${videoChain}[vout]`);
    }

    let relativeOutput: string;
    if (typeof output === 'string' && output.trim() !== '') {
      const candidate = isAbsolute(output) ? output : resolve(dir, output);
      const relative = resolve(candidate);
      if (!relative.startsWith(resolve(dir) + (process.platform === 'win32' ? '\\' : '/'))) {
        throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'output должен находиться внутри каталога проекта видео');
      }
      relativeOutput = relative.slice(resolve(dir).length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
      ensureDir(dirname(relative));
    } else {
      ensureDir(join(dir, 'renders'));
      relativeOutput = `renders/render-${Date.now().toString(36)}-${settings.format}-${settings.draft ? 'draft' : 'final'}.mp4`;
    }
    const args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', project.sourcePath,
      '-filter_complex', parts.join(';'),
      ...maps,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', settings.draft ? '28' : '20', '-pix_fmt', 'yuv420p',
      ...(project.media.hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']),
      '-movflags', '+faststart',
      relativeOutput,
    ];
    const result = await runProcess(ffmpeg, args, {
      cwd: dir,
      timeoutMs: this.options.renderTimeoutMs ?? 30 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (result.code !== 0) throw ffmpegError(result);
    const absolutePath = join(dir, relativeOutput);
    const media = await probeMedia(ffprobe, absolutePath);
    const render: RenderRecord = {
      id: `r-${Date.now().toString(36)}-${randomBytes(2).toString('hex')}`,
      absolutePath,
      relativePath: relativeOutput,
      createdAt: nowIso(),
      format: settings.format,
      draft: settings.draft,
      subtitles: settings.subtitles,
      width: media.width,
      height: media.height,
      duration: media.duration,
      size: statSync(absolutePath).size,
      cuts: project.cuts.length,
    };
    const updated: EditProject = {
      ...project,
      updatedAt: nowIso(),
      renders: [...project.renders, render].slice(-10),
      lastRender: render,
    };
    this.save(workspaceId, updated);
    return { project: updated, render, srtPath, assPath };
  }

  async extractFrames(
    workspaceId: string,
    projectId: string | null | undefined,
    options: { times?: unknown; count?: unknown; source?: unknown } = {},
  ): Promise<{ file: string; frames: Array<{ index: number; time: number; path: string; relativePath: string }> }> {
    const project = this.requireProject(workspaceId, projectId);
    const { ffmpeg, ffprobe } = resolveFfmpeg(this.options.ffmpeg);
    const dir = this.projectDir(workspaceId, project.id);
    const useOutput = options.source === 'output';
    if (useOutput && project.lastRender === null) {
      throw new HostError(ERROR_CODES.NOT_FOUND, 'финальный рендер ещё не создан');
    }
    const file = useOutput && project.lastRender !== null ? project.lastRender.absolutePath : project.sourcePath;
    const media = await probeMedia(ffprobe, file);
    let times: number[] = [];
    if (Array.isArray(options.times)) {
      for (const raw of options.times) {
        if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw < media.duration) times.push(round3(raw));
      }
    }
    if (times.length === 0) {
      const count = typeof options.count === 'number' && Number.isInteger(options.count) ? Math.max(1, Math.min(12, options.count)) : 4;
      for (let i = 0; i < count; i += 1) {
        times.push(round3(((i + 0.5) / count) * media.duration));
      }
    }
    if (times.length === 0) throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'не удалось выбрать моменты для кадров');
    ensureDir(join(dir, 'frames'));
    const stamp = Date.now().toString(36);
    const frames: Array<{ index: number; time: number; path: string; relativePath: string }> = [];
    for (let i = 0; i < times.length; i += 1) {
      const time = times[i];
      const relativePath = `frames/frame-${stamp}-${String(i + 1).padStart(2, '0')}.png`;
      const result = await runProcess(
        ffmpeg,
        ['-y', '-hide_banner', '-loglevel', 'error', '-ss', time.toFixed(3), '-i', file, '-frames:v', '1', '-q:v', '2', relativePath],
        { cwd: dir, timeoutMs: 120_000 },
      );
      if (result.code !== 0) throw ffmpegError(result);
      frames.push({ index: i + 1, time, path: join(dir, relativePath), relativePath });
    }
    return { file, frames };
  }

  /** Resolves a safe media path for the UI preview route. */
  mediaFile(workspaceId: string, projectId: string, kind: unknown): { file: string; mediaType: string } {
    const project = this.read(workspaceId, projectId);
    if (project === null) throw new HostError(ERROR_CODES.NOT_FOUND, 'проект видео не найден');
    if (kind === 'output') {
      if (project.lastRender === null) throw new HostError(ERROR_CODES.NOT_FOUND, 'рендер ещё не создан');
      return { file: project.lastRender.absolutePath, mediaType: 'video/mp4' };
    }
    if (kind === 'source') {
      const extension = extname(project.sourcePath).toLowerCase();
      const mediaType = extension === '.webm'
        ? 'video/webm'
        : extension === '.mov'
          ? 'video/quicktime'
          : extension === '.mkv'
            ? 'video/x-matroska'
            : 'video/mp4';
      return { file: project.sourcePath, mediaType };
    }
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'kind: source | output');
  }
}
