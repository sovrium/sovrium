/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  permitsBucketFileUnderRule,
  bucketFileRowRules,
  bucketFileRuleContext,
} from '@/domain/models/app/buckets/bucket-file-rule-service'
import { signedOutContext } from '@/domain/models/app/tables/row-level-evaluator-service'
import { rowReadClauseOf } from '@/domain/models/app/tables/row-level-rule-projection-service'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import {
  authUsersTable,
  fileStorageMetadataTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import { bucketFileRuleCondition } from '@/infrastructure/database/table-queries/bucket-file-rule-condition'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { catalogRowValues } from '@/infrastructure/storage/bytea-adapter'
import type { Bucket } from '@/domain/models/app/buckets'
import type { CurrentUserContext } from '@/domain/models/app/tables/row-level-evaluator-service'

/**
 * A bucket's download condition is answered twice: in memory, file by file
 * (a download, a link), and in SQL over the catalogue (the listing). This
 * table of cases runs each rule through both, on a real SQLite catalogue, and
 * requires them to name the same files, and the files expected.
 */

const BUCKET = 'library'

/** The stored files every case is judged over. */
const ROWS = [
  { key: 'anna/taxi.pdf', uploadedBy: 'anna', mimeType: 'application/pdf' },
  { key: 'bruno/hotel.pdf', uploadedBy: 'bruno', mimeType: 'application/pdf' },
  { key: 'loose.png', uploadedBy: 'anna', mimeType: 'image/png' },
  { key: 'notices/drill.txt', uploadedBy: undefined, mimeType: 'text/plain' },
  { key: 'a//b.txt', uploadedBy: 'bruno', mimeType: 'text/plain' },
  { key: '/lead.txt', uploadedBy: 'anna', mimeType: 'text/plain' },
  { key: 'Anna/caps.pdf', uploadedBy: 'anna', mimeType: 'application/pdf' },
] as const

const ALL = ROWS.map((row) => row.key)

const anna = (role = 'viewer', isUnrestricted = false): CurrentUserContext => ({
  userId: 'anna',
  email: undefined,
  role,
  isUnrestricted,
  assignments: new Map(),
  heldFields: new Map(),
})

const leaf = (field: string, operator: string, value: unknown) => ({ field, operator, value })
const MINE = leaf('uploadedBy', 'eq', '$currentUser.id')

interface Case {
  readonly name: string
  readonly when: unknown
  readonly exemptRoles?: readonly string[]
  readonly caller: CurrentUserContext
  readonly expected: readonly string[]
}

const CASES: readonly Case[] = [
  {
    name: 'uploadedBy eq',
    when: MINE,
    caller: anna(),
    expected: ['anna/taxi.pdf', 'loose.png', '/lead.txt', 'Anna/caps.pdf'],
  },
  {
    name: 'uploadedBy neq, a file with no uploader matching nothing',
    when: leaf('uploadedBy', 'neq', '$currentUser.id'),
    caller: anna(),
    expected: ['bruno/hotel.pdf', 'a//b.txt'],
  },
  {
    name: 'uploadedBy in',
    when: leaf('uploadedBy', 'in', ['bruno']),
    caller: anna(),
    expected: ['bruno/hotel.pdf', 'a//b.txt'],
  },
  {
    name: 'folder eq, case for case',
    when: leaf('folder', 'eq', 'anna'),
    caller: anna(),
    expected: ['anna/taxi.pdf'],
  },
  {
    name: 'folder neq, a key with no folder matching nothing',
    when: leaf('folder', 'neq', 'anna'),
    caller: anna(),
    expected: ['bruno/hotel.pdf', 'notices/drill.txt', 'a//b.txt', '/lead.txt', 'Anna/caps.pdf'],
  },
  {
    name: 'folder in, a//b and a leading slash',
    when: leaf('folder', 'in', ['a', '']),
    caller: anna(),
    expected: ['a//b.txt', '/lead.txt'],
  },
  { name: 'key eq', when: leaf('key', 'eq', 'loose.png'), caller: anna(), expected: ['loose.png'] },
  {
    name: 'key neq',
    when: leaf('key', 'neq', 'loose.png'),
    caller: anna(),
    expected: ALL.filter((key) => key !== 'loose.png'),
  },
  {
    name: 'mimeType in',
    when: leaf('mimeType', 'in', ['application/pdf']),
    caller: anna(),
    expected: ['anna/taxi.pdf', 'bruno/hotel.pdf', 'Anna/caps.pdf'],
  },
  {
    name: 'mimeType eq',
    when: leaf('mimeType', 'eq', 'image/png'),
    caller: anna(),
    expected: ['loose.png'],
  },
  { name: 'in an empty list', when: leaf('mimeType', 'in', []), caller: anna(), expected: [] },
  {
    name: 'an and inside an or',
    when: {
      logic: 'and',
      conditions: [
        { logic: 'or', conditions: [MINE, leaf('key', 'eq', 'notices/drill.txt')] },
        leaf('folder', 'neq', 'drafts'),
      ],
    },
    caller: anna(),
    expected: ['anna/taxi.pdf', 'notices/drill.txt', '/lead.txt', 'Anna/caps.pdf'],
  },
  {
    name: 'a role exemptRoles lists',
    when: MINE,
    exemptRoles: ['member'],
    caller: anna('member'),
    expected: ALL,
  },
  { name: 'an administrator', when: MINE, caller: anna('admin', true), expected: ALL },
  {
    name: 'a signed-out caller',
    when: MINE,
    caller: bucketFileRuleContext(signedOutContext('guest', 'x')),
    expected: [],
  },
  {
    name: 'a signed-out caller under a condition naming no one',
    when: leaf('mimeType', 'eq', 'image/png'),
    caller: bucketFileRuleContext(signedOutContext('guest', 'x')),
    expected: ['loose.png'],
  },
  {
    name: 'an unresolved $currentUser value',
    when: leaf('uploadedBy', 'eq', '$currentUser.email'),
    caller: anna(),
    expected: [],
  },
]

const bucketWith = (rule: Case): Bucket =>
  ({
    name: BUCKET,
    permissions: {
      download: 'authenticated',
      fileRules: {
        download: {
          when: rule.when,
          ...(rule.exemptRoles === undefined ? {} : { exemptRoles: rule.exemptRoles }),
        },
      },
    },
  }) as Bucket

/** The files the in-memory judgement admits. */
const inMemory = (rule: Case): readonly string[] =>
  ROWS.filter((row) =>
    permitsBucketFileUnderRule(bucketWith(rule), 'download', row, rule.caller)
  ).map((row) => row.key)

/** The files the compiled condition selects from the catalogue. */
const inSql = async (rule: Case): Promise<readonly string[]> => {
  const clause = rowReadClauseOf(bucketFileRowRules(bucketWith(rule)), rule.caller)
  if (clause.kind === 'no-row') return []
  const files = fileStorageMetadataTable()
  const scope = eq(files.bucket, BUCKET)
  const where =
    clause.kind === 'every-row'
      ? scope
      : and(
          scope,
          bucketFileRuleCondition(beyondOrganizations(dialectOf('sqlite')), BUCKET, clause.node)
        )
  const rows = await getDb().select({ key: files.key }).from(files).where(where)
  return rows.map((row) => row.key)
}

let tempDir = ''
let priorDatabaseUrl: string | undefined

beforeAll(async () => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-file-rule-agreement-'))
  const dbPath = join(tempDir, 'catalog.db')
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
  await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  // The uploaders the catalogue names: its uploader column refers to an account.
  await getDb()
    .insert(authUsersTable())
    .values([
      { id: 'anna', name: 'Anna', email: 'anna@library.example' },
      { id: 'bruno', name: 'Bruno', email: 'bruno@library.example' },
    ])
  await getDb()
    .insert(fileStorageMetadataTable())
    .values(
      ROWS.map((row) =>
        catalogRowValues({
          key: row.key,
          mimeType: row.mimeType,
          size: 1,
          storageProvider: 'local',
          bucket: BUCKET,
          uploadedById: row.uploadedBy,
        })
      )
    )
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

describe('a bucket download condition, in memory and in SQL', () => {
  test.each(CASES.map((rule) => [rule.name, rule] as const))(
    '%s: both name the expected files',
    async (_name, rule) => {
      const expected = [...rule.expected].toSorted()
      expect([...inMemory(rule)].toSorted()).toEqual(expected)
      expect([...(await inSql(rule))].toSorted()).toEqual(expected)
    }
  )
})
