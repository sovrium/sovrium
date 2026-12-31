/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which DESIGN.md `design:review` judges a page against (`--app`).
 *
 * Impeccable's `detect` loads a `DESIGN.md` and `.impeccable/design.json`,
 * resolving upward from its working directory. Run from this repository, that
 * is the ROOT `DESIGN.md`, which is the operator console's: a template or any
 * other app scanned with `--url` was judged against the console's type ladder
 * and token names, and reported their absence as findings.
 *
 * So a `--url` scan now names its app. With `--app <config|template dir>`, the
 * app's own DESIGN.md and sidecar are rendered by `sovrium design-system
 * --format design-md` into a scratch directory, the repository's
 * `.impeccable/config.json` (its detector ignores) is copied beside them, and
 * `detect` runs with that directory as its working directory. Without `--app`,
 * `detect` runs with `--no-design-system`, which still applies the project
 * config, and the run says so once. A fixture scan keeps the repository root:
 * the reference apps are drawn on the engine's default, which is what the
 * console declares.
 */

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { spawn as runCommand } from '../lib/effect/command-service'

/** What a scanned target is, as far as choosing its design records goes. */
export type ScanTargetKind = 'fixture' | 'url'

/** How to run `impeccable detect` on one URL: its arguments, and its working directory. */
export interface DetectInvocation {
  readonly args: readonly string[]
  /** Absent: the repository root, whose `DESIGN.md` is the console's. */
  readonly cwd?: string
}

/** The line a `--url` run without `--app` prints once. */
export const NO_DESIGN_SYSTEM_NOTICE =
  'Notice: --url without --app scans with --no-design-system, so no DESIGN.md judges the page. ' +
  "Pass --app <config|template dir> to judge it against that app's own."

/**
 * The `detect` invocation for one scanned URL. `designDir` is the directory
 * holding the scanned app's rendered DESIGN.md, when `--app` named one.
 */
export const detectInvocation = (
  target: ScanTargetKind,
  designDir: string | undefined,
  url: string
): DetectInvocation => {
  if (target === 'fixture') return { args: ['detect', '--json', url] }
  if (designDir === undefined) return { args: ['detect', '--json', '--no-design-system', url] }
  return { args: ['detect', '--json', url], cwd: designDir }
}

/** The file names a config is looked for under, in a directory `--app` names. */
export const APP_CONFIG_NAMES: readonly string[] = ['app.ts', 'app.yaml', 'app.yml', 'app.json']

/**
 * The config file `--app` names: the path itself when it is a file, else the
 * first of {@link APP_CONFIG_NAMES} inside it. `undefined` when neither exists.
 */
export const appConfigFileOf = (
  path: string,
  probe: { readonly isFile: (path: string) => boolean; readonly isDir: (path: string) => boolean }
): string | undefined => {
  if (probe.isFile(path)) return path
  if (!probe.isDir(path)) return undefined
  return APP_CONFIG_NAMES.map((name) => join(path, name)).find((file) => probe.isFile(file))
}

/** A `--app` the review could not turn into design records. */
export class DesignRecordsError extends Data.TaggedError('DesignRecordsError')<{
  readonly message: string
}> {}

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile()
const isDir = (path: string): boolean => existsSync(path) && statSync(path).isDirectory()

/** The repository's Impeccable config: the detector ignores every scan keeps. */
const PROJECT_CONFIG = resolve('.impeccable', 'config.json')

/** Rendering one app's records is a config decode plus a few writes; a minute is a hang. */
const RENDER_TIMEOUT_MS = 60_000

/**
 * A scratch directory holding `app`'s DESIGN.md, its sidecar and the project's
 * Impeccable config, removed when the enclosing scope closes. The `sovrium-`
 * prefix is the one the Temp Directory Prefix gate expects.
 */
export const acquireDesignRecords = (app: string) =>
  Effect.gen(function* () {
    const config = appConfigFileOf(resolve(app), { isFile, isDir })
    if (config === undefined) {
      return yield* new DesignRecordsError({
        message: `--app ${app}: no config there (expected a file, or a directory holding one of ${APP_CONFIG_NAMES.join(', ')})`,
      })
    }
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => mkdtempSync(join(tmpdir(), 'sovrium-dsr-ds-'))),
      (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true }))
    )
    yield* runCommand(
      [
        'bun',
        'run',
        'src/cli/index.ts',
        'design-system',
        config,
        '--format',
        'design-md',
        '--output',
        join(dir, 'DESIGN.md'),
      ],
      { timeout: RENDER_TIMEOUT_MS }
    )
    yield* Effect.sync(() => {
      mkdirSync(join(dir, '.impeccable'), { recursive: true })
      if (isFile(PROJECT_CONFIG))
        copyFileSync(PROJECT_CONFIG, join(dir, '.impeccable', 'config.json'))
    })
    return dir
  })
