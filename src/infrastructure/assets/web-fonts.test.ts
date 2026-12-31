/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  GEIST_SANS_FONT_FILE,
  webFontFileName,
  webFontHref,
  webFontStylesheetUrl,
} from '@/infrastructure/css/theme/fonts/web-font-files'
import { EMBEDDED_WEB_FONTS, readWebFont } from './web-fonts'

/** The woff2 signature, `wOF2`. */
const WOFF2_MAGIC = [0x77, 0x4f, 0x46, 0x32]

describe('EMBEDDED_WEB_FONTS', () => {
  test.each(EMBEDDED_WEB_FONTS.map((font) => [font.name, font] as const))(
    '%s: the hash in its served name is the hash of the embedded bytes',
    async (_name, font) => {
      const bytes = await Bun.file(font.path).bytes()
      expect([...bytes.subarray(0, 4)]).toEqual(WOFF2_MAGIC)
      expect(createHash('sha256').update(bytes).digest('hex').slice(0, 8)).toBe(font.hash)
    }
  )

  test('the stylesheet URL resolves, from /assets/, to the URL the head preloads', () => {
    const resolved = new URL(
      webFontStylesheetUrl(GEIST_SANS_FONT_FILE),
      'https://example.test/assets/output-67241528.css'
    )
    expect(resolved.pathname).toBe(webFontHref(GEIST_SANS_FONT_FILE))
  })
})

describe('readWebFont', () => {
  test('serves the current name as woff2, flagged current', async () => {
    const font = await readWebFont(webFontFileName(GEIST_SANS_FONT_FILE))
    expect(font?.current).toBe(true)
    expect(font?.asset.contentType).toBe('font/woff2')
    expect(font?.asset.bytes.byteLength).toBeGreaterThan(10_000)
  })

  test('serves a known face under a stale hash, flagged not current', async () => {
    const font = await readWebFont('geist-00000000.woff2')
    expect(font?.current).toBe(false)
    expect(font?.asset.contentType).toBe('font/woff2')
  })

  test('misses on an unknown face, a traversal, or a malformed name', async () => {
    expect(await readWebFont('inter-19f9c925.woff2')).toBeUndefined()
    expect(await readWebFont('../geist-19f9c925.woff2')).toBeUndefined()
    expect(await readWebFont('nested/geist-19f9c925.woff2')).toBeUndefined()
    expect(await readWebFont('geist.woff2')).toBeUndefined()
  })
})
