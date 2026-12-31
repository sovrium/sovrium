/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  admitsCustomers,
  belongsToOrganizations,
  customersRead,
  isOrganizationReference,
  lastOwnerRemovalMessage,
  ORGANIZATION_ROLE_REFERENCES,
  referencesHeldAs,
  servesOrganizations,
  staffProveThemselves,
  standsAsStaff,
} from './organizations-service'

const app = {
  auth: {
    roles: [{ name: 'support', level: 10 }],
    organizations: { sharedTables: ['price_book'] },
  },
}

describe('organisation vocabulary', () => {
  test('the refusal of a last owner names each organisation she would leave without one', () => {
    expect(lastOwnerRemovalMessage(['Atelier Nord', 'Studio Sud'])).toBe(
      "This account is the last owner of 'Atelier Nord', 'Studio Sud'. Name another owner there, or close it, first."
    )
  })

  test('two entries name an organisation role; a group and an app role do not', () => {
    expect(ORGANIZATION_ROLE_REFERENCES).toEqual(['organization:owner', 'organization:member'])
    expect(isOrganizationReference('organization:owner')).toBe(true)
    expect(isOrganizationReference('group:owners')).toBe(false)
    expect(isOrganizationReference('owner')).toBe(false)
  })

  test('an owner satisfies what is asked of a member, and a member no more than that', () => {
    expect(referencesHeldAs('owner')).toEqual(['organization:owner', 'organization:member'])
    expect(referencesHeldAs('member')).toEqual(['organization:member'])
  })

  test('every table belongs to organisations unless it is shared', () => {
    expect(servesOrganizations(app)).toBe(true)
    expect(belongsToOrganizations(app, 'invoices')).toBe(true)
    expect(belongsToOrganizations(app, 'price_book')).toBe(false)
  })

  test('an app without the block separates nothing', () => {
    expect(servesOrganizations({ auth: {} })).toBe(false)
    expect(belongsToOrganizations({}, 'invoices')).toBe(false)
  })
})

describe('admitsCustomers', () => {
  test('an admin role alone is staff', () => {
    expect(admitsCustomers(app, ['admin'])).toBe(false)
    expect(admitsCustomers(app, undefined)).toBe(false)
  })

  test('an open grant, another role, a group or an organisation role is not', () => {
    for (const grant of ['all', 'authenticated', ['member'], ['admin', 'group:sales']]) {
      expect(admitsCustomers(app, grant)).toBe(true)
    }
    expect(admitsCustomers(app, ['organization:owner'])).toBe(true)
  })
})

/** An app declaring `auth`, passkeys included. */
const appOf = (auth: object) => ({ auth }) as Parameters<typeof staffProveThemselves>[0]

describe('staffProveThemselves', () => {
  test('is so of an app serving organisations that asks administrators for a passkey, and of no other', () => {
    const passkeys = { requireForAdmin: true }
    expect(staffProveThemselves(appOf({ organizations: {}, passkeys }))).toBe(true)
    expect(staffProveThemselves(appOf({ organizations: {}, passkeys: true }))).toBe(false)
    expect(staffProveThemselves(appOf({ organizations: {} }))).toBe(false)
    expect(staffProveThemselves(appOf({ passkeys }))).toBe(false)
  })
})

describe('standsAsStaff', () => {
  const asking = { auth: { ...app.auth, passkeys: { requireForAdmin: true } } }
  const offering = { auth: { ...app.auth, passkeys: true } }

  test('an administrator is staff however she signed in, until the app asks for a passkey', () => {
    for (const method of ['password', 'passkey', null, undefined]) {
      expect(standsAsStaff(app, 'admin', method)).toBe(true)
    }
    expect(standsAsStaff(offering, 'admin', 'password')).toBe(true)
  })

  test('where the app asks for one, only a passkey or the desktop app makes her staff', () => {
    expect(standsAsStaff(asking, 'admin', 'passkey')).toBe(true)
    expect(standsAsStaff(asking, 'admin', 'desktop')).toBe(true)
    for (const method of ['password', null, undefined]) {
      expect(standsAsStaff(asking, 'admin', method)).toBe(false)
    }
  })

  test('a passkey makes nobody else staff', () => {
    expect(standsAsStaff(app, 'member', 'passkey')).toBe(false)
    expect(standsAsStaff(asking, 'support', 'passkey')).toBe(false)
  })
})

describe('customersRead', () => {
  test('reads the grant a table inherits', () => {
    const plans = { name: 'plans', permissions: { read: 'authenticated' as const } }
    const prices = { name: 'prices', permissions: { inherit: 'plans' } }
    const intake = { name: 'intake', permissions: { read: ['admin'] } }
    const scope = { ...app, tables: [plans, prices, intake] }
    expect(customersRead(scope, plans)).toBe(true)
    expect(customersRead(scope, prices)).toBe(true)
    expect(customersRead(scope, intake)).toBe(false)
  })
})
