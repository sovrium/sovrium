/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Options that run out: an option's `limit` is how many accepted submissions
 * may choose it. Each accepted submission naming the option in its ledger row
 * takes one unit, so the units are counted on the ledger, under the name the
 * answer is stored under (a standalone question's name passed through
 * `submitTo.mapping`, a table field's column).
 *
 * The shapes are structural, like the rest of the forms helpers.
 */

/** One option as the config writes it, as far as a limit reads it. */
interface LimitedOptionShape {
  readonly value: string
  readonly limit?: number
  readonly showRemaining?: boolean
}

/** The parts of a form this reading needs. */
interface LimitedFormShape {
  readonly fields: ReadonlyArray<{
    readonly kind: string
    readonly name?: string
    readonly column?: string
    readonly options?: ReadonlyArray<LimitedOptionShape>
  }>
  readonly submitTo: { readonly mapping?: Readonly<Record<string, string>> | undefined }
}

/** One option that runs out: the question it belongs to, the stored key, its value and its limit. */
export interface LimitedOption {
  /** The name the question is posted and drawn under. */
  readonly name: string
  /** The key its answer is stored under in the ledger. */
  readonly key: string
  readonly value: string
  readonly limit: number
  readonly showRemaining: boolean
}

/** The name a field's answer is posted under: a table field's column, else its name. */
const postedNameOf = (field: LimitedFormShape['fields'][number]): string | undefined =>
  field.kind === 'table-field' ? field.column : field.name

/** Every option of the form carrying a `limit`, in form and option order. */
export const limitedOptionsOf = (form: Readonly<LimitedFormShape>): readonly LimitedOption[] =>
  form.fields.flatMap((field) => {
    const name = postedNameOf(field)
    if (name === undefined || field.options === undefined) return []
    const key = form.submitTo.mapping?.[name] ?? name
    return field.options.flatMap((option) =>
      option.limit === undefined
        ? []
        : [
            {
              name,
              key,
              value: option.value,
              limit: option.limit,
              showRemaining: option.showRemaining === true,
            },
          ]
    )
  })

/** True when one of the form's options carries a `limit`. */
export const hasOptionLimits = (form: Readonly<LimitedFormShape>): boolean =>
  limitedOptionsOf(form).length > 0

/** True when a stored answer names `value`: the value itself, or a list holding it. */
const answerNames = (answer: unknown, value: string): boolean =>
  Array.isArray(answer) ? answer.some((entry) => String(entry) === value) : answer === value

/**
 * The limited options a stored answer set chooses, each once: what an
 * accepting submission reserves a unit of.
 */
export const chosenLimitedOptions = (
  form: Readonly<LimitedFormShape>,
  stored: Readonly<Record<string, unknown>>
): readonly LimitedOption[] =>
  limitedOptionsOf(form).filter(
    (option) => Object.hasOwn(stored, option.key) && answerNames(stored[option.key], option.value)
  )

/** How many units of each limited option are taken, by option position in {@link limitedOptionsOf}. */
export type OptionUnitsTaken = readonly number[]

/** One limited option as the page draws it: how many units are left. */
export interface OptionStock {
  readonly name: string
  readonly value: string
  readonly remaining: number
  readonly showRemaining: boolean
}

/** Each limited option with what is left of it, never below zero. */
export const optionStockOf = (
  form: Readonly<LimitedFormShape>,
  taken: OptionUnitsTaken
): readonly OptionStock[] =>
  limitedOptionsOf(form).map((option, index) => ({
    name: option.name,
    value: option.value,
    remaining: Math.max(0, option.limit - (taken[index] ?? 0)),
    showRemaining: option.showRemaining,
  }))

/** The first chosen option none of whose units is left, if any. */
export const firstSoldOutChoice = (
  form: Readonly<LimitedFormShape>,
  stored: Readonly<Record<string, unknown>>,
  taken: OptionUnitsTaken
): LimitedOption | undefined => {
  const all = limitedOptionsOf(form)
  return chosenLimitedOptions(form, stored).find((option) => {
    const index = all.findIndex(
      (candidate) => candidate.key === option.key && candidate.value === option.value
    )
    return (taken[index] ?? 0) >= option.limit
  })
}

/** Where a served form carries the stock of its limited options, read once for its render. */
const OPTION_STOCK: unique symbol = Symbol.for('sovrium.form.optionStock')

/** The form with the stock of its limited options read for this render; the form itself with none. */
export const withOptionStock = <F extends object>(form: F, stock: readonly OptionStock[]): F =>
  stock.length === 0 ? form : { ...form, [OPTION_STOCK]: stock }

/** The stock a served form carries, read for its render; none when it limits no option. */
export const optionStockCarried = (form: object): readonly OptionStock[] =>
  (form as { readonly [OPTION_STOCK]?: readonly OptionStock[] })[OPTION_STOCK] ?? []
