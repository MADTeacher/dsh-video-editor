import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { ERROR_CODES, HostError } from './errors.js';

export interface FfmpegOptions {
  readonly ffmpegPath?: string;
  readonly ffprobePath?: string;
  /** Plugin data dir; managed downloads live in <dataDir>/runtime/ffmpeg. */
  readonly dataDir?: string;
}

export interface FfmpegPair {
  readonly ffmpeg: string;
  readonly ffprobe: string;
}

export interface MediaInfo {
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly hasAudio: boolean;
  readonly videoCodec: string;
  readonly audioCodec: string | null;
  readonly size: number;
  /** H.264 profile name from ffprobe (for MSE codec strings). */
  readonly videoProfile?: string;
  /** H.264 level multiplied by 10 (e.g. 40 for level 4.0). */
  readonly videoLevel?: number;
}

function isFile(candidate: string): boolean {
  try {
    return existsSync(candidate) && statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function executableNames(base: string): string[] {
  if (process.platform !== 'win32') return [base];
  const lower = base.toLowerCase();
  if (lower.endsWith('.exe')) return [base];
  return [`${base}.exe`, base];
}

function inDirectory(directory: string, base: string): string | null {
  for (const name of executableNames(base)) {
    const candidate = join(directory, name);
    if (isFile(candidate)) return candidate;
  }
  return null;
}

function findInPath(base: string): string | null {
  const raw = process.env.PATH ?? process.env.Path ?? '';
  for (const directory of raw.split(delimiter)) {
    if (directory.trim() === '') continue;
    const hit = inDirectory(directory.trim(), base);
    if (hit !== null) return hit;
  }
  return null;
}

function findFileTree(root: string, base: string, maxDepth: number): string | null {
  if (maxDepth < 0 || !existsSync(root)) return null;
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return null;
  }
  for (const name of entries) {
    const full = join(root, name);
    let isDir = false;
    try {
      isDir = statSync(full).isDirectory();
    } catch {
      continue;
    }
    if (isDir) {
      if (name === 'node_modules' || name === '.git') continue;
      const found = findFileTree(full, base, maxDepth - 1);
      if (found !== null) return found;
    } else if (executableNames(base).includes(name)) {
      return full;
    }
  }
  return null;
}

/** Directory for the ffmpeg build managed (downloaded) by the plugin itself. */
export function managedFfmpegRoot(dataDir: string): string {
  return join(dataDir, 'runtime', 'ffmpeg');
}

/** Finds ffmpeg + ffprobe inside the plugin-managed runtime directory, or null. */
export function findManagedFfmpeg(dataDir: string): FfmpegPair | null {
  const root = managedFfmpegRoot(dataDir);
  const ffmpeg = findFileTree(root, 'ffmpeg', 4);
  if (ffmpeg === null) return null;
  try {
    return { ffmpeg, ffprobe: siblingFfprobe(ffmpeg) };
  } catch {
    return null;
  }
}

/** Locates an ffmpeg build installed by WinGet (the default full build on this machine). */
function findWingetFfmpeg(): string | null {
  if (process.platform !== 'win32') return null;
  const packages = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Packages');
  if (!existsSync(packages)) return null;
  let names: string[];
  try {
    names = readdirSync(packages).filter((name) => /ffmpeg/i.test(name));
  } catch {
    return null;
  }
  for (const name of names) {
    const found = findFileTree(join(packages, name), 'ffmpeg', 4);
    if (found !== null) return found;
  }
  return null;
}

function siblingFfprobe(ffmpegPath: string, configured?: string): string {
  if (typeof configured === 'string' && configured.trim() !== '') {
    const candidate = isFile(configured) ? configured : inDirectory(configured, 'ffprobe');
    if (candidate !== null) return candidate;
  }
  const beside = inDirectory(dirname(ffmpegPath), 'ffprobe');
  if (beside !== null) return beside;
  const fromPath = findInPath('ffprobe');
  if (fromPath !== null) return fromPath;
  throw new HostError(ERROR_CODES.INTERNAL, 'не найден ffprobe рядом с ffmpeg; установите полный ffmpeg build или укажите ffmpegPath/ffprobePath в конфиге плагина');
}

/** Resolves ffmpeg + ffprobe from config, environment, PATH, then a WinGet install. */
export function resolveFfmpeg(options: FfmpegOptions = {}): FfmpegPair {
  const configured = options.ffmpegPath ?? process.env.DSH_VIDEO_EDITOR_FFMPEG ?? process.env.FFMPEG_PATH;
  let ffmpeg: string | null = null;
  if (typeof configured === 'string' && configured.trim() !== '') {
    const trimmed = configured.trim();
    if (isFile(trimmed)) ffmpeg = trimmed;
    else if (existsSync(trimmed)) ffmpeg = inDirectory(trimmed, 'ffmpeg');
  }
  if (ffmpeg === null && typeof options.dataDir === 'string' && options.dataDir.trim() !== '') {
    const managed = findManagedFfmpeg(options.dataDir);
    if (managed !== null) ffmpeg = managed.ffmpeg;
  }
  if (ffmpeg === null) ffmpeg = findInPath('ffmpeg');
  if (ffmpeg === null) ffmpeg = findWingetFfmpeg();
  if (ffmpeg === null) {
    throw new HostError(
      ERROR_CODES.INTERNAL,
      'ffmpeg не найден. Установите полный ffmpeg (с ffprobe, libx264, libass) или укажите ffmpegPath в cordis.patch.yml / переменной DSH_VIDEO_EDITOR_FFMPEG',
    );
  }
  const ffprobe = siblingFfprobe(ffmpeg, options.ffprobePath);
  return { ffmpeg, ffprobe };
}

export interface ProcessResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly maxBuffer?: number;
  readonly env?: NodeJS.ProcessEnv;
}

/** Runs a child process without a shell and captures UTF-8 output. */
export function runProcess(file: string, args: readonly string[], options: RunOptions = {}): Promise<ProcessResult> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const maxBuffer = options.maxBuffer ?? 8 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(file, [...args], {
      cwd: options.cwd,
      env: options.env === undefined ? process.env : { ...process.env, ...options.env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let settled = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // process already gone
      }
    }, timeoutMs);
    const finish = (result: ProcessResult | Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    child.stdout.on('data', (chunk: Buffer) => {
      outBytes += chunk.length;
      if (outBytes <= maxBuffer) out.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      errBytes += chunk.length;
      if (errBytes <= maxBuffer) err.push(chunk);
    });
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (timedOut) {
        finish(new HostError(ERROR_CODES.INTERNAL, `операция превысила лимит времени ${Math.round(timeoutMs / 1000)} с`));
        return;
      }
      finish({ code: code ?? -1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

function parseRate(raw: unknown): number {
  if (typeof raw !== 'string') return 0;
  const [num, den] = raw.split('/');
  const a = Number(num);
  const b = den === undefined ? 1 : Number(den);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return 0;
  return a / b;
}

/** Reads media facts via ffprobe JSON. */
export async function probeMedia(ffprobe: string, file: string, timeoutMs = 30_000): Promise<MediaInfo> {
  const result = await runProcess(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { timeoutMs },
  );
  if (result.code !== 0) {
    const detail = result.stderr.trim().split(/\r?\n/).slice(-2).join(' ');
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, `ffprobe не смог прочитать файл: ${detail || 'неизвестная ошибка'}`);
  }
  let parsed: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> };
  try {
    parsed = JSON.parse(result.stdout) as typeof parsed;
  } catch {
    throw new HostError(ERROR_CODES.INTERNAL, 'ffprobe вернул некорректный JSON');
  }
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const video = streams.find((stream) => stream.codec_type === 'video');
  if (video === undefined) throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'файл не содержит видеодорожки');
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const durationRaw = Number(parsed.format?.duration ?? video.duration ?? 0);
  const duration = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0;
  const width = Number(video.width ?? 0);
  const height = Number(video.height ?? 0);
  if (duration <= 0 || width <= 0 || height <= 0) {
    throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'не удалось определить длительность или разрешение видео');
  }
  const size = Number(parsed.format?.size ?? 0);
  const levelRaw = Number(video.level ?? 0);
  return {
    duration: Math.round(duration * 1000) / 1000,
    width: Math.round(width),
    height: Math.round(height),
    fps: Math.round(parseRate(video.r_frame_rate ?? video.avg_frame_rate) * 1000) / 1000,
    hasAudio: audio !== undefined,
    videoCodec: typeof video.codec_name === 'string' ? video.codec_name : '',
    audioCodec: audio !== undefined && typeof audio.codec_name === 'string' ? audio.codec_name : null,
    size: Number.isFinite(size) ? size : 0,
    ...(typeof video.profile === 'string' ? { videoProfile: video.profile } : {}),
    ...(Number.isFinite(levelRaw) && levelRaw > 0 ? { videoLevel: levelRaw } : {}),
  };
}

export function ffmpegError(result: ProcessResult): HostError {
  const lines = result.stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const detail = lines.slice(-4).join(' | ') || `код выхода ${result.code}`;
  return new HostError(ERROR_CODES.INTERNAL, `ffmpeg завершился с ошибкой: ${detail}`);
}
