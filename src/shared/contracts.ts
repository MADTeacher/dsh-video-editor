/**
 * Shared contracts between the Host plugin, the Client tab, and the tests.
 * No DSH or React imports here: plain types and small constants only.
 */

/** JSON-serializable value. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** Stable error envelope returned by tools and UI commands (never a stack trace). */
export interface ErrorEnvelope {
  readonly ok: false;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: Readonly<Record<string, unknown>>;
  };
}

/** Successful envelope: `ok: true` plus payload fields. */
export type OkEnvelope<T extends Record<string, unknown> = Record<string, unknown>> = { readonly ok: true } & T;

/** Unified result of a tool/command. */
export type Envelope<T extends Record<string, unknown> = Record<string, unknown>> = OkEnvelope<T> | ErrorEnvelope;

/** One project (DSH workspace) for which the plugin is enabled. Presence in the registry means enabled. */
export interface ProjectRecord {
  readonly workspaceId: string;
  readonly path: string;
  readonly title: string;
  readonly enabledAt: string;
}

/** Project facts resolved for one session from the DSH workspace registry. */
export interface ProjectInfo {
  readonly workspaceId: string;
  readonly path: string;
  readonly title: string;
}

/** One selection sent by the user from the Video Editor tab into the agent context. */
export interface SelectionEnvelope {
  readonly sessionId: string;
  readonly at: number;
  /** UI-provided structured selection: words, time range, cut, frame, … */
  readonly data: Record<string, JsonValue>;
}

/** Agent tool names owned by this plugin. */
export const VIDEO_TOOL_NAMES = [
  'video_state',
  'video_guide',
  'video_selection_get',
  'video_import',
  'video_transcribe',
  'video_transcript_import',
  'video_cut',
  'video_style',
  'video_render',
  'video_frames',
  'video_project',
  'video_history',
] as const;

export type VideoToolName = (typeof VIDEO_TOOL_NAMES)[number];

/** UI command names accepted by POST /video-editor/ui. */
export const UI_COMMANDS = [
  'state',
  'project_enable',
  'project_disable',
  'workspace_enable',
  'workspace_disable',
  'selection_set',
  'import',
  'cut_add',
  'cut_update',
  'cut_remove',
  'cut_clear',
  'cut_suggest',
  'style_set',
  'undo',
  'redo',
  'project_rename',
  'project_delete',
  'transcribe',
  'render',
] as const;

export type UiCommandName = (typeof UI_COMMANDS)[number];

/** HTTP route paths registered on DSH `webServer` (no trailing slash: DSH prefix routes match without it). */
export const ROUTES = {
  projects: '/video-editor/projects',
  ui: '/video-editor/ui',
  editor: '/video-editor/editor',
  media: '/video-editor/media',
  stream: '/video-editor/stream',
  upload: '/video-editor/upload',
} as const;
