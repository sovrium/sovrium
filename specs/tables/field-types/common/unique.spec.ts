/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'

/**
 * E2E Tests for Unique Field Property
 *
 * Source: src/domain/models/app/table/field-types/base-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (13 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * -010 to -013 (DEC-525): uniqueness covers live records only. A partial unique
 * index `<table>_<field>_key ... WHERE deleted_at IS NULL` replaces the table-level
 * constraint on both engines, and a database created with the constraint converts
 * on its first boot of the new version. The PostgreSQL catalog assertions of -001,
 * -004 and -005 read that index.
 *
 * -006 to -008 change `unique` on a table that ALREADY exists, on both engines in turn, on its own
 * and in an edit that also adds a field to that table (a column ALTER).
 */

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]
type Dialect = 'sqlite' | 'postgres'

/**
 * A team app. `members.email` and `invites.code` take the `unique` flag they are
 * given; `withNote` adds a `note` field to `invites`, which is a column ALTER in the same edit.
 */
const teamSchema = (flags: {
  readonly emailUnique: boolean
  readonly codeUnique: boolean
  readonly withNote: boolean
}) => ({
  name: 'team-app',
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, unique: flags.emailUnique },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'invites',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const, unique: flags.codeUnique },
        ...(flags.withNote ? [{ id: 2, name: 'note', type: 'single-line-text' as const }] : []),
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

const seedTeam = async (executeQuery: Fixtures['executeQuery']): Promise<void> => {
  await executeQuery([
    `INSERT INTO members (full_name, email) VALUES ('Ana Lima', 'ana@acme.test')`,
    `INSERT INTO members (full_name, email) VALUES ('Ben Okafor', 'ben@acme.test')`,
    `INSERT INTO invites (code) VALUES ('WELCOME-2026')`,
    `INSERT INTO invites (code) VALUES ('SPRING-10')`,
  ])
}

/** What {@link bootFailureMessage} returns when the boot was NOT refused. */
const BOOT_NOT_REFUSED = 'THE BOOT SUCCEEDED — no refusal was raised'

/** The message a refused boot produced, or {@link BOOT_NOT_REFUSED}. */
const bootFailureMessage = async (boot: () => Promise<unknown>): Promise<string> =>
  boot().then(
    () => BOOT_NOT_REFUSED,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

/** The column names of `table`, read from the engine's own catalog. */
const columnNames = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect,
  table: string
): Promise<readonly string[]> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}'`
      : `SELECT name FROM pragma_table_info('${table}')`
  )
  return (result.rows as ReadonlyArray<{ name: string }>).map((row) => row.name).toSorted()
}

/**
 * APP-TABLES-FIELD-UNIQUE-006: turning `unique` on for existing fields enforces it,
 * alone and in the same edit as an added field.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by the
 * `@spec` test and its regression step.
 */
const expectUniqueTurnedOnToBeEnforced = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: a populated team app with no unique field
    await startServerWithSchema(
      teamSchema({ emailUnique: false, codeUnique: false, withNote: false }),
      { databaseEngine: dialect, freshDatabase: true }
    )
    await seedTeam(executeQuery)

    // WHEN: the author marks `members.email` unique on its own, and `invites.code`
    // unique in the same edit that adds `invites.note`
    await startServerWithSchema(
      teamSchema({ emailUnique: true, codeUnique: true, withNote: true }),
      {
        databaseEngine: dialect,
      }
    )

    // THEN: every row survived
    const members = await executeQuery(`SELECT email FROM members ORDER BY id`)
    expect(members.rows, `members after the edit (${dialect})`).toEqual([
      { email: 'ana@acme.test' },
      { email: 'ben@acme.test' },
    ])

    // AND: a duplicate email is refused …
    await expect(
      executeQuery(`INSERT INTO members (full_name, email) VALUES ('Ana Twin', 'ana@acme.test')`),
      `a duplicate email was accepted (${dialect})`
    ).rejects.toThrow(/unique/i)

    // AND: … and so is a duplicate invite code, the field whose edit also added a column
    await expect(
      executeQuery(`INSERT INTO invites (code) VALUES ('WELCOME-2026')`),
      `a duplicate invite code was accepted (${dialect})`
    ).rejects.toThrow(/unique/i)

    // AND: a new value is still accepted — the refusals above are about uniqueness
    const fresh = await executeQuery(
      `INSERT INTO invites (code) VALUES ('AUTUMN-25') RETURNING code`
    )
    expect(fresh.rows, `a new invite code (${dialect})`).toEqual([{ code: 'AUTUMN-25' }])
  }
}

/**
 * APP-TABLES-FIELD-UNIQUE-007: turning `unique` on over duplicate values refuses the
 * boot, names what to fix, and changes nothing.
 */
const expectUniqueOverDuplicatesToBeRefused = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: two members share 'ana@acme.test'
    const v1 = teamSchema({ emailUnique: false, codeUnique: false, withNote: false })
    await startServerWithSchema(v1, { databaseEngine: dialect, freshDatabase: true })
    await seedTeam(executeQuery)
    await executeQuery(
      `INSERT INTO members (full_name, email) VALUES ('Ana Lima (old account)', 'ana@acme.test')`
    )
    const membersBefore = await executeQuery(`SELECT id, full_name, email FROM members ORDER BY id`)

    // WHEN: the author marks `members.email` unique, in an edit that also adds `invites.note`
    const failure = await bootFailureMessage(() =>
      startServerWithSchema(teamSchema({ emailUnique: true, codeUnique: false, withNote: true }), {
        databaseEngine: dialect,
      })
    )

    // THEN: the boot is refused naming the table, the field and a duplicated value
    expect(failure, `refusal names the table (${dialect})`).toMatch(/members/)
    expect(failure, `refusal names the field (${dialect})`).toMatch(/\bemail\b/)
    expect(failure, `refusal names a duplicated value (${dialect})`).toMatch(/ana@acme\.test/)

    // AND: it does not name a value that is not duplicated (the three above are its controls)
    expect(failure, `refusal names a unique value (${dialect})`).not.toMatch(/ben@acme\.test/)

    // AND: nothing changed — no column was added, no row moved …
    expect(
      await columnNames(executeQuery, dialect, 'invites'),
      `invites columns after the refusal (${dialect})`
    ).not.toContain('note')
    const membersAfter = await executeQuery(`SELECT id, full_name, email FROM members ORDER BY id`)
    expect(membersAfter.rows, `members after the refusal (${dialect})`).toEqual(membersBefore.rows)

    // AND: … and no scratch table was left for the next boot to collide with
    if (dialect === 'sqlite') {
      const scratch = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_migration_temp'`
      )
      expect(scratch.rows, 'a scratch table was left behind (sqlite)').toEqual([])
    }

    // AND: the database stays usable — the unchanged config boots again
    await startServerWithSchema(v1, { databaseEngine: dialect })
  }
}

/**
 * APP-TABLES-FIELD-UNIQUE-008: turning `unique` off drops the constraint, alone and
 * in the same edit as an added field.
 */
const expectUniqueTurnedOffToBeDropped = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: a populated team app whose email and invite code are unique
    await startServerWithSchema(
      teamSchema({ emailUnique: true, codeUnique: true, withNote: false }),
      {
        databaseEngine: dialect,
        freshDatabase: true,
      }
    )
    await seedTeam(executeQuery)
    // Positive control: the constraint the edit must drop is really there
    await expect(
      executeQuery(`INSERT INTO invites (code) VALUES ('WELCOME-2026')`),
      `the starting invite code was not unique (${dialect})`
    ).rejects.toThrow(/unique/i)

    // WHEN: the author drops `unique` from `members.email` on its own, and from
    // `invites.code` in the same edit that adds `invites.note`
    await startServerWithSchema(
      teamSchema({ emailUnique: false, codeUnique: false, withNote: true }),
      {
        databaseEngine: dialect,
      }
    )

    // THEN: a second member may share an email …
    await executeQuery(
      `INSERT INTO members (full_name, email) VALUES ('Ana Lima (shared inbox)', 'ana@acme.test')`
    )
    // AND: … and a second invite may reuse a code
    await executeQuery(`INSERT INTO invites (code) VALUES ('WELCOME-2026')`)
    const codes = await executeQuery(
      `SELECT COUNT(*) AS n FROM invites WHERE code = 'WELCOME-2026'`
    )
    expect(Number(codes.rows[0]?.['n']), `invite codes after the edit (${dialect})`).toBe(2)
  }
}

/**
 * A product catalog keyed on its `code`, which the author ALSO marks unique —
 * a common way to say "a code is never reused". SQLite folds `UNIQUE (code)`
 * into the primary key's own index, so its catalog lists that index with
 * origin `pk`, never `u`.
 */
const keyedCatalogSchema = {
  name: 'catalog-app',
  tables: [
    {
      id: 1,
      name: 'items',
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const, required: true, unique: true },
        { id: 2, name: 'label', type: 'single-line-text' as const, required: true },
      ],
      primaryKey: { type: 'composite' as const, fields: ['code'] },
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * The physical identity of `items`: on SQLite its root page and stored DDL, on
 * PostgreSQL its catalog oid and constraint names. A rebuild (create
 * `items_migration_temp`, copy, drop, rename) mints a new table, so the root
 * page or the oid moves even when the copy is perfect — which residue checks
 * and row comparisons cannot see, because a SUCCESSFUL rebuild cleans up after
 * itself and copies every row.
 */
const itemsIdentity = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<readonly Record<string, unknown>[]> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT 'public.items'::regclass::oid::text AS oid, (SELECT string_agg(conname, ',' ORDER BY conname) FROM pg_constraint WHERE conrelid = 'public.items'::regclass) AS constraints`
      : `SELECT rootpage, sql FROM sqlite_master WHERE type = 'table' AND name = 'items'`
  )
  return result.rows
}

/** Every catalog object whose name or definition still carries the rebuild's scratch name. */
const scratchResidue = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<readonly Record<string, unknown>[]> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT conname AS name FROM pg_constraint WHERE conname LIKE '%migration_temp%' UNION ALL SELECT relname AS name FROM pg_class WHERE relname LIKE '%migration_temp%'`
      : `SELECT name FROM sqlite_master WHERE name LIKE '%migration_temp%' OR sql LIKE '%migration_temp%'`
  )
  return result.rows
}

/**
 * APP-TABLES-FIELD-UNIQUE-009: a primary-key field also declared unique boots a
 * second time with the same config without rebuilding the table, and stays unique.
 */
const expectUniquePrimaryKeyToSurviveReboot = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: a populated catalog whose key `code` is also declared unique
    await startServerWithSchema(keyedCatalogSchema, {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await executeQuery([
      `INSERT INTO items (code, label) VALUES ('SKU-1001', 'Walnut desk')`,
      `INSERT INTO items (code, label) VALUES ('SKU-1002', 'Oak shelf')`,
    ])
    const rowsQuery =
      dialect === 'sqlite'
        ? `SELECT rowid, code, label FROM items ORDER BY code`
        : `SELECT code, label FROM items ORDER BY code`
    const identityBefore = await itemsIdentity(executeQuery, dialect)
    const rowsBefore = await executeQuery(rowsQuery)
    expect(identityBefore, `items exists after the first boot (${dialect})`).toHaveLength(1)

    // WHEN: the app boots again with the very same config
    await startServerWithSchema(keyedCatalogSchema, { databaseEngine: dialect })

    // THEN: the table was not rebuilt — same root page and DDL (SQLite), same oid
    // and constraint names (PostgreSQL)
    expect(
      await itemsIdentity(executeQuery, dialect),
      `items was rebuilt by an unchanged boot (${dialect})`
    ).toEqual(identityBefore)

    // AND: no catalog object carries the rebuild's scratch name
    expect(
      await scratchResidue(executeQuery, dialect),
      `a migration_temp name is left in the catalog (${dialect})`
    ).toEqual([])

    // AND: the rows are untouched
    expect(
      (await executeQuery(rowsQuery)).rows,
      `items rows after the reboot (${dialect})`
    ).toEqual(rowsBefore.rows)

    // AND: the code is still unique …
    await expect(
      executeQuery(`INSERT INTO items (code, label) VALUES ('SKU-1001', 'Walnut desk (copy)')`),
      `a duplicate code was accepted after the reboot (${dialect})`
    ).rejects.toThrow(/unique/i)

    // AND: … while a new code is still accepted — the refusal above is about uniqueness
    const fresh = await executeQuery(
      `INSERT INTO items (code, label) VALUES ('SKU-1003', 'Pine stool') RETURNING code`
    )
    expect(fresh.rows, `a new item code (${dialect})`).toEqual([{ code: 'SKU-1003' }])
  }
}

/**
 * A mailing list: one subscriber per email address. A reader removed from the list can be added
 * back, although the row holding her address sits in the trash.
 */
const mailingListSchema = (emailUnique = true) => ({
  name: 'mailing-list',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'subscribers',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true, unique: emailUnique },
        { id: 2, name: 'full_name', type: 'single-line-text' as const },
      ],
    },
  ],
})

/** The ids of the records of `subscribers` a list answers, read through the records API. */
const subscriberIds = async (
  request: Fixtures['request'],
  path: '/api/tables/subscribers/records' | '/api/tables/subscribers/trash'
): Promise<readonly string[]> => {
  const body = (await (await request.get(path)).json()) as {
    readonly records: readonly { readonly id: string | number }[]
  }
  return body.records.map((record) => String(record.id))
}

/**
 * APP-TABLES-FIELD-UNIQUE-010: a value held only by a record in the trash can be
 * used again, and stays unique among live records.
 */
const expectTrashedValueToBeReusable = async ({
  startServerWithSchema,
  createAuthenticatedUser,
  request,
}: Pick<
  Fixtures,
  'startServerWithSchema' | 'createAuthenticatedUser' | 'request'
>): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: Inès subscribed, then was removed from the list — her record is in the trash
    await startServerWithSchema(mailingListSchema(), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await createAuthenticatedUser()
    const first = await request.post('/api/tables/subscribers/records', {
      data: { fields: { email: 'ines@atelier.test', full_name: 'Inès Garnier' } },
    })
    expect(first.status(), `first subscription (${dialect})`).toBe(201)
    const trashedId = String((await first.json()).id)
    const removed = await request.delete(`/api/tables/subscribers/records/${trashedId}`)
    expect(removed.status(), `removal (${dialect})`).toBe(204)

    // WHEN: she subscribes again with the same address
    const again = await request.post('/api/tables/subscribers/records', {
      data: { fields: { email: 'ines@atelier.test', full_name: 'Inès Garnier' } },
    })

    // THEN: the new subscription is created
    expect(again.status(), `subscribing again after a removal (${dialect})`).toBe(201)
    const liveId = String((await again.json()).id)

    // AND: the list holds the new record only, and the trash still holds the old one
    expect(
      await subscriberIds(request, '/api/tables/subscribers/records'),
      `live (${dialect})`
    ).toEqual([liveId])
    expect(
      await subscriberIds(request, '/api/tables/subscribers/trash'),
      `trash (${dialect})`
    ).toEqual([trashedId])

    // AND: the address is still unique among live records — a second live
    // subscription with it is refused
    const duplicate = await request.post('/api/tables/subscribers/records', {
      data: { fields: { email: 'ines@atelier.test', full_name: 'Inès (second form)' } },
    })
    expect(duplicate.status(), `a live duplicate (${dialect})`).toBe(409)
    expect((await duplicate.json()).code, `a live duplicate (${dialect})`).toBe('CONFLICT')
  }
}

/** A trashed row as the boot sees it: `deleted_at` set, in the engine's own form. */
const TRASHED_AT = `'2026-09-01T08:00:00.000Z'`

/**
 * APP-TABLES-FIELD-UNIQUE-011: turning `unique` on is accepted when the only
 * duplicates of a value sit in the trash, and refuses a live duplicate afterwards.
 */
const expectTrashOnlyDuplicatesToBeAccepted = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: a list without unique emails, where Ana's address is held twice —
    // once by her live record, once by an old record in the trash
    await startServerWithSchema(mailingListSchema(false), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await executeQuery([
      `INSERT INTO subscribers (email, full_name) VALUES ('ana@acme.test', 'Ana Lima')`,
      `INSERT INTO subscribers (email, full_name, deleted_at) VALUES ('ana@acme.test', 'Ana Lima (old)', ${TRASHED_AT})`,
      `INSERT INTO subscribers (email, full_name) VALUES ('ben@acme.test', 'Ben Okafor')`,
    ])

    // WHEN: the author marks the email unique
    const failure = await bootFailureMessage(() =>
      startServerWithSchema(mailingListSchema(true), { databaseEngine: dialect })
    )

    // THEN: the boot is accepted — the duplicate in the trash does not count
    expect(failure, `turning unique on over a trashed duplicate (${dialect})`).toBe(
      BOOT_NOT_REFUSED
    )

    // AND: the trashed record is still there, still in the trash
    const kept = await executeQuery(
      `SELECT full_name FROM subscribers WHERE email = 'ana@acme.test' AND deleted_at IS NOT NULL`
    )
    expect(kept.rows, `the trashed record (${dialect})`).toEqual([{ full_name: 'Ana Lima (old)' }])

    // AND: the email is now unique among live records
    await expect(
      executeQuery(
        `INSERT INTO subscribers (email, full_name) VALUES ('ben@acme.test', 'Ben twin')`
      ),
      `a live duplicate was accepted (${dialect})`
    ).rejects.toThrow(/unique/i)
  }
}

/** Whether `subscribers.email` is still held by the table-level constraint of 0.37 and earlier. */
const legacyConstraintCount = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<number> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'public.subscribers'::regclass AND contype = 'u'`
      : `SELECT count(*) AS n FROM pragma_index_list('subscribers') WHERE origin = 'u'`
  )
  return Number(result.rows[0]?.['n'])
}

/**
 * Put `subscribers` back in the shape 0.37 created it in: `email` held by a
 * table-level UNIQUE constraint named `subscribers_email_key`. Derived from the
 * live catalog, and a no-op when the table already has that shape. On SQLite the
 * table is rebuilt with the constraint in its `CREATE TABLE` text, because a
 * constraint cannot be added in place; nothing here writes `sqlite_master`.
 */
const forgeLegacyUniqueConstraint = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<void> => {
  if ((await legacyConstraintCount(executeQuery, dialect)) > 0) return
  if (dialect === 'postgres') {
    await executeQuery([
      `DROP INDEX IF EXISTS subscribers_email_key`,
      `ALTER TABLE subscribers ADD CONSTRAINT subscribers_email_key UNIQUE (email)`,
    ])
    return
  }
  const table = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'subscribers'`
  )
  const liveDdl = String(table.rows[0]?.['sql'])
  const dependents = await executeQuery(
    `SELECT sql FROM sqlite_master WHERE tbl_name = 'subscribers' AND type IN ('index', 'trigger') AND sql IS NOT NULL AND name <> 'subscribers_email_key' ORDER BY type, name`
  )
  const legacyDdl = `${liveDdl.slice(0, liveDdl.lastIndexOf(')'))}, CONSTRAINT subscribers_email_key UNIQUE ("email"))`
  await executeQuery([
    'PRAGMA foreign_keys = OFF',
    'ALTER TABLE subscribers RENAME TO subscribers__legacy',
    legacyDdl,
    'INSERT INTO subscribers SELECT * FROM subscribers__legacy',
    'DROP TABLE subscribers__legacy',
    ...dependents.rows.map((row) => String(row['sql'])),
    'PRAGMA foreign_keys = ON',
  ])
}

/** The definition of the index that now holds `subscribers.email` unique, as the engine prints it. */
const emailIndexDefinition = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<string> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT indexdef AS def FROM pg_indexes WHERE tablename = 'subscribers' AND indexname = 'subscribers_email_key'`
      : `SELECT sql AS def FROM sqlite_master WHERE type = 'index' AND name = 'subscribers_email_key'`
  )
  return String(result.rows[0]?.['def'] ?? '')
}

/** The physical identity of `subscribers` and of its email index: oids, or root pages. */
const subscribersIdentity = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<readonly Record<string, unknown>[]> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT relname AS name, oid::text AS id FROM pg_class WHERE relname IN ('subscribers', 'subscribers_email_key') ORDER BY relname`
      : `SELECT name, rootpage AS id, sql FROM sqlite_master WHERE tbl_name = 'subscribers' ORDER BY type, name`
  )
  return result.rows
}

/**
 * A mailing list created by 0.37 — `email` under a table-level constraint —
 * holding a live record and a trashed one, then booted by this version with the
 * same config. Shared by APP-TABLES-FIELD-UNIQUE-012 and -013.
 */
const bootLegacyMailingList = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<readonly Record<string, unknown>[]> => {
  // GIVEN: the list, with Ana subscribed and Ben's old record in the trash
  await startServerWithSchema(mailingListSchema(), { databaseEngine: dialect, freshDatabase: true })
  await executeQuery([
    `INSERT INTO subscribers (email, full_name) VALUES ('ana@acme.test', 'Ana Lima')`,
    `INSERT INTO subscribers (email, full_name, deleted_at) VALUES ('ben@acme.test', 'Ben Okafor', ${TRASHED_AT})`,
  ])
  // AND: the table in the shape 0.37 left it — positive control that the shape landed
  await forgeLegacyUniqueConstraint(executeQuery, dialect)
  expect(
    await legacyConstraintCount(executeQuery, dialect),
    `the 0.37 constraint before the upgrade (${dialect})`
  ).toBe(1)
  const rowsBefore = await executeQuery(`SELECT id, email, full_name FROM subscribers ORDER BY id`)

  // WHEN: this version boots over it, the config unchanged
  await startServerWithSchema(mailingListSchema(), { databaseEngine: dialect })
  return rowsBefore.rows
}

/**
 * APP-TABLES-FIELD-UNIQUE-012: a database whose unique field was created under a
 * table-level constraint is converted on the first boot of this version, even
 * though its config did not change, and keeps every row.
 */
const expectLegacyConstraintToBeConverted = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const rowsBefore = await bootLegacyMailingList(startServerWithSchema, executeQuery, dialect)

    // THEN: the table-level constraint is gone …
    expect(
      await legacyConstraintCount(executeQuery, dialect),
      `the 0.37 constraint after the upgrade (${dialect})`
    ).toBe(0)

    // AND: … replaced by a unique index over live records, under the same name
    expect(
      await emailIndexDefinition(executeQuery, dialect),
      `the email index (${dialect})`
    ).toMatch(
      /CREATE UNIQUE INDEX "?subscribers_email_key"?[\s\S]*WHERE \(?"?deleted_at"? IS NULL\)?/i
    )

    // AND: every row is kept, with its id
    expect(
      (await executeQuery(`SELECT id, email, full_name FROM subscribers ORDER BY id`)).rows,
      `rows after the upgrade (${dialect})`
    ).toEqual(rowsBefore)

    // AND: Ben's address, held only in the trash, can be used again …
    await executeQuery(
      `INSERT INTO subscribers (email, full_name) VALUES ('ben@acme.test', 'Ben Okafor')`
    )

    // AND: … while Ana's, held by a live record, is still refused
    await expect(
      executeQuery(
        `INSERT INTO subscribers (email, full_name) VALUES ('ana@acme.test', 'Ana twin')`
      ),
      `a live duplicate was accepted after the upgrade (${dialect})`
    ).rejects.toThrow(/unique/i)
  }
}

/**
 * APP-TABLES-FIELD-UNIQUE-013: once converted, the next boot with the same config
 * changes nothing — no table rebuilt, no index recreated.
 */
const expectConvertedTableToStayQuiet = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: a 0.37 list, converted by its first boot of this version — positive
    // control that the conversion ran, so the identity below is the converted one
    await bootLegacyMailingList(startServerWithSchema, executeQuery, dialect)
    expect(
      await legacyConstraintCount(executeQuery, dialect),
      `the 0.37 constraint after the first boot (${dialect})`
    ).toBe(0)
    const identityBefore = await subscribersIdentity(executeQuery, dialect)
    expect(
      identityBefore.map((row) => row['name']),
      `the table and its email index (${dialect})`
    ).toEqual(expect.arrayContaining(['subscribers', 'subscribers_email_key']))

    // WHEN: the app boots again, the config unchanged
    await startServerWithSchema(mailingListSchema(), { databaseEngine: dialect })

    // THEN: neither the table nor its index was recreated
    expect(
      await subscribersIdentity(executeQuery, dialect),
      `subscribers was rebuilt by an unchanged boot (${dialect})`
    ).toEqual(identityBefore)

    // AND: no scratch object of a rebuild is left behind
    expect(
      (
        await executeQuery(
          dialect === 'postgres'
            ? `SELECT relname AS name FROM pg_class WHERE relname LIKE '%migration_temp%' OR relname LIKE '%__legacy%'`
            : `SELECT name FROM sqlite_master WHERE name LIKE '%migration_temp%' OR name LIKE '%__legacy%'`
        )
      ).rows,
      `scratch objects (${dialect})`
    ).toEqual([])
  }
}

/**
 * A team directory whose two unique fields spell the same `<table>_<field>`
 * text: `team_member` + `email` and `team` + `member_email` both read
 * `team_member_email`. An index name is shared by the whole database (and by a
 * whole schema on PostgreSQL), so a unique index named `<table>_<field>_key`
 * for each would be the same name twice.
 */
const teamDirectorySchema = {
  name: 'team-directory',
  tables: [
    {
      id: 1,
      name: 'team_member',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'email', type: 'email' as const, unique: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'team',
      fields: [
        { id: 1, name: 'team_name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'member_email', type: 'email' as const, unique: true },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** The name both unique fields of {@link teamDirectorySchema} derive. */
const SHARED_KEY_NAME = 'team_member_email_key'

/**
 * Both unique fields of {@link teamDirectorySchema} refuse a live duplicate:
 * a first value is accepted in each table (positive control that the inserts
 * reach the table), and the same value again is refused in each.
 */
const expectEachTeamFieldToRefuseADuplicate = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<void> => {
  await executeQuery([
    `INSERT INTO team_member (full_name, email) VALUES ('Ana Lima', 'ana@acme.test')`,
    `INSERT INTO team (team_name, member_email) VALUES ('Platform', 'lead@acme.test')`,
  ])
  await expect(
    executeQuery(`INSERT INTO team_member (full_name, email) VALUES ('Ana twin', 'ana@acme.test')`),
    `team_member.email accepted a duplicate (${dialect})`
  ).rejects.toThrow(/unique/i)
  await expect(
    executeQuery(`INSERT INTO team (team_name, member_email) VALUES ('Infra', 'lead@acme.test')`),
    `team.member_email accepted a duplicate (${dialect})`
  ).rejects.toThrow(/unique/i)
}

/**
 * APP-TABLES-FIELD-UNIQUE-014: two unique fields whose `<table>_<field>` text is
 * the same each get their own unique index, on both engines.
 */
const expectCollidingKeyNamesToBeEnforced = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: the team directory, booted on an empty database
    await startServerWithSchema(teamDirectorySchema, {
      databaseEngine: dialect,
      freshDatabase: true,
    })

    // WHEN: the same address is entered twice in each table
    // THEN: each table refuses its duplicate
    await expectEachTeamFieldToRefuseADuplicate(executeQuery, dialect)
  }
}

/** Every live-rows unique index of the two team tables, with the table it is on. */
const teamUniqueIndexes = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: Dialect
): Promise<ReadonlyArray<{ readonly name: string; readonly table: string }>> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT indexname AS name, tablename AS "table" FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('team_member', 'team') AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexdef ILIKE '%deleted_at IS NULL%'`
      : `SELECT name, tbl_name AS "table" FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('team_member', 'team') AND sql LIKE 'CREATE UNIQUE INDEX%' AND sql LIKE '%deleted_at IS NULL%'`
  )
  return result.rows as ReadonlyArray<{ readonly name: string; readonly table: string }>
}

/**
 * APP-TABLES-FIELD-UNIQUE-015: a database an earlier version left with the
 * shared name on ONE of the two tables (the other field unenforced) starts on
 * this version and ends with both fields enforced.
 *
 * The earlier shape is forged on the SECOND table, `team`, so that an engine keeping the plain name
 * for the first table declared finds it taken.
 */
const expectSharedKeyNameLeftByAnEarlierVersionToBeRepaired = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: the team directory as an earlier version left it: the shared name
    // held by `team.member_email`, and no unique index on `team_member.email`
    await startServerWithSchema(teamDirectorySchema, {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    const created = await teamUniqueIndexes(executeQuery, dialect)
    await executeQuery([
      ...created.map((index) => `DROP INDEX "${index.name}"`),
      `CREATE UNIQUE INDEX ${SHARED_KEY_NAME} ON team (member_email) WHERE deleted_at IS NULL`,
    ])
    // AND: positive control that the forged shape landed
    expect(await teamUniqueIndexes(executeQuery, dialect), `the forged shape (${dialect})`).toEqual(
      [{ name: SHARED_KEY_NAME, table: 'team' }]
    )

    // WHEN: this version starts over it, the config unchanged
    await startServerWithSchema(teamDirectorySchema, { databaseEngine: dialect })

    // THEN: the start succeeded, each table holds a unique index of its own …
    const tablesHeld = (await teamUniqueIndexes(executeQuery, dialect))
      .map((index) => index.table)
      .toSorted()
    expect(tablesHeld, `the tables holding a unique index (${dialect})`).toEqual([
      'team',
      'team_member',
    ])

    // AND: … and each refuses a duplicate
    await expectEachTeamFieldToRefuseADuplicate(executeQuery, dialect)
  }
}

test.describe('US-TABLES-FIELD-TYPES-COMMON-UNIQUE: Unique Field Property', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-UNIQUE-001: should prevent duplicate values when field has unique: true',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: field with unique: true
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email', unique: true, required: true },
              { id: 3, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(["INSERT INTO users (email, name) VALUES ('alice@example.com', 'Alice')"])

      // WHEN: field migration creates UNIQUE constraint
      // THEN: PostgreSQL prevents duplicate values in column
      const uniqueConstraint = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%email%'"
      )
      // THEN: assertion
      expect(uniqueConstraint.count).toBe('1')

      // Duplicate value should be rejected
      // THEN: assertion
      await expect(
        executeQuery(
          "INSERT INTO users (email, name) VALUES ('alice@example.com', 'Alice Duplicate')"
        )
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      // Different value should succeed
      const validInsert = await executeQuery(
        "INSERT INTO users (email, name) VALUES ('bob@example.com', 'Bob') RETURNING email"
      )
      // THEN: assertion
      expect(validInsert.email).toBe('bob@example.com')
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-002: should allow duplicate values when field has unique: false (default)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: field with unique: false (default)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'category', type: 'single-line-text', unique: false },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO products (name, category) VALUES ('Product 1', 'Electronics'), ('Product 2', 'Electronics')",
      ])

      // WHEN: field migration creates column without UNIQUE constraint
      // THEN: PostgreSQL allows duplicate values in column
      const noUniqueConstraint = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='products' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%category%'"
      )
      // THEN: assertion
      expect(noUniqueConstraint.count).toBe('0')

      // Duplicate values should be allowed
      const duplicatesExist = await executeQuery(
        "SELECT COUNT(*) as count FROM products WHERE category = 'Electronics'"
      )
      // THEN: assertion
      expect(duplicatesExist.count).toBe('2')

      // Additional duplicate should succeed
      const additionalDuplicate = await executeQuery(
        "INSERT INTO products (name, category) VALUES ('Product 3', 'Electronics') RETURNING id"
      )
      // THEN: assertion
      expect(additionalDuplicate.id).toBe(3)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-003: should fail migration when attempting to add UNIQUE constraint with existing duplicates',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: unique field with existing duplicate values (placeholder table required by validation)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 999,
            name: 'placeholder',
            fields: [{ id: 1, name: 'id', type: 'integer' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        'DROP TABLE IF EXISTS accounts',
        'CREATE TABLE accounts (id SERIAL PRIMARY KEY, username VARCHAR(255))',
        "INSERT INTO accounts (username) VALUES ('alice'), ('bob'), ('alice')",
      ])

      // WHEN: attempting to add UNIQUE constraint
      const currentlyNonUnique = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='accounts' AND constraint_type='UNIQUE'"
      )
      // THEN: assertion
      expect(currentlyNonUnique.count).toBe('0')

      const duplicatesExist = await executeQuery(
        'SELECT username, COUNT(*) as count FROM accounts GROUP BY username HAVING COUNT(*) > 1'
      )
      // THEN: assertion
      expect(duplicatesExist.username).toBe('alice')
      expect(duplicatesExist.count).toBe('2')

      // THEN: PostgreSQL migration fails if existing duplicates present
      await expect(
        executeQuery(
          'ALTER TABLE accounts ADD CONSTRAINT accounts_username_unique UNIQUE (username)'
        )
      ).rejects.toThrow(/could not create unique index/)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-004: should automatically create index for efficient lookups when UNIQUE constraint is added',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: unique constraint creates automatic index
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'sessions',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'token',
                type: 'single-line-text',
                unique: true,
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(["INSERT INTO sessions (token) VALUES ('abc123'), ('def456')"])

      // WHEN: UNIQUE constraint is added
      // THEN: PostgreSQL automatically creates index for efficient lookups
      const uniqueConstraint = await executeQuery(
        "SELECT indexname AS constraint_name FROM pg_indexes WHERE tablename='sessions' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'"
      )
      // THEN: assertion
      expect(uniqueConstraint.constraint_name).toBe('sessions_token_key')

      const automaticIndex = await executeQuery(
        "SELECT indexname FROM pg_indexes WHERE tablename='sessions' AND indexname LIKE '%token%'"
      )
      // THEN: assertion
      expect(automaticIndex.indexname).toBe('sessions_token_key')

      const fastLookup = await executeQuery("SELECT id FROM sessions WHERE token = 'abc123'")
      // THEN: assertion
      expect(fastLookup.id).toBe(1)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-005: should allow multiple NULLs when unique field allows NULL values (SQL standard)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: unique field allows NULL values (SQL standard)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'contacts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'phone',
                type: 'phone-number',
                unique: true,
                required: false,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(["INSERT INTO contacts (phone) VALUES (NULL), (NULL), ('555-1234')"])

      // WHEN: multiple NULL values inserted
      // THEN: PostgreSQL allows multiple NULLs (NULL != NULL)
      const uniqueConstraintExists = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='contacts' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'"
      )
      // THEN: assertion
      expect(uniqueConstraintExists.count).toBe('1')

      const multipleNulls = await executeQuery(
        'SELECT COUNT(*) as count FROM contacts WHERE phone IS NULL'
      )
      // THEN: assertion
      expect(multipleNulls.count).toBe('2')

      // Additional NULL should succeed
      const additionalNull = await executeQuery(
        'INSERT INTO contacts (phone) VALUES (NULL) RETURNING id'
      )
      // THEN: assertion
      expect(additionalNull.id).toBe(4)

      // Duplicate non-NULL should be rejected
      // THEN: assertion
      await expect(
        executeQuery("INSERT INTO contacts (phone) VALUES ('555-1234')")
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-006: should enforce unique once it is turned on for an existing field, on both engines, even in an edit that adds a field to the same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated team app with no unique field, on each engine in turn
      // WHEN: `members.email` turns unique alone, `invites.code` alongside an added field
      // THEN: rows survive and both duplicates are refused
      await expectUniqueTurnedOnToBeEnforced(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-007: should refuse to turn unique on over duplicate values, naming the table, the field and a duplicated value, and change nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: two members share an email, on each engine in turn
      // WHEN: the author marks the email unique in an edit that also adds a field
      // THEN: the boot is refused with an actionable message and nothing is applied
      await expectUniqueOverDuplicatesToBeRefused(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-008: should drop the unique constraint once unique is turned off, on both engines, even in an edit that adds a field to the same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated team app whose email and invite code are unique
      // WHEN: `members.email` loses unique alone, `invites.code` alongside an added field
      // THEN: both columns accept a duplicate
      await expectUniqueTurnedOffToBeDropped(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-009: should not rebuild a table whose primary-key field is also declared unique when the same config boots again, on both engines, and keep the key unique',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated catalog keyed on `code`, which is also declared unique
      // WHEN: the app boots a second time with the same config
      // THEN: the table keeps its physical identity and a duplicate code is refused
      await expectUniquePrimaryKeyToSurviveReboot(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-010: should accept a value again once the only record holding it is in the trash, on both engines, and keep it unique among live records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: a subscriber removed from a mailing list, her record in the trash
      // WHEN: she subscribes again with the same address
      // THEN: she is added; the trash keeps the old record; a second live copy is refused
      await expectTrashedValueToBeReusable({
        startServerWithSchema,
        createAuthenticatedUser,
        request,
      })
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-011: should accept turning unique on when the only duplicates of a value sit in the trash, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an address held by a live record and by a trashed one
      // WHEN: the author marks the email unique
      // THEN: the boot is accepted, the trashed record kept, a live duplicate refused
      await expectTrashOnlyDuplicatesToBeAccepted(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-012: should convert a unique field created under a table-level constraint on the first boot of a new version, with an unchanged config, keeping every row, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a list whose email is held unique the way 0.37 created it
      // WHEN: this version boots over it with the same config
      // THEN: the constraint becomes a unique index over live records, rows kept
      await expectLegacyConstraintToBeConverted(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-013: should change nothing on the boot after the conversion, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a list converted by its first boot of this version
      // WHEN: it boots again with the same config
      // THEN: the table and its index keep their physical identity
      await expectConvertedTableToStayQuiet(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-014: should hold each of two unique fields whose table and field names spell the same text with its own unique index, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: `team_member.email` and `team.member_email`, both unique, on each engine in turn
      // WHEN: the same address is entered twice in each table
      // THEN: each table refuses its duplicate
      await expectCollidingKeyNamesToBeEnforced(startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-TABLES-FIELD-UNIQUE-015: should start over a database where one of two such fields holds the shared index name and end with both fields enforced, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an earlier version's database, the shared name held by one table only
      // WHEN: this version starts over it with the same config
      // THEN: the start succeeds and both fields refuse a duplicate
      await expectSharedKeyNameLeftByAnEarlierVersionToBeRepaired(
        startServerWithSchema,
        executeQuery
      )
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly one test)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-UNIQUE-REGRESSION: user can complete full unique-field workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, request }) => {
      // Every step from -006 on boots both engines: the walk runs near three minutes alone.
      test.setTimeout(300_000)

      await test.step('APP-TABLES-FIELD-UNIQUE-001: Prevent duplicate values when field has unique: true', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email', unique: true, required: true },
                { id: 3, name: 'name', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          "INSERT INTO users (email, name) VALUES ('alice@example.com', 'Alice')",
        ])
        const uniqueConstraint = await executeQuery(
          "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%email%'"
        )
        expect(uniqueConstraint.count).toBe('1')
        await expect(
          executeQuery(
            "INSERT INTO users (email, name) VALUES ('alice@example.com', 'Alice Duplicate')"
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
        const validInsert = await executeQuery(
          "INSERT INTO users (email, name) VALUES ('bob@example.com', 'Bob') RETURNING email"
        )
        expect(validInsert.email).toBe('bob@example.com')
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-002: Allow duplicate values when field has unique: false (default)', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'category', type: 'single-line-text', unique: false },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          "INSERT INTO products (name, category) VALUES ('Product 1', 'Electronics'), ('Product 2', 'Electronics')",
        ])
        const noUniqueConstraint = await executeQuery(
          "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='products' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname LIKE '%category%'"
        )
        expect(noUniqueConstraint.count).toBe('0')
        const duplicatesExist = await executeQuery(
          "SELECT COUNT(*) as count FROM products WHERE category = 'Electronics'"
        )
        expect(duplicatesExist.count).toBe('2')
        const additionalDuplicate = await executeQuery(
          "INSERT INTO products (name, category) VALUES ('Product 3', 'Electronics') RETURNING id"
        )
        expect(additionalDuplicate.id).toBe(3)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-003: Fail migration when adding UNIQUE with existing duplicates', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 999,
              name: 'placeholder',
              fields: [{ id: 1, name: 'id', type: 'integer' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery([
          'DROP TABLE IF EXISTS accounts',
          'CREATE TABLE accounts (id SERIAL PRIMARY KEY, username VARCHAR(255))',
          "INSERT INTO accounts (username) VALUES ('alice'), ('bob'), ('alice')",
        ])
        const currentlyNonUnique = await executeQuery(
          "SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='accounts' AND constraint_type='UNIQUE'"
        )
        expect(currentlyNonUnique.count).toBe('0')
        const duplicatesExist = await executeQuery(
          'SELECT username, COUNT(*) as count FROM accounts GROUP BY username HAVING COUNT(*) > 1'
        )
        expect(duplicatesExist.username).toBe('alice')
        expect(duplicatesExist.count).toBe('2')
        await expect(
          executeQuery(
            'ALTER TABLE accounts ADD CONSTRAINT accounts_username_unique UNIQUE (username)'
          )
        ).rejects.toThrow(/could not create unique index/)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-004: Auto-create index for efficient lookups with UNIQUE constraint', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'sessions',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'token',
                  type: 'single-line-text',
                  unique: true,
                  required: true,
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery(["INSERT INTO sessions (token) VALUES ('abc123'), ('def456')"])
        const uniqueConstraint = await executeQuery(
          "SELECT indexname AS constraint_name FROM pg_indexes WHERE tablename='sessions' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'"
        )
        expect(uniqueConstraint.constraint_name).toBe('sessions_token_key')
        const automaticIndex = await executeQuery(
          "SELECT indexname FROM pg_indexes WHERE tablename='sessions' AND indexname LIKE '%token%'"
        )
        expect(automaticIndex.indexname).toBe('sessions_token_key')
        const fastLookup = await executeQuery("SELECT id FROM sessions WHERE token = 'abc123'")
        expect(fastLookup.id).toBe(1)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-005: Allow multiple NULLs when unique field allows NULL (SQL standard)', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'contacts',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'phone',
                  type: 'phone-number',
                  unique: true,
                  required: false,
                },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
        })
        await executeQuery(["INSERT INTO contacts (phone) VALUES (NULL), (NULL), ('555-1234')"])
        const uniqueConstraintExists = await executeQuery(
          "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='contacts' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'"
        )
        expect(uniqueConstraintExists.count).toBe('1')
        const multipleNulls = await executeQuery(
          'SELECT COUNT(*) as count FROM contacts WHERE phone IS NULL'
        )
        expect(multipleNulls.count).toBe('2')
        const additionalNull = await executeQuery(
          'INSERT INTO contacts (phone) VALUES (NULL) RETURNING id'
        )
        expect(additionalNull.id).toBe(4)
        await expect(
          executeQuery("INSERT INTO contacts (phone) VALUES ('555-1234')")
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-006: Enforce unique turned on for an existing field, on both engines', async () => {
        await expectUniqueTurnedOnToBeEnforced(startServerWithSchema, executeQuery)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-007: Refuse unique over duplicates, naming table, field and value, changing nothing', async () => {
        await expectUniqueOverDuplicatesToBeRefused(startServerWithSchema, executeQuery)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-008: Drop the constraint once unique is turned off, on both engines', async () => {
        await expectUniqueTurnedOffToBeDropped(startServerWithSchema, executeQuery)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-009: Reboot a unique primary key without rebuilding it, on both engines', async () => {
        await expectUniquePrimaryKeyToSurviveReboot(startServerWithSchema, executeQuery)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-REGRESSION-2 + APP-TABLES-FIELD-UNIQUE-010: a trashed value can be used again, on both engines', async () => {
        await expectTrashedValueToBeReusable({
          startServerWithSchema,
          createAuthenticatedUser,
          request,
        })
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-011: duplicates in the trash do not refuse unique, on both engines', async () => {
        await expectTrashOnlyDuplicatesToBeAccepted(startServerWithSchema, executeQuery)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-012: a 0.37 constraint converts on an unchanged boot, on both engines', async () => {
        await expectLegacyConstraintToBeConverted(startServerWithSchema, executeQuery)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-013: the boot after the conversion changes nothing, on both engines', async () => {
        await expectConvertedTableToStayQuiet(startServerWithSchema, executeQuery)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-014: two unique fields spelling the same table and field text each hold their own index, on both engines', async () => {
        await expectCollidingKeyNamesToBeEnforced(startServerWithSchema, executeQuery)
      })

      await test.step('APP-TABLES-FIELD-UNIQUE-015: a database left with the shared index name on one table ends with both fields enforced, on both engines', async () => {
        await expectSharedKeyNameLeftByAnEarlierVersionToBeRepaired(
          startServerWithSchema,
          executeQuery
        )
      })
    }
  )
})
