/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium storage transfer <store> [--yes]`: carry the files kept in the
 * database to the bucket or folder the server now uses. This file asks and
 * prints; the rules live in the `store-transfer-programs` use-case. Nothing
 * printed names a file, a key or a credential.
 */

import { Effect } from 'effect'
import {
  transferStore,
  type StoreTransferRefused,
  type TransferOutcome,
} from '@/application/use-cases/buckets/store-transfer-programs'
import { askYesNo, isInteractive } from '@/cli/runtime/confirm-prompt'
import { CliExit, CliRefusal, type CliStop } from '@/cli/runtime/run-command'
import { StoreTransferLive } from '@/infrastructure/filesystem/store-transfer-live'
import { formatBytes, inflect, printLine } from '@/infrastructure/logging/cli-output'
import type { StoreTransferError } from '@/application/ports/services/store-transfer'
import type { ForgetConsent } from '@/application/use-cases/buckets/owed-deletes-programs'

const NOTHING = ' — nothing was transferred.'

const refusal = (headline: string, guidance: string): CliRefusal =>
  new CliRefusal({ headline, guidance })

const configuredLine = (store: string | undefined): string =>
  `The server's store, read from the STORAGE_* variables: ${store ?? 'unknown'}.`

const filesOf = (count: number): string => inflect(count, 'file')

/** `--yes` goes on; otherwise a terminal is asked (Enter declines) and a script is refused. */
const consentOf =
  (yes: boolean) =>
  (transfer: {
    readonly to: string
    readonly files: number
    readonly bytes: number
  }): Effect.Effect<ForgetConsent> => {
    if (yes) return Effect.succeed('yes')
    if (!isInteractive()) return Effect.succeed('no-terminal')
    return askYesNo(
      `Transfer ${filesOf(transfer.files)} (${formatBytes(transfer.bytes)}) from the database to ${transfer.to}? The server must stay stopped until it is done.`,
      false
    ).pipe(Effect.map((answer): ForgetConsent => (answer ? 'yes' : 'no')))
  }

/** What each refusal of a transfer says, before the confirmation is asked. */
const REFUSALS: Readonly<
  Record<
    Exclude<StoreTransferRefused['reason'], 'unconfirmed'>,
    (r: StoreTransferRefused) => CliRefusal
  >
> = {
  'no-store': () =>
    refusal(
      `No store was named${NOTHING}`,
      'Name the store the files are kept in now: sovrium storage transfer bytea.'
    ),
  running: () =>
    refusal(
      `A server is running on this install, and its files could change during the transfer${NOTHING}`,
      "Stop it with 'sovrium stop', then run the command again."
    ),
  unreadable: (refused) =>
    refusal(
      `The STORAGE_* variables cannot be read, so the store the server uses is unknown${NOTHING}`,
      refused.variable === undefined
        ? 'Correct the STORAGE_* variables the server starts with, then run the command again.'
        : `Set ${refused.variable} as the server starts with it, then run the command again.`
    ),
  'target-is-database': () =>
    refusal(
      `The server keeps its files in the database itself${NOTHING}`,
      'Set STORAGE_PROVIDER to s3 or local, and the variables of that store, first.'
    ),
  'not-database': (refused) =>
    refusal(
      `${refused.store ?? ''} is not the database's file store${NOTHING}`,
      `Only the files kept in the database (bytea) are transferred. For a store of another kind, copy its files to the store the server uses, then run 'sovrium storage moved <store>'. ${configuredLine(refused.target)}`
    ),
  'nothing-kept': (refused) =>
    refusal(`No file is kept in the database${NOTHING}`, configuredLine(refused.target)),
}

/** A transfer that changed nothing, in the failure shape. */
const refusalOf = (refused: StoreTransferRefused): CliStop => {
  if (refused.reason !== 'unconfirmed') return REFUSALS[refused.reason](refused)
  return refused.interactive === true
    ? new CliExit({ code: 1, stderr: 'Nothing was transferred.' })
    : refusal(
        `Transferring the files kept in the database needs a confirmation, and there is no terminal to ask in${NOTHING}`,
        'Run the command in a terminal, or pass --yes.'
      )
}

/** A read or a write that failed, named by what was being done, never by a key. */
const transferFailure = (failure: StoreTransferError): CliStop => {
  const code = (failure.cause as { readonly code?: unknown } | undefined)?.code
  const why = typeof code === 'string' ? ` (${code})` : ''
  return refusal(
    `Sovrium could not ${failure.action}${why}. The files already transferred stay on the server's store; the others stay in the database.`,
    'Check DATABASE_URL and the STORAGE_* variables, then run the command again: it resumes.'
  )
}

/** What a transfer printed; a file that failed its check makes the command exit 1. */
const reported = (outcome: TransferOutcome): Effect.Effect<void, CliStop> =>
  Effect.gen(function* () {
    yield* Effect.sync(() => {
      printLine(
        `Transferred ${filesOf(outcome.files)} (${formatBytes(outcome.bytes)}) from the database to ${outcome.to}.`
      )
      printLine(configuredLine(outcome.to))
    })
    if (outcome.failed > 0) {
      return yield* refusal(
        `${filesOf(outcome.failed)} did not match once written to ${outcome.to}, and stayed in the database.`,
        'Run the command again to retry them.'
      )
    }
  })

/** `sovrium storage transfer <store>`. */
export const transferVerb = (store: string | undefined, yes: boolean) =>
  transferStore({ store, confirm: consentOf(yes) }).pipe(
    Effect.flatMap(reported),
    Effect.catchTags({
      StoreTransferRefused: (refused) => Effect.fail(refusalOf(refused)),
      StoreTransferError: (failure) => Effect.fail(transferFailure(failure)),
    }),
    Effect.provide(StoreTransferLive)
  )
