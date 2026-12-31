/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_MARKDOWN_LINE_LENGTH,
  MAX_MARKDOWN_LINES,
  parseMarkdownForm,
} from './document-markdown-service'

const file = { fileName: 'workshop-feedback.md', stem: 'workshop-feedback' }

const FEEDBACK = [
  '# Workshop feedback',
  '',
  '## About the session',
  '',
  'Your email* [email]',
  '',
  'How useful was the session? [rating]',
  '',
  'Which parts did you enjoy?',
  '- [ ] The talk',
  '- [ ] The exercises',
  '',
  '## Next time',
  '',
  'Thanks for coming.',
  'It helps us.',
  '',
  'Would you come again?*',
  '- ( ) Yes',
  '- ( ) No',
  '',
  'Your name:',
].join('\n')

describe('parseMarkdownForm', () => {
  const form = parseMarkdownForm(file, FEEDBACK)

  test('takes the title from the first-level heading and a step from each second-level one', () => {
    expect(form.title).toBe('Workshop feedback')
    expect(form.name).toBe('workshop-feedback')
    expect(form.pages.map((page) => page.title)).toEqual(['About the session', 'Next time'])
  })

  test('reads a type in brackets, a starred label and the boxes or rounds under a question', () => {
    const questions = form.questions.filter((question) => question.sourceType !== 'section')
    expect(
      questions.map((question) => [question.title, question.sourceType, question.required])
    ).toEqual([
      ['Your email', 'email', true],
      ['How useful was the session?', 'rating', false],
      ['Which parts did you enjoy?', 'multiple-choice', false],
      ['Would you come again?', 'single-choice', true],
      ['Your name', 'short-text', false],
    ])
    expect(questions[2]?.choices?.map((choice) => choice.label)).toEqual([
      'The talk',
      'The exercises',
    ])
    expect(questions[3]?.choices?.map((choice) => choice.label)).toEqual(['Yes', 'No'])
  })

  test('keeps any other paragraph as one section', () => {
    expect(form.questions.filter((question) => question.sourceType === 'section')).toEqual([
      expect.objectContaining({ description: 'Thanks for coming. It helps us.' }),
    ])
  })

  test('titles the form from the file when it has no first-level heading, with one page', () => {
    const plain = parseMarkdownForm(file, 'Email [email]\n')
    expect(plain.title).toBe('workshop-feedback')
    expect(plain.pages).toHaveLength(1)
    expect(plain.questions[0]?.sourceType).toBe('email')
  })

  test('reads no further than the line bound, and says so', () => {
    const long = parseMarkdownForm(file, 'Text\n'.repeat(MAX_MARKDOWN_LINES + 1))
    expect(long.skipped).toContainEqual(expect.objectContaining({ source: 'workshop-feedback.md' }))
  })
})

/** Read `text`, answering the form and how long the reading took, in milliseconds. */
const timed = (text: string) => {
  const started = performance.now()
  const form = parseMarkdownForm(file, text)
  return { form, ms: performance.now() - started }
}

const MIB = 1024 * 1024
const LONG_LINE = {
  source: 'line 2',
  kind: 'other' as const,
  reason: 'The line is longer than 4,000 characters, so it was not read.',
}

/** A line just under the bound: one long inner run of `filler`, then a break no rule reads past. */
const run = (filler: string) => `a${filler.repeat(MAX_MARKDOWN_LINE_LENGTH - 20)}b\u2028 [x]`

/**
 * The budget a 1 MiB line must meet, in milliseconds. A rule run over the whole
 * line backtracks quadratically on these runs, about a trillion steps and far
 * past ten seconds; skipping it by its length measures a few milliseconds.
 */
const SEPARATION_BUDGET_MS = 1000

/**
 * The fastest of up to three timed readings, stopping at the first within the
 * budget (a reading that met it once skipped the line) or past ten times it
 * (no load explains that; only reading the line does).
 */
const fastestRead = (text: string, attemptsLeft = 3): ReturnType<typeof timed> => {
  const read = timed(text)
  if (attemptsLeft <= 1 || read.ms <= SEPARATION_BUDGET_MS || read.ms > SEPARATION_BUDGET_MS * 10) {
    return read
  }
  const next = fastestRead(text, attemptsLeft - 1)
  return next.ms < read.ms ? next : read
}

describe('parseMarkdownForm on long lines', () => {
  test('a 1 MiB line of spaces is skipped, reported, and read quickly; the rest is read', () => {
    const { form, ms } = fastestRead(
      `Your email [email]\na${' '.repeat(MIB)}b [email]\nYour name:\n`
    )
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
    expect(form.skipped).toContainEqual(LONG_LINE)
    expect(form.questions.map((question) => question.title)).toEqual(['Your email', 'Your name'])
  })

  test('a 1 MiB line of brackets is skipped, reported, and read quickly', () => {
    const { form, ms } = fastestRead(`# Kit loan\n${'['.repeat(MIB)}\n`)
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
    expect(form.skipped).toContainEqual(LONG_LINE)
    expect(form.questions).toEqual([])
  })

  test('a line at the bound is still read', () => {
    const label = `${'x'.repeat(MAX_MARKDOWN_LINE_LENGTH - ' [email]'.length)} [email]`
    expect(label).toHaveLength(MAX_MARKDOWN_LINE_LENGTH)
    expect(parseMarkdownForm(file, label).questions[0]?.sourceType).toBe('email')
  })

  test('lines just under the bound with long inner runs read in time proportional to their size', () => {
    const lines = [' ', '[', '*', '\t'].flatMap((filler) =>
      Array.from({ length: 250 }, () => run(filler))
    )
    const headings = Array.from({ length: 250 }, () => `# ${' '.repeat(3900)}\u2028x`)
    const options = Array.from({ length: 250 }, () => `- [ ] ${' '.repeat(3900)}\u2028x`)
    const { ms } = timed([...lines, ...headings, ...options].join('\n'))
    expect(ms).toBeLessThan(1000)
  })

  test('a 20 MiB file of short lines stops at the line bound, quickly', () => {
    const { form, ms } = timed('Your name?\n'.repeat(Math.ceil((20 * MIB) / 11)))
    expect(ms).toBeLessThan(1000)
    expect(form.skipped).toContainEqual(expect.objectContaining({ source: 'workshop-feedback.md' }))
  })
})
