/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records API's read guard and the caller-record gate must give ONE answer.
 *
 * A record reaches a person through the records API (`row-level-guard.ts`: the
 * guard context, the table role gate, then the read rule — projected to SQL for
 * a list, judged in memory on the stored row for a single read) and through a
 * page or a hosted form (`callerTableGate` + `gateAdmitsRecord`). Each row of
 * the table below is one reader, one table and one stored row; every door must
 * reach the decision the row names.
 *
 * The list's SQL is modelled by a small interpreter of the filter tree the
 * guard projects — `NULL` satisfies no comparison, a number compares as a
 * number — run over the row as the records API reads it (`readStoredValues`).
 * How each engine renders a boolean or a date comparison in SQL is the E2E
 * suite's to pin, on both engines.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { hasReadPermissionForCaller } from '@/domain/models/app/auth/permission-evaluator-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  callerTableGate,
  gateAdmitsRecord,
  type CallerReader,
} from '@/domain/models/app/tables/caller-record-gate-service'
import { readerContextOf } from '@/domain/models/app/tables/reader-row-rule-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { buildRowLevelGuardContext, passesTableRoleGate } from './row-level-guard'
import { buildListFilter, readRuleAdmits, type FilterNode } from './row-level-read-helpers'
import type { App, Table } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/** An account, as the ports hold it. `undefined` is a visitor with no session. */
interface Account {
  readonly userId: string
  readonly role: string
  readonly email?: string
  readonly groups?: readonly string[]
  readonly accessRoles?: readonly string[]
  readonly assignments?: Readonly<Record<string, readonly string[]>>
}

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

const table = (name: string, spec: Record<string, unknown>): Table =>
  ({ id: 1, name, fields: [text(1, 'title')], ...spec }) as unknown as Table

const appOf = (t: Table): App =>
  ({
    name: 'parity',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'engineer', level: 80 }],
      groups: [{ name: 'finance' }],
      scopeTables: ['clients'],
    },
    tables: [t, ...PARENT_TABLES],
  }) as unknown as App

const rule = (when: unknown) => ({ rowLevelPermissions: { read: { when } } })

const ownerTable = table('notes', {
  fields: [text(1, 'title'), text(2, 'owner')],
  permissions: { read: ['member', 'engineer'] },
  ...rule({ field: 'owner', operator: 'eq', value: '$currentUser.id' }),
})
const roleTable = table('notices', {
  fields: [text(1, 'title'), text(2, 'audience'), text(3, 'owner'), text(4, 'status')],
  permissions: { read: 'all' },
  ...rule({
    logic: 'or',
    conditions: [
      { field: 'audience', operator: 'eq', value: '$currentUser.role' },
      { field: 'owner', operator: 'neq', value: '$currentUser.id' },
    ],
  }),
})
const publishedTable = table('posts', {
  fields: [text(1, 'title'), text(2, 'status')],
  permissions: { read: 'all' },
  ...rule({ field: 'status', operator: 'eq', value: 'published' }),
})
const membersOnlyPublished = table('memos', {
  fields: [text(1, 'title'), text(2, 'status')],
  permissions: { read: ['member'] },
  ...rule({ field: 'status', operator: 'eq', value: 'published' }),
})
const authenticatedPublished = table('bulletins', {
  fields: [text(1, 'title'), text(2, 'status')],
  permissions: { read: 'authenticated' },
  ...rule({ field: 'status', operator: 'eq', value: 'published' }),
})
const groupTable = table('budgets', {
  fields: [text(1, 'title'), text(2, 'status')],
  permissions: { read: ['group:finance'] },
  ...rule({ field: 'status', operator: 'eq', value: 'approved' }),
})
const assignedTable = table('clients', {
  permissions: { read: ['auditor'] },
  ...rule({ field: 'id', operator: 'in', value: '$currentUser.assignments.clients' }),
})
const unruledAuditTable = table('ledgers', { permissions: { read: ['auditor'] } })
const emailTable = table('cases', {
  fields: [text(1, 'title'), text(2, 'requester')],
  permissions: { read: ['member'] },
  ...rule({ field: 'requester', operator: 'eq', value: '$currentUser.email' }),
})
const activeTable = table('projects', {
  fields: [text(1, 'title'), text(2, 'client')],
  permissions: { read: ['member'] },
  ...rule({ field: 'client', operator: 'eq', value: '$currentUser.activeAssignment' }),
})
const maskedTable = table('deals', {
  fields: [text(1, 'title'), text(2, 'region')],
  permissions: { read: ['admin', 'member'], fields: [{ field: 'region', read: ['admin'] }] },
  ...rule({ field: 'region', operator: 'eq', value: 'north' }),
})
const draftTable = table('drafts', {
  fields: [text(1, 'title'), text(2, 'status')],
  permissions: { read: ['member'] },
  ...rule({ field: 'status', operator: 'neq', value: 'draft' }),
})
const archiveTable = table('tasks', {
  fields: [text(1, 'title'), { id: 2, name: 'archived', type: 'checkbox' }],
  permissions: { read: ['member'] },
  ...rule({ field: 'archived', operator: 'eq', value: false }),
})

/** Two parents a table may `inherit` its grants from: one open to everyone, one to signed-in people. */
const openParent = table('notice_boards', { permissions: { read: 'all' } })
const signedInParent = table('member_boards', { permissions: { read: 'authenticated' } })
const PARENT_TABLES: readonly Table[] = [openParent, signedInParent]

const inheritsOpen = table('pinned_notices', {
  fields: [text(1, 'title'), text(2, 'status')],
  permissions: { inherit: 'notice_boards' },
  ...rule({ field: 'status', operator: 'eq', value: 'published' }),
})
const inheritsSignedIn = table('pinned_memos', {
  fields: [text(1, 'title'), text(2, 'status')],
  permissions: { inherit: 'member_boards' },
  ...rule({ field: 'status', operator: 'eq', value: 'published' }),
})

const ana: Account = { userId: 'u-ana', role: 'member', email: 'ana@example.com' }

/** A member signed in under a role the app calls `guest`: a signed-in member all the same. */
const nadia: Account = { userId: 'u-nadia', role: 'guest', email: 'nadia@example.com' }
const authenticatedUnruled = table('plots', { permissions: { read: 'authenticated' } })

interface Case {
  readonly name: string
  readonly table: Table
  readonly account: Account | undefined
  readonly row: Row
  readonly reads: boolean
}

const CASES: readonly Case[] = [
  {
    name: 'her own row',
    table: ownerTable,
    account: ana,
    row: { id: 1, owner: 'u-ana' },
    reads: true,
  },
  {
    name: 'somebody else’s row',
    table: ownerTable,
    account: ana,
    row: { id: 2, owner: 'u-bo' },
    reads: false,
  },
  {
    name: 'a row her role names',
    table: roleTable,
    account: ana,
    row: { id: 1, audience: 'member', owner: 'u-ana' },
    reads: true,
  },
  {
    name: 'a group grant under a rule',
    table: groupTable,
    account: { ...ana, groups: ['finance'] },
    row: { id: 1, status: 'approved' },
    reads: true,
  },
  {
    name: 'no group, no grant',
    table: groupTable,
    account: ana,
    row: { id: 1, status: 'approved' },
    reads: false,
  },
  {
    name: 'an assignment role on a table with rules, her assigned row',
    table: assignedTable,
    account: { ...ana, accessRoles: ['auditor'], assignments: { clients: ['1'] } },
    row: { id: 1 },
    reads: true,
  },
  {
    name: 'an assignment role on a table with rules, a row not assigned to her',
    table: assignedTable,
    account: { ...ana, accessRoles: ['auditor'], assignments: { clients: ['1'] } },
    row: { id: 2 },
    reads: false,
  },
  {
    name: 'an assignment role on a table WITHOUT rules opens nothing',
    table: unruledAuditTable,
    account: { ...ana, accessRoles: ['auditor'] },
    row: { id: 1 },
    reads: false,
  },
  {
    name: 'the app’s top role reads a row the rule would scope',
    table: ownerTable,
    account: { userId: 'u-eng', role: 'engineer' },
    row: { id: 2, owner: 'u-bo' },
    reads: true,
  },
  {
    name: 'a rule on her email, her row',
    table: emailTable,
    account: ana,
    row: { id: 1, requester: 'ana@example.com' },
    reads: true,
  },
  {
    name: 'a rule on her email, somebody else’s row',
    table: emailTable,
    account: ana,
    row: { id: 2, requester: 'bo@example.com' },
    reads: false,
  },
  {
    name: 'no email on her account, a blank row',
    table: emailTable,
    account: { userId: 'u-noemail', role: 'member' },
    row: { id: 3, requester: '' },
    reads: false,
  },
  {
    name: 'no email on her account, an empty row',
    table: emailTable,
    account: { userId: 'u-noemail', role: 'member' },
    row: { id: 4, requester: null },
    reads: false,
  },
  {
    name: 'no active assignment, a blank row',
    table: activeTable,
    account: ana,
    row: { id: 1, client: '' },
    reads: false,
  },
  {
    name: 'signed out, a rule naming the signed-in person, a row matching the placeholder',
    table: roleTable,
    account: undefined,
    row: { id: 1, audience: 'guest', owner: 'guest' },
    reads: false,
  },
  {
    name: 'signed out, a rule naming the signed-in person, a row somebody owns',
    table: roleTable,
    account: undefined,
    row: { id: 2, audience: 'member', owner: 'u-ops' },
    reads: false,
  },
  {
    name: 'signed out, a rule naming no one, a matching row',
    table: publishedTable,
    account: undefined,
    row: { id: 1, status: 'published' },
    reads: true,
  },
  {
    name: 'signed out, a rule naming no one, another row',
    table: publishedTable,
    account: undefined,
    row: { id: 2, status: 'draft' },
    reads: false,
  },
  {
    name: 'signed out, a table only members read',
    table: membersOnlyPublished,
    account: undefined,
    row: { id: 1, status: 'published' },
    reads: false,
  },
  {
    name: 'signed out, a table any signed-in person reads',
    table: authenticatedPublished,
    account: undefined,
    row: { id: 1, status: 'published' },
    reads: false,
  },
  {
    name: 'signed in, a table any signed-in person reads',
    table: authenticatedPublished,
    account: ana,
    row: { id: 1, status: 'published' },
    reads: true,
  },
  {
    name: 'signed in under a role named guest, a table any signed-in person reads, under a rule',
    table: authenticatedPublished,
    account: nadia,
    row: { id: 1, status: 'published' },
    reads: true,
  },
  {
    name: 'signed in under a role named guest, a table any signed-in person reads',
    table: authenticatedUnruled,
    account: nadia,
    row: { id: 1 },
    reads: true,
  },
  {
    name: 'signed out, a table any signed-in person reads, no rule',
    table: authenticatedUnruled,
    account: undefined,
    row: { id: 1 },
    reads: false,
  },
  {
    name: 'signed out, a table inheriting a read open to everyone',
    table: inheritsOpen,
    account: undefined,
    row: { id: 1, status: 'published' },
    reads: true,
  },
  {
    name: 'signed out, a table inheriting a read only signed-in people hold',
    table: inheritsSignedIn,
    account: undefined,
    row: { id: 1, status: 'published' },
    reads: false,
  },
  {
    name: 'signed in, a table inheriting a read only signed-in people hold',
    table: inheritsSignedIn,
    account: ana,
    row: { id: 1, status: 'published' },
    reads: true,
  },
  {
    name: 'a rule on a column she may not read, a matching row',
    table: maskedTable,
    account: ana,
    row: { id: 1, title: 'Harbour cranes', region: 'north' },
    reads: true,
  },
  {
    name: 'a rule on a column she may not read, another row',
    table: maskedTable,
    account: ana,
    row: { id: 2, title: 'Vineyard', region: 'south' },
    reads: false,
  },
  {
    name: 'neq against an empty stored value',
    table: draftTable,
    account: ana,
    row: { id: 1, status: null },
    reads: false,
  },
  {
    name: 'neq against a stored value',
    table: draftTable,
    account: ana,
    row: { id: 2, status: 'final' },
    reads: true,
  },
  {
    name: 'a SQLite stored boolean 0 under `eq false`',
    table: archiveTable,
    account: ana,
    row: { id: 1, archived: 0 },
    reads: true,
  },
  {
    name: 'a SQLite stored boolean 1 under `eq false`',
    table: archiveTable,
    account: ana,
    row: { id: 2, archived: 1 },
    reads: false,
  },
  {
    name: 'a PostgreSQL stored boolean false under `eq false`',
    table: archiveTable,
    account: ana,
    row: { id: 3, archived: false },
    reads: true,
  },
]

/** The ports, over the one account (or none). */
const portsOf = (account: Account | undefined) =>
  Layer.mergeAll(
    Layer.succeed(AuthRepository, {
      findUserEmailById: () => Effect.succeed(account?.email),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUserAssignments: (_: string, slug: string) =>
        Effect.succeed(account?.assignments?.[slug] ?? []),
      fetchUserAccessRoles: () => Effect.succeed(account?.accessRoles ?? []),
    } as unknown as DataSourceRepository['Service'])
  )

/** Who the records API sees: the table middleware's role and groups, `guest` when signed out. */
const apiCallerOf = (account: Account | undefined) => ({
  userId: account?.userId ?? 'guest',
  userRole: account?.role ?? 'guest',
  userGroups: account?.groups ?? [],
})

/** The guard context the records API builds for a table with rules, `undefined` otherwise. */
const guardFor = async (t: Table, account: Account | undefined) => {
  if (t.rowLevelPermissions === undefined) return undefined
  const caller = apiCallerOf(account)
  return Effect.runPromise(
    buildRowLevelGuardContext({ userId: caller.userId }, caller, t, appOf(t)).pipe(
      Effect.provide(portsOf(account)),
      withinReach(NEUTRAL_REACH)
    )
  )
}

/**
 * The records API's table read gate (`checkGetReadGate` / `checkListReadGate`)
 * ALONE — no auth middleware modelled in front of it. A signed-out visitor is
 * refused a table whose resolved read is not `'all'` by the guard itself,
 * because doors without that middleware (a create's read-back, a link target,
 * a label) ask this very gate.
 */
const apiTableGate = (
  t: Table,
  account: Account | undefined,
  guard: Awaited<ReturnType<typeof guardFor>>
): boolean => {
  if (guard) return passesTableRoleGate(t, 'read', guard)
  const caller = apiCallerOf(account)
  return hasReadPermissionForCaller(
    t,
    {
      effectiveRoles: buildEffectiveRoles(caller.userRole, caller.userGroups),
      signedOut: isGuestSession(caller.userId),
    },
    appOf(t)
  )
}

/** The single read: the table gate, then the rule on the STORED row. */
const apiSingleReads = async (c: Case): Promise<boolean> => {
  const guard = await guardFor(c.table, c.account)
  if (!apiTableGate(c.table, c.account, guard)) return false
  return readRuleAdmits(guard, c.table)?.(c.row) ?? true
}

/** SQL semantics of one projected comparison: `NULL` satisfies nothing. */
const sqlEquals = (stored: unknown, value: unknown): boolean => {
  if (typeof stored === 'number' && typeof value === 'string') return Number(value) === stored
  return String(stored) === String(value)
}

const sqlMatches = (node: FilterNode, row: Row): boolean => {
  if ('and' in node) return node.and.every((child) => sqlMatches(child, row))
  if ('or' in node) return node.or.some((child) => sqlMatches(child, row))
  const stored = row[node.field]
  if (stored === null || stored === undefined) return false
  if (node.operator === 'equals') return sqlEquals(stored, node.value)
  if (node.operator === 'notEquals') return !sqlEquals(stored, node.value)
  if (node.operator === 'in') {
    return (node.value as readonly unknown[]).some((value) => sqlEquals(stored, value))
  }
  throw new Error(`operator ${node.operator} is not modelled`)
}

/** The list: the table gate, then the projected rule over the row as the API reads it. */
const apiListReads = async (c: Case): Promise<boolean> => {
  const guard = await guardFor(c.table, c.account)
  if (!apiTableGate(c.table, c.account, guard)) return false
  const filter = buildListFilter(c.table, guard, undefined, undefined)
  if (filter === 'empty' || filter === 'reject') return false
  const row = readStoredValues(c.table, c.row)
  return (filter?.and ?? []).every((node) => sqlMatches(node, row))
}

/** The page / hosted-form gate over the same account. */
const gateReads = (c: Case): boolean => {
  const app = appOf(c.table)
  const reader: CallerReader | undefined =
    c.account === undefined
      ? undefined
      : {
          userId: c.account.userId,
          role: c.account.role,
          email: c.account.email,
          groups: c.account.groups ?? [],
          accessRoles: c.account.accessRoles ?? [],
          isUnrestricted: isAdminEquivalent(c.account.role, app),
        }
  const assignments = new Map(Object.entries(c.account?.assignments ?? {}))
  const context = readerContextOf(reader, assignments)
  return gateAdmitsRecord(callerTableGate(app, c.table.name, reader), c.row, context)
}

describe('the records API guard agrees with the record gate', () => {
  test.each(CASES.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const decisions = {
      gate: gateReads(c),
      single: await apiSingleReads(c),
      list: await apiListReads(c),
    }
    expect(decisions).toEqual({ gate: c.reads, single: c.reads, list: c.reads })
  })
})

/**
 * `contains` — membership in a many-to-many relationship — is answered by the
 * ids a per-request lookup of the link table admits, like a relationship chain.
 * The single read (in memory, on the stored row) and the list (projected to
 * SQL) must read those ids the same way. The links below are the link table:
 * entry `1` is labelled `2` and `5`, entry `2` is labelled `3`.
 */
const LINKS: Readonly<Record<string, readonly string[]>> = { '1': ['2', '5'], '2': ['3'] }
/** The stored lists of people: job `1` is crewed by Ana and Bo, job `2` by Bo alone. */
const CREWS: Readonly<Record<string, readonly string[]>> = { '1': ['u-ana', 'u-bo'], '2': ['u-bo'] }

const labelled = (value: unknown): Table =>
  table('entries', {
    fields: [
      text(1, 'title'),
      {
        id: 2,
        name: 'labels',
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      },
    ],
    permissions: { read: ['member'] },
    ...rule({ field: 'labels', operator: 'contains', value }),
  })

const membershipPorts = (account: Account) =>
  Layer.mergeAll(
    Layer.succeed(AuthRepository, {
      findUserEmailById: () => Effect.succeed(account.email),
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      // The assignments key a rule reads: `<table>`, or `<table>.<role>`.
      fetchUserAssignments: (_: string, slug: string, role?: string) =>
        Effect.succeed(account.assignments?.[role === undefined ? slug : `${slug}.${role}`] ?? []),
      fetchUserAccessRoles: () => Effect.succeed([]),
      fetchUserListHolders: (input: { readonly userIds: readonly string[] }) =>
        Effect.succeed(
          Object.entries(CREWS)
            .filter(([, crew]) => crew.some((id) => input.userIds.includes(id)))
            .map(([id]) => Number(id))
        ),
      fetchManyToManyHolders: (input: { readonly relatedIds: readonly string[] }) =>
        Effect.succeed(
          Object.entries(LINKS)
            .filter(([, related]) => related.some((id) => input.relatedIds.includes(id)))
            .map(([id]) => Number(id))
        ),
    } as unknown as DataSourceRepository['Service'])
  )

const decisions = async (t: Table, account: Account, row: Row) => {
  const caller = apiCallerOf(account)
  const guard = await Effect.runPromise(
    buildRowLevelGuardContext({ userId: caller.userId }, caller, t, appOf(t)).pipe(
      Effect.provide(membershipPorts(account)),
      withinReach(NEUTRAL_REACH)
    )
  )
  const filter = buildListFilter(t, guard, undefined, undefined)
  const list =
    filter !== 'empty' &&
    filter !== 'reject' &&
    (filter?.and ?? []).every((node) => sqlMatches(node, readStoredValues(t, row)))
  return { single: readRuleAdmits(guard, t)?.(row) ?? true, list }
}

describe('a contains rule: the single read agrees with the list', () => {
  const MEMBERSHIP_CASES = [
    { name: 'a literal its links hold, among others', value: 5, row: { id: 1 }, reads: true },
    { name: 'a literal its links do not hold', value: 5, row: { id: 2 }, reads: false },
    {
      name: 'a list, one of whose values its links hold',
      value: '$currentUser.assignments.clients',
      assignments: ['3', '9'],
      row: { id: 2 },
      reads: true,
    },
    {
      name: 'a list none of whose values its links hold',
      value: '$currentUser.assignments.clients',
      assignments: ['9'],
      row: { id: 1 },
      reads: false,
    },
    {
      name: 'an empty list',
      value: '$currentUser.assignments.clients',
      assignments: [],
      row: { id: 1 },
      reads: false,
    },
  ] as const

  test.each(MEMBERSHIP_CASES.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const account: Account = {
      ...ana,
      assignments: { clients: 'assignments' in c ? c.assignments : [] },
    }
    expect(await decisions(labelled(c.value), account, c.row)).toEqual({
      single: c.reads,
      list: c.reads,
    })
  })
})

describe('a contains rule on a user field holding several people: the single read agrees with the list', () => {
  const crewed = table('jobs', {
    fields: [text(1, 'title'), { id: 2, name: 'crew', type: 'user', allowMultiple: true }],
    permissions: { read: ['member'] },
    ...rule({ field: 'crew', operator: 'contains', value: '$currentUser.id' }),
  })

  test.each([
    ['a job whose crew lists her among others', { id: 1 }, true],
    ['a job whose crew does not list her', { id: 2 }, false],
  ] as const)('%s', async (_name, row, reads) => {
    expect(await decisions(crewed, ana, row)).toEqual({ single: reads, list: reads })
  })
})

describe('an assignments rule kept to one grant role: the single read agrees with the list', () => {
  const managed = table('projects', {
    fields: [text(1, 'title')],
    permissions: { read: ['member'] },
    ...rule({ field: 'id', operator: 'in', value: '$currentUser.assignments.clients.manager' }),
  })

  test.each([
    ['a record granted under that role', { 'clients.manager': ['3'] }, true],
    ['a record granted under another role only', { clients: ['3'] }, false],
  ] as const)('%s', async (_name, assignments, reads) => {
    expect(await decisions(managed, { ...ana, assignments }, { id: 3 })).toEqual({
      single: reads,
      list: reads,
    })
  })
})
