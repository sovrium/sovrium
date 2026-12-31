/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for Field and Table Structure Changes
 *
 * Source: src/domain/models/app/table/index.ts (Effect Schema)
 *
 * Covers adding, removing and renaming fields, and renaming tables.
 */

// Each step works against a fresh public schema. The consolidated regression
// reuses one test database, so we drop user tables/views between steps to
// avoid cross-step schema collisions (the per-step schemas are intentionally
// incompatible). Auth/system schemas are untouched.
const resetPublicSchema = async (executeQuery: (queries: string[]) => Promise<unknown>) => {
  await executeQuery([
    `DROP SCHEMA IF EXISTS public CASCADE`,
    `CREATE SCHEMA public`,
    `GRANT ALL ON SCHEMA public TO public`,
    `TRUNCATE system.schema_checksum`,
  ])
}

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

/**
 * An `apps` registry, optionally carrying the `sso_client_id` field a later edit
 * adds: `unique: true` on a field ADDED to a populated table.
 */
const appsSchema = (ssoClientId?: { readonly required?: boolean; readonly default?: string }) => ({
  name: 'cloud-app',
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'slug', type: 'single-line-text' as const, required: true },
        ...(ssoClientId === undefined
          ? []
          : [
              {
                id: 3,
                name: 'sso_client_id',
                type: 'single-line-text' as const,
                unique: true,
                ...ssoClientId,
              },
            ]),
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
})

const seedApps = async (executeQuery: Fixtures['executeQuery']): Promise<void> => {
  await executeQuery([
    `INSERT INTO apps (name, slug) VALUES ('Acme CRM', 'acme-crm')`,
    `INSERT INTO apps (name, slug) VALUES ('Globex Desk', 'globex-desk')`,
  ])
}

/** The column names of `table`, read from the engine's own catalog. */
const columnNames = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: 'sqlite' | 'postgres',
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
 * MIGRATION-ALTER-ADD-007, on both engines in turn.
 *
 * The engines differ: PostgreSQL adds the constraint after the column, while
 * SQLite's `ALTER TABLE … ADD COLUMN` never carries UNIQUE. The rule is the same
 * on both: a second app cannot take a client id already taken.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and its regression step.
 */
const expectAddedUniqueFieldToBeEnforced = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: two registered apps
    await startServerWithSchema(appsSchema(), { databaseEngine: dialect, freshDatabase: true })
    await seedApps(executeQuery)

    // WHEN: the author adds an optional `sso_client_id` field marked unique
    await startServerWithSchema(appsSchema({}), { databaseEngine: dialect })

    // THEN: both apps survived, with no client id yet — several NULLs are allowed
    const apps = await executeQuery(`SELECT slug, sso_client_id FROM apps ORDER BY id`)
    expect(apps.rows, `apps after the edit (${dialect})`).toEqual([
      { slug: 'acme-crm', sso_client_id: null },
      { slug: 'globex-desk', sso_client_id: null },
    ])

    // AND: the first app takes a client id
    await executeQuery(`UPDATE apps SET sso_client_id = 'cl_7f3a9c' WHERE slug = 'acme-crm'`)

    // AND: the second app cannot take the same one …
    await expect(
      executeQuery(`UPDATE apps SET sso_client_id = 'cl_7f3a9c' WHERE slug = 'globex-desk'`),
      `a duplicate client id was accepted on update (${dialect})`
    ).rejects.toThrow(/unique/i)

    // AND: … nor can a new app
    await expect(
      executeQuery(
        `INSERT INTO apps (name, slug, sso_client_id) VALUES ('Initech Ops', 'initech-ops', 'cl_7f3a9c')`
      ),
      `a duplicate client id was accepted on insert (${dialect})`
    ).rejects.toThrow(/unique/i)
  }
}

/**
 * MIGRATION-ALTER-ADD-008, on both engines in turn: a required unique field added
 * with a default would give every existing row the SAME value, so the edit is
 * refused before anything is applied.
 *
 * The refusal names the shared value, which the driver's own message does not.
 */
const expectAddedUniqueFieldOverASharedDefaultToBeRefused = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: two registered apps
    await startServerWithSchema(appsSchema(), { databaseEngine: dialect, freshDatabase: true })
    await seedApps(executeQuery)

    // WHEN: the author adds a REQUIRED unique `sso_client_id` whose default is 'pending'
    const failure = await startServerWithSchema(
      appsSchema({ required: true, default: 'pending' }),
      { databaseEngine: dialect }
    ).then(
      () => 'THE BOOT SUCCEEDED — no refusal was raised',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )

    // THEN: the boot is refused naming the table, the field and the shared value
    expect(failure, `refusal names the table (${dialect})`).toMatch(/\bapps\b/)
    expect(failure, `refusal names the field (${dialect})`).toMatch(/\bsso_client_id\b/)
    expect(failure, `refusal names the duplicated value (${dialect})`).toMatch(/pending/)

    // AND: nothing was applied — the column does not exist and both rows are as they were
    expect(
      await columnNames(executeQuery, dialect, 'apps'),
      `apps columns after the refusal (${dialect})`
    ).not.toContain('sso_client_id')
    const apps = await executeQuery(`SELECT name, slug FROM apps ORDER BY id`)
    expect(apps.rows, `apps after the refusal (${dialect})`).toEqual([
      { name: 'Acme CRM', slug: 'acme-crm' },
      { name: 'Globex Desk', slug: 'globex-desk' },
    ])
  }
}

/**
 * A `notes` table, optionally carrying the `summary` field a later edit adds: a
 * `required` long-text field ADDED to a table that may already hold rows, with or
 * without a `default`.
 */
const notesSchema = (summary?: { readonly default?: string }) => ({
  name: 'notes-app',
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        ...(summary === undefined
          ? []
          : [{ id: 2, name: 'summary', type: 'long-text' as const, required: true, ...summary }]),
      ],
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
})

/** Whether `notes.summary` refuses NULL, read from the engine's own catalog. */
const summaryIsNotNull = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: 'sqlite' | 'postgres'
): Promise<boolean> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT is_nullable AS nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notes' AND column_name = 'summary'`
      : `SELECT CASE WHEN "notnull" = 1 THEN 'NO' ELSE 'YES' END AS nullable FROM pragma_table_info('notes') WHERE name = 'summary'`
  )
  return (result.rows as ReadonlyArray<{ nullable: string }>)[0]?.nullable === 'NO'
}

/**
 * MIGRATION-ALTER-ADD-009, on both engines in turn: a `required` field with no
 * `default`, added to a table that already holds a row, is refused before any
 * statement runs, naming the table, the field and the row count.
 *
 * The driver's own messages name neither the rows that stand in the way nor what
 * to do about them.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectRequiredFieldWithoutDefaultOverRowsToBeRefused = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: one note on the table
    await startServerWithSchema(notesSchema(), { databaseEngine: dialect, freshDatabase: true })
    await executeQuery(`INSERT INTO notes (title) VALUES ('Quarterly review')`)

    // WHEN: the author adds a required `summary` field with no default
    const failure = await startServerWithSchema(notesSchema({}), {
      databaseEngine: dialect,
    }).then(
      () => 'THE BOOT SUCCEEDED — no refusal was raised',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )

    // THEN: the boot is refused naming the table, the field and the row count
    expect(failure, `refusal names the table (${dialect})`).toMatch(/\bnotes\b/)
    expect(failure, `refusal names the field (${dialect})`).toMatch(/\bsummary\b/)
    expect(failure, `refusal names the row count (${dialect})`).toMatch(/\b1 row\b/)
    expect(failure, `refusal says to give it a default (${dialect})`).toMatch(/\bdefault\b/)

    // AND: nothing was applied — the column does not exist and the note is as it was
    expect(
      await columnNames(executeQuery, dialect, 'notes'),
      `notes columns after the refusal (${dialect})`
    ).not.toContain('summary')
    const notes = await executeQuery(`SELECT title FROM notes ORDER BY id`)
    expect(notes.rows, `notes after the refusal (${dialect})`).toEqual([
      { title: 'Quarterly review' },
    ])
  }
}

/**
 * MIGRATION-ALTER-ADD-010, on both engines in turn: the same field WITH a
 * `default` is added, the existing row carries the default, and the column ends
 * NOT NULL. Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectRequiredFieldWithDefaultOverRowsToBeBackfilled = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: one note on the table
    await startServerWithSchema(notesSchema(), { databaseEngine: dialect, freshDatabase: true })
    await executeQuery(`INSERT INTO notes (title) VALUES ('Quarterly review')`)

    // WHEN: the author adds a required `summary` field defaulting to 'No summary yet'
    const failure = await startServerWithSchema(notesSchema({ default: 'No summary yet' }), {
      databaseEngine: dialect,
    }).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )

    // THEN: the migration succeeds
    expect(failure, `the migration was refused (${dialect})`).toBeUndefined()

    // AND: the existing note carries the default
    const notes = await executeQuery(`SELECT title, summary FROM notes ORDER BY id`)
    expect(notes.rows, `notes after the edit (${dialect})`).toEqual([
      { title: 'Quarterly review', summary: 'No summary yet' },
    ])

    // AND: the column is NOT NULL, and refuses a note whose summary is NULL
    expect(await summaryIsNotNull(executeQuery, dialect), `summary NOT NULL (${dialect})`).toBe(
      true
    )
    await expect(
      executeQuery(`INSERT INTO notes (title, summary) VALUES ('Budget draft', NULL)`),
      `a NULL summary was accepted (${dialect})`
    ).rejects.toThrow(/null/i)
  }
}

/**
 * MIGRATION-ALTER-ADD-011, on both engines in turn: on an EMPTY table a `required`
 * field with no `default` is added NOT NULL. Named `expect*` deliberately: it
 * holds the criterion's assertions.
 */
const expectRequiredFieldOnEmptyTableToBeAdded = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: the notes table, holding no row
    await startServerWithSchema(notesSchema(), { databaseEngine: dialect, freshDatabase: true })

    // WHEN: the author adds a required `summary` field with no default
    const failure = await startServerWithSchema(notesSchema({}), {
      databaseEngine: dialect,
    }).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )

    // THEN: the migration succeeds and the column is NOT NULL
    expect(failure, `the migration was refused (${dialect})`).toBeUndefined()
    expect(await summaryIsNotNull(executeQuery, dialect), `summary NOT NULL (${dialect})`).toBe(
      true
    )

    // AND: a note can be written with its summary, and not without one
    await executeQuery(
      `INSERT INTO notes (title, summary) VALUES ('Quarterly review', 'Revenue up 4%')`
    )
    await expect(
      executeQuery(`INSERT INTO notes (title) VALUES ('Budget draft')`),
      `a note without a summary was accepted (${dialect})`
    ).rejects.toThrow(/null/i)
  }
}

/**
 * A tracker: `items` names its owner through a `user` field and its project
 * through a `relationship` field, and its title is unique. `all` declares both
 * foreign-key fields; `withoutOwner` removes field 2 under `allowDestructive`;
 * `withoutProject` removes field 3 the same way.
 */
const trackerSchema = (fieldsKept: 'all' | 'withoutOwner' | 'withoutProject') => ({
  name: 'repro-drop-user',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' as const, required: true }],
    },
    {
      id: 2,
      name: 'items',
      ...(fieldsKept === 'all' ? {} : { allowDestructive: true }),
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, unique: true },
        ...(fieldsKept === 'withoutOwner' ? [] : [{ id: 2, name: 'owner', type: 'user' as const }]),
        ...(fieldsKept === 'withoutProject'
          ? []
          : [
              {
                id: 3,
                name: 'project',
                type: 'relationship' as const,
                relatedTable: 'projects',
                relationType: 'many-to-one' as const,
              },
            ]),
      ],
    },
  ],
})

/** The columns of `items` that carry a foreign key, read from the engine's own catalog. */
const foreignKeyColumns = async (
  executeQuery: Fixtures['executeQuery'],
  dialect: 'sqlite' | 'postgres'
): Promise<readonly string[]> => {
  const result = await executeQuery(
    dialect === 'postgres'
      ? `SELECT att.attname AS name FROM pg_constraint con
           JOIN pg_class cl ON cl.oid = con.conrelid
           JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
         WHERE con.contype = 'f' AND cl.relname = 'items'`
      : `SELECT "from" AS name FROM pragma_foreign_key_list('items')`
  )
  return (result.rows as ReadonlyArray<{ name: string }>).map((row) => row.name).toSorted()
}

/**
 * MIGRATION-ALTER-REMOVE-005 and -006: one foreign-key field of a populated table
 * is removed under `allowDestructive`, and the table must keep everything else it
 * had — on both engines in turn by default.
 *
 * PostgreSQL drops the column in place with `ALTER TABLE … DROP COLUMN … CASCADE`.
 * SQLite cannot: the column's own `REFERENCES` clause names it, and SQLite refuses
 * the drop (`unknown column "owner" in foreign key definition`), so the migration
 * rebuilds the table without the column instead.
 *
 * `engines` narrows the run for the regression test, which guards the SQLite
 * rebuild without paying two more boots for the PostgreSQL control.
 *
 * Named `expect*` deliberately: it holds the criteria's assertions.
 */
const expectForeignKeyFieldDropToKeepTheRest = async (params: {
  readonly dropped: 'owner' | 'project'
  readonly startServerWithSchema: Fixtures['startServerWithSchema']
  readonly executeQuery: Fixtures['executeQuery']
  readonly createAuthenticatedUser: Fixtures['createAuthenticatedUser']
  readonly engines?: readonly ('sqlite' | 'postgres')[]
}): Promise<void> => {
  const { dropped, startServerWithSchema, executeQuery, createAuthenticatedUser } = params
  const kept = dropped === 'owner' ? 'project' : 'owner'
  for (const dialect of params.engines ?? (['sqlite', 'postgres'] as const)) {
    // GIVEN: an item with a title, an owner and a project
    await startServerWithSchema(trackerSchema('all'), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    const { user } = await createAuthenticatedUser({
      email: `owner-${dropped}-${dialect}@tracker.example`,
      name: 'Marie Durand',
    })
    await executeQuery([
      `INSERT INTO projects (id, label) VALUES (7, 'Website relaunch')`,
      `INSERT INTO items (title, owner, project) VALUES ('Draft the brief', '${user.id}', 7)`,
    ])

    // WHEN: the author removes the field and allows the destructive change
    const failure = await startServerWithSchema(
      trackerSchema(dropped === 'owner' ? 'withoutOwner' : 'withoutProject'),
      { databaseEngine: dialect }
    ).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )

    // THEN: the migration succeeds
    expect(failure, `the migration was refused (${dialect})`).toBeUndefined()

    // AND: the dropped column is gone, and only it
    const columns = await columnNames(executeQuery, dialect, 'items')
    expect(columns, `items columns (${dialect})`).toEqual(expect.arrayContaining(['title', kept]))
    expect(columns, `items columns (${dialect})`).not.toContain(dropped)

    // AND: the row kept its title and its other foreign-key value
    const item = await executeQuery(`SELECT title, ${kept} AS kept FROM items`)
    expect(item.rows, `items rows (${dialect})`).toEqual([
      { title: 'Draft the brief', kept: kept === 'owner' ? user.id : 7 },
    ])

    // AND: the other foreign key survived, and still refuses a dangling value
    expect(
      await foreignKeyColumns(executeQuery, dialect),
      `items foreign keys (${dialect})`
    ).toEqual([kept])
    await expect(
      executeQuery(
        kept === 'owner'
          ? `INSERT INTO items (title, owner) VALUES ('Orphan', 'no-such-user')`
          : `INSERT INTO items (title, project) VALUES ('Orphan', 999)`
      ),
      `a dangling ${kept} was accepted (${dialect})`
    ).rejects.toThrow(/foreign key/i)

    // AND: the unique title is still enforced
    await expect(
      executeQuery(`INSERT INTO items (title) VALUES ('Draft the brief')`),
      `a duplicate title was accepted (${dialect})`
    ).rejects.toThrow(/unique/i)
  }
}

/** A members' list whose cards carry a number and a badge the app fills in by itself. */
const membersSchema = (filledIn: 'number and badge' | 'badge' | 'nothing') => ({
  name: 'members-club',
  tables: [
    {
      id: 1,
      name: 'members',
      allowDestructive: true,
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text' as const },
        ...(filledIn === 'number and badge'
          ? [{ id: 2, name: 'card_number', type: 'autonumber' as const }]
          : []),
        ...(filledIn === 'nothing'
          ? []
          : [
              {
                id: 3,
                name: 'badge',
                type: 'formula' as const,
                formula: "CONCAT('Member: ', full_name)",
                resultType: 'string' as const,
              },
            ]),
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

/**
 * MIGRATION-ALTER-REMOVE-008: once a field the app filled in by itself is removed,
 * records are added and changed as before, on each engine in turn.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectRecordsToBeWrittenAfterTheRemoval = async (params: {
  readonly startServerWithSchema: Fixtures['startServerWithSchema']
  readonly executeQuery: Fixtures['executeQuery']
  readonly engines?: readonly ('sqlite' | 'postgres')[]
}): Promise<void> => {
  const { startServerWithSchema, executeQuery } = params
  for (const dialect of params.engines ?? (['sqlite', 'postgres'] as const)) {
    // GIVEN: a member whose card number and badge the app filled in
    await startServerWithSchema(membersSchema('number and badge'), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await executeQuery(`INSERT INTO members (full_name) VALUES ('Lucie Bernard')`)
    const before = await executeQuery('SELECT badge FROM members')
    expect(before.rows, `the badge (${dialect})`).toEqual([{ badge: 'Member: Lucie Bernard' }])

    // WHEN: the author removes the card number
    await startServerWithSchema(membersSchema('badge'), { databaseEngine: dialect })

    // THEN: the member is renamed, another one is added, and both have their badge
    await executeQuery(`UPDATE members SET full_name = 'Lucie Moreau'`)
    await executeQuery(`INSERT INTO members (full_name) VALUES ('Paul Martin')`)
    const numberless = await executeQuery('SELECT full_name, badge FROM members ORDER BY full_name')
    expect(numberless.rows, `without the card number (${dialect})`).toEqual([
      { full_name: 'Lucie Moreau', badge: 'Member: Lucie Moreau' },
      { full_name: 'Paul Martin', badge: 'Member: Paul Martin' },
    ])

    // WHEN: the author removes the badge too
    await startServerWithSchema(membersSchema('nothing'), { databaseEngine: dialect })

    // THEN: a member is renamed again, and a third one is added
    await executeQuery(
      `UPDATE members SET full_name = 'Paul Garnier' WHERE full_name = 'Paul Martin'`
    )
    await executeQuery(`INSERT INTO members (full_name) VALUES ('Zoe Petit')`)
    const badgeless = await executeQuery('SELECT full_name FROM members ORDER BY full_name')
    expect(
      badgeless.rows.map((row: Record<string, unknown>) => row['full_name']),
      `without the badge (${dialect})`
    ).toEqual(['Lucie Moreau', 'Paul Garnier', 'Zoe Petit'])
  }
}

/**
 * MIGRATION-ALTER-REMOVE-007, on SQLite: a rebuild that drops the `owner` field
 * replays the indexes and triggers an operator made by hand, except the one that
 * names `owner`. Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectHandMadeObjectsToSurviveTheRebuild = async (params: {
  readonly startServerWithSchema: Fixtures['startServerWithSchema']
  readonly executeQuery: Fixtures['executeQuery']
  readonly createAuthenticatedUser: Fixtures['createAuthenticatedUser']
}): Promise<void> => {
  const { startServerWithSchema, executeQuery, createAuthenticatedUser } = params
  // GIVEN: an `items` row with a title, a `user` owner and a project, on SQLite
  await startServerWithSchema(trackerSchema('all'), {
    databaseEngine: 'sqlite',
    freshDatabase: true,
  })
  const { user } = await createAuthenticatedUser({
    email: 'owner-by-hand@tracker.example',
    name: 'Marie Durand',
  })
  await executeQuery([
    `INSERT INTO projects (id, label) VALUES (7, 'Website relaunch')`,
    `INSERT INTO items (title, owner, project) VALUES ('Draft the brief', '${user.id}', 7)`,
  ])

  // AND: the operator created two indexes and a trigger by hand, outside the config
  await executeQuery([
    `CREATE INDEX items_title_by_hand ON items (title)`,
    `CREATE INDEX items_owner_by_hand ON items (owner)`,
    `CREATE TRIGGER items_refuse_forbidden BEFORE INSERT ON items WHEN NEW.title = 'Forbidden' BEGIN SELECT RAISE(ABORT, 'forbidden title'); END`,
  ])

  // WHEN: the author removes the owner field with `allowDestructive: true`,
  // which SQLite can only apply by rebuilding the table
  const failure = await startServerWithSchema(trackerSchema('withoutOwner'), {
    databaseEngine: 'sqlite',
  }).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

  // THEN: the migration succeeds
  expect(failure, 'the migration was refused').toBeUndefined()

  // AND: the hand-made index and trigger that do not name owner were replayed,
  // and the index on the removed column was not
  const handMade = await executeQuery(
    `SELECT name FROM sqlite_master
     WHERE type IN ('index', 'trigger') AND tbl_name = 'items'
       AND name IN ('items_title_by_hand', 'items_owner_by_hand', 'items_refuse_forbidden')
     ORDER BY name`
  )
  expect(
    (handMade.rows as ReadonlyArray<{ name: string }>).map((row) => row.name),
    'hand-made objects on items after the rebuild'
  ).toEqual(['items_refuse_forbidden', 'items_title_by_hand'])

  // AND: the replayed trigger still refuses what it refused before
  await expect(
    executeQuery(`INSERT INTO items (title) VALUES ('Forbidden')`),
    'the hand-made trigger no longer fires'
  ).rejects.toThrow(/forbidden title/)

  // AND: the row is kept, with its title and its project
  const item = await executeQuery(`SELECT title, project FROM items`)
  expect(item.rows, 'items rows after the rebuild').toEqual([
    { title: 'Draft the brief', project: 7 },
  ])
}

/** A notebook of pages, before or after it asks when and by whom each was written. */
const notebook = (added: boolean) => ({
  name: 'notebook-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'pages_written',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        ...(added
          ? [
              { id: 2, name: 'added_on', type: 'created-at' as const },
              { id: 3, name: 'changed_on', type: 'updated-at' as const },
              { id: 4, name: 'added_by', type: 'created-by' as const },
            ]
          : []),
      ],
    },
  ],
})

/** The moment a stored value names, in milliseconds, whatever the engine returns. */
const instant = (value: unknown): number =>
  value instanceof Date
    ? value.getTime()
    : typeof value === 'number'
      ? value
      : Date.parse(String(value))

/**
 * MIGRATION-ALTER-ADD-012, on both engines in turn, each on a fresh database.
 * Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectAddedMomentsToBeEachRowsOwn = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: two rows recorded before the app asked when, or by whom
    await startServerWithSchema(notebook(false), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await executeQuery(`INSERT INTO pages_written (title) VALUES ('First page'), ('Second page')`)
    const recorded = await executeQuery(
      'SELECT created_at, updated_at FROM pages_written ORDER BY id'
    )

    // WHEN: the three fields are added
    await startServerWithSchema(notebook(true), { databaseEngine: dialect })

    // THEN: each row carries its own moments, and names nobody
    const rows = await executeQuery(
      'SELECT added_on, changed_on, added_by FROM pages_written ORDER BY id'
    )
    expect(rows.rows, dialect).toHaveLength(2)
    expect(
      rows.rows.map((row) => [instant(row.added_on), instant(row.changed_on), row.added_by]),
      dialect
    ).toEqual(recorded.rows.map((row) => [instant(row.created_at), instant(row.updated_at), null]))
  }
}

/** Visits, optionally with the two details a later edit adds, which start at the current moment. */
const visitsSchema = (startsNow: boolean) => ({
  name: 'visits-app',
  tables: [
    {
      id: 1,
      name: 'visits',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const, required: true },
        ...(startsNow
          ? [
              { id: 2, name: 'noted_at', type: 'datetime' as const, default: '$now' },
              { id: 3, name: 'noted_on', type: 'date' as const, default: '$today' },
            ]
          : []),
      ],
    },
  ],
})

/**
 * MIGRATION-ALTER-ADD-013, on both engines in turn, each on a fresh database.
 * Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectCurrentMomentDefaultToBeAdded = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: a visit recorded before the app asked when it was noted
    await startServerWithSchema(visitsSchema(false), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await executeQuery(`INSERT INTO visits (client) VALUES ('Ada')`)
    const edited = Date.now()

    // WHEN: a moment and a day that start at the current one are added
    const failure = await startServerWithSchema(visitsSchema(true), {
      databaseEngine: dialect,
    }).then(
      () => undefined,
      (cause: unknown) => String(cause)
    )
    await executeQuery(`INSERT INTO visits (client) VALUES ('Grace')`)

    // THEN: the app starts; the older visit takes the moment of the edit, a new one its own
    expect(failure, `the migration was refused (${dialect})`).toBeUndefined()
    const visits = await executeQuery('SELECT client, noted_at, noted_on FROM visits ORDER BY id')
    expect(
      visits.rows.map((visit) => visit.client),
      dialect
    ).toEqual(['Ada', 'Grace'])
    for (const visit of visits.rows) {
      const named = `${String(visit.client)} (${dialect})`
      expect(Math.abs(instant(visit.noted_at) - edited), named).toBeLessThan(120_000)
      // A day has no hour: it is within a day and a half of the edit, in any time zone.
      expect(Math.abs(instant(visit.noted_on) - edited), named).toBeLessThan(36 * 3_600_000)
    }
  }
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-STRUCTURE: Field and Table Structure Changes', () => {
  test(
    'MIGRATION-ALTER-ADD-001: should add TEXT NOT NULL column to existing table when runtime migration generates ALTER TABLE ADD COLUMN',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with email field exists, new field 'name' (single-line-text, required) is added to schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email', unique: true },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([`INSERT INTO users (id, email) VALUES (1, 'user@example.com')`])

      // WHEN: runtime migration generates ALTER TABLE ADD COLUMN
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email', unique: true },
              { id: 3, name: 'name', type: 'single-line-text', required: true, default: '' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL adds TEXT NOT NULL column to existing table

      // Column added to existing table
      const columnCheck = await executeQuery(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='name'`
      )
      // THEN: assertion
      expect(columnCheck.column_name).toBe('name')
      expect(columnCheck.data_type).toBe('character varying')
      expect(columnCheck.is_nullable).toBe('NO')

      // Existing data preserved after migration
      const dataCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM users WHERE email = 'user@example.com'`
      )
      // THEN: assertion
      expect(dataCheck.count).toBe('1')
    }
  )

  test(
    'MIGRATION-ALTER-ADD-002: should add TEXT column without NOT NULL constraint when ALTER TABLE adds nullable column',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with title field, new optional field 'description' (long-text) is added
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (id, title) VALUES (1, 'MacBook Pro'), (2, 'iPhone 15')`,
      ])

      // WHEN: ALTER TABLE adds nullable column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'description', type: 'single-line-text' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL adds TEXT column without NOT NULL constraint

      // Nullable column added
      const columnCheck = await executeQuery(
        `SELECT is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name='description'`
      )
      // THEN: assertion
      expect(columnCheck.is_nullable).toBe('YES')

      // Existing records have NULL for new column
      const dataCheck = await executeQuery(
        `SELECT title, description FROM products WHERE title = 'MacBook Pro'`
      )
      // THEN: assertion
      expect(dataCheck.title).toBe('MacBook Pro')
      expect(dataCheck.description).toBeNull()
    }
  )

  test(
    'MIGRATION-ALTER-ADD-003: should add TEXT column with CHECK constraint for enum values when ALTER TABLE adds column with CHECK constraint',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'tasks' exists, new field 'priority' (single-select with options) is added
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // WHEN: ALTER TABLE adds column with CHECK constraint
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'priority',
                type: 'single-select',
                options: ['low', 'medium', 'high'],
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL adds TEXT column with CHECK constraint for enum values

      // CHECK constraint enforced after addition
      const validInsert = await executeQuery(
        `INSERT INTO tasks (title, priority) VALUES ('Valid task', 'high') RETURNING priority`
      )
      // THEN: assertion
      expect(validInsert.priority).toBe('high')

      // Invalid enum value rejected
      // THEN: assertion
      await expect(async () => {
        await executeQuery(
          `INSERT INTO tasks (title, priority) VALUES ('Invalid task', 'critical')`
        )
      }).rejects.toThrow(/violates check constraint/i)
    }
  )

  test(
    'MIGRATION-ALTER-ADD-004: should add column with default value applied to existing rows when ALTER TABLE adds column with DEFAULT',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' exists with data, new field 'total' (decimal) with default: 0 is added
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'orders',
            fields: [{ id: 1, name: 'order_number', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([`INSERT INTO orders (order_number) VALUES ('ORD-001'), ('ORD-002')`])

      // WHEN: ALTER TABLE adds column with DEFAULT
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'orders',
            fields: [
              { id: 1, name: 'order_number', type: 'single-line-text' },
              { id: 2, name: 'total', type: 'decimal', default: 0 },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL adds column with default value applied to existing rows

      // Default applied to existing rows
      const existingRow = await executeQuery(
        `SELECT order_number, total FROM orders WHERE order_number = 'ORD-001'`
      )
      // THEN: assertion
      expect(existingRow.order_number).toBe('ORD-001')
      expect(parseFloat(existingRow.total)).toBe(0) // NUMERIC returned as string by pg

      // New rows can override default
      const newRow = await executeQuery(
        `INSERT INTO orders (order_number, total) VALUES ('ORD-003', 150.50) RETURNING total`
      )
      // THEN: assertion
      expect(parseFloat(newRow.total)).toBe(150.5) // NUMERIC returned as string by pg
    }
  )

  test(
    'MIGRATION-ALTER-ADD-005: should add deleted_at TIMESTAMP NULL column with index',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'tasks' exists without deleted_at field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO tasks (id, title) VALUES (1, 'Task 1'), (2, 'Task 2'), (3, 'Task 3')`,
      ])

      // WHEN: deleted_at field with index is added via schema migration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'deleted_at', type: 'deleted-at' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL adds TIMESTAMP NULL column (nullable by design)
      const columnCheck = await executeQuery(
        `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_name='tasks' AND column_name='deleted_at'`
      )
      expect(columnCheck.column_name).toBe('deleted_at')
      expect(columnCheck.data_type).toMatch(/timestamp/)
      expect(columnCheck.is_nullable).toBe('YES') // Must be nullable for soft delete
      expect(columnCheck.column_default).toBeNull() // No default (unlike created_at)

      // THEN: Btree index is created for fast soft-delete queries
      const indexCheck = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE indexname = 'idx_tasks_deleted_at'`
      )
      expect(indexCheck.indexname).toBe('idx_tasks_deleted_at')
    }
  )

  test(
    'MIGRATION-ALTER-ADD-006: should preserve existing records as non-deleted (NULL)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'items' exists with data, no deleted_at field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'items',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO items (name, status) VALUES
          ('Item 1', 'active'),
          ('Item 2', 'pending'),
          ('Item 3', 'completed')`,
      ])

      // WHEN: deleted_at field is added via schema migration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 6,
            name: 'items',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'deleted_at', type: 'deleted-at' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: All existing records remain active (deleted_at = NULL)
      const recordsCheck = await executeQuery(`SELECT id, name, deleted_at FROM items ORDER BY id`)
      expect(recordsCheck.rows).toHaveLength(3)
      expect(recordsCheck.rows[0].deleted_at).toBeNull()
      expect(recordsCheck.rows[1].deleted_at).toBeNull()
      expect(recordsCheck.rows[2].deleted_at).toBeNull()

      // THEN: New records can still use soft delete
      await executeQuery(
        `INSERT INTO items (name, status, deleted_at) VALUES ('Item 4', 'deleted', NOW())`
      )
      const newRecord = await executeQuery(`SELECT deleted_at FROM items WHERE name = 'Item 4'`)
      expect(newRecord.deleted_at).toBeTruthy()

      // THEN: Soft delete can be applied to existing records
      await executeQuery(`UPDATE items SET deleted_at = NOW() WHERE id = 2`)
      const softDeletedRecord = await executeQuery(`SELECT deleted_at FROM items WHERE id = 2`)
      expect(softDeletedRecord.deleted_at).toBeTruthy()
    }
  )

  test(
    'MIGRATION-ALTER-ADD-007: should enforce unique on a field added to a populated table, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated `apps` table, on each engine in turn
      // WHEN: the author adds an optional `sso_client_id` field with `unique: true`
      // THEN: existing rows keep NULL, and a second app cannot take a client id already taken
      await expectAddedUniqueFieldToBeEnforced(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-ALTER-ADD-008: should refuse to add a required unique field whose default every existing row would share, and change nothing',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: two registered apps, on each engine in turn
      // WHEN: the author adds a required unique `sso_client_id` defaulting to 'pending'
      // THEN: the boot is refused naming apps, sso_client_id and 'pending', and no column is added
      await expectAddedUniqueFieldOverASharedDefaultToBeRefused(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-ALTER-ADD-009: should refuse to add a required field with no default to a populated table, naming the table, the field and the row count, and change nothing',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a `notes` table holding one note, on each engine in turn
      // WHEN: the author adds a required `summary` field with no default
      // THEN: the boot is refused naming notes, summary and "1 row", and no column is added
      await expectRequiredFieldWithoutDefaultOverRowsToBeRefused(
        startServerWithSchema,
        executeQuery
      )
    }
  )

  test(
    'MIGRATION-ALTER-ADD-010: should add a required field with a default to a populated table, backfilling existing rows and ending NOT NULL',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a `notes` table holding one note, on each engine in turn
      // WHEN: the author adds a required `summary` field defaulting to 'No summary yet'
      // THEN: the note carries the default and the column refuses NULL
      await expectRequiredFieldWithDefaultOverRowsToBeBackfilled(
        startServerWithSchema,
        executeQuery
      )
    }
  )

  test(
    'MIGRATION-ALTER-ADD-011: should add a required field with no default to an empty table as NOT NULL',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an empty `notes` table, on each engine in turn
      // WHEN: the author adds a required `summary` field with no default
      // THEN: the boot succeeds and the column refuses a note without a summary
      await expectRequiredFieldOnEmptyTableToBeAdded(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-ALTER-ADD-012: should give existing rows their own recorded moments when created-at and updated-at fields are added, and no author, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: two rows recorded before the app asked when, or by whom
      // WHEN: the three fields are added
      // THEN: each row carries its own moments, and names nobody
      await expectAddedMomentsToBeEachRowsOwn(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-ALTER-ADD-013: should add fields that start at the current moment to a populated table, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a visit recorded before the app asked when it was noted
      // WHEN: a moment and a day that start at the current one are added
      // THEN: the app starts, the older visit takes the moment of the edit and a new one its own
      await expectCurrentMomentDefaultToBeAdded(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-ALTER-REMOVE-001: should remove phone column and preserve other columns when runtime migration generates ALTER TABLE DROP COLUMN',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'contacts' with email and phone fields, phone field is removed from schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email' },
              { id: 3, name: 'phone', type: 'phone-number' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO contacts (id, email, phone) VALUES (1, 'user@example.com', '+1-555-0100')`,
      ])

      // WHEN: runtime migration generates ALTER TABLE DROP COLUMN
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            allowDestructive: true, // Allow column drop
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'email', type: 'email' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL removes phone column and preserves other columns

      // Column removed from table
      const columnCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='contacts' AND column_name='phone'`
      )
      // THEN: assertion
      expect(columnCheck.count).toBe('0')

      // Other columns preserved
      const dataCheck = await executeQuery(
        `SELECT email FROM contacts WHERE email = 'user@example.com'`
      )
      // THEN: assertion
      expect(dataCheck.email).toBe('user@example.com')
    }
  )

  test(
    'MIGRATION-ALTER-REMOVE-002: should drop column and preserve column order for remaining fields when ALTER TABLE removes column from middle of schema',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with multiple fields, middle field is removed
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'description', type: 'long-text' },
              { id: 4, name: 'price', type: 'decimal' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (id, title, description, price) VALUES (1, 'Product A', 'Description A', 99.99)`,
      ])

      // WHEN: ALTER TABLE removes column from middle of schema
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            allowDestructive: true, // Allow column drop
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 4, name: 'price', type: 'decimal' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL drops column and preserves column order for remaining fields

      // Column removed
      const columnCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='products' AND column_name='description'`
      )
      // THEN: assertion
      expect(columnCheck.count).toBe('0')

      // Remaining columns accessible
      const dataCheck = await executeQuery(`SELECT title, price FROM products WHERE id = 1`)
      // THEN: assertion
      expect(dataCheck.title).toBe('Product A')
      expect(parseFloat(dataCheck.price)).toBe(99.99) // NUMERIC returned as string by pg
    }
  )

  test(
    'MIGRATION-ALTER-REMOVE-003: should automatically drop associated index when ALTER TABLE drops column with index',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'tasks' whose status a view reads, so the engine indexes it; the field is then removed
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'open',
                name: 'Open',
                filters: { field: 'status', operator: 'equals', value: 'open' },
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([`INSERT INTO tasks (id, title, status) VALUES (1, 'Task 1', 'open')`])
      const indexBefore = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='tasks' AND indexname='sovrium_tasks_status'`
      )
      expect(indexBefore.count).toBe('1')

      // WHEN: ALTER TABLE drops column with index
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'tasks',
            allowDestructive: true, // Allow column drop
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL automatically drops associated index

      // Column dropped
      const columnCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='tasks' AND column_name='status'`
      )
      // THEN: assertion
      expect(columnCheck.count).toBe('0')

      // Associated index automatically dropped
      const indexCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='tasks' AND indexname='sovrium_tasks_status'`
      )
      // THEN: assertion
      expect(indexCheck.count).toBe('0')
    }
  )

  test(
    'MIGRATION-ALTER-REMOVE-004: should remove column and CASCADE drop foreign key constraint when ALTER TABLE drops column with foreign key constraint',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with foreign key field, relationship field is removed
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'customers',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 5,
            name: 'orders',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'customer_id',
                type: 'relationship',
                relatedTable: 'customers',
                relationType: 'many-to-one',
              },
              { id: 3, name: 'total', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO customers (id, name) VALUES (1, 'Customer A')`,
        `INSERT INTO orders (id, customer_id, total) VALUES (1, 1, 150.00)`,
      ])

      // WHEN: ALTER TABLE drops column with foreign key constraint
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'customers',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 5,
            name: 'orders',
            allowDestructive: true, // Allow column drop
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 3, name: 'total', type: 'decimal' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL removes column and CASCADE drops foreign key constraint

      // Foreign key column dropped
      const columnCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='orders' AND column_name='customer_id'`
      )
      // THEN: assertion
      expect(columnCheck.count).toBe('0')

      // Foreign key constraint removed
      const fkCheck = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='orders' AND constraint_type='FOREIGN KEY'`
      )
      // THEN: assertion
      expect(fkCheck.count).toBe('0')

      // Data in remaining columns preserved
      const dataCheck = await executeQuery(`SELECT total FROM orders WHERE id = 1`)
      // THEN: assertion
      expect(parseFloat(dataCheck.total)).toBe(150) // NUMERIC returned as string by pg
    }
  )

  test(
    'MIGRATION-ALTER-REMOVE-005: should drop a user field from a populated table on both engines, keeping its rows, its other foreign key and its unique title',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an `items` row with a title, a `user` owner and a project, on each engine in turn
      // WHEN: the author removes the owner field with `allowDestructive: true`
      // THEN: the migration succeeds, the owner column is gone, the title and project survive,
      //       the project foreign key and the unique title are still enforced
      await expectForeignKeyFieldDropToKeepTheRest({
        dropped: 'owner',
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'MIGRATION-ALTER-REMOVE-006: should drop a relationship field from a populated table on both engines, keeping its rows, its user foreign key and its unique title',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: an `items` row with a title, a `user` owner and a project, on each engine in turn
      // WHEN: the author removes the project relationship field with `allowDestructive: true`
      // THEN: the migration succeeds, the project column is gone, the title and owner survive,
      //       the owner foreign key and the unique title are still enforced
      await expectForeignKeyFieldDropToKeepTheRest({
        dropped: 'project',
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'MIGRATION-ALTER-REMOVE-007: should keep the indexes and triggers an operator created by hand when SQLite rebuilds a table to drop a field, except those naming the dropped column',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a populated `items` table on SQLite with two hand-made indexes and a hand-made trigger
      // WHEN: the author removes the `owner` field, which SQLite applies by rebuilding the table
      // THEN: the index and trigger that do not name `owner` are back, the one that does is not,
      //       and the row is kept
      await expectHandMadeObjectsToSurviveTheRebuild({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'MIGRATION-ALTER-REMOVE-008: should add and change records after a text formula or an autonumber is removed, on both engines',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a members' list whose card number and badge the app fills in, on each engine in turn
      // WHEN: the author removes the card number, then the badge
      // THEN: after each removal a member is renamed and another one is added
      await expectRecordsToBeWrittenAfterTheRemoval({ startServerWithSchema, executeQuery })
    }
  )

  test(
    'MIGRATION-ALTER-RENAME-001: should generate RENAME COLUMN instead of DROP+ADD when runtime migration detects rename via field ID',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with field id=2 name='email', field name changed to 'email_address' (same id)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 1, name: 'email', type: 'email', unique: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([`INSERT INTO users (email) VALUES ('user@example.com')`])

      // WHEN: runtime migration detects rename via field ID
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              {
                id: 1,
                name: 'email_address',
                type: 'email',
                unique: true,
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL generates RENAME COLUMN instead of DROP+ADD

      // Column renamed successfully
      const newColumn = await executeQuery(
        `SELECT column_name FROM information_schema.columns WHERE table_name='users' AND column_name='email_address'`
      )
      // THEN: assertion
      expect(newColumn.column_name).toBe('email_address')

      // Old column name no longer exists
      const oldColumn = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='users' AND column_name='email'`
      )
      // THEN: assertion
      expect(oldColumn.count).toBe('0')

      // Data preserved after rename
      const data = await executeQuery(`SELECT email_address FROM users LIMIT 1`)
      // THEN: assertion
      expect(data.email_address).toBe('user@example.com')

      // Constraints preserved (UNIQUE still enforced)
      const constraints = await executeQuery(
        `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
      )
      // THEN: assertion
      expect(Number(constraints.count)).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'MIGRATION-ALTER-RENAME-002: should rename column and automatically update index reference when RENAME COLUMN is executed on indexed field',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with indexed field 'sku' (id=2) renamed to 'product_code' (same id)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'sku', type: 'single-line-text', unique: true },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `CREATE INDEX idx_products_sku ON products(sku)`,
        `INSERT INTO products (id, sku) VALUES (1, 'PROD-001')`,
      ])

      // WHEN: RENAME COLUMN is executed on indexed field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'product_code',
                type: 'single-line-text',
                unique: true,
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL renames column and automatically updates index reference

      // Column renamed
      const column = await executeQuery(
        `SELECT column_name FROM information_schema.columns WHERE table_name='products' AND column_name='product_code'`
      )
      // THEN: assertion
      expect(column.column_name).toBe('product_code')

      // Index still exists and references renamed column
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE tablename='products' AND indexname='idx_products_sku'`
      )
      // THEN: assertion
      expect(index.indexdef).toContain('product_code')

      // Data preserved
      const data = await executeQuery(`SELECT product_code FROM products WHERE id = 1`)
      // THEN: assertion
      expect(data.product_code).toBe('PROD-001')
    }
  )

  test(
    'MIGRATION-ALTER-RENAME-003: should rename column and preserve foreign key constraint when RENAME COLUMN on foreign key field',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with foreign key field 'customer_id' (id=2) renamed to 'client_id' (same id)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'customers',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 4,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'customer_id',
                type: 'relationship',
                relatedTable: 'customers',
                relationType: 'many-to-one',
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO customers (name) VALUES ('Customer A')`,
        `INSERT INTO orders (customer_id) VALUES (1)`,
      ])

      // WHEN: RENAME COLUMN on foreign key field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'customers',
            fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 4,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'client_id',
                type: 'relationship',
                relatedTable: 'customers',
                relationType: 'many-to-one',
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL renames column and preserves foreign key constraint

      // Column renamed
      const column = await executeQuery(
        `SELECT column_name FROM information_schema.columns WHERE table_name='orders' AND column_name='client_id'`
      )
      // THEN: assertion
      expect(column.column_name).toBe('client_id')

      // Foreign key constraint preserved
      const fk = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='orders' AND constraint_type='FOREIGN KEY'`
      )
      // THEN: assertion
      expect(fk.count).toBe('1')

      // Foreign key still enforced after rename
      // THEN: assertion
      await expect(async () => {
        await executeQuery(`INSERT INTO orders (client_id) VALUES (999)`)
      }).rejects.toThrow(/violates foreign key constraint/i)

      // Data preserved
      const data = await executeQuery(`SELECT client_id FROM orders LIMIT 1`)
      // THEN: assertion
      expect(data.client_id).toBe(1)
    }
  )

  test(
    'MIGRATION-ALTER-RENAME-004: should rename column but CHECK constraint references old name when RENAME COLUMN on field with CHECK constraint',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'tasks' with field 'status' (id=2, CHECK constraint) renamed to 'state' (same id)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'tasks',
            fields: [
              {
                id: 1,
                name: 'status',
                type: 'single-select',
                options: ['open', 'in_progress', 'done'],
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([`INSERT INTO tasks (status) VALUES ('open')`])

      // WHEN: RENAME COLUMN on field with CHECK constraint
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'tasks',
            fields: [
              {
                id: 1,
                name: 'state',
                type: 'single-select',
                options: ['open', 'in_progress', 'done'],
              },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL renames column but CHECK constraint references old name (constraint needs update)

      // Column renamed
      const column = await executeQuery(
        `SELECT column_name FROM information_schema.columns WHERE table_name='tasks' AND column_name='state'`
      )
      // THEN: assertion
      expect(column.column_name).toBe('state')

      // CHECK constraint still enforced with new column name
      const validInsert = await executeQuery(
        `INSERT INTO tasks (state) VALUES ('done') RETURNING state`
      )
      // THEN: assertion
      expect(validInsert.state).toBe('done')

      // Invalid value still rejected
      // THEN: assertion
      await expect(async () => {
        await executeQuery(`INSERT INTO tasks (state) VALUES ('invalid')`)
      }).rejects.toThrow(/violates check constraint/i)
    }
  )

  test(
    'MIGRATION-RENAME-TABLE-001: should alter table rename preserves data, indexes, and constraints',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: existing table 'users' with data and indexes
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email', unique: true },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com')`,
        `INSERT INTO users (name, email) VALUES ('Bob', 'bob@example.com')`,
      ])

      // WHEN: table name property changes to 'customers'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1, // SAME table ID - triggers RENAME
            name: 'customers', // Renamed from 'users'
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'email', type: 'email', unique: true },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: ALTER TABLE RENAME preserves data, indexes, and constraints

      // Data preserved in renamed table
      const customers = await executeQuery(`SELECT COUNT(*) as count FROM customers`)
      expect(customers.count).toBe('2')

      // Data accessible by new name
      const alice = await executeQuery(
        `SELECT name, email FROM customers WHERE name = 'Alice' LIMIT 1`
      )
      expect(alice.email).toBe('alice@example.com')

      // Old table name no longer exists
      const oldTableExists = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'users'`
      )
      expect(oldTableExists.count).toBe('0')

      // Unique constraint still enforced
      await expect(async () => {
        await executeQuery(
          `INSERT INTO customers (name, email) VALUES ('Charlie', 'alice@example.com')`
        )
      }).rejects.toThrow(/duplicate key|unique constraint/i)
    }
  )

  test(
    'MIGRATION-RENAME-TABLE-002: should automatically updates foreign key references',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'posts' referenced by foreign key from 'comments'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'posts',
            fields: [{ id: 2, name: 'title', type: 'single-line-text', required: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'comments',
            fields: [
              {
                id: 2,
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'posts',
                relationType: 'many-to-one',
              },
              { id: 3, name: 'content', type: 'long-text', required: true },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO posts (title) VALUES ('First Post')`,
        `INSERT INTO comments (post_id, content) VALUES ((SELECT id FROM posts LIMIT 1), 'Great post!')`,
      ])

      // WHEN: table name changes to 'articles'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1, // SAME table ID - triggers RENAME
            name: 'articles', // Renamed from 'posts'
            fields: [{ id: 2, name: 'title', type: 'single-line-text', required: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'comments',
            fields: [
              {
                id: 2,
                name: 'post_id',
                type: 'relationship',
                relatedTable: 'articles',
                relationType: 'many-to-one',
              }, // FK reference updates automatically
              { id: 3, name: 'content', type: 'long-text', required: true },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: PostgreSQL automatically updates foreign key references

      // Foreign key constraint still enforced
      await expect(async () => {
        await executeQuery(`INSERT INTO comments (post_id, content) VALUES (999, 'Invalid FK')`)
      }).rejects.toThrow(/foreign key|violates foreign key/i)

      // Data accessible via join
      const comment = await executeQuery(
        `SELECT a.title, c.content FROM articles a JOIN comments c ON a.id = c.post_id LIMIT 1`
      )
      expect(comment.title).toBe('First Post')
      expect(comment.content).toBe('Great post!')
    }
  )

  test(
    'MIGRATION-RENAME-TABLE-003: should all indexes and constraints remain functional',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with multiple indexes and constraints
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'sku', type: 'single-line-text', unique: true },
              { id: 4, name: 'price', type: 'decimal', min: 0 },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO products (name, sku, price) VALUES ('Widget', 'SKU-001', 19.99)`,
        `INSERT INTO products (name, sku, price) VALUES ('Gadget', 'SKU-002', 29.99)`,
      ])

      // WHEN: table renamed to 'items'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1, // SAME table ID - triggers RENAME
            name: 'items', // Renamed from 'products'
            fields: [
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'sku', type: 'single-line-text', unique: true },
              { id: 4, name: 'price', type: 'decimal', min: 0 },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })

      // THEN: All indexes and constraints remain functional

      // Unique constraint on sku preserved
      await expect(async () => {
        await executeQuery(
          `INSERT INTO items (name, sku, price) VALUES ('New Item', 'SKU-001', 15.99)`
        )
      }).rejects.toThrow(/duplicate key|unique constraint/i)

      // Check constraint on price preserved
      await expect(async () => {
        await executeQuery(
          `INSERT INTO items (name, sku, price) VALUES ('Bad Item', 'SKU-003', -5.00)`
        )
      }).rejects.toThrow(/check constraint/i)

      // Data preserved
      const items = await executeQuery(`SELECT COUNT(*) as count FROM items`)
      expect(items.count).toBe('2')
    }
  )

  test(
    'MIGRATION-RENAME-TABLE-004: should migration fails with error and transaction rolls back',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table rename where new name conflicts with existing table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [{ id: 2, name: 'name', type: 'single-line-text', required: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
          {
            id: 2,
            name: 'customers',
            fields: [{ id: 2, name: 'company', type: 'single-line-text', required: true }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
      })
      await executeQuery([
        `INSERT INTO users (name) VALUES ('Alice')`,
        `INSERT INTO customers (company) VALUES ('Acme Inc')`,
      ])

      // WHEN: attempting to rename 'users' to 'customers' but 'customers' exists
      // THEN: Migration fails with error and transaction rolls back
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1, // SAME table ID - attempts RENAME
              name: 'customers', // Conflict: 'customers' already exists
              fields: [{ id: 2, name: 'name', type: 'single-line-text', required: true }],
            },
            {
              id: 2,
              name: 'customers', // Same name - conflict
              fields: [{ id: 2, name: 'company', type: 'single-line-text', required: true }],
            },
          ],
        })
      }).rejects.toThrow(/Table names must be unique|already exists|duplicate|relation.*exists/i)

      // Original tables unchanged (migration rolled back)
      const usersExist = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'users'`
      )
      expect(usersExist.count).toBe('1')

      const customersExist = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'customers'`
      )
      expect(customersExist.count).toBe('1')

      // Original data preserved
      const alice = await executeQuery(`SELECT name FROM users WHERE name = 'Alice' LIMIT 1`)
      expect(alice.name).toBe('Alice')
    }
  )

  // ============================================================================
  // REGRESSION TESTS (@regression)
  //
  // SUITE-PERF: the workflow is split into 3 parallel
  // @regression tests (MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-1/-2/-3;
  // REGRESSION-4 carries its own per-test marker) so the parts run on separate
  // workers: one test of 18 phases would hold a single Playwright worker for
  // minutes. Do NOT re-merge these into one test via regression-test-generator.
  //
  // Verifies components work together efficiently — covers: add/remove/rename
  // fields and tables. Multi-server strategy: each step restarts the server
  // with its own schema because the scenarios require conflicting / destructive
  // configurations.
  // ============================================================================

  test(
    'MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-1: developer can add fields to existing tables',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: 12 sequential `startServerWithSchema` boots (two per step,
      // PostgreSQL only), about 5 s each on a loaded machine, so about 60 s;
      // 120_000 ms leaves double that. The two-engine steps ADD-007 to ADD-011
      // run in REGRESSION-4 so this count stays where the budget assumes.
      test.setTimeout(120_000)

      await test.step('MIGRATION-ALTER-ADD-001: add TEXT NOT NULL column to existing table', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email', unique: true },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([`INSERT INTO users (id, email) VALUES (1, 'user@example.com')`])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email', unique: true },
                { id: 3, name: 'name', type: 'single-line-text', required: true, default: '' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='users' AND column_name='name'`
        )
        expect(columnCheck.column_name).toBe('name')
        expect(columnCheck.data_type).toBe('character varying')
        expect(columnCheck.is_nullable).toBe('NO')
        const dataCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM users WHERE email = 'user@example.com'`
        )
        expect(dataCheck.count).toBe('1')
      })

      await test.step('MIGRATION-ALTER-ADD-002: add nullable column without NOT NULL constraint', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (id, title) VALUES (1, 'MacBook Pro'), (2, 'iPhone 15')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'description', type: 'single-line-text' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name='description'`
        )
        expect(columnCheck.is_nullable).toBe('YES')
        const dataCheck = await executeQuery(
          `SELECT title, description FROM products WHERE title = 'MacBook Pro'`
        )
        expect(dataCheck.title).toBe('MacBook Pro')
        expect(dataCheck.description).toBeNull()
      })

      await test.step('MIGRATION-ALTER-ADD-003: add column with CHECK constraint for enum values', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'tasks',
              fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                {
                  id: 2,
                  name: 'priority',
                  type: 'single-select',
                  options: ['low', 'medium', 'high'],
                },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const validInsert = await executeQuery(
          `INSERT INTO tasks (title, priority) VALUES ('Valid task', 'high') RETURNING priority`
        )
        expect(validInsert.priority).toBe('high')
        await expect(async () => {
          await executeQuery(
            `INSERT INTO tasks (title, priority) VALUES ('Invalid task', 'critical')`
          )
        }).rejects.toThrow(/violates check constraint/i)
      })

      await test.step('MIGRATION-ALTER-ADD-004: add column with default value applied to existing rows', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'orders',
              fields: [{ id: 1, name: 'order_number', type: 'single-line-text' }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([`INSERT INTO orders (order_number) VALUES ('ORD-001'), ('ORD-002')`])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'orders',
              fields: [
                { id: 1, name: 'order_number', type: 'single-line-text' },
                { id: 2, name: 'total', type: 'decimal', default: 0 },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const existingRow = await executeQuery(
          `SELECT order_number, total FROM orders WHERE order_number = 'ORD-001'`
        )
        expect(existingRow.order_number).toBe('ORD-001')
        expect(parseFloat(existingRow.total)).toBe(0)
        const newRow = await executeQuery(
          `INSERT INTO orders (order_number, total) VALUES ('ORD-003', 150.50) RETURNING total`
        )
        expect(parseFloat(newRow.total)).toBe(150.5)
      })

      await test.step('MIGRATION-ALTER-ADD-005: add deleted_at TIMESTAMP NULL column with index', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO tasks (id, title) VALUES (1, 'Task 1'), (2, 'Task 2'), (3, 'Task 3')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT column_name, data_type, is_nullable, column_default
           FROM information_schema.columns
           WHERE table_name='tasks' AND column_name='deleted_at'`
        )
        expect(columnCheck.column_name).toBe('deleted_at')
        expect(columnCheck.data_type).toMatch(/timestamp/)
        expect(columnCheck.is_nullable).toBe('YES')
        expect(columnCheck.column_default).toBeNull()
        const indexCheck = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE indexname = 'idx_tasks_deleted_at'`
        )
        expect(indexCheck.indexname).toBe('idx_tasks_deleted_at')
      })

      await test.step('MIGRATION-ALTER-ADD-006: preserve existing records as non-deleted (NULL)', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 6,
              name: 'items',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO items (name, status) VALUES
            ('Item 1', 'active'),
            ('Item 2', 'pending'),
            ('Item 3', 'completed')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 6,
              name: 'items',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'status', type: 'single-line-text' },
                { id: 3, name: 'deleted_at', type: 'deleted-at' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const recordsCheck = await executeQuery(
          `SELECT id, name, deleted_at FROM items ORDER BY id`
        )
        expect(recordsCheck.rows).toHaveLength(3)
        expect(recordsCheck.rows[0].deleted_at).toBeNull()
        expect(recordsCheck.rows[1].deleted_at).toBeNull()
        expect(recordsCheck.rows[2].deleted_at).toBeNull()
        await executeQuery(
          `INSERT INTO items (name, status, deleted_at) VALUES ('Item 4', 'deleted', NOW())`
        )
        const newRecord = await executeQuery(`SELECT deleted_at FROM items WHERE name = 'Item 4'`)
        expect(newRecord.deleted_at).toBeTruthy()
        await executeQuery(`UPDATE items SET deleted_at = NOW() WHERE id = 2`)
        const softDeletedRecord = await executeQuery(`SELECT deleted_at FROM items WHERE id = 2`)
        expect(softDeletedRecord.deleted_at).toBeTruthy()
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf about 60 s alone, 100 s on a loaded machine — folded into REGRESSION-1, the 32 boots would outlast its 120 s budget on a loaded machine
  test(
    'MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-4: developer can add constrained and required fields on both engines',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: 28 sequential `startServerWithSchema` boots (seven steps, each
      // booting twice on SQLite then twice on PostgreSQL), about 5 s each on a
      // loaded machine, so about 140 s; 210_000 ms leaves 70 s of headroom.
      test.setTimeout(210_000)

      await test.step('MIGRATION-ALTER-ADD-007: enforce unique on a field added to a populated table, on both engines', async () => {
        await expectAddedUniqueFieldToBeEnforced(startServerWithSchema, executeQuery)
      })

      await test.step('MIGRATION-ALTER-ADD-008: refuse a required unique field whose default every row would share', async () => {
        await expectAddedUniqueFieldOverASharedDefaultToBeRefused(
          startServerWithSchema,
          executeQuery
        )
      })

      await test.step('MIGRATION-ALTER-ADD-009: refuse a required field with no default over existing rows, changing nothing', async () => {
        await expectRequiredFieldWithoutDefaultOverRowsToBeRefused(
          startServerWithSchema,
          executeQuery
        )
      })

      await test.step('MIGRATION-ALTER-ADD-010: a required field with a default is backfilled over existing rows and ends NOT NULL', async () => {
        await expectRequiredFieldWithDefaultOverRowsToBeBackfilled(
          startServerWithSchema,
          executeQuery
        )
      })

      await test.step('MIGRATION-ALTER-ADD-011: a required field with no default is added NOT NULL to an empty table', async () => {
        await expectRequiredFieldOnEmptyTableToBeAdded(startServerWithSchema, executeQuery)
      })

      await test.step('MIGRATION-ALTER-ADD-012: created-at and updated-at fields added to existing rows carry the moments of each row, and created-by no author', async () => {
        await expectAddedMomentsToBeEachRowsOwn(startServerWithSchema, executeQuery)
      })

      await test.step('MIGRATION-ALTER-ADD-013: fields that start at the current moment are added to existing rows', async () => {
        await expectCurrentMomentDefaultToBeAdded(startServerWithSchema, executeQuery)
      })
    }
  )

  test(
    'MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-2: developer can remove and rename table fields',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // Budget: 15 sequential `startServerWithSchema` restarts for the seven
      // PostgreSQL steps, plus 6 for the three SQLite foreign-key drops (~4.5s each
      // on a small CI runner) plus assertions. The PostgreSQL side of the first two
      // drops is held by MIGRATION-ALTER-REMOVE-005/-006.
      test.setTimeout(180_000)

      await test.step('MIGRATION-ALTER-REMOVE-001: remove column and preserve other columns', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'contacts',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'phone', type: 'phone-number' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO contacts (id, email, phone) VALUES (1, 'user@example.com', '+1-555-0100')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'contacts',
              allowDestructive: true,
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'email', type: 'email' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='contacts' AND column_name='phone'`
        )
        expect(columnCheck.count).toBe('0')
        const dataCheck = await executeQuery(
          `SELECT email FROM contacts WHERE email = 'user@example.com'`
        )
        expect(dataCheck.email).toBe('user@example.com')
      })

      await test.step('MIGRATION-ALTER-REMOVE-002: drop column from middle, preserve column order', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'description', type: 'long-text' },
                { id: 4, name: 'price', type: 'decimal' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (id, title, description, price) VALUES (1, 'Product A', 'Description A', 99.99)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              allowDestructive: true,
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 4, name: 'price', type: 'decimal' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='products' AND column_name='description'`
        )
        expect(columnCheck.count).toBe('0')
        const dataCheck = await executeQuery(`SELECT title, price FROM products WHERE id = 1`)
        expect(dataCheck.title).toBe('Product A')
        expect(parseFloat(dataCheck.price)).toBe(99.99)
      })

      await test.step('MIGRATION-ALTER-REMOVE-003: automatically drop associated index on column drop', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
                { id: 3, name: 'status', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'open',
                  name: 'Open',
                  filters: { field: 'status', operator: 'equals', value: 'open' },
                },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([`INSERT INTO tasks (id, title, status) VALUES (1, 'Task 1', 'open')`])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'tasks',
              allowDestructive: true,
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='tasks' AND column_name='status'`
        )
        expect(columnCheck.count).toBe('0')
        const indexCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='tasks' AND indexname='sovrium_tasks_status'`
        )
        expect(indexCheck.count).toBe('0')
      })

      await test.step('MIGRATION-ALTER-REMOVE-004: remove column and CASCADE drop foreign key constraint', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'customers',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              id: 5,
              name: 'orders',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                {
                  id: 2,
                  name: 'customer_id',
                  type: 'relationship',
                  relatedTable: 'customers',
                  relationType: 'many-to-one',
                },
                { id: 3, name: 'total', type: 'decimal' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO customers (id, name) VALUES (1, 'Customer A')`,
          `INSERT INTO orders (id, customer_id, total) VALUES (1, 1, 150.00)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 4,
              name: 'customers',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'name', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              id: 5,
              name: 'orders',
              allowDestructive: true,
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 3, name: 'total', type: 'decimal' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const columnCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='orders' AND column_name='customer_id'`
        )
        expect(columnCheck.count).toBe('0')
        const fkCheck = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='orders' AND constraint_type='FOREIGN KEY'`
        )
        expect(fkCheck.count).toBe('0')
        const dataCheck = await executeQuery(`SELECT total FROM orders WHERE id = 1`)
        expect(parseFloat(dataCheck.total)).toBe(150)
      })

      await test.step('MIGRATION-ALTER-RENAME-001: generate RENAME COLUMN instead of DROP+ADD via field ID', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 1, name: 'email', type: 'email', unique: true }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([`INSERT INTO users (email) VALUES ('user@example.com')`])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 1, name: 'email_address', type: 'email', unique: true }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const newColumn = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='users' AND column_name='email_address'`
        )
        expect(newColumn.column_name).toBe('email_address')
        const oldColumn = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='users' AND column_name='email'`
        )
        expect(oldColumn.count).toBe('0')
        const data = await executeQuery(`SELECT email_address FROM users LIMIT 1`)
        expect(data.email_address).toBe('user@example.com')
        const constraints = await executeQuery(
          `SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='users' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)'`
        )
        expect(Number(constraints.count)).toBeGreaterThanOrEqual(1)
      })

      await test.step('MIGRATION-ALTER-RENAME-002: rename column and automatically update index reference', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'sku', type: 'single-line-text', unique: true },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `CREATE INDEX idx_products_sku ON products(sku)`,
          `INSERT INTO products (id, sku) VALUES (1, 'PROD-001')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 2,
              name: 'products',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'product_code', type: 'single-line-text', unique: true },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const column = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='products' AND column_name='product_code'`
        )
        expect(column.column_name).toBe('product_code')
        const index = await executeQuery(
          `SELECT indexdef FROM pg_indexes WHERE tablename='products' AND indexname='idx_products_sku'`
        )
        expect(index.indexdef).toContain('product_code')
        const data = await executeQuery(`SELECT product_code FROM products WHERE id = 1`)
        expect(data.product_code).toBe('PROD-001')
      })

      await test.step('MIGRATION-ALTER-REMOVE-008: add and change records after a text formula or an autonumber is removed', async () => {
        await expectRecordsToBeWrittenAfterTheRemoval({
          startServerWithSchema,
          executeQuery,
          engines: ['postgres'],
        })
      })

      // Last: these boot SQLite with a fresh database, so no PostgreSQL step
      // may follow them.
      await test.step('MIGRATION-ALTER-REMOVE-005: drop a user field on SQLite, keeping the rest', async () => {
        await expectForeignKeyFieldDropToKeepTheRest({
          dropped: 'owner',
          startServerWithSchema,
          executeQuery,
          createAuthenticatedUser,
          engines: ['sqlite'],
        })
      })

      await test.step('MIGRATION-ALTER-REMOVE-006: drop a relationship field on SQLite, keeping the rest', async () => {
        await expectForeignKeyFieldDropToKeepTheRest({
          dropped: 'project',
          startServerWithSchema,
          executeQuery,
          createAuthenticatedUser,
          engines: ['sqlite'],
        })
      })

      await test.step('MIGRATION-ALTER-REMOVE-007: a SQLite rebuild replays hand-made indexes and triggers, less those naming the dropped column', async () => {
        await expectHandMadeObjectsToSurviveTheRebuild({
          startServerWithSchema,
          executeQuery,
          createAuthenticatedUser,
        })
      })
    }
  )

  test(
    'MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-3: developer can rename columns and tables',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // Budget: ~6 sequential `startServerWithSchema` restarts (~4.5s each on a
      // small CI runner) plus assertions/queries. 120_000 ms gives ample headroom
      // for a ~6-phase parallel @regression test.
      test.setTimeout(120_000)

      await test.step('MIGRATION-ALTER-RENAME-003: rename column and preserve foreign key constraint', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'customers',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              id: 4,
              name: 'orders',
              fields: [
                {
                  id: 1,
                  name: 'customer_id',
                  type: 'relationship',
                  relatedTable: 'customers',
                  relationType: 'many-to-one',
                },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO customers (name) VALUES ('Customer A')`,
          `INSERT INTO orders (customer_id) VALUES (1)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 3,
              name: 'customers',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              id: 4,
              name: 'orders',
              fields: [
                {
                  id: 1,
                  name: 'client_id',
                  type: 'relationship',
                  relatedTable: 'customers',
                  relationType: 'many-to-one',
                },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const column = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='orders' AND column_name='client_id'`
        )
        expect(column.column_name).toBe('client_id')
        const fk = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='orders' AND constraint_type='FOREIGN KEY'`
        )
        expect(fk.count).toBe('1')
        await expect(async () => {
          await executeQuery(`INSERT INTO orders (client_id) VALUES (999)`)
        }).rejects.toThrow(/violates foreign key constraint/i)
        const data = await executeQuery(`SELECT client_id FROM orders LIMIT 1`)
        expect(data.client_id).toBe(1)
      })

      await test.step('MIGRATION-ALTER-RENAME-004: rename column with CHECK constraint, constraint stays enforced', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'tasks',
              fields: [
                {
                  id: 1,
                  name: 'status',
                  type: 'single-select',
                  options: ['open', 'in_progress', 'done'],
                },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([`INSERT INTO tasks (status) VALUES ('open')`])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 5,
              name: 'tasks',
              fields: [
                {
                  id: 1,
                  name: 'state',
                  type: 'single-select',
                  options: ['open', 'in_progress', 'done'],
                },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const column = await executeQuery(
          `SELECT column_name FROM information_schema.columns WHERE table_name='tasks' AND column_name='state'`
        )
        expect(column.column_name).toBe('state')
        const validInsert = await executeQuery(
          `INSERT INTO tasks (state) VALUES ('done') RETURNING state`
        )
        expect(validInsert.state).toBe('done')
        await expect(async () => {
          await executeQuery(`INSERT INTO tasks (state) VALUES ('invalid')`)
        }).rejects.toThrow(/violates check constraint/i)
      })

      await test.step('MIGRATION-RENAME-TABLE-001: ALTER TABLE RENAME preserves data, indexes, constraints', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email', unique: true },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name, email) VALUES ('Alice', 'alice@example.com')`,
          `INSERT INTO users (name, email) VALUES ('Bob', 'bob@example.com')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'email', type: 'email', unique: true },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        const customers = await executeQuery(`SELECT COUNT(*) as count FROM customers`)
        expect(customers.count).toBe('2')
        const alice = await executeQuery(
          `SELECT name, email FROM customers WHERE name = 'Alice' LIMIT 1`
        )
        expect(alice.email).toBe('alice@example.com')
        const oldTableExists = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'users'`
        )
        expect(oldTableExists.count).toBe('0')
        await expect(async () => {
          await executeQuery(
            `INSERT INTO customers (name, email) VALUES ('Charlie', 'alice@example.com')`
          )
        }).rejects.toThrow(/duplicate key|unique constraint/i)
      })

      await test.step('MIGRATION-RENAME-TABLE-002: rename table updates foreign key references automatically', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'posts',
              fields: [{ id: 2, name: 'title', type: 'single-line-text', required: true }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              id: 2,
              name: 'comments',
              fields: [
                {
                  id: 2,
                  name: 'post_id',
                  type: 'relationship',
                  relatedTable: 'posts',
                  relationType: 'many-to-one',
                },
                { id: 3, name: 'content', type: 'long-text', required: true },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO posts (title) VALUES ('First Post')`,
          `INSERT INTO comments (post_id, content) VALUES ((SELECT id FROM posts LIMIT 1), 'Great post!')`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'articles',
              fields: [{ id: 2, name: 'title', type: 'single-line-text', required: true }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              id: 2,
              name: 'comments',
              fields: [
                {
                  id: 2,
                  name: 'post_id',
                  type: 'relationship',
                  relatedTable: 'articles',
                  relationType: 'many-to-one',
                },
                { id: 3, name: 'content', type: 'long-text', required: true },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await expect(async () => {
          await executeQuery(`INSERT INTO comments (post_id, content) VALUES (999, 'Invalid FK')`)
        }).rejects.toThrow(/foreign key|violates foreign key/i)
        const comment = await executeQuery(
          `SELECT a.title, c.content FROM articles a JOIN comments c ON a.id = c.post_id LIMIT 1`
        )
        expect(comment.title).toBe('First Post')
        expect(comment.content).toBe('Great post!')
      })

      await test.step('MIGRATION-RENAME-TABLE-003: indexes and constraints remain functional after rename', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'sku', type: 'single-line-text', unique: true },
                { id: 4, name: 'price', type: 'decimal', min: 0 },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO products (name, sku, price) VALUES ('Widget', 'SKU-001', 19.99)`,
          `INSERT INTO products (name, sku, price) VALUES ('Gadget', 'SKU-002', 29.99)`,
        ])
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'items',
              fields: [
                { id: 2, name: 'name', type: 'single-line-text', required: true },
                { id: 3, name: 'sku', type: 'single-line-text', unique: true },
                { id: 4, name: 'price', type: 'decimal', min: 0 },
              ],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await expect(async () => {
          await executeQuery(
            `INSERT INTO items (name, sku, price) VALUES ('New Item', 'SKU-001', 15.99)`
          )
        }).rejects.toThrow(/duplicate key|unique constraint/i)
        await expect(async () => {
          await executeQuery(
            `INSERT INTO items (name, sku, price) VALUES ('Bad Item', 'SKU-003', -5.00)`
          )
        }).rejects.toThrow(/check constraint/i)
        const items = await executeQuery(`SELECT COUNT(*) as count FROM items`)
        expect(items.count).toBe('2')
      })

      await test.step('MIGRATION-RENAME-TABLE-004: rename to conflicting name fails and rolls back', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 2, name: 'name', type: 'single-line-text', required: true }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
            {
              id: 2,
              name: 'customers',
              fields: [{ id: 2, name: 'company', type: 'single-line-text', required: true }],
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
        })
        await executeQuery([
          `INSERT INTO users (name) VALUES ('Alice')`,
          `INSERT INTO customers (company) VALUES ('Acme Inc')`,
        ])
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'customers',
                fields: [{ id: 2, name: 'name', type: 'single-line-text', required: true }],
              },
              {
                id: 2,
                name: 'customers',
                fields: [{ id: 2, name: 'company', type: 'single-line-text', required: true }],
              },
            ],
          })
        }).rejects.toThrow(/Table names must be unique|already exists|duplicate|relation.*exists/i)
        const usersExist = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'users'`
        )
        expect(usersExist.count).toBe('1')
        const customersExist = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.tables WHERE table_name = 'customers'`
        )
        expect(customersExist.count).toBe('1')
        const alice = await executeQuery(`SELECT name FROM users WHERE name = 'Alice' LIMIT 1`)
        expect(alice.name).toBe('Alice')
      })
    }
  )
})
