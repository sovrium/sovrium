/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sanitizeFormRichText } from '@/domain/kernel/sanitize/html-sanitization'
import { holdsHtmlTag, plainAnswerToHtml } from './form-plain-answer-service'

/**
 * The answers of a form's rich-text questions: a table field bound to a
 * `rich-text` column, and a standalone `inputType: rich-text`.
 *
 * The server reads an answer the same way whether or not the page's editor
 * ran. An answer holding no HTML tag is plain text, as a text area without
 * JavaScript posts it: its `&`, `<` and `>` are escaped, each run of text
 * between blank lines becomes a paragraph and a single line break inside one
 * a `<br>`. An answer holding a tag is HTML. Either is then cleaned by the one
 * canonical sanitizer, and an answer with no text once its tags are removed is
 * no answer at all. The length a question allows is counted on the cleaned
 * HTML: the column's `maxLength`, else {@link RICH_TEXT_ANSWER_CEILING}.
 */

/** The longest rich-text answer a form takes when its column names no `maxLength`, in characters. */
export const RICH_TEXT_ANSWER_CEILING = 100_000

/** The editor's actions in the engine's fixed order, the order a toolbar draws them in. */
const ACTION_ORDER: readonly string[] = [
  'bold',
  'italic',
  'strike',
  'heading',
  'list',
  'ordered-list',
  'code-block',
  'blockquote',
  'link',
  'image',
  'table',
  'horizontal-rule',
]

/** What a form offers a respondent when the column names no toolbar. */
const FORM_DEFAULT_TOOLBAR: readonly string[] = ['bold', 'italic', 'link', 'list', 'ordered-list']

/** The actions a form never offers: a respondent has no road to upload an image, nor a use for a table. */
const NEVER_ON_A_FORM: ReadonlySet<string> = new Set(['image', 'table'])

/**
 * The toolbar a form's rich-text question draws: the column's own `toolbar`,
 * else the five a respondent needs, less `image` and `table`, in the engine's order.
 */
export const formRichTextToolbar = (toolbar?: readonly string[]): readonly string[] => {
  const requested = new Set(toolbar ?? FORM_DEFAULT_TOOLBAR)
  return ACTION_ORDER.filter((action) => requested.has(action) && !NEVER_ON_A_FORM.has(action))
}

/**
 * Whether an HTML answer holds no text: every run of text between two tags is
 * blank once its non-breaking spaces count as spaces. The answer is only read
 * here, never rewritten: what is stored is the canonical sanitizer's output.
 */
export const isRichTextAnswerEmpty = (html: string): boolean =>
  html.split(/<[^>]*>/).every((text) => text.replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').trim() === '')

/** One answer as it is stored: cleaned HTML, or `null` when it holds no text. */
export const normaliseRichTextAnswer = (answer: string): string | null => {
  const cleaned = sanitizeFormRichText(holdsHtmlTag(answer) ? answer : plainAnswerToHtml(answer))
  // eslint-disable-next-line unicorn/no-null -- an unanswered letter is stored as SQL NULL; a dropped key would keep an edited record's earlier answer
  return isRichTextAnswerEmpty(cleaned) ? null : cleaned
}

/** One rich-text question: the name it is posted under and the longest answer it takes. */
export interface RichTextQuestion {
  readonly name: string
  readonly maxLength: number
}

/** A column as this reading needs it. */
interface RichTextColumn {
  readonly name: string
  readonly type: string
  readonly maxLength?: number | undefined
}

/** A field as this reading needs it. */
interface RichTextField {
  readonly kind: string
  readonly column?: string | undefined
  readonly name?: string | undefined
  readonly inputType?: string | undefined
}

/** The longest answer a column takes: its `maxLength`, else the form's ceiling. */
const boundOf = (column: RichTextColumn | undefined): number =>
  column?.maxLength ?? RICH_TEXT_ANSWER_CEILING

/** The rich-text questions of a form, in its order, against the columns of the table it writes. */
export const richTextQuestionsOf = (
  fields: readonly RichTextField[],
  columns: readonly RichTextColumn[]
): readonly RichTextQuestion[] => {
  const byName = new Map(columns.map((column) => [column.name, column]))
  return fields.flatMap((field): readonly RichTextQuestion[] => {
    if (field.kind === 'table-field' && field.column !== undefined) {
      const column = byName.get(field.column)
      return column?.type === 'rich-text'
        ? [{ name: field.column, maxLength: boundOf(column) }]
        : []
    }
    if (
      field.kind === 'standalone' &&
      field.inputType === 'rich-text' &&
      field.name !== undefined
    ) {
      return [{ name: field.name, maxLength: boundOf(byName.get(field.name)) }]
    }
    return []
  })
}

/** The answers with each rich-text answer posted as text read and cleaned ({@link normaliseRichTextAnswer}). */
export const withNormalisedRichTextAnswers = (
  questions: readonly RichTextQuestion[],
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const names = new Set(questions.map(({ name }) => name))
  if (!Object.entries(values).some(([key, value]) => names.has(key) && typeof value === 'string')) {
    return values
  }
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) =>
      names.has(key) && typeof value === 'string'
        ? [key, normaliseRichTextAnswer(value)]
        : [key, value]
    )
  )
}

/** The first rich-text answer, as cleaned, longer than its question takes, with that bound. */
export const overlongRichTextAnswerOf = (
  questions: readonly RichTextQuestion[],
  values: Readonly<Record<string, unknown>>
): RichTextQuestion | undefined =>
  questions.find(({ name, maxLength }) => {
    const answer = values[name]
    return typeof answer === 'string' && answer.length > maxLength
  })
