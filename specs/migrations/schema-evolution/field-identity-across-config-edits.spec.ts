/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  linesNaming,
  openWorkspace,
  openWorkspaceWithItsOwnUser,
} from '@/specs/helpers/migrate-workspace'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { MigrateWorkspace } from '@/specs/helpers/migrate-workspace'
import type { APIRequestContext } from '@playwright/test'

// Stays on the spawned server: it boots SQLite, and in-process the first engine a worker boots stays bound to its repositories.

/**
 * E2E Tests for Field Identity Across Config Edits
 *
 * Source: src/infrastructure/database/schema-migration/rename-detection.ts
 *
 * HOW FIELDS ARE PAIRED
 * ------------------------------------------------------------------------------
 * `detectFieldRenames` pairs the stored schema snapshot against the current
 * config BY FIELD `id`, scoped to the table of the same NAME: same id +
 * different name is read as a rename and emitted as
 * `ALTER TABLE <t> RENAME COLUMN <old> TO <new>`.
 *
 * Field `id` is optional. When it is omitted, `autoGenerateFieldIds`
 * (`src/domain/models/app/tables/fields/index.ts`) assigns `maxId + 1, +2, …` in
 * ARRAY ORDER, so for a table that declares no field ids the id IS the array
 * index. Adding a field anywhere but the END of `fields:` shifts every id after
 * it, and that shift is not a cascade of renames: every declared field keeps its
 * own column and value.
 *
 * This is the field-level twin of MIGRATION-TABLE-IDENTITY.
 *
 * A SCOPE OF ITS OWN
 * ------------------------------------------------------------------------------
 * Table identity is resolved before any DDL is generated. Field identity is
 * resolved per table, and the previous table is located by name. The two share a
 * mechanism but not a scope.
 *
 * A TABLE REBUILT IN THE SAME START (MIGRATION-FIELD-IDENTITY-011 to -023)
 * ------------------------------------------------------------------------------
 * Some edits make the start rebuild a table: a formula written differently, a
 * different primary key type, a field a formula reads changing type. The copy
 * matches columns by NAME. The rule: a rename is carried, and a removal is
 * refused, whether or not the start also rebuilds the table.
 *
 * THE INVARIANT THESE SPECS LOCK
 * ------------------------------------------------------------------------------
 * Within one table, a field whose name is still declared in the CURRENT config
 * has not been renamed — whatever its id says — and a name that already existed
 * in the snapshot cannot be a rename TARGET. Where that cannot decide — two
 * fields exchanging names in one edit — Sovrium must REFUSE with a diagnostic
 * naming the table and both fields rather than guess
 * (MIGRATION-FIELD-IDENTITY-008).
 *
 * These specs assert OUTCOMES — the app boots, every declared field has a
 * column, and each column still holds its own value — never emitted DDL or the
 * matching strategy, which is an implementation matter.
 */

// ---------------------------------------------------------------------------
// Shared field definitions. None declare an `id` except where a spec is
// explicitly about explicit ids — the shape a hand-written config actually has.
// ---------------------------------------------------------------------------

const titleField = { name: 'title', type: 'single-line-text' as const, required: true }
const bodyField = { name: 'body', type: 'long-text' as const }
const summaryField = { name: 'summary', type: 'long-text' as const }
const viewsField = { name: 'views', type: 'number' as const }

/** A populated two-field table. */
const notesBefore = {
  name: 'notes',
  fields: [titleField, bodyField],
  permissions: { read: 'all' } as const,
}

/** Seed one fully-populated row so every column carries a distinguishable value. */
const seedNote = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery([`INSERT INTO notes (title, body) VALUES ('T1', 'BODY-TEXT')`])
}

/** Postgres-only clean slate: drops the tables AND the stored schema snapshot. */
const resetPublicSchema = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery([
    `DROP SCHEMA IF EXISTS public CASCADE`,
    `CREATE SCHEMA public`,
    `GRANT ALL ON SCHEMA public TO public`,
    `TRUNCATE system.schema_checksum`,
  ])
}

/**
 * A two-field table whose field ids are STABLE — only the names move. Passing
 * the names in the other order is a pure swap, the one edit no name-based test
 * can resolve.
 */
/**
 * A second table carrying STABLE explicit field ids, used by the regression's
 * SQLite rename step. It is declared ALONGSIDE `notes` rather than replacing
 * it: an undeclared table is DROPped, and a lone replacement would inherit the
 * table id `notes` was auto-assigned and read as a TABLE rename instead — which
 * would measure table identity rather than field identity.
 */
const memosTable = (bodyName: string) => ({
  name: 'memos',
  fields: [
    { ...titleField, id: 1 },
    { ...bodyField, id: 2, name: bodyName },
  ],
  permissions: { read: 'all' } as const,
})

/** What one edit of the invoicing app changes; each default is the app as first started. */
interface InvoicesEdit {
  /** The name of the invoices' table. */
  readonly table?: string
  readonly hours?: string
  /** The third field: its name, 'removed', or a worked-out field under the same name or another. */
  readonly note?: string
  readonly expenses?: 'integer' | 'decimal'
  readonly labour?: string
  readonly rebilled?: string
  /** The name of the field people now fill in where `rebilled` was worked out. */
  readonly rebilledByHand?: string
  /** The app has accounts, and the office alone reads the worked-out `rebilled`. */
  readonly accounts?: boolean
  readonly primaryKey?: 'uuid' | 'bigserial'
  readonly allowDestructive?: boolean
}

/** The third field of an invoice after an edit: kept, renamed, removed, or worked out. */
const noteField = (note: string) => {
  if (note === 'removed') return []
  if (note === 'worked out by a formula' || note === 'worked out as summary')
    return [
      {
        id: 3,
        name: note === 'worked out as summary' ? 'summary' : 'note',
        type: 'formula' as const,
        formula: "CONCAT(client, ' (', hours, ' h)')",
        resultType: 'string' as const,
      },
    ]
  if (note === 'kept beside a formula')
    return [
      { id: 3, name: 'note', type: 'single-line-text' as const },
      {
        id: 8,
        name: 'summary',
        type: 'formula' as const,
        formula: "CONCAT(client, ' (', hours, ' h)')",
        resultType: 'string' as const,
      },
    ]
  if (note === 'looked up from the customer')
    return [
      {
        id: 3,
        name: 'note',
        type: 'lookup' as const,
        relationshipField: 'customer',
        relatedField: 'terms',
      },
    ]
  return [{ id: 3, name: note, type: 'single-line-text' as const }]
}

/**
 * A freelancer's invoicing app: an invoice holds hours, a note and expenses, and
 * two formulas read them. `labour` reads `hours`; `rebilled` reads `expenses`.
 */
const invoicesApp = (edit: InvoicesEdit = {}) => ({
  name: 'invoicing-app',
  ...(edit.accounts === true
    ? { auth: { strategies: [{ type: 'emailAndPassword' as const }] } }
    : {}),
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const },
        { id: 2, name: 'terms', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' } as const,
    },
    {
      id: 2,
      name: edit.table ?? 'invoices',
      ...(edit.allowDestructive === true ? { allowDestructive: true } : {}),
      ...(edit.primaryKey === undefined ? {} : { primaryKey: { type: edit.primaryKey } }),
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: edit.hours ?? 'hours', type: 'integer' as const },
        ...noteField(edit.note ?? 'note'),
        { id: 4, name: 'expenses', type: edit.expenses ?? ('integer' as const) },
        {
          id: 5,
          name: 'labour',
          type: 'formula' as const,
          formula: edit.labour ?? 'hours * 80',
          resultType: 'number' as const,
        },
        edit.rebilledByHand === undefined
          ? {
              id: 6,
              name: 'rebilled',
              type: 'formula' as const,
              formula: edit.rebilled ?? 'expenses * 2',
              resultType: 'number' as const,
            }
          : { id: 6, name: edit.rebilledByHand, type: 'integer' as const },
        {
          id: 7,
          name: 'customer',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: {
        read: 'all' as const,
        ...(edit.accounts === true && edit.rebilledByHand === undefined
          ? { fields: [{ field: 'rebilled', read: ['admin'] }] }
          : {}),
      },
    },
  ],
})

/** One invoice whose every stored field holds a value of its own. */
const seedInvoice = async (executeQuery: ExecuteQueryFn) => {
  await executeQuery([
    `INSERT INTO customers (company, terms) VALUES ('Maison Lefevre', '30 days')`,
    `INSERT INTO invoices (client, hours, note, expenses, customer) VALUES ('Maison Lefevre', 7, 'Paid by transfer', 40, 1)`,
  ])
}

/** The one invoice of the app, as the database holds it. */
const theInvoice = (executeQuery: ExecuteQueryFn) => executeQuery(`SELECT * FROM invoices LIMIT 1`)

/** The sentence a start was refused with; undefined when the app started. */
const refusalOf = (started: Promise<unknown>): Promise<string | undefined> =>
  started.then(
    () => undefined,
    (error: unknown) => String(error)
  )

const catalogTable = (leftName: string, rightName: string) => ({
  id: 1,
  name: 'catalog',
  fields: [
    { id: 1, name: leftName, type: 'single-line-text' as const, required: true },
    { id: 2, name: rightName, type: 'single-line-text' as const, required: true },
  ],
  permissions: { read: 'all' } as const,
})

/**
 * Expense reports whose rollup sums their lines; `rollupName` is the only thing
 * that changes between the two boots of -009/-010 (the field keeps id 3).
 */
const expensesApp = (rollupName: string) => ({
  name: 'expenses-app',
  tables: [
    {
      id: 1,
      name: 'reports',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'lines',
          type: 'relationship' as const,
          relatedTable: 'lines',
          relationType: 'one-to-many' as const,
          foreignKey: 'report',
        },
        {
          id: 3,
          name: rollupName,
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'sum',
        },
      ],
      permissions: { read: 'all' } as const,
    },
    {
      id: 2,
      name: 'lines',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
        {
          id: 3,
          name: 'report',
          type: 'relationship' as const,
          relatedTable: 'reports',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all' } as const,
    },
  ],
})

/** One report (Lyon trip) of two lines, 52.50 + 110.00. */
const seedExpenseReport = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery(`INSERT INTO reports (id, title) VALUES (1, 'Lyon trip')`)
  await executeQuery(
    `INSERT INTO lines (label, amount, report) VALUES ('Train', 52.5, 1), ('Hotel', 110, 1)`
  )
}

/**
 * MIGRATION-FIELD-IDENTITY-027 and -028 on one engine: the rebilled amount, worked
 * out so far, becomes a number people fill in, named `byHand`.
 */
const expectAFormulaToGiveWayToAnEmptyField = async (
  {
    startServerWithSchema,
    executeQuery,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery'>,
  databaseEngine: 'postgres' | 'sqlite',
  byHand: string
): Promise<void> => {
  // GIVEN: an invoice whose rebilled amount is worked out from its expenses
  const options = { databaseEngine }
  await startServerWithSchema(invoicesApp({ accounts: true }), { ...options, freshDatabase: true })
  await seedInvoice(executeQuery)
  expect(Number((await theInvoice(executeQuery)).rebilled)).toBe(80)

  // WHEN: the formula becomes a number people fill in, the table allowing nothing
  const edited = { accounts: true, rebilledByHand: byHand }
  await startServerWithSchema(invoicesApp(edited), options)

  // THEN: the app starts, the new field is empty, and the rest of the invoice is whole
  const invoice = await theInvoice(executeQuery)
  expect(invoice[byHand]).toBeNull()
  expect(Object.keys(invoice).includes('rebilled')).toBe(byHand === 'rebilled')
  expect(invoice.note).toBe('Paid by transfer')
  expect(Number(invoice.labour)).toBe(560)

  // WHEN: an amount is written by hand, the expenses change, and the app changes again
  await executeQuery([`UPDATE invoices SET ${byHand} = 95, expenses = 60`])
  await startServerWithSchema(invoicesApp({ ...edited, labour: 'hours * 90' }), options)

  // THEN: the amount written stays: nothing works it out
  expect(Number((await theInvoice(executeQuery))[byHand])).toBe(95)
}

/** A formula both engines keep up with triggers, since it reads the day. */
const REBILLED_SINCE_2020 = "CASE WHEN CURRENT_DATE > '2020-01-01' THEN expenses * 2 ELSE 0 END"

/** Write an amount into the formula's column, past the triggers that keep it up. */
const holdAnAmountNobodyWorksOut = async (
  executeQuery: ExecuteQueryFn,
  databaseEngine: 'postgres' | 'sqlite'
): Promise<void> => {
  await executeQuery(
    databaseEngine === 'postgres'
      ? [
          `ALTER TABLE invoices DISABLE TRIGGER USER`,
          `UPDATE invoices SET rebilled = 75`,
          `ALTER TABLE invoices ENABLE TRIGGER USER`,
        ]
      : [`DROP TRIGGER trigger_compute_invoices_formulas_upd`, `UPDATE invoices SET rebilled = 75`]
  )
}

/**
 * MIGRATION-FIELD-IDENTITY-029 and -030 on one engine: the column of the
 * formula holds 75, which the formula does not work out from 40.
 */
const expectAnAmountNobodyWorksOutToBeAskedAbout = async (
  {
    startServerWithSchema,
    executeQuery,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery'>,
  databaseEngine: 'postgres' | 'sqlite'
): Promise<void> => {
  // GIVEN: an invoice whose rebilled amount is worked out, then holds another one
  const options = { databaseEngine }
  const before = invoicesApp({ rebilled: REBILLED_SINCE_2020 })
  await startServerWithSchema(before, { ...options, freshDatabase: true })
  await seedInvoice(executeQuery)
  expect(Number((await theInvoice(executeQuery)).rebilled)).toBe(80)
  await holdAnAmountNobodyWorksOut(executeQuery, databaseEngine)

  // WHEN: a number people fill in takes the place of the formula
  const edited = { rebilledByHand: 'rebilled' }
  const asked = await refusalOf(startServerWithSchema(invoicesApp(edited), options))

  // THEN: the start asks, naming the table and the field, and says how to keep
  // the amount, which is still there
  expect(asked).toMatch(/\binvoices\b/)
  expect(asked).toMatch(/\brebilled\b/)
  expect(asked).toContain('allowDestructive')
  expect(asked).toMatch(/another name and another id/i)
  expect(Number((await theInvoice(executeQuery)).rebilled)).toBe(75)

  // WHEN: the table allows it
  await startServerWithSchema(invoicesApp({ ...edited, allowDestructive: true }), options)

  // THEN: the new field starts empty
  expect((await theInvoice(executeQuery)).rebilled).toBeNull()

  // WHEN: the same edit is made where the formula works out what its column holds
  await startServerWithSchema(before, { ...options, freshDatabase: true })
  await seedInvoice(executeQuery)
  await startServerWithSchema(invoicesApp(edited), options)

  // THEN: nothing is asked, and the new field starts empty
  expect((await theInvoice(executeQuery)).rebilled).toBeNull()
}

/** A column type and a text it takes for `Maison Lefevre (7 h)`, or that very text. */
const TEXT_COLUMNS_MADE_BY_HAND = [
  { made: 'to ignore case', type: 'text COLLATE ignoring_case', held: 'MAISON LEFEVRE (7 H)' },
  {
    made: 'to ignore accents',
    type: 'text COLLATE ignoring_accents',
    held: 'Maison Lefèvre (7 h)',
  },
  { made: 'as another text type', type: 'varchar(80)', held: 'Maison Lefevre (7 h)' },
] as const

/**
 * MIGRATION-FIELD-IDENTITY-031: the column of a formula was made anew by hand in
 * the database, so two texts it takes for one may differ.
 */
const expectAColumnMadeByHandToBeAskedAbout = async ({
  startServerWithSchema,
  executeQuery,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery'>): Promise<void> => {
  // GIVEN: an invoice whose note is worked out from its client and its hours
  const options = { databaseEngine: 'postgres' as const }
  await startServerWithSchema(invoicesApp({ note: 'worked out by a formula' }), {
    ...options,
    freshDatabase: true,
  })
  await executeQuery([
    `INSERT INTO invoices (client, hours, expenses) VALUES ('Maison Lefevre', 7, 40)`,
    `CREATE COLLATION ignoring_case (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`,
    `CREATE COLLATION ignoring_accents (provider = icu, locale = 'und-u-ks-level1', deterministic = false)`,
  ])
  expect((await theInvoice(executeQuery)).note).toBe('Maison Lefevre (7 h)')

  for (const { made, type, held } of TEXT_COLUMNS_MADE_BY_HAND) {
    // AND: its column was made anew by hand, and holds a text past the triggers
    await executeQuery([
      `ALTER TABLE invoices DISABLE TRIGGER USER`,
      `ALTER TABLE invoices ALTER COLUMN note TYPE ${type}`,
      `UPDATE invoices SET note = '${held}'`,
      `ALTER TABLE invoices ENABLE TRIGGER USER`,
    ])

    // WHEN: a text people fill in takes the place of the formula
    const asked = await refusalOf(startServerWithSchema(invoicesApp(), options))

    // THEN: the start asks, naming the table and the field, and the text stays
    expect(asked, `a column made ${made} was not asked about`).toMatch(/\binvoices\b/)
    expect(asked).toMatch(/\bnote\b/)
    expect(asked).toContain('allowDestructive')
    expect((await theInvoice(executeQuery)).note).toBe(held)
  }

  // WHEN: the table allows it
  await startServerWithSchema(invoicesApp({ allowDestructive: true }), options)

  // THEN: the new field starts empty
  expect((await theInvoice(executeQuery)).note).toBeNull()
}

/**
 * The invoicing table CLI-MIGRATE-053 migrates: an invoice shows the payment terms
 * of its customer, a summary worked out from them and an amount worked out from the
 * expenses, or, once `byHand`, fields people fill in, the last two under a name of
 * their own.
 */
const invoicesReadingTheirCustomer = (byHand: boolean): string =>
  JSON.stringify({
    name: 'invoicing',
    tables: [
      {
        id: 1,
        name: 'customers',
        fields: [
          { id: 1, name: 'company', type: 'single-line-text' },
          { id: 2, name: 'terms', type: 'single-line-text' },
        ],
        permissions: { read: 'all' },
      },
      {
        id: 2,
        name: 'invoices',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' },
          {
            id: 2,
            name: 'customer',
            type: 'relationship',
            relatedTable: 'customers',
            relationType: 'many-to-one',
          },
          { id: 6, name: 'expenses', type: 'integer' },
          ...(byHand
            ? [
                { id: 3, name: 'payment_terms', type: 'single-line-text' },
                { id: 4, name: 'reminder', type: 'single-line-text' },
                { id: 5, name: 'agreed_amount', type: 'integer' },
              ]
            : [
                {
                  id: 3,
                  name: 'payment_terms',
                  type: 'lookup',
                  relationshipField: 'customer',
                  relatedField: 'terms',
                },
                {
                  id: 4,
                  name: 'summary',
                  type: 'formula',
                  formula: "CONCAT(client, ', ', payment_terms)",
                  resultType: 'string',
                },
                {
                  id: 5,
                  name: 'rebilled',
                  type: 'formula',
                  formula: 'expenses * 2',
                  resultType: 'number',
                },
              ]),
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/** CLI-MIGRATE-053 on one engine: the fields that take the place of a lookup and of a formula that reads it. */
const expectFieldsInPlaceOfALookupToBeAnnounced = async (
  dialect: 'sqlite' | 'postgres'
): Promise<void> => {
  const workspace = await openWorkspace(dialect)
  const firstPath = await createTempConfigFile(invoicesReadingTheirCustomer(false), 'json')
  const editedPath = await createTempConfigFile(invoicesReadingTheirCustomer(true), 'json')
  const { env } = workspace
  try {
    // GIVEN: an invoice that shows its customer's terms, and a summary reading them
    const first = await captureCliCommand('migrate', [firstPath], { env })
    expect(first.exitCode, first.stderr).toBe(0)
    await workspace.firstRow(
      `INSERT INTO customers (company, terms) VALUES ('Maison Lefevre', '30 days')`
    )
    await workspace.firstRow(
      `INSERT INTO invoices (client, customer, expenses) VALUES ('Lefevre', 1, 40)`
    )
    const shown = await workspace.firstRow('SELECT payment_terms, summary FROM invoices')
    expect(shown).toEqual({ payment_terms: '30 days', summary: 'Lefevre, 30 days' })

    // GIVEN: a column added by hand, under the name the edit gives the amount
    await workspace.firstRow(`ALTER TABLE invoices_base ADD COLUMN agreed_amount INTEGER`)
    await workspace.firstRow(`UPDATE invoices_base SET agreed_amount = 75`)

    // WHEN: the operator dry-runs an edit that puts fields people fill in at their place
    const plan = await captureCliCommand('migrate', [editedPath, '--dry-run'], { env })

    // THEN: the plan is safe, and says once of each field that it starts empty, and
    // how to keep what was shown
    expect(plan.exitCode, plan.stderr).toBe(0)
    for (const field of ['payment_terms', 'reminder']) {
      const announced = linesSayingItStartsEmpty(plan.stdout, field)
      expect(announced, `the plan does not name ${field}:\n${plan.stdout}`).toHaveLength(1)
      expect(announced[0]).toMatch(/another name and another id/i)
    }
    expect(linesSayingItStartsEmpty(plan.stdout, 'agreed_amount'), plan.stdout).toEqual([])

    // WHEN: the edit is applied
    const applied = await captureCliCommand('migrate', [editedPath], { env })

    // THEN: it says so again, both texts are empty, the amount is the one its
    // column held, unannounced, and the invoice is as it was
    const said = `${applied.stdout}\n${applied.stderr}`
    expect(applied.exitCode, said).toBe(0)
    for (const field of ['payment_terms', 'reminder'])
      expect(linesSayingItStartsEmpty(said, field), said).toHaveLength(1)
    expect(linesSayingItStartsEmpty(said, 'agreed_amount'), said).toEqual([])
    const invoice = await workspace.firstRow(
      'SELECT client, payment_terms, reminder, agreed_amount FROM invoices'
    )
    expect(invoice).toEqual({
      ...{ client: 'Lefevre', payment_terms: null, reminder: null },
      agreed_amount: 75,
    })
  } finally {
    await cleanupTempConfigFile(firstPath)
    await cleanupTempConfigFile(editedPath)
    await workspace.dispose()
  }
}

/**
 * The invoicing table CLI-MIGRATE-052 migrates: the rebilled amount is worked out
 * from the expenses, or, once `byHand` names it, a number people fill in.
 */
const plannedInvoicesConfig = (byHand?: string): string =>
  JSON.stringify({
    name: 'invoicing',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' },
          { id: 2, name: 'expenses', type: 'integer' },
          { id: 3, name: 'note', type: 'single-line-text' },
          byHand === undefined
            ? {
                id: 4,
                name: 'rebilled',
                type: 'formula',
                formula: 'expenses * 2',
                resultType: 'number',
              }
            : { id: 4, name: byHand, type: 'integer' },
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/** Migrate that table on one engine, give it one invoice, then hand the edited config to `check`. */
const withPlannedInvoices = async (
  dialect: 'sqlite' | 'postgres',
  byHand: string,
  check: (workspace: MigrateWorkspace, editedPath: string) => Promise<void>
): Promise<void> => {
  const workspace = await openWorkspace(dialect)
  const firstPath = await createTempConfigFile(plannedInvoicesConfig(), 'json')
  const editedPath = await createTempConfigFile(plannedInvoicesConfig(byHand), 'json')
  try {
    const applied = await captureCliCommand('migrate', [firstPath], { env: workspace.env })
    expect(applied.exitCode, applied.stderr).toBe(0)
    await workspace.firstRow(
      `INSERT INTO invoices (client, expenses, note) VALUES ('Maison Lefevre', 40, 'Paid by transfer')`
    )
    await check(workspace, editedPath)
  } finally {
    await cleanupTempConfigFile(firstPath)
    await cleanupTempConfigFile(editedPath)
    await workspace.dispose()
  }
}

/** The invoices MIGRATION-FIELD-IDENTITY-032 migrates, less the note, or with another formula. */
const invoicesUnderAPolicy = ({ note = true, times = 2, reference = false } = {}): string =>
  JSON.stringify({
    name: 'invoicing',
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' },
          { id: 2, name: 'expenses', type: 'integer' },
          ...(note ? [{ id: 3, name: 'note', type: 'single-line-text' }] : []),
          {
            id: 4,
            name: 'rebilled',
            type: 'formula',
            formula: `expenses * ${times}`,
            resultType: 'number',
          },
          ...(reference ? [{ id: 5, name: 'reference', type: 'single-line-text' }] : []),
        ],
        permissions: { read: 'all' },
      },
    ],
  })

/** The commands a sentence gives to run, in its order. */
const commandsIn = (sentence: string): readonly string[] =>
  [...sentence.matchAll(/`((?:ALTER TABLE|sovrium) [^`]+)`/g)].map(([, command]) => String(command))

/**
 * MIGRATION-FIELD-IDENTITY-032: a policy hides every invoice, then one of the two,
 * from the user the app connects as. What would lose them stops; the rest goes on,
 * and the steps the sentence gives, followed to the letter, leave them hidden.
 */
const expectHiddenInvoicesToStopTheStart = async ({
  startServerWithSchema,
  request,
}: Pick<ServerFixtures, 'startServerWithSchema'> & {
  readonly request: APIRequestContext
}): Promise<void> => {
  const workspace = await openWorkspaceWithItsOwnUser()
  const { env } = workspace
  const migrate = async (config: string, ...args: readonly string[]) => {
    const path = await createTempConfigFile(config, 'json')
    try {
      const { exitCode, stdout, stderr } = await captureCliCommand('migrate', [path, ...args], {
        env,
      })
      return { exitCode, said: `${stdout}\n${stderr}` }
    } finally {
      await cleanupTempConfigFile(path)
    }
  }
  /** Every invoice, read by a user no policy applies to. */
  const invoices = async () =>
    (
      await workspace.firstRow(
        `SELECT json_agg(json_build_object('client', client, 'note', note, 'rebilled', rebilled) ORDER BY id) AS held FROM invoices`
      )
    )?.held
  const whole = [
    { client: 'Maison Lefevre', note: 'Paid by transfer', rebilled: 80 },
    { client: 'Atelier Morel', note: 'Paid by card', rebilled: 20 },
  ]
  /** Migrate `config`, then run each command of the sentence that stops it. */
  const followed = async (config: string): Promise<readonly string[]> => {
    const stopped = await migrate(config)
    expect(stopped.exitCode, stopped.said).toBe(1)
    const commands = commandsIn(
      linesNaming(stopped.said, 'can hide records from the database user')[0] ?? ''
    )
    for (const command of commands)
      if (command === 'sovrium migrate') {
        const done = await migrate(config)
        expect(done.exitCode, done.said).toBe(0)
      } else await workspace.asTheAppsUser(command)
    return commands
  }
  /** The clients an app started on `config`, as its own database user, lists. */
  const listedBy = async (config: string) => {
    await startServerWithSchema(JSON.parse(config), {
      rawDatabaseUrl: String(env['DATABASE_URL']),
      useStorage: false,
      stopPreviousFirst: true,
    })
    const answer = await request.get('/api/tables/invoices/records')
    expect(answer.status(), await answer.text()).toBe(200)
    const { records } = (await answer.json()) as {
      records: ReadonlyArray<{ fields: Record<string, unknown> }>
    }
    return records.map(({ fields }) => fields['client'])
  }
  try {
    // GIVEN: two invoices, in a database the app reaches as a user of its own
    const first = await migrate(invoicesUnderAPolicy())
    expect(first.exitCode, first.said).toBe(0)
    await workspace.firstRow(
      `INSERT INTO invoices (client, expenses, note) VALUES ('Maison Lefevre', 40, 'Paid by transfer'), ('Atelier Morel', 10, 'Paid by card')`
    )
    await workspace.firstRow(
      `ALTER TABLE invoices ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY`
    )

    for (const shown of ['false', `client = 'Maison Lefevre'`]) {
      // GIVEN: a policy set by hand, that hides all of them, then one, from that user
      await workspace.firstRow(`DROP POLICY IF EXISTS shown ON invoices`)
      await workspace.firstRow(`CREATE POLICY shown ON invoices USING (${shown}) WITH CHECK (true)`)

      // WHEN: nothing is edited
      const same = await migrate(invoicesUnderAPolicy())
      // THEN: the start goes on
      expect(same.exitCode, same.said).toBe(0)

      for (const [edit, named] of [
        [{ note: false }, /`note`/],
        [{ times: 3 }, /copies the table/],
      ] as const)
        for (const args of [['--dry-run'], []]) {
          // WHEN: the edit removes a field, or changes a formula, which copies the table
          const stopped = await migrate(invoicesUnderAPolicy(edit), ...args)
          // THEN: the plan and the start both stop, name the table and say what to do
          expect(stopped.exitCode, stopped.said).toBe(1)
          const [sentence] = linesNaming(stopped.said, 'can hide records from the database user')
          expect(sentence, stopped.said).toContain(`Table 'invoices'`)
          expect(sentence).toMatch(named)
          expect(sentence).toContain('ALTER TABLE "invoices" NO FORCE ROW LEVEL SECURITY')
          expect(await invoices()).toEqual(whole)
        }
    }

    // WHEN: the edit only adds a field
    const added = await migrate(invoicesUnderAPolicy({ reference: true }))
    // THEN: it goes on, and the hidden invoice is as it was
    expect(added.exitCode, added.said).toBe(0)
    expect(await invoices()).toEqual(whole)

    // WHEN: the formula changes, and the steps the sentence gives are run, in their order
    const tripled = invoicesUnderAPolicy({ reference: true, times: 3 })
    expect(await followed(tripled)).toEqual([
      'ALTER TABLE "invoices" NO FORCE ROW LEVEL SECURITY',
      'sovrium migrate',
      'ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY',
    ])
    await workspace.asTheAppsUser(
      `CREATE POLICY shown ON invoices USING (client = 'Maison Lefevre') WITH CHECK (true)`
    )
    // THEN: both invoices are there, worked out again, and the app lists the one the policy shows
    const recomputed = [
      { ...whole[0], rebilled: 120 },
      { ...whole[1], rebilled: 30 },
    ]
    expect(await invoices()).toEqual(recomputed)
    expect(await listedBy(tripled)).toEqual(['Maison Lefevre'])

    // WHEN: the field nobody filled is removed, and its own steps are run
    const removed = invoicesUnderAPolicy({ times: 3 })
    expect(await followed(removed)).toEqual([
      'ALTER TABLE "invoices" NO FORCE ROW LEVEL SECURITY',
      'sovrium migrate',
      'ALTER TABLE "invoices" FORCE ROW LEVEL SECURITY',
    ])
    // THEN: the app lists the same invoice, with no policy to create again
    expect(await invoices()).toEqual(recomputed)
    expect(await listedBy(removed)).toEqual(['Maison Lefevre'])
  } finally {
    await workspace.dispose()
  }
}

/** The lines of `said` that name the new field and say it starts empty. */
const linesSayingItStartsEmpty = (said: string, byHand: string): readonly string[] =>
  linesNaming(said, 'invoices').filter(
    (line) => /starts? .*empty/i.test(line) && new RegExp(`\\b${byHand}\\b`).test(line)
  )

/** CLI-MIGRATE-052 on one engine: the plan names the field that starts empty, and so does the apply. */
const expectAFieldThatStartsEmptyToBeAnnounced = (
  dialect: 'sqlite' | 'postgres',
  byHand: string
): Promise<void> =>
  withPlannedInvoices(dialect, byHand, async (workspace, editedPath) => {
    // WHEN: the operator dry-runs an edit that puts a number in the place of the formula
    const plan = await captureCliCommand('migrate', [editedPath, '--dry-run'], {
      env: workspace.env,
    })

    // THEN: the plan is safe, says once that the field starts empty, and how to
    // keep the results; the invoice is as it was
    expect(plan.exitCode, plan.stderr).toBe(0)
    const announced = linesSayingItStartsEmpty(plan.stdout, byHand)
    expect(announced, `the plan does not say it:\n${plan.stdout}`).toHaveLength(1)
    expect(announced[0]).toMatch(/\brebilled\b/)
    expect(announced[0]).toMatch(/another name and another id/i)
    expect(Number((await workspace.firstRow('SELECT rebilled FROM invoices'))?.rebilled)).toBe(80)

    // WHEN: the edit is applied
    const applied = await captureCliCommand('migrate', [editedPath], { env: workspace.env })

    // THEN: it says so again, the field is empty, and the note is as it was
    const said = `${applied.stdout}\n${applied.stderr}`
    expect(applied.exitCode, said).toBe(0)
    expect(linesSayingItStartsEmpty(said, byHand), said).toHaveLength(1)
    const invoice = await workspace.firstRow(`SELECT ${byHand} AS by_hand, note FROM invoices`)
    expect(invoice?.by_hand).toBeNull()
    expect(invoice?.note).toBe('Paid by transfer')
  })

test.describe('US-MIGRATIONS-SCHEMA-EVOLUTION-FIELD-IDENTITY: Field Identity Across Config Edits', () => {
  test(
    'MIGRATION-FIELD-IDENTITY-001: should keep every declared field its own column when a field is inserted mid-list (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated table whose config declares no field ids
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema({ name: 'notes-app', tables: [notesBefore] }, options)
      await seedNote(executeQuery)

      // WHEN: the author inserts `summary` between `title` and `body` and reboots
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              name: 'notes',
              fields: [titleField, summaryField, bodyField],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )

      // THEN: the still-declared field kept its column AND its value — the row
      // was not relabelled into the field that was just added
      const row = await executeQuery(`SELECT title, summary, body FROM notes LIMIT 1`)
      expect(row.title).toBe('T1')
      expect(row.body).toBe('BODY-TEXT')

      // THEN: the newly declared field exists and starts empty
      expect(row.summary).toBeNull()

      // THEN: every declared field has a real column — `body` in particular was
      // not dropped while still being declared
      const columns = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='notes' AND column_name IN ('title','summary','body')`
      )
      expect(Number(columns.count)).toBe(3)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-002: should keep every declared field its own column when a field is inserted mid-list (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same populated table on the zero-config default engine
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema({ name: 'notes-app', tables: [notesBefore] }, options)
      await seedNote(executeQuery)

      // WHEN: the author inserts `summary` between `title` and `body` and reboots
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              name: 'notes',
              fields: [titleField, summaryField, bodyField],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )

      // THEN: the still-declared field kept its column AND its value
      const row = await executeQuery(`SELECT title, summary, body FROM notes LIMIT 1`)
      expect(row.title).toBe('T1')
      expect(row.body).toBe('BODY-TEXT')
      expect(row.summary).toBeNull()
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-003: should keep every declared field its own column when a field is inserted at the head of the list (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated three-field table — inserting at the head shifts EVERY
      // id, the widest case
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              name: 'notes',
              fields: [titleField, bodyField, viewsField],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )
      await executeQuery([`INSERT INTO notes (title, body, views) VALUES ('T1', 'BODY-TEXT', 42)`])

      // WHEN: the author inserts `summary` FIRST and reboots
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              name: 'notes',
              fields: [summaryField, titleField, bodyField, viewsField],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )

      // THEN: every pre-existing field still holds its own value
      const row = await executeQuery(`SELECT title, body, views, summary FROM notes LIMIT 1`)
      expect(row.title).toBe('T1')
      expect(row.body).toBe('BODY-TEXT')
      expect(Number(row.views)).toBe(42)
      expect(row.summary).toBeNull()
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-004: should still add a field appended at the end of the list (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same populated table. Appending shifts no id: this is the
      // control, which fails an engine that stops adding columns.
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema({ name: 'notes-app', tables: [notesBefore] }, options)
      await seedNote(executeQuery)

      // WHEN: the author APPENDS `summary` and reboots
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              name: 'notes',
              fields: [titleField, bodyField, summaryField],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )

      // THEN: the appended field exists and the existing values are untouched
      const row = await executeQuery(`SELECT title, body, summary FROM notes LIMIT 1`)
      expect(row.title).toBe('T1')
      expect(row.body).toBe('BODY-TEXT')
      expect(row.summary).toBeNull()
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-005: should keep field identity when explicit field ids are renumbered around a new field (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated table whose config DOES declare explicit sequential
      // field ids (the `src/templates/*/config/tables/*.yaml` shape)
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { ...titleField, id: 1 },
                { ...bodyField, id: 2 },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )
      await seedNote(executeQuery)

      // WHEN: the author inserts `summary` and renumbers the rest to stay
      // sequential — so `summary` takes id 2, the id `body` used to hold, while
      // `body` itself is still declared under a new id
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { ...titleField, id: 1 },
                { ...summaryField, id: 2 },
                { ...bodyField, id: 3 },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )

      // THEN: a field still declared under its own name kept its column and value
      const row = await executeQuery(`SELECT title, summary, body FROM notes LIMIT 1`)
      expect(row.title).toBe('T1')
      expect(row.body).toBe('BODY-TEXT')
      expect(row.summary).toBeNull()
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-006: should still rename a field when its id is stable and its old name is gone (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated table with explicit field ids — the genuine-rename
      // case that must keep working, since breaking it would drop and recreate a
      // populated column
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { ...titleField, id: 1 },
                { ...bodyField, id: 2 },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )
      await seedNote(executeQuery)

      // WHEN: `body` is renamed to `content` under the SAME id
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { ...titleField, id: 1 },
                { ...bodyField, id: 2, name: 'content' },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )

      // THEN: the rename happened and carried the data with it
      const row = await executeQuery(`SELECT title, content FROM notes LIMIT 1`)
      expect(row.title).toBe('T1')
      expect(row.content).toBe('BODY-TEXT')

      // THEN: the old column name is gone — this was a rename, not an add
      const oldColumn = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.columns WHERE table_name='notes' AND column_name='body'`
      )
      expect(Number(oldColumn.count)).toBe(0)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-007: should still rename a field when its id is stable and its old name is gone (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the genuine-rename control on the zero-config default engine —
      // SQLite reconciles some changes by recreate-and-copy rather than ALTER,
      // so the rename path is worth pinning on both engines
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { ...titleField, id: 1 },
                { ...bodyField, id: 2 },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )
      await seedNote(executeQuery)

      // WHEN: `body` is renamed to `content` under the SAME id
      await startServerWithSchema(
        {
          name: 'notes-app',
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { ...titleField, id: 1 },
                { ...bodyField, id: 2, name: 'content' },
              ],
              permissions: { read: 'all' },
            },
          ],
        },
        options
      )

      // THEN: the rename happened and carried the data with it
      const row = await executeQuery(`SELECT title, content FROM notes LIMIT 1`)
      expect(row.title).toBe('T1')
      expect(row.content).toBe('BODY-TEXT')
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-008: should refuse an ambiguous field name swap with a diagnostic naming the table and both fields (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a populated table whose two fields carry stable explicit ids
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(
        { name: 'catalog-app', tables: [catalogTable('alpha', 'beta')] },
        options
      )
      await executeQuery([`INSERT INTO catalog (alpha, beta) VALUES ('A-VALUE', 'B-VALUE')`])

      // WHEN: the two fields EXCHANGE names in a single edit — id 1 now claims
      // `beta` and id 2 claims `alpha`. No name-based test can tell this from an
      // id renumbering, so Sovrium must not guess.
      const failure = await startServerWithSchema(
        { name: 'catalog-app', tables: [catalogTable('beta', 'alpha')] },
        options
      ).then(
        () => undefined,
        (error: unknown) => String(error)
      )

      // THEN: the boot is refused rather than silently guessing a rename order
      expect(failure).toBeDefined()

      // THEN: the refusal names the TABLE and BOTH fields caught in the
      // ambiguity, so the author can see exactly what to disambiguate
      expect(failure).toMatch(/\bcatalog\b/)
      expect(failure).toMatch(/\balpha\b/)
      expect(failure).toMatch(/\bbeta\b/)

      // THEN: it is a Sovrium diagnostic, not the raw driver error from a
      // half-applied rename colliding with the column it is about to overwrite
      expect(failure).not.toMatch(/already exists|duplicate column/i)

      // THEN: both columns and their values survive the refusal untouched
      const row = await executeQuery(`SELECT alpha, beta FROM catalog LIMIT 1`)
      expect(row.alpha).toBe('A-VALUE')
      expect(row.beta).toBe('B-VALUE')
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-009: should boot and keep the values when a rollup field is renamed between two boots (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an expense report whose `total` rolls up its lines' amounts,
      // with one report of two lines
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(expensesApp('total'), options)
      await seedExpenseReport(executeQuery)

      // WHEN: the author renames the rollup (same field id) and reboots on the
      // same database
      await startServerWithSchema(expensesApp('trip_total'), options)

      // THEN: the app started, and the renamed rollup answers the same sum
      const row = await executeQuery(`SELECT trip_total FROM reports WHERE id = 1`)
      expect(Number(row.trip_total)).toBe(162.5)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-010: should boot and keep the values when a rollup field is renamed between two boots (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same report on the zero-config default engine
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(expensesApp('total'), options)
      await seedExpenseReport(executeQuery)

      // WHEN: the rollup is renamed and the app reboots on the same database
      await startServerWithSchema(expensesApp('trip_total'), options)

      // THEN: the app started, and the renamed rollup answers the same sum
      const row = await executeQuery(`SELECT trip_total FROM reports WHERE id = 1`)
      expect(Number(row.trip_total)).toBe(162.5)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-011: should keep the values of a field a formula reads when the field is renamed and the formula follows (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice of 7 hours, whose labour is worked out from them
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the author renames the hours, and the labour formula names them anew
      await startServerWithSchema(
        invoicesApp({ hours: 'billed_hours', labour: 'billed_hours * 80' }),
        options
      )

      // THEN: the hours are there under their new name, and the labour is still worked out
      const invoice = await theInvoice(executeQuery)
      expect(invoice.billed_hours).toBe(7)
      expect(Number(invoice.labour)).toBe(560)

      // AND: every other value of the invoice is untouched
      expect(invoice.client).toBe('Maison Lefevre')
      expect(invoice.note).toBe('Paid by transfer')
      expect(invoice.expenses).toBe(40)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-012: should keep the values of a field a formula reads when the field is renamed and the formula follows (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice of 7 hours, whose labour is worked out from them
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the author renames the hours, and the labour formula names them anew
      await startServerWithSchema(
        invoicesApp({ hours: 'billed_hours', labour: 'billed_hours * 80' }),
        options
      )

      // THEN: the hours are there under their new name, and the labour is still worked out
      const invoice = await theInvoice(executeQuery)
      expect(invoice.billed_hours).toBe(7)
      expect(Number(invoice.labour)).toBe(560)

      // AND: every other value of the invoice is untouched
      expect(invoice.client).toBe('Maison Lefevre')
      expect(invoice.note).toBe('Paid by transfer')
      expect(invoice.expenses).toBe(40)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-013: should keep the values of a renamed field when another formula of the table changes in the same edit (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note, and expenses rebilled at twice their cost
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note is renamed in the same edit that rebills expenses three times
      await startServerWithSchema(
        invoicesApp({ note: 'remark', rebilled: 'expenses * 3' }),
        options
      )

      // THEN: the note is there under its new name, and the changed formula is worked out
      const invoice = await theInvoice(executeQuery)
      expect(invoice.remark).toBe('Paid by transfer')
      expect(Number(invoice.rebilled)).toBe(120)
      expect(Number(invoice.labour)).toBe(560)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-014: should keep the values of a renamed field when another formula of the table changes in the same edit (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note, and expenses rebilled at twice their cost
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note is renamed in the same edit that rebills expenses three times
      await startServerWithSchema(
        invoicesApp({ note: 'remark', rebilled: 'expenses * 3' }),
        options
      )

      // THEN: the note is there under its new name, and the changed formula is worked out
      const invoice = await theInvoice(executeQuery)
      expect(invoice.remark).toBe('Paid by transfer')
      expect(Number(invoice.rebilled)).toBe(120)
      expect(Number(invoice.labour)).toBe(560)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-015: should refuse removing a field that holds values when a formula of the table changes in the same edit (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note is removed in the same edit that rebills expenses three times
      const refusal = await refusalOf(
        startServerWithSchema(invoicesApp({ note: 'removed', rebilled: 'expenses * 3' }), options)
      )

      // THEN: the start is refused as any removal is, naming the table, the
      // field and the way to allow it
      expect(refusal).toBeDefined()
      expect(refusal).toMatch(/\binvoices\b/)
      expect(refusal).toMatch(/\bnote\b/)
      expect(refusal).toContain('allowDestructive')

      // THEN: nothing changed, neither the note nor the formula
      const invoice = await theInvoice(executeQuery)
      expect(invoice.note).toBe('Paid by transfer')
      expect(Number(invoice.rebilled)).toBe(80)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-016: should refuse removing a field that holds values when a formula of the table changes in the same edit (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note is removed in the same edit that rebills expenses three times
      const refusal = await refusalOf(
        startServerWithSchema(invoicesApp({ note: 'removed', rebilled: 'expenses * 3' }), options)
      )

      // THEN: the start is refused as any removal is, naming the table, the
      // field and the way to allow it
      expect(refusal).toBeDefined()
      expect(refusal).toMatch(/\binvoices\b/)
      expect(refusal).toMatch(/\bnote\b/)
      expect(refusal).toContain('allowDestructive')

      // THEN: nothing changed, neither the note nor the formula
      const invoice = await theInvoice(executeQuery)
      expect(invoice.note).toBe('Paid by transfer')
      expect(Number(invoice.rebilled)).toBe(80)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-017: should keep the values of a renamed field when the primary key type changes in the same edit (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note, numbered by the default primary key
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note is renamed in the same edit that asks for larger invoice numbers
      await startServerWithSchema(invoicesApp({ note: 'remark', primaryKey: 'bigserial' }), options)

      // THEN: the note is there under its new name, with the rest of the invoice
      const invoice = await theInvoice(executeQuery)
      expect(invoice.remark).toBe('Paid by transfer')
      expect(invoice.hours).toBe(7)
      expect(Number(invoice.labour)).toBe(560)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-018: should keep the values of a renamed field when the primary key type changes in the same edit (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note, numbered by the default primary key
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note is renamed in the same edit that asks for uuid primary keys
      await startServerWithSchema(invoicesApp({ note: 'remark', primaryKey: 'uuid' }), options)

      // THEN: the note is there under its new name, with the rest of the invoice
      const invoice = await theInvoice(executeQuery)
      expect(invoice.remark).toBe('Paid by transfer')
      expect(invoice.hours).toBe(7)
      expect(Number(invoice.labour)).toBe(560)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-019: should keep the values of a renamed field when a field a formula reads changes type in the same edit (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note, and whole expenses a formula reads
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note is renamed in the same edit that lets expenses hold cents
      await startServerWithSchema(invoicesApp({ note: 'remark', expenses: 'decimal' }), options)

      // THEN: the note is there under its new name, and the expenses kept their value
      const invoice = await theInvoice(executeQuery)
      expect(invoice.remark).toBe('Paid by transfer')
      expect(Number(invoice.expenses)).toBe(40)
      expect(Number(invoice.rebilled)).toBe(80)
    }
  )

  // -020 and -021 are the controls on -015 and -016: they catch a refusal that overshoots.
  test(
    'MIGRATION-FIELD-IDENTITY-020: should start and drop the field when allowDestructive allows a removal made beside a changed formula (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note is removed beside a changed formula, on a table that allows it
      await startServerWithSchema(
        invoicesApp({ note: 'removed', rebilled: 'expenses * 3', allowDestructive: true }),
        options
      )

      // THEN: the app started, the note is gone and the rest of the invoice is whole
      const invoice = await theInvoice(executeQuery)
      expect(invoice).not.toHaveProperty('note')
      expect(invoice.hours).toBe(7)
      expect(Number(invoice.rebilled)).toBe(120)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-021: should start and drop a field no record fills when it is removed beside a changed formula (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice whose note was never written
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(invoicesApp(), options)
      await executeQuery([
        `INSERT INTO invoices (client, hours, expenses) VALUES ('Maison Lefevre', 7, 40)`,
      ])

      // WHEN: the note is removed beside a changed formula, without allowDestructive
      await startServerWithSchema(
        invoicesApp({ note: 'removed', rebilled: 'expenses * 3' }),
        options
      )

      // THEN: the app started: a field that holds nothing goes without asking
      const invoice = await theInvoice(executeQuery)
      expect(invoice).not.toHaveProperty('note')
      expect(invoice.hours).toBe(7)
      expect(Number(invoice.rebilled)).toBe(120)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-022: should refuse replacing a field that holds values with a looked-up field of the same name (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note, and a customer with payment terms
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note becomes a lookup of the customer's terms, under the same name
      const refusal = await refusalOf(
        startServerWithSchema(invoicesApp({ note: 'looked up from the customer' }), options)
      )

      // THEN: the start is refused as any removal is, naming the table, the
      // field and the way to allow it
      expect(refusal).toBeDefined()
      expect(refusal).toMatch(/\binvoices\b/)
      expect(refusal).toMatch(/\bnote\b/)
      expect(refusal).toContain('allowDestructive')

      // THEN: it says how to keep the values: the name is still in the config,
      // so "keep the field" alone would not tell
      expect(refusal).toMatch(/another name and another id/i)

      // THEN: nothing changed, neither the note nor the formula
      const invoice = await theInvoice(executeQuery)
      expect(invoice.note).toBe('Paid by transfer')
      expect(Number(invoice.rebilled)).toBe(80)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-023: should refuse replacing a field that holds values with a formula of the same name (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note becomes a formula, under the same name
      const refusal = await refusalOf(
        startServerWithSchema(invoicesApp({ note: 'worked out by a formula' }), options)
      )

      // THEN: the start is refused as any removal is, naming the table, the
      // field and the way to allow it
      expect(refusal).toBeDefined()
      expect(refusal).toMatch(/\binvoices\b/)
      expect(refusal).toMatch(/\bnote\b/)
      expect(refusal).toContain('allowDestructive')

      // THEN: it says how to keep the values
      expect(refusal).toMatch(/another name and another id/i)

      // THEN: nothing changed, neither the note nor the formula
      const invoice = await theInvoice(executeQuery)
      expect(invoice.note).toBe('Paid by transfer')
      expect(Number(invoice.rebilled)).toBe(80)

      // WHEN: the operator does what the sentence says: the note stays, and the
      // formula takes a name and an id of its own
      await startServerWithSchema(invoicesApp({ note: 'kept beside a formula' }), options)

      // THEN: the invoice holds both
      const both = await theInvoice(executeQuery)
      expect(both.note).toBe('Paid by transfer')
      expect(both.summary).toBe('Maison Lefevre (7 h)')
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-024: should hold in a formula what the formula works out when it takes the place of a stored field under another name (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note's id is given to a formula named `summary`
      const refusal = await refusalOf(
        startServerWithSchema(invoicesApp({ note: 'worked out as summary' }), options)
      )

      // THEN: the note holds a value, so the start is refused and names it, and
      // the note is as it was
      expect(refusal).toMatch(/\bnote\b/)
      expect(refusal).toContain('allowDestructive')
      expect((await theInvoice(executeQuery)).note).toBe('Paid by transfer')

      // WHEN: the table allows it
      await startServerWithSchema(
        invoicesApp({ note: 'worked out as summary', allowDestructive: true }),
        options
      )

      // THEN: the formula holds what it works out from the client and the hours,
      // the note is gone and the rest of the invoice is whole
      const invoice = await theInvoice(executeQuery)
      expect(invoice.summary).toBe('Maison Lefevre (7 h)')
      expect(invoice).not.toHaveProperty('note')
      expect(invoice.hours).toBe(7)
      expect(Number(invoice.labour)).toBe(560)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-025: should hold in a formula what the formula works out when it takes the place of a stored field under another name (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice carrying a note
      const options = { databaseEngine: 'sqlite' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the note's id is given to a formula named `summary`
      const refusal = await refusalOf(
        startServerWithSchema(invoicesApp({ note: 'worked out as summary' }), options)
      )

      // THEN: the note holds a value, so the start is refused and names it, and
      // the note is as it was
      expect(refusal).toMatch(/\bnote\b/)
      expect(refusal).toContain('allowDestructive')
      expect((await theInvoice(executeQuery)).note).toBe('Paid by transfer')

      // WHEN: the table allows it
      await startServerWithSchema(
        invoicesApp({ note: 'worked out as summary', allowDestructive: true }),
        options
      )

      // THEN: the formula holds what it works out from the client and the hours,
      // the note is gone and the rest of the invoice is whole
      const invoice = await theInvoice(executeQuery)
      expect(invoice.summary).toBe('Maison Lefevre (7 h)')
      expect(invoice).not.toHaveProperty('note')
      expect(invoice.hours).toBe(7)
      expect(Number(invoice.labour)).toBe(560)
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-026: should say to rename the table first when a table and one of its fields change name beside a changed formula (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice of 7 hours
      const options = { databaseEngine: 'postgres' as const }
      await startServerWithSchema(invoicesApp(), options)
      await seedInvoice(executeQuery)

      // WHEN: the table, the hours and the formula that reads them change in one edit
      const refusal = await refusalOf(
        startServerWithSchema(
          invoicesApp({ table: 'bills', hours: 'billed_hours', labour: 'billed_hours * 80' }),
          options
        )
      )

      // THEN: the start is refused, names the field, and says how to keep its values
      expect(refusal).toMatch(/\bhours\b/)
      expect(refusal).toMatch(/rename the table first/i)

      // WHEN: the operator does what the sentence says, one start for each name
      await startServerWithSchema(invoicesApp({ table: 'bills' }), options)
      await startServerWithSchema(
        invoicesApp({ table: 'bills', hours: 'billed_hours', labour: 'billed_hours * 80' }),
        options
      )

      // THEN: every value is there, under the new names
      const bill = await executeQuery(`SELECT * FROM bills LIMIT 1`)
      expect(bill.billed_hours).toBe(7)
      expect(Number(bill.labour)).toBe(560)
      expect(bill.note).toBe('Paid by transfer')
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-027: should start without asking when a stored field takes the place of a formula, the field empty, and keep what is written in it (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      const fixtures = { startServerWithSchema, executeQuery }
      // GIVEN: an invoice whose rebilled amount is worked out from its expenses
      // WHEN: the formula becomes a number people fill in, under another name,
      // then under the formula's own
      // THEN: the app starts with the new field empty, and an amount written in
      // it stays
      await expectAFormulaToGiveWayToAnEmptyField(fixtures, 'postgres', 'agreed_amount')
      await expectAFormulaToGiveWayToAnEmptyField(fixtures, 'postgres', 'rebilled')
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-028: should start without asking when a stored field takes the place of a formula, the field empty, and keep what is written in it (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      const fixtures = { startServerWithSchema, executeQuery }
      // GIVEN: an invoice whose rebilled amount is worked out from its expenses
      // WHEN: the formula becomes a number people fill in, under another name,
      // then under the formula's own
      // THEN: the app starts with the new field empty, and an amount written in
      // it stays
      await expectAFormulaToGiveWayToAnEmptyField(fixtures, 'sqlite', 'agreed_amount')
      await expectAFormulaToGiveWayToAnEmptyField(fixtures, 'sqlite', 'rebilled')
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-029: should ask before a stored field takes the place of a formula whose column holds a value the formula does not work out, and change nothing (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice whose rebilled column holds an amount its formula does not give
      // WHEN: a number people fill in takes the place of the formula
      // THEN: the start asks and the amount is still there; where the formula works
      // out what the column holds, nothing is asked
      await expectAnAmountNobodyWorksOutToBeAskedAbout(
        { startServerWithSchema, executeQuery },
        'postgres'
      )
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-030: should ask before a stored field takes the place of a formula whose column holds a value the formula does not work out, and change nothing (sqlite)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice whose rebilled column holds an amount its formula does not give
      // WHEN: a number people fill in takes the place of the formula
      // THEN: the start asks and the amount is still there; where the formula works
      // out what the column holds, nothing is asked
      await expectAnAmountNobodyWorksOutToBeAskedAbout(
        { startServerWithSchema, executeQuery },
        'sqlite'
      )
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-031: should ask before a stored field takes the place of a formula whose column was made by hand to compare texts another way, and change nothing (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a note worked out by a formula, its column made anew by hand: to
      // ignore case, to ignore accents, as another text type
      // WHEN: a text people fill in takes the place of the formula
      // THEN: the start asks each time and the text held stays, until the table allows it
      await expectAColumnMadeByHandToBeAskedAbout({ startServerWithSchema, executeQuery })
    }
  )

  test(
    'MIGRATION-FIELD-IDENTITY-032: should stop before a table is copied or a field removed when a PostgreSQL policy hides records from the database user the app connects as, and change nothing (postgres)',
    { tag: ['@spec', '@domain:migrations'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: two invoices, and a policy set by hand that hides both, then one, from
      // the user the app connects as
      // WHEN: an edit removes a field, or copies the table
      // THEN: the plan and the start stop, naming the table, with both invoices whole;
      // nothing edited, or a field added, goes on, and the steps they give keep the
      // hidden invoice out of the app's list
      await expectHiddenInvoicesToStopTheStart({ startServerWithSchema, request })
    }
  )

  test(
    'CLI-MIGRATE-052: --dry-run should name a stored field that takes the place of a formula as starting empty, say how to keep the results, and migrate should say it too, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:migrations'] },
    async () => {
      // GIVEN: a migrated invoice whose rebilled amount is worked out from its expenses
      // WHEN: the operator plans, then applies, a number in the place of the formula,
      // under its name, then under another
      // THEN: the plan and the apply name the field that starts empty
      await expectAFieldThatStartsEmptyToBeAnnounced('sqlite', 'rebilled')
      await expectAFieldThatStartsEmptyToBeAnnounced('postgres', 'rebilled')
      await expectAFieldThatStartsEmptyToBeAnnounced('sqlite', 'agreed_amount')
      await expectAFieldThatStartsEmptyToBeAnnounced('postgres', 'agreed_amount')
    }
  )

  test(
    'CLI-MIGRATE-053: --dry-run and migrate should name a stored field that takes the place of a lookup, or of a formula that reads one, as starting empty, with the way to keep what was shown, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:migrations'] },
    async () => {
      // GIVEN: a migrated invoice showing its customer's terms, and a summary reading them
      // WHEN: the operator plans, then applies, texts people fill in at their place
      // THEN: the plan and the apply name both fields as starting empty
      await expectFieldsInPlaceOfALookupToBeAnnounced('sqlite')
      await expectFieldsInPlaceOfALookupToBeAnnounced('postgres')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  //
  // Both dialects are exercised inline (rather than via `eachDialect`) to match
  // the sibling table-identity regression and keep one worker slot per workflow.
  //
  // One database is allocated per TEST, not per app, so the postgres steps reset
  // the schema AND the stored snapshot between scenarios — without that, each
  // step inherits the previous step's snapshot and measures that accident
  // instead of the edit it means to pin.
  // ============================================================================

  test(
    'MIGRATION-SCHEMA-EVOLUTION-FIELD-IDENTITY-REGRESSION: developer adds a field to an existing table without disturbing the fields around it',
    { tag: ['@regression', '@domain:migrations'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // More than fifty boots on two engines: about 120s on an idle machine.
      test.setTimeout(300_000)

      const sqlite = { databaseEngine: 'sqlite' as const }
      const postgres = { databaseEngine: 'postgres' as const }

      await test.step('MIGRATION-FIELD-IDENTITY-002, MIGRATION-FIELD-IDENTITY-003: a field inserted mid-list leaves every other field its column and value', async () => {
        await startServerWithSchema({ name: 'notes-app', tables: [notesBefore] }, sqlite)
        await seedNote(executeQuery)

        await startServerWithSchema(
          {
            name: 'notes-app',
            tables: [
              {
                name: 'notes',
                fields: [titleField, summaryField, bodyField],
                permissions: { read: 'all' },
              },
            ],
          },
          sqlite
        )

        const row = await executeQuery(`SELECT title, summary, body FROM notes LIMIT 1`)
        expect(row.title).toBe('T1')
        expect(row.body).toBe('BODY-TEXT')
        expect(row.summary).toBeNull()
      })

      await test.step('MIGRATION-FIELD-IDENTITY-007: a genuine rename under a stable id still moves the data (sqlite)', async () => {
        // `notes` stays declared exactly as the previous step left it, and
        // `memos` is APPENDED — so no table id moves and nothing is dropped.
        const notesAfterInsert = {
          name: 'notes',
          fields: [titleField, summaryField, bodyField],
          permissions: { read: 'all' } as const,
        }

        await startServerWithSchema(
          { name: 'notes-app', tables: [notesAfterInsert, memosTable('body')] },
          sqlite
        )
        await executeQuery([`INSERT INTO memos (title, body) VALUES ('M1', 'MEMO-TEXT')`])

        // WHEN: `body` is renamed to `content` under the SAME field id — the old
        // name is gone, so this IS a rename and must not drop the column
        await startServerWithSchema(
          { name: 'notes-app', tables: [notesAfterInsert, memosTable('content')] },
          sqlite
        )

        const row = await executeQuery(`SELECT title, content FROM memos LIMIT 1`)
        expect(row.title).toBe('M1')
        expect(row.content).toBe('MEMO-TEXT')
      })

      await test.step('MIGRATION-FIELD-IDENTITY-001, MIGRATION-FIELD-IDENTITY-005: the same edit on the other engine, with explicit ids renumbered', async () => {
        await startServerWithSchema(
          {
            name: 'notes-app',
            tables: [
              {
                id: 1,
                name: 'notes',
                fields: [
                  { ...titleField, id: 1 },
                  { ...bodyField, id: 2 },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          postgres
        )
        await seedNote(executeQuery)

        await startServerWithSchema(
          {
            name: 'notes-app',
            tables: [
              {
                id: 1,
                name: 'notes',
                fields: [
                  { ...titleField, id: 1 },
                  { ...summaryField, id: 2 },
                  { ...bodyField, id: 3 },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          postgres
        )

        const row = await executeQuery(`SELECT title, summary, body FROM notes LIMIT 1`)
        expect(row.title).toBe('T1')
        expect(row.body).toBe('BODY-TEXT')
        expect(row.summary).toBeNull()
      })

      await test.step('MIGRATION-FIELD-IDENTITY-004: a field APPENDED at the end of the list is still added', async () => {
        // The control: appending shifts no id. It catches an engine that stops adding
        // columns altogether, under which every other step would still pass.
        await resetPublicSchema(executeQuery)
        await startServerWithSchema({ name: 'notes-app', tables: [notesBefore] }, postgres)
        await seedNote(executeQuery)

        await startServerWithSchema(
          {
            name: 'notes-app',
            tables: [
              {
                name: 'notes',
                fields: [titleField, bodyField, summaryField],
                permissions: { read: 'all' },
              },
            ],
          },
          postgres
        )

        const row = await executeQuery(`SELECT title, body, summary FROM notes LIMIT 1`)
        expect(row.title).toBe('T1')
        expect(row.body).toBe('BODY-TEXT')
        expect(row.summary).toBeNull()
      })

      await test.step('MIGRATION-FIELD-IDENTITY-006: a genuine rename under a stable id still moves the data', async () => {
        await resetPublicSchema(executeQuery)
        // Re-boot: the schema reset above dropped the tables this boot recreates
        await startServerWithSchema(
          {
            name: 'notes-app',
            tables: [
              {
                id: 1,
                name: 'notes',
                fields: [
                  { ...titleField, id: 1 },
                  { ...bodyField, id: 2 },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          postgres
        )
        await seedNote(executeQuery)

        await startServerWithSchema(
          {
            name: 'notes-app',
            tables: [
              {
                id: 1,
                name: 'notes',
                fields: [
                  { ...titleField, id: 1 },
                  { ...bodyField, id: 2, name: 'content' },
                ],
                permissions: { read: 'all' },
              },
            ],
          },
          postgres
        )

        const row = await executeQuery(`SELECT title, content FROM notes LIMIT 1`)
        expect(row.content).toBe('BODY-TEXT')
      })

      await test.step('MIGRATION-FIELD-IDENTITY-008: an ambiguous field name swap is refused, naming the table and both fields', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(
          { name: 'swap-app', tables: [catalogTable('alpha', 'beta')] },
          postgres
        )
        await executeQuery([`INSERT INTO catalog (alpha, beta) VALUES ('A-VALUE', 'B-VALUE')`])

        const failure = await startServerWithSchema(
          { name: 'swap-app', tables: [catalogTable('beta', 'alpha')] },
          postgres
        ).then(
          () => undefined,
          (error: unknown) => String(error)
        )

        expect(failure).toBeDefined()
        expect(failure).toMatch(/\bcatalog\b/)
        expect(failure).toMatch(/\balpha\b/)
        expect(failure).toMatch(/\bbeta\b/)
        expect(failure).not.toMatch(/already exists|duplicate column/i)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-009: should boot and keep the values when a rollup field is renamed between two boots (postgres)', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(expensesApp('total'), postgres)
        await seedExpenseReport(executeQuery)

        await startServerWithSchema(expensesApp('trip_total'), postgres)

        const row = await executeQuery(`SELECT trip_total FROM reports WHERE id = 1`)
        expect(Number(row.trip_total)).toBe(162.5)
      })

      // One invoicing app for the criteria below, edited step after step: each
      // edit starts from what the one before left, and a refused one leaves it whole.
      const renamed = {
        ...{ hours: 'billed_hours', labour: 'billed_hours * 80' },
        ...{ note: 'remark', rebilled: 'expenses * 3' },
      }

      /**
       * The start refuses the edit as a removal of the note, and the invoice stays
       * whole. A note replaced by another field says how to keep both.
       */
      const expectNoteKept = async (
        edit: InvoicesEdit,
        engine: { readonly databaseEngine: 'sqlite' | 'postgres' }
      ) => {
        const refusal = await refusalOf(startServerWithSchema(invoicesApp(edit), engine))
        expect(refusal).toBeDefined()
        expect(refusal).toMatch(/\binvoices\b/)
        expect(refusal).toMatch(/\bnote\b/)
        expect(refusal).toContain('allowDestructive')
        if (edit.note !== 'removed') expect(refusal).toMatch(/another name and another id/i)
        const invoice = await theInvoice(executeQuery)
        expect(invoice.note).toBe('Paid by transfer')
        expect(Number(invoice.rebilled)).toBe(80)
      }

      /** The note went as the table allowed it, and the formula in its place is worked out. */
      const expectNoteWorkedOutAsSummary = async () => {
        const invoice = await theInvoice(executeQuery)
        expect(invoice.summary).toBe('Maison Lefevre (7 h)')
        expect(invoice).not.toHaveProperty('note')
        expect(invoice.hours).toBe(7)
        expect(Number(invoice.labour)).toBe(630)
      }

      /** Both renames were carried, and both changed formulas are worked out. */
      const expectRenamesCarried = async () => {
        const invoice = await theInvoice(executeQuery)
        expect(invoice.billed_hours).toBe(7)
        expect(Number(invoice.labour)).toBe(560)
        expect(invoice.remark).toBe('Paid by transfer')
        expect(Number(invoice.rebilled)).toBe(120)
        expect(invoice.client).toBe('Maison Lefevre')
        expect(invoice.expenses).toBe(40)
      }

      await test.step('MIGRATION-FIELD-IDENTITY-015: removing a filled field beside a changed formula is refused, and nothing changed (postgres)', async () => {
        await resetPublicSchema(executeQuery)
        await startServerWithSchema(invoicesApp(), postgres)
        await seedInvoice(executeQuery)
        await expectNoteKept({ note: 'removed', rebilled: 'expenses * 3' }, postgres)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-022: replacing a filled field with a lookup of the same name is refused (postgres)', async () => {
        await expectNoteKept({ note: 'looked up from the customer' }, postgres)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-024: a formula given the id of a filled field, under another name, is refused (postgres)', async () => {
        await expectNoteKept({ note: 'worked out as summary' }, postgres)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-011, MIGRATION-FIELD-IDENTITY-013: a field a formula reads, and one beside a changed formula, keep their values under their new names (postgres)', async () => {
        await startServerWithSchema(invoicesApp(renamed), postgres)
        await expectRenamesCarried()
      })

      await test.step('MIGRATION-FIELD-IDENTITY-017: a renamed field keeps its values when the primary key type changes in the same edit (postgres)', async () => {
        await startServerWithSchema(
          invoicesApp({ ...renamed, note: 'memo', primaryKey: 'bigserial' }),
          postgres
        )
        const invoice = await theInvoice(executeQuery)
        expect(invoice.memo).toBe('Paid by transfer')
        expect(invoice.billed_hours).toBe(7)
        expect(Number(invoice.labour)).toBe(560)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-019: a renamed field keeps its values when a field a formula reads changes type in the same edit (postgres)', async () => {
        await startServerWithSchema(
          invoicesApp({ ...renamed, primaryKey: 'bigserial', expenses: 'decimal' }),
          postgres
        )
        const invoice = await theInvoice(executeQuery)
        expect(invoice.remark).toBe('Paid by transfer')
        expect(Number(invoice.expenses)).toBe(40)
        expect(Number(invoice.rebilled)).toBe(120)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-020: a removal made beside a changed formula goes when allowDestructive allows it (postgres)', async () => {
        await startServerWithSchema(
          invoicesApp({
            ...renamed,
            ...{ primaryKey: 'bigserial', expenses: 'decimal' },
            ...{ note: 'removed', rebilled: 'expenses * 4', allowDestructive: true },
          }),
          postgres
        )
        const invoice = await theInvoice(executeQuery)
        expect(invoice).not.toHaveProperty('remark')
        expect(invoice.billed_hours).toBe(7)
        expect(Number(invoice.rebilled)).toBe(160)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-026: a table renamed with one of its fields is refused, and renaming the table first keeps every value (postgres)', async () => {
        const bills = {
          ...{ table: 'bills', hours: 'billed_hours', labour: 'billed_hours * 80' },
          ...{ primaryKey: 'bigserial' as const, expenses: 'decimal' as const },
          ...{ note: 'removed', rebilled: 'expenses * 4' },
        }
        const both = { ...bills, hours: 'worked_hours', labour: 'worked_hours * 80' }
        const refusal = await refusalOf(startServerWithSchema(invoicesApp(both), postgres))
        expect(refusal).toMatch(/\bbilled_hours\b/)
        expect(refusal).toMatch(/rename the table first/i)

        await startServerWithSchema(invoicesApp(bills), postgres)
        await startServerWithSchema(invoicesApp(both), postgres)
        const bill = await executeQuery(`SELECT * FROM bills LIMIT 1`)
        expect(bill.worked_hours).toBe(7)
        expect(Number(bill.labour)).toBe(560)
        expect(Number(bill.rebilled)).toBe(160)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-027: a number takes the place of a formula of its name without a question, starts empty, and keeps what is written in it (postgres)', async () => {
        await expectAFormulaToGiveWayToAnEmptyField(
          { startServerWithSchema, executeQuery },
          'postgres',
          'rebilled'
        )
      })

      await test.step('MIGRATION-FIELD-IDENTITY-024: once allowed, the formula in the place of a stored field holds what it works out (postgres)', async () => {
        await startServerWithSchema(
          invoicesApp({
            ...{ accounts: true, rebilledByHand: 'rebilled', labour: 'hours * 90' },
            ...{ note: 'worked out as summary', allowDestructive: true },
          }),
          postgres
        )
        await expectNoteWorkedOutAsSummary()
      })

      await test.step('MIGRATION-FIELD-IDENTITY-029: a formula whose column holds a value it does not work out is asked about, which changes nothing, and gives way without a question where it works out what is held (postgres)', async () => {
        await expectAnAmountNobodyWorksOutToBeAskedAbout(
          { startServerWithSchema, executeQuery },
          'postgres'
        )
      })

      await test.step('MIGRATION-FIELD-IDENTITY-031: a formula whose column was made by hand to compare texts another way is asked about, which changes nothing (postgres)', async () => {
        await expectAColumnMadeByHandToBeAskedAbout({ startServerWithSchema, executeQuery })
      })

      await test.step('MIGRATION-FIELD-IDENTITY-032: an edit that copies a table, or removes a field of it, stops when a PostgreSQL policy hides invoices from the user the app connects as, and changes nothing', async () => {
        await expectHiddenInvoicesToStopTheStart({ startServerWithSchema, request })
      })

      await test.step('MIGRATION-FIELD-IDENTITY-010: should boot and keep the values when a rollup field is renamed between two boots (sqlite)', async () => {
        await startServerWithSchema(expensesApp('total'), { ...sqlite, freshDatabase: true })
        await seedExpenseReport(executeQuery)

        await startServerWithSchema(expensesApp('trip_total'), sqlite)

        const row = await executeQuery(`SELECT trip_total FROM reports WHERE id = 1`)
        expect(Number(row.trip_total)).toBe(162.5)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-016: removing a filled field beside a changed formula is refused, and nothing changed (sqlite)', async () => {
        await startServerWithSchema(invoicesApp(), { ...sqlite, freshDatabase: true })
        await seedInvoice(executeQuery)
        await expectNoteKept({ note: 'removed', rebilled: 'expenses * 3' }, sqlite)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-023: replacing a filled field with a formula of the same name is refused (sqlite)', async () => {
        await expectNoteKept({ note: 'worked out by a formula' }, sqlite)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-025: a formula given the id of a filled field, under another name, is refused (sqlite)', async () => {
        await expectNoteKept({ note: 'worked out as summary' }, sqlite)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-012, MIGRATION-FIELD-IDENTITY-014: a field a formula reads, and one beside a changed formula, keep their values under their new names (sqlite)', async () => {
        await startServerWithSchema(invoicesApp(renamed), sqlite)
        await expectRenamesCarried()
      })

      await test.step('MIGRATION-FIELD-IDENTITY-018: a renamed field keeps its values when the primary key type changes in the same edit (sqlite)', async () => {
        await startServerWithSchema(
          invoicesApp({ ...renamed, note: 'memo', primaryKey: 'uuid' }),
          sqlite
        )
        const invoice = await theInvoice(executeQuery)
        expect(invoice.memo).toBe('Paid by transfer')
        expect(invoice.billed_hours).toBe(7)
        expect(Number(invoice.labour)).toBe(560)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-021: a field no record fills goes without asking beside a changed formula (sqlite)', async () => {
        await executeQuery([`UPDATE invoices SET memo = NULL`])
        await startServerWithSchema(
          invoicesApp({
            ...{ ...renamed, primaryKey: 'uuid' as const },
            ...{ note: 'removed', rebilled: 'expenses * 4' },
          }),
          sqlite
        )
        const invoice = await theInvoice(executeQuery)
        expect(invoice).not.toHaveProperty('memo')
        expect(invoice.billed_hours).toBe(7)
        expect(Number(invoice.rebilled)).toBe(160)
      })

      await test.step('MIGRATION-FIELD-IDENTITY-028: a number takes the place of a formula under another name without a question, starts empty, and keeps what is written in it (sqlite)', async () => {
        await expectAFormulaToGiveWayToAnEmptyField(
          { startServerWithSchema, executeQuery },
          'sqlite',
          'agreed_amount'
        )
      })

      const byHand = { accounts: true, rebilledByHand: 'agreed_amount', labour: 'hours * 90' }

      await test.step('MIGRATION-FIELD-IDENTITY-023: a formula with a name and an id of its own stands beside the field, which keeps its value (sqlite)', async () => {
        await startServerWithSchema(
          invoicesApp({ ...byHand, note: 'kept beside a formula' }),
          sqlite
        )
        const invoice = await theInvoice(executeQuery)
        expect(invoice.note).toBe('Paid by transfer')
        expect(invoice.summary).toBe('Maison Lefevre (7 h)')
      })

      await test.step('MIGRATION-FIELD-IDENTITY-025: once allowed, the formula in the place of a stored field holds what it works out (sqlite)', async () => {
        await startServerWithSchema(
          invoicesApp({ ...byHand, note: 'worked out as summary', allowDestructive: true }),
          sqlite
        )
        await expectNoteWorkedOutAsSummary()
      })

      await test.step('MIGRATION-FIELD-IDENTITY-030: a formula whose column holds a value it does not work out is asked about, which changes nothing, and gives way without a question where it works out what is held (sqlite)', async () => {
        await expectAnAmountNobodyWorksOutToBeAskedAbout(
          { startServerWithSchema, executeQuery },
          'sqlite'
        )
      })

      await test.step('CLI-MIGRATE-052: a stored field that takes the place of a formula, under its name or another, is said to start empty by the plan and by the apply, with the way to keep the results', async () => {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          await expectAFieldThatStartsEmptyToBeAnnounced(dialect, 'rebilled')
          await expectAFieldThatStartsEmptyToBeAnnounced(dialect, 'agreed_amount')
        }
      })

      await test.step('CLI-MIGRATE-053: a stored field that takes the place of a lookup, or of a formula that reads one, is said to start empty by the plan and by the apply, with the way to keep what was shown', async () => {
        await expectFieldsInPlaceOfALookupToBeAnnounced('sqlite')
        await expectFieldsInPlaceOfALookupToBeAnnounced('postgres')
      })
    }
  )
})
