/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * A slider given a pair `[low, high]` as its `defaultValue` picks a range. Two
 * things the schema cannot say about it are checked here, at the shared decode
 * boundary: the pair runs from low to high, and its `publishes` is the range
 * form (`{ bindTo, field }` or `{ bindTo, params }`), since a one-value
 * publisher would drop an end. Pure: no I/O.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The slider's pair, when its `defaultValue` is one. */
const pairOf = (node: RawRecord): readonly [number, number] | undefined => {
  const value = node['defaultValue']
  if (!Array.isArray(value) || value.length !== 2) return undefined
  const [low, high] = value as readonly unknown[]
  return typeof low === 'number' && typeof high === 'number' ? [low, high] : undefined
}

/** What a range slider's `publishes` may not carry, and the fix. */
const ONE_VALUE_KEYS: readonly (readonly [string, string])[] = [
  [
    'operator',
    'drop `operator`: `{ bindTo, field }` keeps the records from the low end to the high end',
  ],
  ['param', 'write `params: { from, to }` to send both ends'],
]

/** Whether `publishes` is the range form: two conditions on a field, or two params. */
const isRangePublisher = (publishes: RawRecord | undefined): boolean =>
  publishes !== undefined &&
  ((publishes['field'] !== undefined && publishes['operator'] === undefined) ||
    publishes['params'] !== undefined)

/** A one-thumb slider publishing the range form, which has one value to send. */
const oneThumbRange = (node: RawRecord, name: string): readonly string[] =>
  isRangePublisher(isRecord(node['publishes']) ? node['publishes'] : undefined)
    ? [
        `${name}: a one-thumb slider has one value, which \`publishes\` in the range form cannot send; give \`defaultValue\` a pair [low, high], or add \`operator\`.`,
      ]
    : []

const label = (node: RawRecord, index: number): string => {
  const props = isRecord(node['props']) ? node['props'] : {}
  const name = props['label'] ?? props['name'] ?? props['id']
  return typeof name === 'string' ? `slider "${name}"` : `slider #${String(index + 1)}`
}

/**
 * Every range slider written backwards or given a one-value publisher, and
 * every one-thumb slider given the range publisher.
 *
 * @returns one message per refusal
 */
export function validateRangeSliders(config: unknown): readonly string[] {
  const pages = isRecord(config) ? config['pages'] : undefined
  return objectNodes(pages)
    .filter((node) => node['type'] === 'slider')
    .flatMap((node, index) => {
      const pair = pairOf(node)
      if (pair === undefined) return oneThumbRange(node, label(node, index))
      const [low, high] = pair
      const backwards =
        low > high
          ? [
              `${label(node, index)}: \`defaultValue\` [${String(low)}, ${String(high)}] runs from high to low. Write the low end first: [${String(high)}, ${String(low)}].`,
            ]
          : []
      const publishes = isRecord(node['publishes']) ? node['publishes'] : undefined
      const oneValue = ONE_VALUE_KEYS.filter(([key]) => publishes?.[key] !== undefined).map(
        ([key, fix]) =>
          `${label(node, index)}: a pair \`defaultValue\` picks a range, which \`publishes\` with \`${key}\` would cut to one end; ${fix}.`
      )
      return [...backwards, ...oneValue]
    })
}
