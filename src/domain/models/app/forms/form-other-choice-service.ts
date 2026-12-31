/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Other choice of a `radio` or `multi-select` question (`other`): its
 * answer is the text the respondent typed.
 *
 * A page posts the Other radio or checkbox with the value {@link OTHER_VALUE}
 * and the box under `<name>.other`; a JSON client sends the typed text as the
 * value itself. Both are read here into one answer: the typed text, trimmed,
 * as a single choice's answer, or as the last item of a multi-select's list,
 * after the options chosen in their offered order. A typed text equal to an
 * option's value or label, letter case aside, is that option.
 *
 * One pure function for every road an answer takes: the submission, the edit
 * link, the step endpoints, drafts and autosave.
 */

/** The value the Other radio or checkbox posts. */
export const OTHER_VALUE = '__other__'

/** The key the Other box posts under, beside its question's own. */
export const otherBoxKey = (name: string): string => `${name}.other`

/** How many characters the box takes when the question sets no `maxLength`. */
export const DEFAULT_OTHER_MAX_LENGTH = 200

/** A field as the mapping reads it. */
interface OtherField {
  readonly kind: string
  readonly name?: string
  readonly inputType?: string
  readonly options?: ReadonlyArray<{ readonly value: string; readonly label?: string }>
  readonly other?: { readonly maxLength?: number } | undefined
}

/**
 * Why an Other answer is refused: picked with an empty box, longer than its
 * box takes, or more than one typed value, which the page can never send.
 */
export interface OtherRefusal {
  readonly name: string
  readonly reason: 'empty' | 'too-long' | 'many'
  readonly maxLength: number
}

/** The answers with every Other choice read, or the first Other answer refused. */
export type OtherReading =
  | { readonly kind: 'read'; readonly body: Readonly<Record<string, unknown>> }
  | { readonly kind: 'refused'; readonly refusal: OtherRefusal }

const hasOther = (field: OtherField): field is OtherField & { readonly name: string } =>
  field.kind === 'standalone' &&
  field.other !== undefined &&
  field.name !== undefined &&
  (field.inputType === 'radio' || field.inputType === 'multi-select')

/** The option a typed text names, by value or label, letter case aside. */
const optionNamed = (field: OtherField, text: string): string | undefined => {
  const folded = text.toLocaleLowerCase()
  return field.options?.find(
    (option) =>
      option.value.toLocaleLowerCase() === folded ||
      (option.label ?? option.value).toLocaleLowerCase() === folded
  )?.value
}

const asList = (answer: unknown): readonly string[] => {
  if (answer === undefined || answer === null || answer === '') return []
  return (Array.isArray(answer) ? answer : [answer]).map(String)
}

/** What a field was posted with: its values, whether Other was picked, and the text typed. */
const postedOther = (
  field: OtherField & { readonly name: string },
  body: Readonly<Record<string, unknown>>
): {
  readonly posted: readonly string[]
  readonly picked: boolean
  readonly typed: string
  readonly typedCount: number
} => {
  const box = body[otherBoxKey(field.name)]
  const posted = asList(Object.hasOwn(body, field.name) ? body[field.name] : undefined)
  const offered = new Set((field.options ?? []).map((option) => option.value))
  const picked = posted.includes(OTHER_VALUE)
  // A JSON client sends its own words as the value: whatever no option offers.
  const written = posted.filter((value) => value !== OTHER_VALUE && !offered.has(value))
  const typed = picked ? (typeof box === 'string' ? box : '') : (written.at(-1) ?? '')
  return { posted, picked, typed: typed.trim(), typedCount: written.length + (picked ? 1 : 0) }
}

/** The answer a typed text stands for: the option it names, else itself, last in a list. */
const answerWith = (field: OtherField, posted: readonly string[], typed: string): unknown => {
  const answer = optionNamed(field, typed) ?? typed
  if (field.inputType === 'radio') return answer
  const chosen = (field.options ?? [])
    .map((option) => option.value)
    .filter((value) => posted.includes(value) && value !== answer)
  return [...chosen, answer]
}

/** One field's reading: its answer with Other replaced by the typed text, or a refusal. */
const readField = (
  field: OtherField & { readonly name: string },
  body: Readonly<Record<string, unknown>>
): { readonly answer: unknown } | { readonly refusal: OtherRefusal } | undefined => {
  const { posted, picked, typed, typedCount } = postedOther(field, body)
  const maxLength = field.other?.maxLength ?? DEFAULT_OTHER_MAX_LENGTH
  if (typedCount > 1) return { refusal: { name: field.name, reason: 'many', maxLength } }
  if (picked && typed === '') return { refusal: { name: field.name, reason: 'empty', maxLength } }
  if (typed === '') return posted.length === 0 ? undefined : { answer: body[field.name] }
  if ([...typed].length > maxLength) {
    return { refusal: { name: field.name, reason: 'too-long', maxLength } }
  }
  return { answer: answerWith(field, posted, typed) }
}

/**
 * The answers with each Other choice read into its question's answer and the
 * boxes taken out, or the first Other answer refused. A question without
 * `other` is left as posted: an {@link OTHER_VALUE} there is a value it does
 * not offer, which the option check refuses.
 */
export const readOtherAnswers = (
  fields: ReadonlyArray<OtherField>,
  body: Readonly<Record<string, unknown>>
): OtherReading =>
  fields.filter(hasOther).reduce<OtherReading>(
    (reading, field) => {
      if (reading.kind === 'refused') return reading
      const { [otherBoxKey(field.name)]: _box, ...rest } = reading.body
      const read = readField(field, reading.body)
      if (read === undefined) return { kind: 'read', body: rest }
      if ('refusal' in read) return { kind: 'refused', refusal: read.refusal }
      return { kind: 'read', body: { ...rest, [field.name]: read.answer } }
    },
    { kind: 'read', body }
  )

/**
 * Kept answers as a page draws them again (a step's draft): each Other choice
 * read into its question's answer, or the answers as kept when one is not yet
 * acceptable, which the submission refuses in its turn.
 */
export const otherAnswersAsDrawn = (
  fields: ReadonlyArray<OtherField>,
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const reading = readOtherAnswers(fields, body)
  return reading.kind === 'read' ? reading.body : body
}
