/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What leaves with an expired message, and what waits. Every file of a message
 * is asked about before anything of it goes: a file a record names stays, and a
 * message one of whose files could not be judged waits whole for the next pass,
 * its line, its run and its files, whether or not its automation still exists.
 * An erasure someone asked for removes every file, whatever names it.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { InboundEmailRepository } from '@/application/ports/repositories/automations/inbound-email-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { DatabaseError } from '@/domain/errors'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { eraseInboundEmailFrom, sweepExpiredInboundEmail } from './inbound-email-ledger'
import type {
  InboundEmailRow,
  InboundEmailRowScope,
} from '@/application/ports/repositories/automations/inbound-email-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

const inbox = {
  name: 'desk',
  automations: [{ name: 'support-inbox', triggers: [{ type: 'email' }], actions: [] }],
} as unknown as App

const NO_INBOX = { name: 'desk', automations: [] } as unknown as App

const message = (id: string, keys: readonly string[]) =>
  ({
    id,
    automationName: 'support-inbox',
    files: keys.map((key) => ({ key, bucket: 'inbound', contentType: 'x', size: 1 })),
  }) as unknown as InboundEmailRow

/** A ledger holding `rows`; files `named…` are named by a record, `unreadable…` cannot be judged. */
const desk = (rows: readonly InboundEmailRow[], app: App = inbox) => {
  const held = new Map(rows.map((row) => [row.id, row]))
  const removed: string[] = []
  const done: string[] = []
  const reads = { count: 0 }
  const ledger = {
    listReceivedBefore: (input: { of: InboundEmailRowScope; limit: number }) =>
      Effect.sync(() => {
        reads.count += 1
        const automations = new Set((app.automations ?? []).map(({ name }) => name))
        return [...held.values()]
          .filter((row) =>
            'automationName' in input.of
              ? row.automationName === input.of.automationName
              : !automations.has(row.automationName)
          )
          .slice(0, input.limit)
      }),
    listFrom: () => Effect.sync(() => [...held.values()]),
    deleteRows: (gone: readonly InboundEmailRow[]) =>
      Effect.sync(() => {
        for (const row of gone) held.delete(row.id)
        done.push(`rows ${gone.map(({ id }) => id).join()}`)
        return gone.length
      }),
    // Each message led to two runs, and the address to one more its message left behind.
    deleteRunsOf: (gone: readonly InboundEmailRow[]) =>
      Effect.sync(() => {
        done.push(`runs of ${gone.map(({ id }) => id).join()}`)
        return gone.length * 2
      }),
    deleteRunsFrom: (address: string) =>
      Effect.sync(() => {
        done.push(`runs from ${address}`)
        return held.size * 2 + 1
      }),
    deleteRunsLeft: (past: { byAutomation: ReadonlyMap<string, Date> }) =>
      Effect.sync(() => {
        done.push(`runs left, ${[...past.byAutomation.keys()].join() || 'no'} inbox`)
        return 0
      }),
  } as unknown as InboundEmailRepository['Service']
  const tables = {
    isFileNamedByAnyRecord: (_app: App, key: string) =>
      key.startsWith('unreadable')
        ? Effect.fail(new DatabaseError('unreachable'))
        : Effect.succeed(key.startsWith('named')),
    settleRemovedFiles: () => Effect.void,
    removeFileUnlessNamed: (_app: App, { key }: { readonly key: string }) =>
      Effect.sync(() => {
        removed.push(key)
        return 'removed' as const
      }),
  } as unknown as TableRepository['Service']
  const storage = {
    delete: (key: string) => Effect.sync(() => void removed.push(key)),
  } as unknown as StorageService['Service']
  const run = <A, E>(
    program: Effect.Effect<
      A,
      E,
      InboundEmailRepository | TableRepository | StorageService | OrganizationBoundary
    >
  ) =>
    Effect.runPromise(
      program.pipe(
        Effect.provideService(InboundEmailRepository, ledger),
        Effect.provideService(TableRepository, tables),
        Effect.provideService(StorageService, storage),
        withinReach(NEUTRAL_REACH)
      )
    )
  return {
    removed,
    done,
    reads,
    left: () => [...held.keys()],
    sweep: () => run(sweepExpiredInboundEmail(app)),
    run,
  }
}

describe('sweepExpiredInboundEmail', () => {
  test('the runs of a message go before its line, then those whose message had left', async () => {
    const { sweep, done } = desk([message('m1', []), message('m2', ['unreadable.pdf'])])
    expect(await sweep()).toBe(1)
    expect(done).toEqual(['runs of m1', 'rows m1', 'runs left, support-inbox inbox'])
  })

  test('the message goes with the file nothing names; the file a record names stays', async () => {
    const { sweep, removed, left } = desk([message('m1', ['plan.pdf', 'named.pdf'])])
    expect(await sweep()).toBe(1)
    expect(removed).toEqual(['plan.pdf'])
    expect(left()).toEqual([])
  })

  test('an answer that cannot be read keeps the message whole, its other files included', async () => {
    const { sweep, removed, left } = desk([
      message('m1', ['plan.pdf', 'unreadable.pdf']),
      message('m2', ['sketch.pdf']),
    ])
    expect(await sweep()).toBe(1)
    // Not even `plan.pdf`, which nothing names and was asked about first.
    expect(removed).toEqual(['sketch.pdf'])
    expect(left()).toEqual(['m1'])
  })

  test('so does the mail of an automation that is gone', async () => {
    const { sweep, removed, left } = desk([message('m1', ['unreadable.pdf'])], NO_INBOX)
    expect(await sweep()).toBe(0)
    expect(removed).toEqual([])
    expect(left()).toEqual(['m1'])
  })

  test('a full batch that all waits is read once, not again and again', async () => {
    const waiting = Array.from({ length: 250 }, (_, at) => message(`m${at}`, ['unreadable.pdf']))
    const { sweep, reads, left } = desk(waiting, NO_INBOX)
    expect(await sweep()).toBe(0)
    expect(reads.count).toBe(1)
    expect(left()).toHaveLength(250)
  })
})

describe('eraseInboundEmailFrom', () => {
  test('removes every file of the address, one a record names included', async () => {
    const { run, removed, left } = desk([message('m1', ['plan.pdf', 'named.pdf'])])
    expect(await run(eraseInboundEmailFrom('camille@client.example'))).toEqual({
      messages: 1,
      files: 2,
      runs: 3,
    })
    expect(removed).toEqual(['plan.pdf', 'named.pdf'])
    expect(left()).toEqual([])
  })
})
