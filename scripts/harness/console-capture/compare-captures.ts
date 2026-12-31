/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Score every captured console page against its canvas target, pixel by pixel.
 *
 * Entry points. `<audit-dir>` is wherever the captures being scored were
 * collected — the toolkit has no opinion on that and reads and writes only
 * where the flags point:
 *
 *   bun run scripts/harness/console-capture/compare-captures.ts --help
 *
 *   # (c) the corpus comparison
 *   bun run scripts/harness/console-capture/compare-captures.ts \
 *     --current <audit-dir>/current-state \
 *     --target  <audit-dir>/target-state \
 *     --diff    <audit-dir>/diff \
 *     --scores  <audit-dir>/scores.json \
 *     --threshold 95
 *
 *   # the font calibration — two renders of ONE page, to measure what
 *   # "identical" actually scores before any corpus number is trusted.
 *   # Run it once per text density: the floor is not one number, and the
 *   # entries accumulate under distinct labels rather than overwriting.
 *   bun run scripts/harness/console-capture/compare-captures.ts \
 *     --calibrate short-a.png short-b.png --calibrate-label font/short \
 *     --scores <audit-dir>/scores.json
 *   bun run scripts/harness/console-capture/compare-captures.ts \
 *     --calibrate tall-a.png tall-b.png --calibrate-label font/tall \
 *     --scores <audit-dir>/scores.json
 *
 * ## How a PER-PAGE floor is produced, and why `--threshold` is not one
 *
 * `--threshold 95` is ONE number for every page, and it is the wrong shape: two
 * renders that should be identical do not score 100 %, and what they DO score
 * moves with text density — a short board and a tall one measured 98.91 % and
 * 97.05 % against the same font substitution. A single threshold is therefore
 * either unreachable on the dense pages or vacuous on the sparse ones.
 *
 * The floor is per page, and it is MEASURED rather than chosen. Capture the
 * same side twice — the same render, nothing changed between the two runs —
 * and score one against the other:
 *
 *   # two captures of ONE render, into two folders
 *   bun run …/capture-console.ts --base … --sign-in --out /tmp/floor-a --scheme light
 *   bun run …/capture-console.ts --base … --sign-in --out /tmp/floor-b --scheme light
 *   bun run …/compare-captures.ts --current /tmp/floor-a --target /tmp/floor-b \
 *     --diff /tmp/floor-diff --scores /tmp/floor.json
 *
 * Every row of that `/tmp/floor.json` is what "identical" costs on that page —
 * font rasterisation, a cursor, an animation frame. Feed it back as the gate:
 *
 *   bun run …/compare-captures.ts --current … --target … --diff … --scores … \
 *     --floor-from /tmp/floor.json --require-equal-height --exempt-missing-dark
 *
 * A page passes when `score >= min(98, floor[slug::scheme] - epsilon)`. Two
 * properties are load-bearing. The floor file must come from two captures of
 * the SAME render: score a floor run against a DIFFERENT render and the "floor"
 * silently becomes the design difference it was meant to exclude. And the
 * per-row coverage is PRINTED on every run — a floor file covering three rows
 * leaves the others judged by `--threshold`, or by nothing at all.
 *
 * ## The metric, and the five things it refuses to do
 *
 * Per pair: crop both sides to their COMMON INTERSECTION, run `pixelmatch` at
 * `threshold 0.102` (pixel-threshold.ts) / `includeAA: false`, and score `matched / compared`.
 *
 * 1. **It never rescales.** Resampling invents pixels and flatters the score.
 *    Two images of different heights are compared over the overlap and the
 *    height delta is reported as its own signal, because a 400px difference is
 *    a finding rather than a rounding error.
 * 2. **It refuses to compare across scales.** A page over the capture limit is
 *    captured at DPR 1 while its twin under the limit is at DPR 2, so one is
 *    1440px wide and the other 2880px. That pair is reported by name —
 *    `scale-mismatch` — with a null score, never quietly cropped to 1440 and
 *    scored as if the same content were being compared. The note then reads
 *    each side's MEASURED `cssWidth` out of its `capture.json` to say which of
 *    the two faults it is: the same document at two scales (a `--dpr` fix), or
 *    two documents of different widths (which no `--dpr` reconciles). A side
 *    whose `cssWidth` exceeds its own `viewportWidth` escaped its viewport, and
 *    is named as a broken CAPTURE rather than a design difference.
 * 3. **It refuses a part-count mismatch.** `partN` is only meaningful when both
 *    sides tiled the same document at the same band height; when the counts
 *    differ, `partN` on one side holds different content from `partN` on the
 *    other, and everything past part 1 is noise. Reported as
 *    `part-count-mismatch`, score null.
 * 4. **The corpus score is the unweighted mean of page scores**, not
 *    total-matched over total-pixels. The latter lets one 39,000px-tall page
 *    drown every short one.
 * 5. **It refuses a PNG the manifest does not name.** `capture.json` is the
 *    only source of truth for which files belong to a scheme; a leftover
 *    `<scheme>.png` beside the real parts is stale. See
 *    {@link resolveSideFiles} — it is the one refusal that throws rather than
 *    reporting, because the repair is a delete or a recapture and neither may
 *    happen behind a reviewer's back.
 *
 * Beside each score sit three things the score alone cannot say:
 *
 * - **SSIM**, computed here in pure TypeScript over 8x8 luma blocks. It is
 *   forgiving of the 1px displacement a pixel score over-punishes, so a row
 *   with a high SSIM and a low pixel score reads as DISPLACED, not wrong. It is
 *   the second opinion; pixelmatch is the gate.
 * - **The largest connected diff region's bounding box** — what turns "89%"
 *   into "the footer is 200px too tall". Computed over an 8x8 block grid rather
 *   than per pixel, so the bbox is accurate to +-8px and an 11-megapixel mask
 *   costs milliseconds instead of seconds.
 * - **A diff PNG per pair**, the artefact a reviewer actually reads: the
 *   current-state image washed out, with the differing pixels painted red.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { listDirSync, listSubdirsSync } from '../../lib/drift/walk'
import {
  calibrationSlug,
  defaultCalibrationLabel,
  mergeCalibrations,
  readCalibrations,
  type CalibrationEntry,
} from './calibrations'
import { schemePngsIn } from './capture-file-names'
import { disagreeingSchemes, formatAge, STALE_SIBLING_MS } from './capture-freshness'
import { pairInvalidReason } from './capture-health'
import { pinIsRedundant } from './capture-policy'
import {
  DEFAULT_FLOOR_EPSILON,
  floorKey,
  gateFailures,
  parseExemptions,
  readFloors,
  withExemptions,
  type Exempted,
  type ExemptionOptions,
  type GateOptions,
} from './gates'
import { DEFAULT_PIXEL_THRESHOLD } from './pixel-threshold'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A decoded image, in the shape both pixelmatch and the metrics below want. */
export interface Raster {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/** Why a pair could not be scored, or `ok` when it could. */
/** `invalid-capture`: a side's manifest says it shot a 429 or a loading state. */
export type Alignment =
  'ok' | 'scale-mismatch' | 'part-count-mismatch' | 'missing-side' | 'invalid-capture'

/** A bounding box in image pixels. */
export interface Region {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** One scored page: a slug in a scheme, across however many parts it has. */
export interface PageScore {
  readonly slug: string
  readonly scheme: string
  readonly alignment: Alignment
  /** `matched / compared`, 0..1. Null whenever `alignment` is not `ok`. */
  readonly score: number | null
  readonly ssim: number | null
  readonly comparedPixels: number
  readonly mismatchedPixels: number
  readonly currentHeight: number
  readonly targetHeight: number
  /** Current minus target, CSS px where a manifest was available. */
  readonly heightDelta: number
  readonly currentParts: number
  readonly targetParts: number
  readonly largestDiffRegion: Region | null
  readonly diffFiles: readonly string[]
  readonly note?: string
}

/** A scored page with its exemption resolved — the row `scores.json` carries. */
export type ReportedPage = Exempted<PageScore>

interface Options extends ExemptionOptions, GateOptions {
  readonly current: string
  readonly target: string
  readonly diff: string
  readonly scores: string
  readonly pixelThreshold: number
  readonly includeAA: boolean
  readonly blockSize: number
  readonly only: readonly string[]
  readonly calibrate: readonly string[] | undefined
  readonly calibrateLabel: string | undefined
}

const DEFAULT_BLOCK = 8

// ---------------------------------------------------------------------------
// Pure metrics (unit-tested in compare-captures.test.ts)
// ---------------------------------------------------------------------------

/**
 * The common rectangle of two rasters: the smaller width, the smaller height.
 *
 * Returns `undefined` when the widths differ enough to mean different scales —
 * anything but an exact width match, because two captures of the same corpus at
 * the same viewport differ in width only when their DPR differs.
 */
export const intersectionOf = (a: Raster, b: Raster): Region | undefined =>
  a.width === b.width
    ? { x: 0, y: 0, width: a.width, height: Math.min(a.height, b.height) }
    : undefined

/** Copy the top `height` rows of a raster into a fresh, tightly packed buffer. */
export const cropTop = (raster: Raster, height: number): Raster => {
  const rows = Math.min(height, raster.height)
  return {
    width: raster.width,
    height: rows,
    data: raster.data.subarray(0, raster.width * rows * 4),
  }
}

/** Rec. 601 luminance of the RGBA pixel starting at byte `i`. */
const luma = (d: Uint8Array, i: number): number =>
  0.299 * (d[i] ?? 0) + 0.587 * (d[i + 1] ?? 0) + 0.114 * (d[i + 2] ?? 0)

/**
 * Mean structural similarity over non-overlapping luma blocks.
 *
 * The textbook SSIM uses an 11x11 gaussian window slid one pixel at a time;
 * this walks disjoint `block`x`block` tiles instead. Over a 1440px-wide UI
 * screenshot the two agree to within a few thousandths, and the tiled form is
 * two orders of magnitude cheaper — which matters when the corpus is ~200 pairs
 * and some are 39,000px tall. It is a second opinion, never the gate, so that
 * trade is the right one.
 *
 * Returns 1 for two empty rasters: nothing compared is nothing different.
 */
export const ssim = (a: Raster, b: Raster, block = DEFAULT_BLOCK): number => {
  if (a.width !== b.width || a.height !== b.height)
    throw new Error('ssim needs two rasters of identical size')
  if (a.width === 0 || a.height === 0) return 1
  // Stabilising constants from the original Wang et al. formulation, for 8-bit
  // data: C1 = (0.01 * 255)^2, C2 = (0.03 * 255)^2. They keep the ratio finite
  // where a flat block makes both variance and mean vanish — which on a UI
  // screenshot is most blocks.
  const c1 = 6.5025
  const c2 = 58.5225
  let total = 0
  let blocks = 0
  for (let by = 0; by < a.height; by += block) {
    for (let bx = 0; bx < a.width; bx += block) {
      const w = Math.min(block, a.width - bx)
      const h = Math.min(block, a.height - by)
      const n = w * h
      let sumA = 0
      let sumB = 0
      let sumAA = 0
      let sumBB = 0
      let sumAB = 0
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = ((by + y) * a.width + bx + x) * 4
          const va = luma(a.data, i)
          const vb = luma(b.data, i)
          sumA += va
          sumB += vb
          sumAA += va * va
          sumBB += vb * vb
          sumAB += va * vb
        }
      }
      const meanA = sumA / n
      const meanB = sumB / n
      const varA = sumAA / n - meanA * meanA
      const varB = sumBB / n - meanB * meanB
      const covAB = sumAB / n - meanA * meanB
      total +=
        ((2 * meanA * meanB + c1) * (2 * covAB + c2)) /
        ((meanA * meanA + meanB * meanB + c1) * (varA + varB + c2))
      blocks += 1
    }
  }
  return blocks === 0 ? 1 : total / blocks
}

/**
 * The bounding box of the largest connected run of differing blocks.
 *
 * `mask` is pixelmatch's `diffMask` output: a differing pixel is opaque, every
 * other pixel transparent. The mask is reduced to a block grid (a block differs
 * when any pixel in it does), 4-connected components are found over that grid
 * with an explicit stack, and the largest one's box is scaled back to pixels.
 *
 * Returns `undefined` when nothing differs.
 */
export const largestDiffRegion = (
  mask: Raster,
  block = DEFAULT_BLOCK,
  offsetY = 0
): Region | undefined => {
  const cols = Math.ceil(mask.width / block)
  const rows = Math.ceil(mask.height / block)
  if (cols === 0 || rows === 0) return undefined
  const differs = new Uint8Array(cols * rows)
  for (let y = 0; y < mask.height; y++) {
    const rowBase = y * mask.width * 4
    const cellRow = Math.floor(y / block) * cols
    for (let x = 0; x < mask.width; x++) {
      if ((mask.data[rowBase + x * 4 + 3] ?? 0) > 0) differs[cellRow + Math.floor(x / block)] = 1
    }
  }
  const seen = new Uint8Array(cols * rows)
  let best: Region | undefined
  let bestSize = 0
  for (let start = 0; start < differs.length; start++) {
    if (differs[start] !== 1 || seen[start] === 1) continue
    const stack = [start]
    seen[start] = 1
    let size = 0
    let minX = cols
    let maxX = -1
    let minY = rows
    let maxY = -1
    while (stack.length > 0) {
      const cell = stack.pop() as number
      const cx = cell % cols
      const cy = Math.floor(cell / cols)
      size += 1
      if (cx < minX) minX = cx
      if (cx > maxX) maxX = cx
      if (cy < minY) minY = cy
      if (cy > maxY) maxY = cy
      const neighbours = [
        cx > 0 ? cell - 1 : -1,
        cx < cols - 1 ? cell + 1 : -1,
        cy > 0 ? cell - cols : -1,
        cy < rows - 1 ? cell + cols : -1,
      ]
      for (const n of neighbours) {
        if (n >= 0 && differs[n] === 1 && seen[n] === 0) {
          seen[n] = 1
          stack.push(n)
        }
      }
    }
    if (size > bestSize) {
      bestSize = size
      best = {
        x: minX * block,
        y: minY * block + offsetY,
        width: Math.min((maxX + 1) * block, mask.width) - minX * block,
        height: Math.min((maxY + 1) * block, mask.height) - minY * block,
      }
    }
  }
  return best
}

/** Union of two boxes; used to fold a split page's per-part boxes into one. */
export const unionRegion = (a: Region | undefined, b: Region | undefined): Region | undefined => {
  if (!a) return b
  if (!b) return a
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  }
}

/**
 * The corpus score: the unweighted mean of the page scores that HAVE one.
 *
 * Pages whose alignment failed contribute nothing rather than a zero — a pair
 * that could not be compared is not a pair that scored badly, and averaging a
 * fabricated zero into the headline would make a tooling problem look like a
 * design one. The count of skipped pages is reported beside the mean.
 */
export const corpusMean = (scores: readonly (number | null)[]): number | null => {
  const usable = scores.filter((s): s is number => s !== null)
  return usable.length === 0 ? null : usable.reduce((a, b) => a + b, 0) / usable.length
}

/** What one side's `capture.json` says about its own width and scale. */
export interface WidthFacts {
  readonly cssWidth?: number | undefined
  readonly viewportWidth?: number | undefined
  readonly dpr?: number | undefined
}

/**
 * Say WHY two PNGs of the same page came out different widths.
 *
 * The trigger is always the PNG widths themselves — bytes cannot lie, and a
 * folder may have no manifest at all. What the manifests add is the diagnosis,
 * and there are two genuinely different faults hiding behind one symptom:
 *
 * - **Different scale, same document.** The two `cssWidth`s agree and the
 *   `dpr`s do not: one side split (and so dropped to DPR 1) while its twin did
 *   not. Recapturing either side at a matching `--dpr` fixes it, and nothing is
 *   wrong with the page.
 * - **Different document.** The two `cssWidth`s disagree, so the pages really
 *   are different widths and no DPR setting will reconcile them. When a side's
 *   `cssWidth` also exceeds its own `viewportWidth`, that side escaped its
 *   viewport — the both-axes unlock defect — and it is the capture that is
 *   wrong, not the design.
 *
 * Conflating the two is how a tooling bug gets filed as a design finding.
 */
export const explainWidthMismatch = (
  currentPng: number,
  targetPng: number,
  current: WidthFacts | undefined,
  target: WidthFacts | undefined
): string => {
  const head = `current is ${String(currentPng)}px wide, target ${String(targetPng)}px`
  const escaped = [
    ['current', current],
    ['target', target],
  ].flatMap(([side, facts]) => {
    const f = facts as WidthFacts | undefined
    return f?.cssWidth !== undefined &&
      f.viewportWidth !== undefined &&
      f.cssWidth > f.viewportWidth
      ? [
          `${String(side)} measured ${String(f.cssWidth)} CSS px against a requested viewport of ` +
            `${String(f.viewportWidth)} — that side escaped its viewport and the CAPTURE is wrong, ` +
            'not the design; recapture it',
        ]
      : []
  })
  if (escaped.length > 0) return `${head}. ${escaped.join('; ')}`
  if (current?.cssWidth !== undefined && target?.cssWidth !== undefined) {
    if (current.cssWidth === target.cssWidth)
      return (
        `${head}, but both documents measured ${String(current.cssWidth)} CSS px — this is a ` +
        `device-scale difference (current @${String(current.dpr ?? '?')}x, target ` +
        `@${String(target.dpr ?? '?')}x), almost always one side splitting and dropping to DPR 1. ` +
        'Recapture with a matching --dpr, or lower --max-part-height so both sides split'
      )
    return (
      `${head}, and the documents themselves differ: current measured ` +
      `${String(current.cssWidth)} CSS px, target ${String(target.cssWidth)}. No --dpr setting ` +
      'reconciles this; the two pages are not the same width'
    )
  }
  return (
    `${head} — one side was captured at a different device scale factor; recapture with a ` +
    'matching --dpr, or lower --max-part-height so both sides split. (No capture.json beside ' +
    'these PNGs, so the measured widths could not be consulted.)'
  )
}

/** One folder's `capture.json` entry for one scheme. */
export interface ManifestEntry {
  readonly cssHeight?: number
  readonly cssWidth?: number
  readonly viewportWidth?: number
  readonly dpr?: number
  readonly parts?: number
  /**
   * The split ceiling that capture used, CSS px. Optional because manifests
   * written before the field existed do not carry it.
   */
  readonly maxPartHeight?: number
  readonly files?: readonly string[]
  /** Why the capture is not a picture of the page — see `capture-health.ts`. */
  readonly invalid?: string
}

/**
 * Say WHY two sides of a pair split into different numbers of parts.
 *
 * The part count is not a property of the page alone — it is the page height
 * divided by the ceiling the capture used. So there are two different faults
 * behind one symptom, and only the manifests can tell them apart:
 *
 * - **Different ceilings.** The two `maxPartHeight`s disagree, so the sides
 *   tiled the same document differently and nothing about the design differs.
 *   The fix is a per-slug `capture` block in `board-map.json`, which is what
 *   makes an unflagged recapture correct — `code` and `code-editor` are the two
 *   slugs that need one.
 * - **Different heights at the same ceiling.** A real content difference, and
 *   the row belongs in the review rather than in the tooling.
 *
 * Conflating them is how a missing config line gets filed as a design finding.
 */
export const explainPartMismatch = (
  currentParts: number,
  targetParts: number,
  current: ManifestEntry | undefined,
  target: ManifestEntry | undefined
): string => {
  const head =
    `current split into ${String(currentParts)} part(s), target into ` +
    `${String(targetParts)} — partN holds different content on each side`
  const a = current?.maxPartHeight
  const b = target?.maxPartHeight
  if (a !== undefined && b !== undefined && a !== b)
    return (
      `${head}. The two sides used DIFFERENT split ceilings (current ${String(a)}px, target ` +
      `${String(b)}px), so this is a capture option rather than a design difference — give the ` +
      'slug a `capture` block in board-map.json and recapture both sides'
    )
  if (a === undefined || b === undefined)
    return (
      `${head}. One side's capture.json does not record its maxPartHeight, so the ceilings ` +
      'could not be compared — recapture that side to find out whether this is a design ' +
      'difference or a capture option'
    )
  return (
    `${head}. Both sides split at ${String(a)}px, so the ceilings agree and the documents ` +
    'themselves differ in height — this is a design finding, not a capture option'
  )
}

/** What one side of a pair actually has, once the manifest has been believed. */
export interface SideFiles {
  /** The manifest's own list, in the manifest's own order. */
  readonly files: readonly string[]
  /** Files the manifest names that are not on disk. Non-empty ⇒ `missing-side`. */
  readonly absent: readonly string[]
}

/**
 * Resolve one side's file list, with `capture.json` as the ONLY source of truth.
 *
 * ## Why the manifest wins
 *
 * The DIRECTORY can hold both a bare `<scheme>.png` and `<scheme>.partN.png`: a
 * page that grows past `--max-part-height` is recaptured as parts while the
 * single image from its previous, shorter life stays on disk beside them.
 * Nothing deletes it, and scoring it against a six-part capture would publish a
 * number for a page nobody looked at.
 *
 * So: the manifest names the files, in order, and anything else is wrong.
 *
 * - A `<scheme>` PNG the manifest does not name **throws**, naming the file.
 *   It is stale by construction — `capture-console.ts` writes the manifest in
 *   the same pass that writes the PNGs — and the fix is a delete or a
 *   recapture, neither of which this script may do on a reviewer's behalf.
 * - A manifest entry that names no files throws for the same reason: it cannot
 *   vouch for the PNGs beside it, so it cannot be used to reject them either.
 * - A file the manifest names that is NOT on disk comes back in `absent`, and
 *   the caller reports `missing-side`. That is an incomplete capture, not a
 *   corrupt one, and re-running the capture repairs it.
 * - A scheme absent from both the manifest and the disk is simply absent — a
 *   dark pair with no board, which is a classification, not a fault.
 *
 * `label` is the folder as a reviewer would type it, because the only useful
 * thing an error here can say is which directory to go and look at.
 */
export const resolveSideFiles = (input: {
  readonly label: string
  readonly scheme: string
  readonly present: readonly string[]
  readonly manifest?: ManifestEntry | undefined
}): SideFiles => {
  const { label, scheme, present, manifest } = input
  const onDisk = schemePngsIn(present, scheme)
  const named = manifest?.files ?? []
  if (named.length === 0) {
    if (onDisk.length === 0) return { files: [], absent: [] }
    throw new Error(
      `${label}: ${onDisk.join(', ')} sits in the folder, but capture.json ` +
        `${manifest === undefined ? 'has no entry for' : 'names no files for'} \`${scheme}\` — ` +
        'stale capture — delete it or recapture. The manifest is the only source of truth for ' +
        'which files belong to a scheme; an unnamed PNG scored in place of the real parts ' +
        'compares the wrong image.'
    )
  }
  const claimed = new Set(named)
  const stale = onDisk.filter((f) => !claimed.has(f))
  if (stale.length > 0)
    throw new Error(
      `${label}: ${stale.join(', ')} ${stale.length === 1 ? 'is' : 'are'} not named by ` +
        `capture.json, which lists ${named.join(', ')} for \`${scheme}\` — stale capture — ` +
        'delete it or recapture.'
    )
  return { files: named, absent: named.filter((f) => !present.includes(f)) }
}

/** Classify a pair before any pixel is read. */
export const classifyPair = (current: SideFiles, target: SideFiles): Alignment =>
  current.files.length === 0 ||
  target.files.length === 0 ||
  current.absent.length > 0 ||
  target.absent.length > 0
    ? 'missing-side'
    : current.files.length === target.files.length
      ? 'ok'
      : 'part-count-mismatch'

// ---------------------------------------------------------------------------
// IO
// ---------------------------------------------------------------------------

const readRaster = (path: string): Raster => {
  const png = PNG.sync.read(readFileSync(path))
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) }
}

const writeRaster = (path: string, raster: Raster): void => {
  const png = new PNG({ width: raster.width, height: raster.height })
  png.data = Buffer.from(raster.data.buffer, raster.data.byteOffset, raster.data.length)
  writeFileSync(path, PNG.sync.write(png))
}

/**
 * The readable overlay: the current-state image washed out towards white, with
 * every differing pixel painted opaque red.
 *
 * Built here rather than asked of pixelmatch so that ONE pixelmatch pass gives
 * both artefacts — the mask that drives the bounding box and the picture a
 * reviewer opens. Asking for the overlay directly would leave the mask
 * underivable, because a genuinely red pixel in the content is indistinguishable
 * from a painted one.
 */
const overlayFrom = (current: Raster, mask: Raster): Raster => {
  const out = new Uint8Array(current.data.length)
  for (let i = 0; i < out.length; i += 4) {
    if ((mask.data[i + 3] ?? 0) > 0) {
      out[i] = 255
      out[i + 1] = 0
      out[i + 2] = 0
    } else {
      // 10% of the original over white — enough to place a diff on the page
      // without competing with it for attention.
      out[i] = 255 - Math.round((255 - (current.data[i] ?? 0)) * 0.1)
      out[i + 1] = 255 - Math.round((255 - (current.data[i + 1] ?? 0)) * 0.1)
      out[i + 2] = 255 - Math.round((255 - (current.data[i + 2] ?? 0)) * 0.1)
    }
    out[i + 3] = 255
  }
  return { width: current.width, height: current.height, data: out }
}

/** One compared band: the pixel counts, the mask box, and the SSIM over it. */
interface BandResult {
  readonly compared: number
  readonly mismatched: number
  readonly ssim: number
  readonly region: Region | undefined
  readonly overlay: Raster
}

const compareBand = (
  current: Raster,
  target: Raster,
  options: Options,
  offsetY: number
): BandResult => {
  const box = intersectionOf(current, target)
  if (!box) throw new Error('compareBand needs two rasters of identical width')
  const a = cropTop(current, box.height)
  const b = cropTop(target, box.height)
  const mask: Raster = {
    width: box.width,
    height: box.height,
    data: new Uint8Array(box.width * box.height * 4),
  }
  const mismatched = pixelmatch(a.data, b.data, mask.data, box.width, box.height, {
    threshold: options.pixelThreshold,
    includeAA: options.includeAA,
    diffMask: true,
  })
  return {
    compared: box.width * box.height,
    mismatched,
    ssim: ssim(a, b, options.blockSize),
    region: largestDiffRegion(mask, options.blockSize, offsetY),
    overlay: overlayFrom(a, mask),
  }
}

// ---------------------------------------------------------------------------
// Folder walking
// ---------------------------------------------------------------------------

interface Manifests {
  readonly [scheme: string]: ManifestEntry | undefined
}

const readManifests = (dir: string): Manifests => {
  const path = join(dir, 'capture.json')
  if (!existsSync(path)) return {}
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Manifests
  } catch {
    return {}
  }
}

const listFolders = (dir: string): readonly string[] =>
  existsSync(dir) ? listSubdirsSync(dir).map((abs) => basename(abs)) : []

const comparePage = (slug: string, scheme: string, options: Options): PageScore | undefined => {
  const currentDir = join(options.current, slug)
  const targetDir = join(options.target, slug)
  const currentManifest = readManifests(currentDir)[scheme]
  const targetManifest = readManifests(targetDir)[scheme]
  const side = (dir: string, manifest: ManifestEntry | undefined): SideFiles =>
    resolveSideFiles({
      label: dir,
      scheme,
      present: existsSync(dir) ? listDirSync({ root: dir }).map((abs) => basename(abs)) : [],
      manifest,
    })
  const current = side(currentDir, currentManifest)
  const target = side(targetDir, targetManifest)
  const currentFiles = current.files
  const targetFiles = target.files
  if (currentFiles.length === 0 && targetFiles.length === 0) return undefined

  const base = {
    slug,
    scheme,
    currentHeight: currentManifest?.cssHeight ?? 0,
    targetHeight: targetManifest?.cssHeight ?? 0,
    heightDelta: (currentManifest?.cssHeight ?? 0) - (targetManifest?.cssHeight ?? 0),
    currentParts: currentFiles.length,
    targetParts: targetFiles.length,
  }
  const empty = {
    ...base,
    score: null,
    ssim: null,
    comparedPixels: 0,
    mismatchedPixels: 0,
    largestDiffRegion: null,
    diffFiles: [],
  }

  const invalid = pairInvalidReason(currentManifest, targetManifest)
  if (invalid !== undefined) return { ...empty, alignment: 'invalid-capture', note: invalid }
  const alignment = classifyPair(current, target)
  if (alignment !== 'ok') {
    const absent = [...current.absent, ...target.absent]
    return {
      ...empty,
      alignment,
      note:
        alignment === 'part-count-mismatch'
          ? explainPartMismatch(
              currentFiles.length,
              targetFiles.length,
              currentManifest,
              targetManifest
            )
          : absent.length > 0
            ? `capture.json names ${absent.join(', ')}, which ${
                absent.length === 1 ? 'is' : 'are'
              } not on disk — the capture did not finish; re-run it`
            : `only ${currentFiles.length > 0 ? 'current-state' : 'target-state'} has this scheme`,
    }
  }

  const diffDir = join(options.diff, slug)
  mkdirSync(diffDir, { recursive: true })
  let compared = 0
  let mismatched = 0
  let ssimTotal = 0
  let region: Region | undefined
  const diffFiles: string[] = []
  let offsetY = 0
  for (const [i, currentFile] of currentFiles.entries()) {
    const a = readRaster(join(currentDir, currentFile))
    const b = readRaster(join(targetDir, targetFiles[i] as string))
    if (a.width !== b.width)
      return {
        ...empty,
        alignment: 'scale-mismatch',
        note: explainWidthMismatch(a.width, b.width, currentManifest, targetManifest),
      }
    const band = compareBand(a, b, options, offsetY)
    compared += band.compared
    mismatched += band.mismatched
    ssimTotal += band.ssim
    region = unionRegion(region, band.region)
    const name = currentFile
    writeRaster(join(diffDir, name), band.overlay)
    diffFiles.push(join(slug, name))
    offsetY += a.height
  }
  return {
    ...base,
    alignment: 'ok',
    score: compared === 0 ? null : (compared - mismatched) / compared,
    ssim: ssimTotal / currentFiles.length,
    comparedPixels: compared,
    mismatchedPixels: mismatched,
    largestDiffRegion: region ?? null,
    diffFiles,
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `compare-captures — pixel-score every captured page against its canvas target

  bun run scripts/harness/console-capture/compare-captures.ts [options]

  --current <dir>     current-state folder (default current-state)
  --target <dir>      target-state folder  (default target-state)
  --diff <dir>        where the diff PNGs go (default diff)
  --scores <path>     where scores.json goes (default scores.json)
  --threshold <pct>   list pages below this percentage and exit non-zero
  --require-equal-height  G2 — fail the run on ANY non-zero heightDelta. The
                      pixel score is computed over the common intersection, so
                      missing height is cropped away before comparison and a
                      page can be 4,324px short at 98.28%. Nothing but this
                      gate sees that.
  --require-align     G1 — fail the run on any pair whose alignment is not \`ok\`
                      (part counts equal, widths equal)
  --exempt-missing-dark   excuse a DARK pair that is \`missing-side\` — the 89
                      slugs the canvas has no dark board for. Narrow on purpose:
                      a dark pair that scored badly is still a finding.
  --floor-from <path> G4 — a scores.json from TWO CAPTURES OF THE SAME RENDER.
                      Each row becomes that page's own floor, and a covered page
                      passes when \`score >= min(98, floor - epsilon)\`, not against
                      \`--threshold\`. Coverage is printed; uncovered rows fall
                      back to --threshold. See the file header for how the floor
                      file is produced.
  --floor-epsilon <pp>    how far under its own floor a row may sit, in
                      percentage points (default ${String(DEFAULT_FLOOR_EPSILON)}) — the floor is
                      itself a measurement, and demanding a row reproduce it
                      exactly measures the measurement
  --exemptions <path> JSON of per-slug excuses, each CITING a ruling:
                      \`{ "<slug>": { "dark": "D6-6" } }\`. An exempt row fails
                      no gate. The citation is required.
  --only <slug>       compare just this slug; repeatable
  --pixel-threshold <n>  pixelmatch matching threshold (default ${String(DEFAULT_PIXEL_THRESHOLD)})
  --include-aa        count anti-aliased pixels as differences (default off)
  --block <px>        SSIM / bounding-box block size (default ${String(DEFAULT_BLOCK)})
  --calibrate <a> <b> compare two PNGs directly and append the result to the
                      \`calibration\` list in scores.json — the font check.
                      Existing entries are preserved; re-running a label
                      replaces just that entry.
  --calibrate-label <name>  name this measurement (default: the two basenames).
                      The floor moves with text density, so a short board and a
                      tall one are two findings and want two labels.
`

const flagValue = (argv: readonly string[], name: string): string | undefined => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

export const parseArgs = (argv: readonly string[]): Options => {
  const num = (name: string, fallback: number): number => {
    const raw = flagValue(argv, name)
    if (raw === undefined) return fallback
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`)
    return n
  }
  const thresholdRaw = flagValue(argv, '--threshold')
  const exemptionsPath = flagValue(argv, '--exemptions')
  const floorPath = flagValue(argv, '--floor-from')
  const calibrateAt = argv.indexOf('--calibrate')
  const calibrate =
    calibrateAt >= 0 ? argv.slice(calibrateAt + 1, calibrateAt + 3).filter(Boolean) : undefined
  if (calibrate !== undefined && calibrate.length !== 2)
    throw new Error('--calibrate takes exactly two PNG paths')
  return {
    current: flagValue(argv, '--current') ?? 'current-state',
    target: flagValue(argv, '--target') ?? 'target-state',
    diff: flagValue(argv, '--diff') ?? 'diff',
    scores: flagValue(argv, '--scores') ?? 'scores.json',
    threshold: thresholdRaw === undefined ? undefined : num('--threshold', 95),
    requireEqualHeight: argv.includes('--require-equal-height'),
    requireAlign: argv.includes('--require-align'),
    exemptMissingDark: argv.includes('--exempt-missing-dark'),
    exemptions:
      exemptionsPath === undefined
        ? {}
        : parseExemptions(JSON.parse(readFileSync(exemptionsPath, 'utf8')) as unknown),
    floors:
      floorPath === undefined
        ? {}
        : readFloors(JSON.parse(readFileSync(floorPath, 'utf8')) as unknown),
    floorEpsilon: num('--floor-epsilon', DEFAULT_FLOOR_EPSILON),
    pixelThreshold: num('--pixel-threshold', DEFAULT_PIXEL_THRESHOLD),
    includeAA: argv.includes('--include-aa'),
    blockSize: num('--block', DEFAULT_BLOCK),
    only: argv.flatMap((a, i) => (a === '--only' && argv[i + 1] ? [argv[i + 1] as string] : [])),
    calibrate,
    calibrateLabel: flagValue(argv, '--calibrate-label'),
  }
}

const pct = (value: number | null): string =>
  value === null ? '  n/a ' : `${(value * 100).toFixed(2)}%`

const runCalibration = (options: Options): CalibrationEntry => {
  const [aPath, bPath] = options.calibrate as readonly string[]
  const label = options.calibrateLabel ?? defaultCalibrationLabel(aPath as string, bPath as string)
  const a = readRaster(aPath as string)
  const b = readRaster(bPath as string)
  if (a.width !== b.width)
    throw new Error(
      `calibration inputs differ in width (${String(a.width)} vs ${String(b.width)}) — ` +
        'they must be two renders of the SAME page at the same scale'
    )
  const band = compareBand(a, b, options, 0)
  const score = (band.compared - band.mismatched) / band.compared
  const diffPath = join(options.diff, `calibration-${calibrationSlug(label)}.png`)
  mkdirSync(options.diff, { recursive: true })
  writeRaster(diffPath, band.overlay)
  console.log(
    `Calibration [${label}] — ${pct(score)} match, SSIM ${band.ssim.toFixed(4)}, ` +
      `${String(band.mismatched)} of ${String(band.compared)} px differ`
  )
  console.log(
    'This is the floor a pair of IDENTICAL renders reaches. Any per-page threshold\n' +
      'above it is unreachable for reasons that are not design. The floor moves with\n' +
      'text density, so read the whole `calibration` list, not one entry.'
  )
  return {
    label,
    a: aPath as string,
    b: bPath as string,
    score,
    ssim: band.ssim,
    comparedPixels: band.compared,
    mismatchedPixels: band.mismatched,
    heightDelta: a.height - b.height,
    largestDiffRegion: band.region ?? null,
    diff: diffPath,
    measuredAt: new Date().toISOString(),
  }
}

/** Parse an existing `scores.json`, tolerating absence and corruption. */
const readScoresDocument = (path: string): unknown => {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch {
    return null
  }
}

const main = (argv: readonly string[]): number => {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(HELP)
    return 0
  }
  const options = parseArgs(argv)
  // Read the recorded set back BEFORE rebuilding the report. Without this an
  // ordinary corpus run rewrites `calibration` from scratch and erases every
  // measurement, which is a worse loss than the overwrite it also fixes: a
  // calibration cannot be recomputed once its input PNGs are gone.
  const recorded = readCalibrations(readScoresDocument(options.scores))
  const calibration =
    options.calibrate === undefined
      ? recorded
      : mergeCalibrations(recorded, runCalibration(options))

  const slugs = [...new Set([...listFolders(options.current), ...listFolders(options.target)])]
    .filter((s) => options.only.length === 0 || options.only.includes(s))
    .sort()
  // A folder whose two schemes were captured hours apart is not a pair: the
  // ordinary recapture is `--scheme light`, so a dark entry can sit untouched
  // for days behind a light one while every count in this report reads right.
  // Surfaced as a corpus note rather than a per-page alignment, because it says
  // nothing about whether THIS pair is comparable — only about how much of the
  // corpus was looked at.
  const manifestsFor = (side: 'current' | 'target', slug: string): Manifests =>
    readManifests(join(options[side], slug))
  const staleSchemeNotes = slugs.flatMap((slug) =>
    (['current', 'target'] as const).flatMap((side) => {
      const found = disagreeingSchemes(manifestsFor(side, slug))
      return found === undefined ? [] : [`${slug} (${side}): ${found.reasons.join('; ')}`]
    })
  )

  // A pin exists because the two sides disagreed at the default, and BOTH page
  // heights move underneath it — `code` and `code-editor` crossed the 8000px
  // line downward when the rail-tail spacer went, `table` crossed it upward
  // and came back. Nothing about a stale pin looks
  // wrong: it keeps producing a matched pair, via a band nobody needs. This is
  // the only place that sees both sides, so it is the only place that can ask.
  //
  // REPORT-ONLY. Removing a pin changes what a page captures as, which is a
  // deliberate edit with a measurement behind it, never a tidy-up.
  const redundantPins = slugs.flatMap((slug) =>
    ['light', 'dark'].flatMap((scheme) => {
      const a = manifestsFor('current', slug)[scheme]
      const b = manifestsFor('target', slug)[scheme]
      return a !== undefined && b !== undefined && pinIsRedundant(a, b)
        ? [`pin for ${slug} (${scheme}) is no longer needed — both sides align at the default`]
        : []
    })
  )

  const scored: PageScore[] = []
  for (const slug of slugs) {
    for (const scheme of ['light', 'dark']) {
      const page = comparePage(slug, scheme, options)
      if (page) scored.push(page)
    }
  }
  const pages: readonly ReportedPage[] = withExemptions(scored, options)

  const mean = corpusMean(pages.map((p) => p.score))
  const unscored = pages.filter((p) => p.score === null)
  const exempt = pages.filter((p) => p.exempt !== null)
  const floored = pages.filter((p) => options.floors[floorKey(p.slug, p.scheme)] !== undefined)
  const ranked = [...pages].sort((a, b) => (a.score ?? -1) - (b.score ?? -1))
  const failing = gateFailures(ranked, options)

  const report = {
    generatedAt: new Date().toISOString(),
    current: options.current,
    target: options.target,
    diff: options.diff,
    options: {
      pixelThreshold: options.pixelThreshold,
      includeAA: options.includeAA,
      blockSize: options.blockSize,
      threshold: options.threshold ?? null,
      requireEqualHeight: options.requireEqualHeight,
      requireAlign: options.requireAlign,
      exemptMissingDark: options.exemptMissingDark,
      floorEpsilon: options.floorEpsilon,
    },
    corpus: {
      pages: pages.length,
      scored: pages.length - unscored.length,
      unscored: unscored.length,
      exempt: exempt.length,
      meanScore: mean,
      meanScoreByScheme: Object.fromEntries(
        ['light', 'dark'].map((s) => [
          s,
          corpusMean(pages.filter((p) => p.scheme === s).map((p) => p.score)),
        ])
      ),
    },
    staleSchemes: staleSchemeNotes,
    redundantPins,
    gates: {
      failures: failing.length,
      byGate: Object.fromEntries(
        (['threshold', 'height', 'align', 'floor'] as const).map((g) => [
          g,
          failing.filter((f) => f.gate === g).length,
        ])
      ),
      floorCoverage: { covered: floored.length, of: pages.length },
    },
    pages: ranked,
    calibration,
  }
  mkdirSync(join(options.scores, '..'), { recursive: true })
  writeFileSync(options.scores, `${JSON.stringify(report, null, 2)}\n`)

  if (pages.length > 0) {
    console.log(`\n${String(pages.length)} page(s) compared — worst first:`)
    for (const p of ranked.slice(0, 20))
      console.log(
        `  ${pct(p.score)}  ssim ${p.ssim === null ? ' n/a  ' : p.ssim.toFixed(4)}  ` +
          `dh ${String(p.heightDelta).padStart(6)}  ${p.slug} (${p.scheme})` +
          (p.alignment === 'ok' ? '' : `  ⚠ ${p.alignment}`) +
          (p.alignment === 'invalid-capture' ? ` — ${p.note ?? ''}` : '')
      )
    if (ranked.length > 20)
      console.log(`  … ${String(ranked.length - 20)} more in ${options.scores}`)
    console.log(
      `\nCorpus mean (unweighted): ${pct(mean)} over ${String(report.corpus.scored)} page(s)`
    )
    if (unscored.length > 0)
      console.log(
        `⚠ ${String(unscored.length)} page(s) could not be scored and are excluded from the mean`
      )
    // Printed unconditionally once any exemption is in force, because the
    // number of rows a run declined to judge is exactly as load-bearing as its
    // mean — and a silent exemption is how a gate comes to pass on an empty set.
    if (exempt.length > 0)
      console.log(
        `${String(exempt.length)} page(s) exempt and judged by no gate: ` +
          [...new Set(exempt.map((p) => p.exempt))].sort().join(', ')
      )
    // The coverage census, for the same reason. A floor file covering three of
    // ninety-eight rows leaves ninety-five judged by --threshold or by nothing
    // at all, and that is not readable off a green exit code.
    if (Object.keys(options.floors).length > 0)
      console.log(
        `G4 floor covers ${String(floored.length)} of ${String(pages.length)} page(s); ` +
          `the remaining ${String(pages.length - floored.length)} fall back to ` +
          (options.threshold === undefined
            ? 'NO score gate at all'
            : `--threshold ${String(options.threshold)}`)
      )
  }
  if (staleSchemeNotes.length > 0) {
    printStderr(
      `Warning: ${String(staleSchemeNotes.length)} folder(s) hold two schemes captured more ` +
        `than ${formatAge(STALE_SIBLING_MS)} apart — one half is from another run:`
    )
    for (const note of staleSchemeNotes) printStderr(`  ${note}`)
  }
  // Report-only: removing a pin is a deliberate edit after a fresh measurement.
  for (const note of redundantPins) console.log(note)
  console.log(`→ ${options.scores}`)

  if (failing.length > 0) {
    printStderr(`Error: ${String(failing.length)} gate failure(s):`)
    for (const f of failing) printStderr(`  [${f.gate}] ${f.slug} (${f.scheme}) — ${f.detail}`)
    return 1
  }
  return 0
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
