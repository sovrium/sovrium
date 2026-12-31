/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import {
  CALLER_FACT_KINDS,
  CallerFactsMemo,
  type CallerFact,
} from '@/application/ports/services/identity-stamp'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  fingerprintFactsOf,
  fingerprintNeedsOf,
  permissionFingerprintOf,
} from './permission-fingerprint'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** What the database says of the caller; a test changes it between two requests. */
interface Stored {
  readonly accessRoles: readonly string[]
  readonly email: string
  readonly attributes: Readonly<Record<string, unknown>>
  readonly assignments: readonly string[]
}

const STORED: Stored = {
  accessRoles: ['client'],
  email: 'theo@example.com',
  attributes: { region: 'north' },
  assignments: ['p1', 'p2'],
}

/** An app whose rules read every fact about the caller. */
const RULED_APP = {
  name: 'scoped',
  auth: { attributes: [{ name: 'region', type: 'text' }] },
  tables: [
    {
      name: 'projects',
      fields: [{ name: 'owner_email', type: 'email' }],
      rowLevelPermissions: {
        read: {
          when: {
            operator: 'or',
            conditions: [
              { field: 'id', operator: 'in', value: '$currentUser.assignments.projects' },
              { field: 'owner_email', operator: 'eq', value: '$currentUser.email' },
              { field: 'region', operator: 'eq', value: '$currentUser.attributes.region' },
            ],
          },
        },
      },
    },
  ],
} as unknown as App

/** An app whose `projects` rows are opened by record grants, with no row-level rule. */
const GRANTED_APP = {
  name: 'granted',
  auth: { roles: [{ name: 'client' }], scopeTables: ['projects'] },
  tables: [{ name: 'projects', fields: [{ name: 'title', type: 'single-line-text' }] }],
} as unknown as App

/** An app whose rule names the caller's address in its object spelling. */
const TYPED_ADDRESS_APP = {
  name: 'typed',
  tables: [
    {
      name: 'notes',
      fields: [{ name: 'owner', type: 'single-line-text' }],
      rowLevelPermissions: {
        read: {
          when: {
            field: 'owner',
            operator: 'eq',
            value: { kind: 'currentUser', path: { kind: 'scalar', name: 'email' } },
          },
        },
      },
    },
  ],
} as unknown as App

/** An app no rule of which reads anything about the caller. */
const PLAIN_APP = {
  name: 'plain',
  tables: [{ name: 'deals', fields: [{ name: 'value', type: 'decimal' }] }],
} as unknown as App

const run = <A>(
  effect: Effect.Effect<A, never, AuthRepository | DataSourceRepository | OrganizationBoundary>,
  stored: Stored,
  reach: OrganizationReach = NEUTRAL_REACH
) => {
  const reads: string[] = []
  const note = <T>(what: string, value: T) =>
    Effect.sync(() => {
      reads.push(what)
      return value
    })
  const provided = effect.pipe(
    withinReach(reach),
    Effect.provideService(AuthRepository, {
      findUserEmailById: () => note('email', stored.email),
      findUserAttributesById: () => note('attributes', stored.attributes),
    } as unknown as AuthRepository['Service']),
    Effect.provideService(DataSourceRepository, {
      fetchUserAccessRoles: () => note('accessRoles', stored.accessRoles),
      fetchUserAssignments: () => note('assignments', stored.assignments),
    } as unknown as DataSourceRepository['Service'])
  )
  return Effect.runPromise(provided).then((value) => ({ value, reads }))
}

const THEO = { userId: 'u-theo', role: 'member', groups: ['sales'] }

const fingerprint = async (app: App, caller = THEO, stored = STORED): Promise<string> =>
  (await run(permissionFingerprintOf(caller, fingerprintNeedsOf(app)), stored)).value

describe('the fingerprint’s inputs', () => {
  test('one input per kind of fact the evaluator may read about a caller', async () => {
    const { value } = await run(fingerprintFactsOf(THEO, fingerprintNeedsOf(RULED_APP)), STORED)
    expect(Object.keys(value).toSorted()).toEqual([...CALLER_FACT_KINDS].toSorted())
  })

  test('each fact is read through the evaluator’s own reader when a rule of the app can read it', async () => {
    const { value, reads } = await run(
      fingerprintFactsOf(THEO, fingerprintNeedsOf(RULED_APP)),
      STORED
    )
    expect(reads.toSorted()).toEqual(['accessRoles', 'assignments', 'attributes', 'email'])
    expect(value).toEqual({
      role: 'member',
      groups: ['sales'],
      accessRoles: ['client'],
      email: 'theo@example.com',
      attributes: { region: 'north' },
      assignments: [['projects', ['p1', 'p2']]],
      organization: 'neutral',
    })
  })

  test('nothing is read about a caller on an app whose config reads nothing of her', async () => {
    const { reads } = await run(
      permissionFingerprintOf(THEO, fingerprintNeedsOf(PLAIN_APP)),
      STORED
    )
    expect(reads).toEqual([])
  })

  test('the organisation she works in and her role there each change it', async () => {
    const tenants = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }
    const inside = (id: string, role: 'owner' | 'member') =>
      reachOfOrganization(tenants, { id, holder: { userId: THEO.userId, role } })
    const answers = await Promise.all(
      [inside('org-a', 'member'), inside('org-b', 'member'), inside('org-a', 'owner')].map(
        (reach) =>
          run(permissionFingerprintOf(THEO, fingerprintNeedsOf(PLAIN_APP)), STORED, reach).then(
            ({ value }) => value
          )
      )
    )
    expect(new Set(answers).size).toBe(3)
  })

  test('nothing is read about a visitor', async () => {
    const { reads } = await run(
      permissionFingerprintOf(
        { userId: GUEST_USER_ID, role: 'guest', groups: [] },
        fingerprintNeedsOf(RULED_APP)
      ),
      STORED
    )
    expect(reads).toEqual([])
  })
})

/** Theo's fingerprint on the granted app while his record grants cannot be read. */
const unread = () =>
  Effect.runPromise(
    permissionFingerprintOf(THEO, fingerprintNeedsOf(GRANTED_APP)).pipe(
      Effect.provideService(AuthRepository, {} as unknown as AuthRepository['Service']),
      Effect.provideService(DataSourceRepository, {
        fetchUserAccessRoles: () => Effect.succeed(['client']),
        fetchUserAssignments: () => Effect.fail({ _tag: 'DataSourceDatabaseError' }),
      } as unknown as DataSourceRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('permissionFingerprintOf', () => {
  test('the same caller with the same facts has the same fingerprint', async () => {
    expect(await fingerprint(RULED_APP)).toBe(await fingerprint(RULED_APP))
  })

  test('each fact that changes, changes it', async () => {
    const base = await fingerprint(RULED_APP)
    const changed = [
      await fingerprint(RULED_APP, { ...THEO, role: 'viewer' }),
      await fingerprint(RULED_APP, { ...THEO, groups: [] }),
      await fingerprint(RULED_APP, { ...THEO, userId: 'u-ines' }),
      await fingerprint(RULED_APP, THEO, { ...STORED, accessRoles: [] }),
      await fingerprint(RULED_APP, THEO, { ...STORED, email: 'theo@other.example' }),
      await fingerprint(RULED_APP, THEO, { ...STORED, attributes: { region: 'south' } }),
      await fingerprint(RULED_APP, THEO, { ...STORED, assignments: ['p1'] }),
      await fingerprint(RULED_APP, { ...THEO, request: ['lang:fr'] } as never),
    ]
    expect(new Set([base, ...changed]).size).toBe(changed.length + 1)
  })

  test('a record grant narrowed on a table her grants open changes it', async () => {
    const base = await fingerprint(GRANTED_APP)
    expect(await fingerprint(GRANTED_APP)).toBe(base)
    expect(await fingerprint(GRANTED_APP, THEO, { ...STORED, assignments: ['p1'] })).not.toBe(base)
    expect(await fingerprint(GRANTED_APP, THEO, { ...STORED, accessRoles: [] })).not.toBe(base)
  })

  test('a grant that cannot be read shares no fingerprint, even with itself', async () => {
    expect(await unread()).not.toBe(await unread())
  })

  test('her address changes it when a rule names it in its object spelling', async () => {
    expect(fingerprintNeedsOf(TYPED_ADDRESS_APP).email).toBe(true)
    const base = await fingerprint(TYPED_ADDRESS_APP)
    const moved = await fingerprint(TYPED_ADDRESS_APP, THEO, {
      ...STORED,
      email: 'theo@other.example',
    })
    expect(moved).not.toBe(base)
  })

  test('the order groups and assignments are read in does not change it', async () => {
    const one = await fingerprint(RULED_APP, { ...THEO, groups: ['a', 'b'] }, STORED)
    const other = await fingerprint(
      RULED_APP,
      { ...THEO, groups: ['b', 'a'] },
      { ...STORED, assignments: ['p2', 'p1'] }
    )
    expect(other).toBe(one)
  })

  test('a visitor never shares a fingerprint with an account, whatever her role is called', async () => {
    const visitor = await fingerprint(PLAIN_APP, {
      userId: GUEST_USER_ID,
      role: 'member',
      groups: ['sales'],
    })
    expect(visitor).not.toBe(await fingerprint(PLAIN_APP))
  })
})

const factKeyOf = (fact: CallerFact) => (fact.kind === 'assignments' ? fact.scope : fact.kind)

/** A request's memory that keeps the first reading of each fact, and lists what it was asked. */
const memory = () => {
  const asked: string[] = []
  const known = new Map<string, unknown>()
  const facts: CallerFactsMemo['Service'] = {
    remember: (fact, _userId, read) =>
      Effect.suspend(() => {
        const key = factKeyOf(fact)
        asked.push(key)
        return known.has(key)
          ? Effect.succeed(known.get(key) as Effect.Success<typeof read>)
          : Effect.tap(read, (value) => Effect.sync(() => known.set(key, value)))
      }),
  }
  return { asked, facts }
}

describe('her record grants, read once for a request', () => {
  test('her fingerprint and her row admission ask the request for the same grant', async () => {
    const { asked, facts } = memory()
    const both = Effect.gen(function* () {
      const text = yield* permissionFingerprintOf(THEO, fingerprintNeedsOf(GRANTED_APP))
      const rows = yield* readerRowsOf(GRANTED_APP, 'projects', {
        session: { userId: THEO.userId },
        role: THEO.role,
        groups: THEO.groups,
      } as never)
      return { text, rows }
    }).pipe(Effect.provideService(CallerFactsMemo, facts))
    const { value, reads } = await run(both, STORED)
    const grants = STORED.accessRoles.map((role) => JSON.stringify(['projects', role]))
    // Each grant is asked twice, by the fingerprint then by the admission, and read once.
    expect(asked.filter((key) => grants.includes(key)).toSorted()).toEqual(
      [...grants, ...grants].toSorted()
    )
    expect(reads.filter((what) => what === 'assignments')).toHaveLength(grants.length)
    expect([...value.rows.grants.keys()].toSorted()).toEqual(STORED.assignments.toSorted())
    expect(value.text).toContain(JSON.stringify(STORED.assignments.toSorted()))
  })
})
