/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run writes at the end: each run folder's `manifest.json` and
 * `index.md`, rebuilt from every shot record in the folder (so a campaign over
 * several invocations shares one index), both formatted through the Prettier
 * API so the quality run never finds them dirty.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { printJournal } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT, walkSync } from '../../../lib/drift/walk'
import { spawn } from '../../../lib/effect/command-service'
import { formatText } from '../../../lib/format'
import { exploreTotalsOf, type PageBehaviour } from './explore-record'
import {
  fingerprintsOf,
  homeHostOf,
  layoutManifest,
  parseManifestHead,
  type LayoutFile,
} from './manifest-layout'
import { renderBehaviour } from './render-behaviour'
import { renderHostIndex, renderIndex, renderMainIndex, type DiffBase } from './render-index'
import {
  buildManifest,
  latestById,
  parseShotRecord,
  type BehaviourManifest,
  type HostEntry,
  type ManifestHeader,
  type ShotRecord,
} from './shot-record'

export class RunError extends Data.TaggedError('RunError')<{ readonly message: string }> {}

export const fail = (cause: unknown): RunError =>
  new RunError({ message: cause instanceof Error ? cause.message : String(cause) })

/**
 * Write a text file through the repository's formatter (`bun fmt`, ADR-049), so
 * it lands exactly as the Format gate wants it. Kept promise-shaped for its
 * callers; the formatting itself is one synchronous `bun fmt` run.
 */
export const writeFormatted = (file: string, text: string): Promise<void> =>
  Promise.resolve().then(() => writeFileSync(file, formatText(text, file)))

const readRecords = (folderAbs: string): readonly ShotRecord[] => {
  const root = join(folderAbs, 'captures')
  if (!existsSync(root)) return []
  return latestById(
    walkSync({ root, filter: (p) => p.endsWith('.shot.json') }).map((file) => ({
      record: parseShotRecord(readFileSync(file, 'utf8'), file),
      mtimeMs: statSync(file).mtimeMs,
    }))
  )
}

/** Every host a run folder holds records of, by name — a plan must cover them all. */
export const recordHostsIn = (folder: string): Effect.Effect<readonly string[], RunError> =>
  Effect.try({
    try: () => [...new Set(readRecords(join(REPO_ROOT, folder)).map((r) => r.host))].toSorted(),
    catch: fail,
  })

/** The explore records of a run folder (`behaviour/*.json`), when it has any. */
const readBehaviourPages = (
  folderAbs: string
): readonly { readonly file: string; readonly page: PageBehaviour }[] => {
  const root = join(folderAbs, 'behaviour')
  if (!existsSync(root)) return []
  return walkSync({ root, extensions: ['.json'] }).map((file) => ({
    file,
    page: JSON.parse(readFileSync(file, 'utf8')) as PageBehaviour,
  }))
}

/**
 * The index files for one folder: a single `index.md` when it holds one host,
 * else `index.md` (header, every host's tallies and summaries, the home host's
 * grids) plus `index/<host>.md` per other host.
 */
const indexFiles = (
  manifest: BehaviourManifest,
  diffAgainst: DiffBase | undefined
): readonly LayoutFile[] => {
  const options = diffAgainst === undefined ? {} : { diffAgainst }
  const hostNames = [...new Set(manifest.shots.map((s) => s.host))].toSorted()
  const home = homeHostOf(hostNames)
  if (home === undefined || hostNames.length < 2)
    return [{ path: 'index.md', text: renderIndex(manifest, options) }]
  const others = hostNames.filter((h) => h !== home)
  return [
    ...others.map((host) => ({
      path: `index/${host}.md`,
      text: renderHostIndex(manifest, host, options),
    })),
    {
      path: 'index.md',
      text: renderMainIndex(
        manifest,
        { home, hostIndexes: others.map((h) => `index/${h}.md`) },
        options
      ),
    },
  ]
}

/** Remove the part files of a previous layout that this one no longer writes. */
const removeStale = (abs: string, written: ReadonlySet<string>): number =>
  [
    ['manifest', '.json'],
    ['index', '.md'],
  ].reduce((removed, [dir = '', ext = '']) => {
    const root = join(abs, dir)
    if (!existsSync(root)) return removed
    const stale = readdirSync(root).filter(
      (name) => name.endsWith(ext) && !written.has(`${dir}/${name}`)
    )
    for (const name of stale) rmSync(join(root, name))
    if (readdirSync(root).length === 0) rmSync(root, { recursive: true })
    return removed + stale.length
  }, 0)

/** Rebuild one run folder's manifest and index from every record in it. */
export const writeRunFolder = (
  folder: string,
  header: Omit<ManifestHeader, 'folder'>,
  hosts: readonly HostEntry[],
  diffAgainst: DiffBase | undefined,
  extend: (manifest: BehaviourManifest) => BehaviourManifest = (m) => m,
  orphanReason?: (record: ShotRecord) => string | undefined
): Effect.Effect<BehaviourManifest, RunError> =>
  Effect.tryPromise({
    try: async () => {
      const abs = join(REPO_ROOT, folder)
      const all = readRecords(abs)
      const reasons = new Map<string, number>()
      const records = all.filter((record) => {
        const reason = orphanReason?.(record)
        if (reason !== undefined) reasons.set(reason, (reasons.get(reason) ?? 0) + 1)
        return reason === undefined
      })
      if (reasons.size > 0)
        printJournal(
          'behaviour',
          `${folder}: ${String(all.length - records.length)} orphaned record(s) ignored — ${[
            ...reasons,
          ]
            .map(([reason, n]) => `${reason}: ${String(n)}`)
            .join(', ')}`
        )
      const present = new Set(records.map((r) => r.host))
      const explored = readBehaviourPages(abs)
      const built = buildManifest(
        { ...header, folder },
        hosts.filter((h) => present.has(h.host)),
        records
      )
      const manifest = extend(
        explored.length === 0
          ? built
          : { ...built, explore: exploreTotalsOf(explored.map((e) => e.page)) }
      )
      for (const { file, page } of explored)
        await writeFormatted(file, `${JSON.stringify(page, null, 2)}\n`)
      if (explored.length > 0)
        await writeFormatted(
          join(abs, 'behaviour.md'),
          renderBehaviour({ folder, runId: header.runId, pages: explored.map((e) => e.page) })
        )
      const files = [...layoutManifest(manifest), ...indexFiles(manifest, diffAgainst)]
      for (const file of files) {
        const target = join(abs, file.path)
        mkdirSync(dirname(target), { recursive: true })
        await writeFormatted(target, file.text)
      }
      const removed = removeStale(abs, new Set(files.map((f) => f.path)))
      if (removed > 0)
        printJournal('behaviour', `${folder}: ${String(removed)} stale part file(s) removed`)
      printJournal(
        'behaviour',
        `${folder}: ${String(manifest.totals.shots)} shot(s), ${String(manifest.totals.invalid)} invalid, ` +
          `${String(manifest.totals.degraded)} not captured, ${String(manifest.totals.rateLimited)} 429s`
      )
      return manifest
    },
    catch: fail,
  })

/** The engine the corpus was taken on: HEAD, whether tracked files are dirty, the version. */
export const engineIdentity = Effect.gen(function* () {
  const sha = yield* spawn(['git', 'rev-parse', 'HEAD'], { throwOnError: false, cwd: REPO_ROOT })
  const status = yield* spawn(['git', 'status', '--porcelain', '--untracked-files=no'], {
    throwOnError: false,
    cwd: REPO_ROOT,
  })
  const { version } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
    version?: string
  }
  return {
    engine: { sha: sha.stdout.trim() || 'unknown', dirty: status.stdout.trim() !== '' },
    version: version ?? 'unknown',
  }
}).pipe(Effect.mapError(fail))

/**
 * `--diff-against <manifest.json>`, read and checked: the run id and one
 * fingerprint per shot, merged across the parts a schema-2 manifest names.
 */
export const readManifestAt = (
  path: string | undefined
): Effect.Effect<DiffBase | undefined, RunError> =>
  path === undefined
    ? Effect.undefined
    : Effect.try({
        try: () => {
          const text = readFileSync(path, 'utf8')
          const head = parseManifestHead(text, path)
          const shots = [
            ...fingerprintsOf(text, path),
            ...head.parts.flatMap((part) => {
              const file = join(dirname(path), part)
              return fingerprintsOf(readFileSync(file, 'utf8'), file)
            }),
          ]
          return { header: { runId: head.header.runId }, shots }
        },
        catch: fail,
      })
