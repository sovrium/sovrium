/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formRichTextToolbar,
  isRichTextAnswerEmpty,
  normaliseRichTextAnswer,
  overlongRichTextAnswerOf,
  RICH_TEXT_ANSWER_CEILING,
  richTextQuestionsOf,
  withNormalisedRichTextAnswers,
} from './form-rich-text-answer-service'

describe('formRichTextToolbar', () => {
  test('a column naming no toolbar gives the five a respondent needs, in the engine order', () => {
    expect(formRichTextToolbar()).toEqual(['bold', 'italic', 'list', 'ordered-list', 'link'])
  })

  test('a column toolbar loses image and table and takes the engine order', () => {
    expect(formRichTextToolbar(['table', 'link', 'image', 'heading', 'bold'])).toEqual([
      'bold',
      'heading',
      'link',
    ])
  })

  test('an empty toolbar stays empty', () => {
    expect(formRichTextToolbar([])).toEqual([])
  })
})

describe('isRichTextAnswerEmpty', () => {
  test('empty paragraphs and line breaks hold no text', () => {
    expect(isRichTextAnswerEmpty('<p></p>')).toBe(true)
    expect(isRichTextAnswerEmpty('<p><br></p>')).toBe(true)
    expect(isRichTextAnswerEmpty('<p>&nbsp; </p>')).toBe(true)
    expect(isRichTextAnswerEmpty('')).toBe(true)
  })

  test('a word is text', () => {
    expect(isRichTextAnswerEmpty('<p><strong>Rye</strong></p>')).toBe(false)
  })

  test('text split across tags is still text, and a tag-like run of text is text', () => {
    expect(isRichTextAnswerEmpty('<p>&nbsp;</p><p> <em>a</em> </p>')).toBe(false)
    expect(isRichTextAnswerEmpty('<p>&lt;b&gt;</p>')).toBe(false)
    expect(isRichTextAnswerEmpty('<p> </p><p>&#160;&#xA0;</p>')).toBe(true)
  })
})

describe('normaliseRichTextAnswer', () => {
  test('a plain answer is stored as escaped paragraphs', () => {
    expect(normaliseRichTextAnswer('a & b\nc')).toMatch(/^<p>a &amp; b<br\s*\/?>c<\/p>$/)
  })

  test('an HTML answer is cleaned', () => {
    expect(normaliseRichTextAnswer('<p><em>Rye</em></p><script>x()</script>')).toBe(
      '<p><em>Rye</em></p>'
    )
  })

  test('an answer with no text is no answer', () => {
    expect(normaliseRichTextAnswer('<p></p>')).toBe(null)
    expect(normaliseRichTextAnswer('   ')).toBe(null)
  })
})

const fields = [
  { kind: 'table-field', column: 'email' },
  { kind: 'table-field', column: 'cover_letter' },
  { kind: 'standalone', name: 'motivation', inputType: 'rich-text' },
  { kind: 'standalone', name: 'bio', inputType: 'rich-text' },
  { kind: 'standalone', name: 'accent', inputType: 'color' },
]
const columns = [
  { name: 'email', type: 'email' },
  { name: 'cover_letter', type: 'rich-text', maxLength: 2000 },
  { name: 'bio', type: 'rich-text' },
]

describe('richTextQuestionsOf', () => {
  test('a rich-text column and every standalone rich-text question, each with its bound', () => {
    expect(richTextQuestionsOf(fields, columns)).toEqual([
      { name: 'cover_letter', maxLength: 2000 },
      { name: 'motivation', maxLength: RICH_TEXT_ANSWER_CEILING },
      { name: 'bio', maxLength: RICH_TEXT_ANSWER_CEILING },
    ])
  })
})

describe('withNormalisedRichTextAnswers', () => {
  test('normalises the rich-text answers only', () => {
    const questions = richTextQuestionsOf(fields, columns)
    expect(
      withNormalisedRichTextAnswers(questions, {
        email: 'a & b',
        cover_letter: 'a & b',
        motivation: '<p></p>',
      })
    ).toEqual({ email: 'a & b', cover_letter: '<p>a &amp; b</p>', motivation: null })
  })
})

/** A letter of exactly `length` characters. */
const ofLength = (length: number) => ({ cover_letter: 'a'.repeat(length) })

describe('overlongRichTextAnswerOf', () => {
  const questions = [{ name: 'cover_letter', maxLength: 10 }]

  test('an answer of the bound less one, and of the bound, is kept', () => {
    expect(overlongRichTextAnswerOf(questions, ofLength(9))).toBeUndefined()
    expect(overlongRichTextAnswerOf(questions, ofLength(10))).toBeUndefined()
  })

  test('an answer one past the bound is named with it', () => {
    expect(overlongRichTextAnswerOf(questions, ofLength(11))).toEqual({
      name: 'cover_letter',
      maxLength: 10,
    })
  })

  test('the bound is counted on the cleaned answer', () => {
    const cleaned = withNormalisedRichTextAnswers(questions, {
      cover_letter: '<p>abc</p><script>window.__ran = 1</script>',
    })
    expect(overlongRichTextAnswerOf(questions, cleaned)).toBeUndefined()
  })
})
