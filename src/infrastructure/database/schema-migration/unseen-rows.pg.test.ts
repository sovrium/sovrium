/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a migration does with a table whose records a policy hides from the
 * database user it runs as: only PostgreSQL itself applies a policy.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Cause, Effect, Exit } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { getExistingColumns, postgresTransactionLike } from '../sql/sql-execution'
import { buildTablePrimaryKeyTypesMap } from '../table-operations/column-generators'
import { planStructure } from '../table-operations/structure-plan'
import { holdsNoValue } from './empty-column-drops'
import { splitSharedLinkTables } from './link-table-splits'
import { dropObsoleteTables } from './table-operations'
import type { Table } from '@/domain/models/app/tables'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'unseen-rows.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const CLIENT = { id: 1, name: 'client', type: 'single-line-text' }
const NOTE = { id: 2, name: 'note', type: 'single-line-text' }
const DAYS = { id: 3, name: 'days', type: 'integer' }
const FEE = { id: 4, name: 'fee', type: 'formula', resultType: 'number', formula: 'days * 9' }

const invoices = (fields: readonly object[], extra: object = {}): Table =>
  ({ id: 1, name: 'invoices', fields, ...extra }) as unknown as Table

const links = (id: number, name: string) => ({
  ...{ id, name, type: 'relationship' },
  ...{ relatedTable: 'tags', relationType: 'many-to-many' },
})

const COMMAND = (relation: string) => `ALTER TABLE "${relation}" NO FORCE ROW LEVEL SECURITY`
const FORCE_AGAIN = (relation: string) => `ALTER TABLE "${relation}" FORCE ROW LEVEL SECURITY`
const BACK_ON = (relation: string) =>
  `ALTER TABLE "${relation}" ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY`

/** What `said` gives to run, in its order, the app stopped before it and started after it. */
const stepsOf = (said: string | undefined): readonly string[] => {
  const [, steps = ''] =
    /stop the app(.*?)start the app|stop the app(.*)before the app starts/i
      .exec(said ?? '')
      ?.filter((part, index) => index === 0 || part !== undefined) ?? []
  return [...steps.matchAll(/`((?:ALTER|sovrium)[^`]+)`/g)].map(([, step]) => String(step))
}

/** What stops `effect`: a sentence it fails with, or throws. */
const stoppedBy = async (
  effect: Effect.Effect<unknown, { readonly message: string }>
): Promise<string | undefined> => {
  const exit = await Effect.runPromiseExit(effect)
  return Exit.isSuccess(exit) ? undefined : String(Cause.squash(exit.cause))
}

describe.skipIf(!dockerReachable)('a table whose records a policy hides', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri(), { max: 1 })
    await client.unsafe('CREATE ROLE app_owner')
    await client.unsafe('GRANT ALL ON SCHEMA public TO app_owner')
  }, 120_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  beforeEach(async () => {
    await client.unsafe('RESET ROLE')
    await client.unsafe('DROP TABLE IF EXISTS invoices, bills, invoices_tags, former, tags CASCADE')
    await client.unsafe(`CREATE TABLE invoices (
      id serial PRIMARY KEY, client varchar(255), note varchar(255), days integer,
      fee numeric GENERATED ALWAYS AS (days * 9) STORED,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), deleted_at timestamptz)`)
    await client.unsafe(`INSERT INTO invoices (client, note, days) VALUES ('Ana', 'typed', 2)`)
  })

  /** Give `relation` to a user of its own, a policy hiding the records that are not `shown`. */
  const hide = async (relation: string, shown = 'false', force = 'FORCE') => {
    await client.unsafe(`ALTER TABLE ${relation} ENABLE ROW LEVEL SECURITY`)
    await client.unsafe(`ALTER TABLE ${relation} ${force} ROW LEVEL SECURITY`)
    await client.unsafe(`CREATE POLICY shown ON ${relation} USING (${shown}) WITH CHECK (true)`)
    await client.unsafe(`ALTER TABLE ${relation} OWNER TO app_owner`)
    await client.unsafe('SET ROLE app_owner')
  }

  /** The plan of an edit of the invoices, and the catalog reads made for a policy. */
  const planned = async (
    after: readonly object[],
    {
      before = [CLIENT, NOTE, DAYS, FEE] as readonly object[],
      extra = {},
      source = 'invoices',
    } = {}
  ) => {
    const run: string[] = []
    const inner = postgresTransactionLike(client)
    const tx = {
      ...inner,
      unsafe: (sql: string, params?: readonly unknown[]) => {
        run.push(sql)
        return inner.unsafe(sql, params as unknown[])
      },
    } as typeof inner
    const table = invoices(after, extra)
    const plan = planStructure({
      ...{ tx, table, source, physicalTableName: source },
      existingColumns: await Effect.runPromise(getExistingColumns(tx, source)),
      previousSchema: { tables: [invoices(before)] },
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([table]),
    })
    const stopped = await stoppedBy(plan)
    return {
      stopped,
      plan: stopped === undefined ? await Effect.runPromise(plan) : undefined,
      asked: run.filter((sql) => sql.includes('row_security_active')).length,
    }
  }

  test.each([['every record', 'false'] as const, ['one of them', `client <> 'Ana'`] as const])(
    'an edit that copies the table, or removes a field, stops when %s is hidden',
    async (_, shown) => {
      await client.unsafe(`INSERT INTO invoices (client) VALUES ('Bob')`)
      await hide('invoices', shown)
      const copied = await planned([CLIENT, NOTE, DAYS, { ...FEE, formula: 'days * rate' }])
      expect(copied.stopped).toContain('This edit copies the table')
      expect(stepsOf(copied.stopped)).toEqual([
        COMMAND('invoices'),
        'sovrium migrate',
        BACK_ON('invoices'),
      ])
      const removed = await planned([CLIENT, DAYS, FEE])
      expect(removed.stopped).toContain('whether removing `note` would delete values')
      expect(removed.stopped).toContain('allowDestructive: true')
      expect(stepsOf(removed.stopped)).toEqual([
        COMMAND('invoices'),
        'sovrium migrate',
        FORCE_AGAIN('invoices'),
      ])
    }
  )

  test('a limit added to a field copies the table, so it stops too', async () => {
    await hide('invoices')
    const { stopped } = await planned([CLIENT, NOTE, { ...DAYS, min: 0 }, FEE])
    expect(stopped).toContain('This edit copies the table')
  })

  test('an edit that copies and removes says first what allowing the removal would not settle', async () => {
    await hide('invoices')
    const { stopped } = await planned([CLIENT, DAYS, { ...FEE, formula: 'days * rate' }])
    expect(stopped).toContain('This edit copies the table')
  })

  test('a table renamed in the same edit is named to PostgreSQL as it is once the start has stopped', async () => {
    await client.unsafe('ALTER TABLE invoices RENAME TO bills')
    await hide('bills')
    const { stopped } = await planned([CLIENT, NOTE, DAYS, { ...FEE, formula: 'days * rate' }], {
      ...{ extra: { name: 'bills' }, source: 'bills' },
    })
    expect(stopped).toContain(`Table 'bills'`)
    // Then as the migration leaves it.
    expect(stepsOf(stopped)).toEqual([COMMAND('invoices'), 'sovrium migrate', BACK_ON('bills')])
    const removed = await planned([CLIENT, DAYS, FEE], {
      ...{ extra: { name: 'bills' }, source: 'bills' },
    })
    expect(stepsOf(removed.stopped)).toEqual([
      COMMAND('invoices'),
      'sovrium migrate',
      FORCE_AGAIN('bills'),
    ])
  })

  test('a removal the table allows goes on, a copy does not', async () => {
    await hide('invoices')
    const extra = { allowDestructive: true }
    const removed = await planned([CLIENT, DAYS, FEE], { extra })
    expect(removed.plan?.columnsToDrop).toEqual(['note'])
    const copied = await planned([CLIENT, NOTE, DAYS, { ...FEE, formula: 'days * rate' }], {
      extra,
    })
    expect(copied.stopped).toContain('This edit copies the table')
  })

  test('nothing edited, and an edit that neither copies nor removes, go on and ask nothing', async () => {
    await hide('invoices')
    const edits = [
      [CLIENT, NOTE, DAYS, FEE],
      [CLIENT, NOTE, DAYS, FEE, { id: 5, name: 'place', type: 'single-line-text' }],
      [CLIENT, { ...NOTE, name: 'remark' }, DAYS, FEE],
    ]
    for (const edit of edits) {
      const { stopped, asked } = await planned(edit)
      expect([stopped, asked]).toEqual([undefined, 0])
    }
  })

  test('a correction nobody asked for is left aside, and says so', async () => {
    await client.unsafe('ALTER TABLE invoices DROP COLUMN fee, ADD COLUMN fee text')
    await hide('invoices')
    const { plan } = await planned([CLIENT, NOTE, DAYS, FEE])
    expect(plan?.road).toBe('none')
    expect(plan?.stoodAside).toBe(true)
    expect(plan?.warnings).toHaveLength(1)
    expect(plan?.warnings[0]).toContain('needs a correction that would copy it')
    expect(stepsOf(plan?.warnings[0])).toEqual([
      COMMAND('invoices'),
      'sovrium migrate',
      BACK_ON('invoices'),
    ])
  })

  test('a column no field claims stays when nothing is edited, and stops an edit of its table', async () => {
    await client.unsafe('ALTER TABLE invoices ADD COLUMN ghost text')
    await hide('invoices')
    const same = await planned([CLIENT, NOTE, DAYS, FEE])
    expect([same.stopped, same.plan?.columnsToDrop]).toEqual([undefined, []])
    const place = { id: 5, name: 'place', type: 'single-line-text' }
    const edited = await planned([CLIENT, NOTE, DAYS, FEE, place])
    expect(edited.stopped).toContain('whether removing `ghost` would delete values')
  })

  test('a policy that does not apply to the owner of the table stops nothing', async () => {
    await client.unsafe('UPDATE invoices SET note = NULL')
    await hide('invoices', 'false', 'NO FORCE')
    expect((await planned([CLIENT, DAYS, FEE])).plan?.columnsToDrop).toEqual(['note'])
  })

  test('a column that reads as empty is not taken for empty', async () => {
    await hide('invoices')
    const tx = postgresTransactionLike(client)
    expect(await Effect.runPromise(holdsNoValue(tx, 'invoices', 'note'))).toBe(false)
  })

  test('a table the config no longer declares is not dropped for reading as empty', async () => {
    await client.unsafe('CREATE TABLE former (id serial PRIMARY KEY, title text)')
    await client.unsafe(`INSERT INTO former (title) VALUES ('kept')`)
    await hide('former')
    const drop = (allowDestructive: boolean) =>
      dropObsoleteTables(postgresTransactionLike(client), [invoices([CLIENT])], {
        allowDestructive,
      })
    const stopped = await stoppedBy(drop(false))
    expect(stopped).toContain('Refusing to drop table former')
    expect(stepsOf(stopped)).toEqual([COMMAND('former'), 'sovrium migrate', FORCE_AGAIN('former')])
    expect(await client.unsafe(`SELECT to_regclass('former') IS NOT NULL AS kept`)).toEqual([
      { kept: true },
    ])
  })

  test('links several fields share are not copied when some may be hidden', async () => {
    await client.unsafe(
      'CREATE TABLE invoices_tags (invoices_id integer, tags_id integer, PRIMARY KEY (invoices_id, tags_id))'
    )
    await client.unsafe('INSERT INTO invoices_tags VALUES (1, 1)')
    const tables = [
      invoices([CLIENT, links(5, 'topics'), links(6, 'moods')]),
      { id: 2, name: 'tags', fields: [CLIENT] } as unknown as Table,
    ]
    await hide('invoices_tags')
    const stopped = await stoppedBy(
      splitSharedLinkTables(postgresTransactionLike(client), tables, undefined)
    )
    expect(stopped).toContain('The link table invoices_tags')
    expect(stepsOf(stopped)).toEqual([COMMAND('invoices_tags'), 'sovrium migrate'])
    expect(stopped).toContain('create the policy again on each of them. Then start the app.')
  })
})
