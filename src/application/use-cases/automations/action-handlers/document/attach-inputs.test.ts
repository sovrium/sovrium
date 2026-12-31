/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createRunWrittenFiles, RUN_BYTES } from '../run-written-files'
import { attachInputRefusal, attachInputsRefusal } from './attach-inputs'
import type { App } from '@/domain/models/app'

const app = {
  name: 'clients',
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'signed_contract', read: ['admin'] },
          { field: 'client_file', read: ['admin'] },
        ],
      },
    },
  ],
} as unknown as App

const written = createRunWrittenFiles()
written.record('client-files', 'cover.pdf', RUN_BYTES)

const place = { table: 'clients', recordId: '7', field: 'client_file' }
const contractOf = (recordId: string) => ({
  label: `the file in clients.signed_contract of record ${recordId}`,
  key: 'contrat.pdf',
  record: { table: 'clients', recordId, field: 'signed_contract' },
})

describe('attachInputRefusal', () => {
  test('a file the run brought in qualifies', () => {
    expect(
      attachInputRefusal(app, written, place, { label: 'c', key: 'cover.pdf' })
    ).toBeUndefined()
  })

  test('an attachment of the same record, read as narrowly, qualifies', () => {
    expect(attachInputRefusal(app, written, place, contractOf('7'))).toBeUndefined()
  })

  test('an attachment of another record is refused by name', () => {
    expect(attachInputRefusal(app, written, place, contractOf('8'))).toBe(
      'the file in clients.signed_contract of record 8 is neither a file this run brought in nor an attachment of record 7 of clients'
    )
  })

  test('the same record into a field more people read is refused', () => {
    expect(attachInputRefusal(app, written, { ...place, field: 'summary' }, contractOf('7'))).toBe(
      'the file in clients.signed_contract of record 7 is read by fewer people than clients.summary'
    )
  })

  test('an asset gives no standing', () => {
    expect(
      attachInputRefusal(app, written, place, { label: 'asset "x.pdf"', carriesRunBytes: false })
    ).toContain('asset "x.pdf" is neither')
  })
})

describe('attachInputsRefusal', () => {
  test('the step fails on the first input that qualifies neither way', () => {
    const refusal = attachInputsRefusal(app, written, place, [
      { label: 'c', key: 'cover.pdf' },
      contractOf('8'),
    ])
    expect(refusal).toStartWith("Attachment must reference a file uploaded to this field's bucket")
    expect(refusal).toContain('record 8')
    expect(attachInputsRefusal(app, written, place, [contractOf('7')])).toBeUndefined()
    expect(attachInputsRefusal(app, written, place, [])).toBeUndefined()
  })
})
