/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { storageObjectNotFound, StorageService } from '@/application/ports/services/storage-service'
import {
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  givingFilesTo,
  judgeOpeningRecord,
  withFilesOfOpening,
  type OpeningAuthor,
} from './organization-opening-record'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }], organizations: { table: 'customers' } },
  buckets: [{ name: 'logos', permissions: { upload: 'authenticated', download: 'authenticated' } }],
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'legal_name', type: 'single-line-text' },
        { id: 2, name: 'logo', type: 'single-attachment', bucket: 'logos' },
        { id: 3, name: 'size', type: 'single-select', options: ['small', 'large'] },
        { id: 4, name: 'contact', type: 'user' },
      ],
      permissions: { read: ['admin', 'organization:member'], update: ['organization:owner'] },
    },
  ],
} as unknown as App

type Row = { readonly by: string; readonly org: string | null }

/** Every file of the store: who sent it, and the organisation holding it. */
const FILES: Readonly<Record<string, Row>> = {
  'hers.png': { by: 'iris', org: null },
  'at-first.png': { by: 'iris', org: 'first' },
  'used.png': { by: 'iris', org: 'first' },
  'colleague.png': { by: 'marc', org: 'first' },
  'other.png': { by: 'lou', org: null },
  'staff.png': { by: 'staff', org: null },
}

const FIRST = reachOfOrganization(app, {
  id: 'first',
  holder: { userId: 'iris', role: 'owner' },
})

const factsOf = (row: Row) => ({
  contentType: 'image/png',
  uploadedBy: row.by,
  ...(row.org === null ? { ofNobody: true as const } : {}),
})

/** The services an opening's record is judged and filed with, all given by {@link world}. */
type Services =
  | OrganizationBoundary
  | StorageService
  | TableRepository
  | AuthRepository
  | AutomationApprovalRepository
  | AutomationRunRepository
  | DataSourceRepository
  | SignatureRequestRepository

/** A store of {@link FILES}, one other opening taking `taken` while this one is written. */
const world = (taken?: string) => {
  const rows = new Map(Object.entries(FILES))
  const calls: string[] = []
  const seen = (key: string, reach: OrganizationReach) => {
    const row = rows.get(key)
    if (row === undefined) return undefined
    const reads = row.org === null || (reach.kind === 'one' && reach.organizationId === row.org)
    return reads || reach.kind === 'staff' ? row : undefined
  }
  const storage = {
    getMetadata: (key: string) =>
      Effect.flatMap(OrganizationBoundary, (reach) => {
        const row = seen(key, reach)
        return row === undefined
          ? Effect.fail({ _tag: 'StorageError', cause: storageObjectNotFound(key) })
          : Effect.succeed(factsOf(row))
      }),
    catalogFacts: (keys: readonly string[]) =>
      Effect.map(OrganizationBoundary, (reach) => {
        const found = keys.flatMap((key) => {
          const row = seen(key, reach)
          return row === undefined ? [] : [[key, factsOf(row)] as const]
        })
        return new Map(found)
      }),
    catalogBuckets: (keys: readonly string[]) =>
      Effect.map(
        OrganizationBoundary,
        (reach) =>
          new Map(keys.filter((key) => seen(key, reach) !== undefined).map((key) => [key, 'logos']))
      ),
    fileUnderOrganization: (keys: readonly string[], from?: string) =>
      Effect.map(OrganizationBoundary, (reach) => {
        const org = reach.kind === 'one' ? reach.organizationId : null
        for (const key of keys) {
          const row = rows.get(key)
          if (key === taken) rows.set(key, { by: 'iris', org: 'second' })
          else if (row !== undefined && (row.org === null || row.org === from)) {
            rows.set(key, { ...row, org })
          }
        }
      }),
    upload: (key: string) =>
      Effect.sync(() => {
        rows.set(key, { by: 'iris', org: null })
      }),
    delete: (key: string) =>
      Effect.sync(() => {
        rows.delete(key)
      }),
  }
  const provided = <A, E>(program: Effect.Effect<A, E, Services>, reach: OrganizationReach) =>
    Effect.runPromise(
      program.pipe(
        withinReach(reach),
        Effect.provideService(
          AutomationApprovalRepository,
          {} as AutomationApprovalRepository['Service']
        ),
        Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
        Effect.provideService(
          SignatureRequestRepository,
          {} as SignatureRequestRepository['Service']
        ),
        Effect.provideService(StorageService, storage as unknown as StorageService['Service']),
        Effect.provideService(TableRepository, {
          isFileNamedByAnyRecord: (_app: App, key: string) =>
            Effect.sync(() => {
              calls.push(`named ${key}`)
              return key === 'used.png'
            }),
        } as unknown as TableRepository['Service']),
        Effect.provideService(AuthRepository, {
          colleaguesAmong: () => Effect.succeed(new Set<string>()),
          getUserRoles: (ids: readonly string[]) =>
            Effect.succeed(new Map(ids.map((id) => [id, id === 'staff' ? 'admin' : 'member']))),
        } as unknown as AuthRepository['Service']),
        Effect.provideService(
          DataSourceRepository,
          {} as unknown as DataSourceRepository['Service']
        ),
        Effect.result
      )
    )
  return { rows, calls, provided }
}

const iris: OpeningAuthor = {
  ...{ app, userId: 'iris', role: 'member', groups: [], ownerId: 'iris' },
}
const staff: OpeningAuthor = { ...iris, userId: 'staff', role: 'admin' }
const NONE = reachOfNobody(app)

const judged = async (
  values: Readonly<Record<string, unknown>>,
  author: OpeningAuthor = iris,
  reach: OrganizationReach = NONE
) => {
  const { provided, calls } = world()
  const result = await provided(judgeOpeningRecord(author, { table: 'customers', values }), reach)
  return {
    answer:
      result._tag === 'Success'
        ? 'accepted'
        : `refused ${'field' in result.failure ? result.failure.field : result.failure._tag}`,
    calls,
  }
}

describe('judgeOpeningRecord', () => {
  test('takes a file she sent, wherever she sent it, and no other', async () => {
    expect((await judged({ logo: 'hers.png' })).answer).toBe('accepted')
    expect((await judged({ logo: 'at-first.png' }, iris, FIRST)).answer).toBe('accepted')
    for (const logo of ['other.png', 'staff.png', 'at-first.png', 'nothing.png']) {
      expect((await judged({ logo })).answer).toBe('refused logo')
    }
  })

  test('leaves a file with the record using it, and with the colleague who sent it', async () => {
    expect((await judged({ logo: 'used.png' }, iris, FIRST)).answer).toBe('refused logo')
    expect((await judged({ logo: 'colleague.png' }, iris, FIRST)).answer).toBe('refused logo')
  })

  test('takes from staff their own file and the one of the owner to be, not one of a customer', async () => {
    const reach = reachOfStaff(app)
    expect((await judged({ logo: 'staff.png' }, staff, reach)).answer).toBe('accepted')
    expect((await judged({ logo: 'hers.png' }, staff, reach)).answer).toBe('accepted')
    expect((await judged({ logo: 'other.png' }, staff, reach)).answer).toBe('refused logo')
    expect((await judged({ logo: 'at-first.png' }, staff, reach)).answer).toBe('refused logo')
  })

  test('takes a person she may name: herself, and for staff the owner and staff', async () => {
    expect((await judged({ contact: 'iris' })).answer).toBe('accepted')
    expect((await judged({ contact: 'staff' })).answer).toBe('refused ForeignKeyViolationError')
    for (const contact of ['iris', 'staff']) {
      expect((await judged({ contact }, staff, reachOfStaff(app))).answer).toBe('accepted')
    }
    expect((await judged({ contact: 'lou' }, staff, reachOfStaff(app))).answer).toBe(
      'refused ForeignKeyViolationError'
    )
  })

  test('refuses an option its field does not list, and reads nothing for plain values', async () => {
    expect((await judged({ size: 'medium' })).answer).toBe('refused size')
    expect(await judged({ legal_name: 'Iris', size: 'small' })).toEqual({
      answer: 'accepted',
      calls: [],
    })
  })
})

describe('givingFilesTo', () => {
  const given = (from: OrganizationReach, ...keys: readonly string[]) => ({
    app,
    organizationId: 'next',
    given: { from, files: keys.map((key) => ({ key, bucket: 'logos', field: 'logo' })) },
  })
  const NEXT = reachOfOrganization(app, { id: 'next', opening: true })

  test('files them under the organisation before its record is written', async () => {
    const { rows, provided } = world()
    const held = Effect.sync(() => [rows.get('hers.png')?.org, rows.get('at-first.png')?.org])
    const result = await provided(
      givingFilesTo(given(FIRST, 'hers.png', 'at-first.png'), held),
      NEXT
    )
    expect(result).toMatchObject({ _tag: 'Success', success: ['next', 'next'] })
  })

  test('puts each back where it was when the record is not written', async () => {
    const { rows, provided } = world()
    const result = await provided(
      givingFilesTo(given(FIRST, 'hers.png', 'at-first.png'), Effect.fail({ field: 'vat' })),
      NEXT
    )
    expect(result).toMatchObject({ _tag: 'Failure', failure: { field: 'vat' } })
    expect([rows.get('hers.png')?.org, rows.get('at-first.png')?.org]).toEqual([null, 'first'])
  })

  test('refuses one another opening took meanwhile, and writes no record', async () => {
    const { rows, provided } = world('hers.png')
    const written: string[] = []
    const result = await provided(
      givingFilesTo(
        given(NONE, 'hers.png'),
        Effect.sync(() => void written.push('record'))
      ),
      NEXT
    )
    expect(result).toMatchObject({ _tag: 'Failure', failure: { field: 'logo' } })
    expect(written).toEqual([])
    expect(rows.get('hers.png')?.org).toBe('second')
  })
})

describe('withFilesOfOpening', () => {
  const logo = { name: 'logo.png', content: 'iVBORw0KGgo=' }
  const record = { table: 'customers', values: { logo } }

  test('stores the file a record carries, and hands the opening its key', async () => {
    const { rows, provided } = world()
    const result = await provided(
      withFilesOfOpening(iris, record, ({ values, given }) =>
        Effect.succeed({ kind: 'created', logo: values['logo'], keys: given.files.length })
      ),
      NONE
    )
    expect(result).toMatchObject({ _tag: 'Success', success: { keys: 1 } })
    expect(rows.size).toBe(Object.keys(FILES).length + 1)
  })

  test('keeps none when the opening is refused or fails', async () => {
    const openings: readonly Effect.Effect<
      { readonly kind: string },
      { readonly field: string }
    >[] = [Effect.succeed({ kind: 'at-limit' }), Effect.fail({ field: 'vat' })]
    for (const open of openings) {
      const { rows, provided } = world()
      await provided(
        withFilesOfOpening(iris, record, () => open),
        NONE
      )
      expect(rows.size).toBe(Object.keys(FILES).length)
    }
  })
})
