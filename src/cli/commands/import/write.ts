/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import --write` — writing a planned migration, and nothing else
 * (ADR-022 A14, bound 4).
 *
 * - **A YAML config** gains each new entry in the file the layout gives it, and
 *   one line at the end of its key's list: every other byte — comments, quoting,
 *   order — stays where it was. A JSON config holds the entry itself, and keeps
 *   its other keys and layout. The files are judged together as `sovrium
 *   validate` judges them, then written all or none.
 * - **A TypeScript config is never edited**: each entry goes to a sidecar
 *   (`tables/<name>.table.json`, `automations/<name>.automation.json`,
 *   `pages/<name>.page.json` laid out as a page import lays it out, …) and
 *   the report prints the import lines to paste.
 * - **Library connections** are written as `sovrium library add` writes them:
 *   a fragment under `library/connection/`, wired by one `$ref`, its env names
 *   appended to `.env.example` (`write-library.ts`).
 * - **Seed files** go to `seed/import/`, attachments to `seed/import/assets/`,
 *   and `seed/import/` is added to `.gitignore`: they hold the operator's real
 *   records, which have no place in a repository.
 *
 * Every file is written through a temp file and a rename, and only when its
 * bytes change: a re-run of the same import writes nothing.
 */

import { copyFile, mkdir, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { refuse } from '@/cli/commands/app-prelude'
import { landConfigWrites } from '@/cli/commands/config-parts-write'
import { displayFile } from '@/cli/commands/design-system/import-ref-owners'
import { writeAtomically } from '@/cli/commands/design-system/import-write'
import { planEnvExample } from '@/cli/commands/library/add-env'
import { renderYamlFragment } from '@/cli/commands/library/wire'
import {
  SEED_IMPORT_DIR,
  renderSeedJsonl,
  type SeedAssetCopy,
  type SeedPlan,
} from '@/domain/models/import/seed-emission-service'
import { isSnapshotFilePath } from '@/domain/models/import/snapshot-manifest'
import { plannedConfigWrites } from './config-patch'
import {
  fragmentImportLines,
  fragmentWrites,
  planLibraryFragments,
  type LibraryWrite,
} from './write-library'
import { writeSidecars } from './write-sidecars'
import type { ConfigAdditions } from './plan'
import type { MatchFiles } from './plan-match'
import type { RootFormat } from '@/cli/commands/library/add-config'
import type { ImportReport } from '@/domain/models/import/import-report'

type Written = NonNullable<ImportReport['written']>

/** What one file write did. */
interface FileOutcome {
  readonly path: string
  readonly changed: boolean
}

/** Write `content` unless the file already holds exactly it. */
export const writeIfChanged = async (path: string, content: string): Promise<FileOutcome> => {
  const file = Bun.file(path)
  const previous = (await file.exists()) ? await file.text() : undefined
  if (previous === content) return { path, changed: false }
  await mkdir(dirname(path), { recursive: true })
  await writeAtomically(path, content)
  return { path, changed: true }
}

/** Add an entry to the project `.gitignore`, creating it when missing. */
export const ensureGitignored = async (
  projectRoot: string,
  entry: string
): Promise<FileOutcome & { readonly added: boolean }> => {
  const path = join(projectRoot, '.gitignore')
  const file = Bun.file(path)
  const text = (await file.exists()) ? await file.text() : ''
  const lines = new Set(text.split(/\r?\n/).map((line) => line.trim()))
  if (lines.has(entry) || lines.has(entry.replace(/\/$/, '')))
    return { path, changed: false, added: false }
  const body = text === '' || text.endsWith('\n') ? text : `${text}\n`
  const written = await writeIfChanged(path, `${body}${entry}\n`)
  return { ...written, added: true }
}

/** Where the attachments come from: the snapshot's `assets/`, or bytes read from an export file. */
interface AssetSource {
  readonly snapshotRoot: string | undefined
  readonly assetBytes: ReadonlyMap<string, Uint8Array> | undefined
}

/**
 * Copy one attachment to its place under `seed/import/assets/`, unless it is
 * already there. Only a snapshot `assets/` file is ever copied: a reference the
 * source's data spelled with a path of its own is refused, so no file outside
 * the snapshot reaches the seed folder.
 */
const writeAsset = async (projectRoot: string, asset: SeedAssetCopy, from: AssetSource) => {
  const target = join(projectRoot, SEED_IMPORT_DIR, 'assets', asset.to)
  if (!isSnapshotFilePath(asset.from) || !asset.from.startsWith('assets/')) {
    return refuse(
      'Error: The snapshot names an attachment outside its assets/ folder, so nothing was written.\n\n' +
        '  Fetch the snapshot again with `sovrium import fetch`.'
    )
  }
  const bytes = from.assetBytes?.get(asset.from)
  if ((from.snapshotRoot === undefined && bytes === undefined) || (await Bun.file(target).exists()))
    return { path: target, changed: false }
  await mkdir(dirname(target), { recursive: true })
  if (bytes === undefined) await copyFile(join(from.snapshotRoot ?? '', asset.from), target)
  else await Bun.write(target, bytes)
  return { path: target, changed: true }
}

/** Write the seed files, the users file and the attachments under `seed/import/`. */
const writeSeed = async (projectRoot: string, seed: SeedPlan, from: AssetSource) => {
  const files = await Promise.all(
    seed.files.map((file) =>
      writeIfChanged(
        join(projectRoot, file.path),
        file.format === 'jsonl'
          ? renderSeedJsonl(file)
          : renderYamlFragment([], { mergeOn: file.mergeOn, records: file.records })
      )
    )
  )
  const users =
    seed.users.length === 0
      ? []
      : [
          await writeIfChanged(
            join(projectRoot, SEED_IMPORT_DIR, 'users.yaml'),
            renderYamlFragment([], {
              // No password either way: an invited person sets one on accepting, an unclaimed one by a reset.
              users: seed.users.map((user) => ({
                ...user,
                role: 'member',
                ...(user.invited === true ? {} : { unclaimed: true }),
              })),
            })
          ),
        ]
  const assets = await Promise.all(seed.assets.map((asset) => writeAsset(projectRoot, asset, from)))
  return { files, users, assets }
}

/** What the config half of an import writes. */
interface ConfigHalf {
  readonly additions: ConfigAdditions
  readonly library: LibraryWrite | undefined
  /** The files whose tables an import adds to, by absolute path. */
  readonly texts: ReadonlyMap<string, string>
}

/**
 * Refuse, before a dry run reports, whatever writing the config would refuse:
 * the preview and `--write` answer the same. Writes nothing.
 */
export const checkConfigHalf = async (
  configPath: string,
  format: RootFormat,
  { additions, library, texts }: ConfigHalf
): Promise<void> => {
  const fragments = await planLibraryFragments(configPath, format, library)
  if (format !== 'typescript')
    await plannedConfigWrites(configPath, additions, { fragments, texts })
}

/**
 * The config half: the files the config gains or changes and the library
 * fragments, all of them or none; or sidecars beside a TypeScript config, whose
 * import lines are printed.
 */
const writeConfigHalf = async (
  configPath: string,
  format: RootFormat,
  { additions, library, texts }: ConfigHalf
): Promise<
  Pick<Written, 'sidecars' | 'importLines'> & {
    /** Every file of the config, the sidecars apart: they are named by themselves. */
    readonly outcomes: readonly FileOutcome[]
    readonly sidecarOutcomes?: readonly FileOutcome[]
  }
> => {
  const fragments = await planLibraryFragments(configPath, format, library)
  if (format === 'typescript') {
    const { outcomes: sidecarOutcomes, ...sidecars } = await writeSidecars(
      configPath,
      additions,
      writeIfChanged
    )
    const written = await Promise.all(
      (await fragmentWrites(fragments)).map(async ({ path, after }) =>
        writeIfChanged(path, after ?? '')
      )
    )
    return {
      ...sidecars,
      importLines: [...fragmentImportLines(fragments), ...sidecars.importLines],
      outcomes: written,
      sidecarOutcomes,
    }
  }
  const writes = await plannedConfigWrites(configPath, additions, { fragments, texts })
  await landConfigWrites(configPath, writes)
  return {
    sidecars: [],
    importLines: [],
    outcomes: writes.map(({ path }) => ({ path, changed: true })),
  }
}

/** The files `outcomes` changed as the report names them: the config's root apart from the others. */
const filesWritten = (
  configPath: string,
  outcomes: readonly FileOutcome[]
): Pick<Written, 'config' | 'files'> => {
  const root = resolve(configPath)
  const changed = outcomes.filter((outcome) => outcome.changed).map(({ path }) => resolve(path))
  const files = changed.filter((path) => path !== root).map((path) => displayFile(root, path))
  return {
    ...(changed.includes(root) ? { config: basename(root) } : {}),
    ...(files.length === 0 ? {} : { files }),
  }
}

/** The `.env.example` names of the connections written, appended as `library add` appends them. */
const writeEnvExample = async (
  configPath: string,
  names: readonly string[]
): Promise<readonly FileOutcome[]> => {
  const plan = await planEnvExample(configPath, names)
  return plan.text === undefined ? [] : [await writeIfChanged(plan.path, plan.text)]
}

/** The data half: seed files, accounts, attachments, and the `.gitignore` line. */
const writeSeedHalf = async (
  projectRoot: string,
  seed: SeedPlan | undefined,
  from: AssetSource
): Promise<
  Pick<Written, 'seedFiles' | 'assets' | 'gitignore'> & {
    readonly outcomes: readonly FileOutcome[]
  }
> => {
  if (seed === undefined) return { seedFiles: [], assets: 0, gitignore: [], outcomes: [] }
  const written = await writeSeed(projectRoot, seed, from)
  const gitignore = await ensureGitignored(projectRoot, `${SEED_IMPORT_DIR}/`)
  return {
    seedFiles: seed.files.map((file) => file.path),
    assets: written.assets.length,
    gitignore: gitignore.added ? [`${SEED_IMPORT_DIR}/`] : [],
    outcomes: [...written.files, ...written.users, ...written.assets, gitignore],
  }
}

/** Write a planned migration; returns the report's `written` section. */
export const writeMigration = async (input: {
  readonly configPath: string
  readonly format: RootFormat
  readonly additions: ConfigAdditions
  readonly seed: SeedPlan | undefined
  readonly snapshotRoot: string | undefined
  /** Attachment bytes read from inside the export file, by asset path. */
  readonly assetBytes?: ReadonlyMap<string, Uint8Array>
  /** The library connections the automations use, written as `library add` writes them. */
  readonly library?: LibraryWrite
  /** The env names of every connection written, for `.env.example`. */
  readonly envNames?: readonly string[]
  /** An import into the app's own tables: the files it edits, and the seed files it replaces. */
  readonly match?: Pick<MatchFiles, 'texts' | 'replaced'>
}): Promise<Omit<Written, 'applied'>> => {
  const {
    outcomes: written,
    sidecarOutcomes = [],
    ...config
  } = await writeConfigHalf(input.configPath, input.format, {
    additions: input.additions,
    library: input.library,
    texts: input.match?.texts ?? new Map(),
  })
  // A table's records in the other format, from an earlier import, are in the file written below.
  await Promise.all(
    (input.match?.replaced ?? []).map((path) =>
      rm(join(dirname(input.configPath), path), { force: true })
    )
  )
  const envOutcomes = await writeEnvExample(input.configPath, input.envNames ?? [])
  const configOutcomes = [...written, ...envOutcomes]
  const { outcomes: seedOutcomes, ...seed } = await writeSeedHalf(
    dirname(input.configPath),
    input.seed,
    { snapshotRoot: input.snapshotRoot, assetBytes: input.assetBytes }
  )
  return {
    ...filesWritten(input.configPath, configOutcomes),
    ...config,
    ...seed,
    unchanged: [...configOutcomes, ...sidecarOutcomes, ...seedOutcomes].every(
      (outcome) => !outcome.changed
    ),
  }
}
