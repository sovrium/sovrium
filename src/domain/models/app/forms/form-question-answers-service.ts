/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answers of a form's shaped questions — a numbered scale, a matrix, a
 * ranking — as the server stores and checks them. A page posts every control
 * as text, so a scale's chosen number arrives as `"4"` and is stored as the
 * number 4, and a matrix's rows arrive one key each and are folded into one
 * object; an answer the question could never have produced (off the scale, a
 * row or a column the matrix does not list, a ranking leaving an option out)
 * is refused against the question's name before anything is written.
 */

import {
  dateTimeQuestionOf,
  foldDateTimeAnswer,
  type DateTimeQuestion,
} from './form-date-time-answer-service'
import {
  foldMatrixAnswer,
  matrixFault,
  matrixQuestionOf,
  type MatrixConfig,
  type MatrixQuestion,
} from './form-matrix-answer-service'
import {
  foldPlaceAnswer,
  placeFault,
  placeQuestionOf,
  type PlaceQuestion,
  type PlaceRefusalKey,
} from './form-place-answer-service'

/** A `scale` as the config writes it, on a standalone question or a table field. */
export interface ScaleConfig {
  readonly preset?: 'nps'
  readonly min?: number
  readonly max?: number
}

/** The numbers a scale offers, both ends included. */
export interface ScaleBounds {
  readonly min: number
  readonly max: number
}

/** The scale a Net Promoter Score question asks on. */
const NPS_BOUNDS: ScaleBounds = { min: 0, max: 10 }

/** The ends of a scale: the preset's, else the authored ones, else 1 to 5. */
export const scaleBoundsOf = (scale: ScaleConfig): ScaleBounds =>
  scale.preset === 'nps' ? NPS_BOUNDS : { min: scale.min ?? 1, max: scale.max ?? 5 }

/** The parts of a form field this reading needs. */
export interface QuestionField {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly inputType?: string
  readonly scale?: ScaleConfig
  readonly rating?: { readonly max?: number }
  readonly matrix?: MatrixConfig
  readonly ranking?: boolean
  readonly options?: ReadonlyArray<{ readonly value: string }>
  readonly required?: boolean
  readonly rangeEnd?: string
  readonly address?: { readonly parts?: ReadonlyArray<PlaceQuestionPart> }
}

type PlaceQuestionPart = Extract<PlaceQuestion, { readonly kind: 'address' }>['parts'][number]

/** A column of the table a form writes, as far as a ranking, a time or a duration reads it. */
export interface QuestionColumn {
  readonly name: string
  readonly type?: string
  readonly options?: unknown
}

/** A ranking question: every option it lists, each once, in the order given. */
export interface RankingQuestion {
  readonly kind: 'ranking'
  readonly name: string
  readonly options: ReadonlyArray<string>
}

/** What a shaped question accepts as its answer. */
export interface ScaleQuestion {
  readonly kind: 'scale'
  readonly name: string
  readonly bounds: ScaleBounds
}

export type QuestionShape =
  ScaleQuestion | MatrixQuestion | RankingQuestion | DateTimeQuestion | PlaceQuestion

/** The name an answer is posted under: the column of a table field, else the field's name. */
const answerNameOf = (field: QuestionField): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

/**
 * The scale a field asks on: a table field's `scale`, or a standalone `scale`
 * question's (1 to 5 when it writes none).
 */
export const scaleOf = (field: QuestionField): ScaleConfig | undefined => {
  if (field.kind === 'table-field') return field.scale
  if (field.kind === 'standalone' && field.inputType === 'scale') return field.scale ?? {}
  return undefined
}

/** The grid a field asks: a table field's `matrix`, or a standalone `matrix` question's. */
export const matrixOf = (field: QuestionField): MatrixConfig | undefined => {
  if (field.kind === 'table-field') return field.matrix
  if (field.kind === 'standalone' && field.inputType === 'matrix') return field.matrix
  return undefined
}

/** True when a field is a ranking: a standalone `ranking` question, or a table field with `ranking`. */
export const isRanking = (field: QuestionField): boolean =>
  field.kind === 'table-field'
    ? field.ranking === true
    : field.kind === 'standalone' && field.inputType === 'ranking'

/** A column option's stored value, whichever shape (bare string or `{ value }`) it is written in. */
const columnOptionValue = (option: unknown): string =>
  typeof option === 'string' ? option : String((option as { readonly value?: unknown }).value)

/** The options a ranking orders: its own `options`, else its column's. */
const rankingOptionsOf = (
  field: QuestionField,
  columns: ReadonlyArray<QuestionColumn>
): ReadonlyArray<string> => {
  if (field.options !== undefined) return field.options.map((option) => option.value)
  const column = columns.find((candidate) => candidate.name === field.column)
  return Array.isArray(column?.options) ? column.options.map(columnOptionValue) : []
}

/** The shaped question a field asks, posted under `name`, if it asks one. */
const questionOf = (
  field: QuestionField,
  name: string,
  columns: ReadonlyArray<QuestionColumn>
): QuestionShape | undefined => {
  const scale = scaleOf(field)
  if (scale !== undefined) return { kind: 'scale', name, bounds: scaleBoundsOf(scale) }
  // A rating posts the whole number of its mark, from 1 to its `max` (5 unless set).
  if (field.kind === 'standalone' && field.inputType === 'rating') {
    return { kind: 'scale', name, bounds: { min: 1, max: field.rating?.max ?? 5 } }
  }
  const matrix = matrixOf(field)
  if (matrix !== undefined) return matrixQuestionOf(name, matrix, field.required === true)
  if (isRanking(field)) return { kind: 'ranking', name, options: rankingOptionsOf(field, columns) }
  // A time, a duration or a range of dates (`form-date-time-answer-service.ts`),
  // else an address or a location (`form-place-answer-service.ts`).
  return dateTimeQuestionOf(field, columns) ?? placeQuestionOf(field, columns)
}

/**
 * The shaped questions of a form, each with what it accepts; `columns` are the
 * columns of the table it writes, whose options a bound ranking orders.
 */
export const questionShapesOf = (
  fields: ReadonlyArray<QuestionField>,
  columns: ReadonlyArray<QuestionColumn> = []
): ReadonlyArray<QuestionShape> =>
  fields.flatMap((field) => {
    const name = answerNameOf(field)
    const question = name === undefined ? undefined : questionOf(field, name, columns)
    return question === undefined ? [] : [question]
  })

/**
 * The digits a scale's radio posts: a whole number written in decimal, as the
 * page draws it. `Number()` alone would also read `"1e1"`, `"0x5"`, `" 5"` or
 * `"5.0"` as a number on the scale, answers no control of the page can send.
 */
const SCALE_DIGITS = /^\d{1,3}$/

/** A posted scale answer as a number when it is written as the page writes one; anything else as it came. */
const scaleNumber = (value: unknown): unknown =>
  typeof value === 'string' && SCALE_DIGITS.test(value) ? Number(value) : value

/**
 * The key a page posts beside a ranking's order: a hidden `no` always (never
 * empty, which a form post drops), and `yes` from the "Keep this order" box
 * once it is ticked (by the respondent,
 * or by a move). A client posting JSON sends no such key: its list is an answer.
 */
export const rankingSetKey = (name: string): string => `${name}[set]`

/** The value the "Keep this order" box posts when it is ticked. */
export const RANKING_SET_VALUE = 'yes'

/** The value posted beside it in every case, so a page always names the ranking it drew. */
export const RANKING_UNSET_VALUE = 'no'

/** True when a posted set marker says the ranking was set: ticked, posted or collected. */
const isRankingSet = (marker: unknown): boolean =>
  (Array.isArray(marker) ? marker : [marker]).some(
    (entry) => entry === RANKING_SET_VALUE || entry === true
  )

/**
 * A ranking's answer as it stores: a lone option posted as text into a list;
 * from a page (its set marker posted), nothing at all unless it was set, and
 * the marker itself is never kept.
 */
const coerceRanking = (
  question: RankingQuestion,
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const markerKey = rankingSetKey(question.name)
  const { [markerKey]: marker, ...rest } = body
  const fromPage = Object.hasOwn(body, markerKey)
  if (fromPage && !isRankingSet(marker)) {
    const { [question.name]: _unset, ...unanswered } = rest
    return unanswered
  }
  if (!Object.hasOwn(rest, question.name)) return rest
  const value = rest[question.name]
  return typeof value === 'string' ? { ...rest, [question.name]: [value] } : rest
}

/** The body with one question's answer read as the question stores it. */
const coerceAnswer = (
  question: QuestionShape,
  body: Readonly<Record<string, unknown>>,
  starting: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  if (question.kind === 'matrix') return foldMatrixAnswer(question, body)
  if (question.kind === 'ranking') return coerceRanking(question, body)
  if (question.kind === 'address' || question.kind === 'location') {
    return foldPlaceAnswer(question, body)
  }
  if (question.kind !== 'scale') return foldDateTimeAnswer(question, body, starting)
  // An own key only: a question named `toString` is not answered by the prototype.
  if (!Object.hasOwn(body, question.name)) return body
  return { ...body, [question.name]: scaleNumber(body[question.name]) }
}

/**
 * The body with each shaped answer as its question stores it: a scale's number
 * posted as text turned into the number, a matrix's rows folded into one object,
 * a ranking's lone option posted as text into a list, and a ranking a page
 * posted without it being set left unanswered. `starting` holds the values
 * the server itself offered this respondent, against which a kept duration is
 * honoured.
 */
export const coerceQuestionAnswers = (
  questions: ReadonlyArray<QuestionShape>,
  body: Readonly<Record<string, unknown>>,
  starting: Readonly<Record<string, unknown>> = {}
): Readonly<Record<string, unknown>> =>
  questions.reduce<Readonly<Record<string, unknown>>>(
    (acc, question) => coerceAnswer(question, acc, starting),
    body
  )

/** A question whose answer the server refuses, and why. */
export interface QuestionRefusal {
  readonly name: string
  readonly message: string
  /**
   * The catalogue sentence that words the refusal in the served language,
   * naming the question by its label, and the bound it names.
   */
  readonly sentence: {
    readonly key:
      | 'form.belowMinNamed'
      | 'form.aboveMaxNamed'
      | 'form.notAcceptedNamed'
      | 'form.rankEachOnceNamed'
      | 'form.matrixOffersNamed'
      | 'form.matrixRowMissingNamed'
      | PlaceRefusalKey
    readonly values: Readonly<Record<string, number>>
  }
}

/** The sentence a number off its scale is refused with: below, above, or not a whole mark. */
const scaleSentence = (
  bounds: ScaleBounds,
  value: unknown
): NonNullable<QuestionRefusal['sentence']> => {
  if (typeof value === 'number' && Number.isInteger(value) && value < bounds.min) {
    return { key: 'form.belowMinNamed', values: { min: bounds.min } }
  }
  if (typeof value === 'number' && Number.isInteger(value) && value > bounds.max) {
    return { key: 'form.aboveMaxNamed', values: { max: bounds.max } }
  }
  return { key: 'form.notAcceptedNamed', values: {} }
}

const scaleRefusal = (question: ScaleQuestion, value: unknown): QuestionRefusal | undefined => {
  const { min, max } = question.bounds
  const onScale =
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
  return onScale
    ? undefined
    : {
        name: question.name,
        message: `${question.name} must be a whole number from ${min} to ${max}`,
        sentence: scaleSentence(question.bounds, value),
      }
}

/** A ranking answer is every option the question lists, each once. */
const rankingRefusal = (question: RankingQuestion, value: unknown): QuestionRefusal | undefined => {
  const ranked = Array.isArray(value) ? value : []
  const complete =
    ranked.length === question.options.length &&
    new Set(ranked).size === ranked.length &&
    ranked.every((option) => question.options.includes(option))
  return complete
    ? undefined
    : {
        name: question.name,
        message: `${question.name} must rank each of its options once: ${question.options.join(', ')}`,
        sentence: { key: 'form.rankEachOnceNamed', values: {} },
      }
}

/** A grid answer it could not have produced: a row unanswered, else a row or column it does not list. */
const matrixRefusal = (question: MatrixQuestion, value: unknown): QuestionRefusal | undefined => {
  const fault = matrixFault(question, value)
  if (fault === undefined) return undefined
  const key = fault.startsWith('needs every row')
    ? 'form.matrixRowMissingNamed'
    : 'form.matrixOffersNamed'
  return {
    name: question.name,
    message: `${question.name} ${fault}`,
    sentence: { key, values: {} },
  }
}

/** An address or a location its controls could not have sent, or a required address part left empty. */
const placeRefusal = (question: PlaceQuestion, value: unknown): QuestionRefusal | undefined => {
  const key = placeFault(question, value)
  return key === undefined
    ? undefined
    : {
        name: question.name,
        message: `${question.name} is not ${question.kind === 'address' ? 'an address' : 'a location'} it can store`,
        sentence: { key, values: {} },
      }
}

/**
 * The first shaped question whose answer it could not have produced. An
 * unanswered question is left to the required check; an empty answer is none.
 */
export const findQuestionAnswerRefusal = (
  questions: ReadonlyArray<QuestionShape>,
  body: Readonly<Record<string, unknown>>
): QuestionRefusal | undefined =>
  questions.reduce<QuestionRefusal | undefined>((acc, question) => {
    if (acc !== undefined || !Object.hasOwn(body, question.name)) return acc
    const value = body[question.name]
    if (value === undefined || value === null || value === '') return undefined
    return refusalOf(question, value)
  }, undefined)

/** Why one answered question's answer is refused, if it is. */
const refusalOf = (question: QuestionShape, value: unknown): QuestionRefusal | undefined => {
  if (question.kind === 'scale') return scaleRefusal(question, value)
  if (question.kind === 'ranking') return rankingRefusal(question, value)
  if (question.kind === 'matrix') return matrixRefusal(question, value)
  if (question.kind === 'address' || question.kind === 'location') {
    return placeRefusal(question, value)
  }
  // A time, a duration and a range are refused together (`dateTimeRefusalsOf`).
  return undefined
}
