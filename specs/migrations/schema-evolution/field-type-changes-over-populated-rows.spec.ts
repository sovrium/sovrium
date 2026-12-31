/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  findJsonRpcResponse,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { linesNaming, openWorkspace } from '@/specs/helpers/migrate-workspace'

type Fixtures = Parameters<Parameters<typeof test>[2]>[0]

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for Field Type Changes Over Populated Rows — the pre-flight (DEC-108)
 *
 * Source: docs/user-stories/as-developer/migrations/schema-evolution.md
 *   (US-MIGRATIONS-SCHEMA-EVOLUTION-TYPE-PREFLIGHT)
 *
 * ## Scope
 *
 * `field-property-modifications.spec.ts` covers edits that change a column's
 * CONSTRAINTS — a CHECK, a default, an enum option set, a NOT NULL flag, and the
 * `ALTER COLUMN … TYPE … USING` DDL Postgres emits for a type change. This file
 * covers a different capability with its own decision record: before rebuilding a
 * table, does the engine SCAN the existing rows and REFUSE when a value cannot be
 * represented in the new type?
 *
 * The seam is the one DEC-108 draws, and the one the story states under its own
 * heading ("Both engines refuse a field type change a row cannot survive").
 *
 * ## The contract these specs lock
 *
 * The engine never emits `ALTER COLUMN` on SQLite — support for it is
 * version-dependent (none at SQLite 3.51, nullability only at 3.53), so
 * recreate-and-copy is the one path that behaves identically on every host; see the
 * `generateColumnReshapeStatements` comment in
 * `src/infrastructure/database/schema-migration/migration-statements.ts`. A type
 * change therefore falls through to `recreateTableWithDataEffect`, whose
 * `getCompatibleColumns` copies columns by NAME and does not compare types — relying
 * on SQLite's type AFFINITY, which does not reject: on its own it stores a value it
 * cannot convert as is, a fractional string as a REAL and prose as TEXT, in a column
 * declared INTEGER. Postgres refuses the identical edit at driver level.
 *
 * SQLite is the zero-config default, so the engine an operator develops against must
 * refuse what the Postgres they deploy on refuses.
 *
 * Two boundaries, both easy to get wrong:
 *
 *   - The convertibility oracle is Postgres's own input function, NOT JavaScript's.
 *     `Number('')` is `0` and `Number('3.9')` is `3.9`, while `''::integer` and
 *     `'3.9'::integer` both raise `invalid input syntax`. Both must be REFUSED —
 *     which is why the empty string gets its own criterion (-011).
 *   - On Postgres an in-place change refuses at driver level, and
 *     `MIGRATION-MODIFY-TYPE-006` (in the sibling file) pins that wording; a Postgres
 *     REBUILD runs the same pre-flight (-016, -017, GitHub #1110). The objective is
 *     parity of OUTCOME, not of message.
 */

const readingsSchema = (
  appName: string,
  tableId: number,
  type: 'single-line-text' | 'integer'
) => ({
  name: appName,
  tables: [
    {
      id: tableId,
      name: 'readings',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/**
 * Two columns under test, so the pre-flight's COLUMN SCOPE is observable.
 *
 * `amount` changes type; `note` never does. A rebuild triggered by `amount`
 * must copy `note` verbatim without scanning it — otherwise the guard degrades
 * into "no table containing awkward text may ever be rebuilt".
 */
const readingsWithNoteSchema = (
  appName: string,
  tableId: number,
  amountType: 'single-line-text' | 'integer'
) => ({
  name: appName,
  tables: [
    {
      id: tableId,
      name: 'readings',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: amountType },
        { id: 3, name: 'note', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/**
 * The row set the parity spec seeds into BOTH engines.
 *
 * One convertible value, one fractional, one prose, one NULL — shared verbatim
 * so the two halves of MIGRATION-MODIFY-TYPE-012 cannot drift into comparing
 * different data and calling the result parity.
 */
const PARITY_SEED_ROWS: readonly string[] = [
  `INSERT INTO readings (label, amount) VALUES ('whole', '42')`,
  `INSERT INTO readings (label, amount) VALUES ('fractional', '3.9')`,
  `INSERT INTO readings (label, amount) VALUES ('prose', 'not a number')`,
  `INSERT INTO readings (label, amount) VALUES ('absent', NULL)`,
]

/**
 * A disk-usage table whose formula reads two byte counts (GitHub #1110).
 *
 * `bytes` is the type of `used_bytes` and `quota_bytes`; `formula` is the text
 * of `used_pct`. Changing the formula's text is what makes the PostgreSQL
 * engine REBUILD the table rather than alter its columns in place, so an edit
 * that changes both is the shape under test in MIGRATION-MODIFY-TYPE-016/-017.
 */
const disksSchema = (
  appName: string,
  tableId: number,
  shape: {
    readonly usedBytes: 'single-line-text' | 'integer' | 'number'
    readonly quotaBytes: 'integer' | 'number'
    readonly formula: string
  }
) => ({
  name: appName,
  tables: [
    {
      id: tableId,
      name: 'disks',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'used_bytes', type: shape.usedBytes },
        { id: 3, name: 'quota_bytes', type: shape.quotaBytes },
        {
          id: 4,
          name: 'used_pct',
          type: 'formula' as const,
          formula: shape.formula,
          resultType: 'decimal' as const,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/** What {@link bootFailureMessage} returns when the boot was NOT refused. */
const BOOT_NOT_REFUSED = 'THE BOOT SUCCEEDED — no refusal was raised'

/**
 * The message a refused boot produced, or {@link BOOT_NOT_REFUSED}.
 *
 * Returning a sentinel rather than asserting `rejects` here is deliberate: every
 * caller below makes SEVERAL assertions about the wording (which table, which
 * column, which target type, which row ids), and a sentinel that matches none of
 * them keeps each of those assertions individually able to fail while naming the
 * real problem when the boot unexpectedly succeeds.
 */
const bootFailureMessage = async (boot: () => Promise<unknown>): Promise<string> =>
  boot().then(
    () => BOOT_NOT_REFUSED,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )

/** Parcels whose weight and due day change type, on a table that allows destructive changes. */
const parcels = (weight: 'single-line-text' | 'decimal', due: 'single-line-text' | 'date') => ({
  name: 'parcels-app',
  tables: [
    {
      id: 1,
      name: 'parcels',
      allowDestructive: true,
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'weight', type: weight },
        { id: 3, name: 'due', type: due },
      ],
    },
  ],
})

/** Delivery rounds whose instructions are structured data, then a long text. */
const deliveryRounds = (type: 'json' | 'long-text') => ({
  name: 'delivery-rounds',
  tables: [
    {
      id: 1,
      name: 'deliveries',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        { id: 2, name: 'instructions', type },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

/**
 * MIGRATION-MODIFY-TYPE-018, on both engines in turn, each on a fresh database.
 * Named `expect*` deliberately: it holds the criterion's assertions.
 */
const expectFittingValuesKeptAndOthersCleared = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  executeQuery: Fixtures['executeQuery']
): Promise<void> => {
  for (const dialect of ['sqlite', 'postgres'] as const) {
    // GIVEN: a parcel whose weight and due day read as such, and one written in words
    await startServerWithSchema(parcels('single-line-text', 'single-line-text'), {
      databaseEngine: dialect,
      freshDatabase: true,
    })
    await executeQuery([
      `INSERT INTO parcels (label, weight, due) VALUES ('Prints', '2.5', '2026-12-01')`,
      `INSERT INTO parcels (label, weight, due) VALUES ('Frames', 'heavy', 'soon')`,
    ])

    // WHEN: the weight becomes a number and the due day a date
    await startServerWithSchema(parcels('decimal', 'date'), { databaseEngine: dialect })

    // THEN: the first parcel keeps both, the second is empty in both
    const rows = await executeQuery(
      `SELECT label, weight, CAST(due AS TEXT) AS due FROM parcels ORDER BY id`
    )
    expect(
      rows.rows.map((row) => [
        row.label,
        row.weight === null ? null : Number(row.weight),
        row.due === null ? null : String(row.due).slice(0, 10),
      ]),
      dialect
    ).toEqual([
      ['Prints', 2.5, '2026-12-01'],
      ['Frames', null, null],
    ])
  }
}

/** Quotes with a price and a visit, then a whole price and the day of the visit alone. */
const quotes = (kinds: 'as typed' | 'in part', allowDestructive = false) => ({
  name: 'quotes-desk',
  tables: [
    {
      id: 1,
      name: 'quotes',
      ...(allowDestructive ? { allowDestructive } : {}),
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'price',
          type: kinds === 'as typed' ? ('decimal' as const) : ('integer' as const),
        },
        {
          id: 3,
          name: 'visit',
          type: kinds === 'as typed' ? ('datetime' as const) : ('date' as const),
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

const textOf = (config: object): string => JSON.stringify(config, undefined, 2)

/** What `said` says of each column that changes, each once, less the marks a door puts before it. */
const saidOfColumns = (said: string): readonly string[] =>
  ['price', 'visit'].flatMap((column) => [
    ...new Set(
      linesNaming(said.replaceAll('\\n', '\n'), `\`quotes.${column}\``).map((line) =>
        line.slice(line.indexOf(`\`quotes.${column}\``)).trim()
      )
    ),
  ])

/**
 * MIGRATION-MODIFY-TYPE-020 on one engine: the dry run, an AI tool's write of the
 * file and the start stop on the same values, in the same words; once the table
 * allows it, each says how many change, and the records keep what fits.
 */
const expectAPartKeptToBeAsked = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  dialect: 'sqlite' | 'postgres'
): Promise<void> => {
  const workspace = await openWorkspace(dialect)
  const project = await mkdtemp(join(tmpdir(), 'sovrium-quotes-'))
  const configPath = join(project, 'app.yaml')
  const env = { ...workspace.env, SOVRIUM_LOCK_DIR: join(project, 'lock') }
  const migrate = async (config: object, ...args: readonly string[]) => {
    const path = join(project, 'edited.json')
    await writeFile(path, textOf(config), 'utf-8')
    const { exitCode, stdout, stderr } = await captureCliCommand('migrate', [path, ...args], {
      env,
    })
    return { exitCode, said: `${stdout}\n${stderr}` }
  }
  /** What an AI tool is answered when it writes the whole file. */
  const writeFileAsATool = async (config: object, yes = false): Promise<string> => {
    const current = await readFile(configPath, 'utf-8')
    const session = await runMcpStdioSession({
      args: ['--project', project],
      env: { ...env, MCP_CONFIG_WRITE: '1' },
      send: [
        legacyInitializeRequest(1),
        {
          ...{ jsonrpc: '2.0', id: 2, method: 'tools/call' },
          params: {
            name: 'quotes-desk_config_write_file',
            arguments: {
              path: 'app.yaml',
              content: textOf(config),
              expectedSha: createHash('sha256').update(current, 'utf-8').digest('hex'),
              ...(yes ? { acknowledgeDataLoss: true } : {}),
            },
          },
        },
      ],
    })
    const answer = findJsonRpcResponse(session.messages, 2)
    const { message } = (answer?.error ?? {}) as { readonly message?: string }
    return message ?? `WRITTEN ${JSON.stringify(answer?.result)}`
  }
  const start = (config: ReturnType<typeof quotes>) =>
    startServerWithSchema(config, {
      rawDatabaseUrl: String(workspace.env['DATABASE_URL']),
      useStorage: false,
      stopPreviousFirst: true,
    })
  /** The quotes as they are held, in the order they were typed. */
  const held = async () => {
    const seen = await workspace.firstRow(
      dialect === 'sqlite'
        ? `SELECT group_concat(CAST(price AS REAL) || ' ' || substr(visit, 1, 16), ', ') AS held FROM (SELECT * FROM quotes ORDER BY id)`
        : `SELECT string_agg(CAST(price AS REAL) || ' ' || CASE WHEN pg_typeof(visit)::text = 'date' THEN visit::text ELSE to_char(visit::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') END, ', ' ORDER BY id) AS held FROM quotes`
    )
    return String(seen?.held).replaceAll('.0 ', ' ')
  }
  const typed = '19.99 2026-01-02T03:04, 1.5 2026-01-05T00:00, 4 2026-01-06T16:30'
  try {
    // GIVEN: three quotes: two prices with cents, and two visits with an hour
    await writeFile(configPath, textOf(quotes('as typed')), 'utf-8')
    const first = await migrate(quotes('as typed'))
    expect(first.exitCode, first.said).toBe(0)
    await workspace.firstRow(
      `INSERT INTO quotes (client, price, visit) VALUES ('Maison Lefevre', 19.99, '2026-01-02T03:04:00.000Z'), ('Atelier Morel', 1.5, '2026-01-05T00:00:00.000Z'), ('Garage Petit', 4, '2026-01-06T16:30:00.000Z')`
    )
    expect(await held()).toBe(typed)

    // WHEN: the price becomes a whole number and the visit a day, on a table that allows no loss
    const planned = await migrate(quotes('in part'), '--dry-run')
    const refused = await writeFileAsATool(quotes('in part'))
    const failure = await bootFailureMessage(() => start(quotes('in part')))

    // THEN: the dry run stops, and names the values each column holds only in part
    expect(planned.exitCode, planned.said).toBe(1)
    const said = saidOfColumns(planned.said)
    expect(said, planned.said).toHaveLength(2)
    expect(said[0]).toContain('2 rows')
    expect(said[0]).toMatch(/`19\.990*`/)
    expect(said[0]).toMatch(/`1\.50*`/)
    expect(said[0]).not.toMatch(/`4(\.0+)?`/)
    expect(said[1]).toContain('2 rows')
    expect(said[1]).toContain('`2026-01-02T03:04:00.000Z`')
    expect(said[1]).toContain('`2026-01-06T16:30:00.000Z`')
    expect(said[1]).not.toContain('2026-01-05')

    // AND: the AI tool and the start stop on the same count and the same values
    expect(saidOfColumns(refused), refused).toEqual(said)
    expect(saidOfColumns(failure), failure).toEqual(said)

    // AND: nothing was written, in the file or in the quotes
    expect(await readFile(configPath, 'utf-8')).toBe(textOf(quotes('as typed')))
    expect(await held()).toBe(typed)

    // WHEN: the table allows it
    const allowed = quotes('in part', true)
    const warned = await migrate(allowed, '--dry-run')
    const asked = await writeFileAsATool(allowed)

    // THEN: the plan says what would change, and the AI tool is told to ask the person
    expect(warned.exitCode, warned.said).toBe(0)
    for (const column of ['price', 'visit']) {
      const [announced] = linesNaming(warned.said, `\`quotes.${column}\``)
      expect(announced, warned.said).toMatch(/would change .* in 2 rows/)
      expect(announced).not.toMatch(/clear/)
    }
    expect(asked).toMatch(/acknowledgeDataLoss: true/)
    expect(asked).toMatch(
      /keeps only part of price in 2 records of quotes; visit in 2 records of quotes/
    )
    expect(asked).not.toMatch(/clear/)

    // WHEN: the person says yes, and the app starts
    expect(await writeFileAsATool(allowed, true)).toMatch(/^WRITTEN/)
    await start(allowed)

    // THEN: each quote keeps the nearest its new detail holds
    expect(await held()).toBe('20 2026-01-02, 2 2026-01-05, 4 2026-01-06')
  } finally {
    await rm(project, { recursive: true, force: true })
    await workspace.dispose()
  }
}

/**
 * MIGRATION-MODIFY-TYPE-020 over two changes, on SQLite, which starts on a value a
 * checkbox cannot read and leaves it as typed: what comes back is what was typed.
 */
const expectATypedPriceToComeBack = async (
  startServerWithSchema: Fixtures['startServerWithSchema']
): Promise<void> => {
  const workspace = await openWorkspace('sqlite')
  const start = (type: 'decimal' | 'checkbox') =>
    startServerWithSchema(
      {
        name: 'quotes-desk',
        tables: [
          {
            id: 1,
            name: 'quotes',
            fields: [
              { id: 1, name: 'client', type: 'single-line-text' },
              { id: 2, name: 'price', type },
            ],
            permissions: { read: 'all' },
          },
        ],
      },
      {
        rawDatabaseUrl: String(workspace.env['DATABASE_URL']),
        useStorage: false,
        stopPreviousFirst: true,
      }
    )
  const prices = async () => {
    const seen = await workspace.firstRow(
      `SELECT group_concat(CAST(price AS TEXT), ', ') AS held FROM (SELECT * FROM quotes ORDER BY id)`
    )
    return seen?.held
  }
  try {
    // GIVEN: three quotes, two of them with cents
    await start('decimal')
    await workspace.firstRow(
      `INSERT INTO quotes (client, price) VALUES ('Maison Lefevre', 19.99), ('Atelier Morel', 2.5), ('Garage Petit', 1)`
    )

    // WHEN: the price becomes a checkbox, and the app starts
    await start('checkbox')
    expect(await prices()).toBe('19.99, 2.5, 1')

    // AND: it becomes a price again, and the app starts
    await start('decimal')

    // THEN: every price is the one that was typed
    expect(await prices()).toBe('19.99, 2.5, 1')
  } finally {
    await workspace.dispose()
  }
}

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-TYPE-PREFLIGHT: Field Type Changes Over Populated Rows', () => {
  // ==========================================================================
  // FIELD TYPE CHANGES OVER POPULATED ROWS — THE PRE-FLIGHT (DEC-108)
  //
  // The engine never emits `ALTER COLUMN` on SQLite — support for it is
  // version-dependent (none at SQLite 3.51, nullability only at 3.53), so
  // recreate-and-copy is the one path that behaves identically on every host
  // (see `generateColumnReshapeStatements` in
  // `src/infrastructure/database/schema-migration/migration-statements.ts`). A
  // type change therefore falls through to `recreateTableWithDataEffect`, whose
  // `getCompatibleColumns` copies columns by NAME ONLY and leans on SQLite type
  // affinity — and affinity does not reject, so the pre-flight does. Postgres
  // emits `ALTER COLUMN … TYPE … USING …` and aborts the boot instead
  // (MIGRATION-MODIFY-TYPE-006).
  //
  // The contract these rows lock: before rebuilding, SQLite scans the existing
  // rows of every column whose declared type is CHANGING and refuses the boot
  // when a value cannot be represented in the new type — naming the table, the
  // column, the target type and the offending row ids — HAVING CHANGED
  // NOTHING. Reverting the field type boots cleanly with every row intact.
  // Values that CAN convert still convert. A column whose type is unchanged is
  // never scanned.
  //
  // Two oracles, because both are easy to get wrong:
  //
  // - Convertibility is decided by POSTGRES's input function, not JavaScript's.
  //   `Number('')` is 0 and `Number('3.9')` is 3.9, while `''::integer` and
  //   `'3.9'::integer` both raise `invalid input syntax`. Both must be REFUSED,
  //   which is why the empty string gets its own spec rather than being folded
  //   in with prose.
  // - On Postgres, an IN-PLACE change refuses at driver level and
  //   MIGRATION-MODIFY-TYPE-006 pins that wording; a REBUILD runs the same
  //   pre-flight as SQLite (MIGRATION-MODIFY-TYPE-017). The objective is parity
  //   of OUTCOME, not parity of message.
  //
  // The refusal WORDING asserted below (`readings.amount`, `integer`, `id <n>`,
  // the row count) is the one DEC-108 specifies. Changing it is a decision
  // change, not a test fix.
  // ==========================================================================

  test(
    'MIGRATION-MODIFY-TYPE-007: should refuse the type change on sqlite when a row cannot convert, naming the table, the column, the target type and the offending rows',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the SQLite twin of MIGRATION-MODIFY-TYPE-006, on the same data —
      // one convertible value, one fractional, one prose, one NULL.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        readingsSchema('type-preflight-sqlite', 1, 'single-line-text'),
        options
      )
      await executeQuery([
        `INSERT INTO readings (label, amount) VALUES ('whole', '42')`,
        `INSERT INTO readings (label, amount) VALUES ('fractional', '3.9')`,
        `INSERT INTO readings (label, amount) VALUES ('prose', 'not a number')`,
        `INSERT INTO readings (label, amount) VALUES ('absent', NULL)`,
      ])

      // WHEN: the field type is changed to `integer` while those rows exist.
      const failure = await bootFailureMessage(() =>
        startServerWithSchema(readingsSchema('type-preflight-sqlite', 1, 'integer'), options)
      )

      // THEN: the boot is refused, and the refusal is actionable on its own —
      // an operator reading only this message knows which column to revert and
      // which rows to clean, without opening a database.
      expect(failure).toMatch(/readings\.amount/)
      expect(failure).toMatch(/integer/i)

      // AND: it counts only the rows that cannot convert. `'42'` converts and
      // NULL is not a conversion at all, so two rows are at fault, not four.
      expect(failure).toMatch(/\b2 rows?\b/)

      // AND: it names each of them by id AND by value. The id is what the
      // operator queries on; the value is what tells them why.
      expect(failure).toMatch(/id 2\b/)
      expect(failure).toMatch(/3\.9/)
      expect(failure).toMatch(/id 3\b/)
      expect(failure).toMatch(/not a number/)

      // AND: it does NOT name the row that converts cleanly. Without this the
      // spec would pass on a message that condemned the whole column and sent
      // the operator to edit data that is already fine. The four positive
      // assertions above are this negative's controls: they prove a real
      // refusal message exists and that ids appear in it at all.
      expect(failure).not.toMatch(/id 1\b/)
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-008: should change nothing when it refuses — rows, storage types and the declared column type all survive',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same table and rows, plus the state the refusal promises to
      // preserve, read BEFORE the edit. Captured rather than hardcoded so the
      // assertion self-calibrates against whatever spelling the DDL generator
      // emits for `single-line-text`.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        readingsSchema('type-preflight-unchanged', 1, 'single-line-text'),
        options
      )
      await executeQuery([
        `INSERT INTO readings (label, amount) VALUES ('whole', '42')`,
        `INSERT INTO readings (label, amount) VALUES ('prose', 'not a number')`,
      ])

      const declaredBefore = await executeQuery(
        `SELECT type FROM pragma_table_info('readings') WHERE name = 'amount'`
      )
      const rowsBefore = await executeQuery(
        `SELECT id, label, amount, typeof(amount) AS stored_type FROM readings ORDER BY id`
      )
      expect(rowsBefore.rows).toHaveLength(2)

      // WHEN: the type change is refused.
      const failure = await bootFailureMessage(() =>
        startServerWithSchema(readingsSchema('type-preflight-unchanged', 1, 'integer'), options)
      )
      // Positive control for every "unchanged" assertion below: a boot that
      // never attempted the change would leave the table untouched too, and
      // would prove nothing.
      expect(failure).toMatch(/readings\.amount/)

      // THEN: "Nothing has been changed" is literal, not a reassurance. The
      // column is still declared as it was — a refusal that had already run
      // the rebuild's `CREATE TABLE` and swapped it in would fail here.
      const declaredAfter = await executeQuery(
        `SELECT type FROM pragma_table_info('readings') WHERE name = 'amount'`
      )
      expect(declaredAfter.rows[0]?.['type']).toBe(declaredBefore.rows[0]?.['type'])

      // AND: every row is byte-identical, storage type included. This is the
      // load-bearing half of the refusal — a guard that refuses AFTER a partial
      // copy is not the guard DEC-108 specifies.
      const rowsAfter = await executeQuery(
        `SELECT id, label, amount, typeof(amount) AS stored_type FROM readings ORDER BY id`
      )
      expect(rowsAfter.rows).toEqual(rowsBefore.rows)

      // AND: no scratch table is left behind. A surviving `_migration_temp`
      // would collide with the NEXT boot's rebuild on a name that already
      // exists, turning one refusal into a permanently wedged database.
      const scratch = await executeQuery(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_migration_temp'`
      )
      expect(scratch.rows).toEqual([])
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-009: should stay recoverable — reverting the field type boots cleanly with every row intact',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a refused type change. A refusal must not wedge the database, so the
      // way OUT is part of the contract.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        readingsSchema('type-preflight-revert', 1, 'single-line-text'),
        options
      )
      await executeQuery([
        `INSERT INTO readings (label, amount) VALUES ('whole', '42')`,
        `INSERT INTO readings (label, amount) VALUES ('fractional', '3.9')`,
        `INSERT INTO readings (label, amount) VALUES ('prose', 'not a number')`,
        `INSERT INTO readings (label, amount) VALUES ('absent', NULL)`,
      ])
      const failure = await bootFailureMessage(() =>
        startServerWithSchema(readingsSchema('type-preflight-revert', 1, 'integer'), options)
      )
      expect(failure).toMatch(/readings\.amount/)

      // WHEN: the operator does what the message tells them to — puts the field
      // type back. This call must not throw; a rejection fails the test here.
      await startServerWithSchema(
        readingsSchema('type-preflight-revert', 1, 'single-line-text'),
        options
      )

      // THEN: the server is serving again and every row still carries its own
      // value, in its own storage type. Nothing was coerced on the way through
      // the failed attempt.
      const rows = await executeQuery(
        `SELECT label, amount, typeof(amount) AS stored_type FROM readings ORDER BY id`
      )
      const byLabel = Object.fromEntries(
        rows.rows.map((r) => [String(r['label']), { value: r['amount'], type: r['stored_type'] }])
      )
      expect(byLabel).toEqual({
        whole: { value: '42', type: 'text' },
        fractional: { value: '3.9', type: 'text' },
        prose: { value: 'not a number', type: 'text' },
        absent: { value: null, type: 'null' },
      })
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-010: should still convert the values that can convert, and leave NULL as NULL',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same edit over rows that ALL convert — a whole number, a
      // negative, a zero, and an absent reading. This is the spec that stops
      // the guard degrading into "field type changes are banned on sqlite".
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        readingsSchema('type-preflight-convertible', 1, 'single-line-text'),
        options
      )
      await executeQuery([
        `INSERT INTO readings (label, amount) VALUES ('whole', '42')`,
        `INSERT INTO readings (label, amount) VALUES ('negative', '-7')`,
        `INSERT INTO readings (label, amount) VALUES ('zero', '0')`,
        `INSERT INTO readings (label, amount) VALUES ('absent', NULL)`,
      ])

      // WHEN: the field type is changed to `integer`. This must not throw.
      await startServerWithSchema(
        readingsSchema('type-preflight-convertible', 1, 'integer'),
        options
      )

      // THEN: the column really is INTEGER now — without this the assertions
      // below would also hold for a migration that quietly did nothing.
      const columns = await executeQuery(
        `SELECT type FROM pragma_table_info('readings') WHERE name = 'amount'`
      )
      expect(columns.rows[0]?.['type']).toBe('INTEGER')

      // AND: each value arrived as a real integer, not as text that happens to
      // look like one.
      const rows = await executeQuery(
        `SELECT label, amount, typeof(amount) AS stored_type FROM readings ORDER BY id`
      )
      const byLabel = Object.fromEntries(
        rows.rows.map((r) => [String(r['label']), { value: r['amount'], type: r['stored_type'] }])
      )
      expect(byLabel).toEqual({
        whole: { value: 42, type: 'integer' },
        negative: { value: -7, type: 'integer' },
        zero: { value: 0, type: 'integer' },
        // NULL is not a conversion. The column stays nullable and nothing
        // invented a zero for the absent reading.
        absent: { value: null, type: 'null' },
      })
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-011: should refuse the empty string, which javascript would silently read as zero',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: one convertible row and one empty string. `Number('')` is 0, so
      // a guard written against JavaScript coercion lets this through and
      // stores a zero nobody entered; `''::integer` raises `invalid input
      // syntax` in Postgres, which is the oracle DEC-108 adopts.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        readingsSchema('type-preflight-empty', 1, 'single-line-text'),
        options
      )
      await executeQuery([
        `INSERT INTO readings (label, amount) VALUES ('whole', '42')`,
        `INSERT INTO readings (label, amount) VALUES ('blank', '')`,
      ])

      // WHEN: the field type is changed to `integer`.
      const failure = await bootFailureMessage(() =>
        startServerWithSchema(readingsSchema('type-preflight-empty', 1, 'integer'), options)
      )

      // THEN: refused, on exactly one row — the blank one.
      expect(failure).toMatch(/readings\.amount/)
      expect(failure).toMatch(/\b1 rows?\b/)
      expect(failure).toMatch(/id 2\b/)
      expect(failure).not.toMatch(/id 1\b/)

      // AND: the blank row is still blank. A guard that "helpfully" wrote a 0
      // and then refused would satisfy every assertion above.
      const rows = await executeQuery(
        `SELECT amount, typeof(amount) AS stored_type FROM readings WHERE label = 'blank'`
      )
      expect(rows.rows).toEqual([{ amount: '', stored_type: 'text' }])
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-012: should refuse the same edit over the same rows on BOTH dialects, leaving identical data behind on each',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: one config edit and one row set, run against each engine in
      // turn. Parity is a claim about the PAIR, so it is asserted once, here,
      // rather than inferred from two independent single-dialect specs that
      // could drift apart without either failing.
      //
      // An EXPLICIT `databaseEngine` on every boot is load-bearing: it is what
      // re-routes the in-fixture `executeQuery` between the two engines
      // (`specs/fixtures.ts`, engine-marker reset).
      const survivors = `SELECT label, amount FROM readings ORDER BY id`

      // WHEN: postgres takes the edit. It refuses at driver level.
      const pg = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(readingsSchema('type-parity-pg', 1, 'single-line-text'), pg)
      await executeQuery([...PARITY_SEED_ROWS])
      const pgFailure = await bootFailureMessage(() =>
        startServerWithSchema(readingsSchema('type-parity-pg', 1, 'integer'), pg)
      )
      const pgRows = await executeQuery(survivors)

      // AND: sqlite takes the identical edit over identical rows.
      const lite = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(readingsSchema('type-parity-lite', 2, 'single-line-text'), lite)
      await executeQuery([...PARITY_SEED_ROWS])
      const liteFailure = await bootFailureMessage(() =>
        startServerWithSchema(readingsSchema('type-parity-lite', 2, 'integer'), lite)
      )
      const liteRows = await executeQuery(survivors)

      // THEN: both engines refused. This is the whole objective of DEC-108 —
      // the outcome is the same on the engine an operator develops against and
      // the engine they deploy on.
      expect([pgFailure, liteFailure]).not.toContain(BOOT_NOT_REFUSED)

      // AND: each refusal is the one its engine is supposed to produce. Parity
      // of OUTCOME, not of wording: postgres keeps its driver-level message
      // (MIGRATION-MODIFY-TYPE-006), sqlite raises the pre-flight's.
      expect(pgFailure).toMatch(/invalid input syntax|cannot be cast/i)
      expect(liteFailure).toMatch(/readings\.amount/)

      // AND: both left the same data behind, which is what makes this a parity
      // assertion rather than two coincidences that happen to be listed
      // together.
      expect(liteRows.rows).toEqual(pgRows.rows)
      expect(pgRows.rows.map((r) => r['amount'])).toEqual(['42', '3.9', 'not a number', null])
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-013: should scan only the columns whose type is changing, copying an unchanged column verbatim',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: two text columns. `amount` holds only convertible values;
      // `note` holds the exact strings that refuse the edit in
      // MIGRATION-MODIFY-TYPE-007 — but `note`'s type is not changing.
      //
      // Without column scoping the guard would degrade into "no table
      // containing awkward text may ever be rebuilt", which would strand every
      // constraint change, primary-key reshape and FK reconciliation on any
      // table holding prose.
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        readingsWithNoteSchema('type-preflight-scope', 1, 'single-line-text'),
        options
      )
      await executeQuery([
        `INSERT INTO readings (label, amount, note) VALUES ('first', '42', 'not a number')`,
        `INSERT INTO readings (label, amount, note) VALUES ('second', '7', '3.9')`,
      ])

      // WHEN: only `amount` changes type. The rebuild copies `note` across
      // untouched, so nothing about `note` may be scanned or judged.
      await startServerWithSchema(
        readingsWithNoteSchema('type-preflight-scope', 1, 'integer'),
        options
      )

      // THEN: `amount` converted and `note` is still text, still verbatim.
      const rows = await executeQuery(
        `SELECT label, amount, typeof(amount) AS amount_type, note, typeof(note) AS note_type
         FROM readings ORDER BY id`
      )
      expect(rows.rows).toEqual([
        {
          label: 'first',
          amount: 42,
          amount_type: 'integer',
          note: 'not a number',
          note_type: 'text',
        },
        { label: 'second', amount: 7, amount_type: 'integer', note: '3.9', note_type: 'text' },
      ])
    }
  )

  // ==========================================================================
  // A POSTGRESQL REBUILD KEEPS A RETYPED COLUMN'S VALUES (DEC-1815)
  //
  // On PostgreSQL a type change alone is an in-place `ALTER COLUMN … TYPE`. When
  // the same edit also changes a formula's text, the engine rebuilds the table
  // instead, and the rebuild's copy must carry the retyped column's values too
  // (GitHub #1110).
  // ==========================================================================

  test(
    'MIGRATION-MODIFY-TYPE-016: should keep every value of a field changed from integer to number on postgres when the same edit rebuilds the table',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a disks table on postgres whose formula reads two integer byte
      // counts, holding two disks a quarter full.
      const pg = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        disksSchema('disk-usage', 1, {
          usedBytes: 'integer',
          quotaBytes: 'integer',
          formula: 'used_bytes * 100 / quota_bytes',
        }),
        pg
      )
      await executeQuery([
        `INSERT INTO disks (label, used_bytes, quota_bytes) VALUES ('system volume', 50, 200)`,
        `INSERT INTO disks (label, used_bytes, quota_bytes) VALUES ('backup volume', 10, 40)`,
      ])

      // WHEN: one edit changes both byte counts to `number` and rewrites the
      // formula's text (same arithmetic, parenthesised), which rebuilds the table.
      await startServerWithSchema(
        disksSchema('disk-usage', 1, {
          usedBytes: 'number',
          quotaBytes: 'number',
          formula: '(used_bytes * 100) / quota_bytes',
        }),
        pg
      )

      // THEN: both columns took the new type.
      const types = await executeQuery(
        `SELECT column_name, data_type FROM information_schema.columns
         WHERE table_name = 'disks' AND column_name IN ('used_bytes', 'quota_bytes')
         ORDER BY column_name`
      )
      expect(types.rows).toEqual([
        { column_name: 'quota_bytes', data_type: 'numeric' },
        { column_name: 'used_bytes', data_type: 'numeric' },
      ])

      // AND: every row kept its values in those columns, the formula is
      // recomputed from them, and the column whose type did not change
      // (`label`) is copied as before.
      const rows = await executeQuery(
        `SELECT label, used_bytes, quota_bytes, used_pct FROM disks ORDER BY id`
      )
      expect(
        rows.rows.map((row) => ({
          label: row['label'],
          used: row['used_bytes'] === null ? null : Number(row['used_bytes']),
          quota: row['quota_bytes'] === null ? null : Number(row['quota_bytes']),
          pct: row['used_pct'] === null ? null : Number(row['used_pct']),
        }))
      ).toEqual([
        { label: 'system volume', used: 50, quota: 200, pct: 25 },
        { label: 'backup volume', used: 10, quota: 40, pct: 25 },
      ])
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-017: should refuse on postgres, naming the table and the column and changing nothing, a rebuild that changes a field to a type one of its values cannot hold',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a disks table on postgres whose `used_bytes` is still free text,
      // with one disk recorded as a number and one recorded in words.
      const pg = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        disksSchema('disk-usage-text', 1, {
          usedBytes: 'single-line-text',
          quotaBytes: 'integer',
          formula: 'quota_bytes / 4',
        }),
        pg
      )
      await executeQuery([
        `INSERT INTO disks (label, used_bytes, quota_bytes) VALUES ('system volume', '50', 200)`,
        `INSERT INTO disks (label, used_bytes, quota_bytes) VALUES ('backup volume', 'about fifty', 40)`,
      ])
      const declaredBefore = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'disks' AND column_name = 'used_bytes'`
      )

      // WHEN: one edit makes `used_bytes` an integer and rewrites the formula's
      // text, which rebuilds the table.
      const failure = await bootFailureMessage(() =>
        startServerWithSchema(
          disksSchema('disk-usage-text', 1, {
            usedBytes: 'integer',
            quotaBytes: 'integer',
            formula: '(quota_bytes / 4)',
          }),
          pg
        )
      )

      // THEN: the boot is refused, and the refusal names the column the
      // operator must clean or revert, with its table.
      expect(failure).not.toBe(BOOT_NOT_REFUSED)
      expect(failure).toMatch(/\bdisks\b/)
      expect(failure).toMatch(/\bused_bytes\b/)

      // AND: nothing changed: the column keeps its declared type and every
      // row keeps its text, the one that could not convert included.
      const declaredAfter = await executeQuery(
        `SELECT data_type FROM information_schema.columns
         WHERE table_name = 'disks' AND column_name = 'used_bytes'`
      )
      expect(declaredAfter.rows).toEqual(declaredBefore.rows)
      const rows = await executeQuery(`SELECT label, used_bytes FROM disks ORDER BY id`)
      expect(rows.rows).toEqual([
        { label: 'system volume', used_bytes: '50' },
        { label: 'backup volume', used_bytes: 'about fifty' },
      ])
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-018: should keep the values the new type can hold and clear the others, on both engines, when the table allows destructive changes',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a parcel whose weight and due day read as such, and one written in words
      // WHEN: the weight becomes a number and the due day a date
      // THEN: the first keeps both, the second is empty in both
      await expectFittingValuesKeptAndOthersCleared(startServerWithSchema, executeQuery)
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-019: should keep the content of a json field that becomes a long text on postgres',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a delivery whose instructions are kept as structured data
      const pg = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(deliveryRounds('json'), pg)
      await executeQuery([
        `INSERT INTO deliveries (customer, instructions) VALUES ('Boulangerie Morel', '{"door": "back", "floor": 2}')`,
        `INSERT INTO deliveries (customer, instructions) VALUES ('Garage Petit', NULL)`,
      ])

      // WHEN: the instructions become a long text
      await startServerWithSchema(deliveryRounds('long-text'), pg)

      // THEN: the text says what the data said, and an empty one stays empty
      const { rows } = await executeQuery(
        `SELECT customer, instructions FROM deliveries ORDER BY id`
      )
      expect(rows[0]?.['customer']).toBe('Boulangerie Morel')
      expect(JSON.parse(String(rows[0]?.['instructions']))).toEqual({ door: 'back', floor: 2 })
      expect(rows[1]).toEqual({ customer: 'Garage Petit', instructions: null })
    }
  )

  test(
    'MIGRATION-MODIFY-TYPE-020: should ask before a change of kind keeps only part of a value',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema }) => {
      test.setTimeout(180_000)
      // GIVEN: quotes whose prices have cents and whose visits have an hour
      // WHEN: the price becomes a whole number and the visit a day
      // THEN: the dry run, an AI tool's write and the start name the same values and stop;
      //       once the table allows it and the person says yes, each keeps what fits
      for (const dialect of ['sqlite', 'postgres'] as const)
        await test.step(dialect, () => expectAPartKeptToBeAsked(startServerWithSchema, dialect))

      // AND: a price that becomes a checkbox then a price again is the one that was typed
      await test.step('a price a checkbox could not read', () =>
        expectATypedPriceToComeBack(startServerWithSchema))
    }
  )

  // A SIXTH sibling, for the type-change pre-flight (DEC-108). Each regression
  // keeps to its own workflow.
  //
  // Table ids continue upward from REGRESSION-5's 20/21 — the SQLite steps
  // share one database file, and `detectTableRenames` matches on `table.id`.
  // The parity step is the exception: it boots Postgres, which gets its own
  // per-test database, so its ids cannot collide with the SQLite ones.
  test(
    'MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-6: developer changes a field type over populated rows and is refused, reverts, cleans the data, and succeeds',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)
      const options = { databaseEngine: 'sqlite' as const }

      await test.step('MIGRATION-MODIFY-TYPE-007: the refusal names the table, the column, the target type and the offending rows', async () => {
        await startServerWithSchema(
          readingsSchema('type-preflight-regr', 22, 'single-line-text'),
          options
        )
        await executeQuery([
          `INSERT INTO readings (label, amount) VALUES ('whole', '42')`,
          `INSERT INTO readings (label, amount) VALUES ('fractional', '3.9')`,
          `INSERT INTO readings (label, amount) VALUES ('prose', 'not a number')`,
          `INSERT INTO readings (label, amount) VALUES ('absent', NULL)`,
        ])

        const failure = await bootFailureMessage(() =>
          startServerWithSchema(readingsSchema('type-preflight-regr', 22, 'integer'), options)
        )
        expect(failure).toMatch(/readings\.amount/)
        expect(failure).toMatch(/integer/i)
        expect(failure).toMatch(/\b2 rows?\b/)
        expect(failure).toMatch(/id 2\b/)
        expect(failure).toMatch(/id 3\b/)
        expect(failure).not.toMatch(/id 1\b/)
      })

      await test.step('MIGRATION-MODIFY-TYPE-008: the refusal changed nothing', async () => {
        const declared = await executeQuery(
          `SELECT type FROM pragma_table_info('readings') WHERE name = 'amount'`
        )
        expect(String(declared.rows[0]?.['type'])).not.toBe('INTEGER')

        const rows = await executeQuery(
          `SELECT amount, typeof(amount) AS stored_type FROM readings ORDER BY id`
        )
        expect(rows.rows.map((r) => r['amount'])).toEqual(['42', '3.9', 'not a number', null])
        expect(rows.rows.map((r) => r['stored_type'])).toEqual(['text', 'text', 'text', 'null'])

        const scratch = await executeQuery(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_migration_temp'`
        )
        expect(scratch.rows).toEqual([])
      })

      await test.step('MIGRATION-MODIFY-TYPE-009: reverting the field type boots cleanly with every row intact', async () => {
        // Re-boot: the revert is a migration, which runs at boot
        await startServerWithSchema(
          readingsSchema('type-preflight-regr', 22, 'single-line-text'),
          options
        )
        const rows = await executeQuery(`SELECT label FROM readings ORDER BY id`)
        expect(rows.rows.map((r) => r['label'])).toEqual(['whole', 'fractional', 'prose', 'absent'])
      })

      await test.step('MIGRATION-MODIFY-TYPE-011: the empty string is refused too, by row id', async () => {
        await executeQuery([`UPDATE readings SET amount = '' WHERE label = 'prose'`])
        const failure = await bootFailureMessage(() =>
          // Re-boot: the type pre-flight refusal is a boot outcome
          startServerWithSchema(readingsSchema('type-preflight-regr', 22, 'integer'), options)
        )
        // Two rows are still at fault: the fractional one and the now-blank one.
        expect(failure).toMatch(/\b2 rows?\b/)
        expect(failure).toMatch(/id 3\b/)
      })

      await test.step('MIGRATION-MODIFY-TYPE-010: cleaning the data lets the same edit through, and NULL stays NULL', async () => {
        await executeQuery([
          `UPDATE readings SET amount = '3' WHERE label = 'fractional'`,
          `UPDATE readings SET amount = '0' WHERE label = 'prose'`,
        ])
        // Re-boot: the cleaned data must now pass the boot's type pre-flight
        await startServerWithSchema(readingsSchema('type-preflight-regr', 22, 'integer'), options)

        const columns = await executeQuery(
          `SELECT type FROM pragma_table_info('readings') WHERE name = 'amount'`
        )
        expect(columns.rows[0]?.['type']).toBe('INTEGER')

        const rows = await executeQuery(
          `SELECT amount, typeof(amount) AS stored_type FROM readings ORDER BY id`
        )
        expect(rows.rows.map((r) => r['amount'])).toEqual([42, 3, 0, null])
        expect(rows.rows.map((r) => r['stored_type'])).toEqual([
          'integer',
          'integer',
          'integer',
          'null',
        ])
      })

      await test.step('MIGRATION-MODIFY-TYPE-013: a column whose type is unchanged is copied verbatim, prose and all', async () => {
        await startServerWithSchema(
          readingsWithNoteSchema('type-preflight-regr', 23, 'single-line-text'),
          options
        )
        // The id bump 22 → 23 stops `detectTableRenames` reading this as a
        // rename; it does NOT hand the step a fresh table. Physical identity is
        // the table NAME, and `readings` is the one the steps above populated,
        // so its four rows are still here and would be enumerated by the
        // assertion below. Clearing them scopes the step to its own row without
        // weakening what it asserts.
        await executeQuery([`DELETE FROM readings`])
        await executeQuery([
          `INSERT INTO readings (label, amount, note) VALUES ('first', '42', 'not a number')`,
        ])
        await startServerWithSchema(
          readingsWithNoteSchema('type-preflight-regr', 23, 'integer'),
          options
        )

        const rows = await executeQuery(
          `SELECT amount, typeof(amount) AS amount_type, note, typeof(note) AS note_type FROM readings`
        )
        expect(rows.rows).toEqual([
          { amount: 42, amount_type: 'integer', note: 'not a number', note_type: 'text' },
        ])
      })

      await test.step('MIGRATION-MODIFY-TYPE-012: the same edit over the same rows refuses on postgres too', async () => {
        // An EXPLICIT `databaseEngine: 'postgres'` re-routes `executeQuery`
        // back to Postgres (`specs/fixtures.ts`, engine-marker reset). Kept
        // last so the SQLite steps above run against one uninterrupted file.
        const pg = { databaseEngine: 'postgres' as const }
        await startServerWithSchema(readingsSchema('type-parity-regr', 1, 'single-line-text'), pg)
        await executeQuery([
          `INSERT INTO readings (label, amount) VALUES ('whole', '42')`,
          `INSERT INTO readings (label, amount) VALUES ('prose', 'not a number')`,
        ])

        const failure = await bootFailureMessage(() =>
          startServerWithSchema(readingsSchema('type-parity-regr', 1, 'integer'), pg)
        )
        expect(failure).not.toBe(BOOT_NOT_REFUSED)
        expect(failure).toMatch(/invalid input syntax|cannot be cast/i)

        const rows = await executeQuery(`SELECT amount FROM readings ORDER BY id`)
        expect(rows.rows.map((r) => r['amount'])).toEqual(['42', 'not a number'])
      })

      await test.step('MIGRATION-MODIFY-TYPE-016: a postgres rebuild that also changes integer to number keeps every value and recomputes the formula', async () => {
        // Re-boot: a fresh postgres database, so the disks table is not read as
        // a rename of the readings table above (same id)
        const pg = { databaseEngine: 'postgres' as const }
        await startServerWithSchema(
          disksSchema('disk-usage-regr', 1, {
            usedBytes: 'integer',
            quotaBytes: 'integer',
            formula: 'used_bytes * 100 / quota_bytes',
          }),
          { ...pg, freshDatabase: true }
        )
        await executeQuery([
          `INSERT INTO disks (label, used_bytes, quota_bytes) VALUES ('system volume', 50, 200)`,
          `INSERT INTO disks (label, used_bytes, quota_bytes) VALUES ('backup volume', 10, 40)`,
        ])

        // Re-boot: the type change and the formula edit are one migration, run at boot
        await startServerWithSchema(
          disksSchema('disk-usage-regr', 1, {
            usedBytes: 'number',
            quotaBytes: 'number',
            formula: '(used_bytes * 100) / quota_bytes',
          }),
          pg
        )

        const types = await executeQuery(
          `SELECT column_name, data_type FROM information_schema.columns
           WHERE table_name = 'disks' AND column_name IN ('used_bytes', 'quota_bytes')
           ORDER BY column_name`
        )
        expect(types.rows).toEqual([
          { column_name: 'quota_bytes', data_type: 'numeric' },
          { column_name: 'used_bytes', data_type: 'numeric' },
        ])
        const rows = await executeQuery(
          `SELECT label, used_bytes, quota_bytes, used_pct FROM disks ORDER BY id`
        )
        expect(
          rows.rows.map((row) => ({
            label: row['label'],
            used: row['used_bytes'] === null ? null : Number(row['used_bytes']),
            quota: row['quota_bytes'] === null ? null : Number(row['quota_bytes']),
            pct: row['used_pct'] === null ? null : Number(row['used_pct']),
          }))
        ).toEqual([
          { label: 'system volume', used: 50, quota: 200, pct: 25 },
          { label: 'backup volume', used: 10, quota: 40, pct: 25 },
        ])
      })

      await test.step('MIGRATION-MODIFY-TYPE-017: a postgres rebuild over a value the new type cannot hold is refused, naming the table and the column, changing nothing', async () => {
        // Re-boot: a fresh postgres database whose used_bytes is still free text
        const pg = { databaseEngine: 'postgres' as const }
        await startServerWithSchema(
          disksSchema('disk-usage-text-regr', 1, {
            usedBytes: 'single-line-text',
            quotaBytes: 'integer',
            formula: 'quota_bytes / 4',
          }),
          { ...pg, freshDatabase: true }
        )
        await executeQuery([
          `INSERT INTO disks (label, used_bytes, quota_bytes) VALUES ('system volume', '50', 200)`,
          `INSERT INTO disks (label, used_bytes, quota_bytes) VALUES ('backup volume', 'about fifty', 40)`,
        ])
        const declaredBefore = await executeQuery(
          `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'disks' AND column_name = 'used_bytes'`
        )

        const failure = await bootFailureMessage(() =>
          // Re-boot: the refused rebuild is a boot outcome
          startServerWithSchema(
            disksSchema('disk-usage-text-regr', 1, {
              usedBytes: 'integer',
              quotaBytes: 'integer',
              formula: '(quota_bytes / 4)',
            }),
            pg
          )
        )
        expect(failure).not.toBe(BOOT_NOT_REFUSED)
        expect(failure).toMatch(/\bdisks\b/)
        expect(failure).toMatch(/\bused_bytes\b/)

        const declaredAfter = await executeQuery(
          `SELECT data_type FROM information_schema.columns
           WHERE table_name = 'disks' AND column_name = 'used_bytes'`
        )
        expect(declaredAfter.rows).toEqual(declaredBefore.rows)
        const rows = await executeQuery(`SELECT label, used_bytes FROM disks ORDER BY id`)
        expect(rows.rows).toEqual([
          { label: 'system volume', used_bytes: '50' },
          { label: 'backup volume', used_bytes: 'about fifty' },
        ])
      })

      await test.step('MIGRATION-MODIFY-TYPE-018: a table that allows destructive changes keeps the values the new type can hold and clears the others, on both engines', async () => {
        await expectFittingValuesKeptAndOthersCleared(startServerWithSchema, executeQuery)
      })

      for (const dialect of ['sqlite', 'postgres'] as const)
        await test.step(`MIGRATION-MODIFY-TYPE-020: a change of kind that keeps only part of a value is asked about first, on ${dialect}`, () =>
          expectAPartKeptToBeAsked(startServerWithSchema, dialect))

      await test.step('MIGRATION-MODIFY-TYPE-020: a price that becomes a checkbox then a price again is the one that was typed, on sqlite', () =>
        expectATypedPriceToComeBack(startServerWithSchema))

      await test.step('MIGRATION-MODIFY-TYPE-019: a json field that becomes a long text keeps its content on postgres', async () => {
        const pg = { databaseEngine: 'postgres' as const }
        await startServerWithSchema(deliveryRounds('json'), { ...pg, freshDatabase: true })
        await executeQuery([
          `INSERT INTO deliveries (customer, instructions) VALUES ('Boulangerie Morel', '{"door": "back", "floor": 2}')`,
          `INSERT INTO deliveries (customer, instructions) VALUES ('Garage Petit', NULL)`,
        ])
        // Re-boot: the type change is a migration, run at boot
        await startServerWithSchema(deliveryRounds('long-text'), pg)
        const { rows } = await executeQuery(
          `SELECT customer, instructions FROM deliveries ORDER BY id`
        )
        expect(JSON.parse(String(rows[0]?.['instructions']))).toEqual({ door: 'back', floor: 2 })
        expect(rows[1]).toEqual({ customer: 'Garage Petit', instructions: null })
      })
    }
  )
})
