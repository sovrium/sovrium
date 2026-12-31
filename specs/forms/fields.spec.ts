/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { emptyAppTables, expect, getSubmittedDataField, test } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Fields
 *
 * User Story: US-FORMS-FIELDS
 *
 * Covers the FormFieldSchema discriminated union (table-field | standalone |
 * calculation | section | signature) including label/placeholder, default
 * values, hidden submission, prefill from $query, and signature input.
 *
 * `APP-FORMS-175`..`177` (a select renders an empty leading option) keep their own
 * `@regression` sibling.
 *
 * `APP-FORMS-195`..`202` (choices read from a table) and `APP-FORMS-203`..`205`
 * (links and formatting in help text) keep their own `APP-FORMS-FIELDS-REGRESSION-2`.
 *
 * `APP-FORMS-215`..`220` (a choice source reaching a sensitive or hidden column
 * through a computed field or the built-in read rules) pins the refusals; 217 and 220
 * are the controls that keep the refusals from over-refusing. They share
 * `APP-FORMS-FIELDS-REGRESSION-3`.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
    { id: 3, name: 'company', type: 'single-line-text' as const },
    { id: 4, name: 'source', type: 'single-line-text' as const },
    { id: 5, name: 'message', type: 'long-text' as const },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

/**
 * A waitlist-shaped table: one REQUIRED single-select the visitor must answer,
 * one OPTIONAL single-select they may leave alone, and a select carrying a
 * literal default.
 *
 * Deliberately modelled on a real signup form rather than on abstract options,
 * because what `APP-FORMS-175`..`177` describe only shows itself when a select's
 * options are mutually exclusive ANSWERS: with no empty leading option the browser
 * preselects the first one, so `builder` is recorded for a visitor who came for `cloud`
 * and never opened the dropdown. Two options is the minimum that makes a wrong
 * preselection observable.
 *
 * Note what `role` does NOT have: a leading `unspecified` / "Choose…" option.
 * This trio makes inventing one unnecessary — a placeholder smuggled in as a real enum
 * value ends up in the column's option set, in exports, and in every group-by.
 */
const signupsTable = {
  id: 1,
  name: 'signups',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    {
      id: 2,
      name: 'interest',
      type: 'single-select' as const,
      required: true,
      options: [
        { value: 'builder', label: 'Builder' },
        { value: 'cloud', label: 'Cloud' },
      ],
    },
    {
      id: 3,
      name: 'role',
      type: 'single-select' as const,
      options: [
        { value: 'founder', label: 'Founder' },
        { value: 'operations', label: 'Operations' },
        { value: 'engineering', label: 'Engineering' },
      ],
    },
    {
      id: 4,
      name: 'plan',
      type: 'single-select' as const,
      options: [
        { value: 'free', label: 'Free' },
        { value: 'pro', label: 'Pro' },
      ],
    },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

/**
 * Choices read from a table (`APP-FORMS-195`..`202`).
 *
 * `programmes` is closed to anonymous visitors (`read: ['admin']`) and carries
 * two columns that must never reach a public page: a read-restricted
 * `internal_budget` and a sensitive `coordinator_email`. `enrolments.programme`
 * is a many-to-one relationship whose `displayField` is `name`.
 *
 * The field objects that carry `optionsSource` are `as const` so their literal
 * `kind` / `inputType` / `operator` survive into the typed `startServerWithSchema`
 * argument; `withSource` and the structural cases still cast, because they
 * build a field from a loose record on purpose.
 */
const programmesTable = {
  // Ids 11/12, clear of `leadsTable`'s 1: the fields regression boots this app
  // and then the help-text app on ONE database, and a reused table id is read
  // as a RENAME of the table it held before.
  id: 11,
  name: 'programmes',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'code', type: 'single-line-text' as const },
    { id: 3, name: 'active', type: 'checkbox' as const },
    { id: 4, name: 'internal_budget', type: 'single-line-text' as const },
    { id: 5, name: 'coordinator_email', type: 'email' as const },
  ],
  permissions: {
    read: ['admin'],
    fields: [{ field: 'internal_budget', read: ['admin'] }],
  },
}

const enrolmentsTable = {
  id: 12,
  name: 'enrolments',
  fields: [
    { id: 1, name: 'student', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'programme',
      type: 'relationship' as const,
      relatedTable: 'programmes',
      relationType: 'many-to-one',
      displayField: 'name',
    },
    { id: 3, name: 'track', type: 'single-line-text' as const },
  ],
  permissions: {
    read: 'all',
    comment: 'all',
    create: 'all',
    update: 'all',
    delete: 'all',
  } as const,
}

/** A standalone track select fed by the ACTIVE programmes, sorted by name. */
const trackFromProgrammes = {
  kind: 'standalone',
  name: 'track',
  inputType: 'select',
  label: 'Preferred track',
  placeholder: 'Pick a track',
  optionsSource: {
    table: 'programmes',
    displayField: 'name',
    valueField: 'code',
    filter: [{ field: 'active', operator: 'eq', value: true }],
    sort: [{ field: 'name', direction: 'asc' }],
  },
} as const

const enrolForm = {
  id: 1,
  name: 'enrol',
  title: 'Apply for a programme',
  submitTo: { table: 'enrolments' },
  fields: [
    { kind: 'table-field' as const, column: 'student', label: 'Your name', required: true },
    { kind: 'table-field' as const, column: 'programme', label: 'Programme', required: true },
    trackFromProgrammes,
  ],
}

const enrolApp = {
  name: 'enrol-app',
  tables: [programmesTable, enrolmentsTable],
  forms: [enrolForm],
}

/** Three programmes: two active, one closed. Distinctive secrets, so a leak is findable. */
const seedProgrammes = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery(
    `INSERT INTO programmes (name, code, active, internal_budget, coordinator_email) VALUES
      ('MSc Marketing', 'MSCM', true, 'BUDGET-MSCM-480000', 'mscm.office@school.example'),
      ('Executive MBA', 'EMBA', true, 'BUDGET-EMBA-1200000', 'emba.office@school.example'),
      ('Bachelor in Management', 'BBA', false, 'BUDGET-BBA-900000', 'bba.office@school.example')`
  )
}

const programmeId = async (executeQuery: ExecuteQueryFn, name: string): Promise<string> => {
  const result = await executeQuery('SELECT id FROM programmes WHERE name = $1', [name])
  return String(result.rows[0]?.id)
}

/** The application form with a `track` select fed by `optionsSource` (APP-FORMS-201). */
const withSource = (
  optionsSource: Record<string, unknown>,
  access?: { readonly require: 'authenticated' }
) => ({
  name: 'enrol-exposure-app',
  tables: [programmesTable, enrolmentsTable],
  forms: [
    {
      ...enrolForm,
      ...(access === undefined ? {} : { access }),
      fields: [
        { kind: 'table-field' as const, column: 'student', required: true },
        {
          kind: 'standalone',
          name: 'track',
          inputType: 'select',
          optionsSource,
        } as never,
      ],
    },
  ],
})

// ── The design system's Select, driven as a reader drives it ──
//
// A choice field is the Select: a combobox trigger (`data-name` = the field)
// opening a listbox whose options carry their stored value in `data-value`,
// and a hidden input carrying the field's `name`, its value and its
// `required` — the value the form submits and the browser validates.

/** A choice field's Select trigger, found by the name of the field it answers. */
const choiceTrigger = (scope: Page | Locator, name: string): Locator =>
  scope.locator(`[role="combobox"][data-name="${name}"]`)

/** The value a choice field submits: the hidden input carrying the field's name. */
const choiceValue = (scope: Page | Locator, name: string): Locator =>
  scope.locator(`input[name="${name}"]`)

/** The listbox a Select trigger opened. */
const openListbox = (trigger: Locator): Locator => trigger.page().getByRole('listbox')

/** Open a Select and read its options in order — stored value and label — then close it again. */
async function optionsOf(
  trigger: Locator
): Promise<{ readonly value: string; readonly label: string }[]> {
  await trigger.click()
  const listbox = openListbox(trigger)
  await expect(listbox).toBeVisible()
  // The list loads on demand: read it once its options are drawn
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const options = await listbox.getByRole('option').evaluateAll((elements) =>
    elements.map((element) => ({
      value: element.getAttribute('data-value') ?? '',
      label: (element.textContent ?? '').trim(),
    }))
  )
  await trigger.page().keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return options
}

/** The labels of a Select's real options — its leading "no answer" option left out. */
async function realLabels(trigger: Locator): Promise<string[]> {
  return (await optionsOf(trigger)).filter((option) => option.value !== '').map((o) => o.label)
}

/**
 * Open a Select from the keyboard and wait until it can take typing: the
 * trigger is live (not the stand-in shown while the Select loads), its list is
 * open with the options drawn, and focus has moved into the list — typeahead
 * typed any earlier is dropped.
 */
async function expectListboxReady(page: Page, trigger: Locator, option: string): Promise<Locator> {
  await expect(trigger).toBeEnabled()
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  const listbox = page.getByRole('listbox')
  await expect(listbox.getByRole('option', { name: option })).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('[role="listbox"]') !== null))
    .toBe(true)
  return listbox
}

/** Choose a Select's option by the stored value it carries. */
async function pickValue(trigger: Locator, value: string): Promise<void> {
  await trigger.click()
  await openListbox(trigger).locator(`[role="option"][data-value="${value}"]`).click()
}

/** Choose a Select's option by its label. */
async function pickLabel(trigger: Locator, label: string): Promise<void> {
  await trigger.click()
  await openListbox(trigger).getByRole('option', { name: label, exact: true }).click()
}

/**
 * A client book behind a hosted "log a call" form (`APP-FORMS-259`). Each
 * sales rep reads only the accounts she owns — the table's row-level rule —
 * and the form's `account` relationship offers accounts to pick from. The
 * form requires a signed-in visitor, so who is asking is known.
 */
const callLogApp = {
  name: 'call-log-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 41,
      name: 'accounts',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text', required: true },
        { id: 2, name: 'owner_id', type: 'single-line-text' },
      ],
      // `company` is declared readable by everyone who may read the table, as a
      // form's choice label must be (APP-FORMS-219); WHICH rows each reader
      // sees is the row-level rule's to say.
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        fields: [{ field: 'company', read: 'all' }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
    {
      id: 42,
      name: 'call_logs',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'account',
          type: 'relationship',
          relatedTable: 'accounts',
          relationType: 'many-to-one',
          displayField: 'company',
        },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-call',
      title: 'Log a call',
      access: { require: 'authenticated' },
      submitTo: { table: 'call_logs' },
      fields: [
        { kind: 'table-field', column: 'summary', label: 'Summary', required: true },
        { kind: 'table-field', column: 'account', label: 'Account', required: true },
      ],
    },
  ],
} as const

/** Harbor Logistics is the signed-in rep's; Northwind Bakery another rep's. */
const seedAccounts = async (executeQuery: ExecuteQueryFn, ownerId: string): Promise<void> => {
  await executeQuery([
    `INSERT INTO accounts (company, owner_id) VALUES ('Harbor Logistics', '${ownerId}')`,
    "INSERT INTO accounts (company, owner_id) VALUES ('Northwind Bakery', 'another-rep')",
  ])
}

/**
 * Computed columns and built-in read rules as choice sources
 * (`APP-FORMS-215`..`220`).
 *
 * The exposure rules of `APP-FORMS-201` read a column's OWN type and grant.
 * A computed column has neither of its own: a `lookup` or a `rollup` repeats a
 * column of another table, and a `formula` repeats the columns it names. So
 * `cohorts` carries one computed column per way of reaching `programmes`'
 * withheld data — a lookup of the email, a lookup of the read-restricted
 * budget, a formula over the cohort's own phone number — beside a lookup of
 * the programme's plain `name`, which is the control that proves the rule
 * follows the SOURCE rather than refusing computed columns wholesale.
 *
 * `cohorts` declares `permissions.fields`, so the built-in default read rules
 * do not apply to it; `tutors` declares none, so they do — that is the table
 * `APP-FORMS-219`/`220` point at.
 */
const cohortsTable = {
  id: 13,
  name: 'cohorts',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'programme',
      type: 'relationship' as const,
      relatedTable: 'programmes',
      relationType: 'many-to-one',
    },
    {
      id: 3,
      name: 'programme_name',
      type: 'lookup' as const,
      relationshipField: 'programme',
      relatedField: 'name',
    },
    {
      id: 4,
      name: 'coordinator_email_lookup',
      type: 'lookup' as const,
      relationshipField: 'programme',
      relatedField: 'coordinator_email',
    },
    {
      id: 5,
      name: 'budget_lookup',
      type: 'lookup' as const,
      relationshipField: 'programme',
      relatedField: 'internal_budget',
    },
    { id: 6, name: 'tutor_phone', type: 'phone-number' as const },
    {
      id: 7,
      name: 'label_with_phone',
      type: 'formula' as const,
      formula: "name || ' · ' || tutor_phone",
      resultType: 'text',
    },
    { id: 8, name: 'notes', type: 'long-text' as const },
  ],
  permissions: {
    read: ['admin'],
    fields: [{ field: 'notes', read: ['admin'] }],
  },
}

/**
 * The rollup case, kept out of `cohortsTable` so the control in
 * `APP-FORMS-217` never depends on a one-to-many it does not exercise: each
 * cohort's mentors, and a rollup collecting their email addresses.
 */
const cohortsWithMentorEmails = {
  ...cohortsTable,
  fields: [
    ...cohortsTable.fields,
    {
      id: 9,
      name: 'mentors',
      type: 'relationship' as const,
      relatedTable: 'mentors',
      relationType: 'one-to-many',
      reciprocalField: 'cohort',
    },
    {
      id: 10,
      name: 'mentor_emails',
      type: 'rollup' as const,
      relationshipField: 'mentors',
      relatedField: 'email',
      aggregation: 'ARRAYUNIQUE',
    },
  ],
}

const mentorsTable = {
  id: 14,
  name: 'mentors',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const },
    {
      id: 3,
      name: 'cohort',
      type: 'relationship' as const,
      relatedTable: 'cohorts',
      relationType: 'many-to-one',
    },
  ],
}

/**
 * A table with NO `permissions.fields`, so the engine's built-in default read
 * rules decide what a signed-in `member` or `viewer` may read of it: `salary`
 * (a currency column so named) is hidden from a `member`, and every column but
 * a `name` / `title` text is hidden from a `viewer`.
 */
const tutorsTable = {
  id: 15,
  name: 'tutors',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'speciality', type: 'single-line-text' as const },
    { id: 3, name: 'salary', type: 'currency' as const, currency: 'EUR' },
  ],
}

/**
 * The public application form with one extra standalone select, `pick`, fed
 * by the given source over whichever tables the case needs.
 */
const withExtraSource = (
  optionsSource: Record<string, unknown>,
  extraTables: ReadonlyArray<Record<string, unknown>>
) => ({
  name: 'enrol-reach-app',
  tables: [programmesTable, enrolmentsTable, ...extraTables] as never,
  forms: [
    {
      ...enrolForm,
      fields: [
        { kind: 'table-field' as const, column: 'student', required: true },
        {
          kind: 'standalone',
          name: 'pick',
          inputType: 'select',
          label: 'Pick one',
          optionsSource,
        } as never,
      ],
    },
  ],
})

/**
 * Links and light formatting in help text (`APP-FORMS-203`..`205`).
 *
 * The specs pin the inline subset: links (always a new tab), bold, italic,
 * inline code and line breaks — nothing block-level, nothing executable.
 */
const helpTextApp = (fields: ReadonlyArray<Record<string, unknown>>) => ({
  name: 'help-text-app',
  tables: [leadsTable],
  pages: [
    {
      name: 'channels',
      path: '/channels',
      components: [{ type: 'text', element: 'h1', content: 'Channel IDs' }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact Sales',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field', column: 'name', label: 'Your name', required: true },
        ...fields,
      ] as never,
    },
  ],
})

/** The help text under the field whose control is named `name`. */
const helpTextOf = (page: Page, name: string) =>
  page.locator(`.form-field:has([name="${name}"]) .help-text`)

/**
 * Typed columns, sections and the required mark on a hosted form
 * (`APP-FORMS-221`..`225`).
 *
 * An expense claim, because it carries three typed columns — an amount in euros, a VAT
 * rate and a satisfaction rating — beside ordinary text, a select and two long texts,
 * and because it is long enough that an author breaks it into titled sections.
 *
 * Required-ness comes from BOTH places on purpose: `employee`, `category`,
 * `amount` and `purpose` are required by their COLUMN, `vat_rate` by the FIELD
 * (its column is optional). `satisfaction` and `receipt_notes` are optional,
 * and are the controls `APP-FORMS-225` checks the mark does not over-reach to.
 *
 * `auth` is declared only so the specs can read the created record back through
 * the records API as an admin; the form itself is open to anyone.
 */
const expenseClaimsTable = {
  // Id 21, clear of every other table this file boots
  id: 21,
  name: 'expense_claims',
  fields: [
    { id: 1, name: 'employee', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'category',
      type: 'single-select' as const,
      required: true,
      options: [
        { value: 'travel', label: 'Travel' },
        { value: 'meals', label: 'Meals' },
        { value: 'lodging', label: 'Lodging' },
      ],
    },
    {
      id: 3,
      name: 'amount',
      type: 'currency' as const,
      currency: 'EUR',
      precision: 2,
      required: true,
    },
    { id: 4, name: 'vat_rate', type: 'percentage' as const, precision: 1, min: 0, max: 100 },
    { id: 5, name: 'satisfaction', type: 'rating' as const, max: 5 },
    { id: 6, name: 'purpose', type: 'long-text' as const, required: true },
    { id: 7, name: 'receipt_notes', type: 'long-text' as const },
  ],
}

/**
 * The only keys a claim submission may carry: the columns of `expense_claims`,
 * plus `_hp`, the anti-spam honeypot every hosted form posts (empty for a
 * human). A section, having no name, must add nothing to this list.
 */
const EXPENSE_CLAIM_KEYS: ReadonlySet<string> = new Set([
  ...expenseClaimsTable.fields.map((field) => field.name),
  '_hp',
  // The submission's idempotency key rides in the body too, and is never stored.
  '_idempotency',
])

const expenseClaimApp = {
  name: 'expense-claim-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [expenseClaimsTable],
  forms: [
    {
      id: 1,
      name: 'expense-claim',
      title: 'Submit an expense claim',
      access: { require: 'all' as const },
      submitTo: { table: 'expense_claims' },
      fields: [
        { kind: 'table-field' as const, column: 'employee', label: 'Your name' },
        {
          kind: 'section' as const,
          heading: 'Expense details',
          description: 'Amounts are in euros, VAT included.',
        },
        {
          kind: 'table-field' as const,
          column: 'category',
          label: 'Category',
          placeholder: 'Choose a category',
        },
        { kind: 'table-field' as const, column: 'amount', label: 'Amount' },
        { kind: 'table-field' as const, column: 'vat_rate', label: 'VAT rate', required: true },
        { kind: 'table-field' as const, column: 'purpose', label: 'Business purpose' },
        { kind: 'section' as const, heading: 'Your experience' },
        {
          kind: 'table-field' as const,
          column: 'satisfaction',
          label: 'How smooth was the trip?',
        },
        { kind: 'table-field' as const, column: 'receipt_notes', label: 'Notes for accounting' },
      ],
    },
  ],
} as const

const FINANCE_ADMIN = {
  name: 'Inès Moreau',
  email: 'ines.moreau@example.com',
  password: 'SecurePass123!',
} as const

const isClaimSubmission = (url: string, method: string): boolean =>
  method === 'POST' && new URL(url).pathname === '/api/forms/expense-claim/submissions'

/**
 * Answer every required question of the claim except the one a spec is about.
 * Labels are matched loosely: a required mark beside a label is exactly what
 * `APP-FORMS-225` adds, and must not break the other specs.
 */
const fillClaimBasics = async (page: Page): Promise<void> => {
  await page.getByLabel('Your name').fill('Camille Durand')
  await pickValue(page.getByRole('combobox', { name: 'Category' }), 'travel')
  await page.getByLabel('Amount').fill('86.4')
  await page.getByLabel('VAT rate').fill('10')
  await page.getByLabel('Business purpose').fill('Train to Lyon for the Bellecour client workshop')
}

/**
 * Submit the claim and read the created record back through the records API.
 *
 * Named `expect*` because it asserts: the submission succeeds, names the record
 * it created, and that record reads back. It returns BOTH sides — `sent`, the
 * values the page posted, and `stored`, the record's fields as the API returns
 * them — so a criterion can pin the value on the wire and in storage.
 */
const expectClaimStored = async (
  page: Page
): Promise<{ sent: Record<string, unknown>; stored: Record<string, unknown> }> => {
  const [request, response] = await Promise.all([
    page.waitForRequest((r) => isClaimSubmission(r.url(), r.method())),
    page.waitForResponse((r) => isClaimSubmission(r.url(), r.request().method())),
    page.getByRole('button', { name: /submit/i }).click(),
  ])
  expect(response.ok()).toBe(true)
  const sent = request.postDataJSON() as Record<string, unknown>
  const { linkedRecordId } = (await response.json()) as { linkedRecordId: string | null }
  expect(linkedRecordId).toBeTruthy()
  const read = await page.request.get(`/api/tables/expense_claims/records/${linkedRecordId}`)
  expect(read.status()).toBe(200)
  const stored = ((await read.json()) as { fields: Record<string, unknown> }).fields
  return { sent, stored }
}

/** The text of the labels a control is associated with. */
const labelTextOf = (control: ReturnType<Page['locator']>): Promise<string> =>
  control.evaluate((element) =>
    Array.from((element as HTMLInputElement).labels ?? [])
      .map((label) => label.textContent ?? '')
      .join(' ')
  )

/**
 * The vertical position of the top of an element. A hosted form stacks its
 * fields in one column, so "drawn above" and "declared before" are the same
 * statement, and it is the one a reader sees.
 */
const topOf = async (element: ReturnType<Page['locator']>): Promise<number> =>
  (await element.boundingBox())?.y ?? Number.NaN

const activeOnly = {
  table: 'programmes',
  displayField: 'code',
  filter: [{ field: 'active', operator: 'eq' as const, value: true }],
}

/** Active programmes only, offered by code. */
const activeProgrammesApp = {
  name: 'enrol-offered-app',
  tables: [programmesTable, enrolmentsTable],
  forms: [
    {
      id: 1,
      name: 'enrol',
      title: 'Apply for a programme',
      submitTo: { table: 'enrolments' },
      fields: [
        { kind: 'table-field', column: 'student', label: 'Your name', required: true },
        {
          kind: 'table-field',
          column: 'programme',
          label: 'Programme',
          required: true,
          optionsSource: {
            table: 'programmes',
            displayField: 'code',
            filter: [{ field: 'active', operator: 'eq', value: true }],
          },
        },
      ],
    },
  ],
} as const

/** The Executive MBA's own application form: the programme is fixed and hidden. */
const embaApplicationApp = {
  name: 'emba-application',
  tables: [programmesTable, enrolmentsTable],
  forms: [
    {
      id: 1,
      name: 'apply-emba',
      title: 'Apply for the Executive MBA',
      submitTo: { table: 'enrolments' },
      prefill: { programme: '101' },
      fields: [
        { kind: 'table-field' as const, column: 'student', label: 'Your name', required: true },
        {
          kind: 'table-field' as const,
          column: 'programme',
          hidden: true,
          optionsSource: activeOnly,
        },
      ],
    },
  ],
}

/** A campaign form: the programme comes from the link the visitor followed. */
const campaignApplicationApp = {
  name: 'campaign-application',
  tables: [programmesTable, enrolmentsTable],
  forms: [
    {
      id: 1,
      name: 'apply',
      title: 'Apply now',
      submitTo: { table: 'enrolments' },
      prefill: { programme: '$query.programme' },
      fields: [
        { kind: 'table-field' as const, column: 'student', label: 'Your name', required: true },
        {
          kind: 'table-field' as const,
          column: 'programme',
          hidden: true,
          optionsSource: activeOnly,
        },
      ],
    },
  ],
}

/** Two public sessions, one published, one still a draft. */
const sessionsApp = {
  name: 'session-signup-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 51,
      name: 'sessions',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq', value: 'published' } },
      },
    },
    {
      id: 52,
      name: 'signups',
      fields: [
        { id: 1, name: 'attendee', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'session',
          type: 'relationship',
          relatedTable: 'sessions',
          relationType: 'many-to-one',
          displayField: 'title',
        },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'sign-up',
      title: 'Sign up for a session',
      submitTo: { table: 'signups' },
      fields: [
        { kind: 'table-field', column: 'attendee', label: 'Your name', required: true },
        { kind: 'table-field', column: 'session', label: 'Session', required: true },
      ],
    },
  ],
} as const

test.describe('US-FORMS-FIELDS: Form Fields', () => {
  test(
    'APP-FORMS-016: fields[] is required and rejects empty arrays',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A form whose fields array is empty
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'empty-fields-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [], // empty -> rejected by Schema.minItems(1)
            },
          ],
        })
      ).rejects.toThrow(/fields/)
      // THEN: The error names the fields property
    }
  )

  test(
    'APP-FORMS-017: kind: table-field requires column to exist on submitTo.table',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A table-field referencing column "ghost_column" not present on leads
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'unknown-column-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'ghost_column' }, // does not exist on leads
              ],
            },
          ],
        })
      ).rejects.toThrow(/ghost_column.*leads/)
      // THEN: Error names BOTH the missing column and the table
    }
  )

  test(
    'APP-FORMS-018: kind: table-field is rejected when submitTo.table is unset',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A table-field on a form with no submitTo.table
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'no-submit-table-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'feedback',
              title: 'Feedback',
              submitTo: { storeSubmission: true }, // no table set
              fields: [{ kind: 'table-field', column: 'email' }],
            },
          ],
        })
      ).rejects.toThrow(/table-field.*submitTo\.table/)
      // THEN: The error explains that table-field requires submitTo.table
    }
  )

  test(
    'APP-FORMS-019: kind: standalone requires name and inputType; name unique within form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Two standalone fields sharing the same name "comment"
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'duplicate-field-app',
          forms: [
            {
              id: 1,
              name: 'feedback',
              title: 'Feedback',
              submitTo: { storeSubmission: true },
              fields: [
                { kind: 'standalone', name: 'comment', inputType: 'long-text' },
                { kind: 'standalone', name: 'comment', inputType: 'short-text' }, // duplicate name
              ],
            },
          ],
        })
      ).rejects.toThrow(/comment.*duplicate/)
      // THEN: Error names the duplicate field name
    }
  )

  test(
    'APP-FORMS-020: field identifiers (column or name) must be unique within a form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A table-field referencing "email" AND a standalone named "email"
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'cross-kind-dup-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'email' },
                { kind: 'standalone', name: 'email', inputType: 'email' }, // collision
              ],
            },
          ],
        })
      ).rejects.toThrow(/email.*duplicate/)
      // THEN: The cross-kind collision is caught
    }
  )

  test(
    'APP-FORMS-021: label, placeholder, helpText accept literals and $t: i18n keys',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A form with literal label/placeholder and i18n field labels via app.languages.translations
      await startServerWithSchema({
        name: 'i18n-app',
        tables: [leadsTable],
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
          translations: {
            en: { 'forms.contact.name.label': 'Your name' },
          },
        },
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              {
                kind: 'table-field',
                column: 'name',
                label: '$t:forms.contact.name.label',
                placeholder: 'Jane Doe',
                helpText: 'Free text help',
              },
            ],
          },
        ],
      })

      // WHEN: Server renders the form
      const response = await request.get('/forms/contact')

      // THEN: Resolved English text replaces the $t: key, literals pass through unchanged
      const html = await response.text()
      expect(html).toContain('Your name')
      expect(html).toContain('Jane Doe')
      expect(html).toContain('Free text help')
      expect(html).not.toContain('$t:forms.contact.name.label')
    }
  )

  test(
    'APP-FORMS-022: defaultValue accepts literal and $query.{name} / $now references',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A form with hidden source field defaulted from $query.utm_source.
      // `name` is also declared because the leads table requires it (NOT NULL);
      // this keeps the focus of the test on the `$query` resolution rather
      // than the table-level not-null constraint.
      await startServerWithSchema({
        name: 'prefill-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
              {
                kind: 'table-field',
                column: 'source',
                hidden: true,
                defaultValue: '$query.utm_source',
              },
            ],
          },
        ],
      })

      // WHEN: A submitter posts with utm_source=newsletter in the URL
      const submission = await request.post(
        '/api/forms/contact/submissions?utm_source=newsletter',
        {
          data: { name: 'Pre Submitter', email: 'pre@example.com' },
        }
      )
      expect(submission.status()).toBe(201)

      // THEN: The leads.source column captures "newsletter" (resolved $query)
      const result = await executeQuery('SELECT source FROM leads WHERE email = $1', [
        'pre@example.com',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly source: string }>
      expect(rows[0]?.source).toBe('newsletter')
    }
  )

  test(
    'APP-FORMS-023: hidden: true does not render but defaultValue is still submitted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A hidden field "source" with literal default "website". `name`
      // is also declared because the leads table requires it (NOT NULL);
      // this keeps the focus on hidden-default-overlay rather than table
      // not-null constraints.
      await startServerWithSchema({
        name: 'hidden-default-app',
        tables: [leadsTable],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'source', hidden: true, defaultValue: 'website' },
            ],
          },
        ],
      })

      // WHEN: A submitter posts WITHOUT supplying source
      const html = await (await request.get('/forms/contact')).text()
      // THEN: The hidden field input is not in the rendered form
      expect(html).not.toMatch(/<input[^>]*name="source"[^>]*type="(text|hidden)"[^>]*>/)

      const submission = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Hidden Submitter', email: 'h@example.com' },
      })
      expect(submission.status()).toBe(201)

      // THEN: leads.source still captures "website" (default applied server-side)
      const result = await executeQuery('SELECT source FROM leads WHERE email = $1', [
        'h@example.com',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly source: string }>
      expect(rows[0]?.source).toBe('website')
    }
  )

  test(
    'APP-FORMS-024: a signature field renders its well and stores a submitted drawing as a server-authored signature, refusing a browser-composed value',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A form with a signature field, its answer kept in the submission ledger
      await startServerWithSchema({
        name: 'sig-app',
        forms: [
          {
            id: 1,
            name: 'agree',
            title: 'Sign here',
            submitTo: { storeSubmission: true },
            fields: [{ kind: 'signature', name: 'sig', label: 'Sign here', required: true }],
          },
        ],
      })

      // WHEN: We render the form
      const html = await (await request.get('/forms/agree')).text()

      // THEN: The HTML contains the signature well
      expect(html).toMatch(/<canvas[^>]*signature/i)

      // WHEN: a client posts a base64 data URL it composed itself
      const composed = await request.post('/api/forms/agree/submissions', {
        data: {
          sig: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        },
      })

      // THEN: it is refused naming the field, and nothing is stored
      expect(composed.status()).toBe(400)
      expect(JSON.stringify(await composed.json())).toContain('sig')

      // WHEN: the drawing is posted as PNG bytes with the signer's consent
      const drawn = await request.post('/api/forms/agree/submissions', {
        multipart: {
          sig: {
            name: 'signature.png',
            mimeType: 'image/png',
            buffer: Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
              'base64'
            ),
          },
          'sig.consent': 'true',
        },
      })

      // THEN: the ledger holds a version 2 value the server wrote, with the label as its statement
      expect(drawn.status()).toBe(201)
      const stored = await getSubmittedDataField(executeQuery, 'agree', 'sig')
      const value = (typeof stored === 'string' ? JSON.parse(stored) : stored) as Record<
        string,
        unknown
      >
      expect(value).toMatchObject({ version: 2, method: 'drawn', statement: 'Sign here' })
      expect(String(value.image)).not.toMatch(/^data:/)
    }
  )

  test(
    'APP-FORMS-025: type-mismatched defaultValue fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A standalone number field whose defaultValue is a string "two"
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'type-mismatch-app',
          forms: [
            {
              id: 1,
              name: 'count',
              title: 'Count',
              submitTo: { storeSubmission: true },
              fields: [
                {
                  kind: 'standalone',
                  name: 'count',
                  inputType: 'number',
                  defaultValue: 'two', // string default on a number field
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/count.*number.*defaultValue/)
      // THEN: Error names the field, expected type, and the bad default
    }
  )

  test(
    'APP-FORMS-151: table-field bound to a user-typed column renders a user picker (NOT plain text input)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a form with a user-typed `table-field`. The renderer's field-type → input
      // dispatch maps (INPUT_TYPE_MAP, TABLE_FIELD_INPUT_TYPE_MAP) must
      // route 'user' to a picker, not the text-input default. Interlocks
      // with APP-FORMS-110: a text input lets users submit garbage that 422s on FK.
      await startServerWithSchema({
        name: 'user-picker-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'clients',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email_contact', type: 'email' },
              { name: 'referent_dossier', type: 'user', allowMultiple: false },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'nouveau-client',
            title: 'Nouveau client',
            submitTo: { table: 'clients' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email_contact' },
              { kind: 'table-field', column: 'referent_dossier' },
            ],
          },
        ],
        pages: [
          {
            name: 'nouveau',
            path: '/nouveau',
            components: [{ type: 'form', formRef: 'nouveau-client' }],
          },
        ],
      })

      // WHEN: the form renders
      await page.goto('/nouveau')

      // THEN: the email field still renders as <input type="email"> (sanity:
      // the type-aware dispatch already works for email).
      await expect(page.locator('input[type="email"][name="email_contact"]')).toBeVisible()

      // THEN: the user field renders as a picker, NOT a plain text input.
      // The picker is identified by `data-field-type="user"` regardless of
      // whether it's a native <select>, an island combobox, or a
      // SearchableSelect — the marker is the contract the spec asserts.
      const userField = page.locator('[data-field-type="user"][data-field-name="referent_dossier"]')
      await expect(userField).toBeVisible()

      // AND: it is NOT just a plain <input type="text">. Either a <select>, a
      // [role="combobox"], or an island
      // root (`[data-island]`) is acceptable.
      const isPicker = await userField.evaluate((el) => {
        if (el.tagName === 'SELECT') return true
        if (el.getAttribute('role') === 'combobox') return true
        if (el.hasAttribute('data-island')) return true
        // Reject the plain text input fallback explicitly
        if (el.tagName === 'INPUT' && (el.getAttribute('type') ?? 'text') === 'text') {
          return false
        }
        // Allow a wrapper that *contains* a combobox/select.
        const inner = el.querySelector('select, [role="combobox"], [data-island]')
        return inner !== null
      })
      expect(isPicker).toBe(true)
    }
  )

  test(
    'APP-FORMS-152: user-typed column with allowMultiple: true renders a multi-select user picker',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a form with a user-typed `table-field` declaring
      // `allowMultiple: true` (reviewers, assignees).
      await startServerWithSchema({
        name: 'multi-user-picker-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'projets',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'reviewers', type: 'user', allowMultiple: true },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'new-projet',
            title: 'New projet',
            submitTo: { table: 'projets' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'reviewers' },
            ],
          },
        ],
        pages: [
          {
            name: 'new-projet',
            path: '/new-projet',
            components: [{ type: 'form', formRef: 'new-projet' }],
          },
        ],
      })

      // WHEN: the form renders
      await page.goto('/new-projet')

      // THEN: the user field renders as a multi-select picker
      const userField = page.locator('[data-field-type="user"][data-field-name="reviewers"]')
      await expect(userField).toBeVisible()
      await expect(userField).toHaveAttribute('data-allow-multiple', 'true')
    }
  )

  test(
    'APP-FORMS-175: a required select preselects nothing and shows its placeholder on the trigger, lists only its real options, and required blocks submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a form whose REQUIRED `interest` field is bound to a two-option
      // single-select column and declares a placeholder
      await startServerWithSchema({
        name: 'required-select-app',
        tables: [signupsTable],
        forms: [
          {
            id: 1,
            name: 'signup',
            title: 'Join the waitlist',
            access: { require: 'all' },
            submitTo: { table: 'signups' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              {
                kind: 'table-field',
                column: 'interest',
                required: true,
                label: 'Which product?',
                placeholder: 'Choose a product',
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the form carrying no query parameter — the bare
      // arrival a footer link, a shared URL or a search result produces
      await page.goto('/forms/signup')

      const select = choiceTrigger(page, 'interest')
      const submitted = choiceValue(page, 'interest')

      // THEN: NOTHING is selected.
      //
      // With its options drawn bare, a browser applies its own rule — no empty option,
      // therefore the first one is selected — and `interest` would read `builder`
      // before the visitor has touched the page: the data would be silently WRONG
      // rather than missing, and `required` could not catch it, because something is
      // always selected.
      await expect(submitted).toHaveValue('')

      // AND: the trigger reads the field's `placeholder` while nothing is
      // chosen. The designed Select has a natural empty state, so on a
      // REQUIRED field the placeholder is the trigger's text and never a row of
      // the list: a row would be announced as the current, choosable answer,
      // and choosing it would send the very emptiness the server refuses.
      // (An OPTIONAL select keeps its leading "no answer" row: APP-FORMS-177.)
      await expect(select).toContainText('Choose a product')

      // AND: the list offers the real options and nothing else, none selected.
      // Positive control: both real options are still offered.
      const offered = await optionsOf(select)
      expect(offered.map((option) => option.value)).toEqual(['builder', 'cloud'])
      await expect(
        openListbox(select).locator('[role="option"][aria-selected="true"]')
      ).toHaveCount(0)
      await page.keyboard.press('Escape')

      // AND: `required` BITES. This is the reason the empty option is worth rendering
      // at all: the browser refuses to submit the untouched control, which is what
      // `required: true` claims. Asserted through the browser's own
      // constraint-validation verdict rather than through a submission attempt, so the
      // check cannot pass for some unrelated reason the form happened to reject on.
      expect(await submitted.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false)
      expect(await submitted.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(
        true
      )

      // AND: answering clears the block — the guard stops the visitor exactly
      // once, at the answer it needs, and never again.
      await pickValue(select, 'cloud')
      await expect(submitted).toHaveValue('cloud')
      expect(await submitted.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true)
    }
  )

  test(
    'APP-FORMS-176: a $query prefill or a literal defaultValue selects its own option; an optional select keeps its empty option, unselected, and a required one has none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same required select, prefilled from the query string the
      // way a product landing page links into it — plus a second select
      // carrying a literal `defaultValue`, so both routes to an initial value
      // are covered in one boot
      await startServerWithSchema({
        name: 'prefilled-select-app',
        tables: [signupsTable],
        forms: [
          {
            id: 1,
            name: 'signup',
            title: 'Join the waitlist',
            access: { require: 'all' },
            submitTo: { table: 'signups' },
            prefill: { interest: '$query.interest' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              {
                kind: 'table-field',
                column: 'interest',
                required: true,
                label: 'Which product?',
                placeholder: 'Choose a product',
              },
              {
                kind: 'table-field',
                column: 'plan',
                label: 'Plan',
                placeholder: 'Choose a plan',
                defaultValue: 'pro',
              },
            ],
          },
        ],
      })

      // WHEN: the visitor arrives from the Cloud landing page
      await page.goto('/forms/signup?interest=cloud')

      const interest = choiceValue(page, 'interest')
      const plan = choiceValue(page, 'plan')

      // THEN: the resolved value WINS. Adding an empty option must not cost the
      // prefill contract (APP-FORMS-022) — a reader who already answered the
      // question by clicking must not be asked it again.
      await expect(interest).toHaveValue('cloud')
      await expect(plan).toHaveValue('pro')

      // AND: the optional plan keeps its leading "no answer" option, not
      // selected, so the reader can still take the answer back; the required
      // interest lists only its real options (APP-FORMS-175)
      expect((await optionsOf(choiceTrigger(page, 'plan')))[0]?.value).toBe('')
      await page.keyboard.press('Escape')
      expect((await optionsOf(choiceTrigger(page, 'interest'))).map((o) => o.value)).toEqual([
        'builder',
        'cloud',
      ])
      await page.keyboard.press('Escape')

      // AND: neither blocks submission, because both hold a real answer
      expect(await interest.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true)
      expect(await plan.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true)
    }
  )

  test(
    'APP-FORMS-177: an optional select can express no answer — left untouched it submits empty and stores NULL rather than its first option',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a form with one required email and one OPTIONAL `role` select
      await startServerWithSchema({
        name: 'optional-select-app',
        tables: [signupsTable],
        forms: [
          {
            id: 1,
            name: 'signup',
            title: 'Join the waitlist',
            access: { require: 'all' },
            submitTo: { table: 'signups' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'interest', required: true, label: 'Which product?' },
              {
                kind: 'table-field',
                column: 'role',
                required: false,
                label: 'Your role',
                placeholder: 'Prefer not to say',
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the form
      await page.goto('/forms/signup')

      const role = choiceValue(page, 'role')

      // THEN: the optional select starts empty too. An optional field that preselected
      // would record an answer the visitor was never obliged to give, and because it is
      // optional, nothing would ever query it.
      await expect(role).toHaveValue('')
      expect((await optionsOf(choiceTrigger(page, 'role')))[0]).toEqual({
        value: '',
        label: 'Prefer not to say',
      })

      // AND: leaving it empty is VALID, since the field is optional — the empty
      // option is an answer here ("none"), not a blocked state
      expect(await role.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true)

      // WHEN: the visitor fills only what was asked of them and submits
      await page.getByLabel(/email/i).fill('quiet@example.com')
      await pickValue(choiceTrigger(page, 'interest'), 'cloud')
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
        ),
        page.getByRole('button', { name: /submit/i }).click(),
      ])
      expect(response.ok()).toBe(true)

      // THEN: the stored row records NO role — NULL, not the first option, and
      // not the empty string either. The empty string matters: `role` is a
      // single-select and its column carries a CHECK constraint over the
      // declared option values, so an un-coerced `''` would be rejected by the
      // database rather than stored. "No answer" has exactly one
      // representation, and it is NULL.
      await expect
        .poll(
          async () => {
            const result = await executeQuery(
              "SELECT role FROM signups WHERE email = 'quiet@example.com'"
            )
            return (result.rows[0]?.role as string | undefined) ?? null
          },
          { timeout: 10_000 }
        )
        .toBeNull()

      // AND: the answers the visitor DID give were stored — positive control,
      // so a submission that silently failed cannot pass the NULL check above
      // by storing nothing at all
      const stored = await executeQuery(
        "SELECT interest FROM signups WHERE email = 'quiet@example.com'"
      )
      expect(stored.rows[0]?.interest).toBe('cloud')
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // Choices read from a table. See the note above `programmesTable`.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-FORMS-195: a standalone select with optionsSource offers one choice per matching row on a public form whose visitors cannot read the table',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: a public application form whose `track` select reads the active
      // programmes, sorted by name, from a table only admins may read
      await startServerWithSchema(enrolApp)
      await seedProgrammes(executeQuery)

      // AND: the table really is closed to an anonymous caller — positive
      // control, so the choices below cannot come from a public read
      const direct = await request.get('/api/tables/programmes/records')
      expect(direct.ok()).toBe(false)

      // WHEN: an anonymous visitor opens the form
      await page.goto('/forms/enrol')

      // THEN: the select offers exactly the active programmes, in name order,
      // labelled by `displayField` and valued by `valueField`
      expect(await realLabels(choiceTrigger(page, 'track'))).toEqual([
        'Executive MBA',
        'MSc Marketing',
      ])
      const values = (await optionsOf(choiceTrigger(page, 'track')))
        .map((option) => option.value)
        .filter((value) => value !== '')
      expect(values).toEqual(['EMBA', 'MSCM'])

      // AND: the closed programme is filtered out
      expect(await realLabels(choiceTrigger(page, 'track'))).not.toContain('Bachelor in Management')

      // AND: the empty leading "no answer" option is still first (APP-FORMS-175)
      expect((await optionsOf(choiceTrigger(page, 'track')))[0]?.value).toBe('')
    }
  )

  test(
    'APP-FORMS-196: a row added to the source table is offered on the next page load with no redeploy',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the application form, served once with two active programmes
      await startServerWithSchema(enrolApp)
      await seedProgrammes(executeQuery)
      await page.goto('/forms/enrol')
      expect(await realLabels(choiceTrigger(page, 'track'))).toHaveLength(2)

      // WHEN: an admin opens a new programme — a row, not a config change
      await executeQuery(
        "INSERT INTO programmes (name, code, active) VALUES ('MSc Data Science', 'MSCDS', true)"
      )

      // AND: the visitor reloads the form
      await page.reload()

      // THEN: the new programme is offered, in its sorted place, by both the
      // standalone track select and the relationship select
      expect(await realLabels(choiceTrigger(page, 'track'))).toEqual([
        'Executive MBA',
        'MSc Data Science',
        'MSc Marketing',
      ])
      expect(await realLabels(choiceTrigger(page, 'programme'))).toHaveLength(4)
      expect(await realLabels(choiceTrigger(page, 'programme'))).toContain('MSc Data Science')
    }
  )

  test(
    'APP-FORMS-197: the browser makes no records API request for the choices and no other column reaches the served page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the application form, over a table whose rows carry a
      // read-restricted budget and a coordinator email
      await startServerWithSchema(enrolApp)
      await seedProgrammes(executeQuery)

      // WHEN: an anonymous visitor opens the form and picks a track, while
      // every request the page makes is recorded
      const requested: string[] = []
      page.on('request', (r) => requested.push(new URL(r.url()).pathname))
      await page.goto('/forms/enrol')
      await pickValue(choiceTrigger(page, 'track'), 'EMBA')
      await pickLabel(choiceTrigger(page, 'programme'), 'MSc Marketing')

      // THEN: the choices were rendered — positive control, since an empty page
      // also makes no API request
      expect(await realLabels(choiceTrigger(page, 'track'))).toHaveLength(2)

      // AND: nothing under the records API was requested; the choices arrived
      // in the served HTML
      expect(requested.filter((path) => path.startsWith('/api/tables/'))).toEqual([])

      // AND: the served page — markup and any inline runtime config alike —
      // carries none of the columns the form did not name
      const html = await (await request.get('/forms/enrol')).text()
      for (const secret of [
        'BUDGET-MSCM-480000',
        'BUDGET-EMBA-1200000',
        'mscm.office@school.example',
        'emba.office@school.example',
        'internal_budget',
        'coordinator_email',
      ]) {
        expect(html).not.toContain(secret)
      }
      // AND: the named columns are there — the check above is not vacuous
      expect(html).toContain('Executive MBA')
      expect(html).toContain('EMBA')
    }
  )

  test(
    'APP-FORMS-198: a relationship table-field renders a select of the related rows and stores the picked id, on a single page and on a later step',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two forms over `enrolments` — one single-page, one asking the
      // programme on its second step. Neither names `optionsSource`: the
      // relationship column's own `relatedTable` + `displayField` suffice.
      await startServerWithSchema({
        name: 'enrol-relationship-app',
        tables: [programmesTable, enrolmentsTable],
        forms: [
          {
            id: 1,
            name: 'enrol',
            title: 'Apply for a programme',
            submitTo: { table: 'enrolments' },
            fields: [
              { kind: 'table-field', column: 'student', label: 'Your name', required: true },
              { kind: 'table-field', column: 'programme', label: 'Programme', required: true },
            ],
          },
          {
            id: 2,
            name: 'enrol-steps',
            title: 'Apply, step by step',
            submitTo: { table: 'enrolments' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'student', label: 'Your name', required: true },
              { kind: 'table-field', column: 'programme', label: 'Programme', required: true },
            ],
            steps: [
              { id: 'who', title: 'About you', fields: ['student'] },
              { id: 'what', title: 'Your programme', fields: ['programme'] },
            ],
          },
        ],
      })
      await seedProgrammes(executeQuery)
      const marketingId = await programmeId(executeQuery, 'MSc Marketing')

      // WHEN: a visitor opens the single-page form
      await page.goto('/forms/enrol')

      // THEN: Programme is a select of every programme, labelled by name and
      // valued by row id — never a text box, which could only be answered with
      // a name the relationship column refuses
      const programme = choiceTrigger(page, 'programme')
      await expect(programme).toBeVisible()
      await expect(page.getByRole('textbox', { name: /programme/i })).toHaveCount(0)
      expect(await realLabels(choiceTrigger(page, 'programme'))).toHaveLength(3)
      expect(await optionsOf(programme)).toContainEqual({
        value: marketingId,
        label: 'MSc Marketing',
      })

      // WHEN: they pick MSc Marketing and submit
      await page.getByLabel('Your name').fill('Ines Laurent')
      await pickLabel(programme, 'MSc Marketing')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the enrolment links to that programme's row
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT programme FROM enrolments WHERE student = $1', [
            'Ines Laurent',
          ])
          return result.rows[0] ? String(result.rows[0].programme) : null
        })
        .toBe(marketingId)

      // WHEN: another visitor walks the multi-step form to its second step
      await page.goto('/forms/enrol-steps')
      await page.getByLabel('Your name').fill('Tom Becker')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the step fragment renders the same select with the same rows
      await expect(choiceTrigger(page, 'programme')).toBeVisible()
      expect(await realLabels(choiceTrigger(page, 'programme'))).toHaveLength(3)

      // WHEN: they pick one and submit
      await pickLabel(choiceTrigger(page, 'programme'), 'MSc Marketing')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the id is stored from the step too
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT programme FROM enrolments WHERE student = $1', [
            'Tom Becker',
          ])
          return result.rows[0] ? String(result.rows[0].programme) : null
        })
        .toBe(marketingId)
    }
  )

  test(
    'APP-FORMS-199: optionsSource on a relationship table-field overrides the default choices on a single page and on a later step',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the programme relationship offered by CODE, active programmes
      // only, sorted by code — on a single-page form and on step 2 of another
      const activeByCode = {
        kind: 'table-field',
        column: 'programme',
        label: 'Programme code',
        required: true,
        optionsSource: {
          table: 'programmes',
          displayField: 'code',
          filter: [{ field: 'active', operator: 'eq', value: true }],
          sort: [{ field: 'code', direction: 'asc' }],
        },
      } as const
      await startServerWithSchema({
        name: 'enrol-override-app',
        tables: [programmesTable, enrolmentsTable],
        forms: [
          {
            id: 1,
            name: 'enrol',
            title: 'Apply for a programme',
            submitTo: { table: 'enrolments' },
            fields: [
              { kind: 'table-field', column: 'student', label: 'Your name', required: true },
              activeByCode,
            ],
          },
          {
            id: 2,
            name: 'enrol-steps',
            title: 'Apply, step by step',
            submitTo: { table: 'enrolments' },
            layout: 'multi-step',
            fields: [
              { kind: 'table-field', column: 'student', label: 'Your name', required: true },
              activeByCode,
            ],
            steps: [
              { id: 'who', title: 'About you', fields: ['student'] },
              { id: 'what', title: 'Your programme', fields: ['programme'] },
            ],
          },
        ],
      })
      await seedProgrammes(executeQuery)
      const embaId = await programmeId(executeQuery, 'Executive MBA')

      // WHEN: a visitor opens the single-page form
      await page.goto('/forms/enrol')

      // THEN: the override wins over the column's defaults — codes rather than
      // names, the closed BBA filtered out, code order — while the stored value
      // is still the row id (`valueField` defaults to `id`)
      expect(await realLabels(choiceTrigger(page, 'programme'))).toEqual(['EMBA', 'MSCM'])
      expect(await optionsOf(choiceTrigger(page, 'programme'))).toContainEqual({
        value: embaId,
        label: 'EMBA',
      })

      // WHEN: another visitor reaches the programme on step 2 of the guided form
      await page.goto('/forms/enrol-steps')
      await page.getByLabel('Your name').fill('Lea Moreau')
      await page.getByRole('button', { name: 'Next' }).click()

      // THEN: the step fragment honours the same override
      expect(await realLabels(choiceTrigger(page, 'programme'))).toEqual(['EMBA', 'MSCM'])

      // WHEN: they pick EMBA and submit
      await pickLabel(choiceTrigger(page, 'programme'), 'EMBA')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the enrolment links to the Executive MBA row
      await expect
        .poll(async () => {
          const result = await executeQuery('SELECT programme FROM enrolments WHERE student = $1', [
            'Lea Moreau',
          ])
          return result.rows[0] ? String(result.rows[0].programme) : null
        })
        .toBe(embaId)
    }
  )

  test(
    'APP-FORMS-200: structural mistakes in a choice source are refused at load, naming the form and the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: five configs, each wrong in one structural way
      const withTrack = (track: Record<string, unknown>) => ({
        name: 'enrol-structure-app',
        tables: [programmesTable, enrolmentsTable],
        forms: [
          {
            ...enrolForm,
            fields: [
              { kind: 'table-field' as const, column: 'student', required: true },
              track as never,
            ],
          },
        ],
      })
      const source = { table: 'programmes', displayField: 'name' }

      // WHEN/THEN: `options` and `optionsSource` together are mutually exclusive
      await expect(
        startServerWithSchema(
          withTrack({
            kind: 'standalone',
            name: 'track',
            inputType: 'select',
            options: [{ value: 'EMBA', label: 'Executive MBA' }],
            optionsSource: source,
          })
        )
      ).rejects.toThrow(/enrol.*track.*mutually exclusive/)

      // WHEN/THEN: an unknown table is refused, naming it
      await expect(
        startServerWithSchema(
          withTrack({
            kind: 'standalone',
            name: 'track',
            inputType: 'select',
            optionsSource: { table: 'programs', displayField: 'name' },
          })
        )
      ).rejects.toThrow(/enrol.*track.*programs/)

      // WHEN/THEN: a displayField the table does not declare is refused
      await expect(
        startServerWithSchema(
          withTrack({
            kind: 'standalone',
            name: 'track',
            inputType: 'select',
            optionsSource: { table: 'programmes', displayField: 'title' },
          })
        )
      ).rejects.toThrow(/enrol.*track.*title.*programmes/)

      // WHEN/THEN: optionsSource on an input that offers no choices is refused
      await expect(
        startServerWithSchema(
          withTrack({
            kind: 'standalone',
            name: 'track',
            inputType: 'short-text',
            optionsSource: source,
          })
        )
      ).rejects.toThrow(/enrol.*track.*optionsSource/)

      // WHEN/THEN: a visible relationship field with no column displayField and
      // no optionsSource is refused — there is nothing to label its choices with
      await expect(
        startServerWithSchema({
          name: 'enrol-structure-app',
          tables: [
            programmesTable,
            {
              ...enrolmentsTable,
              fields: enrolmentsTable.fields.map((field) =>
                field.name === 'programme'
                  ? {
                      id: 2,
                      name: 'programme',
                      type: 'relationship' as const,
                      relatedTable: 'programmes',
                      relationType: 'many-to-one',
                    }
                  : field
              ),
            },
          ],
          forms: [
            {
              ...enrolForm,
              fields: [
                { kind: 'table-field' as const, column: 'student', required: true },
                { kind: 'table-field' as const, column: 'programme', required: true },
              ],
            },
          ],
        })
      ).rejects.toThrow(/enrol.*programme.*displayField/)
    }
  )

  test(
    'APP-FORMS-201: a choice source exposing a restricted or sensitive column, or filtering on currentUser on a public form, is refused at load',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the application form over `programmes`, whose `internal_budget`
      // is read-restricted and whose `coordinator_email` is an email column,
      // each config pointing its track select at one of them

      // WHEN/THEN: a displayField the table withholds from its readers
      // (`permissions.fields[].read: ['admin']`) is refused — a public form must
      // not publish what the table hides
      await expect(
        startServerWithSchema(withSource({ table: 'programmes', displayField: 'internal_budget' }))
      ).rejects.toThrow(/enrol.*track.*internal_budget.*read/)

      // WHEN/THEN: a sensitive column type (an email) is refused as a label
      await expect(
        startServerWithSchema(
          withSource({ table: 'programmes', displayField: 'coordinator_email' })
        )
      ).rejects.toThrow(/enrol.*track.*coordinator_email.*email/)

      // WHEN/THEN: the same sensitive column is refused as a stored value too
      await expect(
        startServerWithSchema(
          withSource({ table: 'programmes', displayField: 'name', valueField: 'coordinator_email' })
        )
      ).rejects.toThrow(/enrol.*track.*coordinator_email.*email/)

      // WHEN/THEN: a `$currentUser` filter on a form nobody signs in to is refused
      const perUser = {
        table: 'programmes',
        displayField: 'name',
        filter: [{ field: 'code', operator: 'eq', value: '$currentUser.id' }],
      }
      await expect(startServerWithSchema(withSource(perUser))).rejects.toThrow(
        /enrol.*track.*\$currentUser/
      )

      // AND: the same filter boots once the form requires a signed-in visitor —
      // the positive control that makes the refusal above about access, not
      // about the filter itself
      await startServerWithSchema(withSource(perUser, { require: 'authenticated' }))
    }
  )

  test(
    'APP-FORMS-202: choices read from a table are offered in a formRef page embed and in a formRef dialog',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the application form embedded on a page, and wrapped by a dialog
      // on another page
      await startServerWithSchema({
        ...enrolApp,
        pages: [
          {
            name: 'apply',
            path: '/apply',
            components: [{ type: 'form', formRef: 'enrol' } as never],
          },
          {
            name: 'programmes-overview',
            path: '/programmes',
            components: [
              {
                type: 'button',
                props: {
                  id: 'open-apply-btn',
                  label: 'Apply now',
                  interactions: { click: { modal: 'apply-dialog' } },
                },
              },
              {
                type: 'dialog',
                props: { id: 'apply-dialog', title: 'Apply' },
                formRef: 'enrol',
              } as never,
            ],
          },
        ],
      })
      await seedProgrammes(executeQuery)

      // WHEN: a visitor opens the page that embeds the form
      await page.goto('/apply')

      // THEN: both table-backed selects carry their rows — read by the page
      // resolver and handed to the embed, which renders synchronously
      expect(await realLabels(choiceTrigger(page, 'track'))).toEqual([
        'Executive MBA',
        'MSc Marketing',
      ])
      expect(await realLabels(choiceTrigger(page, 'programme'))).toHaveLength(3)

      // WHEN: a visitor opens the dialog that wraps the same form
      await page.goto('/programmes')
      await page.locator('#open-apply-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      // THEN: the dialog's selects carry the same rows
      expect(await realLabels(choiceTrigger(dialog, 'track'))).toEqual([
        'Executive MBA',
        'MSc Marketing',
      ])
      expect(await realLabels(choiceTrigger(dialog, 'programme'))).toHaveLength(3)
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // Computed columns and built-in read rules as choice sources. See the note
  // above `cohortsTable`.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-FORMS-215: a public choice list whose label is a lookup or rollup of an email column is refused at load, naming the column it reads',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `cohorts.coordinator_email_lookup` repeats `programmes.coordinator_email`
      // (type `email`), and `cohorts.mentor_emails` collects `mentors.email`

      // WHEN/THEN: a public form labelling its choices with the lookup is refused,
      // naming the form, the field, the lookup and the email column behind it
      await expect(
        startServerWithSchema(
          withExtraSource({ table: 'cohorts', displayField: 'coordinator_email_lookup' }, [
            cohortsTable,
          ])
        )
      ).rejects.toThrow(/enrol.*pick.*coordinator_email_lookup.*coordinator_email/)

      // WHEN/THEN: the same through a rollup — every mentor's address would be
      // one choice label — is refused, naming the table and column it aggregates
      await expect(
        startServerWithSchema(
          withExtraSource({ table: 'cohorts', displayField: 'mentor_emails' }, [
            cohortsWithMentorEmails,
            mentorsTable,
          ])
        )
      ).rejects.toThrow(/enrol.*pick.*mentor_emails.*mentors.*email/)

      // WHEN/THEN: a computed column is refused as the stored value too
      await expect(
        startServerWithSchema(
          withExtraSource(
            { table: 'cohorts', displayField: 'name', valueField: 'coordinator_email_lookup' },
            [cohortsTable]
          )
        )
      ).rejects.toThrow(/enrol.*pick.*coordinator_email_lookup.*coordinator_email/)
    }
  )

  test(
    'APP-FORMS-216: a public choice list whose label is a lookup of a read-restricted column is refused at load, naming the column it reads',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `cohorts.budget_lookup` repeats `programmes.internal_budget`, which
      // `programmes` withholds from every reader but an admin
      // (`permissions.fields[].read: ['admin']`); the lookup itself carries no
      // grant of its own on `cohorts`

      // WHEN/THEN: a public form labelling its choices with the lookup is refused —
      // a form must not publish, one join away, what the source table withholds
      await expect(
        startServerWithSchema(
          withExtraSource({ table: 'cohorts', displayField: 'budget_lookup' }, [cohortsTable])
        )
      ).rejects.toThrow(/enrol.*pick.*budget_lookup.*internal_budget.*read/)
    }
  )

  test(
    'APP-FORMS-217: a lookup of a plain text column is accepted as a choice label and renders, without the withheld columns of either table',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a public form whose `pick` select lists the cohorts, labelled by
      // `programme_name` — a lookup of `programmes.name`, a plain text column
      // neither table withholds
      await startServerWithSchema(
        withExtraSource(
          {
            table: 'cohorts',
            displayField: 'programme_name',
            sort: [{ field: 'name', direction: 'asc' }],
          },
          [cohortsTable]
        )
      )
      await seedProgrammes(executeQuery)
      await executeQuery(
        `INSERT INTO cohorts (name, programme, tutor_phone, notes) VALUES
          ('EMBA autumn 2027', (SELECT id FROM programmes WHERE name = 'Executive MBA'), '+33 6 39 98 33 44', 'NOTE-EMBA-private'),
          ('MSCM spring 2027', (SELECT id FROM programmes WHERE name = 'MSc Marketing'), '+33 6 39 98 77 88', 'NOTE-MSCM-private')`
      )

      // WHEN: an anonymous visitor opens the form
      await page.goto('/forms/enrol')

      // THEN: one choice per cohort, labelled by the programme each belongs to —
      // the rule follows the lookup to its source and finds nothing withheld
      expect(await realLabels(choiceTrigger(page, 'pick'))).toEqual([
        'Executive MBA',
        'MSc Marketing',
      ])

      // AND: nothing withheld reached the served page — neither the source
      // table's email and budget nor the cohort's phone and notes
      const html = await page.content()
      for (const secret of [
        'office@school.example',
        'BUDGET-',
        '+33 6 39 98 33 44',
        'NOTE-EMBA-private',
      ]) {
        expect(html).not.toContain(secret)
      }
    }
  )

  test(
    'APP-FORMS-218: a public choice list whose label is a formula naming a sensitive column is refused at load, naming the column it reads',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `cohorts.label_with_phone` is the formula `name || ' · ' || tutor_phone`,
      // and `tutor_phone` is a `phone-number` column — a contact detail

      // WHEN/THEN: a public form labelling its choices with that formula is
      // refused, naming the formula and the phone column it reads
      await expect(
        startServerWithSchema(
          withExtraSource({ table: 'cohorts', displayField: 'label_with_phone' }, [cohortsTable])
        )
      ).rejects.toThrow(/enrol.*pick.*label_with_phone.*tutor_phone/)
    }
  )

  test(
    'APP-FORMS-219: a public choice list whose label the built-in default read rules hide from a member or a viewer is refused at load',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `tutors` declares no `permissions.fields`, so the engine's built-in
      // default read rules decide its column reads: a `member` may not read the
      // currency column `salary`, and a `viewer` may read only a `name`/`title`

      // WHEN/THEN: a public form labelling its choices with `salary` is refused —
      // an anonymous visitor would read what a signed-in member may not
      await expect(
        startServerWithSchema(
          withExtraSource({ table: 'tutors', displayField: 'salary' }, [tutorsTable])
        )
      ).rejects.toThrow(/enrol.*pick.*salary.*default/)

      // WHEN/THEN: a column the defaults hide from a `viewer` only is refused too
      await expect(
        startServerWithSchema(
          withExtraSource({ table: 'tutors', displayField: 'speciality' }, [tutorsTable])
        )
      ).rejects.toThrow(/enrol.*pick.*speciality.*default/)
    }
  )

  test(
    'APP-FORMS-220: a column the built-in default read rules leave readable, or that the table grants explicitly, is accepted as a choice label',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a public form listing the tutors by `name`, which the built-in
      // defaults leave readable to every signed-in role
      await startServerWithSchema(
        withExtraSource(
          { table: 'tutors', displayField: 'name', sort: [{ field: 'name', direction: 'asc' }] },
          [tutorsTable]
        )
      )
      await executeQuery(
        `INSERT INTO tutors (name, speciality, salary) VALUES
          ('Camille Durand', 'Brand strategy', 61000),
          ('Anouk Petit', 'Corporate finance', 74000)`
      )

      // WHEN: an anonymous visitor opens the form
      await page.goto('/forms/enrol')

      // THEN: one choice per tutor, and neither salary reached the page
      expect(await realLabels(choiceTrigger(page, 'pick'))).toEqual([
        'Anouk Petit',
        'Camille Durand',
      ])
      const html = await page.content()
      expect(html).not.toContain('61000')
      expect(html).not.toContain('74000')

      // AND: `speciality`, refused under the defaults (APP-FORMS-219), is accepted
      // once the table declares its own field grants — an explicit
      // `permissions.fields` replaces the defaults, and it withholds only `salary`
      await startServerWithSchema(
        withExtraSource({ table: 'tutors', displayField: 'speciality' }, [
          {
            ...tutorsTable,
            permissions: { fields: [{ field: 'salary', read: ['admin'] }] },
          },
        ])
      )
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // Links and light formatting in help text. See the note above `helpTextApp`.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-FORMS-203: a markdown link in helpText renders as a link that opens in a new tab and leaves the form in place',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, context }) => {
      // GIVEN: a field whose help points the submitter at the page explaining
      // which ID to enter
      await startServerWithSchema(
        helpTextApp([
          {
            kind: 'table-field',
            column: 'source',
            label: 'Campaign ID on the marketing platform',
            helpText: 'Description of IDs: [Channels](/channels)',
          },
        ])
      )

      // WHEN: a visitor opens the form
      await page.goto('/forms/contact')
      const help = helpTextOf(page, 'source')

      // THEN: the help reads as prose with a real link in it — not the markdown
      // source
      await expect(help).toContainText('Description of IDs:')
      await expect(help).not.toContainText('](')
      const link = help.getByRole('link', { name: 'Channels' })
      await expect(link).toHaveAttribute('href', '/channels')

      // AND: it always opens in a new tab, and the new tab cannot reach back
      // into the form's window
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer')

      // WHEN: the visitor has started filling the form, then follows the link
      await page.getByLabel('Your name').fill('Marie Dupont')
      const [popup] = await Promise.all([context.waitForEvent('page'), link.click()])
      await popup.waitForLoadState()

      // THEN: the explanation opens beside the form…
      expect(new URL(popup.url()).pathname).toBe('/channels')
      await expect(popup.getByRole('heading', { name: 'Channel IDs' })).toBeVisible()

      // AND: …and the form is still there with what they had typed
      expect(new URL(page.url()).pathname).toBe('/forms/contact')
      await expect(page.getByLabel('Your name')).toHaveValue('Marie Dupont')
    }
  )

  test(
    'APP-FORMS-204: helpText renders bold, italic, inline code and line breaks, and leaves block markdown as literal text',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one help text using the inline subset, and one trying block
      // constructs a help line has no room for
      await startServerWithSchema(
        helpTextApp([
          {
            kind: 'table-field',
            column: 'company',
            label: 'Company',
            helpText:
              'Use your **legal** name, as on your _registration_, e.g. `ACME SAS`.\nLeave it blank if you apply as an individual.',
          },
          {
            kind: 'table-field',
            column: 'message',
            label: 'Message',
            helpText: '# Not a heading\n\\- not a list item\n![logo](/logo.png)',
          },
        ])
      )

      // WHEN: a visitor opens the form
      await page.goto('/forms/contact')
      const company = helpTextOf(page, 'company')

      // THEN: the inline marks render as markup
      await expect(company.locator('strong')).toHaveText('legal')
      await expect(company.locator('em')).toHaveText('registration')
      await expect(company.locator('code')).toHaveText('ACME SAS')
      await expect(company.locator('br')).toHaveCount(1)
      await expect(company).not.toContainText('**')
      await expect(company).toContainText('Leave it blank if you apply as an individual.')

      // AND: block constructs are not rendered — a help line stays a line (a
      // list marker escaped as `\-` stays text; an unescaped one draws a list)
      const message = helpTextOf(page, 'message')
      await expect(message).toContainText('# Not a heading')
      await expect(message).toContainText('- not a list item')
      await expect(message.locator('h1, h2, h3, h4, h5, h6, ul, ol, li, pre, img')).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-205: scripts, event handlers, raw HTML and javascript links in helpText never execute or reach the page',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a help text mixing one legitimate link with every hostile shape
      // a config author could paste by mistake (or be handed)
      await startServerWithSchema(
        helpTextApp([
          {
            kind: 'table-field',
            column: 'email',
            label: 'Email',
            helpText: [
              'See [the privacy notice](/privacy).',
              '<script>window.__pwned = "script"</script>',
              '<img src="x" onerror="window.__pwned = \'img\'">',
              '<b onmouseover="window.__pwned = \'handler\'">hover</b>',
              '[click me](javascript:window.__pwned=1)',
              '[elsewhere](//evil.example/steal)',
            ].join(' '),
          },
        ])
      )

      // WHEN: a visitor opens the form and interacts with the help text
      await page.goto('/forms/contact')
      const help = helpTextOf(page, 'email')

      // THEN: the legitimate link renders — the positive control that makes
      // the hostile-shape assertions below about markup that DOES render
      await expect(help.getByRole('link', { name: 'the privacy notice' })).toHaveAttribute(
        'href',
        '/privacy'
      )

      // AND: no script element, image or event handler made it into the help
      await expect(help.locator('script, img, iframe, object, embed, style')).toHaveCount(0)
      const handlerAttributes = await help.evaluate((root) =>
        [root, ...Array.from(root.querySelectorAll('*'))].flatMap((element) =>
          Array.from(element.attributes)
            .map((attribute) => attribute.name)
            .filter((name) => name.startsWith('on'))
        )
      )
      expect(handlerAttributes).toEqual([])

      // AND: no link carries a javascript: or protocol-relative target
      await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0)
      await expect(help.locator('a[href^="//"]')).toHaveCount(0)

      // AND: hovering and clicking what is there runs nothing
      await help.getByText('hover').first().hover()
      await help.getByText('click me').first().click()
      expect(await page.evaluate(() => (window as { __pwned?: unknown }).__pwned)).toBeUndefined()
      expect(new URL(page.url()).pathname).toBe('/forms/contact')
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // Typed columns, sections and the required mark on a hosted form. See the
  // note above `expenseClaimsTable`. A page `form` component already draws
  // these columns as typed controls (APP-PAGES-FORM-072..074); a hosted form
  // must draw the same ones, from the same attribute source.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-FORMS-221: a currency column on a hosted form is a number input with its currency symbol, stepped by its precision, and stores the amount as a number',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: a hosted expense claim over an EUR `currency` column, precision 2
      await startServerWithSchema(expenseClaimApp)
      await createAuthenticatedAdmin(FINANCE_ADMIN)

      // WHEN: someone opens the claim form
      await page.goto('/forms/expense-claim')

      // THEN: the amount is a number input stepped by one cent, opening a
      // decimal keypad on a phone
      const amount = page.getByLabel('Amount')
      await expect(amount).toHaveAttribute('type', 'number')
      await expect(amount).toHaveAttribute('step', '0.01')
      await expect(amount).toHaveAttribute('inputmode', 'decimal')

      // AND: the euro sign is shown beside it. Nothing else on this form carries
      // a "€", so an element holding both the control and the sign is the
      // adornment and nothing else.
      await expect(page.locator('div', { has: amount, hasText: '€' }).first()).toBeVisible()

      // WHEN: they claim 1 249.90 euros and submit
      await fillClaimBasics(page)
      await amount.fill('1249.9')
      const { sent, stored } = await expectClaimStored(page)

      // THEN: the symbol never travelled with the value
      expect(String(sent.amount)).not.toContain('€')

      // AND: the created record holds the amount as a number
      expect(Number(stored.amount)).toBe(1249.9)
    }
  )

  test(
    'APP-FORMS-222: a percentage column on a hosted form is a number input with a percent sign, bounded by the column min and max, and stores the value typed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: a hosted expense claim over a `percentage` column, precision 1,
      // bounded 0..100
      await startServerWithSchema(expenseClaimApp)
      await createAuthenticatedAdmin(FINANCE_ADMIN)

      // WHEN: someone opens the claim form
      await page.goto('/forms/expense-claim')

      // THEN: the VAT rate is a number input stepped by one tenth and carrying
      // the column's bounds
      const vatRate = page.getByLabel('VAT rate')
      await expect(vatRate).toHaveAttribute('type', 'number')
      await expect(vatRate).toHaveAttribute('step', '0.1')
      await expect(vatRate).toHaveAttribute('min', '0')
      await expect(vatRate).toHaveAttribute('max', '100')

      // AND: a percent sign is shown beside it (no label on this form has one)
      await expect(page.locator('div', { has: vatRate, hasText: '%' }).first()).toBeVisible()

      // WHEN: they type a rate above the column's maximum
      await vatRate.fill('120')

      // THEN: the browser refuses it before anything is sent
      expect(await vatRate.evaluate((el: HTMLInputElement) => el.validity.rangeOverflow)).toBe(true)

      // WHEN: they correct it to 5.5 % and submit
      await fillClaimBasics(page)
      await vatRate.fill('5.5')
      const { stored } = await expectClaimStored(page)

      // THEN: the record holds 5.5 on the column's own 0 to 100 scale — not 0.055
      expect(Number(stored.vat_rate)).toBe(5.5)
    }
  )

  test(
    'APP-FORMS-223: a rating column on a hosted form is a radio group of one choice per rank, stores the chosen rank, and re-choosing it stores NULL rather than 0',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: a hosted expense claim over a `rating` column on a scale of 5
      await startServerWithSchema(expenseClaimApp)
      await createAuthenticatedAdmin(FINANCE_ADMIN)

      // WHEN: someone opens the claim form
      await page.goto('/forms/expense-claim')

      // THEN: the rating is a radio group named by its label, one radio per rank
      // named "n of 5" — the same control a page form and a table cell draw
      const satisfaction = page.getByRole('radiogroup', { name: /How smooth was the trip/ })
      await expect(satisfaction).toBeVisible()
      await expect(satisfaction.getByRole('radio')).toHaveCount(5)

      // WHEN: they rate the trip 4 and submit
      await fillClaimBasics(page)
      await satisfaction.getByRole('radio', { name: '4 of 5' }).click()
      const rated = await expectClaimStored(page)

      // THEN: the record holds the rank as a number
      expect(Number(rated.stored.satisfaction)).toBe(4)

      // WHEN: on a fresh claim they choose 3, then choose 3 again to take it back
      await page.goto('/forms/expense-claim')
      await fillClaimBasics(page)
      const rank3 = satisfaction.getByRole('radio', { name: '3 of 5' })
      await rank3.click()
      await expect(rank3).toBeChecked()
      await rank3.click()

      // THEN: no rank is chosen any more
      for (const radio of await satisfaction.getByRole('radio').all()) {
        await expect(radio).not.toBeChecked()
      }

      // WHEN: they submit
      const cleared = await expectClaimStored(page)

      // THEN: nothing — not 0, not an empty string — was sent for the rating
      expect(cleared.sent.satisfaction ?? null).toBeNull()

      // AND: the record stores NULL. 0 is not "no answer": the column's CHECK
      // starts at 1, so a 0 is a refused write dressed up as a clear.
      expect(cleared.stored.satisfaction ?? null).toBeNull()
    }
  )

  test(
    'APP-FORMS-224: a section entry renders its heading and description between its neighbours in declared order and submits nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin }) => {
      // GIVEN: a hosted expense claim broken into two sections, "Expense
      // details" (with a description) and "Your experience"
      await startServerWithSchema(expenseClaimApp)
      await createAuthenticatedAdmin(FINANCE_ADMIN)

      // WHEN: someone opens the claim form
      await page.goto('/forms/expense-claim')

      // THEN: each section is a heading, and the first carries its description
      const details = page.getByRole('heading', { name: 'Expense details' })
      const experience = page.getByRole('heading', { name: 'Your experience' })
      await expect(details).toBeVisible()
      await expect(experience).toBeVisible()
      await expect(page.getByText('Amounts are in euros, VAT included.')).toBeVisible()

      // AND: each sits where it was declared — "Expense details" after the name
      // and before the category, "Your experience" after the business purpose
      // and before the rating
      const name = page.getByLabel('Your name')
      const category = page.getByLabel('Category')
      const purpose = page.getByLabel('Business purpose')
      const notes = page.getByLabel('Notes for accounting')
      expect(await topOf(name)).toBeLessThan(await topOf(details))
      expect(await topOf(details)).toBeLessThan(await topOf(category))
      expect(await topOf(purpose)).toBeLessThan(await topOf(experience))
      expect(await topOf(experience)).toBeLessThan(await topOf(notes))

      // WHEN: they fill the claim and submit
      await fillClaimBasics(page)
      const { sent, stored } = await expectClaimStored(page)

      // THEN: the submission carries only the form's fields — no entry, and no
      // heading text, for either section
      expect(Object.keys(sent).filter((key) => !EXPENSE_CLAIM_KEYS.has(key))).toEqual([])
      expect(Object.values(sent)).not.toContain('Expense details')

      // AND: the answers around the sections were stored — the positive control
      // that keeps an empty submission from passing the check above
      expect(stored.employee).toBe('Camille Durand')
      expect(stored.category).toBe('travel')
    }
  )

  test(
    'APP-FORMS-225: every required field of a hosted form shows a required mark beside its label and carries aria-required, and an optional field carries neither',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a hosted expense claim whose required fields are a text input, a
      // select, a currency and a percentage number input and a long text —
      // required by their column, or, for the VAT rate, by the field itself
      await startServerWithSchema(expenseClaimApp)

      // WHEN: a visitor opens the claim form
      await page.goto('/forms/expense-claim')

      // THEN: every required control carries aria-required and a "*" beside
      // its label, whatever the control
      const required = [
        page.getByLabel('Your name'),
        page.getByLabel('Category'),
        page.getByLabel('Amount'),
        page.getByLabel('VAT rate'),
        page.getByLabel('Business purpose'),
      ]
      for (const control of required) {
        await expect(control).toHaveAttribute('aria-required', 'true')
        expect(await labelTextOf(control)).toContain('*')
      }

      // AND: the optional long text carries neither
      const notes = page.getByLabel('Notes for accounting')
      await expect(notes).not.toHaveAttribute('aria-required', 'true')
      expect(await labelTextOf(notes)).not.toContain('*')

      // AND: the optional rating is not announced as required either
      await expect(
        page.getByRole('radiogroup', { name: /How smooth was the trip/ })
      ).not.toHaveAttribute('aria-required', 'true')
    }
  )

  test(
    'APP-FORMS-FIELDS-REGRESSION: mixed kinds with prefill and i18n',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      page,
      context,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(170_000)

      await test.step('APP-FORMS-021 + APP-FORMS-022 + APP-FORMS-023: Boot a table-bound form with i18n labels, two hidden defaults, and a signature-only sibling form', async () => {
        await startServerWithSchema({
          name: 'mixed-app',
          tables: [leadsTable],
          languages: {
            default: 'en',
            supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
            translations: {
              en: { 'forms.contact.name.label': 'Your name' },
            },
          },
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact Sales',
              submitTo: { table: 'leads' },
              fields: [
                {
                  kind: 'table-field',
                  column: 'name',
                  required: true,
                  label: '$t:forms.contact.name.label',
                  placeholder: 'Jane Doe',
                  helpText: 'Free text help',
                },
                { kind: 'table-field', column: 'email', required: true },
                {
                  kind: 'standalone',
                  name: 'how_heard',
                  inputType: 'select',
                  options: [
                    { value: 'search', label: 'Search' },
                    { value: 'friend', label: 'Friend' },
                  ],
                },
                {
                  kind: 'table-field',
                  column: 'source',
                  hidden: true,
                  defaultValue: '$query.utm_source',
                },
                {
                  kind: 'table-field',
                  column: 'company',
                  hidden: true,
                  defaultValue: 'website',
                },
              ],
            },
            {
              id: 2,
              name: 'agree',
              title: 'Sign here',
              submitTo: { storeSubmission: true },
              fields: [{ kind: 'signature', name: 'sig', label: 'Sign here', required: true }],
            },
          ],
        })
        const rendered = await request.get('/forms/contact')
        expect(rendered.status()).toBe(200)
      })

      await test.step('APP-FORMS-021: $t: label resolves while literal placeholder and helpText pass through', async () => {
        const html = await (await request.get('/forms/contact')).text()
        expect(html).toContain('Your name')
        expect(html).toContain('Jane Doe')
        expect(html).toContain('Free text help')
        expect(html).not.toContain('$t:forms.contact.name.label')
      })

      await test.step('APP-FORMS-023: a hidden field is not rendered yet its literal default is still submitted', async () => {
        const html = await (await request.get('/forms/contact')).text()
        expect(html).not.toMatch(/<input[^>]*name="company"[^>]*type="(text|hidden)"[^>]*>/)

        const submission = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Hidden Submitter', email: 'hidden@example.com' },
        })
        expect(submission.status()).toBe(201)
        const result = await executeQuery('SELECT company FROM leads WHERE email = $1', [
          'hidden@example.com',
        ])
        const rows = result.rows as ReadonlyArray<{ readonly company: string }>
        expect(rows[0]?.company).toBe('website')
      })

      await test.step('APP-FORMS-022: Submit with a UTM tag in the URL — hidden default and standalone are captured', async () => {
        const submission = await request.post('/api/forms/contact/submissions?utm_source=twitter', {
          data: {
            name: 'Bob',
            email: 'bob@example.com',
            how_heard: 'search',
          },
        })
        expect(submission.status()).toBe(201)

        const result = await executeQuery(
          'SELECT name, email, source FROM leads WHERE email = $1',
          ['bob@example.com']
        )
        const rows = result.rows as ReadonlyArray<{
          readonly name: string
          readonly email: string
          readonly source: string
        }>
        expect(rows[0]?.source).toBe('twitter')
        expect(rows[0]?.name).toBe('Bob')
      })

      await test.step('APP-FORMS-024: a signature answer is the drawing, authored by the server; a composed value is refused', async () => {
        const html = await (await request.get('/forms/agree')).text()
        expect(html).toMatch(/<canvas[^>]*signature/i)
        const png = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
          'base64'
        )
        const composed = await request.post('/api/forms/agree/submissions', {
          data: { sig: `data:image/png;base64,${png.toString('base64')}` },
        })
        expect(composed.status()).toBe(400)
        expect(JSON.stringify(await composed.json())).toContain('sig')
        const drawn = await request.post('/api/forms/agree/submissions', {
          multipart: {
            sig: { name: 'signature.png', mimeType: 'image/png', buffer: png },
            'sig.consent': 'true',
          },
        })
        expect(drawn.status()).toBe(201)
        const stored = await getSubmittedDataField(executeQuery, 'agree', 'sig')
        const value = (typeof stored === 'string' ? JSON.parse(stored) : stored) as Record<
          string,
          unknown
        >
        expect(value).toMatchObject({ version: 2, method: 'drawn', statement: 'Sign here' })
      })

      // APP-FORMS-151, APP-FORMS-152: user-typed columns render as a picker, not a
      // plain text input. Requires a separate boot — the
      // user picker needs `auth` and a `user`-typed column. Reset the
      // public schema first so the previous `leads` table doesn't trigger
      // a destructive-migration error against the new schema.
      await test.step('Setup: reset schema for user-picker boot', async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      })

      await test.step('APP-FORMS-151 & APP-FORMS-152: user-typed columns render a picker (single + multi)', async () => {
        await startServerWithSchema({
          name: 'user-picker-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'projects_reg',
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                { name: 'lead', type: 'user', allowMultiple: false },
                { name: 'reviewers', type: 'user', allowMultiple: true },
              ],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'new-project-reg',
              title: 'New Project',
              submitTo: { table: 'projects_reg' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'lead' },
                { kind: 'table-field', column: 'reviewers' },
              ],
            },
          ],
          pages: [
            {
              name: 'new-project-reg-page',
              path: '/new-project-reg',
              components: [{ type: 'form', formRef: 'new-project-reg' }],
            },
          ],
        })

        await page.goto('/new-project-reg')

        // Single-user picker marker
        const leadField = page.locator('[data-field-type="user"][data-field-name="lead"]')
        await expect(leadField).toBeVisible()
        await expect(leadField).toHaveAttribute('data-allow-multiple', 'false')

        // Multi-user picker marker
        const reviewersField = page.locator('[data-field-type="user"][data-field-name="reviewers"]')
        await expect(reviewersField).toBeVisible()
        await expect(reviewersField).toHaveAttribute('data-allow-multiple', 'true')
      })

      await test.step('APP-FORMS-016: an empty fields[] array is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'fields-regression-empty',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                fields: [],
              },
            ],
          })
        ).rejects.toThrow(/fields/)
      })

      await test.step('APP-FORMS-017: a table-field naming a column absent from submitTo.table is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'fields-regression-unknown-column',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                fields: [{ kind: 'table-field', column: 'ghost_column' }],
              },
            ],
          })
        ).rejects.toThrow(/ghost_column.*leads/)
      })

      await test.step('APP-FORMS-018: a table-field on a form with no submitTo.table is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'fields-regression-no-submit-table',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'feedback',
                title: 'Feedback',
                submitTo: { storeSubmission: true },
                fields: [{ kind: 'table-field', column: 'email' }],
              },
            ],
          })
        ).rejects.toThrow(/table-field.*submitTo\.table/)
      })

      await test.step('APP-FORMS-019: two standalone fields sharing a name are rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'fields-regression-duplicate-standalone',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'feedback',
                title: 'Feedback',
                submitTo: { storeSubmission: true },
                fields: [
                  { kind: 'standalone', name: 'comment', inputType: 'long-text' },
                  { kind: 'standalone', name: 'comment', inputType: 'short-text' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/comment.*duplicate/)
      })

      await test.step('APP-FORMS-020: a standalone name colliding with a table-field column is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'fields-regression-cross-kind-dup',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads' },
                fields: [
                  { kind: 'table-field', column: 'email' },
                  { kind: 'standalone', name: 'email', inputType: 'email' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/email.*duplicate/)
      })

      await test.step('APP-FORMS-025: a defaultValue whose type contradicts the field is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'fields-regression-type-mismatch',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'count',
                title: 'Count',
                submitTo: { storeSubmission: true },
                fields: [
                  {
                    kind: 'standalone',
                    name: 'count',
                    inputType: 'number',
                    defaultValue: 'two',
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/count.*number.*defaultValue/)
      })

      // ── Story 1: a select expresses "no answer" — nothing preselected, prefill still wins, and an unanswered optional select stores NULL

      {
        // Covers: APP-FORMS-175, APP-FORMS-176, APP-FORMS-177

        await test.step('APP-FORMS-FIELDS-EMPTY-OPTION-REGRESSION: a select expresses "no answer" — nothing preselected, prefill still wins, and an unanswered optional select stores NULL', async () => {
          await startServerWithSchema(
            {
              name: 'empty-option-regression-app',
              tables: [signupsTable],
              forms: [
                {
                  id: 1,
                  name: 'signup',
                  title: 'Join the waitlist',
                  access: { require: 'all' },
                  submitTo: { table: 'signups' },
                  prefill: { interest: '$query.interest' },
                  fields: [
                    { kind: 'table-field', column: 'email', required: true },
                    {
                      kind: 'table-field',
                      column: 'interest',
                      required: true,
                      label: 'Which product?',
                      placeholder: 'Choose a product',
                    },
                    {
                      kind: 'table-field',
                      column: 'role',
                      required: false,
                      label: 'Your role',
                      placeholder: 'Prefer not to say',
                    },
                    { kind: 'table-field', column: 'plan', label: 'Plan', defaultValue: 'pro' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-FORMS-175: a bare arrival preselects nothing, shows the placeholder on the trigger, lists only real options, and required blocks submission', async () => {
          await page.goto('/forms/signup')
          const interest = choiceValue(page, 'interest')
          await expect(interest).toHaveValue('')
          await expect(choiceTrigger(page, 'interest')).toContainText('Choose a product')
          const offered = await optionsOf(choiceTrigger(page, 'interest'))
          expect(offered.map((option) => option.value)).toEqual(['builder', 'cloud'])
          await page.keyboard.press('Escape')
          expect(await interest.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false)
        })

        await test.step('APP-FORMS-176: an arrival carrying ?interest=cloud keeps its answer, and a literal default keeps its own', async () => {
          await page.goto('/forms/signup?interest=cloud')
          await expect(choiceValue(page, 'interest')).toHaveValue('cloud')
          await expect(choiceValue(page, 'plan')).toHaveValue('pro')
          expect((await optionsOf(choiceTrigger(page, 'role')))[0]?.value).toBe('')
          await page.keyboard.press('Escape')
        })

        await test.step('APP-FORMS-177: the untouched optional select stores NULL, not its first option', async () => {
          const role = choiceValue(page, 'role')
          await expect(role).toHaveValue('')
          expect(await role.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true)

          await page.getByLabel(/email/i).fill('quiet@example.com')
          const [response] = await Promise.all([
            page.waitForResponse(
              (r) =>
                r.url().includes('/api/forms/signup/submissions') && r.request().method() === 'POST'
            ),
            page.getByRole('button', { name: /submit/i }).click(),
          ])
          expect(response.ok()).toBe(true)

          await expect
            .poll(
              async () => {
                const result = await executeQuery(
                  "SELECT role FROM signups WHERE email = 'quiet@example.com'"
                )
                return (result.rows[0]?.role as string | undefined) ?? null
              },
              { timeout: 10_000 }
            )
            .toBeNull()

          // Positive control: the answers actually given did land
          const stored = await executeQuery(
            "SELECT interest FROM signups WHERE email = 'quiet@example.com'"
          )
          expect(stored.rows[0]?.interest).toBe('cloud')
        })
      }

      // ── Story 2: table-backed choices and formatted help text on hosted forms

      {
        /**
         * A THIRD regression, for the hosted-form criteria `APP-FORMS-195`..`202`
         * (choices read from a table) and `APP-FORMS-203`..`205` (links and
         * formatting in help text). Kept apart from the two regressions above.
         */

        await test.step('APP-FORMS-FIELDS-REGRESSION-2: table-backed choices and formatted help text on hosted forms', async () => {
          await startServerWithSchema(
            {
              ...enrolApp,
              pages: [
                {
                  name: 'apply',
                  path: '/apply',
                  components: [{ type: 'form', formRef: 'enrol' } as never],
                },
                {
                  name: 'programmes-overview',
                  path: '/programmes',
                  components: [
                    {
                      type: 'button',
                      props: {
                        id: 'open-apply-btn',
                        label: 'Apply now',
                        interactions: { click: { modal: 'apply-dialog' } },
                      },
                    },
                    {
                      type: 'dialog',
                      props: { id: 'apply-dialog', title: 'Apply' },
                      formRef: 'enrol',
                    } as never,
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await seedProgrammes(executeQuery)
        })

        await test.step('APP-FORMS-195: a public form lists the active rows, sorted', async () => {
          expect((await request.get('/api/tables/programmes/records')).ok()).toBe(false)
          await page.goto('/forms/enrol')
          expect(await realLabels(choiceTrigger(page, 'track'))).toEqual([
            'Executive MBA',
            'MSc Marketing',
          ])
        })

        await test.step('APP-FORMS-197: no records API call, no unnamed column in the page', async () => {
          const requested: string[] = []
          page.on('request', (r) => requested.push(new URL(r.url()).pathname))
          await page.goto('/forms/enrol')
          expect(await realLabels(choiceTrigger(page, 'track'))).toHaveLength(2)
          expect(requested.filter((path) => path.startsWith('/api/tables/'))).toEqual([])
          const html = await (await request.get('/forms/enrol')).text()
          expect(html).not.toContain('BUDGET-EMBA-1200000')
          expect(html).not.toContain('emba.office@school.example')
          expect(html).toContain('Executive MBA')
        })

        await test.step('APP-FORMS-198: the relationship field is a select that stores the id', async () => {
          const marketingId = await programmeId(executeQuery, 'MSc Marketing')
          await page.goto('/forms/enrol')
          await expect(page.getByRole('textbox', { name: /programme/i })).toHaveCount(0)
          expect(await realLabels(choiceTrigger(page, 'programme'))).toHaveLength(3)
          await page.getByLabel('Your name').fill('Ines Laurent')
          await pickLabel(choiceTrigger(page, 'programme'), 'MSc Marketing')
          await page.getByRole('button', { name: /submit/i }).click()
          await expect
            .poll(async () => {
              const result = await executeQuery(
                'SELECT programme FROM enrolments WHERE student = $1',
                ['Ines Laurent']
              )
              return result.rows[0] ? String(result.rows[0].programme) : null
            })
            .toBe(marketingId)
        })

        await test.step('APP-FORMS-196: a new row is offered on the next load', async () => {
          await executeQuery(
            "INSERT INTO programmes (name, code, active) VALUES ('MSc Data Science', 'MSCDS', true)"
          )
          await page.goto('/forms/enrol')
          expect(await realLabels(choiceTrigger(page, 'track'))).toEqual([
            'Executive MBA',
            'MSc Data Science',
            'MSc Marketing',
          ])
        })

        await test.step('APP-FORMS-202: the page embed and the dialog carry the rows', async () => {
          await page.goto('/apply')
          expect(await realLabels(choiceTrigger(page, 'track'))).toHaveLength(3)
          await page.goto('/programmes')
          await page.locator('#open-apply-btn').click()
          const dialog = page.getByRole('dialog')
          expect(await realLabels(choiceTrigger(dialog, 'programme'))).toHaveLength(4)
        })

        await test.step('APP-FORMS-199: an override relabels, filters and sorts the relationship', async () => {
          await startServerWithSchema({
            name: 'enrol-override-regression',
            tables: [programmesTable, enrolmentsTable],
            forms: [
              {
                ...enrolForm,
                fields: [
                  { kind: 'table-field', column: 'student', label: 'Your name', required: true },
                  {
                    kind: 'table-field',
                    column: 'programme',
                    optionsSource: {
                      table: 'programmes',
                      displayField: 'code',
                      filter: [{ field: 'active', operator: 'eq', value: true }],
                      sort: [{ field: 'code', direction: 'asc' }],
                    },
                  },
                ],
              },
            ],
          })
          // The database carries the earlier steps' rows (the three seeded
          // programmes plus MSc Data Science), so nothing is re-seeded here: the
          // override offers the ACTIVE ones by code, in code order.
          await page.goto('/forms/enrol')
          expect(await realLabels(choiceTrigger(page, 'programme'))).toEqual([
            'EMBA',
            'MSCDS',
            'MSCM',
          ])
        })

        await test.step('APP-FORMS-200: structural mistakes are refused at load', async () => {
          await expect(
            startServerWithSchema(withSource({ table: 'programs', displayField: 'name' }))
          ).rejects.toThrow(/enrol.*track.*programs/)
        })

        await test.step('APP-FORMS-201: exposure and currentUser refusals', async () => {
          await expect(
            startServerWithSchema(
              withSource({ table: 'programmes', displayField: 'internal_budget' })
            )
          ).rejects.toThrow(/enrol.*track.*internal_budget.*read/)
          await expect(
            startServerWithSchema(
              withSource({ table: 'programmes', displayField: 'coordinator_email' })
            )
          ).rejects.toThrow(/enrol.*track.*coordinator_email.*email/)
        })

        await test.step('APP-FORMS-203: a help-text link opens in a new tab', async () => {
          // An unrelated app from here on: clear the programmes and enrolments the
          // steps above wrote, so the boot drops their now-empty tables.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(
            helpTextApp([
              {
                kind: 'table-field',
                column: 'source',
                label: 'Campaign ID',
                helpText: 'Description of IDs: [Channels](/channels)',
              },
              {
                kind: 'table-field',
                column: 'company',
                label: 'Company',
                helpText: 'Use your **legal** name, e.g. `ACME SAS`.\nLeave it blank otherwise.',
              },
              {
                kind: 'table-field',
                column: 'email',
                label: 'Email',
                helpText:
                  'See [the privacy notice](/privacy). <script>window.__pwned = 1</script> [x](javascript:window.__pwned=2)',
              },
            ])
          )
          await page.goto('/forms/contact')
          const link = helpTextOf(page, 'source').getByRole('link', { name: 'Channels' })
          await expect(link).toHaveAttribute('target', '_blank')
          await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
          const [popup] = await Promise.all([context.waitForEvent('page'), link.click()])
          await popup.waitForLoadState()
          expect(new URL(popup.url()).pathname).toBe('/channels')
          await popup.close()
        })

        await test.step('APP-FORMS-204: bold, inline code and a line break render', async () => {
          const company = helpTextOf(page, 'company')
          await expect(company.locator('strong')).toHaveText('legal')
          await expect(company.locator('code')).toHaveText('ACME SAS')
          await expect(company.locator('br')).toHaveCount(1)
        })

        await test.step('APP-FORMS-205: the safe link renders and nothing hostile runs', async () => {
          const help = helpTextOf(page, 'email')
          await expect(help.getByRole('link', { name: 'the privacy notice' })).toBeVisible()
          await expect(help.locator('script')).toHaveCount(0)
          await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0)
          expect(
            await page.evaluate(() => (window as { __pwned?: unknown }).__pwned)
          ).toBeUndefined()
        })
      }

      // ── Story 3: a public choice list never reaches a sensitive or hidden column through a computed field or the built-in read rules

      {
        await test.step('APP-FORMS-FIELDS-REGRESSION-3: a public choice list never reaches a sensitive or hidden column through a computed field or the built-in read rules — APP-FORMS-217: a lookup of a plain name renders without any withheld column', async () => {
          await startServerWithSchema(
            withExtraSource(
              {
                table: 'cohorts',
                displayField: 'programme_name',
                sort: [{ field: 'name', direction: 'asc' }],
              },
              [cohortsTable]
            ),
            { freshDatabase: true }
          )
          await seedProgrammes(executeQuery)
          await executeQuery(
            `INSERT INTO cohorts (name, programme, tutor_phone) VALUES
      ('EMBA autumn 2027', (SELECT id FROM programmes WHERE name = 'Executive MBA'), '+33 6 39 98 33 44')`
          )
          await page.goto('/forms/enrol')
          expect(await realLabels(choiceTrigger(page, 'pick'))).toEqual(['Executive MBA'])
          const html = await page.content()
          expect(html).not.toContain('office@school.example')
          expect(html).not.toContain('+33 6 39 98 33 44')
        })

        await test.step('APP-FORMS-215: a lookup and a rollup of an email column are refused', async () => {
          await expect(
            startServerWithSchema(
              withExtraSource({ table: 'cohorts', displayField: 'coordinator_email_lookup' }, [
                cohortsTable,
              ])
            )
          ).rejects.toThrow(/enrol.*pick.*coordinator_email_lookup.*coordinator_email/)
          await expect(
            startServerWithSchema(
              withExtraSource({ table: 'cohorts', displayField: 'mentor_emails' }, [
                cohortsWithMentorEmails,
                mentorsTable,
              ])
            )
          ).rejects.toThrow(/enrol.*pick.*mentor_emails.*mentors.*email/)
        })

        await test.step('APP-FORMS-216: a lookup of a read-restricted column is refused', async () => {
          await expect(
            startServerWithSchema(
              withExtraSource({ table: 'cohorts', displayField: 'budget_lookup' }, [cohortsTable])
            )
          ).rejects.toThrow(/enrol.*pick.*budget_lookup.*internal_budget.*read/)
        })

        await test.step('APP-FORMS-218: a formula naming a phone column is refused', async () => {
          await expect(
            startServerWithSchema(
              withExtraSource({ table: 'cohorts', displayField: 'label_with_phone' }, [
                cohortsTable,
              ])
            )
          ).rejects.toThrow(/enrol.*pick.*label_with_phone.*tutor_phone/)
        })

        await test.step('APP-FORMS-219: columns the built-in defaults hide are refused', async () => {
          await expect(
            startServerWithSchema(
              withExtraSource({ table: 'tutors', displayField: 'salary' }, [tutorsTable])
            )
          ).rejects.toThrow(/enrol.*pick.*salary.*default/)
          await expect(
            startServerWithSchema(
              withExtraSource({ table: 'tutors', displayField: 'speciality' }, [tutorsTable])
            )
          ).rejects.toThrow(/enrol.*pick.*speciality.*default/)
        })

        await test.step('APP-FORMS-220: a column the defaults leave readable is accepted', async () => {
          await startServerWithSchema(
            withExtraSource({ table: 'tutors', displayField: 'speciality' }, [
              // `cohorts` stays declared: this boot reuses the database the first
              // step seeded, and dropping a table is not what this step is about
              cohortsTable,
              { ...tutorsTable, permissions: { fields: [{ field: 'salary', read: ['admin'] }] } },
            ])
          )
        })
      }

      // ── Story 4: a hosted expense claim draws typed controls, titled sections and required marks, and stores typed values

      {
        await test.step('APP-FORMS-TYPED-INPUTS-REGRESSION: a hosted expense claim draws typed controls, titled sections and required marks, and stores typed values', async () => {
          await startServerWithSchema(expenseClaimApp, { freshDatabase: true })
          await createAuthenticatedAdmin(FINANCE_ADMIN)
          await page.goto('/forms/expense-claim')
        })

        await test.step('APP-FORMS-225: required fields carry a mark and aria-required, the optional one neither', async () => {
          for (const label of ['Your name', 'Category', 'Amount', 'VAT rate', 'Business purpose']) {
            const control = page.getByLabel(label)
            await expect(control).toHaveAttribute('aria-required', 'true')
            expect(await labelTextOf(control)).toContain('*')
          }
          const notes = page.getByLabel('Notes for accounting')
          await expect(notes).not.toHaveAttribute('aria-required', 'true')
          expect(await labelTextOf(notes)).not.toContain('*')
        })

        await test.step('APP-FORMS-224: both sections are headings drawn where they were declared', async () => {
          const details = page.getByRole('heading', { name: 'Expense details' })
          const experience = page.getByRole('heading', { name: 'Your experience' })
          await expect(page.getByText('Amounts are in euros, VAT included.')).toBeVisible()
          expect(await topOf(page.getByLabel('Your name'))).toBeLessThan(await topOf(details))
          expect(await topOf(details)).toBeLessThan(await topOf(page.getByLabel('Category')))
          expect(await topOf(page.getByLabel('Business purpose'))).toBeLessThan(
            await topOf(experience)
          )
          expect(await topOf(experience)).toBeLessThan(
            await topOf(page.getByLabel('Notes for accounting'))
          )
        })

        await test.step('APP-FORMS-221: the amount is a euro number input stepped by the cent', async () => {
          const amount = page.getByLabel('Amount')
          await expect(amount).toHaveAttribute('type', 'number')
          await expect(amount).toHaveAttribute('step', '0.01')
          await expect(amount).toHaveAttribute('inputmode', 'decimal')
          await expect(page.locator('div', { has: amount, hasText: '€' }).first()).toBeVisible()
        })

        await test.step('APP-FORMS-222: the VAT rate is a percent number input bounded 0 to 100', async () => {
          const vatRate = page.getByLabel('VAT rate')
          await expect(vatRate).toHaveAttribute('type', 'number')
          await expect(vatRate).toHaveAttribute('step', '0.1')
          await expect(vatRate).toHaveAttribute('min', '0')
          await expect(vatRate).toHaveAttribute('max', '100')
          await expect(page.locator('div', { has: vatRate, hasText: '%' }).first()).toBeVisible()
          await vatRate.fill('120')
          expect(await vatRate.evaluate((el: HTMLInputElement) => el.validity.rangeOverflow)).toBe(
            true
          )
        })

        await test.step('APP-FORMS-223: the rating is a radio group of five ranks', async () => {
          const satisfaction = page.getByRole('radiogroup', { name: /How smooth was the trip/ })
          await expect(satisfaction.getByRole('radio')).toHaveCount(5)
          await expect(satisfaction).not.toHaveAttribute('aria-required', 'true')
        })

        await test.step('APP-FORMS-221 + APP-FORMS-222 + APP-FORMS-223 + APP-FORMS-224: one claim stores typed values and nothing for the sections', async () => {
          await fillClaimBasics(page)
          await page.getByLabel('Amount').fill('1249.9')
          await page.getByLabel('VAT rate').fill('5.5')
          await page
            .getByRole('radiogroup', { name: /How smooth was the trip/ })
            .getByRole('radio', { name: '4 of 5' })
            .click()
          const { sent, stored } = await expectClaimStored(page)
          expect(String(sent.amount)).not.toContain('€')
          expect(Object.keys(sent).filter((key) => !EXPENSE_CLAIM_KEYS.has(key))).toEqual([])
          expect(Number(stored.amount)).toBe(1249.9)
          expect(Number(stored.vat_rate)).toBe(5.5)
          expect(Number(stored.satisfaction)).toBe(4)
        })

        await test.step('APP-FORMS-223: re-choosing the rank clears the rating to NULL, never 0', async () => {
          await page.goto('/forms/expense-claim')
          await fillClaimBasics(page)
          const rank3 = page
            .getByRole('radiogroup', { name: /How smooth was the trip/ })
            .getByRole('radio', { name: '3 of 5' })
          await rank3.click()
          await rank3.click()
          await expect(rank3).not.toBeChecked()
          const { sent, stored } = await expectClaimStored(page)
          expect(sent.satisfaction ?? null).toBeNull()
          expect(stored.satisfaction ?? null).toBeNull()
        })
      }

      // ── Story 5: a hosted form stores a half-answered request, offers a status as a select and the owners by name

      {
        await test.step('APP-FORMS-FIELDS-REGRESSION-4: a hosted form stores a half-answered request, offers a status as a select and the owners by name', async () => {
          await startServerWithSchema(leadIntakeApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-227: the status column is a select of its options', async () => {
          await page.goto('/forms/qualify-lead')
          expect(await optionsOf(choiceTrigger(page, 'phase'))).toHaveLength(3)
        })

        await test.step('APP-FORMS-341: the date picker and the Select answer from the keyboard and store the chosen values', async () => {
          await page.goto('/forms/request-demo')
          await expect(page.locator('form input[type="date"]')).toHaveCount(0)
          await expect(page.locator('form select')).toHaveCount(0)
          await page.getByLabel('Your name').fill('Lina Ortega')
          await page.getByRole('textbox', { name: 'Start date' }).fill('11/02/2026')
          const channel = page.getByRole('combobox', { name: 'How did you hear of us' })
          await expectListboxReady(page, channel, 'Referral')
          await page.keyboard.press('r')
          await page.keyboard.press('Enter')
          await expect(channel).toHaveText(/Referral/)
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    "SELECT start_date::text AS start_date, channel FROM leads WHERE name = 'Lina Ortega'"
                  )
                ).rows
            )
            .toEqual([{ start_date: '2026-11-02', channel: 'Referral' }])
        })

        await test.step('APP-FORMS-226: questions left empty are stored empty', async () => {
          await page.goto('/forms/request-demo')
          await page.getByLabel('Your name').fill('Jonas Weber')
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect
            .poll(async () => (await executeQuery(READ_LEAD_ANSWERS('Jonas Weber'))).rows)
            .toEqual([EMPTY_LEAD_ANSWERS])
        })

        await test.step('APP-FORMS-228: the owner picker names the accounts to a member', async () => {
          const { user } = await createAuthenticatedUser({
            email: 'camille.roux@harbor.example',
            name: 'Camille Roux',
          })
          await page.goto('/forms/assign-lead')
          await page.getByLabel('Lead').fill('Maison Verdier')
          await pickLabel(page.getByRole('combobox', { name: 'Owner' }), 'Camille Roux')
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect
            .poll(
              async () =>
                (await executeQuery("SELECT owner FROM leads WHERE name = 'Maison Verdier'")).rows
            )
            .toEqual([{ owner: user.id }])
        })
      }

      // ── Story 6: a hosted form stores a skipped email, link or phone number as no answer

      {
        await test.step('APP-FORMS-FIELDS-REGRESSION-5: a hosted form stores a skipped email, link or phone number as no answer', async () => {
          await startServerWithSchema(enquiryApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-230: skipped contact details store no value', async () => {
          await page.goto('/forms/get-in-touch')
          await page.getByLabel('Your name').fill('Jonas Weber')
          await page.getByRole('button', { name: 'Submit' }).click()
          await expect
            .poll(async () => (await executeQuery(READ_ENQUIRY('Jonas Weber'))).rows)
            .toEqual([{ email: null, website: null, phone: null }])
        })
      }

      // ── Story 7: a visitor cannot file a submission under a row the form withholds

      {
        const { embaId, bbaId } =
          await test.step('APP-FORMS-FIELDS-REGRESSION-6: a visitor cannot file a submission under a row the form withholds', async () => {
            await startServerWithSchema(activeProgrammesApp, { freshDatabase: true })
            await seedProgrammes(executeQuery)
            const embaId = await programmeId(executeQuery, 'Executive MBA')
            const bbaId = await programmeId(executeQuery, 'Bachelor in Management')
            return { embaId, bbaId }
          })

        await test.step('APP-FORMS-244: a submitted relationship value outside the rows the form offers is answered as a missing row and stores nothing', async () => {
          const offered = await request.post('/api/forms/enrol/submissions', {
            data: { student: 'Lea Moreau', programme: embaId },
          })
          expect(offered.status()).toBe(201)
          const missing = await request.post('/api/forms/enrol/submissions', {
            data: { student: 'Noah Petit', programme: '99999' },
          })
          expect(missing.status()).toBe(400)
          const withheld = await request.post('/api/forms/enrol/submissions', {
            data: { student: 'Noah Petit', programme: bbaId },
          })
          expect(withheld.status()).toBe(missing.status())
          expect(await withheld.json()).toEqual(await missing.json())
          const { rows } = await executeQuery('SELECT student FROM enrolments ORDER BY id')
          expect(rows).toEqual([{ student: 'Lea Moreau' }])
        })
      }

      // ── Story 8: a hidden link carries the value the form puts in it, unless the visitor wrote it

      {
        await test.step('APP-FORMS-FIELDS-REGRESSION-7: a hidden link carries the value the form puts in it, unless the visitor wrote it', async () => {
          // One app declaring both forms, so a single boot and seed serves every step.
          await startServerWithSchema(
            {
              ...embaApplicationApp,
              name: 'programme-applications',
              forms: [
                ...embaApplicationApp.forms,
                ...campaignApplicationApp.forms.map((form) => ({ ...form, id: 2 })),
              ],
            },
            { freshDatabase: true }
          )
          await seedProgrammesWithIds(executeQuery)
        })

        await test.step('APP-FORMS-246: a hidden link with a literal prefill accepts only that value and answers another offered row as a missing one', async () => {
          const intended = await request.post('/api/forms/apply-emba/submissions', {
            data: { student: 'Lea Moreau', programme: '101' },
          })
          expect(intended.status()).toBe(201)
          const missing = await request.post('/api/forms/apply-emba/submissions', {
            data: { student: 'Probe', programme: '99999' },
          })
          const rewritten = await request.post('/api/forms/apply-emba/submissions', {
            data: { student: 'Noah Petit', programme: '100' },
          })
          expect(rewritten.status()).toBe(missing.status())
          expect(await rewritten.json()).toEqual(await missing.json())
        })

        await test.step('APP-FORMS-247: a hidden link filled from the query string accepts any row the form offers and answers any other as a missing one', async () => {
          const chosen = await request.post('/api/forms/apply/submissions', {
            data: { student: 'Sami Haddad', programme: '100' },
          })
          expect(chosen.status()).toBe(201)
          const missing = await request.post('/api/forms/apply/submissions', {
            data: { student: 'Probe', programme: '99999' },
          })
          const withheld = await request.post('/api/forms/apply/submissions', {
            data: { student: 'Noah Petit', programme: '102' },
          })
          expect(withheld.status()).toBe(missing.status())
          expect(await withheld.json()).toEqual(await missing.json())
        })
      }

      // ── Story 9: a visitor asks for a callback with a phone number, a time and a brief attached

      {
        await test.step('APP-FORMS-FIELDS-REGRESSION-8: a visitor asks for a callback with a phone number, a time and a brief attached', async () => {
          await startServerWithSchema(
            {
              name: 'callback-app',
              forms: [
                {
                  id: 1,
                  name: 'callback',
                  title: 'Request a callback',
                  submitTo: { storeSubmission: true },
                  fields: [
                    {
                      kind: 'standalone',
                      name: 'phone',
                      inputType: 'phone',
                      label: 'Phone number',
                    },
                    {
                      kind: 'standalone',
                      name: 'slot',
                      inputType: 'datetime',
                      label: 'Preferred time',
                    },
                    {
                      kind: 'standalone',
                      name: 'brief',
                      inputType: 'attachment',
                      label: 'Project brief',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-FORMS-258: phone, date-time and attachment fields draw their own controls', async () => {
          await page.goto('/forms/callback')
          await expect(page.locator('[name="phone"]')).toHaveAttribute('type', 'tel')
          await expect(page.locator('[name="slot"]')).toHaveAttribute('type', 'datetime-local')
          await expect(page.locator('[name="brief"]').first()).toHaveAttribute('type', 'file')
          await expect(page.locator('[name="brief"]').first()).toHaveAttribute(
            'data-component-type',
            'file-upload'
          )
        })
      }

      // ── Story 10: a rep logs a call against one of her own accounts and is offered no one else's

      {
        await test.step("APP-FORMS-FIELDS-REGRESSION-9: a rep logs a call against one of her own accounts and is offered no one else's", async () => {
          await startServerWithSchema(callLogApp, { freshDatabase: true })
          const { user: rep } = await createAuthenticatedMember({
            email: 'nadia.ferreira@example.com',
            password: 'SalesRepPass123!',
            name: 'Nadia Ferreira',
          })
          await seedAccounts(executeQuery, rep.id)
        })

        await test.step('APP-FORMS-259: a relationship on a hosted form offers a signed-in visitor only the related rows the row-level rule shows her', async () => {
          await page.goto('/forms/log-call')
          expect(await realLabels(choiceTrigger(page, 'account'))).toEqual(['Harbor Logistics'])
          expect(await page.content()).not.toContain('Northwind Bakery')
        })
      }

      // ── Story 11: neither a rep nor a guest can file a submission under a row the form withholds from them

      {
        await test.step('APP-FORMS-FIELDS-REGRESSION-10: neither a rep nor a guest can file a submission under a row the form withholds from them — APP-FORMS-260: a link a signed-in visitor submits to a row the row-level rule hides from her is answered as a missing row and stores nothing', async () => {
          await startServerWithSchema(callLogApp, { freshDatabase: true })
          const { user: rep } = await createAuthenticatedMember({
            email: 'nadia.ferreira@example.com',
            password: 'SalesRepPass123!',
            name: 'Nadia Ferreira',
          })
          await seedAccounts(executeQuery, rep.id)
          const northwindId = String(
            (await executeQuery("SELECT id FROM accounts WHERE company = 'Northwind Bakery'"))
              .rows[0]?.id
          )
          const missing = await page.request.post('/api/forms/log-call/submissions', {
            data: { summary: 'Pricing question', account: '99999' },
          })
          expect(missing.status()).toBe(400)
          const hidden = await page.request.post('/api/forms/log-call/submissions', {
            data: { summary: 'Pricing question', account: northwindId },
          })
          expect(hidden.status()).toBe(missing.status())
          expect(await hidden.json()).toEqual(await missing.json())
          expect((await executeQuery('SELECT summary FROM call_logs')).rows).toEqual([])
        })

        await test.step('APP-FORMS-261: a link an anonymous visitor submits to a row the row-level rule hides from guests is answered as a missing row and stores nothing', async () => {
          await emptyAppTables(executeQuery)
          await startServerWithSchema(sessionsApp)
          await executeQuery([
            "INSERT INTO sessions (title, status) VALUES ('Intro to bookkeeping', 'published')",
            "INSERT INTO sessions (title, status) VALUES ('Payroll deep dive', 'draft')",
          ])
          const draftId = String(
            (await executeQuery("SELECT id FROM sessions WHERE title = 'Payroll deep dive'"))
              .rows[0]?.id
          )
          const missing = await request.post('/api/forms/sign-up/submissions', {
            data: { attendee: 'Noah Petit', session: '99999' },
          })
          expect(missing.status()).toBe(400)
          const draft = await request.post('/api/forms/sign-up/submissions', {
            data: { attendee: 'Noah Petit', session: draftId },
          })
          expect(draft.status()).toBe(missing.status())
          expect(await draft.json()).toEqual(await missing.json())
          expect((await executeQuery('SELECT attendee FROM signups')).rows).toEqual([])
        })
      }

      // ── Story 12: a required field left empty says so without quoting its label

      await test.step('APP-FORMS-393: a required field left empty says it is required without quoting its label, in the page language', async () => {
        await startServerWithSchema(workshopSignupApp, { freshDatabase: true })
        const english = await submitEmptyJoinForm(page, '/en/join')
        await expect(english.consent).toHaveText('This field is required')
        await expect(english.interest).toHaveText('This field is required')
        await expect(english.consent).not.toContainText('delete them on request')
        await expect(english.interest).not.toContainText('What are you looking for?')
        await expect(page.getByLabel(CONSENT_SENTENCE)).toBeVisible()
        await expect(page.getByLabel('What are you looking for?')).toBeVisible()
        const french = await submitEmptyJoinForm(page, '/fr/join')
        await expect(french.consent).toHaveText('Ce champ est obligatoire')
        await expect(french.interest).toHaveText('Ce champ est obligatoire')
        await expect(french.consent).not.toContainText('sur demande')
        await expect(french.interest).not.toContainText('Qu’est-ce que tu cherches')
        const { rows } = await executeQuery('SELECT COUNT(*) AS count FROM signups')
        expect(Number(rows[0]?.count)).toBe(0)
      })
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// Optional typed answers, status columns and user columns on a hosted form
// (APP-FORMS-226..228)
//
// A hosted form posts an untouched control as `""`. Every column stores that as NULL: a
// `single-select` and a `multi-select` (`APP-FORMS-177`), and a relationship, a user, a
// number, a currency, a percentage and a date. A `status` column is drawn as a select,
// and a `user` column as a picker listing the accounts. The same forms opened from a
// dialog are pinned in `specs/pages/dialog-wrapping-a-form.spec.ts`
// (`APP-PAGES-DIALOG-FORMREF-013`..`018`).
// ─────────────────────────────────────────────────────────────────────────────

const OPEN_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

const leadAccountsTable = {
  id: 1,
  name: 'accounts',
  permissions: OPEN_ACCESS,
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
}

/** An inbound lead: a required name, and one optional column of every typed kind. */
const intakeLeadsTable = {
  id: 2,
  name: 'leads',
  permissions: OPEN_ACCESS,
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'account',
      type: 'relationship' as const,
      relatedTable: 'accounts',
      relationType: 'many-to-one' as const,
      displayField: 'name',
    },
    { id: 3, name: 'owner', type: 'user' as const },
    { id: 4, name: 'team_size', type: 'number' as const },
    { id: 5, name: 'budget', type: 'currency' as const, currency: 'EUR', precision: 2 },
    {
      id: 6,
      name: 'confidence',
      type: 'percentage' as const,
      precision: 0,
      min: 0,
      max: 100,
    },
    { id: 7, name: 'start_date', type: 'date' as const },
    { id: 8, name: 'channel', type: 'single-select' as const, options: ['Web', 'Referral'] },
    {
      id: 9,
      name: 'phase',
      type: 'status' as const,
      options: [{ value: 'New' }, { value: 'Qualified' }],
    },
  ],
}

/**
 * The public "Request a demo" form: only the name is required. It asks no phase: the
 * "Qualify a lead" form below does.
 */
const requestDemoForm = {
  id: 1,
  name: 'request-demo',
  title: 'Request a demo',
  submitTo: { table: 'leads' },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Your name', required: true },
    { kind: 'table-field' as const, column: 'account', label: 'Company' },
    { kind: 'table-field' as const, column: 'team_size', label: 'Team size' },
    { kind: 'table-field' as const, column: 'budget', label: 'Budget' },
    { kind: 'table-field' as const, column: 'confidence', label: 'Confidence' },
    { kind: 'table-field' as const, column: 'start_date', label: 'Start date' },
    { kind: 'table-field' as const, column: 'channel', label: 'How did you hear of us' },
  ],
  onSuccess: { type: 'toast' as const, message: 'Thanks, we will be in touch' },
}

/** The team's "Qualify a lead" form: a lead and its phase, a `status` column. */
const qualifyLeadForm = {
  id: 3,
  name: 'qualify-lead',
  title: 'Qualify a lead',
  submitTo: { table: 'leads' },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Lead', required: true },
    { kind: 'table-field' as const, column: 'phase', label: 'Phase' },
  ],
}

/** The team's "Assign a lead" form, for signed-in members only. */
const assignLeadForm = {
  id: 2,
  name: 'assign-lead',
  title: 'Assign a lead',
  access: { require: 'authenticated' as const },
  submitTo: { table: 'leads' },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Lead', required: true },
    { kind: 'table-field' as const, column: 'owner', label: 'Owner' },
  ],
  onSuccess: { type: 'toast' as const, message: 'Lead assigned' },
}

const leadIntakeApp = {
  name: 'lead-intake',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [leadAccountsTable, intakeLeadsTable],
  forms: [requestDemoForm, assignLeadForm, qualifyLeadForm],
} as const

const READ_LEAD_ANSWERS = (name: string) =>
  `SELECT account, team_size::float AS team_size, budget::float AS budget, confidence::float AS confidence, start_date::text AS start_date, channel FROM leads WHERE name = '${name}'`

const EMPTY_LEAD_ANSWERS = {
  account: null,
  team_size: null,
  budget: null,
  confidence: null,
  start_date: null,
  channel: null,
}

test.describe('US-FORMS-FIELDS: optional typed answers, status and user columns on a hosted form', () => {
  test(
    'APP-FORMS-226: optional typed answers left empty on a hosted form create the row with those columns empty',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the public "Request a demo" form, and one company on file
      await startServerWithSchema(leadIntakeApp)
      await executeQuery("INSERT INTO accounts (name) VALUES ('Harbor Studio')")

      // WHEN (control): a visitor answers every question
      await page.goto('/forms/request-demo')
      await page.getByLabel('Your name').fill('Camille Roux')
      await pickLabel(page.getByRole('combobox', { name: 'Company' }), 'Harbor Studio')
      await page.getByLabel('Team size').fill('14')
      await page.getByLabel('Budget').fill('12000')
      await page.getByLabel('Confidence').fill('70')
      await page.getByLabel('Start date').fill('2026-11-02')
      await pickValue(page.getByRole('combobox', { name: 'How did you hear of us' }), 'Referral')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN (control): her answers are stored
      await expect
        .poll(async () => (await executeQuery(READ_LEAD_ANSWERS('Camille Roux'))).rows, {
          message: 'the answered request must be stored',
        })
        .toEqual([
          {
            account: 1,
            team_size: 14,
            budget: 12_000,
            confidence: 70,
            start_date: '2026-11-02',
            channel: 'Referral',
          },
        ])

      // WHEN: another visitor gives only his name
      await page.goto('/forms/request-demo')
      await page.getByLabel('Your name').fill('Jonas Weber')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: his request is stored, every question he skipped empty
      await expect
        .poll(async () => (await executeQuery(READ_LEAD_ANSWERS('Jonas Weber'))).rows, {
          message: 'a request answering only the name must be stored with its other columns empty',
        })
        .toEqual([EMPTY_LEAD_ANSWERS])
    }
  )

  test(
    'APP-FORMS-227: a status column on a hosted form is a select of its options led by the empty option',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the "Qualify a lead" form, whose Phase is a status column (New, Qualified)
      await startServerWithSchema(leadIntakeApp)

      // THEN (control): on "Request a demo", a single-select is a select led by
      // its empty option
      await page.goto('/forms/request-demo')
      expect(await optionsOf(choiceTrigger(page, 'channel'))).toHaveLength(3)

      // WHEN: a member opens "Qualify a lead"
      await page.goto('/forms/qualify-lead')

      // THEN: Phase is a select of the same shape — nothing, New, Qualified
      expect((await optionsOf(choiceTrigger(page, 'phase'))).map((o) => o.value)).toEqual([
        '',
        'New',
        'Qualified',
      ])
    }
  )

  test(
    'APP-FORMS-228: a user column on a hosted form offers a signed-in member the accounts by name, and left blank stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: two accounts; Camille signed in on the members-only "Assign a lead" form
      await startServerWithSchema(leadIntakeApp)
      const jonas = await createAuthenticatedUser({
        email: 'jonas.weber@harbor.example',
        name: 'Jonas Weber',
      })
      await signOut()
      await createAuthenticatedUser({ email: 'camille.roux@harbor.example', name: 'Camille Roux' })

      // WHEN: she opens the form
      await page.goto('/forms/assign-lead')
      const owner = page.getByRole('combobox', { name: 'Owner' })

      // THEN: the owner picker names both accounts
      const accounts = await realLabels(owner)
      expect(accounts).toContain('Jonas Weber')
      expect(accounts).toContain('Camille Roux')

      // WHEN: she assigns a lead to Jonas
      await page.getByLabel('Lead').fill('Maison Verdier')
      await pickLabel(owner, 'Jonas Weber')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the lead stores his account id
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT owner FROM leads WHERE name = 'Maison Verdier'")).rows
        )
        .toEqual([{ owner: jonas.user.id }])

      // WHEN: she logs another lead with no owner
      await page.goto('/forms/assign-lead')
      await page.getByLabel('Lead').fill('Studio Kaolin')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: it is stored with no owner, not refused
      await expect
        .poll(
          async () =>
            (await executeQuery("SELECT owner FROM leads WHERE name = 'Studio Kaolin'")).rows
        )
        .toEqual([{ owner: null }])
    }
  )

  // A hosted form draws a date as the date picker and a choice as the Select, like the
  // rest of the app's design. Both answer to the keyboard and submit the stored value.
  test(
    'APP-FORMS-341: a hosted form draws a date as the date picker and a choice as the Select, both usable from the keyboard, and stores the chosen values',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the public "Request a demo" form
      await startServerWithSchema(leadIntakeApp)
      await page.goto('/forms/request-demo')
      await expect(page.getByLabel('Your name')).toBeVisible()

      // THEN: no browser date input and no browser drop-down are drawn
      await expect(page.locator('form input[type="date"]')).toHaveCount(0)
      await expect(page.locator('form select')).toHaveCount(0)

      // AND: Start date is the date picker, a box named after the field
      const start = page.getByRole('textbox', { name: 'Start date' })
      await expect(start).toHaveAttribute('data-component-type', 'date-picker')

      // WHEN: a visitor types her name and the start day in the page's format
      await page.getByLabel('Your name').fill('Camille Roux')
      await start.fill('11/02/2026')

      // AND: chooses how she heard of us from the keyboard alone — focus the
      // Select, open it, type the option's first letter to reach it, take it
      const channel = page.getByRole('combobox', { name: 'How did you hear of us' })
      const listbox = await expectListboxReady(page, channel, 'Referral')
      await expect(listbox.getByRole('option', { name: 'Web' })).toBeVisible()
      await page.keyboard.press('r')
      await page.keyboard.press('Enter')
      await expect(listbox).toBeHidden()
      await expect(channel).toHaveText(/Referral/)

      // AND: she submits
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: the day and the choice are stored as their column values
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                "SELECT start_date::text AS start_date, channel FROM leads WHERE name = 'Camille Roux'"
              )
            ).rows,
          { message: 'the request must store the typed day and the chosen channel' }
        )
        .toEqual([{ start_date: '2026-11-02', channel: 'Referral' }])
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// An empty email, link or phone number is no answer (APP-FORMS-230)
//
// `APP-FORMS-226` stores NULL for every typed column a visitor skips, an `email`, a
// `url` and a `phone-number` column included. Their value is an address, a link or a
// number, never prose: an empty string there would be an answer nobody gave, which a
// grid, an export or an automation testing "is it set" would all read as set.
// ─────────────────────────────────────────────────────────────────────────────

/** A studio's inbound enquiries: a name, and three optional contact details. */
const enquiriesTable = {
  id: 1,
  name: 'enquiries',
  permissions: OPEN_ACCESS,
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const },
    { id: 3, name: 'website', type: 'url' as const },
    { id: 4, name: 'phone', type: 'phone-number' as const },
  ],
}

/** The public "Get in touch" form: only the name is required. */
const getInTouchForm = {
  id: 1,
  name: 'get-in-touch',
  title: 'Get in touch',
  submitTo: { table: 'enquiries' },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Your name', required: true },
    { kind: 'table-field' as const, column: 'email', label: 'Email' },
    { kind: 'table-field' as const, column: 'website', label: 'Website' },
    { kind: 'table-field' as const, column: 'phone', label: 'Phone' },
  ],
  onSuccess: { type: 'toast' as const, message: 'Thanks, we will be in touch' },
}

const enquiryApp = {
  name: 'studio-enquiries',
  tables: [enquiriesTable],
  forms: [getInTouchForm],
} as const

const READ_ENQUIRY = (name: string) =>
  `SELECT email, website, phone FROM enquiries WHERE name = '${name}'`

test.describe('US-FORMS-FIELDS: an empty email, link or phone number is no answer', () => {
  test(
    'APP-FORMS-230: an email, a url and a phone-number column left empty on a hosted form store no value rather than an empty string',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the public "Get in touch" form, where only the name is required
      await startServerWithSchema(enquiryApp)

      // WHEN (control): a visitor gives every contact detail
      await page.goto('/forms/get-in-touch')
      await page.getByLabel('Your name').fill('Camille Roux')
      await page.getByLabel('Email').fill('camille.roux@harbor.example')
      await page.getByLabel('Website').fill('https://harbor.example')
      await page.getByLabel('Phone').fill('+33 6 39 98 56 78')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN (control): her details are stored as she typed them
      await expect
        .poll(async () => (await executeQuery(READ_ENQUIRY('Camille Roux'))).rows, {
          message: 'the answered enquiry must be stored',
        })
        .toEqual([
          {
            email: 'camille.roux@harbor.example',
            website: 'https://harbor.example',
            phone: '+33 6 39 98 56 78',
          },
        ])

      // WHEN: another visitor gives only his name
      await page.goto('/forms/get-in-touch')
      await page.getByLabel('Your name').fill('Jonas Weber')
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: his enquiry is stored with no email, no website and no phone —
      // not three empty strings
      await expect
        .poll(async () => (await executeQuery(READ_ENQUIRY('Jonas Weber'))).rows, {
          message: 'a skipped email, url or phone-number must store no value, not ""',
        })
        .toEqual([{ email: null, website: null, phone: null }])
    }
  )
})

/**
 * A submitted link names a row the form offers (`APP-FORMS-244`).
 *
 * A hosted form's relationship choices are read with the form's own authority
 * and narrowed by its `optionsSource.filter`, so the form publishes exactly the
 * rows that filter selects — to anyone who may open it, signed in or not. The
 * form, not the submitter's role, is therefore what judges a submitted link:
 * a row outside the offered set is answered exactly as a row that does not
 * exist. The closed
 * programme, a row the form's filter withholds, answers as a missing id does.
 */
test.describe('US-FORMS-FIELDS: a submitted link names a row the form offers', () => {
  test(
    'APP-FORMS-244: a submitted relationship value outside the rows the form offers is answered as a missing row and stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a public enrolment form offering the active programmes only,
      // and a closed programme it withholds
      await startServerWithSchema(activeProgrammesApp)
      await seedProgrammes(executeQuery)
      const embaId = await programmeId(executeQuery, 'Executive MBA')
      const bbaId = await programmeId(executeQuery, 'Bachelor in Management')

      // WHEN (control): an anonymous visitor enrols in an offered programme
      const offered = await request.post('/api/forms/enrol/submissions', {
        data: { student: 'Lea Moreau', programme: embaId },
      })

      // THEN: the enrolment is stored
      expect(offered.status()).toBe(201)

      // WHEN: a visitor posts a programme id that does not exist
      const missing = await request.post('/api/forms/enrol/submissions', {
        data: { student: 'Noah Petit', programme: '99999' },
      })

      // THEN: the submission is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: a visitor posts the id of the closed programme the form withholds
      const withheld = await request.post('/api/forms/enrol/submissions', {
        data: { student: 'Noah Petit', programme: bbaId },
      })

      // THEN: the answer is exactly the missing programme's, status and body
      expect(withheld.status()).toBe(missing.status())
      expect(await withheld.json()).toEqual(await missing.json())

      // AND: only the offered enrolment exists
      const { rows } = await executeQuery('SELECT student FROM enrolments ORDER BY id')
      expect(rows).toEqual([{ student: 'Lea Moreau' }])
    }
  )
})

/** Three programmes with fixed ids, so a form can name one in its configuration. */
const seedProgrammesWithIds = async (executeQuery: ExecuteQueryFn): Promise<void> => {
  await executeQuery(
    `INSERT INTO programmes (id, name, code, active) VALUES
      (100, 'MSc Marketing', 'MSCM', true),
      (101, 'Executive MBA', 'EMBA', true),
      (102, 'Bachelor in Management', 'BBA', false)`
  )
}

/**
 * A hidden link carries the value the form puts in it (`APP-FORMS-246`,
 * `APP-FORMS-247`, DEC-240).
 *
 * A school runs one application page per programme. The Executive MBA's form
 * files every application under that programme through a hidden `programme`
 * link with a literal prefill. The form offers every active programme through
 * its option source, and the hidden link is bounded further, by the value the form
 * renders.
 *
 * A literal is re-derivable at submission: a config-hidden link accepts only
 * the value the server itself renders into it. A `$query` prefill is different
 * — the visitor writes the URL, so they may choose it — and such a link stays
 * bounded by the rows the form offers, nothing more.
 */
test.describe('US-FORMS-FIELDS: a hidden link carries the value the form puts in it', () => {
  test(
    'APP-FORMS-246: a hidden link with a literal prefill accepts only that value and answers another offered row as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the Executive MBA's public application form, and three programmes
      await startServerWithSchema(embaApplicationApp)
      await seedProgrammesWithIds(executeQuery)

      // AND (control): the form carries the MBA's id in its hidden input
      const form = await request.get('/forms/apply-emba')
      expect(await form.text()).toMatch(
        /name="programme"[^>]*value="101"|value="101"[^>]*name="programme"/
      )

      // WHEN (control): a visitor applies as the page intends
      const intended = await request.post('/api/forms/apply-emba/submissions', {
        data: { student: 'Lea Moreau', programme: '101' },
      })

      // THEN: the application is filed under the Executive MBA
      expect(intended.status()).toBe(201)

      // WHEN: a visitor posts a programme id that does not exist
      const missing = await request.post('/api/forms/apply-emba/submissions', {
        data: { student: 'Probe', programme: '99999' },
      })
      expect(missing.status()).toBe(400)

      // WHEN: a visitor rewrites the hidden value to the MSc, another active programme
      const rewritten = await request.post('/api/forms/apply-emba/submissions', {
        data: { student: 'Noah Petit', programme: '100' },
      })

      // THEN: the answer is exactly the missing programme's, status and body
      expect(rewritten.status()).toBe(missing.status())
      expect(await rewritten.json()).toEqual(await missing.json())

      // AND: only the intended application exists
      const { rows } = await executeQuery('SELECT student, programme FROM enrolments ORDER BY id')
      expect(rows.map((row) => [row['student'], String(row['programme'])])).toEqual([
        ['Lea Moreau', '101'],
      ])
    }
  )

  test(
    'APP-FORMS-247: a hidden link filled from the query string accepts any row the form offers and answers any other as a missing one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a campaign application form whose hidden programme comes from the URL
      await startServerWithSchema(campaignApplicationApp)
      await seedProgrammesWithIds(executeQuery)

      // AND (control): the link the visitor followed fills the hidden input
      const form = await request.get('/forms/apply?programme=100')
      expect(await form.text()).toMatch(
        /name="programme"[^>]*value="100"|value="100"[^>]*name="programme"/
      )

      // WHEN: a visitor applies to an active programme the URL did not name
      const chosen = await request.post('/api/forms/apply/submissions', {
        data: { student: 'Lea Moreau', programme: '101' },
      })

      // THEN: it is accepted — the visitor authors the query string, so the value is theirs to pick
      expect(chosen.status()).toBe(201)

      // WHEN: a visitor posts a programme id that does not exist
      const missing = await request.post('/api/forms/apply/submissions', {
        data: { student: 'Probe', programme: '99999' },
      })
      expect(missing.status()).toBe(400)

      // WHEN: a visitor posts the closed programme the form withholds
      const withheld = await request.post('/api/forms/apply/submissions', {
        data: { student: 'Noah Petit', programme: '102' },
      })

      // THEN: the offered-row bound still holds — answered exactly as the missing programme
      expect(withheld.status()).toBe(missing.status())
      expect(await withheld.json()).toEqual(await missing.json())

      // AND: only the offered application exists
      const { rows } = await executeQuery('SELECT student, programme FROM enrolments ORDER BY id')
      expect(rows.map((row) => [row['student'], String(row['programme'])])).toEqual([
        ['Lea Moreau', '101'],
      ])
    }
  )

  // ==========================================================================
  // A standalone phone, date-time or attachment field draws its own control
  //
  // A `phone` field gets a telephone keypad, a `datetime` field a picker and an
  // `attachment` field a file picker, like the control fields beside them (`email`,
  // `date`). ==========================================================================
  test(
    'APP-FORMS-258: a standalone phone, date-time or attachment field draws its own control — a telephone input, a date-time picker and a file picker',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted callback-request form whose fields are all standalone
      await startServerWithSchema({
        name: 'callback-app',
        forms: [
          {
            id: 1,
            name: 'callback',
            title: 'Request a callback',
            submitTo: { storeSubmission: true },
            fields: [
              { kind: 'standalone', name: 'email', inputType: 'email', label: 'Email' },
              { kind: 'standalone', name: 'day', inputType: 'date', label: 'Preferred day' },
              { kind: 'standalone', name: 'phone', inputType: 'phone', label: 'Phone number' },
              {
                kind: 'standalone',
                name: 'slot',
                inputType: 'datetime',
                label: 'Preferred time',
              },
              {
                kind: 'standalone',
                name: 'brief',
                inputType: 'attachment',
                label: 'Project brief',
              },
            ],
          },
        ],
      })

      // WHEN: a visitor opens the form
      await page.goto('/forms/callback')

      /** The control a field draws: its element type and its component name. */
      const controlOf = async (name: string) => {
        const control = page.locator(`[name="${name}"]`).first()
        await expect(control, name).toBeAttached()
        return {
          type: await control.getAttribute('type'),
          component: await control.getAttribute('data-component-type'),
        }
      }

      // THEN: each field draws the control its type calls for, named as the
      // page component that draws it — the email and date fields are the controls
      // A date is the date picker: a box named after the field, typed in the
      // page's date format, never the browser's own date input
      const day = page.getByRole('textbox', { name: 'Preferred day' })
      expect({
        email: await controlOf('email'),
        day: {
          type: await day.getAttribute('type'),
          component: await day.getAttribute('data-component-type'),
        },
        phone: await controlOf('phone'),
        slot: await controlOf('slot'),
        brief: await controlOf('brief'),
      }).toEqual({
        email: { type: 'email', component: 'input' },
        day: { type: 'text', component: 'date-picker' },
        phone: { type: 'tel', component: 'input' },
        slot: { type: 'datetime-local', component: 'date-picker' },
        brief: { type: 'file', component: 'file-upload' },
      })

      // AND: the attachment field takes a file from the visitor's device
      await page
        .locator('[name="brief"]')
        .first()
        .setInputFiles({
          name: 'brief.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 project brief'),
        })
      expect(
        await page
          .locator('[name="brief"]')
          .first()
          .evaluate((input) => (input as HTMLInputElement).files?.[0]?.name)
      ).toBe('brief.pdf')
    }
  )

  // ── Choices under a row-level rule (US-FORMS-FIELDS) ──
  //
  // A hosted form reads its choices with the form's own authority, so a
  // public form may offer rows of a table its visitor cannot read (APP-FORMS-195).
  // A row-level rule is narrower: it says WHICH rows each signed-in reader may
  // see, and a form's choices are rows. The form offers what the records API
  // would answer the same visitor.

  test(
    'APP-FORMS-259: a relationship on a hosted form offers a signed-in visitor only the related rows the row-level rule shows her',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a rep signed in, owning one account of two
      await startServerWithSchema(callLogApp)
      const { user: rep } = await createAuthenticatedMember({
        email: 'nadia.ferreira@example.com',
        password: 'SalesRepPass123!',
        name: 'Nadia Ferreira',
      })
      await seedAccounts(executeQuery, rep.id)

      // AND: the records API answers her one account
      const api = await page.request.get('/api/tables/accounts/records')
      expect(api.status()).toBe(200)
      const body = (await api.json()) as {
        readonly records: ReadonlyArray<{ readonly fields: { readonly company: string } }>
      }
      expect(body.records.map((r) => r.fields.company)).toEqual(['Harbor Logistics'])

      // WHEN: she opens the form
      await page.goto('/forms/log-call')

      // THEN: the Account select offers her account...
      await expect(choiceTrigger(page, 'account')).toBeVisible()
      expect(await realLabels(choiceTrigger(page, 'account'))).toEqual(['Harbor Logistics'])

      // AND: the other rep's account is nowhere in the page
      expect(await page.content()).not.toContain('Northwind Bakery')
    }
  )
})

/**
 * A submitted link is judged by the rows the form offers its submitter
 * (`APP-FORMS-260`, `APP-FORMS-261`).
 *
 * A hosted form's choices honour the related table's row-level read rule for
 * the visitor (`APP-FORMS-259`), and the submission is judged by the same gated
 * read: a row it withholds is answered exactly as a row that does not exist —
 * status and body — so a hidden row and a missing one cannot be told apart.
 */
test.describe('US-FORMS-FIELDS: a submitted link is judged by the rows the form offers its submitter', () => {
  test(
    'APP-FORMS-260: a link a signed-in visitor submits to a row the row-level rule hides from her is answered as a missing row and stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a rep signed in, owning Harbor Logistics; Northwind Bakery is
      // another rep's account, which the row-level rule hides from her
      await startServerWithSchema(callLogApp)
      const { user: rep } = await createAuthenticatedMember({
        email: 'nadia.ferreira@example.com',
        password: 'SalesRepPass123!',
        name: 'Nadia Ferreira',
      })
      await seedAccounts(executeQuery, rep.id)
      const accountId = async (company: string): Promise<string> =>
        String(
          (await executeQuery(`SELECT id FROM accounts WHERE company = '${company}'`)).rows[0]?.id
        )
      const harborId = await accountId('Harbor Logistics')
      const northwindId = await accountId('Northwind Bakery')

      // AND (control): the form offers her only her own account
      await page.goto('/forms/log-call')
      expect(await realLabels(choiceTrigger(page, 'account'))).toEqual(['Harbor Logistics'])

      // WHEN (control): she logs a call against her own account
      const own = await page.request.post('/api/forms/log-call/submissions', {
        data: { summary: 'Quarterly review booked', account: harborId },
      })

      // THEN: the call is stored
      expect(own.status()).toBe(201)

      // WHEN (control): she posts an account id that does not exist
      const missing = await page.request.post('/api/forms/log-call/submissions', {
        data: { summary: 'Pricing question', account: '99999' },
      })

      // THEN: it is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: she posts the id of the other rep's account
      const hidden = await page.request.post('/api/forms/log-call/submissions', {
        data: { summary: 'Pricing question', account: northwindId },
      })

      // THEN: the answer is exactly the missing account's, status and body
      expect(hidden.status()).toBe(missing.status())
      expect(await hidden.json()).toEqual(await missing.json())

      // AND: only her own call is stored
      const { rows } = await executeQuery('SELECT summary FROM call_logs ORDER BY id')
      expect(rows).toEqual([{ summary: 'Quarterly review booked' }])
    }
  )

  test(
    'APP-FORMS-261: a link an anonymous visitor submits to a row the row-level rule hides from guests is answered as a missing row and stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a public sign-up form over sessions guests read only once
      // published, one published session and one draft
      await startServerWithSchema(sessionsApp)
      await executeQuery([
        "INSERT INTO sessions (title, status) VALUES ('Intro to bookkeeping', 'published')",
        "INSERT INTO sessions (title, status) VALUES ('Payroll deep dive', 'draft')",
      ])
      const sessionId = async (title: string): Promise<string> =>
        String((await executeQuery(`SELECT id FROM sessions WHERE title = '${title}'`)).rows[0]?.id)
      const publishedId = await sessionId('Intro to bookkeeping')
      const draftId = await sessionId('Payroll deep dive')

      // AND (control): the form offers a guest the published session only
      await page.goto('/forms/sign-up')
      expect(await realLabels(choiceTrigger(page, 'session'))).toEqual(['Intro to bookkeeping'])

      // WHEN (control): a guest signs up for the published session
      const published = await request.post('/api/forms/sign-up/submissions', {
        data: { attendee: 'Lea Moreau', session: publishedId },
      })

      // THEN: the sign-up is stored
      expect(published.status()).toBe(201)

      // WHEN (control): a guest posts a session id that does not exist
      const missing = await request.post('/api/forms/sign-up/submissions', {
        data: { attendee: 'Noah Petit', session: '99999' },
      })

      // THEN: it is refused as a reference to nothing
      expect(missing.status()).toBe(400)

      // WHEN: a guest posts the id of the draft session
      const draft = await request.post('/api/forms/sign-up/submissions', {
        data: { attendee: 'Noah Petit', session: draftId },
      })

      // THEN: the answer is exactly the missing session's, status and body
      expect(draft.status()).toBe(missing.status())
      expect(await draft.json()).toEqual(await missing.json())

      // AND: only the published sign-up is stored
      const { rows } = await executeQuery('SELECT attendee FROM signups ORDER BY id')
      expect(rows).toEqual([{ attendee: 'Lea Moreau' }])
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A required field's message does not repeat its label (APP-FORMS-393)
//
// The default sentence under a required field that was left empty does not quote the
// field's label: a consent checkbox's label is a whole sentence, and a question makes a
// label too. The label already sits right above the field and is its accessible name,
// so the default message says the field is required without quoting it, in the page's
// language.
// ─────────────────────────────────────────────────────────────────────────────

const CONSENT_SENTENCE =
  'I agree that you keep these details to contact me, and delete them on request.'
const CONSENT_SENTENCE_FR =
  'J’accepte que vous gardiez ces informations pour me recontacter, et que vous les supprimiez sur demande.'

/** A workshop's waiting list: a question, and a consent box that must be ticked. */
const workshopSignupApp = {
  name: 'workshop-signups',
  tables: [
    {
      id: 1,
      name: 'signups',
      permissions: OPEN_ACCESS,
      fields: [
        { id: 1, name: 'interest', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'consent', type: 'checkbox' as const, required: true },
      ],
    },
  ],
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { interestLabel: 'What are you looking for?', consentLabel: CONSENT_SENTENCE },
      fr: {
        interestLabel: 'Qu’est-ce que tu cherches ?',
        consentLabel: CONSENT_SENTENCE_FR,
      },
    },
  },
  forms: [
    {
      id: 1,
      name: 'join',
      title: 'Join the waiting list',
      submitTo: { table: 'signups' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'interest',
          required: true,
          label: '$t:interestLabel',
        },
        {
          kind: 'table-field' as const,
          column: 'consent',
          required: true,
          label: '$t:consentLabel',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'join-en',
      path: '/en/join',
      components: [{ type: 'form', formRef: 'join' } as never],
    },
    {
      name: 'join-fr',
      path: '/fr/join',
      components: [{ type: 'form', formRef: 'join' } as never],
    },
  ],
}

/** Sends the waiting-list form empty and returns the message under each field. */
async function submitEmptyJoinForm(
  page: Page,
  path: string
): Promise<{ readonly interest: Locator; readonly consent: Locator }> {
  await page.goto(path)
  await page.locator('form button[type="submit"]').click()
  return {
    interest: page.locator('[data-field-error="interest"]'),
    consent: page.locator('[data-field-error="consent"]'),
  }
}

test.describe("US-FORMS-FIELDS: a required field's message does not repeat its label", () => {
  test(
    'APP-FORMS-393: a required field left empty says it is required without quoting its label, in the page language, so a consent sentence or a question never reads « … is required »',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a waiting-list form whose question and consent box are required,
      // placed on an English and a French page
      await startServerWithSchema(workshopSignupApp)

      // WHEN: a visitor on the English page sends it with nothing filled in
      const english = await submitEmptyJoinForm(page, '/en/join')

      // THEN: each field says it is required in a sentence of its own
      await expect(english.consent).toHaveText('This field is required')
      await expect(english.interest).toHaveText('This field is required')
      // AND: neither message carries the field's label
      await expect(english.consent).not.toContainText('delete them on request')
      await expect(english.interest).not.toContainText('What are you looking for?')
      // AND (control): the labels themselves are on the page, above their fields
      await expect(page.getByLabel(CONSENT_SENTENCE)).toBeVisible()
      await expect(page.getByLabel('What are you looking for?')).toBeVisible()

      // WHEN: a visitor on the French page does the same
      const french = await submitEmptyJoinForm(page, '/fr/join')

      // THEN: the messages are in French and quote no label either
      await expect(french.consent).toHaveText('Ce champ est obligatoire')
      await expect(french.interest).toHaveText('Ce champ est obligatoire')
      await expect(french.consent).not.toContainText('sur demande')
      await expect(french.interest).not.toContainText('Qu’est-ce que tu cherches')

      // AND: nothing was stored while the form was refused
      const { rows } = await executeQuery('SELECT COUNT(*) AS count FROM signups')
      expect(Number(rows[0]?.count)).toBe(0)
    }
  )
})
