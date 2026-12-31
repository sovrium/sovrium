/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { WRITE_UI_STRINGS } from '@/domain/models/app/languages/interpreter-ui-strings-write'
import { editRefusal, refusedBeforeSending } from './record-drawer-save'
import type { RecordDrawerField } from './record-drawer-field'

const signedAt = {
  name: 'signed_at',
  type: 'datetime',
  label: 'Signed at',
  required: true,
  serverFills: true,
} as RecordDrawerField
const author = {
  name: 'author',
  type: 'single-line-text',
  label: 'Author',
  required: true,
} as RecordDrawerField

describe('refusedBeforeSending', () => {
  test('a required field the server fills on create may be left blank, another is refused', () => {
    const refused = refusedBeforeSending(
      [signedAt, author],
      { signed_at: '', author: '' },
      true,
      {}
    )
    expect(refused.fields).toEqual({ author: 'Author is required' })
  })

  test('on an edit a blank required field is still refused, whoever fills it on create', () => {
    const refused = refusedBeforeSending([signedAt], { signed_at: '' }, false, {})
    expect(refused.banner).toBe('Signed at is required')
  })
})

describe('editRefusal', () => {
  const words = { failed: 'Not saved.', refused: 'Yours no longer.' }
  const before = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const drawPage = (dataset: Readonly<Record<string, string>>) =>
    Object.defineProperty(globalThis, 'document', {
      value: { documentElement: { dataset } },
      configurable: true,
    })

  afterEach(() => {
    if (before === undefined) Reflect.deleteProperty(globalThis, 'document')
    else Object.defineProperty(globalThis, 'document', before)
  })

  test('an edit no answer came for says so in the words the page carries', () => {
    drawPage({ writeWords: JSON.stringify({ 'write.offline': 'Connexion perdue.' }) })
    expect(editRefusal(undefined, undefined, words)).toBe('Connexion perdue.')
  })

  test('on a page carrying none, it says the catalogue sentence in English', () => {
    drawPage({})
    expect(editRefusal(undefined, undefined, words)).toBe(
      String(WRITE_UI_STRINGS['write.offline']?.['en'])
    )
  })

  test('an answer that took the edit refuses nothing', () => {
    expect(editRefusal(200, undefined, words)).toBeUndefined()
  })

  test('a refusal says the server sentence, or its own word', () => {
    expect(editRefusal(400, 'Too long.', words)).toBe('Too long.')
    expect(editRefusal(500, undefined, words)).toBe('Not saved.')
    expect(editRefusal(404, undefined, words)).toBe('Yours no longer.')
  })
})
