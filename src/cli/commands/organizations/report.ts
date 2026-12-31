/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { TableRecordCount } from '@/application/ports/repositories/auth/organization-records-repository'
import type { surveyOrganizations } from '@/application/use-cases/auth/operate-organizations'
import type { Effect } from 'effect'

/** What `sovrium organizations` prints. Pure. */

/** Everything `list` reads. */
export type OrganizationSurvey = Effect.Success<ReturnType<typeof surveyOrganizations>>

const day = (at: Date): string => at.toISOString().slice(0, 10)

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${String(count)} ${count === 1 ? one : many}`

/** `invoices: 3 records`, one line per table. */
export const tableLines = (tables: readonly TableRecordCount[]): readonly string[] =>
  tables.map(({ table, count }) => `  ${table}: ${plural(count, 'record')}`)

const organizationLine = ({
  id,
  name,
  status,
  createdAt,
  closedAt,
  memberCount,
  owners,
}: OrganizationSurvey['organizations'][number]): string => {
  const since = closedAt === null ? `opened ${day(createdAt)}` : `closed ${day(closedAt)}`
  const people = [
    plural(memberCount, 'person', 'people'),
    ...(owners.length === 0 ? [] : [`owned by ${owners.join(', ')}`]),
  ].join(', ')
  return status === 'erased'
    ? `  ${id}  (erased)  ${since}`
    : `  ${id}  ${name ?? ''}  ${status}, ${since}, ${people}`
}

/** The names shown of a longer list, and how many are not. */
const more = (shown: number, total: number): readonly string[] =>
  total > shown ? [`  and ${String(total - shown)} more`] : []

const mismatchLines = (table: string, { mismatches }: OrganizationSurvey): readonly string[] => {
  if (mismatches === undefined) return []
  const { withoutRecord, withoutOrganization } = mismatches
  return [
    ...(withoutRecord.total === 0
      ? []
      : [
          `${plural(withoutRecord.total, 'organisation')} with no record in ${table}:`,
          ...withoutRecord.shown.map(({ id, name }) => `  ${id}  ${name}`),
          ...more(withoutRecord.shown.length, withoutRecord.total),
        ]),
    ...(withoutOrganization.total === 0
      ? []
      : [
          `${plural(withoutOrganization.total, 'record')} of ${table} with no organisation:`,
          ...withoutOrganization.shown.map((id) => `  record ${id}`),
          ...more(withoutOrganization.shown.length, withoutOrganization.total),
        ]),
  ]
}

/** `list` as a person reads it: the organisations, then what needs an act. */
export const surveyLines = (
  table: string | undefined,
  survey: OrganizationSurvey
): readonly string[] => [
  ...(survey.organizations.length === 0
    ? ['No organisation yet. Open one with `sovrium organizations create <name> --owner <email>`.']
    : [
        `${plural(survey.organizations.length, 'organisation')}:`,
        ...survey.organizations.map(organizationLine),
      ]),
  ...(survey.unassigned.length === 0
    ? []
    : [
        'Records of no organisation (`sovrium organizations assign <id>` gives them to one):',
        ...tableLines(survey.unassigned),
      ]),
  ...mismatchLines(table ?? '', survey),
]
