/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whole packages the compiled binary never bundles, although they install as
 * production dependencies. One list, read by both sides of the rule:
 *
 * - `scripts/build/binary-native-addons.ts` passes each name as an
 *   `--external` to `bun build --compile` and refuses an artefact that carries
 *   one anyway;
 * - `scripts/lib/third-party-licenses.ts` leaves each one, and the subtree
 *   reached only through it, out of the production closure, so the licence
 *   payload the binary ships attributes what the binary actually carries.
 *
 * `@tailwindcss/oxide-wasm32-wasi` is oxide's WebAssembly fallback. It declares
 * no `cpu`, so it installs on every platform, and `bun build --compile` would
 * follow oxide's guarded `require('@tailwindcss/oxide-wasm32-wasi')` and embed
 * the loader, its bundled emnapi runtime and the `.wasm`: about 3 MB. None of
 * it can run there: the binary compiles CSS on the native-free path
 * (`src/infrastructure/css/compiler.ts`, the `isCompiled` branch) and never
 * reaches `@tailwindcss/postcss` or oxide. Left external, the require fails
 * inside oxide's `try`. The family package (`@tailwindcss/oxide`) carries the
 * Tailwind notice.
 */
export const BUNDLE_EXCLUDED_PACKAGES: readonly string[] = ['@tailwindcss/oxide-wasm32-wasi']
