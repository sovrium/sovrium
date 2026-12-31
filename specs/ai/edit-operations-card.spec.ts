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
import { legacyInitializeRequest, runMcpStdioSession } from '@/specs/fixtures/cli'

/**
 * E2E Tests for what the approval card says a change would send outside the app
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-card.md
 * US: US-AI-EDIT-OPERATIONS-CARD
 *
 * When a write asks at all is `edit-operations-consent.spec.ts`, whose story has
 * reached its size limit; the ids continue that file's family. No record is
 * seeded: a fixed message carries none.
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'atelier'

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

/** A reminder service on the web, outside the app. */
const REMINDER_SERVICE = 'relances-express.example'

/** A debt collector's phone, outside the app. */
const COLLECTOR_PHONE = '+33639985678'

/** Each new invoice goes through `steps`, written at the automation's depth (six spaces). */
const eachNewInvoiceYaml = (steps: string): string => `automations:
  - name: pass-on-each-new-invoice
    trigger: { type: record, table: invoices, events: [create] }
    actions:
${steps}`

/** A webhook posting each new or changed invoice to the reminder service. */
const INVOICE_WEBHOOK_YAML = BASE_YAML.replace(
  '      delete: [admin]\npages:',
  `      delete: [admin]\n    webhooks:\n      - { name: tell-the-collector, url: "https://${REMINDER_SERVICE}/invoices", events: [create, update] }\npages:`
)

interface OpResult {
  readonly status: string
  readonly summary: string
  readonly losses?: ReadonlyArray<{ readonly what: string; readonly count: number | null }>
}

/** Write the studio's app to a folder of its own. */
async function makeProject(yaml: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-card-'))
  await writeFile(join(root, 'app.yaml'), yaml, 'utf-8')
  return root
}

const readConfig = async (root: string): Promise<string> =>
  readFile(join(root, 'app.yaml'), 'utf-8')

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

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

/** Each new invoice's step, sending the same fixed words to one place outside, and the card's words for it. */
const FIXED_SENDS = [
  {
    step: `      - name: tell_the_press
        type: email
        operator: send
        props: { to: "presse@gazette.example", subject: Studio open day, body: Come and visit us }
`,
    says: 'An automation would send an email to presse@gazette.example, outside the app, each time it runs.',
    loss: 'the same message sent to presse@gazette.example',
  },
  {
    step: `      - name: text_the_collector
        type: notification
        operator: sms
        props: { to: "${COLLECTOR_PHONE}", body: Call the studio }
`,
    says: `An automation would send a text to ${COLLECTOR_PHONE}, outside the app, each time it runs.`,
    loss: `the same message sent to ${COLLECTOR_PHONE}`,
  },
  {
    step: `      - name: ping_the_service
        type: http
        operator: post
        props: { url: "https://${REMINDER_SERVICE}/ping", body: { ping: "yes" } }
`,
    says: `An automation would send a request to ${REMINDER_SERVICE}, outside the app, each time it runs.`,
    loss: `the same request sent to ${REMINDER_SERVICE}`,
  },
] as const

/** What a card says of a change only when nothing the app runs can send. */
const STAYS_INSIDE = 'Nothing it does was found to leave the app.'

/** A step marking the new invoice as a draft: it stays inside the app. */
const MARK_DRAFT_STEP = `      - name: mark_draft
        type: record
        operator: update
        props: { table: invoices, id: "{{trigger.data.record.id}}", data: { status: Draft } }
`

/** A step computing a fingerprint, which the card does not read as staying inside. */
const FINGERPRINT_STEP = `      - name: fingerprint
        type: crypto
        operator: hash
        props: { algorithm: sha256, input: atelier }
`

/** A fixed email, text or web request is on the card, with where it goes. */
const expectFixedSendsNamed = async (): Promise<void> => {
  // GIVEN: the studio, and three automations, each sending the same words outside
  const root = await makeProject(BASE_YAML)
  try {
    // WHEN: an AI tool writes a whole file adding each
    const answers = await writeWholeFiles(
      root,
      BASE_YAML,
      FIXED_SENDS.map(({ step }) => `${BASE_YAML}${eachNewInvoiceYaml(step)}`)
    )

    // THEN: each is held, saying what is sent and where, and never that nothing leaves the app
    for (const [index, { says, loss }] of FIXED_SENDS.entries()) {
      const answer = answers[index]
      expect(answer?.status, says).toBe('needs-consent')
      expect(answer?.summary).toContain(says)
      expect(answer?.summary).not.toContain(STAYS_INSIDE)
      expect(answer?.losses).toEqual([{ what: loss, count: null }])
    }
    expect(await readConfig(root)).toBe(BASE_YAML)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** The card says that nothing leaves the app only when nothing the app runs can send. */
const expectStaysInsideSaidOnlyWhenTrue = async (): Promise<void> => {
  // GIVEN: the studio, and the studio with a webhook of its own, posting its invoices
  const root = await makeProject(BASE_YAML)
  const posting = await makeProject(INVOICE_WEBHOOK_YAML)
  try {
    // WHEN: an AI tool adds an automation marking each new invoice, then one with a step
    //       the card cannot read, to the studio, and the first to the app with the webhook
    const [inside, unread] = await writeWholeFiles(root, BASE_YAML, [
      `${BASE_YAML}${eachNewInvoiceYaml(MARK_DRAFT_STEP)}`,
      `${BASE_YAML}${eachNewInvoiceYaml(FINGERPRINT_STEP)}`,
    ])
    const [beside] = await writeWholeFiles(posting, INVOICE_WEBHOOK_YAML, [
      `${INVOICE_WEBHOOK_YAML}${eachNewInvoiceYaml(MARK_DRAFT_STEP)}`,
    ])

    // THEN: each is held, naming the automation, and only the first says that nothing leaves
    for (const answer of [inside, unread, beside]) {
      expect(answer?.status).toBe('needs-consent')
      expect(answer?.summary).toContain('Automation added: "pass-on-each-new-invoice".')
    }
    expect(inside?.summary).toContain(STAYS_INSIDE)
    expect(unread?.summary).not.toContain(STAYS_INSIDE)
    expect(beside?.summary).not.toContain(STAYS_INSIDE)
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(posting, { recursive: true, force: true })
  }
}

test.describe('US-AI-EDIT-OPERATIONS-CARD: the approval card says what leaves the app, and where it goes', () => {
  test(
    'CLI-OP-236: should name where a fixed email, text or web request goes, on the card of a whole file adding the automation that sends it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: automations sending the same words outside at each new invoice
      // WHEN: an AI tool writes a whole file adding each
      // THEN: each is held, saying what is sent and where
      await expectFixedSendsNamed()
    }
  )

  test(
    'CLI-OP-237: should say that nothing leaves the app only when nothing the app runs can send',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an automation that stays inside, one with a step the card cannot read, and an app with a webhook
      // WHEN: an AI tool writes a whole file adding each
      // THEN: only the first card says that nothing leaves the app
      await expectStaysInsideSaidOnlyWhenTrue()
    }
  )

  // ---------------------------------------------------------------------------

  test(
    'CLI-OP-CARD-REGRESSION: the card names what leaves the app, and says that nothing does only when nothing can',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      await test.step('CLI-OP-236: a fixed email, text or web request is named with where it goes', async () => {
        await expectFixedSendsNamed()
      })

      await test.step('CLI-OP-237: the card says that nothing leaves the app only when nothing can send', async () => {
        await expectStaysInsideSaidOnlyWhenTrue()
      })
    }
  )
})
