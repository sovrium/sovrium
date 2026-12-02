/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a live share grants its recipient on one record, as pure functions.
 *
 * The request keeps the recipient's own identity: she reads the record under
 * her own role, groups, field rules and masks. A share adds ONE narrow grant,
 * and its answer is cut down to what every person the access passes through
 * may read: her, her sharer, and each sharer up the chain. The answer is built
 * from an allow-list of kept field names, so a key nobody named is dropped,
 * never passed through.
 */

import {
  maskedFieldNamesFor,
  maskedForCallers,
  isFieldReadableByCaller,
  writeOnlyPresence,
} from './field-read-filter-service'
import { formulaInputsOf } from './formula-read-set-service'
import type { ShareFieldReader } from './record-share-service'
import type { App, Table } from '@/domain/models/app'

/** The record keys that carry no field value of their own. */
const RECORD_META_KEYS: ReadonlySet<string> = new Set([
  'id',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  'deletedBy',
  'deletedAt',
])

/** The keys of a record answer that map field names to something about that field. */
const PER_FIELD_KEYS: ReadonlySet<string> = new Set([
  'fields',
  '_display',
  '_disabled',
  '_colors',
  '_aiCompute',
  '_locks',
  '_writeOnly',
])

type Field = NonNullable<Table['fields']>[number]

/** The relationship field a lookup, rollup or count draws through, or `undefined`. */
const throughFieldOf = (field: Field): string | undefined => {
  const through = (field as { readonly relationshipField?: unknown }).relationshipField
  return typeof through === 'string' ? through : undefined
}

/** The table a field's value comes from when it is not this record's own, else `undefined`. */
export const sourceTableOf = (table: Table, field: Field): string | undefined => {
  if (field.type === 'relationship') {
    const related = (field as { readonly relatedTable?: unknown }).relatedTable
    return typeof related === 'string' ? related : undefined
  }
  const through = throughFieldOf(field)
  if (through === undefined) return undefined
  const link = table.fields.find((candidate) => candidate.name === through)
  return link === undefined ? undefined : sourceTableOf(table, link)
}

/**
 * The fields a share shows its recipient: every field that each person along
 * the chain may read, less any value drawn from a table the recipient may not
 * read on her own (`readsTable`), so a link, its lookups, rollups and counts
 * stay out with the table they come from, and less any file field whose
 * bucket she may not read on her own (`readsFiles`): a share serves no file.
 * A formula is kept only when every field it reads, transitively (through
 * other formulas, lookups and rollups), is kept: its value says nothing of a
 * field the share leaves out.
 */
export const sharedFieldNames = (input: {
  readonly app: App
  readonly table: Table
  readonly people: readonly ShareFieldReader[]
  readonly readsTable: (tableName: string) => boolean
  readonly readsFiles: (fieldName: string) => boolean
}): ReadonlySet<string> => {
  const { app, table, people, readsTable, readsFiles } = input
  const kept = new Set(
    table.fields
      .filter((field) =>
        people.every((person) => isFieldReadableByCaller(app, table.name, person, field.name))
      )
      .filter((field) => {
        const source = sourceTableOf(table, field)
        return source === undefined || readsTable(source)
      })
      .filter((field) => readsFiles(field.name))
      .map((field) => field.name)
  )
  // `formulaInputsOf` already follows a formula through the formulas it reads.
  return new Set(
    [...kept].filter((name) => [...formulaInputsOf(table, name)].every((read) => kept.has(read)))
  )
}

/**
 * The write-only fields whose presence flag (`_writeOnly`: set or not set,
 * never the value) a share shows: those every person along the chain could
 * read under the ordinary field rules, as a person whose own role reads just
 * the kept fields is shown them.
 */
export const sharedPresenceNames = (
  app: App,
  table: Table,
  people: readonly ShareFieldReader[]
): ReadonlySet<string> => {
  const flagged = people.map(
    (person) =>
      new Set(
        Object.keys(
          writeOnlyPresence({ app, tableName: table.name, caller: person, record: {} }) ?? {}
        )
      )
  )
  const [first, ...rest] = flagged
  return new Set([...(first ?? [])].filter((name) => rest.every((names) => names.has(name))))
}

/**
 * A record's field values as the strictest person along the chain reads them:
 * a value any of them reads masked is masked.
 */
export const strictestMasking = (
  app: App,
  tableName: string,
  people: readonly ShareFieldReader[],
  fields: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  people.reduce<Readonly<Record<string, unknown>>>(
    (masked, person) => maskedForCallers(app, tableName, [person], masked),
    fields
  )

/**
 * The kept fields a search may match a shared record on: those no person
 * along the chain reads masked, so the record's presence in a result never
 * tells her a value she is shown masked.
 */
export const sharedSearchableNames = (
  app: App,
  tableName: string,
  people: readonly ShareFieldReader[],
  kept: ReadonlySet<string>
): ReadonlySet<string> => {
  const masked = new Set(
    people.flatMap((person) => [...maskedFieldNamesFor(app, tableName, [person])])
  )
  return new Set([...kept].filter((name) => !masked.has(name)))
}

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const keptEntries = (
  value: Readonly<Record<string, unknown>>,
  kept: ReadonlySet<string>
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(value).filter(([field]) => kept.has(field)))

/** One top-level entry of a record answer, kept, narrowed or dropped. */
const narrowedEntry = (
  [key, value]: readonly [string, unknown],
  grant: SharedAnswerGrant,
  fields: Readonly<Record<string, unknown>> | undefined
): readonly [string, unknown] | undefined => {
  if (RECORD_META_KEYS.has(key)) return [key, value]
  if (key === 'record' && isPlainObject(value)) return [key, narrowSharedAnswer(value, grant)]
  if (PER_FIELD_KEYS.has(key)) return perFieldEntry([key, value], grant, fields)
  if (!grant.kept.has(key)) return undefined
  // A flat copy of a field reads exactly as the field does under `fields`.
  return [key, fields?.[key] ?? grant.mask({ [key]: value })[key]]
}

/** A per-field map, narrowed to the kept fields; `fields` itself as already masked. */
const perFieldEntry = (
  [key, value]: readonly [string, unknown],
  grant: SharedAnswerGrant,
  fields: Readonly<Record<string, unknown>> | undefined
): readonly [string, unknown] | undefined => {
  if (!isPlainObject(value)) return undefined
  if (key === '_writeOnly') {
    const flags = keptEntries(value, grant.presence ?? new Set())
    return Object.keys(flags).length === 0 ? undefined : [key, flags]
  }
  return [key, key === 'fields' && fields !== undefined ? fields : keptEntries(value, grant.kept)]
}

/** What a share's answer is cut to: the kept fields, and the masking they are read under. */
export interface SharedAnswerGrant {
  readonly kept: ReadonlySet<string>
  /** The write-only fields whose presence flag is shown ({@link sharedPresenceNames}). */
  readonly presence?: ReadonlySet<string>
  readonly mask: (fields: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>
}

/**
 * A record answer as a share shows it: the record's own keys, the kept fields
 * under `fields` and as flat copies, every per-field helper key narrowed to the
 * kept fields, and a nested `record` the same way. Every other key is dropped:
 * a key this list does not know never reaches the recipient.
 */
export const narrowSharedAnswer = (
  answer: Readonly<Record<string, unknown>>,
  grant: SharedAnswerGrant
): Readonly<Record<string, unknown>> => {
  const rawFields = answer['fields']
  const fields = isPlainObject(rawFields)
    ? grant.mask(keptEntries(rawFields, grant.kept))
    : undefined
  return Object.fromEntries(
    Object.entries(answer)
      .map((entry) => narrowedEntry(entry, grant, fields))
      .filter((entry): entry is readonly [string, unknown] => entry !== undefined)
  )
}
