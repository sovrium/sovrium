/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import {
  authorizeComment,
  authorizeCreate,
  authorizeDelete,
  authorizeRead,
  authorizeUpdate,
  judgeTableGrant,
  type MutationTarget,
  type Verdict,
} from './authorize-record-verbs'
import type { AuthorizationCaller } from './authorization-caller'
import type { MutationRequirements } from './record-write-reach'
import type { App, Table } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/** Tickets: members work on their own; a viewer reads her own; anyone else reads nothing. */
const tickets = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'owner_id', type: 'single-line-text' },
    { id: 2, name: 'status', type: 'single-line-text' },
  ],
  permissions: {
    read: ['member', 'viewer'],
    create: ['member'],
    update: ['member'],
    delete: ['member'],
  },
  rowLevelPermissions: {
    read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
    write: { when: { field: 'status', operator: 'neq', value: 'closed' } },
    create: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
  },
} as unknown as Table

const stored: Readonly<Record<string, Row>> = {
  t1: { id: 't1', owner_id: 'alice', status: 'open' },
  t2: { id: 't2', owner_id: 'alice', status: 'closed' },
  t3: { id: 't3', owner_id: 'bruno', status: 'open' },
}

const callerAs = (userId: string, role: string): AuthorizationCaller => ({
  current: {
    userId,
    email: `${userId}@example.com`,
    role,
    isUnrestricted: false,
    assignments: new Map(),
    heldFields: new Map(),
  },
  effectiveRoles: [role],
  accountRoles: [role],
  allTables: { tables: [tickets] },
  signedOut: false,
})

const alice = callerAs('alice', 'member')
const vera = callerAs('vera', 'viewer')
const olga = callerAs('olga', 'outsider')

/** No caller here holds a role by an assignment, so her grants are never read. */
const withNoGrants = <A, R>(effect: Effect.Effect<A, never, R>) =>
  Effect.provideService(effect, DataSourceRepository, {} as DataSourceRepository['Service'])

/** The table port over the stored tickets: a single read, and a list honouring `id IN` + `owner_id =`. */
const withTickets = <A>(effect: Effect.Effect<A, never, MutationRequirements>): Promise<A> =>
  Effect.runPromise(
    Effect.provideService(withinReach(NEUTRAL_REACH)(withNoGrants(effect)), TableRepository, {
      getRecord: (_session: unknown, _table: string, id: string) =>
        Effect.succeed(stored[id] ?? null),
      listRecords: ({
        filter,
      }: {
        readonly filter: {
          readonly and: readonly { field: string; operator: string; value: unknown }[]
        }
      }) =>
        Effect.succeed(
          Object.values(stored).filter((row) =>
            filter.and.every((clause) =>
              clause.operator === 'in'
                ? (clause.value as readonly unknown[]).includes(row[clause.field])
                : clause.operator === 'equals'
                  ? row[clause.field] === clause.value
                  : row[clause.field] !== clause.value
            )
          )
        ),
    } as unknown as TableRepository['Service'])
  )

const record = (recordId: string, change?: Row): MutationTarget => ({
  kind: 'record',
  session: { userId: 'alice' },
  tableName: 'tickets',
  recordId,
  change,
})

const batch = (ids: readonly string[]): MutationTarget => ({
  kind: 'batch',
  session: { userId: 'alice' },
  tableName: 'tickets',
  ids,
})

const tagOf = (verdict: Verdict): string =>
  verdict._tag === 'Forbidden' ? `Forbidden:${verdict.refused}` : verdict._tag

describe('authorizeRead', () => {
  test('a caller the table does not grant read is not told it exists', async () => {
    expect(tagOf(await Effect.runPromise(authorizeRead(tickets, olga)))).toBe('NotFound')
  })

  test('the read rule is handed to the door, projected for the caller', async () => {
    const verdict = await Effect.runPromise(authorizeRead(tickets, alice))
    expect(verdict).toEqual({
      _tag: 'Allowed',
      rowRule: { field: 'owner_id', operator: 'equals', value: 'alice' },
    })
  })

  test('a row outside the read rule answers as a missing one', async () => {
    expect(tagOf(await Effect.runPromise(authorizeRead(tickets, alice, stored.t3)))).toBe(
      'NotFound'
    )
  })
})

describe('authorizeCreate', () => {
  test('refused by the grant: Forbidden to a reader, NotFound to anyone else', async () => {
    expect(tagOf(await Effect.runPromise(authorizeCreate(tickets, vera, [{}])))).toBe(
      'Forbidden:grant'
    )
    expect(tagOf(await Effect.runPromise(authorizeCreate(tickets, olga, [{}])))).toBe('NotFound')
  })

  test('a row outside create.when is refused by the row rule', async () => {
    const rows = [{ owner_id: 'alice' }, { owner_id: 'bruno' }]
    expect(tagOf(await Effect.runPromise(authorizeCreate(tickets, alice, rows)))).toBe(
      'Forbidden:row-rule'
    )
    expect(
      tagOf(await Effect.runPromise(authorizeCreate(tickets, alice, [{ owner_id: 'alice' }])))
    ).toBe('Allowed')
  })
})

describe('authorizeUpdate and authorizeDelete — one record', () => {
  test('her own open ticket may be updated', async () => {
    expect(tagOf(await withTickets(authorizeUpdate(tickets, alice, record('t1'))))).toBe('Allowed')
  })

  test('a ticket outside her read rule, or missing, answers NotFound', async () => {
    expect(tagOf(await withTickets(authorizeUpdate(tickets, alice, record('t3'))))).toBe('NotFound')
    expect(tagOf(await withTickets(authorizeDelete(tickets, alice, record('t404'))))).toBe(
      'NotFound'
    )
  })

  test('the row as the change would leave it is judged too', async () => {
    const closing = record('t1', { status: 'closed' })
    expect(tagOf(await withTickets(authorizeUpdate(tickets, alice, closing)))).toBe('NotFound')
  })

  test('a reader without the verb grant is refused by the grant', async () => {
    expect(tagOf(await withTickets(authorizeDelete(tickets, vera, record('t1'))))).toBe(
      'Forbidden:grant'
    )
  })
})

describe('authorizeUpdate and authorizeDelete — a batch', () => {
  test('every id inside both rules is allowed', async () => {
    expect(tagOf(await withTickets(authorizeUpdate(tickets, alice, batch(['t1']))))).toBe('Allowed')
  })

  test('one id out of scope refuses the whole batch', async () => {
    expect(tagOf(await withTickets(authorizeUpdate(tickets, alice, batch(['t1', 't2']))))).toBe(
      'NotFound'
    )
    expect(tagOf(await withTickets(authorizeDelete(tickets, alice, batch(['t1', 't3']))))).toBe(
      'NotFound'
    )
  })

  test('an empty batch asks nothing of the rows', async () => {
    expect(tagOf(await withTickets(authorizeDelete(tickets, alice, batch([]))))).toBe('Allowed')
  })
})

describe('judgeTableGrant — the grant alone', () => {
  test('a granted verb is allowed, with no row rule judged', () => {
    expect(judgeTableGrant(tickets, 'write', alice)).toEqual({ _tag: 'Allowed', rowRule: 'no-rlp' })
  })

  test('a refused verb is Forbidden to a reader, NotFound to anyone else', () => {
    expect(tagOf(judgeTableGrant(tickets, 'delete', vera))).toBe('Forbidden:grant')
    expect(tagOf(judgeTableGrant(tickets, 'create', olga))).toBe('NotFound')
  })

  test('a refused read is always NotFound', () => {
    expect(tagOf(judgeTableGrant(tickets, 'read', olga))).toBe('NotFound')
  })

  test('the verb is judged on its own grant: a writer who may not read still passes', () => {
    const writeOnly = callerAs('wanda', 'writer')
    const table = {
      ...tickets,
      permissions: { read: ['member'], update: ['writer'] },
    } as unknown as Table
    expect(tagOf(judgeTableGrant(table, 'write', writeOnly))).toBe('Allowed')
  })
})

describe('the field sets an Allowed verdict carries', () => {
  const staff = {
    id: 2,
    name: 'staff',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'salary', type: 'single-line-text' },
      { id: 3, name: 'note', type: 'single-line-text' },
    ],
    permissions: {
      read: ['member'],
      create: ['member'],
      fields: [
        { field: 'salary', read: ['admin'], write: ['admin'] },
        { field: 'note', read: ['admin'], write: ['member'] },
      ],
    },
  } as unknown as Table
  const app = { name: 'hr', tables: [staff] } as unknown as App
  const member: AuthorizationCaller = {
    ...callerAs('alice', 'member'),
    allTables: app,
    fields: { app, role: 'member', groups: [] },
  }

  test('a door that asks for none gets none', async () => {
    const verdict = await Effect.runPromise(authorizeRead(staff, alice))
    expect('readableFields' in verdict).toBe(false)
  })

  test('a read carries the fields she may read', async () => {
    const verdict = await Effect.runPromise(authorizeRead(staff, member))
    expect(verdict._tag === 'Allowed' && verdict.readableFields).toEqual(['name'])
    expect(verdict._tag === 'Allowed' && verdict.writableFields).toBeUndefined()
  })

  test('a create carries the fields she may write too: a write audience may name a field she cannot read', async () => {
    const verdict = await Effect.runPromise(authorizeCreate(staff, member, [{}]))
    expect(verdict._tag === 'Allowed' && verdict.writableFields).toEqual(['name', 'note'])
  })
})

describe('authorizeComment', () => {
  const notes = {
    id: 3,
    name: 'notes',
    fields: [],
    permissions: { read: ['member', 'viewer'], comment: ['member'] },
  } as unknown as Table
  const scope = { tables: [notes] }

  test('a caller granted read and comment may comment', () => {
    expect(tagOf(authorizeComment(notes, { effectiveRoles: ['member'], allTables: scope }))).toBe(
      'Allowed'
    )
  })

  test('read alone, or no table, answers as a missing surface', () => {
    expect(tagOf(authorizeComment(notes, { effectiveRoles: ['viewer'], allTables: scope }))).toBe(
      'NotFound'
    )
    expect(
      tagOf(authorizeComment(undefined, { effectiveRoles: ['member'], allTables: scope }))
    ).toBe('NotFound')
  })

  test('a group named in the comment grant admits its members', () => {
    const grouped = {
      ...notes,
      permissions: { read: ['member'], comment: ['group:ops'] },
    } as unknown as Table
    const caller = { effectiveRoles: ['member', 'group:ops'], allTables: { tables: [grouped] } }
    expect(tagOf(authorizeComment(grouped, caller))).toBe('Allowed')
  })
})

describe('a rule on a user field holding several people', () => {
  const when = { field: 'reviewers', operator: 'neq', value: '$currentUser.id' }
  const submissions = {
    ...tickets,
    name: 'submissions',
    fields: [{ id: 1, name: 'reviewers', type: 'user', allowMultiple: true }],
    rowLevelPermissions: { write: { when }, delete: { when }, create: { when } },
  } as unknown as Table
  const caller: AuthorizationCaller = {
    ...alice,
    current: withHeldFields(alice.current, submissions, { tables: [submissions] }),
    allTables: { tables: [submissions] },
  }
  const rows: Readonly<Record<string, Row>> = {
    s1: { id: 's1', reviewers: ['bruno'] },
    s2: { id: 's2', reviewers: ['bruno', 'alice'] },
    s3: { id: 's3', reviewers: [] },
  }
  const asked: unknown[] = []
  const withSubmissions = <A>(effect: Effect.Effect<A, never, MutationRequirements>): Promise<A> =>
    Effect.runPromise(
      Effect.provideService(withinReach(NEUTRAL_REACH)(withNoGrants(effect)), TableRepository, {
        getRecord: (_session: unknown, _table: string, id: string) =>
          Effect.succeed(rows[id] ?? null),
        listRecords: ({ filter }: { readonly filter: { readonly and: readonly unknown[] } }) => {
          asked.push(filter.and.at(-1))
          return Effect.succeed([rows['s1']])
        },
      } as unknown as TableRepository['Service'])
    )

  test('one record: refused to a person it names, and when it names no one', async () => {
    const verdicts = await Promise.all(
      ['s1', 's2', 's3'].flatMap((id) => [
        withSubmissions(authorizeUpdate(submissions, caller, record(id))),
        withSubmissions(authorizeDelete(submissions, caller, record(id))),
      ])
    )
    expect(verdicts.map(tagOf)).toEqual([
      ...['Allowed', 'Allowed'],
      ...['NotFound', 'NotFound', 'NotFound', 'NotFound'],
    ])
  })

  test('a batch asks for the records naming others only, and one missing refuses it whole', async () => {
    const clause = { field: 'reviewers', operator: 'holdsNoListMember', value: ['alice'] }
    const allowed = await withSubmissions(authorizeUpdate(submissions, caller, batch(['s1'])))
    const refused = await withSubmissions(authorizeDelete(submissions, caller, batch(['s1', 's2'])))
    expect([allowed, refused].map(tagOf)).toEqual(['Allowed', 'NotFound'])
    expect(asked).toEqual([clause, clause])
  })

  test('a batch update adding her to a record is refused', async () => {
    const target = { ...batch(['s1']), changes: new Map([['s1', { reviewers: ['alice'] }]]) }
    const verdict = await withSubmissions(
      authorizeUpdate(submissions, caller, target as MutationTarget)
    )
    expect(tagOf(verdict)).toBe('NotFound')
  })

  test('a create naming her among others is refused by the row rule', async () => {
    const verdicts = await Promise.all(
      [['bruno'], ['bruno', 'alice']].map((reviewers) =>
        Effect.runPromise(authorizeCreate(submissions, caller, [{ reviewers }]))
      )
    )
    expect(verdicts.map(tagOf)).toEqual(['Allowed', 'Forbidden:row-rule'])
  })
})

describe('a date sent as an instant, in the time zone of the instance', () => {
  const when = { field: 'status', operator: 'eq', value: '2026-03-02' }
  const visits = {
    ...tickets,
    fields: [
      { id: 1, name: 'owner_id', type: 'single-line-text' },
      { id: 2, name: 'status', type: 'date' },
    ],
    rowLevelPermissions: { create: { when }, write: { when } },
  } as unknown as Table
  const sent = { status: '2026-03-01T23:30:00.000Z' }
  const caller = {
    ...alice,
    current: withHeldFields(alice.current!, visits, { tables: [visits] }),
  }

  /** The verdicts on the instant created, written over one record, and written over a batch. */
  const judgedIn = (zone: string) => {
    const inZone = Effect.provideService(ProcessEnv, { SOVRIUM_TIMEZONE: zone })
    const inside = { id: 't9', owner_id: 'alice', status: '2026-03-02' }
    const holding = {
      getRecord: () => Effect.succeed(inside),
      listRecords: () => Effect.succeed([inside]),
    } as unknown as TableRepository['Service']
    const changes = new Map([['t9', sent]])
    return Effect.runPromise(
      Effect.all([
        authorizeCreate(visits, caller, [sent]),
        authorizeUpdate(visits, caller, record('t9', sent)),
        authorizeUpdate(visits, caller, { ...batch(['t9']), changes } as MutationTarget),
      ]).pipe(
        Effect.map((verdicts) => verdicts.map((verdict) => verdict._tag)),
        withNoGrants,
        withinReach(NEUTRAL_REACH),
        Effect.provideService(TableRepository, holding),
        inZone
      )
    )
  }

  test('is judged as the day the write keeps', async () => {
    expect(await judgedIn('Europe/Paris')).toEqual(['Allowed', 'Allowed', 'Allowed'])
    expect(await judgedIn('UTC')).toEqual(['Forbidden', 'NotFound', 'NotFound'])
  })
})
