/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `round-trip.ts --edited`: a design tool's own picture of an edited page
 * (`<dir>/rasters/<tool>/<page>.<scheme>.png`) turned into a capture folder
 * `compare-captures.ts` can read as the TARGET side.
 *
 * The comparer believes only `capture.json` (`resolveSideFiles`), so each
 * raster gets a manifest: its measured size in CSS px (pixels ÷ the raster's
 * DPR), one part, and the split ceiling of the live capture it is compared
 * with — the two sides of a pair must agree on that option, or the comparer
 * reports a capture option as a design difference. A raster drawn at another
 * DPR than the live capture is still written: the comparer names the
 * `scale-mismatch`, which is the finding.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

/** A raster file name, read: `<page>.<scheme>.png`. */
export interface RasterFile {
  readonly file: string
  readonly page: string
  readonly scheme: 'light' | 'dark'
}

/** The rasters of a folder; any other file is ignored. */
export const rasterFilesOf = (names: readonly string[]): readonly RasterFile[] =>
  names.flatMap((file) => {
    const match = /^(.+)\.(light|dark)\.png$/.exec(file)
    return match?.[1] === undefined
      ? []
      : [{ file, page: match[1], scheme: match[2] as 'light' | 'dark' }]
  })

/** A PNG's pixel size, read off its IHDR chunk. Throws on anything that is not a PNG. */
export const pngSizeOf = (
  bytes: Uint8Array
): { readonly width: number; readonly height: number } => {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b))
    throw new Error('not a PNG file')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** The manifest entry of one raster, sized in CSS px at `dpr`. */
export const rasterManifestOf = (input: {
  readonly scheme: 'light' | 'dark'
  readonly size: { readonly width: number; readonly height: number }
  readonly dpr: number
  /** The live capture's own entry, for the options both sides must share. */
  readonly live: { readonly viewportWidth?: number; readonly maxPartHeight?: number } | undefined
}): Readonly<Record<string, unknown>> => {
  const cssWidth = Math.round(input.size.width / input.dpr)
  return {
    scheme: input.scheme,
    dpr: input.dpr,
    cssWidth,
    viewportWidth: input.live?.viewportWidth ?? cssWidth,
    cssHeight: Math.round(input.size.height / input.dpr),
    parts: 0,
    ...(input.live?.maxPartHeight === undefined ? {} : { maxPartHeight: input.live.maxPartHeight }),
    files: [`${input.scheme}.png`],
    raster: true,
  }
}

/**
 * Write every raster of `rasters` into `target/<page>/` with its manifest.
 * Returns how many were written; a page the live side did not capture is
 * written too, and the comparer reports it as `missing-side`.
 */
export const writeRasterTarget = (input: {
  readonly rasters: string
  readonly current: string
  readonly target: string
  readonly dpr: number
}): number => {
  const files = rasterFilesOf(readdirSync(input.rasters))
  const byPage = new Map<string, RasterFile[]>()
  for (const raster of files) byPage.set(raster.page, [...(byPage.get(raster.page) ?? []), raster])
  for (const [page, rasters] of byPage) {
    const dir = join(input.target, page)
    mkdirSync(dir, { recursive: true })
    const liveFile = join(input.current, page, 'capture.json')
    const live = existsSync(liveFile)
      ? (JSON.parse(readFileSync(liveFile, 'utf8')) as Record<
          string,
          { viewportWidth?: number; maxPartHeight?: number }
        >)
      : {}
    const manifest = Object.fromEntries(
      rasters.map((raster) => {
        const source = join(input.rasters, raster.file)
        copyFileSync(source, join(dir, `${raster.scheme}.png`))
        return [
          raster.scheme,
          rasterManifestOf({
            scheme: raster.scheme,
            size: pngSizeOf(readFileSync(source)),
            dpr: input.dpr,
            live: live[raster.scheme],
          }),
        ]
      })
    )
    writeFileSync(join(dir, 'capture.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  }
  return files.length
}
