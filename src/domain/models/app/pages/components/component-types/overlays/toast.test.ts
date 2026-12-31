/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ToastTypeLiteral, toastFields } from './toast'

describe('ToastTypeLiteral', () => {
  test('decodes the literal value "toast"', () => {
    const result = Schema.decodeSync(ToastTypeLiteral)('toast')
    expect(result).toBe('toast')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(ToastTypeLiteral)('other')).toThrow()
  })
})

describe('toastFields', () => {
  test('decodes content, i18n and refuses an invalid content', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(toastFields))
    expect(decode({ content: 'Saved', i18n: { 'fr-FR': { content: 'Enregistré' } } })).toEqual({
      content: 'Saved',
      i18n: { 'fr-FR': { content: 'Enregistré' } },
    })
    expect(() => decode({ content: 3 })).toThrow('at ["content"]')
  })

  test('drops a visibility gate, which it does not carry', () => {
    expect(
      Schema.decodeUnknownSync(Schema.Struct(toastFields))({
        visibility: { when: 'authenticated' },
      })
    ).toEqual({})
  })
})

describe('placed toast variant, duration and action', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(toastFields))

  test('decodes a warning toast with an action and a duration', () => {
    const toast = {
      toastVariant: 'warning',
      duration: 2000,
      actionLabel: 'Undo import',
      actionUrl: '/api/imports/imp-77/undo',
    } as const
    expect(decode(toast)).toEqual(toast)
  })

  test('refuses an unknown variant and a duration that is not a positive whole number', () => {
    expect(() => decode({ toastVariant: 'urgent' })).toThrow()
    expect(() => decode({ duration: 0 })).toThrow()
    expect(() => decode({ duration: 1.5 })).toThrow()
  })
})
