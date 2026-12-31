/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  removesNothing,
  type AccountVerdict,
  type SampleRemovalReport,
  type SampleTableCount,
} from './sample-removal-service'

/**
 * What `sovrium seed --remove` tells a person: the plan before the question,
 * then what went.
 */

const counted = (count: number, one: string, several: string): string =>
  `${count} ${count === 1 ? one : several}`

/** `24 sample records and 5 sample accounts`, each half left out when it counts none. */
const whatGoes = ({ removed, accounts }: SampleRemovalReport): string =>
  [
    ...(removed === 0 ? [] : [counted(removed, 'sample record', 'sample records')]),
    ...(accounts.removed === 0
      ? []
      : [counted(accounts.removed, 'sample account', 'sample accounts')]),
  ].join(' and ')

const tableLine = ({ table, removed, changed }: SampleTableCount): string =>
  `  ${table}: ${removed}${changed === 0 ? '' : ` (${changed} changed since they were added)`}`

const stayingLine = (report: SampleRemovalReport): readonly string[] => {
  if (report.staying === 0) return []
  const places = report.tables
    .filter(({ staying }) => staying > 0)
    .map(({ table, staying }) => `${table}: ${staying}`)
    .join(', ')
  const [subject, them, become] =
    report.staying === 1
      ? ['1 stays', 'it', 'It becomes']
      : [`${report.staying} stay`, 'them', 'They become']
  // Nothing goes, so nothing is written: they become the person's only when a removal runs.
  const next = removesNothing(report) ? '' : ` ${become} yours.`
  return [`${subject}, because records of yours are linked to ${them} (${places}).${next}`]
}

const namedLine = ({ accounts: { named } }: SampleRemovalReport): readonly string[] =>
  named === 0
    ? []
    : [
        `${named} of your records ${named === 1 ? 'names' : 'name'} one of these people, and will name nobody.`,
      ]

/** The line of an account that stays and says something to the person; none for one that is hers already. */
const accountLine = ({ account, stays }: AccountVerdict): readonly string[] => {
  switch (stays) {
    case 'administrator':
      return [
        `${account.email} stays: the app would have no administrator. ` +
          'Make yours with sovrium admin create, then run this again.',
      ]
    case 'required':
      return [
        `${account.email} stays: ${counted(account.requiredBy, 'record of yours', 'records of yours')} must name somebody. ` +
          `Name someone else on ${account.requiredBy === 1 ? 'it' : 'them'}, then run this again.`,
      ]
    case 'owner':
      return [
        `${account.email} stays: ${account.soleOwnerOf.join(', ')} would have no owner. ` +
          'Give it another one, then run this again.',
      ]
    case 'elsewhere':
      return [`${account.email} stays: this account belongs to another organisation too.`]
    case 'no-sign-in':
    case 'renamed':
    case undefined:
      return []
  }
}

/** The accounts of an app without sign-in, told together: no one of them can be settled alone. */
const noSignInLine = (verdicts: readonly AccountVerdict[]): readonly string[] => {
  const count = verdicts.filter(({ stays }) => stays === 'no-sign-in').length
  return count === 0
    ? []
    : [
        `${counted(count, 'sample account stays', 'sample accounts stay')}: the app has no sign-in. ` +
          'Put it back, then run this again.',
      ]
}

const accountLines = (verdicts: readonly AccountVerdict[]): readonly string[] => [
  ...verdicts.flatMap(accountLine),
  ...noSignInLine(verdicts),
]

/** Every line before the question: what goes, what stays and why, and how to keep a copy. */
export const removalPlanLines = (
  report: SampleRemovalReport,
  verdicts: readonly AccountVerdict[]
): readonly string[] => [
  `Remove ${whatGoes(report)}?`,
  ...report.tables.filter(({ removed }) => removed > 0).map(tableLine),
  ...(report.accounts.removed === 0
    ? []
    : [`  accounts: ${report.accounts.removed} (they can no longer sign in)`]),
  ...stayingLine(report),
  ...namedLine(report),
  ...accountLines(verdicts),
  'Your own records stay. This cannot be undone: `sovrium backup` first keeps a copy.',
]

/** What a run says when nothing goes; `noted` is whether a seed left any note at all. */
export const nothingToRemoveLines = (
  report: SampleRemovalReport,
  verdicts: readonly AccountVerdict[],
  noted: boolean
): readonly string[] => [
  'No sample records to remove.',
  ...stayingLine(report),
  ...accountLines(verdicts),
  ...(noted
    ? []
    : [
        'Records seeded by an earlier version of Sovrium cannot be told from yours, so they are never removed here.',
      ]),
]

/** What a finished removal says. */
export const removedLine = (report: SampleRemovalReport): string => `Removed ${whatGoes(report)}.`
