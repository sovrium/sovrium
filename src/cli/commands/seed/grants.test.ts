/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { checkSeedGrants, combinedGrants, grantsInScope } from './grants'
import type { SeedPlan } from '@/application/use-cases/seed/seed-plan'
import type { App } from '@/domain/models/app'
import type { SeedAccount } from '@/domain/models/seed'

const app = {
  name: 'portal',
  auth: { strategies: [], roles: [{ name: 'client' }], scopeTables: ['projects'] },
} as unknown as App

const plan = (order: readonly string[]): SeedPlan =>
  ({
    tables: [
      { name: 'projects', records: [{ key: 'refit' }, { key: 'lighting' }] },
      { name: 'clients', records: [{ key: 'quayside' }] },
    ],
    order,
  }) as unknown as SeedPlan

const nadia = (grant: { table: string; records: string[]; role: string }): SeedAccount =>
  ({
    email: 'nadia@quayside.example',
    name: 'Nadia',
    role: 'member',
    grants: [grant],
  }) as SeedAccount

describe('checkSeedGrants', () => {
  test('a grant over seeded keys of a scope table, under a declared role, passes', () => {
    const account = nadia({ table: 'projects', records: ['@projects.refit'], role: 'client' })
    expect(checkSeedGrants(app, plan(['projects']), [account])).toEqual([])
  })

  test('a key no seed file declares is refused, naming the account and the reference', () => {
    const account = nadia({ table: 'projects', records: ['@projects.refti'], role: 'client' })
    const [refusal] = checkSeedGrants(app, plan(['projects']), [account])
    expect(refusal).toContain('nadia@quayside.example')
    expect(refusal).toContain('@projects.refti')
  })

  test('a table outside the scope tables, or an undeclared role, is refused even out of scope', () => {
    const clients = nadia({ table: 'clients', records: ['@clients.quayside'], role: 'client' })
    const partner = nadia({ table: 'projects', records: ['@projects.refit'], role: 'partner' })
    expect(checkSeedGrants(app, plan([]), [clients])[0]).toContain('clients')
    expect(checkSeedGrants(app, plan([]), [partner])[0]).toContain('partner')
  })

  test('a grant over a table this run does not seed is neither checked for keys nor written', () => {
    const account = nadia({ table: 'projects', records: ['@projects.refti'], role: 'client' })
    expect(checkSeedGrants(app, plan(['notes']), [account])).toEqual([])
    expect(grantsInScope(plan(['notes']), [account])).toEqual([])
    expect(grantsInScope(plan(['projects']), [account])).toHaveLength(1)
  })
})

const entry = (email: string, table: string, role: string, records: string[]) => ({
  email,
  grant: { table, role, records },
})

describe('combinedGrants', () => {
  test('entries of one account sharing a table and role become one grant over the union', () => {
    const combined = combinedGrants([
      entry('nadia@quayside.example', 'projects', 'client', ['@projects.refit']),
      entry('Nadia@Quayside.example', 'projects', 'client', [
        '@projects.lighting',
        '@projects.refit',
      ]),
    ])
    expect(combined).toEqual([
      entry('nadia@quayside.example', 'projects', 'client', [
        '@projects.refit',
        '@projects.lighting',
      ]),
    ])
  })

  test('a different role, table or account keeps its own grant, in first-listed order', () => {
    const entries = [
      entry('nadia@quayside.example', 'projects', 'client', ['@projects.refit']),
      entry('nadia@quayside.example', 'projects', 'partner', ['@projects.refit']),
      entry('omar@quayside.example', 'projects', 'client', ['@projects.refit']),
      entry('nadia@quayside.example', 'clients', 'client', ['@clients.quayside']),
    ]
    expect(combinedGrants(entries)).toEqual(entries)
  })
})
