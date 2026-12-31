/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The copy of her answers a respondent asks a form to mail her
 * (`forms[].answerCopy`): who may be offered it, what it lists, and how it is
 * written.
 *
 * It is offered only to a signed-in respondent whose address is confirmed, on
 * an instance that sends mail, and goes to that account's address: nothing the
 * request carries names a recipient. It lists exactly the questions the review
 * page shows her ({@link AnswerListingQuestion}, one source for both), with
 * her answers: a choice by its label, several joined by commas, a matrix row as
 * « row: column », a file by its name, a signature as « Signed », a duration
 * in hours and minutes, a range as its two dates. An answer is
 * copied up to its first {@link ANSWER_COPY_ANSWER_CHARACTERS} characters, and
 * each part of the mail stops at {@link ANSWER_COPY_PART_BYTES} bytes, ending
 * on « … ». The mail holds the form's own words and her answers, nothing else:
 * no link, no token, no image, no tracker; every label and answer is escaped
 * where it is written into the HTML part, and the subject carries no line break.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { htmlToTextLines } from '@/domain/kernel/sanitize/html-sanitization'
import { durationText, rangeText } from './form-date-time-answer-service'
import { addressText, locationText } from './form-place-answer-service'
import { repeatRowLines } from './form-repeat-service'
import type { Form } from './form'

/** How much of one answer the copy holds, in characters, before « … ». */
export const ANSWER_COPY_ANSWER_CHARACTERS = 500

/** How large the copy's text part, and its HTML part, may grow, in bytes of UTF-8. */
export const ANSWER_COPY_PART_BYTES = 64 * 1024

/** What a cut text ends on. */
const ELLIPSIS = '…'

/**
 * One question as the review page lists it, and so as the copy does: its name,
 * its label in the page language, its choices' labels by value, a matrix's
 * rows' labels by value, and whether its answer is a file or a signature.
 */
export interface AnswerListingQuestion {
  readonly name: string
  readonly label: string
  readonly choices?: Readonly<Record<string, string>>
  readonly rows?: Readonly<Record<string, string>>
  readonly file?: boolean
  readonly signature?: boolean
  /** A duration's reading, `{hours}` and `{minutes}` filled in (« 1 h 30 min »). */
  readonly duration?: string
  /** A date range's reading, `{start}` and `{end}` filled in (« its start to its end »). */
  readonly range?: string
  /** An address, read on one line, or a location, read as its two coordinates. */
  readonly place?: 'address' | 'location'
  /** A rich-text answer: listed as its text, a line per paragraph, never its markup. */
  readonly richText?: boolean
  /** A repeating group's row questions, by column: its answer is listed one line per row. */
  readonly group?: ReadonlyArray<{
    readonly name: string
    readonly label: string
    readonly choices?: Readonly<Record<string, string>>
  }>
}

/** One line of the copy: a question by its label, and the answer as she gave it. */
export interface AnswerCopyLine {
  readonly label: string
  readonly answer: string
}

/** The engine's words a copy is written with, in the page language. */
export interface AnswerCopyWords {
  readonly signed: string
  readonly yes: string
  readonly no: string
}

/** Whether a respondent may be offered the copy: her confirmed address, and a mail transport. */
export const isAnswerCopyEligible = (respondent: {
  readonly confirmedEmail: string | undefined
  readonly canSendMail: boolean
}): boolean =>
  respondent.canSendMail &&
  respondent.confirmedEmail !== undefined &&
  respondent.confirmedEmail.trim() !== ''

/**
 * The form as offered to one respondent: `answerCopy` kept only when she may
 * be offered the copy ({@link isAnswerCopyEligible}), else taken out, so no box
 * is drawn and a posted tick finds nothing to honour.
 */
export const formOfferingAnswerCopy = <F extends Readonly<Pick<Form, 'answerCopy'>>>(
  form: F,
  eligible: boolean
): F => {
  if (form.answerCopy === undefined || (form.answerCopy && eligible)) return form
  const { answerCopy: _withheld, ...rest } = form
  return rest as F
}

/** `text` cut after its first `limit` characters (code points), followed by « … » when it was longer. */
export const clipCharacters = (text: string, limit: number): string => {
  const characters = Array.from(text)
  return characters.length <= limit ? text : `${characters.slice(0, limit).join('')}${ELLIPSIS}`
}

/** The UTF-8 size of one character (one code point), in bytes. */
const characterBytes = (character: string): number => {
  const code = character.codePointAt(0) ?? 0
  return code < 0x80 ? 1 : code < 0x8_00 ? 2 : code < 0x1_00_00 ? 3 : 4
}

/** The UTF-8 size of `text`, in bytes. */
const bytesOf = (text: string): number =>
  Array.from(text).reduce((total, character) => total + characterBytes(character), 0)

/**
 * `text` within `limit` bytes of UTF-8: itself when it fits, else as many whole
 * characters as fit with « … » after them, so no character is ever split.
 */
export const clipBytes = (text: string, limit: number): string => {
  if (bytesOf(text) <= limit) return text
  const room = limit - bytesOf(ELLIPSIS)
  const kept = Array.from(text).reduce<{ readonly end: number; readonly bytes: number }>(
    (sofar, character, index) => {
      if (sofar.end < index) return sofar
      const bytes = sofar.bytes + characterBytes(character)
      return bytes > room ? sofar : { end: index + 1, bytes }
    },
    { end: 0, bytes: 0 }
  )
  return `${Array.from(text).slice(0, kept.end).join('')}${ELLIPSIS}`
}

/** One value as text: a choice by its label, a file by its name, a box as yes or no. */
const valueText = (
  value: unknown,
  choices: Readonly<Record<string, string>> | undefined,
  words: AnswerCopyWords
): string => {
  if (typeof value === 'boolean') return value ? words.yes : words.no
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return choices?.[value] ?? value
  if (typeof value === 'object' && value !== null) {
    const { name } = value as { readonly name?: unknown }
    return typeof name === 'string' ? name : ''
  }
  return ''
}

/** Several values as text, joined by commas, the empty ones left out. */
const valuesText = (
  value: unknown,
  choices: Readonly<Record<string, string>> | undefined,
  words: AnswerCopyWords
): string =>
  (Array.isArray(value) ? value : [value])
    .map((entry) => valueText(entry, choices, words))
    .filter((text) => text.trim() !== '')
    .join(', ')

/** A matrix answer (an object keyed by row) as « row: column », one row after another. */
const matrixText = (
  question: AnswerListingQuestion,
  value: unknown,
  words: AnswerCopyWords
): string => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ''
  const rows = question.rows ?? {}
  return Object.entries(value as Readonly<Record<string, unknown>>)
    .map(([row, chosen]) => ({
      row: rows[row] ?? row,
      text: valuesText(chosen, question.choices, words),
    }))
    .filter((entry) => entry.text !== '')
    .map((entry) => `${entry.row}: ${entry.text}`)
    .join('; ')
}

/** A duration, a range, an address or a location read as words; `undefined` for any other question. */
const readingOf = (question: AnswerListingQuestion, value: unknown): string | undefined => {
  if (question.duration !== undefined) return durationText(value, question.duration) ?? ''
  if (question.range !== undefined) return rangeText(value, question.range) ?? ''
  if (question.place === undefined) return undefined
  return (question.place === 'address' ? addressText(value) : locationText(value)) ?? ''
}

/** A question's answer as text; `''` when there is none. */
const answerText = (
  question: AnswerListingQuestion,
  value: unknown,
  words: AnswerCopyWords
): string => {
  if (question.signature === true) return words.signed
  if (question.richText === true) {
    return typeof value === 'string' ? htmlToTextLines(value).join('\n') : ''
  }
  const read = readingOf(question, value)
  if (read !== undefined) return read
  if (question.rows !== undefined) return matrixText(question, value, words)
  if (question.group !== undefined) {
    const lines = repeatRowLines(question.group, value, (row, answer) =>
      valuesText(answer, row.choices, words)
    )
    return lines.join('\n')
  }
  return valuesText(value, question.choices, words)
}

/**
 * The lines of the copy: each question the review page lists that she
 * answered, in its order, by its label, with her answer as text cut after
 * {@link ANSWER_COPY_ANSWER_CHARACTERS} characters. A question absent from the
 * accepted answers (a condition hid it, or its column is write-only) is left out.
 */
export const answerCopyLines = (
  questions: ReadonlyArray<AnswerListingQuestion>,
  answers: Readonly<Record<string, unknown>>,
  words: AnswerCopyWords
): readonly AnswerCopyLine[] =>
  questions.flatMap((question): readonly AnswerCopyLine[] => {
    if (!Object.hasOwn(answers, question.name)) return []
    const answer = answerText(question, answers[question.name], words)
    return answer === ''
      ? []
      : [{ label: question.label, answer: clipCharacters(answer, ANSWER_COPY_ANSWER_CHARACTERS) }]
  })

/** The subject of the copy: its words on one line, whatever the title holds. */
export const answerCopySubject = (heading: string): string =>
  heading.replace(/[\r\n\t]+/g, ' ').trim()

/** One line of the HTML part, escaped. */
const htmlLine = (line: AnswerCopyLine): string =>
  `<dt>${escapeHtmlAttribute(line.label)}</dt><dd>${line.answer
    .split('\n')
    .map(escapeHtmlAttribute)
    .join('<br>')}</dd>`

/** How many of `lines` fit the HTML part, once its heading and its closing are counted. */
const linesFittingHtml = (head: string, lines: readonly AnswerCopyLine[]): number => {
  const room = ANSWER_COPY_PART_BYTES - bytesOf(`${head}</dl><p>${ELLIPSIS}</p>`)
  return lines.reduce<{ readonly count: number; readonly bytes: number }>(
    (sofar, line, index) => {
      if (sofar.count < index) return sofar
      const bytes = sofar.bytes + bytesOf(htmlLine(line))
      return bytes > room ? sofar : { count: index + 1, bytes }
    },
    { count: 0, bytes: 0 }
  ).count
}

/**
 * The copy's text and HTML parts: the heading, then each question and its
 * answer, escaped in the HTML part. Each part stops at
 * {@link ANSWER_COPY_PART_BYTES} bytes and ends on « … » when it had to.
 */
export const answerCopyBody = (
  heading: string,
  lines: readonly AnswerCopyLine[]
): { readonly text: string; readonly html: string } => {
  const text = clipBytes(
    [heading, '', ...lines.flatMap((line) => [line.label, line.answer, ''])].join('\n'),
    ANSWER_COPY_PART_BYTES
  )
  const head = `<p><strong>${escapeHtmlAttribute(heading)}</strong></p><dl>`
  const shown = linesFittingHtml(head, lines)
  const rest = shown < lines.length ? `<p>${ELLIPSIS}</p>` : ''
  return { text, html: `${head}${lines.slice(0, shown).map(htmlLine).join('')}</dl>${rest}` }
}
