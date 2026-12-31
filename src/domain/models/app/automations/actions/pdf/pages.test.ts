/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PdfPagesActionSchema } from './pages'

describe('PdfPagesActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PdfPagesActionSchema)
  const base = { name: 'tidyScan', type: 'pdf', operator: 'pages' } as const
  const file = { step: 'storeScan' }
  const output = { filename: 'scan.pdf' }

  test('decodes delete, extract and reorder with their pages', () => {
    for (const operation of ['delete', 'extract', 'reorder'] as const) {
      const action = decode({ ...base, props: { file, operation, pages: '3,1-2', output } })
      expect(action.props.operation).toBe(operation)
    }
  })

  test('decodes rotate with a quarter turn, with or without pages', () => {
    expect(
      decode({ ...base, props: { file, operation: 'rotate', angle: 90, output } })
    ).toBeTruthy()
    expect(
      decode({ ...base, props: { file, operation: 'rotate', angle: 270, pages: '2', output } })
    ).toBeTruthy()
  })

  test('refuses an angle that is not a quarter turn, and rotate without an angle', () => {
    expect(() =>
      decode({ ...base, props: { file, operation: 'rotate', angle: 45, output } })
    ).toThrow()
    expect(() => decode({ ...base, props: { file, operation: 'rotate', output } })).toThrow()
  })

  test('refuses delete without pages and an unknown operation', () => {
    expect(() => decode({ ...base, props: { file, operation: 'delete', output } })).toThrow()
    expect(() =>
      decode({ ...base, props: { file, operation: 'crop', pages: '1', output } })
    ).toThrow()
  })
})
