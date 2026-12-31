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
 * E2E Tests for the edit operations, as the business owner meets them
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations.md
 *         (US-AI-EDIT-OPERATIONS-001 to -006)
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

/** Atelier Lune on its first day: an app with sign-in and nothing tracked yet. */
const EMPTY_YAML = `# Atelier Lune, on its first day: nothing tracked yet.
name: ${APP_NAME}
version: 1.0.0
description: Clients and invoices of a small design studio
auth:
  strategies:
    - type: emailAndPassword
`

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

/** Two kinds of thing that both have a detail called Status. */
const PROJECTS_YAML = `# Atelier Lune's projects and what each one has been billed.
name: ${APP_NAME}
version: 1.0.0
description: Projects and invoices of a small design studio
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
  - id: 2
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
      - { id: 2, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }
`

/** The enquiries prospects send, with no page and no access rule yet. */
const ENQUIRIES_YAML = `# Atelier Lune's enquiries: what prospects ask before a first meeting.
name: ${APP_NAME}
version: 1.0.0
description: Enquiries sent to a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: enquiries
    label: Enquiry
    labelPlural: Enquiries
    fields:
      - { id: 1, name: full_name, label: Full name, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email, required: true }
      - { id: 3, name: message, label: Message, type: long-text }
`

/** The same enquiries in an app whose language is French. */
const FRENCH_ENQUIRIES_YAML = `# Atelier Lune, en français : les demandes des prospects avant un premier rendez-vous.
name: ${APP_NAME}
version: 1.0.0
description: Les demandes envoyées à un petit studio de design
auth:
  strategies:
    - type: emailAndPassword
languages:
  default: fr
  supported:
    - code: fr
      locale: fr-FR
      label: Français
      direction: ltr
tables:
  - id: 1
    name: demandes
    label: Demande
    labelPlural: Demandes
    fields:
      - { id: 1, name: nom_complet, label: Nom complet, type: single-line-text, required: true }
      - { id: 2, name: email, label: E-mail, type: email, required: true }
      - { id: 3, name: message, label: Message, type: long-text }
`

/** A studio's bookings in an app nobody signs in to: no `auth` at all. */
const NO_SIGN_IN_YAML = `# Studio Sonore: who booked which room, and when. Nobody signs in yet.
name: ${APP_NAME}
version: 1.0.0
description: Room bookings of a two-room recording studio
tables:
  - id: 1
    name: bookings
    label: Booking
    labelPlural: Bookings
    fields:
      - { id: 1, name: client, label: Client, type: single-line-text, required: true }
      - { id: 2, name: room, label: Room, type: single-line-text }
`

/** Invoices whose page shows the due date under its label and the amount under the owner's own words. */
/**
 * Invoices linked to their client: the invoices page shows the link under the
 * heading "Client", which repeats the kind of thing's name, and the client's own
 * reference under a longer heading that says the word too, "Client reference".
 */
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

const OWN_WORDING_YAML = DUE_DATE_YAML.replace(
  '          - { field: amount, label: Amount }\n',
  '          - { field: amount, label: Total incl. VAT }\n'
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

/** Invoices with the email of whoever pays each one, a due date and a status. */
const INVOICES_DUE_YAML = `# Atelier Lune's invoices, and the email of whoever pays each one.
name: ${APP_NAME}
version: 1.0.0
description: Invoices of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: number, label: Number, type: single-line-text, required: true }
      - { id: 2, name: client_email, label: Client email, type: email }
      - { id: 3, name: due_on, label: Due on, type: date }
      - { id: 4, name: status, label: Status, type: single-select, options: [Sent, Paid] }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** Deals with their amount and stage, and no page yet. */
const DEALS_YAML = `# Atelier Lune's deals: the projects being discussed with prospects.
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
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
`

/** Shop orders, and the page the studio reads its sales on. */
const SALES_YAML = `# Atelier Lune's shop orders, and the page the studio reads its sales on.
name: ${APP_NAME}
version: 1.0.0
description: Orders and sales of a small design studio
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
      - { id: 2, name: amount, label: Amount, type: currency, currency: EUR }
      - { id: 3, name: ordered_on, label: Ordered on, type: date }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
pages:
  # The page the studio reads at the end of each month.
  - name: sales
    path: /sales
    access: { require: authenticated, redirectTo: /login }
    components:
      - type: table
        dataSource:
          table: orders
        columns:
          - { field: reference, label: Reference }
          - { field: amount, label: Amount }
`

/** Bookings in an app nobody signs in to, with one page every visitor may open. */
const PUBLIC_BOOKINGS_YAML = `# Studio Sonore: who booked which room. Nobody signs in; the bookings page is public.
name: ${APP_NAME}
version: 1.0.0
description: Room bookings of a two-room recording studio
tables:
  - id: 1
    name: bookings
    label: Booking
    labelPlural: Bookings
    fields:
      - { id: 1, name: client, label: Client, type: single-line-text, required: true }
      - { id: 2, name: room, label: Room, type: single-line-text }
    permissions:
      read: all
pages:
  # The page every client checks before coming in.
  - name: bookings
    path: /bookings
    components:
      - type: table
        dataSource:
          table: bookings
        columns:
          - { field: client, label: Client }
          - { field: room, label: Room }
`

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

// ---------------------------------------------------------------------------

test.describe('US-AI-EDIT-OPERATIONS: change the app by saying what the business needs', () => {
  test.describe('add_entities: say what the business keeps track of', () => {
    test(
      'CLI-OP-013: should add clients and invoices linked in one call, and a member records an invoice for a client',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: An app that tracks nothing yet
        const root = await makeProject(EMPTY_YAML)
        try {
          // WHEN: The owner says "I have clients, and each invoice is for a client"
          const run = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Clients',
                fields: [
                  { name: 'Company', kind: 'text', required: true },
                  { name: 'Email', kind: 'email' },
                ],
              },
              {
                name: 'Invoices',
                fields: [
                  { name: 'Reference', kind: 'text', required: true },
                  { name: 'Amount', kind: 'money' },
                  { name: 'Client', kind: 'link', linksTo: 'Clients' },
                ],
              },
            ],
          })

          // THEN: Done, naming both kinds of thing it added
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')
          const changedEntities = (run.result.changed ?? [])
            .filter((part) => part.kind === 'entity')
            .map((part) => part.name)
          expect(changedEntities).toEqual(expect.arrayContaining(['Clients', 'Invoices']))

          // AND: The app it wrote validates and starts
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)
          await startServerWithSchema(await appOf(root))

          // AND: A signed-in member records a client, then an invoice for that client
          await createAuthenticatedMember()
          const client = await request.post('/api/tables/clients/records', {
            data: { fields: { company: 'Maison Verte', email: 'compta@maisonverte.example' } },
          })
          expect(client.status()).toBe(201)
          const clientId = String(((await client.json()) as { id: number | string }).id)

          const invoice = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-041', amount: 1850, client: Number(clientId) } },
          })
          expect(invoice.status()).toBe(201)
          const invoiceId = String(((await invoice.json()) as { id: number | string }).id)

          // AND: Reading the invoice back shows it is for that client
          const read = await request.get(`/api/tables/invoices/records/${invoiceId}`)
          expect(read.status()).toBe(200)
          const fields = ((await read.json()) as { fields: Record<string, unknown> }).fields
          expect(fields.reference).toBe('F-2026-041')
          expect(JSON.stringify(fields.client)).toContain(clientId)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-014: should refuse a link to a kind of thing the app does not have, offering the nearest names',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Clients and invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: Payments are added with a link to "Invoics", a typo
          const run = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Payments',
                fields: [
                  { name: 'Received on', kind: 'date' },
                  { name: 'Invoice', kind: 'link', linksTo: 'Invoics' },
                ],
              },
            ],
          })

          // THEN: Refused, offering the name the owner most likely meant
          expect(run.exitCode).toBe(1)
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions).toContain('Invoices')

          // AND: Nothing was written, payments included
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-015: should refuse adding a kind of thing the app already tracks, naming it',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: An app that already tracks clients
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: "Client" is added again, in the singular
          const run = await runOp(root, 'add_entities', { entities: [{ name: 'Client' }] })

          // THEN: Refused as already there, naming what the app calls it
          expect(run.exitCode).toBe(1)
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('already-exists')
          expect(run.result.summary).toContain('Clients')

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-037: should add a new kind of thing with a person detail as text in an app without sign-in, saying why',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, in an app nobody signs in to
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: Recording sessions are added, each with the engineer who runs it as a person
          const run = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Sessions',
                fields: [
                  { name: 'Title', kind: 'text', required: true },
                  { name: 'Engineer', kind: 'person' },
                ],
              },
            ],
          })

          // THEN: Done in that one call
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')

          // AND: The engineer is a line of text on every session, and sign-in was not turned on
          const app = await appOf(root)
          const sessions = app.tables?.find((table) => table.name === 'sessions')
          const engineer = sessions?.fields.find((field) => field.name === 'engineer')
          expect(engineer?.type).toBe('single-line-text')
          expect(app.auth).toBeUndefined()

          // AND: The summary says the engineer was added as text because nobody signs in
          expect(run.result.summary).toContain('Engineer')
          expect(run.result.summary).toContain('as a text detail')
          expect(run.result.summary).toContain('nobody signs in to this app')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-041: should add a kind of thing with no access rule in an app without sign-in, handing over the page for signed-in people that shows it',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, with no access rule, in an app nobody signs in to
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: The owner says "I want to keep a list of our rooms, with each room's
          //       name and its hourly rate"
          const run = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Rooms',
                fields: [
                  { name: 'Name', kind: 'text', required: true },
                  { name: 'Hourly rate', kind: 'money' },
                ],
              },
            ],
          })

          // THEN: Done in that one call
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')

          // AND: The rooms carry no access rule and get no page, and sign-in was not
          //      turned on: a kind of thing never decides who opens the app
          const app = await appOf(root)
          const rooms = app.tables?.find((table) => table.name === 'rooms')
          expect(rooms?.fields.map((field) => field.name)).toEqual(['name', 'hourly_rate'])
          expect(rooms?.permissions).toBeUndefined()
          expect(app.pages ?? []).toHaveLength(0)
          expect(app.auth).toBeUndefined()

          // AND: The summary hands over the one call that shows them, a page for
          //      signed-in people, and never asks whether every visitor may see them
          expect(run.result.summary).toContain('Rooms')
          expect(run.result.summary).toContain('add_page')
          expect(run.result.summary).toMatch(/signed-in people/i)
          expect(run.result.summary).not.toMatch(/every visitor/i)
          expect(run.result.summary).not.toMatch(/admin/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The call it hands over, made as written, is done
          const handed = /add_page, as in (\{[^}]*\})/.exec(run.result.summary)
          expect(handed, `no add_page call in: ${run.result.summary}`).not.toBeNull()
          const page = await runOp(root, 'add_page', JSON.parse(handed?.[1] ?? '{}'))
          expect(page.result.status).toBe('done')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-043: should say where a name beside two kinds of thing goes and show a call that fits, and do the call written that way',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: Rooms and their rates are asked for with one name beside a list of two
          //       kinds of thing, as a small model wrote it: which one is "Rooms" is not plain
          const besideTheList = await runOp(root, 'add_entities', {
            name: 'Rooms',
            entities: [
              { name: 'Room', fields: [{ name: 'Room name', kind: 'text' }] },
              { name: 'Rate', fields: [{ name: 'Hourly rate', kind: 'money' }] },
            ],
          })

          // THEN: Refused, nothing written, the summary naming the word, where it goes,
          //       and the shape of a call that fits
          expect(besideTheList.exitCode).toBe(1)
          expect(besideTheList.result.status).toBe('refused')
          expect(besideTheList.result.reason).toBe('invalid-arguments')
          expect(besideTheList.result.summary).toContain('"name"')
          expect(besideTheList.result.summary).toMatch(/inside each kind of thing/i)
          expect(besideTheList.result.summary).toContain('{"entities": [{"name": ')
          expect(utf8Bytes(besideTheList.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // WHEN: A detail's kind is given on the room itself
          const kindOnTheRoom = await runOp(root, 'add_entities', {
            entities: [{ name: 'Rooms', kind: 'text' }],
          })

          // THEN: Refused the same way, saying the kind goes on each detail
          expect(kindOnTheRoom.result.status).toBe('refused')
          expect(kindOnTheRoom.result.reason).toBe('invalid-arguments')
          expect(kindOnTheRoom.result.summary).toContain('"kind"')
          expect(kindOnTheRoom.result.summary).toMatch(/inside each detail/i)
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // AND: POSITIVE CONTROL: the call written as the answer shows is done
          const fitting = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Rooms',
                fields: [
                  { name: 'Room name', kind: 'text' },
                  { name: 'Hourly rate', kind: 'money' },
                ],
              },
            ],
          })
          expect(fitting.result.status).toBe('done')
          expect((await appOf(root)).tables?.some((table) => table.name === 'rooms')).toBe(true)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-045: should add one kind of thing written flat, its name beside its details, as meant',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // The three ways a small model writes "a list of our rooms with their hourly rate": the
        // name beside the details, beside a list of the details, and beside a list holding only
        // the room (DEC-1905).
        const ROOM_DETAILS = [
          { name: 'Name', kind: 'text', required: true },
          { name: 'Hourly rate', kind: 'money' },
        ]
        const flatCalls: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
          ['the name beside its details', { name: 'Rooms', fields: ROOM_DETAILS }],
          ['the name beside a list of the details', { name: 'Rooms', entities: ROOM_DETAILS }],
          [
            'the name beside a list holding only the room',
            { name: 'Rooms', entities: [{ name: 'Room', fields: ROOM_DETAILS }] },
          ],
        ]

        for (const [shape, args] of flatCalls) {
          // GIVEN: A studio's bookings, and no rooms yet
          const root = await makeProject(NO_SIGN_IN_YAML)
          try {
            // WHEN: The owner's "keep a list of our rooms with their hourly rate"
            //       arrives written flat
            const run = await runOp(root, 'add_entities', args)

            // THEN: Done in that one call, not refused for its shape
            expect(run.result.status, shape).toBe('done')
            expect(run.exitCode, shape).toBe(0)
            expect(run.result.summary, shape).toContain('Rooms')

            // AND: One kind of thing called Rooms with exactly those two details,
            //      beside the bookings, and nothing else added
            const app = await appOf(root)
            expect(
              app.tables?.map((table) => table.name),
              shape
            ).toEqual(['bookings', 'rooms'])
            const rooms = app.tables?.find((table) => table.name === 'rooms')
            expect(
              rooms?.fields.map((field) => field.name),
              shape
            ).toEqual(['name', 'hourly_rate'])
            expect(rooms?.fields.find((field) => field.name === 'hourly_rate')?.type, shape).toBe(
              'currency'
            )
          } finally {
            await rm(root, { recursive: true, force: true })
          }
        }
      }
    )

    test(
      'CLI-OP-046: should still refuse a name beside two kinds of thing, or beside one with another name, saying where the name goes',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: "Rooms" is given beside two kinds of thing, then beside one kind of
          //       thing called something else: which one the name belongs to is not plain
          const beside = [
            await runOp(root, 'add_entities', {
              name: 'Rooms',
              entities: [
                { name: 'Room', fields: [{ name: 'Name', kind: 'text' }] },
                { name: 'Rate', fields: [{ name: 'Hourly rate', kind: 'money' }] },
              ],
            }),
            await runOp(root, 'add_entities', {
              name: 'Rooms',
              entities: [{ name: 'Engineers', fields: [{ name: 'Name', kind: 'text' }] }],
            }),
          ]

          // THEN: Each is refused, saying where the name goes, and nothing is written
          for (const run of beside) {
            expect(run.exitCode).toBe(1)
            expect(run.result.status).toBe('refused')
            expect(run.result.reason).toBe('invalid-arguments')
            expect(run.result.summary).toContain('"name"')
            expect(run.result.summary).toMatch(/inside each kind of thing/i)
          }
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // AND: POSITIVE CONTROL: the same rooms, each name inside its kind of thing, are done
          const fitting = await runOp(root, 'add_entities', {
            entities: [{ name: 'Rooms', fields: [{ name: 'Name', kind: 'text' }] }],
          })
          expect(fitting.result.status).toBe('done')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-047: should pass over an empty value for an optional or untaken word, refuse an empty needed word, and name a word taken nowhere',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: Sound engineers are added with an empty description on the entry,
          //       as a small model filled every word it could think of
          const emptyExtra = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Sound engineers',
                description: '',
                fields: [{ name: 'Name', kind: 'text', required: true }],
              },
            ],
          })

          // THEN: Done as if the description were left out
          expect(emptyExtra.result.status).toBe('done')
          expect(
            (await appOf(root)).tables?.some((table) => table.name === 'sound_engineers')
          ).toBe(true)

          // WHEN: Session notes are added to the bookings with `required` sent as nothing
          const emptyOptional = await runOp(root, 'add_field', {
            entity: 'Bookings',
            name: 'Session notes',
            kind: 'long-text',
            required: null,
          })

          // THEN: Done, as if `required` were left out
          expect(emptyOptional.result.status).toBe('done')
          const afterAdds = await readConfig(root)
          expect(afterAdds).toMatch(/label: Session notes/)

          // WHEN: A detail is added with its name, which the change needs, left blank
          const emptyNeeded = await runOp(root, 'add_field', {
            entity: 'Bookings',
            name: '  ',
            kind: 'text',
          })

          // THEN: Refused, nothing written
          expect(emptyNeeded.result.status).toBe('refused')
          expect(emptyNeeded.result.reason).toBe('invalid-arguments')
          expect(await readConfig(root)).toBe(afterAdds)

          // WHEN: A kind of thing carries a description with words in it, which no
          //       part of add_entities takes
          const takenNowhere = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Microphones',
                description: 'The microphones we lend for each session',
                fields: [{ name: 'Model', kind: 'text' }],
              },
            ],
          })

          // THEN: Refused naming the word and what a kind of thing takes, never the
          //       vague "a value is missing, too long, or of the wrong type"; nothing written
          expect(takenNowhere.result.status).toBe('refused')
          expect(takenNowhere.result.reason).toBe('invalid-arguments')
          expect(takenNowhere.result.summary).toContain('"description"')
          expect(takenNowhere.result.summary).toMatch(/kind of thing takes: name, fields/i)
          expect(takenNowhere.result.summary).not.toMatch(/missing, too long/i)
          expect(utf8Bytes(takenNowhere.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(afterAdds)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-049: should answer a kind of thing the app already has, sent as new, with the add_field call that gives it its detail',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, with a client and a room, nothing about engineers
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: Sound engineers are added together with Bookings, which the app has,
          //       the bookings carrying the link to the engineers as their detail
          const together = await runOp(root, 'add_entities', {
            entities: [
              { name: 'Sound Engineers', fields: [{ name: 'Name', kind: 'text' }] },
              {
                name: 'Bookings',
                fields: [{ name: 'Sound engineer', kind: 'link', linksTo: 'Sound Engineers' }],
              },
            ],
          })

          // THEN: Refused as already there, nothing written; the answer says to add the
          //       others without Bookings and shows the add_field call for its detail
          expect(together.exitCode).toBe(1)
          expect(together.result.status).toBe('refused')
          expect(together.result.reason).toBe('already-exists')
          expect(together.result.summary).toContain('Bookings')
          expect(together.result.summary).toMatch(/without/i)
          expect(together.result.summary).toContain('add_field')
          expect(together.result.summary).toMatch(/"entity":\s*"Bookings"/)
          expect(together.result.summary).toMatch(/"linksTo":\s*"Sound Engineers"/)
          expect(utf8Bytes(together.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // WHEN: Engineers are added with "Bookings", which the app has, named beside the list
          const beside = await runOp(root, 'add_entities', {
            name: 'Bookings',
            entities: [
              { name: 'Sound engineer', kind: 'choice', fields: [{ name: 'Name', kind: 'text' }] },
            ],
          })

          // THEN: Refused, nothing written; the answer says Bookings are already in the app
          //       and shows the add_field call, never "goes inside each kind of thing"
          expect(beside.exitCode).toBe(1)
          expect(beside.result.status).toBe('refused')
          expect(['invalid-arguments', 'already-exists']).toContain(beside.result.reason)
          expect(beside.result.summary).toMatch(/Bookings.*already/i)
          expect(beside.result.summary).toContain('add_field')
          expect(beside.result.summary).toMatch(/"entity":\s*"Bookings"/)
          expect(beside.result.summary).toMatch(/"name":\s*"Sound engineer"/)
          expect(beside.result.summary).not.toMatch(/inside each kind of thing/i)
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // AND: POSITIVE CONTROL: the calls the answers show are done, in their order
          const engineers = await runOp(root, 'add_entities', {
            entities: [{ name: 'Sound Engineers', fields: [{ name: 'Name', kind: 'text' }] }],
          })
          expect(engineers.result.status).toBe('done')
          const link = await runOp(root, 'add_field', {
            entity: 'Bookings',
            name: 'Sound engineer',
            kind: 'link',
            linksTo: 'Sound Engineers',
          })
          expect(link.result.status).toBe('done')
          const bookings = (await appOf(root)).tables?.find((table) => table.name === 'bookings')
          expect(bookings?.fields.map((field) => field.name)).toContain('sound_engineer')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-050: should start a kind of thing sent with an empty list of details with its name, as one sent without details',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: Rooms are added with an empty list of details
          const run = await runOp(root, 'add_entities', {
            entities: [{ name: 'Rooms', fields: [] }],
          })

          // THEN: Done, never refused as an app that would not start
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')
          expect(run.result.reason).toBeUndefined()
          expect(run.result.summary).toContain('Rooms')

          // AND: The rooms start with a required name, as rooms sent without details do
          const rooms = (await appOf(root)).tables?.find((table) => table.name === 'rooms')
          expect(rooms?.fields.map((field) => [field.name, field.type, field.required])).toEqual([
            ['name', 'single-line-text', true],
          ])

          // AND: The app it wrote validates
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('add_field: ask for one more detail', () => {
    test(
      'CLI-OP-016: should add a due date to "invoice", and a member records and reads it back',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: An app with invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: A due date is added to "invoice": singular, lower case
          const run = await runOp(root, 'add_field', {
            entity: 'invoice',
            name: 'Due date',
            kind: 'date',
          })

          // THEN: Done, naming the detail and the kind of thing it went on
          expect(run.result.status).toBe('done')
          expect(run.result.changed).toEqual(
            expect.arrayContaining([expect.objectContaining({ kind: 'field', name: 'Due date' })])
          )

          // AND: The app starts with it, and a member records an invoice with a
          //      due date and reads it back
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-042', amount: 640, due_date: '2027-01-15' } },
          })
          expect(created.status()).toBe(201)
          const id = String(((await created.json()) as { id: number | string }).id)
          const read = await request.get(`/api/tables/invoices/records/${id}`)
          const fields = ((await read.json()) as { fields: Record<string, unknown> }).fields
          expect(String(fields.due_date)).toMatch(/^2027-01-15/)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-017: should refuse a misspelt kind of thing, offering the name most likely meant',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: An app with invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The detail is added to "Invoces"
          const run = await runOp(root, 'add_field', {
            entity: 'Invoces',
            name: 'Due date',
            kind: 'date',
          })

          // THEN: Refused, with "Invoices" first among the suggestions
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions?.[0]).toBe('Invoices')
          expect(run.result.summary).toContain('Invoces')

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-018: should answer done with nothing changed when the same detail is added again',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Clients that already have an email
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: A model, unsure its call went through, adds the email again
          const retry = await runOp(root, 'add_field', {
            entity: 'Clients',
            name: 'Email',
            kind: 'email',
          })

          // THEN: Done, with nothing changed, and the file keeps its bytes
          expect(retry.exitCode).toBe(0)
          expect(retry.result.status).toBe('done')
          expect(retry.result.changed).toEqual([])
          expect(await readConfig(root)).toBe(BASE_YAML)

          // AND: CONTROL: a detail the clients do not have IS written, so the
          //      untouched file above is a decision, not an operation that never writes
          const phone = await runOp(root, 'add_field', {
            entity: 'Clients',
            name: 'Phone',
            kind: 'phone',
          })
          expect(phone.result.changed?.length).toBe(1)
          expect(await readConfig(root)).not.toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-019: should refuse a detail the app already has as another kind, naming the kind it has',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Invoices whose amount is money
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: "Amount" is added to invoices as a plain number
          const run = await runOp(root, 'add_field', {
            entity: 'Invoices',
            name: 'Amount',
            kind: 'number',
          })

          // THEN: Refused as already there, saying it is money
          expect(run.exitCode).toBe(1)
          expect(run.result.reason).toBe('already-exists')
          expect(run.result.summary).toContain('money')

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-036: should add a person detail as text in an app without sign-in, saying so and why, and change nothing when asked again',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, in an app nobody signs in to
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: The sound engineer who runs each booking is added as a person,
          //       the way a small model reads "which engineer"
          const run = await runOp(root, 'add_field', {
            entity: 'bookings',
            name: 'Engineer',
            kind: 'person',
          })

          // THEN: Done in that one call, with no second call for the model to make
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')

          // AND: The engineer is a line of text on every booking, and sign-in
          //      was not turned on to make it a person
          const app = await appOf(root)
          const engineer = app.tables?.[0]?.fields.find((field) => field.name === 'engineer')
          expect(engineer?.type).toBe('single-line-text')
          expect(app.auth).toBeUndefined()

          // AND: The summary says what was made instead and why, in the person's words
          expect(run.result.summary).toContain(
            'Added Engineer to Bookings as a text detail: nobody signs in to this app'
          )
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The same call again, as a model unsure of its answer makes it,
          //      answers done and leaves the file as it was
          const written = await readConfig(root)
          const again = await runOp(root, 'add_field', {
            entity: 'bookings',
            name: 'Engineer',
            kind: 'person',
          })
          expect(again.result.status).toBe('done')
          expect(await readConfig(root)).toBe(written)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-044: should add a detail asked as required to invoices already there as optional, saying why',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: An app with invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: A required purchase order is added to the invoices
          const run = await runOp(root, 'add_field', {
            entity: 'Invoices',
            name: 'Purchase order',
            kind: 'text',
            required: true,
          })

          // THEN: Done, the detail written as optional
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')
          const invoices = (await appOf(root)).tables?.find((table) => table.name === 'invoices')
          const purchaseOrder = invoices?.fields.find((field) => field.name === 'purchase_order')
          expect(purchaseOrder?.type).toBe('single-line-text')
          expect(purchaseOrder?.required).not.toBe(true)

          // AND: The summary says it is optional and why, so the person's rule is not
          //      silently dropped
          expect(run.result.summary).toContain('Purchase order')
          expect(run.result.summary).toMatch(/optional/i)
          expect(run.result.summary).toMatch(/already recorded/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The app starts, and a member records an invoice without a purchase order
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-043', amount: 1280, status: 'Sent' } },
          })
          expect(created.status()).toBe(201)

          // AND: POSITIVE CONTROL: the purchase order is a detail the member can record
          const withOrder = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-044', amount: 310, purchase_order: 'PO-7781' } },
          })
          expect(withOrder.status()).toBe(201)
          const fields = await fieldsOf(
            await request.get(`/api/tables/invoices/records/${await idOf(withOrder)}`)
          )
          expect(fields.purchase_order).toBe('PO-7781')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-051: should answer a link to a kind of thing nothing in the app resembles with the same detail as text',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, and no engineers anywhere in the app
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: A sound engineer detail linking to "Engineers" is added to bookings
          const run = await runOp(root, 'add_field', {
            entity: 'Bookings',
            name: 'Sound engineer',
            kind: 'link',
            linksTo: 'Engineers',
          })

          // THEN: Refused, nothing written; the answer names what is missing and shows the
          //       plain call instead: the same detail, as text
          expect(run.exitCode).toBe(1)
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.summary).toContain('Engineers')
          expect(run.result.summary).toMatch(/"entity":\s*"Bookings"/)
          expect(run.result.summary).toMatch(/"name":\s*"Sound engineer"/)
          expect(run.result.summary).toMatch(/"kind":\s*"text"/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // AND: POSITIVE CONTROL: the call it shows is done, as a text detail of bookings
          const asText = await runOp(root, 'add_field', {
            entity: 'Bookings',
            name: 'Sound engineer',
            kind: 'text',
          })
          expect(asText.result.status).toBe('done')
          const bookings = (await appOf(root)).tables?.find((table) => table.name === 'bookings')
          expect(bookings?.fields.find((field) => field.name === 'sound_engineer')?.type).toBe(
            'single-line-text'
          )
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('set_access: say who may see a detail', () => {
    test(
      'CLI-OP-020: should keep the salary from members once only admins may see it, and show it to an admin',
      { tag: ['@spec', '@domain:ai'] },
      async ({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        request,
      }) => {
        // GIVEN: Employees with a salary every signed-in member can read today
        const root = await makeProject(PEOPLE_YAML)
        try {
          // WHEN: The owner says "only admins can see salaries"
          const run = await runOp(root, 'set_access', {
            entity: 'Employees',
            field: 'Salary',
            can: 'see',
            who: 'roles',
            roles: ['admin'],
          })
          expect(run.result.status).toBe('done')

          // AND: The app runs with the rule, and an admin records an employee
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedAdmin()
          const created = await request.post('/api/tables/employees/records', {
            data: {
              fields: { full_name: 'Inès Moreau', job_title: 'Art director', salary: 52_000 },
            },
          })
          expect(created.status()).toBe(201)
          const id = String(((await created.json()) as { id: number | string }).id)

          // THEN: The admin reads the salary
          const asAdmin = await request.get(`/api/tables/employees/records/${id}`)
          const adminFields = ((await asAdmin.json()) as { fields: Record<string, unknown> }).fields
          expect(Number(adminFields.salary)).toBe(52_000)

          // AND: A member reads the same employee without it
          await createAuthenticatedMember()
          const asMember = await request.get(`/api/tables/employees/records/${id}`)
          expect(asMember.status()).toBe(200)
          const memberFields = ((await asMember.json()) as { fields: Record<string, unknown> })
            .fields
          expect(memberFields.full_name).toBe('Inès Moreau')
          expect(memberFields).not.toHaveProperty('salary')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-021: should refuse a role the app does not have, offering the roles it has',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: An app with the built-in roles only
        const root = await makeProject(PEOPLE_YAML)
        try {
          // WHEN: The salary is given to "managers", a role the app does not have
          const run = await runOp(root, 'set_access', {
            entity: 'Employees',
            field: 'Salary',
            can: 'see',
            who: 'roles',
            roles: ['managers'],
          })

          // THEN: Refused, offering the roles the app has, and no role is created
          expect(run.exitCode).toBe(1)
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions).toEqual(expect.arrayContaining(['admin', 'member']))
          expect(await readConfig(root)).toBe(PEOPLE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-022: should refuse a rule asking who may add or delete one detail',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Employees with a salary
        const root = await makeProject(PEOPLE_YAML)
        try {
          // WHEN: A model asks who may delete the salary detail
          const run = await runOp(root, 'set_access', {
            entity: 'Employees',
            field: 'Salary',
            can: 'delete',
            who: 'roles',
            roles: ['admin'],
          })

          // THEN: Refused as invalid, saying a detail can only be seen or changed
          expect(run.exitCode).toBe(1)
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toMatch(/\bsee/i)
          expect(run.result.summary).toMatch(/\bchange/i)
          expect(await readConfig(root)).toBe(PEOPLE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-038: should turn sign-in on for a rule for admins in an app without sign-in, and still refuse a role the app does not have',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, in an app nobody signs in to
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: The owner says a role the app does not have, managers, may see the bookings
          const manager = await runOp(root, 'set_access', {
            entity: 'Bookings',
            can: 'see',
            who: 'roles',
            roles: ['manager'],
          })

          // THEN: Refused, naming the roles the app would have, and nothing written:
          //       a rule never creates a role, and sign-in is not turned on for it
          expect(manager.result.status).toBe('refused')
          expect(manager.result.reason).toBe('unknown-name')
          expect(manager.result.suggestions).toEqual(
            expect.arrayContaining(['admin', 'member', 'viewer'])
          )
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // WHEN: The owner says only admins may see the bookings
          const run = await runOp(root, 'set_access', {
            entity: 'Bookings',
            can: 'see',
            who: 'roles',
            roles: ['admin'],
          })

          // THEN: Done in that one call, never held for consent
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')

          // AND: Sign-in is on, with email and password, and nobody signs up by themselves
          const app = await appOf(root)
          expect(app.auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
          expect(app.auth?.allowSignUp === true).toBe(false)

          // AND: The rule keeps the bookings for admins
          const bookings = app.tables?.find((table) => table.name === 'bookings')
          expect(bookings?.permissions?.read).toEqual(['admin'])

          // AND: The summary says sign-in is now on, never that nobody signs in
          expect(run.result.summary).toMatch(/sign-in is now on/i)
          expect(run.result.summary).not.toContain('Nobody signs in to this app')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-039: should turn sign-in on for a rule for signed-in people in an app without sign-in, without asking for consent',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, in an app nobody signs in to
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: The owner says only signed-in people may see the bookings
          const run = await runOp(root, 'set_access', {
            entity: 'Bookings',
            can: 'see',
            who: 'signed-in',
          })

          // THEN: Done, never held: nobody can sign up by themselves, so this opens nothing
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')
          expect(run.result.losses).toBeUndefined()

          // AND: Sign-in is on and the rule is written
          const app = await appOf(root)
          expect(app.auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
          expect(app.auth?.allowSignUp === true).toBe(false)
          expect(app.tables?.[0]?.permissions?.read).toBe('authenticated')

          // AND: The summary says only accounts the owner makes can open them
          expect(run.result.summary).toMatch(/sign-in is now on/i)
          expect(run.result.summary).toMatch(/accounts/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('add_page: ask for a page and open it', () => {
    test(
      'CLI-OP-023: should add a list page that shows a signed-in member the records',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Clients and invoices, and no page for the clients
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner asks for a page with all the clients
          const run = await runOp(root, 'add_page', { pattern: 'list', entity: 'Clients' })

          // THEN: Done, with the page to open
          expect(run.result.status).toBe('done')
          const showMe = run.result.showMe ?? ''
          expect(showMe).toMatch(/^\//)

          // AND: A member with two clients on record opens that page and sees both
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          for (const company of ['Maison Verte', 'Studio Brume']) {
            const created = await request.post('/api/tables/clients/records', {
              data: { fields: { company } },
            })
            expect(created.status()).toBe(201)
          }
          await page.goto(showMe)
          await expect(page.getByText('Maison Verte')).toBeVisible()
          await expect(page.getByText('Studio Brume')).toBeVisible()
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-024: should add a public form a visitor sends an enquiry through, which an admin then reads',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedAdmin, request }) => {
        // GIVEN: Enquiries, with no page and no rule letting a visitor add one
        const root = await makeProject(ENQUIRIES_YAML)
        try {
          // WHEN: The owner asks for "a form people can fill in to contact us"
          const run = await runOp(root, 'add_page', {
            pattern: 'form',
            entity: 'Enquiries',
            who: 'anyone',
          })
          expect(run.result.status).toBe('done')
          const showMe = run.result.showMe ?? ''

          // AND: A visitor who is not signed in opens it and sends an enquiry
          await startServerWithSchema(await appOf(root))
          await page.goto(showMe)
          await page.getByLabel('Full name').fill('Camille Durand')
          await page.getByLabel('Email').fill('camille.durand@exemple.example')
          await page
            .getByLabel('Message')
            .fill('Bonjour, we are opening a bakery in Lyon and need a logo and a menu.')
          await page.getByRole('button', { name: /send|submit/i }).click()

          // THEN: An admin reads the enquiry the visitor sent
          await createAuthenticatedAdmin()
          await expect(async () => {
            const listed = await request.get('/api/tables/enquiries/records')
            expect(listed.status()).toBe(200)
            const body = (await listed.json()) as {
              records: ReadonlyArray<{ fields: Record<string, unknown> }>
            }
            expect(body.records.map((record) => record.fields.full_name)).toContain(
              'Camille Durand'
            )
          }).toPass({ timeout: 10_000 })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-025: should refuse a board of a kind of thing with no choice detail, saying one is needed first',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Clients, which have no choice detail to make columns from
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: A board of the clients is asked for
          const run = await runOp(root, 'add_page', { pattern: 'board', entity: 'Clients' })

          // THEN: Refused, saying what is missing first
          expect(run.exitCode).toBe(1)
          expect(run.result.reason).toBe('missing-prerequisite')
          expect(run.result.summary).toMatch(/choice/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-033: should give the form of a French app its button in French, which a visitor sends',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedAdmin, request }) => {
        // GIVEN: Enquiries in an app whose language is French
        const root = await makeProject(FRENCH_ENQUIRIES_YAML)
        try {
          // WHEN: The owner asks for "un formulaire pour nous contacter", open to anyone
          const run = await runOp(root, 'add_page', {
            pattern: 'form',
            entity: 'Demandes',
            who: 'anyone',
          })
          expect(run.result.status).toBe('done')

          // THEN: A visitor who opens it reads its button in French
          await startServerWithSchema(await appOf(root))
          await page.goto(run.result.showMe ?? '')
          const send = page.getByRole('button', { name: 'Envoyer' })
          await expect(send).toBeVisible()

          // AND: No English word was written onto it
          await expect(page.getByRole('button', { name: /^(send|submit)$/i })).toHaveCount(0)

          // AND: The visitor sends an enquiry through it, which an admin then reads
          await page.getByLabel('Nom complet').fill('Camille Durand')
          await page.getByLabel('E-mail').fill('camille.durand@exemple.example')
          await page
            .getByLabel('Message')
            .fill('Bonjour, nous ouvrons une boulangerie à Lyon et cherchons un logo.')
          await send.click()
          await createAuthenticatedAdmin()
          await expect(async () => {
            const listed = await request.get('/api/tables/demandes/records')
            expect(listed.status()).toBe(200)
            const body = (await listed.json()) as {
              records: ReadonlyArray<{ fields: Record<string, unknown> }>
            }
            expect(body.records.map((record) => record.fields.nom_complet)).toContain(
              'Camille Durand'
            )
          }).toPass({ timeout: 10_000 })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-040: should make a page for signed-in people in an app without sign-in in one call, turning sign-in on',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, in an app nobody signs in to
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: A list page of the bookings is asked for, without saying who it is for
          const run = await runOp(root, 'add_page', { pattern: 'list', entity: 'Bookings' })

          // THEN: Done in that one call, with the page to open
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('done')
          expect(run.result.showMe).toBe('/bookings')

          // AND: Sign-in is on, nobody signs up by themselves, and the page is for
          //      signed-in people only
          const app = await appOf(root)
          expect(app.auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
          expect(app.auth?.allowSignUp === true).toBe(false)
          const bookingsPage = app.pages?.find((candidate) => candidate.path === '/bookings')
          expect(bookingsPage?.access).toMatchObject({ require: 'authenticated' })

          // AND: The bookings were not opened to visitors on the way
          expect(app.tables?.[0]?.permissions?.read).not.toBe('all')

          // AND: The summary says sign-in is on and that the owner makes their own
          //      account the first time the app opens, never a question about visitors
          expect(run.result.summary).toMatch(/sign-in is now on/i)
          expect(run.result.summary).toMatch(/your own account|their own account/i)
          expect(run.result.summary).not.toMatch(/every visitor/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: POSITIVE CONTROL: in another app nobody signs in to, a page the person
          //      says is for anyone is still a public page, and sign-in stays off
          const publicRoot = await makeProject(NO_SIGN_IN_YAML)
          try {
            const anyone = await runOp(publicRoot, 'add_page', {
              pattern: 'list',
              entity: 'Bookings',
              who: 'anyone',
            })
            expect(anyone.result.status).toBe('done')
            expect(anyone.result.summary).toContain('visitors included')
            expect((await appOf(publicRoot)).auth).toBeUndefined()
          } finally {
            await rm(publicRoot, { recursive: true, force: true })
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('rename_label: rename without touching the data', () => {
    test(
      'CLI-OP-026: should rename clients to customers, found by the new word, with the stored name unchanged',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Clients and invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner says "we say customers, not clients"
          const run = await runOp(root, 'rename_label', { from: 'Clients', to: 'Customers' })
          expect(run.result.status).toBe('done')

          // THEN: The app finds them as customers
          const found = await runOp(root, 'where_is', { query: 'customers' })
          expect(found.result.status).toBe('found')
          expect(found.result.places).toEqual(
            expect.arrayContaining([expect.objectContaining({ kind: 'entity', name: 'Customers' })])
          )

          // AND: Their stored name, which their data is kept under, is unchanged
          expect(await readConfig(root)).toContain('    name: clients\n')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-027: should refuse renaming a name two kinds of thing share until told which, then rename only that one',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Projects and invoices that both have a Status
        const root = await makeProject(PROJECTS_YAML)
        try {
          // WHEN: "Status" is renamed "Stage" without saying which
          const ambiguous = await runOp(root, 'rename_label', { from: 'Status', to: 'Stage' })

          // THEN: Refused, naming both
          expect(ambiguous.exitCode).toBe(1)
          expect(ambiguous.result.reason).toBe('ambiguous-name')
          const named = (ambiguous.result.suggestions ?? []).join(' | ')
          expect(named).toContain('Projects')
          expect(named).toContain('Invoices')
          expect(await readConfig(root)).toBe(PROJECTS_YAML)

          // WHEN: It is renamed in projects only
          const projectsOnly = await runOp(root, 'rename_label', {
            from: 'Status',
            to: 'Stage',
            in: 'Projects',
          })
          expect(projectsOnly.result.status).toBe('done')

          // THEN: Projects have a Stage, and invoices still have a Status
          const stage = await runOp(root, 'where_is', { query: 'stage' })
          expect(stage.result.places).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ kind: 'field', name: 'Stage', entity: 'Projects' }),
            ])
          )
          const status = await runOp(root, 'where_is', { query: 'status' })
          const statusPlaces = (status.result.places ?? []).filter(
            (place) => place.kind === 'field'
          )
          expect(statusPlaces.map((place) => place.entity)).toEqual(['Invoices'])
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      "CLI-OP-034: should show a member opening the page the due date's new name once both details are renamed, and the owner's own wording kept",
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Invoices whose page shows "Due date" under its label, and the
        //        amount under the owner's own words, "Total incl. VAT"
        const root = await makeProject(OWN_WORDING_YAML)
        try {
          // WHEN: The owner says "we call it payment due" and "call the amount the price"
          const dueDate = await runOp(root, 'rename_label', { from: 'Due date', to: 'Payment due' })
          const amount = await runOp(root, 'rename_label', { from: 'Amount', to: 'Price' })
          expect(dueDate.result.status).toBe('done')
          expect(amount.result.status).toBe('done')

          // AND: A member with one invoice on record opens the invoices page
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const created = await request.post('/api/tables/invoices/records', {
            data: { fields: { reference: 'F-2026-031', amount: 1800, due_date: '2026-12-31' } },
          })
          expect(created.status()).toBe(201)
          await page.goto('/invoices')
          await expect(page.getByText('F-2026-031')).toBeVisible()

          // THEN: The due date's column says the new word, never the old one
          await expect(page.getByRole('columnheader', { name: 'Payment due' })).toBeVisible()
          await expect(page.getByRole('columnheader', { name: 'Due date' })).toHaveCount(0)

          // AND: The heading the owner worded is theirs and stays
          await expect(page.getByRole('columnheader', { name: 'Total incl. VAT' })).toBeVisible()
          await expect(page.getByRole('columnheader', { name: 'Price' })).toHaveCount(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-035: should rename the clients customers and show a member the columns headed Customer and Customer reference',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Invoices linked to their client, the invoices page heading the
        //        link "Client" and the client's reference "Client reference"
        const root = await makeProject(CLIENT_LINK_YAML)
        try {
          // WHEN: The owner says "we never say clients, we say customers"
          const renamed = await runOp(root, 'rename_label', { from: 'Clients', to: 'Customers' })

          // THEN: It is done: the kind of thing, not refused as ambiguous with
          //       the link that repeats its name
          expect(renamed.result.status).toBe('done')

          // AND: Nothing stored moved
          const app = await appOf(root)
          expect(app.tables?.map((table) => table.name)).toEqual(['clients', 'invoices'])

          // AND: A member with one invoice for one client opens the invoices page
          await startServerWithSchema(app)
          await createAuthenticatedMember()
          const client = await request.post('/api/tables/clients/records', {
            data: { fields: { company: 'Maison Ferrand' } },
          })
          expect(client.status()).toBe(201)
          const clientId = ((await client.json()) as { id: string | number }).id
          const invoice = await request.post('/api/tables/invoices/records', {
            data: {
              fields: {
                reference: 'F-2026-044',
                amount: 2400,
                client: clientId,
                client_reference: 'MF-PO-118',
              },
            },
          })
          expect(invoice.status()).toBe(201)
          await page.goto('/invoices')
          await expect(page.getByText('F-2026-044')).toBeVisible()

          // THEN: The link column is headed with the new word, never the old one
          await expect(
            page.getByRole('columnheader', { name: 'Customer', exact: true })
          ).toBeVisible()
          await expect(page.getByRole('columnheader', { name: 'Client', exact: true })).toHaveCount(
            0
          )

          // AND: The heading that says the word among others follows too
          await expect(
            page.getByRole('columnheader', { name: 'Customer reference', exact: true })
          ).toBeVisible()
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-052: should answer a name sent with an extra word around the one the app has with the rename call that fits',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, whose room is a detail called Room
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: The room column is renamed studio, the call naming it "column room"
          const run = await runOp(root, 'rename_label', { from: 'column room', to: 'studio' })

          // THEN: Refused, nothing written; Room is the suggestion and the answer shows
          //       the call that fits, so the model makes it instead of asking the person
          expect(run.exitCode).toBe(1)
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions).toEqual(['Room'])
          expect(run.result.summary).toMatch(/"from":\s*"Room"/)
          expect(run.result.summary).toMatch(/"to":\s*"studio"/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // AND: A name with no word the app has gets no call to make
          const stranger = await runOp(root, 'rename_label', {
            from: 'sound engineer',
            to: 'mixer',
          })
          expect(stranger.result.status).toBe('refused')
          expect(stranger.result.summary).not.toContain('"from"')

          // AND: POSITIVE CONTROL: the call it shows is done, the room now shown as studio
          const fitting = await runOp(root, 'rename_label', { from: 'Room', to: 'studio' })
          expect(fitting.result.status).toBe('done')
          const bookings = (await appOf(root)).tables?.find((table) => table.name === 'bookings')
          expect(bookings?.fields.find((field) => field.name === 'room')?.label).toBe('studio')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('where_is: ask where something is', () => {
    test(
      'CLI-OP-028: should find the due date, the invoices it belongs to and the page that shows it, changing nothing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Invoices with a due date shown on the invoices page
        const root = await makeProject(DUE_DATE_YAML)
        try {
          // WHEN: The owner asks "where are the due dates?"
          const run = await runOp(root, 'where_is', { query: 'due date' })

          // THEN: Found: the detail, its kind of thing, and the page to open
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('found')
          expect(run.result.places).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                kind: 'field',
                name: 'Due date',
                entity: 'Invoices',
                showMe: '/invoices',
              }),
            ])
          )
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(DUE_DATE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-029: should offer the name most likely meant for a misspelt search',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Clients and invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: The owner looks for "invocies"
          const run = await runOp(root, 'where_is', { query: 'invocies' })

          // THEN: Nothing by that name, and "Invoices" offered first
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions?.[0]).toBe('Invoices')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-042: should answer a search for something not in the app yet as an empty search saying how it is added, not a refusal',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio's bookings, with a client, a room and nothing about engineers
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: A model looks for "sound engineer" before adding it
          const run = await runOp(root, 'where_is', { query: 'sound engineer' })

          // THEN: A search with no places, not a refusal
          expect(run.exitCode).toBe(0)
          expect(run.result.status).toBe('found')
          expect(run.result.reason).toBeUndefined()
          expect(run.result.places ?? []).toEqual([])

          // AND: The summary says it is not in the app yet and how it is added
          expect(run.result.summary).toContain('sound engineer')
          expect(run.result.summary).toMatch(/yet/i)
          expect(run.result.summary).toMatch(/as a detail/i)
          expect(run.result.summary).toMatch(/kind of thing/i)
          expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)

          // AND: POSITIVE CONTROL: a detail the app has is still found with its place
          const room = await runOp(root, 'where_is', { query: 'room' })
          expect(room.result.status).toBe('found')
          expect(room.result.places?.length ?? 0).toBeGreaterThan(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-048: should answer a search for something new with the kinds of thing the app has and one way to record it',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: A studio that tracks bookings, and a design studio that tracks clients and invoices
        const studio = await makeProject(NO_SIGN_IN_YAML)
        const atelier = await makeProject(BASE_YAML)
        try {
          // WHEN: A model looks for "sound engineer" in each, which neither has nor resembles
          const inStudio = await runOp(studio, 'where_is', { query: 'sound engineer' })
          const inAtelier = await runOp(atelier, 'where_is', { query: 'sound engineer' })

          // THEN: A search with no places, naming every kind of thing the app has, so the
          //       model need not search other words
          for (const run of [inStudio, inAtelier]) {
            expect(run.result.status).toBe('found')
            expect(run.result.places ?? []).toEqual([])
          }
          expect(inStudio.result.summary).toContain('Bookings')
          expect(inAtelier.result.summary).toContain('Clients')
          expect(inAtelier.result.summary).toContain('Invoices')

          // AND: One way to record it, a detail added with add_field, a name being text,
          //       and no second way to choose between
          for (const run of [inStudio, inAtelier]) {
            expect(run.result.summary).toContain('add_field')
            expect(run.result.summary).toMatch(/a name is text/i)
            expect(run.result.summary).not.toMatch(/of its own/i)
            expect(run.result.summary).not.toMatch(/\bor\b/i)
            expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          }

          // AND: Nothing was written
          expect(await readConfig(studio)).toBe(NO_SIGN_IN_YAML)
          expect(await readConfig(atelier)).toBe(BASE_YAML)
        } finally {
          await rm(studio, { recursive: true, force: true })
          await rm(atelier, { recursive: true, force: true })
        }
      }
    )
  })

  // ==========================================================================
  // A first app in one call, automations and figures (DEC-1918)
  // ==========================================================================

  test.describe('a first app in one call: each kind of thing comes with its page', () => {
    test(
      'CLI-OP-053: should give each kind of thing added to an app with sign-in its own list page, which a member opens',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: An app people sign in to, tracking nothing yet
        const root = await makeProject(EMPTY_YAML)
        try {
          // WHEN: The owner describes the business, and the assistant adds it in one call
          const run = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Clients',
                fields: [
                  { name: 'Company', kind: 'text', required: true },
                  { name: 'Email', kind: 'email' },
                ],
              },
              {
                name: 'Invoices',
                fields: [
                  { name: 'Reference', kind: 'text', required: true },
                  { name: 'Amount', kind: 'money' },
                  { name: 'Client', kind: 'link', linksTo: 'Clients' },
                ],
              },
            ],
          })

          // THEN: Done, naming a page for each kind of thing, and offering the first
          expect(run.result.status).toBe('done')
          const pages = (run.result.changed ?? []).filter((part) => part.kind === 'page')
          expect(pages.map((part) => part.name)).toEqual(
            expect.arrayContaining(['Clients', 'Invoices'])
          )
          const invoicesPage = String(pages.find((part) => part.name === 'Invoices')?.showMe ?? '')
          expect(invoicesPage).toMatch(/^\//)
          expect(pages.map((part) => part.showMe)).toContain(run.result.showMe)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: The app starts, and a member who records an invoice sees it on its page
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const client = await request.post('/api/tables/clients/records', {
            data: { fields: { company: 'Maison Verte' } },
          })
          expect(client.status()).toBe(201)
          const invoice = await request.post('/api/tables/invoices/records', {
            data: {
              fields: { reference: 'F-2026-041', amount: 1850, client: Number(await idOf(client)) },
            },
          })
          expect(invoice.status()).toBe(201)
          await page.goto(invoicesPage)
          await expect(page.getByText('F-2026-041')).toBeVisible()

          // AND: The page is for signed-in people: a visitor does not see the invoice
          await page.context().clearCookies()
          await page.goto(invoicesPage)
          await expect(page.getByText('F-2026-041')).toHaveCount(0)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-054: should add no page in an app nobody signs in to, and say why',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Bookings in an app nobody signs in to, with no page
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          // WHEN: Rooms are added
          const run = await runOp(root, 'add_entities', {
            entities: [{ name: 'Rooms', fields: [{ name: 'Name', kind: 'text', required: true }] }],
          })

          // THEN: Done, with the rooms (the positive control) and no page
          expect(run.result.status).toBe('done')
          const changed = run.result.changed ?? []
          expect(changed).toEqual(
            expect.arrayContaining([expect.objectContaining({ kind: 'entity', name: 'Rooms' })])
          )
          expect(changed.filter((part) => part.kind === 'page')).toEqual([])
          expect(run.result.showMe).toBeUndefined()

          // AND: The file holds the rooms and still no page, which would show them to every visitor
          const app = await appOf(root)
          expect((app.tables ?? []).map((table) => table.name)).toContain('rooms')
          expect(app.pages ?? []).toEqual([])

          // AND: The summary says nobody signs in
          expect(run.result.summary).toMatch(/nobody signs in/i)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('add_automation: have the app do one thing by itself', () => {
    test(
      'CLI-OP-055: should email the customer each time an order is added, quoting its reference',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request, mailpit }) => {
        // GIVEN: Orders with the customer's email
        const root = await makeProject(ORDERS_YAML)
        try {
          // WHEN: The owner says "email the customer when an order comes in"
          const run = await runOp(root, 'add_automation', {
            name: 'Thank the customer',
            entity: 'Orders',
            when: 'added',
            do: 'email',
            to: 'Customer email',
            subject: 'Your order {Reference}',
            message: 'Thank you: we have your order of {Amount}.',
          })

          // THEN: Done, naming the automation as the owner said it
          expect(run.result.status).toBe('done')
          expect(run.result.changed).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ kind: 'automation', name: 'Thank the customer' }),
            ])
          )
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          const validated = await captureCliCommand('validate', [configOf(root)])
          expect(validated.exitCode, validated.stderr).toBe(0)

          // AND: When a member records an order, the customer receives the email
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const customer = mailpit.email('camille')
          const order = await request.post('/api/tables/orders/records', {
            data: { fields: { reference: 'CMD-2026-118', customer_email: customer, amount: 64 } },
          })
          expect(order.status()).toBe(201)
          const email = await mailpit.waitForEmail((sent) => sent.To[0]?.Address === customer)
          expect(email.Subject).toContain('CMD-2026-118')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-056: should stamp today on a task that becomes Done, and leave a task set to Doing alone',
      { tag: ['@spec', '@domain:ai'] },
      async ({ startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Tasks with a status and a completion date
        const root = await makeProject(TASKS_YAML)
        try {
          // WHEN: The owner says "stamp the date when a task is done"
          const run = await runOp(root, 'add_automation', {
            name: 'Stamp the completion date',
            entity: 'Tasks',
            when: 'changed',
            if: [{ detail: 'Status', is: 'equal-to', value: 'Done' }],
            do: 'set',
            set: { detail: 'Completed on', value: 'today' },
          })
          expect(run.result.status).toBe('done')

          // AND: The app starts, and a member has two tasks to do
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          const ids: string[] = []
          for (const title of ['Print the proofs', 'Book the photographer']) {
            const created = await request.post('/api/tables/tasks/records', {
              data: { fields: { title, status: 'To do' } },
            })
            expect(created.status()).toBe(201)
            ids.push(await idOf(created))
          }
          const [proofs, photographer] = ids

          // WHEN: One becomes Done and the other Doing
          const done = await request.patch(`/api/tables/tasks/records/${proofs}`, {
            data: { fields: { status: 'Done' } },
          })
          expect(done.status()).toBe(200)
          const doing = await request.patch(`/api/tables/tasks/records/${photographer}`, {
            data: { fields: { status: 'Doing' } },
          })
          expect(doing.status()).toBe(200)

          // THEN: The task that is Done reads back today's date
          const now = new Date()
          const today = [
            now.toISOString().slice(0, 10),
            now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }),
          ]
          await expect
            .poll(async () =>
              String(
                (await fieldsOf(await request.get(`/api/tables/tasks/records/${proofs}`)))
                  .completed_on ?? ''
              ).slice(0, 10)
            )
            .toMatch(new RegExp(`^(${today.join('|')})$`))

          // AND: The task set to Doing has no completion date
          const photographerFields = await fieldsOf(
            await request.get(`/api/tables/tasks/records/${photographer}`)
          )
          expect(photographerFields.status).toBe('Doing')
          expect(photographerFields.completed_on ?? null).toBeNull()
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-057: should email each weekday the client of an overdue invoice and never the client who paid',
      { tag: ['@spec', '@domain:ai'] },
      async ({ mailpit }) => {
        // GIVEN: Invoices, one sent and overdue, one paid, on the app's own database
        const root = await makeProject(INVOICES_DUE_YAML)
        const late = mailpit.email('maison-verte')
        const paid = mailpit.email('studio-brume')
        try {
          await mkdir(join(root, 'seed'))
          await mkdir(join(root, '.sovrium'))
          await writeFile(
            join(root, 'seed', 'invoices.yaml'),
            [
              'records:',
              '  - key: f-2026-041',
              '    fields: { number: F-2026-041, client_email: ' +
                late +
                ', due_on: 2026-01-15, status: Sent }',
              '  - key: f-2026-042',
              '    fields: { number: F-2026-042, client_email: ' +
                paid +
                ', due_on: 2026-01-20, status: Paid }',
              '',
            ].join('\n'),
            'utf-8'
          )
          const env = {
            DATABASE_URL: `file:${join(root, 'database.db')}`,
            SOVRIUM_DATA_DIR: join(root, '.sovrium'),
            AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
            ...mailpit.getSmtpEnv('noreply@sovrium.com'),
          }

          // WHEN: The owner says "every weekday at 9, chase the clients whose invoice is overdue"
          const run = await runOp(root, 'add_automation', {
            name: 'Remind late payers',
            entity: 'Invoices',
            when: 'schedule',
            schedule: 'every weekday at 9:00',
            if: [
              { detail: 'Status', is: 'equal-to', value: 'Sent' },
              { detail: 'Due on', is: 'before', value: 'today' },
            ],
            do: 'email',
            to: 'Client email',
            subject: 'Invoice {Number} is overdue',
            message: 'It was due on {Due on}.',
          })

          // THEN: Done
          expect(run.result.status).toBe('done')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: Tested once on that data, it emails the overdue client only
          const seeded = await captureCliCommand('seed', [configOf(root)], { env })
          expect(seeded.exitCode, seeded.stderr).toBe(0)
          const input = join(root, 'run.json')
          await writeFile(input, JSON.stringify({ trigger: {} }), 'utf-8')
          const tested = await captureCliCommand(
            'automations',
            ['test', 'remind-late-payers', configOf(root), '--input', input],
            { env, timeout: 90_000 }
          )
          expect(tested.exitCode, `${tested.stdout}\n${tested.stderr}`).toBe(0)
          const email = await mailpit.waitForEmail((sent) => sent.To[0]?.Address === late)
          expect(email.Subject).toContain('F-2026-041')
          expect(
            (await mailpit.getEmails()).filter((sent) => sent.To[0]?.Address === paid)
          ).toEqual([])
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-058: should refuse an email on a schedule that does not say which records, showing a call that does',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Invoices
        const root = await makeProject(INVOICES_DUE_YAML)
        try {
          // WHEN: "Every weekday at 9, email the clients", with no word on which invoices
          const reminder = {
            name: 'Remind late payers',
            entity: 'Invoices',
            when: 'schedule',
            schedule: 'every weekday at 9:00',
            do: 'email',
            to: 'Client email',
            subject: 'Invoice {Number}',
            message: 'A word about your invoice.',
          }
          const run = await runOp(root, 'add_automation', reminder)

          // THEN: Refused, nothing written, and the summary shows a call that says which records
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          expect(await readConfig(root)).toBe(INVOICES_DUE_YAML)
          expect(run.result.summary).toMatch(/"if"/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: That call, with which invoices, is done
          const fixed = await runOp(root, 'add_automation', {
            ...reminder,
            if: [{ detail: 'Status', is: 'equal-to', value: 'Sent' }],
          })
          expect(fixed.result.status).toBe('done')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-059: should refuse a schedule the app cannot read, quoting one it can',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Invoices
        const root = await makeProject(INVOICES_DUE_YAML)
        try {
          // WHEN: The reminder is asked for "every other day"
          const run = await runOp(root, 'add_automation', {
            name: 'Remind late payers',
            entity: 'Invoices',
            when: 'schedule',
            schedule: 'every other day',
            if: [{ detail: 'Status', is: 'equal-to', value: 'Sent' }],
            do: 'email',
            to: 'Client email',
            subject: 'Invoice {Number} is overdue',
            message: 'A word about your invoice.',
          })

          // THEN: Refused, nothing written, the summary naming the words and quoting a schedule that works
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          expect(await readConfig(root)).toBe(INVOICES_DUE_YAML)
          expect(run.result.summary).toContain('every other day')
          expect(run.result.summary).toMatch(/every weekday at 9:30am|every 15 minutes/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-060: should refuse an email whose subject quotes "{Refrence}" as an unknown name, with Reference as the suggestion, writing nothing',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Orders with a reference
        const root = await makeProject(ORDERS_YAML)
        try {
          // WHEN: The subject quotes "{Refrence}", a typo
          const run = await runOp(root, 'add_automation', {
            name: 'Thank the customer',
            entity: 'Orders',
            when: 'added',
            do: 'email',
            to: 'Customer email',
            subject: 'Your order {Refrence}',
            message: 'Thank you for your order.',
          })

          // THEN: Refused as an unknown name, with Reference as the suggestion
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.suggestions).toContain('Reference')

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(ORDERS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-061: should answer the same automation twice as done with nothing changed, and refuse another under its name',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Orders, and the thank-you email just added
        const root = await makeProject(ORDERS_YAML)
        try {
          const thankYou = {
            name: 'Thank the customer',
            entity: 'Orders',
            when: 'added',
            do: 'email',
            to: 'Customer email',
            subject: 'Your order {Reference}',
            message: 'Thank you for your order.',
          }
          const first = await runOp(root, 'add_automation', thankYou)
          expect(first.result.status).toBe('done')
          const written = await readConfig(root)
          expect(written).not.toBe(ORDERS_YAML)

          // WHEN: The same call is made again, as a model retrying does
          const retry = await runOp(root, 'add_automation', thankYou)

          // THEN: Done, with nothing changed, and the file keeps its bytes
          expect(retry.result.status).toBe('done')
          expect(retry.result.changed).toEqual([])
          expect(await readConfig(root)).toBe(written)

          // WHEN: Another automation is asked for under the same name
          const other = await runOp(root, 'add_automation', {
            ...thankYou,
            subject: 'We received {Reference}',
          })

          // THEN: Refused as already there, naming it, and the file keeps its bytes
          expect(other.result.status).toBe('refused')
          expect(other.result.reason).toBe('already-exists')
          expect(other.result.summary).toContain('Thank the customer')
          expect(await readConfig(root)).toBe(written)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('add_summary: see a figure or a chart of the records', () => {
    test(
      'CLI-OP-062: should count the open deals on a new Dashboard a member opens and reads 2',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Deals, with no page yet
        const root = await makeProject(DEALS_YAML)
        try {
          // WHEN: The owner asks "how many open deals do I have?"
          const run = await runOp(root, 'add_summary', {
            entity: 'Deals',
            show: 'count',
            if: [{ detail: 'Stage', is: 'equal-to', value: 'Open' }],
            title: 'Open deals',
          })

          // THEN: Done, offering the Dashboard page it made
          expect(run.result.status).toBe('done')
          const dashboard = run.result.showMe ?? ''
          expect(dashboard).toMatch(/^\//)
          expect(run.result.changed).toEqual(
            expect.arrayContaining([expect.objectContaining({ kind: 'page', name: 'Dashboard' })])
          )

          // AND: Two deals are open and one is won
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          for (const [name, stage] of [
            ['Maison Verte rebrand', 'Open'],
            ['Studio Brume website', 'Open'],
            ['Café Lune menus', 'Won'],
          ] as const) {
            const created = await request.post('/api/tables/deals/records', {
              data: { fields: { name, stage, amount: 4200 } },
            })
            expect(created.status()).toBe(201)
          }

          // AND: The member opening the Dashboard reads the figure 2 under its title
          await page.goto(dashboard)
          const figure = page.locator('[data-component="kpi"]')
          await expect(figure).toContainText('Open deals')
          await expect(figure.locator('[data-role="kpi-value"]')).toHaveText('2')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-063: should chart the sales per month on the sales page, beside the list it already had',
      { tag: ['@spec', '@domain:ai'] },
      async ({ page, startServerWithSchema, createAuthenticatedMember, request }) => {
        // GIVEN: Shop orders, and a sales page listing them
        const root = await makeProject(SALES_YAML)
        try {
          // WHEN: The owner asks to see the sales per month on that page
          const run = await runOp(root, 'add_summary', {
            entity: 'Orders',
            show: 'total',
            of: 'Amount',
            by: 'Ordered on',
            title: 'Sales per month',
            page: 'Sales',
          })

          // THEN: Done, offering the sales page
          expect(run.result.status).toBe('done')
          expect(run.result.showMe).toBe('/sales')

          // AND: Orders over two months
          await startServerWithSchema(await appOf(root))
          await createAuthenticatedMember()
          for (const [reference, amount, orderedOn] of [
            ['CMD-2026-101', 120, '2026-10-04'],
            ['CMD-2026-102', 80, '2026-10-21'],
            ['CMD-2026-117', 64, '2026-11-09'],
          ] as const) {
            const created = await request.post('/api/tables/orders/records', {
              data: { fields: { reference, amount, ordered_on: orderedOn } },
            })
            expect(created.status()).toBe(201)
          }

          // AND: The member opening the sales page sees one bar per month
          await page.goto('/sales')
          const chart = page.locator('[data-component-type="chart"]')
          await expect(chart.locator('rect[data-bar-key]')).toHaveCount(2)

          // AND: The list the page already had is still there
          await expect(page.getByText('CMD-2026-117')).toBeVisible()
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      "CLI-OP-064: should refuse a total of the deals' name, naming the details that can be totalled, writing nothing",
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Deals, whose only money detail is Amount
        const root = await makeProject(DEALS_YAML)
        try {
          // WHEN: A total of their name is asked for
          const run = await runOp(root, 'add_summary', {
            entity: 'Deals',
            show: 'total',
            of: 'Name',
          })

          // THEN: Refused, naming Amount, the detail that can be totalled
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('invalid-arguments')
          expect(run.result.summary).toContain('Amount')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: Nothing was written
          expect(await readConfig(root)).toBe(DEALS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-OP-065: should refuse a summary with no page in an app nobody signs in to, showing the call onto its public page',
      { tag: ['@spec', '@domain:ai'] },
      async () => {
        // GIVEN: Bookings in an app nobody signs in to, with one page every visitor may open
        const root = await makeProject(PUBLIC_BOOKINGS_YAML)
        try {
          // WHEN: A count of bookings is asked for without saying where
          const run = await runOp(root, 'add_summary', { entity: 'Bookings', show: 'count' })

          // THEN: Refused, nothing written: a Dashboard would show the figure to every visitor
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('missing-prerequisite')
          expect(await readConfig(root)).toBe(PUBLIC_BOOKINGS_YAML)
          expect(run.result.summary).toMatch(/nobody signs in/i)

          // AND: The summary shows the call that puts it on the page the app has
          expect(run.result.summary).toMatch(/"page"/)
          expect(run.result.summary).toMatch(/bookings/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

          // AND: That call is done
          const onPage = await runOp(root, 'add_summary', {
            entity: 'Bookings',
            show: 'count',
            page: 'Bookings',
          })
          expect(onPage.result.status).toBe('done')
          expect(onPage.result.showMe).toBe('/bookings')
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    )
  })

  // ============================================================================
  // REGRESSION TEST (@regression) The file's ONE regression: one owner's afternoon with Atelier
  // Lune, replaying each @spec above as a step.
  // ============================================================================

  test(
    'US-AI-EDIT-OPERATIONS-REGRESSION: an owner shapes the app one sentence at a time',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      request,
      mailpit,
    }) => {
      // ── Story 1: what the business keeps track of (an empty app) ──
      {
        const root = await makeProject(EMPTY_YAML)
        try {
          await test.step('CLI-OP-013: clients and invoices in one call, then used', async () => {
            const run = await runOp(root, 'add_entities', {
              entities: [
                {
                  name: 'Clients',
                  fields: [
                    { name: 'Company', kind: 'text', required: true },
                    { name: 'Email', kind: 'email' },
                  ],
                },
                {
                  name: 'Invoices',
                  fields: [
                    { name: 'Reference', kind: 'text', required: true },
                    { name: 'Amount', kind: 'money' },
                    { name: 'Client', kind: 'link', linksTo: 'Clients' },
                  ],
                },
              ],
            })
            expect(run.result.status).toBe('done')
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await createAuthenticatedMember()
            const client = await request.post('/api/tables/clients/records', {
              data: { fields: { company: 'Maison Verte', email: 'compta@maisonverte.example' } },
            })
            expect(client.status()).toBe(201)
            const clientId = await idOf(client)
            const invoice = await request.post('/api/tables/invoices/records', {
              data: { fields: { reference: 'F-2026-041', amount: 1850, client: Number(clientId) } },
            })
            expect(invoice.status()).toBe(201)
            const read = await request.get(`/api/tables/invoices/records/${await idOf(invoice)}`)
            expect(JSON.stringify((await fieldsOf(read)).client)).toContain(clientId)
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 2: the refusals that write nothing, on clients and invoices ──
      {
        const root = await makeProject(BASE_YAML)
        try {
          await test.step('CLI-OP-014: a link to a missing kind offers the nearest', async () => {
            const run = await runOp(root, 'add_entities', {
              entities: [
                {
                  name: 'Payments',
                  fields: [{ name: 'Invoice', kind: 'link', linksTo: 'Invoics' }],
                },
              ],
            })
            expect(run.result.reason).toBe('unknown-name')
            expect(run.result.suggestions).toContain('Invoices')
          })

          await test.step('CLI-OP-015: a kind already tracked is refused by name', async () => {
            const run = await runOp(root, 'add_entities', { entities: [{ name: 'Client' }] })
            expect(run.result.reason).toBe('already-exists')
            expect(run.result.summary).toContain('Clients')
          })

          await test.step('CLI-OP-017: a misspelt kind offers the likely name', async () => {
            const run = await runOp(root, 'add_field', {
              entity: 'Invoces',
              name: 'Due date',
              kind: 'date',
            })
            expect(run.result.suggestions?.[0]).toBe('Invoices')
          })

          await test.step('CLI-OP-019: a detail held as another kind is refused', async () => {
            const run = await runOp(root, 'add_field', {
              entity: 'Invoices',
              name: 'Amount',
              kind: 'number',
            })
            expect(run.result.reason).toBe('already-exists')
            expect(run.result.summary).toContain('money')
          })

          await test.step('CLI-OP-025: a board needs a choice detail first', async () => {
            const run = await runOp(root, 'add_page', { pattern: 'board', entity: 'Clients' })
            expect(run.result.reason).toBe('missing-prerequisite')
            expect(run.result.summary).toMatch(/choice/i)
          })

          await test.step('CLI-OP-029: a misspelt search offers the likely name', async () => {
            const run = await runOp(root, 'where_is', { query: 'invocies' })
            expect(run.result.reason).toBe('unknown-name')
            expect(run.result.suggestions?.[0]).toBe('Invoices')
          })

          // Every refusal above left the file as it was
          expect(await readConfig(root)).toBe(BASE_YAML)

          await test.step('CLI-OP-018: the same detail again changes nothing', async () => {
            const retry = await runOp(root, 'add_field', {
              entity: 'Clients',
              name: 'Email',
              kind: 'email',
            })
            expect(retry.result.status).toBe('done')
            expect(retry.result.changed).toEqual([])
            expect(await readConfig(root)).toBe(BASE_YAML)
          })

          await test.step('CLI-OP-026: clients renamed customers keep their stored name', async () => {
            const run = await runOp(root, 'rename_label', { from: 'Clients', to: 'Customers' })
            expect(run.result.status).toBe('done')
            const found = await runOp(root, 'where_is', { query: 'customers' })
            expect(found.result.places).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ kind: 'entity', name: 'Customers' }),
              ])
            )
            expect(await readConfig(root)).toContain('    name: clients\n')
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 3: a due date on invoices, recorded by a member ──
      {
        const root = await makeProject(BASE_YAML)
        try {
          await test.step('CLI-OP-016: a due date on "invoice", recorded and read', async () => {
            const run = await runOp(root, 'add_field', {
              entity: 'invoice',
              name: 'Due date',
              kind: 'date',
            })
            expect(run.result.status).toBe('done')
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await createAuthenticatedMember()
            const created = await request.post('/api/tables/invoices/records', {
              data: { fields: { reference: 'F-2026-042', amount: 640, due_date: '2027-01-15' } },
            })
            expect(created.status()).toBe(201)
            const read = await request.get(`/api/tables/invoices/records/${await idOf(created)}`)
            expect(String((await fieldsOf(read)).due_date)).toMatch(/^2027-01-15/)
          })

          await test.step('CLI-OP-044: a required purchase order is added optional, saying why', async () => {
            const run = await runOp(root, 'add_field', {
              entity: 'Invoices',
              name: 'Purchase order',
              kind: 'text',
              required: true,
            })
            expect(run.result.status).toBe('done')
            const invoices = (await appOf(root)).tables?.find((table) => table.name === 'invoices')
            const purchaseOrder = invoices?.fields.find((field) => field.name === 'purchase_order')
            expect(purchaseOrder?.required).not.toBe(true)
            expect(run.result.summary).toMatch(/optional/i)
            expect(run.result.summary).toMatch(/already recorded/i)
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await createAuthenticatedMember()
            const created = await request.post('/api/tables/invoices/records', {
              data: { fields: { reference: 'F-2026-043', amount: 1280, status: 'Sent' } },
            })
            expect(created.status()).toBe(201)
            const withOrder = await request.post('/api/tables/invoices/records', {
              data: { fields: { reference: 'F-2026-044', amount: 310, purchase_order: 'PO-7781' } },
            })
            expect(withOrder.status()).toBe(201)
            const read = await request.get(`/api/tables/invoices/records/${await idOf(withOrder)}`)
            expect((await fieldsOf(read)).purchase_order).toBe('PO-7781')
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 4: who may see the salary ──
      {
        const root = await makeProject(PEOPLE_YAML)
        try {
          await test.step('CLI-OP-021: a role the app lacks offers the roles it has', async () => {
            const run = await runOp(root, 'set_access', {
              entity: 'Employees',
              field: 'Salary',
              can: 'see',
              who: 'roles',
              roles: ['managers'],
            })
            expect(run.result.suggestions).toEqual(expect.arrayContaining(['admin', 'member']))
          })

          await test.step('CLI-OP-022: a detail can only be seen or changed', async () => {
            const run = await runOp(root, 'set_access', {
              entity: 'Employees',
              field: 'Salary',
              can: 'delete',
              who: 'roles',
              roles: ['admin'],
            })
            expect(run.result.reason).toBe('invalid-arguments')
            expect(await readConfig(root)).toBe(PEOPLE_YAML)
          })

          await test.step('CLI-OP-020: only admins see the salary once ruled so', async () => {
            const run = await runOp(root, 'set_access', {
              entity: 'Employees',
              field: 'Salary',
              can: 'see',
              who: 'roles',
              roles: ['admin'],
            })
            expect(run.result.status).toBe('done')
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await createAuthenticatedAdmin()
            const created = await request.post('/api/tables/employees/records', {
              data: {
                fields: { full_name: 'Inès Moreau', job_title: 'Art director', salary: 52_000 },
              },
            })
            const id = await idOf(created)
            const asAdmin = await request.get(`/api/tables/employees/records/${id}`)
            expect(Number((await fieldsOf(asAdmin)).salary)).toBe(52_000)
            await createAuthenticatedMember()
            const asMember = await fieldsOf(
              await request.get(`/api/tables/employees/records/${id}`)
            )
            expect(asMember.full_name).toBe('Inès Moreau')
            expect(asMember).not.toHaveProperty('salary')
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 5: a list page of clients, opened by a member ──
      {
        const root = await makeProject(BASE_YAML)
        try {
          await test.step('CLI-OP-023: a list page shows a member the records', async () => {
            const run = await runOp(root, 'add_page', { pattern: 'list', entity: 'Clients' })
            expect(run.result.status).toBe('done')
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await createAuthenticatedMember()
            for (const company of ['Maison Verte', 'Studio Brume']) {
              await request.post('/api/tables/clients/records', { data: { fields: { company } } })
            }
            await page.goto(run.result.showMe ?? '')
            await expect(page.getByText('Maison Verte')).toBeVisible()
            await expect(page.getByText('Studio Brume')).toBeVisible()
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 6: a public enquiry form ──
      {
        const root = await makeProject(ENQUIRIES_YAML)
        try {
          await test.step('CLI-OP-024: a visitor sends an enquiry an admin reads', async () => {
            const run = await runOp(root, 'add_page', {
              pattern: 'form',
              entity: 'Enquiries',
              who: 'anyone',
            })
            expect(run.result.status).toBe('done')
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await page.goto(run.result.showMe ?? '')
            await page.getByLabel('Full name').fill('Camille Durand')
            await page.getByLabel('Email').fill('camille.durand@exemple.example')
            await page
              .getByLabel('Message')
              .fill('We are opening a bakery in Lyon and need a logo.')
            await page.getByRole('button', { name: /send|submit/i }).click()
            await createAuthenticatedAdmin()
            await expect(async () => {
              const listed = await request.get('/api/tables/enquiries/records')
              const body = (await listed.json()) as {
                records: ReadonlyArray<{ fields: Record<string, unknown> }>
              }
              expect(body.records.map((record) => record.fields.full_name)).toContain(
                'Camille Durand'
              )
            }).toPass({ timeout: 10_000 })
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 6b: the same form in a French app (a reboot onto it) ──
      {
        const root = await makeProject(FRENCH_ENQUIRIES_YAML)
        try {
          await test.step('CLI-OP-033: a French app words its form button in French', async () => {
            const run = await runOp(root, 'add_page', {
              pattern: 'form',
              entity: 'Demandes',
              who: 'anyone',
            })
            expect(run.result.status).toBe('done')
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await page.goto(run.result.showMe ?? '')
            const send = page.getByRole('button', { name: 'Envoyer' })
            await expect(send).toBeVisible()
            await expect(page.getByRole('button', { name: /^(send|submit)$/i })).toHaveCount(0)
            await page.getByLabel('Nom complet').fill('Camille Durand')
            await page.getByLabel('E-mail').fill('camille.durand@exemple.example')
            await page
              .getByLabel('Message')
              .fill('Bonjour, nous ouvrons une boulangerie à Lyon et cherchons un logo.')
            await send.click()
            await createAuthenticatedAdmin()
            await expect(async () => {
              const listed = await request.get('/api/tables/demandes/records')
              const body = (await listed.json()) as {
                records: ReadonlyArray<{ fields: Record<string, unknown> }>
              }
              expect(body.records.map((record) => record.fields.nom_complet)).toContain(
                'Camille Durand'
              )
            }).toPass({ timeout: 10_000 })
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 7: one name in two kinds of thing, then where a detail is ──
      {
        const root = await makeProject(PROJECTS_YAML)
        try {
          await test.step('CLI-OP-027: a shared name needs "in", then renames one', async () => {
            const ambiguous = await runOp(root, 'rename_label', { from: 'Status', to: 'Stage' })
            expect(ambiguous.result.reason).toBe('ambiguous-name')
            const done = await runOp(root, 'rename_label', {
              from: 'Status',
              to: 'Stage',
              in: 'Projects',
            })
            expect(done.result.status).toBe('done')
            const status = await runOp(root, 'where_is', { query: 'status' })
            const fields = (status.result.places ?? []).filter((place) => place.kind === 'field')
            expect(fields.map((place) => place.entity)).toEqual(['Invoices'])
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
        const dueRoot = await makeProject(DUE_DATE_YAML)
        try {
          await test.step('CLI-OP-028: the due date, its invoices and its page', async () => {
            const run = await runOp(dueRoot, 'where_is', { query: 'due date' })
            expect(run.result.places).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  kind: 'field',
                  name: 'Due date',
                  entity: 'Invoices',
                  showMe: '/invoices',
                }),
              ])
            )
            expect(await readConfig(dueRoot)).toBe(DUE_DATE_YAML)
          })
        } finally {
          await rm(dueRoot, { recursive: true, force: true })
        }
      }

      // ── Story 8: a rename the page headings follow (a reboot onto it) ──
      {
        const root = await makeProject(OWN_WORDING_YAML)
        try {
          await test.step("CLI-OP-034: a heading repeating the label follows it, the owner's stays", async () => {
            const dueDate = await runOp(root, 'rename_label', {
              from: 'Due date',
              to: 'Payment due',
            })
            const amount = await runOp(root, 'rename_label', { from: 'Amount', to: 'Price' })
            expect(dueDate.result.status).toBe('done')
            expect(amount.result.status).toBe('done')
            await startServerWithSchema(await appOf(root), { freshDatabase: true })
            await createAuthenticatedMember()
            const created = await request.post('/api/tables/invoices/records', {
              data: { fields: { reference: 'F-2026-031', amount: 1800, due_date: '2026-12-31' } },
            })
            expect(created.status()).toBe(201)
            await page.goto('/invoices')
            await expect(page.getByText('F-2026-031')).toBeVisible()
            await expect(page.getByRole('columnheader', { name: 'Payment due' })).toBeVisible()
            await expect(page.getByRole('columnheader', { name: 'Due date' })).toHaveCount(0)
            await expect(page.getByRole('columnheader', { name: 'Total incl. VAT' })).toBeVisible()
            await expect(page.getByRole('columnheader', { name: 'Price' })).toHaveCount(0)
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 9: a kind of thing renamed, its link column following (a reboot onto it) ──
      {
        const root = await makeProject(CLIENT_LINK_YAML)
        try {
          await test.step('CLI-OP-035: clients renamed customers, the link column follows', async () => {
            const renamed = await runOp(root, 'rename_label', { from: 'Clients', to: 'Customers' })
            expect(renamed.result.status).toBe('done')
            const app = await appOf(root)
            expect(app.tables?.map((table) => table.name)).toEqual(['clients', 'invoices'])
            await startServerWithSchema(app, { freshDatabase: true })
            await createAuthenticatedMember()
            const client = await request.post('/api/tables/clients/records', {
              data: { fields: { company: 'Maison Ferrand' } },
            })
            expect(client.status()).toBe(201)
            const clientId = ((await client.json()) as { id: string | number }).id
            const invoice = await request.post('/api/tables/invoices/records', {
              data: {
                fields: {
                  reference: 'F-2026-044',
                  amount: 2400,
                  client: clientId,
                  client_reference: 'MF-PO-118',
                },
              },
            })
            expect(invoice.status()).toBe(201)
            await page.goto('/invoices')
            await expect(page.getByText('F-2026-044')).toBeVisible()
            await expect(
              page.getByRole('columnheader', { name: 'Customer', exact: true })
            ).toBeVisible()
            await expect(
              page.getByRole('columnheader', { name: 'Client', exact: true })
            ).toHaveCount(0)
            await expect(
              page.getByRole('columnheader', { name: 'Customer reference', exact: true })
            ).toBeVisible()
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 10: a studio's bookings, in an app nobody signs in to (no boot) ──
      {
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          await test.step('CLI-OP-036: a person detail is added as text, saying why, once', async () => {
            const args = { entity: 'bookings', name: 'Engineer', kind: 'person' }
            const run = await runOp(root, 'add_field', args)
            expect(run.result.status).toBe('done')
            expect(run.result.summary).toContain(
              'Added Engineer to Bookings as a text detail: nobody signs in to this app'
            )
            const app = await appOf(root)
            const engineer = app.tables?.[0]?.fields.find((field) => field.name === 'engineer')
            expect(engineer?.type).toBe('single-line-text')
            expect(app.auth).toBeUndefined()
            const written = await readConfig(root)
            expect((await runOp(root, 'add_field', args)).result.status).toBe('done')
            expect(await readConfig(root)).toBe(written)
          })

          await test.step('CLI-OP-037: sessions with their engineer as text, saying why', async () => {
            const run = await runOp(root, 'add_entities', {
              entities: [
                {
                  name: 'Sessions',
                  fields: [
                    { name: 'Title', kind: 'text', required: true },
                    { name: 'Engineer', kind: 'person' },
                  ],
                },
              ],
            })
            expect(run.result.status).toBe('done')
            expect(run.result.summary).toContain('as a text detail')
            expect(run.result.summary).toContain('nobody signs in to this app')
            const app = await appOf(root)
            const sessions = app.tables?.find((table) => table.name === 'sessions')
            const engineer = sessions?.fields.find((field) => field.name === 'engineer')
            expect(engineer?.type).toBe('single-line-text')
            expect(app.auth).toBeUndefined()
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 10b: the same bookings, each request turning sign-in on (no boot) ──
      {
        const roots: string[] = []
        const fresh = async (): Promise<string> => {
          const root = await makeProject(NO_SIGN_IN_YAML)
          roots.push(root)
          return root
        }
        try {
          await test.step('CLI-OP-038: a rule for admins turns sign-in on; a role not named is refused', async () => {
            const root = await fresh()
            const manager = await runOp(root, 'set_access', {
              entity: 'Bookings',
              can: 'see',
              who: 'roles',
              roles: ['manager'],
            })
            expect(manager.result.reason).toBe('unknown-name')
            expect(manager.result.suggestions).toEqual(
              expect.arrayContaining(['admin', 'member', 'viewer'])
            )
            expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)
            const run = await runOp(root, 'set_access', {
              entity: 'Bookings',
              can: 'see',
              who: 'roles',
              roles: ['admin'],
            })
            expect(run.result.status).toBe('done')
            const app = await appOf(root)
            expect(app.auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
            expect(app.auth?.allowSignUp === true).toBe(false)
            expect(app.tables?.[0]?.permissions?.read).toEqual(['admin'])
            expect(run.result.summary).toMatch(/sign-in is now on/i)
            expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          })

          await test.step('CLI-OP-039: a rule for signed-in people turns sign-in on, never held', async () => {
            const root = await fresh()
            const run = await runOp(root, 'set_access', {
              entity: 'Bookings',
              can: 'see',
              who: 'signed-in',
            })
            expect(run.result.status).toBe('done')
            expect(run.result.losses).toBeUndefined()
            const app = await appOf(root)
            expect(app.auth?.allowSignUp === true).toBe(false)
            expect(app.tables?.[0]?.permissions?.read).toBe('authenticated')
            expect(run.result.summary).toMatch(/accounts/i)
          })

          await test.step('CLI-OP-040: a page left for signed-in people turns sign-in on in one call', async () => {
            const root = await fresh()
            const run = await runOp(root, 'add_page', { pattern: 'list', entity: 'Bookings' })
            expect(run.result.status).toBe('done')
            expect(run.result.showMe).toBe('/bookings')
            const app = await appOf(root)
            expect(app.auth?.strategies).toEqual([{ type: 'emailAndPassword' }])
            const bookingsPage = app.pages?.find((candidate) => candidate.path === '/bookings')
            expect(bookingsPage?.access).toMatchObject({ require: 'authenticated' })
            expect(app.tables?.[0]?.permissions?.read).not.toBe('all')
            expect(run.result.summary).toMatch(/your own account|their own account/i)
            expect(run.result.summary).not.toMatch(/every visitor/i)
            const publicRoot = await fresh()
            const anyone = await runOp(publicRoot, 'add_page', {
              pattern: 'list',
              entity: 'Bookings',
              who: 'anyone',
            })
            expect(anyone.result.summary).toContain('visitors included')
            expect((await appOf(publicRoot)).auth).toBeUndefined()
          })
        } finally {
          for (const root of roots) await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 11: the same bookings, looked for and added to (no boot) ──
      {
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          await test.step('CLI-OP-042: a search for something new is empty, saying how to add it', async () => {
            const run = await runOp(root, 'where_is', { query: 'sound engineer' })
            expect(run.result.status).toBe('found')
            expect(run.result.places ?? []).toEqual([])
            expect(run.result.summary).toMatch(/as a detail/i)
            expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)
            const room = await runOp(root, 'where_is', { query: 'room' })
            expect(room.result.places?.length ?? 0).toBeGreaterThan(0)
          })

          await test.step('CLI-OP-048: a search for something new names the kinds of thing and one way to record it', async () => {
            const atelier = await makeProject(BASE_YAML)
            try {
              const inStudio = await runOp(root, 'where_is', { query: 'sound engineer' })
              const inAtelier = await runOp(atelier, 'where_is', { query: 'sound engineer' })
              expect(inStudio.result.summary).toContain('Bookings')
              expect(inAtelier.result.summary).toContain('Clients')
              expect(inAtelier.result.summary).toContain('Invoices')
              for (const run of [inStudio, inAtelier]) {
                expect(run.result.status).toBe('found')
                expect(run.result.places ?? []).toEqual([])
                expect(run.result.summary).toContain('add_field')
                expect(run.result.summary).toMatch(/a name is text/i)
                expect(run.result.summary).not.toMatch(/of its own/i)
                expect(run.result.summary).not.toMatch(/\bor\b/i)
                expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              }
              expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)
              expect(await readConfig(atelier)).toBe(BASE_YAML)
            } finally {
              await rm(atelier, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-041: rooms carry no access rule and the answer hands over their page', async () => {
            const run = await runOp(root, 'add_entities', {
              entities: [
                {
                  name: 'Rooms',
                  fields: [
                    { name: 'Name', kind: 'text', required: true },
                    { name: 'Hourly rate', kind: 'money' },
                  ],
                },
              ],
            })
            expect(run.result.status).toBe('done')
            const app = await appOf(root)
            expect(app.tables?.find((table) => table.name === 'rooms')?.permissions).toBeUndefined()
            expect(app.pages ?? []).toHaveLength(0)
            expect(app.auth).toBeUndefined()
            expect(run.result.summary).toContain('add_page')
            expect(run.result.summary).toMatch(/signed-in people/i)
            expect(run.result.summary).not.toMatch(/every visitor|admin/i)
            const handed = /add_page, as in (\{[^}]*\})/.exec(run.result.summary)
            expect(handed, `no add_page call in: ${run.result.summary}`).not.toBeNull()
            const page = await runOp(root, 'add_page', JSON.parse(handed?.[1] ?? '{}'))
            expect(page.result.status).toBe('done')
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 12: a misplaced word, then the call written as the answer shows (no boot) ──
      {
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          await test.step('CLI-OP-046: a name beside two kinds of thing, or one with another name, is still refused', async () => {
            const two = await runOp(root, 'add_entities', {
              name: 'Rooms',
              entities: [
                { name: 'Room', fields: [{ name: 'Name', kind: 'text' }] },
                { name: 'Rate', fields: [{ name: 'Hourly rate', kind: 'money' }] },
              ],
            })
            const other = await runOp(root, 'add_entities', {
              name: 'Rooms',
              entities: [{ name: 'Engineers', fields: [{ name: 'Name', kind: 'text' }] }],
            })
            for (const run of [two, other]) {
              expect(run.result.reason).toBe('invalid-arguments')
              expect(run.result.summary).toMatch(/inside each kind of thing/i)
            }
            expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)
          })

          await test.step('CLI-OP-043: a misplaced word says where it goes, then the call fits', async () => {
            const beside = await runOp(root, 'add_entities', {
              name: 'Rooms',
              entities: [
                { name: 'Room', fields: [{ name: 'Room name', kind: 'text' }] },
                { name: 'Rate', fields: [{ name: 'Hourly rate', kind: 'money' }] },
              ],
            })
            expect(beside.result.reason).toBe('invalid-arguments')
            expect(beside.result.summary).toMatch(/inside each kind of thing/i)
            expect(beside.result.summary).toContain('{"entities": [{"name": ')
            const kindOnRoom = await runOp(root, 'add_entities', {
              entities: [{ name: 'Rooms', kind: 'text' }],
            })
            expect(kindOnRoom.result.summary).toMatch(/inside each detail/i)
            expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)
            const fitting = await runOp(root, 'add_entities', {
              entities: [{ name: 'Rooms', fields: [{ name: 'Room name', kind: 'text' }] }],
            })
            expect(fitting.result.status).toBe('done')
          })

          await test.step('CLI-OP-045: one kind of thing written flat is added as meant', async () => {
            const details = [
              { name: 'Name', kind: 'text', required: true },
              { name: 'Hourly rate', kind: 'money' },
            ]
            for (const args of [
              { name: 'Rooms', fields: details },
              { name: 'Rooms', entities: details },
              { name: 'Rooms', entities: [{ name: 'Room', fields: details }] },
            ]) {
              const flatRoot = await makeProject(NO_SIGN_IN_YAML)
              try {
                const run = await runOp(flatRoot, 'add_entities', args)
                expect(run.result.status).toBe('done')
                const app = await appOf(flatRoot)
                expect(app.tables?.map((table) => table.name)).toEqual(['bookings', 'rooms'])
                const rooms = app.tables?.find((table) => table.name === 'rooms')
                expect(rooms?.fields.map((field) => field.name)).toEqual(['name', 'hourly_rate'])
              } finally {
                await rm(flatRoot, { recursive: true, force: true })
              }
            }
          })

          await test.step('CLI-OP-047: an empty value is no value; a needed one is refused; an untaken word is named', async () => {
            const emptyRoot = await makeProject(NO_SIGN_IN_YAML)
            try {
              const extra = await runOp(emptyRoot, 'add_entities', {
                entities: [
                  {
                    name: 'Sound engineers',
                    description: '',
                    fields: [{ name: 'Name', kind: 'text', required: true }],
                  },
                ],
              })
              expect(extra.result.status).toBe('done')
              const optional = await runOp(emptyRoot, 'add_field', {
                entity: 'Bookings',
                name: 'Session notes',
                kind: 'long-text',
                required: null,
              })
              expect(optional.result.status).toBe('done')
              const afterAdds = await readConfig(emptyRoot)
              const needed = await runOp(emptyRoot, 'add_field', {
                entity: 'Bookings',
                name: '  ',
                kind: 'text',
              })
              expect(needed.result.reason).toBe('invalid-arguments')
              const nowhere = await runOp(emptyRoot, 'add_entities', {
                entities: [
                  {
                    name: 'Microphones',
                    description: 'The microphones we lend for each session',
                    fields: [{ name: 'Model', kind: 'text' }],
                  },
                ],
              })
              expect(nowhere.result.reason).toBe('invalid-arguments')
              expect(nowhere.result.summary).toMatch(/kind of thing takes: name, fields/i)
              expect(await readConfig(emptyRoot)).toBe(afterAdds)
            } finally {
              await rm(emptyRoot, { recursive: true, force: true })
            }
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      // ── Story 13: a detail of bookings, asked the long way, handed the add_field call (no boot) ──
      {
        const root = await makeProject(NO_SIGN_IN_YAML)
        try {
          await test.step('CLI-OP-051: a link to nothing the app resembles shows the same detail as text', async () => {
            const textRoot = await makeProject(NO_SIGN_IN_YAML)
            try {
              const run = await runOp(textRoot, 'add_field', {
                entity: 'Bookings',
                name: 'Sound engineer',
                kind: 'link',
                linksTo: 'Engineers',
              })
              expect(run.result.reason).toBe('unknown-name')
              expect(run.result.summary).toContain('Engineers')
              expect(run.result.summary).toMatch(/"entity":\s*"Bookings"/)
              expect(run.result.summary).toMatch(/"name":\s*"Sound engineer"/)
              expect(run.result.summary).toMatch(/"kind":\s*"text"/)
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              expect(await readConfig(textRoot)).toBe(NO_SIGN_IN_YAML)
              const asText = await runOp(textRoot, 'add_field', {
                entity: 'Bookings',
                name: 'Sound engineer',
                kind: 'text',
              })
              expect(asText.result.status).toBe('done')
              const bookings = (await appOf(textRoot)).tables?.find(
                (table) => table.name === 'bookings'
              )
              expect(bookings?.fields.find((field) => field.name === 'sound_engineer')?.type).toBe(
                'single-line-text'
              )
            } finally {
              await rm(textRoot, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-049: bookings sent as new are answered with the add_field call', async () => {
            const together = await runOp(root, 'add_entities', {
              entities: [
                { name: 'Sound Engineers', fields: [{ name: 'Name', kind: 'text' }] },
                {
                  name: 'Bookings',
                  fields: [{ name: 'Sound engineer', kind: 'link', linksTo: 'Sound Engineers' }],
                },
              ],
            })
            expect(together.result.reason).toBe('already-exists')
            expect(together.result.summary).toMatch(/without/i)
            expect(together.result.summary).toContain('add_field')
            expect(together.result.summary).toMatch(/"entity":\s*"Bookings"/)
            expect(together.result.summary).toMatch(/"linksTo":\s*"Sound Engineers"/)
            expect(utf8Bytes(together.result.summary)).toBeLessThanOrEqual(500)
            const beside = await runOp(root, 'add_entities', {
              name: 'Bookings',
              entities: [
                {
                  name: 'Sound engineer',
                  kind: 'choice',
                  fields: [{ name: 'Name', kind: 'text' }],
                },
              ],
            })
            expect(['invalid-arguments', 'already-exists']).toContain(beside.result.reason)
            expect(beside.result.summary).toMatch(/Bookings.*already/i)
            expect(beside.result.summary).toMatch(/"entity":\s*"Bookings"/)
            expect(beside.result.summary).toMatch(/"name":\s*"Sound engineer"/)
            expect(beside.result.summary).not.toMatch(/inside each kind of thing/i)
            expect(await readConfig(root)).toBe(NO_SIGN_IN_YAML)
            const engineers = await runOp(root, 'add_entities', {
              entities: [{ name: 'Sound Engineers', fields: [{ name: 'Name', kind: 'text' }] }],
            })
            expect(engineers.result.status).toBe('done')
            const link = await runOp(root, 'add_field', {
              entity: 'Bookings',
              name: 'Sound engineer',
              kind: 'link',
              linksTo: 'Sound Engineers',
            })
            expect(link.result.status).toBe('done')
            const bookings = (await appOf(root)).tables?.find((table) => table.name === 'bookings')
            expect(bookings?.fields.map((field) => field.name)).toContain('sound_engineer')
          })

          await test.step('CLI-OP-050: rooms sent with an empty list of details start with a name', async () => {
            const run = await runOp(root, 'add_entities', {
              entities: [{ name: 'Rooms', fields: [] }],
            })
            expect(run.result.status).toBe('done')
            const rooms = (await appOf(root)).tables?.find((table) => table.name === 'rooms')
            expect(rooms?.fields.map((field) => [field.name, field.type, field.required])).toEqual([
              ['name', 'single-line-text', true],
            ])
            const validated = await captureCliCommand('validate', [configOf(root)])
            expect(validated.exitCode, validated.stderr).toBe(0)
          })

          await test.step('CLI-OP-052: a name with a word around the room is answered with the rename call that fits', async () => {
            const renameRoot = await makeProject(NO_SIGN_IN_YAML)
            try {
              const run = await runOp(renameRoot, 'rename_label', {
                from: 'column room',
                to: 'studio',
              })
              expect(run.result.reason).toBe('unknown-name')
              expect(run.result.suggestions).toEqual(['Room'])
              expect(run.result.summary).toMatch(/"from":\s*"Room"/)
              expect(run.result.summary).toMatch(/"to":\s*"studio"/)
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              expect(await readConfig(renameRoot)).toBe(NO_SIGN_IN_YAML)
              const stranger = await runOp(renameRoot, 'rename_label', {
                from: 'sound engineer',
                to: 'mixer',
              })
              expect(stranger.result.status).toBe('refused')
              expect(stranger.result.summary).not.toContain('"from"')
              const fitting = await runOp(renameRoot, 'rename_label', {
                from: 'Room',
                to: 'studio',
              })
              expect(fitting.result.status).toBe('done')
              const bookings = (await appOf(renameRoot)).tables?.find(
                (table) => table.name === 'bookings'
              )
              expect(bookings?.fields.find((field) => field.name === 'room')?.label).toBe('studio')
            } finally {
              await rm(renameRoot, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-054: rooms added where nobody signs in get no page', async () => {
            const studio = await makeProject(NO_SIGN_IN_YAML)
            try {
              const run = await runOp(studio, 'add_entities', {
                entities: [
                  { name: 'Rooms', fields: [{ name: 'Name', kind: 'text', required: true }] },
                ],
              })
              expect(run.result.status).toBe('done')
              expect(run.result.changed).toEqual(
                expect.arrayContaining([expect.objectContaining({ kind: 'entity', name: 'Rooms' })])
              )
              expect((run.result.changed ?? []).filter((part) => part.kind === 'page')).toEqual([])
              const app = await appOf(studio)
              expect((app.tables ?? []).map((table) => table.name)).toContain('rooms')
              expect(app.pages ?? []).toEqual([])
              expect(run.result.summary).toMatch(/nobody signs in/i)
            } finally {
              await rm(studio, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-053: clients and invoices added with sign-in each get a list page a member opens', async () => {
            const firstApp = await makeProject(EMPTY_YAML)
            try {
              const run = await runOp(firstApp, 'add_entities', {
                entities: [
                  {
                    name: 'Clients',
                    fields: [
                      { name: 'Company', kind: 'text', required: true },
                      { name: 'Email', kind: 'email' },
                    ],
                  },
                  {
                    name: 'Invoices',
                    fields: [
                      { name: 'Reference', kind: 'text', required: true },
                      { name: 'Amount', kind: 'money' },
                      { name: 'Client', kind: 'link', linksTo: 'Clients' },
                    ],
                  },
                ],
              })
              expect(run.result.status).toBe('done')
              const pages = (run.result.changed ?? []).filter((part) => part.kind === 'page')
              expect(pages.map((part) => part.name)).toEqual(
                expect.arrayContaining(['Clients', 'Invoices'])
              )
              const invoicesPage = String(
                pages.find((part) => part.name === 'Invoices')?.showMe ?? ''
              )
              expect(invoicesPage).toMatch(/^\//)
              expect(pages.map((part) => part.showMe)).toContain(run.result.showMe)
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              await startServerWithSchema(await appOf(firstApp), { freshDatabase: true })
              await createAuthenticatedMember()
              const client = await request.post('/api/tables/clients/records', {
                data: { fields: { company: 'Maison Verte' } },
              })
              expect(client.status()).toBe(201)
              const invoice = await request.post('/api/tables/invoices/records', {
                data: {
                  fields: {
                    reference: 'F-2026-041',
                    amount: 1850,
                    client: Number(await idOf(client)),
                  },
                },
              })
              expect(invoice.status()).toBe(201)
              await page.goto(invoicesPage)
              await expect(page.getByText('F-2026-041')).toBeVisible()
              await page.context().clearCookies()
              await page.goto(invoicesPage)
              await expect(page.getByText('F-2026-041')).toHaveCount(0)
            } finally {
              await rm(firstApp, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-055: the customer is emailed when a member records an order', async () => {
            const shop = await makeProject(ORDERS_YAML)
            try {
              const run = await runOp(shop, 'add_automation', {
                name: 'Thank the customer',
                entity: 'Orders',
                when: 'added',
                do: 'email',
                to: 'Customer email',
                subject: 'Your order {Reference}',
                message: 'Thank you: we have your order of {Amount}.',
              })
              expect(run.result.status).toBe('done')
              expect(run.result.changed).toEqual(
                expect.arrayContaining([
                  expect.objectContaining({ kind: 'automation', name: 'Thank the customer' }),
                ])
              )
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              const validated = await captureCliCommand('validate', [configOf(shop)])
              expect(validated.exitCode, validated.stderr).toBe(0)
              await startServerWithSchema(await appOf(shop), { freshDatabase: true })
              await createAuthenticatedMember()
              const customer = mailpit.email('camille')
              const order = await request.post('/api/tables/orders/records', {
                data: {
                  fields: { reference: 'CMD-2026-118', customer_email: customer, amount: 64 },
                },
              })
              expect(order.status()).toBe(201)
              const email = await mailpit.waitForEmail((sent) => sent.To[0]?.Address === customer)
              expect(email.Subject).toContain('CMD-2026-118')
            } finally {
              await rm(shop, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-056: a task becoming Done is stamped today, one set to Doing is not', async () => {
            const tasks = await makeProject(TASKS_YAML)
            try {
              const run = await runOp(tasks, 'add_automation', {
                name: 'Stamp the completion date',
                entity: 'Tasks',
                when: 'changed',
                if: [{ detail: 'Status', is: 'equal-to', value: 'Done' }],
                do: 'set',
                set: { detail: 'Completed on', value: 'today' },
              })
              expect(run.result.status).toBe('done')
              await startServerWithSchema(await appOf(tasks), { freshDatabase: true })
              await createAuthenticatedMember()
              const ids: string[] = []
              for (const title of ['Print the proofs', 'Book the photographer']) {
                const created = await request.post('/api/tables/tasks/records', {
                  data: { fields: { title, status: 'To do' } },
                })
                expect(created.status()).toBe(201)
                ids.push(await idOf(created))
              }
              const [proofs, photographer] = ids
              const done = await request.patch(`/api/tables/tasks/records/${proofs}`, {
                data: { fields: { status: 'Done' } },
              })
              expect(done.status()).toBe(200)
              const doing = await request.patch(`/api/tables/tasks/records/${photographer}`, {
                data: { fields: { status: 'Doing' } },
              })
              expect(doing.status()).toBe(200)
              const now = new Date()
              const today = [
                now.toISOString().slice(0, 10),
                now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }),
              ]
              await expect
                .poll(async () =>
                  String(
                    (await fieldsOf(await request.get(`/api/tables/tasks/records/${proofs}`)))
                      .completed_on ?? ''
                  ).slice(0, 10)
                )
                .toMatch(new RegExp(`^(${today.join('|')})$`))
              const photographerFields = await fieldsOf(
                await request.get(`/api/tables/tasks/records/${photographer}`)
              )
              expect(photographerFields.status).toBe('Doing')
              expect(photographerFields.completed_on ?? null).toBeNull()
            } finally {
              await rm(tasks, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-057: each weekday the overdue client is emailed, never the one who paid', async () => {
            const ledger = await makeProject(INVOICES_DUE_YAML)
            const late = mailpit.email('maison-verte')
            const paid = mailpit.email('studio-brume')
            try {
              await mkdir(join(ledger, 'seed'))
              await mkdir(join(ledger, '.sovrium'))
              await writeFile(
                join(ledger, 'seed', 'invoices.yaml'),
                [
                  'records:',
                  '  - key: f-2026-041',
                  `    fields: { number: F-2026-041, client_email: ${late}, due_on: 2026-01-15, status: Sent }`,
                  '  - key: f-2026-042',
                  `    fields: { number: F-2026-042, client_email: ${paid}, due_on: 2026-01-20, status: Paid }`,
                  '',
                ].join('\n'),
                'utf-8'
              )
              const env = {
                DATABASE_URL: `file:${join(ledger, 'database.db')}`,
                SOVRIUM_DATA_DIR: join(ledger, '.sovrium'),
                AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
                ...mailpit.getSmtpEnv('noreply@sovrium.com'),
              }
              const run = await runOp(ledger, 'add_automation', {
                name: 'Remind late payers',
                entity: 'Invoices',
                when: 'schedule',
                schedule: 'every weekday at 9:00',
                if: [
                  { detail: 'Status', is: 'equal-to', value: 'Sent' },
                  { detail: 'Due on', is: 'before', value: 'today' },
                ],
                do: 'email',
                to: 'Client email',
                subject: 'Invoice {Number} is overdue',
                message: 'It was due on {Due on}.',
              })
              expect(run.result.status).toBe('done')
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              const seeded = await captureCliCommand('seed', [configOf(ledger)], { env })
              expect(seeded.exitCode, seeded.stderr).toBe(0)
              const input = join(ledger, 'run.json')
              await writeFile(input, JSON.stringify({ trigger: {} }), 'utf-8')
              const tested = await captureCliCommand(
                'automations',
                ['test', 'remind-late-payers', configOf(ledger), '--input', input],
                { env, timeout: 90_000 }
              )
              expect(tested.exitCode, `${tested.stdout}\n${tested.stderr}`).toBe(0)
              const email = await mailpit.waitForEmail((sent) => sent.To[0]?.Address === late)
              expect(email.Subject).toContain('F-2026-041')
              expect(
                (await mailpit.getEmails()).filter((sent) => sent.To[0]?.Address === paid)
              ).toEqual([])
            } finally {
              await rm(ledger, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-058: a schedule saying no records is refused with a call that does', async () => {
            const ledger = await makeProject(INVOICES_DUE_YAML)
            try {
              const reminder = {
                name: 'Remind late payers',
                entity: 'Invoices',
                when: 'schedule',
                schedule: 'every weekday at 9:00',
                do: 'email',
                to: 'Client email',
                subject: 'Invoice {Number}',
                message: 'A word about your invoice.',
              }
              const run = await runOp(ledger, 'add_automation', reminder)
              expect(run.result.status).toBe('refused')
              expect(run.result.reason).toBe('invalid-arguments')
              expect(await readConfig(ledger)).toBe(INVOICES_DUE_YAML)
              expect(run.result.summary).toMatch(/"if"/)
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              const fixed = await runOp(ledger, 'add_automation', {
                ...reminder,
                if: [{ detail: 'Status', is: 'equal-to', value: 'Sent' }],
              })
              expect(fixed.result.status).toBe('done')
            } finally {
              await rm(ledger, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-059: "every other day" is refused, quoting a schedule that works', async () => {
            const ledger = await makeProject(INVOICES_DUE_YAML)
            try {
              const run = await runOp(ledger, 'add_automation', {
                name: 'Remind late payers',
                entity: 'Invoices',
                when: 'schedule',
                schedule: 'every other day',
                if: [{ detail: 'Status', is: 'equal-to', value: 'Sent' }],
                do: 'email',
                to: 'Client email',
                subject: 'Invoice {Number} is overdue',
                message: 'A word about your invoice.',
              })
              expect(run.result.status).toBe('refused')
              expect(run.result.reason).toBe('invalid-arguments')
              expect(await readConfig(ledger)).toBe(INVOICES_DUE_YAML)
              expect(run.result.summary).toContain('every other day')
              expect(run.result.summary).toMatch(/every weekday at 9:30am|every 15 minutes/)
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
            } finally {
              await rm(ledger, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-060: "{Refrence}" in a subject is refused, suggesting Reference', async () => {
            const shop = await makeProject(ORDERS_YAML)
            try {
              const run = await runOp(shop, 'add_automation', {
                name: 'Thank the customer',
                entity: 'Orders',
                when: 'added',
                do: 'email',
                to: 'Customer email',
                subject: 'Your order {Refrence}',
                message: 'Thank you for your order.',
              })
              expect(run.result.status).toBe('refused')
              expect(run.result.reason).toBe('unknown-name')
              expect(run.result.suggestions).toContain('Reference')
              expect(await readConfig(shop)).toBe(ORDERS_YAML)
            } finally {
              await rm(shop, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-061: the same automation twice changes nothing; another under its name is refused', async () => {
            const shop = await makeProject(ORDERS_YAML)
            try {
              const thankYou = {
                name: 'Thank the customer',
                entity: 'Orders',
                when: 'added',
                do: 'email',
                to: 'Customer email',
                subject: 'Your order {Reference}',
                message: 'Thank you for your order.',
              }
              const first = await runOp(shop, 'add_automation', thankYou)
              expect(first.result.status).toBe('done')
              const written = await readConfig(shop)
              expect(written).not.toBe(ORDERS_YAML)
              const retry = await runOp(shop, 'add_automation', thankYou)
              expect(retry.result.status).toBe('done')
              expect(retry.result.changed).toEqual([])
              expect(await readConfig(shop)).toBe(written)
              const other = await runOp(shop, 'add_automation', {
                ...thankYou,
                subject: 'We received {Reference}',
              })
              expect(other.result.status).toBe('refused')
              expect(other.result.reason).toBe('already-exists')
              expect(other.result.summary).toContain('Thank the customer')
              expect(await readConfig(shop)).toBe(written)
            } finally {
              await rm(shop, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-062: the open deals counted on a new Dashboard a member reads as 2', async () => {
            const deals = await makeProject(DEALS_YAML)
            try {
              const run = await runOp(deals, 'add_summary', {
                entity: 'Deals',
                show: 'count',
                if: [{ detail: 'Stage', is: 'equal-to', value: 'Open' }],
                title: 'Open deals',
              })
              expect(run.result.status).toBe('done')
              const dashboard = run.result.showMe ?? ''
              expect(dashboard).toMatch(/^\//)
              expect(run.result.changed).toEqual(
                expect.arrayContaining([
                  expect.objectContaining({ kind: 'page', name: 'Dashboard' }),
                ])
              )
              await startServerWithSchema(await appOf(deals), { freshDatabase: true })
              await createAuthenticatedMember()
              for (const [name, stage] of [
                ['Maison Verte rebrand', 'Open'],
                ['Studio Brume website', 'Open'],
                ['Café Lune menus', 'Won'],
              ] as const) {
                const created = await request.post('/api/tables/deals/records', {
                  data: { fields: { name, stage, amount: 4200 } },
                })
                expect(created.status()).toBe(201)
              }
              await page.goto(dashboard)
              const figure = page.locator('[data-component="kpi"]')
              await expect(figure).toContainText('Open deals')
              await expect(figure.locator('[data-role="kpi-value"]')).toHaveText('2')
            } finally {
              await rm(deals, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-063: sales per month charted on the sales page, beside its list', async () => {
            const sales = await makeProject(SALES_YAML)
            try {
              const run = await runOp(sales, 'add_summary', {
                entity: 'Orders',
                show: 'total',
                of: 'Amount',
                by: 'Ordered on',
                title: 'Sales per month',
                page: 'Sales',
              })
              expect(run.result.status).toBe('done')
              expect(run.result.showMe).toBe('/sales')
              await startServerWithSchema(await appOf(sales), { freshDatabase: true })
              await createAuthenticatedMember()
              for (const [reference, amount, orderedOn] of [
                ['CMD-2026-101', 120, '2026-10-04'],
                ['CMD-2026-102', 80, '2026-10-21'],
                ['CMD-2026-117', 64, '2026-11-09'],
              ] as const) {
                const created = await request.post('/api/tables/orders/records', {
                  data: { fields: { reference, amount, ordered_on: orderedOn } },
                })
                expect(created.status()).toBe(201)
              }
              await page.goto('/sales')
              const chart = page.locator('[data-component-type="chart"]')
              await expect(chart.locator('rect[data-bar-key]')).toHaveCount(2)
              await expect(page.getByText('CMD-2026-117')).toBeVisible()
            } finally {
              await rm(sales, { recursive: true, force: true })
            }
          })

          await test.step("CLI-OP-064: a total of the deals' name is refused, naming Amount", async () => {
            const deals = await makeProject(DEALS_YAML)
            try {
              const run = await runOp(deals, 'add_summary', {
                entity: 'Deals',
                show: 'total',
                of: 'Name',
              })
              expect(run.result.status).toBe('refused')
              expect(run.result.reason).toBe('invalid-arguments')
              expect(run.result.summary).toContain('Amount')
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              expect(await readConfig(deals)).toBe(DEALS_YAML)
            } finally {
              await rm(deals, { recursive: true, force: true })
            }
          })

          await test.step('CLI-OP-065: no page where nobody signs in is refused with the call onto its public page', async () => {
            const bookings = await makeProject(PUBLIC_BOOKINGS_YAML)
            try {
              const run = await runOp(bookings, 'add_summary', {
                entity: 'Bookings',
                show: 'count',
              })
              expect(run.result.status).toBe('refused')
              expect(run.result.reason).toBe('missing-prerequisite')
              expect(await readConfig(bookings)).toBe(PUBLIC_BOOKINGS_YAML)
              expect(run.result.summary).toMatch(/nobody signs in/i)
              expect(run.result.summary).toMatch(/"page"/)
              expect(run.result.summary).toMatch(/bookings/i)
              expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
              const onPage = await runOp(bookings, 'add_summary', {
                entity: 'Bookings',
                show: 'count',
                page: 'Bookings',
              })
              expect(onPage.result.status).toBe('done')
              expect(onPage.result.showMe).toBe('/bookings')
            } finally {
              await rm(bookings, { recursive: true, force: true })
            }
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }
    }
  )
})
