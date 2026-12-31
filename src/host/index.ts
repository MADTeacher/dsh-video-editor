/**
 * Host entry of the Video Editor plugin (`@madteacher/dsh-video-editor`).
 *
 * Phase 0 scaffold: per-project enablement state, HTTP routes for the Client
 * tab, the `/video_editor` slash command, the `video_*` agent tools, the
 * per-agent capability gate (tools/prompt/skill only in enabled projects), and
 * the selection bridge (UI selection -> agent.inject -> video_selection_get).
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

export const name = 'video-editor';

/** Host services the plugin needs; every one is shipped by the DSH desktop/web profile. */
export const inject = ['tools', 'agents', 'commands', 'workspaceRegistry', 'systemPrompt', 'skills'];

export interface PluginConfig {
  /** Optional data directory override (state.json lives here). */
  readonly dataDir?: string;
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
  const registry = new ProjectRegistry(join(dataDir, 'state.json'));
  const service = new VideoEditorService(registry);
  // Tool definitions are created once; each enabled agent receives them on its
  // own scoped context, so other projects have no `video_*` tools at all.
  const tools = createVideoTools(host, service);
  const gate = new AgentGate(host as never, service, tools);

  registerCommands(ctx, host, service, gate);
  registerRoutes(ctx, service, gate);
  gate.install();
  gate.syncAll();
}
