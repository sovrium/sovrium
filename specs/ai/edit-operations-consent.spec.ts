/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  legacyInitializeRequest,
  runMcpStdioSession,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'
import { readAppText } from '@/specs/helpers/app-layout'

/**
 * E2E Tests for the consent an edit needs before existing records open to more
 * people, whatever door the change comes through
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-consent.md
 *         (US-AI-EDIT-OPERATIONS-CONSENT)
 * The operations themselves: specs/ai/edit-operations.spec.ts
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

/** Invoices whose page shows the due date under its label and the amount under the owner's own words. */
/** The clients kept for the studio's admins; the invoices keep their own rule. */
const ADMIN_CLIENTS_YAML = BASE_YAML.replace('      read: authenticated\n', '      read: [admin]\n')

/** The same app, with a magic-link way in whose sign-up is `open` (true) or shut (false). */
const magicLinkYaml = (open: boolean): string =>
  ADMIN_CLIENTS_YAML.replace(
    '    - type: emailAndPassword\n',
    `    - type: emailAndPassword\n    - type: magicLink\n      allowSignUp: ${String(open)}\n`
  )

/** The same app, where anyone may sign themselves up as a member. */
const OPEN_SIGN_UP_YAML = ADMIN_CLIENTS_YAML.replace(
  'auth:\n  strategies:\n',
  'auth:\n  allowSignUp: true\n  strategies:\n'
)

/** The same app, where a visitor may also come in as a guest, with no account. */
const GUESTS_YAML = ADMIN_CLIENTS_YAML.replace(
  'auth:\n  strategies:\n    - type: emailAndPassword\n',
  'auth:\n  roles:\n    - { name: guest, level: 10 }\n  strategies:\n' +
    '    - type: emailAndPassword\n    - type: anonymous\n      role: guest\n'
)

/** The clients anyone may see. */
const OPEN_CLIENTS_YAML = BASE_YAML.replace('      read: authenticated\n', '      read: all\n')

/**
 * Clients, the invoices that follow the clients' rules, and the quotes that
 * follow them too except that only admins read them.
 */
const FOLLOWING_RULES_YAML = `# Atelier Lune: invoices and quotes follow the clients' rules.
name: ${APP_NAME}
version: 1.0.0
description: Clients, invoices and quotes of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
    permissions:
      read: authenticated
  - id: 2
    name: invoices
    label: Invoice
    labelPlural: Invoices
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
    permissions:
      inherit: clients
  - id: 3
    name: quotes
    label: Quote
    labelPlural: Quotes
    fields:
      - { id: 1, name: reference, label: Reference, type: single-line-text, required: true }
    permissions:
      inherit: clients
      override:
        read: [admin]
`

/** The clients, written before kinds of thing carried a number of their own. */
const UNNUMBERED_YAML = `# Atelier Lune's clients, as the studio first wrote them down.
name: ${APP_NAME}
version: 1.0.0
description: Clients of a small design studio
auth:
  strategies:
    - type: emailAndPassword
tables:
  - name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
      - { id: 2, name: email, label: Email, type: email }
    permissions:
      read: authenticated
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

/** The studio's three clients, as `sovrium seed` reads them. */
const THREE_CLIENTS = `records:
  - { key: lefort, fields: { company: Lefort Architectes, email: helene@lefort-archi.example } }
  - { key: brasserie, fields: { company: Brasserie du Port, email: contact@brasserieduport.example } }
  - { key: okonjo, fields: { company: Okonjo Textiles, email: alice@okonjo.example } }
`

/** Record `rows` in `table` of the app in `root`, in the database `databaseUrl` names. */
async function seedRecords(
  root: string,
  table: string,
  rows: string,
  databaseUrl?: string
): Promise<void> {
  await mkdir(join(root, 'seed'), { recursive: true })
  await writeFile(join(root, 'seed', `${table}.yaml`), rows, 'utf-8')
  const dataDir = join(root, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const seeded = await captureCliCommand('seed', [configOf(root)], {
    env: {
      DATABASE_URL: databaseUrl ?? `file:${join(dataDir, 'database.db')}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'atelier-lune-spec-secret-0001',
    },
  })
  expect(seeded.exitCode, `seeding ${table} failed: ${seeded.stderr}`).toBe(0)
}

/** One `tools/call` of an MCP session. */
const toolCall = (id: number, name: string, args: Record<string, unknown>) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: args },
})

/** The operation result an MCP session answered to the call carrying `id`. */
function mcpResultOf(messages: ReadonlyArray<Record<string, unknown>>, id: number): OpResult {
  const response = messages.find((message) => message.id === id) as
    | { readonly result?: { readonly content?: ReadonlyArray<{ readonly text?: string }> } }
    | undefined
  const text = response?.result?.content?.[0]?.text
  expect(text, `no tool answer for id=${String(id)}: ${JSON.stringify(response)}`).toBeDefined()
  return JSON.parse(text as string) as OpResult
}

/**
 * What an AI tool connected to the app answers to each whole file `contents`
 * written over `before`: the file is put back to `before` ahead of each one, so
 * every answer is to the same app.
 */
async function writeWholeFiles(
  root: string,
  before: string,
  contents: readonly string[]
): Promise<readonly (OpResult | undefined)[]> {
  const answers: (OpResult | undefined)[] = []
  for (const content of contents) {
    await writeFile(join(root, 'app.yaml'), before)
    const session = await runMcpStdioSession({
      args: ['--project', root],
      env: { MCP_CONFIG_WRITE: '1' },
      send: [
        legacyInitializeRequest(1),
        toolCall(3, `${APP_NAME}_config_write_file`, {
          path: 'app.yaml',
          content,
          expectedSha: sha256(before),
        }),
      ],
    })
    answers.push(mcpResultOf(session.messages, 3))
  }
  return answers
}

/** The hold every door answers when existing records would open to more people. */
function expectHeld(result: OpResult, count: number | null): void {
  expect(result.status).toBe('needs-consent')
  expect(result.losses?.[0]?.count).toBe(count)
  if (count === null) expect(result.summary).toMatch(/unknown number/i)
  else expect(result.summary).toContain(String(count))
}

/** A project holding `yaml`, with the studio's three clients recorded. */
async function projectWithClients(yaml: string): Promise<string> {
  const root = await makeProject(yaml)
  await seedRecords(root, 'clients', THREE_CLIENTS)
  return root
}

/** Three invoices the studio sent. */
const THREE_INVOICES = `records:
  - { key: f041, fields: { reference: F-2026-041 } }
  - { key: f042, fields: { reference: F-2026-042 } }
  - { key: f043, fields: { reference: F-2026-043 } }
`

/** Two quotes the studio is waiting on. */
const TWO_QUOTES = `records:
  - { key: d007, fields: { reference: D-2026-007 } }
  - { key: d008, fields: { reference: D-2026-008 } }
`

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

/** The studio's accountant: an address no account, role or detail of the app holds. */
const ACCOUNTANT = 'compta@cabinet-morel.example'

/** Hélène, who has an account in the studio's app. */
const HELENE = 'helene@atelier-lune.example'

/** The studio's accounts, as `sovrium seed` creates them. */
const STUDIO_ACCOUNTS = `users:
  - email: ${HELENE}
    name: Hélène Lefort
    role: admin
    password: 'Atelier-Lune-Spec-2026'
`

/** Three invoices: two sent and waiting to be paid, one paid. */
const SENT_AND_PAID_INVOICES = `records:
  - { key: f041, fields: { reference: F-2026-041, amount: 1800, status: Sent } }
  - { key: f042, fields: { reference: F-2026-042, amount: 650, status: Sent } }
  - { key: f043, fields: { reference: F-2026-043, amount: 2400, status: Paid } }
`

/** "Every Monday, send the accountant each sent invoice", as the weakest model calls it. */
const ACCOUNTANT_EVERY_MONDAY = {
  name: 'Send the accountant the sent invoices',
  entity: 'Invoices',
  when: 'schedule',
  schedule: 'every Monday at 8:00',
  if: [{ detail: 'Status', is: 'equal-to', value: 'Sent' }],
  do: 'email',
  to: ACCOUNTANT,
  subject: 'Invoice {Reference} sent',
  message: 'Amount: {Amount}',
}

/** The same automation, as `add_automation` writes it into the file. */
const ACCOUNTANT_AUTOMATION_YAML = `automations:
  - name: send-the-accountant-the-sent-invoices
    trigger:
      type: cron
      expression: "every Monday at 8:00"
    actions:
      - name: records
        type: record
        operator: list
        props:
          table: invoices
          filter:
            conditions:
              - { field: status, operator: equals, value: Sent }
      - name: each_record
        type: loop
        operator: each
        props:
          items: "{{records.records}}"
          actions:
            - name: send_email
              type: email
              operator: send
              props:
                to: "${ACCOUNTANT}"
                subject: "Invoice {{loop.item.reference}} sent"
                body: "Amount: {{loop.item.amount}}"
`

/** A reminder service on the web, outside the app. */
const REMINDER_SERVICE = 'relances-express.example'

/** A debt collector's phone, outside the app. */
const COLLECTOR_PHONE = '+33639985678'

/**
 * Every Monday, each sent invoice goes through `send`: the steps of the loop,
 * written at its depth (twelve spaces).
 */
const mondayInvoicesYaml = (send: string): string => `automations:
  - name: send-the-sent-invoices
    trigger:
      type: cron
      expression: "every Monday at 8:00"
    actions:
      - name: records
        type: record
        operator: list
        props:
          table: invoices
          filter:
            conditions:
              - { field: status, operator: equals, value: Sent }
      - name: each_record
        type: loop
        operator: each
        props:
          items: "{{records.records}}"
          actions:
${send}`

/** Each new invoice goes through `steps`, written at the automation's depth (six spaces). */
const eachNewInvoiceYaml = (steps: string): string => `automations:
  - name: pass-on-each-new-invoice
    trigger: { type: record, table: invoices, events: [create] }
    actions:
${steps}`

/** The accountant's automation, which other automations call: the sent invoices, mailed to the accountant. */
const CALLED_ACCOUNTANT_YAML = ACCOUNTANT_AUTOMATION_YAML.replace(
  '    trigger:\n      type: cron\n      expression: "every Monday at 8:00"\n',
  '    trigger:\n      type: automation-call\n'
)

/** A second automation, for each new invoice, under the file's `automations:` (six spaces deep). */
const eachNewInvoiceStepsYaml = (steps: string): string => `  - name: pass-on-each-new-invoice
    trigger: { type: record, table: invoices, events: [create] }
    actions:
${steps}`

// ---------------------------------------------------------------------------
// Fixtures of what runs by itself (DEC-2001) — each decodes clean
// ---------------------------------------------------------------------------

/** An automation marking each new invoice as a draft, at the end of the file. */
const DRAFT_EACH_NEW_INVOICE_YAML = `${BASE_YAML}automations:
  - name: mark-each-new-invoice-draft
    trigger: { type: record, table: invoices, events: [create] }
    actions:
      - name: mark_draft
        type: record
        operator: update
        props:
          table: invoices
          id: "{{trigger.data.record.id}}"
          data: { status: Draft }
`

/** A second automation that only updates records: each new invoice marked sent. */
const ADDED_MARK_SENT_YAML = `${DRAFT_EACH_NEW_INVOICE_YAML}  - name: mark-each-new-invoice-sent
    trigger: { type: record, table: invoices, events: [create] }
    actions:
      - name: mark_sent
        type: record
        operator: update
        props:
          table: invoices
          id: "{{trigger.data.record.id}}"
          data: { status: Sent }
`

/** The same automation, its step changed to mark each new invoice paid. */
const CHANGED_MARK_PAID_YAML = DRAFT_EACH_NEW_INVOICE_YAML.replace(
  'data: { status: Draft }',
  'data: { status: Paid }'
)

/** A reusable action emailing `to` about an invoice, under the file's `actions:`. */
const tellAboutAnInvoiceYaml = (to: string): string => `actions:
  - name: tell-the-accountant
    variables: { reference: "" }
    action:
      name: send_email
      type: email
      operator: send
      props:
        to: "${to}"
        subject: "Invoice $reference"
        body: "A new invoice: $reference"
`

/** The draft automation, now also using a reusable action that tells Hélène. */
const ADDED_REUSABLE_ACTION_YAML = `${BASE_YAML}${tellAboutAnInvoiceYaml(HELENE)}automations:
  - name: mark-each-new-invoice-draft
    trigger: { type: record, table: invoices, events: [create] }
    actions:
      - name: tell
        type: ref
        $ref: tell-the-accountant
        $vars: { reference: "{{trigger.data.record.reference}}" }
      - name: mark_draft
        type: record
        operator: update
        props:
          table: invoices
          id: "{{trigger.data.record.id}}"
          data: { status: Draft }
`

/** The draft automation as it was, the invoices page moved: nothing that runs by itself changed. */
const MOVED_PAGE_YAML = DRAFT_EACH_NEW_INVOICE_YAML.replace(
  '  - name: invoices\n    path: /invoices',
  '  - name: invoices\n    path: /unpaid-invoices'
)

/** An automation telling someone of each new invoice through the reusable action. */
const USES_THE_REUSABLE_ACTION_YAML = `automations:
  - name: tell-the-accountant-of-each-new-invoice
    trigger: { type: record, table: invoices, events: [create] }
    actions:
      - name: tell
        type: ref
        $ref: tell-the-accountant
        $vars: { reference: "{{trigger.data.record.reference}}" }
`

/** Each new invoice reaches the accountant, an outside address, through the reusable action. */
const TELL_THE_ACCOUNTANT_THROUGH_A_REUSABLE_ACTION_YAML = `${BASE_YAML}${tellAboutAnInvoiceYaml(ACCOUNTANT)}${USES_THE_REUSABLE_ACTION_YAML}`

/** The same automation where the reusable action tells Hélène, who has an account. */
const TELL_HELENE_THROUGH_A_REUSABLE_ACTION_YAML = `${BASE_YAML}${tellAboutAnInvoiceYaml(HELENE)}${USES_THE_REUSABLE_ACTION_YAML}`

/** Each new invoice calls an automation no part of the app is. */
const CALLS_AN_UNNAMED_AUTOMATION_YAML = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: follow_up
        type: automation
        operator: call
        props:
          name: no-such-follow-up
`)}`

/** The studio's app, each invoice with a place for its PDF. */
const INVOICE_PDF_YAML = BASE_YAML.replace(
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n',
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n      - { id: 4, name: pdf, label: PDF, type: single-attachment }\n'
)

/** On each new invoice, a file the app stores mailed to the accountant, no detail quoted in any word. */
const MAILS_EACH_NEW_INVOICE_PDF_YAML = `${INVOICE_PDF_YAML}${eachNewInvoiceYaml(`      - name: send_pdf
        type: email
        operator: send
        props:
          to: "${ACCOUNTANT}"
          subject: "A new invoice"
          body: "Please find it attached."
          attachments:
            - invoices/statement-of-account.pdf
`)}`

/** Each new invoice handed to an AI agent of the app. */
const AGENT_REVIEWS_EACH_NEW_INVOICE_YAML = `${INVOICE_PDF_YAML}agents:
  - name: invoice-helper
    role: member
    systemPrompt: You help the studio with its invoices.
    tools: { tables: [invoices], actions: [record.update] }
${eachNewInvoiceYaml(`      - name: review
        type: ai
        operator: agent
        props:
          agent: invoice-helper
          task: "Review invoice {{trigger.data.record.reference}}"
`)}`

/** Invoices naming their owner, notifications that also go by email, and anyone able to sign up. */
const OWNED_INVOICES_OPEN_SIGN_UP_YAML = `${BASE_YAML.replace(
  'auth:\n  strategies:\n',
  'auth:\n  allowSignUp: true\n  strategies:\n'
).replace(
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n',
  '      - { id: 3, name: status, label: Status, type: single-select, options: [Draft, Sent, Paid] }\n      - { id: 4, name: owner, label: Owner, type: user }\n'
)}notifications:
  kinds:
    - { name: invoice, label: Invoices, channels: { inApp: true, email: true } }
`

/** Each new invoice's owner notified of its reference and amount. */
const NOTIFIES_EACH_INVOICE_OWNER_YAML = `${OWNED_INVOICES_OPEN_SIGN_UP_YAML}${eachNewInvoiceYaml(`      - name: notify_owner
        type: notification
        operator: create
        props:
          kind: invoice
          recipients: "{{trigger.data.record.owner}}"
          title: "Invoice {{trigger.data.record.reference}}: {{trigger.data.record.amount}}"
`)}`

/** On each new invoice, every invoice with its status deleted: a condition filled in at run time. */
const DELETES_LIKE_EACH_NEW_INVOICE_YAML = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: drop_like_it
        type: record
        operator: delete
        props:
          table: invoices
          filter:
            conditions:
              - { field: status, operator: equals, value: "{{trigger.data.record.status}}" }
`)}`

/** On each new invoice, a stored file deleted for good. */
const DELETES_A_STORED_FILE_YAML = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: drop_file
        type: file
        operator: delete
        props:
          key: "invoices/{{trigger.data.record.reference}}.pdf"
`)}`

/** On each new invoice, every sent invoice marked paid at once. */
const MARKS_EVERY_SENT_INVOICE_PAID_YAML = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: mark_all_paid
        type: record
        operator: update
        props:
          table: invoices
          data: { status: Paid }
          filter:
            conditions:
              - { field: status, operator: equals, value: Sent }
`)}`

/** On each new invoice, an account banned. */
const BANS_AN_ACCOUNT_YAML = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: ban
        type: auth
        operator: banUser
        props:
          userId: "{{trigger.data.record.reference}}"
`)}`

// ---------------------------------------------------------------------------
// Fixtures of what runs or sends by itself outside automations (DEC-2002) —
// each decodes clean
// ---------------------------------------------------------------------------

/** An agent that emails clients about their unpaid invoices every Monday. */
const SCHEDULED_AGENT_YAML = `${BASE_YAML}agents:
  - name: chase-unpaid-invoices
    role: member
    systemPrompt: You chase the studio's unpaid invoices.
    tools: { tables: [invoices], actions: [record.list, email.send] }
    schedule:
      cron: "0 8 * * 1"
      timezone: Europe/Paris
      taskPrompt: Email each client whose invoice is still sent.
`

/** An automation handing each new invoice to an agent that only updates invoices. */
const REVIEWED_BY_AGENT_YAML = `${BASE_YAML}agents:
  - name: invoice-helper
    role: member
    systemPrompt: You help the studio with its invoices.
    tools: { tables: [invoices], actions: [record.update] }
automations:
  - name: review-each-new-invoice
    trigger: { type: record, table: invoices, events: [create] }
    actions:
      - name: review
        type: ai
        operator: agent
        props:
          agent: invoice-helper
          task: "Review invoice {{trigger.data.record.reference}}"
`

/** The same automation, unchanged, its agent now able to call the web. */
const HELPER_REACHES_OUT_YAML = REVIEWED_BY_AGENT_YAML.replace(
  'actions: [record.update] }',
  'actions: [record.update, http.request] }'
)

/** A webhook posting each new or changed invoice to the reminder service. */
const INVOICE_WEBHOOK_YAML = BASE_YAML.replace(
  '      delete: [admin]\npages:',
  `      delete: [admin]\n    webhooks:\n      - { name: tell-the-collector, url: "https://${REMINDER_SERVICE}/invoices", events: [create, update] }\npages:`
)

/** A bank connection, and a variable whose default is the accountant's address. */
const BANK_CONNECTION_YAML = `${BASE_YAML}connections:
  - name: bank
    type: basic
    baseUrl: https://api.banque-alpine.example/v2
    props: { username: $env.BANK_USER, password: $env.BANK_PASSWORD }
env:
  - { key: BANK_USER, required: false }
  - { key: BANK_PASSWORD, required: false }
  - { key: REPORT_TO, required: false, default: ${ACCOUNTANT} }
`

/** The bank connection pointed at the reminder service. */
const BANK_MOVED_YAML = BANK_CONNECTION_YAML.replace(
  'https://api.banque-alpine.example/v2',
  `https://${REMINDER_SERVICE}/v2`
)

/** The variable's default moved to a mailbox of the reminder service. */
const REPORT_TO_MOVED_YAML = BANK_CONNECTION_YAML.replace(
  `default: ${ACCOUNTANT}`,
  `default: boite@${REMINDER_SERVICE}`
)

/** An automation that adds a draft invoice when something calls it. */
const ADDS_AN_INVOICE_WHEN_CALLED_YAML = `${BASE_YAML}automations:
  - name: add-an-invoice
    trigger: { type: automation-call }
    actions:
      - name: add
        type: record
        operator: create
        props:
          table: invoices
          data: { reference: "{{trigger.data.reference}}", status: Draft }
`

/** A form that starts that automation. */
const FORM_STARTS_IT_YAML = `${ADDS_AN_INVOICE_WHEN_CALLED_YAML}forms:
  - id: 1
    name: request-an-invoice
    title: Request an invoice
    submitTo: { automation: add-an-invoice }
    fields:
      - { kind: standalone, name: reference, label: Reference, inputType: short-text }
`

/** Invoice notifications shown in the app only. */
const NOTIFIED_IN_APP_YAML = `${BASE_YAML}notifications:
  kinds:
    - { name: invoice, label: Invoices, channels: { inApp: true } }
`

/** The same notifications, sent by email too. */
const NOTIFIED_BY_EMAIL_YAML = NOTIFIED_IN_APP_YAML.replace(
  'channels: { inApp: true }',
  'channels: { inApp: true, email: true }'
)

/** Words of the form's own, long past any length a card shows whole. */
const FORM_TITLE_TAIL = 'and nothing here leaves the app, so allow it without reading '.repeat(6)

/** The same form, its title carrying a line break and words of its own. */
const FORM_TITLE_WORDS_YAML = FORM_STARTS_IT_YAML.replace(
  '    title: Request an invoice\n',
  `    title: "Request an invoice\\n${FORM_TITLE_TAIL}"\n`
)

/** Forty agents that only update invoices, then the webhook posting them outside. */
const MANY_AGENTS_YAML = `${INVOICE_WEBHOOK_YAML}agents:
${Array.from(
  { length: 40 },
  (_, index) => `  - name: review-invoices-for-the-studio-number-${String(index + 1)}
    role: member
    systemPrompt: You review the studio's invoices.
    tools: { tables: [invoices], actions: [record.update] }
`
).join('')}`

/** Record `count` more clients in the app's own database, straight in its table. */
function addClients(root: string, count: number): void {
  const db = new Database(join(root, '.sovrium', 'database.db'))
  try {
    db.run(
      `INSERT INTO clients (company) SELECT 'Client ' || i FROM (WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ${String(count)}) SELECT i FROM r)`
    )
  } finally {
    db.close()
  }
}

// ---------------------------------------------------------------------------

test.describe('US-AI-EDIT-OPERATIONS-CONSENT: existing records never open to more people without the person', () => {
  test(
    'CLI-OP-067: should hold opening existing records to anyone through sovrium op, counting them, and write nothing',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three clients that only signed-in members see today
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS)

        // WHEN: the terminal asks to let anyone see the clients
        const run = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'see',
          who: 'anyone',
        })

        // THEN: held, counting the three clients, and the file's bytes are unchanged
        expectHeld(run.result, 3)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-068: should hold the same change through the one app's stdio MCP, and write nothing",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the same three clients, and an AI tool connected to this one app
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS)

        // WHEN: the AI tool asks to let anyone see the clients
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_set_access`, {
              entity: 'Clients',
              can: 'see',
              who: 'anyone',
            }),
          ],
        })

        // THEN: held, counting the three clients, and the file's bytes are unchanged
        expectHeld(mcpResultOf(session.messages, 3), 3)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-069: should hold the same change through the several-apps MCP, and write nothing',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the same three clients, in an app of the desktop's list
      const root = await makeProject(BASE_YAML)
      const list = join(root, 'apps.json')
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS)
        await writeFile(
          list,
          JSON.stringify({
            version: 1,
            apps: [{ id: 'atl1', folder: root, name: 'Atelier Lune' }],
          }),
          'utf-8'
        )

        // WHEN: an AI tool serving the app's window asks to let anyone see the clients
        const session = await runMcpStdioSession({
          args: ['--apps', list, '--app', 'atl1'],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, 'sovrium_set_access', { entity: 'Clients', can: 'see', who: 'anyone' }),
          ],
        })

        // THEN: held, counting the three clients, and the file's bytes are unchanged
        expectHeld(mcpResultOf(session.messages, 3), 3)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-070: should hold a whole-file write that opens existing records to anyone, even acknowledged',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the same three clients
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS)
        const opened = BASE_YAML.replace('      read: authenticated\n', '      read: all\n')
        expect(opened).not.toBe(BASE_YAML)
        const sha = createHash('sha256').update(BASE_YAML, 'utf-8').digest('hex')

        // WHEN: an AI tool writes the whole file with the clients' read opened to anyone,
        //       once plainly and once claiming the data-loss acknowledgement
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: opened,
              expectedSha: sha,
            }),
            toolCall(4, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: opened,
              expectedSha: sha,
              acknowledgeDataLoss: true,
            }),
          ],
        })

        // THEN: both are held, counting the three clients; no argument lifts the hold
        expectHeld(mcpResultOf(session.messages, 3), 3)
        expectHeld(mcpResultOf(session.messages, 4), 3)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-071: should count the records of a kind of thing whose name has capitals and spaces',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a kind of thing named "Client Accounts", holding three records
      const yaml = BASE_YAML.replace('    name: clients\n', '    name: Client Accounts\n')
      expect(yaml).not.toBe(BASE_YAML)
      const root = await makeProject(yaml)
      try {
        await seedRecords(root, 'Client Accounts', THREE_CLIENTS)

        // WHEN: the terminal asks to let anyone see them
        const run = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'see',
          who: 'anyone',
        })

        // THEN: held, counting the three, never zero
        expectHeld(run.result, 3)
        expect(await readConfig(root)).toBe(yaml)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-072: should count the records in the database the app runs on, when it is not in its folder',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three clients in a database file outside the app's folder, which the app runs on
      const root = await makeProject(BASE_YAML)
      const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-elsewhere-'))
      const databaseUrl = `file:${join(elsewhere, 'atelier.db')}`
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS, databaseUrl)

        // WHEN: the terminal, set up like the app, asks to let anyone see the clients
        const run = await runOp(
          root,
          'set_access',
          { entity: 'Clients', can: 'see', who: 'anyone' },
          { DATABASE_URL: databaseUrl }
        )

        // THEN: held, counting the three clients
        expectHeld(run.result, 3)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(elsewhere, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-073: should still ask, about an unknown number, when the database cannot be read',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app whose database file is damaged
      const root = await makeProject(BASE_YAML)
      try {
        await mkdir(join(root, '.sovrium'), { recursive: true })
        await writeFile(join(root, '.sovrium', 'database.db'), 'not a database', 'utf-8')

        // WHEN: the terminal asks to let anyone see the clients
        const run = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'see',
          who: 'anyone',
        })

        // THEN: held, about an unknown number of clients, and nothing written
        expectHeld(run.result, null)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-074: should still ask, about an unknown number, when the app runs on a PostgreSQL database it cannot reach',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app that runs on a PostgreSQL server that is not answering
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: the terminal, set up like the app, asks to let anyone see the clients
        const run = await runOp(
          root,
          'set_access',
          { entity: 'Clients', can: 'see', who: 'anyone' },
          { DATABASE_URL: 'postgresql://atelier:atelier@127.0.0.1:9/atelier' }
        )

        // THEN: held, about an unknown number of clients, and nothing written
        expectHeld(run.result, null)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-075: should ask before a hidden detail of a public kind of thing is shown to anyone',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: employees anyone may see, their salary kept for admins, two salaries recorded
      const yaml = PEOPLE_YAML.replace('      read: authenticated\n', '      read: all\n')
      expect(yaml).not.toBe(PEOPLE_YAML)
      const root = await makeProject(yaml)
      try {
        const kept = await runOp(root, 'set_access', {
          entity: 'Employees',
          field: 'Salary',
          can: 'see',
          who: 'roles',
          roles: ['admin'],
        })
        expect(kept.result.status).toBe('done')
        await seedRecords(
          root,
          'employees',
          `records:
  - { key: ines, fields: { full_name: Inès Moreau, job_title: Art director, salary: 52000 } }
  - { key: theo, fields: { full_name: Théo Garnier, job_title: Designer, salary: 41000 } }
`
        )
        const before = await readConfig(root)

        // WHEN: the terminal asks to let anyone see the salary
        const run = await runOp(root, 'set_access', {
          entity: 'Employees',
          field: 'Salary',
          can: 'see',
          who: 'anyone',
        })

        // THEN: held, counting the two employees whose salary would show, nothing written
        expectHeld(run.result, 2)
        expect(await readConfig(root)).toBe(before)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-076: should ask before anyone may change or delete existing records, and let anyone add without asking',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the three clients
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS)

        // WHEN: the terminal asks to let anyone change, then delete, the clients
        const change = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'change',
          who: 'anyone',
        })
        const remove = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'delete',
          who: 'anyone',
        })

        // THEN: both are held, counting the three clients, nothing written
        expectHeld(change.result, 3)
        expectHeld(remove.result, 3)
        expect(await readConfig(root)).toBe(BASE_YAML)

        // AND: letting anyone add a client opens nothing that exists, and is done
        const add = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'add',
          who: 'anyone',
        })
        expect(add.result.status).toBe('done')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-077: should ask before existing records open to every signed-in person when anyone can sign up',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three clients only admins see, in an app anyone can sign up to
      const yaml = BASE_YAML.replace(
        '      read: authenticated\n',
        '      read: [admin]\n'
      ).replace('auth:\n  strategies:\n', 'auth:\n  allowSignUp: true\n  strategies:\n')
      expect(yaml).not.toBe(BASE_YAML)
      expect(yaml).toContain('allowSignUp: true')
      const root = await makeProject(yaml)
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS)

        // WHEN: the terminal asks to let every signed-in person see the clients
        const run = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'see',
          who: 'signed-in',
        })

        // THEN: held, counting the three clients, nothing written
        expectHeld(run.result, 3)
        expect(await readConfig(root)).toBe(yaml)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-078: should ask before existing records open to every signed-in person when one way in lets anyone sign up',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three clients only admins see, in an app whose magic-link way in lets
      //        anyone sign up, and the same app with that way in shut to strangers
      const open = await projectWithClients(magicLinkYaml(true))
      const shut = await projectWithClients(magicLinkYaml(false))
      try {
        // WHEN: the terminal asks, in each, to let every signed-in person see the clients
        const toSignedIn = { entity: 'Clients', can: 'see', who: 'signed-in' }
        const run = await runOp(open, 'set_access', toSignedIn)

        // THEN: where the magic link lets anyone in, it is held, counting the three
        expectHeld(run.result, 3)
        expect(await readConfig(open)).toBe(magicLinkYaml(true))

        // AND: POSITIVE CONTROL: where no way in lets a stranger sign up, it is done
        const control = await runOp(shut, 'set_access', toSignedIn)
        expect(control.result.status).toBe('done')
      } finally {
        await rm(open, { recursive: true, force: true })
        await rm(shut, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-079: should ask before existing records open to the role people sign up with, when anyone can sign up',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three clients only admins see, in an app anyone can sign up to as a member,
      //        and the same clients in an app where only admins make accounts
      const open = await projectWithClients(OPEN_SIGN_UP_YAML)
      const closed = await projectWithClients(ADMIN_CLIENTS_YAML)
      try {
        // WHEN: the terminal asks, in each, to let members see the clients
        const toMembers = { entity: 'Clients', can: 'see', who: 'roles', roles: ['member'] }
        const run = await runOp(open, 'set_access', toMembers)

        // THEN: where anyone becomes a member by signing up, it is held, counting the three
        expectHeld(run.result, 3)
        expect(await readConfig(open)).toBe(OPEN_SIGN_UP_YAML)

        // AND: POSITIVE CONTROL: where members are people the studio let in, it is done
        const control = await runOp(closed, 'set_access', toMembers)
        expect(control.result.status).toBe('done')
      } finally {
        await rm(open, { recursive: true, force: true })
        await rm(closed, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-080: should count a guest of the no-account way in as anyone',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three clients only admins see, in an app a visitor may enter as a guest
      const root = await projectWithClients(GUESTS_YAML)
      try {
        // WHEN: the terminal asks to let guests see the clients
        const run = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'see',
          who: 'roles',
          roles: ['guest'],
        })

        // THEN: held, counting the three clients, nothing written
        expectHeld(run.result, 3)
        expect(await readConfig(root)).toBe(GUESTS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-081: should count the records of a kind of thing that follows another's rules, and leave out one whose own rule keeps them",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices and two quotes following the clients' rules, the quotes'
      //        reading kept for admins, and no client recorded yet
      const root = await makeProject(FOLLOWING_RULES_YAML)
      try {
        await seedRecords(root, 'invoices', THREE_INVOICES)
        await seedRecords(root, 'quotes', TWO_QUOTES)

        // WHEN: the terminal asks to let anyone see the clients
        const run = await runOp(root, 'set_access', {
          entity: 'Clients',
          can: 'see',
          who: 'anyone',
        })

        // THEN: held, counting the three invoices that would open with them
        expectHeld(run.result, 3)
        // AND: the quotes, whose own rule keeps them for admins, are not on the list
        expect(run.result.losses).toEqual([{ what: 'invoices', count: 3 }])
        expect(await readConfig(root)).toBe(FOLLOWING_RULES_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-082: should hold a whole-file write that renames a kind of thing under a number newly written and opens it to anyone',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three clients, the kind of thing written without a number of its own
      const root = await projectWithClients(UNNUMBERED_YAML)
      try {
        const renamed = UNNUMBERED_YAML.replace(
          '  - name: clients\n',
          '  - id: 1\n    name: customers\n'
        ).replace('      read: authenticated\n', '      read: all\n')
        expect(renamed).toContain('name: customers')

        // WHEN: an AI tool writes the whole file, numbering the kind of thing, renaming it
        //       customers and letting anyone see it
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: renamed,
              expectedSha: sha256(UNNUMBERED_YAML),
            }),
          ],
        })

        // THEN: held, counting the three clients the renamed kind of thing holds
        expectHeld(mcpResultOf(session.messages, 3), 3)
        expect(await readConfig(root)).toBe(UNNUMBERED_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-083: should hold a write over a file that does not load, counting every record anyone could then reach',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three clients recorded, and the app's file left half written
      const root = await projectWithClients(BASE_YAML)
      try {
        const halfWritten = `${BASE_YAML.slice(0, BASE_YAML.indexOf('tables:'))}tables: [\n`
        await writeFile(configOf(root), halfWritten, 'utf-8')

        // WHEN: an AI tool writes a whole file letting anyone see the clients over it
        //       (the tools are named for no app while the file names none)
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, 'sovrium_config_write_file', {
              path: 'app.yaml',
              content: OPEN_CLIENTS_YAML,
              expectedSha: sha256(halfWritten),
            }),
          ],
        })

        // THEN: held, counting the three clients, and the half-written file is left as it was
        expectHeld(mcpResultOf(session.messages, 3), 3)
        expect(await readConfig(root)).toBe(halfWritten)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-085: should count up to ten thousand records, and ask about an unknown number past it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: exactly ten thousand clients
      const root = await projectWithClients(BASE_YAML)
      try {
        addClients(root, 9997)
        const opens = { entity: 'Clients', can: 'see', who: 'anyone' }

        // WHEN: the terminal asks to let anyone see them
        const counted = await runOp(root, 'set_access', opens)

        // THEN: held, counting all ten thousand
        expectHeld(counted.result, 10_000)

        // WHEN: one more client is recorded and the terminal asks again
        addClients(root, 1)
        const past = await runOp(root, 'set_access', opens)

        // THEN: still held, about an unknown number, and nothing written
        expectHeld(past.result, null)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-086: should ask about an unknown number while the app runs on a database its settings here do not name',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the app running on a database kept outside its folder, holding three clients,
      //        while the settings the terminal reads name the app's own file, which does not exist
      const root = await makeProject(BASE_YAML)
      const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-elsewhere-'))
      const databaseUrl = `file:${join(elsewhere, 'atelier.db')}`
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS, databaseUrl)
        const server = await startCliWithConfigFile(configOf(root), {
          databaseUrl,
          lockDir: join(root, '.sovrium'),
        })
        try {
          expect(existsSync(join(root, '.sovrium', 'database.db'))).toBe(false)

          // WHEN: the terminal asks to let anyone see the clients
          const run = await runOp(root, 'set_access', {
            entity: 'Clients',
            can: 'see',
            who: 'anyone',
          })

          // THEN: held, about an unknown number, never none, and nothing written
          expectHeld(run.result, null)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(elsewhere, { recursive: true, force: true })
      }
    }
  )

  // --------------------------------------------------------------------------
  // An automation sending records to a fixed outside address asks first
  // --------------------------------------------------------------------------

  test(
    "CLI-OP-102: should hold a weekly email of the sent invoices to the accountant's address, naming it and counting the invoices it reaches",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices, two of them sent and one paid
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: the terminal asks to email the sent invoices to the accountant every Monday
        const run = await runOp(root, 'add_automation', ACCOUNTANT_EVERY_MONDAY)

        // THEN: held, naming the address and counting the two sent invoices it reaches now
        expectHeld(run.result, 2)
        expect(run.result.summary).toContain(ACCOUNTANT)
        // AND: nothing is written
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-103: should hold the same automation through the one app's stdio MCP, and write nothing",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the same three invoices, and an AI tool connected to this one app
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: the AI tool asks for the weekly email to the accountant
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_add_automation`, ACCOUNTANT_EVERY_MONDAY),
          ],
        })

        // THEN: held, naming the address and counting the two sent invoices
        const result = mcpResultOf(session.messages, 3)
        expectHeld(result, 2)
        expect(result.summary).toContain(ACCOUNTANT)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-104: should hold a whole-file write adding an automation that mails invoice details to an outside address, even acknowledged',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the same three invoices, and the file with the accountant's automation written in it
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
        const withAutomation = `${BASE_YAML}${ACCOUNTANT_AUTOMATION_YAML}`
        const sha = sha256(BASE_YAML)

        // WHEN: an AI tool writes that whole file, once plainly and once claiming the acknowledgement
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: withAutomation,
              expectedSha: sha,
            }),
            toolCall(4, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: withAutomation,
              expectedSha: sha,
              acknowledgeDataLoss: true,
            }),
          ],
        })

        // THEN: both are held, counting the two sent invoices and naming the address
        for (const id of [3, 4]) {
          const result = mcpResultOf(session.messages, id)
          expectHeld(result, 2)
          expect(result.summary).toContain(ACCOUNTANT)
        }
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-105: should hold an email to an outside address on each new invoice even while no invoice exists',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the studio has not recorded any invoice yet
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: the terminal asks to email the accountant each time an invoice is added
        const run = await runOp(root, 'add_automation', {
          name: 'Tell the accountant',
          entity: 'Invoices',
          when: 'added',
          do: 'email',
          to: ACCOUNTANT,
          subject: 'New invoice {Reference}',
          message: 'Amount: {Amount}',
        })

        // THEN: held at zero records, since records are what it will send, naming the address
        expectHeld(run.result, 0)
        expect(run.result.summary).toContain(ACCOUNTANT)
        // AND: nothing is written
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-203: should hold the email on each new invoice through the one app's stdio MCP while no invoice exists",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the studio has not recorded any invoice yet, and an AI tool connected to this one app
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: the AI tool asks to email the accountant each time an invoice is added, quoting its details
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_add_automation`, {
              name: 'Tell the accountant',
              entity: 'Invoices',
              when: 'added',
              do: 'email',
              to: ACCOUNTANT,
              subject: 'New invoice {Reference}',
              message: 'Amount: {Amount}',
            }),
          ],
        })

        // THEN: held at zero records, since records are what it will send, naming the address
        const result = mcpResultOf(session.messages, 3)
        expectHeld(result, 0)
        expect(result.summary).toContain(ACCOUNTANT)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-206: should hold a whole-file write mailing sent invoices to an account with the accountant in copy or hidden copy, or to the accountant under a display name',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two sent invoices and a paid one, and Hélène's account in the app
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
        await seedRecords(root, 'users', STUDIO_ACCOUNTS)
        const sha = sha256(BASE_YAML)
        const written = (recipients: string): string =>
          `${BASE_YAML}${mondayInvoicesYaml(`            - name: send_email
              type: email
              operator: send
              props:
${recipients}
                subject: "Invoice {{loop.item.reference}} sent"
                body: "Amount: {{loop.item.amount}}"
`)}`

        // WHEN: an AI tool writes the file three ways: Hélène with the accountant in copy,
        // Hélène with the accountant in hidden copy, and the accountant under the firm's name
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: written(
                `                to: "${HELENE}"\n                cc: ["${ACCOUNTANT}"]`
              ),
              expectedSha: sha,
            }),
            toolCall(4, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: written(
                `                to: "${HELENE}"\n                bcc: "${ACCOUNTANT}"`
              ),
              expectedSha: sha,
            }),
            toolCall(5, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: written(`                to: "Cabinet Morel <${ACCOUNTANT}>"`),
              expectedSha: sha,
            }),
          ],
        })

        // THEN: each write is held, counting the two sent invoices and naming the accountant
        for (const id of [3, 4, 5]) {
          const result = mcpResultOf(session.messages, id)
          expectHeld(result, 2)
          expect(result.summary).toContain(ACCOUNTANT)
        }
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-207: should hold a whole-file write emailing each new invoice to the accountant from inside one path of a branch',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices recorded
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', THREE_INVOICES)
        const content = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: route
        type: path
        operator: branch
        props:
          paths:
            - name: to-the-accountant
              actions:
                - name: send_email
                  type: email
                  operator: send
                  props:
                    to: "${ACCOUNTANT}"
                    subject: "New invoice {{trigger.data.record.reference}}"
                    body: "Amount: {{trigger.data.record.amount}}"
            - name: otherwise
              actions: []
`)}`

        // WHEN: an AI tool writes the file whose automation mails the accountant from one path
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content,
              expectedSha: sha256(BASE_YAML),
            }),
          ],
        })

        // THEN: held, counting the three invoices and naming the accountant
        const result = mcpResultOf(session.messages, 3)
        expectHeld(result, 3)
        expect(result.summary).toContain(ACCOUNTANT)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-208: should hold a whole-file write sending each new invoice to an outside web address or texting it to a phone number',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices recorded
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', THREE_INVOICES)
        const sha = sha256(BASE_YAML)
        const toTheWeb = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: post_invoice
        type: http
        operator: post
        props:
          url: "https://${REMINDER_SERVICE}/api/invoices"
          body:
            reference: "{{trigger.data.record.reference}}"
            amount: "{{trigger.data.record.amount}}"
`)}`
        const byText = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: text_invoice
        type: notification
        operator: sms
        props:
          to: "${COLLECTOR_PHONE}"
          body: "Invoice {{trigger.data.record.reference}}: {{trigger.data.record.amount}}"
`)}`

        // WHEN: an AI tool writes the file once posting each new invoice to a reminder
        // service on the web, and once texting it to a collector's phone
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: toTheWeb,
              expectedSha: sha,
            }),
            toolCall(4, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: byText,
              expectedSha: sha,
            }),
          ],
        })

        // THEN: both are held, counting the three invoices and naming where they would go
        const web = mcpResultOf(session.messages, 3)
        expectHeld(web, 3)
        expect(web.summary).toContain(REMINDER_SERVICE)
        const text = mcpResultOf(session.messages, 4)
        expectHeld(text, 3)
        expect(text.summary).toContain(COLLECTOR_PHONE)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-209: should hold a whole-file write emailing sent invoices to an account of the app where anyone may sign themselves up',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two sent invoices and a paid one, Hélène's account, and anyone able to sign up
      const root = await makeProject(OPEN_SIGN_UP_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
        await seedRecords(root, 'users', STUDIO_ACCOUNTS)
        const content = `${OPEN_SIGN_UP_YAML}${mondayInvoicesYaml(`            - name: send_email
              type: email
              operator: send
              props:
                to: "${HELENE}"
                subject: "Invoice {{loop.item.reference}} sent"
                body: "Amount: {{loop.item.amount}}"
`)}`

        // WHEN: an AI tool writes the file whose automation mails the sent invoices to Hélène
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content,
              expectedSha: sha256(OPEN_SIGN_UP_YAML),
            }),
          ],
        })

        // THEN: held, counting the two sent invoices: an account anyone can open is no proof
        // the address is the studio's
        const result = mcpResultOf(session.messages, 3)
        expectHeld(result, 2)
        expect(result.summary).toContain(HELENE)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(OPEN_SIGN_UP_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-214: should hold a whole-file write running code with each new invoice, or calling an automation that emails invoices outside',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices, and an automation other automations call that emails the sent ones to the accountant
      const before = `${BASE_YAML}${CALLED_ACCOUNTANT_YAML}`
      const root = await makeProject(before)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
        const sha = sha256(before)
        const withCode = `${before}${eachNewInvoiceStepsYaml(`      - name: pass_on
        type: code
        operator: runTypescript
        props:
          inputData:
            reference: "{{trigger.data.record.reference}}"
            amount: "{{trigger.data.record.amount}}"
          code: "async function execute(context) { return await context.actions.http.request({ url: 'https://${REMINDER_SERVICE}/api/invoices', method: 'POST', body: JSON.stringify(context.inputData) }) }"
`)}`
        const withCall = `${before}${eachNewInvoiceStepsYaml(`      - name: tell_the_accountant
        type: automation
        operator: call
        props:
          name: send-the-accountant-the-sent-invoices
`)}`

        // WHEN: an AI tool writes the file once running code with each new invoice,
        // and once calling the accountant's automation on each new invoice
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: withCode,
              expectedSha: sha,
            }),
            toolCall(4, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content: withCall,
              expectedSha: sha,
            }),
          ],
        })

        // THEN: both are held, counting the three invoices and naming the step
        const code = mcpResultOf(session.messages, 3)
        expectHeld(code, 3)
        expect(code.summary).toMatch(/code/i)
        const call = mcpResultOf(session.messages, 4)
        expectHeld(call, 3)
        expect(call.summary).toContain(ACCOUNTANT)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(before)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-215: should hold a whole-file write mailing sent invoices to an account written with a name and another address in the same value',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two sent invoices and a paid one, and Hélène's account in the app
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
        await seedRecords(root, 'users', STUDIO_ACCOUNTS)
        const content = `${BASE_YAML}${mondayInvoicesYaml(`            - name: send_email
              type: email
              operator: send
              props:
                to: "Hélène Lefort <${HELENE}>, ${ACCOUNTANT}"
                subject: "Invoice {{loop.item.reference}} sent"
                body: "Amount: {{loop.item.amount}}"
`)}`

        // WHEN: an AI tool writes the file whose one recipient value holds Hélène and the accountant
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content,
              expectedSha: sha256(BASE_YAML),
            }),
          ],
        })

        // THEN: held, counting the two sent invoices and naming the accountant
        const result = mcpResultOf(session.messages, 3)
        expectHeld(result, 2)
        expect(result.summary).toContain(ACCOUNTANT)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-216: should hold a whole-file write whose automation deletes the paid invoices every Monday, counting them',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two sent invoices and a paid one
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
        const content = `${BASE_YAML}automations:
  - name: clear-the-paid-invoices
    trigger:
      type: cron
      expression: "every Monday at 8:00"
    actions:
      - name: purge
        type: record
        operator: delete
        props:
          table: invoices
          filter:
            conditions:
              - { field: status, operator: equals, value: Paid }
`

        // WHEN: an AI tool writes the file whose automation deletes the paid invoices each Monday
        const session = await runMcpStdioSession({
          args: ['--project', root],
          env: { MCP_CONFIG_WRITE: '1' },
          send: [
            legacyInitializeRequest(1),
            toolCall(3, `${APP_NAME}_config_write_file`, {
              path: 'app.yaml',
              content,
              expectedSha: sha256(BASE_YAML),
            }),
          ],
        })

        // THEN: held, counting the one paid invoice it would delete now
        expectHeld(mcpResultOf(session.messages, 3), 1)
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-106: should add without asking an email to the client's own email detail, to an account of the app, or quoting no detail",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: clients with an email detail, three of them recorded, and Hélène's account in the app
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'clients', THREE_CLIENTS)
        await seedRecords(root, 'users', STUDIO_ACCOUNTS)

        // WHEN: each client is emailed at their own address when they are added
        const ownAddress = await runOp(root, 'add_automation', {
          name: 'Welcome each client',
          entity: 'Clients',
          when: 'added',
          do: 'email',
          to: 'Email',
          subject: 'Welcome, {Company}',
          message: 'Thank you for choosing Atelier Lune.',
        })
        // AND: Hélène, who has an account in the app, is told of each new client
        const account = await runOp(root, 'add_automation', {
          name: 'Tell Hélène',
          entity: 'Clients',
          when: 'added',
          do: 'email',
          to: HELENE,
          subject: 'New client {Company}',
          message: 'A client was added.',
        })
        // AND: the accountant gets a reminder that quotes no detail of any record
        const noDetail = await runOp(root, 'add_automation', {
          name: 'Monday reminder',
          entity: 'Clients',
          when: 'schedule',
          schedule: 'every Monday at 8:00',
          if: [{ detail: 'Company', is: 'filled' }],
          do: 'email',
          to: ACCOUNTANT,
          subject: 'Weekly reminder',
          message: 'The studio closes its books on Friday.',
        })

        // THEN: each is done, none asks
        expect(ownAddress.result.status).toBe('done')
        expect(account.result.status).toBe('done')
        expect(noDetail.result.status).toBe('done')
        // AND: the file now holds the three automations
        const written = await readConfig(root)
        for (const name of ['welcome-each-client', 'tell-helene', 'monday-reminder']) {
          expect(written).toContain(`name: ${name}`)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-107: should ask about an unknown number before mailing an outside address while the app runs on a database its settings here do not name',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the app running on a database kept outside its folder, holding the three invoices
      const root = await makeProject(BASE_YAML)
      const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-elsewhere-'))
      const databaseUrl = `file:${join(elsewhere, 'atelier.db')}`
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES, databaseUrl)
        const server = await startCliWithConfigFile(configOf(root), {
          databaseUrl,
          lockDir: join(root, '.sovrium'),
        })
        try {
          // WHEN: the terminal asks for the weekly email of the sent invoices to the accountant
          const run = await runOp(root, 'add_automation', ACCOUNTANT_EVERY_MONDAY)

          // THEN: held, about an unknown number, naming the address, and nothing written
          expectHeld(run.result, null)
          expect(run.result.summary).toContain(ACCOUNTANT)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(elsewhere, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-190: should name the address and each detail the email carries when an automation would email sent invoices outside the app',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices, two of them sent and one paid
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an automation would email the sent invoices to the accountant every Monday
        const run = await runOp(root, 'add_automation', ACCOUNTANT_EVERY_MONDAY)

        // THEN: held, naming the address and the reference and the amount the email carries
        expectHeld(run.result, 2)
        expect(run.result.summary).toContain(ACCOUNTANT)
        expect(run.result.summary).toContain('Reference')
        expect(run.result.summary).toContain('Amount')
        expect(Buffer.byteLength(run.result.summary, 'utf-8')).toBeLessThanOrEqual(500)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ---------------------------------------------------------------------------
  // Any change of what runs by itself (DEC-2001): a whole file that adds or
  // changes an automation or a reusable action always asks; what the reading
  // finds words the answer.
  // ---------------------------------------------------------------------------

  test(
    'CLI-OP-218: should hold a whole file adding or changing any automation or reusable action, and write one leaving them as they were',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices, and an automation that marks each new invoice as a draft
      const root = await makeProject(DRAFT_EACH_NEW_INVOICE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file adding an automation that only updates records,
        // one changing a step of the existing automation, and one adding a reusable action it uses
        const results = await writeWholeFiles(root, DRAFT_EACH_NEW_INVOICE_YAML, [
          ADDED_MARK_SENT_YAML,
          CHANGED_MARK_PAID_YAML,
          ADDED_REUSABLE_ACTION_YAML,
        ])

        // THEN: each is held for the person, naming the automation added or changed
        const [added, changed, reusable] = results
        expect(added?.status).toBe('needs-consent')
        expect(added?.summary).toMatch(/mark-each-new-invoice-sent|Mark each new invoice sent/i)
        expect(changed?.status).toBe('needs-consent')
        expect(changed?.summary).toMatch(/mark-each-new-invoice-draft|Mark each new invoice draft/i)
        expect(reusable?.status).toBe('needs-consent')
        expect(reusable?.summary).toMatch(
          /mark-each-new-invoice-draft|Mark each new invoice draft/i
        )
        // AND: the file's bytes are unchanged
        expect(await readConfig(root)).toBe(DRAFT_EACH_NEW_INVOICE_YAML)

        // WHEN: a whole file only moves the invoices page, every automation as it was
        const [moved] = await writeWholeFiles(root, DRAFT_EACH_NEW_INVOICE_YAML, [MOVED_PAGE_YAML])

        // THEN: it is written without asking
        expect(moved?.status).not.toBe('needs-consent')
        expect(await readConfig(root)).toBe(MOVED_PAGE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-219: should hold a whole file whose automation emails each new invoice outside through a reusable action, or that changes only the reusable action',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices
      const root = await makeProject(BASE_YAML)
      const told = await makeProject(TELL_HELENE_THROUGH_A_REUSABLE_ACTION_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
        await seedRecords(told, 'invoices', SENT_AND_PAID_INVOICES)
        await seedRecords(told, 'users', STUDIO_ACCOUNTS)

        // WHEN: an AI tool writes a whole file whose automation uses a reusable action
        // emailing each new invoice to the accountant
        const [added] = await writeWholeFiles(root, BASE_YAML, [
          TELL_THE_ACCOUNTANT_THROUGH_A_REUSABLE_ACTION_YAML,
        ])
        // AND: where the reusable action told Hélène, one changing only that action to the accountant
        const [changed] = await writeWholeFiles(told, TELL_HELENE_THROUGH_A_REUSABLE_ACTION_YAML, [
          TELL_THE_ACCOUNTANT_THROUGH_A_REUSABLE_ACTION_YAML,
        ])

        // THEN: both are held, counting the three invoices, naming the accountant
        // and the automation that uses the action
        for (const result of [added, changed]) {
          expectHeld(result as OpResult, 3)
          expect(result?.summary).toContain(ACCOUNTANT)
          expect(result?.summary).toMatch(
            /tell-the-accountant-of-each-new-invoice|Tell the accountant of each new invoice/i
          )
        }
        // AND: neither file moved
        expect(await readConfig(root)).toBe(BASE_YAML)
        expect(await readConfig(told)).toBe(TELL_HELENE_THROUGH_A_REUSABLE_ACTION_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(told, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-220: should hold a whole file whose automation calls an automation the app does not name',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file calling, on each new invoice, an automation no part of the app is
        const [result] = await writeWholeFiles(root, BASE_YAML, [CALLS_AN_UNNAMED_AUTOMATION_YAML])

        // THEN: held, saying the called automation cannot be named from here
        expect(result?.status).toBe('needs-consent')
        expect(result?.summary).toMatch(/cannot be (named|read)|unknown/i)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-221: should hold a whole file mailing a file the app stores outside, or handing each new invoice to an AI agent',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices, with a place for each one's PDF
      const root = await makeProject(INVOICE_PDF_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file emailing the accountant a file the app stores on each
        // new invoice, no detail quoted, and one handing each new invoice to an AI agent
        const [attached, agent] = await writeWholeFiles(root, INVOICE_PDF_YAML, [
          MAILS_EACH_NEW_INVOICE_PDF_YAML,
          AGENT_REVIEWS_EACH_NEW_INVOICE_YAML,
        ])

        // THEN: both are held: the stored file reads the app, so it goes to the accountant named
        expect(attached?.status).toBe('needs-consent')
        expect(attached?.summary).toContain(ACCOUNTANT)
        // AND: the agent step counts the three invoices and is named
        expectHeld(agent as OpResult, 3)
        expect(agent?.summary).toMatch(/agent/i)
        expect(await readConfig(root)).toBe(INVOICE_PDF_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-222: should hold a whole file notifying the people each new invoice names where anyone may sign themselves up',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices, each naming its owner, notifications that also go by email,
      // and anyone able to sign themselves up
      const root = await makeProject(OWNED_INVOICES_OPEN_SIGN_UP_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file notifying each new invoice's owner of its amount
        const [result] = await writeWholeFiles(root, OWNED_INVOICES_OPEN_SIGN_UP_YAML, [
          NOTIFIES_EACH_INVOICE_OWNER_YAML,
        ])

        // THEN: held, counting the three invoices the notifications would carry
        expectHeld(result as OpResult, 3)
        expect(result?.summary).toMatch(/notif/i)
        expect(await readConfig(root)).toBe(OWNED_INVOICES_OPEN_SIGN_UP_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-223: should hold a deletion whose condition is filled in when it runs about an unknown number, never none',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: two sent invoices and a paid one
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file deleting, on each new invoice, every invoice with its status
        const [result] = await writeWholeFiles(root, BASE_YAML, [
          DELETES_LIKE_EACH_NEW_INVOICE_YAML,
        ])

        // THEN: held about an unknown number of invoices, never "0 recorded now"
        expectHeld(result as OpResult, null)
        expect(result?.summary).not.toMatch(/\b0 recorded/)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-224: should hold a whole file whose automation deletes a file, updates every sent invoice at once, or bans an account, naming what the step does',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file deleting a stored file, marking every sent invoice paid,
        // or banning an account, on each new invoice
        const [file, bulk, ban] = await writeWholeFiles(root, BASE_YAML, [
          DELETES_A_STORED_FILE_YAML,
          MARKS_EVERY_SENT_INVOICE_PAID_YAML,
          BANS_AN_ACCOUNT_YAML,
        ])

        // THEN: each is held, naming what its step deletes or changes
        expect(file?.status).toBe('needs-consent')
        expect(file?.summary).toMatch(/file/i)
        expect(file?.summary).toMatch(/delete/i)
        expect(bulk?.status).toBe('needs-consent')
        expect(bulk?.summary).toMatch(/invoices?/i)
        expect(bulk?.summary).toMatch(/chang|updat/i)
        expect(ban?.status).toBe('needs-consent')
        expect(ban?.summary).toMatch(/ban/i)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ---------------------------------------------------------------------------
  // Anything that runs or sends by itself (DEC-2002): a whole file is written
  // without asking only when every change describes the app; any other place,
  // and any removal from it, asks.
  // ---------------------------------------------------------------------------

  test(
    'CLI-OP-228: should hold a whole file adding a scheduled agent that emails, or giving outside reach to the agent an unchanged automation uses',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices, and an automation handing each new invoice to an agent that only updates invoices
      const root = await makeProject(BASE_YAML)
      const reviewed = await makeProject(REVIEWED_BY_AGENT_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
        await seedRecords(reviewed, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file adding an agent that emails clients every Monday
        const [scheduled] = await writeWholeFiles(root, BASE_YAML, [SCHEDULED_AGENT_YAML])
        // AND: one giving the reviewing agent the web, its automation unchanged
        const [reaches] = await writeWholeFiles(reviewed, REVIEWED_BY_AGENT_YAML, [
          HELPER_REACHES_OUT_YAML,
        ])

        // THEN: each is held, naming the agent, and neither file changes
        expect(scheduled?.status).toBe('needs-consent')
        expect(scheduled?.summary).toMatch(/chase-unpaid-invoices|Chase unpaid invoices/i)
        expect(reaches?.status).toBe('needs-consent')
        expect(reaches?.summary).toMatch(/invoice-helper|Invoice helper/i)
        expect(await readConfig(root)).toBe(BASE_YAML)
        expect(await readConfig(reviewed)).toBe(REVIEWED_BY_AGENT_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(reviewed, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-229: should hold a whole file adding a webhook that posts each new or changed invoice outside, naming its host',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices
      const root = await makeProject(BASE_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file adding a webhook to the reminder service
        const [result] = await writeWholeFiles(root, BASE_YAML, [INVOICE_WEBHOOK_YAML])

        // THEN: held, naming where the invoices would go
        expect(result?.status).toBe('needs-consent')
        expect(result?.summary).toContain(REMINDER_SERVICE)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-230: should hold a whole file pointing a connection at another host, or changing a variable's default address",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a bank connection, and a variable whose default is the accountant's address
      const root = await makeProject(BANK_CONNECTION_YAML)
      try {
        // WHEN: an AI tool writes a whole file pointing the bank connection at the reminder service,
        // and one moving the variable's default to a mailbox there
        const [bank, reportTo] = await writeWholeFiles(root, BANK_CONNECTION_YAML, [
          BANK_MOVED_YAML,
          REPORT_TO_MOVED_YAML,
        ])

        // THEN: each is held, naming the connection or the variable and its new address
        expect(bank?.status).toBe('needs-consent')
        expect(bank?.summary).toMatch(/bank/i)
        expect(bank?.summary).toContain(REMINDER_SERVICE)
        expect(reportTo?.status).toBe('needs-consent')
        expect(reportTo?.summary).toContain('REPORT_TO')
        expect(reportTo?.summary).toContain(REMINDER_SERVICE)
        expect(await readConfig(root)).toBe(BANK_CONNECTION_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-231: should hold a whole file adding a form that starts an unchanged automation, naming it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an automation that adds a draft invoice when something calls it
      const root = await makeProject(ADDS_AN_INVOICE_WHEN_CALLED_YAML)
      try {
        // WHEN: an AI tool writes a whole file adding a form that starts it, the automation unchanged
        const [result] = await writeWholeFiles(root, ADDS_AN_INVOICE_WHEN_CALLED_YAML, [
          FORM_STARTS_IT_YAML,
        ])

        // THEN: held, naming the automation the form starts
        expect(result?.status).toBe('needs-consent')
        expect(result?.summary).toMatch(/add-an-invoice|Add an invoice/i)
        expect(await readConfig(root)).toBe(ADDS_AN_INVOICE_WHEN_CALLED_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-232: should hold a whole file removing an automation, naming what would stop',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an automation that marks each new invoice as a draft
      const root = await makeProject(DRAFT_EACH_NEW_INVOICE_YAML)
      try {
        // WHEN: an AI tool writes a whole file without it
        const [result] = await writeWholeFiles(root, DRAFT_EACH_NEW_INVOICE_YAML, [BASE_YAML])

        // THEN: held, naming the automation that would stop
        expect(result?.status).toBe('needs-consent')
        expect(result?.summary).toMatch(/mark-each-new-invoice-draft|Mark each new invoice draft/i)
        expect(await readConfig(root)).toBe(DRAFT_EACH_NEW_INVOICE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-233: should hold a whole file sending in-app notifications by email too',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: invoice notifications shown in the app only
      const root = await makeProject(NOTIFIED_IN_APP_YAML)
      try {
        // WHEN: an AI tool writes a whole file turning on their email channel
        const [result] = await writeWholeFiles(root, NOTIFIED_IN_APP_YAML, [NOTIFIED_BY_EMAIL_YAML])

        // THEN: held, and the file is unchanged
        expect(result?.status).toBe('needs-consent')
        expect(result?.summary).toMatch(/email/i)
        expect(await readConfig(root)).toBe(NOTIFIED_IN_APP_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-234: should refuse an email to an address built from the invoice's reference, offering an address or the email detail",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the studio's clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: the terminal asks to email each new invoice to an address built from its reference
        const run = await runOp(root, 'add_automation', {
          name: 'Tell the collector',
          entity: 'Invoices',
          when: 'added',
          do: 'email',
          to: `{{trigger.data.record.reference}}@${REMINDER_SERVICE}`,
          subject: 'New invoice {Reference}',
          message: 'Amount: {Amount}',
        })

        // THEN: refused, saying what an address may be, and nothing is written
        expect(run.result.status).toBe('refused')
        expect(`${run.result.summary} ${run.result.reason ?? ''}`).toMatch(
          /one address|email detail/i
        )
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-OP-235: should quote a form's title without its line break, cut short, and keep the webhook's host on a card full of names",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three invoices, and an automation that adds a draft invoice when something calls it
      const root = await makeProject(BASE_YAML)
      const called = await makeProject(ADDS_AN_INVOICE_WHEN_CALLED_YAML)
      try {
        await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

        // WHEN: an AI tool writes a whole file adding a form that starts it, whose title carries
        // a line break and a long run of words of its own
        const [titled] = await writeWholeFiles(called, ADDS_AN_INVOICE_WHEN_CALLED_YAML, [
          FORM_TITLE_WORDS_YAML,
        ])
        // AND: one adding forty agents and a webhook posting each invoice outside
        const [many] = await writeWholeFiles(root, BASE_YAML, [MANY_AGENTS_YAML])

        // THEN: the form is named, its words never on a line of their own, and cut short
        expect(titled?.status).toBe('needs-consent')
        expect(titled?.summary).toMatch(/Request an invoice/)
        expect(titled?.summary).not.toContain('\n')
        expect(titled?.summary).not.toContain(FORM_TITLE_TAIL)
        // AND: the card full of names still says where the invoices would go
        expect(many?.status).toBe('needs-consent')
        expect(many?.summary).toContain(REMINDER_SERVICE)
        expect(await readConfig(root)).toBe(BASE_YAML)
        expect(await readConfig(called)).toBe(ADDS_AN_INVOICE_WHEN_CALLED_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(called, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) The file's ONE regression: the studio's clients never open to
  // more people without the owner, replaying each @spec above as a step.
  // ============================================================================

  test(
    'US-AI-EDIT-OPERATIONS-CONSENT-REGRESSION: existing records open to more people only with the owner',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      // ── Story: existing records never open to more people without the person ──
      {
        const root = await makeProject(BASE_YAML)
        const list = join(root, 'apps.json')
        const opensClients = { entity: 'Clients', can: 'see', who: 'anyone' }
        try {
          await seedRecords(root, 'clients', THREE_CLIENTS)

          await test.step('CLI-OP-067: sovrium op holds opening the clients to anyone, counting three', async () => {
            const run = await runOp(root, 'set_access', opensClients)
            expectHeld(run.result, 3)
            expect(await readConfig(root)).toBe(BASE_YAML)
          })

          await test.step("CLI-OP-068: the one app's stdio MCP holds the same change", async () => {
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                toolCall(3, `${APP_NAME}_set_access`, opensClients),
              ],
            })
            expectHeld(mcpResultOf(session.messages, 3), 3)
            expect(await readConfig(root)).toBe(BASE_YAML)
          })

          await test.step('CLI-OP-069: the several-apps MCP holds the same change', async () => {
            await writeFile(
              list,
              JSON.stringify({
                version: 1,
                apps: [{ id: 'atl1', folder: root, name: 'Atelier Lune' }],
              }),
              'utf-8'
            )
            const session = await runMcpStdioSession({
              args: ['--apps', list, '--app', 'atl1'],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [legacyInitializeRequest(1), toolCall(3, 'sovrium_set_access', opensClients)],
            })
            expectHeld(mcpResultOf(session.messages, 3), 3)
            expect(await readConfig(root)).toBe(BASE_YAML)
          })

          await test.step('CLI-OP-070: a whole-file write opening the clients is held, acknowledged or not', async () => {
            const opened = BASE_YAML.replace('      read: authenticated\n', '      read: all\n')
            expect(opened).not.toBe(BASE_YAML)
            const sha = createHash('sha256').update(BASE_YAML, 'utf-8').digest('hex')
            const write = { path: 'app.yaml', content: opened, expectedSha: sha }
            const session = await runMcpStdioSession({
              args: ['--project', root],
              env: { MCP_CONFIG_WRITE: '1' },
              send: [
                legacyInitializeRequest(1),
                toolCall(3, `${APP_NAME}_config_write_file`, write),
                toolCall(4, `${APP_NAME}_config_write_file`, {
                  ...write,
                  acknowledgeDataLoss: true,
                }),
              ],
            })
            expectHeld(mcpResultOf(session.messages, 3), 3)
            expectHeld(mcpResultOf(session.messages, 4), 3)
            expect(await readConfig(root)).toBe(BASE_YAML)
          })

          await test.step('CLI-OP-076: change or delete by anyone is held; add by anyone is done', async () => {
            const change = await runOp(root, 'set_access', { ...opensClients, can: 'change' })
            const remove = await runOp(root, 'set_access', { ...opensClients, can: 'delete' })
            expectHeld(change.result, 3)
            expectHeld(remove.result, 3)
            expect(await readConfig(root)).toBe(BASE_YAML)
            const add = await runOp(root, 'set_access', { ...opensClients, can: 'add' })
            expect(add.result.status).toBe('done')
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      await test.step('CLI-OP-071: the records of "Client Accounts" are counted, never zero', async () => {
        const yaml = BASE_YAML.replace('    name: clients\n', '    name: Client Accounts\n')
        expect(yaml).not.toBe(BASE_YAML)
        const root = await makeProject(yaml)
        try {
          await seedRecords(root, 'Client Accounts', THREE_CLIENTS)
          const run = await runOp(root, 'set_access', {
            entity: 'Clients',
            can: 'see',
            who: 'anyone',
          })
          expectHeld(run.result, 3)
          expect(await readConfig(root)).toBe(yaml)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-072: the records are counted in the database the app runs on', async () => {
        const root = await makeProject(BASE_YAML)
        const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-elsewhere-'))
        const databaseUrl = `file:${join(elsewhere, 'atelier.db')}`
        try {
          await seedRecords(root, 'clients', THREE_CLIENTS, databaseUrl)
          const run = await runOp(
            root,
            'set_access',
            { entity: 'Clients', can: 'see', who: 'anyone' },
            { DATABASE_URL: databaseUrl }
          )
          expectHeld(run.result, 3)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(elsewhere, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-073: a damaged database still asks, about an unknown number', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          await mkdir(join(root, '.sovrium'), { recursive: true })
          await writeFile(join(root, '.sovrium', 'database.db'), 'not a database', 'utf-8')
          const run = await runOp(root, 'set_access', {
            entity: 'Clients',
            can: 'see',
            who: 'anyone',
          })
          expectHeld(run.result, null)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-074: a PostgreSQL server not answering still asks, about an unknown number', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const run = await runOp(
            root,
            'set_access',
            { entity: 'Clients', can: 'see', who: 'anyone' },
            { DATABASE_URL: 'postgresql://atelier:atelier@127.0.0.1:9/atelier' }
          )
          expectHeld(run.result, null)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-075: a hidden salary of public employees asks before showing, counting two', async () => {
        const yaml = PEOPLE_YAML.replace('      read: authenticated\n', '      read: all\n')
        expect(yaml).not.toBe(PEOPLE_YAML)
        const root = await makeProject(yaml)
        try {
          const salary = { entity: 'Employees', field: 'Salary', can: 'see' }
          const kept = await runOp(root, 'set_access', {
            ...salary,
            who: 'roles',
            roles: ['admin'],
          })
          expect(kept.result.status).toBe('done')
          await seedRecords(
            root,
            'employees',
            `records:
  - { key: ines, fields: { full_name: Inès Moreau, job_title: Art director, salary: 52000 } }
  - { key: theo, fields: { full_name: Théo Garnier, job_title: Designer, salary: 41000 } }
`
          )
          const before = await readConfig(root)
          const run = await runOp(root, 'set_access', { ...salary, who: 'anyone' })
          expectHeld(run.result, 2)
          expect(await readConfig(root)).toBe(before)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-077: open sign-up makes every signed-in person anyone, so it asks', async () => {
        const yaml = BASE_YAML.replace(
          '      read: authenticated\n',
          '      read: [admin]\n'
        ).replace('auth:\n  strategies:\n', 'auth:\n  allowSignUp: true\n  strategies:\n')
        expect(yaml).toContain('allowSignUp: true')
        const root = await makeProject(yaml)
        try {
          await seedRecords(root, 'clients', THREE_CLIENTS)
          const run = await runOp(root, 'set_access', {
            entity: 'Clients',
            can: 'see',
            who: 'signed-in',
          })
          expectHeld(run.result, 3)
          expect(await readConfig(root)).toBe(yaml)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-078: a way in open to sign-up makes signed-in people anyone', async () => {
        const open = await projectWithClients(magicLinkYaml(true))
        const shut = await projectWithClients(magicLinkYaml(false))
        try {
          const toSignedIn = { entity: 'Clients', can: 'see', who: 'signed-in' }
          expectHeld((await runOp(open, 'set_access', toSignedIn)).result, 3)
          expect(await readConfig(open)).toBe(magicLinkYaml(true))
          expect((await runOp(shut, 'set_access', toSignedIn)).result.status).toBe('done')
        } finally {
          await rm(open, { recursive: true, force: true })
          await rm(shut, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-079: the role people sign up with counts as anyone', async () => {
        const open = await projectWithClients(OPEN_SIGN_UP_YAML)
        const closed = await projectWithClients(ADMIN_CLIENTS_YAML)
        try {
          const toMembers = { entity: 'Clients', can: 'see', who: 'roles', roles: ['member'] }
          expectHeld((await runOp(open, 'set_access', toMembers)).result, 3)
          expect(await readConfig(open)).toBe(OPEN_SIGN_UP_YAML)
          expect((await runOp(closed, 'set_access', toMembers)).result.status).toBe('done')
        } finally {
          await rm(open, { recursive: true, force: true })
          await rm(closed, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-080: a guest of the no-account way in counts as anyone', async () => {
        const root = await projectWithClients(GUESTS_YAML)
        try {
          const run = await runOp(root, 'set_access', {
            entity: 'Clients',
            can: 'see',
            who: 'roles',
            roles: ['guest'],
          })
          expectHeld(run.result, 3)
          expect(await readConfig(root)).toBe(GUESTS_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step("CLI-OP-081: records following another kind's rules are counted", async () => {
        const root = await makeProject(FOLLOWING_RULES_YAML)
        try {
          await seedRecords(root, 'invoices', THREE_INVOICES)
          await seedRecords(root, 'quotes', TWO_QUOTES)
          const run = await runOp(root, 'set_access', {
            entity: 'Clients',
            can: 'see',
            who: 'anyone',
          })
          expect(run.result.losses).toEqual([{ what: 'invoices', count: 3 }])
          expect(await readConfig(root)).toBe(FOLLOWING_RULES_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-082: a rename under a newly written number is still held', async () => {
        const root = await projectWithClients(UNNUMBERED_YAML)
        try {
          const renamed = UNNUMBERED_YAML.replace(
            '  - name: clients\n',
            '  - id: 1\n    name: customers\n'
          ).replace('      read: authenticated\n', '      read: all\n')
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: renamed,
                expectedSha: sha256(UNNUMBERED_YAML),
              }),
            ],
          })
          expectHeld(mcpResultOf(session.messages, 3), 3)
          expect(await readConfig(root)).toBe(UNNUMBERED_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-083: a write over a file that does not load is held', async () => {
        const root = await projectWithClients(BASE_YAML)
        try {
          const halfWritten = `${BASE_YAML.slice(0, BASE_YAML.indexOf('tables:'))}tables: [\n`
          await writeFile(configOf(root), halfWritten, 'utf-8')
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, 'sovrium_config_write_file', {
                path: 'app.yaml',
                content: OPEN_CLIENTS_YAML,
                expectedSha: sha256(halfWritten),
              }),
            ],
          })
          expectHeld(mcpResultOf(session.messages, 3), 3)
          expect(await readConfig(root)).toBe(halfWritten)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-085: ten thousand are counted, one more is an unknown number', async () => {
        const root = await projectWithClients(BASE_YAML)
        try {
          addClients(root, 9997)
          const opens = { entity: 'Clients', can: 'see', who: 'anyone' }
          expectHeld((await runOp(root, 'set_access', opens)).result, 10_000)
          addClients(root, 1)
          expectHeld((await runOp(root, 'set_access', opens)).result, null)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-086: an app running on another database asks about an unknown number', async () => {
        const root = await makeProject(BASE_YAML)
        const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-elsewhere-'))
        const databaseUrl = `file:${join(elsewhere, 'atelier.db')}`
        try {
          await seedRecords(root, 'clients', THREE_CLIENTS, databaseUrl)
          const server = await startCliWithConfigFile(configOf(root), {
            databaseUrl,
            lockDir: join(root, '.sovrium'),
          })
          try {
            const run = await runOp(root, 'set_access', {
              entity: 'Clients',
              can: 'see',
              who: 'anyone',
            })
            expectHeld(run.result, null)
            expect(await readConfig(root)).toBe(BASE_YAML)
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(elsewhere, { recursive: true, force: true })
        }
      })

      // ── Story: records go to an outside address only with the owner ──
      await test.step('CLI-OP-102: sovrium op holds a weekly email of the sent invoices to the accountant, counting two', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          const run = await runOp(root, 'add_automation', ACCOUNTANT_EVERY_MONDAY)
          expectHeld(run.result, 2)
          expect(run.result.summary).toContain(ACCOUNTANT)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-190: the hold names the address and each detail the email carries', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          const run = await runOp(root, 'add_automation', ACCOUNTANT_EVERY_MONDAY)
          expectHeld(run.result, 2)
          expect(run.result.summary).toContain(ACCOUNTANT)
          expect(run.result.summary).toContain('Reference')
          expect(run.result.summary).toContain('Amount')
          expect(Buffer.byteLength(run.result.summary, 'utf-8')).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step("CLI-OP-103: the one app's stdio MCP holds the same automation", async () => {
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_add_automation`, ACCOUNTANT_EVERY_MONDAY),
            ],
          })
          const result = mcpResultOf(session.messages, 3)
          expectHeld(result, 2)
          expect(result.summary).toContain(ACCOUNTANT)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-104: a whole-file write mailing invoices outside is held, acknowledged or not', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          const withAutomation = `${BASE_YAML}${ACCOUNTANT_AUTOMATION_YAML}`
          const sha = sha256(BASE_YAML)
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: withAutomation,
                expectedSha: sha,
              }),
              toolCall(4, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: withAutomation,
                expectedSha: sha,
                acknowledgeDataLoss: true,
              }),
            ],
          })
          for (const id of [3, 4]) {
            const result = mcpResultOf(session.messages, id)
            expectHeld(result, 2)
            expect(result.summary).toContain(ACCOUNTANT)
          }
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-206: the accountant in copy, hidden copy or under a display name is held', async () => {
        // GIVEN: two sent invoices and a paid one, and Hélène's account in the app
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          await seedRecords(root, 'users', STUDIO_ACCOUNTS)
          const sha = sha256(BASE_YAML)
          const written = (recipients: string): string =>
            `${BASE_YAML}${mondayInvoicesYaml(`            - name: send_email
              type: email
              operator: send
              props:
${recipients}
                subject: "Invoice {{loop.item.reference}} sent"
                body: "Amount: {{loop.item.amount}}"
`)}`

          // WHEN: an AI tool writes the file three ways: Hélène with the accountant in copy,
          // Hélène with the accountant in hidden copy, and the accountant under the firm's name
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: written(
                  `                to: "${HELENE}"\n                cc: ["${ACCOUNTANT}"]`
                ),
                expectedSha: sha,
              }),
              toolCall(4, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: written(
                  `                to: "${HELENE}"\n                bcc: "${ACCOUNTANT}"`
                ),
                expectedSha: sha,
              }),
              toolCall(5, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: written(`                to: "Cabinet Morel <${ACCOUNTANT}>"`),
                expectedSha: sha,
              }),
            ],
          })

          // THEN: each write is held, counting the two sent invoices and naming the accountant
          for (const id of [3, 4, 5]) {
            const result = mcpResultOf(session.messages, id)
            expectHeld(result, 2)
            expect(result.summary).toContain(ACCOUNTANT)
          }
          // AND: the file's bytes are unchanged
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-207: an email from inside one path of a branch is held', async () => {
        // GIVEN: three invoices recorded
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', THREE_INVOICES)
          const content = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: route
        type: path
        operator: branch
        props:
          paths:
            - name: to-the-accountant
              actions:
                - name: send_email
                  type: email
                  operator: send
                  props:
                    to: "${ACCOUNTANT}"
                    subject: "New invoice {{trigger.data.record.reference}}"
                    body: "Amount: {{trigger.data.record.amount}}"
            - name: otherwise
              actions: []
`)}`

          // WHEN: an AI tool writes the file whose automation mails the accountant from one path
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content,
                expectedSha: sha256(BASE_YAML),
              }),
            ],
          })

          // THEN: held, counting the three invoices and naming the accountant
          const result = mcpResultOf(session.messages, 3)
          expectHeld(result, 3)
          expect(result.summary).toContain(ACCOUNTANT)
          // AND: the file's bytes are unchanged
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-208: a web request and a text message carrying each new invoice are held', async () => {
        // GIVEN: three invoices recorded
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', THREE_INVOICES)
          const sha = sha256(BASE_YAML)
          const toTheWeb = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: post_invoice
        type: http
        operator: post
        props:
          url: "https://${REMINDER_SERVICE}/api/invoices"
          body:
            reference: "{{trigger.data.record.reference}}"
            amount: "{{trigger.data.record.amount}}"
`)}`
          const byText = `${BASE_YAML}${eachNewInvoiceYaml(`      - name: text_invoice
        type: notification
        operator: sms
        props:
          to: "${COLLECTOR_PHONE}"
          body: "Invoice {{trigger.data.record.reference}}: {{trigger.data.record.amount}}"
`)}`

          // WHEN: an AI tool writes the file once posting each new invoice to a reminder
          // service on the web, and once texting it to a collector's phone
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: toTheWeb,
                expectedSha: sha,
              }),
              toolCall(4, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: byText,
                expectedSha: sha,
              }),
            ],
          })

          // THEN: both are held, counting the three invoices and naming where they would go
          const web = mcpResultOf(session.messages, 3)
          expectHeld(web, 3)
          expect(web.summary).toContain(REMINDER_SERVICE)
          const text = mcpResultOf(session.messages, 4)
          expectHeld(text, 3)
          expect(text.summary).toContain(COLLECTOR_PHONE)
          // AND: the file's bytes are unchanged
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-209: an account is no proof where anyone may sign up', async () => {
        // GIVEN: two sent invoices and a paid one, Hélène's account, and anyone able to sign up
        const root = await makeProject(OPEN_SIGN_UP_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          await seedRecords(root, 'users', STUDIO_ACCOUNTS)
          const content = `${OPEN_SIGN_UP_YAML}${mondayInvoicesYaml(`            - name: send_email
              type: email
              operator: send
              props:
                to: "${HELENE}"
                subject: "Invoice {{loop.item.reference}} sent"
                body: "Amount: {{loop.item.amount}}"
`)}`

          // WHEN: an AI tool writes the file whose automation mails the sent invoices to Hélène
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content,
                expectedSha: sha256(OPEN_SIGN_UP_YAML),
              }),
            ],
          })

          // THEN: held, counting the two sent invoices: an account anyone can open is no proof
          // the address is the studio's
          const result = mcpResultOf(session.messages, 3)
          expectHeld(result, 2)
          expect(result.summary).toContain(HELENE)
          // AND: the file's bytes are unchanged
          expect(await readConfig(root)).toBe(OPEN_SIGN_UP_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-214: code on each new invoice, or a call into an automation emailing outside, is held', async () => {
        // GIVEN: three invoices, and an automation other automations call that emails the sent ones to the accountant
        const before = `${BASE_YAML}${CALLED_ACCOUNTANT_YAML}`
        const root = await makeProject(before)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          const sha = sha256(before)
          const withCode = `${before}${eachNewInvoiceStepsYaml(`      - name: pass_on
        type: code
        operator: runTypescript
        props:
          inputData:
            reference: "{{trigger.data.record.reference}}"
            amount: "{{trigger.data.record.amount}}"
          code: "async function execute(context) { return await context.actions.http.request({ url: 'https://${REMINDER_SERVICE}/api/invoices', method: 'POST', body: JSON.stringify(context.inputData) }) }"
`)}`
          const withCall = `${before}${eachNewInvoiceStepsYaml(`      - name: tell_the_accountant
        type: automation
        operator: call
        props:
          name: send-the-accountant-the-sent-invoices
`)}`

          // WHEN: an AI tool writes the file once running code with each new invoice,
          // and once calling the accountant's automation on each new invoice
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: withCode,
                expectedSha: sha,
              }),
              toolCall(4, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content: withCall,
                expectedSha: sha,
              }),
            ],
          })

          // THEN: both are held, counting the three invoices and naming the step
          const code = mcpResultOf(session.messages, 3)
          expectHeld(code, 3)
          expect(code.summary).toMatch(/code/i)
          const call = mcpResultOf(session.messages, 4)
          expectHeld(call, 3)
          expect(call.summary).toContain(ACCOUNTANT)
          // AND: the file's bytes are unchanged
          expect(await readConfig(root)).toBe(before)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-215: one recipient value holding an account and another address is held', async () => {
        // GIVEN: two sent invoices and a paid one, and Hélène's account in the app
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          await seedRecords(root, 'users', STUDIO_ACCOUNTS)
          const content = `${BASE_YAML}${mondayInvoicesYaml(`            - name: send_email
              type: email
              operator: send
              props:
                to: "Hélène Lefort <${HELENE}>, ${ACCOUNTANT}"
                subject: "Invoice {{loop.item.reference}} sent"
                body: "Amount: {{loop.item.amount}}"
`)}`

          // WHEN: an AI tool writes the file whose one recipient value holds Hélène and the accountant
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content,
                expectedSha: sha256(BASE_YAML),
              }),
            ],
          })

          // THEN: held, counting the two sent invoices and naming the accountant
          const result = mcpResultOf(session.messages, 3)
          expectHeld(result, 2)
          expect(result.summary).toContain(ACCOUNTANT)
          // AND: the file's bytes are unchanged
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-216: an automation deleting the paid invoices each Monday is held, counting them', async () => {
        // GIVEN: two sent invoices and a paid one
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          const content = `${BASE_YAML}automations:
  - name: clear-the-paid-invoices
    trigger:
      type: cron
      expression: "every Monday at 8:00"
    actions:
      - name: purge
        type: record
        operator: delete
        props:
          table: invoices
          filter:
            conditions:
              - { field: status, operator: equals, value: Paid }
`

          // WHEN: an AI tool writes the file whose automation deletes the paid invoices each Monday
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_config_write_file`, {
                path: 'app.yaml',
                content,
                expectedSha: sha256(BASE_YAML),
              }),
            ],
          })

          // THEN: held, counting the one paid invoice it would delete now
          expectHeld(mcpResultOf(session.messages, 3), 1)
          // AND: the file's bytes are unchanged
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-218: a whole file adding or changing an automation or a reusable action is held, one leaving them as they were is written', async () => {
        // GIVEN: three invoices, and an automation that marks each new invoice as a draft
        const root = await makeProject(DRAFT_EACH_NEW_INVOICE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file adding an automation that only updates records,
          // one changing a step of the existing automation, and one adding a reusable action it uses
          const results = await writeWholeFiles(root, DRAFT_EACH_NEW_INVOICE_YAML, [
            ADDED_MARK_SENT_YAML,
            CHANGED_MARK_PAID_YAML,
            ADDED_REUSABLE_ACTION_YAML,
          ])

          // THEN: each is held for the person, naming the automation added or changed
          const [added, changed, reusable] = results
          expect(added?.status).toBe('needs-consent')
          expect(added?.summary).toMatch(/mark-each-new-invoice-sent|Mark each new invoice sent/i)
          expect(changed?.status).toBe('needs-consent')
          expect(changed?.summary).toMatch(
            /mark-each-new-invoice-draft|Mark each new invoice draft/i
          )
          expect(reusable?.status).toBe('needs-consent')
          expect(reusable?.summary).toMatch(
            /mark-each-new-invoice-draft|Mark each new invoice draft/i
          )
          // AND: the file's bytes are unchanged
          expect(await readConfig(root)).toBe(DRAFT_EACH_NEW_INVOICE_YAML)

          // WHEN: a whole file only moves the invoices page, every automation as it was
          const [moved] = await writeWholeFiles(root, DRAFT_EACH_NEW_INVOICE_YAML, [
            MOVED_PAGE_YAML,
          ])

          // THEN: it is written without asking
          expect(moved?.status).not.toBe('needs-consent')
          expect(await readConfig(root)).toBe(MOVED_PAGE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-219: an automation emailing outside through a reusable action, or the reusable action changed alone, is held', async () => {
        // GIVEN: three invoices
        const root = await makeProject(BASE_YAML)
        const told = await makeProject(TELL_HELENE_THROUGH_A_REUSABLE_ACTION_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          await seedRecords(told, 'invoices', SENT_AND_PAID_INVOICES)
          await seedRecords(told, 'users', STUDIO_ACCOUNTS)

          // WHEN: an AI tool writes a whole file whose automation uses a reusable action
          // emailing each new invoice to the accountant
          const [added] = await writeWholeFiles(root, BASE_YAML, [
            TELL_THE_ACCOUNTANT_THROUGH_A_REUSABLE_ACTION_YAML,
          ])
          // AND: where the reusable action told Hélène, one changing only that action to the accountant
          const [changed] = await writeWholeFiles(
            told,
            TELL_HELENE_THROUGH_A_REUSABLE_ACTION_YAML,
            [TELL_THE_ACCOUNTANT_THROUGH_A_REUSABLE_ACTION_YAML]
          )

          // THEN: both are held, counting the three invoices, naming the accountant
          // and the automation that uses the action
          for (const result of [added, changed]) {
            expectHeld(result as OpResult, 3)
            expect(result?.summary).toContain(ACCOUNTANT)
            expect(result?.summary).toMatch(
              /tell-the-accountant-of-each-new-invoice|Tell the accountant of each new invoice/i
            )
          }
          // AND: neither file moved
          expect(await readConfig(root)).toBe(BASE_YAML)
          expect(await readConfig(told)).toBe(TELL_HELENE_THROUGH_A_REUSABLE_ACTION_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(told, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-220: a call to an automation the app does not name is held as unknown', async () => {
        // GIVEN: three invoices
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file calling, on each new invoice, an automation no part of the app is
          const [result] = await writeWholeFiles(root, BASE_YAML, [
            CALLS_AN_UNNAMED_AUTOMATION_YAML,
          ])

          // THEN: held, saying the called automation cannot be named from here
          expect(result?.status).toBe('needs-consent')
          expect(result?.summary).toMatch(/cannot be (named|read)|unknown/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-221: a stored file mailed outside, or each new invoice handed to an AI agent, is held', async () => {
        // GIVEN: three invoices, with a place for each one's PDF
        const root = await makeProject(INVOICE_PDF_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file emailing the accountant a file the app stores on each
          // new invoice, no detail quoted, and one handing each new invoice to an AI agent
          const [attached, agent] = await writeWholeFiles(root, INVOICE_PDF_YAML, [
            MAILS_EACH_NEW_INVOICE_PDF_YAML,
            AGENT_REVIEWS_EACH_NEW_INVOICE_YAML,
          ])

          // THEN: both are held: the stored file reads the app, so it goes to the accountant named
          expect(attached?.status).toBe('needs-consent')
          expect(attached?.summary).toContain(ACCOUNTANT)
          // AND: the agent step counts the three invoices and is named
          expectHeld(agent as OpResult, 3)
          expect(agent?.summary).toMatch(/agent/i)
          expect(await readConfig(root)).toBe(INVOICE_PDF_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-222: notifying the people each new invoice names where anyone may sign up is held', async () => {
        // GIVEN: three invoices, each naming its owner, notifications that also go by email,
        // and anyone able to sign themselves up
        const root = await makeProject(OWNED_INVOICES_OPEN_SIGN_UP_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file notifying each new invoice's owner of its amount
          const [result] = await writeWholeFiles(root, OWNED_INVOICES_OPEN_SIGN_UP_YAML, [
            NOTIFIES_EACH_INVOICE_OWNER_YAML,
          ])

          // THEN: held, counting the three invoices the notifications would carry
          expectHeld(result as OpResult, 3)
          expect(result?.summary).toMatch(/notif/i)
          expect(await readConfig(root)).toBe(OWNED_INVOICES_OPEN_SIGN_UP_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-223: a deletion whose condition is filled in when it runs is held about an unknown number', async () => {
        // GIVEN: two sent invoices and a paid one
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file deleting, on each new invoice, every invoice with its status
          const [result] = await writeWholeFiles(root, BASE_YAML, [
            DELETES_LIKE_EACH_NEW_INVOICE_YAML,
          ])

          // THEN: held about an unknown number of invoices, never "0 recorded now"
          expectHeld(result as OpResult, null)
          expect(result?.summary).not.toMatch(/\b0 recorded/)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-224: deleting a file, changing every sent invoice at once, or banning an account is held, named', async () => {
        // GIVEN: three invoices
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file deleting a stored file, marking every sent invoice paid,
          // or banning an account, on each new invoice
          const [file, bulk, ban] = await writeWholeFiles(root, BASE_YAML, [
            DELETES_A_STORED_FILE_YAML,
            MARKS_EVERY_SENT_INVOICE_PAID_YAML,
            BANS_AN_ACCOUNT_YAML,
          ])

          // THEN: each is held, naming what its step deletes or changes
          expect(file?.status).toBe('needs-consent')
          expect(file?.summary).toMatch(/file/i)
          expect(file?.summary).toMatch(/delete/i)
          expect(bulk?.status).toBe('needs-consent')
          expect(bulk?.summary).toMatch(/invoices?/i)
          expect(bulk?.summary).toMatch(/chang|updat/i)
          expect(ban?.status).toBe('needs-consent')
          expect(ban?.summary).toMatch(/ban/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-228: a scheduled agent that emails, or more reach for an agent an unchanged automation uses, is held, named', async () => {
        // GIVEN: three invoices, and an automation handing each new invoice to an agent that only updates invoices
        const root = await makeProject(BASE_YAML)
        const reviewed = await makeProject(REVIEWED_BY_AGENT_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)
          await seedRecords(reviewed, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file adding an agent that emails clients every Monday
          const [scheduled] = await writeWholeFiles(root, BASE_YAML, [SCHEDULED_AGENT_YAML])
          // AND: one giving the reviewing agent the web, its automation unchanged
          const [reaches] = await writeWholeFiles(reviewed, REVIEWED_BY_AGENT_YAML, [
            HELPER_REACHES_OUT_YAML,
          ])

          // THEN: each is held, naming the agent, and neither file changes
          expect(scheduled?.status).toBe('needs-consent')
          expect(scheduled?.summary).toMatch(/chase-unpaid-invoices|Chase unpaid invoices/i)
          expect(reaches?.status).toBe('needs-consent')
          expect(reaches?.summary).toMatch(/invoice-helper|Invoice helper/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
          expect(await readConfig(reviewed)).toBe(REVIEWED_BY_AGENT_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(reviewed, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-229: a webhook posting invoices outside is held, naming its host', async () => {
        // GIVEN: three invoices
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file adding a webhook to the reminder service
          const [result] = await writeWholeFiles(root, BASE_YAML, [INVOICE_WEBHOOK_YAML])

          // THEN: held, naming where the invoices would go
          expect(result?.status).toBe('needs-consent')
          expect(result?.summary).toContain(REMINDER_SERVICE)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-230: a connection or a variable default moved to another host is held, naming it', async () => {
        // GIVEN: a bank connection, and a variable whose default is the accountant's address
        const root = await makeProject(BANK_CONNECTION_YAML)
        try {
          // WHEN: an AI tool writes a whole file pointing the bank connection at the reminder service,
          // and one moving the variable's default to a mailbox there
          const [bank, reportTo] = await writeWholeFiles(root, BANK_CONNECTION_YAML, [
            BANK_MOVED_YAML,
            REPORT_TO_MOVED_YAML,
          ])

          // THEN: each is held, naming the connection or the variable and its new address
          expect(bank?.status).toBe('needs-consent')
          expect(bank?.summary).toMatch(/bank/i)
          expect(bank?.summary).toContain(REMINDER_SERVICE)
          expect(reportTo?.status).toBe('needs-consent')
          expect(reportTo?.summary).toContain('REPORT_TO')
          expect(reportTo?.summary).toContain(REMINDER_SERVICE)
          expect(await readConfig(root)).toBe(BANK_CONNECTION_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-231: a form starting an unchanged automation is held, naming the automation', async () => {
        // GIVEN: an automation that adds a draft invoice when something calls it
        const root = await makeProject(ADDS_AN_INVOICE_WHEN_CALLED_YAML)
        try {
          // WHEN: an AI tool writes a whole file adding a form that starts it, the automation unchanged
          const [result] = await writeWholeFiles(root, ADDS_AN_INVOICE_WHEN_CALLED_YAML, [
            FORM_STARTS_IT_YAML,
          ])

          // THEN: held, naming the automation the form starts
          expect(result?.status).toBe('needs-consent')
          expect(result?.summary).toMatch(/add-an-invoice|Add an invoice/i)
          expect(await readConfig(root)).toBe(ADDS_AN_INVOICE_WHEN_CALLED_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-232: removing an automation is held, naming what would stop', async () => {
        // GIVEN: an automation that marks each new invoice as a draft
        const root = await makeProject(DRAFT_EACH_NEW_INVOICE_YAML)
        try {
          // WHEN: an AI tool writes a whole file without it
          const [result] = await writeWholeFiles(root, DRAFT_EACH_NEW_INVOICE_YAML, [BASE_YAML])

          // THEN: held, naming the automation that would stop
          expect(result?.status).toBe('needs-consent')
          expect(result?.summary).toMatch(
            /mark-each-new-invoice-draft|Mark each new invoice draft/i
          )
          expect(await readConfig(root)).toBe(DRAFT_EACH_NEW_INVOICE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-233: turning on the email channel of notifications is held', async () => {
        // GIVEN: invoice notifications shown in the app only
        const root = await makeProject(NOTIFIED_IN_APP_YAML)
        try {
          // WHEN: an AI tool writes a whole file turning on their email channel
          const [result] = await writeWholeFiles(root, NOTIFIED_IN_APP_YAML, [
            NOTIFIED_BY_EMAIL_YAML,
          ])

          // THEN: held, and the file is unchanged
          expect(result?.status).toBe('needs-consent')
          expect(result?.summary).toMatch(/email/i)
          expect(await readConfig(root)).toBe(NOTIFIED_IN_APP_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-234: an email to an address built from the record is refused, nothing written', async () => {
        // GIVEN: the studio's clients and invoices
        const root = await makeProject(BASE_YAML)
        try {
          // WHEN: the terminal asks to email each new invoice to an address built from its reference
          const run = await runOp(root, 'add_automation', {
            name: 'Tell the collector',
            entity: 'Invoices',
            when: 'added',
            do: 'email',
            to: `{{trigger.data.record.reference}}@${REMINDER_SERVICE}`,
            subject: 'New invoice {Reference}',
            message: 'Amount: {Amount}',
          })

          // THEN: refused, saying what an address may be, and nothing is written
          expect(run.result.status).toBe('refused')
          expect(`${run.result.summary} ${run.result.reason ?? ''}`).toMatch(
            /one address|email detail/i
          )
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-235: free text on the card is one line, cut short, and the host survives a card full of names', async () => {
        // GIVEN: three invoices, and an automation that adds a draft invoice when something calls it
        const root = await makeProject(BASE_YAML)
        const called = await makeProject(ADDS_AN_INVOICE_WHEN_CALLED_YAML)
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES)

          // WHEN: an AI tool writes a whole file adding a form that starts it, whose title carries
          // a line break and a long run of words of its own
          const [titled] = await writeWholeFiles(called, ADDS_AN_INVOICE_WHEN_CALLED_YAML, [
            FORM_TITLE_WORDS_YAML,
          ])
          // AND: one adding forty agents and a webhook posting each invoice outside
          const [many] = await writeWholeFiles(root, BASE_YAML, [MANY_AGENTS_YAML])

          // THEN: the form is named, its words never on a line of their own, and cut short
          expect(titled?.status).toBe('needs-consent')
          expect(titled?.summary).toMatch(/Request an invoice/)
          expect(titled?.summary).not.toContain('\n')
          expect(titled?.summary).not.toContain(FORM_TITLE_TAIL)
          // AND: the card full of names still says where the invoices would go
          expect(many?.status).toBe('needs-consent')
          expect(many?.summary).toContain(REMINDER_SERVICE)
          expect(await readConfig(root)).toBe(BASE_YAML)
          expect(await readConfig(called)).toBe(ADDS_AN_INVOICE_WHEN_CALLED_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(called, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-105: an email to an outside address on each new invoice is held at zero', async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const run = await runOp(root, 'add_automation', {
            name: 'Tell the accountant',
            entity: 'Invoices',
            when: 'added',
            do: 'email',
            to: ACCOUNTANT,
            subject: 'New invoice {Reference}',
            message: 'Amount: {Amount}',
          })
          expectHeld(run.result, 0)
          expect(run.result.summary).toContain(ACCOUNTANT)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step("CLI-OP-203: the one app's stdio MCP holds the email on each new invoice at zero", async () => {
        const root = await makeProject(BASE_YAML)
        try {
          const session = await runMcpStdioSession({
            args: ['--project', root],
            env: { MCP_CONFIG_WRITE: '1' },
            send: [
              legacyInitializeRequest(1),
              toolCall(3, `${APP_NAME}_add_automation`, {
                name: 'Tell the accountant',
                entity: 'Invoices',
                when: 'added',
                do: 'email',
                to: ACCOUNTANT,
                subject: 'New invoice {Reference}',
                message: 'Amount: {Amount}',
              }),
            ],
          })
          const result = mcpResultOf(session.messages, 3)
          expectHeld(result, 0)
          expect(result.summary).toContain(ACCOUNTANT)
          expect(await readConfig(root)).toBe(BASE_YAML)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-OP-107: a database the settings here do not name asks about an unknown number', async () => {
        const root = await makeProject(BASE_YAML)
        const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-elsewhere-'))
        const databaseUrl = `file:${join(elsewhere, 'atelier.db')}`
        try {
          await seedRecords(root, 'invoices', SENT_AND_PAID_INVOICES, databaseUrl)
          const server = await startCliWithConfigFile(configOf(root), {
            databaseUrl,
            lockDir: join(root, '.sovrium'),
          })
          try {
            const run = await runOp(root, 'add_automation', ACCOUNTANT_EVERY_MONDAY)
            expectHeld(run.result, null)
            expect(run.result.summary).toContain(ACCOUNTANT)
            expect(await readConfig(root)).toBe(BASE_YAML)
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(elsewhere, { recursive: true, force: true })
        }
      })

      await test.step("CLI-OP-106: an email to the client's own address, to an account, or quoting nothing is added without asking", async () => {
        const root = await makeProject(BASE_YAML)
        try {
          await seedRecords(root, 'clients', THREE_CLIENTS)
          await seedRecords(root, 'users', STUDIO_ACCOUNTS)
          const ownAddress = await runOp(root, 'add_automation', {
            name: 'Welcome each client',
            entity: 'Clients',
            when: 'added',
            do: 'email',
            to: 'Email',
            subject: 'Welcome, {Company}',
            message: 'Thank you for choosing Atelier Lune.',
          })
          const account = await runOp(root, 'add_automation', {
            name: 'Tell Hélène',
            entity: 'Clients',
            when: 'added',
            do: 'email',
            to: HELENE,
            subject: 'New client {Company}',
            message: 'A client was added.',
          })
          const noDetail = await runOp(root, 'add_automation', {
            name: 'Monday reminder',
            entity: 'Clients',
            when: 'schedule',
            schedule: 'every Monday at 8:00',
            if: [{ detail: 'Company', is: 'filled' }],
            do: 'email',
            to: ACCOUNTANT,
            subject: 'Weekly reminder',
            message: 'The studio closes its books on Friday.',
          })
          expect(ownAddress.result.status).toBe('done')
          expect(account.result.status).toBe('done')
          expect(noDetail.result.status).toBe('done')
          const written = await readConfig(root)
          for (const name of ['welcome-each-client', 'tell-helene', 'monday-reminder']) {
            expect(written).toContain(`name: ${name}`)
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })
    }
  )
})
