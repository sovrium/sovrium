/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { shareMail, shareMailPath } from './record-share-mail-service'

const input = {
  language: 'en' as const,
  sharer: 'Hugo Lambert',
  label: 'Spring fair 2027',
  app: 'atelier-budgets',
  level: 'comment' as const,
  link: 'https://example.test/budgets?record=7',
  endsOn: undefined,
}

describe('shareMail', () => {
  test('names the sharer, the record, the app and the level in English', () => {
    const mail = shareMail(input)
    expect(mail.subject).toBe('Hugo Lambert shared “Spring fair 2027” with you')
    expect(mail.text).toBe(
      'Hugo Lambert gave you access to “Spring fair 2027” in atelier-budgets: Can comment.\n\nOpen it: https://example.test/budgets?record=7'
    )
  })

  test('writes French and the end date when there is one', () => {
    const mail = shareMail({ ...input, language: 'fr', endsOn: '31 décembre 2027' })
    expect(mail.subject).toBe('Hugo Lambert a partagé « Spring fair 2027 » avec vous')
    expect(mail.text).toContain('Votre accès prend fin le 31 décembre 2027.')
  })

  test('escapes every value and keeps the subject on one line', () => {
    const mail = shareMail({ ...input, sharer: 'Eve\r\nBcc: x', label: '<b>x</b>' })
    expect(mail.subject).toBe('Eve Bcc: x shared “<b>x</b>” with you')
    expect(mail.html).not.toContain('<b>')
  })

  test('turns every line and paragraph separator into one space', () => {
    const label = 'Spring\r\nfair\u0085Lyon\u2028 2027\u2029end'
    expect(shareMail({ ...input, label }).subject).toBe(
      'Hugo Lambert shared “Spring fair Lyon 2027 end” with you'
    )
  })
})

describe('shareMailPath', () => {
  test('links to a declared page without parameters, else the root', () => {
    expect(shareMailPath('/budgets', ['/budgets'], '7')).toBe('/budgets?record=7')
    expect(shareMailPath('/other', ['/budgets'], '7')).toBe('/?record=7')
    expect(shareMailPath('/budgets/:id', ['/budgets/:id'], '7')).toBe('/?record=7')
    expect(shareMailPath(undefined, ['/budgets'], '7')).toBe('/?record=7')
  })
})
