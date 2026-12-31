/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The warning, when the config is read, about a value that starts like a
 * relative date and is not one (`$today+1m`, `$startOfYear`) in the `condition`
 * of a record trigger or the `filter` of a record step. An automation compared
 * such a value as text before it read relative dates, and still does: the app
 * starts, and the person is told what to write instead.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  claimsRelativeDate,
  RELATIVE_DATE_GRAMMAR,
  unknownRelativeDateTokens,
} from '@/domain/models/app/pages/components/relative-date-filter'
import { nestedLists } from './reserved-step-name-validation'

type Raw = Readonly<Record<string, unknown>>

/** One value compared as text, under the field it is compared with. */
interface TextComparison {
  readonly field: string
  readonly value: string
}

const recordsIn = (value: unknown): readonly Raw[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

/** Every such value under `node`, by the field its condition names, else by the key holding it. */
const textComparisons = (node: unknown, key: string): readonly TextComparison[] => {
  if (Array.isArray(node)) return node.flatMap((entry) => textComparisons(entry, key))
  if (isRecord(node)) {
    const { field } = node
    return Object.entries(node).flatMap(([name, entry]) =>
      textComparisons(entry, name === 'value' && typeof field === 'string' ? field : name)
    )
  }
  return claimsRelativeDate(node) && unknownRelativeDateTokens(node).length > 0
    ? [{ field: key, value: node }]
    : []
}

const warnings = (where: string, conditions: unknown): readonly string[] => [
  ...new Set(
    textComparisons(conditions, '').map(
      ({ field, value }) =>
        `${where}: '${field}' is compared with '${value}', which is not a relative date, so it is compared as plain text. Write one of ${RELATIVE_DATE_GRAMMAR}. For months, use $startOfMonth, $startOfNextMonth or a number of days, such as $today+30d.`
    )
  ),
]

/** The warnings of a step list named after `owner`, at any depth. */
const stepWarnings = (owner: string, steps: unknown): readonly string[] =>
  recordsIn(steps).flatMap((step) => {
    const props = isRecord(step['props']) ? step['props'] : {}
    const filters =
      step['type'] === 'record'
        ? [props['filter'], ...recordsIn(props['items']).map((item) => item['filter'])]
        : []
    return [
      ...warnings(`${owner}, step '${String(step['name'] ?? '')}'`, filters),
      ...nestedLists(step).flatMap(([list]) => stepWarnings(owner, list)),
    ]
  })

/** The warnings of one automation: its record triggers, then its steps. */
const automationWarnings = (automation: Raw): readonly string[] => {
  const owner = `Automation '${String(automation['name'] ?? '')}'`
  const conditions = [automation['trigger'], ...recordsIn(automation['triggers'])].flatMap(
    (trigger) => (isRecord(trigger) && trigger['type'] === 'record' ? [trigger['condition']] : [])
  )
  return [
    ...warnings(`${owner}, record trigger`, conditions),
    ...stepWarnings(owner, automation['actions']),
  ]
}

/** Every value of an automation, or of an action template, that looks like a relative date and is not one. */
export const collectConditionRelativeDateWarnings = (
  config: unknown
): readonly { readonly message: string }[] =>
  isRecord(config)
    ? [
        ...recordsIn(config['automations']).flatMap(automationWarnings),
        ...recordsIn(config['actions']).flatMap(({ name, action }) =>
          stepWarnings(`Action template '${String(name ?? '')}'`, [action])
        ),
      ].map((message) => ({ message }))
    : []
