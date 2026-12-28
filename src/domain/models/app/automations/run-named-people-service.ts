/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a run names: the entries a run writes in its index beside the records it
 * read (`run-record-refs-service.ts`), under names no table can take.
 *
 * - {@link ACCOUNT_REF}: an account the run's trigger names by its id. Erasing
 *   that account empties the run.
 * - {@link SIGNER_REF}: the signer whose signature or refusal started the run,
 *   by request and place in the flow. Erasing that signer empties the run.
 * - {@link PARTICIPANT_REF}: a person the run only lists among a comment
 *   thread's participants, by a digest of her address: the index holds no
 *   address. Erasing her takes the address out and leaves the rest.
 * - {@link ORGANIZATION_REF}: a customer organisation a run belonging to none of
 *   them read, by its id. Erasing that organisation empties the run. A run that
 *   read them all, or cannot say which ones, holds {@link everyOrganizationSince}
 *   instead: erasing any of them empties it.
 * - {@link INDEXED_REF}: the run's own mark that all of the above was written.
 *   It says nothing of what the run read, so it is never handed to another run.
 * - {@link HELD_ROW_REF}: the run's own mark that it keeps a row only because its
 *   agent holds a call for approval (`automation-run-held-calls.ts`).
 * - {@link INDEXED_UP_TO_REF}: a mark of the history, on the run up to which
 *   every run needs no more indexing (`automation-run-index-place.ts`).
 *
 * A captured record names the people its OWN table's person fields and stamps
 * hold: another table may give the same name to a field holding a text. A run
 * whose table cannot be told (its automation or its trigger entry is no longer
 * declared) is read for the stamps of its record, which mean one thing in every
 * table, and not for its person fields.
 *
 * A table name starts with a letter, so none of these can name one.
 */

import { createHash } from 'node:crypto'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { SYSTEM_USER_ID } from '@/domain/models/app/auth/guest-session'
import { recordedTrigger } from './trigger-entries-service'
import type { RecordRef } from './run-record-refs-service'
import type { Trigger } from './trigger'
import type { App } from '@/domain/models/app'

export const ACCOUNT_REF = '@account'
export const SIGNER_REF = '@signer'
export const PARTICIPANT_REF = '@participant'
export const ORGANIZATION_REF = '@organization'
/** What starts an entry standing for every organisation: no id starts so. */
export const EVERY_ORGANIZATION = '*'
/**
 * The entry of a run that read every organisation, or cannot say which ones,
 * from the instant `since` on. Only an erasure still under way, or one that
 * ended after it, took something the run may hold. A run handed such values by
 * another holds the other's entry. {@link SINCE_UNKNOWN} when nobody can say.
 */
export const everyOrganizationSince = (since: number): string =>
  `${EVERY_ORGANIZATION}${String(Math.max(0, Math.trunc(since)))}`
/** Before every erasure: any of them may have taken something of it. */
export const SINCE_UNKNOWN = 0
export const INDEXED_REF = '@indexed'
export const HELD_ROW_REF = '@held'
export const INDEXED_UP_TO_REF = '@upto'

/** Whether a run index entry names a person or marks the run, rather than a table. */
export const isNamingRef = (table: string): boolean => table.startsWith('@')

/** The digest a thread participant's address is indexed by: the case it was typed in is no matter. */
export const participantKey = (address: string): string =>
  createHash('sha256').update(address.trim().toLowerCase()).digest('hex')

/** A signer as the index names her: her request, then her place in its flow. */
export const signerKey = (requestId: string, signer: string): string => `${requestId}/${signer}`

type Bag = Readonly<Record<string, unknown>>

const bagOf = (value: unknown): Bag =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Bag) : {}

const textOf = (value: unknown): readonly string[] =>
  typeof value === 'string' && value !== '' ? [value] : []

/**
 * The most people of one kind a run keeps in its index, the first its trigger
 * names. A run naming more is not found by the ones past it.
 */
export const MAX_PEOPLE_NAMED = 1000

/**
 * A text short enough, and of one word without a control character, to be an
 * id. The index takes nothing else: a sentence or an address is a value of the
 * run and not a name it goes by.
 */
const idTextOf = (value: unknown): readonly string[] =>
  textOf(value).filter((text) => /^[^\s@\p{C}]{1,255}$/u.test(text))

/** The account id one entry holds: a bare id (a stamp), or a person with her id. */
const accountIdOf = (value: unknown): readonly string[] =>
  typeof value === 'string' ? idTextOf(value) : idTextOf(bagOf(value)['id'])

/**
 * The account ids a value holds, however the trigger wrote it: one person, or a
 * list of them (as JSON text on SQLite). A list within the list is no person.
 */
const accountIdsIn = (value: unknown): readonly string[] => {
  const list =
    typeof value === 'string' && value.startsWith('[') ? (parseJsonText(value) ?? value) : value
  return Array.isArray(list) ? list.flatMap(accountIdOf) : accountIdOf(list)
}

/** The field types that hold people: a person field, and the three stamps. */
const PERSON_FIELD_TYPES: ReadonlySet<string> = new Set([
  'user',
  'created-by',
  'updated-by',
  'deleted-by',
])

/** The stamps a table carries without declaring them. */
const STAMP_COLUMNS = ['created_by', 'updated_by', 'deleted_by'] as const

/** The trigger types that hand their runs a record of a table. */
const RECORD_TRIGGERS: ReadonlySet<Trigger['type']> = new Set(['record', 'comment', 'signature'])

/** The app as the index reads it: its tables, what says which one a run's record is from, and whom it serves. */
export type RunPeopleApp = Pick<App, 'tables' | 'automations' | 'signatures' | 'auth'>

/** A run as its history records it: its automation, and the trigger entry that started it. */
export interface RecordedStart {
  readonly automationName: string | undefined
  readonly triggerName?: string | null | undefined
}

/**
 * The stamps to read in the record of a run whose table cannot be told: all but
 * one whose name a table declared today gives to a field holding no person.
 */
const stampsOfAnyTable = (app: RunPeopleApp): ReadonlySet<string> => {
  const otherwise = new Set<string>(
    (app.tables ?? [])
      .flatMap((table) => table.fields)
      .filter((field) => !PERSON_FIELD_TYPES.has(field.type))
      .map((field) => field.name)
  )
  return new Set(STAMP_COLUMNS.filter((stamp) => !otherwise.has(stamp)))
}

/** The table whose record `trigger` hands its runs, or none. */
const tableOfTrigger = (app: RunPeopleApp, trigger: Trigger | undefined): string | undefined => {
  if (trigger?.type === 'record' || trigger?.type === 'comment') return trigger.table
  if (trigger?.type !== 'signature') return undefined
  return app.signatures?.find((flow) => flow.name === trigger.flow)?.table
}

/**
 * The names of the fields holding people in the record a run captured: those of
 * the table its trigger entry reads, and the stamps that table keeps without
 * declaring them. When that table cannot be told, the stamps alone
 * ({@link stampsOfAnyTable}); none when the recorded entry reads no record.
 */
export const personFieldsOfRun = (app: RunPeopleApp, run: RecordedStart): ReadonlySet<string> => {
  const automation = app.automations?.find((candidate) => candidate.name === run.automationName)
  const trigger = automation && recordedTrigger(automation, run.triggerName)
  const name = tableOfTrigger(app, trigger)
  const fields = app.tables?.find((table) => table.name === name)?.fields
  if (fields === undefined) {
    // A run that recorded no entry is placed by the only one there is, which may be another by now.
    const isTold = trigger !== undefined && typeof run.triggerName === 'string'
    return isTold && !RECORD_TRIGGERS.has(trigger.type) ? new Set() : stampsOfAnyTable(app)
  }
  const declared = new Set<string>(fields.map((field) => field.name))
  return new Set([
    ...STAMP_COLUMNS.filter((stamp) => !declared.has(stamp)),
    ...fields.filter((field) => PERSON_FIELD_TYPES.has(field.type)).map((field) => field.name),
  ])
}

/** The account ids the person fields and the stamps of a captured record hold. */
const accountsOfRecord = (value: unknown, personFields: ReadonlySet<string>): readonly string[] => {
  const record = bagOf(value)
  return [record, bagOf(record['fields'])].flatMap((fields) =>
    Object.entries(fields)
      .filter(([name]) => personFields.has(name))
      .flatMap(([, held]) => accountIdsIn(held))
  )
}

/** The account ids a trigger's data names, wherever it puts a person. */
const accountsNamed = (data: Bag, personFields: ReadonlySet<string>): readonly string[] =>
  [
    ...accountIdsIn(data['requester']),
    ...accountIdsIn(bagOf(data['comment'])['author']),
    ...accountIdsIn(data['mentions']),
    ...accountIdsIn(data['user']),
    ...accountIdsIn(data['invitedBy']),
    ...accountIdsIn(bagOf(data['meta'])['submitterUserId']),
    ...accountsOfRecord(data['record'], personFields),
    ...accountsOfRecord(data['previousRecord'], personFields),
  ].filter((id) => id !== SYSTEM_USER_ID)

/** The events of a signing request that are one signer's own act. */
const SIGNER_ACTS: ReadonlySet<unknown> = new Set(['signed', 'declined'])

/** The signer whose act started a signature run, or none: a request's own events belong to nobody. */
const signersNamed = (data: Bag): readonly string[] => {
  const { requestId, event, signer } = bagOf(data['signature'])
  if (!SIGNER_ACTS.has(event)) return []
  return idTextOf(requestId).flatMap((request) =>
    textOf(signer)
      .filter((name) => /^\P{C}{1,255}$/u.test(name))
      .map((name) => signerKey(request, name))
  )
}

const participantsNamed = (data: Bag): readonly string[] => {
  const listed = data['threadParticipants']
  return Array.isArray(listed) ? listed.flatMap((item) => textOf(item)).map(participantKey) : []
}

/**
 * The index entries for everyone a run's trigger names, each once and at most
 * {@link MAX_PEOPLE_NAMED} of a kind. `personFields` are the fields its record
 * is read by ({@link personFieldsOfRun}). Any value answers: an odd one names
 * nobody.
 */
export const namingRefsOf = (
  triggerData: unknown,
  personFields: ReadonlySet<string>
): readonly RecordRef[] => {
  const data = bagOf(triggerData)
  const entries = (table: string, keys: readonly string[]): readonly RecordRef[] =>
    [...new Set(keys)].slice(0, MAX_PEOPLE_NAMED).map((record) => ({ table, record }))
  return [
    ...entries(ACCOUNT_REF, accountsNamed(data, personFields)),
    ...entries(SIGNER_REF, signersNamed(data)),
    ...entries(PARTICIPANT_REF, participantsNamed(data)),
  ]
}
