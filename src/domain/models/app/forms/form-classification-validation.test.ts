/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormClassifications } from './form-classification-validation'

const TABLES = [
  {
    name: 'incident_reports',
    fields: [
      { name: 'email', type: 'email' },
      { name: 'what_happened', type: 'long-text' },
      { name: 'classification', type: 'single-line-text' },
      { name: 'reference', type: 'single-line-text' },
    ],
  },
]

const report = (column: string, extra: Record<string, unknown> = {}) => ({
  name: 'incident-report',
  submitTo: { table: 'incident_reports' },
  fields: [
    { kind: 'table-field', column: 'email' },
    { kind: 'table-field', column: 'what_happened' },
  ],
  classification: { column },
  ...extra,
})

describe('validateFormClassifications', () => {
  test('accepts the label written into a single-line text column no question writes', () => {
    expect(validateFormClassifications([report('classification')], TABLES)).toBeUndefined()
  })

  test('refuses a column the form’s table does not have', () => {
    expect(validateFormClassifications([report('severity')], TABLES)).toBe(
      "Form 'incident-report': classification.column 'severity' is not a column of table 'incident_reports'"
    )
  })

  test('refuses a column that is not a single-line text column', () => {
    expect(validateFormClassifications([report('what_happened')], TABLES)).toBe(
      "Form 'incident-report': classification.column 'what_happened' must be a single-line text column; it is long-text"
    )
  })

  test('refuses a column a question writes, bound or mapped', () => {
    const mapped = report('reference', {
      submitTo: { table: 'incident_reports', mapping: { ref: 'reference' } },
      fields: [{ kind: 'standalone', name: 'ref' }],
    })
    expect(validateFormClassifications([mapped], TABLES)).toBe(
      "Form 'incident-report': classification.column 'reference' is written by question 'ref'; the label is written by the server only"
    )
  })

  test('refuses a column on a form writing no table', () => {
    expect(
      validateFormClassifications(
        [report('classification', { submitTo: { automation: 'triage' } })],
        TABLES
      )
    ).toBe(
      "Form 'incident-report': classification.column needs submitTo.table; the form writes no table"
    )
  })
})
