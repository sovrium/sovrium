/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { attachmentStorageKey, planAttachments } from './email-attachment-service'

const PDF = new TextEncoder().encode('%PDF-1.4\n%%EOF\n')
/** A Windows executable's first bytes, claimed below to be a PDF. */
const EXE = new Uint8Array(48).map((_, index) => [0x4d, 0x5a, 0x90][index] ?? 0)

const attachment = (name: string, contentType: string, bytes: Uint8Array) => ({
  name,
  contentType,
  bytes,
})

const bounds = {
  maxCount: 3,
  maxBytes: 64,
  bucket: { allowedMimeTypes: ['application/pdf'] },
}

describe('planAttachments', () => {
  test('stores what is within bounds and of its claimed type, and says why the rest is not', () => {
    const plans = planAttachments(
      [
        attachment('plan.pdf', 'application/pdf', PDF),
        attachment('invoice.pdf', 'application/pdf', EXE),
        attachment('scan.pdf', 'application/pdf', new Uint8Array(100).fill(0x25)),
        attachment('extra.pdf', 'application/pdf', PDF),
      ],
      bounds
    )
    expect(plans.map((plan) => (plan.kind === 'skip' ? plan.skipped : plan.kind))).toEqual([
      'store',
      'type-mismatch',
      'too-large',
      'too-many',
    ])
  })

  test('an unknown claimed type takes the sniffed one; a type the bucket refuses is not stored', () => {
    const [unknown] = planAttachments(
      [attachment('x.bin', 'application/octet-stream', PDF)],
      bounds
    )
    expect(unknown).toMatchObject({ kind: 'store', contentType: 'application/pdf' })
    const [png] = planAttachments([attachment('a.pdf', 'application/pdf', PDF)], {
      ...bounds,
      bucket: { allowedMimeTypes: ['image/png'] },
    })
    expect(png).toMatchObject({ kind: 'skip', skipped: 'not-accepted' })
  })

  test('without a bucket, every attachment is only listed', () => {
    const plans = planAttachments([attachment('plan.pdf', 'application/pdf', PDF)], {
      ...bounds,
      bucket: undefined,
    })
    expect(plans.map((plan) => plan.kind)).toEqual(['list'])
  })
})

describe('attachmentStorageKey', () => {
  test('keeps a safe name under a fresh folder', () => {
    expect(attachmentStorageKey('f1', 'floor plan (v2).pdf')).toBe(
      'inbound-mail/f1/floor-plan-v2-.pdf'
    )
    expect(attachmentStorageKey('f1', '../../etc/passwd')).toBe('inbound-mail/f1/etc-passwd')
    expect(attachmentStorageKey('f1', '')).toBe('inbound-mail/f1/attachment')
  })
})
