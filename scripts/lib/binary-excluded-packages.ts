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
 * - `[internal ref]` leaves each one, and the subtree
 *   reached only through it, out of the production closure, so the licence
 *   payload the binary ships attributes what the binary actually carries.
 *
 * `@tailwindcss/oxide-wasm32-wasi` is oxide's WebAssembly fallback. Since
 * tailwindcss 4.3.4 it no longer declares `cpu: ["wasm32"]`, so it installs on
 * every platform, and `bun build --compile` then followed oxide's guarded
 * `require('@tailwindcss/oxide-wasm32-wasi')` and embedded the loader, its
 * bundled emnapi runtime and the 1.7 MB `.wasm`: +2,955,648 B on darwin-arm64,
 * measured 2026-11-24. None of it can run there: the binary compiles CSS on the
 * native-free path (`src/infrastructure/css/compiler.ts`, the `isCompiled`
 * branch) and never reaches `@tailwindcss/postcss` or oxide. Left external,
 * the require fails inside oxide's `try`, as it did before 4.3.4. Before 4.3.4
 * the licence walk already left it out, as a per-platform package whose family
 * package (`@tailwindcss/oxide`) carries the Tailwind notice.
 */
export const BUNDLE_EXCLUDED_PACKAGES: readonly string[] = ['@tailwindcss/oxide-wasm32-wasi']
