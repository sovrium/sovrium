/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AuditLogRepository,
  AuditLogWriteError,
} from '@/application/ports/repositories/admin/audit-log-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { InProcessCaller } from '@/application/ports/services/app-self-dispatch'
import { auditedReveal, manualRevealOf, withCallerLedger } from './manual-reveal'
import { createCalledWriteOnlyValues } from './write-only-values'
import type { Trigger } from '@/domain/models/app/automations/trigger'

const manual = (extra: Record<string, unknown>): Trigger =>
  ({ type: 'manual', ...extra }) as unknown as Trigger

describe('manualRevealOf', () => {
  test('grants the named fields to a signed-in starter of a manual trigger with a role', () => {
    const granted = manualRevealOf(
      manual({ requiredRole: 'admin', revealWriteOnly: ['apps.secret'] }),
      'user-1'
    )
    expect([...(granted.writeOnly?.reveal ?? [])]).toEqual(['apps.secret'])
    expect(granted.writeOnly?.blind).toBe(false)
  })

  test.each([
    ['no starter', manual({ requiredRole: 'admin', revealWriteOnly: ['apps.secret'] }), undefined],
    ['no declared role', manual({ revealWriteOnly: ['apps.secret'] }), 'user-1'],
    ['no option', manual({ requiredRole: 'admin' }), 'user-1'],
    ['an empty list', manual({ requiredRole: 'admin', revealWriteOnly: [] }), 'user-1'],
    [
      'another trigger type',
      { type: 'webhook', revealWriteOnly: ['apps.secret'] } as unknown as Trigger,
      'user-1',
    ],
  ])('grants nothing with %s', (_, trigger, userId) => {
    expect(manualRevealOf(trigger, userId)).toEqual({})
  })
})

const trail = (appendOrFail: AuditLogRepository['Service']['appendOrFail']) =>
  ({ appendOrFail, append: () => Effect.void }) as unknown as AuditLogRepository['Service']

const refused = () => Effect.fail(new AuditLogWriteError({ cause: 'disk full' }))

describe('auditedReveal', () => {
  const run = {
    name: 'rotate',
    userId: 'user-1',
    writeOnly: manualRevealOf(
      manual({ requiredRole: 'admin', revealWriteOnly: ['apps.secret'] }),
      'user-1'
    ).writeOnly,
  }
  const auth = {
    getUserRole: () => Effect.succeed('admin'),
    findUserEmailById: () => Effect.succeed('a@example.com'),
  } as unknown as AuthRepository['Service']
  const revealOf = (appendOrFail: AuditLogRepository['Service']['appendOrFail']) =>
    Effect.runPromise(
      auditedReveal(run, 'run-1').pipe(
        Effect.provideService(AuthRepository, auth),
        Effect.provideService(AuditLogRepository, trail(appendOrFail))
      )
    ).then((started) => started.writeOnly?.reveal)

  test('keeps the reveal once the trail stored its entry', async () => {
    expect([...((await revealOf(() => Effect.void)) ?? [])]).toEqual(['apps.secret'])
  })

  test('withholds the reveal when the trail did not store its entry', async () => {
    expect(await revealOf(refused)).toBeUndefined()
  })

  /** The transport and metadata of the entry a reveal of `writeOnly` writes, under `calledBy`. */
  const entryOf = async (
    writeOnly: typeof run.writeOnly,
    calledBy?: { readonly automation: string; readonly runId: string }
  ) => {
    const written: unknown[] = []
    const program = auditedReveal({ ...run, writeOnly }, 'run-1').pipe(
      Effect.provideService(AuthRepository, auth),
      Effect.provideService(
        AuditLogRepository,
        trail((entry) => Effect.sync(() => void written.push(entry)))
      )
    )
    await Effect.runPromise(
      calledBy === undefined ? program : Effect.provideService(program, InProcessCaller, calledBy)
    )
    return written[0] as { readonly transport: string; readonly metadata?: object }
  }

  test('a reveal started over an MCP tool says mcp, every other start says api', async () => {
    const trigger = manual({ requiredRole: 'admin', revealWriteOnly: ['apps.secret'] })
    expect((await entryOf(manualRevealOf(trigger, 'user-1', 'mcp').writeOnly)).transport).toBe(
      'mcp'
    )
    expect((await entryOf(manualRevealOf(trigger, 'user-1').writeOnly)).transport).toBe('api')
  })

  test("a reveal written while the app answers an automation's request to itself names it", async () => {
    const entry = await entryOf(run.writeOnly, { automation: 'nightly-refresh', runId: 'run-9' })
    expect(entry.transport).toBe('automation')
    expect(entry.metadata).toMatchObject({
      automation: 'rotate',
      calledBy: { automation: 'nightly-refresh', runId: 'run-9' },
    })
  })
})

describe('withCallerLedger', () => {
  test('a start from outside keeps what it was given', () => {
    const start = manualRevealOf(
      manual({ requiredRole: 'admin', revealWriteOnly: ['apps.secret'] }),
      'user-1'
    )
    expect(withCallerLedger(start, undefined)).toBe(start)
    expect(withCallerLedger({}, undefined)).toEqual({})
  })

  test('a start asked for from inside the app shares the asking chain’s ledger', () => {
    const ledger = createCalledWriteOnlyValues()
    const handed = withCallerLedger({}, { blind: false, called: ledger })
    expect(handed.writeOnly?.called).toBe(ledger)
    expect(handed.writeOnly?.blind).toBe(false)
    // What the started run notes is what the asking run's history is masked by.
    handed.writeOnly?.called.record(['sk_live_parts_desk'])
    expect(ledger.values()).toContain('sk_live_parts_desk')
  })

  test('a granted reveal is kept, over the asking chain’s ledger', () => {
    const ledger = createCalledWriteOnlyValues()
    const start = manualRevealOf(
      manual({ requiredRole: 'admin', revealWriteOnly: ['apps.secret'] }),
      'user-1'
    )
    const handed = withCallerLedger(start, { blind: false, called: ledger })
    expect(handed.writeOnly?.called).toBe(ledger)
    expect([...(handed.writeOnly?.reveal ?? [])]).toEqual(['apps.secret'])
  })
})

describe('values the asking run handed', () => {
  test('travel with a start asked for from inside the app, beside the shared ledger', () => {
    const ledger = createCalledWriteOnlyValues()
    const start = manualRevealOf(
      manual({ requiredRole: 'admin', revealWriteOnly: ['apps.secret'] }),
      'user-1'
    )
    const inherited = { blind: false, called: ledger, handed: ['cs_live_handed'] }
    expect(withCallerLedger(start, inherited).writeOnly?.handed).toEqual(['cs_live_handed'])
    expect(withCallerLedger({}, inherited).writeOnly?.handed).toEqual(['cs_live_handed'])
    // Handed, not read: the ledger the asking run is masked by does not receive them.
    expect(ledger.values()).toEqual([])
  })

  test('stay with a run whose reveal is withheld because nobody can answer for it', async () => {
    const run = {
      name: 'nightly-refresh',
      userId: undefined,
      writeOnly: {
        blind: false,
        called: createCalledWriteOnlyValues(),
        reveal: new Set(['apps.secret']),
        handed: ['cs_live_handed'],
      },
    }
    const started = await Effect.runPromise(
      auditedReveal(run, 'run-1').pipe(
        Effect.provideService(AuditLogRepository, {} as never),
        Effect.provideService(AuthRepository, {} as never)
      )
    )
    expect(started.writeOnly?.reveal).toBeUndefined()
    expect(started.writeOnly?.handed).toEqual(['cs_live_handed'])
  })
})
