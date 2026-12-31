/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormRichTextColumns } from './form-rich-text-validation'

const tables = [
  {
    name: 'members',
    fields: [
      { name: 'accent', type: 'single-line-text' },
      { name: 'cover_letter', type: 'rich-text' },
    ],
  },
]

const form = (name: string, extra: Record<string, unknown> = {}) => ({
  name: 'join-the-club',
  submitTo: { table: 'members' },
  fields: [{ kind: 'standalone', name, inputType: 'rich-text' }],
  ...extra,
})

describe('validateFormRichTextColumns', () => {
  test('a rich-text question writing a column of another type is refused, naming both', () => {
    expect(validateFormRichTextColumns([form('accent')], tables)).toBe(
      "Form 'join-the-club': rich-text question 'accent' writes column 'accent', which must be a rich-text column"
    )
  })

  test('the column a mapping sends it to is the one checked', () => {
    expect(
      validateFormRichTextColumns(
        [form('letter', { submitTo: { table: 'members', mapping: { letter: 'accent' } } })],
        tables
      )
    ).toContain("writes column 'accent'")
  })

  test('a rich-text column, a column the table lacks and a form writing no table pass', () => {
    expect(validateFormRichTextColumns([form('cover_letter')], tables)).toBeUndefined()
    expect(validateFormRichTextColumns([form('motivation')], tables)).toBeUndefined()
    expect(validateFormRichTextColumns([form('accent', { submitTo: {} })], tables)).toBeUndefined()
  })
})
