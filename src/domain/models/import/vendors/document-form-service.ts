/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A document read into a form, as the three readers give it (a fillable PDF,
 * a Markdown file, an AI provider's answer), turned into the one
 * `CanonicalForm` every form source is mapped from.
 *
 * Whatever the reader, the same bounds hold here: a label is plain text cut at
 * {@link MAX_DOCUMENT_LABEL} characters, a question keeps at most
 * {@link MAX_DOCUMENT_OPTIONS} choices and a form at most
 * {@link MAX_DOCUMENT_QUESTIONS} questions; what is left out is reported. The
 * form is named after the file, never after a title found inside it, and holds
 * no responses.
 *
 * A document's words are written as literal text: a `$` that would start a
 * token (`$t:welcome`, `$app.currency`) is written with the page grammar's
 * escape (`\$`), so the form shows exactly what the document says. A `{{` is
 * written with an invisible word joiner between its braces, so it is never read
 * as an answer recall, and each text holding one is listed in the report.
 */

import { migratedLiteral } from '@/domain/models/app/design/adapters/pages/migrate/migrated-literal-tokens-service'
import type { CanonicalForm } from '../canonical-form'

type Skipped = NonNullable<CanonicalForm['skipped']>[number]

/** The longest label kept, in characters. */
export const MAX_DOCUMENT_LABEL = 200

/** The most choices one question keeps. */
export const MAX_DOCUMENT_OPTIONS = 100

/** The most questions one form keeps. */
export const MAX_DOCUMENT_QUESTIONS = 300

/** One question of a document, in the document question vocabulary. */
export interface DocumentQuestion {
  readonly label: string
  /** A type of the `document` question table (`short-text`, `single-choice`, `section`). */
  readonly sourceType: string
  readonly required?: boolean
  readonly options?: readonly string[]
  /** For a `section`, the paragraph it shows. */
  readonly text?: string
  readonly properties?: Readonly<Record<string, unknown>>
}

/** One page or step of a document. */
export interface DocumentStep {
  readonly title?: string
  readonly questions: readonly DocumentQuestion[]
}

/** What a reader made of a document. */
export interface DocumentDraft {
  /** The file name, extension included: the form's source id. */
  readonly fileName: string
  /** The file name without its extension: the form's name. */
  readonly stem: string
  /** The title the document gives itself, if any. */
  readonly title?: string
  readonly steps: readonly DocumentStep[]
  /** True when an AI provider read the questions. */
  readonly definitionInferred: boolean
  readonly review?: string
  readonly skipped?: readonly Skipped[]
}

/** Control characters a label never keeps (tabs and line breaks become spaces first). */
const CONTROL = /\p{Cc}/gu

/** A label as plain text: one line, no control character, at most {@link MAX_DOCUMENT_LABEL} characters. */
export const plainLabel = (text: string): string =>
  text.replaceAll(/\s+/g, ' ').replaceAll(CONTROL, '').trim().slice(0, MAX_DOCUMENT_LABEL).trim()

const isSection = (question: DocumentQuestion): boolean => question.sourceType === 'section'

/** U+2060 WORD JOINER: invisible, and it keeps two braces from reading as `{{`. */
const WORD_JOINER = String.fromCodePoint(0x20_60)

/** A brace followed by another brace. */
const BRACE_PAIR = /\{(?=\{)/g

/** Why a text holding `{{` is listed in the report. */
const JOINED_BRACES_REASON =
  'The label holds "{{", written with an invisible joiner between the braces so the form shows it as text and never fills it with an answer.'

/** A text with a word joiner between any two braces, so no answer recall can start in it. */
export const joinedBraces = (text: string): string => text.replaceAll(BRACE_PAIR, `{${WORD_JOINER}`)

/** A document's words as the form writes them: no token, no answer recall. */
const literalText = (text: string): string => migratedLiteral(joinedBraces(text))

/** One report note per distinct text that holds `{{`. */
const joinedBraceNotes = (texts: readonly string[]): readonly Skipped[] =>
  [...new Set(texts.filter((text) => text.includes('{{')))].map((source) => ({
    source,
    kind: 'other',
    reason: JOINED_BRACES_REASON,
  }))

/** A question's choices, cut at the bound, and the note naming what was cut. */
const boundedChoices = (
  question: DocumentQuestion,
  label: string
): { readonly options: readonly string[]; readonly skipped: readonly Skipped[] } => {
  const options = [...new Set((question.options ?? []).map(plainLabel).filter((one) => one !== ''))]
  return options.length <= MAX_DOCUMENT_OPTIONS
    ? { options, skipped: [] }
    : {
        options: options.slice(0, MAX_DOCUMENT_OPTIONS),
        skipped: [
          {
            source: label,
            kind: 'other',
            reason: `The question offers ${String(options.length)} choices; the first ${String(MAX_DOCUMENT_OPTIONS)} are kept.`,
          },
        ],
      }
}

interface Placed {
  readonly question: DocumentQuestion
  readonly page: number
}

/** Every question with its page, the questions past the bound set aside. */
const placeQuestions = (
  steps: readonly DocumentStep[]
): { readonly kept: readonly Placed[]; readonly cut: readonly Placed[] } => {
  const placed = steps.flatMap((step, page) =>
    step.questions.map((question) => ({ question, page }))
  )
  // Where the first question past the bound sits (sections are not counted).
  const firstPast = placed
    .flatMap((one, index) => (isSection(one.question) ? [] : [index]))
    .at(MAX_DOCUMENT_QUESTIONS)
  const past = (index: number): boolean => firstPast !== undefined && index >= firstPast
  return {
    kept: placed.filter((one, index) => isSection(one.question) || !past(index)),
    cut: placed.filter((one, index) => !isSection(one.question) && past(index)),
  }
}

/** Turn what a reader made of a document into the form it becomes. */
export const documentFormOf = (draft: DocumentDraft): CanonicalForm => {
  const { kept, cut } = placeQuestions(draft.steps)
  const read = kept.map((one, index) => {
    const label = plainLabel(one.question.label)
    const choices = boundedChoices(one.question, label)
    const sourceId = `${isSection(one.question) ? 's' : 'q'}${String(index + 1)}`
    return {
      page: one.page,
      skipped: choices.skipped,
      question: {
        sourceId,
        title: literalText(label),
        sourceType: one.question.sourceType,
        required: one.question.required === true,
        ...(one.question.text === undefined
          ? {}
          : { description: literalText(one.question.text.trim()) }),
        ...(choices.options.length === 0
          ? {}
          : { choices: choices.options.map((option) => ({ label: literalText(option) })) }),
        ...(one.question.properties === undefined ? {} : { properties: one.question.properties }),
        page: `page-${String(one.page + 1)}`,
      },
      texts: [
        label,
        ...(one.question.text === undefined ? [] : [one.question.text.trim()]),
        ...choices.options,
      ],
    }
  })
  const cutNotes: readonly Skipped[] = cut.map((one) => ({
    source: `${plainLabel(one.question.label)} (${one.question.sourceType})`,
    kind: 'question',
    reason: `The form holds more than ${String(MAX_DOCUMENT_QUESTIONS)} questions; the ones past it are left out.`,
  }))
  const title = plainLabel(draft.title ?? '')
  const stepTitles = draft.steps.map((step) => plainLabel(step.title ?? ''))
  const braceNotes = joinedBraceNotes([title, ...stepTitles, ...read.flatMap((one) => one.texts)])
  const skipped = [
    ...(draft.skipped ?? []),
    ...read.flatMap((one) => one.skipped),
    ...cutNotes,
    ...braceNotes,
  ]
  return {
    tool: 'document',
    sourceId: draft.fileName,
    name: draft.stem,
    title: title === '' ? draft.stem : literalText(title),
    questions: read.map((one) => one.question),
    pages: draft.steps.map((step, index) => ({
      sourceId: `page-${String(index + 1)}`,
      ...(stepTitles[index] === '' ? {} : { title: literalText(stepTitles[index] ?? '') }),
      questions: read.filter((one) => one.page === index).map((one) => one.question.sourceId),
    })),
    rules: [],
    hiddenFields: [],
    definitionInferred: draft.definitionInferred,
    responses: [],
    ...(draft.review === undefined ? {} : { review: draft.review }),
    ...(skipped.length === 0 ? {} : { skipped }),
  }
}
