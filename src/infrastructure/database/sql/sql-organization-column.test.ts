/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What declaring customer organisations changes in the SQL of an app's own
 * tables, and that an app declaring none generates none of it: the statements
 * of a shipped template, with and without the key, on both engines.
 */

import { join } from 'node:path'
import { beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Schema } from 'effect'
import { parseAppSchema } from '@/cli/runtime/schema-loader'
import { AppSchema } from '@/domain/models/app'
import {
  reachOfInstanceJob,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { createdByFieldNames } from '@/domain/models/app/tables/authorship-fields'
import { getDelivery, listDeliveries } from '../../webhooks/delivery-log-queries'
import { dialectOf } from '../drizzle/layer'
import { generateIndexStatements } from '../generators/index-generators'
import { shouldUseView } from '../lookup/lookup-field-kinds'
import { generateLookupViewSQL, generateLookupViewTriggers } from '../lookup/lookup-view-generators'
import { applySchemaDefaults } from '../schema/apply-schema-defaults'
import { generateSchemaChecksum } from '../schema/migration-audit-trail'
import { insertRequestOn } from '../signature-request-organization-queries'
import { generateCreateTableSQL } from '../table-operations/create-table-sql'
import {
  andWritableWithinReach,
  organizationOfNewRow,
  tenantRelation,
  tenantTarget,
  withinReachOf,
  type TenantDialect,
} from '../table-queries/statement/tenant-relation'
import {
  organizationOfGrantOn,
  readRecordIds,
  readRecordLabels,
} from '../user-access-record-queries'
import {
  holdsOrganizationColumn,
  stampOrganizationColumn,
  withOrganizationSnapshot,
} from './sql-organization-column'
import { readUserAccessRowsOf } from './user-access-rows'
import type { PortableDb } from '../drizzle/db'
import type { App } from '@/domain/models/app'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

const TEMPLATE = join(import.meta.dir, '../../../templates/crm/app.yaml')
const SHARED = 'companies'

let plain: App
let tenant: App

beforeAll(async () => {
  plain = Schema.decodeSync(AppSchema)(await parseAppSchema('validate', TEMPLATE))
  // Only the key moves. The template opens tables a tenant app may not, which is
  // the validation's business, so the block is added to the decoded app.
  tenant = {
    ...plain,
    auth: { ...plain.auth, organizations: { sharedTables: [SHARED] } },
  } as unknown as App
})

/** Every statement the engine creates `app`'s tables with, one list per table. */
const statementsOf = (app: App, dialect: DatabaseDialect): ReadonlyMap<string, string> => {
  const tables = applySchemaDefaults(app.tables ?? [], app)
  return new Map(
    tables.map((table) => [
      table.name,
      [
        generateCreateTableSQL(table, { dialect, tablePrimaryKeyTypes: new Map() }),
        ...generateIndexStatements(table, dialect),
        ...(shouldUseView(table)
          ? [
              generateLookupViewSQL(table, tables, dialect),
              ...generateLookupViewTriggers(table, dialect),
            ]
          : []),
      ].join(';\n'),
    ])
  )
}

describe.each([['sqlite'], ['postgres']] as const)(
  'the statements of a template on %s',
  (engine) => {
    test('name no organisation when the app declares none', () => {
      const statements = [...statementsOf(plain, engine).values()].join('\n')
      expect(statements).toContain('CREATE TABLE')
      expect(statements).not.toContain('organization')
    })

    test('gain one column, its index, the organisation in each unique rule and each linked count, an author that may be empty, and nothing else', () => {
      const before = statementsOf(plain, engine)
      const after = statementsOf(tenant, engine)
      expect([...after.keys()]).toEqual([...before.keys()])
      for (const [name, statements] of after) {
        const withoutColumn = statements
          .replace('\n  organization_id TEXT,', '')
          .replace(
            /;\nCREATE INDEX IF NOT EXISTS idx_\w+_organization_id ON [\w.]+ \(organization_id\)/,
            ''
          )
          .replace(/(CREATE UNIQUE INDEX [^\n]*), organization_id\) WHERE/g, '$1) WHERE')
          .replace(', organization_id)\n', ')\n')
          .replace(/, NEW\.organization_id\)/, ')')
          .replace(/ AND (lk_\w+)\.organization_id IS NOT DISTINCT FROM base\.organization_id/g, '')
        const authors = createdByFieldNames(plain.tables, name)
        const expected = (before.get(name) ?? '')
          .split('\n')
          .map((line) =>
            name !== SHARED && authors.some((author) => line.startsWith(`  ${author} TEXT`))
              ? line.replace(' NOT NULL', '')
              : line
          )
        expect(withoutColumn, name).toBe(expected.join('\n'))
        expect(statements === before.get(name), name).toBe(name === SHARED)
      }
    })
  }
)

describe('the tables of an app declaring no organisation', () => {
  test('reach the generators and the stored schema as the very same objects', () => {
    const tables = plain.tables ?? []
    stampOrganizationColumn(tables, plain).forEach((table, index) => {
      expect(table).toBe(tables[index]!)
      expect(holdsOrganizationColumn(table)).toBe(false)
    })
    expect(withOrganizationSnapshot(tables, plain)).toBe(tables)
  })
})

/** What the one builder of record statements writes for a caller of `organization` on `table`. */
const recordStatementsOf = (app: App, engine: DatabaseDialect, table: string) => {
  const reach = reachOfOrganization(app, { id: 'org-a' })
  const dialect = withinReachOf(dialectOf(engine), reach)
  const textOf = (statement: ReturnType<typeof sql>) => new PgDialect().sqlToQuery(statement).sql
  return {
    read: textOf(sql`SELECT * FROM ${tenantRelation(dialect, table)}`),
    update: textOf(
      sql`UPDATE ${tenantTarget(dialect, table)} SET a = 1 WHERE id = 1${andWritableWithinReach(dialect, table)}`
    ),
    filed: organizationOfNewRow(dialect, table),
  }
}

describe.each([['sqlite'], ['postgres']] as const)('the record statements on %s', (engine) => {
  test('are the bare ones for every table of an app declaring no organisation', () => {
    expect(reachOfInstanceJob(plain).kind).toBe('neutral')
    for (const { name } of plain.tables ?? []) {
      expect(recordStatementsOf(plain, engine, name)).toEqual({
        read: `SELECT * FROM "${name}"`,
        update: `UPDATE "${name}" SET a = 1 WHERE id = 1`,
        filed: {},
      })
    }
  })

  test('name the organisation for every table of an app declaring them, but the shared ones', () => {
    for (const { name } of tenant.tables ?? []) {
      const { read, update, filed } = recordStatementsOf(tenant, engine, name)
      const isOwned = name !== SHARED
      expect(read.includes('"organization_id" = $1'), name).toBe(isOwned)
      expect(update.includes('AND "organization_id" = $1'), name).toBe(isOwned)
      expect(filed, name).toEqual(isOwned ? { organization_id: 'org-a' } : {})
    }
  })
})

/** The statements `run` sends on `engine` for a caller of `reach`, each value written `?`. */
const statementsSent = async (
  engine: DatabaseDialect,
  reach: OrganizationReach,
  run: (runner: PortableDb, dialect: TenantDialect) => Promise<unknown>
): Promise<readonly string[]> => {
  const sent: string[] = []
  const answer = async (statement: ReturnType<typeof sql>) => {
    const { sql: text } = new PgDialect().sqlToQuery(statement)
    sent.push(text.replace(/\$\d+/g, '?').replace(/\s+/g, ' ').trim())
    return []
  }
  const runner = { execute: answer, all: answer } as unknown as PortableDb
  await run(runner, withinReachOf(dialectOf(engine), reach))
  return sent
}

const REQUEST = {
  ...{ id: 'r1', flowName: 'nda', tableName: 'contacts', recordId: '1', signingOrder: 'any' },
  ...{ statements: {}, documentHash: 'h', documentKey: 'k', createdAtMs: 0, expiresAtMs: 1 },
}
const PAGE = { tableName: 'contacts', webhookName: 'crm', limit: 5 }

/** The hand-written statements on what the engine keeps for an organisation. */
const ENGINE_STATEMENTS: Readonly<Record<string, Parameters<typeof statementsSent>[2]>> = {
  'file a signing request': (runner, dialect) => insertRequestOn(runner, dialect, REQUEST),
  'list what a webhook sent': (client, dialect) =>
    listDeliveries({ client, dialect }, { ...PAGE, cursor: undefined, status: undefined }),
  'read one delivery': (client, dialect) =>
    getDelivery({ client, dialect }, { ...PAGE, deliveryId: 1 }),
  'read the grants of a person': (runner, dialect) =>
    readUserAccessRowsOf({ runner, dialect }, ['ada'], 'contacts'),
  'read the records a grant names': (client, dialect) =>
    readRecordIds({ client, dialect }, { tableName: 'contacts', primaryKey: 'id' }, ['1']),
  'read the labels of those records': (client, dialect) =>
    readRecordLabels(
      { client, dialect },
      { tableName: 'contacts', primaryKey: 'id', labelField: 'name' },
      ['1']
    ),
}

describe.each([['sqlite'], ['postgres']] as const)(
  'the statements on what the engine keeps, on %s',
  (engine) => {
    test.each(Object.entries(ENGINE_STATEMENTS))(
      '%s: the same without the key, and the organisation alone added with it',
      async (_, run) => {
        const before = await statementsSent(engine, reachOfInstanceJob(plain), run)
        expect(before.length).toBeGreaterThan(0)
        expect(before.join('\n')).not.toContain('organization')
        const after = await statementsSent(
          engine,
          reachOfOrganization(tenant, { id: 'org-a' }),
          run
        )
        expect(after.every((statement) => statement.includes('organization_id'))).toBe(true)
        const withoutIt = after.map((statement) =>
          statement
            .replace(/ AND \(+"organization_id" = \?\) or \(+"organization_id" is null\)+/, '')
            .replace(/ AND "organization_id" = \?/, '')
            .replace(/, "?organization_id"?(?=[) ])/, '')
            .replace(/, \?\)$/, before[0]?.startsWith('INSERT') === true ? ')' : '$&')
        )
        expect(withoutIt).toEqual([...before])
      }
    )

    test('ask no organisation of a grant when the app serves none', async () => {
      const grant = { tableSlug: 'contacts', recordIds: ['1'] }
      const asked = (reach: OrganizationReach) =>
        statementsSent(engine, reach, (runner, dialect) =>
          organizationOfGrantOn(runner, dialect, grant)
        )
      expect(await asked(reachOfInstanceJob(plain))).toEqual([])
      expect(await asked(reachOfInstanceJob(tenant))).toHaveLength(1)
    })
  }
)

describe('the checksum of the stored schema', () => {
  test('moves when organisations are declared, and when a table is shared or not', () => {
    const everyTable = {
      ...plain,
      auth: { ...plain.auth, organizations: {} },
    } as unknown as App
    const checksums = [plain, tenant, everyTable].map(generateSchemaChecksum)
    expect(new Set(checksums).size).toBe(3)
  })
})

/** The author's column of `table`, as the engine creates it in an app sharing `shared`. */
const authorOf = (shared: readonly string[] | undefined, dialect: DatabaseDialect) => {
  const table = { id: 1, name: 'jobs', fields: [{ id: 1, name: 'author', type: 'created-by' }] }
  const auth = shared === undefined ? {} : { organizations: { sharedTables: shared } }
  const tables = applySchemaDefaults(
    [table] as unknown as NonNullable<App['tables']>,
    { ...plain, tables: [table], auth: { ...plain.auth, ...auth } } as unknown as App
  )
  const [created] = tables
  return created === undefined
    ? undefined
    : /author [^,\n]*/.exec(
        generateCreateTableSQL(created, { dialect, tablePrimaryKeyTypes: new Map() })
      )?.[0]
}

describe('the author of a record an organisation holds', () => {
  test('may be empty, since the record outlives her account; elsewhere it is always held', () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      expect(authorOf([], dialect)).toBe('author TEXT')
      expect(authorOf(['jobs'], dialect)).toBe('author TEXT NOT NULL')
      expect(authorOf(undefined, dialect)).toBe('author TEXT NOT NULL')
    }
  })
})
