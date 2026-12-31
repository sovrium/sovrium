/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two value counts an aggregate read computes: how many different values a
 * field holds (`countDistinct`) and how many records leave it empty
 * (`countEmpty`).
 *
 * Both are about the WHOLE population a read matches, which is why only the
 * aggregate read answers them: a table footer reduces the rows on screen, and
 * the number of different values on one page is wrong as soon as a second
 * page exists. Both take a field, and both are whole numbers — 0 over no
 * records, never `null`.
 */

/** The value counts, in the order a refusal lists them. */
export const AGGREGATE_VALUE_COUNTS = ['countDistinct', 'countEmpty'] as const

/** One of the two value counts. */
export type AggregateValueCount = (typeof AGGREGATE_VALUE_COUNTS)[number]

/** The fields each requested value count is computed over, keyed like `sum`. */
export type ValueCountFields = { readonly [K in AggregateValueCount]?: readonly string[] }

/** One answered value count per field. */
export type ValueCountFigures = {
  readonly [K in AggregateValueCount]?: Readonly<Record<string, number>>
}

/** A value count as the read answers it: flat for one field, per field for several. */
export type ValueCountOutput = {
  readonly [K in AggregateValueCount]?: number | Readonly<Record<string, number>>
}

/** True for one of the two value count names. */
export const isAggregateValueCount = (value: string): value is AggregateValueCount =>
  (AGGREGATE_VALUE_COUNTS as readonly string[]).includes(value)

/** Every field any value count of `spec` is computed over, once each, in request order. */
export const valueCountFieldsOf = (spec: ValueCountFields): readonly string[] => [
  ...new Set(AGGREGATE_VALUE_COUNTS.flatMap((name) => spec[name] ?? [])),
]

/** The refusal of a value count asked without a field. */
export const describeValueCountWithoutField = (name: AggregateValueCount): string =>
  `\`${name}\` counts the values of a field; name one, as in \`customer:${name}\``

/**
 * The value counts of `figures` as the read answers them: a count asked over
 * ONE field is that field's number, a count asked over several stays keyed by
 * field. Each function is judged on its own, so `customer:countDistinct,
 * coupon:countEmpty` answers two flat numbers.
 */
export const flattenValueCounts = (
  figures: ValueCountFigures,
  spec: ValueCountFields
): ValueCountOutput =>
  Object.fromEntries(
    AGGREGATE_VALUE_COUNTS.flatMap((name) => {
      const answered = figures[name]
      if (answered === undefined) return []
      const fields = spec[name] ?? []
      const only = fields.length === 1 ? fields[0] : undefined
      return [[name, only === undefined ? answered : (answered[only] ?? 0)] as const]
    })
  )

/** Every value count of `spec` over no record: 0 for each field it names. */
export const zeroValueCounts = (spec: ValueCountFields): ValueCountFigures =>
  Object.fromEntries(
    AGGREGATE_VALUE_COUNTS.flatMap((name) => {
      const fields = spec[name]
      return fields === undefined
        ? []
        : [[name, Object.fromEntries(fields.map((field) => [field, 0] as const))] as const]
    })
  )
