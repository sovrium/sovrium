/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveImageSource } from './card-template'

/**
 * A card draws an image only from a file that is one: the recorded `mimeType`
 * decides first, the stored key's extension second, and an attachment holding
 * no image gives no image — it never falls through to the text reading. The E2E
 * fixtures seed bare keys, so the recorded-type branch is pinned here.
 */
describe('resolveImageSource — attachment values', () => {
  test('a recorded image type draws the file even when its key has no image extension', () => {
    const record = { photo: { key: 'scan-0042', mimeType: 'image/png', url: '/files/scan-0042' } }
    expect(resolveImageSource('$record.photo', record)).toBe('/files/scan-0042')
  })

  test('a recorded non-image type draws nothing even when its key ends in .png', () => {
    const record = { photo: { key: 'report.png', mimeType: 'application/pdf', url: '/f/report' } }
    expect(resolveImageSource('$record.photo', record)).toBeUndefined()
  })

  test('with no recorded type, the key extension decides', () => {
    expect(
      resolveImageSource('$record.photo', { photo: { key: 'front.jpg', url: '/f/front.jpg' } })
    ).toBe('/f/front.jpg')
    expect(
      resolveImageSource('$record.photo', { photo: { key: 'lease.pdf', url: '/f/lease.pdf' } })
    ).toBeUndefined()
  })

  test('a file with neither a recorded type nor a key is not an image', () => {
    expect(resolveImageSource('$record.photo', { photo: { url: '/f/unknown' } })).toBeUndefined()
  })

  test('several files give the first image among them, preferring the signed URL', () => {
    const record = {
      sheet: [
        { key: 'plan.pdf', signedUrl: '/signed/plan.pdf' },
        { key: 'garden.png', signedUrl: '/signed/garden.png', url: '/f/garden.png' },
        { key: 'porch.png', signedUrl: '/signed/porch.png' },
      ],
    }
    expect(resolveImageSource('$record.sheet', record)).toBe('/signed/garden.png')
  })

  test('several files none of which is an image give no image', () => {
    const record = {
      sheet: [
        { key: 'plan.pdf', url: '/f/plan.pdf' },
        { key: 'lease.docx', url: '/f/lease.docx' },
      ],
    }
    expect(resolveImageSource('$record.sheet', record)).toBeUndefined()
  })

  test('an empty attachment list gives no image', () => {
    expect(resolveImageSource('$record.sheet', { sheet: [] })).toBeUndefined()
  })
})

describe('resolveImageSource — text values', () => {
  test('a web address typed in a column is drawn by the address rule alone', () => {
    const record = { cover: 'https://images.example.com/a.pdf' }
    expect(resolveImageSource('$record.cover', record)).toBe('https://images.example.com/a.pdf')
  })

  test('a script address is refused', () => {
    expect(resolveImageSource('$record.cover', { cover: 'javascript:alert(1)' })).toBeUndefined()
  })
})
