/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a later import says of the records the app already had: how many of
 * each list are new or changed, the values the app keeps against the source's,
 * the records deleted on either side, and what was left out and why.
 */

import { listKeyOf } from './last-import-service'
import { writtenValues } from './match-compare-service'
import type { ImportReport } from './import-report'
import type { MatchLanding } from './match-landing-service'
import type { LeftReason } from './match-left-lists-service'
import type { TablePlace } from './match-tables-service'

type Section = NonNullable<ImportReport['match']>
type LaterSection = Pick<Section, 'keptChanges' | 'leftDeleted' | 'goneFromSource' | 'leftOut'>

/** The records of one list, by what this import does to them. */
export interface ListTally {
  readonly added: number
  readonly changed: number
  /** There, with nothing to change. */
  readonly same: number
  /** Deleted in the app, and not brought back. */
  readonly deleted: number
}

/** Count the records of one list. */
export const listTallyOf = ({ compared, draft }: MatchLanding, place: TablePlace): ListTally => {
  const list = listKeyOf(draft.input.from, place.source.sourceId)
  const mine = compared
    .filter((one) => one.table === place.name)
    .flatMap((one) => one.records.filter((record) => record.list === list))
  const held = mine.filter((record) => record.kind === 'held')
  const changed = held.filter((record) => Object.keys(writtenValues(record)).length > 0).length
  return {
    added: mine.filter((record) => record.kind === 'new').length,
    changed,
    same: held.length - changed,
    deleted: mine.filter((record) => record.kind === 'deleted').length,
  }
}

/** A field of the source left out because the person took it out of the app. */
export interface RemovedField {
  readonly table: string
  readonly source: string
  readonly label: string
}

/** The fields left out of the tables that receive records. */
export const removedFieldsOf = ({ draft }: MatchLanding): readonly RemovedField[] =>
  draft.placed.flatMap(({ place, fields }) =>
    fields.flatMap((one) =>
      one.kind === 'left' && one.removed !== undefined
        ? [{ table: place.name, source: place.source.name, label: one.source.name }]
        : []
    )
  )

/** Why a field is left out, as a sentence ends. */
export const FIELD_REMOVED = 'the field was taken out of the app'

/** Why a list is left out, as a sentence ends. */
export const LEFT_REASONS: Readonly<Record<LeftReason, string>> = {
  unidentified: 'nothing in it tells one row from another',
  'table-removed': 'its table was taken out of the app',
  'ids-removed': 'its table in the app no longer says which record is which',
}

const counted = (
  landing: MatchLanding,
  count: (table: MatchLanding['compared'][number]) => number
): readonly { readonly table: string; readonly records: number }[] =>
  landing.compared
    .map((one) => ({ table: one.table, records: count(one) }))
    .filter(({ records }) => records > 0)

const orNothing = <K extends keyof LaterSection>(
  key: K,
  entries: NonNullable<LaterSection[K]>
): Pick<LaterSection, K> | Readonly<Record<never, never>> =>
  entries.length === 0 ? {} : { [key]: entries }

/** The parts of the section a later import adds; none for a run that brings no record. */
export const laterSectionOf = (landing: MatchLanding, records: boolean): LaterSection => {
  const compared = records ? landing : { ...landing, compared: [] }
  return {
    ...orNothing(
      'keptChanges',
      compared.compared.flatMap((one) =>
        one.keptChanges.map(({ table, record, field, kept, source }) => ({
          ...{ table, record, field, kept, source },
        }))
      )
    ),
    ...orNothing(
      'leftDeleted',
      counted(compared, (one) => one.records.filter(({ kind }) => kind === 'deleted').length)
    ),
    ...orNothing(
      'goneFromSource',
      counted(compared, (one) => one.gone)
    ),
    ...orNothing('leftOut', [
      ...landing.left.map(({ place, reason }) => ({
        source: place.source.name,
        reason: LEFT_REASONS[reason],
      })),
      ...removedFieldsOf(landing).map(({ source, label }) => ({
        source: `${source}.${label}`,
        reason: FIELD_REMOVED,
      })),
    ]),
  }
}
