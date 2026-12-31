/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { InMemoryActionBaseFields } from '../base'

/**
 * Data Merge Action (type: data, operator: merge)
 *
 * Combine two arrays. Without `joinKey` or `by`, the result is the
 * concatenation of both arrays. With `joinKey`, records from the right array
 * are matched to records in the left array on that field (`rightKey` when the
 * right list names it differently) and merged into enriched records; `keep`
 * chooses which records stay and `multiple` what several matches make. With
 * `by: position`, the item at each position of one list is merged with the
 * item at the same position of the other.
 */

/** Which records a join or a pairing keeps. */
const MERGE_KEEP = ['left', 'matches', 'all'] as const

/**
 * Why a merge's props do not go together, or `true`: `by: position` pairs by
 * place and takes no key; `keep` and the key options need something to join
 * on; `multiple` and `rightKey` belong to a join on a key.
 */
type MergePairing = {
  readonly joinKey?: string | undefined
  readonly rightKey?: string | undefined
  readonly by?: 'key' | 'position' | undefined
  readonly keep?: (typeof MERGE_KEEP)[number] | undefined
  readonly multiple?: 'first' | 'all' | undefined
}

/** Why the pairing chosen does not go together, or `undefined`. */
const pairingProblem = (props: MergePairing): string | undefined => {
  if (props.by === 'position' && props.joinKey !== undefined)
    return '"joinKey" pairs records by a field; "by: position" pairs them by place: use one'
  if (props.by === 'key' && props.joinKey === undefined) return '"by: key" needs "joinKey"'
  return undefined
}

/** Why an option needing something to join on has nothing, or `undefined`. */
const keylessOptionProblem = (props: MergePairing): string | undefined => {
  if (props.keep !== undefined && props.joinKey === undefined && props.by !== 'position')
    return '"keep" needs "joinKey" or "by: position"; without them the lists are concatenated'
  if (props.joinKey !== undefined) return undefined
  if (props.rightKey !== undefined) return '"rightKey" needs "joinKey"'
  if (props.multiple !== undefined) return '"multiple" needs "joinKey"'
  return undefined
}

const mergePropsProblem = (props: MergePairing): string | true =>
  pairingProblem(props) ?? keylessOptionProblem(props) ?? true
export const DataMergeActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('data').pipe(
    Schema.annotate({
      description: "Constant value 'data' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('merge').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'data' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    /** Template reference to the first (left) array */
    left: TemplateStringSchema.pipe(
      Schema.annotate({ description: 'Template reference to the first (left) array' })
    ),

    /** Template reference to the second (right) array */
    right: TemplateStringSchema.pipe(
      Schema.annotate({ description: 'Template reference to the second (right) array' })
    ),

    /** Shared field to join on — when omitted, the arrays are concatenated */
    joinKey: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description:
            'Field of each left record to join on. When omitted (and `by` is not `position`), the arrays are concatenated. A record lacking the field, or holding null or empty text there, matches nothing.',
        })
      )
    ),

    /** The right list's own name for the joined field */
    rightKey: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          defaultNote: 'joinKey',
          description:
            "Field of each right record compared with the left record's `joinKey`, when the two lists name it differently (`id` on customers, `customerId` on orders).",
        })
      )
    ),

    /** How records are paired */
    by: Schema.optional(
      Schema.Literals(['key', 'position']).pipe(
        Schema.annotate({
          defaultNote: 'key, when joinKey is set',
          description:
            '`key` pairs records whose join fields are equal; `position` pairs the first record of each list, then the second, and so on, and takes no `joinKey`.',
        })
      )
    ),

    /** Which records stay */
    keep: Schema.optional(
      Schema.Literals(MERGE_KEEP).pipe(
        Schema.annotate({
          defaultNote: 'left',
          description:
            '`left` keeps every left record, enriched when it has a match; `matches` keeps only the pairs; `all` also keeps, after them, the right records nothing paired with. By position, `left` is as long as the left list, `matches` as the shorter and `all` as the longer.',
        })
      )
    ),

    /** What several matches make */
    multiple: Schema.optional(
      Schema.Literals(['first', 'all']).pipe(
        Schema.annotate({
          defaultNote: 'first',
          description:
            '`first` merges a left record with the first right record that matches it; `all` makes one record per matching pair, in the order of the right list.',
        })
      )
    ),
  })
    .annotate({
      description:
        'The two lists to combine, and whether they are concatenated, joined on a key or paired by position.',
    })
    .pipe(Schema.check(Schema.makeFilter(mergePropsProblem))),
}).pipe(
  Schema.annotate({
    identifier: 'DataMergeAction',
    title: 'Data Merge Action',
    description:
      'Concatenate two arrays, join them on a key (keeping the left records, the pairs or everything), or pair them by position',
  })
)

/** @public */
export type DataMergeAction = Schema.Schema.Type<typeof DataMergeActionSchema>
