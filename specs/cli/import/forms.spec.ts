/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PDFDocument, PDFName, PDFString, type PDFField } from '@cantoo/pdf-lib'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { importReportSchema, type ImportReport } from '@/domain/models/import/import-report'
import { AiTestHelper } from '@/specs/fixtures/ai'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { buildDocx, makeTestPdf, wParagraph } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import { startImportVendorServer } from '@/specs/fixtures/import-vendor-server'
import { officeEnv, startFakeOffice } from '@/specs/fixtures/office'
import { readConfigText } from '@/specs/helpers/app-layout'
import { writeWebflowSiteExport } from './_page-exports'

/**
 * E2E Tests for `sovrium import` — forms
 *
 * Source: docs/user-stories/as-developer/cli/import/forms.md
 *
 * A form from a form builder becomes a TABLE-BOUND `forms[]` entry writing to
 * a generated `<form>_responses` table (an Airtable form view binds to its own
 * imported table), and its past responses become seed records of that table
 * through the data path. Questions map through one committed table per source;
 * pages become steps, branching becomes visibility, hidden fields become
 * prefill, and what cannot be expressed is a TODO.
 *
 * Decision: ADR-022 amendment A14, bound 12 and page bound 6.
 */

interface FakeVendor {
  readonly env: Readonly<Record<string, string>>
  readonly close: () => Promise<void>
}

const startFakeVendor = async (): Promise<FakeVendor> => {
  return startImportVendorServer()
}

/**
 * What the pinned Typeform form holds
 * (`typeform/2026-10-19/samples/form.synthetic.json` and `responses.synthetic.json`).
 */
const TYPEFORM_FIXTURE = {
  formId: 'lT9Z2j',
  form: 'where-do-you-live',
  table: 'where_do_you_live_responses',
  responses: 4,
  defaultThankYou: 'Thanks for completing this typeform',
  hiddenFields: ['utm_source', 'referrer'],
  rankingQuestion: 'my_custom_ranking_reference',
} as const

/** The other pinned form exports. */
const IMPORT_SOURCES = resolve('scripts', 'baselines', 'import-sources')
const GOOGLE_FORM_ID = '1FAIpQLSexampleFormId0000000000000000000000'
const JOTFORM_FORM_ID = '241000000000001'
const MS_FORMS_RESPONSES = join(
  IMPORT_SOURCES,
  'microsoft-forms',
  '2026-10-19',
  'samples',
  'responses.synthetic.csv'
)

interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly db: SqliteTestManager
  readonly env: Record<string, string>
  readonly cleanup: () => Promise<void>
}

async function workspace(): Promise<Workspace> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-forms-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, 'name: harbour-events\n', 'utf-8')
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')
  return {
    dir,
    configPath,
    db: new SqliteTestManager(dbPath),
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
    cleanup: () => rm(dir, { recursive: true, force: true }),
  }
}

async function expectReport(ws: Workspace, args: readonly string[]): Promise<ImportReport> {
  const result = await captureCliCommand('import', [...args, '--config', ws.configPath, '--json'], {
    cwd: ws.dir,
    env: ws.env,
  })
  expect(result.exitCode, result.stderr).toBe(0)
  return decodeOrThrow(importReportSchema)(JSON.parse(result.stdout))
}

/** Fetch a form source from the fake vendor server into `<dir>/snapshot`. */
async function fetchForm(
  ws: Workspace,
  vendor: FakeVendor,
  uri: string,
  env: Record<string, string>
): Promise<string> {
  const out = join(ws.dir, 'snapshot')
  const fetched = await captureCliCommand('import', ['fetch', uri, '--out', out], {
    cwd: ws.dir,
    env: { ...vendor.env, ...env },
  })
  expect(fetched.exitCode, fetched.stderr).toBe(0)
  return out
}

const fetchTypeform = (ws: Workspace, vendor: FakeVendor): Promise<string> =>
  fetchForm(ws, vendor, `typeform:${TYPEFORM_FIXTURE.formId}`, {
    TYPEFORM_TOKEN: 'tfp_EXAMPLE_not_a_real_token',
  })

/**
 * The pinned Tally form (`tally/2026-10-19/samples/form.synthetic.json`):
 * an event registration of three pages whose conditional logic shows the
 * slides upload to workshop attendees, requires it for a large or partner
 * group, jumps BACK to page 2, and adds to a calculated price.
 */
const TALLY_FIXTURE = {
  formId: 'LmBenY',
  env: { TALLY_TOKEN: 'tly_spec_0123456789abcdef' },
  form: 'event-registration',
  table: 'event_registration_responses',
  responses: 3,
  session: 'which_session_will_you_attend',
  upload: 'upload_your_workshop_slides',
} as const

/**
 * The pinned Fillout form (`fillout/2026-10-19/samples/form.synthetic.json`):
 * a job application with a signature, an address and a scheduling question.
 */
const FILLOUT_FIXTURE = {
  formId: 'F1XtUr3F1LL0',
  env: { FILLOUT_TOKEN: 'fo_spec_0123456789abcdef' },
  form: 'job-application',
  table: 'job_application_responses',
  responses: 3,
} as const

interface WrittenForm {
  readonly name: string
  readonly title: string
  readonly submitTo: { readonly table?: string }
  readonly fields: readonly Record<string, unknown>[]
  readonly steps?: readonly Record<string, unknown>[]
  readonly prefill?: unknown
  readonly onSuccess?: Record<string, unknown>
}

async function readConfig(configPath: string): Promise<{
  readonly forms: readonly WrittenForm[]
  readonly tables: readonly {
    readonly name: string
    readonly fields: readonly { readonly name: string; readonly type: string }[]
  }[]
}> {
  return Bun.YAML.parse(await readConfigText(configPath)) as never
}

/** Give a PDF form field the tooltip (`TU`) a reader sees as its label. */
const labelled = (field: PDFField, label: string): void =>
  field.acroField.dict.set(PDFName.of('TU'), PDFString.of(label))

/** A one-line field's place on a page, `y` points from the bottom. */
const box = (y: number) => ({ x: 72, y, width: 300, height: 20 })

/**
 * A conference's two-page intake PDF with fillable fields, as a form tool
 * exports one. Each field carries its tooltip (`TU`), which is the label a
 * reader sees; the office-use box is read-only.
 */
async function buildConferenceIntakePdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle('Conference intake')
  const form = pdf.getForm()

  const first = pdf.addPage([595.28, 841.89])
  const name = form.createTextField('full_name')
  name.enableRequired()
  name.addToPage(first, box(700))
  labelled(name, 'Full name')
  const email = form.createTextField('email_address')
  email.enableRequired()
  email.setMaxLength(120)
  email.addToPage(first, box(650))
  labelled(email, 'Email address')
  const needs = form.createTextField('allergies')
  needs.enableMultiline()
  needs.addToPage(first, { x: 72, y: 540, width: 300, height: 80 })
  labelled(needs, 'Allergies or dietary needs')
  const office = form.createTextField('office_use')
  office.enableReadOnly()
  office.addToPage(first, box(80))
  labelled(office, 'For office use only')

  const second = pdf.addPage([595.28, 841.89])
  const ticket = form.createRadioGroup('ticket')
  for (const [index, option] of ['Standard', 'Student', 'Speaker'].entries()) {
    ticket.addOptionToPage(option, second, { x: 72 + index * 90, y: 700, width: 14, height: 14 })
  }
  labelled(ticket, 'Ticket type')
  const shirt = form.createDropdown('t_shirt')
  shirt.setOptions(['S', 'M', 'L', 'XL'])
  shirt.addToPage(second, box(650))
  labelled(shirt, 'T-shirt size')
  const workshops = form.createOptionList('workshops')
  workshops.setOptions(['Accessibility', 'Testing', 'Design systems'])
  workshops.enableMultiselect()
  workshops.addToPage(second, { x: 72, y: 540, width: 300, height: 80 })
  labelled(workshops, 'Workshops you will attend')
  const consent = form.createCheckBox('photo_consent')
  consent.addToPage(second, { x: 72, y: 500, width: 14, height: 14 })
  labelled(consent, 'I agree to be photographed')

  return pdf.save()
}

/** The intake form the conference PDF becomes, in field order. */
const INTAKE = {
  form: 'conference-intake',
  table: 'conference_intake_responses',
  columns: [
    ['full_name', 'single-line-text'],
    ['email_address', 'single-line-text'],
    ['allergies_or_dietary_needs', 'long-text'],
    ['ticket_type', 'single-select'],
    ['t_shirt_size', 'single-select'],
    ['workshops_you_will_attend', 'multi-select'],
    ['i_agree_to_be_photographed', 'checkbox'],
  ],
} as const

/** A volunteer sign-up sheet as a printable form: questions in its text, no fillable field. */
const VOLUNTEER_SHEET_TEXT = [
  'Harbour Festival volunteer sign-up. Full name. Email. Which shift can you take: morning or afternoon?',
  'Badge number 4471-X is for staff only. Anything we should know?',
]

/** What the AI provider answers when asked to read the volunteer sheet. */
const VOLUNTEER_FORM_ANSWER = JSON.stringify({
  title: 'Volunteer sign-up',
  steps: [
    {
      title: 'About you',
      questions: [
        { label: 'Full name', type: 'short-text', required: true },
        { label: 'Email', type: 'email', required: true },
        {
          label: 'Which shift can you take?',
          type: 'single-choice',
          options: ['Morning', 'Afternoon'],
        },
      ],
    },
    {
      title: 'Anything else',
      questions: [{ label: 'Anything we should know?', type: 'long-text' }],
    },
  ],
})

/** The columns the volunteer form becomes. */
const VOLUNTEER_COLUMNS = [
  ['full_name', 'single-line-text'],
  ['email', 'email'],
  ['which_shift_can_you_take', 'single-select'],
  ['anything_we_should_know', 'long-text'],
] as const

/** Run `sovrium import <args> --json` in the workspace with `env` added; answer what it printed. */
async function importWith(
  ws: Workspace,
  args: readonly string[],
  env: Readonly<Record<string, string>>
): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }> {
  return captureCliCommand('import', [...args, '--config', ws.configPath, '--json'], {
    cwd: ws.dir,
    env: { ...ws.env, ...env },
  })
}

/** The written config's columns of `table`, as [name, type] pairs, `source_id` aside. */
async function columnsOf(
  configPath: string,
  table: string
): Promise<readonly (readonly [string, string])[]> {
  const found = (await readConfig(configPath)).tables.find((entry) => entry.name === table)
  return (found?.fields ?? [])
    .filter((field) => field.name !== 'source_id')
    .map((field) => [field.name, field.type] as const)
}

test.describe('US-CLI-IMPORT-FORMS: sovrium import — forms', () => {
  test(
    'CLI-IMPORT-FORMS-001: A Typeform form becomes a table-bound form writing to a generated responses table, its thank-you screen the success message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Typeform form
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchTypeform(ws, vendor)

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: a responses table exists, one column per answerable question, plus source_id
        const config = await readConfig(ws.configPath)
        const table = config.tables.find((entry) => entry.name === TYPEFORM_FIXTURE.table)
        const columns = new Map(table?.fields.map((field) => [field.name, field.type]))
        expect(columns.get('source_id')).toBe('single-line-text')
        expect([...columns.values()]).toEqual(
          expect.arrayContaining([
            'single-line-text',
            'email',
            'single-select',
            'checkbox',
            'number',
            'date',
          ])
        )

        // AND: the form is bound to it, field by field, and shows the default thank-you text
        const form = config.forms.find((entry) => entry.name === TYPEFORM_FIXTURE.form)
        expect(form?.submitTo.table).toBe(TYPEFORM_FIXTURE.table)
        expect(
          form?.fields.every((field) => field.kind === 'table-field' || field.kind === 'section')
        ).toBe(true)
        expect(JSON.stringify(form?.onSuccess)).toContain(TYPEFORM_FIXTURE.defaultThankYou)
        expect(report.forms?.created).toContainEqual(
          expect.objectContaining({
            name: TYPEFORM_FIXTURE.form,
            table: TYPEFORM_FIXTURE.table,
            definitionInferred: false,
          })
        )

        // AND: the ranking question has no Sovrium widget, so it is a long-text column, reported
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ domain: 'forms', kind: 'question', fallback: 'long-text' })
        )
        expect(
          (await captureCliCommand('validate', [ws.configPath], { cwd: ws.dir })).exitCode
        ).toBe(0)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-002: Typeform responses are written as seed records of the responses table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Typeform form and its four responses
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchTypeform(ws, vendor)

        // WHEN: it is written and applied
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: the responses are a seed file of the responses table, under seed/import
        expect(report.written?.seedFiles).toContain(`seed/import/${TYPEFORM_FIXTURE.table}.yaml`)
        expect(report.forms?.created[0]?.responses).toBe(TYPEFORM_FIXTURE.responses)

        // AND: the database holds one row per response, each with its source id
        const result = await ws.db.executeQuery(
          `SELECT COUNT(DISTINCT source_id) AS n FROM ${TYPEFORM_FIXTURE.table}`
        )
        expect(Number(result.rows[0]?.n)).toBe(TYPEFORM_FIXTURE.responses)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-003: Typeform logic jumps become steps and visibility conditions, and a jump graph that cannot be expressed is a TODO',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned form, whose city question jumps past the group to "stay?"
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchTypeform(ws, vendor)

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: the skipped questions carry a visibleWhen on the city answer
        const form = (await readConfig(ws.configPath)).forms.find(
          (entry) => entry.name === TYPEFORM_FIXTURE.form
        )
        const conditional = form?.fields.filter((field) => field.visibleWhen !== undefined) ?? []
        expect(conditional.length).toBeGreaterThan(0)

        // AND: the "About your city" group is a step boundary
        expect(form?.steps?.length).toBeGreaterThan(1)

        // AND: the score variable rule, which is not a jump, is a TODO quoting it
        expect(report.todo).toContainEqual(
          expect.objectContaining({ domain: 'forms', original: expect.stringContaining('"score"') })
        )
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-004: Typeform hidden fields become prefill',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned form, with hidden fields utm_source and referrer
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchTypeform(ws, vendor)

        // WHEN: it is written
        await expectReport(ws, [snapshot, '--write'])

        // THEN: both hidden fields are prefill sources on the form, and columns of its table
        const config = await readConfig(ws.configPath)
        const form = config.forms.find((entry) => entry.name === TYPEFORM_FIXTURE.form)
        for (const hidden of TYPEFORM_FIXTURE.hiddenFields)
          expect(JSON.stringify(form?.prefill)).toContain(hidden)
        const table = config.tables.find((entry) => entry.name === TYPEFORM_FIXTURE.table)
        expect(table?.fields.map((field) => field.name)).toEqual(
          expect.arrayContaining([...TYPEFORM_FIXTURE.hiddenFields])
        )
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-005: Google Forms sections become steps, and their section jumps and quiz grading are reported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Google Form: a quiz split into sections by page breaks
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchForm(ws, vendor, `gforms:${GOOGLE_FORM_ID}`, {
          GOOGLE_TOKEN: 'ya29.EXAMPLE-not-a-real-token',
        })

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: the form has one step per section
        const form = (await readConfig(ws.configPath)).forms[0]
        expect(form?.steps?.length).toBeGreaterThan(1)

        // AND: quiz grading has no Sovrium equivalent and is reported, the answers kept
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ domain: 'forms', reason: expect.stringMatching(/grad/i) })
        )

        // AND: a section-level "go to section" jump is never converted, only reported
        expect(form?.fields.some((field) => field.visibleWhen !== undefined)).toBe(false)
        expect(
          report.todo.some((item) => item.domain === 'forms' && /section/i.test(item.reason))
        ).toBe(true)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-006: A Jotform calculation widget and condition are reported as TODOs, the answers they produced kept as columns',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Jotform "Event Registration" form, whose `total`
      // is computed by a condition and whose fields are shown by conditions
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchForm(ws, vendor, `jotform:${JOTFORM_FORM_ID}`, {
          JOTFORM_API_KEY: 'jf_spec_0123456789abcdef',
        })

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: no calculation and no visibility rule is invented on the form
        const config = await readConfig(ws.configPath)
        const form = config.forms[0]
        expect(form?.fields.some((field) => field.kind === 'calculation')).toBe(false)
        expect(form?.fields.some((field) => field.visibleWhen !== undefined)).toBe(false)

        // AND: the total stays a column, so the answers Jotform computed are kept
        const table = config.tables.find((entry) => entry.name === form?.submitTo.table)
        expect(table?.fields.map((field) => field.name)).toContain('total')

        // AND: the conditions are TODOs quoting Jotform's own definition
        const todos = report.todo.filter((item) => item.domain === 'forms')
        expect(todos.length).toBeGreaterThan(0)
        expect(todos.some((item) => item.original.includes('visibility'))).toBe(true)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-007: A Microsoft Forms response export imports its responses with a definition inferred from the columns, and the report says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned Microsoft Forms response export
      const ws = await workspace()
      try {
        // WHEN: it is written and applied with --from microsoft-forms
        const report = await expectReport(ws, [
          MS_FORMS_RESPONSES,
          '--from',
          'microsoft-forms',
          '--write',
          '--apply',
        ])

        // THEN: a form and its responses table exist, and the report says the definition was inferred
        const created = report.forms?.created[0]
        expect(created?.definitionInferred).toBe(true)
        expect(created?.responses).toBeGreaterThan(0)
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({ domain: 'forms', reason: expect.stringMatching(/inferred/i) })
        )
        const rows = await ws.db.executeQuery(
          `SELECT COUNT(*) AS n FROM ${created?.table ?? 'missing'}`
        )
        expect(Number(rows.rows[0]?.n)).toBe(created?.responses)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test.fixme(
    'CLI-IMPORT-FORMS-008: An Airtable form view becomes a form bound to its imported table',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Airtable base, whose Projects table has a "New project request" form view
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchForm(ws, vendor, 'airtable:appX9kQ2vLmN7', {
          AIRTABLE_TOKEN: 'patEXAMPLE.not-a-real-token',
        })

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: the form writes to the imported projects table, and no responses table is generated
        const config = await readConfig(ws.configPath)
        const form = config.forms.find((entry) => entry.name === 'new-project-request')
        expect(form?.submitTo.table).toBe('projects')
        expect(config.tables.some((table) => table.name.endsWith('_responses'))).toBe(false)
        expect(report.forms?.created).toContainEqual(
          expect.objectContaining({ name: 'new-project-request', table: 'projects', responses: 0 })
        )
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-009: A Webflow site export imports each extracted form as a forms entry the migrated page references by name, with no responses',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Webflow site-export ZIP whose contact page holds a form. The
      // pinned Webflow export holds no form, so this one is hand-made, following
      // its grammar (`w-form`, `w-form-done`, `w-form-fail`), and zipped at test time
      const ws = await workspace()
      try {
        const siteExport = await writeWebflowSiteExport(ws.dir)

        // WHEN: it is written
        const report = await expectReport(ws, [siteExport, '--write'])

        // THEN: every page form node names a forms entry that exists
        const configText = await readConfigText(ws.configPath)
        const config = Bun.YAML.parse(configText) as {
          readonly forms: readonly WrittenForm[]
          readonly pages: readonly unknown[]
        }
        const formNames = new Set(config.forms.map((form) => form.name))
        expect(formNames.size).toBeGreaterThan(0)
        const referenced = [
          ...JSON.stringify(config.pages).matchAll(/"formRef":"([a-z][a-z0-9-]*)"/g),
        ].map((match) => match[1])
        expect(referenced.length).toBeGreaterThan(0)
        for (const name of referenced) expect(formNames.has(name ?? '')).toBe(true)

        // AND: each form writes to its own responses table, and no response was seeded
        for (const created of report.forms?.created ?? []) {
          expect(created.table).toBe(`${created.name.replaceAll('-', '_')}_responses`)
          expect(created.responses).toBe(0)
        }
        expect(report.written?.seedFiles.some((file) => file.endsWith('_responses.yaml'))).toBe(
          false
        )
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-010: Tally show and require logic becomes visibility and required conditions, and a backward jump is a TODO',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Tally event registration form
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchForm(
          ws,
          vendor,
          `tally:${TALLY_FIXTURE.formId}`,
          TALLY_FIXTURE.env
        )

        // WHEN: it is imported with --write --apply
        const report = await expectReport(ws, [snapshot, '--write', '--apply'])

        // THEN: the form keeps its three pages as steps and writes to its responses table
        const form = (await readConfig(ws.configPath)).forms.find(
          (entry) => entry.name === TALLY_FIXTURE.form
        )
        expect(form?.submitTo.table).toBe(TALLY_FIXTURE.table)
        expect(form?.steps).toHaveLength(3)

        // AND: the SHOW_BLOCKS rule is a visibility condition on the session answer
        const upload = form?.fields.find((field) => field.column === TALLY_FIXTURE.upload)
        expect(upload?.visibleWhen).toEqual({
          or: [
            { field: TALLY_FIXTURE.session, operator: 'eq', value: 'Workshop' },
            { field: TALLY_FIXTURE.session, operator: 'eq', value: 'Both' },
          ],
        })

        // AND: the REQUIRE_ANSWER rule is a required condition, its nested group kept
        expect(upload?.requiredWhen).toEqual({
          and: [
            {
              or: [
                { field: 'how_many_guests_are_you_bringing', operator: 'gt', value: 2 },
                { field: 'utm_source', operator: 'eq', value: 'partner' },
              ],
            },
            { field: TALLY_FIXTURE.session, operator: 'neq', value: 'Talk' },
          ],
        })

        // AND: the jump back to an earlier page is a TODO quoting the rule
        expect(report.todo).toContainEqual(
          expect.objectContaining({
            domain: 'forms',
            target: `forms.${TALLY_FIXTURE.form}.fields.${TALLY_FIXTURE.upload}`,
            reason: expect.stringContaining('jumps back to an earlier question'),
            original: expect.stringContaining('"JUMP_TO_PAGE"'),
          })
        )

        // AND: the responses are rows of the table, and the config validates
        const seeded = await ws.db.executeQuery(`SELECT COUNT(*) AS n FROM ${TALLY_FIXTURE.table}`)
        expect(Number(seeded.rows[0]?.n)).toBe(TALLY_FIXTURE.responses)
        expect(
          (await captureCliCommand('validate', [ws.configPath], { cwd: ws.dir })).exitCode
        ).toBe(0)
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-011: A Fillout form is imported as one page with no rules, reported once, and its signature becomes a degraded attachment',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a snapshot of the pinned Fillout job application form
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchForm(
          ws,
          vendor,
          `fillout:${FILLOUT_FIXTURE.formId}`,
          FILLOUT_FIXTURE.env
        )

        // WHEN: it is written
        const report = await expectReport(ws, [snapshot, '--write'])

        // THEN: the form is one page, writing to its responses table
        const form = (await readConfig(ws.configPath)).forms.find(
          (entry) => entry.name === FILLOUT_FIXTURE.form
        )
        expect(form?.submitTo.table).toBe(FILLOUT_FIXTURE.table)
        expect(form?.steps).toBeUndefined()
        expect(report.forms?.created).toEqual([
          expect.objectContaining({
            name: FILLOUT_FIXTURE.form,
            steps: 0,
            responses: FILLOUT_FIXTURE.responses,
          }),
        ])

        // AND: what the import cannot read from Fillout's API is reported once, for the whole
        // form, attributed to the API only where the pinned contract verifies it
        const notExposed = report.unmapped.filter((entry) =>
          entry.reason.includes("Fillout's API does not return")
        )
        expect(notExposed).toEqual([
          expect.objectContaining({
            domain: 'forms',
            source: 'Job application (fillout)',
            kind: 'rule',
          }),
        ])

        // AND: the signature is an attachment column, reported as degraded
        expect(report.tables?.fields).toContainEqual(
          expect.objectContaining({
            table: FILLOUT_FIXTURE.table,
            field: 'signature',
            sourceType: 'Signature',
            type: 'single-attachment',
            outcome: 'degraded',
          })
        )
        const table = (await readConfig(ws.configPath)).tables.find(
          (candidate) => candidate.name === FILLOUT_FIXTURE.table
        )
        expect(table?.fields).toContainEqual(
          expect.objectContaining({ name: 'signature', type: 'single-attachment' })
        )
      } finally {
        await vendor.close()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-012: A PDF with fillable fields becomes a form writing to its responses table, one question per field in page order, with its label, type, choices and required flag, one step per page, and no AI provider asked',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the conference's two-page intake PDF, and an AI provider that must not be asked
      const ws = await workspace()
      const ai = new AiTestHelper()
      try {
        await writeFile(join(ws.dir, 'conference-intake.pdf'), await buildConferenceIntakePdf())

        // WHEN: it is imported and written
        const run = await importWith(ws, ['conference-intake.pdf', '--write'], ai.getEnv())
        expect(run.exitCode, run.stderr).toBe(0)
        const report = decodeOrThrow(importReportSchema)(JSON.parse(run.stdout))

        // THEN: one column per fillable field, named and typed from it, in page order
        expect(await columnsOf(ws.configPath, INTAKE.table)).toEqual(INTAKE.columns)
        const table = (await readConfig(ws.configPath)).tables.find(
          (entry) => entry.name === INTAKE.table
        )
        const column = (name: string) =>
          table?.fields.find((field) => field.name === name) as Record<string, unknown> | undefined
        expect(column('full_name')).toMatchObject({ required: true })
        // A single-line text column holds no character limit: the PDF's 120 is
        // reported as not kept (below), never written onto the column.
        expect(column('email_address')).toMatchObject({ required: true })
        expect(column('email_address')).not.toHaveProperty('maxLength')
        expect(column('ticket_type')).toMatchObject({
          options: ['Standard', 'Student', 'Speaker'],
        })
        expect(column('t_shirt_size')).toMatchObject({ options: ['S', 'M', 'L', 'XL'] })
        expect(column('workshops_you_will_attend')).toMatchObject({
          options: ['Accessibility', 'Testing', 'Design systems'],
        })

        // AND: the form writes there, in two steps, one per page holding fields
        const form = (await readConfig(ws.configPath)).forms.find(
          (entry) => entry.name === INTAKE.form
        )
        expect(form?.title).toBe('Conference intake')
        expect(form?.submitTo.table).toBe(INTAKE.table)
        expect(form?.steps?.map((step) => step['fields'])).toEqual([
          ['full_name', 'email_address', 'allergies_or_dietary_needs'],
          [
            'ticket_type',
            't_shirt_size',
            'workshops_you_will_attend',
            'i_agree_to_be_photographed',
          ],
        ])
        expect(report.forms?.created).toEqual([
          expect.objectContaining({
            name: INTAKE.form,
            table: INTAKE.table,
            fields: 7,
            steps: 2,
            responses: 0,
            definitionInferred: false,
          }),
        ])

        // AND: the read-only office box is left out and reported
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            domain: 'forms',
            kind: 'question',
            source: 'For office use only',
          })
        )

        // AND: the email box's 120-character limit is reported as not kept
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            domain: 'forms',
            kind: 'other',
            source: 'Email address',
            reason: expect.stringContaining('120 characters'),
          })
        )

        // AND: no AI provider was asked, and the written app validates
        expect(await ai.getChatRequests()).toHaveLength(0)
        expect(
          (await captureCliCommand('validate', [ws.configPath], { cwd: ws.dir })).exitCode
        ).toBe(0)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-013: A Markdown file becomes a form with no AI provider: its title the form title, each second-level heading a step, a starred question required, a type in brackets its column type, and boxes or rounds under a question its choices',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a workshop feedback form written in Markdown, and no AI provider at all
      const ws = await workspace()
      try {
        await writeFile(
          join(ws.dir, 'workshop-feedback.md'),
          [
            '# Workshop feedback',
            '',
            '## About the session',
            '',
            'Your email* [email]',
            '',
            'How useful was the session? [rating]',
            '',
            'Which parts did you enjoy?',
            '- [ ] The talk',
            '- [ ] The exercises',
            '- [ ] The questions',
            '',
            '## Next time',
            '',
            'Would you come again?*',
            '- ( ) Yes',
            '- ( ) No',
            '',
            'What should we change? [long-text]',
            '',
          ].join('\n')
        )

        // WHEN: it is imported and written
        const run = await importWith(ws, ['workshop-feedback.md', '--write'], {})
        expect(run.exitCode, run.stderr).toBe(0)

        // THEN: the columns follow the questions and their marks
        expect(await columnsOf(ws.configPath, 'workshop_feedback_responses')).toEqual([
          ['your_email', 'email'],
          ['how_useful_was_the_session', 'rating'],
          ['which_parts_did_you_enjoy', 'multi-select'],
          ['would_you_come_again', 'single-select'],
          ['what_should_we_change', 'long-text'],
        ])
        const config = await readConfig(ws.configPath)
        const table = config.tables.find((entry) => entry.name === 'workshop_feedback_responses')
        const column = (name: string) =>
          table?.fields.find((field) => field.name === name) as Record<string, unknown> | undefined
        expect(column('your_email')).toMatchObject({ required: true })
        expect(column('would_you_come_again')).toMatchObject({
          required: true,
          options: ['Yes', 'No'],
        })
        expect(column('which_parts_did_you_enjoy')).toMatchObject({
          options: ['The talk', 'The exercises', 'The questions'],
        })

        // AND: the form is titled from the file and has one step per heading
        const form = config.forms.find((entry) => entry.name === 'workshop-feedback')
        expect(form?.title).toBe('Workshop feedback')
        expect(form?.steps?.map((step) => step['title'])).toEqual([
          'About the session',
          'Next time',
        ])
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-014: A PDF with no fillable field is read by the AI provider: the questions it returns become the form, the report says they were read by AI and asks for a review, and neither the report nor the output quotes the document',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the printable volunteer sheet, and a provider that answers with its questions
      const ws = await workspace()
      const ai = new AiTestHelper()
      try {
        await writeFile(join(ws.dir, 'volunteer-sheet.pdf'), makeTestPdf(VOLUNTEER_SHEET_TEXT))
        await ai.seedResponse('Harbour Festival volunteer sign-up', VOLUNTEER_FORM_ANSWER)

        // WHEN: it is imported and written
        const run = await importWith(ws, ['volunteer-sheet.pdf', '--write'], ai.getEnv())
        expect(run.exitCode, run.stderr).toBe(0)
        const report = decodeOrThrow(importReportSchema)(JSON.parse(run.stdout))

        // THEN: the provider was sent the sheet's text once
        const asked = await ai.getChatRequests()
        expect(asked).toHaveLength(1)
        expect(JSON.stringify(asked[0]?.messages)).toContain('Harbour Festival volunteer sign-up')

        // AND: the form holds the questions it returned, in two steps
        expect(await columnsOf(ws.configPath, 'volunteer_sheet_responses')).toEqual(
          VOLUNTEER_COLUMNS
        )
        const form = (await readConfig(ws.configPath)).forms.find(
          (entry) => entry.name === 'volunteer-sheet'
        )
        expect(form?.title).toBe('Volunteer sign-up')
        expect(form?.steps?.map((step) => step['title'])).toEqual(['About you', 'Anything else'])

        // AND: the report marks it as inferred and asks for a review
        expect(report.forms?.created).toEqual([
          expect.objectContaining({ name: 'volunteer-sheet', definitionInferred: true }),
        ])
        expect(report.todo).toContainEqual(
          expect.objectContaining({
            domain: 'forms',
            target: 'forms.volunteer-sheet',
            reason: expect.stringContaining('read by the AI provider'),
          })
        )

        // AND: nothing the import printed quotes the document
        expect(`${run.stdout}\n${run.stderr}`).not.toContain('Badge number 4471-X')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-015: A Word document goes through the office engine to text the AI provider reads, and becomes the form it returns',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the volunteer sheet as a Word file, an office engine that turns it
      // into the sheet's PDF, and a provider that answers with its questions
      const ws = await workspace()
      const ai = new AiTestHelper()
      const office = await startFakeOffice({ pages: VOLUNTEER_SHEET_TEXT })
      try {
        const docx = buildDocx({
          body: VOLUNTEER_SHEET_TEXT.map((line) => wParagraph(line)).join(''),
        })
        await writeFile(join(ws.dir, 'volunteer-sheet.docx'), docx)
        await ai.seedResponse('Harbour Festival volunteer sign-up', VOLUNTEER_FORM_ANSWER)

        // WHEN: it is imported and written
        const run = await importWith(ws, ['volunteer-sheet.docx', '--write'], {
          ...ai.getEnv(),
          ...officeEnv(office),
        })
        expect(run.exitCode, run.stderr).toBe(0)

        // THEN: the office engine received the Word file
        expect(office.requests).toHaveLength(1)
        expect(office.requests[0]?.files[0]?.name).toBe('input.docx')

        // AND: the provider read its text, and the form holds the questions it returned
        expect(JSON.stringify((await ai.getChatRequests())[0]?.messages)).toContain(
          'Harbour Festival volunteer sign-up'
        )
        expect(await columnsOf(ws.configPath, 'volunteer_sheet_responses')).toEqual(
          VOLUNTEER_COLUMNS
        )
      } finally {
        await office.stop()
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-016: An image of a form is sent to the AI provider as a picture when it reads images, and becomes the form it returns',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a screenshot of the volunteer sheet, and a provider that reads pictures
      const ws = await workspace()
      const ai = new AiTestHelper()
      try {
        const screenshot = makeTestPng(320, 200)
        await writeFile(join(ws.dir, 'volunteer-sheet.png'), screenshot)
        await ai.seedResponse('form', VOLUNTEER_FORM_ANSWER)

        // WHEN: it is imported and written with AI_VISION=1
        const run = await importWith(ws, ['volunteer-sheet.png', '--write'], {
          ...ai.getEnv(),
          AI_VISION: '1',
        })
        expect(run.exitCode, run.stderr).toBe(0)

        // THEN: the provider received the picture itself
        const asked = await ai.getChatRequests()
        expect(asked).toHaveLength(1)
        expect(JSON.stringify(asked[0]?.body)).toContain(
          `data:image/png;base64,${screenshot.toString('base64').slice(0, 40)}`
        )

        // AND: the form holds the questions it returned
        expect(await columnsOf(ws.configPath, 'volunteer_sheet_responses')).toEqual(
          VOLUNTEER_COLUMNS
        )
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-017: Without an AI provider a PDF with no fillable field is refused naming AI_PROVIDER, an image without AI_VISION is refused naming it, a Word file without the office engine is refused naming it, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the volunteer sheet as a PDF, a picture and a Word file
      const ws = await workspace()
      const ai = new AiTestHelper()
      try {
        await writeFile(join(ws.dir, 'volunteer-sheet.pdf'), makeTestPdf(VOLUNTEER_SHEET_TEXT))
        await writeFile(join(ws.dir, 'volunteer-sheet.png'), makeTestPng(320, 200))
        await writeFile(
          join(ws.dir, 'volunteer-sheet.docx'),
          buildDocx({ body: wParagraph(VOLUNTEER_SHEET_TEXT[0]!) })
        )
        const before = await readFile(ws.configPath, 'utf-8')

        // WHEN: each is imported without what it needs
        const pdf = await importWith(ws, ['volunteer-sheet.pdf', '--write'], {})
        const image = await importWith(ws, ['volunteer-sheet.png', '--write'], ai.getEnv())
        const word = await importWith(ws, ['volunteer-sheet.docx', '--write'], ai.getEnv())

        // THEN: each is refused with the sentence naming the missing setting
        expect(pdf.exitCode).toBe(1)
        expect(pdf.stderr).toContain(
          'Error: Reading "volunteer-sheet.pdf" into a form needs an AI provider (set AI_PROVIDER). A Markdown file and a PDF with fillable fields are read without one.'
        )
        expect(image.exitCode).toBe(1)
        expect(image.stderr).toContain(
          'Error: Reading the image "volunteer-sheet.png" into a form needs a provider that reads pictures (set AI_VISION=1).'
        )
        expect(word.exitCode).toBe(1)
        expect(word.stderr).toContain(
          'Error: Reading "volunteer-sheet.docx" into a form needs the office engine (set OFFICE_PROVIDER and OFFICE_URL).'
        )

        // AND: the config is untouched and no provider was asked
        expect(await readFile(ws.configPath, 'utf-8')).toBe(before)
        expect(await ai.getChatRequests()).toHaveLength(0)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-018: A document over the size or page ceiling is refused before it is read, naming the variable that sets it, an invalid ceiling refuses the run, and no provider is asked',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a three-page volunteer sheet, a provider, and ceilings below it
      const ws = await workspace()
      const ai = new AiTestHelper()
      try {
        await writeFile(
          join(ws.dir, 'volunteer-sheet.pdf'),
          makeTestPdf([...VOLUNTEER_SHEET_TEXT, 'Thank you for helping the festival.'])
        )
        await ai.seedResponse('Harbour Festival volunteer sign-up', VOLUNTEER_FORM_ANSWER)
        const before = await readFile(ws.configPath, 'utf-8')

        // WHEN: it is imported under a 2-page ceiling, a 100-byte ceiling, and a ceiling that is not a number
        const pages = await importWith(ws, ['volunteer-sheet.pdf', '--write'], {
          ...ai.getEnv(),
          SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES: '2',
        })
        const bytes = await importWith(ws, ['volunteer-sheet.pdf', '--write'], {
          ...ai.getEnv(),
          SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES: '100',
        })
        const invalid = await importWith(ws, ['volunteer-sheet.pdf', '--write'], {
          ...ai.getEnv(),
          SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS: 'soon',
        })

        // THEN: each is refused naming its variable
        expect(pages.exitCode).toBe(1)
        expect(pages.stderr).toContain(
          'Error: "volunteer-sheet.pdf" has 3 pages; the import reads at most 2 (SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES).'
        )
        expect(bytes.exitCode).toBe(1)
        expect(bytes.stderr).toContain('SOVRIUM_IMPORT_DOCUMENT_MAX_BYTES')
        expect(invalid.exitCode).toBe(1)
        expect(invalid.stderr).toContain(
          'Error: SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS must be a whole number of milliseconds greater than 0.'
        )

        // AND: nothing was written and no provider was asked
        expect(await readFile(ws.configPath, 'utf-8')).toBe(before)
        expect(await ai.getChatRequests()).toHaveLength(0)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-FORMS-019: An AI answer that is not a form is refused and nothing is written, and a question type outside the list becomes a long text column, reported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the volunteer sheet, first read by a provider answering prose
      const ws = await workspace()
      const ai = new AiTestHelper()
      try {
        await writeFile(join(ws.dir, 'volunteer-sheet.pdf'), makeTestPdf(VOLUNTEER_SHEET_TEXT))
        await ai.seedResponse(
          'Harbour Festival volunteer sign-up',
          'This looks like a volunteer form with three questions.'
        )
        const before = await readFile(ws.configPath, 'utf-8')

        // WHEN: it is imported
        const prose = await importWith(ws, ['volunteer-sheet.pdf', '--write'], ai.getEnv())

        // THEN: it is refused and the config is untouched
        expect(prose.exitCode).toBe(1)
        expect(prose.stderr).toContain(
          'Error: The AI provider\'s answer for "volunteer-sheet.pdf" is not a form the import reads, so nothing was written.'
        )
        expect(await readFile(ws.configPath, 'utf-8')).toBe(before)

        // WHEN: the provider answers with a signature question, a type outside the list
        await ai.reset()
        await ai.seedResponse(
          'Harbour Festival volunteer sign-up',
          JSON.stringify({
            title: 'Volunteer sign-up',
            steps: [
              {
                title: 'About you',
                questions: [
                  { label: 'Full name', type: 'short-text', required: true },
                  { label: 'Sign here', type: 'hand-drawn-signature' },
                ],
              },
            ],
          })
        )
        const run = await importWith(ws, ['volunteer-sheet.pdf', '--write'], ai.getEnv())

        // THEN: the form is written, the unknown question a long text column, reported
        expect(run.exitCode, run.stderr).toBe(0)
        expect(await columnsOf(ws.configPath, 'volunteer_sheet_responses')).toEqual([
          ['full_name', 'single-line-text'],
          ['sign_here', 'long-text'],
        ])
        const report = decodeOrThrow(importReportSchema)(JSON.parse(run.stdout))
        expect(report.unmapped).toContainEqual(
          expect.objectContaining({
            domain: 'forms',
            kind: 'question',
            source: 'Sign here (hand-drawn-signature)',
            fallback: 'long-text',
          })
        )
      } finally {
        await ws.cleanup()
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) ONE test for the file.
  // ==========================================================================
  test(
    'CLI-IMPORT-FORMS-REGRESSION: A developer moves a Typeform sign-up form and its responses into a Sovrium table',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const ws = await workspace()
      const vendor = await startFakeVendor()
      try {
        const snapshot = await fetchTypeform(ws, vendor)

        await test.step('CLI-IMPORT-FORMS-001: the form is bound to its responses table', async () => {
          await expectReport(ws, [snapshot, '--write', '--apply'])
          const form = (await readConfig(ws.configPath)).forms.find(
            (entry) => entry.name === TYPEFORM_FIXTURE.form
          )
          expect(form?.submitTo.table).toBe(TYPEFORM_FIXTURE.table)
        })

        await test.step('CLI-IMPORT-FORMS-002: the responses are rows of that table', async () => {
          const result = await ws.db.executeQuery(
            `SELECT COUNT(*) AS n FROM ${TYPEFORM_FIXTURE.table}`
          )
          expect(Number(result.rows[0]?.n)).toBe(TYPEFORM_FIXTURE.responses)
        })

        await test.step('CLI-IMPORT-FORMS-003: jumps are steps and visibility, the score a TODO', async () => {
          const report = await expectReport(ws, [snapshot])
          const form = (await readConfig(ws.configPath)).forms.find(
            (entry) => entry.name === TYPEFORM_FIXTURE.form
          )
          expect(form?.fields.some((field) => field.visibleWhen !== undefined)).toBe(true)
          expect(form?.steps?.length).toBeGreaterThan(1)
          expect(report.todo).toContainEqual(
            expect.objectContaining({
              domain: 'forms',
              original: expect.stringContaining('"score"'),
            })
          )
        })

        await test.step('CLI-IMPORT-FORMS-004: the hidden fields are prefill', async () => {
          const form = (await readConfig(ws.configPath)).forms.find(
            (entry) => entry.name === TYPEFORM_FIXTURE.form
          )
          for (const hidden of TYPEFORM_FIXTURE.hiddenFields)
            expect(JSON.stringify(form?.prefill)).toContain(hidden)
        })

        await test.step('CLI-IMPORT-FORMS-005: Google Forms sections are steps, jumps and grading reported', async () => {
          const gws = await workspace()
          try {
            const gsnapshot = await fetchForm(gws, vendor, `gforms:${GOOGLE_FORM_ID}`, {
              GOOGLE_TOKEN: 'ya29.EXAMPLE-not-a-real-token',
            })
            const report = await expectReport(gws, [gsnapshot, '--write'])
            const form = (await readConfig(gws.configPath)).forms[0]
            expect(form?.steps?.length).toBeGreaterThan(1)
            expect(form?.fields.some((field) => field.visibleWhen !== undefined)).toBe(false)
            expect(report.unmapped).toContainEqual(
              expect.objectContaining({ domain: 'forms', reason: expect.stringMatching(/grad/i) })
            )
            expect(
              report.todo.some((item) => item.domain === 'forms' && /section/i.test(item.reason))
            ).toBe(true)
          } finally {
            await gws.cleanup()
          }
        })

        await test.step('CLI-IMPORT-FORMS-006: Jotform conditions are TODOs, the computed total a column', async () => {
          const jws = await workspace()
          try {
            const jsnapshot = await fetchForm(jws, vendor, `jotform:${JOTFORM_FORM_ID}`, {
              JOTFORM_API_KEY: 'jf_spec_0123456789abcdef',
            })
            const report = await expectReport(jws, [jsnapshot, '--write'])
            const config = await readConfig(jws.configPath)
            const form = config.forms[0]
            expect(form?.fields.some((field) => field.kind === 'calculation')).toBe(false)
            expect(form?.fields.some((field) => field.visibleWhen !== undefined)).toBe(false)
            const table = config.tables.find((entry) => entry.name === form?.submitTo.table)
            expect(table?.fields.map((field) => field.name)).toContain('total')
            expect(
              report.todo.some(
                (item) => item.domain === 'forms' && item.original.includes('visibility')
              )
            ).toBe(true)
          } finally {
            await jws.cleanup()
          }
        })

        await test.step('CLI-IMPORT-FORMS-007: a Microsoft Forms export imports with an inferred definition', async () => {
          const mws = await workspace()
          try {
            const report = await expectReport(mws, [
              MS_FORMS_RESPONSES,
              '--from',
              'microsoft-forms',
              '--write',
              '--apply',
            ])
            const created = report.forms?.created[0]
            expect(created?.definitionInferred).toBe(true)
            expect(report.unmapped).toContainEqual(
              expect.objectContaining({
                domain: 'forms',
                reason: expect.stringMatching(/inferred/i),
              })
            )
            const rows = await mws.db.executeQuery(
              `SELECT COUNT(*) AS n FROM ${created?.table ?? 'missing'}`
            )
            expect(Number(rows.rows[0]?.n)).toBe(created?.responses)
          } finally {
            await mws.cleanup()
          }
        })

        await test.step('CLI-IMPORT-FORMS-009: a Webflow site form is a forms entry its migrated page references, with no responses', async () => {
          const wws = await workspace()
          try {
            const siteExport = await writeWebflowSiteExport(wws.dir)
            const report = await expectReport(wws, [siteExport, '--write'])
            const config = Bun.YAML.parse(await readConfigText(wws.configPath)) as {
              readonly forms: readonly WrittenForm[]
              readonly pages: readonly unknown[]
            }
            const formNames = new Set(config.forms.map((form) => form.name))
            const referenced = [
              ...JSON.stringify(config.pages).matchAll(/"formRef":"([a-z][a-z0-9-]*)"/g),
            ].map((match) => match[1])
            expect(referenced.length).toBeGreaterThan(0)
            for (const name of referenced) expect(formNames.has(name ?? '')).toBe(true)
            const created = report.forms?.created ?? []
            expect(created.length).toBeGreaterThan(0)
            for (const form of created) {
              expect(form.table).toBe(`${form.name.replaceAll('-', '_')}_responses`)
              expect(form.responses).toBe(0)
            }
          } finally {
            await wws.cleanup()
          }
        })
      } finally {
        await ws.cleanup()
      }

      // ── Tally and Fillout, each in its own workspace ──
      const tally = await workspace()
      const fillout = await workspace()
      try {
        await test.step('CLI-IMPORT-FORMS-010: Tally show and require logic is visibility and required, a backward jump a TODO', async () => {
          const snapshot = await fetchForm(
            tally,
            vendor,
            `tally:${TALLY_FIXTURE.formId}`,
            TALLY_FIXTURE.env
          )
          const report = await expectReport(tally, [snapshot, '--write'])
          const upload = (await readConfig(tally.configPath)).forms
            .find((entry) => entry.name === TALLY_FIXTURE.form)
            ?.fields.find((field) => field.column === TALLY_FIXTURE.upload)
          expect(upload?.visibleWhen).toBeDefined()
          expect(upload?.requiredWhen).toBeDefined()
          expect(report.todo).toContainEqual(
            expect.objectContaining({
              reason: expect.stringContaining('jumps back to an earlier question'),
            })
          )
        })

        await test.step('CLI-IMPORT-FORMS-011: a Fillout form is one page, reported once, its signature a degraded attachment', async () => {
          const snapshot = await fetchForm(
            fillout,
            vendor,
            `fillout:${FILLOUT_FIXTURE.formId}`,
            FILLOUT_FIXTURE.env
          )
          const report = await expectReport(fillout, [snapshot, '--write'])
          expect(
            report.unmapped.filter((entry) =>
              entry.reason.includes("Fillout's API does not return")
            )
          ).toHaveLength(1)
          expect(report.tables?.fields).toContainEqual(
            expect.objectContaining({
              field: 'signature',
              type: 'single-attachment',
              outcome: 'degraded',
            })
          )
        })
      } finally {
        await vendor.close()
        await tally.cleanup()
        await fillout.cleanup()
      }

      // ── Documents read into forms, each in its own workspace ──
      const ai = new AiTestHelper()
      const docs = await workspace()
      const office = await startFakeOffice({ pages: VOLUNTEER_SHEET_TEXT })
      try {
        await test.step('CLI-IMPORT-FORMS-013: a Markdown form is read with no AI provider', async () => {
          await writeFile(
            join(docs.dir, 'workshop-feedback.md'),
            '# Workshop feedback\n\n## About\n\nYour email* [email]\n\n## Next\n\nCome again?*\n- ( ) Yes\n- ( ) No\n'
          )
          const run = await importWith(docs, ['workshop-feedback.md', '--write'], {})
          expect(run.exitCode, run.stderr).toBe(0)
          expect(await columnsOf(docs.configPath, 'workshop_feedback_responses')).toEqual([
            ['your_email', 'email'],
            ['come_again', 'single-select'],
          ])
        })

        await test.step('CLI-IMPORT-FORMS-012: a PDF with fillable fields is read with no AI provider, its limit reported', async () => {
          await writeFile(join(docs.dir, 'conference-intake.pdf'), await buildConferenceIntakePdf())
          const run = await importWith(docs, ['conference-intake.pdf', '--write'], {})
          expect(run.exitCode, run.stderr).toBe(0)
          expect(await columnsOf(docs.configPath, INTAKE.table)).toEqual(INTAKE.columns)
          const report = decodeOrThrow(importReportSchema)(JSON.parse(run.stdout))
          expect(report.unmapped).toContainEqual(
            expect.objectContaining({ kind: 'other', source: 'Email address' })
          )
        })

        await test.step('CLI-IMPORT-FORMS-017: a document needing what is not set is refused naming the setting', async () => {
          await writeFile(join(docs.dir, 'volunteer-sheet.pdf'), makeTestPdf(VOLUNTEER_SHEET_TEXT))
          await writeFile(join(docs.dir, 'volunteer-sheet.png'), makeTestPng(320, 200))
          const pdf = await importWith(docs, ['volunteer-sheet.pdf', '--write'], {})
          expect(pdf.stderr).toContain('needs an AI provider (set AI_PROVIDER)')
          const image = await importWith(docs, ['volunteer-sheet.png', '--write'], ai.getEnv())
          expect(image.stderr).toContain('(set AI_VISION=1)')
          expect(await ai.getChatRequests()).toHaveLength(0)
        })

        await test.step('CLI-IMPORT-FORMS-018: a ceiling below the document refuses it, naming the variable', async () => {
          const pages = await importWith(docs, ['volunteer-sheet.pdf', '--write'], {
            ...ai.getEnv(),
            SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES: '1',
          })
          expect(pages.exitCode).toBe(1)
          expect(pages.stderr).toContain('(SOVRIUM_IMPORT_DOCUMENT_MAX_PAGES)')
          const invalid = await importWith(docs, ['volunteer-sheet.pdf', '--write'], {
            ...ai.getEnv(),
            SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS: 'soon',
          })
          expect(invalid.stderr).toContain(
            'SOVRIUM_IMPORT_DOCUMENT_TIMEOUT_MS must be a whole number'
          )
          expect(await ai.getChatRequests()).toHaveLength(0)
        })

        await test.step('CLI-IMPORT-FORMS-019: an answer that is not a form is refused, nothing written', async () => {
          await ai.seedResponse('Harbour Festival volunteer sign-up', 'Three questions, I think.')
          const before = await readFile(docs.configPath, 'utf-8')
          const prose = await importWith(docs, ['volunteer-sheet.pdf', '--write'], ai.getEnv())
          expect(prose.stderr).toContain('is not a form the import reads, so nothing was written.')
          expect(await readFile(docs.configPath, 'utf-8')).toBe(before)
          await ai.reset()
        })

        await test.step('CLI-IMPORT-FORMS-014: a printable PDF is read by the AI provider, marked for review, never quoted', async () => {
          await ai.seedResponse('Harbour Festival volunteer sign-up', VOLUNTEER_FORM_ANSWER)
          const run = await importWith(docs, ['volunteer-sheet.pdf', '--write'], ai.getEnv())
          expect(run.exitCode, run.stderr).toBe(0)
          const report = decodeOrThrow(importReportSchema)(JSON.parse(run.stdout))
          expect(report.forms?.created[0]?.definitionInferred).toBe(true)
          expect(report.todo).toContainEqual(
            expect.objectContaining({ target: 'forms.volunteer-sheet' })
          )
          expect(await columnsOf(docs.configPath, 'volunteer_sheet_responses')).toEqual(
            VOLUNTEER_COLUMNS
          )
          expect(`${run.stdout}\n${run.stderr}`).not.toContain('Badge number 4471-X')
        })

        await test.step('CLI-IMPORT-FORMS-015: a Word file goes through the office engine to the provider', async () => {
          const wws = await workspace()
          try {
            await writeFile(
              join(wws.dir, 'volunteer-sheet.docx'),
              buildDocx({ body: VOLUNTEER_SHEET_TEXT.map((line) => wParagraph(line)).join('') })
            )
            const run = await importWith(wws, ['volunteer-sheet.docx', '--write'], {
              ...ai.getEnv(),
              ...officeEnv(office),
            })
            expect(run.exitCode, run.stderr).toBe(0)
            expect(office.requests).toHaveLength(1)
            expect(await columnsOf(wws.configPath, 'volunteer_sheet_responses')).toEqual(
              VOLUNTEER_COLUMNS
            )
          } finally {
            await wws.cleanup()
          }
        })

        await test.step('CLI-IMPORT-FORMS-016: a picture of a form is sent as a picture with AI_VISION=1', async () => {
          const pws = await workspace()
          try {
            await ai.seedResponse('form', VOLUNTEER_FORM_ANSWER)
            await writeFile(join(pws.dir, 'volunteer-sheet.png'), makeTestPng(320, 200))
            const run = await importWith(pws, ['volunteer-sheet.png', '--write'], {
              ...ai.getEnv(),
              AI_VISION: '1',
            })
            expect(run.exitCode, run.stderr).toBe(0)
            expect(JSON.stringify((await ai.getChatRequests()).at(-1)?.body)).toContain(
              'data:image/png;base64,'
            )
          } finally {
            await pws.cleanup()
          }
        })
      } finally {
        await office.stop()
        await docs.cleanup()
      }
    }
  )
})
