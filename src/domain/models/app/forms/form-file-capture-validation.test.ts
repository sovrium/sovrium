/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { takesFile, validateFormFileCaptures } from './form-file-capture-validation'

const readings = {
  name: 'readings',
  fields: [
    { name: 'meter', type: 'integer' },
    { name: 'photo', type: 'single-attachment' },
    { name: 'annexes', type: 'multiple-attachments' },
  ],
}

const boundForm = (column: string) => ({
  name: 'reading',
  submitTo: { table: 'readings' },
  fields: [{ kind: 'table-field', column, capture: 'environment' }],
})

describe('takesFile', () => {
  test('a standalone attachment field takes a file, a number field does not', () => {
    expect(takesFile({ kind: 'standalone', inputType: 'attachment' }, undefined)).toBe(true)
    expect(takesFile({ kind: 'standalone', inputType: 'number' }, undefined)).toBe(false)
  })

  test('a table-bound field takes a file over an attachment column only', () => {
    expect(takesFile({ kind: 'table-field', column: 'photo' }, readings)).toBe(true)
    expect(takesFile({ kind: 'table-field', column: 'annexes' }, readings)).toBe(true)
    expect(takesFile({ kind: 'table-field', column: 'meter' }, readings)).toBe(false)
    expect(takesFile({ kind: 'table-field', column: 'photo' }, undefined)).toBe(false)
  })

  test('a signature or a section takes no file', () => {
    expect(takesFile({ kind: 'signature' }, undefined)).toBe(false)
    expect(takesFile({ kind: 'section' }, undefined)).toBe(false)
  })
})

describe('validateFormFileCaptures', () => {
  test('accepts capture on an attachment field, standalone or bound', () => {
    const standalone = {
      name: 'reading',
      fields: [{ kind: 'standalone', name: 'photo', inputType: 'attachment', capture: 'user' }],
    }
    expect(validateFormFileCaptures([standalone, boundForm('photo')], [readings])).toBeUndefined()
  })

  test('accepts a form whose fields declare no capture', () => {
    const plain = { name: 'reading', fields: [{ kind: 'standalone', name: 'meter' }] }
    expect(validateFormFileCaptures([plain], [])).toBeUndefined()
  })

  test('refuses capture on a standalone field that takes no file, naming form and field', () => {
    const numberField = {
      name: 'reading',
      fields: [{ kind: 'standalone', name: 'meter', inputType: 'number', capture: 'environment' }],
    }
    const message = validateFormFileCaptures([numberField], [])
    expect(message).toContain("form 'reading' field 'meter'")
    expect(message).toContain('`capture`')
    expect(message).toContain('attachment')
  })

  test('refuses capture on a field bound to a column that holds no file', () => {
    expect(validateFormFileCaptures([boundForm('meter')], [readings])).toContain(
      "form 'reading' field 'meter'"
    )
  })
})
