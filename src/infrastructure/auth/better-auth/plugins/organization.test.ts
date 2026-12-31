/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildOrganizationPlugin,
  closedOrganizationPaths,
  ORGANIZATION_MEMBERSHIP_LIMIT,
} from './organization'
import type { Auth } from '@/domain/models/app/auth'

const ONE_ORGANIZATION: Auth = { strategies: [{ type: 'emailAndPassword' }] }
const MANY_ORGANIZATIONS: Auth = { ...ONE_ORGANIZATION, organizations: {} }

/** The options the organisation plugin was built with. */
const optionsOf = (plugins: ReturnType<typeof buildOrganizationPlugin>) =>
  (plugins[0] as unknown as { readonly options: Readonly<Record<string, unknown>> }).options

describe('buildOrganizationPlugin', () => {
  test('builds nothing for an app without auth', () => {
    expect(buildOrganizationPlugin(undefined)).toEqual([])
  })

  test('sets the membership limit explicitly, never leaving the library default of 100', () => {
    const { membershipLimit } = optionsOf(
      buildOrganizationPlugin({ strategies: [{ type: 'emailAndPassword' }] })
    )
    expect(membershipLimit).toBe(ORGANIZATION_MEMBERSHIP_LIMIT)
  })

  test('the limit caps no app: an organisation of any size admits one more member', () => {
    expect(ORGANIZATION_MEMBERSHIP_LIMIT()).toBe(Number.MAX_SAFE_INTEGER)
    expect(ORGANIZATION_MEMBERSHIP_LIMIT()).toBeGreaterThan(1_000_000)
  })

  test('customer organisations keep two roles, no run-time role, no default team, no deletion', () => {
    const options = optionsOf(buildOrganizationPlugin(MANY_ORGANIZATIONS))
    expect(Object.keys(options['roles'] as object).toSorted()).toEqual(['member', 'owner'])
    expect(options['dynamicAccessControl']).toEqual({ enabled: false })
    expect(options['disableOrganizationDeletion']).toBe(true)
    expect(options['teams']).toMatchObject({ enabled: true, defaultTeam: { enabled: false } })
    expect(options['allowUserToCreateOrganization']).toBe(false)
  })

  test('an app without them is built as before', () => {
    const options = optionsOf(buildOrganizationPlugin(ONE_ORGANIZATION))
    expect(options['teams']).toEqual({ enabled: true, allowRemovingAllTeams: true })
    for (const added of ['roles', 'dynamicAccessControl', 'disableOrganizationDeletion']) {
      expect(options).not.toHaveProperty(added)
    }
  })
})

describe('closedOrganizationPaths', () => {
  test('closes nothing for an app without customer organisations', () => {
    expect(closedOrganizationPaths(undefined)).toEqual([])
    expect(closedOrganizationPaths(ONE_ORGANIZATION)).toEqual([])
  })

  test('closes every route the installed plugin serves, teams included', () => {
    const closed = closedOrganizationPaths(MANY_ORGANIZATIONS)
    expect(closed.length).toBeGreaterThan(25)
    expect(closed).toContain('/organization/create')
    expect(closed).toContain('/organization/set-active')
    expect(closed).toContain('/organization/add-team-member')
    expect(closed.every((path) => path.startsWith('/organization/'))).toBe(true)
  })
})
