/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the pure half of `compare-captures.ts`.
 *
 * The rasters are synthetic and tiny — a few pixels each — because every claim
 * here is arithmetic. A test that decoded a real 39,000px capture would measure
 * pngjs, not this file.
 */

import { describe, expect, test } from 'bun:test'
import {
  calibrationSlug,
  defaultCalibrationLabel,
  mergeCalibrations,
  readCalibrations,
  type CalibrationEntry,
} from './calibrations'
import { schemePngsIn } from './capture-file-names'
import {
  classifyPair,
  resolveSideFiles,
  type SideFiles,
  corpusMean,
  cropTop,
  explainWidthMismatch,
  intersectionOf,
  largestDiffRegion,
  parseArgs,
  ssim,
  type Raster,
} from './compare-captures'

/** Build a solid-colour raster. */
const solid = (width: number, height: number, rgb: readonly [number, number, number]): Raster => {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0]
    data[i + 1] = rgb[1]
    data[i + 2] = rgb[2]
    data[i + 3] = 255
  }
  return { width, height, data }
}

/** Resolve one light-scheme folder, with the label fixed to keep calls short. */
const side = (present: readonly string[], files?: readonly string[]): SideFiles =>
  resolveSideFiles({
    label: 'current-state/table',
    scheme: 'light',
    present,
    ...(files === undefined ? {} : { manifest: { files } }),
  })

/** A stale whole-page PNG sitting beside the real parts. */
const staleFolder = (): SideFiles =>
  side(['light.png', 'light.part1.png', 'light.part2.png'], ['light.part1.png', 'light.part2.png'])

/** A resolved side with every named file present. */
const files = (...names: readonly string[]): SideFiles => ({ files: names, absent: [] })

/** Build a mask in pixelmatch's `diffMask` shape: differing pixels are opaque. */
const mask = (width: number, height: number, differing: readonly (readonly [number, number])[]) => {
  const data = new Uint8Array(width * height * 4)
  for (const [x, y] of differing) data[(y * width + x) * 4 + 3] = 255
  return { width, height, data }
}

describe('intersectionOf', () => {
  test('is the full width and the SHORTER height', () => {
    expect(intersectionOf(solid(10, 8, [0, 0, 0]), solid(10, 5, [0, 0, 0]))).toEqual({
      x: 0,
      y: 0,
      width: 10,
      height: 5,
    })
  })

  test('is symmetric in which side is taller', () => {
    const a = solid(10, 5, [0, 0, 0])
    const b = solid(10, 8, [0, 0, 0])
    expect(intersectionOf(a, b)).toEqual(intersectionOf(b, a) as never)
  })

  test('refuses a width mismatch rather than cropping across scales', () => {
    // 2880 vs 1440 is the DPR-2-against-DPR-1 case. Cropping would compare the
    // left half of one image against the whole of the other and call it 40%.
    expect(intersectionOf(solid(2880, 10, [0, 0, 0]), solid(1440, 10, [0, 0, 0]))).toBeUndefined()
  })
})

describe('cropTop', () => {
  test('keeps the requested number of rows', () => {
    const cropped = cropTop(solid(3, 10, [1, 2, 3]), 4)
    expect(cropped.height).toBe(4)
    expect(cropped.width).toBe(3)
    expect(cropped.data).toHaveLength(3 * 4 * 4)
  })

  test('never grows a raster past its own height', () => {
    expect(cropTop(solid(3, 2, [0, 0, 0]), 99).height).toBe(2)
  })

  test('keeps the TOP rows, which is where the chrome is', () => {
    const raster = solid(1, 2, [0, 0, 0])
    raster.data[0] = 200 // first row red channel
    expect(cropTop(raster, 1).data[0]).toBe(200)
  })
})

describe('ssim', () => {
  test('is 1 for two identical rasters', () => {
    const a = solid(16, 16, [120, 130, 140])
    expect(ssim(a, solid(16, 16, [120, 130, 140]))).toBeCloseTo(1, 10)
  })

  test('falls well below 1 for black against white', () => {
    expect(ssim(solid(16, 16, [0, 0, 0]), solid(16, 16, [255, 255, 255]))).toBeLessThan(0.1)
  })

  test('is more forgiving than a pixel count of a small uniform shift', () => {
    // Every pixel differs, but only slightly: a pixel score would read 0% while
    // SSIM stays high. That gap is exactly what the second opinion is for.
    expect(ssim(solid(16, 16, [128, 128, 128]), solid(16, 16, [132, 132, 132]))).toBeGreaterThan(
      0.9
    )
  })

  test('handles a raster whose size is not a multiple of the block', () => {
    expect(ssim(solid(13, 7, [10, 10, 10]), solid(13, 7, [10, 10, 10]), 8)).toBeCloseTo(1, 10)
  })

  test('treats an empty raster as identical rather than dividing by zero', () => {
    expect(ssim(solid(0, 0, [0, 0, 0]), solid(0, 0, [0, 0, 0]))).toBe(1)
  })

  test('refuses two rasters of different size', () => {
    expect(() => ssim(solid(4, 4, [0, 0, 0]), solid(4, 5, [0, 0, 0]))).toThrow(/identical size/)
  })
})

describe('largestDiffRegion', () => {
  test('is undefined when nothing differs', () => {
    expect(largestDiffRegion(mask(16, 16, []), 8)).toBeUndefined()
  })

  test('boxes a single differing pixel to its block', () => {
    expect(largestDiffRegion(mask(16, 16, [[3, 3]]), 8)).toEqual({
      x: 0,
      y: 0,
      width: 8,
      height: 8,
    })
  })

  test('picks the LARGEST connected region, not the first one found', () => {
    // One lone block top-left; a 2x2 run of blocks bottom-right.
    const differing: [number, number][] = [[0, 0]]
    for (let y = 16; y < 32; y++) for (let x = 16; x < 32; x++) differing.push([x, y])
    expect(largestDiffRegion(mask(32, 32, differing), 8)).toEqual({
      x: 16,
      y: 16,
      width: 16,
      height: 16,
    })
  })

  test('joins blocks that touch edge-on into one region', () => {
    const region = largestDiffRegion(
      mask(32, 8, [
        [0, 0],
        [9, 0],
        [17, 0],
      ]),
      8
    )
    expect(region).toEqual({ x: 0, y: 0, width: 24, height: 8 })
  })

  test('offsets the box by the part origin, so a split page reports page coordinates', () => {
    expect(largestDiffRegion(mask(16, 16, [[3, 3]]), 8, 4500)?.y).toBe(4500)
  })
})

describe('explainWidthMismatch', () => {
  test('names a device-scale difference when both documents measured the same', () => {
    const note = explainWidthMismatch(
      2880,
      1440,
      { cssWidth: 1440, viewportWidth: 1440, dpr: 2 },
      { cssWidth: 1440, viewportWidth: 1440, dpr: 1 }
    )
    expect(note).toContain('both documents measured 1440 CSS px')
    expect(note).toContain('device-scale difference')
    expect(note).toContain('--dpr')
  })

  test('says no --dpr reconciles two documents of different widths', () => {
    const note = explainWidthMismatch(
      1817,
      1440,
      { cssWidth: 1817, viewportWidth: 1817, dpr: 1 },
      { cssWidth: 1440, viewportWidth: 1440, dpr: 1 }
    )
    expect(note).toContain('the documents themselves differ')
    expect(note).toContain('No --dpr setting')
  })

  test('names a side that escaped its viewport as a broken CAPTURE, not a design gap', () => {
    // Read as a design difference, a capture fault would be filed as a review row.
    const note = explainWidthMismatch(
      3634,
      2880,
      { cssWidth: 1817, viewportWidth: 1440, dpr: 2 },
      { cssWidth: 1440, viewportWidth: 1440, dpr: 2 }
    )
    expect(note).toContain('escaped its viewport')
    expect(note).toContain('the CAPTURE is wrong')
    expect(note).toContain('recapture it')
  })

  test('still explains itself when neither side has a manifest', () => {
    const note = explainWidthMismatch(2880, 1440, undefined, undefined)
    expect(note).toContain('current is 2880px wide, target 1440px')
    expect(note).toContain('No capture.json')
  })

  test('always leads with the two PNG widths, which cannot lie', () => {
    for (const note of [
      explainWidthMismatch(10, 20, undefined, undefined),
      explainWidthMismatch(10, 20, { cssWidth: 5, viewportWidth: 5 }, { cssWidth: 5 }),
      explainWidthMismatch(10, 20, { cssWidth: 9, viewportWidth: 5 }, undefined),
    ])
      expect(note.startsWith('current is 10px wide, target 20px')).toBe(true)
  })
})

describe('corpusMean', () => {
  test('is the unweighted mean, so one tall page cannot drown the rest', () => {
    expect(corpusMean([1, 0.5])).toBe(0.75)
  })

  test('excludes unscored pages rather than averaging in a fabricated zero', () => {
    expect(corpusMean([1, null, 0.5])).toBe(0.75)
  })

  test('is null when nothing could be scored', () => {
    expect(corpusMean([null, null])).toBeNull()
    expect(corpusMean([])).toBeNull()
  })
})

describe('schemePngsIn', () => {
  test('claims both the whole-page name and the part names', () => {
    expect(schemePngsIn(['light.png', 'light.part1.png', 'capture.json'], 'light')).toEqual([
      'light.png',
      'light.part1.png',
    ])
  })

  test('never mixes the two schemes', () => {
    expect(schemePngsIn(['light.part1.png', 'dark.part1.png'], 'dark')).toEqual(['dark.part1.png'])
  })

  test('ignores a name that only looks like a part', () => {
    expect(schemePngsIn(['light.partA.png', 'light.part1.jpg'], 'light')).toEqual([])
  })
})

describe('resolveSideFiles', () => {
  test('returns the manifest list, in the manifest order', () => {
    // Not re-sorted here: `capture-console.ts` writes the parts in the order it
    // cut them, and re-deriving that order from the names would be a second
    // opinion about something the manifest already states.
    const resolved = side(
      ['light.part1.png', 'light.part2.png', 'capture.json'],
      ['light.part1.png', 'light.part2.png']
    )
    expect(resolved.files).toEqual(['light.part1.png', 'light.part2.png'])
    expect(resolved.absent).toEqual([])
  })

  test('a stale whole-page PNG beside the real parts throws', () => {
    // Preferring `light.png` over the two parts would score one stale viewport
    // against a two-part capture and report `ok`.
    expect(staleFolder).toThrow(/light\.png/)
    expect(staleFolder).toThrow(/stale capture — delete it or recapture/)
  })

  test('a PNG with no manifest entry at all throws rather than being scored', () => {
    expect(() => side(['light.png'])).toThrow(/stale capture/)
  })

  test('a manifest entry naming no files cannot vouch for the PNGs beside it', () => {
    expect(() => side(['light.png'], [])).toThrow(/stale capture/)
  })

  test('a scheme absent from both the manifest and the disk is absent, not a fault', () => {
    // A dark pair with no board. A classification, and the exemption
    // machinery downstream is what decides whether it fails a run.
    expect(side([], []).files).toEqual([])
    expect(side(['dark.png', 'capture.json'], []).files).toEqual([])
  })

  test('a manifest file that is not on disk comes back as absent, not as a throw', () => {
    // An incomplete capture is repaired by re-running the capture; it is not
    // the corruption a stale file is.
    const resolved = side(['light.part1.png'], ['light.part1.png', 'light.part2.png'])
    expect(resolved.absent).toEqual(['light.part2.png'])
  })
})

describe('classifyPair', () => {
  test('matching part counts are comparable', () => {
    expect(classifyPair(files('a'), files('b'))).toBe('ok')
    expect(classifyPair(files('a', 'b'), files('c', 'd'))).toBe('ok')
  })

  test('differing part counts are named, not silently truncated', () => {
    // partN on one side holds different content from partN on the other, so
    // everything past part 1 would be noise dressed up as a score.
    expect(classifyPair(files('a'), files('b', 'c'))).toBe('part-count-mismatch')
  })

  test('an absent side is named separately from a mismatch', () => {
    expect(classifyPair(files(), files('b'))).toBe('missing-side')
    expect(classifyPair(files('a'), files())).toBe('missing-side')
  })

  test('a manifest file missing on disk is missing-side, however the counts look', () => {
    expect(classifyPair({ files: ['a'], absent: ['a'] }, files('b'))).toBe('missing-side')
  })
})

describe('parseArgs', () => {
  test('carries the documented defaults', () => {
    const o = parseArgs([])
    expect(o.pixelThreshold).toBe(0.102)
    expect(o.includeAA).toBe(false)
    expect(o.blockSize).toBe(8)
    expect(o.threshold).toBeUndefined()
    expect(o.calibrate).toBeUndefined()
  })

  test('reads a percentage threshold', () => {
    expect(parseArgs(['--threshold', '95']).threshold).toBe(95)
  })

  test('takes exactly two paths for --calibrate', () => {
    expect(parseArgs(['--calibrate', 'a.png', 'b.png']).calibrate).toEqual(['a.png', 'b.png'])
    expect(() => parseArgs(['--calibrate', 'a.png'])).toThrow(/exactly two/)
  })

  test('refuses a non-numeric threshold instead of comparing against NaN', () => {
    expect(() => parseArgs(['--threshold', 'high'])).toThrow(/positive/)
  })

  test('reads an optional calibration label', () => {
    expect(parseArgs(['--calibrate', 'a.png', 'b.png']).calibrateLabel).toBeUndefined()
    expect(
      parseArgs(['--calibrate', 'a.png', 'b.png', '--calibrate-label', 'font/tall']).calibrateLabel
    ).toBe('font/tall')
  })
})

describe('parseArgs — the gate flags', () => {
  test('every gate is OFF unless it is asked for', () => {
    const o = parseArgs([])
    expect(o.requireEqualHeight).toBe(false)
    expect(o.requireAlign).toBe(false)
    expect(o.exemptMissingDark).toBe(false)
    expect(o.exemptions).toEqual({})
    expect(o.floors).toEqual({})
    expect(o.floorEpsilon).toBe(0.05)
  })

  test('reads a floor epsilon in percentage points', () => {
    expect(parseArgs(['--floor-epsilon', '0.2']).floorEpsilon).toBe(0.2)
  })

  test('reads the three gate flags', () => {
    const o = parseArgs(['--require-equal-height', '--require-align', '--exempt-missing-dark'])
    expect(o.requireEqualHeight).toBe(true)
    expect(o.requireAlign).toBe(true)
    expect(o.exemptMissingDark).toBe(true)
  })
})

/** A calibration entry with only the fields these rules actually read. */
const entry = (label: string, score = 0.99): CalibrationEntry =>
  ({ label, score }) as CalibrationEntry

describe('defaultCalibrationLabel', () => {
  test('names an unlabelled measurement by its two basenames', () => {
    expect(defaultCalibrationLabel('/private/tmp/x/a.png', '/other/b.png')).toBe('a.png vs b.png')
  })

  test('is stable, so re-running the same pair replaces rather than accumulates', () => {
    expect(defaultCalibrationLabel('/a/x.png', '/b/y.png')).toBe(
      defaultCalibrationLabel('/a/x.png', '/b/y.png')
    )
  })
})

describe('calibrationSlug', () => {
  test('collapses a label into a filesystem-safe token', () => {
    expect(calibrationSlug('font-static-vs-variable/short')).toBe('font-static-vs-variable-short')
    expect(calibrationSlug('Font Static VS Variable')).toBe('font-static-vs-variable')
  })

  test('distinct labels get distinct diff files, which is the point', () => {
    // `diff/calibration.png` was a fixed name, so a second measurement
    // silently overwrote the first one's image.
    expect(calibrationSlug('font/short')).not.toBe(calibrationSlug('font/tall'))
  })

  test('cannot escape the diff directory', () => {
    expect(calibrationSlug('../../etc/passwd')).toBe('etc-passwd')
    expect(calibrationSlug('/absolute/path')).toBe('absolute-path')
  })

  test('never yields an empty file name', () => {
    expect(calibrationSlug('///')).toBe('calibration')
    expect(calibrationSlug('')).toBe('calibration')
  })
})

describe('mergeCalibrations', () => {
  test('keeps both measurements, which a single object could not', () => {
    // The finding IS the pair: the floor moves with text density, so 98.91 on a
    // short board and 97.05 on a tall one are two data points, not a correction.
    const merged = mergeCalibrations([entry('font/short', 0.9891)], entry('font/tall', 0.9705))
    expect(merged.map((e) => e.label)).toEqual(['font/short', 'font/tall'])
    expect(merged.map((e) => e.score)).toEqual([0.9891, 0.9705])
  })

  test('re-running a label REPLACES that entry rather than duplicating it', () => {
    const merged = mergeCalibrations(
      [entry('font/short', 0.9891), entry('font/tall', 0.9705)],
      entry('font/short', 0.9899)
    )
    expect(merged).toHaveLength(2)
    expect(merged.find((e) => e.label === 'font/short')?.score).toBe(0.9899)
  })

  test('orders by label, so the file does not churn on re-runs', () => {
    const merged = mergeCalibrations([entry('b'), entry('c')], entry('a'))
    expect(merged.map((e) => e.label)).toEqual(['a', 'b', 'c'])
  })

  test('starts a list from nothing', () => {
    expect(mergeCalibrations([], entry('only')).map((e) => e.label)).toEqual(['only'])
  })
})

describe('readCalibrations', () => {
  test('recovers a recorded list, so a corpus run does not erase it', () => {
    // `main` rebuilds the whole report each run; without reading these back an
    // ordinary comparison wrote `calibration: null` over every measurement.
    const recovered = readCalibrations({ calibration: [entry('font/short'), entry('font/tall')] })
    expect(recovered.map((e) => e.label)).toEqual(['font/short', 'font/tall'])
  })

  test('migrates a legacy single-object calibration rather than dropping it', () => {
    // Written before the field became a list, and not reproducible once its
    // input PNGs are gone.
    const recovered = readCalibrations({ calibration: { score: 0.9891, a: 'a.png', b: 'b.png' } })
    expect(recovered).toHaveLength(1)
    expect(recovered[0]?.label).toBe('unlabelled')
    expect(recovered[0]?.score).toBe(0.9891)
  })

  test('is empty for an absent, null or unparsed document', () => {
    expect(readCalibrations(null)).toEqual([])
    expect(readCalibrations(undefined)).toEqual([])
    expect(readCalibrations({})).toEqual([])
    expect(readCalibrations({ calibration: null })).toEqual([])
  })

  test('drops non-object members instead of carrying junk forward', () => {
    expect(
      readCalibrations({ calibration: [null, 'x', entry('real')] }).map((e) => e.label)
    ).toEqual(['real'])
  })
})

describe('a template FRAME capture.json is an ordinary single-part side', () => {
  // Frame mode writes the same manifest a short console page does — one file,
  // `parts: 0` — plus `frame` / `mask` / `clock`, which the comparer ignores.
  // So --floor-from, --require-equal-height, --require-align and --exemptions
  // need no change to read it; this pins that they do not have to.
  const frameManifest = {
    scheme: 'light',
    dpr: 2,
    cssWidth: 1280,
    viewportWidth: 1280,
    cssHeight: 900,
    parts: 0,
    maxPartHeight: 8000,
    viewportFloored: false,
    files: ['light.png'],
    capturedAt: '2026-09-24T08:00:00.000Z',
    frame: 0,
    mask: [{ selector: '[data-proposed]', matched: 1 }],
    clock: '2026-09-24T08:00:00.000Z',
  }

  test('resolves to its one named file, and pairs as ok', () => {
    const side = resolveSideFiles({
      label: 'frame',
      scheme: 'light',
      present: ['light.png', 'capture.json'],
      manifest: frameManifest,
    })
    expect(side).toEqual({ files: ['light.png'], absent: [] })
    expect(classifyPair(side, side)).toBe('ok')
  })
})
