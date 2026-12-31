/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The behaviour record: one `ShotRecord` per shot (`<cell>.shot.json`, written as
 * the shot lands), collected into the run folder's `manifest.json`.
 *
 * ## What the manifest is for
 *
 * The PNGs are heavy and regenerable, so the manifest IS the measure: what each
 * shot answered (status, requests, 429s, 5xx, page and console errors), what it
 * photographed (size, parts, DPR, clipped, dark applied) and whether it is a
 * picture of the page at all (`invalid`), or of a page that could not be
 * captured (`degraded`, no files). A reader holding only the manifest can say
 * which shots are trustworthy; a re-run can say which changed (`sha256`).
 *
 * ## Fault fields are first-class, not an appendix
 *
 * A fault shot records the fault it declared, the proof it needs
 * (`faultKind`), what the route handlers actually injected (`injected` — kept
 * apart from `requests.rateLimited` / `serverErrors`, so an intended 500 never
 * reads as an INVALID capture), the source it targeted, the marker that proved
 * the state rendered, and the retries the page made.
 *
 * ## Determinism
 *
 * No wall-clock field anywhere: the run's instant is `--clock`, and the index
 * rendered from this file must be byte-identical for byte-identical input.
 * Shots are sorted by id; {@link serializeManifest} sorts object keys, so a
 * re-run that measured the same thing writes the same bytes.
 *
 * Pure.
 */

import { VIEWPORTS, type ShotJob, type Surface } from './matrix'
import type { ExploreTotals } from './explore-record'
import type { Dataset, FaultKind, Scheme, ViewportName } from './scenario-schema'

export type HostKind = 'template' | 'synthetic'

/** The record of a fault shot whose source this host's browser never requests. */
export const notApplicableRecordOf = (
  job: ShotJob,
  hostKind: HostKind,
  reason: string
): ShotRecord => {
  const { degraded: _none, ...rest } = degradedRecordOf(job, hostKind, '')
  return { ...rest, notApplicable: reason }
}

/** The record of a shot whose scenario's `requires` this host cannot meet. */
export const skippedRecordOf = (job: ShotJob, hostKind: HostKind, reason: string): ShotRecord => {
  const { degraded: _none, ...rest } = degradedRecordOf(job, hostKind, '')
  return { ...rest, skipped: reason }
}

/**
 * The record of a shot that could not be taken: no files, the reason in
 * `degraded`. Written like any other, so a missing state is a listed fact in the
 * manifest rather than an absence nobody notices.
 */
export const degradedRecordOf = (job: ShotJob, hostKind: HostKind, reason: string): ShotRecord => {
  const spec = VIEWPORTS[job.viewport]
  return {
    id: job.id,
    host: job.host,
    hostKind,
    dataset: job.dataset,
    surface: job.surface,
    scenario: job.scenario,
    ...(job.item === undefined ? {} : { item: job.item }),
    state: job.state,
    route: job.route,
    status: null,
    viewport: { name: spec.name, width: spec.width, height: spec.height, isMobile: spec.isMobile },
    scheme: job.scheme,
    darkApplied: false,
    role: job.role,
    locale: 'en',
    mode: job.mode,
    unlocked: false,
    files: [],
    cssWidth: 0,
    cssHeight: 0,
    parts: 0,
    dpr: spec.dpr,
    clipped: false,
    requests: { total: 0, rateLimited: 0, rateLimitedPaths: [], serverErrors: 0 },
    pageErrors: [],
    consoleErrors: [],
    loadingMarkersLeft: {},
    degraded: reason,
    sha256: [],
    mutations: [],
    masks: [],
    durationMs: 0,
    ...(job.fault === undefined ? {} : { fault: job.fault }),
    ...(job.faultKind === undefined ? {} : { faultKind: job.faultKind }),
    ...(job.source === undefined ? {} : { source: job.source }),
    injected: NO_INJECTION,
  }
}

export interface RequestTally {
  readonly total: number
  readonly rateLimited: number
  readonly rateLimitedPaths: readonly string[]
  readonly serverErrors: number
}

/** Responses the run's own route handlers fulfilled or aborted. */
export interface InjectedTally {
  readonly count: number
  readonly byStatus: Readonly<Record<string, number>>
  readonly paths: readonly string[]
}

export const NO_INJECTION: InjectedTally = { count: 0, byStatus: {}, paths: [] }

export interface ShotRecord {
  readonly id: string
  readonly host: string
  readonly hostKind: HostKind
  readonly dataset: Dataset
  readonly surface: Surface
  readonly scenario: string
  readonly item?: string
  readonly state: string
  /** The route as written in the scenario, unprefixed. */
  readonly route: string
  /** The navigation status of the shot's last `goto`; `null` when none answered. */
  readonly status: number | null
  readonly expectStatus?: number
  readonly viewport: {
    readonly name: ViewportName
    readonly width: number
    readonly height: number
    readonly isMobile: boolean
  }
  readonly scheme: Scheme
  readonly darkApplied: boolean
  readonly role: string
  readonly locale: string
  readonly mode: 'full' | 'viewport'
  readonly unlocked: boolean
  /** Relative to the run folder. Empty on a degraded shot. */
  readonly files: readonly string[]
  readonly cssWidth: number
  readonly cssHeight: number
  readonly parts: number
  readonly dpr: number
  readonly clipped: boolean
  /**
   * Why the shot is `clipped`: `unlock` (the console shell did not unlock),
   * `x:<region>` / `y:<region>` (a content scroll container hides that much on
   * that axis). Absent when nothing is clipped.
   */
  readonly clippedBy?: readonly string[]
  readonly requests: RequestTally
  readonly pageErrors: readonly string[]
  readonly consoleErrors: readonly string[]
  readonly loadingMarkersLeft: Readonly<Record<string, number>>
  readonly invalid?: string
  readonly degraded?: string
  /** The scenario's `requires` cannot be met on this host: not a failure, a fact. */
  readonly skipped?: string
  readonly sha256: readonly string[]
  readonly mutations: readonly string[]
  readonly masks: readonly { readonly selector: string; readonly matched: number }[]
  readonly durationMs: number
  readonly fault?: string
  readonly faultKind?: FaultKind
  readonly injected: InjectedTally
  readonly source?: { readonly endpoint: string; readonly components: readonly string[] }
  readonly markerSeen?: string | null
  /** A flagged observation that does not invalidate the shot (`no-loading-marker`). */
  readonly observed?: string
  /** The shot does not apply on this host (`server-fetched`: the browser never reads that source). */
  readonly notApplicable?: string
  /** The target a `waitForAny` before the shot matched (JSON of the target). */
  readonly waitMatched?: string
  readonly retriesObserved?: number
}

export interface ManifestHeader {
  readonly runId: string
  /** The run folder this manifest describes, repo-relative. */
  readonly folder: string
  readonly engine: { readonly sha: string; readonly dirty: boolean }
  readonly version: string
  readonly clock: string
  readonly seedDay: string
  readonly args: readonly string[]
  readonly matrix: {
    readonly viewports: readonly ViewportName[]
    readonly schemes: readonly Scheme[]
  }
  /** True when `--viewports` / `--schemes` / `--only` narrowed the run. Never silent. */
  readonly narrowed: boolean
}

export interface HostEntry {
  readonly host: string
  readonly hostKind: HostKind
  readonly datasets: readonly {
    readonly dataset: Dataset
    readonly applicable: boolean
    readonly reason?: string
  }[]
  readonly console: 'full' | 'host' | 'none'
  readonly skipped?: string
}

export interface Totals {
  readonly shots: number
  readonly captured: number
  readonly invalid: number
  readonly degraded: number
  readonly skipped: number
  readonly notApplicable: number
  readonly noLoadingMarker: number
  readonly rateLimited: number
  readonly serverErrors: number
  readonly pageErrors: number
  readonly consoleErrors: number
  readonly clipped: number
  readonly injected: number
  readonly darkNotApplied: number
}

export interface BehaviourManifest {
  readonly header: ManifestHeader
  readonly hosts: readonly HostEntry[]
  readonly totals: Totals
  /** `--explore`: the behaviour record's totals, when this folder holds one. */
  readonly explore?: ExploreTotals
  readonly shots: readonly ShotRecord[]
}

/** Stable order: by id, which is itself host/dataset/surface/scenario/item/state/cell. */
export const sortShots = (shots: readonly ShotRecord[]): readonly ShotRecord[] =>
  shots.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

export const totalsOf = (shots: readonly ShotRecord[]): Totals => {
  const count = (pick: (s: ShotRecord) => number): number =>
    shots.reduce((sum, s) => sum + pick(s), 0)
  return {
    shots: shots.length,
    captured: count((s) => (s.files.length > 0 ? 1 : 0)),
    invalid: count((s) => (s.invalid === undefined ? 0 : 1)),
    degraded: count((s) => (s.degraded === undefined ? 0 : 1)),
    skipped: count((s) => (s.skipped === undefined ? 0 : 1)),
    notApplicable: count((s) => (s.notApplicable === undefined ? 0 : 1)),
    noLoadingMarker: count((s) => (s.observed === 'no-loading-marker' ? 1 : 0)),
    rateLimited: count((s) => s.requests.rateLimited),
    serverErrors: count((s) => s.requests.serverErrors),
    pageErrors: count((s) => s.pageErrors.length),
    consoleErrors: count((s) => s.consoleErrors.length),
    clipped: count((s) => (s.clipped ? 1 : 0)),
    injected: count((s) => s.injected.count),
    darkNotApplied: count((s) => (s.scheme === 'dark' && !s.darkApplied ? 1 : 0)),
  }
}

/** Per host, the same tallies, hosts in alphabetical order. */
export const totalsByHost = (shots: readonly ShotRecord[]): ReadonlyMap<string, Totals> => {
  const groups = new Map<string, ShotRecord[]>()
  for (const shot of sortShots(shots))
    groups.set(shot.host, [...(groups.get(shot.host) ?? []), shot])
  return new Map(
    [...groups]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([host, list]) => [host, totalsOf(list)])
  )
}

export const buildManifest = (
  header: ManifestHeader,
  hosts: readonly HostEntry[],
  shots: readonly ShotRecord[]
): BehaviourManifest => {
  const sorted = sortShots(shots)
  return {
    header,
    hosts: hosts.toSorted((a, b) => a.host.localeCompare(b.host)),
    totals: totalsOf(sorted),
    shots: sorted,
  }
}

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.keys(value)
        .toSorted()
        .flatMap((key) => {
          const v = (value as Record<string, unknown>)[key]
          return v === undefined ? [] : [[key, canonical(v)]]
        })
    )
  return value
}

/** Canonical JSON: sorted keys, no `undefined`, two-space indent, trailing newline. */
export const serializeManifest = (manifest: BehaviourManifest | ShotRecord): string =>
  `${JSON.stringify(canonical(manifest), null, 2)}\n`

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * One record per shot id, the most recently written winning. A run folder
 * resumed after a path change can hold the same id twice, at the old path and
 * the new; the manifest must count it once. Pure.
 */
export const latestById = (
  entries: readonly { readonly record: ShotRecord; readonly mtimeMs: number }[]
): readonly ShotRecord[] => {
  const byId = new Map<string, { readonly record: ShotRecord; readonly mtimeMs: number }>()
  for (const entry of entries) {
    const prior = byId.get(entry.record.id)
    if (prior === undefined || entry.mtimeMs >= prior.mtimeMs) byId.set(entry.record.id, entry)
  }
  return [...byId.values()].map((e) => e.record)
}

/** Read a shot record back. Throws naming the file when the shape is not one. */
export const parseShotRecord = (text: string, origin: string): ShotRecord => {
  const raw = JSON.parse(text) as unknown
  if (
    !isObject(raw) ||
    typeof raw.id !== 'string' ||
    !Array.isArray(raw.files) ||
    !isObject(raw.requests) ||
    !isObject(raw.injected)
  )
    throw new Error(`${origin} is not a behaviour shot record`)
  return raw as unknown as ShotRecord
}

/** Read a manifest back. Throws naming the file when the shape is not one. */
export const parseManifest = (text: string, origin: string): BehaviourManifest => {
  const raw = JSON.parse(text) as unknown
  if (
    !isObject(raw) ||
    !isObject(raw.header) ||
    typeof raw.header.runId !== 'string' ||
    !Array.isArray(raw.shots) ||
    !Array.isArray(raw.hosts) ||
    !isObject(raw.totals)
  )
    throw new Error(`${origin} is not a behaviour manifest`)
  raw.shots.forEach((shot, i) => {
    parseShotRecord(JSON.stringify(shot), `${origin} shots[${String(i)}]`)
  })
  return raw as unknown as BehaviourManifest
}
