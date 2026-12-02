/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium storage owed [--json]`, `sovrium storage forget-owed <store> [--yes]`,
 * `sovrium storage moved <store> [--yes]` and `sovrium storage transfer <store> [--yes]`
 *
 * The file deletes still owed, per store, of the install this host would boot
 * (same `DATABASE_URL`, data directory and `STORAGE_*` variables), forgetting
 * those of a store the operator emptied herself, carrying the records of a
 * renamed or copied store to the one the server uses, and carrying the files
 * kept in the database to that store. Host-only: no server runs or is
 * contacted. Nothing printed names a file, a key or a credential.
 *
 * This file resolves the command line and prints; the rules live in the
 * `owed-deletes-programs`, `store-move-programs` and `store-transfer-programs`
 * use-cases.
 */

import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Effect } from 'effect'
import {
  forgetOwedDeletes,
  listOwedDeletes,
  type ForgetConsent,
  type OwedForgetRefused,
  type OwedStoreLine,
} from '@/application/use-cases/buckets/owed-deletes-programs'
import {
  moveStore,
  type MoveOutcome,
  type StoreMoveRefused,
} from '@/application/use-cases/buckets/store-move-programs'
import { askYesNo, isInteractive } from '@/cli/runtime/confirm-prompt'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { CliExit, CliRefusal, withFlags, type CliStop } from '@/cli/runtime/run-command'
import { OwedDeletesLedgerLive } from '@/infrastructure/filesystem/owed-deletes-ledger-live'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { readDatabaseSource } from '../runtime/install-sources'
import { transferVerb } from './storage-transfer'
import type { OwedDeletesLedgerError } from '@/application/ports/services/owed-deletes-ledger'

const USAGE = [
  'Usage:',
  '  sovrium storage owed [--json]                 List the file deletes still owed, per store',
  '  sovrium storage forget-owed <store> [--yes]   Forget the deletes owed on a store you emptied',
  '  sovrium storage moved <store> [--yes]         Carry a renamed store to the one the server uses',
  "  sovrium storage transfer bytea [--yes]        Carry the database's files to the server store",
].join('\n')

/** The flags `sovrium storage` reads. */
export const storageFlags = defineFlags({
  json: flag.switch('--json'),
  yes: flag.switch('--yes'),
})

const refusal = (headline: string, guidance: string, detail?: readonly string[]): CliRefusal =>
  new CliRefusal({ headline, guidance, ...(detail === undefined ? {} : { detail }) })

/** What happens to a store's deletes, as the listing says it. */
const stateText = (line: OwedStoreLine): string => {
  if (line.state === 'configured') return 'configured: carried out by the next sweep'
  if (line.state === 'elsewhere') return 'another store: carried out once it is configured again'
  return `unreachable: delete these files yourself, then run sovrium storage forget-owed ${line.store}`
}

/** The listing a person reads: one aligned line per store. */
const listingLines = (stores: readonly OwedStoreLine[]): readonly string[] => {
  const storeWidth = Math.max(...stores.map((line) => line.store.length))
  const countWidth = Math.max(...stores.map((line) => String(line.owed).length))
  return [
    'Owed file deletes, by store:',
    '',
    ...stores.map(
      (line) =>
        `  ${line.store.padEnd(storeWidth)}   ${String(line.owed).padEnd(countWidth)}   ${stateText(line)}`
    ),
  ]
}

const UNREADABLE_STORAGE =
  'The STORAGE_* variables cannot be read, so the store the server uses is unknown'

/** `sovrium storage owed`. */
const listOwed = (json: boolean) =>
  listOwedDeletes.pipe(
    Effect.flatMap(({ configured, stores }) =>
      Effect.sync(() => {
        if (json) {
          printLine(JSON.stringify({ stores }, null, 2))
        } else if (stores.length === 0) {
          printLine('No file deletes are owed.')
        } else {
          listingLines(stores).forEach((line) => printLine(line))
        }
        if (configured === undefined && stores.length > 0) {
          printStderr(`${UNREADABLE_STORAGE}: no store is shown as configured.`)
        }
      })
    )
  )

/** `--yes` goes on; otherwise a terminal is asked (Enter declines) and a script is refused. */
const consentOf =
  (yes: boolean) =>
  (store: string, count: number): Effect.Effect<ForgetConsent> => {
    if (yes) return Effect.succeed('yes')
    if (!isInteractive()) return Effect.succeed('no-terminal')
    return askYesNo(
      `Forget ${deletesOf(count)} on ${store}? Sovrium will never delete those files there.`,
      false
    ).pipe(Effect.map((answer): ForgetConsent => (answer ? 'yes' : 'no')))
  }

const deletesOf = (count: number): string =>
  `${String(count)} owed file delete${count === 1 ? '' : 's'}`

const configuredLine = (configured: string | undefined): string =>
  `The server's store, read from the STORAGE_* variables: ${configured ?? 'unknown'}.`

/** A forget that removed nothing, in the failure shape. */
const refusalOf = (refused: OwedForgetRefused): CliStop => {
  const store = refused.store ?? ''
  const nothing = ' — nothing was forgotten.'
  switch (refused.reason) {
    case 'no-store':
      return refusal(
        `No store was named${nothing}`,
        "Name the store as 'sovrium storage owed' prints it: sovrium storage forget-owed <store>."
      )
    case 'unreadable':
      return refusal(
        `${UNREADABLE_STORAGE}${nothing}`,
        'Correct the STORAGE_* variables the server starts with, then run the command again.'
      )
    case 'configured':
      return refusal(
        `${store} is the store the server is configured with${nothing}`,
        `Its deletes are carried out by the next sweep. ${configuredLine(refused.configured)}`
      )
    case 'nothing-owed': {
      const owing = refused.owing ?? []
      return refusal(
        `No file delete is owed on ${store}${nothing}`,
        `Name the store exactly as 'sovrium storage owed' prints it. ${configuredLine(refused.configured)}`,
        owing.length === 0
          ? ['No store has file deletes owed.']
          : owing.map((count) => `${count.store} (${String(count.owed)} owed)`)
      )
    }
    case 'unconfirmed':
      return refused.interactive === true
        ? new CliExit({ code: 1, stderr: 'Nothing was forgotten.' })
        : refusal(
            `Forgetting the deletes owed on ${store} needs a confirmation, and there is no terminal to ask in${nothing}`,
            'Run the command in a terminal, or pass --yes.'
          )
  }
}

/** A ledger the command could not read or write: named by what was being done, never by a key. */
const ledgerFailure = (failure: OwedDeletesLedgerError): CliStop => {
  const code = (failure.cause as { readonly code?: unknown } | undefined)?.code
  const why = typeof code === 'string' ? ` (${code})` : ''
  return refusal(
    failure.recorded === true
      ? `Sovrium recorded the move in the audit log, but could not ${failure.action}${why}: the folder has no store mark yet.`
      : `Sovrium could not ${failure.action}${why} — nothing was changed.`,
    "Check DATABASE_URL and the data directory, run 'sovrium migrate' if the install was never started, then run the command again."
  )
}

/** `sovrium storage forget-owed <store>`. */
const forgetOwed = (store: string | undefined, yes: boolean) =>
  forgetOwedDeletes({ store, confirm: consentOf(yes) }).pipe(
    Effect.flatMap(({ store: forgottenOn, forgotten, configured }) =>
      Effect.sync(() => {
        printLine(`Forgot ${deletesOf(forgotten)} on ${forgottenOn}.`)
        printLine(configuredLine(configured))
      })
    ),
    Effect.catchTag('OwedForgetRefused', (refused) => Effect.fail(refusalOf(refused)))
  )

const filesOf = (count: number): string => `${String(count)} file${count === 1 ? '' : 's'}`
const owedOf = (count: number): string => `${String(count)} owed delete${count === 1 ? '' : 's'}`

/** `--yes` goes on; otherwise a terminal is asked (Enter declines) and a script is refused. */
const moveConsentOf =
  (yes: boolean) =>
  (move: {
    readonly from: string
    readonly to: string
    readonly files: number
    readonly owed: number
  }): Effect.Effect<ForgetConsent> => {
    if (yes) return Effect.succeed('yes')
    if (!isInteractive()) return Effect.succeed('no-terminal')
    return askYesNo(
      `Move ${filesOf(move.files)} and ${owedOf(move.owed)} from ${move.from} to ${move.to}? Do it only once the files are all in ${move.to}.`,
      false
    ).pipe(Effect.map((answer): ForgetConsent => (answer ? 'yes' : 'no')))
  }

const NOTHING_MOVED = ' — nothing was moved.'

/** What each refusal of a move says, before the confirmation is asked. */
const MOVE_REFUSALS: Readonly<
  Record<
    Exclude<StoreMoveRefused['reason'], 'unconfirmed'>,
    (store: string, refused: StoreMoveRefused) => CliRefusal
  >
> = {
  'no-store': () =>
    refusal(
      `No store was named${NOTHING_MOVED}`,
      'Name the store the records are under now: sovrium storage moved <store>.'
    ),
  unreadable: () =>
    refusal(
      `${UNREADABLE_STORAGE}${NOTHING_MOVED}`,
      'Correct the STORAGE_* variables the server starts with, then run the command again.'
    ),
  configured: (store, refused) =>
    refusal(
      `${store} is the store the server is configured with${NOTHING_MOVED}`,
      `Name the store the records are under now. ${configuredLine(refused.configured)}`
    ),
  'other-provider': (store, refused) =>
    refusal(
      `${store} is a store of another provider than the server's${NOTHING_MOVED}`,
      `A move only renames a store; copy the files to the store the server uses instead. ${configuredLine(refused.configured)}`
    ),
  unreachable: (store, refused) =>
    refusal(
      `${store} names no store a move can carry${NOTHING_MOVED}`,
      `Only a local folder or an object store can be moved. ${configuredLine(refused.configured)}`
    ),
  'nothing-recorded': (store, refused) => {
    const recorded = refused.recorded ?? []
    return refusal(
      `No file and no owed delete is recorded on ${store}${NOTHING_MOVED}`,
      `Name the store exactly as 'sovrium storage owed' prints it. ${configuredLine(refused.configured)}`,
      recorded.length === 0
        ? ['No other store has records.']
        : recorded.map((count) => `${count.store} (${filesOf(count.files)}, ${owedOf(count.owed)})`)
    )
  },
  'other-store': (store, refused) => {
    const directory = (refused.configured ?? '').slice('local:'.length)
    return refusal(
      `${directory} holds files of another store, so it cannot become the store ${store}${NOTHING_MOVED}`,
      `Copy the .sovrium-store file of the folder those files came from into ${directory}, or keep only the files of ${store} in it, then run the command again.`,
      (refused.present ?? []).map((mark) => `${mark.store} (${filesOf(mark.files)})`)
    )
  },
}

/** A move that changed nothing, in the failure shape. */
const moveRefusalOf = (refused: StoreMoveRefused): CliStop => {
  const store = refused.store ?? ''
  if (refused.reason !== 'unconfirmed') return MOVE_REFUSALS[refused.reason](store, refused)
  return refused.interactive === true
    ? new CliExit({ code: 1, stderr: 'Nothing was moved.' })
    : refusal(
        `Moving the records of ${store} needs a confirmation, and there is no terminal to ask in${NOTHING_MOVED}`,
        'Run the command in a terminal, or pass --yes.'
      )
}

/** What a move printed: its counts and the store taken for the server's, or the mark taken. */
const movedLines = (outcome: MoveOutcome): readonly string[] =>
  outcome.kind === 'marked'
    ? [`${outcome.directory} is now the store ${outcome.store}.`]
    : [
        `Moved ${filesOf(outcome.files)} and ${owedOf(outcome.owed)} from ${outcome.from} to ${outcome.to}.`,
        configuredLine(outcome.to),
      ]

/** `sovrium storage moved <store>`. */
const moved = (store: string | undefined, yes: boolean) =>
  moveStore({ store, confirm: moveConsentOf(yes) }).pipe(
    Effect.flatMap((outcome) =>
      Effect.sync(() => movedLines(outcome).forEach((line) => printLine(line)))
    ),
    Effect.catchTag('StoreMoveRefused', (refused) => Effect.fail(moveRefusalOf(refused)))
  )

/** A SQLite install that was never migrated has no file to read: refuse before one is created. */
const requireDatabase = (): Effect.Effect<void, CliStop> => {
  const database = readDatabaseSource()
  if ('error' in database) {
    return Effect.fail(
      refusal(
        'DATABASE_URL does not name a database Sovrium can read — nothing was changed.',
        'Correct DATABASE_URL, or unset it to read the SQLite database of the data directory.',
        [database.error]
      )
    )
  }
  if (database.dialect === 'sqlite' && !existsSync(resolve(database.path))) {
    return Effect.fail(
      refusal(
        `There is no database at ${resolve(database.path)} — nothing was changed.`,
        "Run the command from the install's directory (or set SOVRIUM_DATA_DIR), or run 'sovrium migrate' first."
      )
    )
  }
  return Effect.void
}

const STORAGE_VERBS = ['owed', 'forget-owed', 'moved', 'transfer'] as const

/** The program of one verb. */
const runVerb = (
  verb: Exclude<(typeof STORAGE_VERBS)[number], 'transfer'>,
  store: string | undefined,
  flags: { readonly json: boolean; readonly yes: boolean }
) => {
  if (verb === 'owed') return listOwed(flags.json)
  return verb === 'moved' ? moved(store, flags.yes) : forgetOwed(store, flags.yes)
}

/** Handle `sovrium storage <verb>`. */
export const handleStorageCommand = withFlags(storageFlags, (args) =>
  Effect.gen(function* () {
    const verb = STORAGE_VERBS.find((known) => known === args.subcommand)
    if (verb === undefined) return yield* new CliExit({ code: 2, stderr: USAGE })
    yield* requireDatabase()
    if (verb === 'transfer') return yield* transferVerb(args.positionalArg, args.flags.yes)
    const run = runVerb(verb, args.positionalArg, args.flags)
    return yield* run.pipe(
      Effect.catchTag('OwedDeletesLedgerError', (failure) => Effect.fail(ledgerFailure(failure))),
      Effect.provide(OwedDeletesLedgerLive)
    )
  })
)
