/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { pngSizeOf, rasterFilesOf, rasterManifestOf, writeRasterTarget } from './round-trip-rasters'

/** The 24 bytes `pngSizeOf` reads: signature, IHDR length and type, width, height. */
const pngHeader = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

describe('rasterFilesOf', () => {
  test('keeps <page>.<scheme>.png and ignores the rest', () => {
    expect(rasterFilesOf(['home.light.png', 'not-found.dark.png', 'notes.md', 'x.png'])).toEqual([
      { file: 'home.light.png', page: 'home', scheme: 'light' },
      { file: 'not-found.dark.png', page: 'not-found', scheme: 'dark' },
    ])
  })
})

describe('pngSizeOf', () => {
  test('reads the IHDR size and refuses a non-PNG', () => {
    expect(pngSizeOf(pngHeader(2560, 1960))).toEqual({ width: 2560, height: 1960 })
    expect(() => pngSizeOf(new Uint8Array(30))).toThrow('not a PNG')
  })
})

describe('rasterManifestOf', () => {
  test('sizes in CSS px at the raster DPR and shares the live capture options', () => {
    expect(
      rasterManifestOf({
        scheme: 'light',
        size: { width: 2560, height: 1960 },
        dpr: 2,
        live: { viewportWidth: 1280, maxPartHeight: 8000 },
      })
    ).toMatchObject({
      dpr: 2,
      cssWidth: 1280,
      cssHeight: 980,
      viewportWidth: 1280,
      maxPartHeight: 8000,
      files: ['light.png'],
    })
  })
})

describe('writeRasterTarget', () => {
  test('writes one folder per page with the PNG and a manifest per scheme', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-round-trip-rasters-'))
    try {
      const rasters = join(root, 'rasters')
      mkdirSync(rasters)
      writeFileSync(join(rasters, 'home.light.png'), pngHeader(1280, 980))
      writeFileSync(join(rasters, 'home.dark.png'), pngHeader(1280, 990))
      const written = writeRasterTarget({
        rasters,
        current: join(root, 'current'),
        target: join(root, 'target'),
        dpr: 1,
      })
      expect(written).toBe(2)
      const manifest = JSON.parse(
        readFileSync(join(root, 'target', 'home', 'capture.json'), 'utf8')
      ) as Record<string, { cssHeight: number }>
      expect(manifest['light']?.cssHeight).toBe(980)
      expect(manifest['dark']?.cssHeight).toBe(990)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
