/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The manifest's layout (schema 2). The full record of a shot lives
 * only in its `*.shot.json` beside the PNG; the manifest keeps one
 * COMPACT row per shot, and a folder holding several hosts splits by host so
 * no file grows past {@link MAX_MANIFEST_BYTES}:
 *
 *   manifest.json            header, hosts, totals, per-host totals, the home host's rows
 *   manifest/<host>.json     every other host's rows
 *   manifest/<home>-<surface>.json   the home host's rows, when they alone are too big
 *
 * The home host is `kitchen-sink` when the folder holds it, else the first host
 * by name. Pure: the caller writes the files and removes the stale ones.
 */

import {
  serializeManifest,
  totalsByHost,
  type BehaviourManifest,
  type HostEntry,
  type ManifestHeader,
  type ShotRecord,
} from './shot-record'

export const MANIFEST_SCHEMA = 2

/** Past this many bytes a file is split further. */
export const MAX_MANIFEST_BYTES = 2_000_000

/** What the manifest keeps of a shot; everything else is in its `*.shot.json`. */
export interface CompactShot {
  readonly id: string
  readonly route: string
  readonly state: string
  readonly viewport: string
  readonly scheme: string
  readonly role: string
  readonly dataset: string
  readonly status: number | null
  readonly mode: 'full' | 'viewport'
  readonly parts: number
  readonly invalid?: string
  readonly notApplicable?: string
  readonly degraded?: string
  readonly skipped?: string
  readonly fault?: string
  readonly injected: number
  readonly requests: number
  readonly rateLimited: number
  readonly pageErrors: number
  readonly consoleErrors: number
  readonly clipped: boolean
  readonly darkApplied: boolean
  /** The sha256 of the first PNG part; absent when nothing was captured. */
  readonly sha256?: string
}

export const compactShotOf = (s: ShotRecord): CompactShot => ({
  id: s.id,
  route: s.route,
  state: s.state,
  viewport: s.viewport.name,
  scheme: s.scheme,
  role: s.role,
  dataset: s.dataset,
  status: s.status,
  mode: s.mode,
  parts: s.parts,
  ...(s.invalid === undefined ? {} : { invalid: s.invalid }),
  ...(s.notApplicable === undefined ? {} : { notApplicable: s.notApplicable }),
  ...(s.degraded === undefined ? {} : { degraded: s.degraded }),
  ...(s.skipped === undefined ? {} : { skipped: s.skipped }),
  ...(s.fault === undefined ? {} : { fault: s.fault }),
  injected: s.injected.count,
  requests: s.requests.total,
  rateLimited: s.requests.rateLimited,
  pageErrors: s.pageErrors.length,
  consoleErrors: s.consoleErrors.length,
  clipped: s.clipped,
  darkApplied: s.darkApplied,
  ...(s.sha256[0] === undefined ? {} : { sha256: s.sha256[0] }),
})

/** `kitchen-sink` when present, else the first host by name; `undefined` for an empty folder. */
export const homeHostOf = (hosts: readonly string[]): string | undefined =>
  hosts.includes('kitchen-sink') ? 'kitchen-sink' : hosts.toSorted()[0]

export interface LayoutFile {
  /** Relative to the run folder. */
  readonly path: string
  readonly text: string
}

const surfaceOfId = (id: string): string => id.split('/')[2] ?? ''

/** A home-host row's surface file: faults and explore get their own beside app/console/auth. */
const surfaceSlot = (s: ShotRecord): string =>
  s.fault !== undefined ? 'faults' : s.scenario === 'explore' ? 'explore' : surfaceOfId(s.id)

const json = (value: unknown): string => serializeManifest(value as unknown as BehaviourManifest)

const bytes = (text: string): number => Buffer.byteLength(text, 'utf8')

/**
 * Every manifest file for one folder, in write order: the parts
 * first, `manifest.json` last. The `parts` list in `manifest.json` names them.
 */
export const layoutManifest = (
  manifest: BehaviourManifest,
  maxBytes = MAX_MANIFEST_BYTES
): readonly LayoutFile[] => {
  const hostNames = [...new Set(manifest.shots.map((s) => s.host))].toSorted()
  const home = homeHostOf(hostNames)
  const others = hostNames.filter((h) => h !== home)
  const homeShots = manifest.shots.filter((s) => s.host === home)
  const hostPart = (host: string, label: string, shots: readonly ShotRecord[]): LayoutFile => ({
    path: `manifest/${label}.json`,
    text: json({
      schema: MANIFEST_SCHEMA,
      runId: manifest.header.runId,
      host,
      totals: totalsByHost(shots).get(host),
      shots: shots.map(compactShotOf),
    }),
  })
  const otherParts = others.map((host) =>
    hostPart(
      host,
      host,
      manifest.shots.filter((s) => s.host === host)
    )
  )
  const head = (rows: readonly ShotRecord[], parts: readonly string[]): string =>
    json({
      schema: MANIFEST_SCHEMA,
      header: manifest.header,
      hosts: manifest.hosts,
      totals: manifest.totals,
      totalsByHost: Object.fromEntries(totalsByHost(manifest.shots)),
      ...(manifest.explore === undefined ? {} : { explore: manifest.explore }),
      ...(home === undefined ? {} : { home }),
      parts,
      shots: rows.map(compactShotOf),
    })
  const whole = head(
    homeShots,
    otherParts.map((p) => p.path)
  )
  if (home === undefined || bytes(whole) <= maxBytes)
    return [...otherParts, { path: 'manifest.json', text: whole }]
  const slots = [...new Set(homeShots.map(surfaceSlot))].toSorted()
  const homeParts = slots.map((slot) =>
    hostPart(
      home,
      `${home}-${slot}`,
      homeShots.filter((s) => surfaceSlot(s) === slot)
    )
  )
  const parts = [...homeParts, ...otherParts]
  return [
    ...parts,
    {
      path: 'manifest.json',
      text: head(
        [],
        parts.map((p) => p.path)
      ),
    },
  ]
}

/** What a reindex keeps from the previous `manifest.json`, schema 1 or 2. */
export interface ManifestHead {
  readonly header: ManifestHeader
  readonly hosts: readonly HostEntry[]
  readonly parts: readonly string[]
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Read a `manifest.json` of either schema down to its head. Throws naming the file. */
export const parseManifestHead = (text: string, origin: string): ManifestHead => {
  const raw = JSON.parse(text) as unknown
  if (
    !isObject(raw) ||
    !isObject(raw.header) ||
    typeof raw.header.runId !== 'string' ||
    !Array.isArray(raw.hosts)
  )
    throw new Error(`${origin} is not a behaviour manifest`)
  const parts = Array.isArray(raw.parts)
    ? raw.parts.filter((p): p is string => typeof p === 'string')
    : []
  return {
    header: raw.header as unknown as ManifestHeader,
    hosts: raw.hosts as unknown as HostEntry[],
    parts,
  }
}

/** One shot's fingerprint for `--diff-against`: the id and its first part's sha256. */
export interface ShotFingerprint {
  readonly id: string
  readonly sha256: readonly string[]
}

/** The rows of one manifest file, whatever its schema: compact (`sha256` a string) or full (an array). */
export const fingerprintsOf = (text: string, origin: string): readonly ShotFingerprint[] => {
  const raw = JSON.parse(text) as unknown
  if (!isObject(raw) || !Array.isArray(raw.shots))
    throw new Error(`${origin} holds no behaviour shot rows`)
  return raw.shots.flatMap((row): ShotFingerprint[] => {
    if (!isObject(row) || typeof row.id !== 'string') return []
    const sha = row.sha256
    const first = Array.isArray(sha) ? sha[0] : sha
    return [{ id: row.id, sha256: typeof first === 'string' ? [first] : [] }]
  })
}
