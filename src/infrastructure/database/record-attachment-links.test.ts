/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bindingsOfCell } from './record-attachment-links'

describe('bindingsOfCell', () => {
  test('a bare key belongs to the column bucket', () => {
    expect(bindingsOfCell('uuid-lease.pdf', 'documents')).toEqual([
      { key: 'uuid-lease.pdf', bucket: 'documents' },
    ])
  })

  test('a stored metadata object names its own bucket in its url', () => {
    const cell = { filename: 'lease.pdf', url: '/api/buckets/archive/files/uuid-lease.pdf' }
    expect(bindingsOfCell(cell, 'system')).toEqual([{ key: 'uuid-lease.pdf', bucket: 'archive' }])
  })

  test('a multiple-attachments array yields one binding per entry, parsed from TEXT too', () => {
    const raw = JSON.stringify(['uuid-a.png', { url: '/api/buckets/media/files/uuid-b.png' }])
    expect(bindingsOfCell(raw, 'system')).toEqual([
      { key: 'uuid-a.png', bucket: 'system' },
      { key: 'uuid-b.png', bucket: 'media' },
    ])
  })

  test('an empty or unrecognised cell yields nothing', () => {
    expect(bindingsOfCell('', 'system')).toEqual([])
    expect(bindingsOfCell(undefined, 'system')).toEqual([])
    expect(bindingsOfCell({ filename: 'no-url.pdf' }, 'system')).toEqual([])
  })
})
