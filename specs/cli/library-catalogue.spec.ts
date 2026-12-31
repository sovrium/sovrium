/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'

/**
 * E2E Tests for the library catalogue's invariants
 *
 * Source: docs/user-stories/as-developer/cli/library-catalogue.md
 * User Story: US-CLI-LIBRARY-CATALOGUE
 *
 * An entry in the library is a promise made by Sovrium: install this and it
 * works on this binary. These specs read the catalogue the way a user can —
 * `sovrium library list --format json` and the manual's `library` section —
 * and hold it to rules the operator's own config is not held to.
 *
 * WHOLE-CATALOGUE PROPERTIES ARE CHECKED BY A GATE, AND THE GATE IS CHECKED
 * HERE. Decoding every entry inside a synthetic app is an in-process walk
 * (the Library Entry Validity drift check), not thousands of CLI spawns. What
 * this file adds is the one thing the gate cannot say about itself: that its
 * census counts every entry the binary actually lists. A gate that walked
 * nothing would pass.
 *
 * EVERY UNIVERSAL CLAIM CARRIES A NON-EMPTY GUARD. "Every requirement
 * resolves" is true of a catalogue with no requirements; "every connection
 * names a date" is true of a catalogue with no connections. Each spec first
 * asserts the set it quantifies over is non-empty.
 */

/** One entry as `library list --format json` prints it. */
interface ListedEntry {
  readonly id: string
  readonly kind: string
  readonly requires: readonly string[]
  readonly provider?: { readonly docsUrl?: string; readonly verifiedOn?: string }
}

/** Read the catalogue the way a tool would. */
async function listCatalogue(): Promise<readonly ListedEntry[]> {
  const result = await captureCliCommand('library', ['list', '--format', 'json'])
  expect(result.exitCode).toBe(0)
  return JSON.parse(result.stdout) as readonly ListedEntry[]
}

/** `connection/qonto` → the manual address `library/connection-qonto`. */
const articleAddress = (id: string): string => `library/${id.replace('/', '-')}`

/**
 * The integrations added for Google Workspace, French business software,
 * sales and support tools, and messaging and developer tools — each entry
 * checked against its vendor's public API reference on the same day.
 */
const INTEGRATION_ENTRIES = [
  'connection/google',
  'connection/microsoft-365',
  'connection/yousign',
  'connection/payfit',
  'connection/odoo',
  'connection/swan',
  'connection/pipedrive',
  'connection/mailchimp',
  'connection/zendesk',
  'connection/intercom',
  'connection/twilio',
  'connection/discord',
  'connection/github',
  'connection/gitlab',
  'connection/jira',
  'connection/linear',
  'recipe/record-to-google-doc',
  'recipe/record-to-yousign-signature-request',
  'recipe/form-to-pipedrive-lead',
  'recipe/form-to-zendesk-ticket',
  'recipe/record-to-teams-channel',
  'recipe/record-to-linear-issue',
] as const

/** The day those entries were checked against their vendors' references. */
const INTEGRATIONS_VERIFIED_ON = '2026-10-06'

/**
 * A small consultancy's app: a contact form feeding a `leads` table, and a
 * `contracts` table whose new rows go out for signature. It declares the two
 * secrets the integrations installed below read.
 */
const CONSULTANCY_APP_YAML = `# Cabinet Delorme — conseil en organisation
name: cabinet-delorme

env:
  - key: PIPEDRIVE_API_TOKEN
  - key: YOUSIGN_API_KEY

tables:
  - id: 1
    name: leads
    fields:
      - id: 1
        name: name
        type: single-line-text
      - id: 2
        name: email
        type: email
  - id: 2
    name: contracts
    fields:
      - id: 1
        name: first_name
        type: single-line-text
      - id: 2
        name: last_name
        type: single-line-text
      - id: 3
        name: email
        type: email

forms:
  # Demande de rendez-vous depuis le site
  - id: 1
    name: contact
    title: Prendre rendez-vous
    submitTo:
      table: leads
    fields:
      - kind: table-field
        column: name
      - kind: table-field
        column: email

pages:
  - name: Accueil
    path: /
    components: []
`

/**
 * The same consultancy, which takes its meetings on Calendly and keeps them in
 * a `rendez_vous` table shaped the way the booking recipe files them.
 */
const BOOKINGS_APP_YAML = CONSULTANCY_APP_YAML.replace(
  '  - key: YOUSIGN_API_KEY\n',
  '  - key: YOUSIGN_API_KEY\n  - key: CALENDLY_WEBHOOK_SIGNING_KEY\n  - key: GOOGLE_CLIENT_ID\n  - key: GOOGLE_CLIENT_SECRET\n'
).replace(
  'forms:\n',
  `  - id: 3
    name: rendez_vous
    fields:
      - id: 1
        name: invitee_name
        type: single-line-text
      - id: 2
        name: invitee_email
        type: email
      - id: 3
        name: event_name
        type: single-line-text
      - id: 4
        name: start_time
        type: single-line-text
      - id: 5
        name: end_time
        type: single-line-text
      - id: 6
        name: invitee_uri
        type: url
forms:
`
)

/**
 * The consultancy once more, which also keeps the team calendar's events in an
 * `agenda` table shaped the way the calendar recipe files them.
 */
const CALENDAR_APP_YAML = BOOKINGS_APP_YAML.replace(
  'forms:\n',
  `  - id: 4
    name: agenda
    fields:
      - id: 1
        name: google_id
        type: single-line-text
      - id: 2
        name: title
        type: single-line-text
      - id: 3
        name: starts_at
        type: single-line-text
      - id: 4
        name: ends_at
        type: single-line-text
      - id: 5
        name: link
        type: url
forms:
`
)

/**
 * The day the five connections promoted from the import catalogue, and the six
 * apps the import triggers need, were re-read on their vendors' pages.
 */
const PROMOTED_VERIFIED_ON = '2026-10-20'

/** One connection fragment as `sovrium library add` writes it. */
interface ConnectionFragment {
  readonly name: string
  readonly type: string
  readonly baseUrl: string
  readonly props: Readonly<Record<string, unknown>>
  readonly operations: readonly {
    readonly name: string
    readonly method: string
    readonly path: string
    readonly params?: Readonly<Record<string, { readonly in: string; readonly required?: boolean }>>
  }[]
}

/** `[name, method, path]` of each operation, in the order the fragment declares them. */
const operationLines = (fragment: ConnectionFragment): readonly (readonly string[])[] =>
  fragment.operations.map((one) => [one.name, one.method, one.path])

/**
 * Install `connection/<slug>` into a fresh project whose `app.yaml` declares
 * `env`, then read back everything the install wrote and what `validate` says.
 */
async function installConnection(
  appYaml: string,
  slug: string,
  extraArgs: readonly string[] = []
): Promise<{
  readonly added: Awaited<ReturnType<typeof captureCliCommand>>
  readonly config: string
  readonly fragment: ConnectionFragment
  readonly example: string
  readonly validation: Awaited<ReturnType<typeof captureCliCommand>>
}> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-library-${slug}-`))
  try {
    await writeFile(join(dir, 'app.yaml'), appYaml, 'utf-8')
    const added = await captureCliCommand('library', ['add', `connection/${slug}`, ...extraArgs], {
      cwd: dir,
    })
    expect(added.exitCode, added.stderr).toBe(0)
    return {
      added,
      config: await readFile(join(dir, 'app.yaml'), 'utf-8'),
      fragment: Bun.YAML.parse(
        await readFile(join(dir, `library/connection/${slug}.yaml`), 'utf-8')
      ) as ConnectionFragment,
      example: await readFile(join(dir, '.env.example'), 'utf-8'),
      validation: await captureCliCommand('validate', ['app.yaml'], { cwd: dir }),
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** `library show` names the vendor page a promoted entry was checked against, and the day. */
/** A pottery club's community app: posts, completed lessons and a points ledger. */
const COMMUNITY_APP_YAML = `name: atelier-terre
tables:
  - name: posts
    fields:
      - { name: title, type: single-line-text }
  - name: lesson_completions
    fields:
      - { name: lesson, type: single-line-text }
  - name: points
    fields:
      - { name: member, type: single-line-text }
      - { name: member_name, type: single-line-text }
      - { name: points, type: integer }
      - { name: reason, type: single-line-text }
      - { name: earned_at, type: datetime }
`

/**
 * The pottery club served for real: guests may post a question, members post
 * too, and a `welcome-post` webhook makes the app write a post of its own.
 * The points recipe is installed on top before it starts.
 */
const POINTS_RUNTIME_APP_YAML = `name: atelier-terre
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
tables:
  - name: posts
    fields:
      - { name: title, type: single-line-text }
    permissions: { create: all }
  - name: points
    fields:
      - { name: member, type: single-line-text }
      - { name: member_name, type: single-line-text }
      - { name: points, type: integer }
      - { name: reason, type: single-line-text }
      - { name: earned_at, type: datetime }
automations:
  - name: welcome-post
    trigger: { type: webhook, method: POST }
    actions:
      - name: openStudio
        type: record
        operator: create
        props: { table: posts, data: { title: Kiln opening night } }
`

/** The admin the served club bootstraps, to read the ledger and the runs. */
const POINTS_ADMIN = { email: 'admin@atelier-terre.example', password: 'AtelierAdmin123!' }

/**
 * Install the points recipe on the served club, then have a guest, the app's
 * own automation and a signed-in member each create a post, and expect the
 * ledger to hold exactly one row: the member's.
 */
async function expectOnlyMembersEarnPoints(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-points-run-'))
  try {
    await writeFile(join(dir, 'app.yaml'), POINTS_RUNTIME_APP_YAML, 'utf-8')
    const added = await captureCliCommand(
      'library',
      ['add', 'recipe/record-to-points', '--as', 'points-for-posts', '--set', 'points=10'],
      { cwd: dir }
    )
    expect(added.exitCode, added.stderr).toBe(0)
    const server = await startCliWithConfigFile(join(dir, 'app.yaml'), {
      port: 0,
      env: {
        AUTH_ADMIN_EMAIL: POINTS_ADMIN.email,
        AUTH_ADMIN_PASSWORD: POINTS_ADMIN.password,
        AUTH_ADMIN_NAME: 'Atelier admin',
      },
    })
    try {
      const json = { 'Content-Type': 'application/json', Origin: server.url }
      const post = (title: string, cookie?: string) =>
        fetch(`${server.url}/api/tables/posts/records`, {
          method: 'POST',
          headers: cookie === undefined ? json : { ...json, Cookie: cookie },
          body: JSON.stringify({ fields: { title } }),
        })
      const signIn = async (path: string, body: Record<string, string>): Promise<string> => {
        const response = await fetch(`${server.url}${path}`, {
          method: 'POST',
          headers: json,
          body: JSON.stringify(body),
        })
        expect(response.status, path).toBe(200)
        return response.headers.getSetCookie().join('; ')
      }

      // A guest asks a question, signed out
      expect((await post('Is the wheel free on Sunday?')).status).toBe(201)
      // The app writes a post of its own
      const welcome = await fetch(`${server.url}/api/automations/welcome-post/webhook`, {
        method: 'POST',
        headers: json,
        body: '{}',
      })
      expect(welcome.status).toBe(200)
      // A member posts, signed in (the control)
      const member = await signIn('/api/auth/sign-up/email', {
        email: 'ines@atelier-terre.example',
        password: 'InesPotter123!',
        name: 'Inès',
      })
      expect((await post('Glaze day photos', member)).status).toBe(201)

      // Every post has been judged by the recipe…
      const admin = await signIn('/api/auth/sign-in/email', POINTS_ADMIN)
      const runsOf = async () => {
        const response = await fetch(
          `${server.url}/api/automations/runs?automationName=points-for-posts`,
          { headers: { Cookie: admin } }
        )
        expect(response.status).toBe(200)
        return ((await response.json()) as { readonly runs: readonly { status: string }[] }).runs
      }
      await expect
        .poll(
          async () =>
            (await runsOf()).filter((run) => !['pending', 'running'].includes(run.status)).length,
          { timeout: 15_000 }
        )
        .toBe(3)

      // …and the ledger holds the member's row alone
      const ledger = await fetch(`${server.url}/api/tables/points/records`, {
        headers: { Cookie: admin },
      })
      expect(ledger.status).toBe(200)
      const { records } = (await ledger.json()) as {
        readonly records: ReadonlyArray<{ readonly fields: Record<string, unknown> }>
      }
      expect(records.map((record) => record.fields)).toEqual([
        expect.objectContaining({
          member_name: 'Inès',
          points: 10,
          reason: 'New post: Glaze day photos',
        }),
      ])
    } finally {
      await server.cleanup()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A members' club whose paying members are kept in a subscriptions table. */
const MEMBERSHIP_APP_YAML = `name: cercle-des-lecteurs
env:
  - key: STRIPE_WEBHOOK_SECRET
auth:
  strategies:
    - type: emailAndPassword
tables:
  - name: subscriptions
    fields:
      - { name: user_id, type: single-line-text }
      - { name: stripe_customer, type: single-line-text }
      - { name: stripe_subscription, type: single-line-text }
      - { name: status, type: single-line-text }
      - { name: current_period_end, type: integer }
`

/** A club that schedules newsletters to the members who opted in. */
const BROADCAST_APP_YAML = `name: atelier-club
tables:
  - name: broadcasts
    fields:
      - { name: subject, type: single-line-text }
      - { name: body, type: long-text }
      - { name: send_at, type: datetime }
      - { name: status, type: single-line-text }
      - { name: sent_count, type: integer }
      - { name: opened_count, type: integer }
      - { name: bounced_count, type: integer }
      - { name: unsubscribed_count, type: integer }
  - name: members
    fields:
      - { name: email, type: email }
      - { name: name, type: single-line-text }
      - { name: newsletter, type: checkbox }
`

async function expectShownWithSource(id: string, docsUrl: string): Promise<void> {
  const shown = await captureCliCommand('library', ['show', id])
  expect(shown.exitCode, shown.stderr).toBe(0)
  expect(shown.stdout).toContain(docsUrl)
  expect(shown.stdout).toContain(
    `Verified against the provider's documentation on ${PROMOTED_VERIFIED_ON}`
  )
}

/** The ten Super PDP operations, in the order the fragment declares them. */
const SUPER_PDP_OPERATIONS = [
  ['convert-invoice', 'POST', '/invoices/convert'],
  ['validate-invoice', 'POST', '/validation_reports'],
  ['send-invoice', 'POST', '/invoices'],
  ['list-invoices', 'GET', '/invoices'],
  ['get-invoice', 'GET', '/invoices/{id}'],
  ['list-invoice-events', 'GET', '/invoice_events'],
  ['create-invoice-event', 'POST', '/invoice_events'],
  ['search-french-companies', 'GET', '/french_directory/companies'],
  ['list-french-directory-entries', 'GET', '/french_directory/entries'],
  ['get-current-company', 'GET', '/companies/me'],
]

/** A design workshop that writes its invoices, and files its suppliers', in its own tables. */
const EINVOICE_APP_YAML = `name: atelier-brune
env: [{ key: SUPER_PDP_CLIENT_ID }, { key: SUPER_PDP_CLIENT_SECRET }]
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: issued_on, type: date }
      - { id: 3, name: due_on, type: date }
      - { id: 4, name: description, type: single-line-text }
      - { id: 5, name: amount_excl_vat, type: decimal }
      - { id: 6, name: vat_rate, type: decimal }
      - { id: 7, name: buyer_name, type: single-line-text }
      - { id: 8, name: buyer_siren, type: single-line-text }
      - { id: 9, name: buyer_einvoice_address, type: single-line-text }
      - { id: 10, name: buyer_address, type: single-line-text }
      - { id: 11, name: buyer_postal_code, type: single-line-text }
      - { id: 12, name: buyer_city, type: single-line-text }
      - { id: 13, name: einvoice_status, type: single-line-text }
      - { id: 14, name: einvoice_detail, type: long-text }
      - { id: 15, name: super_pdp_id, type: single-line-text }
  - name: received_invoices
    fields:
      - { id: 1, name: super_pdp_id, type: single-line-text }
      - { id: 2, name: invoice_number, type: single-line-text }
      - { id: 3, name: seller_name, type: single-line-text }
      - { id: 4, name: issued_on, type: date }
      - { id: 5, name: due_on, type: date }
      - { id: 6, name: total_with_vat, type: decimal }
      - { id: 7, name: currency, type: single-line-text }
`

/** The penalty terms and the VAT number the workshop installs the e-invoice recipe with. */
const EINVOICE_SETTINGS = [
  '--set',
  'sellerVatNumber=FR16000000001',
  '--set',
  'latePaymentTerms=Pénalités de retard : trois fois le taux d’intérêt légal',
]

/** One supplier invoice, as Super PDP lists it with its content expanded. */
const supplierInvoice = (id: number, number: string, seller: string, total: string) => ({
  id,
  direction: 'in',
  en_invoice: {
    number,
    issue_date: '2026-12-18',
    payment_due_date: '2027-01-17',
    currency_code: 'EUR',
    totals: { total_with_vat: total },
    seller: { name: seller },
  },
})

/** One status of an invoice, as Super PDP lists it. */
interface InvoiceEvent {
  readonly id: number
  readonly status_code: string
  readonly status_text: string
  readonly details?: readonly { readonly reason: string }[]
}

/**
 * Super PDP on loopback: it signs the workshop in, converts an invoice unless
 * its buyer has no name, accepts every converted file, and tells the statuses
 * and the supplier invoices the test puts in `state`.
 */
async function startSuperPdp() {
  const state = {
    converted: [] as Record<string, unknown>[],
    sent: [] as { readonly externalId: string | null; readonly body: string }[],
    unauthenticated: [] as string[],
    events: [{ id: 1, status_code: 'api:uploaded', status_text: 'Déposée' }] as InvoiceEvent[],
    received: [] as ReturnType<typeof supplierInvoice>[],
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const chunks: Buffer[] = []
    const json = (body: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf-8')
      const call = `${req.method} ${url.pathname}`
      if (call === 'POST /oauth2/token') {
        const form = new URLSearchParams(body)
        const known =
          form.get('grant_type') === 'client_credentials' &&
          form.get('client_id') === 'atelier-brune' &&
          form.get('client_secret') === 'sandbox-secret'
        return known
          ? json({ access_token: 'sandbox-token', token_type: 'bearer', expires_in: 1800 })
          : json({ error: 'invalid_client' }, 401)
      }
      if (req.headers.authorization !== 'Bearer sandbox-token') {
        state.unauthenticated.push(call)
        return json({ http_status_code: 401, message: 'unauthorized' }, 401)
      }
      if (call === 'GET /v1.beta/companies/me') {
        return json({
          env: 'sandbox',
          formal_name: 'Atelier Brune',
          number: '000000001',
          address: '4 rue des Lilas Bavards',
          postcode: '69001',
          city: 'Lyon',
          country: 'FR',
        })
      }
      if (call === 'POST /v1.beta/invoices/convert') {
        const invoice = JSON.parse(body) as { number: string; buyer: { name: string } }
        state.converted.push(invoice)
        if (invoice.buyer.name === '') {
          return json({ http_status_code: 400, message: 'the buyer has no name' }, 400)
        }
        res.writeHead(200, { 'Content-Type': 'application/xml' })
        return res.end(
          `<Invoice><ID>${invoice.number}</ID><Note>Réglée à échéance</Note></Invoice>`
        )
      }
      if (call === 'POST /v1.beta/invoices') {
        state.sent.push({ externalId: url.searchParams.get('external_id'), body })
        return json({ id: 100 + state.sent.length, direction: 'out' })
      }
      const after = Number(url.searchParams.get('starting_after_id') ?? 0)
      if (call === 'GET /v1.beta/invoices') {
        const data = state.received.filter((invoice) => invoice.id > after)
        return json({ data, count: data.length, has_after: false, has_before: false })
      }
      if (call === 'GET /v1.beta/invoice_events') {
        return json({ data: state.events.filter((event) => event.id > after), has_after: false })
      }
      return json({ http_status_code: 404, message: `no route for ${call}` }, 404)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port was bound')
  return {
    state,
    url: `http://127.0.0.1:${address.port}`,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/**
 * The workshop with one invoicing recipe installed and its connection pointed
 * at the loopback Super PDP. `run` runs the recipe once from the shell, as its
 * schedule would, and answers the run's status.
 */
async function withEinvoicing(
  recipe: string,
  settings: readonly string[],
  body: (workshop: {
    readonly pdp: Awaited<ReturnType<typeof startSuperPdp>>['state']
    readonly db: SqliteTestManager
    readonly run: () => Promise<string>
  }) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-einvoice-'))
  const pdp = await startSuperPdp()
  try {
    await writeFile(join(dir, 'app.yaml'), EINVOICE_APP_YAML, 'utf-8')
    await writeFile(join(dir, 'run.json'), '{ "trigger": {} }', 'utf-8')
    const added = await captureCliCommand('library', ['add', `recipe/${recipe}`, ...settings], {
      cwd: dir,
    })
    expect(added.exitCode, added.stderr).toBe(0)
    const connection = join(dir, 'library/connection/super-pdp.yaml')
    const fragment = await readFile(connection, 'utf-8')
    expect(fragment).toContain('https://api.superpdp.tech/v1.beta')
    await writeFile(connection, fragment.replaceAll('https://api.superpdp.tech', pdp.url), 'utf-8')
    const db = new SqliteTestManager(join(dir, 'database.db'))
    const run = async (): Promise<string> => {
      const { stdout, stderr } = await captureCliCommand(
        'automations',
        ['test', recipe, 'app.yaml', '--input', 'run.json', '--json'],
        {
          cwd: dir,
          timeout: 90_000,
          env: {
            DATABASE_URL: `file:${db.path}`,
            SOVRIUM_DATA_DIR: dir,
            AUTH_SECRET: 'spec-auth-secret-spec-auth-secret-000000',
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
            SUPER_PDP_CLIENT_ID: 'atelier-brune',
            SUPER_PDP_CLIENT_SECRET: 'sandbox-secret',
          },
        }
      )
      const printed = stdout.split('\n').find((line) => line.startsWith('{"runId"'))
      expect(printed, `${stdout}\n${stderr}`).toBeDefined()
      return (JSON.parse(printed!) as { readonly status: string }).status
    }
    await body({ pdp: pdp.state, db, run })
    expect(pdp.state.unauthenticated).toEqual([])
  } finally {
    await pdp.stop()
    await rm(dir, { recursive: true, force: true })
  }
}

/** -025: the connection and its two recipes install into a config that validates. */
async function expectSuperPdpInstalls(): Promise<void> {
  const shown = await captureCliCommand('library', ['show', 'connection/super-pdp'])
  expect(shown.exitCode, shown.stderr).toBe(0)
  expect(shown.stdout).toContain('https://www.superpdp.tech/')

  const { fragment, example, validation } = await installConnection(EINVOICE_APP_YAML, 'super-pdp')
  expect(operationLines(fragment)).toEqual(SUPER_PDP_OPERATIONS)
  expect(fragment).toMatchObject({
    type: 'oauth2',
    baseUrl: 'https://api.superpdp.tech/v1.beta',
    props: {
      clientId: '$env.SUPER_PDP_CLIENT_ID',
      clientSecret: '$env.SUPER_PDP_CLIENT_SECRET',
      grantType: 'clientCredentials',
    },
  })
  expect(example).toContain('SUPER_PDP_CLIENT_ID')
  expect(example).toContain('SUPER_PDP_CLIENT_SECRET')
  expect(validation.exitCode, validation.stderr).toBe(0)

  const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-einvoice-both-'))
  try {
    await writeFile(join(dir, 'app.yaml'), EINVOICE_APP_YAML, 'utf-8')
    for (const args of [
      ['recipe/record-to-e-invoice', ...EINVOICE_SETTINGS],
      ['recipe/received-invoices-to-table'],
    ]) {
      const added = await captureCliCommand('library', ['add', ...args], { cwd: dir })
      expect(added.exitCode, added.stderr).toBe(0)
    }
    const config = await readFile(join(dir, 'app.yaml'), 'utf-8')
    expect(config.match(/connection\/super-pdp\.yaml/g)).toHaveLength(1)
    expect(config).toContain('recipe/record-to-e-invoice.yaml')
    expect(config).toContain('recipe/received-invoices-to-table.yaml')
    const both = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
    expect(both.exitCode, both.stderr).toBe(0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** -026: only ready invoices leave, once, and a later refusal shows on the record. */
async function expectReadyInvoicesSentAndFollowed(): Promise<void> {
  await withEinvoicing('record-to-e-invoice', EINVOICE_SETTINGS, async ({ pdp, db, run }) => {
    // The first run finds nothing to send, and leaves the tables in place
    expect(await run()).toBe('completed')
    expect(pdp.converted).toEqual([])

    const issued = new Date().toISOString().slice(0, 10)
    const invoice = (
      ...[number, buyer, amount, rate, status]: [string, string, number, number, string]
    ) =>
      db.executeQuery(
        `INSERT INTO invoices (number, issued_on, due_on, description, amount_excl_vat, vat_rate,
           buyer_name, buyer_siren, buyer_address, buyer_postal_code, buyer_city, einvoice_status)
         VALUES (?, ?, ?, 'Refonte du site vitrine', ?, ?, ?, '000000002', '8 quai du Phoque Rieur', '33000', 'Bordeaux', ?)`,
        [number, issued, issued, amount, rate, buyer, status]
      )
    await invoice('F-41', 'Garage Martel', 1234.56, 5.5, 'ready')
    await invoice('F-42', '', 100, 20, 'ready')
    await invoice('F-43', 'Fleurs Dumont', 80, 20, 'draft')
    const statuses = async () =>
      (
        await db.executeQuery(
          'SELECT number, einvoice_status, einvoice_detail, super_pdp_id FROM invoices ORDER BY id'
        )
      ).rows.map((row) => [
        row.number,
        row.einvoice_status,
        row.einvoice_detail ?? '',
        row.super_pdp_id ?? '',
      ])

    // One invoice is accepted, one refused at conversion, the draft stays home
    expect(await run()).toBe('completed-with-errors')
    expect(pdp.converted.map((one) => one['number'])).toEqual(['F-41', 'F-42'])
    expect(pdp.converted[0]).toMatchObject({
      issue_date: issued,
      currency_code: 'EUR',
      seller: {
        name: 'Atelier Brune',
        vat_identifier: 'FR16000000001',
        legal_registration_identifier: { scheme: '0002', value: '000000001' },
        electronic_address: { scheme: '0225', value: '000000001' },
      },
      buyer: {
        name: 'Garage Martel',
        electronic_address: { scheme: '0225', value: '000000002' },
        postal_address: { city: 'Bordeaux', country_code: 'FR' },
      },
      totals: {
        total_without_vat: '1234.56',
        total_vat_amount: { value: '67.90' },
        total_with_vat: '1302.46',
        amount_due_for_payment: '1302.46',
      },
      vat_break_down: [{ vat_category_rate: '5.50', vat_category_tax_amount: '67.90' }],
    })
    expect(pdp.sent).toHaveLength(1)
    expect(pdp.sent[0]!.externalId).toBe('1')
    expect(pdp.sent[0]!.body).toContain(
      '<Invoice><ID>F-41</ID><Note>Réglée à échéance</Note></Invoice>'
    )
    expect(await statuses()).toEqual([
      ['F-41', 'api:uploaded', 'Déposée', '101'],
      ['F-42', 'failed', 'the buyer has no name', ''],
      ['F-43', 'draft', '', ''],
    ])

    // The platform rejects the accepted invoice later, then tells the tax administration.
    // The next run shows the rejection, not the message about it, and sends nothing again.
    pdp.events.push(
      {
        id: 2,
        status_code: 'fr:213',
        status_text: 'Rejetée',
        details: [{ reason: 'REJ_SEMAN' }],
      },
      { id: 3, status_code: 'ppf:rejected-ack', status_text: 'Rejet transmis' }
    )
    expect(await run()).toBe('completed')
    expect((await statuses())[0]).toEqual(['F-41', 'fr:213', 'Rejetée: REJ_SEMAN', '101'])
    expect(pdp.sent).toHaveLength(1)
    expect(pdp.converted).toHaveLength(2)
  })
}

/** -027: each supplier invoice is filed once, the ones that arrive later included. */
async function expectReceivedInvoicesFiledOnce(): Promise<void> {
  await withEinvoicing('received-invoices-to-table', [], async ({ pdp, db, run }) => {
    pdp.received.push(
      supplierInvoice(7, 'P-71', 'Papeterie Lenoir', '240.00'),
      supplierInvoice(9, 'M-9', 'Café Merle', '12.50')
    )
    const filed = async () =>
      (
        await db.executeQuery(
          'SELECT invoice_number, seller_name, issued_on, due_on, total_with_vat, currency FROM received_invoices ORDER BY id'
        )
      ).rows.map((row) => [
        row.invoice_number,
        row.seller_name,
        String(row.issued_on).slice(0, 10),
        String(row.due_on).slice(0, 10),
        Number(row.total_with_vat),
        row.currency,
      ])
    const lenoir = ['P-71', 'Papeterie Lenoir', '2026-12-18', '2027-01-17', 240, 'EUR']
    const merle = ['M-9', 'Café Merle', '2026-12-18', '2027-01-17', 12.5, 'EUR']

    expect(await run()).toBe('completed')
    expect(await filed()).toEqual([lenoir, merle])

    // The same two invoices, then a third one that arrived since
    expect(await run()).toBe('completed')
    expect(await filed()).toEqual([lenoir, merle])
    pdp.received.push(supplierInvoice(12, 'P-88', 'Papeterie Lenoir', '36.00'))
    expect(await run()).toBe('completed')
    expect(await filed()).toEqual([
      lenoir,
      merle,
      ['P-88', 'Papeterie Lenoir', '2026-12-18', '2027-01-17', 36, 'EUR'],
    ])
  })
}

test.describe('US-CLI-LIBRARY-CATALOGUE: Every Library Entry Installs, Documents Itself and Stays Verifiable', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-CATALOGUE-001: should list every entry that another entry requires',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The catalogue compiled into the binary
      const entries = await listCatalogue()
      const ids = new Set(entries.map((entry) => entry.id))

      // Non-empty guard: at least one entry has a requirement to resolve
      const required = entries.flatMap((entry) => entry.requires)
      expect(required.length).toBeGreaterThan(0)
      expect(required).toContain('connection/brevo')

      // WHEN: Every requirement is looked up in the catalogue
      const dangling = required.filter((id) => !ids.has(id))

      // THEN: None dangles — a recipe never installs an automation whose
      // connection the binary does not ship
      expect(dangling).toEqual([])
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-002: should have an article in the manual library section for every listed entry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The listed entries
      const entries = await listCatalogue()
      expect(entries.length).toBeGreaterThan(0)

      // WHEN: The manual's `library` section index is read
      const index = await captureCliCommand('docs', ['library'])
      expect(index.exitCode).toBe(0)

      // THEN: Every entry's article is in it, so the address `library show`
      // prints is one `sovrium docs` resolves
      const undocumented = entries
        .map((entry) => entry.id)
        .filter((id) => !index.stdout.includes(articleAddress(id).slice('library/'.length)))
      expect(undocumented).toEqual([])

      // THEN: The article is readable at that address, checked on one entry
      const article = await captureCliCommand('docs', [articleAddress('connection/qonto')])
      expect(article.exitCode).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-003: should name an https provider documentation link and a verification date for every connection and recipe',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entries that talk to a third-party API
      const entries = await listCatalogue()
      const external = entries.filter(
        (entry) => entry.kind === 'connection' || entry.kind === 'recipe'
      )
      expect(external.map((entry) => entry.id)).toContain('connection/qonto')

      // WHEN: Their provider facts are read
      const missingLink = external.filter(
        (entry) => !(entry.provider?.docsUrl ?? '').startsWith('https://')
      )
      const missingDate = external.filter(
        (entry) => !/^\d{4}-\d{2}-\d{2}$/.test(entry.provider?.verifiedOn ?? '')
      )

      // THEN: Each names where its provider documents the API, and when the
      // entry was last checked against it — the fact the staleness census
      // counts
      expect(missingLink.map((entry) => entry.id)).toEqual([])
      expect(missingDate.map((entry) => entry.id)).toEqual([])
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-004: should pass the entry validity gate with a census counting every listed entry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The number of entries the binary lists
      const entries = await listCatalogue()
      expect(entries.length).toBeGreaterThan(0)

      // WHEN: The Library Entry Validity gate runs on the shipped catalogue
      const gate = await captureCliCommand('run', ['scripts/drift/check-library-entries.ts'], {
        timeout: 120_000,
      })

      // THEN: It passes — every fragment decodes, every `$env` read is
      // declared, every article exists, the prose is public-safe
      expect(gate.exitCode).toBe(0)

      // THEN: Its census walked exactly the entries the binary lists — a gate
      // whose walk stopped descending would pass while checking nothing
      const census = `${gate.stdout}\n${gate.stderr}`.match(/walked (\d+) entr(?:y|ies)/)
      expect(Number(census?.[1])).toBe(entries.length)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-005: should show the provider documentation link and the verification date of every Google, French business, sales, support, messaging and developer integration',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The integrations the catalogue ships for the four groups —
      // non-empty guard: the list names connections AND recipes
      expect(INTEGRATION_ENTRIES.filter((id) => id.startsWith('connection/'))).toHaveLength(16)
      expect(INTEGRATION_ENTRIES.filter((id) => id.startsWith('recipe/'))).toHaveLength(6)

      for (const id of INTEGRATION_ENTRIES) {
        // WHEN: A developer reads the entry with `library show`
        const shown = await captureCliCommand('library', ['show', id])

        // THEN: It is in the catalogue, and its page names where the vendor
        // documents the API and the day the entry was checked against it
        expect(shown.exitCode, id).toBe(0)
        expect(shown.stdout, id).toMatch(/Provider: .+ — https:\/\//)
        expect(shown.stdout, id).toContain(
          `Verified against the provider's documentation on ${INTEGRATIONS_VERIFIED_ON}`
        )
      }
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-006: should install a form-to-Pipedrive and a record-to-Yousign recipe with their connections into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-integrations-'))
      try {
        // GIVEN: A consultancy's app with a contact form and a contracts table
        await writeFile(join(dir, 'app.yaml'), CONSULTANCY_APP_YAML, 'utf-8')

        // WHEN: The developer sends each contact request to Pipedrive
        const pipedrive = await captureCliCommand(
          'library',
          ['add', 'recipe/form-to-pipedrive-lead', '--set', 'form=contact'],
          { cwd: dir }
        )
        expect(pipedrive.exitCode).toBe(0)

        // WHEN: …and each new contract to Yousign, from a prepared template
        const yousign = await captureCliCommand(
          'library',
          [
            'add',
            'recipe/record-to-yousign-signature-request',
            '--set',
            'templateId=9a93d3b5-fb3b-4abf-9e70-26315b33506c',
            '--set',
            'signerLabel=Client',
          ],
          { cwd: dir }
        )
        expect(yousign.exitCode).toBe(0)

        // THEN: Each recipe brought the connection it calls, wired beside it
        const config = await readFile(join(dir, 'app.yaml'), 'utf-8')
        expect(config).toContain('- $ref: ./library/connection/pipedrive.yaml')
        expect(config).toContain('- $ref: ./library/connection/yousign.yaml')
        expect(config).toContain('- $ref: ./library/recipe/form-to-pipedrive-lead.yaml')
        expect(config).toContain(
          '- $ref: ./library/recipe/record-to-yousign-signature-request.yaml'
        )

        // THEN: The installed fragments carry the developer's values
        const signature = await readFile(
          join(dir, 'library/recipe/record-to-yousign-signature-request.yaml'),
          'utf-8'
        )
        expect(signature).toContain('9a93d3b5-fb3b-4abf-9e70-26315b33506c')
        expect(signature).toContain('Client')

        // THEN: The secrets they read are listed for the operator, by name only
        const example = await readFile(join(dir, '.env.example'), 'utf-8')
        expect(example).toContain('PIPEDRIVE_API_TOKEN')
        expect(example).toContain('YOUSIGN_API_KEY')

        // THEN: The whole config, integrations included, is valid
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-007: should install the Calendly booking recipe and the Google connection with its Drive upload into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-bookings-'))
      try {
        // GIVEN: The consultancy's app, which now takes its meetings on Calendly
        await writeFile(join(dir, 'app.yaml'), BOOKINGS_APP_YAML, 'utf-8')

        // WHEN: The developer files each booking into a table…
        const calendly = await captureCliCommand(
          'library',
          ['add', 'recipe/calendly-booking-to-table', '--set', 'table=rendez_vous'],
          { cwd: dir }
        )
        expect(calendly.exitCode, calendly.stderr).toBe(0)

        // WHEN: …and connects Google to upload signed quotes to Drive
        const google = await captureCliCommand('library', ['add', 'connection/google'], {
          cwd: dir,
        })
        expect(google.exitCode, google.stderr).toBe(0)

        // THEN: The booking webhook verifies Calendly's signature by its header
        const recipe = await readFile(
          join(dir, 'library/recipe/calendly-booking-to-table.yaml'),
          'utf-8'
        )
        expect(recipe).toContain('hmac-timestamp')
        expect(recipe).toContain('Calendly-Webhook-Signature')
        expect(recipe).toContain('rendez_vous')

        // THEN: The Google connection carries the multipart/related upload
        const connection = await readFile(join(dir, 'library/connection/google.yaml'), 'utf-8')
        expect(connection).toContain('upload-file')
        expect(connection).toContain('multipart-related')

        // THEN: The signing key is listed for the operator, by name only
        const example = await readFile(join(dir, '.env.example'), 'utf-8')
        expect(example).toContain('CALENDLY_WEBHOOK_SIGNING_KEY')

        // THEN: The whole config is valid
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode, validation.stderr).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-008: should install a recipe filing new Google Calendar events into a table, with the Google connection it calls, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The recipe names the Google Calendar reference it was checked against, and when
      const shown = await captureCliCommand('library', [
        'show',
        'recipe/google-calendar-events-to-table',
      ])
      expect(shown.exitCode, shown.stderr).toBe(0)
      expect(shown.stdout).toContain(
        'https://developers.google.com/workspace/calendar/api/v3/reference/events/list'
      )
      expect(shown.stdout).toMatch(
        /Verified against the provider's documentation on \d{4}-\d{2}-\d{2}/
      )

      const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-calendar-'))
      try {
        // AND: The consultancy's app, with the table the events are filed in
        await writeFile(join(dir, 'app.yaml'), CALENDAR_APP_YAML, 'utf-8')

        // WHEN: The developer files the events of the team calendar into a table
        const added = await captureCliCommand(
          'library',
          ['add', 'recipe/google-calendar-events-to-table', '--set', 'table=agenda'],
          { cwd: dir }
        )
        expect(added.exitCode, added.stderr).toBe(0)

        // THEN: The recipe brought the Google connection it calls, wired beside it
        const config = await readFile(join(dir, 'app.yaml'), 'utf-8')
        expect(config).toContain('- $ref: ./library/connection/google.yaml')
        expect(config).toContain('- $ref: ./library/recipe/google-calendar-events-to-table.yaml')

        // THEN: It lists the calendar's events, keeps the ones not filed before, and files them in the table named
        const recipe = await readFile(
          join(dir, 'library/recipe/google-calendar-events-to-table.yaml'),
          'utf-8'
        )
        expect(recipe).toContain('list-events')
        expect(recipe).toContain('filterNew')
        expect(recipe).toContain('agenda')

        // THEN: The whole config is valid
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode, validation.stderr).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-009: should install the Dropbox connection, OAuth with PKCE and offline access, uploading and downloading files on the content host, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Dropbox page it was checked against, and when
      await expectShownWithSource(
        'connection/dropbox',
        'https://docs.dropboxapi.com/dropbox-api/docs/get-started/authorization'
      )

      // WHEN: An architecture studio that files signed plans in Dropbox, its OAuth app's key
      // and secret declared, installs the connection
      const installed = await installConnection(
        'name: atelier-ferrand\nenv:\n  - key: DROPBOX_CLIENT_ID\n  - key: DROPBOX_CLIENT_SECRET\n',
        'dropbox'
      )

      // THEN: It is wired into the config and lists both secrets for the operator, by name only
      expect(installed.config).toContain('- $ref: ./library/connection/dropbox.yaml')
      expect(installed.example).toContain('DROPBOX_CLIENT_ID')
      expect(installed.example).toContain('DROPBOX_CLIENT_SECRET')

      // THEN: It is the OAuth connection the import catalogue wrote, its token endpoint on api.dropboxapi.com
      expect(installed.fragment).toMatchObject({
        name: 'dropbox',
        type: 'oauth2',
        baseUrl: 'https://content.dropboxapi.com',
        props: {
          authorizationUrl: 'https://www.dropbox.com/oauth2/authorize',
          tokenUrl: 'https://api.dropboxapi.com/oauth2/token',
          clientId: '$env.DROPBOX_CLIENT_ID',
          clientSecret: '$env.DROPBOX_CLIENT_SECRET',
          scopes: ['files.content.write', 'files.content.read'],
          pkce: 'S256',
          extraAuthParams: { token_access_type: 'offline' },
        },
      })

      // THEN: Upload and download both take their arguments in the Dropbox-API-Arg header
      expect(installed.fragment.operations.map((one) => [one.name, one.method, one.path])).toEqual([
        ['upload-file', 'POST', '/2/files/upload'],
        ['download-file', 'POST', '/2/files/download'],
      ])
      for (const one of installed.fragment.operations)
        expect(one.params?.['Dropbox-API-Arg'], one.name).toMatchObject({
          in: 'header',
          required: true,
        })

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-010: should install the Mailjet connection, authenticated with an API key and a secret key, sending templated emails and managing contacts, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Mailjet page it was checked against, and when
      await expectShownWithSource(
        'connection/mailjet',
        'https://dev.mailjet.com/docs/email-api/send-api-v31/use-template'
      )

      // WHEN: A training organisation that sends its session reminders from Mailjet
      // templates, its key pair declared, installs the connection
      const installed = await installConnection(
        'name: formation-horizon\nenv:\n  - key: MAILJET_API_KEY\n  - key: MAILJET_SECRET_KEY\n',
        'mailjet'
      )

      // THEN: It is wired into the config and lists both keys for the operator, by name only
      expect(installed.config).toContain('- $ref: ./library/connection/mailjet.yaml')
      expect(installed.example).toContain('MAILJET_API_KEY')
      expect(installed.example).toContain('MAILJET_SECRET_KEY')

      // THEN: The key and the secret are the Basic user and password, as the import catalogue wrote them
      expect(installed.fragment).toMatchObject({
        name: 'mailjet',
        type: 'basic',
        baseUrl: 'https://api.mailjet.com',
        props: { username: '$env.MAILJET_API_KEY', password: '$env.MAILJET_SECRET_KEY' },
      })

      // THEN: It sends through Send API v3.1 and creates contacts and list subscriptions through the v3 REST API
      expect(installed.fragment.operations.map((one) => [one.name, one.method, one.path])).toEqual([
        ['send-email', 'POST', '/v3.1/send'],
        ['create-contact', 'POST', '/v3/REST/contact'],
        ['manage-contact-lists', 'POST', '/v3/REST/contact/{contact_ID}/managecontactslists'],
      ])
      const send = installed.fragment.operations.find((one) => one.name === 'send-email')
      expect(send?.params?.['Messages']).toMatchObject({ in: 'body', required: true })

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-011: should install the Typeform connection, authenticated with a personal token, registering form webhooks and reading responses, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Typeform page it was checked against, and when
      await expectShownWithSource(
        'connection/typeform',
        'https://www.typeform.com/developers/get-started/'
      )

      // AND: Its page tells an EU-residency account which base URL to use
      const shown = await captureCliCommand('library', ['show', 'connection/typeform'])
      expect(shown.stdout).toContain('api.eu.typeform.com')

      // WHEN: A recruitment agency whose candidates apply through a Typeform, its personal
      // token declared, installs the connection
      const installed = await installConnection(
        'name: talents-et-co\nenv:\n  - key: TYPEFORM_TOKEN\n',
        'typeform'
      )

      // THEN: It is wired into the config and lists the token for the operator, by name only
      expect(installed.config).toContain('- $ref: ./library/connection/typeform.yaml')
      expect(installed.example).toContain('TYPEFORM_TOKEN')

      // THEN: The token is sent as a bearer token, as the import catalogue wrote it
      expect(installed.fragment).toMatchObject({
        name: 'typeform',
        type: 'bearer',
        baseUrl: 'https://api.typeform.com',
        props: { token: '$env.TYPEFORM_TOKEN' },
      })

      // THEN: A form's webhook can be put, listed and deleted, and its responses read
      expect(installed.fragment.operations.map((one) => [one.name, one.method, one.path])).toEqual([
        ['put-webhook', 'PUT', '/forms/{form_id}/webhooks/{tag}'],
        ['list-webhooks', 'GET', '/forms/{form_id}/webhooks'],
        ['delete-webhook', 'DELETE', '/forms/{form_id}/webhooks/{tag}'],
        ['list-responses', 'GET', '/forms/{form_id}/responses'],
      ])

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-012: should install the Jotform connection, its API key in the APIKEY header, registering form webhooks and reading submissions, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Jotform page it was checked against, and when
      await expectShownWithSource('connection/jotform', 'https://api.jotform.com/docs/')

      // WHEN: A sports club collecting its memberships through Jotform, its API key declared,
      // installs the connection
      const installed = await installConnection(
        'name: club-aviron-nantes\nenv:\n  - key: JOTFORM_API_KEY\n',
        'jotform'
      )

      // THEN: It is wired into the config and lists the key for the operator, by name only
      expect(installed.config).toContain('- $ref: ./library/connection/jotform.yaml')
      expect(installed.example).toContain('JOTFORM_API_KEY')

      // THEN: The key travels in the APIKEY header, as the import catalogue wrote it
      expect(installed.fragment).toMatchObject({
        name: 'jotform',
        type: 'apiKey',
        baseUrl: 'https://api.jotform.com',
        props: { key: '$env.JOTFORM_API_KEY', header: 'APIKEY' },
      })

      // THEN: A form's webhooks can be added, listed and deleted, and its submissions and the account's forms read
      expect(installed.fragment.operations.map((one) => [one.name, one.method, one.path])).toEqual([
        ['create-form-webhook', 'POST', '/form/{formId}/webhooks'],
        ['list-form-webhooks', 'GET', '/form/{formId}/webhooks'],
        ['delete-form-webhook', 'DELETE', '/form/{formId}/webhooks/{webhookId}'],
        ['list-form-submissions', 'GET', '/form/{formId}/submissions'],
        ['list-forms', 'GET', '/user/forms'],
      ])

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-013: should install the Webflow connection, authenticated with a site token, registering webhooks and reading sites, forms and submissions, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Webflow page it was checked against, and when
      await expectShownWithSource(
        'connection/webflow',
        'https://developers.webflow.com/data/reference/webhooks/create'
      )

      // WHEN: A landscaping company whose quote requests come from its Webflow site, its site
      // token declared, installs the connection
      const installed = await installConnection(
        'name: jardins-de-loire\nenv:\n  - key: WEBFLOW_API_TOKEN\n',
        'webflow'
      )

      // THEN: It is wired into the config and lists the token for the operator, by name only
      expect(installed.config).toContain('- $ref: ./library/connection/webflow.yaml')
      expect(installed.example).toContain('WEBFLOW_API_TOKEN')

      // THEN: The token is sent as a bearer token to the Data API, as the import catalogue wrote it
      expect(installed.fragment).toMatchObject({
        name: 'webflow',
        type: 'bearer',
        baseUrl: 'https://api.webflow.com',
        props: { token: '$env.WEBFLOW_API_TOKEN' },
      })

      // THEN: A site's webhooks can be created, listed and deleted, and its sites, forms and submissions read
      expect(installed.fragment.operations.map((one) => [one.name, one.method, one.path])).toEqual([
        ['create-webhook', 'POST', '/v2/sites/{site_id}/webhooks'],
        ['list-webhooks', 'GET', '/v2/sites/{site_id}/webhooks'],
        ['delete-webhook', 'DELETE', '/v2/webhooks/{webhook_id}'],
        ['list-sites', 'GET', '/v2/sites'],
        ['list-forms', 'GET', '/v2/sites/{site_id}/forms'],
        ['list-form-submissions', 'GET', '/v2/sites/{site_id}/forms/{form_id}/submissions'],
      ])

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    "CLI-LIBRARY-CATALOGUE-014: should install the Trello connection, its key and token in Trello's OAuth authorization header, registering webhooks and reading boards, lists and cards, into a config that validate accepts",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Trello page it was checked against, and when
      await expectShownWithSource(
        'connection/trello',
        'https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/'
      )

      // WHEN: An events agency that runs every wedding as a Trello board, its key and token
      // declared, installs the connection
      const installed = await installConnection(
        'name: noces-et-lumieres\nenv:\n  - key: TRELLO_API_KEY\n  - key: TRELLO_TOKEN\n',
        'trello'
      )

      // THEN: It is wired into the config and lists both secrets for the operator, by name only
      expect(installed.config).toContain('- $ref: ./library/connection/trello.yaml')
      expect(installed.example).toContain('TRELLO_API_KEY')
      expect(installed.example).toContain('TRELLO_TOKEN')

      // THEN: The key and the token travel together in Trello's OAuth Authorization header
      expect(installed.fragment).toMatchObject({
        name: 'trello',
        type: 'apiKey',
        baseUrl: 'https://api.trello.com/1',
        props: {
          key: 'OAuth oauth_consumer_key="$env.TRELLO_API_KEY", oauth_token="$env.TRELLO_TOKEN"',
          header: 'Authorization',
        },
      })

      // THEN: A webhook can be created on a board or a card, read and deleted, and boards,
      // their lists and cards read, and a card or a list created
      expect(operationLines(installed.fragment)).toEqual([
        ['create-webhook', 'POST', '/webhooks'],
        ['get-webhook', 'GET', '/webhooks/{id}'],
        ['delete-webhook', 'DELETE', '/webhooks/{id}'],
        ['list-member-boards', 'GET', '/members/{id}/boards'],
        ['get-board', 'GET', '/boards/{id}'],
        ['list-board-lists', 'GET', '/boards/{id}/lists'],
        ['list-board-cards', 'GET', '/boards/{id}/cards'],
        ['list-list-cards', 'GET', '/lists/{id}/cards'],
        ['get-card', 'GET', '/cards/{id}'],
        ['create-card', 'POST', '/cards'],
        ['create-list', 'POST', '/lists'],
      ])
      const webhook = installed.fragment.operations.find((one) => one.name === 'create-webhook')
      expect(webhook?.params?.['callbackURL']).toMatchObject({ in: 'query', required: true })
      expect(webhook?.params?.['idModel']).toMatchObject({ in: 'query', required: true })
      const card = installed.fragment.operations.find((one) => one.name === 'create-card')
      expect(card?.params?.['idList']).toMatchObject({ in: 'query', required: true })

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-015: should install the MeisterTask connection, authenticated with a personal access token, reading and creating projects, sections and tasks, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the MeisterTask page it was checked against, and when
      await expectShownWithSource(
        'connection/meistertask',
        'https://developers.meistertask.com/reference/authentication'
      )

      // AND: Its manual article says MeisterTask sends no webhook, so new tasks are read on a schedule
      const shown = await captureCliCommand('docs', [articleAddress('connection/meistertask')])
      expect(shown.stdout).toContain('cron')
      expect(shown.stdout).toContain('list-section-tasks')

      // WHEN: A design studio tracking its client requests in MeisterTask, its personal
      // access token declared, installs the connection
      const installed = await installConnection(
        'name: studio-hirondelle\nenv:\n  - key: MEISTERTASK_TOKEN\n',
        'meistertask'
      )

      // THEN: It is wired into the config and lists the token for the operator, by name only
      expect(installed.config).toContain('- $ref: ./library/connection/meistertask.yaml')
      expect(installed.example).toContain('MEISTERTASK_TOKEN')

      // THEN: The token is sent as a bearer token to the MeisterTask API
      expect(installed.fragment).toMatchObject({
        name: 'meistertask',
        type: 'bearer',
        baseUrl: 'https://www.meistertask.com/api',
        props: { token: '$env.MEISTERTASK_TOKEN' },
      })

      // THEN: Projects, sections and tasks can be read, and a section or a task created
      expect(operationLines(installed.fragment)).toEqual([
        ['list-projects', 'GET', '/projects'],
        ['list-sections', 'GET', '/sections'],
        ['list-project-sections', 'GET', '/projects/{project_id}/sections'],
        ['create-section', 'POST', '/projects/{project_id}/sections'],
        ['list-tasks', 'GET', '/tasks'],
        ['list-project-tasks', 'GET', '/projects/{project_id}/tasks'],
        ['list-section-tasks', 'GET', '/sections/{section_id}/tasks'],
        ['get-task', 'GET', '/tasks/{id}'],
        ['create-task', 'POST', '/sections/{section_id}/tasks'],
      ])
      const task = installed.fragment.operations.find((one) => one.name === 'create-task')
      expect(task?.params?.['name']).toMatchObject({ in: 'body', required: true })

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-016: should install the Calendly connection with its webhook subscription operations and the single-invitee read appended after its booking reads, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Calendly reference and the day its new operations were checked
      await expectShownWithSource('connection/calendly', 'https://developer.calendly.com/api-docs')

      // WHEN: A physiotherapy practice that takes its appointments on Calendly, its personal
      // access token declared, installs the connection
      const installed = await installConnection(
        'name: kine-saint-michel\nenv:\n  - key: CALENDLY_TOKEN\n',
        'calendly'
      )

      // THEN: The token, its variable and the base URL are the ones every earlier install wrote
      expect(installed.config).toContain('- $ref: ./library/connection/calendly.yaml')
      expect(installed.example).toContain('CALENDLY_TOKEN')
      expect(installed.fragment).toMatchObject({
        name: 'calendly',
        type: 'bearer',
        baseUrl: 'https://api.calendly.com',
        props: { token: '$env.CALENDLY_TOKEN' },
      })

      // THEN: The booking reads come first, unchanged, then a webhook subscription can be
      // created, listed, read and deleted, and one invitee read
      expect(operationLines(installed.fragment)).toEqual([
        ['get-current-user', 'GET', '/users/me'],
        ['list-scheduled-events', 'GET', '/scheduled_events'],
        ['list-event-invitees', 'GET', '/scheduled_events/{uuid}/invitees'],
        ['create-webhook-subscription', 'POST', '/webhook_subscriptions'],
        ['list-webhook-subscriptions', 'GET', '/webhook_subscriptions'],
        ['get-webhook-subscription', 'GET', '/webhook_subscriptions/{webhook_uuid}'],
        ['delete-webhook-subscription', 'DELETE', '/webhook_subscriptions/{webhook_uuid}'],
        ['get-event-invitee', 'GET', '/scheduled_events/{event_uuid}/invitees/{invitee_uuid}'],
      ])
      const create = installed.fragment.operations.find(
        (one) => one.name === 'create-webhook-subscription'
      )
      for (const required of ['url', 'events', 'organization', 'scope'])
        expect(create?.params?.[required], required).toMatchObject({ in: 'body', required: true })
      expect(create?.params?.['signing_key']).toMatchObject({ in: 'body' })

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-017: should install the Facebook connection with the lead ads Page subscription and form leads listing, adding the lead ads permissions only when leadAds is on, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the lead ads retrieval guide and the day it was checked
      await expectShownWithSource(
        'connection/facebook',
        'https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving'
      )
      const appYaml =
        'name: auto-ecole-rivage\nenv:\n  - key: FACEBOOK_APP_ID\n  - key: FACEBOOK_APP_SECRET\n'

      // WHEN: A driving school that only posts on its Page installs the connection
      const posting = await installConnection(appYaml, 'facebook')

      // THEN: Its scopes are exactly the ones every earlier install asked for
      expect(posting.fragment.props['scopes']).toEqual([
        'pages_show_list',
        'pages_read_engagement',
        'pages_manage_posts',
        'leads_retrieval',
      ])

      // THEN: The Page operations come first, unchanged, then the Page's leadgen subscription
      // can be made and read, and a form's leads listed page by page
      expect(operationLines(posting.fragment)).toEqual([
        ['list-pages', 'GET', '/me/accounts'],
        ['get-page-token', 'GET', '/{page_id}'],
        ['publish-page-post', 'POST', '/{page_id}/feed'],
        ['get-lead', 'GET', '/{lead_id}'],
        ['subscribe-page-app', 'POST', '/{page_id}/subscribed_apps'],
        ['list-page-subscribed-apps', 'GET', '/{page_id}/subscribed_apps'],
        ['list-form-leads', 'GET', '/{form_id}/leads'],
      ])
      const subscribe = posting.fragment.operations.find((one) => one.name === 'subscribe-page-app')
      expect(subscribe?.params?.['subscribed_fields']).toMatchObject({ required: true })
      expect(subscribe?.params?.['access_token']).toMatchObject({ in: 'query', required: true })
      expect(posting.validation.exitCode, posting.validation.stderr).toBe(0)

      // WHEN: The same school, now running lead ads, installs it with leadAds on
      const leads = await installConnection(appYaml, 'facebook', ['--set', 'leadAds=on'])

      // THEN: The permissions the leadgen subscription and lead reads need are added
      expect(leads.fragment.props['scopes']).toEqual(
        expect.arrayContaining([
          'leads_retrieval',
          'pages_manage_metadata',
          'pages_manage_ads',
          'ads_management',
        ])
      )

      // THEN: The client id and secret variables are unchanged, and the whole config is valid
      expect(leads.fragment.props).toMatchObject({
        clientId: '$env.FACEBOOK_APP_ID',
        clientSecret: '$env.FACEBOOK_APP_SECRET',
      })
      expect(leads.validation.exitCode, leads.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-018: should install the LinkedIn connection with the Lead Sync form, response and notification operations, adding the three Lead Sync permissions only when leadSync is on, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Lead Sync guide and the day it was checked
      await expectShownWithSource(
        'connection/linkedin',
        'https://learn.microsoft.com/en-us/linkedin/marketing/lead-sync/leadsync'
      )
      const appYaml =
        'name: cabinet-recrutement-ouest\nenv:\n  - key: LINKEDIN_CLIENT_ID\n  - key: LINKEDIN_CLIENT_SECRET\n'

      // WHEN: A recruitment firm that only posts as a member installs the connection
      const posting = await installConnection(appYaml, 'linkedin')

      // THEN: Its scopes are exactly the ones every earlier install asked for
      expect(posting.fragment.props['scopes']).toEqual([
        'openid',
        'profile',
        'email',
        'w_member_social',
      ])

      // THEN: The member operations come first, unchanged, then lead forms and their responses
      // can be read, and lead notifications created, listed and deleted
      expect(operationLines(posting.fragment)).toEqual([
        ['get-userinfo', 'GET', '/v2/userinfo'],
        ['create-post', 'POST', '/v2/ugcPosts'],
        ['list-lead-forms', 'GET', '/rest/leadForms'],
        ['list-lead-form-responses', 'GET', '/rest/leadFormResponses'],
        ['get-lead-form-response', 'GET', '/rest/leadFormResponses/{id}'],
        ['create-lead-notification', 'POST', '/rest/leadNotifications'],
        ['list-lead-notifications', 'GET', '/rest/leadNotifications'],
        ['delete-lead-notification', 'DELETE', '/rest/leadNotifications/{id}'],
      ])

      // THEN: Every Lead Sync call sends the API version and the Rest.li protocol version
      for (const one of posting.fragment.operations.filter((op) => op.path.startsWith('/rest/'))) {
        expect(one.params?.['LinkedIn-Version'], one.name).toMatchObject({
          in: 'header',
          required: true,
        })
        expect(one.params?.['X-Restli-Protocol-Version'], one.name).toMatchObject({
          in: 'header',
          required: true,
        })
      }
      const notify = posting.fragment.operations.find(
        (one) => one.name === 'create-lead-notification'
      )
      expect(notify?.params?.['webhook']).toMatchObject({ in: 'body', required: true })
      expect(notify?.params?.['owner']).toMatchObject({ in: 'body', required: true })
      expect(posting.validation.exitCode, posting.validation.stderr).toBe(0)

      // WHEN: The firm, once LinkedIn has granted it Lead Sync, installs it with leadSync on
      const leads = await installConnection(appYaml, 'linkedin', ['--set', 'leadSync=on'])

      // THEN: The permissions Lead Sync needs are added to the member scopes, and the whole
      // config is valid
      expect(leads.fragment.props['scopes']).toEqual([
        'openid',
        'profile',
        'email',
        'w_member_social',
        'r_marketing_leadgen_automation',
        'r_ads',
        'r_organization_admin',
      ])
      expect(leads.validation.exitCode, leads.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-019: should install the Google Sheets connection, the Google OAuth client on the Sheets host, reading and appending rows, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names the Sheets values reference and the day it was checked
      await expectShownWithSource(
        'connection/google-sheets',
        'https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values'
      )

      // AND: Its manual article says Sheets has no push for new rows, so they are read on a schedule
      const shown = await captureCliCommand('docs', [articleAddress('connection/google-sheets')])
      expect(shown.stdout).toContain('cron')
      expect(shown.stdout).toContain('get-sheet-values')

      // WHEN: A food bank that logs its donations in a shared spreadsheet, its Google OAuth
      // client declared, installs the connection
      const installed = await installConnection(
        'name: banque-alimentaire-loire\nenv:\n  - key: GOOGLE_CLIENT_ID\n  - key: GOOGLE_CLIENT_SECRET\n',
        'google-sheets'
      )

      // THEN: It is wired into the config and reads the same Google client variables as the
      // google connection
      expect(installed.config).toContain('- $ref: ./library/connection/google-sheets.yaml')
      expect(installed.example).toContain('GOOGLE_CLIENT_ID')
      expect(installed.example).toContain('GOOGLE_CLIENT_SECRET')

      // THEN: It calls the Sheets host with the spreadsheets scope and offline access
      expect(installed.fragment).toMatchObject({
        name: 'google-sheets',
        type: 'oauth2',
        baseUrl: 'https://sheets.googleapis.com',
        props: {
          provider: 'google',
          clientId: '$env.GOOGLE_CLIENT_ID',
          clientSecret: '$env.GOOGLE_CLIENT_SECRET',
          scopes: ['https://www.googleapis.com/auth/spreadsheets'],
          extraAuthParams: { access_type: 'offline', prompt: 'consent' },
        },
      })

      // THEN: A range can be read, and rows appended after the sheet's last row
      expect(operationLines(installed.fragment)).toEqual([
        ['get-sheet-values', 'GET', '/v4/spreadsheets/{spreadsheetId}/values/{range}'],
        ['append-sheet-values', 'POST', '/v4/spreadsheets/{spreadsheetId}/values/{range}:append'],
      ])
      const append = installed.fragment.operations.find((one) => one.name === 'append-sheet-values')
      expect(append?.params?.['valueInputOption']).toMatchObject({ in: 'query', required: true })
      expect(append?.params?.['values']).toMatchObject({ in: 'body', required: true })

      // THEN: The whole config is valid
      expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-020: should install an operation a connection entry declares by hand by its operation id, with its connection, and refuse an operation the entry does not declare',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A project management consultancy's app that has no Trello connection yet
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-trello-op-'))
      try {
        await writeFile(
          join(dir, 'app.yaml'),
          'name: conseil-pilotage\nenv:\n  - key: TRELLO_API_KEY\n  - key: TRELLO_TOKEN\n',
          'utf-8'
        )

        // WHEN: The developer installs Trello's create-card operation by its id
        const added = await captureCliCommand('library', ['add', 'trello/create-card'], {
          cwd: dir,
        })

        // THEN: The Trello connection is installed and wired, declaring create-card
        expect(added.exitCode, added.stderr).toBe(0)
        expect(await readFile(join(dir, 'app.yaml'), 'utf-8')).toContain(
          '- $ref: ./library/connection/trello.yaml'
        )
        const fragment = Bun.YAML.parse(
          await readFile(join(dir, 'library/connection/trello.yaml'), 'utf-8')
        ) as ConnectionFragment
        expect(operationLines(fragment)).toContainEqual(['create-card', 'POST', '/cards'])

        // THEN: The whole config is valid
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode, validation.stderr).toBe(0)

        // WHEN: The developer asks for an operation the Trello entry does not declare
        const refused = await captureCliCommand('library', ['add', 'trello/archive-everything'], {
          cwd: dir,
        })

        // THEN: It is refused by name, and points at where the real ones are listed
        expect(refused.exitCode).not.toBe(0)
        expect(refused.stderr).toContain('trello has no operation "archive-everything"')
        expect(refused.stderr).toContain('sovrium docs library/connection-trello')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-021: should install the points recipe for two activities and the monthly leaderboard block into a community config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A pottery club's community app with posts, completed lessons and
      // a points ledger
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-points-'))
      try {
        await writeFile(join(dir, 'app.yaml'), COMMUNITY_APP_YAML, 'utf-8')

        // WHEN: The developer awards 10 points per post and 50 per completed lesson…
        const posts = await captureCliCommand(
          'library',
          ['add', 'recipe/record-to-points', '--as', 'points-for-posts', '--set', 'points=10'],
          { cwd: dir }
        )
        expect(posts.exitCode, posts.stderr).toBe(0)
        const lessons = await captureCliCommand(
          'library',
          [
            'add',
            'recipe/record-to-points',
            '--as',
            'points-for-lessons',
            '--set',
            'table=lesson_completions',
            '--set',
            'titleField=lesson',
            '--set',
            'points=50',
            '--set',
            'reason=Lesson completed',
          ],
          { cwd: dir }
        )
        expect(lessons.exitCode, lessons.stderr).toBe(0)
        // …and places the leaderboard
        const board = await captureCliCommand('library', ['add', 'block/leaderboard-points'], {
          cwd: dir,
        })
        expect(board.exitCode, board.stderr).toBe(0)

        // THEN: Each install fires on its own table, skips writes no person made,
        // and adds a ledger row with its own amount
        const lessonRecipe = Bun.YAML.parse(
          await readFile(join(dir, 'library/recipe/points-for-lessons.yaml'), 'utf-8')
        ) as {
          readonly trigger: { readonly table: string; readonly events: readonly string[] }
          readonly actions: ReadonlyArray<{
            readonly name: string
            readonly props: Record<string, unknown>
          }>
        }
        expect(lessonRecipe.trigger).toMatchObject({
          table: 'lesson_completions',
          events: ['create'],
        })
        expect(lessonRecipe.actions.map((action) => action.name)).toEqual(['onlyMembers', 'award'])
        expect(lessonRecipe.actions[1]!.props).toMatchObject({
          table: 'points',
          data: { member: '{{trigger.user.id}}', points: 50 },
        })
        const postRecipe = await readFile(
          join(dir, 'library/recipe/points-for-posts.yaml'),
          'utf-8'
        )
        expect(postRecipe).toContain('points: 10')

        // THEN: The leaderboard ranks this month's points per member, highest first
        const leaderboard = await readFile(
          join(dir, 'library/block/leaderboard-points.yaml'),
          'utf-8'
        )
        expect(leaderboard).toContain('$startOfMonth')
        expect(leaderboard).toContain('value-desc')

        // THEN: The whole config is valid
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode, validation.stderr).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-022: should install the paid membership recipe, verified by the Stripe signature and granting only the configured role, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The entry names Stripe's subscription webhook reference and the day it was checked
      const shown = await captureCliCommand('library', [
        'show',
        'recipe/stripe-subscription-to-role',
      ])
      expect(shown.exitCode, shown.stderr).toBe(0)
      expect(shown.stdout).toContain('https://docs.stripe.com/billing/subscriptions/webhooks')

      // AND: A members' club with a subscriptions table
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-membership-'))
      try {
        await writeFile(join(dir, 'app.yaml'), MEMBERSHIP_APP_YAML, 'utf-8')

        // WHEN: The developer installs the recipe, paying members becoming `member`
        const added = await captureCliCommand(
          'library',
          ['add', 'recipe/stripe-subscription-to-role', '--set', 'role=member'],
          { cwd: dir }
        )
        expect(added.exitCode, added.stderr).toBe(0)

        // THEN: The webhook is verified with the Stripe signature and its secret,
        // listed for the operator by name only
        const fragment = Bun.YAML.parse(
          await readFile(join(dir, 'library/recipe/stripe-subscription-to-role.yaml'), 'utf-8')
        ) as { readonly trigger: Record<string, unknown> }
        expect(fragment.trigger).toMatchObject({
          type: 'webhook',
          auth: { type: 'hmac', scheme: 'stripe', secret: '$env.STRIPE_WEBHOOK_SECRET' },
        })
        expect(await readFile(join(dir, '.env.example'), 'utf-8')).toContain(
          'STRIPE_WEBHOOK_SECRET'
        )

        // THEN: A completed checkout grants the configured role to the paying
        // account, an ended subscription returns it to the fallback role, and no
        // role is ever read from the event
        const recipe = await readFile(
          join(dir, 'library/recipe/stripe-subscription-to-role.yaml'),
          'utf-8'
        )
        expect(recipe).toContain('checkout.session.completed')
        expect(recipe).toContain('customer.subscription.deleted')
        expect(recipe).toContain('invoice.payment_failed')
        expect(recipe).toContain('role: member')
        expect(recipe).toContain('role: viewer')
        expect(recipe).not.toMatch(/role: '?\{\{/)

        // THEN: The whole config is valid
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode, validation.stderr).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-023: should install the scheduled broadcast recipe, sending due broadcasts to a segment as a bulk campaign and writing its counts back, into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A club with a broadcasts table and members flagged for the newsletter
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-broadcast-'))
      try {
        await writeFile(join(dir, 'app.yaml'), BROADCAST_APP_YAML, 'utf-8')

        // WHEN: The developer installs the recipe for the `newsletter` category
        const added = await captureCliCommand(
          'library',
          ['add', 'recipe/scheduled-broadcast', '--set', 'category=newsletter'],
          { cwd: dir }
        )
        expect(added.exitCode, added.stderr).toBe(0)

        // THEN: It runs on a schedule, marks a broadcast `sending` before mailing
        // so a second run never sends it twice, mails each member of the segment
        // as a bulk send of that category under the broadcast's campaign, and
        // writes the counts back on the broadcast row
        const recipe = await readFile(join(dir, 'library/recipe/scheduled-broadcast.yaml'), 'utf-8')
        expect(recipe).toContain('type: cron')
        expect(recipe).toContain('status: sending')
        expect(recipe).toContain('category: newsletter')
        expect(recipe).toMatch(/campaign: ["']?broadcast-/)
        expect(recipe).toContain('operator: stats')
        expect(recipe).toContain('sent_count')

        // THEN: The whole config is valid
        const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
        expect(validation.exitCode, validation.stderr).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-024: should award points from the installed points recipe for a signed-in member post but not for a guest post or a post the app writes itself',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The pottery club with the points recipe installed, served
      // WHEN: A guest, the app's own automation and a member each create a post
      // THEN: The ledger holds exactly one row, the member's
      await expectOnlyMembersEarnPoints()
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-025: should install the Super PDP connection with its ten operations and the two invoicing recipes on top of it into a config that validate accepts',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A workshop with an invoices table and a received invoices table
      // WHEN: The developer installs the connection, then both recipes
      // THEN: Ten operations, two secrets by name, one connection, a valid config
      await expectSuperPdpInstalls()
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-026: should send only the ready invoices, each once, mark a refused one failed with its reason, and show a later failed check on the record',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: One invoice ready, one ready but without a buyer name, one draft
      // WHEN: The recipe runs, the platform's check fails afterwards, and it runs again
      // THEN: One invoice left, once, and each record says where its invoice stands
      await expectReadyInvoicesSentAndFollowed()
    }
  )

  test(
    'CLI-LIBRARY-CATALOGUE-027: should file each received supplier invoice as one row, nothing twice, and the ones that arrive later',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Two supplier invoices waiting on the platform
      // WHEN: The recipe runs twice, a third invoice arrives, and it runs again
      // THEN: The table holds three rows, one per invoice
      await expectReceivedInvoicesFiledOnce()
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'CLI-LIBRARY-CATALOGUE-REGRESSION: the shipped catalogue is internally consistent, documented and verified by its gate',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const entries = await listCatalogue()
      const ids = new Set(entries.map((entry) => entry.id))

      await test.step('CLI-LIBRARY-CATALOGUE-001: Every requirement is listed', async () => {
        const required = entries.flatMap((entry) => entry.requires)
        expect(required).toContain('connection/brevo')
        expect(required.filter((id) => !ids.has(id))).toEqual([])
      })

      await test.step('CLI-LIBRARY-CATALOGUE-002: Every entry has a manual article', async () => {
        const index = await captureCliCommand('docs', ['library'])
        expect(index.exitCode).toBe(0)
        const undocumented = [...ids].filter(
          (id) => !index.stdout.includes(articleAddress(id).slice('library/'.length))
        )
        expect(undocumented).toEqual([])
      })

      await test.step('CLI-LIBRARY-CATALOGUE-003: External entries name a link and a date', async () => {
        const external = entries.filter(
          (entry) => entry.kind === 'connection' || entry.kind === 'recipe'
        )
        expect(external.length).toBeGreaterThan(0)
        for (const entry of external) {
          expect(entry.provider?.docsUrl ?? '').toMatch(/^https:\/\//)
          expect(entry.provider?.verifiedOn ?? '').toMatch(/^\d{4}-\d{2}-\d{2}$/)
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-004: The gate passes and counts every entry', async () => {
        const gate = await captureCliCommand('run', ['scripts/drift/check-library-entries.ts'], {
          timeout: 120_000,
        })
        expect(gate.exitCode).toBe(0)
        const census = `${gate.stdout}\n${gate.stderr}`.match(/walked (\d+) entr(?:y|ies)/)
        expect(Number(census?.[1])).toBe(entries.length)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-005: Every integration shows its link and verification date', async () => {
        expect(INTEGRATION_ENTRIES).toHaveLength(22)
        for (const id of INTEGRATION_ENTRIES) {
          expect(ids.has(id), id).toBe(true)
          const shown = await captureCliCommand('library', ['show', id])
          expect(shown.exitCode, id).toBe(0)
          expect(shown.stdout, id).toContain(
            `Verified against the provider's documentation on ${INTEGRATIONS_VERIFIED_ON}`
          )
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-006: Pipedrive and Yousign recipes install into a valid config', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-integrations-'))
        try {
          await writeFile(join(dir, 'app.yaml'), CONSULTANCY_APP_YAML, 'utf-8')
          const pipedrive = await captureCliCommand(
            'library',
            ['add', 'recipe/form-to-pipedrive-lead', '--set', 'form=contact'],
            { cwd: dir }
          )
          expect(pipedrive.exitCode).toBe(0)
          const yousign = await captureCliCommand(
            'library',
            [
              'add',
              'recipe/record-to-yousign-signature-request',
              '--set',
              'templateId=9a93d3b5-fb3b-4abf-9e70-26315b33506c',
            ],
            { cwd: dir }
          )
          expect(yousign.exitCode).toBe(0)
          const config = await readFile(join(dir, 'app.yaml'), 'utf-8')
          expect(config).toContain('- $ref: ./library/connection/pipedrive.yaml')
          expect(config).toContain('- $ref: ./library/connection/yousign.yaml')
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-007: The Calendly recipe and the Google Drive upload install into a valid config', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-bookings-'))
        try {
          await writeFile(join(dir, 'app.yaml'), BOOKINGS_APP_YAML, 'utf-8')
          const calendly = await captureCliCommand(
            'library',
            ['add', 'recipe/calendly-booking-to-table', '--set', 'table=rendez_vous'],
            { cwd: dir }
          )
          expect(calendly.exitCode).toBe(0)
          const google = await captureCliCommand('library', ['add', 'connection/google'], {
            cwd: dir,
          })
          expect(google.exitCode).toBe(0)
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-008: the Google Calendar recipe installs into a valid config', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-calendar-'))
        try {
          await writeFile(join(dir, 'app.yaml'), CALENDAR_APP_YAML, 'utf-8')
          const added = await captureCliCommand(
            'library',
            ['add', 'recipe/google-calendar-events-to-table', '--set', 'table=agenda'],
            { cwd: dir }
          )
          expect(added.exitCode).toBe(0)
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode, validation.stderr).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-009: the Dropbox connection installs into a valid config', async () => {
        await expectShownWithSource(
          'connection/dropbox',
          'https://docs.dropboxapi.com/dropbox-api/docs/get-started/authorization'
        )
        const installed = await installConnection(
          'name: atelier-ferrand\nenv:\n  - key: DROPBOX_CLIENT_ID\n  - key: DROPBOX_CLIENT_SECRET\n',
          'dropbox'
        )
        expect(installed.config).toContain('- $ref: ./library/connection/dropbox.yaml')
        expect(installed.fragment).toMatchObject({
          name: 'dropbox',
          type: 'oauth2',
          baseUrl: 'https://content.dropboxapi.com',
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'upload-file',
          'download-file',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-010: the Mailjet connection installs into a valid config', async () => {
        await expectShownWithSource(
          'connection/mailjet',
          'https://dev.mailjet.com/docs/email-api/send-api-v31/use-template'
        )
        const installed = await installConnection(
          'name: formation-horizon\nenv:\n  - key: MAILJET_API_KEY\n  - key: MAILJET_SECRET_KEY\n',
          'mailjet'
        )
        expect(installed.config).toContain('- $ref: ./library/connection/mailjet.yaml')
        expect(installed.fragment).toMatchObject({
          name: 'mailjet',
          type: 'basic',
          baseUrl: 'https://api.mailjet.com',
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'send-email',
          'create-contact',
          'manage-contact-lists',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-011: the Typeform connection installs into a valid config', async () => {
        await expectShownWithSource(
          'connection/typeform',
          'https://www.typeform.com/developers/get-started/'
        )
        const installed = await installConnection(
          'name: talents-et-co\nenv:\n  - key: TYPEFORM_TOKEN\n',
          'typeform'
        )
        expect(installed.config).toContain('- $ref: ./library/connection/typeform.yaml')
        expect(installed.fragment).toMatchObject({
          name: 'typeform',
          type: 'bearer',
          baseUrl: 'https://api.typeform.com',
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'put-webhook',
          'list-webhooks',
          'delete-webhook',
          'list-responses',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-012: the Jotform connection installs into a valid config', async () => {
        await expectShownWithSource('connection/jotform', 'https://api.jotform.com/docs/')
        const installed = await installConnection(
          'name: club-aviron-nantes\nenv:\n  - key: JOTFORM_API_KEY\n',
          'jotform'
        )
        expect(installed.config).toContain('- $ref: ./library/connection/jotform.yaml')
        expect(installed.fragment).toMatchObject({
          name: 'jotform',
          type: 'apiKey',
          baseUrl: 'https://api.jotform.com',
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'create-form-webhook',
          'list-form-webhooks',
          'delete-form-webhook',
          'list-form-submissions',
          'list-forms',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-013: the Webflow connection installs into a valid config', async () => {
        await expectShownWithSource(
          'connection/webflow',
          'https://developers.webflow.com/data/reference/webhooks/create'
        )
        const installed = await installConnection(
          'name: jardins-de-loire\nenv:\n  - key: WEBFLOW_API_TOKEN\n',
          'webflow'
        )
        expect(installed.config).toContain('- $ref: ./library/connection/webflow.yaml')
        expect(installed.fragment).toMatchObject({
          name: 'webflow',
          type: 'bearer',
          baseUrl: 'https://api.webflow.com',
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'create-webhook',
          'list-webhooks',
          'delete-webhook',
          'list-sites',
          'list-forms',
          'list-form-submissions',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-014: the Trello connection installs into a valid config', async () => {
        await expectShownWithSource(
          'connection/trello',
          'https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/'
        )
        const installed = await installConnection(
          'name: noces-et-lumieres\nenv:\n  - key: TRELLO_API_KEY\n  - key: TRELLO_TOKEN\n',
          'trello'
        )
        expect(installed.config).toContain('- $ref: ./library/connection/trello.yaml')
        expect(installed.fragment).toMatchObject({
          name: 'trello',
          type: 'apiKey',
          baseUrl: 'https://api.trello.com/1',
          props: {
            key: 'OAuth oauth_consumer_key="$env.TRELLO_API_KEY", oauth_token="$env.TRELLO_TOKEN"',
            header: 'Authorization',
          },
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'create-webhook',
          'get-webhook',
          'delete-webhook',
          'list-member-boards',
          'get-board',
          'list-board-lists',
          'list-board-cards',
          'list-list-cards',
          'get-card',
          'create-card',
          'create-list',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-015: the MeisterTask connection installs into a valid config', async () => {
        await expectShownWithSource(
          'connection/meistertask',
          'https://developers.meistertask.com/reference/authentication'
        )
        const installed = await installConnection(
          'name: studio-hirondelle\nenv:\n  - key: MEISTERTASK_TOKEN\n',
          'meistertask'
        )
        expect(installed.config).toContain('- $ref: ./library/connection/meistertask.yaml')
        expect(installed.fragment).toMatchObject({
          name: 'meistertask',
          type: 'bearer',
          baseUrl: 'https://www.meistertask.com/api',
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'list-projects',
          'list-sections',
          'list-project-sections',
          'create-section',
          'list-tasks',
          'list-project-tasks',
          'list-section-tasks',
          'get-task',
          'create-task',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-016: the Calendly connection installs with its webhook subscriptions into a valid config', async () => {
        await expectShownWithSource(
          'connection/calendly',
          'https://developer.calendly.com/api-docs'
        )
        const installed = await installConnection(
          'name: kine-saint-michel\nenv:\n  - key: CALENDLY_TOKEN\n',
          'calendly'
        )
        expect(installed.fragment).toMatchObject({
          name: 'calendly',
          type: 'bearer',
          baseUrl: 'https://api.calendly.com',
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'get-current-user',
          'list-scheduled-events',
          'list-event-invitees',
          'create-webhook-subscription',
          'list-webhook-subscriptions',
          'get-webhook-subscription',
          'delete-webhook-subscription',
          'get-event-invitee',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-017: the Facebook connection adds the lead ads permissions only with leadAds on', async () => {
        await expectShownWithSource(
          'connection/facebook',
          'https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving'
        )
        const appYaml =
          'name: auto-ecole-rivage\nenv:\n  - key: FACEBOOK_APP_ID\n  - key: FACEBOOK_APP_SECRET\n'
        const posting = await installConnection(appYaml, 'facebook')
        expect(posting.fragment.props['scopes']).toEqual([
          'pages_show_list',
          'pages_read_engagement',
          'pages_manage_posts',
          'leads_retrieval',
        ])
        expect(posting.fragment.operations.map((one) => one.name)).toEqual([
          'list-pages',
          'get-page-token',
          'publish-page-post',
          'get-lead',
          'subscribe-page-app',
          'list-page-subscribed-apps',
          'list-form-leads',
        ])
        expect(posting.validation.exitCode, posting.validation.stderr).toBe(0)
        const leads = await installConnection(appYaml, 'facebook', ['--set', 'leadAds=on'])
        expect(leads.fragment.props['scopes']).toEqual(
          expect.arrayContaining(['pages_manage_metadata', 'pages_manage_ads', 'ads_management'])
        )
        expect(leads.validation.exitCode, leads.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-018: the LinkedIn connection adds the three Lead Sync permissions only with leadSync on', async () => {
        await expectShownWithSource(
          'connection/linkedin',
          'https://learn.microsoft.com/en-us/linkedin/marketing/lead-sync/leadsync'
        )
        const appYaml =
          'name: cabinet-recrutement-ouest\nenv:\n  - key: LINKEDIN_CLIENT_ID\n  - key: LINKEDIN_CLIENT_SECRET\n'
        const posting = await installConnection(appYaml, 'linkedin')
        expect(posting.fragment.props['scopes']).toEqual([
          'openid',
          'profile',
          'email',
          'w_member_social',
        ])
        expect(posting.fragment.operations.map((one) => one.name)).toEqual([
          'get-userinfo',
          'create-post',
          'list-lead-forms',
          'list-lead-form-responses',
          'get-lead-form-response',
          'create-lead-notification',
          'list-lead-notifications',
          'delete-lead-notification',
        ])
        expect(posting.validation.exitCode, posting.validation.stderr).toBe(0)
        const leads = await installConnection(appYaml, 'linkedin', ['--set', 'leadSync=on'])
        expect(leads.fragment.props['scopes']).toEqual(
          expect.arrayContaining([
            'r_marketing_leadgen_automation',
            'r_ads',
            'r_organization_admin',
          ])
        )
        expect(leads.validation.exitCode, leads.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-019: the Google Sheets connection installs into a valid config', async () => {
        await expectShownWithSource(
          'connection/google-sheets',
          'https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values'
        )
        const installed = await installConnection(
          'name: banque-alimentaire-loire\nenv:\n  - key: GOOGLE_CLIENT_ID\n  - key: GOOGLE_CLIENT_SECRET\n',
          'google-sheets'
        )
        expect(installed.config).toContain('- $ref: ./library/connection/google-sheets.yaml')
        expect(installed.fragment).toMatchObject({
          name: 'google-sheets',
          type: 'oauth2',
          baseUrl: 'https://sheets.googleapis.com',
        })
        expect(installed.fragment.operations.map((one) => one.name)).toEqual([
          'get-sheet-values',
          'append-sheet-values',
        ])
        expect(installed.validation.exitCode, installed.validation.stderr).toBe(0)
      })

      await test.step('CLI-LIBRARY-CATALOGUE-020: a hand-written operation installs by its id, and an undeclared one is refused', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-trello-op-'))
        try {
          await writeFile(
            join(dir, 'app.yaml'),
            'name: conseil-pilotage\nenv:\n  - key: TRELLO_API_KEY\n  - key: TRELLO_TOKEN\n',
            'utf-8'
          )
          const added = await captureCliCommand('library', ['add', 'trello/create-card'], {
            cwd: dir,
          })
          expect(added.exitCode, added.stderr).toBe(0)
          const fragment = Bun.YAML.parse(
            await readFile(join(dir, 'library/connection/trello.yaml'), 'utf-8')
          ) as ConnectionFragment
          expect(operationLines(fragment)).toContainEqual(['create-card', 'POST', '/cards'])
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode, validation.stderr).toBe(0)
          const refused = await captureCliCommand('library', ['add', 'trello/archive-everything'], {
            cwd: dir,
          })
          expect(refused.exitCode).not.toBe(0)
          expect(refused.stderr).toContain('trello has no operation "archive-everything"')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-021: the points recipe and the monthly leaderboard install into a valid config', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-points-'))
        try {
          await writeFile(join(dir, 'app.yaml'), COMMUNITY_APP_YAML, 'utf-8')
          const posts = await captureCliCommand(
            'library',
            ['add', 'recipe/record-to-points', '--as', 'points-for-posts'],
            { cwd: dir }
          )
          expect(posts.exitCode, posts.stderr).toBe(0)
          const board = await captureCliCommand('library', ['add', 'block/leaderboard-points'], {
            cwd: dir,
          })
          expect(board.exitCode, board.stderr).toBe(0)
          expect(
            await readFile(join(dir, 'library/block/leaderboard-points.yaml'), 'utf-8')
          ).toContain('$startOfMonth')
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode, validation.stderr).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-022: the paid membership recipe installs verified by the Stripe signature into a valid config', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-membership-'))
        try {
          await writeFile(join(dir, 'app.yaml'), MEMBERSHIP_APP_YAML, 'utf-8')
          const added = await captureCliCommand(
            'library',
            ['add', 'recipe/stripe-subscription-to-role'],
            { cwd: dir }
          )
          expect(added.exitCode, added.stderr).toBe(0)
          const recipe = await readFile(
            join(dir, 'library/recipe/stripe-subscription-to-role.yaml'),
            'utf-8'
          )
          expect(recipe).toContain('scheme: stripe')
          expect(recipe).not.toMatch(/role: '?\{\{/)
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode, validation.stderr).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-023: the scheduled broadcast recipe installs as a bulk campaign into a valid config', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-library-broadcast-'))
        try {
          await writeFile(join(dir, 'app.yaml'), BROADCAST_APP_YAML, 'utf-8')
          const added = await captureCliCommand(
            'library',
            ['add', 'recipe/scheduled-broadcast', '--set', 'category=newsletter'],
            { cwd: dir }
          )
          expect(added.exitCode, added.stderr).toBe(0)
          const recipe = await readFile(
            join(dir, 'library/recipe/scheduled-broadcast.yaml'),
            'utf-8'
          )
          expect(recipe).toContain('status: sending')
          expect(recipe).toContain('category: newsletter')
          expect(recipe).toContain('operator: stats')
          const validation = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })
          expect(validation.exitCode, validation.stderr).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-LIBRARY-CATALOGUE-024: a guest post and a post the app writes earn no points', async () => {
        await expectOnlyMembersEarnPoints()
      })

      await test.step('CLI-LIBRARY-CATALOGUE-025: the Super PDP connection and its two invoicing recipes install into a valid config', async () => {
        await expectSuperPdpInstalls()
      })

      await test.step('CLI-LIBRARY-CATALOGUE-026: only ready invoices are sent, each once, and a later failed check shows on the record', async () => {
        await expectReadyInvoicesSentAndFollowed()
      })

      await test.step('CLI-LIBRARY-CATALOGUE-027: each received supplier invoice is filed as one row, later ones included', async () => {
        await expectReceivedInvoicesFiledOnce()
      })
    }
  )
})
