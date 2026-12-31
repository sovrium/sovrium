/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run's WHOLE-CORPUS stylesheet: every class the engine's recipes and
 * renderers hold (`BUILTIN_CSS_CANDIDATES`), compiled native-free over the
 * default design, written once by `specs/global-setup.ts` and named by
 * `TEST_FULL_CORPUS_CSS_PATH`.
 *
 * It is a REFERENCE, never served: the stylesheet an app would get if the
 * per-app narrowing (ADR-059) sent it everything. A spec weighing what an app
 * is served reads it to say "less than the full stylesheet", and to check that
 * every class a page draws which the full stylesheet styles is styled in what
 * the app was served. `TEST_PRECOMPILED_CSS_PATH` cannot stand in for it: that
 * file is the app-free generic compile, CORE alone.
 *
 * Compiled from source in a child `bun -e` (repository root as cwd), as the
 * generic stylesheet is, so the Playwright process never loads the engine.
 * Non-fatal: on failure the variable stays unset and a spec reading it says so.
 */

import { execFileSync } from 'node:child_process'
import { rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** The variable naming the file, read by specs. */
export const FULL_CORPUS_CSS_ENV = 'TEST_FULL_CORPUS_CSS_PATH'

/** The child script: compile the whole built-in candidate set over the default source. */
const script = (cssPath: string): string =>
  `
      import { BUILTIN_CSS_CANDIDATES } from './src/infrastructure/css/generated-css-assets.generated';
      import { compileCandidates, sourceCssFor } from './scripts/lib/css-attribution-compile';
      const css = await compileCandidates(await sourceCssFor(undefined), BUILTIN_CSS_CANDIDATES);
      await Bun.write(${JSON.stringify(cssPath)}, css);
    `.replace(/\n/g, ' ')

/**
 * Write the whole-corpus stylesheet and set {@link FULL_CORPUS_CSS_ENV} on
 * `process.env` so every worker inherits it. Returns the path, or `undefined`
 * (with a warning) when the compile failed or wrote nothing.
 */
export function writeFullCorpusCss(): string | undefined {
  const cssPath = join(tmpdir(), `sovrium-test-full-corpus-css-${process.pid}.css`)
  rmSync(cssPath, { force: true })
  try {
    execFileSync('bun', ['-e', script(cssPath)], {
      encoding: 'utf-8',
      timeout: 60_000,
      cwd: process.cwd(),
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const { size } = statSync(cssPath)
    if (size === 0) throw new Error(`empty file at ${cssPath}`)
    process.env[FULL_CORPUS_CSS_ENV] = cssPath
    console.log(`Whole-corpus CSS (reference): ${(size / 1024).toFixed(1)} KB`)
    return cssPath
  } catch (error) {
    const stderr =
      error instanceof Error && 'stderr' in error && error.stderr
        ? `\nstderr: ${String(error.stderr).trim()}`
        : ''
    console.warn(
      'Whole-corpus CSS compile failed (non-fatal):',
      error instanceof Error ? error.message : error,
      stderr
    )
    return undefined
  }
}

/** Remove the run's whole-corpus stylesheet, if one was written. */
export function cleanupFullCorpusCss(): void {
  const cssPath = process.env[FULL_CORPUS_CSS_ENV]
  if (cssPath !== undefined && cssPath !== '') rmSync(cssPath, { force: true })
}
