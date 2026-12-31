/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { synthFile } from './synth-files'

describe('synthFile', () => {
  test('each kind carries its magic bytes and MIME type', () => {
    const png = synthFile('a.png', 'png')
    expect(png.mimeType).toBe('image/png')
    expect([...png.buffer.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
    const pdf = synthFile('a.pdf', 'pdf')
    expect(pdf.buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(pdf.buffer.toString('latin1')).toContain('%%EOF')
    const csv = synthFile('a.csv', 'csv')
    expect(csv.mimeType).toBe('text/csv')
    expect(csv.buffer.toString('utf8').split('\n')[0]).toBe('name,quantity')
  })

  test('keeps the name the scenario gave', () => {
    expect(synthFile('logo.png', 'png').name).toBe('logo.png')
  })
})
