/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the two schemes in one folder were captured by the SAME run.
 *
 * ## Why a run that says `0 skipped, 0 failed` is not enough
 *
 * `--scheme light` is the ordinary recapture, because only some slugs have a dark
 * board and light is what the review scores. So a recapture leaves those folders'
 * `dark` manifests exactly as an earlier capture wrote them, while the run's
 * summary says the corpus is complete. Every line of that output is right: the
 * folder holds two schemes and a run writes one.
 *
 * A stale sibling is not detectable from the scheme being written, which is
 * fresh by construction, nor from the count of folders, which is right. It is
 * visible only by comparing the two entries IN one `capture.json` — which is
 * what this module does, for both the capture (at write time, so the operator
 * hears it while they can act) and the comparer (at score time, so a verdict
 * cannot be published over it).
 *
 * ## Why one hour
 *
 * The threshold has to be longer than a run and shorter than a session. A full
 * 98-route capture takes minutes; the two schemes of a genuine both-schemes run
 * land within one of those. Measured on the current corpus, the nine dark
 * folders sit 28 minutes after their light siblings — the same session, and
 * correctly NOT flagged. An hour clears that comfortably while still catching a
 * sibling left over from a previous day, which is the shape the defect actually
 * took.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 * @see scripts/harness/console-capture/compare-captures.ts
 */

/** The fields a freshness check reads. Structural, so this module imports nothing. */
export interface DatedManifest {
  readonly capturedAt?: string
  readonly cssWidth?: number
  readonly dpr?: number
}

/**
 * Longer than a run, shorter than a session — see the header.
 */
export const STALE_SIBLING_MS = 60 * 60 * 1000

/** Two schemes in one folder that cannot have come from the same run. */
export interface SchemeDisagreement {
  /** Older first, newer second. */
  readonly schemes: readonly [string, string]
  /** How far apart they were captured. */
  readonly ageMs: number
  /** Every reason they disagree, in the order they are checked. */
  readonly reasons: readonly string[]
}

/** `2026-09-14T21:05:00.000Z` → ms, or undefined when it is not a date. */
const instant = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? undefined : ms
}

/**
 * Format an age the way the journal wants it — whole units, largest first.
 *
 * Not `formatDuration` from `cli-output`: that one is for a command's own
 * elapsed time and is precise to the millisecond, which reads as noise on a
 * figure whose whole point is "this is from another day".
 */
export const formatAge = (ms: number): string => {
  const hours = Math.floor(ms / 3_600_000)
  if (hours >= 24) return `${String(Math.floor(hours / 24))}d ${String(hours % 24)}h`
  if (hours >= 1) return `${String(hours)}h ${String(Math.floor((ms % 3_600_000) / 60_000))}m`
  return `${String(Math.max(1, Math.round(ms / 60_000)))}m`
}

/**
 * The two schemes of ONE FINISHED FOLDER, when they cannot have come from one
 * run.
 *
 * Reads the folder as it now stands rather than comparing a fresh entry against
 * what preceded it, and that is the whole correction: the write-time form
 * warned during `--scheme both` about the sibling that same run was about to
 * rewrite. Nine warnings on every correct run trains a reader to skip the line,
 * which costs more than the defect it was reporting.
 *
 * Three signals, deliberately OR-ed: any one means the entries did not come
 * from one run, and a folder whose schemes disagree about how they were
 * captured is not a pair anyone should score.
 *
 * - **age** — captured more than `thresholdMs` apart;
 * - **width** — a different `cssWidth`, so not even the same document;
 * - **dpr** — a different device scale, which within a folder means one scheme
 *   split and the other did not.
 *
 * An entry with NO `capturedAt` disagrees with a dated one on that ground
 * alone: the field has been written by every capture since the manifest
 * existed, so its absence dates the entry more surely than a timestamp could.
 *
 * A folder holding one scheme has nothing to disagree with — the ordinary case,
 * since only nine slugs have a dark board at all.
 */
export const disagreeingSchemes = (
  manifests: Readonly<Record<string, DatedManifest | undefined>>,
  thresholdMs: number = STALE_SIBLING_MS
): SchemeDisagreement | undefined => {
  const entries = Object.entries(manifests).flatMap(([scheme, entry]) =>
    entry === undefined ? [] : [[scheme, entry] as const]
  )
  if (entries.length < 2) return undefined
  const dated = entries.map(([scheme, entry]) => ({
    scheme,
    entry,
    at: instant(entry.capturedAt),
  }))
  const ordered = [...dated].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
  const older = ordered[0] as (typeof ordered)[number]
  const newer = ordered[ordered.length - 1] as (typeof ordered)[number]
  const ageMs = older.at !== undefined && newer.at !== undefined ? newer.at - older.at : 0
  const reasons = [
    ...(dated.some(({ at }) => at === undefined) ? ['an entry carries no capturedAt'] : []),
    ...(ageMs > thresholdMs ? [`captured ${formatAge(ageMs)} apart`] : []),
    ...(older.entry.cssWidth !== undefined &&
    newer.entry.cssWidth !== undefined &&
    older.entry.cssWidth !== newer.entry.cssWidth
      ? [`cssWidth ${String(older.entry.cssWidth)} vs ${String(newer.entry.cssWidth)}`]
      : []),
    ...(older.entry.dpr !== undefined &&
    newer.entry.dpr !== undefined &&
    older.entry.dpr !== newer.entry.dpr
      ? [`dpr ${String(older.entry.dpr)} vs ${String(newer.entry.dpr)}`]
      : []),
  ]
  return reasons.length === 0
    ? undefined
    : { schemes: [older.scheme, newer.scheme], ageMs, reasons }
}

/**
 * The gap between the two schemes of one folder, for the comparer's notes.
 *
 * Returns `undefined` when the folder holds fewer than two dated schemes —
 * which is the ordinary case, since only nine slugs have a dark board at all.
 * An absent second scheme is a classification, never a staleness.
 */
export const schemeCaptureGapMs = (
  manifests: Readonly<Record<string, DatedManifest | undefined>>
): number | undefined => {
  const times = Object.values(manifests)
    .map((entry) => instant(entry?.capturedAt))
    .filter((ms): ms is number => ms !== undefined)
  return times.length < 2 ? undefined : Math.max(...times) - Math.min(...times)
}
