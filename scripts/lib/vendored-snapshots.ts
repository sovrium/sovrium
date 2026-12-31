/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `vendor/` holds (ADR-031): the record of the upstream sources, and the
 * state of this checkout's copy against it.
 *
 * `bun run vendor:fetch`, `bun run doctor` and `Vendored Snapshot Drift` read
 * the same record through here. Imports nothing outside `node:`: `doctor` runs
 * before `node_modules` exists.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const SNAPSHOTS_PATH = 'scripts/baselines/vendored-snapshots.json'
export const VENDOR_DIR = 'vendor'
/** Written by `vendor:fetch`, inside the gitignored folder: what each copy was fetched at. */
export const FETCHED_PATH = `${VENDOR_DIR}/.fetched.json`

/** An upstream notice this repository redistributes word for word (`upstream-notice.ts`). */
export interface SnapshotNotice {
  /** The file in the upstream repository. */
  readonly upstream: string
  /** The file of ours that carries it. */
  readonly file: string
  /** The commit it was read at, so a bump that leaves the notice behind shows. */
  readonly commit: string
  readonly sha256: string
}

export interface Snapshot {
  /** Its folder under `vendor/`. */
  readonly name: string
  readonly repository: string
  /** Where `package.json` pins the version: a dependency name, or `packageManager`. */
  readonly pin: string
  /** The upstream's tag naming, `{version}` standing for `version`. */
  readonly tag: string
  readonly version: string
  /** The commit the tag pointed at when the version was recorded. */
  readonly commit: string
  /** What must resolve to `version` in `bun.lock`. */
  readonly packages: readonly string[]
  readonly notice?: SnapshotNotice
}

/** One copy as `vendor:fetch` left it. */
export interface FetchedCopy {
  readonly tag: string
  readonly commit: string
  readonly files: number
}

export type Fetched = Readonly<Record<string, FetchedCopy>>

const SHA40 = /^[0-9a-f]{40}$/
const SHA256 = /^[0-9a-f]{64}$/
// Both name a file this tool reads or rewrites: no parent folder, no option for git.
const UPSTREAM_FILE = /^\w[\w.-]*(?:\/\w[\w.-]*)*$/
const LICENSE_FILE = /^licenses\/\w[\w.-]*\.txt$/
// Anonymous https only: a URL with credentials, or another transport, is refused.
const REPOSITORY = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\.git$/
// It names a folder this tool replaces, so no separator and no leading dot.
const NAME = /^[a-z0-9][a-z0-9-]*$/
export const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Parse the record. A row this tool cannot trust throws: it decides what is downloaded, and where. */
export const parseSnapshots = (text: string): readonly Snapshot[] => {
  const parsed: unknown = JSON.parse(text)
  const rows = isRecord(parsed) ? parsed['snapshots'] : undefined
  if (!Array.isArray(rows)) throw new TypeError(`${SNAPSHOTS_PATH} has no \`snapshots\` array`)
  const snapshots = rows.map((row: unknown, index): Snapshot => {
    const read = (from: unknown, key: string, shape: RegExp): string => {
      const value = isRecord(from) ? from[key] : undefined
      if (typeof value !== 'string' || !shape.test(value))
        throw new Error(`${SNAPSHOTS_PATH} snapshots[${index}]: \`${key}\` is ${String(value)}`)
      return value
    }
    const field = (key: string, shape: RegExp): string => read(row, key, shape)
    const notice: unknown = isRecord(row) ? row['notice'] : undefined
    const packages: unknown = isRecord(row) ? row['packages'] : undefined
    if (!Array.isArray(packages) || packages.length === 0)
      throw new Error(`${SNAPSHOTS_PATH} snapshots[${index}]: \`packages\` is empty`)
    return {
      name: field('name', NAME),
      repository: field('repository', REPOSITORY),
      pin: field('pin', /./),
      tag: field('tag', /^[\w@.-]*\{version\}$/),
      version: field('version', EXACT_VERSION),
      commit: field('commit', SHA40),
      packages: packages.map(String),
      ...(notice === undefined
        ? {}
        : {
            notice: {
              upstream: read(notice, 'upstream', UPSTREAM_FILE),
              file: read(notice, 'file', LICENSE_FILE),
              commit: read(notice, 'commit', SHA40),
              sha256: read(notice, 'sha256', SHA256),
            },
          }),
    }
  })
  if (new Set(snapshots.map((snapshot) => snapshot.name)).size !== snapshots.length)
    throw new Error(`${SNAPSHOTS_PATH} names one snapshot twice`)
  return snapshots
}

export const readSnapshots = (root: string): readonly Snapshot[] =>
  parseSnapshots(readFileSync(join(root, SNAPSHOTS_PATH), 'utf8'))

export const tagOf = (snapshot: Pick<Snapshot, 'tag' | 'version'>): string =>
  snapshot.tag.replace('{version}', snapshot.version)

/** The version `package.json` pins for `pin`, as written there; `undefined` when it names none. */
export const pinnedVersion = (packageJson: string, pin: string): string | undefined => {
  const parsed: unknown = JSON.parse(packageJson)
  if (!isRecord(parsed)) return undefined
  if (pin === 'packageManager') {
    const { packageManager } = parsed
    return typeof packageManager === 'string' ? /^bun@([^+]+)/.exec(packageManager)?.[1] : undefined
  }
  return ['dependencies', 'devDependencies']
    .map((key) => parsed[key])
    .filter(isRecord)
    .map((table) => table[pin])
    .find((version) => typeof version === 'string')
}

const isCopy = (value: unknown): value is FetchedCopy =>
  isRecord(value) &&
  typeof value['tag'] === 'string' &&
  typeof value['commit'] === 'string' &&
  typeof value['files'] === 'number'

/** What `vendor:fetch` recorded; an unreadable file is no record, so its copies are fetched again. */
export const parseFetched = (text: string | undefined): Fetched => {
  if (text === undefined) return {}
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed)
      ? Object.fromEntries(
          Object.entries(parsed).filter((entry): entry is [string, FetchedCopy] => isCopy(entry[1]))
        )
      : {}
  } catch {
    return {}
  }
}

export const readFetched = (root: string): Fetched => {
  const path = join(root, FETCHED_PATH)
  return parseFetched(existsSync(path) ? readFileSync(path, 'utf8') : undefined)
}

/**
 * `current`: fetched at the recorded commit. `stale`: fetched at another one.
 * `foreign`: a folder `vendor:fetch` did not put there, so not its to replace.
 */
export type CopyState = 'absent' | 'current' | 'stale' | 'foreign'

/** Pure. */
export const stateOf = (
  snapshot: Pick<Snapshot, 'commit'>,
  copy: FetchedCopy | undefined,
  present: boolean
): CopyState => {
  if (!present) return 'absent'
  if (copy === undefined) return 'foreign'
  return copy.commit === snapshot.commit ? 'current' : 'stale'
}

export interface CopyReading {
  readonly snapshot: Snapshot
  readonly state: CopyState
  readonly copy: FetchedCopy | undefined
}

/** The state of each recorded copy under `root`. */
export const readCopies = (root: string): readonly CopyReading[] => {
  const fetched = readFetched(root)
  return readSnapshots(root).map((snapshot) => {
    const copy = Object.hasOwn(fetched, snapshot.name) ? fetched[snapshot.name] : undefined
    const present = existsSync(join(root, VENDOR_DIR, snapshot.name))
    return { snapshot, copy, state: stateOf(snapshot, copy, present) }
  })
}
