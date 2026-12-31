/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which process writes the run's shared generic stylesheet.
 *
 * `specs/global-setup.ts` compiles the app-free default stylesheet once and
 * every test server receives it as `SOVRIUM_CSS_FILE`. A server serves that
 * file only when its first line carries the stamp the server computes itself,
 * and the stamp covers the compile PATH: source compiles through PostCSS with a
 * safelist scanned off disk, the compiled binary compiles native-free with a
 * safelist baked at build time. A file written from source is therefore
 * refused, correctly, by every server running from the binary, and each one
 * recompiles Tailwind at boot and says so in its output.
 *
 * So under `SOVRIUM_E2E_BINARY` the binary writes the file itself, through the
 * harness-only `SOVRIUM_E2E_PRECOMPILE_CSS` seam
 * (`src/cli/runtime/precompile-generic-css.ts`). That variable goes into the
 * child's env COPY only, never onto `process.env`: every server inherits
 * `process.env`, and a server seeing it would write the file and exit.
 */

/** Mirrors `PRECOMPILE_GENERIC_CSS_ENV` in the engine; a unit test holds them equal. */
export const PRECOMPILE_CSS_ENV = 'SOVRIUM_E2E_PRECOMPILE_CSS'

/** An `execFileSync` call: the executable, its argv, and the env to give it. */
export interface PrecompileCommand {
  readonly file: string
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv
}

/** The from-source compile, stamped exactly as `sovrium build` stamps its file. */
const sourceScript = (cssPath: string): string =>
  `
      import { Effect } from 'effect';
      import { compileCSSRaw } from './src/infrastructure/css/compiler';
      import { stampPrecompiledCSS } from './src/infrastructure/css/cache/css-cache-service';
      import { precompiledStampOf } from './src/infrastructure/css/versioned-css-path';
      const compiled = await Effect.runPromise(compileCSSRaw());
      await Bun.write('${cssPath}', stampPrecompiledCSS(compiled.css, precompiledStampOf()));
      console.log(compiled.css.length);
    `.replace(/\n/g, ' ')

/**
 * The command that writes the generic stylesheet to `cssPath`.
 *
 * `binary` is the compiled binary global setup has ALREADY verified fresh
 * (`SOVRIUM_E2E_BINARY_VERIFIED`), or `undefined` to compile from source with
 * `bun -e` (which must run with the repository root as its cwd). The returned
 * env is a fresh object; `env` is never mutated.
 */
export function precompileCommand(
  cssPath: string,
  binary: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): PrecompileCommand {
  if (binary === undefined || binary === '') {
    return { file: 'bun', args: ['-e', sourceScript(cssPath)], env: { ...env } }
  }
  return { file: binary, args: [], env: { ...env, [PRECOMPILE_CSS_ENV]: cssPath } }
}
