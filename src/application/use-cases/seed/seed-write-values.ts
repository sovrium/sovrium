/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A seeded row's values obey the rules every record write obeys.
 *
 * A seeded row becomes an ordinary record that filters, forms and readers
 * read, so its literal values are judged and cleaned the way the records API
 * judges and cleans them (`record-write-values-validation.ts`): a `date` is
 * stored as the day it names in the field's zone, else the instance zone, and
 * a value its column refuses (a date naming no day, an address that is none,
 * a fraction for a whole number) refuses the seed at planning, before a single
 * row is written, naming the field. Seeding still skips permissions and
 * automations: those belong to a person or an event, not to a value.
 *
 * Only literal values are judged: a reference, an asset or an account becomes
 * a value once the row it points at exists, and its column's own rule answers
 * then.
 */

import { checkRecordWriteValues } from '@/domain/models/app/tables/record-write-values-validation'
import type { SeedTableConfig } from './seed-config'
import type { SeedValue } from './seed-values'

/** A planned row's literal values cleaned, and a refusal line for each value its column refuses. */
export const checkSeedRowValues = (
  fields: Readonly<Record<string, SeedValue>>,
  table: SeedTableConfig | undefined,
  zone: string
): {
  readonly planned: Readonly<Record<string, SeedValue>>
  readonly errors: readonly string[]
} => {
  const literals = Object.fromEntries(
    Object.entries(fields).flatMap(([name, value]) =>
      value.kind === 'literal' ? [[name, value.value] as const] : []
    )
  )
  const checked = checkRecordWriteValues(table?.fields ?? [], literals, zone)
  const cleaned = Object.entries(checked.values).flatMap(([name, value]) =>
    value === literals[name] ? [] : [[name, { kind: 'literal', value } as const] as const]
  )
  return {
    planned: cleaned.length === 0 ? fields : { ...fields, ...Object.fromEntries(cleaned) },
    errors: checked.violations.map(
      (violation) => `field "${violation.field}": ${violation.message}`
    ),
  }
}
