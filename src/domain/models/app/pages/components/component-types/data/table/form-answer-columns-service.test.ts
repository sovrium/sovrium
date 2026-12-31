/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formAnswerColumns } from './form-answer-columns-service'

const identity = (text: string) => text

const typeOf = (field: Record<string, unknown>) =>
  formAnswerColumns({ fields: [{ kind: 'standalone', name: 'x', ...field }] }, [], identity)[0]
    ?._fieldType

describe('formAnswerColumns', () => {
  test('derives one body.<field> column per value-carrying field, in order, skipping sections', () => {
    const columns = formAnswerColumns(
      {
        fields: [
          { kind: 'standalone', name: 'full_name', inputType: 'short-text', label: 'Full name' },
          { kind: 'section' },
          { kind: 'standalone', name: 'newsletter', inputType: 'checkbox' },
        ],
      },
      [],
      identity
    )
    expect(columns).toEqual([
      {
        field: 'body.full_name',
        label: 'Full name',
        editable: false,
        _unordered: true,
        _fieldType: 'single-line-text',
      },
      {
        field: 'body.newsletter',
        label: 'newsletter',
        editable: false,
        _unordered: true,
        _fieldType: 'checkbox',
      },
    ])
  })

  test('a table-bound field takes its bound column type and is named by its column', () => {
    const [column] = formAnswerColumns(
      { submitTo: { table: 'leads' }, fields: [{ kind: 'table-field', column: 'budget' }] },
      [{ name: 'leads', fields: [{ name: 'budget', type: 'currency' }] }],
      identity
    )
    expect(column?.field).toBe('body.budget')
    expect(column?._fieldType).toBe('currency')
  })

  test('maps standalone inputs to grid field types, attachments by how many files', () => {
    expect(typeOf({ inputType: 'phone' })).toBe('phone-number')
    expect(typeOf({ inputType: 'radio' })).toBe('single-select')
    expect(typeOf({ inputType: 'attachment' })).toBe('single-attachment')
    expect(typeOf({ inputType: 'attachment', maxFiles: 3 })).toBe('multiple-attachments')
  })

  test('signatures and calculations carry columns; a text calculation has no type', () => {
    const columns = formAnswerColumns(
      {
        fields: [
          { kind: 'signature', name: 'sig' },
          { kind: 'calculation', name: 'total' },
          { kind: 'calculation', name: 'note', format: 'text' },
        ],
      },
      [],
      identity
    )
    expect(columns.map((column) => column._fieldType)).toEqual(['signature', 'number', undefined])
  })

  test('labels go through the translation', () => {
    const [column] = formAnswerColumns(
      {
        fields: [{ kind: 'standalone', name: 'topic', inputType: 'short-text', label: '$t:topic' }],
      },
      [],
      (text) => (text === '$t:topic' ? 'Sujet' : text)
    )
    expect(column?.label).toBe('Sujet')
  })
})
