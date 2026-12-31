/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a page height becomes a capture: the split rule, the defaults, and what
 * the defaults WOULD have produced.
 *
 * ## Why this is shared rather than owned by the capture
 *
 * `capture-console.ts` applies the policy and `compare-captures.ts` has to
 * second-guess it — it is the only place that sees BOTH sides of a pair, and so
 * the only place that can say whether a pin is still earning its keep. Neither
 * could import the other without dragging Playwright into an image comparer or
 * pixelmatch into a browser driver, which is the same argument that moved the
 * file-name shape into its own module.
 *
 * ## Pins sit on a boundary, and the boundary moves under them
 *
 * A pinned band exists because the two sides of a pair disagree at the default.
 * That disagreement is a fact about two page HEIGHTS, and both move: `code` and
 * `code-editor` crossed the 8000 px line downward when the rail-tail spacer was
 * neutralised, `table` crossed it upward and came back down. A pin that was right in September is not self-evidently right in
 * October, and nothing about a stale pin looks wrong — it keeps producing a
 * matched pair, just via a band nobody needs any more.
 *
 * So {@link pinIsRedundant} answers the question no single capture can: given
 * both sides' heights, would the DEFAULT policy have aligned them anyway?
 * Report-only, always. Removing a pin changes what 98 pages capture as, and
 * that is a deliberate edit with a measurement behind it, never a tidy-up a
 * tool performs on its own.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 * @see scripts/harness/console-capture/compare-captures.ts
 */

/** Split above this height, CSS px, unless a slug pins its own band. */
export const DEFAULT_MAX_PART = 8000

/** Device scale for a page that fits in one shot. */
export const DEFAULT_DPR = 2

/** One contiguous vertical band of a page too tall to capture in one shot. */
export interface PartPlan {
  /** 1-based, matching the `partN` in the file name. */
  readonly index: number
  /** Document-space top edge, CSS px. */
  readonly y: number
  /** Band height, CSS px. Never above the configured maximum. */
  readonly height: number
}

/**
 * Split a page too tall for one shot into contiguous, non-overlapping bands.
 *
 * `n = ceil(height / max)` bands of `ceil(height / n)` each, the last one
 * shorter when the height does not divide. Every band is at most `max`, they
 * tile the document exactly, and none overlaps its neighbour — which is what
 * makes a part-by-part comparison meaningful. Returns an empty array when the
 * page fits, so the caller reads "no split" as "no parts".
 */
export const planParts = (height: number, max: number): readonly PartPlan[] => {
  if (!Number.isFinite(height) || height <= 0) return []
  if (max <= 0) throw new Error(`--max-part-height must be positive, got ${String(max)}`)
  if (height <= max) return []
  const count = Math.ceil(height / max)
  const band = Math.ceil(height / count)
  return Array.from({ length: count }, (_unused, i) => ({
    index: i + 1,
    y: i * band,
    height: Math.min(band, height - i * band),
  })).filter((part) => part.height > 0)
}

/** What a capture comes out as: the scale it used and how many files it wrote. */
export interface CapturePolicy {
  readonly dpr: number
  /** 0 for a single image, otherwise the number of parts. */
  readonly parts: number
}

/**
 * What the DEFAULT policy produces for a page of this height.
 *
 * Mirrors `captureOne`: shoot at {@link DEFAULT_DPR}; a page over
 * {@link DEFAULT_MAX_PART} comes back with no files and is re-shot at DPR 1,
 * where the split is legal. Kept as one expression so the two cannot drift —
 * the alternative is a comparer that reasons about a policy the capture no
 * longer follows, which would make every verdict here quietly wrong.
 */
export const defaultCapturePolicy = (cssHeight: number): CapturePolicy => {
  const parts = planParts(cssHeight, DEFAULT_MAX_PART)
  return parts.length === 0 ? { dpr: DEFAULT_DPR, parts: 0 } : { dpr: 1, parts: parts.length }
}

/** One side of a pair, as its `capture.json` records it. */
export interface CapturedSide {
  readonly cssHeight?: number
  readonly dpr?: number
  readonly parts?: number
  readonly maxPartHeight?: number
}

/**
 * Whether a band was in force at all — read off the manifest, not off a map.
 *
 * The manifest records the ceiling the capture ran with, so a pin is detectable
 * without either script having to load `routes.json` or `board-map.json`. That
 * also catches a band supplied on the command line, which no map would show and
 * which is exactly as liable to have outlived its reason.
 */
export const wasPinned = (side: CapturedSide): boolean =>
  side.maxPartHeight !== undefined && side.maxPartHeight !== DEFAULT_MAX_PART

/**
 * Whether a pinned pair would ALIGN at the default — i.e. the pin is no longer
 * doing anything.
 *
 * Alignment is the same test the comparer applies: the two sides must agree on
 * device scale and on part count, since a differing scale is refused outright
 * and a differing count makes `partN` hold different content on each side.
 *
 * Returns false when neither side was pinned (there is nothing to report), and
 * when either side has no recorded height (nothing to compute from). Both are
 * silences rather than verdicts: this is a report-only signal, and a report-only
 * signal that guesses is worse than one that abstains.
 */
export const pinIsRedundant = (current: CapturedSide, target: CapturedSide): boolean => {
  if (!wasPinned(current) && !wasPinned(target)) return false
  if (current.cssHeight === undefined || target.cssHeight === undefined) return false
  const a = defaultCapturePolicy(current.cssHeight)
  const b = defaultCapturePolicy(target.cssHeight)
  return a.dpr === b.dpr && a.parts === b.parts
}
