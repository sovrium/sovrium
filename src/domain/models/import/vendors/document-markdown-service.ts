/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A form written in Markdown, read without AI by a grammar the manual states:
 *
 * - `# ` is the form's title; each `## ` heading starts a step titled by it;
 *   a deeper heading is a section heading;
 * - a question is a line ending in `?` or `:`, or followed by its type in
 *   brackets; a `*` after the label marks it required;
 * - a type in brackets (`[email]`, `[phone]`, `[number]`, `[date]`, `[url]`,
 *   `[long-text]`, `[rating]`, `[file]`) sets the column type, a short text
 *   otherwise;
 * - `- [ ] ` lines under a question make it a multiple choice of those
 *   options, `- ( ) ` lines a single choice;
 * - any other paragraph is a section showing it;
 * - a line longer than {@link MAX_MARKDOWN_LINE_LENGTH} characters is skipped and reported.
 */

import { documentFormOf, type DocumentQuestion, type DocumentStep } from './document-form-service'
import type { CanonicalForm } from '../canonical-form'

/** The most lines read: a form is short, and each line is one step of the reading. */
export const MAX_MARKDOWN_LINES = 10_000

/** The types a bracket may name, in the document question vocabulary. */
const BRACKET_TYPES: ReadonlySet<string> = new Set([
  'email',
  'phone',
  'number',
  'date',
  'url',
  'long-text',
  'rating',
  'file',
])

type Line =
  | { readonly kind: 'blank' }
  | { readonly kind: 'title' | 'step' | 'heading' | 'text'; readonly text: string }
  | { readonly kind: 'option'; readonly box: 'multiple' | 'single'; readonly text: string }
  | {
      readonly kind: 'question'
      readonly label: string
      readonly required: boolean
      readonly type: string | undefined
    }

/** The longest line read, in characters: a longer one is skipped and reported. */
export const MAX_MARKDOWN_LINE_LENGTH = 4000

// Every rule reads a trimmed line in time proportional to its length: no
// quantifier is followed by another that can match the same characters, so
// nothing backtracks over a long run of spaces, brackets or stars.
const HEADING = /^(#{1,6})\s(.*)$/
const OPTION = /^[-*+]\s+(\[[ xX]?\]|\([ xX]?\))\s(.*)$/
const TYPED = /\[([a-z-]+)\]$/

/** A trailing `[type]` naming a type of the grammar, split off its (trimmed) line. */
const splitType = (line: string): { readonly rest: string; readonly type?: string } => {
  const typed = TYPED.exec(line)
  const type = typed?.[1]
  return typed !== null && type !== undefined && BRACKET_TYPES.has(type)
    ? { rest: line.slice(0, typed.index).trim(), type }
    : { rest: line }
}

/** Whether a label reads as a question: it ends in `?` or `:`. */
const asksSomething = (label: string): boolean => label.endsWith('?') || label.endsWith(':')

/** A line that is a question, or `undefined` when it is not one. */
const questionOf = (line: string): Line | undefined => {
  const { rest, type } = splitType(line)
  const required = rest.endsWith('*')
  const label = (required ? rest.slice(0, -1) : rest).trim()
  if (label === '' || (type === undefined && !asksSomething(label))) return undefined
  return {
    kind: 'question',
    label: label.endsWith(':') ? label.slice(0, -1).trim() : label,
    required,
    type,
  }
}

const HEADING_KINDS = ['title', 'step'] as const

/** A heading line: the title, a step, or a section heading below them. */
const headingOf = (line: string): Line | undefined => {
  const heading = HEADING.exec(line)
  if (heading === null) return undefined
  const level = heading[1]?.length ?? 0
  return { kind: HEADING_KINDS[level - 1] ?? 'heading', text: (heading[2] ?? '').trim() }
}

/** An option line: a box (`- [ ] `) or a round (`- ( ) `). */
const optionOf = (line: string): Line | undefined => {
  const option = OPTION.exec(line)
  if (option === null) return undefined
  const box = option[1]?.startsWith('[') === true ? 'multiple' : 'single'
  return { kind: 'option', box, text: (option[2] ?? '').trim() }
}

const lineOf = (raw: string): Line => {
  const line = raw.trim()
  if (line === '') return { kind: 'blank' }
  return headingOf(line) ?? optionOf(line) ?? questionOf(line) ?? { kind: 'text', text: line }
}

interface Building {
  readonly title: string | undefined
  readonly steps: readonly DocumentStep[]
  /** Whether the line before was blank: a paragraph ends there. */
  readonly afterBlank: boolean
}

/** The steps with `change` applied to the questions of the last one. */
const withLastStep = (
  building: Building,
  change: (questions: readonly DocumentQuestion[]) => readonly DocumentQuestion[]
): readonly DocumentStep[] => {
  const steps = building.steps.length === 0 ? [{ questions: [] }] : building.steps
  const last = steps.at(-1) ?? { questions: [] }
  return [...steps.slice(0, -1), { ...last, questions: change(last.questions) }]
}

const lastQuestion = (building: Building): DocumentQuestion | undefined =>
  building.steps.at(-1)?.questions.at(-1)

const optionTypes = { multiple: 'multiple-choice', single: 'single-choice' } as const

/** An option line under a question adds a choice; anywhere else it is text. */
const addOption = (building: Building, line: Extract<Line, { kind: 'option' }>): Building => {
  const question = lastQuestion(building)
  const type = optionTypes[line.box]
  const accepts =
    question !== undefined &&
    question.sourceType !== 'section' &&
    (question.options === undefined || question.sourceType === type)
  if (!accepts) return addText(building, line.text)
  return {
    ...building,
    afterBlank: false,
    steps: withLastStep(building, (questions) => [
      ...questions.slice(0, -1),
      { ...question, sourceType: type, options: [...(question.options ?? []), line.text] },
    ]),
  }
}

/** A paragraph line: it joins the paragraph above, or starts a section. */
const addText = (building: Building, text: string): Building => {
  const question = lastQuestion(building)
  const joins = !building.afterBlank && question?.sourceType === 'section' && question.label === ''
  return {
    ...building,
    afterBlank: false,
    steps: withLastStep(building, (questions) =>
      joins
        ? [...questions.slice(0, -1), { ...question, text: `${question.text ?? ''} ${text}` }]
        : [...questions, { label: '', sourceType: 'section', text }]
    ),
  }
}

const addQuestion = (building: Building, line: Extract<Line, { kind: 'question' }>): Building => ({
  ...building,
  afterBlank: false,
  steps: withLastStep(building, (questions) => [
    ...questions,
    {
      label: line.label,
      sourceType: line.type ?? 'short-text',
      ...(line.required ? { required: true } : {}),
    },
  ]),
})

const addSectionHeading = (building: Building, text: string): Building => ({
  ...building,
  afterBlank: false,
  steps: withLastStep(building, (questions) => [
    ...questions,
    { label: text, sourceType: 'section' },
  ]),
})

const step = (building: Building, line: Line): Building => {
  switch (line.kind) {
    case 'blank':
      return { ...building, afterBlank: true }
    case 'title':
      return building.title === undefined
        ? { ...building, title: line.text, afterBlank: false }
        : addSectionHeading(building, line.text)
    case 'step':
      return {
        ...building,
        afterBlank: false,
        steps: [...building.steps, { title: line.text, questions: [] }],
      }
    case 'heading':
      return addSectionHeading(building, line.text)
    case 'option':
      return addOption(building, line)
    case 'question':
      return addQuestion(building, line)
    case 'text':
      return addText(building, line.text)
  }
}

/** The steps with the implicit first one dropped when nothing came before the first `## `. */
const withoutEmptyLead = (steps: readonly DocumentStep[]): readonly DocumentStep[] => {
  const [first, ...rest] = steps
  return first !== undefined && first.title === undefined && first.questions.length === 0
    ? rest
    : steps
}

/**
 * Read a Markdown form.
 *
 * @param file - the file's name, and its name without the extension.
 * @param text - the file's text.
 */
export const parseMarkdownForm = (
  file: { readonly fileName: string; readonly stem: string },
  text: string
): CanonicalForm => {
  const empty: Building = { title: undefined, steps: [{ questions: [] }], afterBlank: true }
  // The lines past the bound are never split out: a long file costs no more than its first lines.
  const lines = text.split(/\r?\n/, MAX_MARKDOWN_LINES + 1)
  const read = lines.slice(0, MAX_MARKDOWN_LINES)
  // A line past the length bound is skipped, read as a paragraph break, and reported.
  const tooLong = read.flatMap((line, index) =>
    line.length > MAX_MARKDOWN_LINE_LENGTH ? [index + 1] : []
  )
  const built = read
    .map((line): Line =>
      line.length > MAX_MARKDOWN_LINE_LENGTH ? { kind: 'blank' } : lineOf(line)
    )
    .reduce<Building>(step, empty)
  const skipped = [
    ...tooLong.map((lineNumber) => ({
      source: `line ${String(lineNumber)}`,
      kind: 'other' as const,
      reason: 'The line is longer than 4,000 characters, so it was not read.',
    })),
    ...(lines.length > MAX_MARKDOWN_LINES
      ? [
          {
            source: file.fileName,
            kind: 'other' as const,
            reason: `The file holds more than ${String(MAX_MARKDOWN_LINES)} lines; the lines past it are not read.`,
          },
        ]
      : []),
  ]
  return documentFormOf({
    fileName: file.fileName,
    stem: file.stem,
    ...(built.title === undefined ? {} : { title: built.title }),
    steps: withoutEmptyLead(built.steps),
    definitionInferred: false,
    ...(skipped.length === 0 ? {} : { skipped }),
  })
}
