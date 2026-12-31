/**
 * Self-contained runtime provisioning for the video editor.
 *
 * A fresh machine with DSH needs no sibling checkouts and no preinstalled
 * Python/ffmpeg: on demand (and in the background at plugin load) the plugin
 * downloads public tools and models into `<dataDir>/runtime/`:
 *
 *   runtime/uv/             pinned uv binary (downloads its own managed Python)
 *   runtime/python/         uv-managed CPython 3.12
 *   runtime/asr/venv/       numpy + onnxruntime for the torch-free sidecar
 *   runtime/asr/models/     GigaAM-v4 fp32 (+ optional fp16) ONNX + silero-vad
 *   runtime/ffmpeg/         BtbN FFmpeg GPL build (ffmpeg + ffprobe)
 *
 * Model export runs once in a disposable `runtime/asr/export-venv/` and uses
 * the official GigaAM source archive at a pinned commit. Everything is then
 * served locally; after provisioning the plugin needs no network at runtime.
 */
import { appendFileSync, chmodSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { ERROR_CODES, HostError } from './errors.js';
import { managedFfmpegRoot, resolveFfmpeg, runProcess, type FfmpegOptions, type FfmpegPair } from './ffmpeg.js';

export type AsrProviderOption = 'auto' | 'dml' | 'cpu';
export type ResolvedAsrProvider = 'cpu' | 'dml';

export const UV_VERSION = '0.11.26';
export const GIGAAM_COMMIT = '323ca6982c2238f9a7dd728e769dce09e1bcb908';
export const GIGAAM_ARCHIVE_URL = `https://github.com/salute-developers/GigaAM/archive/${GIGAAM_COMMIT}.tar.gz`;
export const SILERO_VAD_URL = 'https://huggingface.co/onnx-community/silero-vad/resolve/main/onnx/model.onnx';
export const MIN_MODEL_BYTES = {
  config: 200,
  vad: 2_000_000,
  fp32: 800_000_000,
  fp16: 400_000_000,
} as const;
export const MODEL_FILES = {
  config: 'runtime_config_v4.json',
  vad: 'silero_vad.onnx',
  fp32: 'onnx/v4_ctc_encoder.onnx',
  fp16: 'onnx_fp16/v4_ctc_encoder.onnx',
} as const;

export interface RuntimePaths {
  readonly dataDir: string;
  readonly root: string;
  readonly uvRoot: string;
  readonly uvCache: string;
  readonly pythonRoot: string;
  readonly asrRoot: string;
  readonly models: string;
  readonly venv: string;
  readonly venvPython: string;
  readonly venvMarker: string;
  readonly exportVenv: string;
  readonly exportPython: string;
  readonly exportMarker: string;
  readonly exportCache: string;
  readonly gigaamSource: string;
  readonly ffmpegRoot: string;
  readonly logFile: string;
}

function pythonInVenv(venv: string): string {
  return process.platform === 'win32' ? join(venv, 'Scripts', 'python.exe') : join(venv, 'bin', 'python');
}

export function managedRuntimePaths(dataDir: string): RuntimePaths {
  const dir = resolve(dataDir);
  const root = join(dir, 'runtime');
  const asrRoot = join(root, 'asr');
  const venv = join(asrRoot, 'venv');
  const exportVenv = join(asrRoot, 'export-venv');
  return {
    dataDir: dir,
    root,
    uvRoot: join(root, 'uv'),
    uvCache: join(root, 'uv-cache'),
    pythonRoot: join(root, 'python'),
    asrRoot,
    models: join(asrRoot, 'models'),
    venv,
    venvPython: pythonInVenv(venv),
    venvMarker: join(venv, '.ve-runtime.json'),
    exportVenv,
    exportPython: pythonInVenv(exportVenv),
    exportMarker: join(exportVenv, '.ve-export-runtime.json'),
    exportCache: join(asrRoot, 'export-cache'),
    gigaamSource: join(asrRoot, 'gigaam-src'),
    ffmpegRoot: managedFfmpegRoot(dir),
    logFile: join(root, 'provision.log'),
  };
}

/** Directory with the plugin's own Python scripts (gigaam_transcribe.py, export_gigaam_v4.py). */
export function pluginPythonDir(override?: string): string {
  const env = process.env.DSH_VIDEO_EDITOR_PYTHON_DIR;
  if (typeof override === 'string' && override.trim() !== '') return resolve(override.trim());
  if (typeof env === 'string' && env.trim() !== '') return resolve(env.trim());
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'python');
}

function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

function logLine(paths: RuntimePaths, message: string): void {
  try {
    ensureDir(paths.root);
    appendFileSync(paths.logFile, `${new Date().toISOString()} ${message}\n`, 'utf8');
  } catch {
    // Diagnostics must never break provisioning.
  }
}

function tail(text: string, max = 1200): string {
  const clean = text.trim().replace(/\r?\n+/g, ' | ');
  return clean.length > max ? `…${clean.slice(-max)}` : clean;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as { cause?: unknown }).cause;
    return cause instanceof Error ? `${error.message} (${cause.message})` : error.message;
  }
  return String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

interface RuntimeAsset {
  readonly url: string;
  readonly ext: string;
}

function uvAsset(): RuntimeAsset {
  const key = `${process.platform}-${process.arch}`;
  const table: Record<string, { asset: string; ext: string }> = {
    'win32-x64': { asset: 'uv-x86_64-pc-windows-msvc.zip', ext: '.zip' },
    'win32-arm64': { asset: 'uv-aarch64-pc-windows-msvc.zip', ext: '.zip' },
    'linux-x64': { asset: 'uv-x86_64-unknown-linux-gnu.tar.gz', ext: '.tar.gz' },
    'linux-arm64': { asset: 'uv-aarch64-unknown-linux-gnu.tar.gz', ext: '.tar.gz' },
    'darwin-x64': { asset: 'uv-x86_64-apple-darwin.tar.gz', ext: '.tar.gz' },
    'darwin-arm64': { asset: 'uv-aarch64-apple-darwin.tar.gz', ext: '.tar.gz' },
  };
  const hit = table[key];
  if (hit === undefined) {
    throw new HostError(ERROR_CODES.INTERNAL, `автоподготовка не поддерживает платформу ${key}`);
  }
  return { url: `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${hit.asset}`, ext: hit.ext };
}

function ffmpegAsset(): (RuntimeAsset & { readonly label: string }) | null {
  const key = `${process.platform}-${process.arch}`;
  const table: Record<string, { variant: string; ext: string }> = {
    'win32-x64': { variant: 'win64', ext: '.zip' },
    'win32-arm64': { variant: 'winarm64', ext: '.zip' },
    'linux-x64': { variant: 'linux64', ext: '.tar.xz' },
    'linux-arm64': { variant: 'linuxarm64', ext: '.tar.xz' },
  };
  const hit = table[key];
  if (hit === undefined) return null;
  return {
    url: `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-${hit.variant}-gpl${hit.ext}`,
    ext: hit.ext,
    label: 'FFmpeg GPL (BtbN)',
  };
}

async function downloadFile(url: string, dest: string, label: string, paths: RuntimePaths, minBytes = 1): Promise<void> {
  if (existsSync(dest)) {
    try {
      if (statSync(dest).size >= minBytes) return;
    } catch {
      // fall through to a fresh download
    }
  }
  ensureDir(dirname(dest));
  const part = `${dest}.part`;
  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      logLine(paths, `download ${label}: ${url} (attempt ${attempt})`);
      try { unlinkSync(part); } catch { /* no stale part */ }
      const response = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(60 * 60 * 1000),
        headers: { 'user-agent': 'dsh-video-editor/0.4' },
      });
      if (!response.ok || response.body === null) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      await pipeline(Readable.fromWeb(response.body as never), createWriteStream(part));
      const bytes = statSync(part).size;
      if (bytes < minBytes) throw new Error(`получено только ${bytes} байт`);
      renameSync(part, dest);
      logLine(paths, `download ${label}: ok ${bytes} bytes`);
      return;
    } catch (error) {
      lastError = errorText(error);
      try { unlinkSync(part); } catch { /* ignore */ }
      logLine(paths, `download ${label}: attempt ${attempt} failed: ${lastError}`);
      if (attempt < 3) await sleep(1500 * attempt);
    }
  }
  throw new HostError(ERROR_CODES.INTERNAL, `не удалось скачать ${label} (${url}): ${lastError}`);
}

async function extractArchive(archive: string, dest: string, paths: RuntimePaths): Promise<void> {
  ensureDir(dest);
  const tarPath = process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
  let result = await runProcess(existsSync(tarPath) ? tarPath : 'tar', ['-xf', archive, '-C', dest], {
    timeoutMs: 15 * 60 * 1000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.code !== 0 && process.platform === 'win32' && archive.toLowerCase().endsWith('.zip')) {
    const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;
    result = await runProcess(ps, [
      '-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(dest)} -Force`,
    ], { timeoutMs: 15 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 });
  }
  if (result.code !== 0) {
    logLine(paths, `extract failed: ${result.stderr || result.stdout}`);
    throw new HostError(ERROR_CODES.INTERNAL, `не удалось распаковать ${archive}: ${tail(result.stderr || result.stdout)}`);
  }
}

function findFileNamed(root: string, names: readonly string[], maxDepth: number): string | null {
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
    if (!isDir && names.includes(name)) return full;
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
      const found = findFileNamed(full, names, maxDepth - 1);
      if (found !== null) return found;
    }
  }
  return null;
}

function findUvBinary(paths: RuntimePaths): string | null {
  const found = findFileNamed(paths.uvRoot, process.platform === 'win32' ? ['uv.exe'] : ['uv'], 3);
  if (found !== null && process.platform !== 'win32') {
    try { chmodSync(found, 0o755); } catch { /* best effort */ }
  }
  return found;
}

async function ensureUv(paths: RuntimePaths): Promise<string> {
  const existing = findUvBinary(paths);
  if (existing !== null) return existing;
  const asset = uvAsset();
  const archive = join(paths.root, `uv-download${asset.ext}`);
  await downloadFile(asset.url, archive, `uv ${UV_VERSION}`, paths, 1_000_000);
  rmSync(paths.uvRoot, { recursive: true, force: true });
  ensureDir(paths.uvRoot);
  await extractArchive(archive, paths.uvRoot, paths);
  try { unlinkSync(archive); } catch { /* ignore */ }
  const found = findUvBinary(paths);
  if (found === null) throw new HostError(ERROR_CODES.INTERNAL, 'после распаковки uv не найден исполняемый файл uv');
  return found;
}

function uvEnv(paths: RuntimePaths, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    UV_CACHE_DIR: paths.uvCache,
    UV_PYTHON_INSTALL_DIR: paths.pythonRoot,
    UV_NO_MODIFY_PATH: '1',
    UV_LINK_MODE: 'copy',
    UV_PYTHON_DOWNLOADS: 'automatic',
    ...extra,
  };
}

async function runUv(paths: RuntimePaths, uv: string, args: readonly string[], timeoutMs = 30 * 60 * 1000): Promise<void> {
  logLine(paths, `uv ${args.join(' ')}`);
  const result = await runProcess(uv, args, {
    cwd: paths.root,
    env: uvEnv(paths),
    timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.code !== 0) {
    const detail = tail(result.stderr || result.stdout);
    logLine(paths, `uv failed (${result.code}): ${detail}`);
    throw new HostError(ERROR_CODES.INTERNAL, `подготовка окружения не удалась (uv ${args[0]}): ${detail}`);
  }
}

// ---------------------------------------------------------------------------
// Managed ffmpeg
// ---------------------------------------------------------------------------

const ffmpegInFlight = new Map<string, Promise<FfmpegPair>>();

async function provisionFfmpeg(paths: RuntimePaths): Promise<FfmpegPair> {
  const asset = ffmpegAsset();
  if (asset === null) {
    throw new HostError(
      ERROR_CODES.INTERNAL,
      `ffmpeg не найден, а автоматическая загрузка для ${process.platform}-${process.arch} не поддерживается. Установите полный ffmpeg (ffprobe, libx264, libass) в PATH или укажите ffmpegPath/ffprobePath в конфиге плагина`,
    );
  }
  ensureDir(paths.ffmpegRoot);
  const archive = join(paths.ffmpegRoot, `ffmpeg-download${asset.ext}`);
  await downloadFile(asset.url, archive, asset.label, paths, 20_000_000);
  const buildDir = join(paths.ffmpegRoot, 'build');
  rmSync(buildDir, { recursive: true, force: true });
  await extractArchive(archive, buildDir, paths);
  const ffmpeg = findFileNamed(buildDir, process.platform === 'win32' ? ['ffmpeg.exe'] : ['ffmpeg'], 4);
  const ffprobe = findFileNamed(buildDir, process.platform === 'win32' ? ['ffprobe.exe'] : ['ffprobe'], 4);
  if (ffmpeg === null || ffprobe === null) {
    throw new HostError(ERROR_CODES.INTERNAL, `в скачанном архиве ffmpeg не найдены ffmpeg/ffprobe (${asset.url})`);
  }
  try { unlinkSync(archive); } catch { /* ignore */ }
  logLine(paths, `ffmpeg ready: ${ffmpeg}`);
  return { ffmpeg, ffprobe };
}

/** Returns ffmpeg from config/override/managed/PATH/system; downloads a managed build when absent. */
export async function ensureFfmpeg(dataDir: string, options: FfmpegOptions = {}): Promise<FfmpegPair> {
  const withData: FfmpegOptions = { ...options, dataDir };
  try {
    return resolveFfmpeg(withData);
  } catch (initialError) {
    if (ffmpegAsset() === null) throw initialError;
  }
  const paths = managedRuntimePaths(dataDir);
  const running = ffmpegInFlight.get(paths.dataDir);
  if (running !== undefined) return running;
  const task = (async (): Promise<FfmpegPair> => {
    logLine(paths, 'ffmpeg not found; provisioning managed build');
    try {
      await provisionFfmpeg(paths);
      return resolveFfmpeg(withData);
    } catch (error) {
      if (error instanceof HostError) throw error;
      throw new HostError(ERROR_CODES.INTERNAL, `не удалось подготовить ffmpeg: ${errorText(error)}. Журнал: ${paths.logFile}`);
    }
  })();
  ffmpegInFlight.set(paths.dataDir, task);
  try {
    return await task;
  } finally {
    ffmpegInFlight.delete(paths.dataDir);
  }
}

// ---------------------------------------------------------------------------
// GigaAM-v4 runtime and models
// ---------------------------------------------------------------------------

export interface ModelsManifest {
  readonly version: 1;
  readonly files: Readonly<Record<string, number>>;
  readonly createdAt: string;
}

function readModelsManifest(modelsDir: string): ModelsManifest | null {
  try {
    const raw = JSON.parse(readFileSync(join(modelsDir, '.ve-models.json'), 'utf8')) as Partial<ModelsManifest>;
    if (raw.version !== 1 || typeof raw.files !== 'object' || raw.files === null) return null;
    return raw as ModelsManifest;
  } catch {
    return null;
  }
}

function requiredModelFiles(needFp16: boolean): string[] {
  const files: string[] = [MODEL_FILES.config, MODEL_FILES.vad, MODEL_FILES.fp32];
  if (needFp16) files.push(MODEL_FILES.fp16);
  return files;
}

/** Checks the managed models against the export manifest (exact recorded sizes). */
export function asrModelsReady(modelsDir: string, needFp16: boolean): boolean {
  const manifest = readModelsManifest(modelsDir);
  if (manifest === null) return false;
  for (const relative of requiredModelFiles(needFp16)) {
    const expected = manifest.files[relative];
    if (typeof expected !== 'number') return false;
    try {
      const file = join(modelsDir, relative);
      if (!existsSync(file) || statSync(file).size !== expected) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Checks a user-supplied models directory by minimal known sizes (no manifest needed). */
export function rawModelsReady(
  modelsDir: string,
  needFp16: boolean,
  minBytes: Readonly<Record<keyof typeof MIN_MODEL_BYTES, number>> = MIN_MODEL_BYTES,
): boolean {
  const thresholds: ReadonlyArray<readonly [string, number]> = [
    [MODEL_FILES.config, minBytes.config],
    [MODEL_FILES.vad, minBytes.vad],
    [MODEL_FILES.fp32, minBytes.fp32],
    ...(needFp16 ? [[MODEL_FILES.fp16, minBytes.fp16] as const] : []),
  ];
  for (const [relative, min] of thresholds) {
    try {
      const file = join(modelsDir, relative);
      if (!existsSync(file) || statSync(file).size < min) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function writeModelsManifest(modelsDir: string, needFp16: boolean): ModelsManifest {
  const files: Record<string, number> = {};
  const expected: ReadonlyArray<readonly [string, number]> = [
    [MODEL_FILES.config, MIN_MODEL_BYTES.config],
    [MODEL_FILES.vad, MIN_MODEL_BYTES.vad],
    [MODEL_FILES.fp32, MIN_MODEL_BYTES.fp32],
    ...(needFp16 ? [[MODEL_FILES.fp16, MIN_MODEL_BYTES.fp16] as const] : []),
  ];
  for (const [relative, min] of expected) {
    const file = join(modelsDir, relative);
    if (!existsSync(file) || statSync(file).size < min) {
      throw new HostError(ERROR_CODES.INTERNAL, `экспорт GigaAM не создал ожидаемый файл ${relative}`);
    }
    files[relative] = statSync(file).size;
  }
  const fp16 = join(modelsDir, MODEL_FILES.fp16);
  if (!needFp16 && existsSync(fp16) && statSync(fp16).size >= MIN_MODEL_BYTES.fp16) {
    files[MODEL_FILES.fp16] = statSync(fp16).size;
  }
  const manifest: ModelsManifest = { version: 1, files, createdAt: new Date().toISOString() };
  writeFileSync(join(modelsDir, '.ve-models.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

interface VenvMarker {
  readonly version: 1;
  readonly provider: ResolvedAsrProvider;
  readonly python: string;
}

function readMarker<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as T;
  } catch {
    return null;
  }
}

export function asrVenvReady(paths: RuntimePaths, provider: ResolvedAsrProvider): boolean {
  if (!existsSync(paths.venvPython)) return false;
  const marker = readMarker<VenvMarker>(paths.venvMarker);
  return marker !== null && marker.version === 1 && marker.provider === provider;
}

/**
 * Maps the requested provider to the concrete runtime we provision. The
 * managed default is CPU on every platform (works without a GPU); DirectML is
 * an explicit opt-in on Windows and needs the extra fp16 export.
 */
export function resolvedAsrProvider(requested: AsrProviderOption | undefined): ResolvedAsrProvider {
  const value = requested ?? 'cpu';
  if (value === 'dml') {
    if (process.platform !== 'win32') {
      throw new HostError(ERROR_CODES.INVALID_ARGUMENT, 'провайдер dml (DirectML) доступен только в Windows; используйте cpu или auto');
    }
    return 'dml';
  }
  return 'cpu';
}

function currentProvider(requested: AsrProviderOption | undefined): AsrProviderOption {
  if (requested !== undefined) return requested;
  const env = process.env.DSH_VIDEO_EDITOR_ASR_PROVIDER;
  return env === 'auto' || env === 'dml' || env === 'cpu' ? env : 'cpu';
}

export interface AsrRuntimeOptions {
  readonly dataDir: string;
  readonly asrProvider?: AsrProviderOption;
  readonly pythonPath?: string;
  readonly asrModelsPath?: string;
  readonly pythonDir?: string;
}

export interface AsrRuntime {
  readonly python: string;
  readonly models: string;
  readonly provider: ResolvedAsrProvider;
  readonly managed: boolean;
}

export type ProvisionState = 'not_installed' | 'provisioning' | 'ready' | 'error';

interface StatusEntry {
  readonly state: 'provisioning' | 'error';
  readonly stage: string;
  readonly error?: string;
}

const statusByKey = new Map<string, StatusEntry>();

function customPaths(options: AsrRuntimeOptions): { python: string | null; models: string | null } {
  const python = options.pythonPath ?? process.env.DSH_VIDEO_EDITOR_PYTHON;
  const models = options.asrModelsPath ?? process.env.DSH_VIDEO_EDITOR_ASR_MODELS;
  return {
    python: typeof python === 'string' && python.trim() !== '' ? resolve(python.trim()) : null,
    models: typeof models === 'string' && models.trim() !== '' ? resolve(models.trim()) : null,
  };
}

function runtimeKey(options: AsrRuntimeOptions): string {
  const custom = customPaths(options);
  return [resolve(options.dataDir), currentProvider(options.asrProvider), custom.python ?? '', custom.models ?? ''].join('|');
}

function runtimePartsReady(options: AsrRuntimeOptions): { ready: boolean; provider: ResolvedAsrProvider; needFp16: boolean } {
  const provider = resolvedAsrProvider(currentProvider(options.asrProvider));
  const needFp16 = provider === 'dml';
  const paths = managedRuntimePaths(options.dataDir);
  const custom = customPaths(options);
  const modelsOk = custom.models !== null ? rawModelsReady(custom.models, needFp16) : asrModelsReady(paths.models, needFp16);
  const pythonOk = custom.python !== null ? existsSync(custom.python) : asrVenvReady(paths, provider);
  return { ready: modelsOk && pythonOk, provider, needFp16 };
}

/** Current ASR runtime state for diagnostics/UI (does not start provisioning). */
export function asrRuntimeStatus(options: AsrRuntimeOptions): { state: ProvisionState; provider: string; stage?: string; error?: string; logFile: string } {
  const paths = managedRuntimePaths(options.dataDir);
  let provider = 'cpu';
  try {
    provider = resolvedAsrProvider(currentProvider(options.asrProvider));
    if (runtimePartsReady(options).ready) return { state: 'ready', provider, logFile: paths.logFile };
  } catch (error) {
    return { state: 'error', provider, error: errorText(error), logFile: paths.logFile };
  }
  const entry = statusByKey.get(runtimeKey(options));
  if (entry !== undefined) {
    return { state: entry.state, provider, stage: entry.stage, ...(entry.error !== undefined ? { error: entry.error } : {}), logFile: paths.logFile };
  }
  return { state: 'not_installed', provider, logFile: paths.logFile };
}

const asrInFlight = new Map<string, Promise<AsrRuntime>>();

async function createVenv(paths: RuntimePaths, uv: string, venv: string): Promise<void> {
  rmSync(venv, { recursive: true, force: true });
  await runUv(paths, uv, ['venv', '--python', '3.12', '--managed-python', '--no-project', venv], 15 * 60 * 1000);
}

async function provisionRuntimeVenv(paths: RuntimePaths, provider: ResolvedAsrProvider): Promise<void> {
  const uv = await ensureUv(paths);
  await createVenv(paths, uv, paths.venv);
  const packages = provider === 'dml'
    ? ['numpy==2.5.3', 'onnxruntime-directml==1.24.4']
    : ['numpy==2.5.3', 'onnxruntime==1.24.4'];
  await runUv(paths, uv, ['pip', 'install', '--python', paths.venvPython, ...packages], 30 * 60 * 1000);
  const marker: VenvMarker = { version: 1, provider, python: '3.12' };
  writeFileSync(paths.venvMarker, `${JSON.stringify(marker, null, 2)}\n`, 'utf8');
  const probe = await runProcess(paths.venvPython, ['-c', 'import numpy, onnxruntime; print(numpy.__version__, onnxruntime.__version__)'], {
    cwd: paths.asrRoot,
    timeoutMs: 60_000,
    env: { PYTHONUTF8: '1' },
  });
  if (probe.code !== 0) {
    logLine(paths, `venv probe failed: ${probe.stderr || probe.stdout}`);
    throw new HostError(ERROR_CODES.INTERNAL, `Python-окружение распознавания не импортирует numpy/onnxruntime: ${tail(probe.stderr || probe.stdout)}`);
  }
  logLine(paths, `asr venv ready (${provider}): ${probe.stdout.trim()}`);
}

async function provisionExportVenv(paths: RuntimePaths): Promise<void> {
  if (existsSync(paths.exportPython) && existsSync(paths.exportMarker)) return;
  const uv = await ensureUv(paths);
  await createVenv(paths, uv, paths.exportVenv);
  if (process.platform !== 'darwin') {
    await runUv(paths, uv, [
      'pip', 'install', '--python', paths.exportPython,
      '--default-index', 'https://download.pytorch.org/whl/cpu',
      'torch==2.10.0', 'torchaudio==2.10.0',
    ], 45 * 60 * 1000);
  } else {
    await runUv(paths, uv, ['pip', 'install', '--python', paths.exportPython, 'torch==2.10.0', 'torchaudio==2.10.0'], 45 * 60 * 1000);
  }
  await runUv(paths, uv, [
    'pip', 'install', '--python', paths.exportPython,
    'numpy==2.5.3', 'onnx==1.19.1', 'hydra-core==1.3.6', 'omegaconf==2.3.1',
    'soundfile==0.14.0', 'sentencepiece==0.2.2', 'tqdm==4.70.0', 'onnxruntime>=1.23,<1.24',
  ], 30 * 60 * 1000);
  writeFileSync(paths.exportMarker, `${JSON.stringify({ version: 1, torch: '2.10.0' }, null, 2)}\n`, 'utf8');
}

function findGigaamSource(root: string): string | null {
  const direct = join(root, 'gigaam', '__init__.py');
  if (existsSync(direct)) return root;
  try {
    for (const entry of readdirSync(root)) {
      const child = join(root, entry);
      try {
        if (statSync(child).isDirectory() && existsSync(join(child, 'gigaam', '__init__.py'))) return child;
      } catch {
        // ignore unreadable entries
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function ensureGigaamSource(paths: RuntimePaths): Promise<string> {
  const existing = findGigaamSource(paths.gigaamSource);
  if (existing !== null) return existing;
  const archive = join(paths.asrRoot, `gigaam-src${'.tar.gz'}`);
  await downloadFile(GIGAAM_ARCHIVE_URL, archive, `GigaAM source @${GIGAAM_COMMIT.slice(0, 7)}`, paths, 50_000);
  rmSync(paths.gigaamSource, { recursive: true, force: true });
  ensureDir(paths.gigaamSource);
  await extractArchive(archive, paths.gigaamSource, paths);
  try { unlinkSync(archive); } catch { /* ignore */ }
  const source = findGigaamSource(paths.gigaamSource);
  if (source === null) throw new HostError(ERROR_CODES.INTERNAL, 'в архиве GigaAM не найден пакет gigaam');
  return source;
}

async function provisionModels(paths: RuntimePaths, options: AsrRuntimeOptions, needFp16: boolean): Promise<void> {
  const pythonDir = pluginPythonDir(options.pythonDir);
  const exportScript = join(pythonDir, 'export_gigaam_v4.py');
  if (!existsSync(exportScript)) {
    throw new HostError(ERROR_CODES.INTERNAL, `скрипт экспорта GigaAM не найден: ${exportScript}`);
  }
  await provisionExportVenv(paths);
  const gigaamSource = await ensureGigaamSource(paths);
  const args = [
    exportScript,
    '--models', paths.models,
    '--cache', paths.exportCache,
    '--gigaam-src', gigaamSource,
    ...(needFp16 ? ['--fp16'] : []),
  ];
  logLine(paths, `export GigaAM-v4 ONNX (fp16=${needFp16}) ...`);
  const result = await runProcess(paths.exportPython, args, {
    cwd: paths.asrRoot,
    timeoutMs: 60 * 60 * 1000,
    maxBuffer: 32 * 1024 * 1024,
    env: {
      PYTHONPATH: gigaamSource,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      HF_HUB_DISABLE_TELEMETRY: '1',
      TORCH_HOME: join(paths.exportCache, 'torch'),
      XDG_CACHE_HOME: join(paths.exportCache, 'cache'),
    },
  });
  let parsed: { ok?: unknown } | null = null;
  try {
    const line = result.stdout.trim().split(/\r?\n/).filter((item) => item.trim() !== '').pop() ?? '';
    parsed = JSON.parse(line) as { ok?: unknown };
  } catch {
    parsed = null;
  }
  if (result.code !== 0 || parsed === null || parsed.ok !== true) {
    const detail = tail(result.stderr || result.stdout) || `код выхода ${result.code}`;
    logLine(paths, `export failed: ${detail}`);
    throw new HostError(
      ERROR_CODES.INTERNAL,
      `не удалось скачать/экспортировать модели GigaAM-v4: ${detail}. Журнал подготовки: ${paths.logFile}`,
    );
  }
  try {
    writeModelsManifest(paths.models, needFp16);
  } catch (error) {
    throw error instanceof HostError ? error : new HostError(ERROR_CODES.INTERNAL, `не удалось проверить модели GigaAM: ${errorText(error)}`);
  }
  if (!asrModelsReady(paths.models, needFp16)) {
    throw new HostError(ERROR_CODES.INTERNAL, `модели GigaAM экспортированы не полностью; журнал: ${paths.logFile}`);
  }
  logLine(paths, `models ready (fp16=${needFp16})`);
  // One-time build artifacts are not needed after a successful export.
  rmSync(paths.exportVenv, { recursive: true, force: true });
  rmSync(paths.exportCache, { recursive: true, force: true });
  rmSync(paths.gigaamSource, { recursive: true, force: true });
  rmSync(paths.uvCache, { recursive: true, force: true });
}

/**
 * Resolves the ASR interpreter and models. Explicit pythonPath/asrModelsPath
 * overrides are honored when present; otherwise everything is provisioned
 * under <dataDir>/runtime from public releases (single-flight per process).
 */
export async function ensureAsrRuntime(options: AsrRuntimeOptions): Promise<AsrRuntime> {
  const key = runtimeKey(options);
  const parts = runtimePartsReady(options);
  const paths = managedRuntimePaths(options.dataDir);
  const custom = customPaths(options);
  const ready = (): AsrRuntime => {
    const python = custom.python !== null && existsSync(custom.python)
      ? custom.python
      : paths.venvPython;
    const models = custom.models !== null && rawModelsReady(custom.models, parts.needFp16)
      ? custom.models
      : paths.models;
    return { python, models, provider: parts.provider, managed: custom.python === null || custom.models === null };
  };
  if (parts.ready) {
    rmSync(paths.uvCache, { recursive: true, force: true });
    statusByKey.delete(key);
    return ready();
  }
  const running = asrInFlight.get(key);
  if (running !== undefined) return running;
  const task = (async (): Promise<AsrRuntime> => {
    try {
      if (custom.models === null || !rawModelsReady(custom.models, parts.needFp16)) {
        statusByKey.set(key, { state: 'provisioning', stage: 'models' });
        logLine(paths, `provisioning ASR models (provider=${parts.provider}, fp16=${parts.needFp16})`);
        await provisionModels(paths, options, parts.needFp16);
      }
      if (custom.python === null || !existsSync(custom.python)) {
        statusByKey.set(key, { state: 'provisioning', stage: 'python' });
        logLine(paths, `provisioning ASR python (provider=${parts.provider})`);
        if (!asrVenvReady(paths, parts.provider)) await provisionRuntimeVenv(paths, parts.provider);
      }
      if (!runtimePartsReady(options).ready) {
        throw new HostError(ERROR_CODES.INTERNAL, `рантайм распознавания не готов после подготовки; журнал: ${paths.logFile}`);
      }
      rmSync(paths.uvCache, { recursive: true, force: true });
      statusByKey.delete(key);
      return ready();
    } catch (error) {
      statusByKey.set(key, { state: 'error', stage: 'failed', error: errorText(error) });
      logLine(paths, `provisioning failed: ${errorText(error)}`);
      if (error instanceof HostError) throw error;
      throw new HostError(ERROR_CODES.INTERNAL, `подготовка распознавания не удалась: ${errorText(error)}. Журнал: ${paths.logFile}`);
    }
  })();
  asrInFlight.set(key, task);
  try {
    return await task;
  } finally {
    asrInFlight.delete(key);
  }
}
