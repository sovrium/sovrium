/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ANSWER_COPY_ANSWER_CHARACTERS,
  ANSWER_COPY_PART_BYTES,
  answerCopyBody,
  answerCopyLines,
  answerCopySubject,
  clipBytes,
  clipCharacters,
  formOfferingAnswerCopy,
  isAnswerCopyEligible,
  type AnswerListingQuestion,
} from './form-answer-copy-service'

const words = { signed: 'Signed', yes: 'Yes', no: 'No' }

/** The UTF-8 size of `text`, in bytes. */
const size = (text: string): number => new TextEncoder().encode(text).length

const questions: readonly AnswerListingQuestion[] = [
  { name: 'name', label: 'Your name' },
  {
    name: 'dishes',
    label: 'Dishes',
    choices: { tagine: 'Tagine', couscous: 'Couscous' },
  },
  { name: 'menu', label: 'Menu', file: true },
  {
    name: 'seasoning',
    label: 'How was each dish seasoned?',
    rows: { tagine: 'Lamb tagine', salad: 'Orange salad' },
    choices: { right: 'Just right', sweet: 'Too sweet' },
  },
  { name: 'agreement', label: 'Sign here', signature: true },
  { name: 'note', label: 'Note' },
]

describe('isAnswerCopyEligible and formOfferingAnswerCopy', () => {
  test('a confirmed address on an instance that sends mail is eligible, nothing else is', () => {
    expect(isAnswerCopyEligible({ confirmedEmail: 'ines@example.com', canSendMail: true })).toBe(
      true
    )
    expect(isAnswerCopyEligible({ confirmedEmail: undefined, canSendMail: true })).toBe(false)
    expect(isAnswerCopyEligible({ confirmedEmail: 'ines@example.com', canSendMail: false })).toBe(
      false
    )
    expect(isAnswerCopyEligible({ confirmedEmail: ' ', canSendMail: true })).toBe(false)
  })

  test('the copy is withheld from a form shown to anyone else, and kept for her', () => {
    const form = { name: 'tasting', answerCopy: true }
    expect(formOfferingAnswerCopy(form, true)).toBe(form)
    expect(formOfferingAnswerCopy(form, false) as object).toEqual({ name: 'tasting' })
    expect('answerCopy' in formOfferingAnswerCopy(form, false)).toBe(false)
    const off = { name: 'tasting', answerCopy: false }
    expect(formOfferingAnswerCopy(off, true).answerCopy).toBeFalsy()
  })
})

describe('answerCopyLines', () => {
  test('lists the questions the review lists, in order, a matrix row by row, a file by its name', () => {
    expect(
      answerCopyLines(
        questions,
        {
          name: 'Inès',
          table_number: 'Table 12',
          dishes: ['tagine', 'couscous'],
          menu: { name: 'menu.pdf', url: '/files/menu.pdf' },
          seasoning: { tagine: 'right', salad: 'sweet' },
          agreement: 'data:image/png;base64,AAAA',
        },
        words
      )
    ).toEqual([
      { label: 'Your name', answer: 'Inès' },
      { label: 'Dishes', answer: 'Tagine, Couscous' },
      { label: 'Menu', answer: 'menu.pdf' },
      {
        label: 'How was each dish seasoned?',
        answer: 'Lamb tagine: Just right; Orange salad: Too sweet',
      },
      { label: 'Sign here', answer: 'Signed' },
    ])
  })

  test('an answer is copied up to its first 500 characters, then an ellipsis', () => {
    const long = `${'é'.repeat(ANSWER_COPY_ANSWER_CHARACTERS)}TAIL`
    const [line] = answerCopyLines(questions, { note: long }, words)
    expect(line?.answer).toBe(`${'é'.repeat(ANSWER_COPY_ANSWER_CHARACTERS)}…`)
    expect(clipCharacters('short', 500)).toBe('short')
  })
})

describe('answerCopyBody and answerCopySubject', () => {
  test('escapes every label and answer in the HTML part, and keeps the subject on one line', () => {
    const body = answerCopyBody('Your answers to <i>Tasting</i>', [
      { label: 'Note', answer: '<b>Loved it</b>' },
    ])
    expect(body.html).toContain('&lt;b&gt;Loved it&lt;/b&gt;')
    expect(body.html).not.toContain('<b>')
    expect(body.html).not.toMatch(/<a\b|<img\b/)
    expect(body.text).toContain('<b>Loved it</b>')
    expect(answerCopySubject('Your answers to\r\nBcc: x@y.example')).toBe(
      'Your answers to Bcc: x@y.example'
    )
  })

  test('each part stops at 64 KiB of UTF-8 and ends on an ellipsis, never splitting a character', () => {
    const lines = Array.from({ length: 400 }, (_, index) => ({
      label: `Question ${String(index)}`,
      answer: '<€>'.repeat(166),
    }))
    const body = answerCopyBody('Your answers to Tasting', lines)
    expect(size(body.text)).toBeLessThanOrEqual(ANSWER_COPY_PART_BYTES)
    expect(body.text.endsWith('…')).toBe(true)
    expect(body.text).not.toContain('�')
    expect(size(body.html)).toBeLessThanOrEqual(ANSWER_COPY_PART_BYTES)
    expect(body.html.endsWith('<p>…</p>')).toBe(true)
    expect(body.html).not.toContain('Question 399')
  })

  test('clipBytes keeps whole characters within the limit', () => {
    expect(clipBytes('abc', 10)).toBe('abc')
    // « € » is three bytes: with room for one and the ellipsis's three, only one is kept.
    expect(clipBytes('€€€€', 7)).toBe('€…')
  })
})

describe('a repeating group in the copy', () => {
  const group = {
    name: 'attendees',
    label: 'Attendees',
    group: [
      { name: 'full_name', label: 'Full name' },
      { name: 'diet', label: 'Diet', choices: { veg: 'Vegetarian' } },
    ],
  }
  const answers = {
    attendees: [
      { full_name: 'Amara Okafor', diet: 'veg' },
      { full_name: '<b>Leo</b>', diet: '' },
    ],
  }

  test('lists one line per row, each answer after its label, a choice by its label', () => {
    expect(answerCopyLines([group], answers, words)).toEqual([
      {
        label: 'Attendees',
        answer: 'Full name: Amara Okafor; Diet: Vegetarian\nFull name: <b>Leo</b>',
      },
    ])
  })

  test('writes each row on its own line in the HTML part, escaped', () => {
    const { html, text } = answerCopyBody('Your answers', answerCopyLines([group], answers, words))
    expect(html).toContain(
      '<dd>Full name: Amara Okafor; Diet: Vegetarian<br>Full name: &lt;b&gt;Leo&lt;/b&gt;</dd>'
    )
    expect(text).toContain('Full name: Amara Okafor; Diet: Vegetarian\nFull name: <b>Leo</b>')
  })
})

describe('a rich-text answer in the copy', () => {
  test('is listed as its text, a line per paragraph and item, never its markup', () => {
    const letter = { name: 'cover_letter', label: 'Why do you want to join?', richText: true }
    expect(
      answerCopyLines(
        [letter],
        { cover_letter: '<p>I <strong>love</strong> rye.</p><ul><li>Spelt</li></ul>' },
        words
      )
    ).toEqual([{ label: 'Why do you want to join?', answer: 'I love rye.\nSpelt' }])
  })
})
