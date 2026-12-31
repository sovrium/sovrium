/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  engineHoldingOf,
  type EngineHolding,
} from '@/domain/models/app/tables/engine-relation-names'

/** Where a refusal says the engine keeps the index. */
const HELD: Readonly<Record<EngineHolding, string>> = {
  sqlite: 'on SQLite',
  postgres: 'on PostgreSQL',
  'on-demand': 'once the app declares a webhook',
}

/** One named unique rule of a raw config: its table and its index name. */
interface NamedRule {
  readonly table: string
  readonly name: string
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const recordsOf = (list: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  Array.isArray(list) ? list.filter(isRecord) : []

/** Every unique rule of the raw config that carries a `name`, in declaration order. */
const namedRulesOf = (config: unknown): readonly NamedRule[] =>
  recordsOf(isRecord(config) ? config['tables'] : undefined).flatMap((table) => {
    const tableName = table['name']
    if (typeof tableName !== 'string') return []
    return recordsOf(table['unique']).flatMap((rule) => {
      const { name } = rule
      return typeof name === 'string' && name !== '' ? [{ table: tableName, name }] : []
    })
  })

const refusal = (rule: NamedRule, reason: string): string =>
  `Table '${rule.table}' unique rule "${rule.name}": ${reason}. Index names are shared by ` +
  `the whole database, not kept per table. Give the rule a name of its own.`

/**
 * One refusal per unique rule whose index `name` is already taken: by an
 * earlier rule, in any table, or by one of the engine's own indexes. Compared
 * with letter case ignored, as SQLite compares index names. Read on the config
 * as written, by the decode's cross-field checks, so `sovrium validate`, a
 * start and a build refuse it alike, on every engine.
 */
export const collectUniqueIndexNameRefusals = (config: unknown): readonly string[] => {
  const rules = namedRulesOf(config)
  return rules.flatMap((rule, position) => {
    const holding = engineHoldingOf(rule.name)
    if (holding !== undefined) {
      return [refusal(rule, `the engine already keeps an index under that name ${HELD[holding]}`)]
    }
    const earlier = rules
      .slice(0, position)
      .find((other) => other.name.toLowerCase() === rule.name.toLowerCase())
    if (earlier === undefined) return []
    const owner =
      earlier.table === rule.table ? 'another rule of this table' : `table '${earlier.table}'`
    return [refusal(rule, `${owner} already gives its unique rule that index name`)]
  })
}
