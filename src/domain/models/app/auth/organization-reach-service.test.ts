/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  callerOfSession,
  isHeldByCredential,
  isHeldToOrganization,
  isStaffAmongCustomers,
  NEUTRAL_REACH,
  mayCreateIn,
  mayDeleteIn,
  mayWriteBeside,
  organizationReferencesOf,
  organizationShownOn,
  organizationTablesOf,
  reachKeyOf,
  reachOfCaller,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfSession,
  reachOfStaff,
  readsFiledUnder,
} from './organization-reach-service'

const tables = [{ name: 'Projects' }, { name: 'plans' }]

describe('organizationTablesOf', () => {
  test('names every table but the shared ones, with its stored-rows relation', () => {
    const app = { auth: { organizations: { sharedTables: ['plans'] } }, tables }

    expect([...organizationTablesOf(app)]).toEqual(['projects', 'projects_base'])
  })

  test('answers the same set for the same app', () => {
    const app = { auth: { organizations: {} }, tables }

    expect(organizationTablesOf(app)).toBe(organizationTablesOf(app))
  })

  test('names nothing in an app declaring no organisation', () => {
    expect(organizationTablesOf({ auth: {}, tables }).size).toBe(0)
  })
})

describe('the reaches', () => {
  const app = { auth: { organizations: {} }, tables }
  const without = { auth: {}, tables }

  test('are all neutral in an app declaring no organisation', () => {
    const reaches = [
      reachOfOrganization(without, { id: 'a', holder: { userId: 'u', role: 'owner' } }),
      reachOfNobody(without),
      reachOfStaff(without),
      reachOfInstanceJob(without),
      reachOfNobody({}),
    ]

    expect(reaches.map((reach) => reach.kind)).toEqual(reaches.map(() => 'neutral'))
  })

  test('are never neutral in an app declaring organisations', () => {
    const reaches = [
      reachOfOrganization(app, { id: 'a', holder: { userId: 'u', role: 'member' } }),
      reachOfNobody(app),
      reachOfStaff(app),
      reachOfInstanceJob(app),
    ]

    expect(reaches.map((reach) => reach.kind)).toEqual(['one', 'none', 'staff', 'job'])
  })

  test('an owner holds what a member holds, and staff hold neither', () => {
    expect(
      organizationReferencesOf(
        reachOfOrganization(app, { id: 'a', holder: { userId: 'u', role: 'owner' } }),
        'u'
      )
    ).toEqual(['organization:owner', 'organization:member'])
    expect(
      organizationReferencesOf(
        reachOfOrganization(app, { id: 'a', holder: { userId: 'u', role: 'member' } }),
        'u'
      )
    ).toEqual(['organization:member'])
    expect(organizationReferencesOf(reachOfStaff(app), 'u')).toEqual([])
  })

  test('nobody but the person it was resolved for holds a role through it', () => {
    const reach = reachOfOrganization(app, { id: 'a', holder: { userId: 'u', role: 'owner' } })

    expect(organizationReferencesOf(reach, 'someone-else')).toEqual([])
  })

  test('two organisations, and two roles in one, never share a key', () => {
    const keys = [
      reachOfOrganization(app, { id: 'a', holder: { userId: 'u', role: 'owner' } }),
      reachOfOrganization(app, { id: 'a', holder: { userId: 'u', role: 'member' } }),
      reachOfOrganization(app, { id: 'b', holder: { userId: 'u', role: 'owner' } }),
      reachOfStaff(app),
      reachOfNobody(app),
    ].map(reachKeyOf)

    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('reachOfCaller', () => {
  const app = { auth: { organizations: {} }, tables }
  const member = { kind: 'one', id: 'a', role: 'member' } as const
  const administrator = { userId: 'u', isAdministrator: true }
  const person = { userId: 'u', isAdministrator: false }

  test('an administrator who belongs to one works in it, and reads all of them in the console', () => {
    const caller = { ...administrator, standing: member }

    expect(reachOfCaller(app, caller, 'app')).toMatchObject({ kind: 'one', organizationId: 'a' })
    expect(reachOfCaller(app, caller, 'console').kind).toBe('staff')
  })

  test('her key naming one works there in the console too', () => {
    const key = { ...administrator, standing: member, heldToOrganization: true }

    expect(reachOfCaller(app, key, 'console')).toMatchObject({ kind: 'one', organizationId: 'a' })
  })

  test('an administrator who belongs to none reads all of them in both', () => {
    const caller = { ...administrator, standing: { kind: 'staff' } as const }

    expect(reachOfCaller(app, caller, 'app').kind).toBe('staff')
    expect(reachOfCaller(app, caller, 'console').kind).toBe('staff')
  })

  test('a visitor and a person of no organisation reach nothing, wherever they ask from', () => {
    const nobody = { ...person, standing: { kind: 'none' } as const }

    expect(reachOfCaller(app, undefined, 'app').kind).toBe('none')
    expect(reachOfCaller(app, nobody, 'app').kind).toBe('none')
    expect(reachOfCaller(app, nobody, 'console').kind).toBe('none')
    expect(reachOfCaller(app, person, 'app').kind).toBe('none')
  })

  test('an app declaring no organisation is neutral for everyone', () => {
    expect(reachOfCaller({ tables }, administrator, 'console').kind).toBe('neutral')
    expect(reachOfCaller({ tables }, undefined, 'app').kind).toBe('neutral')
  })
})

const isHeld = (session: Parameters<typeof callerOfSession>[1]): boolean =>
  isHeldByCredential(callerOfSession('u', session))

describe('a caller as her session presents her', () => {
  test('works where she chose, and her key where it says', () => {
    const chosen = { activeOrganizationId: 'a' }

    expect(callerOfSession('u', chosen)).toEqual({
      userId: 'u',
      activeOrganizationId: 'a',
      byKey: false,
    })
    expect(callerOfSession('u', { ...chosen, apiKeyScope: { organization: 'b' } })).toEqual({
      userId: 'u',
      activeOrganizationId: 'b',
      byKey: true,
    })
  })

  test('says how her session was opened, which her key says nothing of', () => {
    const opened = { activeOrganizationId: 'a', signInMethod: 'passkey' }

    expect(callerOfSession('u', opened).signInMethod).toBe('passkey')
    expect(callerOfSession('u', { ...opened, apiKeyScope: {} }).signInMethod).toBeUndefined()
  })

  test('is held to an organisation by a key naming it, and by nothing else', () => {
    expect(isHeld({ apiKeyScope: { organization: 'a' } })).toBe(true)
    expect(isHeld({ apiKeyScope: {} })).toBe(false)
    expect(isHeld({ activeOrganizationId: 'a' })).toBe(false)
    expect(isHeld({ activeOrganizationId: null })).toBe(false)
  })
})

describe('creating and deleting a record', () => {
  const desk = {
    auth: { organizations: { table: 'Customers', sharedTables: ['plans'] } },
    tables: [{ name: 'Customers' }, { name: 'invoices' }, { name: 'plans' }],
  }
  const hers = reachOfOrganization(desk, { id: 'org-a' })
  const elsewhere = [reachOfStaff(desk), reachOfInstanceJob(desk), reachOfNobody(desk)]

  test('a record is created in one organisation, or on a shared table', () => {
    expect(mayCreateIn(hers, 'invoices')).toBe(true)
    for (const reach of elsewhere) {
      expect(mayCreateIn(reach, 'invoices')).toBe(false)
      expect(mayCreateIn(reach, 'plans')).toBe(true)
    }
  })

  test('the record describing an organisation is created with it alone, and never deleted on its own', () => {
    expect(
      mayCreateIn(reachOfOrganization(desk, { id: 'org-a', opening: true }), 'Customers')
    ).toBe(true)
    for (const reach of [hers, ...elsewhere]) {
      expect(mayCreateIn(reach, 'Customers')).toBe(false)
      expect(mayDeleteIn(reach, 'Customers')).toBe(false)
      expect(mayDeleteIn(reach, 'invoices')).toBe(true)
    }
  })

  test('nothing is refused in an app declaring no organisation', () => {
    expect(mayCreateIn(NEUTRAL_REACH, 'Customers')).toBe(true)
    expect(mayDeleteIn(NEUTRAL_REACH, 'Customers')).toBe(true)
  })
})

describe('mayWriteBeside', () => {
  const app = { auth: { organizations: { sharedTables: ['plans'] } }, tables }

  test('staff, a job and nobody add nothing about a customer record, and may on a shared one', () => {
    for (const reach of [reachOfStaff(app), reachOfInstanceJob(app), reachOfNobody(app)]) {
      expect(mayWriteBeside(reach, 'Projects')).toBe(false)
      expect(mayWriteBeside(reach, 'plans')).toBe(true)
    }
  })

  test('someone of an organisation does, as does anyone in an app declaring none', () => {
    expect(mayWriteBeside(reachOfOrganization(app, { id: 'org-a' }), 'Projects')).toBe(true)
    expect(mayWriteBeside(NEUTRAL_REACH, 'Projects')).toBe(true)
  })
})

describe('organizationShownOn', () => {
  const app = {
    auth: { organizations: { sharedTables: ['plans'] } },
    tables: [{ name: 'invoices' }, { name: 'plans' }],
  }
  const stored = { id: 1, organization_id: 'org-a' }

  test('staff and an instance job are told whose each record is', () => {
    expect(organizationShownOn(reachOfStaff(app), 'invoices', stored)).toEqual({
      organization: 'org-a',
    })
    expect(organizationShownOn(reachOfInstanceJob(app), 'invoices', stored)).toEqual({
      organization: 'org-a',
    })
  })

  test('a customer is not, and neither is anyone on a shared table or in an app serving none', () => {
    expect(
      organizationShownOn(reachOfOrganization(app, { id: 'org-a' }), 'invoices', stored)
    ).toEqual({})
    expect(organizationShownOn(reachOfStaff(app), 'plans', stored)).toEqual({})
    expect(organizationShownOn(NEUTRAL_REACH, 'invoices', stored)).toEqual({})
  })
})

describe('isStaffAmongCustomers', () => {
  const app = {
    auth: { organizations: { sharedTables: ['plans'] } },
    tables: [{ name: 'invoices' }, { name: 'plans' }],
  }

  test('is staff on a table of customers, and nobody else anywhere', () => {
    expect(isStaffAmongCustomers(reachOfStaff(app), 'invoices')).toBe(true)
    expect(isStaffAmongCustomers(reachOfStaff(app), 'plans')).toBe(false)
    expect(isStaffAmongCustomers(reachOfInstanceJob(app), 'invoices')).toBe(false)
    expect(isStaffAmongCustomers(reachOfOrganization(app, { id: 'org-a' }), 'invoices')).toBe(false)
    expect(isStaffAmongCustomers(NEUTRAL_REACH, 'invoices')).toBe(false)
    expect(isStaffAmongCustomers(undefined, 'invoices')).toBe(false)
  })
})

describe('readsFiledUnder', () => {
  const app = { auth: { organizations: {} }, tables: [{ name: 'invoices' }] }

  test('a customer reads what is filed under her organisation alone', () => {
    const hers = reachOfOrganization(app, { id: 'org-a' })
    expect(readsFiledUnder(hers, 'org-a')).toBe(true)
    expect(readsFiledUnder(hers, 'org-b')).toBe(false)
    expect(readsFiledUnder(hers, undefined)).toBe(false)
  })

  test('staff, and anyone in an app serving none, read it all; somebody in none reads nothing', () => {
    expect(readsFiledUnder(reachOfStaff(app), 'org-b')).toBe(true)
    expect(readsFiledUnder(NEUTRAL_REACH, undefined)).toBe(true)
    expect(readsFiledUnder(reachOfNobody(app), undefined)).toBe(false)
  })
})

describe('isHeldToOrganization', () => {
  const app = { auth: { organizations: {} } }

  test('is so of a caller of one organisation or of none, and of nobody else', () => {
    expect(isHeldToOrganization(reachOfOrganization(app, { id: 'org-a' }))).toBe(true)
    expect(isHeldToOrganization(reachOfNobody(app))).toBe(true)
    expect(isHeldToOrganization(reachOfStaff(app))).toBe(false)
    expect(isHeldToOrganization(reachOfInstanceJob(app))).toBe(false)
    expect(isHeldToOrganization(NEUTRAL_REACH)).toBe(false)
  })
})

describe('reachOfSession', () => {
  const app = { auth: { organizations: {} }, tables }
  const administrator = {
    userId: 'u',
    isUnrestricted: true,
    standing: { kind: 'one', id: 'a', role: 'member' } as const,
  }

  test('a console page is drawn from every organisation for an administrator signed in', () => {
    expect(reachOfSession(app, administrator, 'console').kind).toBe('staff')
  })

  test('and where administrators need a passkey, for one who signed in with hers', () => {
    const asking = {
      auth: { organizations: {}, passkeys: { requireForAdmin: true } },
      tables,
    }

    expect(reachOfSession(asking, administrator, 'console')).toMatchObject({
      kind: 'one',
      organizationId: 'a',
    })
    const proven = { ...administrator, signInMethod: 'passkey' }
    expect(reachOfSession(asking, proven, 'console').kind).toBe('staff')
  })

  test('and from one alone for her key naming it, which works there wherever it asks from', () => {
    const key = { ...administrator, heldToOrganization: true } as const

    expect(reachOfSession(app, key, 'console')).toEqual(reachOfSession(app, key, 'app'))
    expect(reachOfSession(app, key, 'console')).toMatchObject({ kind: 'one', organizationId: 'a' })
    expect(reachOfSession({ tables }, key, 'console').kind).toBe('neutral')
  })
})
