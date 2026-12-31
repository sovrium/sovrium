/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FORM_WORD_KEYS,
  HELD_FORM_WORDS,
  SHIPPED_FORM_WORDS,
  formWordLanguageOf,
  formWordTagOf,
  isFormWordKey,
  shippedFormWord,
  shipsFormWords,
} from './form-words'

/** The forty languages shipped beside English and French. */
const SHIPPED = [
  'af',
  'ar',
  'bg',
  'bn',
  'ca',
  'cs',
  'da',
  'de',
  'el',
  'es',
  'et',
  'fa',
  'fi',
  'he',
  'hi',
  'hr',
  'hu',
  'id',
  'it',
  'ja',
  'ko',
  'lt',
  'lv',
  'ms',
  'nb',
  'nl',
  'pl',
  'pt',
  'ro',
  'ru',
  'sk',
  'sl',
  'sr',
  'sv',
  'th',
  'tr',
  'uk',
  'ur',
  'vi',
  'zh',
]

/** The languages written right to left, whose pages are declared `direction: rtl`. */
const RIGHT_TO_LEFT = ['ar', 'fa', 'he', 'ur']

/** Hebrew and Arabic-script letters. */
const RTL_SCRIPT = /[֐-׿؀-ۿ]/u

describe('form words', () => {
  test('are the form., forms., date picker and signature pad keys, plus dialog.cancel and toast.dismiss', () => {
    expect(isFormWordKey('form.submit')).toBe(true)
    expect(isFormWordKey('forms.closed')).toBe(true)
    expect(isFormWordKey('datePicker.pick')).toBe(true)
    expect(isFormWordKey('dateRangePicker.preset.today')).toBe(true)
    expect(isFormWordKey('signaturePad.sign')).toBe(true)
    expect(isFormWordKey('dialog.cancel')).toBe(true)
    expect(isFormWordKey('toast.dismiss')).toBe(true)
    expect(isFormWordKey('datatable.save')).toBe(false)
    expect(isFormWordKey('dialog.close')).toBe(false)
    expect(isFormWordKey('datePicker.dayLetters')).toBe(false)
    expect(isFormWordKey('form.editNamed')).toBe(false)
  })

  test('include the duration, range and named time refusals', () => {
    expect(FORM_WORD_KEYS).toEqual(
      expect.arrayContaining([
        'form.durationHours',
        'form.durationMinutes',
        'form.durationValue',
        'form.rangeStart',
        'form.rangeEnd',
        'form.rangeValue',
        'form.invalidTimeNamed',
        'form.invalidDurationNamed',
        'form.invalidDateRangeNamed',
        'form.rangeEndBeforeStartNamed',
      ])
    )
  })

  test('ship in exactly the forty languages beside English and French', () => {
    expect(Object.keys(SHIPPED_FORM_WORDS).toSorted()).toEqual(SHIPPED)
  })

  test('hold Irish, Icelandic, Swahili and Filipino for review, written but never served', () => {
    expect(Object.keys(HELD_FORM_WORDS).toSorted()).toEqual(['ga', 'is', 'sw', 'tl'])
    for (const [code, held] of Object.entries(HELD_FORM_WORDS)) {
      expect(held.reviewed, code).toBe(false)
      expect(Object.keys(held.words).length, code).toBeGreaterThan(0)
      expect(shipsFormWords(code), code).toBe(false)
      expect(shippedFormWord('form.submit', `${code}-XX`), code).toBeUndefined()
    }
    expect(shipsFormWords('fil-PH')).toBe(false)
  })

  test('read a tag by its primary subtag, through the aliases', () => {
    expect(formWordLanguageOf('nb-NO')).toBe('nb')
    expect(formWordLanguageOf('no')).toBe('nb')
    // A tag naming an object's own property reads no alias, and is a string or nothing.
    expect(formWordLanguageOf('constructor')).toBe('constructor')
    expect(formWordLanguageOf('__proto__')).toBe('__proto__')
    expect(formWordLanguageOf('constructor-Latn')).toBe('constructor')
    expect(formWordLanguageOf('toString-Cyrl')).toBeUndefined()
    expect(formWordLanguageOf('pt-PT')).toBe('pt')
    expect(formWordLanguageOf('pt-BR')).toBe('pt')
    expect(formWordLanguageOf('fil')).toBe('tl')
    expect(formWordLanguageOf('iw')).toBe('he')
    expect(formWordLanguageOf('in')).toBe('id')
    expect(formWordLanguageOf('DE-de')).toBe('de')
  })

  test('read Chinese as simplified only, and Serbian in Cyrillic only', () => {
    for (const tag of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-Hans-CN']) {
      expect(formWordLanguageOf(tag), tag).toBe('zh')
    }
    for (const tag of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW']) {
      expect(formWordLanguageOf(tag), tag).toBeUndefined()
    }
    for (const tag of ['sr', 'sr-Cyrl', 'sr-Cyrl-RS', 'sr-RS', 'sr-ME', 'sr-BA']) {
      expect(formWordLanguageOf(tag), tag).toBe('sr')
    }
    for (const tag of ['sr-Latn', 'sr-Latn-RS']) {
      expect(formWordLanguageOf(tag), tag).toBeUndefined()
    }
  })

  test('read nothing for Nynorsk or a script other than the shipped one', () => {
    expect(formWordLanguageOf('nn')).toBeUndefined()
    expect(formWordLanguageOf('nn-NO')).toBeUndefined()
    expect(formWordLanguageOf('ms-Arab')).toBeUndefined()
    expect(formWordLanguageOf('hi-Latn')).toBeUndefined()
    expect(formWordLanguageOf('ar-Arab')).toBe('ar')
    expect(formWordLanguageOf('de-Latn-DE')).toBe('de')
  })

  test("read a page's language by the locale its app declares", () => {
    const languages = {
      supported: [{ code: 'zh', locale: 'zh-TW' }, { code: 'pt', locale: 'pt-PT' }, { code: 'de' }],
    }
    expect(formWordTagOf('zh', languages)).toBe('zh-TW')
    expect(formWordTagOf('pt-PT', languages)).toBe('pt-PT')
    expect(formWordTagOf('de', languages)).toBe('de')
    expect(formWordTagOf('ja', languages)).toBe('ja')
    expect(shippedFormWord('form.submit', 'zh', languages)).toBeUndefined()
    expect(shippedFormWord('form.submit', 'pt', languages)).toBe(
      SHIPPED_FORM_WORDS['pt']?.['form.submit']
    )
  })

  test('answer the shipped word of a tag, and nothing for a language not shipped', () => {
    expect(shippedFormWord('form.submit', 'de-DE')).toBe('Absenden')
    expect(shippedFormWord('form.submit', 'cy')).toBeUndefined()
    expect(shipsFormWords('en-GB')).toBe(true)
    expect(shipsFormWords('fr')).toBe(true)
    expect(shipsFormWords('ja')).toBe(true)
    expect(shipsFormWords('cy')).toBe(false)
  })

  test('write the right-to-left languages in their script, and no other language in it', () => {
    const rtl = SHIPPED.filter((code) =>
      RTL_SCRIPT.test(SHIPPED_FORM_WORDS[code]?.['form.submit'] ?? '')
    )
    expect(rtl).toEqual(RIGHT_TO_LEFT)
  })
})
