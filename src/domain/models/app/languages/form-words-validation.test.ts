/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_WORD_KEYS } from './form-words'
import { formWordProblems, hasSeveralPluralForms } from './form-words-validation'

/** A complete set of German-looking words: every key, its English placeholders kept. */
const complete = (): Record<string, string> =>
  Object.fromEntries(
    FORM_WORD_KEYS.map((key, index) => [key, `Wort ${index} ${key.replace(/[^{}\w]/g, '')}`])
  )

describe('formWordProblems', () => {
  test('names a missing key and a key that is not a form word', () => {
    const words = Object.fromEntries(
      Object.entries({ ...complete(), 'datatable.save': 'Speichern' }).filter(
        ([key]) => key !== 'form.submit'
      )
    )
    const problems = formWordProblems('xx', words)
    expect(problems).toContain('form.submit is missing')
    expect(problems).toContain('datatable.save is not a form word')
  })

  test('names a placeholder that differs from the English sentence', () => {
    const problems = formWordProblems('de', { 'form.requiredNamed': '{name} fehlt' })
    expect(problems).toContain('form.requiredNamed names {name}, English names {label}')
  })

  test('names a word left in English, unless the language allows it', () => {
    expect(formWordProblems('xx', { 'form.submit': 'Submit' })).toContain(
      'form.submit is left in English'
    )
    expect(formWordProblems('de', { 'form.maskFormat': 'Format: {mask}' })).not.toContain(
      'form.maskFormat is left in English'
    )
  })

  test('names an empty word, padding and markup', () => {
    const problems = formWordProblems('xx', {
      'form.next': ' ',
      'form.previous': 'Zurück ',
      'form.cancel': '<b>Abbrechen</b>',
    })
    expect(problems).toContain('form.next is empty')
    expect(problems).toContain('form.previous has leading or trailing spaces')
    expect(problems).toContain('form.cancel holds markup')
  })

  test('refuses a count running into a noun in a language with several plural forms', () => {
    expect(formWordProblems('pl', { 'form.fileCount': '{count} plików' })).toContain(
      'form.fileCount runs a count into a word: {count} plików'
    )
    expect(formWordProblems('pl', { 'form.fileCount': 'Liczba plików: {count}' })).toEqual(
      FORM_WORD_KEYS.filter((key) => key !== 'form.fileCount').map((key) => `${key} is missing`)
    )
    expect(formWordProblems('de', { 'form.fileCount': '{count} Dateien' })).not.toContain(
      'form.fileCount runs a count into a word: {count} Dateien'
    )
  })
})

describe('hasSeveralPluralForms', () => {
  test('reads the plural forms of counts 0 to 100', () => {
    expect(hasSeveralPluralForms('pl')).toBe(true)
    expect(hasSeveralPluralForms('ar')).toBe(true)
    expect(hasSeveralPluralForms('de')).toBe(false)
    expect(hasSeveralPluralForms('ja')).toBe(false)
  })
})
