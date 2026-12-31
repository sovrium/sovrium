/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SystemDetailSourceSchema } from './system-detail-source'

describe('SystemDetailSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(SystemDetailSourceSchema)

  test('accepts a fully-specified single-record detail source', () => {
    const result = decode({
      endpoint: '/api/admin/automations/runs/:runId',
      param: 'runId',
      recordKey: 'run',
      idKey: 'id',
      query: { include: 'steps' },
    })
    expect(result.endpoint).toBe('/api/admin/automations/runs/:runId')
    expect(result.param).toBe('runId')
    expect(result.recordKey).toBe('run')
    expect(result.idKey).toBe('id')
    expect(result.query).toEqual({ include: 'steps' })
  })

  test('accepts a minimal source (endpoint only) with param/recordKey/idKey resolved at runtime', () => {
    const result = decode({ endpoint: '/api/admin/connections/:id' })
    expect(result.endpoint).toBe('/api/admin/connections/:id')
    expect(result.param).toBeUndefined()
    expect(result.recordKey).toBeUndefined()
    expect(result.idKey).toBeUndefined()
  })

  test('accepts mixed-type static query params', () => {
    const result = decode({
      endpoint: '/api/admin/forms/contact/submissions/:submissionId',
      param: 'submissionId',
      query: { redacted: false, version: 2, include: 'attachments' },
    })
    expect(result.query).toEqual({ redacted: false, version: 2, include: 'attachments' })
  })

  test('follows a channel: bindTo with the params it takes from it', () => {
    const result = decode({
      endpoint: '/api/admin/forms/contact/submissions/:id',
      bindTo: 'submissions-filter',
      sharedFilter: { params: ['reveal'] },
    })
    expect(result.bindTo).toBe('submissions-filter')
    expect(result.sharedFilter).toEqual({ params: ['reveal'] })
  })

  test('refuses an empty list of channel params, as the rows source does', () => {
    expect(() =>
      decode({
        endpoint: '/api/admin/forms/contact/submissions/:id',
        bindTo: 'submissions-filter',
        sharedFilter: { params: [] },
      })
    ).toThrow()
  })

  test('rejects a missing endpoint', () => {
    expect(() => decode({ param: 'runId' })).toThrow()
  })

  test('rejects an empty endpoint', () => {
    expect(() => decode({ endpoint: '' })).toThrow()
  })
})
