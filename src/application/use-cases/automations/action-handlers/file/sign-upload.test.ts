/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import {
  StorageError,
  StorageService,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { clampUploadLinkLifetime, signUploadLink } from './sign-upload'
import type { App } from '@/domain/models/app'

type Metadata = Effect.Success<ReturnType<Effect.Success<typeof StorageService>['getMetadata']>>

/** A storage whose catalog read answers `outcome`; anything else is a defect. */
const storageAnswering = (outcome: Effect.Effect<Metadata, StorageError>) =>
  StorageService.of({
    fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
    upload: () => Effect.die('unexpected upload'),
    downloadBounded: () => Effect.die('unexpected downloadBounded'),
    delete: () => Effect.die('unexpected delete'),
    deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
    getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
    getMetadata: () => outcome,
    list: () => Effect.die('unexpected list'),
    objectIdentity: () => Effect.die('unexpected objectIdentity'),
    hashObject: () => Effect.die('unexpected hashObject'),
    statObject: () => Effect.die('unexpected statObject'),
    findOtherSpelling: () => Effect.succeedNone,
    listPage: () => Effect.die('unexpected listPage'),
    catalogBuckets: () => Effect.die('unexpected catalogBuckets'),
    catalogFacts: () => Effect.die('unexpected catalogFacts'),
    getTotalBytes: Effect.die('unexpected getTotalBytes'),
  })

const NOT_STORED = Effect.fail(new StorageError({ cause: storageObjectNotFound('inbox/a.txt') }))
const APP = { name: 'desk' } as App

const BASE = { ...process.env, BASE_URL: 'https://desk.example.com/' }

const sign = (
  outcome: Effect.Effect<Metadata, StorageError>,
  request: { key: string; expiresIn: number; contentType: string | undefined },
  env: ProcessEnvShape = process.env,
  reach: OrganizationReach = NEUTRAL_REACH
) =>
  Effect.runPromise(
    signUploadLink(storageAnswering(outcome), APP, request).pipe(
      withinReach(reach),
      Effect.provideService(ProcessEnv, env)
    )
  )

describe('signUploadLink', () => {
  test('a link made in an organisation says whose its file will be, and one made outside any does not', async () => {
    const app = { name: 'desk', auth: { organizations: {} } }
    const asked = { key: 'inbox/a.txt', expiresIn: 900, contentType: 'text/plain' }
    const urlOf = async (reach: OrganizationReach) =>
      new URL((await sign(NOT_STORED, asked, BASE, reach)).output?.['url'] as string)
    const inside = await urlOf(reachOfOrganization(app, { id: 'org-a' }))
    expect(inside.searchParams.get('org')).toBe('org-a')
    expect((await urlOf(NEUTRAL_REACH)).searchParams.get('org')).toBeNull()
  })

  test('a fresh key gets a signed upload into the system bucket, bound to its type and the size cap', async () => {
    const outcome = await sign(
      NOT_STORED,
      { key: 'inbox/a.txt', expiresIn: 900, contentType: 'text/plain' },
      { ...process.env, BASE_URL: 'https://desk.example.com/', STORAGE_MAX_FILE_SIZE: '2048' }
    )
    const output = outcome.output as { url: string; operation: string; expiresIn: number }
    const url = new URL(output.url)
    expect(url.origin).toBe('https://desk.example.com')
    expect(url.pathname).toBe('/api/buckets/system/signed')
    expect(url.searchParams.get('path')).toBe('inbox/a.txt')
    expect(url.searchParams.get('op')).toBe('upload')
    expect(url.searchParams.get('ct')).toBe('text/plain')
    expect(url.searchParams.get('max')).toBe('2048')
    // An automation is nobody: the stored object is attributed to no one.
    expect(url.searchParams.has('by')).toBe(false)
    expect(output.operation).toBe('upload')
    expect(output.expiresIn).toBe(900)
  })

  test('the link is a path from the site root when BASE_URL is not set', async () => {
    const outcome = await sign(
      NOT_STORED,
      { key: 'inbox/a.txt', expiresIn: 900, contentType: undefined },
      { ...process.env, BASE_URL: undefined }
    )
    const { url } = outcome.output as { url: string }
    expect(url.startsWith('/api/buckets/system/signed?')).toBe(true)
  })

  test('a key the catalog already holds is refused, with no URL', async () => {
    const stored = Effect.succeed({
      key: 'inbox/a.txt',
      contentType: 'text/plain',
      size: 5,
      lastModified: '2026-10-07T09:00:00.000Z',
      bucket: 'invoices',
    })
    const outcome = await sign(stored, {
      key: 'inbox/a.txt',
      expiresIn: 900,
      contentType: undefined,
    })
    expect(outcome).toEqual({
      status: 'success',
      output: { error: 'a file is already stored at inbox/a.txt' },
    })
  })

  test('a catalog that cannot be read hands out no URL', async () => {
    const outage = Effect.fail(new StorageError({ cause: new Error('catalog down') }))
    const outcome = await sign(outage, {
      key: 'inbox/a.txt',
      expiresIn: 900,
      contentType: undefined,
    })
    expect(outcome.output).toEqual({ error: 'failed to sign url for inbox/a.txt' })
  })

  test('a key that walks out of the keyspace is refused before the catalog is read', async () => {
    const outcome = await sign(Effect.die('catalog must not be read'), {
      key: '../etc/passwd',
      expiresIn: 900,
      contentType: undefined,
    })
    expect((outcome.output as { error: string }).error).toMatch(/Invalid path/)
  })
})

describe('clampUploadLinkLifetime', () => {
  test('holds the lifetime between one minute and seven days', () => {
    expect(clampUploadLinkLifetime(30)).toBe(60)
    expect(clampUploadLinkLifetime(900)).toBe(900)
    expect(clampUploadLinkLifetime(10_000_000)).toBe(604_800)
  })
})
