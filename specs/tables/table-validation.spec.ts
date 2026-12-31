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

/**
 * E2E Tests for Table Validation
 *
 * Source: src/domain/models/app/tables/index.ts
 *
 * Validation Approach:
 * - Configuration validation (startServerWithSchema fixture rejects invalid schemas)
 * - Database assertions (executeQuery fixture verifies PostgreSQL constraints)
 *   for UNIQUE, NOT NULL, CHECK, and PRIMARY KEY enforcement.
 */

/**
 * `sovrium validate` on a one-table config whose only variable is the table's name.
 *
 * The name pattern admits a space between words. It refuses every other whitespace: a newline, a
 * tab, a carriage return and a non-breaking space, a trailing newline included.
 */
const validateTableNamed = async (
  tableName: string
): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
  const configPath = await createTempConfigFile(
    JSON.stringify({
      name: 'ops-app',
      tables: [
        {
          id: 1,
          name: tableName,
          fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          permissions: { read: 'all' },
        },
      ],
    }),
    'json'
  )
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The whitespace a table name refuses: four between two words, one trailing. */
const NON_SPACE_WHITESPACE_NAMES = [
  { label: 'a newline', name: 'orders\nDROP TABLE users' },
  { label: 'a tab', name: 'Open\tDeals' },
  { label: 'a carriage return', name: 'Open\rDeals' },
  { label: 'a non-breaking space', name: 'Open\u00a0Deals' },
  { label: 'a trailing newline', name: 'orders\n' },
] as const

/**
 * APP-TABLES-045: refuse every name in {@link NON_SPACE_WHITESPACE_NAMES}, say
 * that a plain space is what separates words, never let the name break the
 * report onto a line of its own — and accept the same words separated by a
 * plain space (the control).
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and its regression step.
 */
const expectTableNameWhitespaceToBePlainSpacesOnly = async (): Promise<void> => {
  for (const { label, name } of NON_SPACE_WHITESPACE_NAMES) {
    const result = await validateTableNamed(name)
    const output = `${result.stdout}\n${result.stderr}`
    expect(result.exitCode, `a table name with ${label} was accepted:\n${output}`).toBe(1)
    expect(output, `the refusal of ${label} does not name the table name`).toMatch(/table name/i)
    expect(output, `the refusal of ${label} does not say what is allowed`).toMatch(/space/i)
    expect(
      output.split(/\r?\n|\r/).some((line) => line.startsWith('DROP TABLE users')),
      `the name with ${label} broke the report onto a line of its own:\n${output}`
    ).toBe(false)
  }

  const accepted = await validateTableNamed('Open Deals')
  expect(
    accepted.exitCode,
    `a plain space was refused:\n${accepted.stdout}\n${accepted.stderr}`
  ).toBe(0)
}

/**
 * APP-TABLES-046: `sovrium validate` refuses a top-level `unique` entry naming a
 * field the table does not declare, naming the entry and the field — and accepts
 * the same entry spelt right (the control).
 *
 * The entry is folded into a unique constraint at boot, so a misspelt field is refused at
 * validation rather than as a database error. Composite `foreignKeys` entries are checked the same
 * way.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and its regression step.
 */
const expectUniqueEntryToNameDeclaredFields = async (): Promise<void> => {
  const validateUnique = async (
    fields: readonly string[]
  ): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
    const configPath = await createTempConfigFile(
      JSON.stringify({
        name: 'ops-app',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'tenant_id', type: 'integer' },
              { id: 2, name: 'slug', type: 'single-line-text' },
            ],
            unique: [{ fields }],
            permissions: { read: 'all' },
          },
        ],
      }),
      'json'
    )
    try {
      return await captureCliCommand('validate', [configPath])
    } finally {
      await cleanupTempConfigFile(configPath)
    }
  }

  const refused = await validateUnique(['tenant_id', 'slgu'])
  const output = `${refused.stdout}\n${refused.stderr}`
  expect(refused.exitCode, `a unique entry naming a missing field was accepted:\n${output}`).toBe(1)
  expect(output, 'the refusal does not name the unique entry').toMatch(/unique\[0\]/)
  expect(output, 'the refusal does not name the missing field').toContain('"slgu"')

  const accepted = await validateUnique(['tenant_id', 'slug'])
  expect(
    accepted.exitCode,
    `a unique entry naming declared fields was refused:\n${accepted.stdout}\n${accepted.stderr}`
  ).toBe(0)
}

/** `sovrium validate` on a config holding these tables, with its exit code and output. */
const validateConfigTables = async (
  tables: readonly unknown[]
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify({ name: 'ops-app', tables }), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** A one-field table, as the name checks below need nothing more. */
const plainTable = (id: number, name: string) => ({
  id,
  name,
  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
})

/** An event-desk table whose attendance (`email` and `event`) is unique under the index `name`. */
const attendanceTable = (id: number, name: string, indexName: string) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'email', type: 'email' as const },
    { id: 2, name: 'event', type: 'single-line-text' as const },
  ],
  unique: [{ fields: ['email', 'event'], name: indexName }],
  permissions: { read: 'all' as const },
})

/** The event desk of APP-TABLES-057: `guests` and `speakers`, their unique rules named as given. */
const eventDesk = (guestsIndex: string, speakersIndex?: string) => ({
  name: 'event-desk',
  tables: [
    attendanceTable(1, 'guests', guestsIndex),
    ...(speakersIndex === undefined ? [] : [attendanceTable(2, 'speakers', speakersIndex)]),
  ],
})

/** APP-TABLES-057, the validate half of the criterion's body. */
const expectSharedUniqueIndexNamesToBeRefused = async (): Promise<void> => {
  // GIVEN: a rule named like another table's rule, then one named like an index
  // the engine keeps over its own accounts (SQLite's `account_userId_idx`,
  // whose letter case SQLite ignores)
  // WHEN: each config is checked with `sovrium validate`
  for (const [tables, named, holder] of [
    [eventDesk('uq_attendance', 'uq_attendance').tables, 'uq_attendance', "table 'guests'"],
    [eventDesk('account_userid_idx').tables, 'account_userid_idx', 'the engine'],
  ] as const) {
    const result = await validateConfigTables(tables)
    // THEN: it is refused, naming the rule, who already holds the name, and
    // asking for a name of the rule's own, with no warning left over
    expect(result.exitCode, `"${named}" validated:\n${result.output}`).not.toBe(0)
    expect(result.output, `no refusal names the unique rule "${named}"`).toContain(
      `unique rule "${named}"`
    )
    expect(result.output).toContain(holder)
    expect(result.output).toContain('Give the rule a name of its own')
    expect(result.output).not.toMatch(/Warning:.*unique/i)
  }
  // AND (control): rules under names of their own validate with no such refusal
  const distinct = await validateConfigTables([
    attendanceTable(1, 'guests', 'uq_guest_attendance'),
    attendanceTable(2, 'speakers', 'uq_speaker_attendance'),
  ])
  expect(distinct.exitCode, distinct.output).toBe(0)
  expect(distinct.output).not.toMatch(/unique rule "uq_/i)
}

/** A table whose `links` field links it many-to-many to `relatedTable`. */
const linkingTable = (id: number, name: string, relatedTable: string) => ({
  id,
  name,
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'links', type: 'relationship', relatedTable, relationType: 'many-to-many' },
  ],
})

/**
 * APP-TABLES-048: a table whose name derives one the engine serves itself —
 * `user_access` (the scope grants) or `design_system_specimens` (the design
 * catalogue's rows) — is refused by `sovrium validate`, naming the table and the
 * reserved name, whatever its spelling. The engine's own routes for those names would shadow the
 * author's table.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectReservedDerivedNamesToBeRefused = async (): Promise<void> => {
  for (const [name, reserved] of [
    ['User Access', 'user_access'],
    ['user_access', 'user_access'],
    ['Design System Specimens', 'design_system_specimens'],
  ] as const) {
    const refused = await validateConfigTables([plainTable(1, name)])
    expect(refused.exitCode, `"${name}" was accepted:\n${refused.output}`).toBe(1)
    expect(refused.output, `the refusal does not name "${name}"`).toContain(`"${name}"`)
    expect(refused.output, `the refusal does not name ${reserved}`).toContain(reserved)
  }

  const accepted = await validateConfigTables([plainTable(1, 'User Accounts')])
  expect(accepted.exitCode, `"User Accounts" was refused:\n${accepted.output}`).toBe(0)
}

/**
 * APP-TABLES-049: a many-to-many link stores its links in a table named from
 * the two tables it joins, source first. Two links that derive the same link
 * table — `project` with `task_owners`, `project_task` with `owners` — or a link
 * table that derives the name of a declared table are refused by `sovrium
 * validate`, naming each table in quotes and the shared name.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression step.
 */
const expectLinkTableNamesToBeDistinct = async (): Promise<void> => {
  const twoLinks = await validateConfigTables([
    linkingTable(1, 'project', 'task_owners'),
    plainTable(2, 'task_owners'),
    linkingTable(3, 'project_task', 'owners'),
    plainTable(4, 'owners'),
  ])
  expect(
    twoLinks.exitCode,
    `two links sharing a link table were accepted:\n${twoLinks.output}`
  ).toBe(1)
  for (const name of ['project', 'task_owners', 'project_task', 'owners']) {
    expect(twoLinks.output, `the refusal does not name "${name}"`).toContain(`"${name}"`)
  }
  expect(twoLinks.output, 'the refusal does not name the shared link table').toContain(
    'project_task_owners'
  )

  const linkAndTable = await validateConfigTables([
    linkingTable(1, 'orders', 'clients'),
    plainTable(2, 'clients'),
    plainTable(3, 'orders_clients'),
  ])
  expect(
    linkAndTable.exitCode,
    `a link table sharing a declared table's name was accepted:\n${linkAndTable.output}`
  ).toBe(1)
  for (const name of ['orders', 'clients', 'orders_clients']) {
    expect(linkAndTable.output, `the refusal does not name "${name}"`).toContain(`"${name}"`)
  }

  const distinct = await validateConfigTables([
    linkingTable(1, 'orders', 'clients'),
    plainTable(2, 'clients'),
    plainTable(3, 'order_notes'),
  ])
  expect(distinct.exitCode, `distinct link and table names were refused:\n${distinct.output}`).toBe(
    0
  )
}

/**
 * The column names each database keeps for its own row bookkeeping, with the
 * engine that keeps them. A config is one config on both engines, so a name
 * either engine keeps is refused on both.
 *
 * SQLite creates a table holding a `rowid` or `oid` column but refuses `ALTER TABLE … ADD COLUMN
 * "rowid"` (« cannot add rowid alias: rowid ») and a rename to or from it, in any case; PostgreSQL
 * refuses `ctid`, `xmin`, `xmax`, `cmin`, `cmax` and `tableoid` in `CREATE TABLE` and `ADD COLUMN`
 * (« column name "ctid" conflicts with a system column name »). `_rowid_` is refused by the name
 * pattern.
 */
const ROW_BOOKKEEPING_NAMES = [
  { name: 'rowid', engine: 'SQLite' },
  { name: 'oid', engine: 'SQLite' },
  { name: 'ctid', engine: 'PostgreSQL' },
  { name: 'xmin', engine: 'PostgreSQL' },
  { name: 'xmax', engine: 'PostgreSQL' },
  { name: 'cmin', engine: 'PostgreSQL' },
  { name: 'cmax', engine: 'PostgreSQL' },
  { name: 'tableoid', engine: 'PostgreSQL' },
] as const

/** A `shipments` table whose second field is named `fieldName`. */
const shipmentsWithField = (fieldName: string) => ({
  id: 1,
  name: 'shipments',
  fields: [
    { id: 1, name: 'tracking_code', type: 'single-line-text' },
    { id: 2, name: fieldName, type: 'integer' },
  ],
  permissions: { read: 'all' },
})

/**
 * APP-TABLES-056: a field named after a column the database keeps for its own
 * row bookkeeping is refused by `sovrium validate`, on a message naming the
 * field name, the engine that keeps it, and asking for another name — and
 * names that merely contain one (`row_id`, `oid_number`, `ctid_ref`) validate.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression
 * step.
 */
const expectRowBookkeepingFieldNamesToBeRefused = async (): Promise<void> => {
  for (const { name, engine } of ROW_BOOKKEEPING_NAMES) {
    const refused = await validateConfigTables([shipmentsWithField(name)])
    expect(refused.exitCode, `a field named "${name}" was accepted:\n${refused.output}`).toBe(1)
    expect(refused.output, `the refusal does not name "${name}"`).toContain(`'${name}'`)
    expect(refused.output, `the refusal does not say ${engine} reserves "${name}"`).toContain(
      engine
    )
    expect(refused.output, `the refusal of "${name}" does not say it is reserved`).toMatch(
      /reserve/i
    )
    expect(refused.output, `the refusal of "${name}" does not ask for another name`).toMatch(
      /another name/i
    )
  }

  for (const name of ['row_id', 'oid_number', 'ctid_ref']) {
    const accepted = await validateConfigTables([shipmentsWithField(name)])
    expect(accepted.exitCode, `a field named "${name}" was refused:\n${accepted.output}`).toBe(0)
  }
}

/** A `costs` table whose second field is `fieldName`, of `fieldType`. */
const costsWithField = (fieldName: string, fieldType: string) => ({
  id: 1,
  name: 'costs',
  fields: [
    { id: 1, name: 'label', type: 'single-line-text' },
    { id: 2, name: fieldName, type: fieldType },
  ],
  permissions: { read: 'all' },
})

/** The engine's own dates, each with the field type that declares it. */
const ENGINE_DATE_NAMES = [
  { name: 'created_at', engineType: 'created-at', declaredAs: 'date' },
  { name: 'updated_at', engineType: 'updated-at', declaredAs: 'datetime' },
  { name: 'deleted_at', engineType: 'deleted-at', declaredAs: 'datetime' },
] as const

/**
 * APP-TABLES-058: a field named `created_at`, `updated_at` or `deleted_at`
 * whose type is not the matching engine type still validates, with a warning
 * naming the table and the field, saying what to write instead and the release
 * that refuses it. The same name declared with the engine type, and another
 * name of the same type, validate with no such warning.
 *
 * The engine keeps its own row dates in columns of these names. A field
 * declared under one of them of another type shares the engine's column, so its writes are refused
 * and the record's own change time is not kept. The name is deprecated for one release before it is
 * refused (ADR-039).
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression
 * step.
 */
const expectEngineDateFieldNamesToBeWarned = async (): Promise<void> => {
  for (const { name, engineType, declaredAs } of ENGINE_DATE_NAMES) {
    const warned = await validateConfigTables([costsWithField(name, declaredAs)])
    expect(
      warned.exitCode,
      `a ${declaredAs} field named "${name}" was refused:\n${warned.output}`
    ).toBe(0)
    expect(warned.output, `no warning names the field "${name}" of table 'costs'`).toMatch(
      new RegExp(`Warning:.*'costs'.*${name}`, 'i')
    )
    expect(warned.output, `the warning about "${name}" does not name type ${engineType}`).toContain(
      engineType
    )
    expect(warned.output, `the warning about "${name}" does not ask for another name`).toMatch(
      /another name/i
    )
    expect(
      warned.output,
      `the warning about "${name}" does not name the refusing release`
    ).toContain('0.54.0')

    // AND (control): the same name declared as the engine's own date, and the
    // same type under another name, validate with no such warning
    for (const [controlName, controlType] of [
      [name, engineType],
      [`${name.replace('_at', '')}_on`, declaredAs],
    ] as const) {
      const quiet = await validateConfigTables([costsWithField(controlName, controlType)])
      expect(quiet.exitCode, quiet.output).toBe(0)
      expect(quiet.output, `"${controlName}" (${controlType}) was warned about`).not.toMatch(
        /Warning:.*'costs'/i
      )
    }
  }
}

/** `sovrium validate` over a whole app config, its output read whole. */
const validateApp = async (
  app: Readonly<Record<string, unknown>>
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/**
 * Three places that write a date from the config: a form question bound to a
 * column, an appointment's end, and the start a table's date dependencies
 * move. `bound` names the column each one writes: `deleted_at` (a `deleted-at`
 * field, then a datetime of that name) or `created_at` (a datetime).
 */
const dateWritingApp = (bound: {
  readonly question: string
  readonly appointmentEnd: string
  readonly dependencyStart: string
}) => ({
  name: 'clinic-desk',
  tables: [
    {
      id: 1,
      name: 'volunteers',
      fields: [
        { id: 1, name: 'full_name', type: 'single-line-text', required: true },
        { id: 2, name: 'deleted_at', type: 'deleted-at' },
        { id: 3, name: 'removed_on', type: 'datetime' },
      ],
    },
    {
      id: 2,
      name: 'bookings',
      fields: [
        { id: 1, name: 'email', type: 'email', required: true },
        { id: 2, name: 'starts_at', type: 'datetime' },
        { id: 3, name: 'deleted_at', type: 'datetime' },
        { id: 4, name: 'ends_at', type: 'datetime' },
        { id: 5, name: 'seat', type: 'integer' },
        { id: 6, name: 'status', type: 'single-select', options: ['confirmed', 'cancelled'] },
      ],
      unique: [{ fields: ['starts_at', 'seat'] }],
    },
    {
      id: 3,
      name: 'shoots',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'created_at', type: 'datetime' },
        { id: 3, name: 'begins_at', type: 'datetime' },
        { id: 4, name: 'wraps_at', type: 'datetime' },
        {
          id: 5,
          name: 'after',
          type: 'relationship',
          relatedTable: 'shoots',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
      dateDependencies: { start: bound.dependencyStart, end: 'wraps_at', predecessors: 'after' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'volunteer',
      title: 'Volunteer with us',
      submitTo: { table: 'volunteers' },
      fields: [
        { kind: 'table-field', column: 'full_name', label: 'Your name', required: true },
        { kind: 'table-field', column: bound.question, label: 'Available until' },
      ],
    },
    {
      id: 2,
      name: 'consultation',
      title: 'Book a consultation',
      submitTo: { table: 'bookings' },
      fields: [
        { kind: 'table-field', column: 'email', label: 'Email', required: true },
        {
          kind: 'appointment',
          name: 'slot',
          label: 'Appointment',
          bind: { start: 'starts_at', end: bound.appointmentEnd, seat: 'seat', status: 'status' },
          email: 'email',
          timezone: 'Europe/Paris',
          duration: '30m',
          weeklyHours: { monday: [{ from: '09:00', to: '12:00' }] },
        },
      ],
    },
  ],
})

/**
 * APP-TABLES-059: a form question, an appointment's end or a table's date
 * dependencies that write one of the record's own dates (a field of type
 * `created-at`, `updated-at` or `deleted-at`, or a field named after one) are
 * refused, each by a sentence of its own naming where it is, the field and the
 * table, and saying to write a date field of the author's own. The same config
 * writing dates of its own validates.
 *
 * Named `expect*` deliberately: shared by the `@spec` test and its regression
 * step.
 */
const expectEngineDateWritersToBeRefused = async (): Promise<void> => {
  const refused = await validateApp(
    dateWritingApp({
      question: 'deleted_at',
      appointmentEnd: 'deleted_at',
      dependencyStart: 'created_at',
    })
  )
  expect(refused.exitCode, refused.output).toBe(1)
  for (const [place, field, table] of [
    ["The form 'volunteer' writes", 'deleted_at', 'volunteers'],
    ["The form 'consultation' writes", 'deleted_at', 'bookings'],
    ["The date dependencies of table 'shoots' write", 'created_at', 'shoots'],
  ] as const) {
    expect(refused.output, `no refusal names the writer: ${place} "${field}"`).toContain(
      `${place} "${field}" of table '${table}', a date Sovrium keeps for every record: the value is never written. Write a date field of your own instead.`
    )
  }
  expect(refused.output).not.toMatch(/Warning:.*never written/i)

  // AND (control): the same places writing dates of their own are accepted
  const accepted = await validateApp(
    dateWritingApp({
      question: 'removed_on',
      appointmentEnd: 'ends_at',
      dependencyStart: 'begins_at',
    })
  )
  expect(accepted.exitCode, accepted.output).toBe(0)
  expect(accepted.output).not.toMatch(/never written/i)
}

/**
 * APP-TABLES-047: `sovrium validate` refuses two tables whose names derive the
 * same database table, naming both and the table they would share — and accepts
 * two names that derive different ones (the control).
 *
 * A table is stored under the name derived from its config name (lowercase,
 * underscores), so `Open Deals`, `open_deals` and `open-deals` are three names
 * for ONE table. Two of these together would read and write the same rows.
 *
 * Named `expect*` deliberately: it holds the criterion's assertions, shared by
 * the `@spec` test and its regression step.
 */
const expectDerivedTableNamesToBeDistinct = async (): Promise<void> => {
  const validateTables = async (
    names: readonly string[]
  ): Promise<Awaited<ReturnType<typeof captureCliCommand>>> => {
    const configPath = await createTempConfigFile(
      JSON.stringify({
        name: 'ops-app',
        tables: names.map((name, index) => ({
          id: index + 1,
          name,
          fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
        })),
      }),
      'json'
    )
    try {
      return await captureCliCommand('validate', [configPath])
    } finally {
      await cleanupTempConfigFile(configPath)
    }
  }

  for (const pair of [
    ['Open Deals', 'open_deals'],
    ['open-deals', 'Open Deals'],
  ] as const) {
    const refused = await validateTables(pair)
    const output = `${refused.stdout}\n${refused.stderr}`
    expect(
      refused.exitCode,
      `${pair.join(' and ')} were accepted though they share a table:\n${output}`
    ).toBe(1)
    for (const name of pair) {
      expect(output, `the refusal does not name "${name}"`).toContain(`"${name}"`)
    }
    expect(output, 'the refusal does not name the shared database table').toContain('open_deals')
  }

  const accepted = await validateTables(['Open Deals', 'Closed Deals'])
  expect(
    accepted.exitCode,
    `two names deriving different tables were refused:\n${accepted.stdout}\n${accepted.stderr}`
  ).toBe(0)
}

/** A table the operator adds to `northwind-crm` for call notes, under the given name. */
const callNotesTable = (id: number, name: string) => ({
  id,
  name,
  fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
  permissions: { read: 'all' as const, create: 'all' as const },
})

/**
 * A small CRM, `northwind-crm`: `leads` always, plus whatever tables a step
 * adds, with email and password sign-in.
 */
const northwindCrm = (extraTables: ReadonlyArray<ReturnType<typeof callNotesTable>> = []) => ({
  name: 'northwind-crm',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' as const },
        { id: 2, name: 'contact_email', type: 'email' as const },
      ],
      permissions: { read: 'all' as const },
    },
    ...extraTables,
  ],
})

test.describe('US-TABLES-TABLE-VALIDATION: Table Validation', () => {
  // ============================================================================
  // Constraint Enforcement
  // ============================================================================

  test(
    'APP-TABLES-011: should reject duplicate values with unique constraint violation error',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'users' with UNIQUE constraint on email column, existing row email='john@example.com'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 11,
            name: 'users',
            fields: [
              {
                id: 1,
                name: 'email',
                type: 'email',
                required: true,
                unique: true,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })
      await executeQuery(`INSERT INTO users (email) VALUES ('john@example.com')`)

      // WHEN: attempt to insert duplicate email='john@example.com'
      // THEN: PostgreSQL rejects insertion with unique constraint violation error
      const firstInsertion = await executeQuery(
        `SELECT COUNT(*) as count FROM users WHERE email = 'john@example.com'`
      )
      // THEN: assertion
      expect(firstInsertion.rows[0]).toMatchObject({ count: '1' })

      // THEN: assertion
      await expect(
        executeQuery(`INSERT INTO users (email) VALUES ('john@example.com')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      const finalCount = await executeQuery(`SELECT COUNT(*) as count FROM users`)
      // THEN: assertion
      expect(finalCount.rows[0]).toMatchObject({ count: '1' })
    }
  )

  test(
    'APP-TABLES-012: should reject NULL values with NOT NULL constraint violation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'products' with NOT NULL constraint on required field 'title'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 12,
            name: 'products',
            fields: [
              {
                id: 1,
                name: 'title',
                type: 'single-line-text',
                required: true,
              },
              {
                id: 2,
                name: 'price',
                type: 'decimal',
                precision: 10,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: attempt to insert NULL value for title
      // THEN: PostgreSQL rejects insertion with NOT NULL constraint violation
      const validInsertion = await executeQuery(
        `INSERT INTO products (title, price) VALUES ('MacBook Pro', 2499.99) RETURNING id, title`
      )
      // THEN: assertion
      expect(validInsertion.rows[0]).toMatchObject({ title: 'MacBook Pro' })

      // THEN: assertion
      await expect(
        executeQuery(`INSERT INTO products (title, price) VALUES (NULL, 999.99)`)
      ).rejects.toThrow(/violates not-null constraint/)
    }
  )

  test(
    'APP-TABLES-013: should enforce CHECK constraint and reject values outside range',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'inventory' with CHECK constraint (quantity >= 0 AND quantity <= 10000)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 13,
            name: 'inventory',
            fields: [
              {
                id: 1,
                name: 'item_name',
                type: 'single-line-text',
              },
              {
                id: 2,
                name: 'quantity',
                type: 'integer',
                min: 0,
                max: 10_000,
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: attempt to insert values outside allowed range
      // THEN: PostgreSQL enforces CHECK constraint, rejects invalid values
      const validInsertion = await executeQuery(
        `INSERT INTO inventory (item_name, quantity) VALUES ('Widget', 5000) RETURNING quantity`
      )
      // THEN: assertion
      expect(validInsertion.rows[0]).toMatchObject({ quantity: 5000 })

      // THEN: assertion
      await expect(
        executeQuery(`INSERT INTO inventory (item_name, quantity) VALUES ('Invalid', -1)`)
      ).rejects.toThrow(/violates check constraint/)

      // THEN: assertion
      await expect(
        executeQuery(`INSERT INTO inventory (item_name, quantity) VALUES ('Invalid', 10001)`)
      ).rejects.toThrow(/violates check constraint/)
    }
  )

  test(
    'APP-TABLES-023: should create PRIMARY KEY constraint spanning multiple columns',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with composite primary key on (tenant_id, user_id)
      // WHEN: table 'user_tenants' is created
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 25,
            name: 'user_tenants',
            fields: [
              {
                id: 1,
                name: 'tenant_id',
                type: 'integer',
                required: true,
              },
              {
                id: 2,
                name: 'user_id',
                type: 'integer',
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['tenant_id', 'user_id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PRIMARY KEY constraint spans both columns
      const primaryKeyCount = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.table_constraints WHERE table_name='user_tenants' AND constraint_type='PRIMARY KEY'`
      )
      // THEN: assertion
      expect(primaryKeyCount.rows[0]).toMatchObject({ count: '1' })

      const columnCount = await executeQuery(
        `SELECT COUNT(*) as count FROM information_schema.key_column_usage WHERE table_name='user_tenants' AND constraint_name LIKE '%_pkey'`
      )
      // THEN: assertion
      expect(columnCount.rows[0]).toMatchObject({ count: '2' })
    }
  )

  // ============================================================================
  // Table Name Validation
  // ============================================================================

  test(
    'APP-TABLES-028: should reject table name with invalid characters',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table name with invalid characters (uppercase, spaces, special chars)
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'Invalid Table!', // Invalid: spaces and special characters
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(/invalid.*table.*name|name.*must.*match|pattern/i)
    }
  )

  test(
    'APP-TABLES-029: should reject table name exceeding maximum length',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table name exceeding 63 characters (PostgreSQL identifier limit)
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      const longName = 'a'.repeat(64) // 64 chars exceeds PostgreSQL limit
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: longName,
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(/maximum.*length.*63.*characters/i)
    }
  )

  test(
    'APP-TABLES-030: should reject empty table name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Empty table name
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: '', // Empty name
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(
        // Effect renders constraint violations in prose ("This field is required"), so this pins
        // the message AND the offending path.
        /This field is required[\s\S]*\["tables"\]\[0\]\["name"\]/
      )
    }
  )

  test(
    'APP-TABLES-031: should reject duplicate table IDs within schema',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Schema with two tables having same ID
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1, // Duplicate ID!
              name: 'users',
              fields: [{ id: 1, name: 'email', type: 'email' }],
            },
            {
              id: 1, // Duplicate ID!
              name: 'products',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*table.*id|table.*id.*must.*be.*unique/i)
    }
  )

  test(
    'APP-TABLES-032: should reject duplicate table names within schema',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Schema with two tables having same name
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users', // Duplicate name!
              fields: [{ id: 1, name: 'email', type: 'email' }],
            },
            {
              id: 2,
              name: 'users', // Duplicate name!
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*table.*name|table.*name.*must.*be.*unique/i)
    }
  )

  test(
    'APP-TABLES-043: should reject table name starting with number',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table name starting with a number
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: '123_table', // Starts with number!
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(/invalid.*table.*name|name.*must.*start.*letter|pattern/i)
    }
  )

  test(
    'APP-TABLES-044: should reject table with reserved SQL keyword as name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table name using a reserved SQL keyword
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error (or PostgreSQL error)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'select', // Reserved SQL keyword!
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(/reserved.*keyword|invalid.*table.*name|syntax.*error/i)
    }
  )

  // ============================================================================
  // Field Name Validation
  // ============================================================================

  test(
    'APP-TABLES-033: should reject duplicate field IDs within same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table with duplicate field IDs
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email' }, // Duplicate ID!
                { id: 1, name: 'name', type: 'single-line-text' }, // Duplicate ID!
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*field.*id|field.*id.*must.*be.*unique/i)
    }
  )

  test(
    'APP-TABLES-034: should reject duplicate field names within same table',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Table with duplicate field names
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'email', type: 'email' }, // Duplicate name!
                { id: 2, name: 'email', type: 'single-line-text' }, // Duplicate name!
              ],
            },
          ],
        })
      ).rejects.toThrow(/duplicate.*field.*name|field.*name.*must.*be.*unique/i)
    }
  )

  test(
    'APP-TABLES-035: should reject field name with invalid format',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Field name starting with number or containing invalid characters
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: '1invalid', type: 'single-line-text' }, // Starts with number
              ],
            },
          ],
        })
      ).rejects.toThrow(/invalid.*field.*name|name.*must.*match|pattern/i)
    }
  )

  test(
    'APP-TABLES-036: should reject field name exceeding maximum length',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Field name exceeding 63 characters
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      const longFieldName = 'f'.repeat(64)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [{ id: 1, name: longFieldName, type: 'single-line-text' }],
            },
          ],
        })
      ).rejects.toThrow(/maximum.*length.*63.*characters/i)
    }
  )

  // ============================================================================
  // Field Type Validation
  // ============================================================================

  test(
    'APP-TABLES-037: should reject invalid field type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Field with invalid type
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                // Testing invalid field type (runtime validation)
                { id: 1, name: 'data', type: 'invalid-type' },
              ],
            },
          ],
        })
      ).rejects.toThrow(/unknown.*field.*type|invalid.*type|unsupported/i)
    }
  )

  test(
    'APP-TABLES-038: should reject integer field with min greater than max',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Integer field with min > max
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                {
                  id: 1,
                  name: 'quantity',
                  type: 'integer',
                  min: 100, // min > max!
                  max: 10,
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/min.*greater.*max|invalid.*range|min.*cannot.*exceed/i)
    }
  )

  test(
    'APP-TABLES-039: should reject decimal field with min greater than max',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Decimal field with min > max
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                {
                  id: 1,
                  name: 'price',
                  type: 'decimal',
                  precision: 10,
                  min: 1000.0, // min > max!
                  max: 100.0,
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/min.*greater.*max|invalid.*range|min.*cannot.*exceed/i)
    }
  )

  test(
    'APP-TABLES-040: should reject single-select field without options',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Single-select field without options array
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'items',
              fields: [
                {
                  id: 1,
                  name: 'status',
                  type: 'single-select',
                  options: [], // Empty options!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
    }
  )

  test(
    'APP-TABLES-041: should reject multi-select field without options',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Multi-select field without options array
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'items',
              fields: [
                {
                  id: 1,
                  name: 'tags',
                  type: 'multi-select',
                  options: [], // Empty options!
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
    }
  )

  test(
    'APP-TABLES-042: should reject decimal field with invalid precision',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Decimal field with precision outside valid range
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                {
                  id: 1,
                  name: 'price',
                  type: 'decimal',
                  precision: 0, // Invalid precision (must be positive)
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(
        // Effect states the violated bound in prose ("Expected a value greater than 0"); this pins
        // the message and the offending field path.
        /Expected a value greater than 0[\s\S]*\["precision"\]/
      )
    }
  )

  // ============================================================================
  // @regression test — full workflow across multi-server configurations
  // ============================================================================

  test(
    'APP-TABLES-045: should refuse a table name holding whitespace other than a plain space',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: five one-table configs whose table name separates (or ends) its
      // words with a newline, a tab, a carriage return, a non-breaking space, or a
      // trailing newline — the first reads `orders<newline>DROP TABLE users`
      // WHEN: each is checked with `sovrium validate`
      // THEN: each is refused with a message naming the table name and saying a
      // plain space separates words, and the name never breaks the report's line
      // AND: `Open Deals`, with a plain space, still validates
      await expectTableNameWhitespaceToBePlainSpacesOnly()
    }
  )

  test(
    'APP-TABLES-046: should refuse a unique constraint naming a field the table does not declare',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a table `articles` with `tenant_id` and `slug`, and a top-level
      // unique entry over `tenant_id` and a misspelt `slgu`
      // WHEN: the config is checked with `sovrium validate`
      // THEN: it is refused with a message naming the entry and the missing field
      // AND: the same entry spelt `slug` validates
      await expectUniqueEntryToNameDeclaredFields()
    }
  )

  test(
    'APP-TABLES-047: should refuse two table names that derive the same database table',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: two tables named `Open Deals` and `open_deals` (then `open-deals`
      // and `Open Deals`), each of which is stored as `open_deals`
      // WHEN: the config is checked with `sovrium validate`
      // THEN: it is refused with a message naming both tables and `open_deals`
      // AND: `Open Deals` beside `Closed Deals` validates
      await expectDerivedTableNamesToBeDistinct()
    }
  )

  test(
    'APP-TABLES-048: should refuse a table whose name derives a table name the engine serves itself',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a table named `User Access` (then `user_access`, then
      // `Design System Specimens`)
      // WHEN: the config is checked with `sovrium validate`
      // THEN: it is refused, naming the table and the reserved name it derives
      // AND: `User Accounts` validates
      await expectReservedDerivedNamesToBeRefused()
    }
  )

  test(
    'APP-TABLES-049: should refuse a many-to-many link table whose name another link table or a declared table also derives',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: `project` linked to `task_owners` beside `project_task` linked to
      // `owners` — both link tables are `project_task_owners`
      // AND: `orders` linked to `clients` beside a declared `orders_clients`
      // WHEN: each config is checked with `sovrium validate`
      // THEN: each is refused, naming both sides and the shared table name
      // AND: `orders` linked to `clients` beside `order_notes` validates
      await expectLinkTableNamesToBeDistinct()
    }
  )

  test(
    'APP-TABLES-054: should refuse a table, link table or view stored under a name the engine keeps, on every engine, at validate and at start, and start once it is renamed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `northwind-crm` with a table named `account_userid_idx` (on SQLite,
      // the name of an index over the engine's own accounts) and, in further
      // configs, one named `sqlite_stat9` (a prefix SQLite keeps for itself) and
      // the two indexes of the webhook delivery log (held only once the app
      // declares a webhook)
      for (const name of [
        'account_userid_idx',
        'sqlite_stat9',
        'idx_webhook_deliveries_webhook_name',
        'idx_webhook_deliveries_created_at',
      ]) {
        const configPath = await createTempConfigFile(
          JSON.stringify(northwindCrm([callNotesTable(2, name)])),
          'json'
        )
        try {
          // WHEN: the config is checked with `sovrium validate`
          const result = await captureCliCommand('validate', [configPath])
          const output = `${result.stdout}\n${result.stderr}`
          // THEN: it is refused, naming the table, saying the name is reserved
          // for the engine and asking for the table to be renamed, with no
          // warning left over
          expect(result.exitCode, `"${name}" validated:\n${output}`).not.toBe(0)
          expect(output, `no refusal names "${name}"`).toContain(`"${name}"`)
          expect(output).toContain('reserved for the engine')
          expect(output).toContain('Rename the table')
          expect(output).not.toMatch(new RegExp(`Warning:.*"${name}"`))
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }

      // AND GIVEN: `leads` keeping a view stored as `session_userid_idx`, the
      // name of an index over the engine's own sessions
      const withView = northwindCrm()
      const viewPath = await createTempConfigFile(
        JSON.stringify({
          ...withView,
          tables: [
            {
              ...withView.tables[0],
              views: [{ id: 'session_userid_idx', name: 'Leads by company' }],
            },
          ],
        }),
        'json'
      )
      try {
        // WHEN: the config is checked with `sovrium validate`
        const result = await captureCliCommand('validate', [viewPath])
        const output = `${result.stdout}\n${result.stderr}`
        // THEN: it is refused too, naming the view and asking for it to be renamed
        expect(result.exitCode, output).not.toBe(0)
        expect(output).toContain('"session_userid_idx"')
        expect(output).toContain('reserved for the engine')
        expect(output).toContain('Rename the view')
      } finally {
        await cleanupTempConfigFile(viewPath)
      }

      // WHEN: the app starts on SQLite, then on PostgreSQL, with `account_userid_idx`
      // THEN: both starts are refused before anything is migrated, naming the
      // table and saying the name is reserved for the engine
      await expect(
        startServerWithSchema(northwindCrm([callNotesTable(2, 'account_userid_idx')]), {
          databaseEngine: 'sqlite',
        })
      ).rejects.toThrow(/"account_userid_idx"[\s\S]*reserved for the engine/)
      await expect(
        startServerWithSchema(northwindCrm([callNotesTable(2, 'account_userid_idx')]), {
          freshDatabase: true,
        })
      ).rejects.toThrow(/"account_userid_idx"[\s\S]*reserved for the engine[\s\S]*Rename the table/)

      // AND (control): renamed `call_notes`, the app starts on PostgreSQL
      await startServerWithSchema(northwindCrm([callNotesTable(2, 'call_notes')]), {
        freshDatabase: true,
      })
    }
  )

  test(
    'APP-TABLES-056: should refuse a field named after a column the database keeps for its own row bookkeeping',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a `shipments` table whose second field is named `rowid`, then
      // `oid` (SQLite's row id aliases), then `ctid`, `xmin`, `xmax`, `cmin`,
      // `cmax` and `tableoid` (PostgreSQL's system columns)
      // WHEN: each config is checked with `sovrium validate`
      // THEN: each is refused, naming the field name and the engine that keeps
      // it, saying the name is reserved and asking for another name
      // AND: fields named `row_id`, `oid_number` and `ctid_ref` validate
      await expectRowBookkeepingFieldNamesToBeRefused()
    }
  )

  test(
    "APP-TABLES-057: should refuse a unique rule whose index name another table's rule or one of the engine's indexes already takes, at validate and at start, and start once each rule has a name of its own",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `guests` and `speakers`, each with a unique rule over `email` and
      // `event` named `uq_attendance`; then `guests` alone, its rule named
      // `account_userid_idx` (an index over the engine's own accounts)
      // WHEN: each config is checked with `sovrium validate`
      // THEN: each is refused, naming the unique rule, who already holds the
      // name, and asking for a name of the rule's own
      // AND: the same rules under names of their own validate
      await expectSharedUniqueIndexNamesToBeRefused()

      // WHEN: the event desk sharing `uq_attendance` is started
      // THEN: the start is refused with the same sentence, before anything is migrated
      await expect(
        startServerWithSchema(eventDesk('uq_attendance', 'uq_attendance'))
      ).rejects.toThrow(/unique rule "uq_attendance"[\s\S]*Give the rule a name of its own/)

      // AND (control): the desk starts once each rule has a name of its own
      await startServerWithSchema(eventDesk('uq_guest_attendance', 'uq_speaker_attendance'), {
        freshDatabase: true,
      })
    }
  )

  test(
    'APP-TABLES-058: should warn about a field named created_at, updated_at or deleted_at whose type is not the engine date of that name',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a `costs` table whose second field is a date named `created_at`,
      // then a datetime named `updated_at`, then a datetime named `deleted_at`
      // WHEN: each config is checked with `sovrium validate`
      // THEN: each still validates, with a warning naming the table and the
      // field, the engine type to declare instead (`created-at`, `updated-at`,
      // `deleted-at`), asking for another name otherwise, and naming the
      // release that refuses it, 0.54.0
      // AND: the same names declared with the engine type, and `created_on`,
      // `updated_on`, `deleted_on` of the same types, validate with no warning
      await expectEngineDateFieldNamesToBeWarned()
    }
  )

  test(
    "APP-TABLES-059: should refuse a form question, an appointment end or date dependencies that write one of the record's own dates",
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a volunteer form with a question bound to the table's
      // `deleted-at` field, a booking form whose appointment ends on a datetime
      // named `deleted_at`, and shoots whose date dependencies start on a
      // datetime named `created_at`
      // WHEN: the config is checked with `sovrium validate`
      // THEN: it is refused, with one sentence per place naming it, the field
      // and the table, and saying to write a date field of the author's own
      // AND: the same places writing dates of their own validate
      await expectEngineDateWritersToBeRefused()
    }
  )

  test(
    'APP-TABLES-TABLE-VALIDATION-REGRESSION: user can complete full table validation workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      test.setTimeout(180_000)

      // Reset the public schema between server restarts so prior tables,
      // constraints, and any leftover rows do not contaminate subsequent
      // configurations or trigger false-positive validation errors.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
        ])
      }

      // ── Server 1: constraint enforcement with three constraint types ──

      await test.step('APP-TABLES-011: Reject duplicate values with unique constraint', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'table-validation-regression-1',
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text', required: true },
                { id: 2, name: 'email', type: 'email', required: true, unique: true },
                { id: 3, name: 'quantity', type: 'integer', min: 0, max: 10_000 },
              ],
              permissions: { read: 'all' },
            },
          ],
        })
        await executeQuery(
          `INSERT INTO products (title, email, quantity) VALUES ('Widget', 'a@b.example', 10)`
        )
        await expect(
          executeQuery(
            `INSERT INTO products (title, email, quantity) VALUES ('Other', 'a@b.example', 20)`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-012: Reject NULL values with NOT NULL constraint', async () => {
        await expect(
          executeQuery(
            `INSERT INTO products (title, email, quantity) VALUES (NULL, 'b@c.example', 5)`
          )
        ).rejects.toThrow(/violates not-null constraint/)
      })

      await test.step('APP-TABLES-013: Enforce CHECK constraint rejects out-of-range values', async () => {
        await expect(
          executeQuery(
            `INSERT INTO products (title, email, quantity) VALUES ('Bad', 'c@d.example', -1)`
          )
        ).rejects.toThrow(/violates check constraint/)
        await expect(
          executeQuery(
            `INSERT INTO products (title, email, quantity) VALUES ('Bad', 'd@e.example', 10001)`
          )
        ).rejects.toThrow(/violates check constraint/)
      })

      // ── Server 2: composite primary key on a fresh schema ──

      await test.step('APP-TABLES-023: PRIMARY KEY constraint spans multiple columns', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'table-validation-regression-2',
          tables: [
            {
              id: 2,
              name: 'user_tenants',
              fields: [
                { id: 1, name: 'tenant_id', type: 'integer', required: true },
                { id: 2, name: 'user_id', type: 'integer', required: true },
              ],
              primaryKey: { type: 'composite', fields: ['tenant_id', 'user_id'] },
              permissions: { read: 'all' },
            },
          ],
        })

        const pkCount = await executeQuery(
          `SELECT COUNT(*) as count FROM information_schema.key_column_usage WHERE table_name='user_tenants' AND constraint_name LIKE '%_pkey'`
        )
        expect(pkCount.rows[0]).toMatchObject({ count: '2' })
      })

      // ── Configuration validation: every invalid schema is rejected before
      //    the server can boot, so each step is independent and needs no
      //    schema reset between attempts.

      await test.step('APP-TABLES-028: Reject table name with invalid characters', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'Invalid Table!',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/invalid.*table.*name|name.*must.*match|pattern/i)
      })

      await test.step('APP-TABLES-029: Reject table name exceeding max length', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'a'.repeat(64),
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/maximum.*length.*63.*characters/i)
      })

      await test.step('APP-TABLES-030: Reject empty table name', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: '',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(
          // Effect renders constraint violations in prose ("This field is required"), so this pins
          // the message AND the offending path.
          /This field is required[\s\S]*\["tables"\]\[0\]\["name"\]/
        )
      })

      await test.step('APP-TABLES-031: Reject duplicate table IDs', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              { id: 1, name: 'users', fields: [{ id: 1, name: 'email', type: 'email' }] },
              {
                id: 1,
                name: 'products',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*table.*id|table.*id.*must.*be.*unique/i)
      })

      await test.step('APP-TABLES-032: Reject duplicate table names', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              { id: 1, name: 'users', fields: [{ id: 1, name: 'email', type: 'email' }] },
              {
                id: 2,
                name: 'users',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*table.*name|table.*name.*must.*be.*unique/i)
      })

      await test.step('APP-TABLES-033: Reject duplicate field IDs within table', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: 'email', type: 'email' },
                  { id: 1, name: 'name', type: 'single-line-text' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*field.*id|field.*id.*must.*be.*unique/i)
      })

      await test.step('APP-TABLES-034: Reject duplicate field names within table', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: 'email', type: 'email' },
                  { id: 2, name: 'email', type: 'single-line-text' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/duplicate.*field.*name|field.*name.*must.*be.*unique/i)
      })

      await test.step('APP-TABLES-035: Reject field name with invalid format', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [{ id: 1, name: '1invalid', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/invalid.*field.*name|name.*must.*match|pattern/i)
      })

      await test.step('APP-TABLES-036: Reject field name exceeding max length', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [{ id: 1, name: 'f'.repeat(64), type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/maximum.*length.*63.*characters/i)
      })

      await test.step('APP-TABLES-037: Reject invalid field type', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [{ id: 1, name: 'data', type: 'invalid-type' }],
              },
            ],
          })
        ).rejects.toThrow(/unknown.*field.*type|invalid.*type|unsupported/i)
      })

      await test.step('APP-TABLES-038: Reject integer field with min greater than max', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [{ id: 1, name: 'quantity', type: 'integer', min: 100, max: 10 }],
              },
            ],
          })
        ).rejects.toThrow(/min.*greater.*max|invalid.*range|min.*cannot.*exceed/i)
      })

      await test.step('APP-TABLES-039: Reject decimal field with min greater than max', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'price', type: 'decimal', precision: 10, min: 1000, max: 100 },
                ],
              },
            ],
          })
        ).rejects.toThrow(/min.*greater.*max|invalid.*range|min.*cannot.*exceed/i)
      })

      await test.step('APP-TABLES-040: Reject single-select field without options', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'items',
                fields: [{ id: 1, name: 'status', type: 'single-select', options: [] }],
              },
            ],
          })
        ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
      })

      await test.step('APP-TABLES-041: Reject multi-select field without options', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'items',
                fields: [{ id: 1, name: 'tags', type: 'multi-select', options: [] }],
              },
            ],
          })
        ).rejects.toThrow(/options.*required|at.*least.*one.*option|minItems/i)
      })

      await test.step('APP-TABLES-042: Reject decimal field with invalid precision', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [{ id: 1, name: 'price', type: 'decimal', precision: 0 }],
              },
            ],
          })
        ).rejects.toThrow(
          // Effect states the violated bound in prose ("Expected a value greater than 0"); this
          // pins the message and the offending field path.
          /Expected a value greater than 0[\s\S]*\["precision"\]/
        )
      })

      await test.step('APP-TABLES-043: Reject table name starting with number', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: '123_table',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/invalid.*table.*name|name.*must.*start.*letter|pattern/i)
      })

      await test.step('APP-TABLES-044: Reject reserved SQL keyword as name', async () => {
        await expect(
          startServerWithSchema({
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'select',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          })
        ).rejects.toThrow(/reserved.*keyword|invalid.*table.*name|syntax.*error/i)
      })

      // ── Story: APP-TABLES-TABLE-VALIDATION-REGRESSION-2 ──
      {
        await test.step('APP-TABLES-TABLE-VALIDATION-REGRESSION-2: developer is told when a table name or a unique constraint cannot be used — APP-TABLES-045: newline, tab, carriage return and non-breaking space are refused; a plain space is not', async () => {
          await expectTableNameWhitespaceToBePlainSpacesOnly()
        })

        await test.step('APP-TABLES-046: a unique constraint naming a missing field is refused', async () => {
          await expectUniqueEntryToNameDeclaredFields()
        })

        await test.step('APP-TABLES-047: two table names deriving one database table are refused', async () => {
          await expectDerivedTableNamesToBeDistinct()
        })
      }

      // ── Story: APP-TABLES-TABLE-VALIDATION-REGRESSION-3 ──
      {
        await test.step('APP-TABLES-TABLE-VALIDATION-REGRESSION-3: developer is told when a table or a link table would take a name already in use — APP-TABLES-048: a table deriving a name the engine serves is refused', async () => {
          await expectReservedDerivedNamesToBeRefused()
        })

        await test.step('APP-TABLES-049: a link table deriving a name already in use is refused', async () => {
          await expectLinkTableNamesToBeDistinct()
        })

        await test.step('APP-TABLES-056: a field named after a column the database keeps for its rows is refused', async () => {
          await expectRowBookkeepingFieldNamesToBeRefused()
        })

        await test.step('APP-TABLES-054: a table stored under a name the engine keeps is refused at validate and at start, on every engine', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify(northwindCrm([callNotesTable(2, 'account_userid_idx')])),
            'json'
          )
          try {
            const result = await captureCliCommand('validate', [configPath])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode, output).not.toBe(0)
            expect(output).toContain('"account_userid_idx"')
            expect(output).toContain('reserved for the engine')
            expect(output).toContain('Rename the table')
            expect(output).not.toMatch(/Warning:.*"account_userid_idx"/)
          } finally {
            await cleanupTempConfigFile(configPath)
          }
          await expect(
            startServerWithSchema(northwindCrm([callNotesTable(2, 'account_userid_idx')]), {
              freshDatabase: true,
            })
          ).rejects.toThrow(
            /"account_userid_idx"[\s\S]*reserved for the engine[\s\S]*Rename the table/
          )
        })

        await test.step("APP-TABLES-057: a unique rule whose index name another table's rule or an engine index takes is refused at validate and at start", async () => {
          await expectSharedUniqueIndexNamesToBeRefused()
          await expect(
            startServerWithSchema(eventDesk('uq_attendance', 'uq_attendance'))
          ).rejects.toThrow(/unique rule "uq_attendance"[\s\S]*Give the rule a name of its own/)
        })

        await test.step('APP-TABLES-058: a field named created_at, updated_at or deleted_at whose type is not the engine date of that name is warned about', async () => {
          await expectEngineDateFieldNamesToBeWarned()
        })

        await test.step("APP-TABLES-059: a form question, an appointment end or date dependencies writing one of the record's own dates are refused", async () => {
          await expectEngineDateWritersToBeRefused()
        })
      }
    }
  )
})
