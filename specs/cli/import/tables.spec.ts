/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { importReportSchema, type ImportReport } from '@/domain/models/import/import-report'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { buildZip } from '@/specs/fixtures/documents'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { buildXlsx, XLSX_STYLES } from '@/specs/fixtures/office'
import { readConfigText } from '@/specs/helpers/app-layout'
import { PINNED_SAMPLES, zipPinnedSample } from './_page-exports'

/**
 * E2E Tests for `sovrium import` — tables
 *
 * Source: docs/user-stories/as-developer/cli/import/tables.md
 *
 * The conversion half of the migration importer: a snapshot folder or an export
 * file in, `tables[]` entries of the operator's config out, through one mapper
 * and one committed field-type table per source. Dry run by default; every
 * refusal happens before a byte is written.
 *
 * The CSV specs carry their input inline — a CSV export is a plain file, and
 * the file IS the snapshot. The Airtable specs read a snapshot that `sovrium
 * import fetch` writes from the fake vendor server, which serves the contract
 * pinned under `scripts/baselines/import-sources/airtable/`; no spec ever calls
 * a real vendor API.
 *
 * Decision: ADR-022 amendment A14.
 */

/** The shape `startImportVendorServer()` resolves to. */
interface FakeVendor {
  readonly url: string
  readonly env: Readonly<Record<string, string>>
  readonly requests: () => readonly {
    readonly tool: string
    readonly query: Readonly<Record<string, string>>
  }[]
  readonly close: () => Promise<void>
}

const startFakeVendor = async (): Promise<FakeVendor> => {
  return startImportVendorServer()
}

/**
 * What the REAL Airtable capture holds — the `sovrium-fixture-airtable` sandbox
 * base (`airtable/2026-10-19/samples/meta-tables.real.json`, records in
 * `list-records-page-{1,2}.real.json` and `list-records-clients.real.json`).
 * The real capture is the contract: the synthetic "all types" samples are not.
 *
 * - `unlistedField`: "Attachment Summary", an `aiText` field the Airtable
 *   field-type table does not list.
 * - `translatableFormula`: "Cost" = `{Budget} * 1.2`, which re-emits over `budget`.
 * - `untranslatableFormula`: "Broken" = `ERROR()`; Sovrium formulas have no
 *   error value, so it becomes a plain field of its result type.
 * - `views`: Projects has a grid, a form and a kanban view; only the grid is
 *   shared by name with every capture, so the other kinds are asserted by kind.
 */
const AIRTABLE_FIXTURE = {
  baseId: 'appX9kQ2vLmN7',
  projects: 'projects',
  clients: 'clients',
  linkField: 'client',
  formulaField: 'cost',
  translatableFormula: { name: 'cost', references: 'budget' },
  unlistedField: { name: 'attachment_summary', sourceType: 'aiText' },
  untranslatableFormula: {
    name: 'broken',
    original: 'ERROR()',
    resultType: 'single-line-text',
  },
  gridView: 'Grid view',
  reportedViewKind: 'kanban',
} as const

/** A CRM's contact export: one column per inferred kind. */
const CONTACTS_CSV = `Full name,Email,Company size,Annual revenue,Signed up,Newsletter,Website
Inès Moreau,ines@northwind.example,240,1250000.50,2026-03-14,true,https://northwind.example
Ahmed Benali,ahmed@harbour-logistics.example,1800,9800000.00,2026-04-02,false,https://harbour-logistics.example
Clara Vogt,clara@vogt-design.example,12,310000.75,2026-05-21,true,https://vogt-design.example
`

/** The field each CSV column becomes, with the type inference gives it. */
const EXPECTED_CONTACT_FIELDS = [
  { name: 'full_name', label: 'Full name', type: 'single-line-text' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'company_size', label: 'Company size', type: 'integer' },
  { name: 'annual_revenue', label: 'Annual revenue', type: 'decimal' },
  { name: 'signed_up', label: 'Signed up', type: 'date' },
  { name: 'newsletter', label: 'Newsletter', type: 'checkbox' },
  { name: 'website', label: 'Website', type: 'url' },
] as const

/** An app that already holds one table, and a comment that must survive. */
const BASE_CONFIG = `# Northwind operations — hand-written, keep this comment
name: northwind-ops
tables:
  - id: 1
    name: companies
    fields:
      - id: 1
        name: name
        type: single-line-text
        required: true
`

/** A fresh scratch project per spec: `app.yaml`, the CSV, nothing else. */
async function project(config = BASE_CONFIG): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly csvPath: string
  readonly cleanup: () => Promise<void>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-tables-'))
  const configPath = join(dir, 'app.yaml')
  const csvPath = join(dir, 'contacts.csv')
  await writeFile(configPath, config, 'utf-8')
  await writeFile(csvPath, CONTACTS_CSV, 'utf-8')
  return { dir, configPath, csvPath, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

async function runImport(
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Record<string, string> }
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  return captureCliCommand('import', args, { cwd: options.cwd, env: options.env })
}

/** Run an import with `--json` and decode its report against the contract. */
async function expectReport(
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Record<string, string> }
): Promise<ImportReport> {
  const result = await runImport([...args, '--json'], options)
  expect(result.exitCode, result.stderr).toBe(0)
  return decodeOrThrow(importReportSchema)(JSON.parse(result.stdout))
}

/** Every file under a directory, relative, sorted — to prove nothing was written. */
async function listTree(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { recursive: true })
  return entries.map(String).toSorted()
}

const exists = async (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

/** Parse the written YAML config. */
async function readConfig(configPath: string): Promise<{
  readonly tables: readonly {
    readonly name: string
    readonly fields: readonly {
      readonly name: string
      readonly label?: string
      readonly type: string
      readonly unique?: boolean
      readonly formula?: string
    }[]
    readonly views?: readonly { readonly name: string }[]
  }[]
}> {
  return Bun.YAML.parse(await readConfigText(configPath)) as never
}

/** Fetch the pinned Airtable base from the fake vendor server into `<dir>/snapshot`. */
async function fetchAirtableSnapshot(dir: string, vendor: FakeVendor): Promise<string> {
  const out = join(dir, 'snapshot')
  const fetched = await runImport(['fetch', `airtable:${AIRTABLE_FIXTURE.baseId}`, '--out', out], {
    cwd: dir,
    env: { ...vendor.env, AIRTABLE_TOKEN: 'patEXAMPLE.not-a-real-token' },
  })
  expect(fetched.exitCode, fetched.stderr).toBe(0)
  return out
}

/**
 * A SYNTHETIC Airtable base gathering the shapes real bases break an import
 * with, one table schema, no records (CLI-IMPORT-TABLES-023):
 *
 * - a link loop: Projects.Lead → People and People.Current project → Projects;
 * - a "multiple" link (Projects.Clients ↔ Clients.Projects) with no record to
 *   infer its cardinality from;
 * - a single-select declaring "Draft" twice and one choice with no name, and
 *   another declaring no choice at all;
 * - a field name longer than the 63 characters a Sovrium name may have;
 * - a lookup (People.Project budget) feeding a formula (Budget with margin);
 * - a grid view named "Clients" on Projects, so its stored name meets the link
 *   table of Projects ↔ Clients.
 */
const AIRTABLE_EDGE_CASES = {
  tables: [
    {
      id: 'tblProjects',
      name: 'Projects',
      primaryFieldId: 'fldProjName',
      fields: [
        { id: 'fldProjName', name: 'Name', type: 'singleLineText' },
        {
          id: 'fldProjLead',
          name: 'Lead',
          type: 'multipleRecordLinks',
          options: { linkedTableId: 'tblPeople', prefersSingleRecordLink: true, isReversed: false },
        },
        { id: 'fldProjBudget', name: 'Budget', type: 'number', options: { precision: 0 } },
        {
          id: 'fldProjStage',
          name: 'Stage',
          type: 'singleSelect',
          options: {
            choices: [
              { id: 'selDraftA', name: 'Draft', color: 'blueLight2' },
              { id: 'selDraftB', name: 'Draft', color: 'greenLight2' },
              { id: 'selBlank', name: '', color: 'redLight2' },
            ],
          },
        },
        { id: 'fldProjPriority', name: 'Priority', type: 'singleSelect', options: { choices: [] } },
        {
          id: 'fldProjNote',
          name: 'Internal note written by the account team for the quarterly steering review',
          type: 'singleLineText',
        },
        {
          id: 'fldProjClients',
          name: 'Clients',
          type: 'multipleRecordLinks',
          options: {
            linkedTableId: 'tblClients',
            inverseLinkFieldId: 'fldClientProjects',
            prefersSingleRecordLink: false,
            isReversed: false,
          },
        },
      ],
      views: [
        { id: 'viwProjGrid', name: 'Grid view', type: 'grid' },
        { id: 'viwProjClients', name: 'Clients', type: 'grid' },
      ],
    },
    {
      id: 'tblPeople',
      name: 'People',
      primaryFieldId: 'fldPeopleName',
      fields: [
        { id: 'fldPeopleName', name: 'Name', type: 'singleLineText' },
        {
          id: 'fldPeopleProject',
          name: 'Current project',
          type: 'multipleRecordLinks',
          options: {
            linkedTableId: 'tblProjects',
            prefersSingleRecordLink: true,
            isReversed: false,
          },
        },
        {
          id: 'fldPeopleBudget',
          name: 'Project budget',
          type: 'multipleLookupValues',
          options: {
            isValid: true,
            recordLinkFieldId: 'fldPeopleProject',
            fieldIdInLinkedTable: 'fldProjBudget',
            result: { type: 'number', options: { precision: 0 } },
          },
        },
        {
          id: 'fldPeopleMargin',
          name: 'Budget with margin',
          type: 'formula',
          options: {
            isValid: true,
            formula: '{fldPeopleBudget} * 1.2',
            referencedFieldIds: ['fldPeopleBudget'],
            result: { type: 'number', options: { precision: 2 } },
          },
        },
      ],
      views: [{ id: 'viwPeopleGrid', name: 'Grid view', type: 'grid' }],
    },
    {
      id: 'tblClients',
      name: 'Clients',
      primaryFieldId: 'fldClientName',
      fields: [
        { id: 'fldClientName', name: 'Name', type: 'singleLineText' },
        {
          id: 'fldClientProjects',
          name: 'Projects',
          type: 'multipleRecordLinks',
          options: {
            linkedTableId: 'tblProjects',
            inverseLinkFieldId: 'fldProjClients',
            prefersSingleRecordLink: false,
            isReversed: false,
          },
        },
      ],
      views: [{ id: 'viwClientGrid', name: 'Grid view', type: 'grid' }],
    },
  ],
} as const

/**
 * A SYNTHETIC Airtable base whose formulas do day arithmetic, read a weekday
 * and find a position (CLI-IMPORT-TABLES-024). The first six translate into
 * Sovrium's portable date functions and `strpos`; the last five keep their
 * values, each for a stated reason: a month or a year has no portable
 * counterpart yet, Airtable's week number is not the ISO 8601 week, a
 * difference between two instants counts elapsed time rather than calendar
 * days, and FIND's start position has no counterpart.
 */
const AIRTABLE_DATE_FORMULAS = {
  tables: [
    {
      id: 'tblOrders',
      name: 'Orders',
      primaryFieldId: 'fldOrderRef',
      fields: [
        { id: 'fldOrderRef', name: 'Reference', type: 'singleLineText' },
        {
          id: 'fldOrdered',
          name: 'Ordered',
          type: 'date',
          options: { dateFormat: { name: 'iso' } },
        },
        {
          id: 'fldDelivered',
          name: 'Delivered',
          type: 'date',
          options: { dateFormat: { name: 'iso' } },
        },
        {
          id: 'fldPicked',
          name: 'Picked',
          type: 'dateTime',
          options: { timeZone: 'utc', dateFormat: { name: 'iso' }, timeFormat: { name: '24hour' } },
        },
        {
          id: 'fldDropped',
          name: 'Dropped',
          type: 'dateTime',
          options: { timeZone: 'utc', dateFormat: { name: 'iso' }, timeFormat: { name: '24hour' } },
        },
        ...(
          [
            [
              'fldLeadDays',
              'Lead days',
              "DATETIME_DIFF({fldDelivered}, {fldOrdered}, 'days')",
              'number',
            ],
            [
              'fldLeadWeeks',
              'Lead weeks',
              "DATETIME_DIFF({fldDelivered}, {fldOrdered}, 'weeks')",
              'number',
            ],
            ['fldRemind', 'Remind on', "DATEADD({fldOrdered}, 3, 'days')", 'date'],
            ['fldReview', 'Review on', "DATEADD({fldOrdered}, 2, 'weeks')", 'date'],
            ['fldWeekday', 'Order weekday', 'WEEKDAY({fldOrdered})', 'number'],
            ['fldDashAt', 'Dash at', "FIND('-', {fldOrderRef})", 'number'],
            [
              'fldLeadMonths',
              'Lead months',
              "DATETIME_DIFF({fldDelivered}, {fldOrdered}, 'months')",
              'number',
            ],
            ['fldRenewal', 'Renewal on', "DATEADD({fldOrdered}, 1, 'years')", 'date'],
            ['fldWeekNum', 'Order week', 'WEEKNUM({fldOrdered})', 'number'],
            [
              'fldTransit',
              'Transit days',
              "DATETIME_DIFF({fldDropped}, {fldPicked}, 'days')",
              'number',
            ],
            ['fldSecondDash', 'Second dash at', "FIND('-', {fldOrderRef}, 4)", 'number'],
          ] as const
        ).map(([id, name, formula, result]) => ({
          id,
          name,
          type: 'formula',
          options: {
            isValid: true,
            formula,
            referencedFieldIds: [...formula.matchAll(/\{(fld\w+)\}/g)].map((match) => match[1]),
            result: { type: result },
          },
        })),
      ],
      views: [{ id: 'viwOrderGrid', name: 'Grid view', type: 'grid' }],
    },
  ],
} as const

/** The fields of `AIRTABLE_DATE_FORMULAS` that translate, and what each emits. */
const TRANSLATED_DATE_FORMULAS = [
  ['lead_days', 'days_between(delivered, ordered)'],
  ['lead_weeks', 'days_between(delivered, ordered)'],
  ['remind_on', 'add_days(ordered, 3)'],
  ['review_on', 'add_days(ordered, '],
  ['order_weekday', "date_part_utc('dow', ordered)"],
  ['dash_at', "strpos(reference, '-')"],
] as const

/** The fields of `AIRTABLE_DATE_FORMULAS` that keep their values. */
const KEPT_DATE_FORMULAS = [
  'lead_months',
  'renewal_on',
  'order_week',
  'transit_days',
  'second_dash_at',
] as const

/** Write `base` as a schema-only Airtable snapshot under `<dir>/<folder>`. */
async function writeAirtableSchemaSnapshot(
  dir: string,
  folder: string,
  baseId: string,
  base: unknown
): Promise<string> {
  const out = join(dir, folder)
  const body = JSON.stringify(base)
  await mkdir(join(out, 'raw', 'meta'), { recursive: true })
  await writeFile(join(out, 'raw', 'meta', 'tables.json'), body, 'utf-8')
  const snapshot = {
    format: 'sovrium.import-snapshot',
    version: 1,
    tool: 'airtable',
    exportKind: 'api',
    fetchedAt: '2026-10-20T09:00:00.000Z',
    source: { uri: `airtable:${baseId}`, ids: [baseId] },
    domains: ['tables'],
    attachments: { downloaded: 0, skipped: 0 },
    files: [
      {
        path: 'raw/meta/tables.json',
        sha256: createHash('sha256').update(body).digest('hex'),
        bytes: Buffer.byteLength(body),
      },
    ],
    cursors: [],
  }
  await writeFile(join(out, 'snapshot.json'), JSON.stringify(snapshot), 'utf-8')
  return out
}

/** Write `AIRTABLE_EDGE_CASES` as a schema-only Airtable snapshot under `<dir>/edge-snapshot`. */
async function writeAirtableEdgeSnapshot(dir: string): Promise<string> {
  return writeAirtableSchemaSnapshot(dir, 'edge-snapshot', 'appEdgeCases01', AIRTABLE_EDGE_CASES)
}

/** CLI-IMPORT-TABLES-023: what the dry run of `AIRTABLE_EDGE_CASES` reports. */
function expectEdgeCaseFallbacks(report: ImportReport): void {
  expect(report.tables?.created.map((table) => table.name)).toEqual([
    'projects',
    'people',
    'clients',
  ])
  const field = (table: string, name: string) =>
    report.tables?.fields.find((entry) => entry.table === table && entry.field === name)

  // The loop and the record-less many link are relationships, not fallbacks
  for (const [table, name] of [
    ['projects', 'lead'],
    ['people', 'current_project'],
    ['projects', 'clients'],
    ['clients', 'projects'],
  ] as const) {
    expect(field(table, name), `${table}.${name}`).toMatchObject({
      type: 'relationship',
      outcome: 'mapped',
    })
  }

  // The duplicate and the nameless choice are each named in the degraded reason
  expect(field('projects', 'stage')).toMatchObject({ type: 'single-select', outcome: 'degraded' })
  expect(field('projects', 'stage')?.reason).toContain('no name')
  expect(field('projects', 'stage')?.reason).toContain('"Draft"')

  // A select with no choice is kept as text, and says why
  expect(field('projects', 'priority')).toMatchObject({
    type: 'single-line-text',
    outcome: 'degraded',
  })
  expect(field('projects', 'priority')?.reason).toContain('no choice')

  // The lookup and the formula reading it both map
  expect(field('people', 'project_budget')).toMatchObject({ type: 'lookup', outcome: 'mapped' })
  expect(field('people', 'budget_with_margin')).toMatchObject({
    type: 'formula',
    outcome: 'mapped',
  })

  // The long name is shortened under 63 characters, and the report names both spellings
  const longName = report.unmapped.find((entry) =>
    entry.source.startsWith('Projects.Internal note')
  )
  expect(longName?.reason).toContain('63 characters')
  expect(longName?.fallback?.length ?? 64).toBeLessThanOrEqual(63)
  expect(field('projects', longName?.fallback ?? '')).toMatchObject({ outcome: 'mapped' })

  // The view named like the link table is stored under another name, and the report says which
  expect(report.unmapped).toContainEqual(
    expect.objectContaining({
      source: 'Projects / Clients (grid)',
      kind: 'view',
      fallback: 'projects_clients_view',
    })
  )
}

/** The pinned contracts the fake vendor server and the CSV specs read. */
const IMPORT_SOURCES = resolve('scripts', 'baselines', 'import-sources')

/**
 * What the pinned Notion data source holds
 * (`notion/2025-09-03/samples/retrieve-data-source.synthetic.json`): a
 * "Projects" database with two data sources, Projects and Archive 2025, whose
 * twenty-four properties cover every type Notion's API returns. Its Client
 * relation is a `dual_property` pointing at the Clients data source (`5555…`),
 * whose synced "Projects" property relates back; the fake serves each data
 * source under its own id.
 */
const NOTION_FIXTURE = {
  uri: 'notion:7d1e2f3a-4b5c-4d6e-8f90-a1b2c3d4e5f6',
  env: { NOTION_TOKEN: 'ntn_EXAMPLE_not_a_real_token' },
  table: 'projects',
  /** Each property's field, Notion type, Sovrium type and outcome. */
  fields: [
    ['name', 'title', 'single-line-text', 'mapped'],
    ['notes', 'rich_text', 'long-text', 'degraded'],
    ['estimate', 'number', 'number', 'mapped'],
    ['priority', 'select', 'single-select', 'mapped'],
    ['tags', 'multi_select', 'multi-select', 'mapped'],
    ['status', 'status', 'status', 'mapped'],
    ['due_date', 'date_time', 'datetime', 'degraded'],
    ['owner', 'people', 'user', 'mapped'],
    ['attachments', 'files', 'multiple-attachments', 'mapped'],
    ['done', 'checkbox', 'checkbox', 'mapped'],
    ['site', 'url', 'url', 'mapped'],
    ['contact', 'email', 'email', 'mapped'],
    ['phone', 'phone_number', 'phone-number', 'mapped'],
    ['office', 'place', 'long-text', 'unmapped'],
    ['client', 'relation', 'relationship', 'mapped'],
    ['double_estimate', 'formula', 'formula', 'mapped'],
    ['task_id', 'unique_id', 'autonumber', 'degraded'],
    ['created', 'created_time', 'created-at', 'mapped'],
    ['created_by', 'created_by', 'created-by', 'degraded'],
    ['edited', 'last_edited_time', 'updated-at', 'degraded'],
    ['edited_by', 'last_edited_by', 'updated-by', 'degraded'],
    ['verification', 'verification', 'long-text', 'unmapped'],
  ],
  formula: { field: 'double_estimate', emitted: 'estimate * 2' },
  rollup: { field: 'client_budget', original: 'rollup(Client, bdgt, sum)' },
  button: 'Notify',
} as const

/**
 * What the pinned Google spreadsheet holds
 * (`google-sheets/v4-2026-10-19/samples/spreadsheet-get-grid.synthetic.json`):
 * a Contacts sheet typed by its formats and its validation, an ARR column
 * computed by a formula, a Chart sheet holding no rows, and a Deals sheet.
 */
const SHEETS_FIXTURE = {
  uri: 'sheets:1SyntheticSpreadsheetId0000000000000000000000',
  env: { GOOGLE_TOKEN: 'ya29.EXAMPLE-not-a-real-token' },
  table: 'contacts',
  fields: [
    ['plan', 'list-validation', 'single-select'],
    ['active', 'boolean', 'checkbox'],
    ['mrr', 'currency', 'currency'],
    ['discount', 'percent', 'percentage'],
    ['owner', 'email', 'email'],
    ['contract', 'url', 'url'],
  ],
  formulaColumn: 'ARR',
  chartSheet: 'Chart',
  /**
   * The Deals sheet declares a Sheets table (`tables[]`) over a 1,500-row grid.
   * The `tables[]` field names are not confirmed by a real capture (facts d12):
   * this criterion pins the column types the sample carries.
   */
  deals: {
    table: 'deals',
    fields: [
      ['amount', 'currency', 'currency'],
      ['stage', 'list-validation', 'single-select'],
      ['close_date', 'date', 'date'],
    ],
    blocks: ["'Deals'!1:1000", "'Deals'!1001:1500"],
  },
} as const

/**
 * What the pinned Webflow site holds (`webflow-cms/v2-2026-10-19/samples/`):
 * a Guide Entries collection typed by the Data API. The fake serves that one
 * collection for every collection id.
 */
const WEBFLOW_FIXTURE = {
  uri: 'webflow:580e63e98c9a982ac9b8b741',
  env: { WEBFLOW_TOKEN: 'wf_spec_0123456789abcdef' },
  table: 'guide_entries',
  fields: [
    ['entry_title', 'PlainText', 'single-line-text'],
    ['entry_html', 'RichText', 'rich-text'],
    ['illustration_image', 'Image', 'single-attachment'],
    ['demonstration_video', 'VideoLink', 'url'],
    ['importance_level', 'Number', 'number'],
    ['is_essential', 'Switch', 'checkbox'],
    ['first_mentioned', 'DateTime', 'datetime'],
    ['hull_color', 'Color', 'color'],
    ['item_type', 'Option', 'single-select'],
    ['guide_file', 'File', 'single-attachment'],
    ['contributor_email', 'Email', 'email'],
    ['emergency_contact', 'Phone', 'phone-number'],
  ],
  references: { single: 'related_entry', multi: 'mentioned_in_entries' },
  collectionCsv: join(
    IMPORT_SOURCES,
    'webflow-cms',
    'v2-2026-10-19',
    'samples',
    'collection-export.synthetic.csv'
  ),
} as const

/** A real Zapier Tables download (`zapier-tables/2026-10-19/samples/table-export.real.csv`). */
const ZAPIER_TABLES_CSV = join(
  IMPORT_SOURCES,
  'zapier-tables',
  '2026-10-19',
  'samples',
  'table-export.real.csv'
)

/** Fetch a source URI from the fake vendor server into `<dir>/<folder>`. */
async function fetchSnapshot(
  dir: string,
  vendor: FakeVendor,
  source: { readonly uri: string; readonly env: Readonly<Record<string, string>> },
  folder = 'snapshot'
): Promise<string> {
  const { uri, env } = source
  const out = join(dir, folder)
  const fetched = await runImport(['fetch', uri, '--out', out], {
    cwd: dir,
    env: { ...vendor.env, ...env },
  })
  expect(fetched.exitCode, fetched.stderr).toBe(0)
  return out
}

/** The report's field rows of one table, by field name. */
// ─── XML, OpenDocument and Excel 97 files (DEC-1484) ────────────────────────

/** Workshop registrations as XML: the row's id as an attribute, a company only on the second row. */
const REGISTRATIONS_XML = `<?xml version="1.0" encoding="UTF-8"?>
<registrations>
  <registration id="r-101"><attendee>Ana Lopes</attendee><email>ana@lopes.example</email><seats>2</seats><registered_on>2026-11-02</registered_on></registration>
  <registration id="r-102"><attendee>Bruno Petit</attendee><email>bruno@petit.example</email><seats>1</seats><registered_on>2026-11-03</registered_on><company>Scierie du Hainaut</company></registration>
</registrations>
`

const ODS_NS =
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3"'

const odsText = (text: string) =>
  `<table:table-cell office:value-type="string"><text:p>${text}</text:p></table:table-cell>`

/** Two expenses: a date cell, a euro currency cell, and one category cell repeated over two columns' worth of rows. */
const EXPENSES_ODS_ROWS = [
  `<table:table-row>${odsText('Description')}${odsText('Spent on')}${odsText('Amount')}${odsText('Category')}</table:table-row>`,
  `<table:table-row>${odsText('Train to Lyon')}<table:table-cell office:value-type="date" office:date-value="2026-10-14"><text:p>14/10/2026</text:p></table:table-cell><table:table-cell office:value-type="currency" office:currency="EUR" office:value="89.5"><text:p>89,50 €</text:p></table:table-cell>${odsText('Travel')}</table:table-row>`,
  `<table:table-row>${odsText('Taxi to the station')}<table:table-cell office:value-type="date" office:date-value="2026-10-16"><text:p>16/10/2026</text:p></table:table-cell><table:table-cell office:value-type="currency" office:currency="EUR" office:value="23.1"><text:p>23,10 €</text:p></table:table-cell>${odsText('Travel')}</table:table-row>`,
]

/** What LibreOffice writes after the data: empty columns and rows repeated to the sheet's edge. */
const PADDING_XML =
  '<table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>'

/** Filled cells repeated to twenty million: 200,000 rows of 100 numbers. */
const BOMB_XML =
  '<table:table-row table:number-rows-repeated="200000"><table:table-cell table:number-columns-repeated="100" office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell></table:table-row>'

/** An OpenDocument spreadsheet: the mimetype first, then the manifest and one sheet. */
const buildOds = (rows: readonly string[], trailer = ''): Buffer =>
  buildZip({
    mimetype: 'application/vnd.oasis.opendocument.spreadsheet',
    'META-INF/manifest.xml':
      '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>',
    'content.xml': `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${ODS_NS}><office:body><office:spreadsheet><table:table table:name="Expenses">${rows.join('')}${trailer}</table:table></office:spreadsheet></office:body></office:document-content>`,
  })

/**
 * A stand-in for LibreOffice: it records its arguments, then writes the
 * suppliers workbook as `<outdir>/<stem>.xlsx`, as `soffice --convert-to xlsx`
 * does.
 */
async function standInSoffice(
  dir: string
): Promise<{ readonly path: string; readonly log: string }> {
  const workbook = join(dir, 'converted-suppliers.xlsx')
  await writeFile(
    workbook,
    buildXlsx([
      {
        name: 'Suppliers',
        rows: [
          [{ value: 'Supplier' }, { value: 'City' }],
          [{ value: 'Scierie du Hainaut' }, { value: 'Mons' }],
          [{ value: 'Quincaillerie Morel' }, { value: 'Lille' }],
        ],
      },
    ])
  )
  const log = join(dir, 'soffice-call.log')
  const path = join(dir, 'soffice')
  await writeFile(
    path,
    `#!/bin/sh
echo "$*" > "${log}"
outdir=""
prev=""
last=""
for arg in "$@"; do
  if [ "$prev" = "--outdir" ]; then outdir="$arg"; fi
  prev="$arg"
  last="$arg"
done
stem=$(basename "$last")
stem="\${stem%.*}"
cp "${workbook}" "$outdir/$stem.xlsx"
`,
    { mode: 0o755 }
  )
  return { path, log }
}

const fieldsOf = (report: ImportReport, table: string) =>
  new Map(
    (report.tables?.fields ?? [])
      .filter((field) => field.table === table)
      .map((field) => [field.field, field] as const)
  )

// ─── Criterion bodies of the XML, OpenDocument and Excel 97 import, shared by the @spec tests and the regression ─

async function expectXmlImported() {
  // GIVEN: a workshop registrations export as XML, an attribute and four child elements per row
  const { dir, configPath, cleanup } = await project()
  try {
    const xmlPath = join(dir, 'registrations.xml')
    await writeFile(xmlPath, REGISTRATIONS_XML, 'utf-8')

    // WHEN: it is imported and written
    const report = await expectReport([xmlPath, '--config', configPath, '--write'], {
      cwd: dir,
    })

    // THEN: one table named after the file, read as XML
    expect(report.source).toMatchObject({ tool: 'xml' })
    expect(report.tables?.created.map((table) => table.name)).toEqual(['registrations'])

    // AND: its columns in the order first met, typed from their values
    const fields = fieldsOf(report, 'registrations')
    expect([...fields.keys()]).toEqual([
      'attendee',
      'email',
      'seats',
      'registered_on',
      'company',
      'source_id',
    ])
    expect(fields.get('email')).toMatchObject({ type: 'email' })
    expect(fields.get('seats')).toMatchObject({ type: 'integer' })
    expect(fields.get('registered_on')).toMatchObject({ type: 'date' })

    // AND: the table is in the config, beside the one already there
    const config = await readConfig(configPath)
    expect(config.tables.map((table) => table.name)).toEqual(['companies', 'registrations'])
  } finally {
    await cleanup()
  }
}

async function expectXmlDoctypeRefused() {
  // GIVEN: two XML exports, one declaring an external entity, one an empty DOCTYPE
  const { dir, configPath, cleanup } = await project()
  try {
    const entity = join(dir, 'with-entity.xml')
    await writeFile(
      entity,
      '<?xml version="1.0"?>\n<!DOCTYPE contacts [<!ENTITY secret SYSTEM "file:///etc/passwd">]>\n<contacts><contact><name>&secret;</name></contact></contacts>\n',
      'utf-8'
    )
    const bare = join(dir, 'with-doctype.xml')
    await writeFile(
      bare,
      '<?xml version="1.0"?>\n<!DOCTYPE contacts>\n<contacts><contact><name>Ana</name></contact></contacts>\n',
      'utf-8'
    )
    const before = await readFile(configPath, 'utf-8')

    for (const file of [entity, bare]) {
      // WHEN: it is imported and written
      const refused = await runImport([file, '--config', configPath, '--write'], { cwd: dir })

      // THEN: it is refused naming the file and the DOCTYPE
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain(file.split('/').at(-1)!)
      expect(refused.stderr).toContain('DOCTYPE')
      expect(refused.stderr).not.toContain('root:')
    }

    // AND: the config is untouched and no seed was written
    expect(await readFile(configPath, 'utf-8')).toBe(before)
    expect(await exists(join(dir, 'seed'))).toBe(false)
  } finally {
    await cleanup()
  }
}

async function expectOdsImported() {
  // GIVEN: an expenses sheet saved by LibreOffice, a date, a euro amount and a repeated cell
  const { dir, configPath, cleanup } = await project()
  try {
    const odsPath = join(dir, 'expenses.ods')
    await writeFile(odsPath, buildOds(EXPENSES_ODS_ROWS))

    // WHEN: it is imported and written, with no office engine in the environment
    const report = await expectReport([odsPath, '--config', configPath, '--write'], {
      cwd: dir,
      env: { OFFICE_PROVIDER: '' },
    })

    // THEN: one table, read as ODS, its fields from the first row
    expect(report.source).toMatchObject({ tool: 'ods' })
    const fields = fieldsOf(report, 'expenses')
    expect([...fields.keys()]).toEqual([
      'description',
      'spent_on',
      'amount',
      'category',
      'source_id',
    ])
    expect(fields.get('spent_on')).toMatchObject({ type: 'date' })
    expect(fields.get('amount')).toMatchObject({ type: 'currency' })

    // AND: the currency is the cell's, the euro
    const config = Bun.YAML.parse(await readConfigText(configPath)) as {
      readonly tables: readonly {
        readonly name: string
        readonly fields: readonly { readonly name: string; readonly currency?: string }[]
      }[]
    }
    const amount = config.tables
      .find((table) => table.name === 'expenses')
      ?.fields.find((field) => field.name === 'amount')
    expect(amount?.currency).toBe('EUR')

    // AND: the repeated category cell gave both rows their value
    const seed = await readFile(join(dir, 'seed', 'import', 'expenses.yaml'), 'utf-8')
    expect(seed.match(/category: Travel/g)).toHaveLength(2)
  } finally {
    await cleanup()
  }
}

async function expectOdsPaddingAndBomb() {
  // GIVEN: a sheet whose rows end in a million empty repeated cells, followed by a million empty rows
  const { dir, configPath, cleanup } = await project()
  try {
    const padded = join(dir, 'padded.ods')
    await writeFile(padded, buildOds(EXPENSES_ODS_ROWS, PADDING_XML))

    // WHEN: it is imported
    const report = await expectReport([padded, '--config', configPath], { cwd: dir })

    // THEN: only the real columns and rows are read
    expect([...fieldsOf(report, 'padded').keys()]).toEqual([
      'description',
      'spent_on',
      'amount',
      'category',
      'source_id',
    ])
    expect(report.data?.tables).toEqual([expect.objectContaining({ table: 'padded', records: 2 })])

    // GIVEN: a sheet whose filled cells repeat to twenty million
    const bomb = join(dir, 'bomb.ods')
    await writeFile(bomb, buildOds(EXPENSES_ODS_ROWS, BOMB_XML))
    const before = await readFile(configPath, 'utf-8')

    // WHEN: it is imported and written
    const refused = await runImport([bomb, '--config', configPath, '--write'], { cwd: dir })

    // THEN: it is refused naming the file, and nothing is written
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr).toContain('bomb.ods')
    expect(await readFile(configPath, 'utf-8')).toBe(before)
  } finally {
    await cleanup()
  }
}

async function expectXlsConverted() {
  // GIVEN: an old .xls workbook, and a LibreOffice stand-in that records its call and answers an xlsx
  const { dir, configPath, cleanup } = await project()
  try {
    const xlsPath = join(dir, 'suppliers.xls')
    await writeFile(xlsPath, Buffer.from('D0CF11E0A1B11AE1', 'hex'))
    const soffice = await standInSoffice(dir)

    // WHEN: it is imported and written with LibreOffice named
    const report = await expectReport([xlsPath, '--config', configPath, '--write'], {
      cwd: dir,
      env: { OFFICE_PROVIDER: 'soffice', OFFICE_SOFFICE_PATH: soffice.path },
    })

    // THEN: LibreOffice was asked for an xlsx of the file
    const call = await readFile(soffice.log, 'utf-8')
    expect(call).toContain('--headless')
    expect(call).toContain('--convert-to xlsx')
    // The workbook reaches LibreOffice under a name of the engine's own, never the one it was given
    expect(call).toMatch(/\S+\.xls(\s|$)/)
    expect(call).not.toContain('suppliers.xls')

    // AND: the converted sheet became a table read as an XLS source
    expect(report.source).toMatchObject({ tool: 'xls' })
    expect([...fieldsOf(report, 'suppliers').keys()]).toEqual(['supplier', 'city', 'source_id'])

    // AND: the scratch directory LibreOffice wrote into is gone
    const outdir = /--outdir (\S+)/.exec(call)?.[1] ?? ''
    expect(outdir).not.toBe('')
    expect(await exists(outdir)).toBe(false)
  } finally {
    await cleanup()
  }
}

/** A workbook as a person keeps it: the first sheet is imported, two others are not, one is blank. */
const QUOTES_AND_NOTES = {
  quotes: [
    ['Quote', 'Amount'],
    ['Q-0147', '1200'],
  ],
  notes: [['Call the printer back']],
}

const odsRowsOf = (rows: readonly (readonly string[])[]): string =>
  rows
    .map(
      (row) =>
        `<table:table-row>${row
          .map(
            (cell) =>
              `<table:table-cell office:value-type="string"><text:p>${cell}</text:p></table:table-cell>`
          )
          .join('')}</table:table-row>`
    )
    .join('')

/** Further sheets of an OpenDocument file, written after the first one's rows. */
const OTHER_ODS_SHEETS =
  `</table:table><table:table table:name="Quotes">${odsRowsOf(QUOTES_AND_NOTES.quotes)}` +
  `</table:table><table:table table:name="Notes 2026">${odsRowsOf(QUOTES_AND_NOTES.notes)}` +
  '</table:table><table:table table:name="Blank">'

/** What the report says of one sheet that was left out. */
const leftSheet = (name: string) => ({
  domain: 'tables',
  source: name,
  kind: 'other',
  reason: `The sheet "${name}" was not imported: only the first sheet of a file is. Save it as a file of its own, then import that file.`,
})

async function expectOtherSheetsNamed() {
  const { dir, configPath, cleanup } = await project()
  try {
    // GIVEN: the same workbook as Excel and as LibreOffice save it: expenses, then quotes,
    // notes, and a sheet nobody wrote in
    const cells = (row: readonly string[]) => row.map((value) => ({ value }))
    const excel = join(dir, 'office-excel.xlsx')
    await writeFile(
      excel,
      buildXlsx([
        { name: 'Expenses', rows: [cells(['Description']), cells(['Train to Lyon'])] },
        { name: 'Quotes', rows: QUOTES_AND_NOTES.quotes.map(cells) },
        { name: 'Notes 2026', rows: QUOTES_AND_NOTES.notes.map(cells) },
        { name: 'Blank', rows: [] },
      ])
    )
    const libre = join(dir, 'office-libre.ods')
    await writeFile(libre, buildOds(EXPENSES_ODS_ROWS, OTHER_ODS_SHEETS))

    for (const file of [excel, libre]) {
      // WHEN: it is imported
      const report = await expectReport([file, '--config', configPath], { cwd: dir })

      // THEN: the first sheet is the one table, and the report names each other sheet that
      // holds something, with how to bring it in, and not the blank one
      expect(report.tables?.created, file).toHaveLength(1)
      const others = report.unmapped.filter(({ kind }) => kind === 'other')
      expect(others, file).toEqual([leftSheet('Quotes'), leftSheet('Notes 2026')])

      // AND: the printed summary says the same
      const printed = await runImport([file, '--config', configPath], { cwd: dir })
      expect(printed.stdout, file).toContain(leftSheet('Quotes').reason)
      expect(printed.stdout, file).toContain(leftSheet('Notes 2026').reason)
      expect(printed.stdout, file).not.toContain('Blank')
    }
  } finally {
    await cleanup()
  }
}

async function expectTakenNameSaid() {
  // GIVEN: an app with a contacts table, and a file named contacts.csv
  const { dir, configPath, csvPath, cleanup } = await project(
    `${BASE_CONFIG}  - id: 2\n    name: contacts\n    fields:\n      - id: 1\n        name: email\n        type: email\n`
  )
  try {
    const before = await readFile(configPath, 'utf-8')

    // WHEN: a person imports it
    const refused = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })

    // THEN: she reads which table is in the way and that renaming her file is enough
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr).toContain('already has a table named "contacts"')
    expect(refused.stderr).toContain('rename the file')
    expect(refused.stderr).toContain('--prefix')

    // WHEN: a program imports it
    const answered = await runImport([csvPath, '--config', configPath, '--write', '--json'], {
      cwd: dir,
    })

    // THEN: it reads the reason and the name, and can tell it from a file nobody can read
    expect(answered.exitCode).toBe(1)
    expect(JSON.parse(answered.stdout)).toEqual({
      refused: { reason: 'name-taken', kind: 'table', names: ['contacts'] },
    })
    expect(await readFile(configPath, 'utf-8')).toBe(before)

    // WHEN: the file is renamed, as told
    const renamed = join(dir, 'my-contacts.csv')
    await writeFile(renamed, await readFile(csvPath, 'utf-8'), 'utf-8')

    // THEN: it comes in, beside the table that was there
    const report = await expectReport([renamed, '--config', configPath, '--write'], { cwd: dir })
    expect(report.tables?.created.map((table) => table.name)).toEqual(['my_contacts'])
  } finally {
    await cleanup()
  }
}

async function expectXlsWithoutSofficeRefused() {
  // GIVEN: an old .xls workbook
  const { dir, configPath, cleanup } = await project()
  try {
    const xlsPath = join(dir, 'suppliers.xls')
    await writeFile(xlsPath, Buffer.from('D0CF11E0A1B11AE1', 'hex'))
    const before = await readFile(configPath, 'utf-8')

    for (const env of [
      { OFFICE_PROVIDER: '', OFFICE_URL: '' },
      { OFFICE_PROVIDER: 'gotenberg', OFFICE_URL: 'http://127.0.0.1:9' },
    ]) {
      // WHEN: it is imported and written
      const refused = await runImport([xlsPath, '--config', configPath, '--write'], {
        cwd: dir,
        env,
      })

      // THEN: it is refused naming the setting it needs
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain('OFFICE_PROVIDER=soffice')
      expect(refused.stderr).toContain('suppliers.xls')
    }

    // AND: nothing was written
    expect(await readFile(configPath, 'utf-8')).toBe(before)
    expect(await exists(join(dir, 'seed'))).toBe(false)
  } finally {
    await cleanup()
  }
}

// ─── The size of an imported sheet, counted before it grows (DEC-1485) ─────

/** `count` string cells named `c0`, `c1`, … in one OpenDocument row. */
const odsHeaderRow = (count: number): string =>
  `<table:table-row>${Array.from({ length: count }, (_, n) => odsText(`c${String(n)}`)).join('')}</table:table-row>`

/** One XML row holding `count` distinct child elements, `c0` to `c<count-1>`. */
const xmlWideRow = (count: number): string =>
  `<row>${Array.from({ length: count }, (_, n) => `<c${String(n)}>1</c${String(n)}>`).join('')}</row>`

/** An XML export: `narrowRows` rows of one column, then one row `wideRow` columns wide. */
const xmlWithWideRow = (narrowRows: number, wideRow: number): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<rows>${'<row><c0>1</c0></row>'.repeat(narrowRows)}${xmlWideRow(wideRow)}</rows>\n`

/** A refusal that names the file and the cell limit, and left the project as it was. */
async function expectSizeRefusal(
  file: string,
  limit: RegExp,
  project: { readonly dir: string; readonly configPath: string; readonly before: string }
) {
  // WHEN: it is imported
  const refused = await runImport([file, '--config', project.configPath], { cwd: project.dir })

  // THEN: it is refused naming the file and the limit
  expect(refused.exitCode, refused.stdout).toBe(1)
  expect(refused.stderr).toContain(file.split('/').at(-1)!)
  expect(refused.stderr).toMatch(limit)

  // AND: nothing is written
  expect(await readFile(project.configPath, 'utf-8')).toBe(project.before)
  expect(await exists(join(project.dir, 'seed'))).toBe(false)
}

async function expectOdsRowsTimesWidestRefused() {
  // GIVEN: a sheet 1,000 columns wide in its header over 10,001 rows of one filled cell: 10,002,000 cells once padded
  const { dir, configPath, cleanup } = await project()
  try {
    const wide = join(dir, 'wide-header.ods')
    await writeFile(
      wide,
      buildOds([
        odsHeaderRow(1000),
        `<table:table-row table:number-rows-repeated="10001">${odsText('x')}</table:table-row>`,
      ])
    )
    const before = await readFile(configPath, 'utf-8')

    // WHEN / THEN: it is refused naming the file and the cell limit, and nothing is written
    await expectSizeRefusal(wide, /10[,\s]?000[,\s]?000 cells/, { dir, configPath, before })

    // AND: the same header over 9,000 rows imports (control)
    const fits = join(dir, 'fits.ods')
    await writeFile(
      fits,
      buildOds([
        odsHeaderRow(1000),
        `<table:table-row table:number-rows-repeated="9000">${odsText('x')}</table:table-row>`,
      ])
    )
    const report = await expectReport([fits, '--config', configPath], { cwd: dir })
    expect(report.data?.tables).toEqual([expect.objectContaining({ table: 'fits', records: 9000 })])
  } finally {
    await cleanup()
  }
}

async function expectXmlRowsTimesColumnsRefused() {
  // GIVEN: 10,001 rows of one element and one row of 1,000 distinct elements: 10,002,000 cells once padded
  const { dir, configPath, cleanup } = await project()
  try {
    const union = join(dir, 'union.xml')
    await writeFile(union, xmlWithWideRow(10_001, 1000), 'utf-8')
    const before = await readFile(configPath, 'utf-8')

    // WHEN / THEN: it is refused naming the file and the cell limit, and nothing is written
    await expectSizeRefusal(union, /10[,\s]?000[,\s]?000 cells/, { dir, configPath, before })

    // AND: 9,000 such rows import (control)
    const fits = join(dir, 'fits.xml')
    await writeFile(fits, xmlWithWideRow(9000, 1000), 'utf-8')
    const report = await expectReport([fits, '--config', configPath], { cwd: dir })
    expect(report.data?.tables).toEqual([expect.objectContaining({ table: 'fits', records: 9001 })])
  } finally {
    await cleanup()
  }
}

async function expectTooWideRefused() {
  // GIVEN: an OpenDocument sheet and an XML file, each with a row of 1,001 columns over two rows
  const { dir, configPath, cleanup } = await project()
  try {
    const sheet = join(dir, 'too-wide.ods')
    await writeFile(
      sheet,
      buildOds([
        odsHeaderRow(1001),
        odsHeaderRow(1001),
        `<table:table-row>${odsText('x')}</table:table-row>`,
      ])
    )
    const xml = join(dir, 'too-wide.xml')
    await writeFile(xml, xmlWithWideRow(2, 1001), 'utf-8')
    const before = await readFile(configPath, 'utf-8')

    for (const file of [sheet, xml]) {
      // WHEN: it is imported and written
      const refused = await runImport([file, '--config', configPath, '--write'], { cwd: dir })

      // THEN: it is refused naming the file and the column limit
      expect(refused.exitCode, refused.stdout).toBe(1)
      expect(refused.stderr).toContain(file.split('/').at(-1)!)
      expect(refused.stderr).toMatch(/1[,\s]?000 columns/)
    }

    // AND: nothing is written
    expect(await readFile(configPath, 'utf-8')).toBe(before)
    expect(await exists(join(dir, 'seed'))).toBe(false)
  } finally {
    await cleanup()
  }
}

async function expectImpossibleMomentsAsText() {
  // GIVEN: a reception desk's export: one column of clean arrival times, one
  // whose last badge was printed in the year zero, one whose last visitor departed at 25:00
  const { dir, configPath, cleanup } = await project()
  try {
    const csvPath = join(dir, 'visits.csv')
    await writeFile(
      csvPath,
      `Visitor,Arrived,Badge printed,Departed
Inès Moreau,2026-03-01 10:00,2026-03-01 10:02,2026-03-01 11:30
Hugo Martin,2026-03-02 11:30,2026-03-02 11:31,2026-03-02 12:15
Malik Diop,2026-03-03 09:15,0000-01-01 10:00,2026-03-01 25:00
`,
      'utf-8'
    )

    // WHEN: the CSV is imported with --write
    const result = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })
    expect(result.exitCode, result.stderr).toBe(0)

    // THEN: the clean column is a date and time
    const config = await readConfig(configPath)
    const visits = config.tables.find((table) => table.name === 'visits')
    const typeOf = (name: string) => visits?.fields.find((field) => field.name === name)?.type
    expect(typeOf('arrived')).toBe('datetime')

    // AND: the two columns holding a moment that does not exist are text
    expect(typeOf('badge_printed')).toBe('single-line-text')
    expect(typeOf('departed')).toBe('single-line-text')

    // AND: their values reach the seed as exported: the year zero never becomes 2000
    const seed = Bun.YAML.parse(
      await readFile(join(dir, 'seed', 'import', 'visits.yaml'), 'utf-8')
    ) as { records: { fields: Record<string, unknown> }[] }
    const malik = seed.records.find((record) => record.fields.visitor === 'Malik Diop')
    expect(String(malik?.fields.badge_printed)).toBe('0000-01-01 10:00')
    expect(String(malik?.fields.departed)).toBe('2026-03-01 25:00')
  } finally {
    await cleanup()
  }
}

async function expectYearZeroDaysAsText() {
  // GIVEN: an association's member list: a clean column of joining days, and a
  // birth-date column where the old membership tool wrote 0000-01-01 for "unknown"
  const { dir, configPath, cleanup } = await project()
  try {
    const csvPath = join(dir, 'members.csv')
    await writeFile(
      csvPath,
      `Member,Joined,Born
Claire Fontaine,2024-09-14,1987-05-02
Yanis Belkacem,2025-01-20,0000-01-01
Sofia Lindqvist,2025-06-03,1992-11-28
`,
      'utf-8'
    )

    // WHEN: the CSV is imported with --write
    const result = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })
    expect(result.exitCode, result.stderr).toBe(0)

    // THEN: the clean column is a date
    const config = await readConfig(configPath)
    const members = config.tables.find((table) => table.name === 'members')
    const typeOf = (name: string) => members?.fields.find((field) => field.name === name)?.type
    expect(typeOf('joined')).toBe('date')

    // AND: the column holding a day of the year zero, which no date field accepts, is text
    expect(typeOf('born')).toBe('single-line-text')

    // AND: its values reach the seed as exported, the year zero included
    const seed = Bun.YAML.parse(
      await readFile(join(dir, 'seed', 'import', 'members.yaml'), 'utf-8')
    ) as { records: { fields: Record<string, unknown> }[] }
    const yanis = seed.records.find((record) => record.fields.member === 'Yanis Belkacem')
    expect(String(yanis?.fields.born)).toBe('0000-01-01')
    const claire = seed.records.find((record) => record.fields.member === 'Claire Fontaine')
    expect(String(claire?.fields.born)).toBe('1987-05-02')
  } finally {
    await cleanup()
  }
}

async function expectLooseMomentSpellingsAsDatetime() {
  // GIVEN: a booking export whose check-in times were written by three tools:
  // a space before the zone, lowercase t and z, a trailing space after the value
  const { dir, configPath, cleanup } = await project()
  try {
    const csvPath = join(dir, 'bookings.csv')
    await writeFile(
      csvPath,
      `Guest,Checked in
Inès Moreau,2026-03-01T15:00 Z
Hugo Martin,2026-03-02t16:30:00z
Malik Diop,"2026-03-03 14:15:00+01:00 "
`,
      'utf-8'
    )

    // WHEN: the CSV is imported with --write
    const result = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })
    expect(result.exitCode, result.stderr).toBe(0)

    // THEN: the column is a date and time, since the field keeps every one of these values
    const config = await readConfig(configPath)
    const bookings = config.tables.find((table) => table.name === 'bookings')
    expect(bookings?.fields.find((field) => field.name === 'checked_in')?.type).toBe('datetime')

    // AND: the guest column stays text (control)
    expect(bookings?.fields.find((field) => field.name === 'guest')?.type).toBe('single-line-text')
  } finally {
    await cleanup()
  }
}

async function expectImpossibleClocksAsText() {
  // GIVEN: a shop list: a column of real closing times, 24:00 among them, and a
  // last-order column where someone typed 10:61 and 25:00
  const { dir, configPath, cleanup } = await project()
  try {
    const csvPath = join(dir, 'shops.csv')
    await writeFile(
      csvPath,
      `Shop,Closes,Last order
Bakery,19:00,18:30
Late-night grocer,24:00,23:45
Cobbler,18:00,10:61
Night bakery,06:00,25:00
`,
      'utf-8'
    )

    // WHEN: the CSV is imported with --write
    const result = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })
    expect(result.exitCode, result.stderr).toBe(0)

    // THEN: the column of real times, 24:00 included, is a time
    const config = await readConfig(configPath)
    const shops = config.tables.find((table) => table.name === 'shops')
    const typeOf = (name: string) => shops?.fields.find((field) => field.name === name)?.type
    expect(typeOf('closes')).toBe('time')

    // AND: the column holding clocks that name no time of day is text
    expect(typeOf('last_order')).toBe('single-line-text')

    // AND: its values reach the seed as exported
    const seed = Bun.YAML.parse(
      await readFile(join(dir, 'seed', 'import', 'shops.yaml'), 'utf-8')
    ) as { records: { fields: Record<string, unknown> }[] }
    const nightBakery = seed.records.find((record) => record.fields.shop === 'Night bakery')
    expect(String(nightBakery?.fields.last_order)).toBe('25:00')
  } finally {
    await cleanup()
  }
}

async function expectRefusedValueNamed() {
  // GIVEN: a reception desk's export: arrival times are all real, the badge
  // column holds one moment of the year zero on its third row
  const { dir, configPath, cleanup } = await project()
  try {
    const csvPath = join(dir, 'visits.csv')
    await writeFile(
      csvPath,
      `Visitor,Arrived,Badge printed
Inès Moreau,2026-03-01 10:00,2026-03-01 10:02
Hugo Martin,2026-03-02 11:30,2026-03-02 11:31
Malik Diop,2026-03-03 09:15,0000-01-01 10:00
`,
      'utf-8'
    )

    // WHEN: the CSV is converted in a dry run, as JSON and for a person
    const report = await expectReport([csvPath, '--config', configPath], { cwd: dir })
    const printed = await runImport([csvPath, '--config', configPath], { cwd: dir })
    expect(printed.exitCode, printed.stderr).toBe(0)

    // THEN: the report names the badge column, the type it would have had,
    // and its first refused value with the row it is on
    const notes = report.unmapped.map((entry) => JSON.stringify(entry))
    const badgeNote = notes.find((note) => note.includes('badge_printed'))
    expect(badgeNote, notes.join('\n')).toBeDefined()
    expect(badgeNote).toContain('0000-01-01 10:00')
    expect(badgeNote).toContain('row-3')
    expect(badgeNote).toMatch(/date and time|datetime|date-time/i)

    // AND: the printed summary says the same, for a person reading the terminal
    expect(printed.stdout).toContain('badge_printed')
    expect(printed.stdout).toContain('0000-01-01 10:00')

    // AND: the clean arrival column and the visitor column get no such note (control)
    expect(
      notes.some((note) => note.includes('"arrived"') || note.includes('visits.arrived'))
    ).toBe(false)
    expect(notes.some((note) => note.includes('visitor'))).toBe(false)
  } finally {
    await cleanup()
  }
}

async function expectDurationHintForLongClock() {
  // GIVEN: a freelancer's timesheet: hours spent per task, one task over a day
  // and a half, and a column of start times where someone typed 10:61
  const { dir, configPath, cleanup } = await project()
  try {
    const csvPath = join(dir, 'timesheet.csv')
    await writeFile(
      csvPath,
      `Task,Spent,Started,Break
Logo sketches,1:30,9:00,0:15
Client call,2:45,14:30,0:30
Brand guidelines,36:00,10:61,0:45
`,
      'utf-8'
    )

    // WHEN: the CSV is converted in a dry run, as JSON and for a person
    const report = await expectReport([csvPath, '--config', configPath], { cwd: dir })
    const printed = await runImport([csvPath, '--config', configPath], { cwd: dir })
    expect(printed.exitCode, printed.stderr).toBe(0)

    // THEN: the spent column is named with 36:00 on row-3, and its note says
    // what to do if the column holds durations: type the field `duration`
    const notes = report.unmapped.map((entry) => JSON.stringify(entry))
    const spentNote = notes.find((note) => note.includes('spent'))
    expect(spentNote, notes.join('\n')).toBeDefined()
    expect(spentNote).toContain('36:00')
    expect(spentNote).toContain('row-3')
    expect(spentNote).toContain('duration')

    // AND: the printed summary gives the same advice
    const spentLine = printed.stdout.split('\n').find((line) => line.includes('36:00'))
    expect(spentLine, printed.stdout).toBeDefined()
    expect(spentLine).toContain('duration')

    // AND: 10:61 is no duration either, so the started column's note does not suggest one (control)
    const startedNote = notes.find((note) => note.includes('started'))
    expect(startedNote, notes.join('\n')).toBeDefined()
    expect(startedNote).toContain('10:61')
    expect(startedNote).not.toContain('duration')

    // AND: a column whose every value is a real time of day stays a time, however
    // short its values, and gets no note (control)
    expect(fieldsOf(report, 'timesheet').get('break')?.type).toBe('time')
    expect(notes.some((note) => note.includes('break'))).toBe(false)
  } finally {
    await cleanup()
  }
}

/** The one table of the apps below, as an import must leave it. */
const COMPANIES_TABLE = {
  id: 1,
  name: 'companies',
  fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
}

const COMPANIES_ON_ONE_LINE =
  '{ id: 1, name: companies, fields: [{ id: 1, name: name, type: single-line-text, required: true }] }'

const HAND_WRITTEN = '# Northwind operations, hand-written: keep this comment'

/** One app, in the layouts YAML allows and the engine starts. */
const APP_LAYOUTS: Readonly<Record<string, string>> = {
  'the list on one line': `${HAND_WRITTEN}\nname: northwind-ops\ntables: [${COMPANIES_ON_ONE_LINE}]\n`,
  'the list in brackets over several lines': `name: northwind-ops
tables: [
  ${HAND_WRITTEN}
  ${COMPANIES_ON_ONE_LINE},
]
`,
  'the whole file on one line': `${HAND_WRITTEN}\n{ name: northwind-ops, tables: [${COMPANIES_ON_ONE_LINE}] }\n`,
  'JSON in a YAML file': `${HAND_WRITTEN}\n${JSON.stringify(
    { name: 'northwind-ops', tables: [COMPANIES_TABLE] },
    undefined,
    2
  )}\n`,
  'the key in quotes': `${HAND_WRITTEN}\nname: northwind-ops\n"tables":\n  - ${COMPANIES_ON_ONE_LINE}\n`,
  'Windows line endings': BASE_CONFIG.replace(/^#.*$/m, HAND_WRITTEN).replaceAll('\n', '\r\n'),
}

/** CLI-IMPORT-TABLES-042 */
async function expectEveryLayoutImportedInto() {
  for (const [layout, config] of Object.entries(APP_LAYOUTS)) {
    await test.step(layout, async () => {
      // GIVEN: an app the engine accepts, its tables written in that layout
      const { dir, configPath, csvPath, cleanup } = await project(config)
      try {
        const valid = await captureCliCommand('validate', [configPath], { cwd: dir })
        expect(valid.exitCode, valid.stderr).toBe(0)

        // WHEN: a contacts export is imported into it
        const result = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: the app has its table as it was, and the imported one after it
        const app = await readConfig(configPath)
        expect(app).toMatchObject({ name: 'northwind-ops' })
        expect(app.tables.map((table) => table.name)).toEqual(['companies', 'contacts'])
        expect(app.tables[0]).toEqual(COMPANIES_TABLE)

        // THEN: the comment is kept, and so are the line endings
        const written = await readFile(configPath, 'utf-8')
        expect(written).toContain(HAND_WRITTEN)
        const lines = written.split('\n').slice(0, -1)
        expect(new Set(lines.map((line) => line.endsWith('\r')))).toEqual(
          new Set([config.includes('\r\n')])
        )

        // THEN: the app still validates
        const after = await captureCliCommand('validate', [configPath], { cwd: dir })
        expect(after.exitCode, after.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    })
  }
}

async function expectFromValuesListed() {
  // GIVEN: the registrations XML saved as .txt, and a stray binary file
  const { dir, configPath, cleanup } = await project()
  try {
    const textPath = join(dir, 'registrations-export.txt')
    await writeFile(textPath, REGISTRATIONS_XML, 'utf-8')
    const stray = join(dir, 'notes.bin')
    await writeFile(stray, Buffer.from([0, 1, 2, 3]))

    // WHEN: the stray file is imported
    const refused = await runImport([stray, '--config', configPath], { cwd: dir })

    // THEN: the refusal lists xml, ods and xls among the --from values
    expect(refused.exitCode).toBe(1)
    for (const tool of ['xml', 'ods', 'xls']) expect(refused.stderr).toContain(tool)

    // WHEN: the .txt is imported with --from xml
    const forced = await expectReport([textPath, '--config', configPath, '--from', 'xml'], {
      cwd: dir,
    })

    // THEN: it is read as XML, chosen by the flag
    expect(forced.source).toMatchObject({ tool: 'xml', forced: true })

    // AND: the same file named .xml is detected without the flag
    const xmlPath = join(dir, 'registrations.xml')
    await writeFile(xmlPath, REGISTRATIONS_XML, 'utf-8')
    const detected = await expectReport([xmlPath, '--config', configPath], { cwd: dir })
    expect(detected.source).toMatchObject({ tool: 'xml', forced: false })
  } finally {
    await cleanup()
  }
}

test.describe('US-CLI-IMPORT-TABLES: sovrium import — tables', () => {
  test(
    'CLI-IMPORT-TABLES-001: A CSV dry run reports the table it would create with inferred field types and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config holds one table, and a contacts CSV export
      const { dir, configPath, csvPath, cleanup } = await project()
      try {
        const before = await listTree(dir)
        const configBefore = await readFile(configPath, 'utf-8')

        // WHEN: the CSV is imported with no --write
        const report = await expectReport([csvPath, '--config', configPath], { cwd: dir })

        // THEN: the report names the table and every inferred field type
        expect(report.source.tool).toBe('csv')
        expect(report.written).toBeUndefined()
        expect(report.tables?.created).toEqual([
          { name: 'contacts', source: 'contacts', fields: EXPECTED_CONTACT_FIELDS.length + 1 },
        ])
        expect(
          report.tables?.fields
            .filter((field) => field.field !== 'source_id')
            .map((field) => ({ field: field.field, type: field.type }))
        ).toEqual(EXPECTED_CONTACT_FIELDS.map(({ name, type }) => ({ field: name, type })))

        // AND: nothing on disk changed
        expect(await listTree(dir)).toEqual(before)
        expect(await readFile(configPath, 'utf-8')).toBe(configBefore)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-002: Writing a CSV into a YAML config adds a valid table with a unique source_id field and keeps the rest of the file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project with a hand-written config and a contacts CSV
      const { dir, configPath, csvPath, cleanup } = await project()
      try {
        // WHEN: the CSV is imported with --write
        const result = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })
        expect(result.exitCode, result.stderr).toBe(0)

        // THEN: the config holds the new table beside the old one, its comment intact
        const text = await readFile(configPath, 'utf-8')
        expect(text).toContain('# Northwind operations — hand-written, keep this comment')
        const config = await readConfig(configPath)
        expect(config.tables.map((table) => table.name)).toEqual(['companies', 'contacts'])

        // AND: each column is a labelled field of its inferred type, plus a unique source_id
        const contacts = config.tables.find((table) => table.name === 'contacts')
        expect(
          contacts?.fields
            .filter((field) => field.name !== 'source_id')
            .map(({ name, label, type }) => ({ name, label, type }))
        ).toEqual(EXPECTED_CONTACT_FIELDS.map((field) => ({ ...field })))
        expect(contacts?.fields.find((field) => field.name === 'source_id')).toMatchObject({
          type: 'single-line-text',
          unique: true,
        })

        // AND: the written config passes `sovrium validate`
        const validated = await captureCliCommand('validate', [configPath], { cwd: dir })
        expect(validated.exitCode, validated.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-036: should infer a CSV column holding a date and time that names no real moment as text, its values written to the seed exactly as exported, never moved to another moment',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectImpossibleMomentsAsText)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectImpossibleMomentsAsText()
    }
  )

  test(
    'CLI-IMPORT-TABLES-003: Passing write and dry-run together is refused, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project and a contacts CSV
      const { dir, configPath, csvPath, cleanup } = await project()
      try {
        const before = await listTree(dir)

        // WHEN: both --write and --dry-run are passed
        const result = await runImport([csvPath, '--config', configPath, '--write', '--dry-run'], {
          cwd: dir,
        })

        // THEN: the command refuses, naming both flags, and writes nothing
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('--write')
        expect(result.stderr).toContain('--dry-run')
        expect(await listTree(dir)).toEqual(before)

        // AND (positive control): either flag alone is accepted
        const dryRun = await runImport([csvPath, '--config', configPath, '--dry-run'], { cwd: dir })
        expect(dryRun.exitCode, dryRun.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-004: An input matching no source is refused naming the accepted from values, and the from flag settles it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a stray package.json, and the contacts export saved with a .txt extension
      const { dir, configPath, cleanup } = await project()
      try {
        const strayPath = join(dir, 'package.json')
        await writeFile(strayPath, '{"name":"northwind-ops","version":"1.0.0"}\n', 'utf-8')
        const textPath = join(dir, 'contacts-export.txt')
        await writeFile(textPath, CONTACTS_CSV, 'utf-8')

        // WHEN: the stray file is imported
        const refused = await runImport([strayPath, '--config', configPath], { cwd: dir })

        // THEN: it is refused, naming the accepted --from values
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('--from')
        for (const tool of ['airtable', 'csv', 'n8n', 'make', 'typeform'])
          expect(refused.stderr).toContain(tool)

        // WHEN: the .txt export is imported with --from csv
        const report = await expectReport([textPath, '--config', configPath, '--from', 'csv'], {
          cwd: dir,
        })

        // THEN: it is read as CSV, and the report says --from chose it
        expect(report.source).toMatchObject({ tool: 'csv', forced: true })
        expect(report.tables?.created.map((table) => table.name)).toEqual(['contacts_export'])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-005: A table whose name the config already holds is refused, and a prefix imports it under a new name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config that already holds a `contacts` table
      const { dir, configPath, csvPath, cleanup } = await project(
        `${BASE_CONFIG}  - id: 2\n    name: contacts\n    fields:\n      - id: 1\n        name: email\n        type: email\n`
      )
      try {
        const configBefore = await readFile(configPath, 'utf-8')

        // WHEN: contacts.csv is written into it
        const refused = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })

        // THEN: it is refused, naming the table and --prefix, and the config is untouched
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('contacts')
        expect(refused.stderr).toContain('--prefix')
        expect(await readFile(configPath, 'utf-8')).toBe(configBefore)

        // WHEN: the same import runs with --prefix crm_
        const prefixed = await runImport(
          [csvPath, '--config', configPath, '--write', '--prefix', 'crm_'],
          { cwd: dir }
        )
        expect(prefixed.exitCode, prefixed.stderr).toBe(0)

        // THEN: the table lands as crm_contacts and the existing contacts table is unchanged
        const config = await readConfig(configPath)
        expect(config.tables.map((table) => table.name)).toEqual([
          'companies',
          'contacts',
          'crm_contacts',
        ])
        expect(config.tables.find((table) => table.name === 'contacts')?.fields).toEqual([
          { id: 1, name: 'email', type: 'email' },
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-006: Writing for a TypeScript config leaves it untouched and writes a table sidecar plus the lines to paste',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a TypeScript config
      const { dir, csvPath, cleanup } = await project()
      try {
        const tsPath = join(dir, 'app.ts')
        const tsSource = `export default {\n  name: 'northwind-ops',\n  tables: [],\n}\n`
        await writeFile(tsPath, tsSource, 'utf-8')

        // WHEN: the CSV is written for it
        const report = await expectReport([csvPath, '--config', tsPath, '--write'], { cwd: dir })

        // THEN: app.ts is byte-for-byte unchanged
        expect(await readFile(tsPath, 'utf-8')).toBe(tsSource)

        // AND: a sidecar holds the table, and the report gives the lines to paste
        expect(report.written?.sidecars).toEqual(['tables/contacts.table.json'])
        const sidecar = JSON.parse(
          await readFile(join(dir, 'tables', 'contacts.table.json'), 'utf-8')
        ) as { readonly name: string; readonly fields: readonly { readonly name: string }[] }
        expect(sidecar.name).toBe('contacts')
        expect(sidecar.fields.map((field) => field.name)).toContain('source_id')
        expect(report.written?.importLines).toContain(
          "import contacts from './tables/contacts.table.json'"
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-007: An Airtable snapshot maps each field through the Airtable table and keeps an unlisted field type as long text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Airtable base, fetched from the fake vendor server, for an
      // app with accounts (without them a collaborator has no account to name and is kept as text)
      const { dir, configPath, cleanup } = await project(
        BASE_CONFIG.replace(
          'tables:\n',
          'auth:\n  strategies:\n    - type: emailAndPassword\ntables:\n'
        )
      )
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(dir, vendor)

        // WHEN: the snapshot is converted (dry run)
        const report = await expectReport([snapshot, '--config', configPath], { cwd: dir })

        // THEN: link, currency, select and collaborator fields map to their Sovrium types
        const fieldsOf = (table: string) =>
          new Map(
            (report.tables?.fields ?? [])
              .filter((field) => field.table === table)
              .map((field) => [field.field, field] as const)
          )
        const projects = fieldsOf(AIRTABLE_FIXTURE.projects)
        expect(projects.get('client')).toMatchObject({ type: 'relationship', outcome: 'mapped' })
        expect(projects.get('budget')).toMatchObject({ type: 'currency', outcome: 'mapped' })
        expect(projects.get('status')).toMatchObject({ type: 'single-select', outcome: 'mapped' })
        expect(projects.get('owner')).toMatchObject({ type: 'user', outcome: 'mapped' })
        expect(projects.get('brief')).toMatchObject({ type: 'rich-text', outcome: 'degraded' })

        // AND: the field type the table does not list is kept as long text and reported
        const { name, sourceType } = AIRTABLE_FIXTURE.unlistedField
        expect(projects.get(name)).toMatchObject({
          sourceType,
          type: 'long-text',
          outcome: 'unmapped',
        })
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ domain: 'tables', kind: 'field-type', fallback: 'long-text' })
        )
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-008: An Airtable formula that does not translate becomes a field of its last values and a TODO quoting the formula',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the real Airtable base: Cost = {Budget} * 1.2 translates, Broken = ERROR() does not
      const { dir, configPath, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(dir, vendor)

        // WHEN: the snapshot is written into the config
        const report = await expectReport([snapshot, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: the translatable formula becomes a Sovrium formula field
        const config = await readConfig(configPath)
        const projects = config.tables.find((table) => table.name === AIRTABLE_FIXTURE.projects)
        const cost = projects?.fields.find((field) => field.name === AIRTABLE_FIXTURE.formulaField)
        expect(cost?.type).toBe('formula')
        expect(cost?.formula).toContain(AIRTABLE_FIXTURE.translatableFormula.references)

        // AND: the untranslatable one is a plain field holding values, and a TODO quotes it
        const { name, original, resultType } = AIRTABLE_FIXTURE.untranslatableFormula
        const broken = projects?.fields.find((field) => field.name === name)
        expect(broken?.type).toBe(resultType)
        expect(report.todo).toContainEqual(
          expect.objectContaining({
            domain: 'tables',
            target: `tables.${AIRTABLE_FIXTURE.projects}.fields.${name}`,
            original,
          })
        )
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-009: A grid view becomes a table view and every other view kind is reported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot whose Projects table has a grid, a form and a kanban view
      const { dir, configPath, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchAirtableSnapshot(dir, vendor)

        // WHEN: the snapshot is converted (dry run)
        const report = await expectReport([snapshot, '--config', configPath], { cwd: dir })

        // THEN: the grid view is mapped, and the kanban view is reported by its kind
        const views = (report.tables?.views ?? []).filter(
          (view) => view.table === AIRTABLE_FIXTURE.projects
        )
        expect(views).toContainEqual(
          expect.objectContaining({ view: AIRTABLE_FIXTURE.gridView, outcome: 'mapped' })
        )
        expect(views).toContainEqual(
          expect.objectContaining({ kind: AIRTABLE_FIXTURE.reportedViewKind, outcome: 'reported' })
        )
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ domain: 'tables', kind: 'view' })
        )
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-010: The JSON report decodes against the import report contract and two dry runs print identical bytes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project and a contacts CSV
      const { dir, configPath, csvPath, cleanup } = await project()
      try {
        // WHEN: the same dry run runs twice, and once more with --report
        const first = await runImport([csvPath, '--config', configPath, '--json'], { cwd: dir })
        const second = await runImport([csvPath, '--config', configPath, '--json'], { cwd: dir })
        const reportPath = join(dir, 'import-report.json')
        const saved = await runImport(
          [csvPath, '--config', configPath, '--json', '--report', reportPath],
          { cwd: dir }
        )

        // THEN: every run decodes against the contract
        for (const run of [first, second, saved]) {
          expect(run.exitCode, run.stderr).toBe(0)
          expect(() => decodeOrThrow(importReportSchema)(JSON.parse(run.stdout))).not.toThrow()
        }

        // AND: the two dry runs are byte-identical, and the saved report is the printed one
        expect(second.stdout).toBe(first.stdout)
        expect(JSON.parse(await readFile(reportPath, 'utf-8'))).toEqual(JSON.parse(first.stdout))
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-011: A Notion workspace export routes its pages to the page converter and lists them in the report pages section',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Notion workspace export ZIP, packed at test time from the
      // HTML export sample pinned unpacked under
      // `scripts/baselines/design-system-adapters/notion/2026-10-19/export-sample/html/`
      const { dir, configPath, cleanup } = await project()
      try {
        const notionExport = await zipPinnedSample(
          PINNED_SAMPLES.notionHtml,
          dir,
          'workspace-export.zip'
        )

        // WHEN: the export is imported (dry run)
        const report = await expectReport([notionExport, '--config', configPath], { cwd: dir })

        // THEN: the report carries a pages section written by the page converter
        expect(report.source.tool).toBe('notion')
        expect(report.pages).toBeDefined()

        // AND: a dry run still writes nothing
        expect(report.written).toBeUndefined()
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-012: A config that would fail validation is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config already invalid — a field of a type that does not exist
      const invalid = BASE_CONFIG.replace('type: single-line-text', 'type: spreadsheet-cell')
      const { dir, configPath, csvPath, cleanup } = await project(invalid)
      try {
        const before = await listTree(dir)

        // WHEN: the CSV is written into it
        const result = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })

        // THEN: it is refused with the validation finding, and nothing is written
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('spreadsheet-cell')
        expect(await listTree(dir)).toEqual(before)
        expect(await readFile(configPath, 'utf-8')).toBe(invalid)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-013: A Zite database snapshot becomes one table per Zite table, and a Zite field type the table does not list is kept as long text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Zite database, fetched from the fake vendor server
      const { dir, configPath, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const snapshot = join(dir, 'zite-snapshot')
        const fetched = await runImport(['fetch', 'zite:db_northwind_ops', '--out', snapshot], {
          cwd: dir,
          env: { ...vendor.env, ZITE_TOKEN: 'zite_spec_key_7d3f0b9a2c41e8' },
        })
        expect(fetched.exitCode, fetched.stderr).toBe(0)

        // WHEN: the snapshot is written into the config
        const report = await expectReport([snapshot, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: the report names Zite, and every table it created is in the config with source_id
        expect(report.source.tool).toBe('zite')
        const created = report.tables?.created ?? []
        expect(created.length).toBeGreaterThan(0)
        const config = await readConfig(configPath)
        for (const table of created) {
          const written = config.tables.find((candidate) => candidate.name === table.name)
          expect(written?.fields).toContainEqual(
            expect.objectContaining({ name: 'source_id', type: 'single-line-text', unique: true })
          )
        }

        // AND: every field is reported, and one kept as text is reported as unmapped long text
        const fields = report.tables?.fields ?? []
        expect(fields.length).toBeGreaterThan(0)
        for (const field of fields.filter((candidate) => candidate.outcome === 'unmapped')) {
          expect(field.type).toBe('long-text')
        }
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-014: A Notion snapshot maps every property type through the Notion table, translates its formula and reports what it cannot read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Notion database, for an app with accounts
      const { dir, configPath, cleanup } = await project(
        BASE_CONFIG.replace(
          'tables:\n',
          'auth:\n  strategies:\n    - type: emailAndPassword\ntables:\n'
        )
      )
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(dir, vendor, NOTION_FIXTURE)

        // WHEN: the snapshot is written into the config
        const report = await expectReport([snapshot, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: each property becomes the field its row of the Notion table names
        expect(report.source.tool).toBe('notion')
        const fields = fieldsOf(report, NOTION_FIXTURE.table)
        for (const [field, sourceType, type, outcome] of NOTION_FIXTURE.fields) {
          expect(fields.get(field), field).toMatchObject({ sourceType, type, outcome })
        }

        // AND: the formula is translated from the Notion dialect into a Sovrium formula
        const projects = (await readConfig(configPath)).tables.find(
          (table) => table.name === NOTION_FIXTURE.table
        )
        const formula = projects?.fields.find(
          (field) => field.name === NOTION_FIXTURE.formula.field
        )
        expect(formula).toMatchObject({ type: 'formula', formula: NOTION_FIXTURE.formula.emitted })

        // AND: a place and a verification are kept as text and reported
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ domain: 'tables', source: 'Projects.Office (place)' })
        )
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            domain: 'tables',
            source: 'Projects.Verification (verification)',
          })
        )

        // AND: the button, the views and the automations are reported as not imported, each
        // reason either a fact of Notion's API or a statement of what the import does
        expect(report.tables?.neverImportable).toContainEqual(
          expect.objectContaining({
            what: `Notion buttons in Projects: "${NOTION_FIXTURE.button}"`,
            reason: expect.stringContaining("Notion's API does not return a button's actions"),
          })
        )
        expect(report.tables?.neverImportable).toContainEqual(
          expect.objectContaining({
            what: 'Notion database views',
            reason: expect.stringContaining('The import does not read Notion database views'),
          })
        )
        expect(report.automations?.neverImportable).toContainEqual(
          expect.objectContaining({
            what: 'Notion automations',
            reason: expect.stringContaining("Notion's API does not return database automations"),
          })
        )
        expect(JSON.stringify(report.automations?.neverImportable)).not.toMatch(/export|MCP/)

        // AND: printed as text, the same lines read "not imported", never a permanent verdict
        const textConfig = join(dir, 'notion-text-preview.yaml')
        await writeFile(
          textConfig,
          BASE_CONFIG.replace(
            'tables:\n',
            'auth:\n  strategies:\n    - type: emailAndPassword\ntables:\n'
          ),
          'utf-8'
        )
        const printed = await runImport([snapshot, '--config', textConfig], { cwd: dir })
        expect(printed.exitCode, printed.stderr).toBe(0)
        expect(printed.stdout).toContain('not imported: Notion automations')
        expect(printed.stdout).not.toContain('never importable')

        // AND: the written config validates
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-015: A two-way Notion relation becomes one relationship read from both sides, and a rollup through it keeps its aggregation',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the Notion database whose Client relation is a dual_property
      // pointing at a Clients data source with a synced "Projects" property
      const { dir, configPath, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(dir, vendor, NOTION_FIXTURE)

        // WHEN: the snapshot is written into the config
        const report = await expectReport([snapshot, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: Projects.Client and Clients.Projects are one relationship, each naming the other
        const config = await readConfig(configPath)
        const fieldOf = (table: string, field: string) =>
          config.tables
            .find((candidate) => candidate.name === table)
            ?.fields.find((candidate) => candidate.name === field) as
            Record<string, unknown> | undefined
        expect(fieldOf('projects', 'client')).toMatchObject({
          type: 'relationship',
          relatedTable: 'clients',
          reciprocalField: 'projects',
        })
        expect(fieldOf('clients', 'projects')).toMatchObject({
          type: 'relationship',
          relatedTable: 'projects',
          reciprocalField: 'client',
        })

        // AND: the rollup over the paired relation keeps its sum, and no TODO quotes it
        expect(fieldOf('projects', NOTION_FIXTURE.rollup.field)).toMatchObject({
          type: 'rollup',
          relationshipField: 'client',
          relatedField: 'budget',
          aggregation: 'SUM',
        })
        expect(report.todo).not.toContainEqual(
          expect.objectContaining({ original: NOTION_FIXTURE.rollup.original })
        )
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-016: A Google Sheets snapshot is typed from its number formats and dropdowns, and its formula columns keep their last values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned spreadsheet: a Contacts sheet and a Chart sheet
      const { dir, configPath, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(dir, vendor, SHEETS_FIXTURE)

        // WHEN: the snapshot is converted (dry run)
        const report = await expectReport([snapshot, '--config', configPath], { cwd: dir })

        // THEN: one table is created per sheet holding rows
        expect(report.source.tool).toBe('google-sheets')
        expect(report.tables?.created.map((table) => table.name)).toEqual([
          SHEETS_FIXTURE.table,
          SHEETS_FIXTURE.deals.table,
        ])

        // AND: a dropdown is a select, and a currency, percent or checkbox format types its column
        const fields = fieldsOf(report, SHEETS_FIXTURE.table)
        for (const [field, sourceType, type] of SHEETS_FIXTURE.fields) {
          expect(fields.get(field), field).toMatchObject({ sourceType, type, outcome: 'mapped' })
        }

        // AND: the formula column keeps the values the sheet computed, and the report names it
        expect(report.tables?.neverImportable).toContainEqual(
          expect.objectContaining({
            what: `Formulas in Contacts: "${SHEETS_FIXTURE.formulaColumn}"`,
            reason: expect.stringContaining('keeps the value the sheet last computed'),
          })
        )
        expect(fields.get('arr')?.type).not.toBe('formula')

        // AND: the chart sheet holds no rows and is reported, not imported
        expect(report.tables?.neverImportable).toContainEqual(
          expect.objectContaining({ what: `Sheet "${SHEETS_FIXTURE.chartSheet}"` })
        )

        // AND: a sheet declaring a table takes the column types it declares
        const deals = fieldsOf(report, SHEETS_FIXTURE.deals.table)
        for (const [field, sourceType, type] of SHEETS_FIXTURE.deals.fields) {
          expect(deals.get(field), field).toMatchObject({ sourceType, type, outcome: 'mapped' })
        }

        // AND: the 1,500-row Deals grid was read a block of 1,000 rows at a time
        const ranges = vendor
          .requests()
          .filter((request) => request.tool === 'google-sheets')
          .map((request) => request.query.ranges)
        for (const block of SHEETS_FIXTURE.deals.blocks) expect(ranges).toContain(block)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-017: A Webflow CMS snapshot maps each collection field through the Webflow table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Webflow site, read through the Data API
      const { dir, configPath, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(dir, vendor, WEBFLOW_FIXTURE)

        // WHEN: the snapshot is written into the config
        const report = await expectReport([snapshot, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: every collection field keeps the type the Data API declared
        expect(report.source.tool).toBe('webflow')
        const fields = fieldsOf(report, WEBFLOW_FIXTURE.table)
        for (const [field, sourceType, type] of WEBFLOW_FIXTURE.fields) {
          expect(fields.get(field), field).toMatchObject({ sourceType, type, outcome: 'mapped' })
        }

        // AND: the table is written with its source_id, and the config validates
        const table = (await readConfig(configPath)).tables.find(
          (candidate) => candidate.name === WEBFLOW_FIXTURE.table
        )
        expect(table?.fields).toContainEqual(
          expect.objectContaining({ name: 'source_id', unique: true })
        )
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-018: A Webflow Reference or MultiReference field becomes a relationship to the collection it names',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of a Webflow site whose Guide Entries reference a second collection
      const { dir, configPath, cleanup } = await project()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchSnapshot(dir, vendor, WEBFLOW_FIXTURE)

        // WHEN: the snapshot is converted (dry run)
        const report = await expectReport([snapshot, '--config', configPath], { cwd: dir })

        // THEN: a Reference is a many-to-one relationship and a MultiReference a many-to-many one
        const fields = fieldsOf(report, WEBFLOW_FIXTURE.table)
        expect(fields.get(WEBFLOW_FIXTURE.references.single)).toMatchObject({
          sourceType: 'Reference',
          type: 'relationship',
          outcome: 'mapped',
        })
        expect(fields.get(WEBFLOW_FIXTURE.references.multi)).toMatchObject({
          sourceType: 'MultiReference',
          type: 'relationship',
          outcome: 'mapped',
        })
        expect(report.unmapped).not.toContainEqual(
          expect.objectContaining({ source: expect.stringContaining('(Reference)') })
        )
      } finally {
        await vendor.close()
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-019: A Webflow collection CSV is typed from its values, and the report says its references are kept as text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a collection CSV exported from the Webflow designer, the offline fallback
      const { dir, configPath, cleanup } = await project()
      try {
        const csvPath = join(dir, 'guide-entries.csv')
        await writeFile(csvPath, await readFile(WEBFLOW_FIXTURE.collectionCsv))

        // WHEN: it is converted (dry run)
        const report = await expectReport([csvPath, '--config', configPath], { cwd: dir })

        // THEN: the export is detected as Webflow, keyed by its Item ID, its system columns dropped
        expect(report.source.tool).toBe('webflow')
        expect(report.data?.tables[0]).toMatchObject({
          table: 'guide_entries',
          identity: 'source-id',
        })
        const fields = fieldsOf(report, 'guide_entries')
        for (const system of ['collection_id', 'locale_id', 'item_id']) {
          expect(fields.has(system), system).toBe(false)
        }
        expect(fields.get('is_essential')).toMatchObject({
          sourceType: 'boolean',
          type: 'checkbox',
        })

        // AND: the report says the types were inferred and the references are text, not links
        expect(fields.get(WEBFLOW_FIXTURE.references.single)?.type).toBe('single-line-text')
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            source: 'guide-entries (Webflow collection CSV)',
            fallback: 'inferred types',
          })
        )
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ source: 'guide-entries references', fallback: 'text' })
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-020: A Zapier Tables download is keyed by its record id, its dates read month first, and its linked records reported as display text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a real Zapier Tables CSV download, with its tables_* system columns
      const { dir, configPath, cleanup } = await project()
      try {
        const csvPath = join(dir, 'customers.csv')
        await writeFile(csvPath, await readFile(ZAPIER_TABLES_CSV))

        // WHEN: it is written
        const report = await expectReport([csvPath, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: the export is detected as Zapier Tables, and its system columns become no field
        expect(report.source.tool).toBe('zapier-tables')
        const fields = fieldsOf(report, 'customers')
        for (const system of ['tables_record_id', 'tables_created_at', 'tables_updated_at']) {
          expect(fields.has(system), system).toBe(false)
        }

        // AND: each record is keyed by its Zapier record id, and "10/01/26" reads as 1 October 2026
        const seed = Bun.YAML.parse(
          await readFile(join(dir, 'seed', 'import', 'customers.yaml'), 'utf-8')
        ) as {
          readonly records: readonly {
            readonly key: string
            readonly fields: Record<string, unknown>
          }[]
        }
        expect(seed.records[0]?.key).toBe('01M5B6T7Z28TREMX4S45H2ANJQ')
        expect(fields.get('signed_up')).toMatchObject({ type: 'date' })
        expect(String(seed.records[0]?.fields.signed_up)).toContain('2026-10-01')
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ source: 'customers.Signed up', fallback: 'date' })
        )

        // AND: the report says linked records are their display text, and hidden fields are absent
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ source: 'customers linked records', fallback: 'display text' })
        )
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ source: 'customers hidden fields and filtered records' })
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-021: A source field named after a column the engine writes itself is renamed source_ followed by its name, and the report says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an orders export carrying its own "Created at" and "Updated by" columns
      const { dir, configPath, cleanup } = await project()
      try {
        const csvPath = join(dir, 'shipments.csv')
        await writeFile(
          csvPath,
          'Reference,Customer,Created at,Updated by\nSHP-1001,Northwind,2026-03-14,Inès Moreau\nSHP-1002,Harbour Logistics,2026-04-02,Ahmed Benali\n',
          'utf-8'
        )

        // WHEN: it is written
        const report = await expectReport([csvPath, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: both columns keep their values under source_created_at and source_updated_by
        const fields = fieldsOf(report, 'shipments')
        expect(fields.get('source_created_at')).toMatchObject({ type: 'date' })
        expect(fields.get('source_updated_by')).toMatchObject({ type: 'single-line-text' })
        expect(fields.has('created_at')).toBe(false)
        expect(fields.has('updated_by')).toBe(false)

        // AND: the report names each rename and the engine column it avoids
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            domain: 'tables',
            source: 'shipments.Created at (date)',
            fallback: 'source_created_at',
            reason: expect.stringContaining('"created_at" is a column Sovrium writes itself'),
          })
        )
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            source: 'shipments.Updated by (text)',
            fallback: 'source_updated_by',
          })
        )

        // AND: the seeded values are the source's, and the config validates
        const seed = await readFile(join(dir, 'seed', 'import', 'shipments.yaml'), 'utf-8')
        expect(seed).toContain('source_updated_by: Inès Moreau')
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-022: A table or field name that is a reserved SQL keyword gains a _table or _field suffix',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an export named order.csv, with Key and Group columns
      const { dir, configPath, cleanup } = await project()
      try {
        const csvPath = join(dir, 'order.csv')
        await writeFile(
          csvPath,
          'Reference,Key,Group\nORD-1001,priority,wholesale\nORD-1002,standard,retail\n',
          'utf-8'
        )

        // WHEN: it is written
        const report = await expectReport([csvPath, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: the table is order_table, and the keyword columns are key_field and group_field
        expect(report.tables?.created).toEqual([
          expect.objectContaining({ name: 'order_table', source: 'order' }),
        ])
        const table = (await readConfig(configPath)).tables.find(
          (candidate) => candidate.name === 'order_table'
        )
        expect(table?.fields.map((field) => field.name)).toEqual([
          'reference',
          'key_field',
          'group_field',
          'source_id',
        ])
        expect(table?.fields.find((field) => field.name === 'key_field')?.label).toBe('Key')

        // AND: the seed file follows the new names, and the config validates
        expect(await exists(join(dir, 'seed', 'import', 'order_table.yaml'))).toBe(true)
        expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-023: An Airtable base with a link loop, a record-less many link, broken selects, an over-long name, a lookup feeding a formula and a view named like a link table validates in a dry run, and the report names each fallback',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a synthetic Airtable snapshot gathering those shapes, and a config holding none of them
      const { dir, configPath, cleanup } = await project()
      try {
        const snapshot = await writeAirtableEdgeSnapshot(dir)
        const before = await readFile(configPath, 'utf-8')

        // WHEN: it is previewed
        const report = await expectReport([snapshot, '--config', configPath], { cwd: dir })

        // THEN: the migrated app validated (a refusal exits non-zero), the config is untouched,
        // and every shape that needed a fallback is named in the report
        expect(report.source.tool).toBe('airtable')
        expect(await readFile(configPath, 'utf-8')).toBe(before)
        expectEdgeCaseFallbacks(report)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-TABLES-024: An Airtable formula counting or adding days or weeks between dates, reading a weekday or finding a position translates into the portable date functions, and one counting months, years, Airtable weeks or the time between two instants keeps its values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a synthetic Airtable base whose formulas do day arithmetic, read
      // a weekday and find a position — and five that have no portable meaning
      const { dir, configPath, cleanup } = await project()
      try {
        const snapshot = await writeAirtableSchemaSnapshot(
          dir,
          'date-formulas-snapshot',
          'appDateFormulas1',
          AIRTABLE_DATE_FORMULAS
        )

        // WHEN: the snapshot is written into the config (a config that would
        // not validate is refused before anything is written)
        const report = await expectReport([snapshot, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: each translatable formula is a Sovrium formula over the
        // portable function, and the report says it was mapped
        const config = await readConfig(configPath)
        const orders = config.tables.find((table) => table.name === 'orders')
        const fieldNamed = (name: string) => orders?.fields.find((field) => field.name === name)
        const reported = (name: string) =>
          report.tables?.fields.find((entry) => entry.table === 'orders' && entry.field === name)
        for (const [name, emitted] of TRANSLATED_DATE_FORMULAS) {
          expect(fieldNamed(name)?.type, name).toBe('formula')
          expect(fieldNamed(name)?.formula, name).toContain(emitted)
          expect(reported(name), name).toMatchObject({ type: 'formula', outcome: 'mapped' })
        }
        // AND: weeks are whole weeks of days, as Airtable truncates them
        expect(fieldNamed('lead_weeks')?.formula).toContain('/ 7')

        // AND: the others keep their values, and a TODO quotes each formula
        for (const name of KEPT_DATE_FORMULAS) {
          expect(fieldNamed(name)?.type, name).not.toBe('formula')
          expect(report.todo, name).toContainEqual(
            expect.objectContaining({ domain: 'tables', target: `tables.orders.fields.${name}` })
          )
        }
      } finally {
        await cleanup()
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) ONE test for the file. Each step mirrors its
  // @spec.
  // ==========================================================================
  test(
    'CLI-IMPORT-TABLES-025: An Excel workbook types a column of dates as date, not datetime, and a column of euro amounts as a euro currency',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an expense workbook saved by Excel, its dates in a dd/mm/yyyy
      // format and its amounts in a euro format (`#,##0.00 €`)
      const { dir, configPath, cleanup } = await project()
      try {
        const workbook = join(dir, 'expenses.xlsx')
        await writeFile(
          workbook,
          buildXlsx([
            {
              name: 'Expenses',
              rows: [
                [{ value: 'Description' }, { value: 'Spent on' }, { value: 'Amount' }],
                [
                  { value: 'Train to Lyon' },
                  { value: 46_310, style: XLSX_STYLES.date },
                  { value: 89.5, style: XLSX_STYLES.euro },
                ],
                [
                  { value: 'Client lunch' },
                  { value: 46_312, style: XLSX_STYLES.date },
                  { value: 64.2, style: XLSX_STYLES.euro },
                ],
              ],
            },
          ])
        )

        // WHEN: the workbook is imported and written
        const report = await expectReport([workbook, '--config', configPath, '--write'], {
          cwd: dir,
        })

        // THEN: the date column is a date, the amount a currency
        const table = report.tables?.created[0]?.name ?? ''
        const fields = fieldsOf(report, table)
        expect(fields.get('spent_on')).toMatchObject({ type: 'date' })
        expect(fields.get('amount')).toMatchObject({ type: 'currency' })

        // AND: the written currency is the euro the format names, not a dollar
        const config = Bun.YAML.parse(await readConfigText(configPath)) as {
          readonly tables: readonly {
            readonly name: string
            readonly fields: readonly { readonly name: string; readonly currency?: string }[]
          }[]
        }
        const amount = config.tables
          .find((candidate) => candidate.name === table)
          ?.fields.find((field) => field.name === 'amount')
        expect(amount?.currency).toBe('EUR')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-IMPORT-TABLES-026: An XML file whose root holds repeated row elements becomes one table, each row's attributes and child elements its columns in the order first met, typed by inference and written into the config",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectXmlImported)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectXmlImported()
    }
  )

  test(
    'CLI-IMPORT-TABLES-027: An XML file holding a DOCTYPE is refused naming the file, whatever the DOCTYPE declares, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectXmlDoctypeRefused)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectXmlDoctypeRefused()
    }
  )

  test(
    "CLI-IMPORT-TABLES-028: An OpenDocument spreadsheet is read with no office engine, its first row naming the fields, its repeated cells expanded, a date cell typing a date and a currency cell a currency in the cell's currency",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectOdsImported)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectOdsImported()
    }
  )

  test(
    'CLI-IMPORT-TABLES-029: An OpenDocument sheet whose trailing empty columns and rows are repeated a million times imports its real columns only, and a sheet that would expand past the cell limit is refused naming the file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectOdsPaddingAndBomb)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectOdsPaddingAndBomb()
    }
  )

  test(
    'CLI-IMPORT-TABLES-030: An Excel 97 workbook is converted to xlsx by the LibreOffice OFFICE_PROVIDER names, in a scratch directory removed afterwards, and its sheet imported as an xlsx',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectXlsConverted)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectXlsConverted()
    }
  )

  test(
    'CLI-IMPORT-TABLES-031: An Excel 97 workbook without LibreOffice, or with the gotenberg engine, is refused naming OFFICE_PROVIDER=soffice, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectXlsWithoutSofficeRefused)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectXlsWithoutSofficeRefused()
    }
  )

  test(
    'CLI-IMPORT-TABLES-032: The from flag accepts xml, ods and xls, a file ending in .xml, .ods or .xls is detected without it, and a refusal naming the accepted from values lists the three',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the files and configs the criterion names (see expectFromValuesListed)
      // WHEN: they are run through the step or the command
      // THEN: the outcome is the one the criterion states
      await expectFromValuesListed()
    }
  )

  test(
    'CLI-IMPORT-TABLES-033: An OpenDocument sheet whose rows times its widest row pass 10,000,000 cells is refused before any row is expanded, naming the file and the limit, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sheet whose header is far wider than its rows (see expectOdsRowsTimesWidestRefused)
      // WHEN: it is imported
      // THEN: it is refused naming the file and the cell limit
      await expectOdsRowsTimesWidestRefused()
    }
  )

  test(
    'CLI-IMPORT-TABLES-034: An XML file whose rows times its number of columns pass 10,000,000 cells is refused before any row is padded, naming the file and the limit, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: many narrow rows and one wide one (see expectXmlRowsTimesColumnsRefused)
      // WHEN: it is imported
      // THEN: it is refused naming the file and the cell limit
      await expectXmlRowsTimesColumnsRefused()
    }
  )

  test(
    'CLI-IMPORT-TABLES-035: An OpenDocument sheet or an XML file wider than 1,000 columns is refused naming the file and the column limit, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a sheet and an XML file 1,001 columns wide (see expectTooWideRefused)
      // WHEN: each is imported and written
      // THEN: each is refused naming the file and the column limit
      await expectTooWideRefused()
    }
  )

  test(
    'CLI-IMPORT-TABLES-037: should infer a CSV column holding a day of the year zero as text, its values written to the seed exactly as exported, while a clean column of days stays a date',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a member list whose birth-date column holds 0000-01-01 (see expectYearZeroDaysAsText)
      // WHEN: it is imported and written
      // THEN: that column is text, its values as exported; the clean column is a date
      await expectYearZeroDaysAsText()
    }
  )

  test(
    'CLI-IMPORT-TABLES-038: should infer a CSV column of dates and times as datetime when every value is one the field keeps, a space before the zone, lowercase t and z and surrounding spaces included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a booking export whose check-in times three tools spelled their own way
      // (see expectLooseMomentSpellingsAsDatetime)
      // WHEN: it is imported and written
      // THEN: the check-in column is a date and time, the guest column text
      await expectLooseMomentSpellingsAsDatetime()
    }
  )

  test(
    'CLI-IMPORT-TABLES-039: should infer a CSV column of clock times holding one that names no time of day as text, its values written to the seed exactly as exported, while a column of real times, 24:00 included, stays a time',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a shop list whose last-order column holds 10:61 and 25:00
      // (see expectImpossibleClocksAsText)
      // WHEN: it is imported and written
      // THEN: that column is text, its values as exported; the closing-time column is a time
      await expectImpossibleClocksAsText()
    }
  )

  test(
    'CLI-IMPORT-TABLES-040: should name, in the report and the printed summary, each column typed as text because of a value its date, date-time or time field would refuse, with the type it would have had and the first such value and its row',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a reception export whose badge column holds one year-zero moment on row 3
      // (see expectRefusedValueNamed)
      // WHEN: it is converted in a dry run
      // THEN: the badge column, datetime, 0000-01-01 10:00 and row-3 are named; clean columns are not
      await expectRefusedValueNamed()
    }
  )

  test(
    'CLI-IMPORT-TABLES-041: should say, when a column of clock times is typed as text because of a value past 24 hours that a duration reads, that a column of durations takes the type duration, and say nothing of durations for a clock no duration reads',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a timesheet whose spent column holds 36:00 on row 3 and whose
      // started column holds 10:61 (see expectDurationHintForLongClock)
      // WHEN: it is converted in a dry run
      // THEN: the spent note names 36:00, row-3 and the duration type; the
      // started note does not; a column of short real times stays a time
      await expectDurationHintForLongClock()
    }
  )

  test(
    'CLI-IMPORT-TABLES-042: should add its tables to an app file in any layout the engine accepts, keeping every table, comment and line ending it had',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: one app written on one line, in brackets, as JSON, with a quoted key
      // and with Windows line endings (see APP_LAYOUTS)
      // WHEN: a CSV export is imported into each
      // THEN: each app has its own table unchanged and the imported one
      await expectEveryLayoutImportedInto()
    }
  )

  test(
    'CLI-IMPORT-TABLES-043: Each sheet of an Excel or OpenDocument file after the first that holds something is named in the report and the summary, with how to bring it in; an empty one is not',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a workbook of four sheets, the last one blank, as xlsx and as ods
      // WHEN: it is imported
      // THEN: the first is the table, the next two are named as left out, the blank one is not
      await expectOtherSheetsNamed()
    }
  )

  test(
    'CLI-IMPORT-TABLES-044: A file named like a table of the app is refused saying which table and that renaming the file is enough, and --json answers the reason and the name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app with a contacts table, and contacts.csv
      // WHEN: it is imported, by a person, by a program, then under another file name
      // THEN: the first two are told the name is taken, and the third comes in
      await expectTakenNameSaid()
    }
  )

  test(
    'CLI-IMPORT-TABLES-REGRESSION: A developer previews, then writes, the tables of a CSV export into their config',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const { dir, configPath, csvPath, cleanup } = await project()
      try {
        await test.step('CLI-IMPORT-TABLES-001: A CSV dry run reports the table and writes nothing', async () => {
          const before = await listTree(dir)
          const report = await expectReport([csvPath, '--config', configPath], { cwd: dir })
          expect(report.tables?.created.map((table) => table.name)).toEqual(['contacts'])
          expect(await listTree(dir)).toEqual(before)
        })

        await test.step('CLI-IMPORT-TABLES-010: two dry runs print identical bytes', async () => {
          const first = await runImport([csvPath, '--config', configPath, '--json'], { cwd: dir })
          const second = await runImport([csvPath, '--config', configPath, '--json'], { cwd: dir })
          expect(second.stdout).toBe(first.stdout)
        })

        await test.step('CLI-IMPORT-TABLES-003: write and dry-run together are refused', async () => {
          const result = await runImport(
            [csvPath, '--config', configPath, '--write', '--dry-run'],
            { cwd: dir }
          )
          expect(result.exitCode).toBe(1)
        })

        await test.step('CLI-IMPORT-TABLES-002: writing adds a valid table with source_id', async () => {
          const result = await runImport([csvPath, '--config', configPath, '--write'], { cwd: dir })
          expect(result.exitCode, result.stderr).toBe(0)
          const contacts = (await readConfig(configPath)).tables.find(
            (table) => table.name === 'contacts'
          )
          expect(contacts?.fields.find((field) => field.name === 'source_id')?.unique).toBe(true)
          expect((await captureCliCommand('validate', [configPath], { cwd: dir })).exitCode).toBe(0)
        })

        await test.step('CLI-IMPORT-TABLES-005: a same-named table with other fields clashes, and a prefix imports it', async () => {
          // Re-running the SAME import is a no-op (see CLI-IMPORT-DATA-003); a
          // contacts export with other columns is the clash this criterion names.
          await writeFile(csvPath, 'Name,Phone\nInès Moreau,+33 1 99 00 45 67\n', 'utf-8')
          const refused = await runImport([csvPath, '--config', configPath, '--write'], {
            cwd: dir,
          })
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('--prefix')
          const prefixed = await runImport(
            [csvPath, '--config', configPath, '--write', '--prefix', 'crm_'],
            { cwd: dir }
          )
          expect(prefixed.exitCode, prefixed.stderr).toBe(0)
          expect((await readConfig(configPath)).tables.map((table) => table.name)).toContain(
            'crm_contacts'
          )
        })

        await test.step('CLI-IMPORT-TABLES-004: an unrecognised input is refused, and --from settles it', async () => {
          const textPath = join(dir, 'leads-export.txt')
          await writeFile(textPath, CONTACTS_CSV, 'utf-8')
          const refused = await runImport([textPath, '--config', configPath], { cwd: dir })
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('--from')
          const report = await expectReport([textPath, '--config', configPath, '--from', 'csv'], {
            cwd: dir,
          })
          expect(report.source).toMatchObject({ tool: 'csv', forced: true })
        })

        await test.step('CLI-IMPORT-TABLES-006: a TypeScript config is left alone and gets a sidecar', async () => {
          const tsPath = join(dir, 'app.ts')
          const tsSource = `export default {\n  name: 'northwind-ops',\n  tables: [],\n}\n`
          await writeFile(tsPath, tsSource, 'utf-8')
          const leads = join(dir, 'leads.csv')
          await writeFile(leads, CONTACTS_CSV, 'utf-8')
          const report = await expectReport([leads, '--config', tsPath, '--write'], { cwd: dir })
          expect(await readFile(tsPath, 'utf-8')).toBe(tsSource)
          expect(report.written?.sidecars).toEqual(['tables/leads.table.json'])
        })

        await test.step('CLI-IMPORT-TABLES-012: a config that would not validate is refused', async () => {
          const invalidPath = join(dir, 'invalid.yaml')
          const invalid = BASE_CONFIG.replace('type: single-line-text', 'type: spreadsheet-cell')
          await writeFile(invalidPath, invalid, 'utf-8')
          const result = await runImport([csvPath, '--config', invalidPath, '--write'], {
            cwd: dir,
          })
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('spreadsheet-cell')
          expect(await readFile(invalidPath, 'utf-8')).toBe(invalid)
        })

        await test.step('CLI-IMPORT-TABLES-011: a Notion workspace export goes to the page converter', async () => {
          const notionExport = await zipPinnedSample(
            PINNED_SAMPLES.notionHtml,
            dir,
            'workspace-export.zip'
          )
          const report = await expectReport([notionExport, '--config', configPath], { cwd: dir })
          expect(report.source.tool).toBe('notion')
          expect(report.pages).toBeDefined()
          expect(report.written).toBeUndefined()
        })

        await test.step('CLI-IMPORT-TABLES-009: an Airtable grid view is mapped and every other view kind reported', async () => {
          const vendor = await startFakeVendor()
          try {
            const snapshot = await fetchAirtableSnapshot(dir, vendor)
            const airtableConfig = join(dir, 'airtable.yaml')
            await writeFile(airtableConfig, BASE_CONFIG, 'utf-8')
            const report = await expectReport([snapshot, '--config', airtableConfig], {
              cwd: dir,
            })
            const views = (report.tables?.views ?? []).filter(
              (view) => view.table === AIRTABLE_FIXTURE.projects
            )
            expect(views).toContainEqual(
              expect.objectContaining({ view: AIRTABLE_FIXTURE.gridView, outcome: 'mapped' })
            )
            expect(views).toContainEqual(
              expect.objectContaining({
                kind: AIRTABLE_FIXTURE.reportedViewKind,
                outcome: 'reported',
              })
            )
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-TABLES-007 + CLI-IMPORT-TABLES-008: Airtable fields map through the table, and an untranslatable formula keeps its values', async () => {
          const vendor = await startFakeVendor()
          try {
            const snapshot = await fetchAirtableSnapshot(dir, vendor)
            const airtableConfig = join(dir, 'airtable-auth.yaml')
            await writeFile(
              airtableConfig,
              BASE_CONFIG.replace(
                'tables:\n',
                'auth:\n  strategies:\n    - type: emailAndPassword\ntables:\n'
              ),
              'utf-8'
            )
            const dry = await expectReport([snapshot, '--config', airtableConfig], { cwd: dir })
            const projects = new Map(
              (dry.tables?.fields ?? [])
                .filter((field) => field.table === AIRTABLE_FIXTURE.projects)
                .map((field) => [field.field, field] as const)
            )
            expect(projects.get('client')).toMatchObject({
              type: 'relationship',
              outcome: 'mapped',
            })
            expect(projects.get('owner')).toMatchObject({ type: 'user', outcome: 'mapped' })
            expect(projects.get(AIRTABLE_FIXTURE.unlistedField.name)).toMatchObject({
              type: 'long-text',
              outcome: 'unmapped',
            })

            const written = await expectReport([snapshot, '--config', airtableConfig, '--write'], {
              cwd: dir,
            })
            const config = await readConfig(airtableConfig)
            const table = config.tables.find((one) => one.name === AIRTABLE_FIXTURE.projects)
            const { name, original, resultType } = AIRTABLE_FIXTURE.untranslatableFormula
            expect(table?.fields.find((field) => field.name === 'cost')?.type).toBe('formula')
            expect(table?.fields.find((field) => field.name === name)?.type).toBe(resultType)
            expect(written.todo).toContainEqual(
              expect.objectContaining({ domain: 'tables', original })
            )
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-TABLES-021: an engine-owned column name is renamed source_ and reported', async () => {
          const shipments = join(dir, 'shipments.csv')
          await writeFile(
            shipments,
            'Reference,Created at,Updated by\nSHP-1001,2026-03-14,Inès Moreau\n',
            'utf-8'
          )
          const report = await expectReport([shipments, '--config', configPath], { cwd: dir })
          const fields = fieldsOf(report, 'shipments')
          expect(fields.has('source_created_at')).toBe(true)
          expect(fields.has('source_updated_by')).toBe(true)
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({ fallback: 'source_created_at' })
          )
        })

        await test.step('CLI-IMPORT-TABLES-022: a SQL keyword table or field gains a suffix', async () => {
          const order = join(dir, 'order.csv')
          await writeFile(order, 'Reference,Key,Group\nORD-1001,priority,wholesale\n', 'utf-8')
          const report = await expectReport([order, '--config', configPath], { cwd: dir })
          expect(report.tables?.created.map((table) => table.name)).toEqual(['order_table'])
          const fields = fieldsOf(report, 'order_table')
          expect(fields.has('key_field')).toBe(true)
          expect(fields.has('group_field')).toBe(true)
        })

        await test.step('CLI-IMPORT-TABLES-019: a Webflow collection CSV is typed from its values, references kept as text', async () => {
          const csv = join(dir, 'guide-entries.csv')
          await writeFile(csv, await readFile(WEBFLOW_FIXTURE.collectionCsv))
          const report = await expectReport([csv, '--config', configPath], { cwd: dir })
          expect(report.source.tool).toBe('webflow')
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({ source: 'guide-entries references', fallback: 'text' })
          )
        })

        await test.step('CLI-IMPORT-TABLES-020: a Zapier Tables download is keyed by record id, dates month first', async () => {
          const csv = join(dir, 'customers.csv')
          await writeFile(csv, await readFile(ZAPIER_TABLES_CSV))
          const report = await expectReport([csv, '--config', configPath], { cwd: dir })
          expect(report.source.tool).toBe('zapier-tables')
          expect(fieldsOf(report, 'customers').has('tables_record_id')).toBe(false)
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({ source: 'customers.Signed up', fallback: 'date' })
          )
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({
              source: 'customers linked records',
              fallback: 'display text',
            })
          )
        })

        await test.step('CLI-IMPORT-TABLES-014: a Notion snapshot maps every property type and translates its formula', async () => {
          const vendor = await startFakeVendor()
          try {
            const snapshot = await fetchSnapshot(dir, vendor, NOTION_FIXTURE, 'notion-snapshot')
            const notionConfig = join(dir, 'notion.yaml')
            await writeFile(
              notionConfig,
              BASE_CONFIG.replace(
                'tables:\n',
                'auth:\n  strategies:\n    - type: emailAndPassword\ntables:\n'
              ),
              'utf-8'
            )
            const report = await expectReport([snapshot, '--config', notionConfig, '--write'], {
              cwd: dir,
            })
            const fields = fieldsOf(report, NOTION_FIXTURE.table)
            for (const [field, sourceType, type, outcome] of NOTION_FIXTURE.fields) {
              expect(fields.get(field), field).toMatchObject({ sourceType, type, outcome })
            }
            const formula = (await readConfig(notionConfig)).tables
              .find((table) => table.name === NOTION_FIXTURE.table)
              ?.fields.find((field) => field.name === NOTION_FIXTURE.formula.field)
            expect(formula?.formula).toBe(NOTION_FIXTURE.formula.emitted)
            expect(report.tables?.neverImportable).toContainEqual(
              expect.objectContaining({
                what: `Notion buttons in Projects: "${NOTION_FIXTURE.button}"`,
                reason: expect.stringContaining("Notion's API does not return a button's actions"),
              })
            )
            expect(report.automations?.neverImportable).toContainEqual(
              expect.objectContaining({
                what: 'Notion automations',
                reason: expect.stringContaining(
                  "Notion's API does not return database automations"
                ),
              })
            )
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-TABLES-015: a two-way Notion relation is one relationship, its rollup kept', async () => {
          const written = await readConfig(join(dir, 'notion.yaml'))
          const field = (table: string, name: string) =>
            written.tables
              .find((candidate) => candidate.name === table)
              ?.fields.find((candidate) => candidate.name === name) as
              Record<string, unknown> | undefined
          expect(field('projects', 'client')).toMatchObject({
            relatedTable: 'clients',
            reciprocalField: 'projects',
          })
          expect(field('clients', 'projects')).toMatchObject({ reciprocalField: 'client' })
          expect(field('projects', NOTION_FIXTURE.rollup.field)).toMatchObject({
            type: 'rollup',
            aggregation: 'SUM',
          })
        })

        await test.step('CLI-IMPORT-TABLES-016: a Google Sheets snapshot is typed from its formats, formulas kept as values', async () => {
          const vendor = await startFakeVendor()
          try {
            const snapshot = await fetchSnapshot(dir, vendor, SHEETS_FIXTURE, 'sheets-snapshot')
            // The CSV steps already imported a contacts table into app.yaml.
            const sheetsConfig = join(dir, 'sheets.yaml')
            await writeFile(sheetsConfig, BASE_CONFIG, 'utf-8')
            const report = await expectReport([snapshot, '--config', sheetsConfig], { cwd: dir })
            const fields = fieldsOf(report, SHEETS_FIXTURE.table)
            for (const [field, sourceType, type] of SHEETS_FIXTURE.fields) {
              expect(fields.get(field), field).toMatchObject({ sourceType, type })
            }
            expect(report.tables?.neverImportable).toContainEqual(
              expect.objectContaining({
                what: `Formulas in Contacts: "${SHEETS_FIXTURE.formulaColumn}"`,
              })
            )
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-TABLES-017: a Webflow CMS snapshot maps its fields through the Webflow table', async () => {
          const vendor = await startFakeVendor()
          try {
            const snapshot = await fetchSnapshot(dir, vendor, WEBFLOW_FIXTURE, 'webflow-snapshot')
            const report = await expectReport([snapshot, '--config', configPath], { cwd: dir })
            const fields = fieldsOf(report, WEBFLOW_FIXTURE.table)
            for (const [field, sourceType, type] of WEBFLOW_FIXTURE.fields) {
              expect(fields.get(field), field).toMatchObject({
                sourceType,
                type,
                outcome: 'mapped',
              })
            }
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-TABLES-018: Webflow Reference and MultiReference fields become relationships', async () => {
          const vendor = await startFakeVendor()
          try {
            const snapshot = await fetchSnapshot(dir, vendor, WEBFLOW_FIXTURE, 'webflow-refs')
            const report = await expectReport([snapshot, '--config', configPath], { cwd: dir })
            const fields = fieldsOf(report, WEBFLOW_FIXTURE.table)
            expect(fields.get(WEBFLOW_FIXTURE.references.single)).toMatchObject({
              sourceType: 'Reference',
              type: 'relationship',
              outcome: 'mapped',
            })
            expect(fields.get(WEBFLOW_FIXTURE.references.multi)).toMatchObject({
              sourceType: 'MultiReference',
              type: 'relationship',
              outcome: 'mapped',
            })
            expect(report.unmapped).not.toContainEqual(
              expect.objectContaining({ source: expect.stringContaining('(Reference)') })
            )
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-TABLES-013: a Zite snapshot becomes one table per Zite table', async () => {
          const vendor = await startFakeVendor()
          try {
            const snapshot = join(dir, 'zite-snapshot')
            const fetched = await runImport(['fetch', 'zite:db_northwind_ops', '--out', snapshot], {
              cwd: dir,
              env: { ...vendor.env, ZITE_TOKEN: 'zite_spec_key_7d3f0b9a2c41e8' },
            })
            expect(fetched.exitCode, fetched.stderr).toBe(0)
            const ziteConfig = join(dir, 'zite.yaml')
            await writeFile(ziteConfig, BASE_CONFIG, 'utf-8')
            const report = await expectReport([snapshot, '--config', ziteConfig, '--write'], {
              cwd: dir,
            })
            expect(report.source.tool).toBe('zite')
            expect(report.tables?.created.length ?? 0).toBeGreaterThan(0)
            const unmapped = (report.tables?.fields ?? []).filter(
              (field) => field.outcome === 'unmapped'
            )
            for (const field of unmapped) expect(field.type).toBe('long-text')
          } finally {
            await vendor.close()
          }
        })

        await test.step('CLI-IMPORT-TABLES-023: an Airtable base full of edge cases validates and reports each fallback', async () => {
          const snapshot = await writeAirtableEdgeSnapshot(dir)
          const edgeConfig = join(dir, 'edge.yaml')
          await writeFile(edgeConfig, BASE_CONFIG, 'utf-8')
          const report = await expectReport([snapshot, '--config', edgeConfig], { cwd: dir })
          expect(await readFile(edgeConfig, 'utf-8')).toBe(BASE_CONFIG)
          expectEdgeCaseFallbacks(report)
        })

        await test.step('CLI-IMPORT-TABLES-024: Airtable day arithmetic, weekday and FIND become portable formulas, the rest keep their values', async () => {
          const snapshot = await writeAirtableSchemaSnapshot(
            dir,
            'date-formulas-snapshot',
            'appDateFormulas1',
            AIRTABLE_DATE_FORMULAS
          )
          const datesConfig = join(dir, 'dates.yaml')
          await writeFile(datesConfig, BASE_CONFIG, 'utf-8')
          const report = await expectReport([snapshot, '--config', datesConfig, '--write'], {
            cwd: dir,
          })
          const orders = (await readConfig(datesConfig)).tables.find(
            (table) => table.name === 'orders'
          )
          for (const [name, emitted] of TRANSLATED_DATE_FORMULAS) {
            const field = orders?.fields.find((candidate) => candidate.name === name)
            expect(field?.formula, name).toContain(emitted)
          }
          for (const name of KEPT_DATE_FORMULAS) {
            expect(report.todo, name).toContainEqual(
              expect.objectContaining({ domain: 'tables', target: `tables.orders.fields.${name}` })
            )
          }
        })

        await test.step('CLI-IMPORT-TABLES-025: an Excel date format types a date, a euro format a euro currency', async () => {
          const workbook = join(dir, 'expenses.xlsx')
          await writeFile(
            workbook,
            buildXlsx([
              {
                name: 'Expenses',
                rows: [
                  [{ value: 'Description' }, { value: 'Spent on' }, { value: 'Amount' }],
                  [
                    { value: 'Train to Lyon' },
                    { value: 46_310, style: XLSX_STYLES.date },
                    { value: 89.5, style: XLSX_STYLES.euro },
                  ],
                ],
              },
            ])
          )
          const expensesConfig = join(dir, 'expenses.yaml')
          await writeFile(expensesConfig, BASE_CONFIG, 'utf-8')
          const report = await expectReport([workbook, '--config', expensesConfig, '--write'], {
            cwd: dir,
          })
          const fields = fieldsOf(report, report.tables?.created[0]?.name ?? '')
          expect(fields.get('spent_on')).toMatchObject({ type: 'date' })
          expect(fields.get('amount')).toMatchObject({ type: 'currency' })
        })

        await test.step('CLI-IMPORT-TABLES-026: an XML export becomes one table, its rows the root children', async () => {
          await expectXmlImported()
        })

        await test.step('CLI-IMPORT-TABLES-027: an XML file holding a DOCTYPE is refused', async () => {
          await expectXmlDoctypeRefused()
        })

        await test.step('CLI-IMPORT-TABLES-028: an OpenDocument sheet is read with no office engine', async () => {
          await expectOdsImported()
        })

        await test.step('CLI-IMPORT-TABLES-029: OpenDocument padding costs nothing and a cell bomb is refused', async () => {
          await expectOdsPaddingAndBomb()
        })

        await test.step('CLI-IMPORT-TABLES-030: an Excel 97 workbook is converted by LibreOffice', async () => {
          await expectXlsConverted()
        })

        await test.step('CLI-IMPORT-TABLES-031: an Excel 97 workbook without LibreOffice is refused', async () => {
          await expectXlsWithoutSofficeRefused()
        })

        await test.step('CLI-IMPORT-TABLES-032: --from accepts xml, ods and xls, and their extensions are detected', async () => {
          await expectFromValuesListed()
        })

        await test.step('CLI-IMPORT-TABLES-033: an OpenDocument sheet past rows times its widest row is refused', async () => {
          await expectOdsRowsTimesWidestRefused()
        })

        await test.step('CLI-IMPORT-TABLES-034: an XML file past rows times its columns is refused', async () => {
          await expectXmlRowsTimesColumnsRefused()
        })

        await test.step('CLI-IMPORT-TABLES-035: a sheet or an XML file wider than 1,000 columns is refused', async () => {
          await expectTooWideRefused()
        })

        await test.step('CLI-IMPORT-TABLES-036: a column holding a date and time that names no real moment is text', async () => {
          await expectImpossibleMomentsAsText()
        })

        await test.step('CLI-IMPORT-TABLES-037: a column holding a day of the year zero is text, a clean column of days a date', async () => {
          await expectYearZeroDaysAsText()
        })

        await test.step('CLI-IMPORT-TABLES-038: a column of dates and times spelled loosely, as the field keeps them, is a date and time', async () => {
          await expectLooseMomentSpellingsAsDatetime()
        })

        await test.step('CLI-IMPORT-TABLES-039: a column of clock times holding one that names no time of day is text, 24:00 stays a time', async () => {
          await expectImpossibleClocksAsText()
        })

        await test.step('CLI-IMPORT-TABLES-040: the report and the summary name a column made text by a refused value, its type and the value with its row', async () => {
          await expectRefusedValueNamed()
        })

        await test.step('CLI-IMPORT-TABLES-041: a clock column made text by a value past 24 hours a duration reads names the type duration, a clock no duration reads does not', async () => {
          await expectDurationHintForLongClock()
        })

        await test.step('CLI-IMPORT-TABLES-042: tables are added to an app file in any layout the engine accepts', async () => {
          await expectEveryLayoutImportedInto()
        })

        await test.step('CLI-IMPORT-TABLES-043: each other sheet that holds something is named, with how to bring it in, a blank one is not', async () => {
          await expectOtherSheetsNamed()
        })

        await test.step('CLI-IMPORT-TABLES-044: a file named like a table of the app is refused for that reason, in words and as an answer', async () => {
          await expectTakenNameSaid()
        })
      } finally {
        await cleanup()
      }
    }
  )
})
