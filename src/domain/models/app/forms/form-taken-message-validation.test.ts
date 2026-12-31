/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormTakenMessages } from './form-taken-message-validation'

const form = (column: string) => ({
  name: 'join',
  submitTo: { table: 'climbers' },
  fields: [{ kind: 'table-field', column, takenMessage: 'Already registered' }],
})

/** A form whose field `mail` writes the column `target`. */
const renamed = (target: string) => ({
  ...form('mail'),
  submitTo: { table: 'climbers', mapping: { mail: target } },
})

describe('validateFormTakenMessages', () => {
  test('accepts a takenMessage on a column the field holds unique', () => {
    const tables = [{ name: 'climbers', fields: [{ name: 'email', unique: true }] }]
    expect(validateFormTakenMessages([form('email')], tables)).toBeUndefined()
  })

  test('accepts a single-field top-level unique entry', () => {
    const entry = [
      { name: 'climbers', fields: [{ name: 'email' }], unique: [{ fields: ['email'] }] },
    ]
    expect(validateFormTakenMessages([form('email')], entry)).toBeUndefined()
  })

  test('refuses a takenMessage on a column nothing holds unique, naming form and field', () => {
    const tables = [
      { name: 'climbers', fields: [{ name: 'email' }], unique: [{ fields: ['email', 'club'] }] },
    ]
    expect(validateFormTakenMessages([form('email')], tables)).toContain(
      "form 'join' field 'email': takenMessage"
    )
  })

  test('refuses a takenMessage on a column only a named unique rule of several fields holds', () => {
    const tables = [
      {
        name: 'climbers',
        fields: [{ name: 'email' }, { name: 'club' }],
        unique: [{ fields: ['email', 'club'], name: 'uq_climbers_email_club' }],
      },
    ]
    expect(validateFormTakenMessages([form('email')], tables)).toContain('is not unique')
  })

  test('judges the column the field writes through submitTo.mapping', () => {
    const tables = [
      { name: 'climbers', fields: [{ name: 'email', unique: true }, { name: 'mail' }] },
    ]
    expect(validateFormTakenMessages([renamed('email')], tables)).toBeUndefined()
    expect(validateFormTakenMessages([renamed('mail')], tables)).toContain(
      "column 'mail' of table 'climbers' is not unique"
    )
  })

  test('ignores fields without a takenMessage', () => {
    const plain = { ...form('email'), fields: [{ kind: 'table-field', column: 'email' }] }
    expect(validateFormTakenMessages([plain], [{ name: 'climbers', fields: [] }])).toBeUndefined()
  })
})
