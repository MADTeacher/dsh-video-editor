/**
 * Root ESM entry of the Video Editor host plugin.
 *
 * The DSH Loader imports this file (`exports["."]`). The actual plugin code is
 * the self-contained esbuild bundle in `dist/host/index.js`, built from
 * `src/host/index.ts` by `npm run build`.
 */
export { apply, inject, name } from './dist/host/index.js';
