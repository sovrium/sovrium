/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The calibration bookkeeping of `compare-captures.ts`: how a measurement of
 * two renders that SHOULD be identical is labelled, merged into the recorded
 * set, and read back out of an existing `scores.json`.
 *
 * Split out of `compare-captures.ts` to keep that file within its size ceiling.
 * Pure, and unit-tested in `compare-captures.test.ts`.
 *
 * @see scripts/harness/console-capture/compare-captures.ts
 */

import { basename } from 'node:path'

/**
 * One recorded calibration: what a pair of renders that SHOULD be identical
 * actually scores.
 *
 * A list rather than a single value because the floor is not one number. It
 * moves with text density — a short board and a tall one measured 98.91 % and
 * 97.05 % against the same font substitution — and the pair IS the finding, so
 * a shape that can only hold one of them loses it.
 */
export interface CalibrationEntry {
  /** Identifies the measurement, and keys both the merge and the diff file. */
  readonly label: string
  readonly a: string
  readonly b: string
  readonly score: number
  readonly ssim: number
  readonly comparedPixels: number
  readonly mismatchedPixels: number
  readonly heightDelta: number
  readonly largestDiffRegion: unknown
  readonly diff: string
  readonly measuredAt: string
}

/**
 * Label for a calibration nobody named: the two file basenames.
 *
 * There must always be a label, because the label is what makes re-running a
 * measurement REPLACE it rather than accumulate a second copy. Falling back to
 * the basenames keeps that property for a `--calibrate` with no
 * `--calibrate-label`, at the cost of a name that says less.
 */
export const defaultCalibrationLabel = (a: string, b: string): string =>
  `${basename(a)} vs ${basename(b)}`

/**
 * Filesystem-safe token for a label, used to name its diff PNG.
 *
 * Keyed off the label so a second measurement does not overwrite the first
 * one's image, and collapsing every non-alphanumeric run also means a label
 * containing `/` or `..` cannot escape the diff directory.
 */
export const calibrationSlug = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'calibration'

/**
 * Add a measurement to the recorded set, replacing any entry with its label.
 *
 * Replace-by-label rather than append-always: re-running the same calibration
 * is a correction, not a second data point, and appending would grow a history
 * nobody asked for. Sorted by label so the file does not churn on re-runs.
 */
export const mergeCalibrations = (
  existing: readonly CalibrationEntry[],
  entry: CalibrationEntry
): readonly CalibrationEntry[] =>
  [...existing.filter((e) => e.label !== entry.label), entry].sort((x, y) =>
    x.label.localeCompare(y.label)
  )

/**
 * Recover the calibrations already recorded in a `scores.json`.
 *
 * Load-bearing beyond the multi-entry change: `main` rebuilds the whole report
 * each run, so without this an ordinary corpus run (no `--calibrate`) would write
 * `calibration: null` and erase every measurement taken. They are read back and
 * carried forward instead.
 *
 * A legacy single-object calibration is migrated rather than dropped, since it
 * was written before the field became a list and is not reproducible without
 * the original PNGs.
 */
export const readCalibrations = (raw: unknown): readonly CalibrationEntry[] => {
  const value = (raw as { calibration?: unknown } | null | undefined)?.calibration
  const named = (entry: object): CalibrationEntry => {
    const { label } = entry as { label?: unknown }
    return typeof label === 'string' && label !== ''
      ? (entry as CalibrationEntry)
      : { ...(entry as CalibrationEntry), label: 'unlabelled' }
  }
  if (Array.isArray(value))
    return value.filter((e): e is object => typeof e === 'object' && e !== null).map(named)
  return typeof value === 'object' && value !== null ? [named(value)] : []
}
