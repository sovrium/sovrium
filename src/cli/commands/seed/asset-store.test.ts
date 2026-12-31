/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { seedAssetStore, uploadAsset, type SeedAssetStore } from './asset-store'
import type { StorageService } from '@/application/ports/services'
import type { App } from '@/domain/models/app'

const tables = [{ name: 'projects' }, { name: 'plans' }]
const agency = {
  name: 'agency',
  auth: { organizations: { sharedTables: ['plans'] } },
  tables,
} as unknown as App
const plain = { name: 'plain', tables } as unknown as App

const dir = mkdtempSync(join(tmpdir(), 'sovrium-seed-assets-'))
beforeAll(() => {
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'assets', 'brief.txt'), 'the brief')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Store `brief.txt` on a row of `table`; answers its key and the reach it was stored in. */
const stored = async (
  run: { readonly app: App; readonly reach: OrganizationReach },
  table: string
) => {
  const reaches: OrganizationReach[] = []
  const service = {
    upload: () => Effect.map(OrganizationBoundary, (reach) => void reaches.push(reach)),
  } as unknown as StorageService['Service']
  const store: SeedAssetStore = { ...seedAssetStore(run), storage: Effect.succeed(service) }
  const target = { bucket: 'system', dir, table, key: 'row', field: 'file', store: true }
  return { key: await uploadAsset(store, target, 'brief.txt', 0), reach: reaches[0] }
}

const seeding = (id: string) => ({ app: agency, reach: reachOfOrganization(agency, { id }) })

describe('the files of a seed run', () => {
  test('belong to the organisation it seeds, each with files of its own', async () => {
    const hers = await stored(seeding('org-a'), 'projects')
    const theirs = await stored(seeding('org-b'), 'projects')
    expect(hers.reach).toMatchObject({ kind: 'one', organizationId: 'org-a' })
    expect(theirs.reach).toMatchObject({ kind: 'one', organizationId: 'org-b' })
    expect(hers.key).not.toBe(theirs.key)
  })

  test('are nobody’s on a shared table, one file whichever organisation is seeded', async () => {
    const [one, other] = [
      await stored(seeding('org-a'), 'plans'),
      await stored(seeding('org-b'), 'plans'),
    ]
    expect(one.reach).toEqual(reachOfNobody(agency))
    expect(one.key).toBe(other.key)
  })

  test('are stored as before in an app serving no organisations', async () => {
    const { key, reach } = await stored({ app: plain, reach: reachOfNobody(plain) }, 'projects')
    expect(reach).toEqual(NEUTRAL_REACH)
    expect(key).toEndWith('-brief.txt')
  })
})
