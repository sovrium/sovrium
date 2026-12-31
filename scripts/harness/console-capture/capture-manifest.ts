/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-folder `capture.json`: its shape, how one entry is built, and how a
 * folder is read back, judged complete, and rewritten.
 *
 * Split out of `capture-console.ts` (which re-exports every name here) to keep
 * that file within its size ceiling. The manifest is the ONLY source of truth
 * for which PNGs belong to a scheme — see `compare-captures.ts`.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { printJournal } from '@/infrastructure/logging/cli-output'
import { listDirSync } from '../../lib/drift/walk'
import { orphanedCaptureFiles } from './capture-file-names'
import type { RequestHealth } from './capture-health'
import type { MaskRecord } from './frame-capture'

type Scheme = 'light' | 'dark'

/** What one prepared page measured, in CSS px — DPR-independent by definition. */
export interface PageMetrics {
  readonly width: number
  /**
   * The CONTENT height, CSS px — what every gate downstream means by "how tall
   * is this page". See {@link measureDocument} for why it is not
   * `documentElement.scrollHeight`.
   */
  readonly height: number
  /** `documentElement.scrollHeight`, which FLOORS at the viewport height. */
  readonly documentHeight: number
  /** True when the document floored above the content, so a clip is needed. */
  readonly viewportFloored: boolean
}

/** The per-folder manifest `compare-captures.ts` reads back. */
export interface CaptureManifest {
  readonly scheme: string
  readonly dpr: number
  /**
   * The MEASURED document width after the unlock — `documentElement.scrollWidth`,
   * CSS px.
   *
   * Never `options.viewport`, which would restate the request rather than
   * observe the document. A field named for what was captured must be measured,
   * or it is a false witness in exactly the case it would be consulted.
   */
  readonly cssWidth: number
  /**
   * The width that was ASKED for (`--viewport`, default 1440).
   *
   * Kept beside the measurement rather than replaced by it, because the pair is
   * the signal: equal is the healthy case, and `cssWidth > viewportWidth` is a
   * page that escaped its viewport.
   */
  readonly viewportWidth: number
  readonly cssHeight: number
  readonly parts: number
  /**
   * The split ceiling this capture actually used, CSS px.
   *
   * Recorded because it DECIDES what the PNGs contain: two sides of a pair that
   * split at different ceilings tile the same document differently, so `partN`
   * on one holds different content from `partN` on the other. Without it in the
   * manifest a comparer can report the symptom and never the cause.
   */
  readonly maxPartHeight: number
  /**
   * Whether the document floored at the viewport and the shot was clipped to
   * the content height.
   *
   * Recorded because `cssHeight` alone cannot say it: a clipped capture and an
   * ordinary one of the same page are indistinguishable afterwards, and the
   * difference decides whether the height is a fact about the page or about the
   * window it was taken in.
   */
  readonly viewportFloored: boolean
  readonly files: readonly string[]
  readonly capturedAt: string
  /** Frame mode, board side: which `.f` was shot. Absent otherwise. */
  readonly frame?: number
  /** The masks painted before the shot, with what each matched. Absent when none. */
  readonly mask?: readonly MaskRecord[]
  /** `--clock`, when the run fixed the time. */
  readonly clock?: string
  /** The responses behind this shot, and how many answered 429. See `capture-health.ts`. */
  readonly requests?: RequestHealth
  /** Live template frame: loading markers still visible at the shot, per selector. */
  readonly loading?: Readonly<Record<string, number>>
  /**
   * Why this capture is not a picture of the page (a 429, a loading state).
   * Present = the PNG is evidence, not a result: the folder reads incomplete and
   * the pair scores `invalid-capture`.
   */
  readonly invalid?: string
}

/**
 * Assemble one folder's manifest entry from what was measured and written.
 *
 * Pure, and separate from the browser path, so the one invariant that matters
 * is testable without launching Chromium: `cssWidth` carries the MEASUREMENT
 * and `viewportWidth` carries the REQUEST. Conflating them is what made the
 * manifest agree with itself through the both-axes unlock regression.
 */
export const buildManifest = (input: {
  readonly scheme: Scheme
  readonly metrics: PageMetrics
  readonly files: readonly string[]
  readonly parts: number
  readonly dpr: number
  readonly maxPartHeight: number
  readonly viewportWidth: number
  readonly now?: Date
}): CaptureManifest => ({
  scheme: input.scheme,
  dpr: input.dpr,
  cssWidth: Math.round(input.metrics.width),
  viewportWidth: input.viewportWidth,
  cssHeight: Math.round(input.metrics.height),
  parts: input.parts,
  maxPartHeight: input.maxPartHeight,
  viewportFloored: input.metrics.viewportFloored,
  files: [...input.files],
  capturedAt: (input.now ?? new Date()).toISOString(),
})

/**
 * Read a folder's `capture.json`, treating anything unreadable as empty.
 *
 * Absent, truncated, zero-byte and not-an-object all collapse to `{}` — which
 * is the resumability rule, not defensive noise. `writeFileSync` is not atomic,
 * so a SIGKILL landing between its truncate and its write (trap 4) leaves a
 * zero-byte manifest behind. Throwing on that would mark the folder failed on
 * EVERY subsequent re-entry, since nothing else ever repairs the file: the run
 * that was meant to resume would instead be permanently poisoned by the kill.
 * Reading it as empty re-captures the folder and overwrites it.
 */
export const readManifestFile = (file: string): Record<string, CaptureManifest> => {
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, CaptureManifest>)
      : {}
  } catch {
    return {}
  }
}

/**
 * A folder is already captured when every file its manifest claims is present —
 * and the capture was VALID. An `invalid` entry is re-shot by the next run
 * without `--force`, so fixing the preview and re-running is the whole repair.
 */
export const isFolderComplete = (dir: string, scheme: Scheme): boolean => {
  const entry = readManifestFile(join(dir, 'capture.json'))[scheme]
  if (!entry || !Array.isArray(entry.files) || entry.files.length === 0) return false
  if (typeof entry.invalid === 'string') return false
  return entry.files.every((f) => existsSync(join(dir, f)))
}

/**
 * Merge one scheme's manifest into the folder's `capture.json`, and delete the
 * files that manifest has just orphaned.
 *
 * The sweep is here rather than beside the screenshot writes because THIS is the
 * moment the folder's truth changes: until the manifest names the new files, the
 * old ones are still the answer, and a crash between the two leaves a folder
 * describing files that exist. Writing first and sweeping second keeps that
 * ordering — the worst case is an orphan that survives, which the comparer
 * catches, rather than a named file that is already gone, which it cannot.
 *
 * Each removal is journalled. A silent delete inside a capture that also writes
 * files is indistinguishable from a capture that failed to write one, and the
 * whole point of the manifest-first rule is that nobody should have to guess
 * which files a run is responsible for.
 */
export const writeManifest = (dir: string, manifest: CaptureManifest): void => {
  const file = join(dir, 'capture.json')
  const existing = readManifestFile(file)
  writeFileSync(file, `${JSON.stringify({ ...existing, [manifest.scheme]: manifest }, null, 2)}\n`)
  // The `existsSync` guard stays: a capture directory that has never been
  // written is legitimately absent. What `listDirSync` adds is the other case —
  // a directory that exists and cannot be read now throws instead of reading as
  // "no files", which would silently delete nothing and report success.
  const orphans = orphanedCaptureFiles(
    existsSync(dir) ? listDirSync({ root: dir }).map((abs) => basename(abs)) : [],
    manifest.scheme,
    manifest.files
  )
  for (const orphan of orphans) {
    rmSync(join(dir, orphan), { force: true })
    printJournal(
      'capture',
      `Removed orphaned ${join(dir, orphan)} — no longer named by capture.json`
    )
  }
}
