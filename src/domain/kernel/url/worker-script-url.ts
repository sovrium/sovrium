/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a worker's script is, from source and inside the compiled binary.
 *
 * `bun build --compile` bundles the module that starts a worker into the CLI's
 * own chunk, whose `import.meta.url` is `<root>/<outfile>`, and embeds the
 * worker under its path from `src/` (`scripts/build/build-binary.ts`,
 * `compileEntryRoot`). So a worker sits beside its module in the source tree,
 * and at that path below the root in the binary.
 */

/**
 * Bun's root for the modules of a compiled binary, as a `file:` URL spells it:
 * `file:///$bunfs/` on POSIX, `file:///B:/%7EBUN/` on Windows, where Bun
 * percent-encodes the `~` of `B:\~BUN\`. The unencoded spelling is the same
 * address, and a drive letter has no case. Paths, which are never encoded, are
 * `isBunfsPath`'s (`infrastructure/process/package-paths.ts`).
 */
const COMPILED_ROOT_URL = /^file:\/\/\/(?:\$bunfs|[Bb]:\/(?:~|%7[Ee])BUN)\//

/**
 * The script a worker starts from: `besideModule` in the source tree,
 * `pathFromSrc` below the root of the compiled binary. `moduleUrl` is the
 * `import.meta.url` of the module that starts the worker.
 */
export const workerScriptUrl = (
  moduleUrl: string,
  besideModule: Readonly<URL>,
  pathFromSrc: string
): Readonly<URL> =>
  COMPILED_ROOT_URL.test(moduleUrl) ? new URL(`./${pathFromSrc}`, moduleUrl) : besideModule
