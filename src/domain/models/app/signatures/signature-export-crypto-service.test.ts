/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { cryptographicCheckLines } from './signature-export-crypto-service'
import type { ExportManifest } from '@/domain/models/api/signatures/export'

const HASH = 'a'.repeat(64)

/** An export whose chain holds `events`, and no files. */
const manifestWith = (
  events: readonly { readonly type: string; readonly data: Record<string, unknown> }[]
): ExportManifest =>
  ({
    format: 'sovrium-signature-export',
    version: 1,
    evidence: {
      version: 1,
      request: { id: '00000000-0000-4000-8000-000000000000', flow: 'f', basis: 'contract' },
      document: { algorithm: 'sha-256', hash: HASH, pages: 1 },
      statements: {},
      signers: [],
      events: events.map((event, index) => ({
        ...{ seq: index + 1, type: event.type, at: '2026-11-03T10:00:00.000Z', data: event.data },
        ...{ prevHash: HASH, hash: String(index).repeat(64).slice(0, 64) },
      })),
      head: { hash: HASH },
    },
    files: [],
  }) as unknown as ExportManifest

describe('cryptographicCheckLines', () => {
  test('an export with no seal and no timestamp has nothing to check', async () => {
    expect(await cryptographicCheckLines(manifestWith([{ type: 'sent', data: {} }]), [])).toEqual({
      seal: undefined,
      timestamp: undefined,
    })
  })

  test('a sealed request whose documents are missing fails the seal', async () => {
    const lines = await cryptographicCheckLines(
      manifestWith([{ type: 'sealed', data: { level: 'b-b', certificateSha256: HASH } }]),
      []
    )
    expect(lines.seal).toMatchObject({ outcome: 'fail' })
  })

  test('a timestamp that stamps no event of the chain fails', async () => {
    const lines = await cryptographicCheckLines(
      manifestWith([
        { type: 'sent', data: {} },
        {
          type: 'completed',
          data: { timestamp: { authority: 'https://tsa', token: 'AA==', anchoredHash: HASH } },
        },
      ]),
      []
    )
    expect(lines.timestamp).toEqual({
      check: 'timestamp',
      outcome: 'fail',
      detail: 'the timestamp stamps no event of this chain',
    })
  })
})
