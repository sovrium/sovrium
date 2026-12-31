/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectAttachmentKeys } from './record-purge-attachments'
import type { App } from '@/domain/models/app'

/**
 * The files a record purge deletes. A signing evidence file named by the
 * record — the signature image, the signed document, the proof — is kept: it
 * goes only when its request's retention ends.
 */

const app = {
  name: 'hr',
  buckets: [{ name: 'contracts' }],
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [
        { id: 1, name: 'draft_pdf', type: 'single-attachment', bucket: 'contracts' },
        { id: 2, name: 'signed_pdf', type: 'single-attachment', bucket: 'contracts' },
        { id: 3, name: 'employee_signature', type: 'signature', bucket: 'contracts' },
        { id: 4, name: 'annexes', type: 'multiple-attachments', bucket: 'contracts' },
      ],
    },
  ],
} as unknown as App

describe('collectAttachmentKeys', () => {
  test('collects an ordinary attachment and leaves every evidence key out', () => {
    const record = {
      draft_pdf: 'contract-ada.pdf',
      signed_pdf: 'signature-evidence/requests/r-1/signed.pdf',
      employee_signature: { version: 2, image: 'signature-evidence/requests/r-1/mark-0.png' },
    }
    expect(collectAttachmentKeys(record, app, 'contracts')).toEqual([
      { key: 'contract-ada.pdf', bucket: 'contracts' },
    ])
  })

  test.each([
    ['a list as PostgreSQL answers it', ['rules.pdf', 'plan.pdf']],
    ['a list as SQLite answers it', JSON.stringify(['rules.pdf', 'plan.pdf'])],
    [
      'a list of addresses and details',
      ['/api/buckets/contracts/files/rules.pdf', { key: 'plan.pdf', name: 'Plan' }],
    ],
  ])('collects every file of %s, in the bucket of its field', (_shape, annexes) => {
    expect(collectAttachmentKeys({ annexes }, app, 'contracts')).toEqual([
      { key: 'rules.pdf', bucket: 'contracts' },
      { key: 'plan.pdf', bucket: 'contracts' },
    ])
  })

  test('leaves an evidence key out of a list too', () => {
    const annexes = ['signature-evidence/requests/r-1/signed.pdf', 'plan.pdf']
    expect(collectAttachmentKeys({ annexes }, app, 'contracts')).toEqual([
      { key: 'plan.pdf', bucket: 'contracts' },
    ])
  })

  test('still collects the mark of a signature captured on the record, or stored elsewhere', () => {
    const captured = { employee_signature: { version: 2, image: 'signature-evidence/e-1.png' } }
    expect(collectAttachmentKeys(captured, app, 'contracts')).toEqual([
      { key: 'signature-evidence/e-1.png', bucket: 'contracts' },
    ])
    const record = { employee_signature: JSON.stringify({ image: 'old/mark.png' }) }
    expect(collectAttachmentKeys(record, app, 'contracts')).toEqual([
      { key: 'old/mark.png', bucket: 'contracts' },
    ])
  })
})
