/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { readAppText } from '@/specs/helpers/app-layout'

/**
 * E2E Tests for the calls the edit operations complete themselves because the
 * app leaves them one reading, and the answers that still refuse
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-resolve.md
 *         (US-AI-EDIT-OPERATIONS-RESOLVE)
 * What the operations reach after a first request:
 *         specs/ai/edit-operations-coverage.spec.ts (US-AI-EDIT-OPERATIONS-COVERAGE)
 * Contracts: src/domain/models/api/config/
 *
 * Each operation is called once, through `sovrium op <name> --json`, exactly as
 * the weakest supported model would call it. A resolved call is run beside the
 * written-out call it can only mean, on another copy of the same file, and the
 * two files must be identical. Nothing here boots an app: every answer is read
 * off the file.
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

/** The same tasks, as a French studio names them: « Échéance », « Statut », and « Terminé » for done. */
const TACHES_YAML = TASKS_DUE_YAML.replace(
  'label: Task\n    labelPlural: Tasks',
  'label: Tâche\n    labelPlural: Tâches'
)
  .replace('label: Title,', 'label: Titre,')
  .replace('label: Due on,', 'label: Échéance,')
  .replace(
    'label: Status, type: single-select, options: [To do, Doing, Done]',
    'label: Statut, type: single-select, options: [À faire, En cours, Terminé]'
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
}

interface OpRun {
  readonly exitCode: number | null
  readonly stdout: string
  readonly result: OpResult
}

/**
 * Every whole call of `operation` an answer shows, as `operation {…}`: the
 * JSON object right after the operation's name, read to its closing brace.
 */
function callsShown(summary: string, operation: string): readonly Record<string, unknown>[] {
  const calls: Record<string, unknown>[] = []
  let from = summary.indexOf(`${operation} {`)
  while (from >= 0) {
    const start = from + operation.length + 1
    let depth = 0
    let quoted = false
    let end = -1
    for (let at = start; at < summary.length && end < 0; at++) {
      const char = summary[at]
      if (quoted) {
        if (char === '\\') at++
        else if (char === '"') quoted = false
      } else if (char === '"') quoted = true
      else if (char === '{') depth++
      else if (char === '}' && --depth === 0) end = at
    }
    if (end > 0) {
      try {
        calls.push(JSON.parse(summary.slice(start, end + 1)) as Record<string, unknown>)
      } catch {
        // Not a call: left out, so the count says what was shown whole.
      }
    }
    from = summary.indexOf(`${operation} {`, start)
  }
  return calls
}

/** Every condition a file filters on, as `field operator value`. */
function conditionsWritten(yaml: string): readonly string[] {
  const found: string[] = []
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk)
    else if (typeof node === 'object' && node !== null) {
      const record = node as Record<string, unknown>
      if (typeof record['field'] === 'string' && typeof record['operator'] === 'string')
        found.push(`${record['field']} ${record['operator']} ${String(record['value'])}`)
      Object.values(record).forEach(walk)
    }
  }
  walk(Bun.YAML.parse(yaml))
  return found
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

/**
 * Run `call` on a fresh copy of `yaml`, after `before` when given, and the
 * written-out call it can only mean on another copy; answer the first
 * call's result and both files, so a resolved call is proven to write
 * exactly what the explicit one writes.
 */
async function resolvedBeside(
  yaml: string,
  call: { readonly name: string; readonly args: Record<string, unknown> },
  meant: { readonly name: string; readonly args: Record<string, unknown> },
  before?: { readonly name: string; readonly args: Record<string, unknown> }
): Promise<{ readonly run: OpRun; readonly written: string; readonly expected: string }> {
  const first = await makeProject(yaml)
  const second = await makeProject(yaml)
  try {
    if (before !== undefined) {
      expect((await runOp(first, before.name, before.args)).result.status).toBe('done')
      expect((await runOp(second, before.name, before.args)).result.status).toBe('done')
    }
    const run = await runOp(first, call.name, call.args)
    const explicit = await runOp(second, meant.name, meant.args)
    expect(explicit.result.status).toBe('done')
    return { run, written: await readConfig(first), expected: await readConfig(second) }
  } finally {
    await rm(first, { recursive: true, force: true })
    await rm(second, { recursive: true, force: true })
  }
}

/** The studio's kinds of thing and page, as data: each layout below writes these same values. */
const LAYOUT_TABLES = [
  '{ id: 1, name: clients, label: Client, labelPlural: Clients, fields: [{ id: 1, name: name, label: Name, type: single-line-text, required: true }, { id: 2, name: email, label: Email, type: email }], permissions: { read: authenticated, create: authenticated, update: authenticated, delete: [admin] } }',
  '{ id: 2, name: invoices, label: Invoice, labelPlural: Invoices, fields: [{ id: 1, name: reference, label: Reference, type: single-line-text, required: true }, { id: 2, name: status, label: Status, type: single-select, options: [Draft, Sent] }], permissions: { read: authenticated, create: authenticated, update: authenticated, delete: [admin] } }',
]
const LAYOUT_PAGE =
  '{ name: invoices, path: /invoices, components: [{ type: table, dataSource: { table: invoices }, columns: [{ field: reference, label: Reference }, { field: status, label: Status }] }] }'
const LAYOUT_NOTE = '# Atelier Lune, written by hand: keep this comment.'
const LAYOUT_HEAD = `name: ${APP_NAME}
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
`

/** The studio's app with each part on one line, the layout that hides least. */
const ONE_LINE_YAML = `${LAYOUT_NOTE}
${LAYOUT_HEAD}tables:
  - ${LAYOUT_TABLES[0]}
  - ${LAYOUT_TABLES[1]}
pages:
  - ${LAYOUT_PAGE}
`

/** The same app, one key per line, as the operations write it. */
const ONE_KEY_PER_LINE_YAML = `${LAYOUT_NOTE}\n${Bun.YAML.stringify(Bun.YAML.parse(ONE_LINE_YAML), null, 2)}\n`

/** The same app in the other layouts the engine starts. */
const OTHER_LAYOUTS: Readonly<Record<string, string>> = {
  'each part on one line': ONE_LINE_YAML,
  'each list on one line': `${LAYOUT_NOTE}
${LAYOUT_HEAD}tables: [${LAYOUT_TABLES.join(', ')}]
pages: [${LAYOUT_PAGE}]
`,
  'JSON in a YAML file': `${LAYOUT_NOTE}\n${JSON.stringify(Bun.YAML.parse(ONE_LINE_YAML), undefined, 2)}\n`,
}

/** One call of each operation that edits a part the app has, or adds one. */
const LAYOUT_CALLS: readonly { readonly name: string; readonly args: Record<string, unknown> }[] = [
  { name: 'add_field', args: { entity: 'Clients', name: 'Phone', kind: 'phone' } },
  { name: 'rename_label', args: { from: 'Clients', to: 'Customers' } },
  {
    name: 'set_access',
    args: { entity: 'Invoices', can: 'change', who: 'roles', roles: ['admin'] },
  },
  {
    name: 'change',
    args: { thing: 'Status', in: 'Invoices', setting: 'choices', value: ['Draft', 'Sent', 'Paid'] },
  },
  { name: 'remove', args: { thing: 'Status', in: 'Invoices' } },
  { name: 'add_page', args: { pattern: 'list', entity: 'Clients', title: 'Our clients' } },
  {
    name: 'add_entities',
    args: { entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }] },
  },
]

/** CLI-OP-238: `call` makes, in the app written in `layout`, the change it makes one key per line. */
async function expectSameChangeInAnyLayout(call: (typeof LAYOUT_CALLS)[number]): Promise<void> {
  const layouts = { control: ONE_KEY_PER_LINE_YAML, ...OTHER_LAYOUTS }
  const written: Record<string, unknown> = {}
  for (const [layout, yaml] of Object.entries(layouts)) {
    const root = await makeProject(yaml)
    try {
      // WHEN: the operation is called on the app in that layout
      const { result } = await runOp(root, call.name, call.args)

      // THEN: it is done, the comment kept
      const told = `${call.name}, ${layout}: ${result.summary}`
      expect(result.status, told).toBe('done')
      // The note stays in the file the person wrote it in.
      expect(await readFile(join(root, 'app.yaml'), 'utf-8'), told).toContain(LAYOUT_NOTE)
      written[layout] = Bun.YAML.parse(await readConfig(root))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  // THEN: every layout says the same app, changed
  expect(written['control'], call.name).not.toEqual(Bun.YAML.parse(ONE_LINE_YAML))
  for (const layout of Object.keys(OTHER_LAYOUTS)) {
    expect(written[layout], `${call.name}, ${layout}`).toEqual(written['control'])
  }
}

/** Every operation that writes or reads the app, as a model calls it. */
const EVERY_OPERATION = [
  'add_entities',
  'add_field',
  'set_access',
  'add_page',
  'rename_label',
  'where_is',
  'add_automation',
  'add_summary',
  'remember',
  'change',
  'remove',
] as const

// ---------------------------------------------------------------------------

/** CLI-OP-239: a page shows the same figure or chart once, whatever its title. */
async function expectFigureShownOnce(root: string): Promise<void> {
  // GIVEN: A page of the invoices showing their total, and that total for each status
  const total = { entity: 'Invoices', show: 'total', of: 'Amount', page: 'Invoices' }
  const figure = await runOp(root, 'add_summary', { ...total, title: 'Total amount' })
  expect(figure.result.status).toBe('done')
  const chart = await runOp(root, 'add_summary', {
    ...total,
    by: 'Status',
    title: 'Amount per status',
  })
  expect(chart.result.status).toBe('done')
  const before = await readConfig(root)
  // POSITIVE CONTROL: Both are in the file
  expect(before).toContain('Total amount')
  expect(before).toContain('Amount per status')

  // WHEN: The same total is asked for under another title
  const again = await runOp(root, 'add_summary', { ...total, title: 'Total of the invoices' })

  // THEN: It is done with nothing changed, the answer naming the figure the page has
  expect(await readConfig(root)).toBe(before)
  expect(again.result.status).toBe('done')
  expect(again.result.changed).toEqual([])
  expect(again.result.summary).toContain('Total amount')
  expect(again.result.summary).not.toContain('Total of the invoices')
  expect(again.result.showMe).toBe('/invoices')

  // WHEN: The same chart is asked for under another title
  const chartAgain = await runOp(root, 'add_summary', {
    ...total,
    by: 'Status',
    title: 'Where the money is',
  })

  // THEN: It is done with nothing changed too
  expect(await readConfig(root)).toBe(before)
  expect(chartAgain.result.status).toBe('done')
  expect(chartAgain.result.changed).toEqual([])
  expect(chartAgain.result.summary).toContain('Amount per status')

  // WHEN: Another figure is asked for under the first one's title, the total of the paid ones
  const paid = await runOp(root, 'add_summary', {
    ...total,
    title: 'Total amount',
    if: [{ detail: 'Status', is: 'equal-to', value: 'Paid' }],
  })

  // THEN: It is added
  expect(paid.result.status).toBe('done')
  expect(paid.result.changed).toHaveLength(1)
  expect((await readConfig(root)).match(/type: kpi/g)).toHaveLength(2)
}

/** A condition on the status of a task, with a choice the status has. */
const STATUS_IS_A_CHOICE =
  /"detail":\s*"Status",\s*"is":\s*"equal-to",\s*"value":\s*"(To do|Doing|Done)"/

/** A refusal that shows how one condition is written, and no condition nobody asked for. */
const expectOneConditionShown = ({ status, summary }: OpResult): void => {
  expect(status).toBe('refused')
  expect(summary.match(/"detail"/g) ?? [], summary).toHaveLength(1)
  expect(summary).toMatch(/"is"/)
  expect(summary).not.toMatch(/not-equal-to/)
  expect(utf8Bytes(summary)).toBeLessThanOrEqual(500)
}

test.describe('US-AI-EDIT-OPERATIONS-RESOLVE: My request is done when it can only mean one thing', () => {
  test(
    'CLI-OP-164: should set a default asked of projects on the one status that offers it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Projects whose status offers Brief, In progress and Delivered
      // WHEN: The owner says "new projects start In progress", and the model
      // names the new projects themselves
      const { run, written, expected } = await resolvedBeside(
        WORK_YAML,
        {
          name: 'change',
          args: { thing: 'new projects', setting: 'default', value: 'In progress' },
        },
        {
          name: 'change',
          args: { thing: 'Status', in: 'Projects', setting: 'default', value: 'In progress' },
        }
      )

      // THEN: It is done on the status, the summary naming it, and the file is
      // what the explicit call writes
      expect(run.result.status).toBe('done')
      expect(run.result.summary).toContain('Status')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-165: should make a list page asked for with "list" as the page to place it on',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      const late = [{ detail: 'Due on', is: 'before', value: 'today' }]
      // GIVEN: Tasks with a due date
      // WHEN: The owner says "show me the late tasks", and the model puts "list"
      // where the page to place it on goes, with no kind of page
      const misplaced = await resolvedBeside(
        TASKS_DUE_YAML,
        {
          name: 'add_page',
          args: { entity: 'Tasks', page: 'list', title: 'Late tasks', if: late },
        },
        {
          name: 'add_page',
          args: { pattern: 'list', entity: 'Tasks', title: 'Late tasks', if: late },
        }
      )

      // THEN: A list page of the late tasks is made, as the explicit call makes it
      expect(misplaced.run.result.status).toBe('done')
      expect(misplaced.written).toBe(misplaced.expected)

      // AND: A call naming no kind of page at all makes a list too
      const bare = await resolvedBeside(
        TASKS_DUE_YAML,
        { name: 'add_page', args: { entity: 'Tasks', title: 'Late tasks', if: late } },
        {
          name: 'add_page',
          args: { pattern: 'list', entity: 'Tasks', title: 'Late tasks', if: late },
        }
      )
      expect(bare.run.result.status).toBe('done')
      expect(bare.written).toBe(bare.expected)
    }
  )

  test(
    'CLI-OP-166: should read a condition sent alone or as a detail and its value as that condition',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      const own = [{ detail: 'Owner', is: 'equal-to', value: 'me' }]
      // GIVEN: Deals with an owner
      // WHEN: The owner says "each one sees only their deals", and the model
      // writes the condition as the owner and "me"
      const keyed = await resolvedBeside(
        OWNED_DEALS_YAML,
        {
          name: 'set_access',
          args: { entity: 'Deals', can: 'see', who: 'signed-in', if: { Owner: 'me' } },
        },
        { name: 'set_access', args: { entity: 'Deals', can: 'see', who: 'signed-in', if: own } }
      )

      // THEN: It is done as the explicit condition does it
      expect(keyed.run.result.status).toBe('done')
      expect(keyed.written).toBe(keyed.expected)

      // AND: One condition sent outside its list is read the same way
      const late = { detail: 'Due on', is: 'before', value: 'today' }
      const alone = await resolvedBeside(
        TASKS_DUE_YAML,
        { name: 'add_page', args: { pattern: 'list', entity: 'Tasks', if: late } },
        { name: 'add_page', args: { pattern: 'list', entity: 'Tasks', if: [late] } }
      )
      expect(alone.run.result.status).toBe('done')
      expect(alone.written).toBe(alone.expected)
    }
  )

  test(
    'CLI-OP-167: should keep each salesperson to their own deals when the owner is kept to me',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      const meant = {
        name: 'set_access',
        args: {
          entity: 'Deals',
          can: 'see',
          who: 'signed-in',
          if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
        },
      }
      // GIVEN: Deals with an owner, their only person detail
      // WHEN: The model names the salespeople as who, keeping the owner to "me"
      const named = await resolvedBeside(
        OWNED_DEALS_YAML,
        {
          name: 'set_access',
          args: {
            entity: 'Deals',
            can: 'see',
            who: 'salesperson',
            if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
          },
        },
        meant
      )

      // THEN: Each signed-in person sees their own deals, the summary saying so
      expect(named.run.result.status).toBe('done')
      expect(named.run.result.summary).toMatch(/signed-in|their own/i)
      expect(named.written).toBe(named.expected)

      // AND: "me" kept under a word that is no detail means the one owner
      const unnamed = await resolvedBeside(
        OWNED_DEALS_YAML,
        {
          name: 'set_access',
          args: { entity: 'Deals', can: 'see', who: 'salesperson', if: { who: 'me' } },
        },
        meant
      )
      expect(unnamed.run.result.status).toBe('done')
      expect(unnamed.written).toBe(unnamed.expected)

      // AND: The salespeople alone, with nothing kept to their own, are still refused
      const root = await makeProject(OWNED_DEALS_YAML)
      try {
        const alone = await runOp(root, 'set_access', {
          entity: 'Deals',
          can: 'see',
          who: 'salesperson',
        })
        expect(alone.result.status).toBe('refused')
        expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-168: should make the app green when it is asked for in French',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A studio app
      // WHEN: The owner says « mets l'app en vert »
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        { name: 'change', args: { thing: 'app', setting: 'colour', value: 'vert' } },
        { name: 'change', args: { thing: 'app', setting: 'colour', value: 'green' } }
      )

      // THEN: Its colour is the green the English word gives
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-169: should read a word the glossary holds for the deals as the deals, except to remove them',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      const remembered = { name: 'remember', args: { term: 'Affaires', for: 'Deals' } }
      // GIVEN: Deals, and "Affaires" remembered as the person's word for them
      // WHEN: The model sets who may see the affaires
      const { run, written, expected } = await resolvedBeside(
        OWNED_DEALS_YAML,
        { name: 'set_access', args: { entity: 'affaires', can: 'see', who: 'signed-in' } },
        { name: 'set_access', args: { entity: 'Deals', can: 'see', who: 'signed-in' } },
        remembered
      )

      // THEN: It is done on the deals, as the explicit call does it
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)

      // AND: Removing the affaires is still refused, suggesting the deals
      const root = await makeProject(OWNED_DEALS_YAML)
      try {
        expect((await runOp(root, remembered.name, remembered.args)).result.status).toBe('done')
        const before = await readConfig(root)
        const removal = await runOp(root, 'remove', { thing: 'affaires' })
        expect(removal.result.status).toBe('refused')
        expect(removal.result.suggestions ?? []).toContain('Deals')
        expect(await readConfig(root)).toBe(before)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-170: should name the deals first when affaires come with a condition that is not a list',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Deals with an owner, and no glossary
      const root = await makeProject(OWNED_DEALS_YAML)
      try {
        // WHEN: The model names the deals in French and writes the condition as a sentence
        const run = await runOp(root, 'set_access', {
          entity: 'affaires',
          can: 'see',
          who: 'signed-in',
          if: 'owner is me',
        })

        // THEN: Refused, naming the deals the app has
        expect(run.result.status).toBe('refused')
        expect(run.result.reason).toBe('unknown-name')
        expect(run.result.summary).toContain('Deals')
        expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-171: should refuse a condition on a status it does not offer, naming its choices',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Tasks whose status is To do, Doing or Done
      const root = await makeProject(TASKS_DUE_YAML)
      try {
        // WHEN: The owner says "show me the late tasks", and the model asks for a
        // status of "late", in a list and as a detail and its value
        for (const condition of [
          [{ detail: 'Status', is: 'equal-to', value: 'late' }],
          { Status: 'late' },
        ]) {
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Tasks',
            if: condition,
          })

          // THEN: Refused, naming the choices, never showing "late" as a value to send
          expect(run.result.status).toBe('refused')
          expect(run.result.summary).toContain('To do')
          expect(run.result.summary).toContain('Done')
          expect(run.result.summary).not.toMatch(/"value":\s*"late"/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-172: should answer a sign-in page the app already has as found, never done',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A studio app with sign-in on
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: The owner says "create a sign-in page, then show me my suppliers",
        // and the model asks for the sign-in page first
        const run = await runOp(root, 'add_page', { pattern: 'sign-in' })

        // THEN: The answer is found, with its page, and nothing is written
        expect(run.result.status).toBe('found')
        expect(run.result.summary).toMatch(/sign-in is already on/i)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-173: should refuse an automation sending won deals to an external system as out of reach',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Deals with a stage
      const root = await makeProject(OWNED_DEALS_YAML)
      try {
        // WHEN: The owner asks, in English then in French, to send each won deal
        // to the external system the business uses
        for (const [name, what] of [
          ['Won deals out', 'send the won deal to our external system'],
          ['Affaires gagnées', 'envoyer l’affaire gagnée à notre système externe'],
        ] as const) {
          const run = await runOp(root, 'add_automation', {
            name,
            entity: 'Deals',
            when: 'changed',
            do: what,
          })

          // THEN: Refused as out of reach, nothing written
          expect(run.result.status).toBe('refused')
          expect(run.result.reason).toBe('out-of-reach')
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-174: should write nothing and ask the person first when customers with no record yet are to be removed',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers, with no customer recorded yet
      const root = await makeProject(CUSTOMERS_YAML)
      try {
        // WHEN: The model removes the customers themselves, after a request about one detail
        const run = await runOp(root, 'remove', { thing: 'Customers' })

        // THEN: Nothing is written, and the person is asked first
        expect(run.result.status).toBe('needs-consent')
        expect(run.result.summary).toContain('Customers')
        expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-175: should remove the invoices status sent as a group naming the invoices and the status',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices with a status
      // WHEN: The model sends the detail to remove as a group of its kind of thing and its name
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        { name: 'remove', args: { thing: { entity: 'Invoices', field: 'Status' } } },
        { name: 'remove', args: { thing: 'Status', in: 'Invoices' } }
      )

      // THEN: It answers as the explicit call does, and writes the same file
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-176: should add suppliers sent as a group keyed by their name',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices, and no suppliers
      // WHEN: The model sends the new kind of thing keyed by its name, with its details inside
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        {
          name: 'add_entities',
          args: { entities: { Suppliers: { fields: [{ name: 'Phone', kind: 'phone' }] } } },
        },
        {
          name: 'add_entities',
          args: { entities: [{ name: 'Suppliers', fields: [{ name: 'Phone', kind: 'phone' }] }] },
        }
      )

      // THEN: The suppliers are added as the list form adds them
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-181: should add a phone to the clients sent as a group holding their name',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices
      // WHEN: A phone is added with the clients sent as a group holding their name
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        { name: 'add_field', args: { entity: { name: 'Clients' }, name: 'Phone', kind: 'phone' } },
        { name: 'add_field', args: { entity: 'Clients', name: 'Phone', kind: 'phone' } }
      )

      // THEN: It is added as if the clients were named
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-182: should set the default of the invoices status when the status is added again with a default',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Invoices with a status offering Draft, Sent and Paid
      // WHEN: The status is added again, with Sent as its default
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        {
          name: 'add_field',
          args: {
            entity: 'Invoices',
            name: 'Status',
            kind: 'choice',
            choices: ['Draft', 'Sent', 'Paid'],
            default: 'Sent',
          },
        },
        {
          name: 'change',
          args: { thing: 'Status', in: 'Invoices', setting: 'default', value: 'Sent' },
        }
      )

      // THEN: The default is set as a change of the status sets it
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-183: should make the clients email unique sent as a group of the clients and the email',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients with an email
      // WHEN: The email is made unique, the clients and the email sent as a group
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        {
          name: 'change',
          args: { thing: { entity: 'Clients', field: 'Email' }, setting: 'unique', value: true },
        },
        {
          name: 'change',
          args: { thing: 'Email', in: 'Clients', setting: 'unique', value: true },
        }
      )

      // THEN: It is made unique as if sent as the email in the clients
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-184: should write nothing and ask the person first when the clients are to be removed, sent as a group naming them',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: The clients are to be removed, sent as a group naming them
        const run = await runOp(root, 'remove', { thing: { entity: 'Clients' } })

        // THEN: Nothing is written, and the person is asked first
        expect(run.result.status).toBe('needs-consent')
        expect(run.result.summary).toContain('Clients')
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-185: should remove or find the invoices status as if the word saying it is a detail were left out',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Invoices with a status
      // WHEN: The status is removed, sent with a word saying it is a detail
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        {
          name: 'remove',
          args: { thing: { kind: 'detail', entity: 'Invoices', name: 'Status' } },
        },
        { name: 'remove', args: { thing: 'Status', in: 'Invoices' } }
      )

      // THEN: It is removed as if that word were left out
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)

      // AND: Looked for with the word "field" beside its name, it is found
      const root = await makeProject(BASE_YAML)
      try {
        const found = await runOp(root, 'where_is', { thing: 'Email', kind: 'field' })
        expect(found.result.status).toBe('found')
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-186: should let signed-in people see the invoices with the French word for see',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices
      // WHEN: Signed-in people are allowed to see the invoices with the word voir
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        { name: 'set_access', args: { entity: 'Invoices', can: 'voir', who: 'signed-in' } },
        { name: 'set_access', args: { entity: 'Invoices', can: 'see', who: 'signed-in' } }
      )

      // THEN: They may see them as if the word see were used
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-187: should set the app main colour with the American spelling as with the operation own spelling',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: The studio
      // WHEN: The main colour of the app is set to green, spelt color
      const { run, written, expected } = await resolvedBeside(
        BASE_YAML,
        { name: 'change', args: { thing: 'app', setting: 'color', value: 'green' } },
        { name: 'change', args: { thing: 'app', setting: 'colour', value: 'green' } }
      )

      // THEN: It is set as when spelt colour
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-188: should show a complete call of each operation to make when it is called with nothing, within 500 bytes',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        for (const operation of EVERY_OPERATION) {
          // WHEN: The operation is called with nothing
          const run = await runOp(root, operation, {})

          // THEN: Refused, showing a complete call of that operation, within 500 bytes
          expect(run.result.status, operation).toBe('refused')
          expect(run.result.summary, operation).toMatch(/\{"\w+":/)
          expect(run.result.summary, operation).not.toMatch(/These arguments do not fit/)
          expect(utf8Bytes(run.result.summary), operation).toBeLessThanOrEqual(500)
        }
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-193: should list the tasks due before today when the due date and "before today" are sent as a detail and its value',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Tasks with a due date and a status
      // WHEN: A page lists them with the due date and "before today" sent as a detail and its value
      const { run, written, expected } = await resolvedBeside(
        TASKS_DUE_YAML,
        {
          name: 'add_page',
          args: { pattern: 'list', entity: 'Tasks', if: { 'Due on': 'before today' } },
        },
        {
          name: 'add_page',
          args: {
            pattern: 'list',
            entity: 'Tasks',
            if: [{ detail: 'Due on', is: 'before', value: 'today' }],
          },
        }
      )

      // THEN: The page lists the tasks due before today, as with the test written out
      expect(run.result.status).toBe('done')
      expect(written).toBe(expected)
    }
  )

  test(
    'CLI-OP-194: should refuse a due date equal to "before today", showing a condition the date takes, writing nothing',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Tasks with a due date
      const root = await makeProject(TASKS_DUE_YAML)
      try {
        // WHEN: A page lists them where the due date equals the words "before today"
        const run = await runOp(root, 'add_page', {
          pattern: 'list',
          entity: 'Tasks',
          if: [{ detail: 'Due on', is: 'equal-to', value: 'before today' }],
        })

        // THEN: Refused, showing a condition the due date takes, never the value sent
        expect(run.result.status).toBe('refused')
        expect(run.result.summary).toContain('Due on')
        expect(run.result.summary).toMatch(/"value":\s*"today"/)
        expect(run.result.summary).not.toMatch(/"value":\s*"before today"/)

        // AND: Nothing is written
        expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-195: should show how one condition is written, and none that nobody asked for, when a page condition is no list',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Tasks with a due date and a status, and deals each person keeps to their own
      const tasks = await makeProject(TASKS_DUE_YAML)
      const deals = await makeProject(OWNED_DEALS_YAML)
      try {
        // WHEN: A page of tasks is asked with a condition that is one word, not a list
        const late = await runOp(tasks, 'add_page', {
          pattern: 'list',
          entity: 'Tasks',
          if: 'late',
        })

        // THEN: Refused, the example showing one condition and never a second of its own
        expectOneConditionShown(late.result)
        expect(await readConfig(tasks)).toBe(TASKS_DUE_YAML)

        // AND: A rule keeping people to their own deals is still shown with their own deals alone
        const mine = await runOp(deals, 'set_access', {
          entity: 'Deals',
          can: 'see',
          who: 'signed-in',
          if: 'mine',
        })
        expect(mine.result.status).toBe('refused')
        expect(mine.result.summary).toMatch(/"value":\s*"me"/)
        expect(mine.result.summary).not.toMatch(/not-equal-to/)
        expect(await readConfig(deals)).toBe(OWNED_DEALS_YAML)
      } finally {
        await rm(tasks, { recursive: true, force: true })
        await rm(deals, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-196: should read a condition sent as text whose parts each name a detail, a test and a value',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Tasks with a due date and a status
      // WHEN: A page lists the tasks whose status is not Done and whose due date is before today, sent as text
      const late = await resolvedBeside(
        TASKS_DUE_YAML,
        {
          name: 'add_page',
          args: { pattern: 'list', entity: 'Tasks', if: "Status != 'Done' AND Due on < today" },
        },
        {
          name: 'add_page',
          args: {
            pattern: 'list',
            entity: 'Tasks',
            if: [
              { detail: 'Status', is: 'not-equal-to', value: 'Done' },
              { detail: 'Due on', is: 'before', value: 'today' },
            ],
          },
        }
      )

      // THEN: It is read as those two conditions
      expect(late.run.result.status).toBe('done')
      expect(late.written).toBe(late.expected)

      // AND: Signed-in people kept to the deals they own, sent as "Owner is me", are kept as written out
      const own = await resolvedBeside(
        OWNED_DEALS_YAML,
        {
          name: 'set_access',
          args: { entity: 'Deals', can: 'see', who: 'signed-in', if: 'Owner is me' },
        },
        {
          name: 'set_access',
          args: {
            entity: 'Deals',
            can: 'see',
            who: 'signed-in',
            if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
          },
        }
      )
      expect(own.run.result.status).toBe('done')
      expect(own.written).toBe(own.expected)

      // AND: A part naming no detail of the tasks leaves the whole condition refused
      const root = await makeProject(TASKS_DUE_YAML)
      try {
        const run = await runOp(root, 'add_page', {
          pattern: 'list',
          entity: 'Tasks',
          if: 'Priority = High AND Due on < today',
        })
        expect(run.result.status).toBe('refused')
        expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-197: should find the sign-in page when a page is asked as the sign-in page or for signed-in people, writing nothing',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices, with sign-in on
      const root = await makeProject(BASE_YAML)
      try {
        for (const args of [
          { entity: 'signed-in', page: 'sign-in' },
          { entity: 'Clients', page: 'login' },
        ]) {
          // WHEN: A page is asked as the sign-in page, or for "signed-in"
          const run = await runOp(root, 'add_page', args)

          // THEN: The sign-in page is found, and nothing is written
          expect(run.result.status, JSON.stringify(args)).toBe('found')
          expect(run.result.showMe, JSON.stringify(args)).toBe('/login')
          expect(await readConfig(root)).toBe(BASE_YAML)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-198: should never add signed-in people as a kind of thing, nor hand a call adding them',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices, with sign-in on
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: "signed-in" is to be added as a kind of thing
        const added = await runOp(root, 'add_entities', { entities: [{ name: 'signed-in' }] })

        // THEN: Refused, and nothing is written
        expect(added.result.status).toBe('refused')
        expect(await readConfig(root)).toBe(BASE_YAML)

        // AND: A detail asked of "signed-in" is refused without handing a call that adds it
        const detail = await runOp(root, 'add_field', {
          entity: 'signed-in',
          name: 'Phone',
          kind: 'phone',
        })
        expect(detail.result.status).toBe('refused')
        expect(detail.result.summary).not.toMatch(/add_entities[^.]*signed-in/i)
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-199: should answer an automation sending to a chat channel as out of reach before its other arguments',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Deals with a stage
      const root = await makeProject(OWNED_DEALS_YAML)
      try {
        for (const args of [
          // WHEN: A won deal is posted to a channel by an automation named for Slack, its trigger and condition off
          {
            name: 'Message Slack',
            entity: 'Deals',
            when: 'change',
            if: 'Stage = "Won"',
            do: 'send',
            to: '#won',
            message: 'A deal is won',
          },
          // AND: A moved deal is posted to a channel by an automation named for nothing
          {
            name: 'Tell the team',
            entity: 'Deals',
            when: 'changed',
            do: 'send',
            to: '#sales',
            message: 'A deal moved',
          },
        ]) {
          const run = await runOp(root, 'add_automation', args)

          // THEN: Out of reach, and nothing is written
          expect(run.result.reason, args.name).toBe('out-of-reach')
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-200: should let signed-in people view or read their own deals as with see',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Deals, each with an owner
      const own = [{ detail: 'Owner', is: 'equal-to', value: 'me' }]
      for (const can of ['view', 'read', '["view"]']) {
        // WHEN: Signed-in people may "view" or "read" their own deals, as a word or a list in text
        const { run, written, expected } = await resolvedBeside(
          OWNED_DEALS_YAML,
          { name: 'set_access', args: { entity: 'Deals', can, who: 'signed-in', if: own } },
          { name: 'set_access', args: { entity: 'Deals', can: 'see', who: 'signed-in', if: own } }
        )

        // THEN: They may see them as with "see"
        expect(run.result.status, can).toBe('done')
        expect(written, can).toBe(expected)
      }
    }
  )

  test(
    'CLI-OP-201: should email each client on a new or a changed client as with the operation own words',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients with an email
      for (const [said, meant] of [
        ['new', 'added'],
        ['change', 'changed'],
      ] as const) {
        const automation = {
          name: 'Write to each client',
          entity: 'Clients',
          do: 'email',
          to: 'Email',
          subject: 'Hello, {Company}',
          message: 'Thank you for choosing Atelier Lune.',
        }
        // WHEN: Each client is emailed on a "new" client, or on a client's "change"
        const { run, written, expected } = await resolvedBeside(
          BASE_YAML,
          { name: 'add_automation', args: { ...automation, when: said } },
          { name: 'add_automation', args: { ...automation, when: meant } }
        )

        // THEN: It is emailed on a client added, or changed
        expect(run.result.status, said).toBe('done')
        expect(written, said).toBe(expected)
      }
    }
  )

  test(
    'CLI-OP-202: should add a unique phone, and make the email unique when it is added again as unique',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers with an email
      const first = await makeProject(CUSTOMERS_YAML)
      const second = await makeProject(CUSTOMERS_YAML)
      try {
        // WHEN: A phone is added as unique
        const run = await runOp(first, 'add_field', {
          entity: 'Customers',
          name: 'Phone',
          kind: 'phone',
          unique: true,
        })

        // THEN: The phone is added and unique, as adding it then making it unique leaves it
        expect(run.result.status).toBe('done')
        const meant = { entity: 'Customers', name: 'Phone', kind: 'phone' }
        expect((await runOp(second, 'add_field', meant)).result.status).toBe('done')
        const unique = { thing: 'Phone', in: 'Customers', setting: 'unique', value: true }
        expect((await runOp(second, 'change', unique)).result.status).toBe('done')
        expect(await readConfig(first)).toBe(await readConfig(second))
      } finally {
        await rm(first, { recursive: true, force: true })
        await rm(second, { recursive: true, force: true })
      }

      // AND: The email added again as unique is made unique as a change makes it
      const again = await resolvedBeside(
        CUSTOMERS_YAML,
        {
          name: 'add_field',
          args: { entity: 'Customers', name: 'Email', kind: 'email', unique: true },
        },
        {
          name: 'change',
          args: { thing: 'Email', in: 'Customers', setting: 'unique', value: true },
        }
      )
      expect(again.run.result.status).toBe('done')
      expect(again.written).toBe(again.expected)
    }
  )

  test(
    'CLI-OP-205: should show each example call on the deals, never on a kind of thing the app lacks',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: An app holding deals and nothing else
      const root = await makeProject(OWNED_DEALS_YAML)
      try {
        for (const operation of [
          'add_field',
          'set_access',
          'add_page',
          'add_automation',
          'add_summary',
          'remember',
          'change',
          'remove',
        ] as const) {
          // WHEN: The operation is refused for its arguments
          const run = await runOp(root, operation, {})

          // THEN: Its example call works on the deals, never on invoices or clients
          expect(run.result.status, operation).toBe('refused')
          expect(run.result.summary, operation).toContain('Deals')
          expect(run.result.summary, operation).not.toMatch(/Invoices|Clients/)
        }
        expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-211: should keep in the example call the kinds, details and values the refused call sent, naming nothing it and the app do not',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Clients and invoices
      const root = await makeProject(BASE_YAML)
      try {
        // WHEN: Projects are added with a status carrying a starting value, which a new detail does not take
        const projects = await runOp(root, 'add_entities', {
          entities: [
            {
              name: 'Projets',
              fields: [
                { name: 'Nom', kind: 'text' },
                { name: 'Statut', kind: 'text', default: 'À faire' },
              ],
            },
          ],
        })
        // AND: A reminder date is added to the invoices with a colour, which a detail does not take
        const reminder = await runOp(root, 'add_field', {
          entity: 'Invoices',
          name: 'Relance',
          kind: 'date',
          colour: 'red',
        })

        // THEN: Each example keeps what the call sent, and names nothing else
        for (const [run, kept] of [
          [projects, ['"Projets"', '"Nom"', '"Statut"']],
          [reminder, ['"Invoices"', '"Relance"', '"date"']],
        ] as const) {
          expect(run.result.status).toBe('refused')
          const example = run.result.summary.split('A call of this shape')[1] ?? ''
          for (const name of kept) expect(example).toContain(name)
          expect(example).not.toMatch(/Rooms|Hourly rate|Due on/)
          expect(example).not.toMatch(/"default"|"colour"/)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        }

        // AND: Nothing is written
        expect(await readConfig(root)).toBe(BASE_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-212: should show the status asked with a choice it has, and no other condition, when a status no option holds is asked',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Tasks with a due date and a status, and invoices with a status and no date
      const tasks = await makeProject(TASKS_DUE_YAML)
      const invoices = await makeProject(BASE_YAML)
      try {
        // WHEN: A page of tasks is asked whose status is "Late", which no option holds
        const late = await runOp(tasks, 'add_page', {
          entity: 'Tasks',
          pattern: 'list',
          if: { Status: 'Late' },
        })

        // THEN: Refused, the example keeping the status asked, with a choice it has, alone
        expectOneConditionShown(late.result)
        expect(late.result.summary).toMatch(STATUS_IS_A_CHOICE)
        expect(await readConfig(tasks)).toBe(TASKS_DUE_YAML)

        // AND: Invoices, with no date, show one choice of their status as the example
        const overdue = await runOp(invoices, 'add_page', {
          entity: 'Invoices',
          pattern: 'list',
          if: { Status: 'Overdue' },
        })
        expect(overdue.result.status).toBe('refused')
        expect(overdue.result.summary).toMatch(
          /"detail":\s*"Status",\s*"is":\s*"equal-to",\s*"value":\s*"(Draft|Sent|Paid)"/
        )
        expect(await readConfig(invoices)).toBe(BASE_YAML)
      } finally {
        await rm(tasks, { recursive: true, force: true })
        await rm(invoices, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-213: should show a whole call of the operation that is not refused for its arguments when sent back as it is shown',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers, deals each person keeps to their own, and clients with invoices
      const refusedCalls = [
        {
          yaml: CUSTOMERS_YAML,
          name: 'change',
          args: { thing: { name: 'Email', in: 'Customers' }, setting: 'unique' },
        },
        {
          yaml: OWNED_DEALS_YAML,
          name: 'set_access',
          args: { entity: 'Deals', can: 'see', who: 'me' },
        },
        {
          yaml: OWNED_DEALS_YAML,
          name: 'set_access',
          args: {
            entity: 'Deals',
            can: 'see',
            who: {
              who: 'signed-in',
              if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
            },
          },
        },
        {
          yaml: BASE_YAML,
          name: 'add_field',
          args: { entity: 'Invoices', name: 'Relance', kind: 'date', colour: 'red' },
        },
      ] as const
      for (const refused of refusedCalls) {
        const root = await makeProject(refused.yaml)
        const again = await makeProject(refused.yaml)
        try {
          // WHEN: The call is refused for its arguments
          const run = await runOp(root, refused.name, refused.args)
          expect(run.result.status, refused.name).toBe('refused')
          expect(run.result.reason, refused.name).toBe('invalid-arguments')

          // THEN: The answer shows a whole call of the operation
          const shown = callsShown(run.result.summary, refused.name)
          expect(shown.length, run.result.summary).toBeGreaterThan(0)

          // AND: Each call shown, sent back as it is, is not refused for its arguments
          for (const call of shown) {
            const back = await runOp(again, refused.name, call)
            expect(
              back.result.status === 'refused' && back.result.reason === 'invalid-arguments',
              `${refused.name} ${JSON.stringify(call)} -> ${back.result.summary}`
            ).toBe(false)
          }
          expect(await readConfig(root)).toBe(refused.yaml)
        } finally {
          await rm(root, { recursive: true, force: true })
          await rm(again, { recursive: true, force: true })
        }
      }
    }
  )

  test(
    "CLI-OP-217: should refuse an email's default that is not an address, naming the kind, writing nothing",
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers with an email
      const root = await makeProject(CUSTOMERS_YAML)
      try {
        // WHEN: The email's default is set to the word "unique"
        const run = await runOp(root, 'change', {
          thing: 'Email',
          in: 'Customers',
          setting: 'default',
          value: 'unique',
        })

        // THEN: Refused, naming the kind of the detail
        expect(run.result.status).toBe('refused')
        expect(run.result.summary).toMatch(/email/i)
        expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)

        // AND: Nothing is written
        expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-225: should keep the reason of a refusal whole when the call carries several long values',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Customers with an email
      const root = await makeProject(CUSTOMERS_YAML)
      try {
        // WHEN: An automation is asked for with a setting it does not take, its name, subject and
        // message each a long sentence
        const long =
          'Votre commande Atelier Lune est bien arrivée, merci de votre confiance. '.repeat(2)
        const run = await runOp(root, 'add_automation', {
          name: long,
          entity: 'Customers',
          when: 'added',
          do: 'email',
          to: 'Email',
          subject: long,
          message: long,
          colour: 'red',
        })

        // THEN: Refused, the reason said whole within the answer's size
        expect(run.result.status).toBe('refused')
        expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
        expect(run.result.summary).toContain('"colour" is not something add_automation takes')
        // AND: The call it shows is still whole
        expect(callsShown(run.result.summary, 'add_automation').length).toBeGreaterThan(0)
        // AND: Nothing is written
        expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-226: should write both halves of a French text condition, or show a call carrying both',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Tasks with a due date and a status, named in French
      const root = await makeProject(TACHES_YAML)
      const again = await makeProject(TACHES_YAML)
      try {
        // WHEN: The late tasks are asked for in one French condition, as a small model writes it
        const run = await runOp(root, 'add_page', {
          entity: 'Tâches',
          if: "Échéance < aujourd'hui et Statut != Terminé",
        })

        // THEN: Either the page is written filtering on both
        let written = await readConfig(root)
        if (run.result.status !== 'done') {
          // OR: The refusal shows a whole call carrying both conditions, which sent back is written
          expect(run.result.status).toBe('refused')
          const [shown] = callsShown(run.result.summary, 'add_page')
          expect(shown, run.result.summary).toBeDefined()
          const resent = await runOp(again, 'add_page', shown as Record<string, unknown>)
          expect(resent.result.status).toBe('done')
          written = await readConfig(again)
        }
        const conditions = conditionsWritten(written)
        expect(conditions.some((each) => each.startsWith('due_on lt '))).toBe(true)
        expect(conditions).toContain('status neq Terminé')
      } finally {
        await rm(root, { recursive: true, force: true })
        await rm(again, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-OP-227: should read the kind of page said in French, as the kind or as the page',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: Tasks named in French, and no page called « liste »
      const asked = [
        [
          { entity: 'Tâches', page: 'liste' },
          { entity: 'Tâches', pattern: 'list' },
        ],
        [
          { entity: 'Tâches', pattern: 'calendrier' },
          { entity: 'Tâches', pattern: 'calendar' },
        ],
        [
          { entity: 'Tâches', pattern: 'formulaire' },
          { entity: 'Tâches', pattern: 'form' },
        ],
      ] as const

      for (const [french, english] of asked) {
        // WHEN: The kind of page is said in French
        const { run, written, expected } = await resolvedBeside(
          TACHES_YAML,
          { name: 'add_page', args: { ...french } },
          { name: 'add_page', args: { ...english } }
        )

        // THEN: The page is added, exactly as the English kind adds it
        expect(run.result.status, run.result.summary).toBe('done')
        expect(written).toBe(expected)
      }
    }
  )

  test(
    'CLI-OP-238: an app file in another layout is changed as one written one key per line is',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      test.setTimeout(180_000)
      for (const call of LAYOUT_CALLS) {
        await test.step(call.name, async () => {
          // GIVEN: The studio's app with its parts or its lists on one line, or as JSON
          // WHEN: The operation is called on it
          // THEN: It says the app the same call gives one key per line, the comment kept
          await expectSameChangeInAnyLayout(call)
        })
      }
    }
  )

  test(
    'CLI-OP-239: should add nothing when a figure or a chart the page already shows is asked for again under another title, naming the one it has, and still add a different one',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: A page of the invoices showing their total, and that total for each status
      // WHEN: Either is asked for again under another title, then another figure under the first title
      // THEN: Nothing is added and the title there is named; the other figure is added
      const root = await makeProject(BASE_YAML)
      try {
        await expectFigureShownOnce(root)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // The file's ONE regression: one test.step per @spec above. Nothing boots:
  // every step answers on the file alone.
  // ============================================================================

  test(
    'US-AI-EDIT-OPERATIONS-RESOLVE-REGRESSION: a call with one reading is made, the rest still refused',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      test.setTimeout(300_000)
      const roots: string[] = []
      const project = async (yaml: string): Promise<string> => {
        const root = await makeProject(yaml)
        roots.push(root)
        return root
      }
      try {
        await test.step('CLI-OP-164: a default asked of new projects is set on Status', async () => {
          const { run, written, expected } = await resolvedBeside(
            WORK_YAML,
            {
              name: 'change',
              args: { thing: 'new projects', setting: 'default', value: 'In progress' },
            },
            {
              name: 'change',
              args: { thing: 'Status', in: 'Projects', setting: 'default', value: 'In progress' },
            }
          )
          expect(run.result.status).toBe('done')
          expect(run.result.summary).toContain('Status')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-165: "list" as the page, or no kind of page, makes a list', async () => {
          const late = [{ detail: 'Due on', is: 'before', value: 'today' }]
          const meant = {
            name: 'add_page',
            args: { pattern: 'list', entity: 'Tasks', title: 'Late tasks', if: late },
          }
          const misplaced = await resolvedBeside(
            TASKS_DUE_YAML,
            {
              name: 'add_page',
              args: { entity: 'Tasks', page: 'list', title: 'Late tasks', if: late },
            },
            meant
          )
          expect(misplaced.run.result.status).toBe('done')
          expect(misplaced.written).toBe(misplaced.expected)
          const bare = await resolvedBeside(
            TASKS_DUE_YAML,
            { name: 'add_page', args: { entity: 'Tasks', title: 'Late tasks', if: late } },
            meant
          )
          expect(bare.run.result.status).toBe('done')
          expect(bare.written).toBe(bare.expected)
        })

        await test.step('CLI-OP-166: one condition alone, or a detail and its value, is read', async () => {
          const own = [{ detail: 'Owner', is: 'equal-to', value: 'me' }]
          const keyed = await resolvedBeside(
            OWNED_DEALS_YAML,
            {
              name: 'set_access',
              args: { entity: 'Deals', can: 'see', who: 'signed-in', if: { Owner: 'me' } },
            },
            { name: 'set_access', args: { entity: 'Deals', can: 'see', who: 'signed-in', if: own } }
          )
          expect(keyed.run.result.status).toBe('done')
          expect(keyed.written).toBe(keyed.expected)
          const late = { detail: 'Due on', is: 'before', value: 'today' }
          const alone = await resolvedBeside(
            TASKS_DUE_YAML,
            { name: 'add_page', args: { pattern: 'list', entity: 'Tasks', if: late } },
            { name: 'add_page', args: { pattern: 'list', entity: 'Tasks', if: [late] } }
          )
          expect(alone.run.result.status).toBe('done')
          expect(alone.written).toBe(alone.expected)
        })

        await test.step('CLI-OP-167: salespeople kept to their own deals are signed-in people', async () => {
          const own = [{ detail: 'Owner', is: 'equal-to', value: 'me' }]
          const meant = {
            name: 'set_access',
            args: { entity: 'Deals', can: 'see', who: 'signed-in', if: own },
          }
          const named = await resolvedBeside(
            OWNED_DEALS_YAML,
            {
              name: 'set_access',
              args: { entity: 'Deals', can: 'see', who: 'salesperson', if: own },
            },
            meant
          )
          expect(named.run.result.status).toBe('done')
          expect(named.run.result.summary).toMatch(/signed-in|their own/i)
          expect(named.written).toBe(named.expected)
          const unnamed = await resolvedBeside(
            OWNED_DEALS_YAML,
            {
              name: 'set_access',
              args: { entity: 'Deals', can: 'see', who: 'salesperson', if: { who: 'me' } },
            },
            meant
          )
          expect(unnamed.run.result.status).toBe('done')
          expect(unnamed.written).toBe(unnamed.expected)
          const root = await project(OWNED_DEALS_YAML)
          const alone = await runOp(root, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'salesperson',
          })
          expect(alone.result.status).toBe('refused')
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        })

        await test.step('CLI-OP-168: "vert" makes the app green', async () => {
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            { name: 'change', args: { thing: 'app', setting: 'colour', value: 'vert' } },
            { name: 'change', args: { thing: 'app', setting: 'colour', value: 'green' } }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-169: a glossary word is its deals, except to remove them', async () => {
          const remembered = { name: 'remember', args: { term: 'Affaires', for: 'Deals' } }
          const { run, written, expected } = await resolvedBeside(
            OWNED_DEALS_YAML,
            { name: 'set_access', args: { entity: 'affaires', can: 'see', who: 'signed-in' } },
            { name: 'set_access', args: { entity: 'Deals', can: 'see', who: 'signed-in' } },
            remembered
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
          const root = await project(OWNED_DEALS_YAML)
          expect((await runOp(root, remembered.name, remembered.args)).result.status).toBe('done')
          const before = await readConfig(root)
          const removal = await runOp(root, 'remove', { thing: 'affaires' })
          expect(removal.result.status).toBe('refused')
          expect(removal.result.suggestions ?? []).toContain('Deals')
          expect(await readConfig(root)).toBe(before)
        })

        await test.step('CLI-OP-170: affaires are named first, before a condition that is no list', async () => {
          const root = await project(OWNED_DEALS_YAML)
          const run = await runOp(root, 'set_access', {
            entity: 'affaires',
            can: 'see',
            who: 'signed-in',
            if: 'owner is me',
          })
          expect(run.result.reason).toBe('unknown-name')
          expect(run.result.summary).toContain('Deals')
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        })

        await test.step('CLI-OP-171: a status of "late" is refused with the choices', async () => {
          const root = await project(TASKS_DUE_YAML)
          for (const condition of [
            [{ detail: 'Status', is: 'equal-to', value: 'late' }],
            { Status: 'late' },
          ]) {
            const run = await runOp(root, 'add_page', {
              pattern: 'list',
              entity: 'Tasks',
              if: condition,
            })
            expect(run.result.status).toBe('refused')
            expect(run.result.summary).toContain('To do')
            expect(run.result.summary).toContain('Done')
            expect(run.result.summary).not.toMatch(/"value":\s*"late"/)
            expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
          }
        })

        await test.step('CLI-OP-172: a sign-in page the app has is found, never done', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'add_page', { pattern: 'sign-in' })
          expect(run.result.status).toBe('found')
          expect(run.result.summary).toMatch(/sign-in is already on/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-173: won deals sent to an external system are out of reach', async () => {
          const root = await project(OWNED_DEALS_YAML)
          for (const [name, what] of [
            ['Won deals out', 'send the won deal to our external system'],
            ['Affaires gagnées', 'envoyer l’affaire gagnée à notre système externe'],
          ] as const) {
            const run = await runOp(root, 'add_automation', {
              name,
              entity: 'Deals',
              when: 'changed',
              do: what,
            })
            expect(run.result.reason).toBe('out-of-reach')
            expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
          }
        })

        await test.step('CLI-OP-174: customers with no record yet are asked about first', async () => {
          const root = await project(CUSTOMERS_YAML)
          const run = await runOp(root, 'remove', { thing: 'Customers' })
          expect(run.result.status).toBe('needs-consent')
          expect(run.result.summary).toContain('Customers')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
        })

        await test.step('CLI-OP-175: a detail sent as a group with its kind is removed from it', async () => {
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            { name: 'remove', args: { thing: { entity: 'Invoices', field: 'Status' } } },
            { name: 'remove', args: { thing: 'Status', in: 'Invoices' } }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-176: kinds of thing keyed by name are added as a list', async () => {
          const fields = [{ name: 'Phone', kind: 'phone' }]
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            { name: 'add_entities', args: { entities: { Suppliers: { fields } } } },
            { name: 'add_entities', args: { entities: [{ name: 'Suppliers', fields }] } }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-181: the clients sent as a group holding their name are the clients', async () => {
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            {
              name: 'add_field',
              args: { entity: { name: 'Clients' }, name: 'Phone', kind: 'phone' },
            },
            { name: 'add_field', args: { entity: 'Clients', name: 'Phone', kind: 'phone' } }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-182: a status added again with a default sets its default', async () => {
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            {
              name: 'add_field',
              args: {
                entity: 'Invoices',
                name: 'Status',
                kind: 'choice',
                choices: ['Draft', 'Sent', 'Paid'],
                default: 'Sent',
              },
            },
            {
              name: 'change',
              args: { thing: 'Status', in: 'Invoices', setting: 'default', value: 'Sent' },
            }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-183: a change of a detail sent as a group is that detail', async () => {
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            {
              name: 'change',
              args: {
                thing: { entity: 'Clients', field: 'Email' },
                setting: 'unique',
                value: true,
              },
            },
            {
              name: 'change',
              args: { thing: 'Email', in: 'Clients', setting: 'unique', value: true },
            }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-184: the clients sent as a group naming them are asked about first', async () => {
          const root = await project(BASE_YAML)
          const run = await runOp(root, 'remove', { thing: { entity: 'Clients' } })
          expect(run.result.status).toBe('needs-consent')
          expect(run.result.summary).toContain('Clients')
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-185: a word saying a name is a detail is left out', async () => {
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            {
              name: 'remove',
              args: { thing: { kind: 'detail', entity: 'Invoices', name: 'Status' } },
            },
            { name: 'remove', args: { thing: 'Status', in: 'Invoices' } }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
          const root = await project(BASE_YAML)
          const found = await runOp(root, 'where_is', { thing: 'Email', kind: 'field' })
          expect(found.result.status).toBe('found')
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-186: "voir" lets signed-in people see the invoices', async () => {
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            { name: 'set_access', args: { entity: 'Invoices', can: 'voir', who: 'signed-in' } },
            { name: 'set_access', args: { entity: 'Invoices', can: 'see', who: 'signed-in' } }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-187: "color" sets the main colour as "colour" does', async () => {
          const { run, written, expected } = await resolvedBeside(
            BASE_YAML,
            { name: 'change', args: { thing: 'app', setting: 'color', value: 'green' } },
            { name: 'change', args: { thing: 'app', setting: 'colour', value: 'green' } }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-188: each operation called with nothing shows a call to make', async () => {
          const root = await project(BASE_YAML)
          for (const operation of EVERY_OPERATION) {
            const run = await runOp(root, operation, {})
            expect(run.result.status, operation).toBe('refused')
            expect(run.result.summary, operation).toMatch(/\{"\w+":/)
            expect(run.result.summary, operation).not.toMatch(/These arguments do not fit/)
            expect(utf8Bytes(run.result.summary), operation).toBeLessThanOrEqual(500)
          }
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-193: the due date and "before today" list the tasks due before today', async () => {
          const { run, written, expected } = await resolvedBeside(
            TASKS_DUE_YAML,
            {
              name: 'add_page',
              args: { pattern: 'list', entity: 'Tasks', if: { 'Due on': 'before today' } },
            },
            {
              name: 'add_page',
              args: {
                pattern: 'list',
                entity: 'Tasks',
                if: [{ detail: 'Due on', is: 'before', value: 'today' }],
              },
            }
          )
          expect(run.result.status).toBe('done')
          expect(written).toBe(expected)
        })

        await test.step('CLI-OP-194: a due date equal to "before today" is refused with a condition it takes', async () => {
          const root = await project(TASKS_DUE_YAML)
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Tasks',
            if: [{ detail: 'Due on', is: 'equal-to', value: 'before today' }],
          })
          expect(run.result.status).toBe('refused')
          expect(run.result.summary).toContain('Due on')
          expect(run.result.summary).toMatch(/"value":\s*"today"/)
          expect(run.result.summary).not.toMatch(/"value":\s*"before today"/)
          expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
        })

        await test.step('CLI-OP-195: a condition that is no list shows how one is written', async () => {
          const tasks = await project(TASKS_DUE_YAML)
          const late = await runOp(tasks, 'add_page', {
            pattern: 'list',
            entity: 'Tasks',
            if: 'late',
          })
          expectOneConditionShown(late.result)
          expect(await readConfig(tasks)).toBe(TASKS_DUE_YAML)
          const deals = await project(OWNED_DEALS_YAML)
          const mine = await runOp(deals, 'set_access', {
            entity: 'Deals',
            can: 'see',
            who: 'signed-in',
            if: 'mine',
          })
          expect(mine.result.status).toBe('refused')
          expect(mine.result.summary).toMatch(/"value":\s*"me"/)
          expect(mine.result.summary).not.toMatch(/not-equal-to/)
          expect(await readConfig(deals)).toBe(OWNED_DEALS_YAML)
        })

        await test.step('CLI-OP-196: a condition sent as text is read when each part names a detail, a test and a value', async () => {
          const late = await resolvedBeside(
            TASKS_DUE_YAML,
            {
              name: 'add_page',
              args: { pattern: 'list', entity: 'Tasks', if: "Status != 'Done' AND Due on < today" },
            },
            {
              name: 'add_page',
              args: {
                pattern: 'list',
                entity: 'Tasks',
                if: [
                  { detail: 'Status', is: 'not-equal-to', value: 'Done' },
                  { detail: 'Due on', is: 'before', value: 'today' },
                ],
              },
            }
          )
          expect(late.run.result.status).toBe('done')
          expect(late.written).toBe(late.expected)
          const own = await resolvedBeside(
            OWNED_DEALS_YAML,
            {
              name: 'set_access',
              args: { entity: 'Deals', can: 'see', who: 'signed-in', if: 'Owner is me' },
            },
            {
              name: 'set_access',
              args: {
                entity: 'Deals',
                can: 'see',
                who: 'signed-in',
                if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
              },
            }
          )
          expect(own.run.result.status).toBe('done')
          expect(own.written).toBe(own.expected)
          const root = await project(TASKS_DUE_YAML)
          const run = await runOp(root, 'add_page', {
            pattern: 'list',
            entity: 'Tasks',
            if: 'Priority = High AND Due on < today',
          })
          expect(run.result.status).toBe('refused')
          expect(await readConfig(root)).toBe(TASKS_DUE_YAML)
        })

        await test.step('CLI-OP-197: a page asked as the sign-in page or for signed-in people finds it', async () => {
          const root = await project(BASE_YAML)
          for (const args of [
            { entity: 'signed-in', page: 'sign-in' },
            { entity: 'Clients', page: 'login' },
          ]) {
            const run = await runOp(root, 'add_page', args)
            expect(run.result.status, JSON.stringify(args)).toBe('found')
            expect(run.result.showMe, JSON.stringify(args)).toBe('/login')
            expect(await readConfig(root)).toBe(BASE_YAML)
          }
        })

        await test.step('CLI-OP-198: signed-in people are never added as a kind of thing, nor handed', async () => {
          const root = await project(BASE_YAML)
          const added = await runOp(root, 'add_entities', { entities: [{ name: 'signed-in' }] })
          expect(added.result.status).toBe('refused')
          expect(await readConfig(root)).toBe(BASE_YAML)
          const detail = await runOp(root, 'add_field', {
            entity: 'signed-in',
            name: 'Phone',
            kind: 'phone',
          })
          expect(detail.result.status).toBe('refused')
          expect(detail.result.summary).not.toMatch(/add_entities[^.]*signed-in/i)
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-199: an automation sending to a chat channel is out of reach first', async () => {
          const root = await project(OWNED_DEALS_YAML)
          for (const args of [
            {
              name: 'Message Slack',
              entity: 'Deals',
              when: 'change',
              if: 'Stage = "Won"',
              do: 'send',
              to: '#won',
              message: 'A deal is won',
            },
            {
              name: 'Tell the team',
              entity: 'Deals',
              when: 'changed',
              do: 'send',
              to: '#sales',
              message: 'A deal moved',
            },
          ]) {
            const run = await runOp(root, 'add_automation', args)
            expect(run.result.reason, args.name).toBe('out-of-reach')
            expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
          }
        })

        await test.step('CLI-OP-200: "view" or "read" lets signed-in people see their own deals', async () => {
          const own = [{ detail: 'Owner', is: 'equal-to', value: 'me' }]
          for (const can of ['view', 'read', '["view"]']) {
            const { run, written, expected } = await resolvedBeside(
              OWNED_DEALS_YAML,
              { name: 'set_access', args: { entity: 'Deals', can, who: 'signed-in', if: own } },
              {
                name: 'set_access',
                args: { entity: 'Deals', can: 'see', who: 'signed-in', if: own },
              }
            )
            expect(run.result.status, can).toBe('done')
            expect(written, can).toBe(expected)
          }
        })

        await test.step('CLI-OP-201: a new or a changed client is when the operation says added or changed', async () => {
          for (const [said, meant] of [
            ['new', 'added'],
            ['change', 'changed'],
          ] as const) {
            const automation = {
              name: 'Write to each client',
              entity: 'Clients',
              do: 'email',
              to: 'Email',
              subject: 'Hello, {Company}',
              message: 'Thank you for choosing Atelier Lune.',
            }
            const { run, written, expected } = await resolvedBeside(
              BASE_YAML,
              { name: 'add_automation', args: { ...automation, when: said } },
              { name: 'add_automation', args: { ...automation, when: meant } }
            )
            expect(run.result.status, said).toBe('done')
            expect(written, said).toBe(expected)
          }
        })

        await test.step('CLI-OP-202: a phone added as unique is unique, and the email added again unique is made so', async () => {
          const first = await project(CUSTOMERS_YAML)
          const second = await project(CUSTOMERS_YAML)
          const run = await runOp(first, 'add_field', {
            entity: 'Customers',
            name: 'Phone',
            kind: 'phone',
            unique: true,
          })
          expect(run.result.status).toBe('done')
          const meant = { entity: 'Customers', name: 'Phone', kind: 'phone' }
          expect((await runOp(second, 'add_field', meant)).result.status).toBe('done')
          const unique = { thing: 'Phone', in: 'Customers', setting: 'unique', value: true }
          expect((await runOp(second, 'change', unique)).result.status).toBe('done')
          expect(await readConfig(first)).toBe(await readConfig(second))
          const again = await resolvedBeside(
            CUSTOMERS_YAML,
            {
              name: 'add_field',
              args: { entity: 'Customers', name: 'Email', kind: 'email', unique: true },
            },
            {
              name: 'change',
              args: { thing: 'Email', in: 'Customers', setting: 'unique', value: true },
            }
          )
          expect(again.run.result.status).toBe('done')
          expect(again.written).toBe(again.expected)
        })

        await test.step('CLI-OP-205: each example call works on the deals, never on a kind the app lacks', async () => {
          const root = await project(OWNED_DEALS_YAML)
          for (const operation of [
            'add_field',
            'set_access',
            'add_page',
            'add_automation',
            'add_summary',
            'remember',
            'change',
            'remove',
          ] as const) {
            const run = await runOp(root, operation, {})
            expect(run.result.status, operation).toBe('refused')
            expect(run.result.summary, operation).toContain('Deals')
            expect(run.result.summary, operation).not.toMatch(/Invoices|Clients/)
          }
          expect(await readConfig(root)).toBe(OWNED_DEALS_YAML)
        })

        await test.step('CLI-OP-211: the example call keeps what the refused call sent', async () => {
          const root = await project(BASE_YAML)
          const projects = await runOp(root, 'add_entities', {
            entities: [
              {
                name: 'Projets',
                fields: [
                  { name: 'Nom', kind: 'text' },
                  { name: 'Statut', kind: 'text', default: 'À faire' },
                ],
              },
            ],
          })
          const reminder = await runOp(root, 'add_field', {
            entity: 'Invoices',
            name: 'Relance',
            kind: 'date',
            colour: 'red',
          })
          for (const [run, kept] of [
            [projects, ['"Projets"', '"Nom"', '"Statut"']],
            [reminder, ['"Invoices"', '"Relance"', '"date"']],
          ] as const) {
            expect(run.result.status).toBe('refused')
            const example = run.result.summary.split('A call of this shape')[1] ?? ''
            for (const name of kept) expect(example).toContain(name)
            expect(example).not.toMatch(/Rooms|Hourly rate|Due on/)
            expect(example).not.toMatch(/"default"|"colour"/)
            expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          }
          expect(await readConfig(root)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-212: a status no option holds shows the status with a choice it has', async () => {
          const tasks = await project(TASKS_DUE_YAML)
          const invoices = await project(BASE_YAML)
          const late = await runOp(tasks, 'add_page', {
            entity: 'Tasks',
            pattern: 'list',
            if: { Status: 'Late' },
          })
          expectOneConditionShown(late.result)
          expect(late.result.summary).toMatch(STATUS_IS_A_CHOICE)
          expect(await readConfig(tasks)).toBe(TASKS_DUE_YAML)
          const overdue = await runOp(invoices, 'add_page', {
            entity: 'Invoices',
            pattern: 'list',
            if: { Status: 'Overdue' },
          })
          expect(overdue.result.status).toBe('refused')
          expect(overdue.result.summary).toMatch(
            /"detail":\s*"Status",\s*"is":\s*"equal-to",\s*"value":\s*"(Draft|Sent|Paid)"/
          )
          expect(await readConfig(invoices)).toBe(BASE_YAML)
        })

        await test.step('CLI-OP-213: every call an answer shows is a whole call, accepted as shown', async () => {
          const refusedCalls = [
            {
              yaml: CUSTOMERS_YAML,
              name: 'change',
              args: { thing: { name: 'Email', in: 'Customers' }, setting: 'unique' },
            },
            {
              yaml: OWNED_DEALS_YAML,
              name: 'set_access',
              args: { entity: 'Deals', can: 'see', who: 'me' },
            },
            {
              yaml: OWNED_DEALS_YAML,
              name: 'set_access',
              args: {
                entity: 'Deals',
                can: 'see',
                who: {
                  who: 'signed-in',
                  if: [{ detail: 'Owner', is: 'equal-to', value: 'me' }],
                },
              },
            },
            {
              yaml: BASE_YAML,
              name: 'add_field',
              args: { entity: 'Invoices', name: 'Relance', kind: 'date', colour: 'red' },
            },
          ] as const
          for (const refused of refusedCalls) {
            const root = await project(refused.yaml)
            const again = await project(refused.yaml)
            const run = await runOp(root, refused.name, refused.args)
            expect(run.result.status, refused.name).toBe('refused')
            expect(run.result.reason, refused.name).toBe('invalid-arguments')
            const shown = callsShown(run.result.summary, refused.name)
            expect(shown.length, run.result.summary).toBeGreaterThan(0)
            for (const call of shown) {
              const back = await runOp(again, refused.name, call)
              expect(
                back.result.status === 'refused' && back.result.reason === 'invalid-arguments',
                `${refused.name} ${JSON.stringify(call)} -> ${back.result.summary}`
              ).toBe(false)
            }
            expect(await readConfig(root)).toBe(refused.yaml)
          }
        })

        await test.step("CLI-OP-217: an email's default that is not an address is refused, naming the kind", async () => {
          const root = await project(CUSTOMERS_YAML)
          const run = await runOp(root, 'change', {
            thing: 'Email',
            in: 'Customers',
            setting: 'default',
            value: 'unique',
          })
          expect(run.result.status).toBe('refused')
          expect(run.result.summary).toMatch(/email/i)
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
        })

        await test.step('CLI-OP-225: the reason of a refusal stays whole beside several long values', async () => {
          const root = await project(CUSTOMERS_YAML)
          const long =
            'Votre commande Atelier Lune est bien arrivée, merci de votre confiance. '.repeat(2)
          const run = await runOp(root, 'add_automation', {
            name: long,
            entity: 'Customers',
            when: 'added',
            do: 'email',
            to: 'Email',
            subject: long,
            message: long,
            colour: 'red',
          })
          expect(run.result.status).toBe('refused')
          expect(utf8Bytes(run.result.summary)).toBeLessThanOrEqual(500)
          expect(run.result.summary).toContain('"colour" is not something add_automation takes')
          expect(callsShown(run.result.summary, 'add_automation').length).toBeGreaterThan(0)
          expect(await readConfig(root)).toBe(CUSTOMERS_YAML)
        })

        await test.step('CLI-OP-226: both halves of a French text condition are written, or shown in one call that is', async () => {
          const root = await project(TACHES_YAML)
          const again = await project(TACHES_YAML)
          const run = await runOp(root, 'add_page', {
            entity: 'Tâches',
            if: "Échéance < aujourd'hui et Statut != Terminé",
          })
          let written = await readConfig(root)
          if (run.result.status !== 'done') {
            expect(run.result.status).toBe('refused')
            const [shown] = callsShown(run.result.summary, 'add_page')
            expect(shown, run.result.summary).toBeDefined()
            const resent = await runOp(again, 'add_page', shown as Record<string, unknown>)
            expect(resent.result.status).toBe('done')
            written = await readConfig(again)
          }
          const conditions = conditionsWritten(written)
          expect(conditions.some((each) => each.startsWith('due_on lt '))).toBe(true)
          expect(conditions).toContain('status neq Terminé')
        })

        await test.step('CLI-OP-227: a kind of page said in French is read as the kind or as the page', async () => {
          const asked = [
            [
              { entity: 'Tâches', page: 'liste' },
              { entity: 'Tâches', pattern: 'list' },
            ],
            [
              { entity: 'Tâches', pattern: 'calendrier' },
              { entity: 'Tâches', pattern: 'calendar' },
            ],
            [
              { entity: 'Tâches', pattern: 'formulaire' },
              { entity: 'Tâches', pattern: 'form' },
            ],
          ] as const
          for (const [french, english] of asked) {
            const { run, written, expected } = await resolvedBeside(
              TACHES_YAML,
              { name: 'add_page', args: { ...french } },
              { name: 'add_page', args: { ...english } }
            )
            expect(run.result.status, run.result.summary).toBe('done')
            expect(written).toBe(expected)
          }
        })

        await test.step('CLI-OP-238: an app file in another layout is changed as one written one key per line is', async () => {
          for (const call of LAYOUT_CALLS) await expectSameChangeInAnyLayout(call)
        })

        await test.step('CLI-OP-239: a figure or a chart the page shows is not added again under another title, and a different one is', async () => {
          await expectFigureShownOnce(await project(BASE_YAML))
        })
      } finally {
        await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })))
      }
    }
  )
})
