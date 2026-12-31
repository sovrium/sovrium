/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  keepNameablePeople,
  keepPeopleOfRecord,
  keepPeopleWrittenTo,
  refusePeopleOutside,
  type AlsoNameable,
} from './user-organization-check'
import type { App } from '@/domain/models/app'

/** Lena and Omar print for the first customer, Rita for the second, Staff for the shop. */
const COLLEAGUES = new Set(['lena', 'omar'])
const ROLES = new Map([
  ['rita', 'member'],
  ['staff', 'admin'],
])

const app = {
  name: 'print-shop',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    organizations: { sharedTables: ['requests'] },
  },
  tables: ['jobs', 'requests'].map((name, index) => ({
    id: index + 1,
    name,
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 2, name: 'handled_by', type: 'user' },
      { id: 3, name: 'crew', type: 'user', allowMultiple: true },
    ],
  })),
} as unknown as App

const FIRST = reachOfOrganization(app, { id: 'first' })

/** A store that counts the reads it answers. */
const store = (colleagues: ReadonlySet<string> = COLLEAGUES) => {
  const reads: string[] = []
  const service = {
    colleaguesAmong: (ids: readonly string[]) => {
      reads.push('colleagues')
      return Effect.succeed(new Set(ids.filter((id) => colleagues.has(id))))
    },
    getUserRoles: (ids: readonly string[]) => {
      reads.push('roles')
      return Effect.succeed(new Map([...ROLES].filter(([id]) => ids.includes(id))))
    },
  } as unknown as AuthRepository['Service']
  return { reads, service }
}

const write = (
  fields: Readonly<Record<string, unknown>>,
  options: {
    readonly reach?: OrganizationReach
    readonly tableName?: string
    readonly byPerson?: boolean
    readonly held?: Readonly<Record<string, unknown>>
    readonly also?: AlsoNameable
  } = {}
) => {
  const { reads, service } = store()
  const { reach = FIRST, tableName = 'jobs', byPerson = true, held, also } = options
  const answer = Effect.runSync(
    refusePeopleOutside({
      ...{ app, tableName, byPerson, userId: 'lena', also },
      writes: [{ fields, ...(held === undefined ? {} : { held: Effect.succeed(held) }) }],
    }).pipe(
      Effect.as('written'),
      Effect.catchTag('ForeignKeyViolationError', ({ message }) => Effect.succeed(message)),
      withinReach(reach),
      Effect.provideService(AuthRepository, service)
    )
  )
  return { answer, reads }
}

const REFUSED = 'referenced handled_by does not exist'

describe('refusePeopleOutside', () => {
  test('a person names herself and her colleagues', () => {
    expect(write({ handled_by: 'omar', crew: ['lena', 'omar'] }).answer).toBe('written')
  })

  test('somebody of another organisation is refused as an account nobody has', () => {
    expect(write({ handled_by: 'rita' }).answer).toBe(REFUSED)
    expect(write({ handled_by: 'nobody' }).answer).toBe(REFUSED)
    expect(write({ crew: ['omar', 'rita'] }).answer).toBe('referenced crew does not exist')
  })

  test('staff are named by the engine and on a shared table, not on her own records', () => {
    expect(write({ handled_by: 'staff' }).answer).toBe(REFUSED)
    expect(write({ handled_by: 'staff' }, { byPerson: false }).answer).toBe('written')
    expect(write({ handled_by: 'staff' }, { tableName: 'requests' }).answer).toBe('written')
    expect(write({ handled_by: 'rita' }, { byPerson: false }).answer).toBe(REFUSED)
    expect(write({ handled_by: 'rita' }, { tableName: 'requests' }).answer).toBe(REFUSED)
  })

  test('whoever the record already holds stays', () => {
    const held = { handled_by: 'rita', crew: ['rita'] }
    expect(write({ handled_by: 'rita', crew: ['rita', 'omar'] }, { held }).answer).toBe('written')
    expect(write({ handled_by: 'rita' }, { held: { handled_by: 'omar' } }).answer).toBe(REFUSED)
  })

  test('a person working in none names herself alone, and staff', () => {
    const none = { reach: reachOfNobody(app), tableName: 'requests' }
    expect(write({ handled_by: 'lena' }, none).answer).toBe('written')
    expect(write({ handled_by: 'staff' }, none).answer).toBe('written')
    expect(write({ handled_by: 'rita' }, none).answer).toBe(REFUSED)
  })

  test('a write names besides whom it is told it may, and staff only when told so', () => {
    const none = { reach: reachOfNobody(app) }
    const owner = { ...none, also: { people: ['rita'], staff: false } }
    expect(write({ handled_by: 'rita' }, none).answer).toBe(REFUSED)
    expect(write({ handled_by: 'rita' }, owner).answer).toBe('written')
    expect(write({ crew: ['lena', 'rita'] }, owner).answer).toBe('written')
    expect(write({ handled_by: 'staff' }, owner).answer).toBe(REFUSED)
    const byStaff = { ...none, also: { people: [], staff: true } }
    expect(write({ handled_by: 'staff' }, byStaff).answer).toBe('written')
    expect(write({ handled_by: 'rita' }, byStaff).answer).toBe(REFUSED)
  })

  test('nothing is read where nothing limits the caller, or nobody is named', () => {
    for (const reach of [NEUTRAL_REACH, reachOfInstanceJob(app)]) {
      expect(write({ handled_by: 'rita' }, { reach })).toEqual({ answer: 'written', reads: [] })
    }
    expect(write({ title: 'Poster' })).toEqual({ answer: 'written', reads: [] })
    expect(write({ handled_by: 'omar' }).reads).toEqual(['colleagues'])
  })
})

describe('keepNameablePeople', () => {
  test('a copy leaves out the people its writer may not name, and keeps the rest', () => {
    const rows = [{ title: 'Poster', handled_by: 'rita', crew: ['omar', 'rita'] }]
    const kept = Effect.runSync(
      keepNameablePeople({ app, tableName: 'jobs', userId: 'lena', byPerson: true, rows }).pipe(
        withinReach(FIRST),
        Effect.provideService(AuthRepository, store().service)
      )
    )
    expect(kept).toEqual([{ title: 'Poster', crew: ['omar'] }])
  })
})

describe('keepPeopleOfRecord', () => {
  const people = ['omar', 'rita', 'staff'].map((id) => ({ id }))
  const readers = (name: string, reach: OrganizationReach) =>
    Effect.runSync(
      keepPeopleOfRecord({ app, table: { name } }, people, (id) => ROLES.get(id) ?? 'member').pipe(
        withinReach(reach),
        Effect.provideService(AuthRepository, store().service)
      )
    ).map(({ id }) => id)

  test('a record of an organisation is read by its people and by staff', () => {
    expect(readers('jobs', FIRST)).toEqual(['omar', 'staff'])
  })

  test('a shared record, and an app without organisations, leave everybody', () => {
    expect(readers('requests', FIRST)).toEqual(['omar', 'rita', 'staff'])
    expect(readers('jobs', NEUTRAL_REACH)).toEqual(['omar', 'rita', 'staff'])
  })
})

describe('keepPeopleWrittenTo', () => {
  const NAMED = ['omar', 'rita', 'staff', 'nobody-has-this-id']
  const written = (
    reach: OrganizationReach,
    byPerson: boolean,
    { userId, staffAlone = false }: { readonly userId?: string; readonly staffAlone?: boolean } = {}
  ) => {
    // A repository answers no colleague to somebody working in no organisation.
    const { reads, service } = store(reach.kind === 'none' ? new Set() : COLLEAGUES)
    const kept = Effect.runSync(
      keepPeopleWrittenTo({ app, byPerson, userId, staffAlone }, [...NAMED, 'pia']).pipe(
        withinReach(reach),
        Effect.provideService(AuthRepository, service)
      )
    )
    return { kept, reads }
  }

  test('writes to the people of the organisation and to staff', () => {
    for (const byPerson of [true, false]) {
      expect(written(FIRST, byPerson)).toEqual({
        kept: ['omar', 'staff'],
        reads: ['colleagues', 'roles'],
      })
    }
  })

  test('writes to staff and to herself for somebody working in no organisation', () => {
    expect(written(reachOfNobody(app), true, { userId: 'pia' }).kept).toEqual(['staff', 'pia'])
  })

  test('writes to staff alone about a closed organisation, reading their roles only', () => {
    for (const reach of [FIRST, reachOfStaff(app)]) {
      expect(written(reach, false, { userId: 'pia', staffAlone: true })).toEqual({
        kept: ['staff'],
        reads: ['roles'],
      })
    }
  })

  test('writes to whom its author says, reading nothing, where nothing limits it', () => {
    for (const reach of [NEUTRAL_REACH, reachOfInstanceJob(app), reachOfNobody(app)]) {
      expect(written(reach, false)).toEqual({ kept: [...NAMED, 'pia'], reads: [] })
    }
  })
})
