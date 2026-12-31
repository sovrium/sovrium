/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator console's Claude Design reference — how it is produced, and how
 * a committed copy is compared with a fresh one.
 *
 * `src/admin/design/` holds three GENERATED folders (`eslint/layout.ts`, `admin`),
 * all produced from ONE pinned export:
 *
 * | Committed folder                  | Produced from the bundle export by        |
 * |-----------------------------------|-------------------------------------------|
 * | `src/admin/design/design-system/` | copying `adapters/claude-design/project/` |
 * | `src/admin/design/canvas/`        | copying `adapters/claude-design/canvas/`  |
 * | `src/admin/design/prototype/`     | the prototype transform over that canvas  |
 *
 * The prototype transform (`scripts/lib/console-prototype/`) turns each exported
 * board into an interactive one without touching a stamped node, so the
 * prototype imports back as the canvas it came from. Its index has a record for
 * the design system it is drawn in, with the address and version of a published
 * copy. The committed index holds `null` for both: the address of a copy someone
 * publishes belongs in that copy, never in these folders. Every regeneration
 * reads the record back ({@link publishedDesignSystem}) rather than taking flags,
 * because the drift check rebuilds the prototype too and has to rebuild it with
 * the same values.
 *
 * `design-system/` holds the PROJECT rather than a `project/` folder of one:
 * the console's own manual tells a designer to "publish the `project/` folder as
 * a Design System", so the committed folder IS that design system, and an
 * intermediate directory would hold nothing else. The export's adapter folder is
 * checked to hold exactly those two children, so a third one the export starts
 * writing is a refusal, never a silent omission.
 *
 * Two importers: `scripts/dev/console-design-export.ts` (`bun run design:console`,
 * which writes the folders) and `scripts/drift/check-console-design-reference.ts`
 * (which compares them). Both produce the folders through {@link generateConsoleDesign},
 * so the check cannot judge the folders against a different command than the
 * one that wrote them.
 *
 * ## The export is pinned to one instant
 *
 * The bundle carries a clock: the analytics boards (links, link detail, pages)
 * resolve their page `window` into concrete `from`/`to` instants at render time,
 * so two exports a second apart differ in three canvas boards and their page
 * twins. `SOVRIUM_DEV_CLOCK` is the engine's own seam for exactly this (the
 * instant a development server answers "now" at), so the export runs under
 * {@link CONSOLE_DESIGN_EXPORT_CLOCK} and is byte-identical run to run.
 *
 * ## ...and to one engine version
 *
 * The console's shell prints `$app.engineVersion`, so an unpinned export carries
 * the `package.json` version as literal text in every board drawing the shell. A
 * release bump would then make every committed board differ from what the config
 * draws, and the import would refuse them with `TEMPLATE_EDIT_OUT_OF_SCOPE`. The
 * CLI runs here under the same define a compiled binary is stamped with
 * (`--define=__SOVRIUM_VERSION__`, read by
 * `src/infrastructure/process/version.ts`), set to
 * {@link CONSOLE_DESIGN_ENGINE_VERSION}, so a release changes no board. No release
 * step regenerates them, and none has to. Anything reading these folders back runs
 * through {@link designCliCommand}, or it compares against the real version.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Data, Effect } from 'effect'
import {
  SOVRIUM_PLATFORM_SSO_CLIENT_ID_VAR,
  SOVRIUM_PLATFORM_SSO_CLIENT_SECRET_VAR,
  SOVRIUM_PLATFORM_SSO_ISSUER_VAR,
  isPlatformSsoVariable,
} from '@/domain/models/process-env/platform-sso'
import { buildPrototype, consoleStrings } from './console-prototype/build'
import {
  CONSOLE_DESIGN_ROOT,
  REPO_ROOT,
  listDirSync,
  listSubdirsSync,
  walkSync,
} from './drift/walk'
import { CommandServiceLive, getExtendedEnv, spawn } from './effect/command-service'
import { posixRelative } from './posix-path'

/** The console config the reference is exported from. */
export const CONSOLE_APP_PATH = 'src/admin/app.ts'

/** The bundle's Claude Design adapter folder, relative to the export root. */
export const CLAUDE_DESIGN_ADAPTER = 'adapters/claude-design'

/**
 * The instant the export renders at. Any fixed value works; a past one keeps
 * every resolved window plainly a sample rather than a reading of today.
 */
export const CONSOLE_DESIGN_EXPORT_CLOCK = '2026-01-01T00:00:00Z'

/**
 * The engine version every export and read-back of the reference renders at. As
 * with the clock, a fixed value that is plainly a sample: the boards draw the
 * shell, they do not report a release.
 */
export const CONSOLE_DESIGN_ENGINE_VERSION = '0.0.0'

/**
 * The published copy of the design system a prototype names: its address and its
 * version, both `null` when it names none.
 */
export interface PublishedDesignSystem {
  readonly artifact: string | null
  readonly version: string | null
}

/**
 * The published copy the committed prototype names, read back from its own index
 * by every regeneration. The committed index names none, so both fields are
 * `null`.
 */
export const publishedDesignSystem = (root: string = REPO_ROOT): PublishedDesignSystem => {
  const index = join(root, CONSOLE_DESIGN_ROOT, 'prototype', 'project', 'canvas.json')
  const { designSystems } = JSON.parse(readFileSync(index, 'utf8')) as {
    readonly designSystems?: readonly PublishedDesignSystem[]
  }
  const named = designSystems?.[0]
  if (named === undefined) throw new Error(`${index} has no \`designSystems\` record`)
  return { artifact: named.artifact, version: named.version }
}

/** Every generated folder under {@link CONSOLE_DESIGN_ROOT}, in the order they are written. */
export const GENERATED_FOLDERS: readonly string[] = ['design-system', 'canvas', 'prototype']

/** One adapter-copied folder: where it is committed, and which adapter child fills it. */
export interface SyncedFolder {
  /** Directory under {@link CONSOLE_DESIGN_ROOT}. */
  readonly target: string
  /** Directory under {@link CLAUDE_DESIGN_ADAPTER}. */
  readonly source: string
}

/** The generated folders, in the order they are written and reported. */
export const SYNCED_FOLDERS: readonly SyncedFolder[] = [
  { target: 'design-system', source: 'project' },
  { target: 'canvas', source: 'canvas' },
]

/** The argv of a `sovrium design-system` run from source, at the pinned engine version. */
export const designCliCommand = (args: readonly string[]): readonly string[] => [
  'bun',
  'run',
  `--define=__SOVRIUM_VERSION__=${JSON.stringify(CONSOLE_DESIGN_ENGINE_VERSION)}`,
  'src/cli/index.ts',
  'design-system',
  ...args,
]

/** The argv of the export, writing a bundle into `outDir`. */
export const exportCommand = (outDir: string): readonly string[] =>
  designCliCommand([CONSOLE_APP_PATH, '--format', 'bundle', '--pages', '--output', outDir])

/**
 * The platform sign-in every export and read-back of the reference is drawn
 * with: stand-ins, never real values (an `.invalid` issuer resolves nowhere).
 * The reference describes the Cloud-hosted console, whose sign-in page keeps
 * its "Sign in with Sovrium Cloud" form only while these are set (DEC-1581 A1).
 */
export const CONSOLE_DESIGN_PLATFORM_SSO: Readonly<Record<string, string>> = {
  [SOVRIUM_PLATFORM_SSO_ISSUER_VAR]: 'https://cloud.sovrium.invalid',
  [SOVRIUM_PLATFORM_SSO_CLIENT_ID_VAR]: 'console-design-reference',
  [SOVRIUM_PLATFORM_SSO_CLIENT_SECRET_VAR]: 'console-design-reference',
}

/**
 * The environment of every export and read-back of the reference: the
 * caller's, with the clock and the platform sign-in pinned. A
 * `NODE_ENV=production` is dropped because the engine refuses
 * `SOVRIUM_DEV_CLOCK` under it, and an export is never a production run. Every
 * platform sign-in variable the caller holds is dropped first, so the
 * developer's shell never changes what the boards draw.
 */
export const exportEnv = (
  env: Readonly<Record<string, string | undefined>>
): Readonly<Record<string, string>> => {
  const { NODE_ENV, ...rest } = env
  const kept = Object.fromEntries(
    Object.entries(rest).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !isPlatformSsoVariable(entry[0])
    )
  )
  return {
    ...kept,
    ...(NODE_ENV === undefined || NODE_ENV === 'production' ? {} : { NODE_ENV }),
    SOVRIUM_DEV_CLOCK: CONSOLE_DESIGN_EXPORT_CLOCK,
    ...CONSOLE_DESIGN_PLATFORM_SSO,
  }
}

/**
 * Why the adapter folder cannot be copied, or `undefined` when it holds exactly
 * the {@link SYNCED_FOLDERS} sources and no loose file.
 */
export const adapterShapeProblem = (
  subdirs: readonly string[],
  files: readonly string[]
): string | undefined => {
  const expected = SYNCED_FOLDERS.map((folder) => folder.source).toSorted()
  const actual = [...subdirs].toSorted()
  if (files.length > 0) {
    return `${CLAUDE_DESIGN_ADAPTER}/ holds loose file(s) no committed folder receives: ${files.toSorted().join(', ')}.`
  }
  if (actual.join('\n') !== expected.join('\n')) {
    return `${CLAUDE_DESIGN_ADAPTER}/ holds {${actual.join(', ')}}, but the reference copies exactly {${expected.join(', ')}}.`
  }
  return undefined
}

/**
 * Why the reference could not be produced: the export did not run, exited
 * non-zero, wrote an unexpected adapter folder, or the prototype build threw.
 * `message` is the sentence a caller prints; `cause` keeps the original failure.
 */
export class ConsoleDesignReferenceError extends Data.TaggedError('ConsoleDesignReferenceError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

/** How long the export may take; it takes a few seconds. */
const EXPORT_TIMEOUT_MS = 180_000

/**
 * Run the bundle export into `outDir` and return the absolute path of its
 * Claude Design adapter folder, checked for shape.
 */
export const exportConsoleDesign = (
  outDir: string
): Effect.Effect<string, ConsoleDesignReferenceError> =>
  spawn(exportCommand(outDir), {
    cwd: REPO_ROOT,
    env: { ...exportEnv(getExtendedEnv()) },
    timeout: EXPORT_TIMEOUT_MS,
    throwOnError: false,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new ConsoleDesignReferenceError({
          message: `the export could not run: ${String(cause)}`,
          cause,
        })
    ),
    Effect.flatMap((result) => {
      if (result.exitCode !== 0) {
        return Effect.fail(
          new ConsoleDesignReferenceError({
            message: `\`${exportCommand('<dir>').join(' ')}\` exited ${result.exitCode}:\n${`${result.stdout}\n${result.stderr}`.trim()}`,
          })
        )
      }
      const adapter = join(outDir, CLAUDE_DESIGN_ADAPTER)
      if (!existsSync(adapter)) {
        return Effect.fail(
          new ConsoleDesignReferenceError({
            message: `the export wrote no ${CLAUDE_DESIGN_ADAPTER}/ folder.`,
          })
        )
      }
      const problem = adapterShapeProblem(
        listSubdirsSync(adapter).map((dir) => basename(dir)),
        listDirSync({ root: adapter }).map((file) => basename(file))
      )
      return problem === undefined
        ? Effect.succeed(adapter)
        : Effect.fail(new ConsoleDesignReferenceError({ message: problem }))
    }),
    Effect.provide(CommandServiceLive)
  )

/** Every file under `root`, keyed by its POSIX path relative to `root`, to its sha256. */
export const hashTree = (root: string): ReadonlyMap<string, string> =>
  new Map(
    (existsSync(root) ? walkSync({ root }) : []).map((file) => [
      posixRelative(root, file),
      createHash('sha256').update(readFileSync(file)).digest('hex'),
    ])
  )

/** How a committed tree differs from a fresh one, as sorted relative paths. */
export interface TreeDiff {
  /** In the fresh export, absent from the committed folder. */
  readonly added: readonly string[]
  /** Committed, but no longer exported. */
  readonly removed: readonly string[]
  /** In both, with different bytes. */
  readonly changed: readonly string[]
}

/** Compare a committed tree's hashes with a fresh export's. */
export const diffTrees = (
  committed: ReadonlyMap<string, string>,
  fresh: ReadonlyMap<string, string>
): TreeDiff => ({
  added: [...fresh.keys()].filter((path) => !committed.has(path)).toSorted(),
  removed: [...committed.keys()].filter((path) => !fresh.has(path)).toSorted(),
  changed: [...fresh.keys()]
    .filter((path) => committed.has(path) && committed.get(path) !== fresh.get(path))
    .toSorted(),
})

/** Whether a {@link TreeDiff} holds no difference. */
export const isEmptyDiff = (diff: TreeDiff): boolean =>
  diff.added.length === 0 && diff.removed.length === 0 && diff.changed.length === 0

/** The absolute path of a committed generated folder, by its name in {@link GENERATED_FOLDERS}. */
export const committedFolder = (target: string, root: string = REPO_ROOT): string =>
  join(root, CONSOLE_DESIGN_ROOT, target)

/**
 * Produce all of {@link GENERATED_FOLDERS} under `scratch` from one pinned
 * export, and return each folder's fresh absolute path keyed by its name.
 */
export const generateConsoleDesign = (
  scratch: string
): Effect.Effect<ReadonlyMap<string, string>, ConsoleDesignReferenceError> =>
  exportConsoleDesign(join(scratch, 'bundle')).pipe(
    Effect.flatMap((adapter) =>
      Effect.tryPromise({
        try: async () => {
          const prototype = join(scratch, 'prototype')
          const published = publishedDesignSystem()
          await buildPrototype({
            bundle: join(scratch, 'bundle'),
            out: prototype,
            strings: consoleStrings(),
            dsArtifact: published.artifact,
            dsVersion: published.version,
            clock: CONSOLE_DESIGN_EXPORT_CLOCK,
          })
          return new Map<string, string>([
            ...SYNCED_FOLDERS.map(
              (folder) => [folder.target, join(adapter, folder.source)] as const
            ),
            ['prototype', prototype],
          ])
        },
        catch: (cause) =>
          new ConsoleDesignReferenceError({
            message: `the prototype could not be built: ${cause instanceof Error ? cause.message : String(cause)}`,
            cause,
          }),
      })
    )
  )
