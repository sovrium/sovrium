/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  isStorageObjectNotFound,
  type StorageError,
  type StorageMembers,
  type StorageService,
} from '@/application/ports/services/storage-service'
import {
  NEUTRAL_REACH,
  reachOfInstanceJob,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  authOrganizationsTable,
  fileStorageMetadataTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { catalogRowValues } from './bytea-adapter'
import { filesWithinOrganization } from './organization-files'

const app = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }
const hers = reachOfOrganization(app, { id: 'org-a' })

const row = (key: string, organizationId?: string) =>
  catalogRowValues({
    key,
    mimeType: 'text/plain',
    size: 1,
    storageProvider: 'local',
    bucket: 'briefs',
    organizationId,
  })

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-organization-files-'))
  const dbPath = join(tempDir, 'catalog.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  const organizations = ['org-a', 'org-b']
  await getDb()
    .insert(authOrganizationsTable())
    .values(organizations.map((id) => ({ id, name: id, slug: id })))
  await getDb()
    .insert(fileStorageMetadataTable())
    .values([row('hers.txt', 'org-a'), row('theirs.txt', 'org-b'), row('nobodys.txt')])
})

afterAll(() => {
  const client = (getDb() as unknown as { readonly $client?: { readonly close?: () => unknown } })
    .$client
  client?.close?.()
  if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = priorDatabaseUrl
  resetDbCache()
  rmSync(tempDir, { recursive: true, force: true })
})

/** What reached the store, past the limit. */
let reached: { readonly call: string; readonly key: string; readonly target?: unknown }[] = []
beforeEach(() => {
  reached = []
})

const KEYS = ['hers.txt', 'nobodys.txt', 'theirs.txt']

const store = {
  downloadBounded: (key: string) =>
    Effect.sync(() => {
      reached.push({ call: 'read', key })
      return new Uint8Array(1)
    }),
  delete: (key: string) => Effect.sync(() => void reached.push({ call: 'delete', key })),
  upload: (key: string, _content: unknown, _type: string, target: unknown) =>
    Effect.sync(() => void reached.push({ call: 'upload', key, target })),
  list: () => Effect.succeed(KEYS),
  getMetadata: (key: string) => Effect.succeed({ key, contentType: 'text/plain', size: 5 }),
  catalogFacts: () =>
    Effect.succeed(
      new Map(KEYS.map((key) => [key, { contentType: 'text/plain', size: 5 }] as const))
    ),
  // A store folding letter case serves `Theirs.TXT` as `theirs.txt`.
  findOtherSpelling: (key: string) =>
    Effect.succeed(
      key === 'Theirs.TXT'
        ? Option.some({ key: 'theirs.txt', bucket: 'briefs' })
        : Option.none<never>()
    ),
} as unknown as StorageMembers

const within = <A, E>(
  reach: OrganizationReach,
  use: (files: StorageService['Service']) => Effect.Effect<A, E, OrganizationBoundary>
) =>
  Effect.runPromise(
    Effect.result(
      use(filesWithinOrganization({ client: getDb(), dialect: dialectOf('sqlite') }, store)).pipe(
        withinReach(reach)
      )
    )
  )

const read = (reach: OrganizationReach, key: string) =>
  within(reach, (files) => files.downloadBounded(key, 'briefs', 10))

const refusedAsMissing = (result: { readonly _tag: string; readonly failure?: StorageError }) =>
  result.failure !== undefined && isStorageObjectNotFound(result.failure)

const remove = (reach: OrganizationReach, key: string) =>
  within(reach, (files) => files['delete'](key, 'briefs'))

const listed = async (reach: OrganizationReach) => {
  const result = await within(reach, (files) => files.list(''))
  return result._tag === 'Success' ? result.success : []
}

const upload = (reach: OrganizationReach, key: string) =>
  within(reach, (files) => files.upload(key, new Uint8Array(1), 'text/plain', 'briefs'))

const fileAs = (reach: OrganizationReach) =>
  within(reach, (files) => files.fileUnderOrganization(['nobodys.txt', 'theirs.txt']))

const give = (reach: OrganizationReach, from?: string) =>
  within(reach, (files) => files.fileUnderOrganization(['theirs.txt'], from))

describe('the files of an app serving several organisations', () => {
  test('a member reads the files of hers and of nobody, and finds none of another', async () => {
    expect((await read(hers, 'hers.txt'))._tag).toBe('Success')
    expect((await read(hers, 'nobodys.txt'))._tag).toBe('Success')
    expect(refusedAsMissing(await read(hers, 'theirs.txt'))).toBe(true)
    expect(refusedAsMissing(await read(hers, 'Theirs.TXT'))).toBe(true)
    expect(reached.map(({ key }) => key)).toEqual(['hers.txt', 'nobodys.txt'])
  })

  test('a caller of no organisation reads nobody’s files alone', async () => {
    const nobody = reachOfNobody(app)
    expect((await read(nobody, 'nobodys.txt'))._tag).toBe('Success')
    expect(refusedAsMissing(await read(nobody, 'hers.txt'))).toBe(true)
  })

  test('staff read every file and remove none of a customer; a job removes any', async () => {
    expect((await read(reachOfStaff(app), 'theirs.txt'))._tag).toBe('Success')
    expect(refusedAsMissing(await remove(reachOfStaff(app), 'theirs.txt'))).toBe(true)
    expect((await remove(reachOfStaff(app), 'nobodys.txt'))._tag).toBe('Success')
    expect((await remove(reachOfInstanceJob(app), 'theirs.txt'))._tag).toBe('Success')
    expect(refusedAsMissing(await remove(hers, 'theirs.txt'))).toBe(true)
  })

  test('a listing holds no key of another organisation', async () => {
    expect(await listed(hers)).toEqual(['hers.txt', 'nobodys.txt'])
    expect(await listed(reachOfStaff(app))).toEqual(KEYS)
  })

  test('an upload is filed under the organisation she works in, and never lands on another’s file', async () => {
    await upload(hers, 'new.txt')
    await upload(reachOfStaff(app), 'notice.txt')
    expect(refusedAsMissing(await upload(hers, 'theirs.txt'))).toBe(true)
    expect(reached).toEqual([
      {
        call: 'upload',
        key: 'new.txt',
        target: { bucket: 'briefs', uploadedById: undefined, organizationId: 'org-a' },
      },
      { call: 'upload', key: 'notice.txt', target: 'briefs' },
    ])
  })

  test('a file of nobody is said to be, to a person alone', async () => {
    const person = reachOfOrganization(app, {
      id: 'org-a',
      holder: { userId: 'anna', role: 'member' },
    })
    const told = async (reach: OrganizationReach, key: string) => {
      const result = await within(reach, (files) => files.getMetadata(key, 'briefs'))
      return result._tag === 'Success' ? result.success.ofNobody : 'refused'
    }
    expect(await told(person, 'nobodys.txt')).toBe(true)
    expect(await told(reachOfNobody(app), 'nobodys.txt')).toBe(true)
    expect(await told(person, 'hers.txt')).toBeUndefined()
    for (const reach of [hers, reachOfStaff(app), reachOfInstanceJob(app), NEUTRAL_REACH]) {
      expect(await told(reach, 'nobodys.txt')).toBeUndefined()
    }
    const facts = await within(person, (files) => files.catalogFacts(KEYS, 'briefs'))
    expect(facts._tag === 'Success' ? [...facts.success] : []).toEqual([
      ['hers.txt', { contentType: 'text/plain', size: 5 }],
      ['nobodys.txt', { contentType: 'text/plain', size: 5, ofNobody: true }],
    ])
  })

  test('an app serving none reaches the store as it always did', async () => {
    expect((await read(NEUTRAL_REACH, 'theirs.txt'))._tag).toBe('Success')
    await within(NEUTRAL_REACH, (files) =>
      files.upload('theirs.txt', new Uint8Array(1), 'text/plain', 'briefs')
    )
    expect(reached.at(-1)).toEqual({ call: 'upload', key: 'theirs.txt', target: 'briefs' })
  })

  test('a file of nobody is filed once under an organisation, and one of another stays', async () => {
    await fileAs(reachOfInstanceJob(app))
    await fileAs(reachOfStaff(app))
    expect(
      refusedAsMissing(await read(reachOfOrganization(app, { id: 'org-b' }), 'nobodys.txt'))
    ).toBe(false)
    await fileAs(hers)
    expect((await read(hers, 'nobodys.txt'))._tag).toBe('Success')
    expect(refusedAsMissing(await read(hers, 'theirs.txt'))).toBe(true)
    expect(
      refusedAsMissing(await read(reachOfOrganization(app, { id: 'org-b' }), 'nobodys.txt'))
    ).toBe(true)
  })

  test('a file of the organisation it is given from moves, and goes back to nobody', async () => {
    const theirs = reachOfOrganization(app, { id: 'org-b' })
    await give(hers, 'org-c')
    expect(refusedAsMissing(await read(hers, 'theirs.txt'))).toBe(true)
    await give(hers, 'org-b')
    expect((await read(hers, 'theirs.txt'))._tag).toBe('Success')
    expect(refusedAsMissing(await read(theirs, 'theirs.txt'))).toBe(true)

    await give(reachOfNobody(app))
    await give(reachOfStaff(app), 'org-a')
    expect(refusedAsMissing(await read(theirs, 'theirs.txt'))).toBe(true)
    await give(reachOfNobody(app), 'org-a')
    expect((await read(theirs, 'theirs.txt'))._tag).toBe('Success')
  })
})
