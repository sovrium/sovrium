/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import` into the app's own tables — the report's first part, in
 * sentences: where the records are, what came with them, what was put aside or
 * kept apart and how to settle it. It names every table and field as the
 * screen does, and says nothing of how the app stores them. A preview says the
 * same of what the import will do.
 */

import { labelsOf } from '@/domain/models/import/match-section-service'
import { isLinkField } from '@/domain/models/import/match-source-service'
import {
  being,
  listed,
  placeOf,
  records,
  tellingColumnAdvice,
  type Telling,
} from './report-telling'
import { inBinLines, laterLines, leftOutLines, newsOf } from './report-text-later'
import type { ImportReport } from '@/domain/models/import/import-report'
import type { AppField } from '@/domain/models/import/match-app-service'
import type { MatchLanding } from '@/domain/models/import/match-landing-service'
import type { NamedLink, UntiedReason } from '@/domain/models/import/match-linked-names-service'

/** The fields a table gained that nothing could have been taken for: told with its records. */
const plainFields = ({ match }: Telling, table: string): readonly string[] =>
  match.addedFields
    .filter((one) => one.table === table && one.couldBe === undefined)
    .map((one) => one.label)

const filledLines = (telling: Telling): readonly string[] => {
  const filled = telling.match.tables.filter((one) => one.outcome === 'filled')
  return filled.flatMap((one, index) => {
    const place = placeOf(telling, one)
    if (place === undefined) return []
    // Two lists of one table: what the table gained is told once.
    const first = filled.findIndex((other) => other.table === one.table) === index
    const fields = first ? plainFields(telling, one.table) : []
    const gained = fields.length === 0 ? '' : `, with ${listed(fields, 'and')}`
    return [
      `${records(one.records)} ${being(telling, one.records, ' now')} in ${one.label}${gained}${newsOf(telling, place)}.`,
    ]
  })
}

const choiceLines = ({ match, labels, done }: Telling): readonly string[] =>
  match.addedChoices.map(({ table, field, choices }) => {
    const more = choices.length === 1 ? 'one more choice' : `${String(choices.length)} more choices`
    return `${labels.field(table, field)} in ${labels.table(table)} ${done ? 'has' : 'will have'} ${more}: ${choices.join(', ')}.`
  })

const joinedLines = (telling: Telling): readonly string[] =>
  (telling.match.joinedFields ?? []).map(
    ({ table, field, sources }) =>
      `${telling.labels.field(table, field)} in ${telling.labels.table(table)} ${being(telling, 1)} ${listed(sources, 'and')} put together.`
  )

/** A source field added beside the app's, with the fields it could have been. */
interface Doubt {
  readonly table: string
  readonly label: string
  readonly couldBe: readonly AppField[]
  readonly link: boolean
}

const doubtsOf = ({ draft }: MatchLanding): readonly Doubt[] =>
  draft.placed.flatMap(({ place, fields }) =>
    fields.flatMap((one) =>
      one.kind === 'added' && one.couldBe.length > 0
        ? [
            {
              table: place.name,
              label: one.source.name,
              couldBe: one.couldBe,
              link: isLinkField(draft.input.tool, one.source),
            },
          ]
        : []
    )
  )

/** The source fields that fill a field of the app, by name. */
const fillersOf = ({ draft }: MatchLanding, table: string, field: AppField): readonly string[] =>
  draft.placed
    .filter((one) => one.place.name === table)
    .flatMap((one) => one.fillings)
    .filter((one) => one.target.name === field.name)
    .flatMap((one) => one.sources.map((source) => source.name))

const settleLine = (field: AppField): string =>
  `write ${field.name} beside it in import.yaml and import again.`

const linkDoubtLine = ({ labels }: Telling, { table, label, couldBe }: Doubt): string => {
  const [first] = couldBe
  const names = listed(
    couldBe.map((one) => one.label),
    'or'
  )
  const settle = couldBe.length === 1 && first !== undefined ? settleLine(first) : undefined
  return (
    `${label} in ${labels.table(table)} is a link of its own: it may not mean the same as ${names}. ` +
    `If it does, ${settle ?? 'write the field it is beside it in import.yaml and import again.'}`
  )
}

const doubtLines = (telling: Telling): readonly string[] => {
  const { landing, labels } = telling
  const doubts = doubtsOf(landing)
  const links = doubts.filter((one) => one.link).map((one) => linkDoubtLine(telling, one))
  const values = doubts.filter((one) => !one.link)
  const settled = values.filter(
    ({ table, couldBe: [only, ...more] }) =>
      only !== undefined && more.length === 0 && fillersOf(landing, table, only).length > 0
  )
  const open = values.filter((one) => !settled.includes(one))
  const groups = [
    ...Map.groupBy(settled, (one) => `${one.table}\u0000${one.couldBe[0]?.name ?? ''}`).values(),
  ]
  return [
    ...groups.flatMap((group): readonly string[] => {
      const [{ table, couldBe } = { table: '', couldBe: [] }] = group
      const [field] = couldBe
      if (field === undefined) return []
      const others = listed(
        group.map((one) => one.label),
        'and'
      )
      const kept = group.length === 1 ? 'it is kept beside it' : 'they are kept beside it'
      return [
        `${field.label} in ${labels.table(table)} is ${listed(fillersOf(landing, table, field), 'and')}. ` +
          `${others} could be it too: ${kept}, in ${others}.`,
      ]
    }),
    ...open.map(
      ({ table, label, couldBe }) =>
        `${label} in ${labels.table(table)} could be ${listed(
          couldBe.map((one) => one.label),
          'or'
        )}, and nothing says which: it is kept in a field of its own. ` +
        'To settle it, write the field it is beside it in import.yaml and import again.'
    ),
    ...links,
  ]
}

const keptName = ({ match, labels }: Telling, table: string, field: string): string => {
  const kept = match.keptValues.find((one) => one.table === table && one.field === field)
  return kept === undefined ? '' : labels.field(table, kept.keptIn)
}

/** Each reason a name ties to nothing, as a sentence about the records that have it. */
const UNTIED: readonly {
  readonly reason: UntiedReason
  readonly say: (one: boolean, link: string, to: string) => string
}[] = [
  {
    reason: 'several',
    say: (one, _link, to) => `${one ? 'has' : 'have'} a name that more than one of the ${to} has: `,
  },
  {
    reason: 'shared',
    say: (one, link, to) =>
      `${one ? 'names' : 'name'} a ${link} that is not in ${to}. Every organisation shares ${to}, so nothing was added to it: `,
  },
  {
    reason: 'deleted',
    say: (one, link, to) =>
      `${one ? 'names' : 'name'} a ${link} that was deleted from ${to}, and is not added again: `,
  },
  {
    reason: 'unfit',
    say: (one, link, to) =>
      `${one ? 'names' : 'name'} a ${link} that cannot be looked up in ${to}: `,
  },
]

/** Why a name ties a record to nothing, and where it is kept. */
const untiedLines = (telling: Telling, link: NamedLink): readonly string[] => {
  const { labels } = telling
  const name = keptName(telling, link.table, link.target.name)
  const kept = name === '' ? '' : `, and the name is kept in ${name}`
  return UNTIED.flatMap(({ reason, say }) => {
    const count = link.untied[reason] ?? 0
    if (count === 0) return []
    const why = say(count === 1, link.target.label, labels.table(link.to))
    const tied = `${count === 1 ? 'it is' : 'they are'} tied to none${kept}.`
    return [`${records(count)} in ${labels.table(link.table)} ${why}${tied}`]
  })
}

const nameLines = (telling: Telling): readonly string[] =>
  telling.landing.links.flatMap((link) => {
    const { labels } = telling
    const { tied, added, source, target } = link
    const whose = tied === 1 ? 'its' : 'their'
    return [
      ...(tied === 0
        ? []
        : [
            `${records(tied)} in ${labels.table(link.table)} ${being(telling, tied)} tied to ${whose} ${target.label} by the name in ${source.name}.`,
          ]),
      ...(added === 0
        ? []
        : [
            `${records(added)} ${telling.done ? (added === 1 ? 'was' : 'were') : 'will be'} added to ${labels.table(link.to)} for it, with only ${added === 1 ? 'its' : 'their'} name.`,
          ]),
      ...untiedLines(telling, link),
    ]
  })

type Reason = readonly [one: string, several: string]

const NUMBER: Reason = ['is not a number', 'are not numbers']
const DAY: Reason = ['is not a date', 'are not dates']
const TIME: Reason = ['is not a time', 'are not times']
const ONE_ONLY: Reason = [
  'holds more than one, where the app takes one',
  'hold more than one, where the app takes one',
]
const UNFIT: Reason = ['does not fit the field', 'do not fit the field']

/** Why a value does not go in a field, by what the field holds. */
const REASONS: Readonly<Record<string, Reason>> = {
  number: NUMBER,
  integer: NUMBER,
  decimal: NUMBER,
  currency: NUMBER,
  percentage: NUMBER,
  rating: NUMBER,
  progress: NUMBER,
  date: DAY,
  datetime: DAY,
  time: TIME,
  duration: TIME,
  checkbox: ['is neither yes nor no', 'are neither yes nor no'],
  email: ['is not an email address', 'are not email addresses'],
  url: ['is not a web address', 'are not web addresses'],
  relationship: ONE_ONLY,
  'single-select': ONE_ONLY,
  status: ONE_ONLY,
}

/** A label inside a sentence: `Amount` is `amount`, `VAT number` stays. */
const inSentence = (label: string): string =>
  label.slice(1) === label.slice(1).toLowerCase()
    ? `${label.slice(0, 1).toLowerCase()}${label.slice(1)}`
    : label

const keptLines = (telling: Telling): readonly string[] => {
  const { landing, match, labels } = telling
  return match.keptValues.flatMap(({ table, field, keptIn, records: all }) => {
    const names = landing.links
      .filter((link) => link.table === table && link.target.name === field)
      .flatMap((link) => Object.values(link.untied))
      .reduce((sum, count) => sum + count, 0)
    const count = all - names
    if (count <= 0) return []
    const type =
      landing.keeping.find((one) => one.table.name === table && one.field.name === field)?.field
        .type ?? ''
    const [one, several] = REASONS[type] ?? UNFIT
    const label = labels.field(table, field)
    const kept = labels.field(table, keptIn)
    return [
      count === 1
        ? `1 ${inSentence(label)} in ${labels.table(table)} ${one}; it is kept in ${kept}.`
        : `${String(count)} values of ${label} in ${labels.table(table)} ${several}; they are kept in ${kept}.`,
    ]
  })
}

/** The lists of their own: which, where, why, and how to settle the ones in doubt. */
const ownLines = (telling: Telling): readonly string[] => {
  const { match, labels } = telling
  const own = match.tables.filter(
    (one) => one.outcome !== 'filled' && placeOf(telling, one) !== undefined
  )
  return [
    ...own.map((one) => {
      const single = one.records === 1
      const they = single ? 'it' : 'they'
      const page = one.path === undefined ? '' : ` (${one.path})`
      const where = `${records(one.records)} ${being(telling, one.records)} in a list of ${single ? 'its' : 'their'} own, ${one.label}${page}`
      if (one.outcome === 'added') {
        return `${where}: the app has no table for ${single ? 'it' : 'them'}.`
      }
      const could = (one.couldBe ?? []).map(labels.table)
      const doubt =
        could.length === 1
          ? `${they} could be ${could.join('')}, which receives another list, and nothing says whether both hold the same records`
          : `${they} could be ${listed(could, 'or')}, and nothing says which`
      return `${where}: ${doubt}. To settle it, set \`into\` for ${one.source} in import.yaml and import again.`
    }),
    ...(own.some((one) => one.path === undefined)
      ? [
          'No page was written for a list of its own: the app has no sign-in, and a page would show its records to everyone.',
        ]
      : []),
  ]
}

const liftedLines = ({ match, labels, done }: Telling): readonly string[] =>
  match.liftedRules.map(({ table, field, rule, records: count }) => {
    const where = `${labels.field(table, field)} in ${labels.table(table)} ${done ? 'may now be' : 'will be allowed to be'}`
    return rule === 'unique'
      ? `${where} the same twice: ${records(count)} share one.`
      : `${where} empty: ${records(count)} ${count === 1 ? 'has' : 'have'} none.`
  })

const shownLines = ({ match, labels }: Telling): readonly string[] =>
  (match.shownToEveryone ?? []).map(
    ({ table, view }) =>
      `${labels.table(table)} can be read without signing in${view === undefined ? '' : `, through its view ${view}`}: so can the records imported there.`
  )

const againLines = (telling: Telling): readonly string[] =>
  telling.match.tables
    .filter((one) => one.again === 'unsafe' && placeOf(telling, one) !== undefined)
    .map(
      (one) =>
        `${one.source} cannot be imported again safely: nothing in it tells one row from another. ${tellingColumnAdvice(one.source)}`
    )

/** A run of the tables alone: where each list goes, since it brings no record. */
const tableOnlyLines = (telling: Telling): readonly string[] => [
  'This run brings the tables alone, and no record.',
  ...telling.match.tables.flatMap((one) => {
    if (placeOf(telling, one) === undefined) return []
    if (one.outcome !== 'filled') return `${one.source} goes in a list of its own.`
    const fields = plainFields(telling, one.table)
    const gained = fields.length === 0 ? '' : `, with ${listed(fields, 'and')}`
    return `${one.source} goes in ${one.label}${gained}.`
  }),
  ...choiceLines(telling),
  ...doubtLines(telling),
  ...liftedLines(telling),
  ...shownLines(telling),
  ...leftOutLines(telling),
]

const recordLines = (telling: Telling): readonly string[] => [
  ...filledLines(telling),
  ...choiceLines(telling),
  ...joinedLines(telling),
  ...doubtLines(telling),
  ...nameLines(telling),
  ...inBinLines(telling),
  ...keptLines(telling),
  ...ownLines(telling),
  ...liftedLines(telling),
  ...shownLines(telling),
  ...laterLines(telling),
  ...againLines(telling),
]

/** The people of the source who can now sign in here, once they set a password. */
const accountLines = (count: number, done: boolean): readonly string[] =>
  count === 0
    ? []
    : [
        `${String(count)} ${count === 1 ? 'person' : 'people'} ${done ? (count === 1 ? 'has' : 'have') : 'will have'} an account${done ? ' now' : ''}, with no password: each sets one by resetting it or from an invitation.`,
      ]

/** The report's first part, for an import into the app's own tables. */
export const matchLines = (report: ImportReport, landing: MatchLanding): readonly string[] => {
  const { match, written } = report
  if (match === undefined) return []
  const telling: Telling = {
    match,
    landing,
    labels: labelsOf(landing),
    done: written?.applied !== undefined,
  }
  const total = match.tables.reduce((sum, table) => sum + table.records, 0)
  return [
    '',
    `Your records (${String(total)}):`,
    ...(report.data === undefined
      ? tableOnlyLines(telling)
      : [...recordLines(telling), ...accountLines(report.data.users, telling.done)]
    ).map((line) => `  ${line}`),
  ]
}
