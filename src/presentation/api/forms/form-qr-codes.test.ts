/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { encodeQrSvg } from '@/domain/models/app/links/qr-code-service'
import { formQrCodes } from './form-qr-codes'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const booking = { name: 'table-booking', title: 'Book a table', path: '/book' } as unknown as Form
const brunch = { name: 'jazz-brunch', title: 'Brunch & <b>jazz</b>' } as unknown as Form

const app = {
  name: 'cafe',
  forms: [booking, brunch],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as unknown as App

/** The encoder, counting what it is asked to draw. */
const counting = () => {
  const drawn: string[] = []
  const encode: typeof encodeQrSvg = (text, options) => {
    drawn.push(text)
    return encodeQrSvg(text, options)
  }
  return { drawn, encode }
}

const ORIGIN = 'https://cafe-lumiere.example'

describe('formQrCodes', () => {
  test('a code is drawn once per form and declared language, however often it is read', () => {
    const { drawn, encode } = counting()
    const codes = formQrCodes(app, encode)
    const reads = Array.from({ length: 50 }, () => [
      codes.codeOf(booking, undefined, ORIGIN),
      codes.codeOf(booking, 'fr', ORIGIN),
      codes.codeOf(booking, 'xx', ORIGIN),
      codes.codeOf(brunch, 'en', ORIGIN),
    ])
    expect(reads.flat().every((code) => code.ok)).toBe(true)
    expect(drawn).toEqual([
      `${ORIGIN}/book`,
      `${ORIGIN}/book?lang=fr`,
      `${ORIGIN}/forms/jazz-brunch?lang=en`,
    ])
  })

  test('the cache holds at most the forms times the languages, an undeclared one read as none', () => {
    const { drawn, encode } = counting()
    const codes = formQrCodes(app, encode)
    const asked = [undefined, 'en', 'fr', 'de', 'zz', '../x']
    for (const form of [booking, brunch]) for (const lang of asked) codes.codeOf(form, lang, ORIGIN)
    // Two forms, each in its two languages and with none: six codes, whatever else is asked.
    expect(drawn).toHaveLength(6)
  })

  test('the image is named in the language asked, the title escaped', () => {
    const codes = formQrCodes(app)
    const french = codes.codeOf(booking, 'fr', ORIGIN)
    expect(french.ok && french.value).toContain('<title>Code QR du formulaire Book a table</title>')
    const english = codes.codeOf(brunch, undefined, ORIGIN)
    expect(english.ok && english.value).toContain(
      '<title>QR code for Brunch &amp; &lt;b&gt;jazz&lt;/b&gt;</title>'
    )
  })

  test('a new origin draws the codes again', () => {
    const { drawn, encode } = counting()
    const codes = formQrCodes(app, encode)
    codes.codeOf(booking, undefined, ORIGIN)
    codes.codeOf(booking, undefined, 'https://elsewhere.example')
    expect(drawn).toEqual([`${ORIGIN}/book`, 'https://elsewhere.example/book'])
  })
})
