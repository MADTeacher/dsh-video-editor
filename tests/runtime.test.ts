import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findManagedFfmpeg, resolveFfmpeg } from '../src/host/ffmpeg.js';
import {
  asrModelsReady,
  asrRuntimeStatus,
  ensureAsrRuntime,
  ensureFfmpeg,
  managedRuntimePaths,
  rawModelsReady,
  resolvedAsrProvider,
  MODEL_FILES,
  type ModelsManifest,
} from '../src/host/runtime.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ve-runtime-'));
  dirs.push(dir);
  return dir;
}

function writeFile(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function writeModels(modelsDir: string, files: readonly string[] = [MODEL_FILES.config, MODEL_FILES.vad, MODEL_FILES.fp32]): ModelsManifest {
  const sizes: Record<string, number> = {};
  for (const relative of files) {
    writeFile(join(modelsDir, relative), `model:${relative}`);
    sizes[relative] = Buffer.byteLength(`model:${relative}`);
  }
  const manifest: ModelsManifest = { version: 1, files: sizes, createdAt: '2026-12-31T00:00:00.000Z' };
  writeFile(join(modelsDir, '.ve-models.json'), JSON.stringify(manifest));
  return manifest;
}

function fakeReadyAsr(dataDir: string): void {
  const paths = managedRuntimePaths(dataDir);
  writeFile(paths.venvPython, 'fake-python');
  writeFile(paths.venvMarker, JSON.stringify({ version: 1, provider: 'cpu', python: '3.12' }));
  writeModels(paths.models);
}

describe('managed runtime resolution (no network)', () => {
  it('validates GigaAM models against the export manifest', () => {
    const dir = tempDir();
    const models = join(dir, 'models');
    mkdirSync(models, { recursive: true });
    expect(asrModelsReady(models, false)).toBe(false);

    const files = [MODEL_FILES.config, MODEL_FILES.vad, MODEL_FILES.fp32];
    const manifest = writeModels(models, files);
    expect(asrModelsReady(models, false)).toBe(true);
    expect(asrModelsReady(models, true)).toBe(false);

    // Any size mismatch (truncated/corrupted file) invalidates readiness.
    writeFile(join(models, MODEL_FILES.fp32), 'short');
    expect(asrModelsReady(models, false)).toBe(false);
    rmSync(join(models, MODEL_FILES.fp32));
    expect(asrModelsReady(models, false)).toBe(false);

    writeModels(models, [...files, MODEL_FILES.fp16]);
    expect(asrModelsReady(models, true)).toBe(true);
    expect(manifest.files[MODEL_FILES.config]).toBeGreaterThan(0);
  });

  it('checks a user-supplied models directory by size thresholds', () => {
    const dir = tempDir();
    const models = join(dir, 'custom-models');
    mkdirSync(models, { recursive: true });
    const tiny = { config: 1, vad: 1, fp32: 1, fp16: 1 };
    expect(rawModelsReady(models, false, tiny)).toBe(false);
    for (const relative of [MODEL_FILES.config, MODEL_FILES.vad, MODEL_FILES.fp32]) {
      writeFile(join(models, relative), 'x');
    }
    expect(rawModelsReady(models, false, tiny)).toBe(true);
    expect(rawModelsReady(models, true, tiny)).toBe(false);
    writeFile(join(models, MODEL_FILES.fp16), 'x');
    expect(rawModelsReady(models, true, tiny)).toBe(true);
  });

  it('prefers the managed ffmpeg pair and ensureFfmpeg returns it without downloads', async () => {
    const dir = tempDir();
    const exe = process.platform === 'win32' ? '.exe' : '';
    const root = join(dir, 'runtime', 'ffmpeg', 'build', 'bin');
    writeFile(join(root, `ffmpeg${exe}`), 'fake-ffmpeg');
    writeFile(join(root, `ffprobe${exe}`), 'fake-ffprobe');
    const managed = findManagedFfmpeg(dir);
    expect(managed).toEqual({ ffmpeg: join(root, `ffmpeg${exe}`), ffprobe: join(root, `ffprobe${exe}`) });

    const saved = { ffmpeg: process.env.DSH_VIDEO_EDITOR_FFMPEG, path: process.env.FFMPEG_PATH };
    delete process.env.DSH_VIDEO_EDITOR_FFMPEG;
    delete process.env.FFMPEG_PATH;
    try {
      expect(resolveFfmpeg({ dataDir: dir })).toEqual(managed);
      expect(await ensureFfmpeg(dir, {})).toEqual(managed);
    } finally {
      if (saved.ffmpeg !== undefined) process.env.DSH_VIDEO_EDITOR_FFMPEG = saved.ffmpeg;
      if (saved.path !== undefined) process.env.FFMPEG_PATH = saved.path;
    }
  });

  it('reports not_installed then ready for a prepared managed ASR runtime and resolves it without network', async () => {
    const dir = tempDir();
    const options = { dataDir: dir, asrProvider: 'cpu' as const };
    expect(asrRuntimeStatus(options).state).toBe('not_installed');

    // Incomplete runtime (models only) is not ready.
    const paths = managedRuntimePaths(dir);
    writeModels(paths.models);
    expect(asrRuntimeStatus(options).state).toBe('not_installed');

    fakeReadyAsr(dir);
    expect(asrRuntimeStatus(options)).toMatchObject({ state: 'ready', provider: 'cpu' });
    const runtime = await ensureAsrRuntime(options);
    expect(runtime).toEqual({ python: paths.venvPython, models: paths.models, provider: 'cpu', managed: true });

    // A DML-ready request does not accept the CPU manifest (fp16 file absent).
    if (process.platform === 'win32') {
      expect(asrRuntimeStatus({ dataDir: dir, asrProvider: 'dml' }).state).toBe('not_installed');
    }
  });

  it('maps auto/dml/cpu providers per platform', () => {
    expect(resolvedAsrProvider('cpu')).toBe('cpu');
    expect(resolvedAsrProvider('auto')).toBe('cpu');
    if (process.platform === 'win32') {
      expect(resolvedAsrProvider('dml')).toBe('dml');
    } else {
      expect(() => resolvedAsrProvider('dml')).toThrowError(/только в Windows/);
    }
  });
});
