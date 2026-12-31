/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { exportFileSchema, verifyReportSchema } from './export'

describe('verifyReportSchema', () => {
  test('reports each check, a missing seal being absent rather than failed', () => {
    const report = Schema.decodeSync(verifyReportSchema)({
      valid: true,
      requestId: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
      events: 7,
      erasures: 0,
      checks: [
        { check: 'chain', outcome: 'pass' },
        { check: 'seal', outcome: 'absent' },
      ],
    })
    expect(report.checks[1]?.outcome).toBe('absent')
  })

  test('reports a seal that verifies to no given root as untrusted, not failed', () => {
    const report = Schema.decodeSync(verifyReportSchema)({
      valid: true,
      requestId: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
      events: 9,
      erasures: 0,
      checks: [{ check: 'seal', outcome: 'untrusted', detail: 'self-signed' }],
    })
    expect(report.checks[0]?.outcome).toBe('untrusted')
  })

  test('refuses an unknown check', () => {
    expect(() =>
      Schema.decodeUnknownSync(verifyReportSchema)({
        valid: false,
        requestId: 'x',
        events: 0,
        erasures: 0,
        checks: [{ check: 'vibes', outcome: 'pass' }],
      })
    ).toThrow()
  })
})

describe('exportFileSchema', () => {
  test('carries the bytes beside their fingerprint', () => {
    const file = Schema.decodeSync(exportFileSchema)({
      path: 'signed.pdf',
      role: 'signed-document',
      sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      contentBase64: 'JVBERi0xLjcK',
    })
    expect(file.contentBase64).toBe('JVBERi0xLjcK')
  })
})
