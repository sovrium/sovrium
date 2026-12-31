/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { readAppText } from '@/specs/helpers/app-layout'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for what the edit operations reach after a first request:
 * `change`, `remove`, and the new words of `add_field`, `add_page`,
 * `set_access`, `add_automation` and the conditions
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-coverage.md
 *         (US-AI-EDIT-OPERATIONS-COVERAGE)
 * The operations a first request uses: specs/ai/edit-operations.spec.ts
 * The consent before existing records open to more people:
 *         specs/ai/edit-operations-consent.spec.ts (US-AI-EDIT-OPERATIONS-CONSENT)
 * Contract of the surface itself (the list, the MCP tools, the result, live):
 *         specs/cli/commands/op.spec.ts (US-CLI-COMMANDS-OP)
 * Contracts: src/domain/models/api/config/
 *
 * Each operation is called once, through `sovrium op <name> --json`, exactly as
 * the weakest supported model would call it. Where the outcome is behaviour of
 * the changed app (a member records an invoice, a visitor sends a form), the
 * spec boots the configuration the operation wrote and uses it.
 *
 * Every fixture below decodes under `sovrium validate`: a refusal spec that passed because its
 * fixture was broken would prove nothing.
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'atelier'

// ---------------------------------------------------------------------------
// Fixtures — each one decodes clean (`sovrium validate` → "Valid configuration: atelier")
// ---------------------------------------------------------------------------

/** Clients and invoices, with the person's comments, and a page listing the invoices. */
const BASE_YAML = `# Atelier Lune: the clients and invoices of a two-person design studio.
name: ${APP_NAME}
version: 1.0.0
description: Clients and invoices of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  # Keep the company first: it is what every list shows.
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
  - id: 2
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
pages:
  # The page the studio opens every Monday to chase what is unpaid.
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource:
          table: invoices
        columns:
          - { field: reference, label: Reference }
          - { field: amount, label: Amount }
`

/** The same app once invoices carry a due date, shown on the invoices page. */
const DUE_DATE_YAML = BASE_YAML.replace(
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n',
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n' +
    '      - { id: 4, name: due_date, label: Due date, type: date }\n'
).replace(
  '          - { field: amount, label: Amount }\n',
  '          - { field: amount, label: Amount }\n          - { field: due_date, label: Due date }\n'
)

/** The team and what each person is paid; every signed-in member may read the employees. */
const PEOPLE_YAML = `# Atelier Lune's team, and what the studio pays each person.
name: ${APP_NAME}
version: 1.0.0
description: The studio's team and what it pays
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: employees
    label: Employee
    labelPlural: Employees
    fields:
      - { id: 1, name: full_name, label: Full name, type: single-line-text, required: true }
      - { id: 2, name: job_title, label: Job title, type: single-line-text }
      - { id: 3, name: salary, label: Salary, type: currency, currency: EUR }
    permissions:
      read: authenticated
      create: [admin]
      update: [admin]
      delete: [admin]
`

const CLIENT_LINK_YAML = BASE_YAML.replace(
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n',
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n' +
    '      - { id: 4, name: client, label: Client, type: relationship, relatedTable: clients, relationType: many-to-one }\n' +
    '      - { id: 5, name: client_reference, label: Client reference, type: single-line-text }\n'
).replace(
  '          - { field: amount, label: Amount }\n',
  '          - { field: amount, label: Amount }\n' +
    '          - { field: client, label: Client }\n' +
    '          - { field: client_reference, label: Client reference }\n'
)

/** Orders customers place in the studio's shop, each with the customer's email. */
const ORDERS_YAML = `# Atelier Lune's shop: the orders customers place for prints and posters.
name: ${APP_NAME}
version: 1.0.0
description: Orders placed in a small design studio's shop
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: orders
    label: Order
    labelPlural: Orders
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
      - { id: 2, name: customer_email, label: Customer email, type: email }
      - { id: 3, name: amount, label: Amount, type: currency, currency: EUR }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** Tasks with a status and the date each one was completed. */
const TASKS_YAML = `# Atelier Lune's tasks: what each project still needs before delivery.
name: ${APP_NAME}
version: 1.0.0
description: Tasks of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: tasks
    label: Task
    labelPlural: Tasks
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: status, label: Status, type: single-select, options: [To do, Doing, Done] }
      - { id: 3, name: completed_on, label: Completed on, type: date }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** The studio's customers, each with an email, that members record. */
const CUSTOMERS_YAML = `# Atelier Lune's customers: who buys prints and posters, and how to reach them.
name: ${APP_NAME}
version: 1.0.0
description: Customers of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: customers
    label: Customer
    labelPlural: Customers
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** The studio's projects, each with a status, that members record. */
const WORK_YAML = `# Atelier Lune's projects: what the studio is making, and where each one stands.
name: ${APP_NAME}
version: 1.0.0
description: Projects of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: projects
    label: Project
    labelPlural: Projects
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: status, label: Status, type: single-select, options: [Brief, In progress, Delivered] }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** Tasks with the day each one is due and where it stands. */
const TASKS_DUE_YAML = `# Atelier Lune's tasks: what is due, and when.
name: ${APP_NAME}
version: 1.0.0
description: Tasks of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: tasks
    label: Task
    labelPlural: Tasks
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
      - { id: 2, name: due_on, label: Due on, type: date }
      - { id: 3, name: status, label: Status, type: single-select, options: [To do, Doing, Done] }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** The invoices once each one may carry the client's purchase order. */
const PURCHASE_ORDER_YAML = BASE_YAML.replace(
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n',
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n' +
    '      - { id: 4, name: purchase_order, label: Purchase order, type: single-line-text }\n'
)

/** Deals, each owned by the member who handles it, with the day it closed. */
const OWNED_DEALS_YAML = `# Atelier Lune's deals: who handles each one, and when it closed.
name: ${APP_NAME}
version: 1.0.0
description: Deals of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: deals
    label: Deal
    labelPlural: Deals
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: stage, label: Stage, type: single-select, options: [Open, Won, Lost] }
      - { id: 4, name: owner, label: Owner, type: user }
      - { id: 5, name: closed_on, label: Closed on, type: date }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** Shop orders with where each one stands, from New to Delivered. */
const SHIPPED_ORDERS_YAML = ORDERS_YAML.replace(
  '      - { id: 3, name: amount, label: Amount, type: currency, currency: EUR }\n',
  '      - { id: 3, name: amount, label: Amount, type: currency, currency: EUR }\n' +
    '      - { id: 4, name: status, label: Status, type: single-select, options: [New, Shipped, Delivered] }\n'
)

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** A one-file project holding `yaml` as its `app.yaml`. */
async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-op-'))
  await writeFile(join(root, 'app.yaml'), yaml, 'utf-8')
  return root
}

const configOf = (root: string): string => join(root, 'app.yaml')

/** The app as one text, whichever files its parts are kept in. */
const readConfig = readAppText

const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf-8')

/** The decoded configuration the operation left on disk, ready to boot. */
const appOf = async (root: string): Promise<AppEncoded> =>
  Bun.YAML.parse(await readConfig(root)) as AppEncoded

interface OpResult {
  readonly status: string
  readonly summary: string
  readonly reason?: string
  readonly suggestions?: readonly string[]
  readonly changed?: ReadonlyArray<Record<string, unknown>>
  readonly places?: ReadonlyArray<Record<string, unknown>>
  readonly live?: boolean
  readonly showMe?: string
  readonly losses?: ReadonlyArray<{ readonly what: string; readonly count: number | null }>
}

interface OpRun {
  readonly exitCode: number | null
  readonly stdout: string
  readonly result: OpResult
}

/**
 * Run `sovrium op <name> --json '<arguments>' --project <root>` and read its one
 * result object. A stdout that is not exactly one JSON object fails here, with
 * the output, so a missing verb reads as what it is.
 */
async function runOp(
  root: string,
  name: string,
  args: Record<string, unknown>,
  env?: Record<string, string>
): Promise<OpRun> {
  const run = await captureCliCommand(
    'op',
    [name, '--json', JSON.stringify(args), '--project', root],
    env === undefined ? undefined : { env }
  )
  let parsed: unknown
  try {
    parsed = JSON.parse(run.stdout.trim())
  } catch {
    throw new Error(
      `sovrium op ${name} did not print one JSON result.\nexit ${String(run.exitCode)}\n` +
        `stdout: ${run.stdout}\nstderr: ${run.stderr}`
    )
  }
  expect(typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)).toBe(true)
  return { exitCode: run.exitCode, stdout: run.stdout, result: parsed as OpResult }
}

/** The id a records API create answered. */
const idOf = async (response: { json: () => Promise<unknown> }): Promise<string> =>
  String(((await response.json()) as { id: number | string }).id)

/** The fields a records API read answered. */
const fieldsOf = async (response: {
  json: () => Promise<unknown>
}): Promise<Record<string, unknown>> =>
  ((await response.json()) as { fields: Record<string, unknown> }).fields

/**
 * Record `rows` (a seed file's `records:` list) in `table` of the app in
 * `root`, in the project's own database, which `sovrium op` counts from.
 */
async function seedRecords(root: string, table: string, rows: string): Promise<void> {
  await mkdir(join(root, 'seed'), { recursive: true })
  await writeFile(join(root, 'seed', `${table}.yaml`), rows, 'utf-8')
  const dataDir = join(root, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const seeded = await captureCliCommand('seed', [configOf(root)], {
    env: {
      DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'atelier-lune-spec-secret-0001',
    },
  })
  expect(seeded.exitCode, `seeding ${table} failed: ${seeded.stderr}`).toBe(0)
}

/** A day as `YYYY-MM-DD`, `days` away from today (negative: in the past). */
const dayFromToday = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

// ---------------------------------------------------------------------------

test.describe('US-AI-EDIT-OPERATIONS-COVERAGE: keep changing the app after the first day', () => {
  test.describe('change: one setting of something the app has', () => {
    test(
      'CLI-OP-116: should make the customers\u2019 email unique, so a second customer with that email is refused',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Customers with an email, none recorded yet
        const root = await makeProject(CUSTOMERS_YAML)
        try {
          // WHEN: The owner says "two customers should never share an email"
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'Customers',
            setting: 'unique',
            value: true,
          })

          // THEN: Done, naming the detail
          expect(run.result.status).toBe('done')
          expect(run.result.changed).toEqual(
            expect.arrayContaining([expect.objectContaining({ kind: 'field', name: 'Email' })])
          )
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The app starts; a member records a customer
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const first = await request.post('/api/tables/customers/records', {
            data: { fields: { name: 'Hélène Lefort', email: 'helene@lefort-archi.example' } },
          })
          expect(first.status()).toBe(201)

          // AND: A second customer with the same email is refused
          const twin = await request.post('/api/tables/customers/records', {
            data: { fields: { name: 'H. Lefort', email: 'helene@lefort-archi.example' } },
          })
          expect(twin.status()).toBeGreaterThanOrEqual(400)
          expect(twin.status()).toBeLessThan(500)

          // AND: One with another email is recorded (the refusal was the email's)
          const other = await request.post('/api/tables/customers/records', {
            data: { fields: { name: 'Alice Okonjo', email: 'alice@okonjo.example' } },
          })
          expect(other.status()).toBe(201)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-117: should refuse a unique email two customers already share, counting them, writing nothing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Two customers recorded with the same email, and a third with its own
        const root = await makeProject(CUSTOMERS_YAML)
        try {
          await seedRecords(
            root,
            'customers',
            `records:
  - { key: lefort, fields: { name: Hélène Lefort, email: helene@lefort-archi.example } }
  - { key: lefort-twin, fields: { name: H. Lefort, email: helene@lefort-archi.example } }
  - { key: okonjo, fields: { name: Alice Okonjo, email: alice@okonjo.example } }
`
          )

          // WHEN: The email is made unique
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'Customers',
            setting: 'unique',
            value: true,
          })

          // THEN: Refused as the database would refuse it, counting the two sharing it
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('database-would-refuse')
          expect(run.result.summary).toContain('2')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-204: should refuse a required email two recorded customers lack, counting them, writing nothing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Two customers recorded without an email, and a third with one
        const root = await makeProject(CUSTOMERS_YAML)
        try {
          await seedRecords(
            root,
            'customers',
            `records:
  - { key: lefort, fields: { name: Hélène Lefort } }
  - { key: okonjo, fields: { name: Alice Okonjo } }
  - { key: marais, fields: { name: Chœur des Marais, email: contact@choeur-des-marais.example } }
`
          )

          // WHEN: The email is made required
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'Customers',
            setting: 'required',
            value: true,
          })

          // THEN: Refused as the database would refuse it, counting the two without one
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('database-would-refuse')
          expect(run.result.summary).toContain('2')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-118: should start every new project at "Brief", read back by a member who gave no status',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Projects with a status choice and no default
        const root = await makeProject(WORK_YAML)
        try {
          // WHEN: The owner says "new projects start at Brief"
          const run = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Projects',
            setting: 'default',
            value: 'Brief',
          })
          expect(run.result.status).toBe('done')

          // THEN: A member records a project without a status and reads back Brief
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/projects/records', {
            data: { fields: { title: 'Brasserie du Port menu cards' } },
          })
          expect(created.status()).toBe(201)
          const read = await request.get(`/api/tables/projects/records/${await idOf(created)}`)
          expect((await fieldsOf(read)).status).toBe('Brief')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-119: should ask first before dropping a status choice a task holds, counting it',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Two tasks, one of them Doing
        const root = await makeProject(TASKS_YAML)
        try {
          await seedRecords(
            root,
            'tasks',
            `records:
  - { key: proofs, fields: { title: Send the proofs, status: Doing } }
  - { key: posters, fields: { title: Print the posters, status: To do } }
`
          )

          // WHEN: The status choices become To do and Done
          const run = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Tasks',
            setting: 'choices',
            value: ['To do', 'Done'],
          })

          // THEN: The person is asked first, counting the one task holding Doing
          expect(run.result.status).toBe('needs-consent')
          expect(run.result.losses?.[0]?.count).toBe(1)
          expect(run.result.summary).toContain('1')

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(TASKS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-120: should refuse a setting a detail does not take, naming the ones it takes and a call that fits',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Invoices with an amount
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The amount is given a title, which only a page takes
          const run = await runOp(root, 'change', {
            thing: 'Amount',
            in: 'Invoices',
            setting: 'title',
            value: 'Total',
          })

          // THEN: Refused, naming the settings a detail takes
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          for (const setting of ['required', 'unique', 'default', 'choices', 'kind'])
            expect(run.result.summary).toContain(setting)

          // AND: The summary shows a call that fits
          expect(run.result.summary).toMatch(/"setting":\s*"/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-121: should show the reference, the due date and the amount on the invoices page, in that order',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Invoices with a due date, their page showing the reference and the amount
        const root = await makeProject(
          DUE_DATE_YAML.replace('          - { field: due_date, label: Due date }\n', '')
        )
        try {
          // WHEN: The owner says "show the due date between the reference and the amount"
          const run = await runOp(root, 'change', {
            thing: 'Invoices',
            setting: 'details',
            value: ['Reference', 'Due date', 'Amount'],
          })
          expect(run.result.status).toBe('done')

          // THEN: A member opening the page reads the three headings in that order
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-042', amount: 640, due_date: '2027-01-15' } },
          })
          expect(created.status()).toBe(201)
          await page.goto('/invoices')
          await expect(page.getByText('F-2026-042')).toBeVisible()
          // The first, server-drawn grid shows the rows without header roles;
          // wait for the interactive table before reading its headings.
          await expect(page.getByRole('columnheader').first()).toBeVisible()
          const headings = (await page.getByRole('columnheader').allTextContents()).map((text) =>
            text.trim()
          )
          const at = (heading: string) => headings.findIndex((text) => text.startsWith(heading))
          expect(at('Reference')).toBeGreaterThanOrEqual(0)
          expect(at('Due date')).toBeGreaterThan(at('Reference'))
          expect(at('Amount')).toBeGreaterThan(at('Due date'))
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-122: should turn an automation off, so an order a member records no longer emails the customer',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request, mailpit }) => {
        // GIVEN: Two automations emailing the customer when an order is added
        const root = await makeProject(ORDERS_YAML)
        try {
          for (const [name, subject] of [
            ['Thank the customer', 'Your order {Reference}'],
            ['Confirm the order', 'Order {Reference} received'],
          ] as const) {
            const added = await runOp(root, 'add_automation', {
              name,
              entity: 'Orders',
              when: 'added',
              do: 'email',
              to: 'Customer email',
              subject,
              message: 'Thank you: we have your order of {Amount}.',
            })
            expect(added.result.status).toBe('done')
          }

          // WHEN: The owner says "stop sending the thank-you email"
          const run = await runOp(root, 'change', {
            thing: 'Thank the customer',
            setting: 'on',
            value: false,
          })
          expect(run.result.status).toBe('done')

          // THEN: A member records an order; the automation still on emails the customer
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const customer = mailpit.email('camille')
          const order = await request.post('/api/tables/orders/records', {
            data: { fields: { reference: 'CMD-0815', customer_email: customer, amount: 85 } },
          })
          expect(order.status()).toBe(201)
          const confirmation = await mailpit.waitForEmail(
            (sent) => sent.To[0]?.Address === customer && sent.Subject.includes('received')
          )
          expect(confirmation.Subject).toContain('CMD-0815')

          // AND: The automation turned off sent nothing
          const thanked = (await mailpit.getEmails()).filter(
            (sent) => sent.To[0]?.Address === customer && sent.Subject.startsWith('Your order')
          )
          expect(thanked).toHaveLength(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-123: should set the main colour of the app, drawn on a visitor\u2019s page',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: An app with no colour of its own and a page anyone may open
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "make the app green, this green"
          const run = await runOp(root, 'change', {
            thing: 'app',
            setting: 'colour',
            value: '#1f6f50',
          })
          expect(run.result.status).toBe('done')

          // THEN: A visitor's page carries that colour as its main colour
          await startServerWithSchema(await appOf(root))
          await page.goto('/invoices')
          const primary = await page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim()
          )
          expect(primary.toLowerCase()).toBe('#1f6f50')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-143: should take a colour word from the closed list and draw a shade of it, refusing a word outside the list with the words it takes',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema }) => {
        // GIVEN: An app with no colour of its own and a page anyone may open
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "make the app green", and the model passes the word
          const run = await runOp(root, 'change', {
            thing: 'app',
            setting: 'colour',
            value: 'green',
          })

          // THEN: It is done, the summary saying green
          expect(run.result.status).toBe('done')
          expect(run.result.summary).toMatch(/green/i)
          const afterGreen = await readConfig(root)

          // AND: A visitor's page carries a shade of green as its main colour,
          //      chosen by the engine: green the strongest of its three channels
          await startServerWithSchema(await appOf(root))
          await page.goto('/invoices')
          const primary = (
            await page.evaluate(() =>
              getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim()
            )
          ).toLowerCase()
          expect(primary).toMatch(/^#[0-9a-f]{6}$/)
          const [red, green, blue] = [1, 3, 5].map((at) => parseInt(primary.slice(at, at + 2), 16))
          expect(green).toBeGreaterThan(red!)
          expect(green).toBeGreaterThan(blue!)

          // AND: A word outside the closed list is refused, nothing written,
          //      the summary naming the words it takes
          const refused = await runOp(root, 'change', {
            thing: 'app',
            setting: 'colour',
            value: 'chartreuse',
          })
          expect(refused.result.status).toBe('refused')
          expect(refused.result.reason).toBe('invalid-arguments')
          expect(refused.result.summary).toMatch(/blue/)
          expect(refused.result.summary).toMatch(/#rrggbb|#[0-9a-f]{6}/i)
          expect(await readConfig(root)).toBe(afterGreen)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-124: should hand over the call adding a role the app lacks, after which the salary goes to managers',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: Employees with a salary, and only the built-in roles
        const root = await makeProject(PEOPLE_YAML)
        try {
          // WHEN: The salary is given to managers, a role the app does not have
          const refused = await runOp(root, 'set_access', {
            entity: 'Employees',
            field: 'Salary',
            can: 'see',
            who: 'roles',
            roles: ['managers'],
          })

          // THEN: Refused, the summary showing the call adding the role
          expect(refused.result.reason).toBe('unknown-name')
          expect(refused.result.summary).toMatch(/"setting":\s*"add-role"/)
          expect(refused.result.summary).toMatch(/managers/i)
          expect(await readConfig(root)).toBe(PEOPLE_YAML)

          // AND: That call is done
          const added = await runOp(root, 'change', {
            thing: 'app',
            setting: 'add-role',
            value: 'Managers',
          })
          expect(added.result.status).toBe('done')

          // AND: Giving the salary to managers is now done, and the app starts
          const given = await runOp(root, 'set_access', {
            entity: 'Employees',
            field: 'Salary',
            can: 'see',
            who: 'roles',
            roles: ['managers'],
          })
          expect(given.result.status).toBe('done')
          await startServerWithSchema(await appOf(root))
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-125: should ask first before a status becomes a yes-no, counting the invoices that would lose it',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Three invoices with a status
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(
            root,
            'invoices',
            `records:
  - { key: f041, fields: { reference: F-2026-041, amount: 1200, status: Paid } }
  - { key: f042, fields: { reference: F-2026-042, amount: 640, status: Sent } }
  - { key: f043, fields: { reference: F-2026-043, amount: 380, status: Draft } }
`
          )

          // WHEN: The status is to become a yes-no
          const run = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Invoices',
            setting: 'kind',
            value: 'yes-no',
          })

          // THEN: The person is asked first, counting the three invoices
          expect(run.result.status).toBe('needs-consent')
          expect(run.result.losses?.[0]?.count).toBe(3)

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-142: should refuse two-factor sign-in as out of reach, naming the manual page, writing nothing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: An app with sign-in
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner asks to require two-factor sign-in
          const run = await runOp(root, 'change', {
            thing: 'app',
            setting: 'two-factor',
            value: true,
          })

          // THEN: Refused as out of reach: the app can, no operation sets it yet
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('out-of-reach')
          expect(run.result.summary).toMatch(/two-factor/i)
          expect(run.result.summary).toMatch(/sovrium docs /)
          expect(run.result.summary).not.toMatch(/twoFactor|yaml|\.ts\b/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(BASE_YAML)

          // AND: A word the app has nowhere is not out of reach: it is refused as invalid
          const unknown = await runOp(root, 'change', {
            thing: 'app',
            setting: 'sparkle',
            value: true,
          })
          expect(unknown.result.reason).toBe('invalid-arguments')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('remove: take something out of the app', () => {
    test(
      'CLI-OP-126: should remove a purchase order no invoice holds without asking, and the app goes on without it',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Invoices with a purchase order no invoice holds
        const root = await makeProject(PURCHASE_ORDER_YAML)
        try {
          // WHEN: The owner says "we no longer need the purchase order"
          const run = await runOp(root, 'remove', { thing: 'Purchase order', in: 'Invoices' })

          // THEN: Done without asking
          expect(run.result.status).toBe('done')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The app starts; a member records an invoice and reads it back without it
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-044', amount: 920 } },
          })
          expect(created.status()).toBe(201)
          const fields = await fieldsOf(
            await request.get(`/api/tables/invoices/records/${await idOf(created)}`)
          )
          expect(fields.reference).toBe('F-2026-044')
          expect(Object.keys(fields)).not.toContain('purchase_order')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-127: should ask first before removing a purchase order two invoices hold, counting them',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Three invoices, two of them with a purchase order
        const root = await makeProject(PURCHASE_ORDER_YAML)
        try {
          await seedRecords(
            root,
            'invoices',
            `records:
  - { key: f041, fields: { reference: F-2026-041, amount: 1200, purchase_order: PO-7781 } }
  - { key: f042, fields: { reference: F-2026-042, amount: 640, purchase_order: PO-7790 } }
  - { key: f043, fields: { reference: F-2026-043, amount: 380 } }
`
          )

          // WHEN: The purchase order is removed
          const run = await runOp(root, 'remove', { thing: 'Purchase order', in: 'Invoices' })

          // THEN: The person is asked first, counting the two invoices
          expect(run.result.status).toBe('needs-consent')
          expect(run.result.losses?.[0]?.count).toBe(2)
          expect(run.result.summary).toContain('2')

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(PURCHASE_ORDER_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-128: should refuse removing clients while invoices link to them, showing the call removing that link first',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Invoices linked to their client
        const root = await makeProject(CLIENT_LINK_YAML)
        try {
          // WHEN: The owner says "remove the clients"
          const run = await runOp(root, 'remove', { thing: 'Clients' })

          // THEN: Refused, nothing written
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('missing-prerequisite')
          expect(await readConfig(root)).toBe(CLIENT_LINK_YAML)

          // AND: The summary shows the call removing the invoices' link first
          expect(run.result.summary).toMatch(/"thing":\s*"Client"/)
          expect(run.result.summary).toMatch(/"in":\s*"Invoices"/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-129: should refuse a name a page and a kind of thing share, then remove the page by its address alone',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Invoices, and a page also called Invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: "Invoices" is removed
          const ambiguous = await runOp(root, 'remove', { thing: 'Invoices' })

          // THEN: Refused naming both, showing the call by the page's address
          expect(ambiguous.result.status).toBe('refused')
          expect(ambiguous.result.reason).toBe('ambiguous-name')
          expect(ambiguous.result.summary).toMatch(/page/i)
          expect(ambiguous.result.summary).toMatch(/"thing":\s*"\/invoices"/)
          expect(await readConfig(root)).toBe(BASE_YAML)

          // AND: That call is done
          const removed = await runOp(root, 'remove', { thing: '/invoices' })
          expect(removed.result.status).toBe('done')

          // AND: The page is gone, and the invoices are still recorded
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-045', amount: 210 } },
          })
          expect(created.status()).toBe(201)
          const response = await page.goto('/invoices')
          expect(response?.status()).toBe(404)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-130: should remove an automation just added, after which its name is free again',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: An automation thanking each customer for an order
        const root = await makeProject(ORDERS_YAML)
        try {
          const thank = {
            name: 'Thank the customer',
            entity: 'Orders',
            when: 'added',
            do: 'email',
            to: 'Customer email',
            subject: 'Your order {Reference}',
            message: 'Thank you: we have your order of {Amount}.',
          }
          expect((await runOp(root, 'add_automation', thank)).result.status).toBe('done')
          // Another automation under that name is refused while it is there
          const another = { ...thank, subject: 'Order {Reference} received' }
          const taken = await runOp(root, 'add_automation', another)
          expect(taken.result.reason).toBe('already-exists')

          // WHEN: The owner says "remove the thank-you automation"
          const run = await runOp(root, 'remove', { thing: 'Thank the customer' })

          // THEN: Done, and the configuration validates
          expect(run.result.status).toBe('done')
          expect(run.result.changed).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ kind: 'automation', name: 'Thank the customer' }),
            ])
          )
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)

          // AND: Nothing is left of it: the other automation under that name is now added
          const added = await runOp(root, 'add_automation', another)
          expect(added.result.status).toBe('done')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('new words for the operations the app has', () => {
    test(
      'CLI-OP-131: should add a rating, a start time, a duration and rich-text notes, recorded and read back',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Projects with a title and a status
        const root = await makeProject(WORK_YAML)
        try {
          // WHEN: The four details are added, one call each
          for (const [name, kind] of [
            ['Rating', 'rating'],
            ['Start time', 'time'],
            ['Duration', 'duration'],
            ['Notes', 'rich-text'],
          ] as const) {
            const run = await runOp(root, 'add_field', { entity: 'Projects', name, kind })
            expect(run.result.status, `${name}: ${run.result.summary}`).toBe('done')
          }

          // THEN: A member records a project with all four and reads them back
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/projects/records', {
            data: {
              fields: {
                title: 'Okonjo Textiles lookbook',
                rating: 4,
                start_time: '09:30',
                duration: 5400,
                notes: '<p>Shoot on <strong>Thursday</strong></p>',
              },
            },
          })
          expect(created.status()).toBe(201)
          const fields = await fieldsOf(
            await request.get(`/api/tables/projects/records/${await idOf(created)}`)
          )
          expect(Number(fields.rating)).toBe(4)
          expect(String(fields.start_time)).toMatch(/^09:30/)
          expect(Number(fields.duration)).toBe(5400)
          expect(String(fields.notes)).toContain('Thursday')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-132: should keep when each project was added and who added it, filled by the app',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Projects with a title and a status
        const root = await makeProject(WORK_YAML)
        try {
          // WHEN: "When it was added" and "who added it" are added
          for (const [name, kind] of [
            ['Added on', 'added-on'],
            ['Added by', 'added-by'],
          ] as const) {
            const run = await runOp(root, 'add_field', { entity: 'Projects', name, kind })
            expect(run.result.status, `${name}: ${run.result.summary}`).toBe('done')
          }

          // THEN: A member records a project, typing neither
          await startServerWithSchema(await appOf(root))
          const member = await createAuthenticatedMember()
          const created = await request.post('/api/tables/projects/records', {
            data: { fields: { title: 'Maison Verte signage' } },
          })
          expect(created.status()).toBe(201)

          // AND: Reads back today's date and their own account
          const fields = await fieldsOf(
            await request.get(`/api/tables/projects/records/${await idOf(created)}`)
          )
          expect(String(fields.added_on)).toContain(dayFromToday(0))
          expect(JSON.stringify(fields.added_by)).toContain(member.user.id)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-133: should add a status whose first option is where each new project starts',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Projects with a title
        const root = await makeProject(WORK_YAML)
        try {
          // WHEN: A stage of Brief, In review and Delivered is added as a status
          const run = await runOp(root, 'add_field', {
            entity: 'Projects',
            name: 'Stage',
            kind: 'status',
            choices: ['Brief', 'In review', 'Delivered'],
          })
          expect(run.result.status).toBe('done')

          // THEN: A member records a project without a stage and reads back Brief
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/projects/records', {
            data: { fields: { title: 'Lefort Architectes brochure' } },
          })
          expect(created.status()).toBe(201)
          const fields = await fieldsOf(
            await request.get(`/api/tables/projects/records/${await idOf(created)}`)
          )
          expect(fields.stage).toBe('Brief')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-134: should add a signed contract file to clients, kept privately, and the app starts',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Clients, and no place for files yet
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "keep the signed contract on each client"
          const run = await runOp(root, 'add_field', {
            entity: 'Clients',
            name: 'Signed contract',
            kind: 'file',
          })

          // THEN: Done, the summary saying files are kept privately
          expect(run.result.status).toBe('done')
          expect(run.result.summary).toMatch(/privat/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The configuration validates, with no storage open to visitors
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)
          const buckets = ((await appOf(root)) as { buckets?: ReadonlyArray<{ public?: boolean }> })
            .buckets
          expect(buckets?.length ?? 0).toBeGreaterThan(0)
          expect(buckets?.some((bucket) => bucket.public === true)).toBe(false)

          // AND: The app starts; a member records a client and reads it back
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/clients/records', {
            data: { fields: { company: 'Brasserie du Port' } },
          })
          expect(created.status()).toBe(201)
          const read = await request.get(`/api/tables/clients/records/${await idOf(created)}`)
          expect(read.status()).toBe(200)
          expect((await fieldsOf(read)).company).toBe('Brasserie du Port')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-135: should add a page of the late tasks, showing the task past due and not done only',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Tasks with a due date and a status
        const root = await makeProject(TASKS_DUE_YAML)
        try {
          // WHEN: The owner says "show me the late tasks"
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Tasks',
            title: 'Late tasks',
            if: [
              { detail: 'Due on', is: 'before', value: 'today' },
              { detail: 'Status', is: 'not-equal-to', value: 'Done' },
            ],
          })
          expect(run.result.status).toBe('done')
          const showMe = run.result.showMe ?? ''
          expect(showMe).toMatch(/^\//)

          // THEN: A member with a late task, a late task done and a task due later
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          for (const fields of [
            { title: 'Send the proofs', due_on: dayFromToday(-2), status: 'To do' },
            { title: 'Book the printer', due_on: dayFromToday(-3), status: 'Done' },
            { title: 'Hang the posters', due_on: dayFromToday(7), status: 'To do' },
          ]) {
            const created = await request.post('/api/tables/tasks/records', { data: { fields } })
            expect(created.status()).toBe(201)
          }

          // AND: Opening the page sees the late one only
          await page.goto(showMe)
          await expect(page.getByText('Send the proofs')).toBeVisible()
          await expect(page.getByText('Book the printer')).toHaveCount(0)
          await expect(page.getByText('Hang the posters')).toHaveCount(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-136: should place a list of the clients on the invoices page, making no new page',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Clients and invoices, and one page, for the invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "put the clients on the invoices page too"
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Clients',
            page: 'Invoices',
          })

          // THEN: Done on that page, no new page made
          expect(run.result.status).toBe('done')
          expect(run.result.showMe).toBe('/invoices')
          expect((await appOf(root)).pages).toHaveLength(1)

          // AND: A member opening the invoices page sees the clients beside the invoices
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const client = await request.post('/api/tables/clients/records', {
            data: { fields: { company: 'Maison Verte' } },
          })
          expect(client.status()).toBe(201)
          const invoice = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-046', amount: 450 } },
          })
          expect(invoice.status()).toBe(201)
          await page.goto('/invoices')
          await expect(page.getByText('F-2026-046')).toBeVisible()
          await expect(page.getByText('Maison Verte')).toBeVisible()
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-137: should add a page of "my deals", each member seeing the deals they own only',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, signIn, request }) => {
        // GIVEN: Deals with an owner
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner says "a page where each salesperson sees their deals"
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Deals',
            title: 'My deals',
            if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
          })
          expect(run.result.status).toBe('done')
          const showMe = run.result.showMe ?? ''

          // THEN: Two members, each owning one deal
          await startServerWithSchema(await appOf(root))
          const camille = { email: 'camille@atelier-lune.example', password: 'Camille-Lune-2026' }
          const theo = { email: 'theo@atelier-lune.example', password: 'Theo-Lune-2026!' }
          const first = await createAuthenticatedMember({ ...camille, name: 'Camille Roux' })
          const mine = await request.post('/api/tables/deals/records', {
            data: { fields: { name: 'Brasserie du Port rebrand', owner: first.user.id } },
          })
          expect(mine.status()).toBe(201)
          const second = await createAuthenticatedMember({ ...theo, name: 'Théo Lambert' })
          const theirs = await request.post('/api/tables/deals/records', {
            data: { fields: { name: 'Okonjo Textiles catalogue', owner: second.user.id } },
          })
          expect(theirs.status()).toBe(201)

          // AND: Théo opening the page sees his deal and not Camille's
          await page.goto(showMe)
          await expect(page.getByText('Okonjo Textiles catalogue')).toBeVisible()
          await expect(page.getByText('Brasserie du Port rebrand')).toHaveCount(0)

          // AND: Camille opening it sees hers and not Théo's
          await signIn(camille)
          await page.goto(showMe)
          await expect(page.getByText('Brasserie du Port rebrand')).toBeVisible()
          await expect(page.getByText('Okonjo Textiles catalogue')).toHaveCount(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-138: should let members see only the deals they own, the other member\u2019s answering not found',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, signIn, request }) => {
        // GIVEN: Deals with an owner, every member reading every deal
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner says "each salesperson sees only their own deals"
          const run = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'signed-in',
            if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
          })
          expect(run.result.status).toBe('done')

          // THEN: Two members, each owning one deal
          await startServerWithSchema(await appOf(root))
          const camille = { email: 'camille@atelier-lune.example', password: 'Camille-Lune-2026' }
          const first = await createAuthenticatedMember({ ...camille, name: 'Camille Roux' })
          const mine = await request.post('/api/tables/deals/records', {
            data: { fields: { name: 'Brasserie du Port rebrand', owner: first.user.id } },
          })
          expect(mine.status()).toBe(201)
          const mineId = await idOf(mine)
          const second = await createAuthenticatedMember({
            email: 'theo@atelier-lune.example',
            password: 'Theo-Lune-2026!',
            name: 'Théo Lambert',
          })
          const theirs = await request.post('/api/tables/deals/records', {
            data: { fields: { name: 'Okonjo Textiles catalogue', owner: second.user.id } },
          })
          expect(theirs.status()).toBe(201)

          // AND: Théo reads his own deal (positive control), and Camille's answers not found
          expect(
            (await request.get(`/api/tables/deals/records/${await idOf(theirs)}`)).status()
          ).toBe(200)
          expect((await request.get(`/api/tables/deals/records/${mineId}`)).status()).toBe(404)

          // AND: Camille reads hers
          await signIn(camille)
          expect((await request.get(`/api/tables/deals/records/${mineId}`)).status()).toBe(200)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-139: should total the deals won this month only, on the Dashboard a member opens',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Deals with an amount, a stage and the day each one closed
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner asks "how much have we won this month?"
          const run = await runOp(root, 'add_summary', {
            entity: 'Deals',
            show: 'total',
            of: 'Amount',
            title: 'Won this month',
            if: [
              { detail: 'Stage', is: 'equal-to', value: 'Won' },
              { detail: 'Closed on', is: 'equal-to', value: 'this month' },
            ],
          })
          expect(run.result.status).toBe('done')
          const showMe = run.result.showMe ?? ''

          // THEN: A deal won today and one won before this month began
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const now = new Date()
          const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0))
            .toISOString()
            .slice(0, 10)
          for (const fields of [
            {
              name: 'Brasserie du Port rebrand',
              amount: 1200,
              stage: 'Won',
              closed_on: dayFromToday(0),
            },
            { name: 'Okonjo Textiles catalogue', amount: 800, stage: 'Won', closed_on: lastMonth },
          ]) {
            const created = await request.post('/api/tables/deals/records', { data: { fields } })
            expect(created.status()).toBe(201)
          }

          // AND: The Dashboard shows this month's 1,200, not the 2,000 of both
          await page.goto(showMe)
          await expect(page.getByText('Won this month')).toBeVisible()
          await expect(page.getByText(/1[\s,.\u202f]?200/)).toBeVisible()
          await expect(page.getByText(/2[\s,.\u202f]?000/)).toHaveCount(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-140: should email the customer two days after an order is delivered, the call made again changing nothing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Orders with the customer's email and a status
        const root = await makeProject(SHIPPED_ORDERS_YAML)
        try {
          // WHEN: The owner says "two days after delivery, ask the customer how it went"
          const call = {
            name: 'Ask for a review',
            entity: 'Orders',
            when: 'changed',
            if: [{ detail: 'Status', is: 'equal-to', value: 'Delivered' }],
            wait: '2 days',
            do: 'email',
            to: 'Customer email',
            subject: 'How was your order {Reference}?',
            message: 'We hope your prints arrived safely. Tell us how they look on your wall.',
          }
          const run = await runOp(root, 'add_automation', call)

          // THEN: Done, the summary saying two days after
          expect(run.result.status).toBe('done')
          expect(run.result.summary).toMatch(/2 days|two days/i)
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)

          // AND: The same call again changes nothing
          const written = await readConfig(root)
          const again = await runOp(root, 'add_automation', call)
          expect(again.result.status).toBe('done')
          expect(await readConfig(root)).toBe(written)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-141: should add an automation run by hand that marks the new orders shipped',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Orders with a status
        const root = await makeProject(SHIPPED_ORDERS_YAML)
        try {
          // WHEN: The owner says "a button I press to mark every new order shipped"
          const run = await runOp(root, 'add_automation', {
            name: 'Mark new orders shipped',
            entity: 'Orders',
            when: 'by-hand',
            if: [{ detail: 'Status', is: 'equal-to', value: 'New' }],
            do: 'set',
            set: { detail: 'Status', value: 'Shipped' },
          })

          // THEN: Done, the summary saying where it is run from
          expect(run.result.status).toBe('done')
          expect(run.result.summary).toMatch(/by hand|console|desktop/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The configuration validates
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-145: should refuse an automation posting to Slack as out of reach, naming the manual page, writing nothing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Deals with a stage, and no automation yet
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner says "send a Slack message when a deal is won", and the
          // model asks for an automation that posts to Slack
          const run = await runOp(root, 'add_automation', {
            name: 'Tell Slack about won deals',
            entity: 'Deals',
            when: 'changed',
            if: [{ detail: 'Stage', is: 'equal-to', value: 'Won' }],
            do: 'slack',
          })

          // THEN: Refused as out of reach, with the sentence to tell the person
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('out-of-reach')
          expect(run.result.summary).toMatch(/slack/i)
          expect(run.result.summary).toMatch(/can't do that from here yet/i)
          expect(run.result.summary).toMatch(/nothing was changed/i)
          expect(run.result.summary).not.toMatch(/yaml|\.ts\b|email/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The manual page it names is one the binary serves
          const address = /sovrium docs ([a-z0-9-]+\/[a-z0-9-]+)/.exec(run.result.summary)?.[1]
          expect(address).toBeDefined()
          const docs = await captureCliCommand('docs', [address ?? ''])
          expect(docs.exitCode, docs.stderr).toBe(0)

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)

          // AND: The destination is recognised however the model words it, and for the
          // other places a message would go (Microsoft Teams)
          for (const destination of ['post-to-slack', 'Slack message', 'teams']) {
            const worded = await runOp(root, 'add_automation', {
              name: 'Tell the team about won deals',
              entity: 'Deals',
              when: 'changed',
              do: destination,
            })
            expect(worded.result.reason, destination).toBe('out-of-reach')
          }
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)

          // AND: Something an automation does nowhere stays a malformed call
          const unknown = await runOp(root, 'add_automation', {
            name: 'Celebrate won deals',
            entity: 'Deals',
            when: 'changed',
            do: 'sparkle',
          })
          expect(unknown.result.reason).toBe('invalid-arguments')
          expect(unknown.result.summary).toMatch(/email, set/)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-144: should answer a list page the suppliers already have with its address, writing nothing',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: A studio app with sign-in, to which the owner has just added suppliers,
        // which gave them their own list page
        const root = await makeProject(BASE_YAML)
        try {
          const added = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Fournisseurs',
                fields: [
                  { name: 'Nom', kind: 'text', required: true },
                  { name: 'Statut', kind: 'choice', choices: ['Actif', 'En pause'] },
                ],
              },
            ],
          })
          expect(added.result.status).toBe('done')
          const listPage = added.result.showMe ?? ''
          expect(listPage).toBe('/fournisseurs')
          const before = await readConfig(root)
          const pagesBefore = (await appOf(root)).pages?.length ?? 0

          // WHEN: The owner says « montre-moi la liste des fournisseurs », and the model
          // asks for a list page of the suppliers, named after them
          const again = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Fournisseurs',
            title: 'Fournisseurs',
          })

          // THEN: Done, not refused, the answer giving the page already there
          expect(again.exitCode).toBe(0)
          expect(again.result.status).toBe('done')
          expect(again.result.showMe).toBe(listPage)
          expect(again.result.changed ?? []).toHaveLength(0)
          expect(again.result.summary).toContain(listPage)
          expect(again.result.summary).not.toContain('/fournisseurs-2')
          expect(utf8Bytes(again.result.summary)).toBeLessThanOrEqual(500)

          // AND: Nothing was written: the file keeps its bytes, one page for the suppliers
          expect(await readConfig(root)).toBe(before)
          expect((await appOf(root)).pages ?? []).toHaveLength(pagesBefore)

          // AND: A member opening the address the answer gave sees the suppliers
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const supplier = await request.post('/api/tables/fournisseurs/records', {
            data: { fields: { nom: 'Papeterie Lemaire', statut: 'Actif' } },
          })
          expect(supplier.status()).toBe(201)
          await page.goto(again.result.showMe ?? '')
          await expect(page.getByText('Papeterie Lemaire')).toBeVisible()

          // WHEN: The owner then asks for a page of the active suppliers only
          const active = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Fournisseurs',
            title: 'Fournisseurs actifs',
            if: [{ detail: 'Statut', is: 'equal-to', value: 'Actif' }],
          })

          // THEN: A condition tells it apart: a new page is added at another address
          expect(active.result.status).toBe('done')
          expect(active.result.showMe).toMatch(/^\//)
          expect(active.result.showMe).not.toBe(listPage)
          expect((await appOf(root)).pages ?? []).toHaveLength(pagesBefore + 1)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('every refusal hands the next step', () => {
    test(
      'CLI-OP-146: should refuse an automation sending to Slack wherever the call names it, offering nothing in its place',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Deals with a stage, and no automation yet
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner says "tell the sales channel on Slack when a deal is won",
          // and the model asks for an email whose recipient is the Slack channel
          const run = await runOp(root, 'add_automation', {
            name: 'Tell the sales channel about won deals',
            entity: 'Deals',
            when: 'changed',
            if: [{ detail: 'Stage', is: 'equal-to', value: 'Won' }],
            do: 'email',
            to: 'the sales channel on Slack',
            subject: 'Deal won: {Name}',
            message: '{Name} was just won.',
          })

          // THEN: Refused as out of reach, never written as an email standing in for Slack
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('out-of-reach')
          expect(run.result.summary).toMatch(/slack/i)
          expect(run.result.summary).toMatch(/nothing was changed/i)
          // AND: It tells the assistant to offer nothing in its place, and never
          // sends the person to the app's files
          expect(run.result.summary).toMatch(/in its place|instead/i)
          expect(run.result.summary).not.toMatch(/\bfiles?\b|yaml/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)

          // WHEN: A smaller model sends what it does as a group naming Slack, with a
          // "when" that is not one of the words
          const grouped = await runOp(root, 'add_automation', {
            name: 'Notify when a deal is won',
            entity: 'Deals',
            when: 'on add',
            do: { slack: { channel: '#sales', message: 'A deal was won!' } },
          })

          // THEN: Out of reach is the answer, before the "when" it got wrong
          expect(grouped.result.reason).toBe('out-of-reach')
          expect(grouped.result.summary).toMatch(/slack/i)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)

          // AND: An email to a written address that happens to hold the word is still
          // an email automation, not out of reach (positive control)
          const address = await runOp(root, 'add_automation', {
            name: 'Email the alerts inbox about won deals',
            entity: 'Deals',
            when: 'changed',
            if: [{ detail: 'Stage', is: 'equal-to', value: 'Won' }],
            do: 'email',
            to: 'slack.alerts@atelier-lune.example',
            subject: 'Deal won: {Name}',
            message: '{Name} was just won.',
          })
          expect(address.result.reason).not.toBe('out-of-reach')
          expect(['done', 'needs-consent']).toContain(address.result.status)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-147: should refuse a detail asked for with its kind under another word, naming the kind as missing and the kinds it takes',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Clients and invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "add a phone number to the clients", and the model
          // puts "phone" under a word no operation takes, with no kind of detail
          const run = await runOp(root, 'add_field', {
            entity: 'Clients',
            name: 'Phone',
            type: 'phone',
          })

          // THEN: Refused, naming the kind of detail as missing and the words it takes
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toMatch(/"?kind"? is missing/i)
          expect(run.result.summary).toContain('email, phone, web-address')
          // AND: It says the word it was sent belongs there
          expect(run.result.summary).toMatch(/"phone" goes in "?kind"?/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(BASE_YAML)

          // WHEN: Another operation is sent without the word it needs (a change
          // with no setting)
          const change = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Invoices',
            value: 'Draft',
          })

          // THEN: The same answer names that word and the settings it takes
          expect(change.result.status).toBe('refused')
          expect(change.result.reason).toBe('invalid-arguments')
          expect(change.result.summary).toMatch(/"?setting"? is missing/i)
          expect(change.result.summary).toContain('default')
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-148: should answer a kind of thing the app lacks with the kinds it has and the call that adds it',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio app with sign-in, clients and invoices, and no suppliers
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "show me the list of suppliers", and the model asks
          // for the page before the suppliers exist
          const run = await runOp(root, 'add_page', { pattern: 'list', entity: 'Suppliers' })

          // THEN: Refused, naming the kinds of thing the app has (the same thing in
          // other words) and the call that adds suppliers (a new one)
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.summary).toContain('Clients')
          expect(run.result.summary).toContain('Invoices')
          expect(run.result.summary).toMatch(/add_entities/)
          expect(run.result.summary).toMatch(/Suppliers/)
          expect(run.result.suggestions ?? []).toContain('Clients')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(BASE_YAML)

          // AND: A detail of the missing kind of thing is answered the same way
          const detail = await runOp(root, 'add_field', {
            entity: 'Suppliers',
            name: 'Phone',
            kind: 'phone',
          })
          expect(detail.result.reason).toBe('unknown-name')
          expect(detail.result.summary).toMatch(/add_entities/)

          // WHEN: The call it names is made, then the page asked for again
          const added = await runOp(root, 'add_entities', {
            entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }],
          })
          expect(added.result.status).toBe('done')
          const again = await runOp(root, 'add_page', { pattern: 'list', entity: 'Suppliers' })

          // THEN: The suppliers' list page is the answer
          expect(again.result.status).toBe('done')
          expect(again.result.showMe).toBe('/suppliers')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-149: should answer a name the app has nowhere with its details, so another language maps to them',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Invoices with a purchase order no invoice holds
        const root = await makeProject(PURCHASE_ORDER_YAML)
        try {
          // WHEN: The owner says « on n'a plus besoin du bon de commande », and the
          // model removes it by the French words
          const run = await runOp(root, 'remove', { thing: 'bon de commande' })

          // THEN: Refused, the suggestions naming the purchase order among the
          // details of invoices
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions ?? []).toContain('Purchase order')
          expect(run.result.summary).toContain('Purchase order')
          expect(run.result.summary).toContain('Invoices')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(PURCHASE_ORDER_YAML)

          // AND: A setting changed on the same words is answered the same way
          const setting = await runOp(root, 'change', {
            thing: 'bon de commande',
            setting: 'required',
            value: true,
          })
          expect(setting.result.reason).toBe('unknown-name')
          expect(setting.result.suggestions ?? []).toContain('Purchase order')
          expect(await readConfig(root)).toBe(PURCHASE_ORDER_YAML)

          // WHEN: The name it suggested is used
          const removed = await runOp(root, 'remove', { thing: 'Purchase order', in: 'Invoices' })

          // THEN: It is done, no invoice having held one
          expect(removed.result.status).toBe('done')
          expect(await readConfig(root)).not.toContain('purchase_order')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-150: should answer a search that finds nothing with the details and both ways on',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Tasks with a due date and a status
        const root = await makeProject(TASKS_DUE_YAML)
        try {
          // WHEN: The owner says "show me the late tasks", and the model searches first
          const run = await runOp(root, 'where_is', { query: 'late tasks' })

          // THEN: Nothing is found
          expect(run.result.status).toBe('found')
          expect(run.result.places ?? []).toHaveLength(0)
          // AND: The summary names the tasks' details, a list of only some of them,
          // and a new detail, never the detail alone
          expect(run.result.summary).toContain('Due on')
          expect(run.result.summary).toContain('Status')
          expect(run.result.summary).toMatch(/add_page/)
          expect(run.result.summary).toMatch(/\bif\b/)
          expect(run.result.summary).toMatch(/add_field/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-151: should answer a "who" the app does not know with the call keeping each person to their own records',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Deals with an owner, and the built-in roles
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner says "each salesperson sees only their deals", and the
          // model names the salespeople as who
          const run = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'salesperson',
          })

          // THEN: Refused, handing the call that keeps each person to the deals they own
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toContain('Owner')
          expect(run.result.summary).toMatch(/equal-to/)
          expect(run.result.summary).toMatch(/"me"/)
          expect(run.result.summary).toMatch(/signed-in/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: Roles with none named hands the same call beside the app's roles
          const roles = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'roles',
          })
          expect(roles.result.reason).toBe('invalid-arguments')
          expect(roles.result.summary).toContain('Owner')
          expect(roles.result.summary).toMatch(/"me"/)
          expect(roles.result.summary).toContain('member')

          // AND: A who naming one of the app's roles hands the roles call with it
          const member = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'member',
          })
          expect(member.result.reason).toBe('invalid-arguments')
          expect(member.result.summary).toMatch(/roles/)
          expect(member.result.summary).toMatch(/\[\s*"member"\s*\]/)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)

          // WHEN: The call it handed is made
          const own = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'signed-in',
            if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
          })

          // THEN: It is done
          expect(own.result.status).toBe('done')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-152: should say a remembered rule is not enforced, naming the operations that would',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Customers with an email
        const root = await makeProject(CUSTOMERS_YAML)
        try {
          // WHEN: The owner says "two customers should never share an email", and the
          // model remembers it as a rule
          const run = await runOp(root, 'remember', {
            rule: 'No two customers share an email',
            for: 'Customers',
          })

          // THEN: It is remembered
          expect(run.result.status).toBe('done')
          expect(run.result.summary).toMatch(/^Remembered/)
          // AND: The summary says the app does not enforce it, and names what would
          expect(run.result.summary).toMatch(/not enforce|n't enforce/i)
          expect(run.result.summary).toMatch(/\bchange\b/)
          expect(run.result.summary).toMatch(/set_access/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-153: should answer a detail asked for twice with the settings change sets on it',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Projects with a status
        const root = await makeProject(WORK_YAML)
        try {
          // WHEN: The owner says "new projects should start at Brief", and the model adds the
          // status again
          const run = await runOp(root, 'add_field', {
            entity: 'Projects',
            name: 'Status',
            kind: 'text',
            choices: ['Brief', 'In progress', 'Delivered'],
          })

          // THEN: Refused as already there, naming change and the settings it sets
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('already-exists')
          expect(run.result.summary).toMatch(/\bchange\b/)
          expect(run.result.summary).toMatch(/\bdefault\b/)
          expect(run.result.summary).toMatch(/\bunique\b/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(WORK_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-154: should answer a default no choice detail offers, asked of a kind of thing, with an example on its choice detail',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Projects with a title and a status (Brief, In progress, Delivered)
        const root = await makeProject(WORK_YAML)
        try {
          // WHEN: The owner says "new projects start On hold", a value the status
          // does not offer, and the model names the projects themselves
          const run = await runOp(root, 'change', {
            thing: 'Projects',
            setting: 'default',
            value: 'On hold',
          })

          // THEN: Refused (no detail of projects holds that value, so the call has
          // no reading), the example call naming the status with a default, never
          // the title (a model copies the example it reads)
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toMatch(/"thing":\s*"Status"/)
          expect(run.result.summary).toMatch(/"setting":\s*"default"/)
          expect(run.result.summary).not.toMatch(/"thing":\s*"Title"/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(WORK_YAML)

          // WHEN: The example it showed is sent, with a value the status offers
          const status = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Projects',
            setting: 'default',
            value: 'Brief',
          })

          // THEN: It is done
          expect(status.result.status).toBe('done')

          // WHEN: The projects themselves are sent with a value the status offers
          const kind = await runOp(root, 'change', {
            thing: 'Projects',
            setting: 'default',
            value: 'In progress',
          })

          // THEN: It has one reading and is done on the status, the summary naming it
          expect(kind.result.status).toBe('done')
          expect(kind.result.summary).toContain('Status')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-155: should answer a kind of thing the app lacks without a ready call adding it, unless a list of it is asked for',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Deals with an owner
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner says « chaque commercial ne voit que ses affaires », and
          // the model names the deals in French
          const access = await runOp(root, 'set_access', {
            entity: 'affaires',
            can: 'see',
            who: 'signed-in',
          })

          // THEN: Refused, naming Deals, with no ready call making a second list of them
          expect(access.result.status).toBe('refused')
          expect(access.result.reason).toBe('unknown-name')
          expect(access.result.summary).toContain('Deals')
          expect(access.result.summary).not.toMatch(/add_entities\s*\{/)
          expect(utf8Bytes(access.result.summary)).toBeLessThanOrEqual(500)

          // AND: A detail of them is answered the same way
          const detail = await runOp(root, 'add_field', {
            entity: 'affaires',
            name: 'Propriétaire',
            kind: 'text',
          })
          expect(detail.result.reason).toBe('unknown-name')
          expect(detail.result.summary).toContain('Deals')
          expect(detail.result.summary).not.toMatch(/add_entities\s*\{/)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)

          // AND: A list page of something new still hands the call that adds it
          const page = await runOp(root, 'add_page', { pattern: 'list', entity: 'Suppliers' })
          expect(page.result.reason).toBe('unknown-name')
          expect(page.result.summary).toMatch(/add_entities\s*\{/)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-156: should answer a search that finds nothing with add_entities as the way to a new kind of thing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio app with clients and invoices, and no suppliers
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "show me the list of suppliers", and the model searches first
          const run = await runOp(root, 'where_is', { query: 'suppliers' })

          // THEN: Nothing is found, and the summary names add_entities beside the
          // details the app has
          expect(run.result.status).toBe('found')
          expect(run.result.places ?? []).toHaveLength(0)
          expect(run.result.summary).toMatch(/add_entities/)
          expect(run.result.summary).toContain('Clients')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-157: should add suppliers sent as text holding the list of new kinds of thing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio app with clients and invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The model sends the list of new kinds of thing as a JSON string
          const run = await runOp(root, 'add_entities', {
            entities: JSON.stringify([
              { name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] },
            ]),
          })

          // THEN: It is done as if the list had been sent
          expect(run.result.status).toBe('done')
          const app = await appOf(root)
          expect((app.tables ?? []).map((table) => table.name)).toContain('suppliers')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-158: should make the email unique with "true" written as text',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Clients with an email
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "two clients never share an email", and the model
          // writes yes as the text "true"
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'Clients',
            setting: 'unique',
            value: 'true',
          })

          // THEN: It is done as if yes had been sent
          expect(run.result.status).toBe('done')
          const app = await appOf(root)
          const clients = (app.tables ?? []).find((table) => table.name === 'clients')
          const email = (clients?.fields ?? []).find((field) => field.name === 'email')
          expect(email).toMatchObject({ unique: true })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-159: should answer a condition written as a sentence with one built from the tasks details',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Tasks with a title, a due date and a status
        const root = await makeProject(TASKS_DUE_YAML)
        try {
          // WHEN: The owner says "show me the late tasks", and the model writes the
          // condition as a sentence naming no detail of the tasks
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Tasks',
            if: 'the late ones',
          })

          // THEN: Refused, showing one condition on a detail of the tasks, as a list
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toMatch(
            /"if":\s*\[\s*\{\s*"detail":\s*"(Due on|Status|Title)",\s*"is":\s*"[a-z-]+"/
          )
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-160: should hand the call keeping each person to their own deals when the condition is wrong too',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Deals with an owner
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner says "each salesperson sees only their deals", and the
          // model names the salespeople as who and writes the condition as a sentence
          // naming no detail of the deals
          const run = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'salesperson',
            if: 'only the ones they handle',
          })

          // THEN: Refused, handing the call that keeps each person to the deals they own
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toContain('Owner')
          expect(run.result.summary).toMatch(/equal-to/)
          expect(run.result.summary).toMatch(/"me"/)
          expect(run.result.summary).toMatch(/signed-in/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-161: should answer a setting changed in clients the app lacks with the kinds it has',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Deals, and no clients
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The model changes a detail "in" clients
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'clients',
            setting: 'unique',
            value: true,
          })

          // THEN: Refused, naming the kind of thing the app has
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.summary).toContain('Deals')
          expect(run.result.suggestions ?? []).toContain('Deals')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-162: should say sign-in is already on when a sign-in page is asked for',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio app with sign-in on, clients and invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "create a sign-in page", and the model asks for a
          // page of that kind
          const run = await runOp(root, 'add_page', { pattern: 'sign-in' })

          // THEN: Nothing is written, and the summary says sign-in is already on
          expect(run.result.summary).toMatch(/sign-in is already on/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(BASE_YAML)

          // AND: A login page asked for as the thing shown is answered the same way
          const login = await runOp(root, 'add_page', { pattern: 'form', entity: 'login' })
          expect(login.result.summary).toMatch(/sign-in is already on/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-163: should answer a Slack automation with words the person can hear as they are',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Deals with an owner
        const root = await makeProject(OWNED_DEALS_YAML)
        try {
          // WHEN: The owner asks for a Slack message when a deal changes
          const run = await runOp(root, 'add_automation', {
            entity: 'Deals',
            on: 'change',
            do: 'slack message',
          })

          // THEN: Refused as out of reach, with nothing in the summary telling the
          // assistant what to say, and saying nothing else was made in its place
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('out-of-reach')
          expect(run.result.summary).not.toMatch(/tell the person|ask the person|offer nothing/i)
          expect(run.result.summary).toMatch(/nothing else was made/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test(
    'CLI-OP-189: should give a form of clients titled Login another address, the sign-in page keeping /login',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices, people signing in on /login
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: A form of clients titled Login is added
        const run = await runOp(root, 'add_page', {
          entity: 'Clients',
          page: 'form',
          title: 'Login',
          who: 'signed-in',
        })

        // THEN: The form takes another address; no page takes /login
        expect(run.result.status).toBe('done')
        expect(run.result.showMe).toBeDefined()
        expect(run.result.showMe).not.toBe('/login')
        expect(run.result.summary).not.toMatch(/at \/login(?![\w-])/)
        expect(await readConfig(root)).not.toMatch(/path: \/login\s*$/m)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // The file's ONE regression: one test.step per @spec above.
  // Configs that agree share one boot (Projects: 118, 131-133; Invoices: 123,
  // 134, 136; Deals: 137, 139), so 47 criteria boot 12 apps (143 reboots the
  // invoices app in its new colour). Steps that boot nothing run first (144
  // among them: the member opening its list page is CLI-OP-053's boot; 146-163
  // answer on the file alone).
  // ============================================================================

  test(
    'US-AI-EDIT-OPERATIONS-COVERAGE-REGRESSION: an owner keeps changing the app after the first day',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      mailpit,
    }) => {
      const roots: string[] = []
      const project = async (yaml: string): Promise<string> => {
        const root = await makeProject(yaml)
        roots.push(root)
        return root
      }
      try {
        // ── Story 1: the operations answer on the file alone, nothing boots
        await test.step('CLI-OP-117: unique email two customers share is refused', async () => {
          const root = await project(CUSTOMERS_YAML)
          await seedRecords(
            root,
            'customers',
            `records:
  - { key: lefort, fields: { name: Hélène Lefort, email: helene@lefort-archi.example } }
  - { key: lefort-twin, fields: { name: H. Lefort, email: helene@lefort-archi.example } }
`
          )
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'Customers',
            setting: 'unique',
            value: true,
          })
          expect(run.result.reason).toBe('database-would-refuse')
          expect(run.result.summary).toContain('2')
          expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
        })

        await test.step('CLI-OP-204: a required email two customers lack is refused', async () => {
          const root = await project(CUSTOMERS_YAML)
          await seedRecords(
            root,
            'customers',
            `records:
  - { key: lefort, fields: { name: Hélène Lefort } }
  - { key: okonjo, fields: { name: Alice Okonjo } }
  - { key: marais, fields: { name: Chœur des Marais, email: contact@choeur-des-marais.example } }
`
          )
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'Customers',
            setting: 'required',
            value: true,
          })
          expect(run.result.reason).toBe('database-would-refuse')
          expect(run.result.summary).toContain('2')
          expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
        })

        await test.step('CLI-OP-119: dropping a held status choice asks first', async () => {
          const root = await project(TASKS_YAML)
          await seedRecords(
            root,
            'tasks',
            `records:
  - { key: proofs, fields: { title: Send the proofs, status: Doing } }
  - { key: posters, fields: { title: Print the posters, status: To do } }
`
          )
          const run = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Tasks',
            setting: 'choices',
            value: ['To do', 'Done'],
          })
          expect(run.result.status).toBe('needs-consent')
          expect(run.result.losses?.[0]?.count).toBe(1)
          expect(await readConfig(root)).toBe(TASKS_YAML)
        })

        await test.step('CLI-OP-120: a setting a detail does not take is refused', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'change', {
            thing: 'Amount',
            in: 'Invoices',
            setting: 'title',
            value: 'Total',
          })
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toContain('required')
          expect(run.result.summary).toMatch(/"setting":\s*"/)
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-125: a status becoming yes-no asks first', async () => {
          const root = await project(BASE_YAML)
          await seedRecords(
            root,
            'invoices',
            `records:
  - { key: f041, fields: { reference: F-2026-041, amount: 1200, status: Paid } }
  - { key: f042, fields: { reference: F-2026-042, amount: 640, status: Sent } }
  - { key: f043, fields: { reference: F-2026-043, amount: 380, status: Draft } }
`
          )
          const run = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Invoices',
            setting: 'kind',
            value: 'yes-no',
          })
          expect(run.result.status).toBe('needs-consent')
          expect(run.result.losses?.[0]?.count).toBe(3)
        })

        await test.step('CLI-OP-127: removing a held purchase order asks first', async () => {
          const root = await project(PURCHASE_ORDER_YAML)
          await seedRecords(
            root,
            'invoices',
            `records:
  - { key: f041, fields: { reference: F-2026-041, amount: 1200, purchase_order: PO-7781 } }
  - { key: f042, fields: { reference: F-2026-042, amount: 640, purchase_order: PO-7790 } }
  - { key: f043, fields: { reference: F-2026-043, amount: 380 } }
`
          )
          const run = await runOp(root, 'remove', { thing: 'Purchase order', in: 'Invoices' })
          expect(run.result.status).toBe('needs-consent')
          expect(run.result.losses?.[0]?.count).toBe(2)
          expect(await readConfig(root)).toBe(PURCHASE_ORDER_YAML)
        })

        await test.step('CLI-OP-128: removing linked clients shows the link call', async () => {
          const root = await project(CLIENT_LINK_YAML)
          const run = await runOp(root, 'remove', { thing: 'Clients' })
          expect(run.result.reason).toBe('missing-prerequisite')
          expect(run.result.summary).toMatch(/"thing":\s*"Client"/)
          expect(await readConfig(root)).toBe(CLIENT_LINK_YAML)
        })

        await test.step('CLI-OP-130: a removed automation frees its name', async () => {
          const root = await project(ORDERS_YAML)
          const thank = {
            name: 'Thank the customer',
            entity: 'Orders',
            when: 'added',
            do: 'email',
            to: 'Customer email',
            subject: 'Your order {Reference}',
            message: 'Thank you: we have your order of {Amount}.',
          }
          await runOp(root, 'add_automation', thank)
          const another = { ...thank, subject: 'Order {Reference} received' }
          expect((await runOp(root, 'add_automation', another)).result.reason).toBe(
            'already-exists'
          )
          expect((await runOp(root, 'remove', { thing: 'Thank the customer' })).result.status).toBe(
            'done'
          )
          expect((await runOp(root, 'add_automation', another)).result.status).toBe('done')
        })

        await test.step('CLI-OP-140: review email two days after delivery', async () => {
          const root = await project(SHIPPED_ORDERS_YAML)
          const call = {
            name: 'Ask for a review',
            entity: 'Orders',
            when: 'changed',
            if: [{ detail: 'Status', is: 'equal-to', value: 'Delivered' }],
            wait: '2 days',
            do: 'email',
            to: 'Customer email',
            subject: 'How was your order {Reference}?',
            message: 'We hope your prints arrived safely. Tell us how they look on your wall.',
          }
          const run = await runOp(root, 'add_automation', call)
          expect(run.result.summary).toMatch(/2 days|two days/i)
          const written = await readConfig(root)
          await runOp(root, 'add_automation', call)
          expect(await readConfig(root)).toBe(written)
        })

        await test.step('CLI-OP-141: an automation run by hand marks orders shipped', async () => {
          const root = await project(SHIPPED_ORDERS_YAML)
          const run = await runOp(root, 'add_automation', {
            name: 'Mark new orders shipped',
            entity: 'Orders',
            when: 'by-hand',
            if: [{ detail: 'Status', is: 'equal-to', value: 'New' }],
            do: 'set',
            set: { detail: 'Status', value: 'Shipped' },
          })
          expect(run.result.status).toBe('done')
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)
        })

        await test.step('CLI-OP-142: two-factor is refused as out of reach', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'change', {
            thing: 'app',
            setting: 'two-factor',
            value: true,
          })
          expect(run.result.reason).toBe('out-of-reach')
          expect(run.result.summary).toMatch(/sovrium docs /)
          const unknown = await runOp(root, 'change', {
            thing: 'app',
            setting: 'sparkle',
            value: true,
          })
          expect(unknown.result.reason).toBe('invalid-arguments')
        })

        await test.step('CLI-OP-145: an automation posting to Slack is out of reach', async () => {
          const root = await project(OWNED_DEALS_YAML)
          for (const destination of ['slack', 'post-to-slack', 'teams']) {
            const run = await runOp(root, 'add_automation', {
              name: 'Tell Slack about won deals',
              entity: 'Deals',
              when: 'changed',
              do: destination,
            })
            expect(run.result.reason, destination).toBe('out-of-reach')
            expect(run.result.summary).toMatch(/sovrium docs /)
          }
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
          const unknown = await runOp(root, 'add_automation', {
            name: 'Celebrate won deals',
            entity: 'Deals',
            when: 'changed',
            do: 'sparkle',
          })
          expect(unknown.result.reason).toBe('invalid-arguments')
        })

        await test.step('CLI-OP-144: a list page asked for twice answers its address', async () => {
          const root = await project(BASE_YAML)
          const added = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Fournisseurs',
                fields: [
                  { name: 'Nom', kind: 'text', required: true },
                  { name: 'Statut', kind: 'choice', choices: ['Actif', 'En pause'] },
                ],
              },
            ],
          })
          expect(added.result.showMe).toBe('/fournisseurs')
          const before = await readConfig(root)
          const again = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Fournisseurs',
            title: 'Fournisseurs',
          })
          expect(again.result.status).toBe('done')
          expect(again.result.showMe).toBe('/fournisseurs')
          expect(again.result.changed ?? []).toHaveLength(0)
          expect(await readConfig(root)).toBe(before)
          const active = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Fournisseurs',
            title: 'Fournisseurs actifs',
            if: [{ detail: 'Statut', is: 'equal-to', value: 'Actif' }],
          })
          expect(active.result.status).toBe('done')
          expect(active.result.showMe).not.toBe('/fournisseurs')
        })

        await test.step('CLI-OP-146: Slack named in "to" or in a group is out of reach', async () => {
          const root = await project(OWNED_DEALS_YAML)
          const email = await runOp(root, 'add_automation', {
            name: 'Tell the sales channel about won deals',
            entity: 'Deals',
            when: 'changed',
            if: [{ detail: 'Stage', is: 'equal-to', value: 'Won' }],
            do: 'email',
            to: 'the sales channel on Slack',
            subject: 'Deal won: {Name}',
            message: '{Name} was just won.',
          })
          expect(email.result.reason).toBe('out-of-reach')
          expect(email.result.summary).toMatch(/in its place|instead/i)
          expect(email.result.summary).not.toMatch(/\bfiles?\b|yaml/i)
          const grouped = await runOp(root, 'add_automation', {
            name: 'Notify when a deal is won',
            entity: 'Deals',
            when: 'on add',
            do: { slack: { channel: '#sales', message: 'A deal was won!' } },
          })
          expect(grouped.result.reason).toBe('out-of-reach')
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
          const address = await runOp(root, 'add_automation', {
            name: 'Email the alerts inbox about won deals',
            entity: 'Deals',
            when: 'changed',
            if: [{ detail: 'Stage', is: 'equal-to', value: 'Won' }],
            do: 'email',
            to: 'slack.alerts@atelier-lune.example',
            subject: 'Deal won: {Name}',
            message: '{Name} was just won.',
          })
          expect(address.result.reason).not.toBe('out-of-reach')
        })

        await test.step('CLI-OP-147: a missing kind of detail is named with its words', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'add_field', {
            entity: 'Clients',
            name: 'Phone',
            type: 'phone',
          })
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toMatch(/"?kind"? is missing/i)
          expect(run.result.summary).toContain('email, phone, web-address')
          expect(run.result.summary).toMatch(/"phone" goes in "?kind"?/i)
          const change = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Invoices',
            value: 'Draft',
          })
          expect(change.result.summary).toMatch(/"?setting"? is missing/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-148: suppliers the app lacks hand the add_entities call', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'add_page', { pattern: 'list', entity: 'Suppliers' })
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.summary).toMatch(/add_entities/)
          expect(run.result.suggestions ?? []).toContain('Clients')
          await runOp(root, 'add_entities', {
            entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }],
          })
          const again = await runOp(root, 'add_page', { pattern: 'list', entity: 'Suppliers' })
          expect(again.result.showMe).toBe('/suppliers')
        })

        await test.step('CLI-OP-149: "bon de commande" is answered with the details', async () => {
          const root = await project(PURCHASE_ORDER_YAML)
          const run = await runOp(root, 'remove', { thing: 'bon de commande' })
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions ?? []).toContain('Purchase order')
          const setting = await runOp(root, 'change', {
            thing: 'bon de commande',
            setting: 'required',
            value: true,
          })
          expect(setting.result.suggestions ?? []).toContain('Purchase order')
          const removed = await runOp(root, 'remove', { thing: 'Purchase order', in: 'Invoices' })
          expect(removed.result.status).toBe('done')
        })

        await test.step('CLI-OP-150: an empty search names the details, both ways on', async () => {
          const root = await project(TASKS_DUE_YAML)
          const run = await runOp(root, 'where_is', { query: 'late tasks' })
          expect(run.result.places ?? []).toHaveLength(0)
          expect(run.result.summary).toContain('Due on')
          expect(run.result.summary).toMatch(/add_page/)
          expect(run.result.summary).toMatch(/add_field/)
        })

        await test.step('CLI-OP-151: a "who" outside the words hands own records', async () => {
          const root = await project(OWNED_DEALS_YAML)
          const run = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'salesperson',
          })
          expect(run.result.summary).toContain('Owner')
          expect(run.result.summary).toMatch(/"me"/)
          const member = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'member',
          })
          expect(member.result.summary).toMatch(/\[\s*"member"\s*\]/)
          const own = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'signed-in',
            if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
          })
          expect(own.result.status).toBe('done')
        })

        await test.step('CLI-OP-152: a remembered rule says it is not enforced', async () => {
          const root = await project(CUSTOMERS_YAML)
          const run = await runOp(root, 'remember', {
            rule: 'No two customers share an email',
            for: 'Customers',
          })
          expect(run.result.summary).toMatch(/^Remembered/)
          expect(run.result.summary).toMatch(/not enforce|n't enforce/i)
          expect(run.result.summary).toMatch(/set_access/)
        })

        await test.step('CLI-OP-153: a status asked for twice names change', async () => {
          const root = await project(WORK_YAML)
          const run = await runOp(root, 'add_field', {
            entity: 'Projects',
            name: 'Status',
            kind: 'text',
            choices: ['Brief', 'In progress', 'Delivered'],
          })
          expect(run.result.reason).toBe('already-exists')
          expect(run.result.summary).toMatch(/\bchange\b/)
          expect(run.result.summary).toMatch(/\bdefault\b/)
          expect(await readConfig(root)).toBe(WORK_YAML)
        })

        await test.step('CLI-OP-154: a default no status offers is shown on Status', async () => {
          const root = await project(WORK_YAML)
          const run = await runOp(root, 'change', {
            thing: 'Projects',
            setting: 'default',
            value: 'On hold',
          })
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toMatch(/"thing":\s*"Status"/)
          expect(run.result.summary).not.toMatch(/"thing":\s*"Title"/)
          const status = await runOp(root, 'change', {
            thing: 'Status',
            in: 'Projects',
            setting: 'default',
            value: 'Brief',
          })
          expect(status.result.status).toBe('done')
          const kind = await runOp(root, 'change', {
            thing: 'Projects',
            setting: 'default',
            value: 'In progress',
          })
          expect(kind.result.status).toBe('done')
        })

        await test.step('CLI-OP-155: "affaires" names Deals without a ready add_entities call', async () => {
          const root = await project(OWNED_DEALS_YAML)
          const access = await runOp(root, 'set_access', {
            entity: 'affaires',
            can: 'see',
            who: 'signed-in',
          })
          expect(access.result.reason).toBe('unknown-name')
          expect(access.result.summary).toContain('Deals')
          expect(access.result.summary).not.toMatch(/add_entities\s*\{/)
          const page = await runOp(root, 'add_page', { pattern: 'list', entity: 'Suppliers' })
          expect(page.result.summary).toMatch(/add_entities\s*\{/)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        })

        await test.step('CLI-OP-156: an empty search names add_entities', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'where_is', { query: 'suppliers' })
          expect(run.result.places ?? []).toHaveLength(0)
          expect(run.result.summary).toMatch(/add_entities/)
          expect(run.result.summary).toContain('Clients')
        })

        await test.step('CLI-OP-157: a list of kinds sent as JSON text is added', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'add_entities', {
            entities: JSON.stringify([
              { name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] },
            ]),
          })
          expect(run.result.status).toBe('done')
          const app = await appOf(root)
          expect((app.tables ?? []).map((table) => table.name)).toContain('suppliers')
        })

        await test.step('CLI-OP-158: "true" as text makes the email unique', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'Clients',
            setting: 'unique',
            value: 'true',
          })
          expect(run.result.status).toBe('done')
          const app = await appOf(root)
          const clients = (app.tables ?? []).find((table) => table.name === 'clients')
          const email = (clients?.fields ?? []).find((field) => field.name === 'email')
          expect(email).toMatchObject({ unique: true })
        })

        await test.step('CLI-OP-159: a condition as a sentence is answered with a list', async () => {
          const root = await project(TASKS_DUE_YAML)
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Tasks',
            if: 'the late ones',
          })
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toMatch(
            /"if":\s*\[\s*\{\s*"detail":\s*"(Due on|Status|Title)",\s*"is":\s*"[a-z-]+"/
          )
          expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
        })

        await test.step('CLI-OP-160: a wrong "who" and "if" still hand own records', async () => {
          const root = await project(OWNED_DEALS_YAML)
          const run = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'salesperson',
            if: 'only the ones they handle',
          })
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toContain('Owner')
          expect(run.result.summary).toMatch(/"me"/)
          expect(run.result.summary).toMatch(/signed-in/)
        })

        await test.step('CLI-OP-161: an unknown "in" lists the kinds the app has', async () => {
          const root = await project(OWNED_DEALS_YAML)
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'clients',
            setting: 'unique',
            value: true,
          })
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions ?? []).toContain('Deals')
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        })

        await test.step('CLI-OP-162: a sign-in page asked for says sign-in is on', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'add_page', { pattern: 'sign-in' })
          expect(run.result.summary).toMatch(/sign-in is already on/i)
          const login = await runOp(root, 'add_page', { pattern: 'form', entity: 'login' })
          expect(login.result.summary).toMatch(/sign-in is already on/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-163: out of reach is said as the person hears it', async () => {
          const root = await project(OWNED_DEALS_YAML)
          const run = await runOp(root, 'add_automation', {
            entity: 'Deals',
            on: 'change',
            do: 'slack message',
          })
          expect(run.result.reason).toBe('out-of-reach')
          expect(run.result.summary).not.toMatch(/tell the person|ask the person|offer nothing/i)
          expect(run.result.summary).toMatch(/nothing else was made/i)
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        })

        await test.step('CLI-OP-189: a form titled Login takes another address than the sign-in page', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'add_page', {
            entity: 'Clients',
            page: 'form',
            title: 'Login',
            who: 'signed-in',
          })
          expect(run.result.status).toBe('done')
          expect(run.result.showMe).toBeDefined()
          expect(run.result.showMe).not.toBe('/login')
          expect(run.result.summary).not.toMatch(/at \/login(?![\w-])/)
          expect(await readConfig(root)).not.toMatch(/path: \/login\s*$/m)
        })

        // ── Story 2: the customers' email made unique
        await test.step('CLI-OP-116: a second customer with that email is refused', async () => {
          const root = await project(CUSTOMERS_YAML)
          await runOp(root, 'change', {
            thing: 'Email',
            in: 'Customers',
            setting: 'unique',
            value: true,
          })
          await startServerWithSchema(await appOf(root), { freshDatabase: true })
          await createAuthenticatedMember()
          const fields = { name: 'Hélène Lefort', email: 'helene@lefort-archi.example' }
          expect(
            (await request.post('/api/tables/customers/records', { data: { fields } })).status()
          ).toBe(201)
          const twin = await request.post('/api/tables/customers/records', { data: { fields } })
          expect(twin.status()).toBeGreaterThanOrEqual(400)
          expect(twin.status()).toBeLessThan(500)
        })

        // ── Story 3: the projects, one app for four criteria
        {
          const root = await project(WORK_YAML)

          await test.step('CLI-OP-118: new projects start at Brief', async () => {
            const run = await runOp(root, 'change', {
              thing: 'Status',
              in: 'Projects',
              setting: 'default',
              value: 'Brief',
            })
            expect(run.result.status).toBe('done')
          })

          await test.step('CLI-OP-131: rating, time, duration and rich text', async () => {
            for (const [name, kind] of [
              ['Rating', 'rating'],
              ['Start time', 'time'],
              ['Duration', 'duration'],
              ['Notes', 'rich-text'],
            ] as const) {
              const run = await runOp(root, 'add_field', { entity: 'Projects', name, kind })
              expect(run.result.status, `${name}: ${run.result.summary}`).toBe('done')
            }
          })

          await test.step('CLI-OP-132: added on and added by', async () => {
            for (const [name, kind] of [
              ['Added on', 'added-on'],
              ['Added by', 'added-by'],
            ] as const) {
              const run = await runOp(root, 'add_field', { entity: 'Projects', name, kind })
              expect(run.result.status, `${name}: ${run.result.summary}`).toBe('done')
            }
          })

          await test.step('CLI-OP-133: a status starting at its first option', async () => {
            const run = await runOp(root, 'add_field', {
              entity: 'Projects',
              name: 'Stage',
              kind: 'status',
              choices: ['Brief', 'In review', 'Delivered'],
            })
            expect(run.result.status).toBe('done')

            // The four criteria read back on one project a member records
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            const member = await createAuthenticatedMember()
            const created = await request.post('/api/tables/projects/records', {
              data: {
                fields: {
                  title: 'Okonjo Textiles lookbook',
                  rating: 4,
                  start_time: '09:30',
                  duration: 5400,
                  notes: '<p>Shoot on <strong>Thursday</strong></p>',
                },
              },
            })
            expect(created.status()).toBe(201)
            const fields = await fieldsOf(
              await request.get(`/api/tables/projects/records/${await idOf(created)}`)
            )
            expect(fields.status).toBe('Brief')
            expect(fields.stage).toBe('Brief')
            expect(Number(fields.rating)).toBe(4)
            expect(String(fields.notes)).toContain('Thursday')
            expect(String(fields.added_on)).toContain(dayFromToday(0))
            expect(JSON.stringify(fields.added_by)).toContain(member.user.id)
          })
        }

        // ── Story 4: the invoices page, one app for four criteria
        {
          const root = await project(BASE_YAML)

          await test.step('CLI-OP-123: the app colour on a visitor page', async () => {
            const run = await runOp(root, 'change', {
              thing: 'app',
              setting: 'colour',
              value: '#1f6f50',
            })
            expect(run.result.status).toBe('done')
          })

          await test.step('CLI-OP-134: a private signed contract file', async () => {
            const run = await runOp(root, 'add_field', {
              entity: 'Clients',
              name: 'Signed contract',
              kind: 'file',
            })
            expect(run.result.summary).toMatch(/privat/i)
          })

          await test.step('CLI-OP-136: clients placed on the invoices page', async () => {
            const run = await runOp(root, 'add_page', {
              pattern: 'list',
              entity: 'Clients',
              page: 'Invoices',
            })
            expect(run.result.showMe).toBe('/invoices')
            expect((await appOf(root)).pages).toHaveLength(1)

            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await page.goto('/invoices')
            const primary = await page.evaluate(() =>
              getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim()
            )
            expect(primary.toLowerCase()).toBe('#1f6f50')
            await createAuthenticatedMember()
            const client = await request.post('/api/tables/clients/records', {
              data: { fields: { company: 'Maison Verte' } },
            })
            expect(client.status()).toBe(201)
            await page.goto('/invoices')
            await expect(page.getByText('Maison Verte')).toBeVisible()
          })

          await test.step('CLI-OP-143: a colour word drawn as a shade of it', async () => {
            const run = await runOp(root, 'change', {
              thing: 'app',
              setting: 'colour',
              value: 'green',
            })
            expect(run.result.status).toBe('done')
            expect(run.result.summary).toMatch(/green/i)
            const afterGreen = await readConfig(root)

            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await page.goto('/invoices')
            const primary = (
              await page.evaluate(() =>
                getComputedStyle(document.documentElement)
                  .getPropertyValue('--color-primary')
                  .trim()
              )
            ).toLowerCase()
            expect(primary).toMatch(/^#[0-9a-f]{6}$/)
            const [red, green, blue] = [1, 3, 5].map((at) =>
              parseInt(primary.slice(at, at + 2), 16)
            )
            expect(green).toBeGreaterThan(red!)
            expect(green).toBeGreaterThan(blue!)

            const refused = await runOp(root, 'change', {
              thing: 'app',
              setting: 'colour',
              value: 'chartreuse',
            })
            expect(refused.result.status).toBe('refused')
            expect(refused.result.reason).toBe('invalid-arguments')
            expect(refused.result.summary).toMatch(/blue/)
            expect(refused.result.summary).toMatch(/#rrggbb|#[0-9a-f]{6}/i)
            expect(await readConfig(root)).toBe(afterGreen)
          })
        }

        // ── Story 5: one app per criterion that reshapes what another needs
        await test.step('CLI-OP-121: invoice columns in the order given', async () => {
          const root = await project(
            DUE_DATE_YAML.replace('          - { field: due_date, label: Due date }\n', '')
          )
          await runOp(root, 'change', {
            thing: 'Invoices',
            setting: 'details',
            value: ['Reference', 'Due date', 'Amount'],
          })
          await startServerWithSchema(await appOf(root), { freshDatabase: true })
          await createAuthenticatedMember()
          await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-042', amount: 640, due_date: '2027-01-15' } },
          })
          await page.goto('/invoices')
          await expect(page.getByText('F-2026-042')).toBeVisible()
          // The first, server-drawn grid shows the rows without header roles;
          // wait for the interactive table before reading its headings.
          await expect(page.getByRole('columnheader').first()).toBeVisible()
          const headings = (await page.getByRole('columnheader').allTextContents()).map((text) =>
            text.trim()
          )
          const at = (heading: string) => headings.findIndex((text) => text.startsWith(heading))
          expect(at('Due date')).toBeGreaterThan(at('Reference'))
          expect(at('Amount')).toBeGreaterThan(at('Due date'))
        })

        await test.step('CLI-OP-122: an automation turned off sends nothing', async () => {
          const root = await project(ORDERS_YAML)
          for (const [name, subject] of [
            ['Thank the customer', 'Your order {Reference}'],
            ['Confirm the order', 'Order {Reference} received'],
          ] as const) {
            await runOp(root, 'add_automation', {
              name,
              entity: 'Orders',
              when: 'added',
              do: 'email',
              to: 'Customer email',
              subject,
              message: 'Thank you: we have your order of {Amount}.',
            })
          }
          await runOp(root, 'change', { thing: 'Thank the customer', setting: 'on', value: false })
          await startServerWithSchema(await appOf(root), { freshDatabase: true })
          await createAuthenticatedMember()
          const customer = mailpit.email('camille')
          await request.post('/api/tables/orders/records', {
            data: { fields: { reference: 'CMD-0815', customer_email: customer, amount: 85 } },
          })
          await mailpit.waitForEmail(
            (sent) => sent.To[0]?.Address === customer && sent.Subject.includes('received')
          )
          const thanked = (await mailpit.getEmails()).filter(
            (sent) => sent.To[0]?.Address === customer && sent.Subject.startsWith('Your order')
          )
          expect(thanked).toHaveLength(0)
        })

        await test.step('CLI-OP-124: the role refusal hands over the add-role call', async () => {
          const root = await project(PEOPLE_YAML)
          const salary = {
            entity: 'Employees',
            field: 'Salary',
            can: 'see',
            who: 'roles',
            roles: ['managers'],
          }
          const refused = await runOp(root, 'set_access', salary)
          expect(refused.result.summary).toMatch(/"setting":\s*"add-role"/)
          await runOp(root, 'change', { thing: 'app', setting: 'add-role', value: 'Managers' })
          expect((await runOp(root, 'set_access', salary)).result.status).toBe('done')
          await startServerWithSchema(await appOf(root), { freshDatabase: true })
        })

        await test.step('CLI-OP-126: an empty purchase order removed without asking', async () => {
          const root = await project(PURCHASE_ORDER_YAML)
          const run = await runOp(root, 'remove', { thing: 'Purchase order', in: 'Invoices' })
          expect(run.result.status).toBe('done')
          await startServerWithSchema(await appOf(root), { freshDatabase: true })
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-044', amount: 920 } },
          })
          const fields = await fieldsOf(
            await request.get(`/api/tables/invoices/records/${await idOf(created)}`)
          )
          expect(Object.keys(fields)).not.toContain('purchase_order')
        })

        await test.step('CLI-OP-129: a shared name refused, the page removed by address', async () => {
          const root = await project(BASE_YAML)
          const ambiguous = await runOp(root, 'remove', { thing: 'Invoices' })
          expect(ambiguous.result.reason).toBe('ambiguous-name')
          expect((await runOp(root, 'remove', { thing: '/invoices' })).result.status).toBe('done')
          await startServerWithSchema(await appOf(root), { freshDatabase: true })
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-045', amount: 210 } },
          })
          expect(created.status()).toBe(201)
          expect((await page.goto('/invoices'))?.status()).toBe(404)
        })

        await test.step('CLI-OP-135: a page of the late tasks only', async () => {
          const root = await project(TASKS_DUE_YAML)
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Tasks',
            title: 'Late tasks',
            if: [
              { detail: 'Due on', is: 'before', value: 'today' },
              { detail: 'Status', is: 'not-equal-to', value: 'Done' },
            ],
          })
          await startServerWithSchema(await appOf(root), { freshDatabase: true })
          await createAuthenticatedMember()
          for (const fields of [
            { title: 'Send the proofs', due_on: dayFromToday(-2), status: 'To do' },
            { title: 'Hang the posters', due_on: dayFromToday(7), status: 'To do' },
          ]) {
            await request.post('/api/tables/tasks/records', { data: { fields } })
          }
          await page.goto(run.result.showMe ?? '')
          await expect(page.getByText('Send the proofs')).toBeVisible()
          await expect(page.getByText('Hang the posters')).toHaveCount(0)
        })

        // ── Story 6: the deals, a page per member and the month's total
        {
          const root = await project(OWNED_DEALS_YAML)
          const camille = { email: 'camille@atelier-lune.example', password: 'Camille-Lune-2026' }
          const theo = { email: 'theo@atelier-lune.example', password: 'Theo-Lune-2026!' }
          // Both operations first: the page and the total share one boot
          const mine = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Deals',
            title: 'My deals',
            if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
          })
          const won = await runOp(root, 'add_summary', {
            entity: 'Deals',
            show: 'total',
            of: 'Amount',
            title: 'Won this month',
            if: [
              { detail: 'Stage', is: 'equal-to', value: 'Won' },
              { detail: 'Closed on', is: 'equal-to', value: 'this month' },
            ],
          })

          await test.step('CLI-OP-137: each member sees their own deals', async () => {
            expect(mine.result.status).toBe('done')
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            const first = await createAuthenticatedMember({ ...camille, name: 'Camille Roux' })
            await request.post('/api/tables/deals/records', {
              data: { fields: { name: 'Brasserie du Port rebrand', owner: first.user.id } },
            })
            const second = await createAuthenticatedMember({ ...theo, name: 'Théo Lambert' })
            await request.post('/api/tables/deals/records', {
              data: { fields: { name: 'Okonjo Textiles catalogue', owner: second.user.id } },
            })
            await page.goto(mine.result.showMe ?? '')
            await expect(page.getByText('Okonjo Textiles catalogue')).toBeVisible()
            await expect(page.getByText('Brasserie du Port rebrand')).toHaveCount(0)
            await signIn(camille)
            await page.goto(mine.result.showMe ?? '')
            await expect(page.getByText('Brasserie du Port rebrand')).toBeVisible()
          })

          await test.step('CLI-OP-139: the total won this month only', async () => {
            expect(won.result.status).toBe('done')
            const now = new Date()
            const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0))
              .toISOString()
              .slice(0, 10)
            for (const fields of [
              {
                name: 'Lefort Architectes site',
                amount: 1200,
                stage: 'Won',
                closed_on: dayFromToday(0),
              },
              { name: 'Maison Verte signage', amount: 800, stage: 'Won', closed_on: lastMonth },
            ]) {
              await request.post('/api/tables/deals/records', { data: { fields } })
            }
            await page.goto(won.result.showMe ?? '')
            await expect(page.getByText('Won this month')).toBeVisible()
            await expect(page.getByText(/1[\s,.\u202f]?200/)).toBeVisible()
            await expect(page.getByText(/2[\s,.\u202f]?000/)).toHaveCount(0)
          })
        }

        await test.step('CLI-OP-138: another member’s deal answers not found', async () => {
          const root = await project(OWNED_DEALS_YAML)
          await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'signed-in',
            if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
          })
          await startServerWithSchema(await appOf(root), { freshDatabase: true })
          const camille = { email: 'camille@atelier-lune.example', password: 'Camille-Lune-2026' }
          const first = await createAuthenticatedMember({ ...camille, name: 'Camille Roux' })
          const mine = await request.post('/api/tables/deals/records', {
            data: { fields: { name: 'Brasserie du Port rebrand', owner: first.user.id } },
          })
          const mineId = await idOf(mine)
          await createAuthenticatedMember({
            email: 'theo@atelier-lune.example',
            password: 'Theo-Lune-2026!',
            name: 'Théo Lambert',
          })
          expect((await request.get(`/api/tables/deals/records/${mineId}`)).status()).toBe(404)
          await signIn(camille)
          expect((await request.get(`/api/tables/deals/records/${mineId}`)).status()).toBe(200)
        })
      } finally {
        await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })))
      }
    }
  )
})
