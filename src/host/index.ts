/**
 * Host entry of the Video Editor plugin (`@madteacher/dsh-video-editor`).
 *
 * Working local editor: per-project enablement state, the VideoEditorEngine
 * (import, GigaAM transcript, cuts, subtitles, ffmpeg render, frames), HTTP
 * routes for the Client tab and media, the `/video_editor` slash command,
 * the `video_*` agent tools, the per-agent capability gate (tools/prompt/skill
 * only in enabled projects), and the selection bridge (UI -> agent.inject).
 *
 * Deliberately imports no `@deepseek-ai/*` packages: the DSH/Cordis context is
 * typed structurally, so the bundle has no runtime dependencies beyond Node.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AgentGate } from './gate.js';
import { ProjectRegistry } from './registry.js';
import { registerCommands } from './commands.js';
import { registerRoutes } from './routes.js';
import { VideoEditorService } from './service.js';
import { createVideoTools } from './tools.js';
import { VideoEditorEngine, type EditorOptions } from './editor.js';

export const name = 'video-editor';

/** Host services the plugin needs; every one is shipped by the DSH desktop/web profile. */
export const inject = ['tools', 'agents', 'commands', 'workspaceRegistry', 'systemPrompt', 'skills'];

export interface PluginConfig {
  /** Optional data directory override (state.json lives here). */
  readonly dataDir?: string;
  /** Optional ffmpeg/ffprobe overrides; by default PATH and the WinGet build are probed. */
  readonly ffmpegPath?: string;
  readonly ffprobePath?: string;
  /** Optional existing Python executable with numpy + onnxruntime; by default the plugin provisions its own under <dataDir>/runtime. */
  readonly pythonPath?: string;
  /** Optional existing GigaAM models directory; by default the plugin downloads/exports models into <dataDir>/runtime. */
  readonly asrModelsPath?: string;
  /** ONNX Runtime provider for GigaAM: auto, dml or cpu (default cpu). */
  readonly asrProvider?: 'auto' | 'dml' | 'cpu';
}

/** Resolves the plugin data directory: config override, env override, profile dir, or home fallback. */
export function resolveDataDir(config: unknown): string {
  if (typeof config === 'object' && config !== null) {
    const dir = (config as { dataDir?: unknown }).dataDir;
    if (typeof dir === 'string' && dir.trim() !== '') return dir.trim();
  }
  const envDir = process.env.DSH_VIDEO_EDITOR_DATA_DIR;
  if (typeof envDir === 'string' && envDir.trim() !== '') return envDir.trim();
  const profileDir = process.env.DSH_PROFILE_DIR;
  if (typeof profileDir === 'string' && profileDir.trim() !== '') return join(profileDir.trim(), 'plugin-data', 'video-editor');
  return join(homedir(), '.dsh-video-editor');
}

export function apply(ctx: unknown, rawConfig: unknown = {}): void {
  const host = ctx as Parameters<typeof createVideoTools>[0] & {
    workspaceRegistry?: unknown;
    agents?: unknown;
  };
  const dataDir = resolveDataDir(rawConfig);
  const config = (typeof rawConfig === 'object' && rawConfig !== null ? rawConfig : {}) as Record<string, unknown>;
  const text = (key: string): string | undefined => {
    const value = config[key];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  };
  const provider = config.asrProvider;
  const ffmpegOverride: EditorOptions['ffmpeg'] = {
    ...(text('ffmpegPath') !== undefined ? { ffmpegPath: text('ffmpegPath') } : {}),
    ...(text('ffprobePath') !== undefined ? { ffprobePath: text('ffprobePath') } : {}),
  };
  const editorOptions: EditorOptions = {
    dataDir,
    ...(ffmpegOverride !== undefined ? { ffmpeg: ffmpegOverride } : {}),
    ...(text('pythonPath') !== undefined ? { pythonPath: text('pythonPath') } : {}),
    ...(text('asrModelsPath') !== undefined ? { asrModelsPath: text('asrModelsPath') } : {}),
    ...(provider === 'auto' || provider === 'dml' || provider === 'cpu' ? { asrProvider: provider } : {}),
  };
  const editor = new VideoEditorEngine(editorOptions);
  const registry = new ProjectRegistry(join(dataDir, 'state.json'));
  const service = new VideoEditorService(registry);
  // Tool definitions are created once; each enabled agent receives them on its
  // own scoped context, so other projects have no `video_*` tools at all.
  const tools = createVideoTools(host, service, editor);
  const gate = new AgentGate(host as never, service, tools);

  registerCommands(ctx, host, service, gate);
  registerRoutes(ctx, service, gate, editor);
  gate.install();
  gate.syncAll();
  // First load on a clean machine: fetch/build the plugin's private runtime
  // (ffmpeg, managed CPython, GigaAM models) in the background. Every
  // operation also awaits the same single-flight preparation on demand.
  if (process.env.DSH_VIDEO_EDITOR_AUTO_PROVISION !== '0') {
    void editor.warmup().catch((error: unknown) => {
      console.warn(`[video-editor] фоновая подготовка рантайма не удалась: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
}
