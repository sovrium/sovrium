/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The summary a form's `results` publishes, computed from the stored answers.
 *
 * A choice question counts each choice and its share of the answers; a
 * number, rating or scale question averages its answers (a rating or a scale
 * also counts each mark); a text question lists the words used in at least
 * two answers, each counted once per answer, letter case folded, words of
 * fewer than three letters and the page language's stop words left out, and,
 * with `latest`, its newest answers as written.
 *
 * Linear in the answers: every count is one grouping pass, never a comparison
 * of answers with each other. A text answer is read up to its first
 * {@link MAX_TEXT_READ} characters, and a text question's words over at most
 * {@link MAX_WORDS_READ} characters of its answers, newest first. A word longer
 * than {@link MAX_WORD_LENGTH} characters is never listed, and an answer listed
 * by `latest` is cut at {@link MAX_TEXT_READ} characters.
 *
 * Each question waits for its own `minAnswers`: below it, it shows how many
 * answers it still awaits and no figure.
 */

/** How much of one text answer the word count reads, and how much of one `latest` answer is shown. */
export const MAX_TEXT_READ = 2000

/** How many characters of a text question's answers its word count reads at most. */
export const MAX_WORDS_READ = 200_000

/** The longest word a text summary lists. */
const MAX_WORD_LENGTH = 40

/** How many words a text question's summary lists at most. */
const MAX_WORDS = 30

/** The answers the page waits for by default before any figure is shown. */
export const DEFAULT_MIN_ANSWERS = 5

/** A field of the form as the summary reads it. */
export interface SummarisedField {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly label?: string
  readonly inputType?: string
  readonly options?: readonly { readonly value: string; readonly label?: string }[]
  readonly scale?: { readonly min?: number; readonly max?: number; readonly preset?: string }
  readonly rating?: { readonly max?: number }
  readonly other?: { readonly label?: string }
}

/** A bound column as the summary reads it. */
export interface SummarisedColumn {
  readonly name: string
  readonly type: string
  readonly max?: number
  readonly options?: readonly (string | { readonly value: string; readonly label?: string })[]
}

/** How a question is summarised. */
export type QuestionShape =
  | {
      readonly kind: 'choice'
      readonly options: readonly { readonly value: string; readonly label: string }[]
      /** The question offers Other: its typed answers are counted on one more row. */
      readonly other?: { readonly label?: string | undefined }
    }
  | { readonly kind: 'average'; readonly marks: readonly number[] }
  | { readonly kind: 'words' }

/** One question's summary. */
export type QuestionSummary = (
  | {
      readonly kind: 'choice'
      readonly name: string
      readonly label: string
      readonly total: number
      readonly options: readonly {
        readonly label: string
        readonly count: number
        readonly share: number
      }[]
      /** The typed answers of an Other choice, counted, never listed; `label` absent reads « Other ». */
      readonly other?: {
        readonly label?: string | undefined
        readonly count: number
        readonly share: number
      }
    }
  | {
      readonly kind: 'average'
      readonly name: string
      readonly label: string
      readonly total: number
      readonly average: number | undefined
      readonly marks: readonly { readonly mark: number; readonly count: number }[]
    }
  | {
      readonly kind: 'words'
      readonly name: string
      readonly label: string
      readonly total: number
      readonly words: readonly { readonly word: string; readonly count: number }[]
      readonly latest: readonly string[]
    }
  | {
      /** Fewer answers than `minAnswers`: how many more it awaits, and no figure. */
      readonly kind: 'awaited'
      readonly name: string
      readonly label: string
      readonly total: number
      readonly missing: number
    }
) & {
  /** A quiz's graded question: the share (0 to 100) of its answers that were right. */
  readonly correctShare?: number
}

/** What a results page shows: the figures, or how many answers it still waits for. */
export type FormResultsView =
  | { readonly kind: 'awaited'; readonly missing: number }
  | { readonly kind: 'summary'; readonly questions: readonly QuestionSummary[] }

const CHOICE_INPUTS: ReadonlySet<string> = new Set(['radio', 'select', 'multi-select', 'checkbox'])
const AVERAGE_INPUTS: ReadonlySet<string> = new Set(['number', 'rating', 'scale'])
const TEXT_INPUTS: ReadonlySet<string> = new Set(['short-text', 'long-text'])
const CHOICE_COLUMNS: ReadonlySet<string> = new Set(['single-select', 'multi-select'])
const AVERAGE_COLUMNS: ReadonlySet<string> = new Set([
  'integer',
  'decimal',
  'number',
  'currency',
  'percentage',
  'rating',
])
const TEXT_COLUMNS: ReadonlySet<string> = new Set(['single-line-text', 'long-text'])

/** The name a field's answer is stored under. */
export const answerNameOf = (field: SummarisedField): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

const range = (from: number, to: number): readonly number[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index)

const columnOptions = (
  column: SummarisedColumn
): readonly { readonly value: string; readonly label: string }[] =>
  (column.options ?? []).map((option) =>
    typeof option === 'string'
      ? { value: option, label: option }
      : { value: option.value, label: option.label ?? option.value }
  )

/** The marks a rating or a scale question offers; none for a plain number. */
const marksOf = (field: SummarisedField): readonly number[] => {
  if (field.inputType === 'rating') return range(1, field.rating?.max ?? 5)
  if (field.inputType !== 'scale') return []
  const { min = 1, max = 5, preset } = field.scale ?? {}
  return preset === 'nps' ? range(0, 10) : range(min, max)
}

const standaloneShape = (field: SummarisedField): QuestionShape | undefined => {
  const input = field.inputType ?? ''
  const { options } = field
  if (CHOICE_INPUTS.has(input) && options !== undefined) {
    return {
      kind: 'choice',
      options: options.map((option) => ({
        value: option.value,
        label: option.label ?? option.value,
      })),
      ...(field.other === undefined ? {} : { other: { label: field.other.label } }),
    }
  }
  if (AVERAGE_INPUTS.has(input)) return { kind: 'average', marks: marksOf(field) }
  return TEXT_INPUTS.has(input) ? { kind: 'words' } : undefined
}

const columnShape = (
  field: SummarisedField,
  column: SummarisedColumn | undefined
): QuestionShape | undefined => {
  if (column === undefined) return undefined
  if (CHOICE_COLUMNS.has(column.type)) {
    const offered = columnOptions(column)
    const subset = field.options?.map((option) => option.value)
    return {
      kind: 'choice',
      options:
        subset === undefined ? offered : offered.filter((option) => subset.includes(option.value)),
    }
  }
  if (column.type === 'rating') return { kind: 'average', marks: range(1, column.max ?? 5) }
  if (AVERAGE_COLUMNS.has(column.type)) return { kind: 'average', marks: [] }
  return TEXT_COLUMNS.has(column.type) ? { kind: 'words' } : undefined
}

/** How `field` is summarised, or `undefined` for a question that cannot be. */
export const questionShapeOf = (
  field: SummarisedField,
  columns: readonly SummarisedColumn[]
): QuestionShape | undefined =>
  field.kind === 'table-field'
    ? columnShape(
        field,
        columns.find((column) => column.name === field.column)
      )
    : field.kind === 'standalone'
      ? standaloneShape(field)
      : undefined

/** Whether an answer was given: not absent, not empty text, not an empty list. */
const answered = (value: unknown): boolean =>
  value !== undefined &&
  value !== null &&
  value !== '' &&
  !(Array.isArray(value) && value.length === 0)

/** The words of one answer, each once, case folded, short words and stop words left out. */
const wordsOf = (text: string, stopWords: ReadonlySet<string>): readonly string[] => [
  ...new Set(
    (
      text
        .slice(0, MAX_TEXT_READ)
        .toLocaleLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? []
    ).filter((word) => {
      const { length } = [...word]
      return length >= 3 && length <= MAX_WORD_LENGTH && !stopWords.has(word)
    })
  ),
]

const shareOf = (count: number, total: number): number =>
  total === 0 ? 0 : Math.round((count * 100) / total)

/** Whether an answer holds a value no option offers: an Other choice's typed text. */
const typedOther = (answer: unknown, offered: ReadonlySet<string>): boolean =>
  (Array.isArray(answer) ? answer : [answer]).some((value) => !offered.has(String(value)))

const choiceSummary = (
  shape: Extract<QuestionShape, { readonly kind: 'choice' }>,
  answers: readonly unknown[]
) => {
  const chosen = Map.groupBy(
    answers.flatMap((answer) => (Array.isArray(answer) ? answer : [answer])).map(String),
    (value) => value
  )
  const options = shape.options.map((option) => {
    const count = chosen.get(option.value)?.length ?? 0
    return { label: option.label, count, share: shareOf(count, answers.length) }
  })
  if (shape.other === undefined) return { options }
  const offered = new Set(shape.options.map((option) => option.value))
  const count = answers.filter((answer) => typedOther(answer, offered)).length
  return {
    options,
    other: { label: shape.other.label, count, share: shareOf(count, answers.length) },
  }
}

const averageSummary = (marks: readonly number[], answers: readonly unknown[]) => {
  const numbers = answers.map(Number).filter((value) => Number.isFinite(value))
  const byMark = Map.groupBy(numbers, (value) => value)
  return {
    average:
      numbers.length === 0
        ? undefined
        : Math.round((numbers.reduce((sum, value) => sum + value, 0) / numbers.length) * 10) / 10,
    marks: marks.map((mark) => ({ mark, count: byMark.get(mark)?.length ?? 0 })),
  }
}

/**
 * The texts a word count reads, newest first, each up to {@link MAX_TEXT_READ}
 * characters, until {@link MAX_WORDS_READ} characters are read: one pass that
 * keeps only a running sum, so the bound holds before any word is split.
 */
const textsToRead = (texts: readonly string[]): readonly string[] => {
  const read = texts.reduce(
    (budget, text) =>
      budget.sum >= MAX_WORDS_READ
        ? budget
        : {
            sum: budget.sum + Math.min(text.length, MAX_TEXT_READ, MAX_WORDS_READ - budget.sum),
            count: budget.count + 1,
            last: Math.min(text.length, MAX_TEXT_READ, MAX_WORDS_READ - budget.sum),
          },
    { sum: 0, count: 0, last: 0 }
  )
  return texts
    .slice(0, read.count)
    .map((text, index) => (index === read.count - 1 ? text.slice(0, read.last) : text))
}

/** An answer as `latest` lists it: cut at {@link MAX_TEXT_READ} characters, followed by « … ». */
const latestAnswer = (text: string): string =>
  text.length > MAX_TEXT_READ ? `${text.slice(0, MAX_TEXT_READ)}…` : text

const wordsSummary = (
  answers: readonly unknown[],
  stopWords: ReadonlySet<string>,
  latest: number
) => {
  const texts = answers.filter((answer): answer is string => typeof answer === 'string')
  const counted = [
    ...Map.groupBy(
      textsToRead(texts).flatMap((text) => wordsOf(text, stopWords)),
      (word) => word
    ),
  ]
    .map(([word, uses]) => ({ word, count: uses.length }))
    .filter((entry) => entry.count >= 2)
    .toSorted((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, MAX_WORDS)
  return { words: counted, latest: texts.slice(0, latest).map(latestAnswer) }
}

/**
 * The summary of one question over `rows`, the stored answers newest first.
 * `label` is the question's label as the page reads it. Answered fewer than
 * `minAnswers` times (1 when absent), it shows only how many it still awaits.
 */
export const summariseQuestion = (
  question: { readonly name: string; readonly latest?: number | undefined },
  shape: QuestionShape,
  context: {
    readonly label: string
    readonly rows: readonly Readonly<Record<string, unknown>>[]
    readonly stopWords: ReadonlySet<string>
    readonly minAnswers?: number | undefined
  }
): QuestionSummary => {
  const answers = context.rows
    .map((row) => (Object.hasOwn(row, question.name) ? row[question.name] : undefined))
    .filter(answered)
  const base = { name: question.name, label: context.label, total: answers.length }
  const minAnswers = context.minAnswers ?? 1
  if (answers.length < minAnswers) {
    return { kind: 'awaited', ...base, missing: minAnswers - answers.length }
  }
  if (shape.kind === 'choice') {
    return { kind: 'choice', ...base, ...choiceSummary(shape, answers) }
  }
  if (shape.kind === 'average') {
    return { kind: 'average', ...base, ...averageSummary(shape.marks, answers) }
  }
  return {
    kind: 'words',
    ...base,
    ...wordsSummary(answers, context.stopWords, question.latest ?? 0),
  }
}

/** The words a text summary leaves out, per language: the commonest words of English and French. */
const STOP_WORDS: Readonly<Record<string, string>> = {
  en: 'the and for are but not you all any can had her was one our out has him his how its may new now old see two way who did get got let put say she too use was were will with this that from they have been more some what when your which their there would about could other than then them these into only also just very much many most such each like over after before here where while does done made make even well back being both same those through under again should because',
  fr: 'les des une est que qui dans pour pas par sur avec son ses aux plus mais ont été ces nous vous ils elles leur leurs tout tous toute toutes elle cette comme sans sous très bien aussi donc car être avoir fait faire peu encore entre alors ainsi dont lui même mêmes moins notre nos votre vos quand quel quelle quels quelles sont était ici chez vers depuis avant après',
}

/** The stop words of `language` (its primary subtag), or none for a language without a list. */
export const stopWordsFor = (language: string): ReadonlySet<string> =>
  new Set((STOP_WORDS[language.split('-')[0]?.toLowerCase() ?? ''] ?? '').split(' '))
