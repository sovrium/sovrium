/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ledgerAnswersOf,
  withRichTextAnswersCleaned,
  withRichTextAnswersDrawnBack,
} from './app-form-ledger-answers-service'

const app = {
  tables: [
    {
      name: 'members',
      fields: [
        { name: 'email', type: 'email' },
        { name: 'cover_letter', type: 'rich-text' },
        { name: 'notes', type: 'long-text' },
        { name: 'portal_pin', type: 'single-line-text', writeOnly: true },
      ],
    },
  ],
}

const form = {
  fields: [{ kind: 'standalone', name: 'portal_pin', inputType: 'password' }],
  submitTo: { table: 'members' },
}

describe('ledgerAnswersOf', () => {
  test('keeps a rich-text answer cleaned: no script, no event attribute, no javascript: link, its bold text kept', () => {
    const kept = ledgerAnswersOf(app, form, {
      email: 'ines.garnier@example.org',
      cover_letter:
        '<p>I <strong>love</strong> rye.</p><script>window.__ran = 1</script>' +
        '<img src="/x.png" onerror="window.__ran = 2"><a href="javascript:window.__ran = 3">my bakery</a>',
    })
    const letter = String(kept['cover_letter'])
    expect(letter).not.toContain('<script')
    expect(letter).not.toContain('onerror')
    expect(letter).not.toContain('javascript:')
    expect(letter).toContain('<strong>love</strong>')
    expect(letter).toContain('my bakery')
    expect(kept['email']).toBe('ines.garnier@example.org')
  })

  test('leaves a long-text answer holding angle brackets as it was posted', () => {
    expect(ledgerAnswersOf(app, form, { notes: 'a <b> c' })).toEqual({ notes: 'a <b> c' })
  })

  test('keeps no answer bound for a write-only column', () => {
    expect(
      ledgerAnswersOf(app, { ...form, fields: [] }, { email: 'a@example.org', portal_pin: 'x' })
    ).toEqual({ email: 'a@example.org' })
  })

  test('keeps *** in an answered password’s place, and nothing for an unanswered one', () => {
    expect(ledgerAnswersOf(app, form, { email: 'a@example.org', portal_pin: 'Croissant' })).toEqual(
      { email: 'a@example.org', portal_pin: '***' }
    )
    expect(ledgerAnswersOf(app, form, { email: 'a@example.org', portal_pin: '' })).toEqual({
      email: 'a@example.org',
    })
  })

  test('a form writing no table keeps its answers as they are', () => {
    expect(
      ledgerAnswersOf(app, { fields: [], submitTo: {} }, { cover_letter: '<b>x</b>' })
    ).toEqual({
      cover_letter: '<b>x</b>',
    })
  })
})

describe('withRichTextAnswersCleaned', () => {
  test('cleans an answer a question sends into a rich-text column through the mapping', () => {
    const cleaned = withRichTextAnswersCleaned(
      app,
      { fields: [], submitTo: { table: 'members', mapping: { letter: 'cover_letter' } } },
      { letter: '<b>yes</b><img src="/x.png" onerror="x()">', notes: '<i>kept</i> <img onerror=1>' }
    )
    expect(String(cleaned['letter'])).not.toContain('onerror')
    expect(String(cleaned['letter'])).toContain('<b>yes</b>')
    expect(cleaned['notes']).toBe('<i>kept</i> <img onerror=1>')
  })

  test('cleans a standalone rich-text question, on a form writing no table', () => {
    const cleaned = withRichTextAnswersCleaned(
      app,
      {
        fields: [{ kind: 'standalone', name: 'motivation', inputType: 'rich-text' }],
        submitTo: {},
      },
      { motivation: '<p><em>Rye</em></p><script>x()</script>' }
    )
    expect(cleaned['motivation']).toBe('<p><em>Rye</em></p>')
  })
})

describe('withRichTextAnswersDrawnBack', () => {
  const letterForm = { fields: [], submitTo: { table: 'members' } }

  test('draws a plain answer back as typed', () => {
    expect(
      withRichTextAnswersDrawnBack(app, letterForm, { cover_letter: 'rye & spelt < 300 °C' })
    ).toEqual({ cover_letter: 'rye & spelt < 300 °C' })
  })

  test('cleans an answer holding a tag, its image included', () => {
    expect(
      withRichTextAnswersDrawnBack(app, letterForm, {
        cover_letter: '<p>Rye</p><img src="https://tracker.example/p.png">',
      })
    ).toEqual({ cover_letter: '<p>Rye</p>' })
  })
})
