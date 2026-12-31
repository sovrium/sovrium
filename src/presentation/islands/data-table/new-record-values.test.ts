/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { newRecordValues, withReadView } from './new-record-values'

const fieldMeta = {
  invoice: { type: 'relationship', newValue: '2' },
  stage: { type: 'single-select', viewValue: { view: 'leads', value: 'Lead' } },
  office: { type: 'single-line-text', newValue: 'Lyon', viewValue: { view: 'leads', value: null } },
}
const through = (session: { readonly id?: string } | undefined) =>
  newRecordValues(withReadView({ fieldMeta }, session).fieldMeta)

describe('newRecordValues', () => {
  test('gives what the configured view says while she reads through it', () => {
    expect(through(undefined)).toEqual({ invoice: '2', stage: 'Lead' })
    expect(through({ id: 'leads' })).toEqual({ invoice: '2', stage: 'Lead' })
  })

  test('keeps only what the filter says once she reads through another, or none', () => {
    expect(through({ id: 'clients' })).toEqual({ invoice: '2', office: 'Lyon' })
    expect(through({})).toEqual({ invoice: '2', office: 'Lyon' })
  })
})
