#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run test:desktop:bundle`: the `@desktop-bundle` tier (ADR-015 A1).
 *
 * The tier launches the BUILT desktop app and drives its real windows, which a
 * mocked panel spec cannot do: the app pane is a native webview beside the
 * panel, the engine and the builder are the real ones, several windows are
 * real windows. The driver is the shell's own `scripted-ui` mode
 * (`desktop/src-tauri/src/scripted_ui.rs`), compiled only into the bundle this
 * script builds, never into a shipped one.
 *
 * Usage:
 *   bun run test:desktop:bundle --build        # build the scripted bundle, then run the tier
 *   bun run test:desktop:bundle                # run the tier on the bundle already built
 *   bun run test:desktop:bundle -- <spec file> # one file of `specs/desktop/bundle/`
 *   bun run test:desktop:bundle --build-only   # build, run nothing
 *   ... --show                                 # keep the windows visible (for a person watching)
 *   ... --allow-stale                          # run a bundle older than the tree (never in CI)
 *   ... --exe <path>                           # a bundle built elsewhere
 *
 * The build (`--build`): the engine binary (`build:binary:ensure`), staged as
 * the sidecar in place of whatever was staged (`desktop:check` stages a
 * placeholder), then `tauri build --debug --features scripted-ui` with the
 * platform's bundle (`app` on macOS, `appimage` on Linux; on Windows the
 * built executable itself, its installer being a follow-up). A stamp of the
 * desktop tree and the engine's inputs is written beside it, and a run on a
 * bundle whose stamp no longer matches the tree is refused: a stale bundle
 * would report on code that is not the code under test.
 *
 * Every scripted build is also a positive control for the shipped-artefact
 * scan (`scripts/build/smoke-desktop-app.ts`): before it is stamped, the scan
 * runs on what was just built and must recognise every scripted mark in it.
 * A scan that would let this build through fails the build here, so the check
 * every release relies on is proven to fire on each run of the tier.
 *
 * The run goes through `scripts/dev/e2e-run.ts` (the caffeinated wrapper) with
 * `playwright.desktop-bundle.config.ts`, one worker (the scripted build has ONE
 * single-instance lock, so two of its apps cannot run at once), and the
 * global setup skipped (the tier needs no database, mail or object store).
 *
 * Exit codes: the Playwright run's, 2 for a refusal (no bundle, stale bundle,
 * unknown OS).
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Effect from 'effect/Effect'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { computeBinaryInputFingerprint } from '../build/binary-build-stamp'
import {
  SCRIPTED_UI_MARKERS,
  scriptedUiMarkersIn,
  scriptedUiRefusal,
  shellCandidates,
} from '../build/smoke-desktop-app'
import { listDirSync } from '../lib/drift/walk'
import { CommandServiceLive, spawn } from '../lib/effect/command-service'

/** The files directly in `dir` (absolute, sorted), or none when it does not exist. */
const filesIn = (dir: string): readonly string[] =>
  existsSync(dir) ? listDirSync({ root: dir }) : []

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const TARGET = join(ROOT, 'desktop', 'src-tauri', 'target', 'debug')
const SPEC_DIR = join(ROOT, 'specs', 'desktop', 'bundle')

/** The stamp written beside the bundle by `--build`. */
export const STAMP_PATH = join(TARGET, 'bundle', 'scripted-ui-stamp.json')

/** The exit code of a refusal, distinct from a red run. */
export const EXIT_REFUSED = 2

/** What the command line asked for. */
export interface BundleRunArgs {
  readonly build: boolean
  readonly buildOnly: boolean
  readonly show: boolean
  readonly allowStale: boolean
  readonly exe: string | undefined
  readonly specs: readonly string[]
  readonly passthrough: readonly string[]
}

/** Parse the command line (a leading `--`, as `bun run x -- …` passes it, is dropped). */
export const parseBundleRunArgs = (argv: readonly string[]): BundleRunArgs => {
  const args = argv[0] === '--' ? argv.slice(1) : argv
  const exeAt = args.indexOf('--exe')
  const exe = exeAt >= 0 ? args[exeAt + 1] : undefined
  const own = new Set(['--build', '--build-only', '--show', '--allow-stale', '--exe', '--'])
  const rest = args.filter((arg, index) => !own.has(arg) && !(exeAt >= 0 && index === exeAt + 1))
  return {
    build: args.includes('--build') || args.includes('--build-only'),
    buildOnly: args.includes('--build-only'),
    show: args.includes('--show'),
    allowStale: args.includes('--allow-stale'),
    exe,
    specs: rest.filter((arg) => arg.endsWith('.spec.ts')),
    passthrough: rest.filter((arg) => !arg.endsWith('.spec.ts')),
  }
}

/** The scripted bundle's shell executable, per OS. */
export const defaultExe = (
  platform: NodeJS.Platform,
  target: string = TARGET
): string | undefined => {
  if (platform === 'darwin') {
    return join(
      target,
      'bundle',
      'macos',
      'Sovrium Scripted.app',
      'Contents',
      'MacOS',
      'sovrium-desktop'
    )
  }
  if (platform === 'linux') {
    const dir = join(target, 'bundle', 'appimage')
    return filesIn(dir).find((file) => file.endsWith('.AppImage'))
  }
  if (platform === 'win32') return join(target, 'sovrium-desktop.exe')
  return undefined
}

/** The `tauri build --bundles` value per OS (`undefined`: no bundle, the executable itself). */
export const bundleKind = (platform: NodeJS.Platform): string | undefined =>
  platform === 'darwin' ? 'app' : platform === 'linux' ? 'appimage' : undefined

/**
 * The files of a scripted build the positive control scans: the app's
 * executable and `Info.plist` on macOS; elsewhere the shell executable the
 * build produced (an AppImage is compressed, so the executable it wraps is
 * the one read).
 */
export const controlFiles = (
  platform: NodeJS.Platform,
  target: string = TARGET
): readonly string[] => {
  if (platform === 'darwin') {
    const exe = defaultExe(platform, target)
    return exe === undefined ? [] : shellCandidates(exe)
  }
  return [join(target, `sovrium-desktop${platform === 'win32' ? '.exe' : ''}`)]
}

/**
 * Why the shipped-artefact scan failed its positive control on a scripted
 * build, or `undefined` when it refused that build as it must: it has to find
 * every scripted mark across the build's files, and refuse its executable.
 */
export const positiveControlProblem = (
  files: readonly { readonly path: string; readonly bytes: Uint8Array }[]
): string | undefined => {
  const [exe] = files
  if (exe === undefined) return 'no file of the scripted build was found to scan'
  const found = new Set(files.flatMap((file) => scriptedUiMarkersIn(file.bytes)))
  const missing = SCRIPTED_UI_MARKERS.filter((marker) => !found.has(marker))
  if (missing.length > 0) {
    return (
      `the shipped-artefact scan does not recognise this scripted build (${missing.join(', ')} ` +
      'not found): fix scripts/build/smoke-desktop-app.ts before anything ships'
    )
  }
  return scriptedUiRefusal(exe.path, exe.bytes) === undefined
    ? `the shipped-artefact scan lets the scripted executable ${exe.path} through`
    : undefined
}

/** Every spec file of the tier, repo-relative, in a stable order. */
export const tierSpecs = (dir: string = SPEC_DIR): readonly string[] =>
  filesIn(dir)
    .filter((file) => file.endsWith('.spec.ts'))
    .map((file) => relative(ROOT, file))

const git = (args: readonly string[]) =>
  spawn(['git', '-C', ROOT, ...args], { throwOnError: false, timeout: 60_000 }).pipe(
    Effect.map((result) => result.stdout)
  )

/**
 * What the bundle was built from: every file of the desktop tree that git
 * does not ignore (tracked or not), by path and CONTENT as it stands on disk,
 * plus the engine's build inputs. Content only, so committing or staging the
 * very same files leaves the stamp valid.
 */
export const treeFingerprint = Effect.gen(function* () {
  const files = (yield* git([
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    'desktop',
  ]))
    .split('\n')
    .filter((line) => line !== '')
    .toSorted()
  const hash = createHash('sha256')
  for (const file of new Set(files)) {
    const path = join(ROOT, file)
    // A tracked file deleted on disk still counts: as absent.
    hash
      .update(file)
      .update('\0')
      .update(existsSync(path) ? readFileSync(path) : '')
      .update('\0')
  }
  hash.update(computeBinaryInputFingerprint())
  return hash.digest('hex')
})

const run = (command: readonly string[], env?: Record<string, string>) =>
  spawn(command, {
    cwd: ROOT,
    inherit: true,
    throwOnError: false,
    timeout: 60 * 60_000,
    ...(env === undefined ? {} : { env }),
  }).pipe(Effect.map((result) => result.exitCode))

/** Build the scripted bundle and stamp it. Answers the exit code of the first failing step. */
const build = Effect.gen(function* () {
  const kind = bundleKind(process.platform)
  const exeSuffix = process.platform === 'win32' ? '.exe' : ''
  const ensure = yield* run(['bun', 'run', 'build:binary:ensure'])
  if (ensure !== 0) return ensure
  // `desktop:check` stages a placeholder and the stager leaves any staged file
  // alone: the engine is re-staged from the binary just ensured, every time.
  const staged = filesIn(join(ROOT, 'desktop', 'src-tauri')).filter((file) =>
    /^sovrium-[a-z0-9_]+-[a-z0-9_-]+(?:\.exe)?$/.test(basename(file))
  )
  for (const file of staged) rmSync(file, { force: true })
  const stage = yield* run([
    'bun',
    'run',
    'scripts/build/stage-desktop-sidecar.ts',
    '--from',
    `./sovrium${exeSuffix}`,
  ])
  if (stage !== 0) return stage
  const bundled = yield* run([
    'bun',
    'run',
    '--cwd',
    'desktop',
    'tauri',
    'build',
    '--debug',
    '--features',
    'scripted-ui',
    ...(kind === undefined ? ['--no-bundle'] : ['--bundles', kind]),
  ])
  if (bundled !== 0) return bundled
  const control = positiveControlProblem(
    controlFiles(process.platform)
      .filter((path) => existsSync(path))
      .map((path) => ({ path, bytes: readFileSync(path) }))
  )
  if (control !== undefined) {
    printStderr(`test:desktop:bundle: positive control failed: ${control}`)
    return 1
  }
  printLine('test:desktop:bundle: the shipped-artefact scan refuses this scripted build')
  const fingerprint = yield* treeFingerprint
  writeFileSync(
    STAMP_PATH,
    `${JSON.stringify({ fingerprint, builtAt: new Date().toISOString() }, null, 2)}\n`
  )
  return 0
})

/** Why the bundle may not be run as it stands, or `undefined`. */
const refusal = (args: BundleRunArgs, exe: string | undefined) =>
  Effect.gen(function* () {
    if (exe === undefined) return `no scripted bundle is defined for ${process.platform}`
    if (!existsSync(exe)) {
      return `no scripted bundle at ${exe}: run \`bun run test:desktop:bundle --build\``
    }
    if (args.exe !== undefined || args.allowStale) return undefined
    if (!existsSync(STAMP_PATH)) {
      return 'the bundle carries no build stamp: rebuild it with `--build`'
    }
    const stamp = JSON.parse(readFileSync(STAMP_PATH, 'utf8')) as { fingerprint?: string }
    const now = yield* treeFingerprint
    return stamp.fingerprint === now
      ? undefined
      : 'the bundle is older than the tree (desktop/ or the engine changed): rebuild it with `--build`'
  })

const main = Effect.gen(function* () {
  const args = parseBundleRunArgs(process.argv.slice(2))
  if (args.build) {
    const code = yield* build
    if (code !== 0) return code
    if (args.buildOnly) return 0
  }
  const exe = args.exe ?? defaultExe(process.platform)
  const refused = yield* refusal(args, exe)
  if (refused !== undefined) {
    printStderr(`test:desktop:bundle: refused: ${refused}`)
    return EXIT_REFUSED
  }
  const specs = args.specs.length > 0 ? args.specs : tierSpecs()
  if (specs.length === 0) {
    printStderr('test:desktop:bundle: refused: no spec under specs/desktop/bundle/')
    return EXIT_REFUSED
  }
  printLine(`test:desktop:bundle: ${exe} — ${specs.length} spec file(s)`)
  return yield* run(
    [
      'bun',
      'run',
      'scripts/dev/e2e-run.ts',
      '--',
      '--config=playwright.desktop-bundle.config.ts',
      '--workers=1',
      ...args.passthrough,
      ...specs,
    ],
    {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined
        )
      ),
      SOVRIUM_DESKTOP_BUNDLE_TIER: '1',
      SOVRIUM_DESKTOP_BUNDLE_EXE: exe ?? '',
      ...(args.show ? { SOVRIUM_DESKTOP_BUNDLE_SHOW: '1' } : {}),
    }
  )
})

if (import.meta.main) {
  const code = await Effect.runPromise(main.pipe(Effect.provide(CommandServiceLive)))
  process.exit(code)
}
