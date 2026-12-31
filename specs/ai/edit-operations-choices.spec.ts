/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { readAppText } from '@/specs/helpers/app-layout'

/**
 * E2E Tests for the choices an edit operation offers when a call has a few
 * readings the app can count
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-choices.md
 *         (US-AI-EDIT-OPERATIONS-CHOICES)
 * One reading, made without asking: specs/ai/edit-operations-resolve.spec.ts
 * The builder asking the person: specs/cli/commands/assist-guided.spec.ts
 * Contract: src/domain/models/api/config/edit-operation-result.ts
 *
 * Each operation is called once, through `sovrium op <name> --json`. A choice's
 * call is made on another copy of the same file beside the written-out call,
 * and the two files must be identical. Nothing here boots an app.
 */

test.use({ serverMode: 'inprocess' })

const APP_NAME = 'atelier'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Clients and invoices, with a page listing the invoices. */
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

/** The studio's customers, none recorded yet. */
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

/** The same customers with seven details: more readings than are offered. */
const WIDE_CUSTOMERS_YAML = `# Atelier Lune's customers: who buys prints and posters, and how to reach them.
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
      - { id: 3, name: phone, label: Phone, type: phone-number }
      - { id: 4, name: city, label: City, type: single-line-text }
      - { id: 5, name: company, label: Company, type: single-line-text }
      - { id: 6, name: website, label: Website, type: url }
      - { id: 7, name: vat_number, label: VAT number, type: single-line-text }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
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

/** The app as one text, whichever files its parts are kept in. */
const readConfig = readAppText

const utf8Bytes = (text: string): number => Buffer.byteLength(text, 'utf-8')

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
  readonly choices?: ReadonlyArray<{
    readonly label: string
    readonly call: { readonly name: string; readonly args: Record<string, unknown> }
  }>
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

// ---------------------------------------------------------------------------

/** Customers made unique as a whole: a call with one reading per detail. */
const UNIQUE_CUSTOMERS = {
  name: 'change',
  args: { thing: 'Customers', setting: 'unique', value: true },
} as const

/** The customers asked themselves unique: no choice, a refusal, nothing written. */
async function expectCustomersMadeUniqueOffered(): Promise<void> {
  // GIVEN: Customers with a name and an email
  const root = await makeProject(CUSTOMERS_YAML)
  try {
    // WHEN: The model makes the customers themselves unique
    const run = await runOp(root, UNIQUE_CUSTOMERS.name, UNIQUE_CUSTOMERS.args)

    // THEN: Nothing is written, and the name and the email are offered, each as its complete call
    expect(run.result.status).toBe('refused')
    expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
    expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
    expect(run.result.choices?.map((choice) => choice.label)).toEqual(['Name', 'Email'])
    expect(run.result.choices?.map((choice) => choice.call)).toEqual([
      { name: 'change', args: { thing: 'Name', in: 'Customers', setting: 'unique', value: true } },
      { name: 'change', args: { thing: 'Email', in: 'Customers', setting: 'unique', value: true } },
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** A page of customers in an app holding clients and invoices. */
async function expectPageOfAnUnknownKindOffered(): Promise<void> {
  // GIVEN: Clients and invoices, and no customers
  const root = await makeProject(BASE_YAML)
  try {
    // WHEN: The model asks for a page of customers
    const run = await runOp(root, 'add_page', { entity: 'Customers' })

    // THEN: Nothing is written; the clients, the invoices and adding customers as new are offered
    expect(run.result.status).toBe('refused')
    expect(run.result.reason).toBe('unknown-name')
    expect(await readConfig(root)).toBe(BASE_YAML)
    const choices = run.result.choices ?? []
    expect(choices).toHaveLength(3)
    expect(choices[0]?.call).toEqual({ name: 'add_page', args: { entity: 'Clients' } })
    expect(choices[1]?.call).toEqual({ name: 'add_page', args: { entity: 'Invoices' } })
    expect(choices[2]?.call).toEqual({
      name: 'add_entities',
      args: { entities: [{ name: 'Customers' }] },
    })
    expect(choices[2]?.label).toContain('Customers')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** A choice's call, made beside the written-out call. */
async function expectChoiceWritesItsCall(): Promise<void> {
  // GIVEN: Customers with a name and an email, the choices offered for making them unique
  const asked = await makeProject(CUSTOMERS_YAML)
  const chosen = await makeProject(CUSTOMERS_YAML)
  const written = await makeProject(CUSTOMERS_YAML)
  try {
    const offered = await runOp(asked, UNIQUE_CUSTOMERS.name, UNIQUE_CUSTOMERS.args)
    const email = offered.result.choices?.find((choice) => choice.label === 'Email')
    expect(email).toBeDefined()

    // WHEN: The call the Email choice stands for is made, and beside it the written-out call
    const made = await runOp(chosen, email!.call.name, email!.call.args)
    const explicit = await runOp(written, 'change', {
      thing: 'Email',
      in: 'Customers',
      setting: 'unique',
      value: true,
    })

    // THEN: Both are done and write the same file
    expect(made.result.status).toBe('done')
    expect(explicit.result.status).toBe('done')
    expect(await readConfig(chosen)).toBe(await readConfig(written))
  } finally {
    await rm(asked, { recursive: true, force: true })
    await rm(chosen, { recursive: true, force: true })
    await rm(written, { recursive: true, force: true })
  }
}

/** Seven details: too many to offer, so none are. */
async function expectTooManyToOffer(): Promise<void> {
  // GIVEN: Customers with seven details, beside the same customers with two, which are offered
  const two = await makeProject(CUSTOMERS_YAML)
  try {
    const offered = await runOp(two, UNIQUE_CUSTOMERS.name, UNIQUE_CUSTOMERS.args)
    expect(offered.result.choices).toHaveLength(2)
  } finally {
    await rm(two, { recursive: true, force: true })
  }
  const root = await makeProject(WIDE_CUSTOMERS_YAML)
  try {
    // WHEN: The model makes the customers themselves unique
    const run = await runOp(root, UNIQUE_CUSTOMERS.name, UNIQUE_CUSTOMERS.args)

    // THEN: Nothing is written, no choice is offered, and the answer still shows how to call again
    expect(run.result.status).toBe('refused')
    expect(await readConfig(root)).toBe(WIDE_CUSTOMERS_YAML)
    expect(run.result.choices).toBeUndefined()
    expect(run.result.summary).toMatch(/\{"thing": "\w+", "in": "Customers"/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** The status of the invoices, to be removed named as a kind of thing: its one removal offered. */
async function expectRemovalOfADetailNamedAsAKind(): Promise<void> {
  // GIVEN: Invoices with a status
  const root = await makeProject(BASE_YAML)
  try {
    // WHEN: The status is to be removed, named as a kind of thing
    const run = await runOp(root, 'remove', { thing: { entity: 'Status' } })

    // THEN: Nothing is written, and the status of the invoices is the one choice
    expect(run.result.status).toBe('refused')
    expect(await readConfig(root)).toBe(BASE_YAML)
    expect(run.result.choices).toHaveLength(1)
    expect(run.result.choices?.[0]?.call).toEqual({
      name: 'remove',
      args: { thing: 'Status', in: 'Invoices' },
    })
    expect(run.result.choices?.[0]?.label).toContain('Invoices')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** Invoices with a page of the same name, to be unique: their details offered. */
async function expectDetailsOfAKindWithAPage(): Promise<void> {
  // GIVEN: Invoices, and a page of the same name
  const root = await makeProject(BASE_YAML)
  try {
    // WHEN: The invoices themselves are to be unique
    const run = await runOp(root, 'change', {
      thing: 'Invoices',
      setting: 'unique',
      value: true,
    })

    // THEN: Nothing is written, and the details of the invoices are offered
    expect(run.result.status).toBe('refused')
    expect(await readConfig(root)).toBe(BASE_YAML)
    expect(run.result.choices?.map((choice) => choice.label)).toEqual([
      'Reference',
      'Amount',
      'Status',
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** Customers whose details are named with `labels`, after their name. */
const customersWith = (labels: readonly string[]): string =>
  CUSTOMERS_YAML.replace(
    '      - { id: 2, name: email, label: Email, type: email }\n',
    labels
      .map(
        (label, index) =>
          `      - { id: ${String(index + 2)}, name: detail_${String(index + 2)}, label: ${label}, type: single-line-text }\n`
      )
      .join('')
  )

/** Two details shown under one name, and a name with a line break and hidden characters. */
async function expectLabelsCleanedAndDistinct(): Promise<void> {
  // GIVEN: Customers with two details both shown as "Email"
  const twins = await makeProject(customersWith(['Email', 'Email']))
  // AND: Customers whose phone is named with a line break, a direction override and too many words
  const dirty = await makeProject(
    customersWith([
      String.raw`"Numéro de téléphone\u202E\nportable du client, pour les relances urgentes"`,
    ])
  )
  try {
    // WHEN: The customers themselves are to be unique, in each app
    const run = await runOp(twins, UNIQUE_CUSTOMERS.name, UNIQUE_CUSTOMERS.args)
    const cleaned = await runOp(dirty, UNIQUE_CUSTOMERS.name, UNIQUE_CUSTOMERS.args)

    // THEN: The two details that read the same are not offered, and nothing is written
    expect(run.result.status).toBe('refused')
    expect(run.result.choices).toBeUndefined()

    // AND: Each label offered is on one line, cleaned, and within 60 bytes
    expect(cleaned.result.status).toBe('refused')
    const labels = cleaned.result.choices?.map((choice) => choice.label) ?? []
    expect(labels).toHaveLength(2)
    expect(labels[0]).toBe('Name')
    expect(labels[1]).toMatch(/^Numéro de téléphone/)
    for (const label of labels) {
      expect(label).not.toMatch(/[\n\r\u202E]/)
      expect(utf8Bytes(label)).toBeLessThanOrEqual(60)
    }
    expect(await readConfig(dirty)).toBe(
      customersWith([
        String.raw`"Numéro de téléphone\u202E\nportable du client, pour les relances urgentes"`,
      ])
    )
  } finally {
    await rm(twins, { recursive: true, force: true })
    await rm(dirty, { recursive: true, force: true })
  }
}

test.describe('US-AI-EDIT-OPERATIONS-CHOICES: When my request could mean a few things, I pick one', () => {
  test(
    'CLI-OP-177: should write nothing and offer the name and the email when the customers themselves are to be unique',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers with a name and an email
      // WHEN: The customers themselves are to be unique
      // THEN: Nothing is written; the name and the email are offered as calls
      await expectCustomersMadeUniqueOffered()
    }
  )

  test(
    'CLI-OP-178: should write nothing and offer the clients, the invoices and adding customers as new when a page of customers is asked',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices
      // WHEN: A page of customers is asked
      // THEN: Nothing is written; the clients, the invoices and adding customers as new are offered
      await expectPageOfAnUnknownKindOffered()
    }
  )

  test(
    'CLI-OP-179: should write what the written-out call writes when the call a choice stands for is made',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers with a name and an email, and their choices
      // WHEN: The call the email choice stands for is made
      // THEN: It writes what the written-out call writes
      await expectChoiceWritesItsCall()
    }
  )

  test(
    'CLI-OP-180: should offer no choice when customers with seven details are to be unique, and still say how to call again',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers with seven details
      // WHEN: The customers themselves are to be unique
      // THEN: No choice is offered; the answer still says how to call again
      await expectTooManyToOffer()
    }
  )

  test(
    'CLI-OP-191: should write nothing and offer the status of the invoices as the one choice when the status is to be removed named as a kind of thing',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Invoices with a status
      // WHEN: The status is to be removed, named as a kind of thing
      // THEN: Nothing is written, and the status of the invoices is the one choice
      await expectRemovalOfADetailNamedAsAKind()
    }
  )

  test(
    'CLI-OP-192: should write nothing and offer the details of the invoices when invoices with a page of the same name are to be unique',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Invoices, and a page of the same name
      // WHEN: The invoices themselves are to be unique
      // THEN: Nothing is written, and the details of the invoices are offered
      await expectDetailsOfAKindWithAPage()
    }
  )

  test(
    'CLI-OP-210: should offer no choice for two details shown under one name, and offer each label on one line, cleaned, within 60 bytes',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers with two details shown as "Email", and customers with a phone named with a line break and hidden characters
      // WHEN: The customers themselves are to be unique
      // THEN: No choice is offered for the twins; each label offered is cleaned and within 60 bytes
      await expectLabelsCleanedAndDistinct()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) The file's ONE regression: one test.step per @spec above.
  // ============================================================================

  test(
    'US-AI-EDIT-OPERATIONS-CHOICES-REGRESSION: a call with a few readings offers them as calls, and never more than six',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      await test.step('CLI-OP-177: the customers unique offers the name and the email', async () => {
        await expectCustomersMadeUniqueOffered()
      })

      await test.step('CLI-OP-178: a page of customers offers the kinds and a new one', async () => {
        await expectPageOfAnUnknownKindOffered()
      })

      await test.step("CLI-OP-179: a choice's call writes the written-out call's file", async () => {
        await expectChoiceWritesItsCall()
      })

      await test.step('CLI-OP-180: seven details offer no choice', async () => {
        await expectTooManyToOffer()
      })

      await test.step('CLI-OP-191: a status named as a kind of thing offers its one removal', async () => {
        await expectRemovalOfADetailNamedAsAKind()
      })

      await test.step('CLI-OP-192: invoices with a page of their name offer their details', async () => {
        await expectDetailsOfAKindWithAPage()
      })

      await test.step('CLI-OP-210: labels are cleaned, and twins are not offered', async () => {
        await expectLabelsCleanedAndDistinct()
      })
    }
  )
})
