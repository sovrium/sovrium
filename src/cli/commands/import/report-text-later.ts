/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import` into the app's own tables, again — what the report's first
 * part adds when the app already had some of the records: how many are new or
 * changed, the values it kept against the source's, what is deleted on either
 * side, and what was left out and how to have it back.
 */

import { basename } from 'node:path'
import {
  FIELD_REMOVED,
  LEFT_REASONS,
  listTallyOf,
  removedFieldsOf,
} from '@/domain/models/import/match-later-section-service'
import { toolDisplayName } from '@/domain/models/import/source-display-name-service'
import { being, records, tellingColumnAdvice, type Telling } from './report-telling'
import type { ImportSourceTool } from '@/domain/models/import/import-source'
import type { MatchLanding } from '@/domain/models/import/match-landing-service'
import type { TablePlace } from '@/domain/models/import/match-tables-service'

/** The values told one by one; `--json` has them all. */
const TOLD_VALUES = 20

/** The kinds of file a person knows by its own name, and not by the tool that wrote it. */
const FILES: ReadonlySet<ImportSourceTool> = new Set([
  'csv',
  'xlsx',
  'xls',
  'ods',
  'xml',
  'document',
])

/** What a sentence calls the source: `Airtable`, or `people.csv`. */
const sourceNameOf = ({ draft }: MatchLanding): string => {
  const { tool, from } = draft.input
  return FILES.has(tool) ? basename(from) : toolDisplayName(tool)
}

/** `: 1 is new, and 1 changed`, for a list the app had records of; nothing the first time. */
export const newsOf = (telling: Telling, place: TablePlace): string => {
  const { added, changed, same, deleted } = listTallyOf(telling.landing, place)
  if (changed + same + deleted === 0) return ''
  const news = [
    ...(added === 0 ? [] : [`${String(added)} ${being(telling, added)} new`]),
    ...(changed === 0 ? [] : [`${String(changed)} ${telling.done ? 'changed' : 'will change'}`]),
  ]
  if (news.length === 0) return `: ${telling.done ? 'nothing changed' : 'nothing will change'}`
  return `: ${news.join(', and ')}`
}

const keptChangeLines = ({ landing, labels }: Telling): readonly string[] => {
  const name = sourceNameOf(landing)
  const changes = landing.compared.flatMap((one) => one.keptChanges)
  const more = changes.length - TOLD_VALUES
  return [
    ...changes.slice(0, TOLD_VALUES).map(({ table, record, field, kept, source, both }) => {
      const what = `${labels.field(table, field)} of ${record} in ${labels.table(table)}`
      const why = both ? `was changed here and in ${name}` : `is not the same here and in ${name}`
      return `${what} ${why}. It stays ${kept === '' ? 'empty' : kept}; ${name} has ${source === '' ? 'none' : source}.`
    }),
    ...(more > 0
      ? [
          `${String(more)} more value${more === 1 ? '' : 's'} stay${more === 1 ? 's' : ''} as the app has ${more === 1 ? 'it' : 'them'}. The report with --json lists them all.`,
        ]
      : []),
  ]
}

const deletedLines = ({ match, landing, labels, done }: Telling): readonly string[] => [
  ...(match.leftDeleted ?? []).map(({ table, records: count }) => {
    const brought = done
      ? `${count === 1 ? 'was' : 'were'} not brought back`
      : 'will not be brought back'
    return `${records(count)} deleted from ${labels.table(table)} ${brought}.`
  }),
  ...(match.goneFromSource ?? []).map(
    ({ table, records: count }) =>
      `${records(count)} in ${labels.table(table)} ${count === 1 ? 'is' : 'are'} no longer in ${sourceNameOf(landing)}. ${count === 1 ? 'It stays' : 'They stay'} here.`
  ),
]

/** What is left out, and how to have it back. */
export const leftOutLines = ({ landing, labels, done }: Telling): readonly string[] => {
  const was = done ? 'was' : 'is'
  return [
    ...removedFieldsOf(landing).map(
      ({ table, label }) =>
        `${label} ${was} left out of ${labels.table(table)}: ${FIELD_REMOVED}. To have it back, take its line out of import.yaml and import again.`
    ),
    ...landing.left.map(({ place, reason }) => {
      const { name } = place.source
      const settle = {
        unidentified: tellingColumnAdvice(name),
        'table-removed': 'To have it back, take its lines out of import.yaml and import again.',
        'ids-removed': `To import it again, put back in ${place.target?.label ?? name} the field the first import added for that.`,
      }[reason]
      return `${name} ${was} left out: ${LEFT_REASONS[reason]}. ${settle}`
    }),
  ]
}

/** The names that lead to a record in the bin: tied to it, so that restoring it brings the ties back. */
export const inBinLines = ({ landing, labels }: Telling): readonly string[] =>
  landing.links
    .filter((link) => link.tiedInBin > 0)
    .map(
      ({ table, target, to, tiedInBin: count }) =>
        `${records(count)} in ${labels.table(table)} ${count === 1 ? 'names' : 'name'} a ${target.label} that is in the bin of ${labels.table(to)}: it is not added again, and restoring it brings the ${count === 1 ? 'tie' : 'ties'} back.`
    )

/** What a later import adds, once the lists are told. */
export const laterLines = (telling: Telling): readonly string[] => [
  ...keptChangeLines(telling),
  ...deletedLines(telling),
  ...leftOutLines(telling),
]
