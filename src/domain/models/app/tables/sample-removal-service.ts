/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium seed --remove` takes out and what it leaves: which sample
 * records a person's own records hold, which sample accounts stay, and the
 * numbers the run reports. Pure: the database is read before and written after.
 */

/** One record, by the table the config names and its id. */
export interface RecordAddress {
  readonly table: string
  readonly id: string
}

/** A sample record found in its table, the bin included. */
export interface SampleRecord extends RecordAddress {
  /** Written again after the seed did. */
  readonly changed: boolean
}

/** `holder` keeps `target`: it points at it, or a many-to-many link joins them. */
export interface SampleLink {
  readonly holder: RecordAddress
  readonly target: RecordAddress
}

/** One string per record: a table name holds no tab, so two records never share one. */
export const recordKey = ({ table, id }: RecordAddress): string => `${table}\t${id}`

const reachedFrom = (
  frontier: readonly string[],
  kept: ReadonlySet<string>,
  targetsOf: ReadonlyMap<string, readonly string[]>
): ReadonlySet<string> => {
  const next = [...new Set(frontier.flatMap((key) => targetsOf.get(key) ?? []))].filter(
    (key) => !kept.has(key)
  )
  return next.length === 0 ? kept : reachedFrom(next, new Set([...kept, ...next]), targetsOf)
}

/**
 * The sample records that stay: those a record that is no sample keeps, and,
 * link after link, those a kept one keeps. Samples linked among themselves
 * keep nothing. `links` need only name targets that are samples.
 */
export const heldSamples = (
  samples: readonly RecordAddress[],
  links: readonly SampleLink[]
): ReadonlySet<string> => {
  const sampled = new Set(samples.map(recordKey))
  const between = links
    .map(({ holder, target }) => ({ holder: recordKey(holder), target: recordKey(target) }))
    .filter(({ target }) => sampled.has(target))
  const held = new Set(
    between.filter(({ holder }) => !sampled.has(holder)).map(({ target }) => target)
  )
  const targetsOf = new Map(
    [...Map.groupBy(between, ({ holder }) => holder)].map(
      ([holder, own]) => [holder, own.map(({ target }) => target)] as const
    )
  )
  return reachedFrom([...held], held, targetsOf)
}

/** One account a seed created, as the database holds it now. */
export interface NotedAccount {
  readonly id: string
  /** Its address now, and the one it was created with, both lower-cased. */
  readonly email: string
  readonly notedEmail: string
  /** It can administer the app: the role, and not banned. */
  readonly administers: boolean
  /** It belongs to an organisation other than the one the run is about. */
  readonly elsewhere: boolean
  /** The open organisations it is the only owner of. */
  readonly soleOwnerOf: readonly string[]
  /** How many records that stay must name it: their field cannot be left empty. */
  readonly requiredBy: number
}

/** Why a sample account stays. */
export type StayingReason =
  /** Given another address: somebody's own from then on. */
  | 'renamed'
  | 'elsewhere'
  | 'owner'
  | 'required'
  | 'administrator'
  /** The app has no sign-in any more: nothing says whose the account is. */
  | 'no-sign-in'

/** One sample account and what becomes of it: no reason, and it goes. */
export interface AccountVerdict {
  readonly account: NotedAccount
  readonly stays?: StayingReason
}

const ownReasonOf = (account: NotedAccount): StayingReason | undefined => {
  if (account.email !== account.notedEmail) return 'renamed'
  if (account.elsewhere) return 'elsewhere'
  if (account.soleOwnerOf.length > 0) return 'owner'
  return account.requiredBy > 0 ? 'required' : undefined
}

/**
 * What becomes of each sample account. While no administrator is a person's
 * own — made by her, or a sample account she gave another address —
 * every administrator among the samples stays.
 */
export const accountVerdicts = (
  accounts: readonly NotedAccount[],
  ownAdministrators: number
): readonly AccountVerdict[] => {
  const judged = accounts.map((account) => ({ account, reason: ownReasonOf(account) }))
  const administered =
    ownAdministrators > 0 ||
    judged.some(({ account, reason }) => reason === 'renamed' && account.administers)
  return judged.map(({ account, reason }) => {
    const stays =
      reason ?? (account.administers && !administered ? ('administrator' as const) : undefined)
    return stays === undefined ? { account } : { account, stays }
  })
}

/** The sample accounts of an app without sign-in: every one stays, until it has one again. */
export const verdictsWithoutSignIn = (
  accounts: readonly NotedAccount[]
): readonly AccountVerdict[] =>
  accounts.map((account) => ({
    account,
    stays: account.email === account.notedEmail ? 'no-sign-in' : 'renamed',
  }))

/** What a removal takes out of one table, and what it leaves there. */
export interface SampleTableCount {
  readonly table: string
  readonly removed: number
  /** Of those removed, the ones changed since they were added. */
  readonly changed: number
  readonly staying: number
}

/** What `sovrium seed --remove --report <file>` writes. */
export interface SampleRemovalReport {
  readonly dryRun: boolean
  readonly removed: number
  readonly changed: number
  readonly staying: number
  /** In the order of the config, only the tables holding a sample. */
  readonly tables: readonly SampleTableCount[]
  readonly accounts: {
    readonly removed: number
    readonly staying: number
    /** The person's records that name a removed account, and will name nobody. */
    readonly named: number
  }
}

const total = (tables: readonly SampleTableCount[], count: keyof Omit<SampleTableCount, 'table'>) =>
  tables.reduce((sum, table) => sum + table[count], 0)

/** The numbers of a removal, table by table in the order of the config. */
export const sampleRemovalReport = (input: {
  readonly dryRun: boolean
  /** Every table of the app, in the order of its config. */
  readonly order: readonly string[]
  readonly samples: readonly SampleRecord[]
  /** The {@link recordKey} of each that stays. */
  readonly held: ReadonlySet<string>
  readonly verdicts: readonly AccountVerdict[]
  readonly named: number
}): SampleRemovalReport => {
  const byTable = Map.groupBy(input.samples, ({ table }) => table)
  const tables = input.order.flatMap((table): readonly SampleTableCount[] => {
    const own = byTable.get(table) ?? []
    const going = own.filter((sample) => !input.held.has(recordKey(sample)))
    return own.length === 0
      ? []
      : [
          {
            table,
            removed: going.length,
            changed: going.filter(({ changed }) => changed).length,
            staying: own.length - going.length,
          },
        ]
  })
  const staying = input.verdicts.filter(({ stays }) => stays !== undefined).length
  return {
    dryRun: input.dryRun,
    removed: total(tables, 'removed'),
    changed: total(tables, 'changed'),
    staying: total(tables, 'staying'),
    tables,
    accounts: { removed: input.verdicts.length - staying, staying, named: input.named },
  }
}

/** Whether a removal has anything to take out. */
export const removesNothing = ({ removed, accounts }: SampleRemovalReport): boolean =>
  removed === 0 && accounts.removed === 0
