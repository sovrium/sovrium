/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  receivedRecordShareListResponseSchema,
  recordShareListResponseSchema,
  recordShareResponseSchema,
} from '@/domain/models/api/tables'
import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { asApiKey } from '@/specs/fixtures/mcp'
import { OUTSIDE_SHARE_DOORS, SHARE_DOORS } from './share-doors'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * E2E Tests for Record Sharing
 *
 * Source: docs/user-stories/as-developer/tables/permissions/record-sharing.md
 * User Story: US-TABLES-PERMISSIONS-RECORD-SHARING
 * Decision: DEC-1554
 *
 * A person whose role the table's `permissions.share` admits shares ONE record
 * with one account or one declared group, at `view`, `comment`, `edit` or
 * `full`. The share is a row of `system.record_shares`, never config. It gives
 * at most what the sharer holds on the record, and that is checked again on
 * every request: a sharer who loses access takes the access she gave with her.
 *
 * THE PEOPLE. Odile is the admin. Hugo is a member: his role reads, comments,
 * updates and shares budgets. Inès and Raphaël are viewers: their role cannot
 * read the table at all, so anything they read here comes through a share.
 * Clara is a reviewer: she reads and comments but may not update.
 */

test.use({ serverMode: 'inprocess' })

// ── The app ────────────────────────────────────────────────────────────────

type StartServer = ServerFixtures['startServerWithSchema']
type AppInput = Parameters<StartServer>[0]

type ShareRule = 'authenticated' | 'all' | readonly string[]

type BudgetsOptions = {
  /** `permissions.share` of budgets; omitted, sharing is off. */
  readonly share?: ShareRule
  /** Draw the sheet's Share button. */
  readonly sheetShare?: boolean
  /** Extra declared groups beyond `finance`. */
  readonly extraGroups?: readonly string[]
  /** Whether reviewers may comment (default true). */
  readonly reviewerComments?: boolean
  /** A payment card field masked to everyone but members and admins. */
  readonly cardMask?: boolean
  /** A margin note only an admin reads or writes. */
  readonly adminNote?: boolean
  /** A supplier link to a table only admins read, with the supplier's city looked up. */
  readonly suppliers?: boolean
  /** Comments wait for an admin's approval. */
  readonly moderated?: boolean
  /** A margin ratio computed from the admin-only margin note's sibling, `margin_value`. */
  readonly marginFormula?: boolean
  /** An `auditor` role reading exactly the fields a member and a viewer may both read. */
  readonly auditor?: boolean
  /** A stand plan on the members' `plans` bucket and a stand photo on the built-in storage. */
  readonly plans?: boolean
  /** API keys for MCP clients, and an agent over the table. */
  readonly aiClients?: boolean
  /** A fair date and a stage, and a page drawing the table as a list, a board, a gallery and a calendar. */
  readonly views?: boolean
}

/**
 * A studio's budget lines. Field rules make the intersection observable:
 * `cost_centre` is kept from viewers, `auditor_note` from members, and
 * `supplier_iban` is write-only. `approved_amount` only an admin writes.
 */
const budgetsApp = (options: BudgetsOptions = {}): AppInput => ({
  name: 'atelier-budgets',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    ...(options.aiClients === true ? { apiKeys: true } : {}),
    roles: [
      { name: 'reviewer', description: 'Reads and comments on budgets', level: 20 },
      ...(options.auditor === true
        ? [{ name: 'auditor', description: 'Reads budget lines', level: 15 }]
        : []),
    ],
    groups: [
      { name: 'finance', description: 'Finance' },
      ...(options.extraGroups ?? []).map((name) => ({ name, description: name })),
    ],
  },
  tables: [
    {
      id: 1,
      name: 'budgets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'decimal' },
        { id: 3, name: 'cost_centre', type: 'single-line-text' },
        { id: 4, name: 'auditor_note', type: 'single-line-text' },
        { id: 5, name: 'supplier_iban', type: 'single-line-text', writeOnly: true },
        { id: 6, name: 'approved_amount', type: 'decimal' },
        ...(options.cardMask === true
          ? [{ id: 7, name: 'payment_card', type: 'single-line-text' as const }]
          : []),
        ...(options.adminNote === true
          ? [{ id: 8, name: 'margin_note', type: 'single-line-text' as const }]
          : []),
        ...(options.suppliers === true
          ? [
              {
                id: 9,
                name: 'supplier',
                type: 'relationship' as const,
                relatedTable: 'suppliers',
                relationType: 'many-to-one' as const,
              },
              {
                id: 10,
                name: 'supplier_city',
                type: 'lookup' as const,
                relationshipField: 'supplier',
                relatedField: 'city',
              },
            ]
          : []),
        ...(options.marginFormula === true
          ? [
              { id: 11, name: 'margin_value', type: 'decimal' as const },
              {
                id: 12,
                name: 'margin_ratio',
                type: 'formula' as const,
                formula: 'margin_value / amount',
                resultType: 'decimal' as const,
              },
            ]
          : []),
        ...(options.plans === true
          ? [
              { id: 13, name: 'stand_plan', type: 'single-attachment' as const, bucket: 'plans' },
              { id: 14, name: 'stand_photo', type: 'single-attachment' as const },
            ]
          : []),
        ...(options.views === true
          ? [
              { id: 15, name: 'fair_date', type: 'date' as const },
              {
                id: 16,
                name: 'stage',
                type: 'single-select' as const,
                options: ['planned', 'booked'],
              },
            ]
          : []),
      ],
      ...(options.moderated === true ? { comments: { moderation: 'manual' as const } } : {}),
      ...(options.cardMask === true
        ? {
            dataProtection: [
              {
                detect: 'card-number' as const,
                fields: ['payment_card'],
                action: 'mask' as const,
                revealTo: ['member'],
              },
            ],
          }
        : {}),
      permissions: {
        read: ['admin', 'member', 'reviewer', ...(options.auditor === true ? ['auditor'] : [])],
        comment:
          options.reviewerComments === false
            ? ['admin', 'member']
            : ['admin', 'member', 'reviewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
        ...(options.share === undefined ? {} : { share: options.share }),
        fields: [
          { field: 'cost_centre', read: ['admin', 'member', 'reviewer'] },
          { field: 'auditor_note', read: ['admin', 'viewer'], write: ['admin', 'viewer'] },
          { field: 'approved_amount', write: ['admin'] },
          ...(options.adminNote === true
            ? [{ field: 'margin_note', read: ['admin'], write: ['admin'] }]
            : []),
          ...(options.marginFormula === true
            ? [{ field: 'margin_value', read: ['admin'], write: ['admin'] }]
            : []),
        ],
      },
    },
    ...(options.suppliers === true
      ? [
          {
            id: 2,
            name: 'suppliers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'city', type: 'single-line-text' as const },
            ],
            permissions: { read: ['admin'], create: ['admin'], update: ['admin'] },
          },
        ]
      : []),
  ],
  ...(options.plans === true
    ? {
        buckets: [
          {
            name: 'plans',
            permissions: { upload: ['admin', 'member'], download: ['admin', 'member'] },
          },
        ],
      }
    : {}),
  ...(options.aiClients === true
    ? {
        agents: [
          {
            name: 'budget-helper',
            role: 'viewer',
            systemPrompt: 'Answers questions about budget lines.',
            tools: { tables: ['budgets'], actions: ['record.read'] },
          },
        ],
      }
    : {}),
  pages: [
    {
      name: 'budgets',
      path: '/budgets',
      access: 'authenticated',
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Budgets' },
          dataSource: { table: 'budgets' },
          columns: [
            { field: 'title', label: 'Title' },
            { field: 'amount', label: 'Amount' },
          ],
          onRowClick: { action: 'openSheet', component: 'budget-record' },
        },
        {
          type: 'sheet',
          id: 'budget-record',
          dataSource: { table: 'budgets' },
          ...(options.sheetShare === true ? { share: true } : {}),
        },
      ],
    },
    ...(options.views === true
      ? [
          {
            name: 'budget-views',
            path: '/budget-views',
            access: 'authenticated' as const,
            components: [
              {
                type: 'list' as const,
                props: { 'aria-label': 'Budget list' },
                dataSource: { table: 'budgets' },
                children: [{ type: 'text' as const, content: '$record.title' }],
              },
              {
                type: 'kanban' as const,
                dataSource: { table: 'budgets' },
                kanbanGroupBy: { field: 'stage' },
                card: { children: [{ type: 'text' as const, content: '$record.title' }] },
              },
              {
                type: 'gallery' as const,
                dataSource: { table: 'budgets' },
                galleryCard: {
                  children: [{ type: 'text' as const, element: 'h3', content: '$record.title' }],
                },
              },
              {
                type: 'event-calendar' as const,
                dataSource: { table: 'budgets' },
                dateField: 'fair_date',
                labelField: 'title',
                defaultView: 'month',
              },
            ],
          },
        ]
      : []),
  ],
})

/**
 * A team's private notes: every signed-in person reads and writes the table,
 * and the row rule keeps each note to its author. A share is the only way a
 * colleague reaches someone else's note.
 */
const notesApp = (): AppInput => ({
  name: 'atelier-notes',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'reviewer', level: 20 }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'created_by', type: 'created-by' },
      ],
      permissions: {
        read: 'authenticated',
        comment: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        share: 'authenticated',
      },
      rowLevelPermissions: {
        read: { when: { field: 'created_by', operator: 'eq', value: '$currentUser.id' } },
        write: { when: { field: 'created_by', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
})

/**
 * A studio chat: each channel row carries its reader's unread count. Members
 * read the channels, and every signed-in person reads the messages and the
 * topics both link to, so the only thing a viewer lacks on a channel is the
 * channel itself.
 */
const channelsApp = (): AppInput => ({
  name: 'atelier-chat',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'reviewer', level: 20 }] },
  tables: [
    {
      id: 1,
      name: 'channels',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'topic',
          type: 'relationship',
          relatedTable: 'topics',
          relationType: 'many-to-one',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        share: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'messages',
      fields: [
        { id: 1, name: 'body', type: 'long-text', required: true },
        {
          id: 2,
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
          readState: true,
        },
        {
          id: 3,
          name: 'topic',
          type: 'relationship',
          relatedTable: 'topics',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
    {
      id: 3,
      name: 'topics',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated', create: ['admin'] },
    },
  ],
})

/**
 * Projects members read and write while they are not archived: a row rule
 * that does not name the current user, so a recipient can change the field
 * it reads.
 */
const projectsApp = (): AppInput => ({
  name: 'atelier-projects',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'reviewer', level: 20 }],
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'status', type: 'single-line-text' },
        { id: 3, name: 'updated_by', type: 'updated-by' },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        share: ['admin', 'member'],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'neq', value: 'archived' } },
        write: { when: { field: 'status', operator: 'neq', value: 'archived' } },
      },
    },
  ],
})

/** A card number the payment-card mask recognises, and how it reads masked. */
const CARD = '4242 4242 4242 4242'
const MASKED_CARD = '•••• •••• •••• 4242'

const SHARING = { share: ['admin', 'member', 'reviewer'] } as const

// ── The people ─────────────────────────────────────────────────────────────

type Person = { readonly email: string; readonly password: string; readonly name: string }

const ODILE: Person = {
  email: 'odile.ops@atelier-nord.example',
  password: 'OdileOps123!',
  name: 'Odile Garnier',
}
const HUGO: Person = {
  email: 'hugo.lambert@atelier-nord.example',
  password: 'HugoLambert123!',
  name: 'Hugo Lambert',
}
const INES: Person = {
  email: 'ines.moreau@atelier-nord.example',
  password: 'InesMoreau123!',
  name: 'Inès Moreau',
}
const RAPHAEL: Person = {
  email: 'raphael.dumas@atelier-nord.example',
  password: 'RaphaelDumas123!',
  name: 'Raphaël Dumas',
}
const CLARA: Person = {
  email: 'clara.weber@atelier-nord.example',
  password: 'ClaraWeber123!',
  name: 'Clara Weber',
}

type Fixtures = Pick<
  ServerFixtures,
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'createAuthenticatedViewer'
  | 'signIn'
  | 'adminSetRole'
>

type Team = {
  readonly odile: string
  readonly hugo: string
  readonly ines: string
  readonly raphael: string
  readonly clara: string
}

/**
 * Make the five accounts and leave Hugo signed in. Clara is made a member,
 * then given the reviewer role by Odile. `people` swaps addresses for those
 * a test must reach by mail.
 */
const makeTeam = async (
  fixtures: Fixtures,
  people: { readonly ines?: Person; readonly raphael?: Person; readonly clara?: Person } = {}
): Promise<Team> => {
  const ines = people.ines ?? INES
  const raphael = people.raphael ?? RAPHAEL
  const clara = people.clara ?? CLARA
  const { user: odile } = await fixtures.createAuthenticatedAdmin(ODILE)
  const { user: hugo } = await fixtures.createAuthenticatedMember(HUGO)
  const { user: inesUser } = await fixtures.createAuthenticatedViewer(ines)
  const { user: raphaelUser } = await fixtures.createAuthenticatedViewer(raphael)
  const { user: claraUser } = await fixtures.createAuthenticatedMember(clara)
  await fixtures.signIn({ email: ODILE.email, password: ODILE.password })
  await fixtures.adminSetRole(claraUser.id, 'reviewer')
  await fixtures.signIn({ email: HUGO.email, password: HUGO.password })
  return {
    odile: odile.id,
    hugo: hugo.id,
    ines: inesUser.id,
    raphael: raphaelUser.id,
    clara: claraUser.id,
  }
}

const as = (fixtures: Pick<ServerFixtures, 'signIn'>, person: Person) =>
  fixtures.signIn({ email: person.email, password: person.password })

// ── The records and their shares ───────────────────────────────────────────

/** Create one budget line as the signed-in person and return its id. */
const createBudget = async (
  request: APIRequestContext,
  fields: Readonly<Record<string, string | number>>
): Promise<string> => {
  const created = await request.post('/api/tables/budgets/records', { data: { fields } })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

const SPRING_FAIR = {
  title: 'Spring fair 2027',
  amount: 4800,
  cost_centre: 'EV-12',
  supplier_iban: 'FR7630006000011234567890189',
}

/** The same line with the auditor's note, which only an admin (or a viewer) writes. */
const SPRING_FAIR_AUDITED = { ...SPRING_FAIR, auditor_note: 'Check the stand invoice' }

/** A list query string holding one filter condition. */
const filter = (field: string, operator: string, value?: string) =>
  `filter=${encodeURIComponent(JSON.stringify({ and: [{ field, operator, ...(value === undefined ? {} : { value }) }] }))}`

/** The islands of the budget-views page: the list is drawn on the server, the other three mount. */
const VIEW_ISLANDS = ['kanban', 'gallery', 'event-calendar'] as const

const sharesPath = (recordId: string) => `/api/tables/budgets/records/${recordId}/shares`

type ShareBody = {
  readonly email?: string
  readonly group?: string
  readonly level: 'view' | 'comment' | 'edit' | 'full'
  readonly expiresAt?: string
  readonly notify?: boolean
  readonly page?: string
}

const postShare = (request: APIRequestContext, recordId: string, body: ShareBody) =>
  request.post(sharesPath(recordId), { data: { notify: false, ...body } })

/** Share as the signed-in person and return the share's id. */
const share = async (
  request: APIRequestContext,
  recordId: string,
  body: ShareBody
): Promise<string> => {
  const made = await postShare(request, recordId, body)
  expect(made.status(), await made.text()).toBe(201)
  return decodeOrThrow(recordShareResponseSchema)(await made.json()).share.id
}

const removeShare = (request: APIRequestContext, recordId: string, shareId: string) =>
  request.delete(`${sharesPath(recordId)}/${shareId}`)

const readBudget = (request: APIRequestContext, recordId: string) =>
  request.get(`/api/tables/budgets/records/${recordId}`)

/** The budget titles the signed-in person lists; `undefined` when the table answers 404. */
const listedTitles = async (request: APIRequestContext): Promise<readonly string[] | undefined> => {
  const listed = await request.get('/api/tables/budgets/records')
  if (listed.status() === 404) return undefined
  expect(listed.status()).toBe(200)
  const { records } = (await listed.json()) as {
    records: ReadonlyArray<{ fields: { title?: string } }>
  }
  return records.map((record) => String(record.fields.title)).toSorted()
}

/** The record ids of the live shares naming the signed-in person. */
const receivedRecordIds = async (request: APIRequestContext): Promise<readonly string[]> => {
  const received = await request.get('/api/shares')
  expect(received.status()).toBe(200)
  return decodeOrThrow(receivedRecordShareListResponseSchema)(await received.json()).shares.map(
    (s) => s.recordId
  )
}

/** The record's shares as an admin or a sharer lists them. */
const sharesOf = async (request: APIRequestContext, recordId: string) => {
  const listed = await request.get(sharesPath(recordId))
  expect(listed.status(), await listed.text()).toBe(200)
  return decodeOrThrow(recordShareListResponseSchema)(await listed.json()).shares
}

const fieldsOf = async (response: APIResponse): Promise<Record<string, unknown>> => {
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

const errorCode = async (response: APIResponse): Promise<string | undefined> =>
  ((await response.json()) as { error?: string }).error

const inDays = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString()

/** A response's status and exact bytes, to compare answers. */
const bytesOf = async (response: Promise<APIResponse>) => {
  const answered = await response
  return { status: answered.status(), text: await answered.text() }
}

/**
 * Each person's session, kept after her one sign-in and handed back on every
 * switch: the regression signs each person in once, so the sign-in limiter is
 * never the subject. A session lives in the database, so it survives a boot
 * on the same data.
 */
const keptSessions = (page: Page) => {
  const kept = new Map<string, Awaited<ReturnType<ReturnType<Page['context']>['cookies']>>>()
  return {
    keep: async (name: string) => {
      kept.set(name, await page.context().cookies())
    },
    use: async (name: string) => {
      const cookies = kept.get(name)
      if (cookies === undefined) throw new Error(`no kept session for ${name}`)
      await page.context().clearCookies()
      await page.context().addCookies(cookies)
    },
  }
}

const NOE: Person = {
  email: 'noe.girard@atelier-nord.example',
  password: 'NoeGirard123!',
  name: 'Noé Girard',
}
const LOU: Person = {
  email: 'lou.perrin@atelier-nord.example',
  password: 'LouPerrin123!',
  name: 'Lou Perrin',
}

type KeptName = 'odile' | 'hugo' | 'ines' | 'raphael' | 'clara' | 'noe' | 'lou'

/**
 * The team, each person signed in ONCE, her session kept and handed back on
 * every switch (see `keptSessions`), so a criterion that switches people at
 * every step never meets the sign-in limiter. `extraViewers` adds Noé and Lou
 * for the chain criterion; `people` swaps addresses a test reaches by mail.
 */
const keptTeam = async (
  page: Page,
  fixtures: Pick<
    ServerFixtures,
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedMember'
    | 'createAuthenticatedViewer'
    | 'adminSetRole'
  >,
  extraViewers: readonly Person[] = [],
  people: { readonly ines?: Person } = {}
) => {
  const sessions = keptSessions(page)
  const ids: Partial<Record<KeptName, string>> = {}
  const keep = async (name: KeptName, made: Promise<{ user: { id: string } }>) => {
    ids[name] = (await made).user.id
    await sessions.keep(name)
  }
  await keep('odile', fixtures.createAuthenticatedAdmin(ODILE))
  await keep('hugo', fixtures.createAuthenticatedMember(HUGO))
  await keep('ines', fixtures.createAuthenticatedViewer(people.ines ?? INES))
  await keep('raphael', fixtures.createAuthenticatedViewer(RAPHAEL))
  await keep('clara', fixtures.createAuthenticatedMember(CLARA))
  for (const viewer of extraViewers) {
    await keep(viewer === NOE ? 'noe' : 'lou', fixtures.createAuthenticatedViewer(viewer))
  }
  await sessions.use('odile')
  await fixtures.adminSetRole(String(ids.clara), 'reviewer')
  return {
    as: (name: KeptName) => sessions.use(name),
    ids: ids as Record<KeptName, string>,
  }
}

/** Send one door's request as the signed-in person: its status and exact bytes. */
const knock = async (
  request: APIRequestContext,
  door: {
    readonly route: string
    readonly path: string
    readonly json: unknown
    readonly form: Readonly<Record<string, string>> | undefined
  }
) => {
  const { route, path, json, form } = door
  const method = route.split(' ')[0]
  const options = {
    ...(json === undefined ? {} : { data: json }),
    ...(form === undefined ? {} : { form: { ...form } }),
    maxRedirects: 0,
  }
  const answered =
    method === 'GET'
      ? await request.get(path, options)
      : method === 'POST'
        ? await request.post(path, options)
        : method === 'PATCH'
          ? await request.patch(path, options)
          : method === 'PUT'
            ? await request.put(path, options)
            : await request.delete(path, options)
  return { status: answered.status(), text: await answered.text() }
}

/** The id of a declared group, from the organisation's team list. */
const groupId = async (request: APIRequestContext, name: string): Promise<string> => {
  const listed = await request.get('/api/auth/organization/list-teams')
  const { teams } = (await listed.json()) as { teams: ReadonlyArray<{ id: string; name: string }> }
  const id = teams.find((team) => team.name === name)?.id
  expect(id, `group ${name}`).toBeDefined()
  return String(id)
}

/** Open the budgets page and the sheet of one line, as the person signed in on `page`. */
const openBudgetSheet = async (page: Page, title: string) => {
  await page.goto('/budgets')
  await waitForIslandReady(page, '[data-island="table"]')
  await page.getByRole('gridcell', { name: title, exact: true }).click()
  const sheet = page.getByRole('dialog', { name: title })
  await expect(sheet).toBeVisible()
  return sheet
}

const mailTo = (mailpit: MailpitHelper, address: string, subject: string) =>
  mailpit.waitForEmail((m) => m.To.some((to) => to.Address === address) && m.Subject === subject, {
    timeout: 15_000,
  })

/** The stand quote Hugo attaches to his note, so a comment's file has a door to knock on. */
const STAND_QUOTE_FILE = {
  name: 'stand-quote.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n% Stand quote, spring fair\n%%EOF\n'),
}

/** The comment a post answered, and its first file. */
const commentAndFileOf = (
  answer: unknown
): { readonly commentId: string; readonly attachmentId: string } => {
  const { comment } = answer as {
    comment: { id: string; attachments?: readonly { id: string }[] }
  }
  return { commentId: String(comment.id), attachmentId: String(comment.attachments?.[0]?.id ?? '') }
}

test.describe('US-TABLES-PERMISSIONS-RECORD-SHARING: Share one record with one person or group', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-TABLES-SHARE-001: a person the share rule admits shares one record at view level, and the recipient reads it, lists it alone and finds it among the shares naming her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: a budgets table Hugo's role may share, and two lines of his
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      await createBudget(request, { title: 'Winter catalogue 2027', amount: 2100 })

      // AND (control): Inès, a viewer, cannot read the table at all
      await as({ signIn }, INES)
      expect(await listedTitles(request)).toBeUndefined()
      expect((await readBudget(request, fair)).status()).toBe(404)

      // WHEN: Hugo shares the spring fair with Inès at view level
      await as({ signIn }, HUGO)
      const made = await postShare(request, fair, { email: INES.email, level: 'view' })

      // THEN: the share is answered with its recipient, level and sharer
      expect(made.status(), await made.text()).toBe(201)
      expect(decodeOrThrow(recordShareResponseSchema)(await made.json()).share).toMatchObject({
        recipient: { kind: 'user', email: INES.email, name: INES.name },
        level: 'view',
        expiresAt: null,
        sharedBy: { name: HUGO.name },
      })

      // AND: Inès reads that line, lists it and nothing else, and finds it among her shares
      await as({ signIn }, INES)
      expect((await fieldsOf(await readBudget(request, fair)))['title']).toBe('Spring fair 2027')
      expect(await listedTitles(request)).toEqual(['Spring fair 2027'])
      expect(await receivedRecordIds(request)).toEqual([fair])
      const received = decodeOrThrow(receivedRecordShareListResponseSchema)(
        await (await request.get('/api/shares')).json()
      ).shares[0]
      expect(received).toMatchObject({
        table: 'budgets',
        label: 'Spring fair 2027',
        level: 'view',
        sharedBy: { name: HUGO.name },
      })
    }
  )

  test(
    'APP-TABLES-SHARE-002: on a table without a share rule the shares routes answer 404 to a member and to an admin alike',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the same app with sharing off (no permissions.share), and a line Hugo reads
      await startServerWithSchema(budgetsApp())
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      expect((await readBudget(request, fair)).status()).toBe(200)

      // WHEN: Hugo, then Odile, try to share it and to list its shares
      for (const person of [HUGO, ODILE]) {
        await as({ signIn }, person)
        const made = await postShare(request, fair, { email: INES.email, level: 'view' })
        const listed = await request.get(sharesPath(fair))

        // THEN: both answer 404, as for a record that does not exist
        expect(made.status(), `${person.name} share`).toBe(404)
        expect(listed.status(), `${person.name} list`).toBe(404)
      }

      // AND: Inès still reads nothing
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(404)
      expect(await receivedRecordIds(request)).toEqual([])
    }
  )

  test(
    'APP-TABLES-SHARE-003: a share rule admitting everyone, a share rule wider than read, and a sheet with share on a table without one are refused at load',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN / WHEN: a share rule open to visitors without an account
      // THEN: the config is refused, naming the key
      await expect(startServerWithSchema(budgetsApp({ share: 'all' }))).rejects.toThrow(
        /budgets[\s\S]*permissions\.share[\s\S]*cannot be 'all'/
      )

      // WHEN: a share rule naming a role the read rule does not admit
      // THEN: refused, naming the role
      await expect(
        startServerWithSchema(budgetsApp({ share: ['member', 'viewer'] }))
      ).rejects.toThrow(/budgets[\s\S]*permissions\.share[\s\S]*'viewer'[\s\S]*permissions\.read/)

      // WHEN: a sheet drawing Share over a table that declares no share rule
      // THEN: refused, naming the sheet and the table
      await expect(startServerWithSchema(budgetsApp({ sheetShare: true }))).rejects.toThrow(
        /budget-record[\s\S]*share[\s\S]*budgets[\s\S]*permissions\.share/
      )

      // AND (control): the same sheet over a table that shares boots
      await startServerWithSchema(budgetsApp({ ...SHARING, sheetShare: true }))
    }
  )

  test(
    'APP-TABLES-SHARE-004: the recipient reads only the fields both she and the sharer may read, and never a write-only field',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair, with a cost centre viewers may not read, an
      // auditor's note members may not read, and a write-only bank account
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      await as({ signIn }, ODILE)
      const fair = await createBudget(request, SPRING_FAIR_AUDITED)

      // AND (control): Hugo reads the cost centre but not the auditor's note
      await as({ signIn }, HUGO)
      const hugoSees = await fieldsOf(await readBudget(request, fair))
      expect(hugoSees['cost_centre']).toBe('EV-12')
      expect(hugoSees).not.toHaveProperty('auditor_note')

      // WHEN: Hugo shares the line with Inès, a viewer
      await share(request, fair, { email: INES.email, level: 'view' })

      // THEN: Inès reads the title and amount only
      await as({ signIn }, INES)
      const inesSees = await fieldsOf(await readBudget(request, fair))
      expect(inesSees['title']).toBe('Spring fair 2027')
      expect(Number(inesSees['amount'])).toBe(4800)
      // the cost centre: Hugo reads it, her role does not
      expect(inesSees).not.toHaveProperty('cost_centre')
      // the auditor's note: her role reads it, Hugo does not
      expect(inesSees).not.toHaveProperty('auditor_note')
      // the bank account: nobody reads it back
      expect(JSON.stringify(inesSees)).not.toContain('FR7630006000011234567890189')

      // AND: the list answers the same fields for the same line
      const listed = (await (await request.get('/api/tables/budgets/records')).json()) as {
        records: ReadonlyArray<{ fields: Record<string, unknown> }>
      }
      expect(Object.keys(listed.records[0]?.fields ?? {}).toSorted()).toEqual(
        Object.keys(inesSees).toSorted()
      )
    }
  )

  test(
    'APP-TABLES-SHARE-005: edit from a person who may not update and comment from a person who may not comment are refused, and nothing is stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: a line Clara, a reviewer who reads and comments but may not update, may share
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)

      // WHEN: Clara gives Inès edit access
      await as({ signIn }, CLARA)
      const tooHigh = await postShare(request, fair, { email: INES.email, level: 'edit' })

      // THEN: refused, she can only give the access she has
      expect(tooHigh.status()).toBe(400)
      expect(await tooHigh.json()).toMatchObject({
        success: false,
        error: 'share_level_too_high',
        message: 'You can only give the access you have.',
      })

      // AND: full access is refused the same way
      const full = await postShare(request, fair, { email: INES.email, level: 'full' })
      expect(await errorCode(full)).toBe('share_level_too_high')

      // AND (control): comment, which she holds, is accepted
      expect(
        (await postShare(request, fair, { email: RAPHAEL.email, level: 'comment' })).status()
      ).toBe(201)

      // WHEN: on the same app where reviewers may not comment (Clara's own
      // comment right is the variable), she gives comment
      await startServerWithSchema(budgetsApp({ ...SHARING, reviewerComments: false }), {
        freshDatabase: true,
      })
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair2 = await createBudget(request, SPRING_FAIR)
      await as({ signIn }, CLARA)
      const noComment = await postShare(request, fair2, { email: INES.email, level: 'comment' })

      // THEN: refused too
      expect(await errorCode(noComment)).toBe('share_level_too_high')

      // AND: nothing was stored for Inès on either line
      await as({ signIn }, INES)
      expect(await receivedRecordIds(request)).toEqual([])
      expect((await readBudget(request, fair2)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-SHARE-006: view reads only, comment adds a comment, edit changes a field both may write, and no level deletes the record',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair shared with Inès at view level
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      const shareId = await share(request, fair, { email: INES.email, level: 'view' })
      const comments = `/api/tables/budgets/records/${fair}/comments`
      const title = async () =>
        (await executeQuery('SELECT title FROM budgets WHERE id = $1', [Number(fair)])).rows[0]?.[
          'title'
        ]

      // WHEN / THEN: at view level she reads, but cannot comment, read comments or change it
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)
      expect(
        (await request.post(comments, { data: { content: 'Can we add a stand?' } })).status()
      ).toBe(404)
      expect((await request.get(comments)).status()).toBe(404)
      expect(
        (
          await request.patch(`/api/tables/budgets/records/${fair}`, {
            data: { fields: { title: 'Fair' } },
          })
        ).status()
      ).toBe(404)
      expect(await title()).toBe('Spring fair 2027')

      // WHEN: Hugo raises her to comment
      await as({ signIn }, HUGO)
      await postShare(request, fair, { email: INES.email, level: 'comment' })

      // THEN: she adds and reads a comment, and still cannot change the line
      await as({ signIn }, INES)
      expect(
        (await request.post(comments, { data: { content: 'Can we add a stand?' } })).status()
      ).toBe(201)
      expect((await request.get(comments)).status()).toBe(200)
      expect(
        (
          await request.patch(`/api/tables/budgets/records/${fair}`, {
            data: { fields: { title: 'Fair' } },
          })
        ).status()
      ).toBe(404)

      // WHEN: Hugo raises her to edit
      await as({ signIn }, HUGO)
      await postShare(request, fair, { email: INES.email, level: 'edit' })

      // THEN: she changes the title, which both may write
      await as({ signIn }, INES)
      const renamed = await request.patch(`/api/tables/budgets/records/${fair}`, {
        data: { fields: { title: 'Spring fair 2027 — Lyon' } },
      })
      expect(renamed.status(), await renamed.text()).toBe(200)
      expect(await title()).toBe('Spring fair 2027 — Lyon')

      // AND: she cannot change the approved amount (only an admin writes it)
      // nor the auditor's note (her role writes it, Hugo's does not)
      for (const fields of [{ approved_amount: 9000 }, { auditor_note: 'Approved' }]) {
        const refused = await request.patch(`/api/tables/budgets/records/${fair}`, {
          data: { fields },
        })
        expect(refused.status(), JSON.stringify(fields)).toBe(404)
      }
      const stored = await executeQuery(
        'SELECT approved_amount, auditor_note FROM budgets WHERE id = $1',
        [Number(fair)]
      )
      expect(stored.rows[0]).toMatchObject({ approved_amount: null, auditor_note: null })

      // AND: no level deletes it
      expect((await request.delete(`/api/tables/budgets/records/${fair}`)).status()).toBe(404)
      expect(await title()).toBe('Spring fair 2027 — Lyon')
      expect(shareId).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-SHARE-007: full access lets the recipient share further and remove shares, while a view recipient cannot even list them',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: Hugo gives Inès full access to the spring fair
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'full' })

      // WHEN: Inès shares it further with Raphaël
      await as({ signIn }, INES)
      const raphaelShare = await share(request, fair, { email: RAPHAEL.email, level: 'view' })

      // THEN: she lists the record's shares, and may share further
      const listed = await request.get(sharesPath(fair))
      expect(listed.status()).toBe(200)
      const body = decodeOrThrow(recordShareListResponseSchema)(await listed.json())
      expect(body.canShare).toBe(true)
      expect(
        body.shares
          .map((s) => (s.recipient.kind === 'user' ? s.recipient.email : s.recipient.name))
          .toSorted()
      ).toEqual([INES.email, RAPHAEL.email].toSorted())

      // AND: Raphaël, at view level, reads it but can neither list its shares nor share it
      await as({ signIn }, RAPHAEL)
      expect((await readBudget(request, fair)).status()).toBe(200)
      expect((await request.get(sharesPath(fair))).status()).toBe(404)
      expect((await postShare(request, fair, { email: CLARA.email, level: 'view' })).status()).toBe(
        404
      )

      // WHEN: Inès removes Raphaël's share
      await as({ signIn }, INES)
      expect((await removeShare(request, fair, raphaelShare)).status()).toBe(204)

      // THEN: Raphaël reads nothing any more
      await as({ signIn }, RAPHAEL)
      expect((await readBudget(request, fair)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-SHARE-008: sharing the same person again changes the one share they hold, with the same id',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair shared with Inès at view level
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      const first = await share(request, fair, { email: INES.email, level: 'view' })

      // WHEN: Hugo shares it with her again at comment level, until a date, typing her address in capitals
      const until = inDays(30)
      const again = await postShare(request, fair, {
        email: INES.email.toUpperCase(),
        level: 'comment',
        expiresAt: until,
      })

      // THEN: the same share is answered, changed
      expect(again.status(), await again.text()).toBe(200)
      const changed = decodeOrThrow(recordShareResponseSchema)(await again.json()).share
      expect(changed.id).toBe(first)
      expect(changed.level).toBe('comment')
      expect(new Date(String(changed.expiresAt)).getTime()).toBe(new Date(until).getTime())

      // AND: one row exists for her on that record
      const rows = await executeQuery(
        "SELECT id FROM system.record_shares WHERE table_name = 'budgets' AND record_id = $1",
        [fair]
      )
      expect(rows.rows).toHaveLength(1)
    }
  )

  test(
    'APP-TABLES-SHARE-009: an end date in the past or more than a year ahead is refused, and a share past its end date is read and listed nowhere',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)

      // WHEN: Hugo sets an end date yesterday, then 400 days ahead
      for (const expiresAt of [inDays(-1), inDays(400)]) {
        const refused = await postShare(request, fair, {
          email: INES.email,
          level: 'view',
          expiresAt,
        })

        // THEN: refused, and nothing stored
        expect(refused.status()).toBe(400)
        expect(await refused.json()).toMatchObject({
          error: 'share_expiry_invalid',
          message: 'Choose an end date after today and within a year.',
        })
      }
      expect(await sharesOf(request, fair)).toEqual([])

      // WHEN: he shares it until next week, and Inès reads it (control)
      const shareId = await share(request, fair, {
        email: INES.email,
        level: 'view',
        expiresAt: inDays(7),
      })
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)

      // AND: the end date passes (moved into the past in the store)
      await executeQuery(
        "UPDATE system.record_shares SET expires_at = now() - interval '1 minute' WHERE id = $1",
        [shareId]
      )

      // THEN: the record answers 404 to her and is in none of her lists
      expect((await readBudget(request, fair)).status()).toBe(404)
      expect(await listedTitles(request)).toBeUndefined()
      expect(await receivedRecordIds(request)).toEqual([])

      // AND: the record's shares no longer list it
      await as({ signIn }, HUGO)
      expect(await sharesOf(request, fair)).toEqual([])
    }
  )

  test(
    'APP-TABLES-SHARE-010: removing a share ends it at once, by the sharer, an admin or the recipient, and anyone else is answered 404',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: three lines, each shared with Inès by Hugo
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      const catalogue = await createBudget(request, {
        title: 'Winter catalogue 2027',
        amount: 2100,
      })
      const studio = await createBudget(request, { title: 'Studio rent Q1', amount: 5400 })
      const fairShare = await share(request, fair, { email: INES.email, level: 'view' })
      const catalogueShare = await share(request, catalogue, { email: INES.email, level: 'view' })
      const studioShare = await share(request, studio, { email: INES.email, level: 'view' })

      // WHEN: Raphaël, who is none of them, tries to remove one
      await as({ signIn }, RAPHAEL)
      expect((await removeShare(request, fair, fairShare)).status()).toBe(404)

      // THEN: it stays
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)

      // WHEN: Hugo removes the first, Odile the second, and Inès leaves the third
      await as({ signIn }, HUGO)
      expect((await removeShare(request, fair, fairShare)).status()).toBe(204)
      await as({ signIn }, ODILE)
      expect((await removeShare(request, catalogue, catalogueShare)).status()).toBe(204)
      await as({ signIn }, INES)
      expect((await removeShare(request, studio, studioShare)).status()).toBe(204)

      // THEN: she reads none of them, and the rows are gone
      for (const id of [fair, catalogue, studio]) {
        expect((await readBudget(request, id)).status()).toBe(404)
      }
      expect(await receivedRecordIds(request)).toEqual([])
      const rows = await executeQuery('SELECT id FROM system.record_shares')
      expect(rows.rows).toHaveLength(0)
    }
  )

  test(
    "APP-TABLES-SHARE-011: when the sharer's role stops reading the table, or the sharer is banned, the recipient's next read answers 404, and giving the role back restores it",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair shared with Inès by Hugo, and read by her
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'view' })
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)

      // WHEN: Odile makes Hugo a viewer, whose role cannot read budgets
      await as({ signIn }, ODILE)
      await adminSetRole(team.hugo, 'viewer')

      // THEN: Inès's next read answers 404, and the line leaves her lists
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(404)
      expect(await receivedRecordIds(request)).toEqual([])

      // WHEN: Odile gives Hugo his member role back
      await as({ signIn }, ODILE)
      await adminSetRole(team.hugo, 'member')

      // THEN: the share works again
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)

      // WHEN: Odile bans Hugo
      await as({ signIn }, ODILE)
      const banned = await request.post('/api/auth/admin/ban-user', { data: { userId: team.hugo } })
      expect(banned.status()).toBe(200)

      // THEN: the share ends again
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(404)
    }
  )

  test(
    "APP-TABLES-SHARE-012: deleting the sharer's account, or the recipient's, deletes the shares between them",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: Hugo shares the spring fair with Inès, and Clara shares it with Raphaël
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'view' })
      await as({ signIn }, CLARA)
      await share(request, fair, { email: RAPHAEL.email, level: 'view' })
      const count = async (column: string, id: string) =>
        Number(
          (
            await executeQuery(
              `SELECT count(*) AS n FROM system.record_shares WHERE ${column} = $1`,
              [id]
            )
          ).rows[0]?.['n']
        )
      expect(await count('shared_by', team.hugo)).toBe(1)
      expect(await count('recipient_user_id', team.raphael)).toBe(1)

      // WHEN: Odile removes Hugo's account, then Raphaël's
      await as({ signIn }, ODILE)
      for (const userId of [team.hugo, team.raphael]) {
        const removed = await request.post('/api/auth/admin/remove-user', { data: { userId } })
        expect(removed.status(), await removed.text()).toBe(200)
      }

      // THEN: the shares they made or received are erased, not hidden
      expect(await count('shared_by', team.hugo)).toBe(0)
      expect(await count('recipient_user_id', team.raphael)).toBe(0)
      expect(await count('recipient_user_id', team.ines)).toBe(0)

      // AND: Inès reads nothing
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-SHARE-013: a record in the trash cannot be read through its share, and restoring it gives the access back',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair shared with Inès
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'view' })
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)

      // WHEN: Hugo puts it in the trash
      await as({ signIn }, HUGO)
      expect((await request.delete(`/api/tables/budgets/records/${fair}`)).status()).toBe(204)

      // THEN: Inès cannot read it
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(404)
      expect(await receivedRecordIds(request)).toEqual([])

      // WHEN: Hugo restores it
      await as({ signIn }, HUGO)
      expect((await request.post(`/api/tables/budgets/records/${fair}/restore`)).status()).toBe(200)

      // THEN: her share works again
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)
    }
  )

  test(
    "APP-TABLES-SHARE-014: removing the table's share rule from the config ends every share at once, and turning sharing back on starts with none",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair shared with Inès
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'view' })

      // WHEN: the operator removes permissions.share and the server restarts on the same database
      await startServerWithSchema(budgetsApp())

      // THEN: Inès reads nothing, and the shares routes answer 404
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(404)
      expect(await receivedRecordIds(request)).toEqual([])
      await as({ signIn }, HUGO)
      expect((await request.get(sharesPath(fair))).status()).toBe(404)

      // WHEN: sharing is turned back on
      await startServerWithSchema(budgetsApp(SHARING))

      // THEN: the record has no share, and Inès still reads nothing
      await as({ signIn }, HUGO)
      expect(await sharesOf(request, fair)).toEqual([])
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-SHARE-015: a share to a group reaches its members as they are at each request',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: Inès in the finance group, Raphaël in none
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      await as({ signIn }, ODILE)
      const finance = await groupId(request, 'finance')
      await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: finance, userId: team.ines },
      })

      // WHEN: Hugo shares the spring fair with the finance group at comment level
      await as({ signIn }, HUGO)
      const made = await postShare(request, fair, { group: 'finance', level: 'comment' })
      expect(made.status(), await made.text()).toBe(201)
      expect(decodeOrThrow(recordShareResponseSchema)(await made.json()).share.recipient).toEqual({
        kind: 'group',
        name: 'finance',
      })

      // THEN: Inès reads it and may comment; Raphaël reads nothing
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)
      expect(
        (
          await request.post(`/api/tables/budgets/records/${fair}/comments`, {
            data: { content: 'Finance has seen it.' },
          })
        ).status()
      ).toBe(201)
      await as({ signIn }, RAPHAEL)
      expect((await readBudget(request, fair)).status()).toBe(404)

      // WHEN: Odile takes Inès out of the group
      await as({ signIn }, ODILE)
      await request.post('/api/auth/organization/remove-team-member', {
        data: { teamId: finance, userId: team.ines },
      })

      // THEN: her next read answers 404
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(404)
    }
  )

  test(
    'APP-TABLES-SHARE-016: every dead or forbidden share answer is the same 404, byte for byte',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: two lines; the spring fair shared with Inès, then one share removed
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      const catalogue = await createBudget(request, {
        title: 'Winter catalogue 2027',
        amount: 2100,
      })
      const live = await share(request, fair, { email: INES.email, level: 'view' })
      const gone = await share(request, catalogue, { email: RAPHAEL.email, level: 'view' })
      expect((await removeShare(request, catalogue, gone)).status()).toBe(204)

      // WHEN: Hugo asks every road that must not answer
      const answers = [
        // an unknown share id
        await bytesOf(removeShare(request, fair, '00000000-0000-4000-8000-000000000000')),
        // a removed share
        await bytesOf(removeShare(request, catalogue, gone)),
        // another record's share
        await bytesOf(removeShare(request, catalogue, live)),
        // an unknown record
        await bytesOf(request.get(sharesPath('987654'))),
        // the not-found answer of a record that never existed, for comparison
        await bytesOf(readBudget(request, '987654')),
      ]
      // Raphaël, whose share of the catalogue was removed: its shares (a record
      // he cannot read) and the record itself look like a record that never existed
      await as({ signIn }, RAPHAEL)
      answers.push(await bytesOf(request.get(sharesPath(catalogue))))
      answers.push(await bytesOf(readBudget(request, catalogue)))

      // THEN: every one is the same 404, byte for byte
      for (const answer of answers) expect(answer.status).toBe(404)
      expect(new Set(answers.map((a) => a.text)).size).toBe(1)

      // AND: a table without sharing answers the same bytes
      await startServerWithSchema(budgetsApp())
      await as({ signIn }, HUGO)
      expect(await bytesOf(request.get(sharesPath(fair)))).toEqual(answers[0])
    }
  )

  test(
    "APP-TABLES-SHARE-017: an unknown address and the sharer's own are refused, a record holds at most 25 shares, and past 30 shares in an hour a sharer is asked to wait",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: twenty-six declared groups besides finance, and two lines
      const groups = Array.from(
        { length: 26 },
        (_, i) => `studio-${String(i + 1).padStart(2, '0')}`
      )
      await startServerWithSchema(budgetsApp({ ...SHARING, extraGroups: groups }))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      const catalogue = await createBudget(request, {
        title: 'Winter catalogue 2027',
        amount: 2100,
      })

      // WHEN / THEN: an address no account holds is refused
      const unknown = await postShare(request, fair, {
        email: 'nobody@atelier-nord.example',
        level: 'view',
      })
      expect(unknown.status()).toBe(400)
      expect(await unknown.json()).toMatchObject({
        error: 'share_recipient_unknown',
        message: 'No one in this app has that address.',
      })

      // AND: his own address is refused
      const self = await postShare(request, fair, { email: HUGO.email, level: 'view' })
      expect(self.status()).toBe(400)
      expect(await errorCode(self)).toBe('share_recipient_self')

      // WHEN: he shares the spring fair with 25 groups, then a 26th
      for (const group of groups.slice(0, 25)) {
        expect((await postShare(request, fair, { group, level: 'view' })).status(), group).toBe(201)
      }
      const over = await postShare(request, fair, { group: groups[25] as string, level: 'view' })

      // THEN: the 26th is refused
      expect(over.status()).toBe(409)
      expect(await over.json()).toMatchObject({
        error: 'share_limit_reached',
        message:
          'This record is shared with 25 people or groups already. Remove one to add another.',
      })

      // WHEN: Clara makes one share and changes it 29 times within the hour
      await as({ signIn }, CLARA)
      for (let i = 0; i < 30; i += 1) {
        const level = i % 2 === 0 ? 'view' : 'comment'
        const answered = await postShare(request, catalogue, { group: 'finance', level })
        expect(answered.status(), `change ${i + 1}`).toBeLessThan(300)
      }
      const tooMany = await postShare(request, catalogue, { group: 'finance', level: 'view' })

      // THEN: the 31st is asked to wait
      expect(tooMany.status()).toBe(429)
      expect(Number(tooMany.headers()['retry-after'])).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-SHARE-018: each share made, changed and removed writes an activity entry on the record naming who did it, the recipient and the level',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)

      // WHEN: Hugo shares it with Inès, raises her to edit, and Odile removes the share
      const shareId = await share(request, fair, { email: INES.email, level: 'view' })
      await postShare(request, fair, { email: INES.email, level: 'edit' })
      await as({ signIn }, ODILE)
      expect((await removeShare(request, fair, shareId)).status()).toBe(204)

      // THEN: three entries, in order, each with its actor, recipient and level
      const entries = await executeQuery(
        `SELECT action, user_id, changes FROM system.activity_logs
          WHERE table_name = 'budgets' AND record_id = $1 AND action IN ('share', 'unshare')
          ORDER BY created_at, id`,
        [fair]
      )
      expect(entries.rows.map((row) => [row['action'], row['user_id']])).toEqual([
        ['share', team.hugo],
        ['share', team.hugo],
        ['unshare', team.odile],
      ])
      const changes = entries.rows.map((row) =>
        typeof row['changes'] === 'string' ? JSON.parse(row['changes']) : row['changes']
      )
      expect(changes[0]).toMatchObject({ recipient: INES.email, level: 'view' })
      expect(changes[1]).toMatchObject({ recipient: INES.email, level: 'edit' })
      expect(changes[2]).toMatchObject({ recipient: INES.email })
    }
  )

  test(
    'APP-TABLES-SHARE-019: a person shared with receives one mail naming the sharer, the record and the level, linking to the page with the record opened, and a share made without notifying sends none',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      mailpit,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: Inès, Raphaël and Clara with addresses this test alone receives
      const ines = { ...INES, email: mailpit.email('ines') }
      const raphael = { ...RAPHAEL, email: mailpit.email('raphael') }
      const clara = { ...CLARA, email: mailpit.email('clara') }
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam(
        {
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          signIn,
          adminSetRole,
        },
        { ines, raphael, clara }
      )
      const fair = await createBudget(request, SPRING_FAIR)

      // WHEN: Hugo shares the spring fair with Inès at comment level from the budgets page
      const made = await request.post(sharesPath(fair), {
        data: { email: ines.email, level: 'comment', page: '/budgets' },
      })
      expect(made.status(), await made.text()).toBe(201)

      // THEN: she receives one mail naming Hugo, the line and the level, with a link to it
      const mail = await mailTo(
        mailpit,
        ines.email,
        'Hugo Lambert shared “Spring fair 2027” with you'
      )
      expect(mail.Text).toContain(
        'Hugo Lambert gave you access to “Spring fair 2027” in atelier-budgets: Can comment.'
      )
      expect(mail.Text).toMatch(new RegExp(`Open it: https?://[^\\s]+/budgets\\?record=${fair}`))
      expect(mail.Text).not.toContain('EV-12')

      // WHEN: he shares it with Raphaël without notifying, then with Clara with notifying
      await postShare(request, fair, { email: raphael.email, level: 'view', notify: false })
      await request.post(sharesPath(fair), { data: { email: clara.email, level: 'view' } })

      // THEN: Clara's mail arrives (control), and Raphaël received none
      await mailTo(mailpit, clara.email, 'Hugo Lambert shared “Spring fair 2027” with you')
      expect(await mailpit.searchMessages(`to:${raphael.email}`)).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-SHARE-020: the sheet draws Share for a reader who may share, whose dialog offers only the levels she may give, shares, lists and removes a person, and changes the level only of a share she made, while a recipient who may not share sees no button and is told it was shared with her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: a sheet with Share over a table members and reviewers may share; reviewers may not comment
      await startServerWithSchema(
        budgetsApp({ ...SHARING, sheetShare: true, reviewerComments: false })
      )
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      await createBudget(request, SPRING_FAIR)

      // WHEN: Hugo opens the spring fair and its Share dialog
      const sheet = await openBudgetSheet(page, 'Spring fair 2027')
      await sheet.getByRole('button', { name: 'Share', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Share “Spring fair 2027”' })
      await expect(dialog).toBeVisible()
      await expect(
        dialog.getByText(
          'People you add can open this record with the access you choose, never more than yours.'
        )
      ).toBeVisible()
      await expect(dialog.getByText('Not shared with anyone yet.')).toBeVisible()
      const access = dialog.getByLabel('Access', { exact: true })
      await expect(access.getByRole('option')).toHaveText([
        'Can view',
        'Can comment',
        'Can edit',
        'Full access',
      ])

      // AND: shares it with Inès at comment level
      await dialog.getByLabel('Email address').fill(INES.email)
      await access.selectOption({ label: 'Can comment' })
      await dialog.getByRole('button', { name: 'Share', exact: true }).click()

      // THEN: he is told, and she is listed with her level
      await expect(page.getByText(`Shared with ${INES.name}.`)).toBeVisible()
      const people = dialog.getByRole('list', { name: 'People with access' })
      const row = people.getByRole('listitem').filter({ hasText: INES.name })
      await expect(row).toContainText(INES.email)
      await expect(row.getByRole('combobox')).toHaveValue('comment')
      // AND: he made that share, so its level is his to change
      await expect(row.getByRole('combobox')).toBeEnabled()

      // WHEN: he removes her
      await row.getByRole('button', { name: 'Remove' }).click()

      // THEN: she is gone
      await expect(page.getByText('Access removed.')).toBeVisible()
      await expect(dialog.getByText('Not shared with anyone yet.')).toBeVisible()

      // WHEN: Hugo shares it with Inès at view level
      await as({ signIn }, HUGO)
      const fair = (await (await request.get('/api/tables/budgets/records')).json()) as {
        records: ReadonlyArray<{ id: string | number }>
      }
      await share(request, String(fair.records[0]?.id), { email: INES.email, level: 'view' })

      // AND: Clara, who may share but neither comment nor change the line, opens its Share dialog
      await as({ signIn }, CLARA)
      const claraSheet = await openBudgetSheet(page, 'Spring fair 2027')
      await claraSheet.getByRole('button', { name: 'Share', exact: true }).click()
      const claraDialog = page.getByRole('dialog', { name: 'Share “Spring fair 2027”' })

      // THEN: she is offered view alone
      await expect(
        claraDialog.getByLabel('Access', { exact: true }).getByRole('option')
      ).toHaveText(['Can view'])

      // AND: she sees Hugo's share to Inès, may remove it, but not change its level
      const hugosShare = claraDialog
        .getByRole('list', { name: 'People with access' })
        .getByRole('listitem')
        .filter({ hasText: INES.name })
      await expect(
        hugosShare.getByRole('combobox', { name: `Access for ${INES.name}` })
      ).toBeDisabled()
      await expect(hugosShare.getByRole('button', { name: 'Remove' })).toBeEnabled()

      // WHEN: Inès opens it
      await as({ signIn }, INES)
      const inesSheet = await openBudgetSheet(page, 'Spring fair 2027')

      // THEN: she is told it was shared with her, and has no Share button
      await expect(inesSheet.getByText('Shared with you · Can view')).toBeVisible()
      await expect(inesSheet.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-TABLES-SHARE-021: the share dialog fits 375 px without sideways scrolling, and works from the keyboard',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: Hugo on a phone, with the spring fair's sheet open
      await startServerWithSchema(budgetsApp({ ...SHARING, sheetShare: true }))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      await createBudget(request, SPRING_FAIR)
      await page.setViewportSize({ width: 375, height: 812 })
      const sheet = await openBudgetSheet(page, 'Spring fair 2027')
      const shareButton = sheet.getByRole('button', { name: 'Share', exact: true })

      // WHEN: he opens the Share dialog
      await shareButton.click()
      const dialog = page.getByRole('dialog', { name: 'Share “Spring fair 2027”' })
      await expect(dialog).toBeVisible()

      // THEN: nothing scrolls sideways, the dialog keeps 16 px each side, and every control is on screen
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        375
      )
      const box = await dialog.boundingBox()
      expect(box?.x).toBeGreaterThanOrEqual(16)
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(359)
      for (const control of [
        dialog.getByLabel('Email address'),
        dialog.getByLabel('Access', { exact: true }),
        dialog.getByLabel('Until (optional)'),
        dialog.getByRole('button', { name: 'Share', exact: true }),
      ]) {
        const controlBox = await control.boundingBox()
        expect(controlBox).not.toBeNull()
        expect((controlBox?.x ?? 0) + (controlBox?.width ?? 0)).toBeLessThanOrEqual(375)
      }

      // AND: the tab order is address, access, end date, Share
      await dialog.getByLabel('Email address').focus()
      await page.keyboard.press('Tab')
      await expect(dialog.getByLabel('Access', { exact: true })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(dialog.getByLabel('Until (optional)')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(dialog.getByRole('button', { name: 'Share', exact: true })).toBeFocused()

      // WHEN: he types Inès's address and presses Enter
      await dialog.getByLabel('Email address').fill(INES.email)
      await dialog.getByLabel('Email address').press('Enter')

      // THEN: she is shared with
      await expect(page.getByText(`Shared with ${INES.name}.`)).toBeVisible()

      // WHEN: he presses Escape
      await page.keyboard.press('Escape')

      // THEN: the dialog closes and focus returns to Share
      await expect(dialog).toBeHidden()
      await expect(shareButton).toBeFocused()
    }
  )

  test(
    'APP-TABLES-SHARE-022: a recipient at edit level whose share is removed while the record is open cannot save it, is told so, and the record keeps its values',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair shared with Inès at edit level, open in her sheet, its title changed but not saved
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      const shareId = await share(request, fair, { email: INES.email, level: 'edit' })
      await as({ signIn }, INES)
      const sheet = await openBudgetSheet(page, 'Spring fair 2027')
      await sheet.getByRole('textbox', { name: /title/i }).fill('Spring fair 2027 — cancelled')

      // WHEN: the share is removed meanwhile (here straight in the store, as another person's removal lands)
      await executeQuery('DELETE FROM system.record_shares WHERE id = $1', [shareId])
      await sheet.getByRole('button', { name: 'Save', exact: true }).click()

      // THEN: she is told she no longer has access, and the line keeps its title
      await expect(page.getByText('You no longer have access to this record.')).toBeVisible()
      const stored = await executeQuery('SELECT title FROM budgets WHERE id = $1', [Number(fair)])
      expect(stored.rows[0]?.['title']).toBe('Spring fair 2027')
    }
  )

  test(
    "APP-TABLES-SHARE-023: a share opens one record, never a bulk door: the recipient's export of the table answers 404",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair shared with Inès at edit level
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'edit' })

      // AND (control): she reads the line, and Hugo exports the table
      await as({ signIn }, INES)
      expect((await readBudget(request, fair)).status()).toBe(200)
      await as({ signIn }, HUGO)
      expect((await request.get('/api/tables/budgets/export')).status()).toBe(200)

      // WHEN: Inès asks for the table's export
      await as({ signIn }, INES)
      const exported = await request.get('/api/tables/budgets/export')

      // THEN: 404, as for anyone whose role cannot read the table
      expect(exported.status()).toBe(404)
    }
  )

  test(
    "APP-TABLES-SHARE-024: a share opens a record the recipient's own row rule hides, on the single read, the list and the update alike, and a rule naming the current user is judged for the sharer",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, signIn }) => {
      // GIVEN: private notes, Hugo's and Inès's, each hidden from the other by the row rule
      await startServerWithSchema(notesApp())
      await createAuthenticatedMember(INES)
      const mine = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'My onboarding list' } },
      })
      expect(mine.status()).toBe(201)
      await createAuthenticatedMember(HUGO)
      const created = await request.post('/api/tables/notes/records', {
        data: { fields: { title: 'Pricing ideas' } },
      })
      expect(created.status()).toBe(201)
      const pricing = String(((await created.json()) as { id: string | number }).id)

      // AND (control): Inès's role reads the table, but the rule hides Hugo's note
      await as({ signIn }, INES)
      expect((await request.get(`/api/tables/notes/records/${pricing}`)).status()).toBe(404)

      // WHEN: Hugo shares his note with Inès at edit level
      await as({ signIn }, HUGO)
      const made = await request.post(`/api/tables/notes/records/${pricing}/shares`, {
        data: { email: INES.email, level: 'edit', notify: false },
      })
      expect(made.status(), await made.text()).toBe(201)

      // THEN: she reads it, finds it in her list beside her own, and changes it
      await as({ signIn }, INES)
      const read = await request.get(`/api/tables/notes/records/${pricing}`)
      expect(read.status(), await read.text()).toBe(200)
      const listed = (await (await request.get('/api/tables/notes/records')).json()) as {
        records: ReadonlyArray<{ fields: { title?: string } }>
      }
      expect(listed.records.map((r) => String(r.fields.title)).toSorted()).toEqual([
        'My onboarding list',
        'Pricing ideas',
      ])
      const changed = await request.patch(`/api/tables/notes/records/${pricing}`, {
        data: { fields: { title: 'Pricing ideas, reviewed' } },
      })
      expect(changed.status(), await changed.text()).toBe(200)

      // AND: the change is hers to make, not the note's author: it stays Hugo's note
      await as({ signIn }, HUGO)
      const hugoReads = await request.get(`/api/tables/notes/records/${pricing}`)
      expect(((await hugoReads.json()) as { fields: { title?: string } }).fields.title).toBe(
        'Pricing ideas, reviewed'
      )
    }
  )

  test(
    'APP-TABLES-SHARE-025: a value the recipient would read masked is masked to her, even when the sharer reads it whole',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: a payment card masked to everyone but members, on a line Hugo shares with Inès
      await startServerWithSchema(budgetsApp({ ...SHARING, cardMask: true }))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, { ...SPRING_FAIR, payment_card: CARD })

      // AND (control): Hugo, a member, reads the card whole
      expect((await fieldsOf(await readBudget(request, fair)))['payment_card']).toBe(CARD)

      // WHEN: he shares the line with Inès, a viewer, and she reads it
      await share(request, fair, { email: INES.email, level: 'view' })
      await as({ signIn }, INES)
      const single = (await fieldsOf(await readBudget(request, fair)))['payment_card']
      const listed = (await (await request.get('/api/tables/budgets/records')).json()) as {
        records: ReadonlyArray<{ fields: Record<string, unknown> }>
      }

      // THEN: she reads it masked, on the single read and in the list, and never whole
      expect(single).toBe(MASKED_CARD)
      expect(listed.records[0]?.fields['payment_card']).toBe(MASKED_CARD)
      expect(JSON.stringify(listed)).not.toContain(CARD)
    }
  )

  test(
    "APP-TABLES-SHARE-026: an admin reads a record's share and unshare entries in the activity log, and no one else does",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: Hugo shares the spring fair with Inès and then removes the share
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      const shareId = await share(request, fair, { email: INES.email, level: 'view' })
      expect((await removeShare(request, fair, shareId)).status()).toBe(204)
      type Feed = { activities: ReadonlyArray<{ action: string; recordId: string }> }
      const shareEntries = async () => {
        const feed = await request.get('/api/activity?tableName=budgets&pageSize=100')
        expect(feed.status(), await feed.text()).toBe(200)
        return ((await feed.json()) as Feed).activities
          .filter((a) => a.action === 'share' || a.action === 'unshare')
          .map((a) => [a.action, String(a.recordId)])
      }

      // WHEN: Odile, the admin, reads the activity log of budgets
      await as({ signIn }, ODILE)

      // THEN: she finds the share and its removal on the line
      expect(await shareEntries()).toEqual([
        ['unshare', fair],
        ['share', fair],
      ])
      // AND: she can ask for them by action
      const filtered = await request.get('/api/activity?action=share')
      expect(filtered.status(), await filtered.text()).toBe(200)

      // WHEN: Hugo, who made them, reads the same log
      await as({ signIn }, HUGO)

      // THEN: none is listed to him, and Inès's address appears nowhere in his feed
      expect(await shareEntries()).toEqual([])
      const his = await (await request.get('/api/activity?tableName=budgets&pageSize=100')).text()
      expect(his).not.toContain(INES.email)
    }
  )

  test(
    'APP-TABLES-SHARE-027: every door under a shared record and every table door answers a recipient at each level what the share opens there, and otherwise exactly what it answers a person with no share',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair, Inès its recipient and Raphaël a viewer holding no share
      await startServerWithSchema(budgetsApp({ ...SHARING, extraGroups: ['design'] }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      const rank = { view: 1, comment: 2, edit: 3, full: 4 } as const
      const matrix = SHARE_DOORS.filter((door) => door.coverage === 'matrix')
      expect(matrix.length).toBeGreaterThan(40)

      for (const level of ['view', 'comment', 'edit', 'full'] as const) {
        // AND: at this level, with a fresh comment by Hugo and a fresh share of his to fill the paths
        await team.as('hugo')
        expect(
          (await postShare(request, fair, { email: INES.email, level })).status()
        ).toBeLessThan(300)
        const comment = await request.post(`${sharesPath(fair).replace('/shares', '')}/comments`, {
          multipart: {
            content: `Hugo's note while Inès holds ${level}`,
            files: STAND_QUOTE_FILE,
          },
        })
        expect(comment.status()).toBe(201)
        const { commentId, attachmentId } = commentAndFileOf(await comment.json())
        const other = await postShare(request, fair, { group: 'finance', level: 'view' })
        expect(other.status()).toBeLessThan(300)
        const otherShare = decodeOrThrow(recordShareResponseSchema)(await other.json()).share.id
        const fill = (path: string) =>
          path
            .replaceAll('{id}', fair)
            .replaceAll('{comment}', commentId)
            .replaceAll('{attachment}', attachmentId)
            .replaceAll('{share}', otherShare)
            .replaceAll('{entry}', '00000000-0000-4000-8000-0000000000e1')

        for (const door of matrix) {
          const send = door.send!
          const path = fill(send.path)
          const body =
            send.json === undefined ? undefined : JSON.parse(fill(JSON.stringify(send.json)))
          // WHEN: Inès, then Raphaël, knock on the door
          await team.as('ines')
          const hers = await knock(request, {
            route: door.route,
            path,
            json: body,
            form: send.form,
          })
          await team.as('raphael')
          const his = await knock(request, { route: door.route, path, json: body, form: send.form })
          const where = `${door.route} at ${level}`
          const opens =
            door.opens !== 'never' && door.opens !== 'own' && rank[level] >= rank[door.opens]

          // THEN: an open door answers her as the DEC says; any other answers her as it answers him
          if (opens) {
            expect.soft(hers.status, where).toBe(door.openStatus)
          } else if (door.opens === 'own') {
            expect.soft(hers.status, where).toBe(404)
          } else {
            expect.soft(hers.status, where).toBe(his.status)
            expect.soft(hers.text, where).toBe(his.text)
          }
        }
      }
    }
  )

  test(
    "APP-TABLES-SHARE-028: a field neither person may read never reaches the recipient's bytes: not in the record's fields, not in a flat copy, not in a display or helper key, on the read, the list and every change's answer",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: Odile, the admin, shares a line with an admin-only margin note with Inès at edit level
      await startServerWithSchema(budgetsApp({ ...SHARING, adminNote: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('odile')
      const fair = await createBudget(request, {
        ...SPRING_FAIR,
        margin_note: 'Keep thirty-seven percent',
      })
      await share(request, fair, { email: INES.email, level: 'edit' })

      // WHEN: Inès reads it, lists it, and changes its amount
      await team.as('ines')
      const bodies = [
        await (await readBudget(request, fair)).text(),
        await (await request.get('/api/tables/budgets/records')).text(),
        await (
          await request.patch(`/api/tables/budgets/records/${fair}`, {
            data: { fields: { amount: 5100 } },
          })
        ).text(),
      ]

      // THEN: no answer names the margin note, its value, the cost centre (viewers do not read it) or the bank account
      for (const text of bodies) {
        expect(text).toContain('Spring fair 2027')
        for (const forbidden of [
          'margin_note',
          'Keep thirty-seven percent',
          'cost_centre',
          'EV-12',
          'FR7630006000011234567890189',
        ]) {
          expect(text, forbidden).not.toContain(forbidden)
        }
      }
    }
  )

  test(
    'APP-TABLES-SHARE-029: a share never reaches a table the recipient cannot read: a link to it is absent with its lookup and display, and setting it is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: suppliers only admins read; Odile links the spring fair to Moulin Bertrand in Lyon
      await startServerWithSchema(budgetsApp({ ...SHARING, suppliers: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('odile')
      const supplierOf = async (name: string, city: string) => {
        const made = await request.post('/api/tables/suppliers/records', {
          data: { fields: { name, city } },
        })
        expect(made.status()).toBe(201)
        return String(((await made.json()) as { id: string | number }).id)
      }
      const moulin = await supplierOf('Moulin Bertrand', 'Lyon')
      const vidal = await supplierOf('Atelier Vidal', 'Nantes')
      const fair = await createBudget(request, { ...SPRING_FAIR, supplier: Number(moulin) })
      await share(request, fair, { email: INES.email, level: 'view' })

      // WHEN: Inès reads the line
      await team.as('ines')
      const read = await readBudget(request, fair)
      const text = await read.text()

      // THEN: nothing of the supplier reaches her: not its name, its city, nor the link
      expect(read.status()).toBe(200)
      expect(text).not.toContain('Moulin Bertrand')
      expect(text).not.toContain('Lyon')
      expect(
        ((await read.json()) as { fields: Record<string, unknown> }).fields
      ).not.toHaveProperty('supplier_city')

      // WHEN: Odile raises her to edit, and she sets the line's supplier to Atelier Vidal
      await team.as('odile')
      await postShare(request, fair, { email: INES.email, level: 'edit' })
      await team.as('ines')
      const relinked = await request.patch(`/api/tables/budgets/records/${fair}`, {
        data: { fields: { supplier: Number(vidal) } },
      })

      // THEN: refused as a missing record, and the link is unchanged
      expect(relinked.status()).toBe(404)
      expect(await relinked.text()).not.toContain('Nantes')
      await team.as('odile')
      expect((await fieldsOf(await readBudget(request, fair)))['supplier_city']).toBe('Lyon')
    }
  )

  test(
    "APP-TABLES-SHARE-030: a comment-level share opens the approved comments and the recipient's own: never a pending or rejected one, and never a moderation decision",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: comments wait for approval; Clara's comment is pending, and Odile shares the line with Inès at comment level
      await startServerWithSchema(budgetsApp({ ...SHARING, moderated: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('odile')
      const fair = await createBudget(request, SPRING_FAIR)
      const comments = `/api/tables/budgets/records/${fair}/comments`
      await team.as('clara')
      const pending = await request.post(comments, {
        data: { content: 'Pending: the stand is too small.' },
      })
      expect(((await pending.json()) as { status: string }).status).toBe('pending')
      const pendingId = String(((await pending.json()) as { comment: { id: string } }).comment.id)
      await team.as('odile')
      await share(request, fair, { email: INES.email, level: 'comment' })

      // WHEN: Inès lists the comments, reads the pending one, and tries to approve it
      await team.as('ines')
      const listed = await request.get(comments)
      const readPending = await request.get(`${comments}/${pendingId}`)
      const approve = await request.patch(`${comments}/${pendingId}`, {
        data: { status: 'approved' },
      })

      // THEN: the pending comment is not listed to her, reads as missing, and stays pending
      expect(listed.status()).toBe(200)
      expect(await listed.text()).not.toContain('Pending: the stand is too small.')
      expect(readPending.status()).toBe(404)
      expect(approve.status()).toBe(404)
      await team.as('odile')
      const queue = await (await request.get(comments)).text()
      expect(queue).toContain('Pending: the stand is too small.')

      // AND: her own comment is hers to edit and delete
      await team.as('ines')
      const mine = await request.post(comments, {
        data: { content: 'Could we see the floor plan?' },
      })
      const mineId = String(((await mine.json()) as { comment: { id: string } }).comment.id)
      expect(
        (
          await request.patch(`${comments}/${mineId}`, {
            data: { content: 'Could we see the floor plan, please?' },
          })
        ).status()
      ).toBe(200)
      expect((await request.delete(`${comments}/${mineId}`)).status()).toBeLessThan(300)
    }
  )

  test(
    'APP-TABLES-SHARE-031: a share checks its level and end date before it looks the address up, and past ten unknown addresses in an hour the sharer is asked to wait, whatever address she types next',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)

      // WHEN / THEN: an unknown address with a past end date is refused for its date
      expect(
        await errorCode(
          await postShare(request, fair, {
            email: 'ghost@atelier-nord.example',
            level: 'view',
            expiresAt: inDays(-1),
          })
        )
      ).toBe('share_expiry_invalid')
      // AND: Clara giving edit to an unknown address is refused for her level
      await team.as('clara')
      expect(
        await errorCode(
          await postShare(request, fair, { email: 'ghost@atelier-nord.example', level: 'edit' })
        )
      ).toBe('share_level_too_high')

      // WHEN: Hugo types ten unknown addresses, then an eleventh, then Inès's
      await team.as('hugo')
      for (let i = 1; i <= 10; i += 1) {
        const answered = await postShare(request, fair, {
          email: `guess-${i}@atelier-nord.example`,
          level: 'view',
        })
        expect(await errorCode(answered), `guess ${i}`).toBe('share_recipient_unknown')
      }
      const eleventh = await postShare(request, fair, {
        email: 'guess-11@atelier-nord.example',
        level: 'view',
      })
      const known = await postShare(request, fair, { email: INES.email, level: 'view' })

      // THEN: both are asked to wait, alike, and nothing is stored
      for (const answered of [eleventh, known]) {
        expect(answered.status()).toBe(429)
        expect(Number(answered.headers()['retry-after'])).toBeGreaterThan(0)
      }
      expect(await eleventh.text()).toBe(await known.text())
      expect(await sharesOf(request, fair)).toEqual([])
    }
  )

  test(
    'APP-TABLES-SHARE-032: the bounds hold under concurrent requests: one share per recipient, 25 per record, 30 per hour, and never a 500',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: thirty declared groups and two lines
      const groups = Array.from({ length: 30 }, (_, i) => `crew-${String(i + 1).padStart(2, '0')}`)
      await startServerWithSchema(budgetsApp({ ...SHARING, extraGroups: groups }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('odile')
      const fair = await createBudget(request, SPRING_FAIR)
      const catalogue = await createBudget(request, {
        title: 'Winter catalogue 2027',
        amount: 2100,
      })

      // WHEN: Odile shares the fair with Inès twice at once
      const twice = await Promise.all([
        postShare(request, fair, { email: INES.email, level: 'view' }),
        postShare(request, fair, { email: INES.email, level: 'view' }),
      ])

      // THEN: one is made, the other answers it, and one row exists
      expect(twice.map((r) => r.status()).toSorted()).toEqual([200, 201])
      const [a, b] = await Promise.all(
        twice.map(async (r) => decodeOrThrow(recordShareResponseSchema)(await r.json()).share.id)
      )
      expect(a).toBe(b)

      // WHEN: with 23 more shares on the fair (24 in all), five distinct groups ask at once
      for (const group of groups.slice(0, 23)) {
        expect((await postShare(request, fair, { group, level: 'view' })).status()).toBe(201)
      }
      const racing = await Promise.all(
        groups.slice(23, 28).map((group) => postShare(request, fair, { group, level: 'view' }))
      )

      // THEN: exactly one is made, the rest refused as over the bound, and the record holds 25
      expect(racing.map((r) => r.status()).toSorted()).toEqual([201, 409, 409, 409, 409])
      const held = await executeQuery(
        "SELECT count(*) AS n FROM system.record_shares WHERE table_name = 'budgets' AND record_id = $1",
        [fair]
      )
      expect(Number(held.rows[0]?.['n'])).toBe(25)

      // WHEN: Clara, who has made none this hour, sends 31 shares of the catalogue at once
      await team.as('clara')
      const burst = await Promise.all(
        Array.from({ length: 31 }, (_, i) =>
          postShare(request, catalogue, {
            group: 'finance',
            level: 'view',
            expiresAt: inDays(10 + i),
          })
        )
      )

      // THEN: exactly 30 are stored or changed and one is asked to wait
      const statuses = burst.map((r) => r.status())
      expect(statuses.filter((s) => s === 429)).toHaveLength(1)
      expect(statuses.filter((s) => s < 300)).toHaveLength(30)
    }
  )

  test(
    "APP-TABLES-SHARE-033: erasing a recipient's account deletes the share entries that named her, so her address stays nowhere in the activity log",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: Hugo shared the spring fair with Inès and removed the share
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      const shareId = await share(request, fair, { email: INES.email, level: 'view' })
      expect((await removeShare(request, fair, shareId)).status()).toBe(204)
      const naming = async () =>
        Number(
          (
            await executeQuery(
              "SELECT count(*) AS n FROM system.activity_logs WHERE action IN ('share', 'unshare') AND changes::text LIKE '%' || $1 || '%'",
              [INES.email]
            )
          ).rows[0]?.['n']
        )
      expect(await naming()).toBe(2)

      // WHEN: Odile erases Inès's account
      await team.as('odile')
      const removed = await request.post('/api/auth/admin/remove-user', {
        data: { userId: team.ids.ines },
      })
      expect(removed.status()).toBe(200)

      // THEN: no share entry keeps her address
      expect(await naming()).toBe(0)
    }
  )

  test(
    'APP-TABLES-SHARE-034: a chain of shares holds only while every link does: a drop caps the next, a removal ends the rest, a fourth share is refused, and no one can take over a share made upstream',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: Hugo gives Inès full access, and she gives Raphaël edit access
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await keptTeam(
        page,
        {
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          adminSetRole,
        },
        [NOE, LOU]
      )
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'full' })
      await team.as('ines')
      await share(request, fair, { email: RAPHAEL.email, level: 'edit' })
      const raphaelEdits = async () => {
        await team.as('raphael')
        return (
          await request.patch(`/api/tables/budgets/records/${fair}`, {
            data: { fields: { amount: 4700 } },
          })
        ).status()
      }
      expect(await raphaelEdits()).toBe(200)

      // WHEN: Hugo drops Inès to view
      await team.as('hugo')
      await postShare(request, fair, { email: INES.email, level: 'view' })

      // THEN: Raphaël still reads, but no longer edits (capped by her view)
      expect(await raphaelEdits()).toBe(404)
      expect((await readBudget(request, fair)).status()).toBe(200)

      // WHEN: Hugo gives her full access back, and Odile makes Hugo a viewer
      await team.as('hugo')
      await postShare(request, fair, { email: INES.email, level: 'full' })
      await team.as('odile')
      await adminSetRole(team.ids.hugo, 'viewer')

      // THEN: both downstream recipients lose the record; back as a member, it returns
      for (const person of ['ines', 'raphael'] as const) {
        await team.as(person)
        expect((await readBudget(request, fair)).status(), person).toBe(404)
      }
      await team.as('odile')
      await adminSetRole(team.ids.hugo, 'member')
      await team.as('raphael')
      expect((await readBudget(request, fair)).status()).toBe(200)

      // WHEN: Raphaël, raised to full, shares with Noé (the third share), and Noé with Lou (a fourth)
      await team.as('ines')
      await postShare(request, fair, { email: RAPHAEL.email, level: 'full' })
      await team.as('raphael')
      await share(request, fair, { email: NOE.email, level: 'full' })
      await team.as('noe')
      expect((await readBudget(request, fair)).status()).toBe(200)
      const fourth = await postShare(request, fair, { email: LOU.email, level: 'view' })

      // THEN: the fourth is refused, and Lou reads nothing
      expect(fourth.status()).toBe(400)
      expect(await fourth.json()).toMatchObject({
        error: 'share_chain_too_long',
        message: 'This record has been passed on too many times to share it further.',
      })
      await team.as('lou')
      expect((await readBudget(request, fair)).status()).toBe(404)

      // WHEN: Raphaël names Inès, whose share Hugo made
      await team.as('raphael')
      const takeover = await postShare(request, fair, { email: INES.email, level: 'view' })

      // THEN: refused, and her share is still Hugo's
      expect(takeover.status()).toBe(409)
      expect(await errorCode(takeover)).toBe('share_exists')
      await team.as('hugo')
      const hers = (await sharesOf(request, fair)).find(
        (s) => s.recipient.kind === 'user' && s.recipient.email === INES.email
      )
      expect(hers?.sharedBy.name).toBe(HUGO.name)
      expect(hers?.level).toBe('full')

      // WHEN: Hugo removes Inès's share
      expect((await removeShare(request, fair, String(hers?.id))).status()).toBe(204)

      // THEN: everyone down the chain loses the record at once, and it is in none of their lists
      for (const person of ['ines', 'raphael', 'noe'] as const) {
        await team.as(person)
        expect((await readBudget(request, fair)).status(), person).toBe(404)
        expect(await receivedRecordIds(request), person).toEqual([])
      }
    }
  )

  test(
    "APP-TABLES-SHARE-035: a change through a share stays inside the sharer's row rule, and is recorded as the recipient's",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: projects members read and write unless archived, and Hugo's active project shared with Inès at edit
      await startServerWithSchema(projectsApp())
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const made = await request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Lyon stand', status: 'active' } },
      })
      const project = String(((await made.json()) as { id: string | number }).id)
      expect(
        (
          await request.post(`/api/tables/projects/records/${project}/shares`, {
            data: { email: INES.email, level: 'edit', notify: false },
          })
        ).status()
      ).toBe(201)

      // WHEN: Inès archives it, which would take it out of Hugo's own rule
      await team.as('ines')
      const archive = await request.patch(`/api/tables/projects/records/${project}`, {
        data: { fields: { status: 'archived' } },
      })

      // THEN: refused as a missing record, and nothing is written
      expect(archive.status()).toBe(404)
      const stored = await executeQuery('SELECT status FROM projects WHERE id = $1', [
        Number(project),
      ])
      expect(stored.rows[0]?.['status']).toBe('active')

      // WHEN: she renames it instead
      const renamed = await request.patch(`/api/tables/projects/records/${project}`, {
        data: { fields: { title: 'Lyon stand, final' } },
      })

      // THEN: it is accepted, and the change is recorded as hers
      expect(renamed.status()).toBe(200)
      const after = await executeQuery('SELECT title, updated_by FROM projects WHERE id = $1', [
        Number(project),
      ])
      expect(after.rows[0]).toMatchObject({ title: 'Lyon stand, final', updated_by: team.ids.ines })
    }
  )

  test(
    "APP-TABLES-SHARE-036: a record's label reaches the mail's subject on one line, whatever line or paragraph separator it holds",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      mailpit,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: a line whose title holds a next-line, a line separator and a paragraph separator
      const ines = { ...INES, email: mailpit.email('ines-036') }
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await keptTeam(
        page,
        {
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          adminSetRole,
        },
        [],
        { ines }
      )
      await team.as('hugo')
      const fair = await createBudget(request, {
        title: 'Spring\u0085fair Lyon 2027',
        amount: 4800,
      })

      // WHEN: Hugo shares it with Inès, notifying her
      const made = await request.post(sharesPath(fair), {
        data: { email: ines.email, level: 'view', page: '/budgets' },
      })
      expect(made.status()).toBe(201)

      // THEN: the subject reads on one line, each separator a space
      const mail = await mailTo(
        mailpit,
        ines.email,
        'Hugo Lambert shared “Spring fair Lyon 2027” with you'
      )
      for (const separator of ['\r', '\n', '\u0085', ' ', ' ']) {
        expect(mail.Subject.includes(separator)).toBe(false)
      }
    }
  )

  test(
    "APP-TABLES-SHARE-037: a recipient sees the shared record in the app's own pages: the page's table lists it beside nothing else, and its sheet opens on it with the level she holds",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: two budget lines, the spring fair shared with Inès at view level
      await startServerWithSchema(budgetsApp({ ...SHARING, sheetShare: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      await createBudget(request, { title: 'Winter catalogue 2027', amount: 2100 })
      await share(request, fair, { email: INES.email, level: 'view' })

      // WHEN: Inès opens the budgets page
      await team.as('ines')
      await page.goto('/budgets')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: its table lists the spring fair and nothing else
      await expect(
        page.getByRole('gridcell', { name: 'Spring fair 2027', exact: true })
      ).toBeVisible()
      await expect(
        page.getByRole('gridcell', { name: 'Winter catalogue 2027', exact: true })
      ).toHaveCount(0)

      // WHEN: she opens it
      await page.getByRole('gridcell', { name: 'Spring fair 2027', exact: true }).click()
      const sheet = page.getByRole('dialog', { name: 'Spring fair 2027' })

      // THEN: the sheet shows it, read-only, and says it was shared with her
      await expect(sheet.getByText('Shared with you · Can view')).toBeVisible()
      await expect(sheet.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
      await expect(sheet.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)

      // WHEN: Hugo raises her share to edit, and she opens the line again
      await team.as('hugo')
      expect((await postShare(request, fair, { email: INES.email, level: 'edit' })).status()).toBe(
        200
      )
      await team.as('ines')
      const editable = await openBudgetSheet(page, 'Spring fair 2027')

      // THEN: the sheet says so and offers Save
      await expect(editable.getByText('Shared with you · Can edit')).toBeVisible()
      await expect(editable.getByRole('button', { name: 'Save', exact: true })).toBeVisible()

      // AND (control): Raphaël, who holds no share, finds the same table empty
      await team.as('raphael')
      await page.goto('/budgets')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(
        page.getByRole('gridcell', { name: 'Spring fair 2027', exact: true })
      ).toHaveCount(0)
    }
  )

  test(
    'APP-TABLES-SHARE-038: a sharer who loses access while the Share dialog is open is told so when she shares, and nothing is stored; a recipient who removes her own share there is told she no longer has access',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,

      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: Hugo has the spring fair's Share dialog open
      await startServerWithSchema(budgetsApp({ ...SHARING, sheetShare: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      const sheet = await openBudgetSheet(page, 'Spring fair 2027')
      await sheet.getByRole('button', { name: 'Share', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Share “Spring fair 2027”' })
      await expect(dialog).toBeVisible()

      // WHEN: meanwhile Hugo is made a viewer (straight in the store, as an admin's change lands), and he shares
      await executeQuery('UPDATE auth.user SET role = $1 WHERE id = $2', ['viewer', team.ids.hugo])
      await dialog.getByLabel('Email address').fill(INES.email)
      await dialog.getByRole('button', { name: 'Share', exact: true }).click()

      // THEN: he is told he no longer has access, and no share exists
      await expect(dialog.getByText('You no longer have access to this record.')).toBeVisible()
      const rows = await executeQuery('SELECT id FROM system.record_shares')
      expect(rows.rows).toHaveLength(0)

      // GIVEN: Odile shares the line with Inès at full access, and Inès opens its Share dialog
      await team.as('odile')
      await share(request, fair, { email: INES.email, level: 'full' })
      await team.as('ines')
      const hers = await openBudgetSheet(page, 'Spring fair 2027')
      await hers.getByRole('button', { name: 'Share', exact: true }).click()
      const herDialog = page.getByRole('dialog', { name: 'Share “Spring fair 2027”' })
      const own = herDialog
        .getByRole('list', { name: 'People with access' })
        .getByRole('listitem')
        .filter({ hasText: INES.name })

      // WHEN: she removes her own share
      await expect(own.getByRole('combobox', { name: `Access for ${INES.name}` })).toHaveValue(
        'full'
      )
      await own.getByRole('button', { name: 'Remove' }).click()

      // THEN: the dialog closes, the sheet tells her she no longer has access, and her share is gone
      await expect(herDialog).toBeHidden()
      await expect(hers.getByText('You no longer have access to this record.')).toBeVisible()
      expect((await readBudget(request, fair)).status()).toBe(404)
    }
  )

  test(
    "APP-TABLES-SHARE-039: a recipient who may not list a record's shares never meets another recipient's name or address anywhere on the page",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: the spring fair shared with Inès at edit level and with Raphaël at view level
      await startServerWithSchema(budgetsApp({ ...SHARING, sheetShare: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'edit' })
      await share(request, fair, { email: RAPHAEL.email, level: 'view' })

      // WHEN: Inès opens the line's sheet
      await team.as('ines')
      const sheet = await openBudgetSheet(page, 'Spring fair 2027')
      await expect(sheet.getByText('Shared with you · Can edit')).toBeVisible()

      // THEN: no Share button, and Raphaël appears nowhere on the page or in what it fetched
      await expect(sheet.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
      const html = await page.content()
      expect(html).not.toContain(RAPHAEL.email)
      expect(html).not.toContain(RAPHAEL.name)
    }
  )

  test(
    "APP-TABLES-SHARE-040: shared records obey the list's own filter, sort and paging, as one list with the recipient's own records",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: three lines shared with Clara at view level, beside the lines her own role reads
      await startServerWithSchema(notesApp())
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('clara')
      for (const title of ['Clara — booth sketch', 'Clara — supplier list']) {
        expect(
          (
            await request.post('/api/tables/notes/records', { data: { fields: { title } } })
          ).status()
        ).toBe(201)
      }
      await team.as('hugo')
      for (const title of ['Hugo — Lyon fair', 'Hugo — Lille fair', 'Hugo — pricing']) {
        const made = await request.post('/api/tables/notes/records', {
          data: { fields: { title } },
        })
        const id = String(((await made.json()) as { id: string | number }).id)
        expect(
          (
            await request.post(`/api/tables/notes/records/${id}/shares`, {
              data: { email: CLARA.email, level: 'view', notify: false },
            })
          ).status()
        ).toBe(201)
      }
      await team.as('clara')
      const titles = async (query: string) =>
        (
          (await (await request.get(`/api/tables/notes/records?${query}`)).json()) as {
            records: ReadonlyArray<{ fields: { title?: string } }>
          }
        ).records.map((r) => String(r.fields.title))

      // WHEN: she filters on « fair »
      const fair = encodeURIComponent(
        JSON.stringify({ and: [{ field: 'title', operator: 'contains', value: 'fair' }] })
      )
      // THEN: only the matching lines come back, shared or hers
      expect((await titles(`filter=${fair}`)).toSorted()).toEqual([
        'Hugo — Lille fair',
        'Hugo — Lyon fair',
      ])

      // AND: a sort orders them all together
      expect(await titles('sort=title:asc')).toEqual([
        'Clara — booth sketch',
        'Clara — supplier list',
        'Hugo — Lille fair',
        'Hugo — Lyon fair',
        'Hugo — pricing',
      ])

      // AND: paging walks the one list, each record once
      const first = await titles('sort=title:asc&limit=2&offset=0')
      const second = await titles('sort=title:asc&limit=2&offset=2')
      const third = await titles('sort=title:asc&limit=2&offset=4')
      expect([...first, ...second, ...third]).toEqual([
        'Clara — booth sketch',
        'Clara — supplier list',
        'Hugo — Lille fair',
        'Hugo — Lyon fair',
        'Hugo — pricing',
      ])
    }
  )

  test(
    'APP-TABLES-SHARE-041: a formula over a field the recipient may not read is not shown to her, while a formula over fields she reads is',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: an admin-only margin value, a margin ratio computed from it, and Odile's share to Inès
      await startServerWithSchema(budgetsApp({ ...SHARING, marginFormula: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('odile')
      const fair = await createBudget(request, { ...SPRING_FAIR, margin_value: 1200 })
      expect(Number((await fieldsOf(await readBudget(request, fair)))['margin_ratio'])).toBe(0.25)
      await share(request, fair, { email: INES.email, level: 'view' })

      // WHEN: Inès reads the line
      await team.as('ines')
      const text = await (await readBudget(request, fair)).text()

      // THEN: neither the value nor the ratio derived from it reaches her
      expect(text).not.toContain('margin_ratio')
      expect(text).not.toContain('margin_value')
      expect(text).not.toContain('0.25')
      expect(text).toContain('Spring fair 2027')
    }
  )

  test(
    'APP-TABLES-SHARE-042: a recipient reads the record exactly as a person whose own role reads just the fields she is given',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: Hugo shares the spring fair with Inès; Clara is made an auditor, whose role reads the same fields
      await startServerWithSchema(budgetsApp({ ...SHARING, auditor: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('odile')
      await adminSetRole(team.ids.clara, 'auditor')
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'view' })

      // WHEN: Inès and Clara read it
      await team.as('ines')
      const hers = await (await readBudget(request, fair)).json()
      await team.as('clara')
      const auditors = await (await readBudget(request, fair)).json()

      // THEN: one answer, key for key and value for value
      expect(hers).toEqual(auditors)
    }
  )

  test(
    "APP-TABLES-SHARE-043: an admin reads each share entry whole: the recipient, the level and the end date are in the record's history and the activity log",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: Hugo shares the spring fair with Inès until a date
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      const until = inDays(30)
      await share(request, fair, { email: INES.email, level: 'comment', expiresAt: until })

      // WHEN: Odile reads the record's history and the activity log
      await team.as('odile')
      const history = await (
        await request.get(`/api/tables/budgets/records/${fair}/history`)
      ).text()
      const feed = await (await request.get('/api/activity?action=share')).text()

      // THEN: both hold the entry whole
      for (const text of [history, feed]) {
        expect(text).toContain(INES.email)
        expect(text).toContain('comment')
        expect(text).toContain(until.slice(0, 10))
      }
    }
  )

  test(
    'APP-TABLES-SHARE-044: on SQLite the bounds hold under concurrent requests as on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: the same app on SQLite, its own spawned server
      const groups = Array.from({ length: 30 }, (_, i) => `crew-${String(i + 1).padStart(2, '0')}`)
      await startServerWithSchema(budgetsApp({ ...SHARING, extraGroups: groups }), {
        mode: 'spawn',
        databaseEngine: 'sqlite',
      })
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('odile')
      const fair = await createBudget(request, SPRING_FAIR)

      // WHEN: one recipient is shared twice at once
      const twice = await Promise.all([
        postShare(request, fair, { email: INES.email, level: 'view' }),
        postShare(request, fair, { email: INES.email, level: 'view' }),
      ])

      // THEN: one made, one answered, the same share
      expect(twice.map((r) => r.status()).toSorted()).toEqual([200, 201])

      // WHEN: with 24 shares held, five groups race for the last place
      for (const group of groups.slice(0, 23)) {
        expect((await postShare(request, fair, { group, level: 'view' })).status()).toBe(201)
      }
      const racing = await Promise.all(
        groups.slice(23, 28).map((group) => postShare(request, fair, { group, level: 'view' }))
      )

      // THEN: one wins, four are refused, and the record holds 25
      expect(racing.map((r) => r.status()).toSorted()).toEqual([201, 409, 409, 409, 409])
      expect(await sharesOf(request, fair)).toHaveLength(25)
    }
  )

  test(
    'APP-TABLES-SHARE-045: a file of a shared record reaches the recipient neither in the answer nor as bytes, unless her own role reads its storage',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: a stand plan on the members' bucket and a photo on the built-in storage, and the line shared with Inès
      await startServerWithSchema(budgetsApp({ ...SHARING, plans: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const upload = await request.post('/api/buckets/plans/files', {
        multipart: {
          file: {
            name: 'lyon-stand-plan.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('Stand B12, 3 by 4 metres'),
          },
        },
      })
      expect(upload.status(), await upload.text()).toBeLessThan(300)
      const key = String(((await upload.json()) as { key: string }).key)
      const fair = await createBudget(request, { ...SPRING_FAIR, stand_plan: key })
      await executeQuery(`UPDATE budgets SET stand_photo = $1 WHERE id = $2`, [
        JSON.stringify({
          key: 'photos/lyon-stand.jpg',
          name: 'lyon-stand.jpg',
          size: 2048,
          mimeType: 'image/jpeg',
        }),
        Number(fair),
      ])
      await share(request, fair, { email: INES.email, level: 'edit' })
      const fileUrl = `/api/buckets/plans/files/${encodeURIComponent(key)}`
      expect((await request.get(fileUrl)).status()).toBe(200)

      // WHEN: Inès reads the line, then asks for the plan's bytes; Raphaël asks too
      await team.as('ines')
      const text = await (await readBudget(request, fair)).text()
      const hers = await bytesOf(request.get(fileUrl))
      await team.as('raphael')
      const his = await bytesOf(request.get(fileUrl))

      // THEN: neither file is in her answer, and the bytes answer her as they answer Raphaël
      expect(text).not.toContain('stand_plan')
      expect(text).not.toContain('lyon-stand')
      expect(hers).toEqual(his)
      expect(hers.text).not.toContain('Stand B12')
    }
  )

  test(
    "APP-TABLES-SHARE-046: the roads outside the table routes never consult a share: the page's markup, search, presence, an MCP list tool and an agent answer a recipient as they answer a person with no share",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      ai,
      mcpClient,
      createApiKey,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: an app with MCP on, API keys for its clients and a viewer-role agent, and the spring fair shared with Inès
      await startServerWithSchema(budgetsApp({ ...SHARING, aiClients: true }), {
        mode: 'spawn',
        env: { MCP_ENABLED: 'true' },
      })
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      await share(request, fair, { email: INES.email, level: 'edit' })
      expect(OUTSIDE_SHARE_DOORS.map((d) => d.door)).toHaveLength(6)
      await ai.seedResponse('read', 'Reading budget lines.')

      const knockOutside = async (who: 'ines' | 'raphael') => {
        await team.as(who)
        const markup = await (await request.get('/budgets')).text()
        const search = await bytesOf(request.get('/api/command-search?q=Spring'))
        const presence = await bytesOf(request.get('/api/realtime/presence?table=budgets'))
        const agent = await request.post('/api/agents/budget-helper/execute', {
          data: { action: 'record.read', table: 'budgets', recordId: fair },
        })
        const key = await createApiKey({ name: `mcp-${who}` })
        await mcpClient.connect('http', asApiKey(key.key))
        const tools = JSON.stringify(await mcpClient.listTools())
        const listTool = /"name":"([a-z0-9_-]*budgets_list)"/.exec(tools)?.[1]
        const mcp =
          listTool === undefined
            ? 'no list tool'
            : JSON.stringify(await mcpClient.callToolRaw(listTool, {}))
        return {
          markup,
          search,
          presence,
          agent: { status: agent.status(), text: await agent.text() },
          mcp,
        }
      }

      // WHEN: Inès, then Raphaël, use every outside road
      const hers = await knockOutside('ines')
      const his = await knockOutside('raphael')

      // THEN: the page's markup holds nothing of the line, and every other road answers her as it answers him
      expect(hers.markup).not.toContain('EV-12')
      expect(hers.markup).not.toContain('4800')
      expect(hers.search).toEqual(his.search)
      expect(hers.presence).toEqual(his.presence)
      expect(hers.agent.status).toBe(his.agent.status)
      expect(hers.agent.text).not.toContain('Spring fair 2027')
      expect(hers.mcp).not.toContain('Spring fair 2027')
      expect(hers.mcp.replaceAll(/"id":"?[^",}]*"?/g, '')).toBe(
        his.mcp.replaceAll(/"id":"?[^",}]*"?/g, '')
      )
    }
  )

  test(
    'APP-TABLES-SHARE-047: a list tells the recipient nothing a share hides: a shared record is left out of a filter, search or sort on a hidden field and out of figures and groups, the total with it, and a record read through a share carries no unread count and no embedded related records',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: Odile writes the auditor's note on the spring fair; Hugo, who does not read the note, shares the line with Inès, whose own role reads notes
      await startServerWithSchema(budgetsApp(SHARING))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('odile')
      const fair = await createBudget(request, SPRING_FAIR_AUDITED)
      await team.as('hugo')
      await share(request, fair, { email: INES.email, level: 'view' })
      await team.as('ines')
      const listing = async (query: string) => {
        const listed = await request.get(`/api/tables/budgets/records?${query}`)
        expect(listed.status(), `${query}: ${await listed.text()}`).toBe(200)
        const body = (await listed.json()) as {
          records?: ReadonlyArray<{ fields: { title?: string } }>
          pagination?: { total: number }
        }
        return {
          titles: (body.records ?? []).map((r) => String(r.fields.title)),
          total: body.pagination?.total,
          text: JSON.stringify(body),
        }
      }

      // WHEN (control): she filters, searches and sorts on the title the share shows
      // THEN: the spring fair is listed, and counted
      for (const query of [filter('title', 'contains', 'Spring'), 'q=Spring', 'sort=title:asc']) {
        const answer = await listing(query)
        expect(answer.titles, query).toEqual(['Spring fair 2027'])
        expect(answer.total, query).toBe(1)
      }

      // WHEN: she filters, searches or sorts on the auditor's note, which the share hides
      // THEN: the spring fair is not listed, and not counted
      for (const query of [
        filter('auditor_note', 'equals', 'Check the stand invoice'),
        filter('auditor_note', 'isNotEmpty'),
        filter('auditor_note', 'isEmpty'),
        'q=invoice',
        'sort=auditor_note:asc',
      ]) {
        const answer = await listing(query)
        expect(answer.titles, query).toEqual([])
        expect(answer.total, query).toBe(0)
      }

      // WHEN: she asks for figures or groups, even over fields the share shows
      // THEN: none is drawn from the spring fair
      for (const query of ['aggregate=amount:sum', 'groupBy=title']) {
        const answer = await listing(query)
        expect(answer.text, query).not.toContain('Spring fair 2027')
        expect(answer.text, query).not.toContain('4800')
      }

      // GIVEN: a studio chat whose channels carry each reader's unread count; Hugo shares the Lyon channel with Clara, a reviewer whose own role reads messages but not channels
      await startServerWithSchema(channelsApp(), { freshDatabase: true })
      const chat = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await chat.as('odile')
      const topic = await request.post('/api/tables/topics/records', {
        data: { fields: { name: 'Stands' } },
      })
      expect(topic.status(), await topic.text()).toBe(201)
      const stands = Number(((await topic.json()) as { id: string | number }).id)
      const channel = await request.post('/api/tables/channels/records', {
        data: { fields: { name: 'Lyon fair', topic: stands } },
      })
      expect(channel.status(), await channel.text()).toBe(201)
      const lyon = String(((await channel.json()) as { id: string | number }).id)
      const posted = await request.post('/api/tables/messages/records', {
        data: { fields: { body: 'Stand plan is in.', channel: Number(lyon), topic: stands } },
      })
      expect(posted.status(), await posted.text()).toBe(201)
      const plan = String(((await posted.json()) as { id: string | number }).id)
      await chat.as('hugo')
      const hugoSees = await fieldsOf(await request.get(`/api/tables/channels/records/${lyon}`))
      // (control) Hugo, whose role reads the channel, carries his count
      expect(hugoSees['unreadCount']).toBe(1)
      const made = await request.post(`/api/tables/channels/records/${lyon}/shares`, {
        data: { email: CLARA.email, level: 'view', notify: false },
      })
      expect(made.status(), await made.text()).toBe(201)

      // WHEN: Clara reads and lists the channel
      await chat.as('clara')
      const clarasView = await fieldsOf(await request.get(`/api/tables/channels/records/${lyon}`))
      const listed = await request.get('/api/tables/channels/records')
      expect(listed.status()).toBe(200)

      // THEN: she reads its name, and no unread count on either answer
      expect(clarasView['name']).toBe('Lyon fair')
      expect(clarasView).not.toHaveProperty('unreadCount')
      const listedText = await listed.text()
      expect(listedText).toContain('Lyon fair')
      expect(listedText).not.toContain('unreadCount')

      // WHEN: Hugo, then Clara, read the channel with its topic embedded, and Clara a message of it
      await chat.as('hugo')
      const hugosChannel = (await (
        await request.get(`/api/tables/channels/records/${lyon}?expand=topic`)
      ).json()) as Record<string, unknown>
      await chat.as('clara')
      const herChannel = await request.get(`/api/tables/channels/records/${lyon}?expand=topic`)
      const herChannels = await request.get('/api/tables/channels/records?expand=topic')
      const herMessage = (await (
        await request.get(`/api/tables/messages/records/${plan}?expand=topic`)
      ).json()) as Record<string, unknown>

      // THEN: Hugo's channel embeds its topic (control), hers through the share embeds nothing on the read or the list, and her own message embeds it
      expect(hugosChannel).toHaveProperty(['_expanded', 'topic', 'fields', 'name'], 'Stands')
      expect(herChannel.status()).toBe(200)
      const herChannelBody = (await herChannel.json()) as Record<string, unknown>
      expect(herChannelBody).toHaveProperty(['fields', 'name'], 'Lyon fair')
      expect(herChannelBody).not.toHaveProperty('_expanded')
      expect(herChannels.status()).toBe(200)
      expect(await herChannels.text()).not.toContain('_expanded')
      expect(herMessage).toHaveProperty(['_expanded', 'topic', 'fields', 'name'], 'Stands')
    }
  )

  test(
    "APP-TABLES-SHARE-048: in this part a share reaches a page's table and record sheet only: a list, a board, a gallery and a calendar of the shared table show the recipient nothing of the shared record",
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      // GIVEN: a page drawing budgets as a list, a board, a gallery and a calendar; Hugo shares the spring fair, held today, with Inès
      await startServerWithSchema(budgetsApp({ ...SHARING, views: true }))
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })
      await team.as('hugo')
      const fair = await createBudget(request, {
        title: 'Spring fair 2027',
        amount: 4800,
        fair_date: new Date().toISOString().slice(0, 10),
        stage: 'planned',
      })
      await share(request, fair, { email: INES.email, level: 'view' })
      const fairOnPage = page.getByText('Spring fair 2027', { exact: true })

      // AND (control): Hugo, whose role reads the table, finds it in all four
      await page.goto('/budget-views')
      for (const island of VIEW_ISLANDS) await waitForIslandReady(page, `[data-island="${island}"]`)
      await expect.poll(() => fairOnPage.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4)

      // WHEN: Inès opens the same page
      await team.as('ines')
      await page.goto('/budget-views')
      await page.waitForLoadState('load')

      // THEN: the four are drawn closed on the server: no island mounts, and nothing shows the spring fair, in the page or in its markup
      await expect(page.locator('[data-island]')).toHaveCount(0)
      await expect(fairOnPage).toHaveCount(0)
      expect(await page.content()).not.toContain('Spring fair 2027')
    }
  )

  test(
    'APP-TABLES-SHARE-049: a record shared with a colleague is still shared after its table is renamed in the config under the id its author wrote, and she still may not read a record nobody shared with her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      adminSetRole,
    }) => {
      // GIVEN: Hugo's spring fair line shared with Inès at view level, and a
      // winter catalogue line he kept to himself
      await startServerWithSchema(budgetsApp(SHARING))
      await makeTeam({
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        adminSetRole,
      })
      const fair = await createBudget(request, SPRING_FAIR)
      const catalogue = await createBudget(request, {
        title: 'Winter catalogue 2027',
        amount: 2100,
      })
      await share(request, fair, { email: INES.email, level: 'view' })

      // WHEN: the studio renames its table `expenses`, under the id 1 it wrote,
      // and the app starts again on the same database (its pages, which name
      // the table, are left out of this run)
      const { pages: _pages, ...renamed } = budgetsApp(SHARING)
      await startServerWithSchema({
        ...renamed,
        tables: (renamed.tables ?? []).map((table) =>
          table.id === 1 ? { ...table, name: 'expenses' } : table
        ),
      })

      // THEN: Inès still reads the spring fair, under the new name
      await as({ signIn }, INES)
      const read = await request.get(`/api/tables/expenses/records/${fair}`)
      expect(read.status(), await read.text()).toBe(200)
      expect((await fieldsOf(read))['title']).toBe('Spring fair 2027')

      // AND: she lists it and nothing else, and finds it among her shares, named by its new table
      const listed = await request.get('/api/tables/expenses/records')
      expect(listed.status()).toBe(200)
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ fields: { title?: string } }>
      }
      expect(records.map((record) => record.fields.title)).toEqual(['Spring fair 2027'])
      const received = decodeOrThrow(receivedRecordShareListResponseSchema)(
        await (await request.get('/api/shares')).json()
      ).shares
      expect(received.map((s) => [s.table, s.recordId])).toEqual([['expenses', fair]])

      // AND: the line nobody shared with her still answers 404
      expect((await request.get(`/api/tables/expenses/records/${catalogue}`)).status()).toBe(404)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-TABLES-SHARE-REGRESSION: a team shares a budget, works on it at each level, and the access ends with the share, the sharer role and the record',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      ai,
      mcpClient,
      createApiKey,
      page,
      request,
      startServerWithSchema,
      executeQuery,
      mailpit,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
      signIn,
    }) => {
      // GIVEN: eleven boots in all (plus the three refused at load, last):
      // A = sharing on, with the 26 extra groups the bounds need; B = sharing
      // off on the same data; A again; C = reviewers may not comment; then,
      // each on a fresh database, D = the projects app with the studio chat, E = masks, an
      // admin-only note and admin-only suppliers, F = moderated comments,
      // G = the private notes app, H = spawned with MCP on for the outside
      // roads; then I = the budgets on a fresh database, and I again with its
      // table renamed under its id. Boot E also carries the margin formula and the plans bucket; its crews and Noé and Lou serve the
      // bounds and the chain; Inès is erased last there. Each person signs in ONCE per
      // database: the session is kept and handed back on every switch.
      const groups = Array.from(
        { length: 26 },
        (_, i) => `studio-${String(i + 1).padStart(2, '0')}`
      )
      const sharingOn = budgetsApp({
        ...SHARING,
        extraGroups: groups,
        auditor: true,
        sheetShare: true,
      })
      const ines = { ...INES, email: mailpit.email('ines') }
      const inesF = { ...INES, email: mailpit.email('ines-f') }
      const raphael = { ...RAPHAEL, email: mailpit.email('raphael') }
      const clara = { ...CLARA, email: mailpit.email('clara') }
      await startServerWithSchema(sharingOn)
      const sessions = keptSessions(page)
      // The team of each later boot on a fresh database, signed in once there
      let crew: Awaited<ReturnType<typeof keptTeam>>
      const { user: odile } = await createAuthenticatedAdmin(ODILE)
      await sessions.keep('odile')
      const { user: hugo } = await createAuthenticatedMember(HUGO)
      await sessions.keep('hugo')
      const { user: inesUser } = await createAuthenticatedViewer(ines)
      await sessions.keep('ines')
      const { user: raphaelUser } = await createAuthenticatedViewer(raphael)
      await sessions.keep('raphael')
      const { user: claraUser } = await createAuthenticatedMember(clara)
      await sessions.keep('clara')
      await sessions.use('odile')
      await adminSetRole(claraUser.id, 'reviewer')
      await sessions.use('hugo')
      const fair = await createBudget(request, SPRING_FAIR)
      let inesShare = ''

      await test.step('APP-TABLES-SHARE-001: a view share lets the recipient read and list the one record', async () => {
        inesShare = await share(request, fair, { email: ines.email, level: 'view' })
        await sessions.use('ines')
        expect(await listedTitles(request)).toEqual(['Spring fair 2027'])
        expect(await receivedRecordIds(request)).toEqual([fair])
      })

      await test.step('APP-TABLES-SHARE-004: she reads only the fields both may read', async () => {
        const seen = await fieldsOf(await readBudget(request, fair))
        expect(seen).not.toHaveProperty('cost_centre')
        expect(seen).not.toHaveProperty('auditor_note')
      })

      await test.step('APP-TABLES-SHARE-042: a recipient reads the record exactly as a person whose own role reads just the fields she is given', async () => {
        const hers = await (await readBudget(request, fair)).json()
        await sessions.use('odile')
        await adminSetRole(claraUser.id, 'auditor')
        await sessions.use('clara')
        const auditors = await (await readBudget(request, fair)).json()
        expect(hers).toEqual(auditors)
        await sessions.use('odile')
        await adminSetRole(claraUser.id, 'reviewer')
      })

      await test.step("APP-TABLES-SHARE-037: a recipient sees the shared record in the app's own pages: the page's table lists it beside nothing else, and its sheet opens on it with the level she holds", async () => {
        await sessions.use('hugo')
        await createBudget(request, { title: 'Winter catalogue 2027', amount: 2100 })
        await sessions.use('ines')
        await page.goto('/budgets')
        await waitForIslandReady(page, '[data-island="table"]')
        const line = page.getByRole('gridcell', { name: 'Spring fair 2027', exact: true })
        await expect(line).toBeVisible()
        await expect(
          page.getByRole('gridcell', { name: 'Winter catalogue 2027', exact: true })
        ).toHaveCount(0)
        await line.click()
        const sheet = page.getByRole('dialog', { name: 'Spring fair 2027' })
        await expect(sheet.getByText('Shared with you · Can view')).toBeVisible()
        await expect(sheet.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
        await expect(sheet.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
        await sessions.use('raphael')
        await page.goto('/budgets')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(
          page.getByRole('gridcell', { name: 'Spring fair 2027', exact: true })
        ).toHaveCount(0)
      })

      await test.step("APP-TABLES-SHARE-039: a recipient who may not list a record's shares never meets another recipient's name or address anywhere on the page", async () => {
        await sessions.use('hugo')
        const autumn = await createBudget(request, { title: 'Autumn fair 2027', amount: 1800 })
        const autumnShares = [
          await share(request, autumn, { email: ines.email, level: 'edit' }),
          await share(request, autumn, { email: raphael.email, level: 'view' }),
        ]
        await sessions.use('ines')
        const sheet = await openBudgetSheet(page, 'Autumn fair 2027')
        await expect(sheet.getByText('Shared with you · Can edit')).toBeVisible()
        // At edit her sheet offers Save (037: the sheet opens at the level she holds)
        await expect(sheet.getByRole('button', { name: 'Save', exact: true })).toBeVisible()
        await expect(sheet.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
        const html = await page.content()
        expect(html).not.toContain(raphael.email)
        expect(html).not.toContain(raphael.name)
        // The autumn line's shares end here, so the later steps count Spring fair's alone
        await sessions.use('hugo')
        for (const id of autumnShares) {
          expect((await removeShare(request, autumn, id)).status()).toBe(204)
        }
      })

      await test.step('APP-TABLES-SHARE-022: a recipient at edit level whose share is removed while the record is open cannot save it, is told so, and the record keeps its values', async () => {
        await sessions.use('hugo')
        const summer = await createBudget(request, { title: 'Summer fair 2027', amount: 900 })
        const summerShare = await share(request, summer, {
          email: ines.email,
          level: 'edit',
          notify: false,
        })
        await sessions.use('ines')
        const sheet = await openBudgetSheet(page, 'Summer fair 2027')
        await sheet.getByRole('textbox', { name: /title/i }).fill('Summer fair 2027 — cancelled')
        // The share is removed meanwhile, straight in the store, as another person's removal lands
        await executeQuery('DELETE FROM system.record_shares WHERE id = $1', [summerShare])
        await sheet.getByRole('button', { name: 'Save', exact: true }).click()
        await expect(page.getByText('You no longer have access to this record.')).toBeVisible()
        const stored = await executeQuery('SELECT title FROM budgets WHERE id = $1', [
          Number(summer),
        ])
        expect(stored.rows[0]?.['title']).toBe('Summer fair 2027')
      })

      let harbour = ''

      await test.step('APP-TABLES-SHARE-020: the sheet draws Share for a reader who may share, whose dialog offers the levels she may give and shares, lists and removes a person', async () => {
        await sessions.use('hugo')
        harbour = await createBudget(request, { title: 'Harbour fair 2027', amount: 1300 })
        const sheet = await openBudgetSheet(page, 'Harbour fair 2027')
        await sheet.getByRole('button', { name: 'Share', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Share “Harbour fair 2027”' })
        await expect(dialog.getByText('Not shared with anyone yet.')).toBeVisible()
        const access = dialog.getByLabel('Access', { exact: true })
        await expect(access.getByRole('option')).toHaveText([
          'Can view',
          'Can comment',
          'Can edit',
          'Full access',
        ])
        await dialog.getByLabel('Email address').fill(ines.email)
        await access.selectOption({ label: 'Can comment' })
        await dialog.getByRole('button', { name: 'Share', exact: true }).click()
        await expect(page.getByText(`Shared with ${INES.name}.`)).toBeVisible()
        const row = dialog
          .getByRole('list', { name: 'People with access' })
          .getByRole('listitem')
          .filter({ hasText: INES.name })
        await expect(row).toContainText(ines.email)
        await expect(row.getByRole('combobox')).toHaveValue('comment')
        await expect(row.getByRole('combobox')).toBeEnabled()
        await row.getByRole('button', { name: 'Remove' }).click()
        await expect(page.getByText('Access removed.')).toBeVisible()
        await expect(dialog.getByText('Not shared with anyone yet.')).toBeVisible()
      })

      await test.step('APP-TABLES-SHARE-021: the share dialog fits 375 px without sideways scrolling, and works from the keyboard', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 375, height: 812 })
        const sheet = await openBudgetSheet(page, 'Harbour fair 2027')
        const shareButton = sheet.getByRole('button', { name: 'Share', exact: true })
        await shareButton.click()
        const dialog = page.getByRole('dialog', { name: 'Share “Harbour fair 2027”' })
        await expect(dialog).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          375
        )
        const box = await dialog.boundingBox()
        expect(box?.x).toBeGreaterThanOrEqual(16)
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(359)
        await dialog.getByLabel('Email address').focus()
        await page.keyboard.press('Tab')
        await expect(dialog.getByLabel('Access', { exact: true })).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(dialog.getByLabel('Until (optional)')).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(dialog.getByRole('button', { name: 'Share', exact: true })).toBeFocused()
        await dialog.getByLabel('Email address').fill(ines.email)
        await dialog.getByLabel('Email address').press('Enter')
        await expect(page.getByText(`Shared with ${INES.name}.`)).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(shareButton).toBeFocused()
        if (viewport !== null) await page.setViewportSize(viewport)
        // The harbour line's share ends here, so the later steps count Spring fair's alone
        const listed = (await (await request.get(sharesPath(harbour))).json()) as {
          shares: ReadonlyArray<{ id: string }>
        }
        for (const made of listed.shares) {
          expect((await removeShare(request, harbour, made.id)).status()).toBe(204)
        }
      })

      await test.step('APP-TABLES-SHARE-038: a sharer who loses access while the Share dialog is open is told so when she shares, and nothing is stored; a recipient who removes her own share there is told she no longer has access', async () => {
        const sheet = await openBudgetSheet(page, 'Harbour fair 2027')
        await sheet.getByRole('button', { name: 'Share', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Share “Harbour fair 2027”' })
        await expect(dialog).toBeVisible()
        await executeQuery('UPDATE auth.user SET role = $1 WHERE id = $2', ['viewer', hugo.id])
        await dialog.getByLabel('Email address').fill(ines.email)
        await dialog.getByRole('button', { name: 'Share', exact: true }).click()
        await expect(dialog.getByText('You no longer have access to this record.')).toBeVisible()
        const stored = await executeQuery(
          'SELECT id FROM system.record_shares WHERE record_id = $1',
          [harbour]
        )
        expect(stored.rows).toHaveLength(0)
        await executeQuery('UPDATE auth.user SET role = $1 WHERE id = $2', ['member', hugo.id])
        await sessions.use('odile')
        await share(request, harbour, { email: ines.email, level: 'full', notify: false })
        await sessions.use('ines')
        const hers = await openBudgetSheet(page, 'Harbour fair 2027')
        await hers.getByRole('button', { name: 'Share', exact: true }).click()
        const herDialog = page.getByRole('dialog', { name: 'Share “Harbour fair 2027”' })
        const own = herDialog
          .getByRole('list', { name: 'People with access' })
          .getByRole('listitem')
          .filter({ hasText: INES.name })
        await expect(own.getByRole('combobox', { name: `Access for ${INES.name}` })).toHaveValue(
          'full'
        )
        await own.getByRole('button', { name: 'Remove' }).click()
        await expect(herDialog).toBeHidden()
        await expect(hers.getByText('You no longer have access to this record.')).toBeVisible()
        expect((await readBudget(request, harbour)).status()).toBe(404)
      })

      const listing = async (query: string) => {
        const listed = await request.get(`/api/tables/budgets/records?${query}`)
        expect(listed.status(), `${query}: ${await listed.text()}`).toBe(200)
        const body = (await listed.json()) as {
          records?: ReadonlyArray<{ fields: { title?: string } }>
          pagination?: { total: number }
        }
        return {
          titles: (body.records ?? []).map((r) => String(r.fields.title)),
          total: body.pagination?.total,
          text: JSON.stringify(body),
        }
      }

      await test.step('APP-TABLES-SHARE-047: a list tells the recipient nothing a share hides: a shared record is left out of a filter, search or sort on a hidden field and out of figures and groups, the total with it', async () => {
        // Odile writes the auditor's note, which Inès's own role reads and Hugo's does not
        await sessions.use('odile')
        const noted = await request.patch(`/api/tables/budgets/records/${fair}`, {
          data: { fields: { auditor_note: SPRING_FAIR_AUDITED.auditor_note } },
        })
        expect(noted.status(), await noted.text()).toBe(200)
        await sessions.use('ines')
        for (const query of [filter('title', 'contains', 'Spring'), 'q=Spring', 'sort=title:asc']) {
          const answer = await listing(query)
          expect(answer.titles, query).toEqual(['Spring fair 2027'])
          expect(answer.total, query).toBe(1)
        }
        for (const query of [
          filter('auditor_note', 'equals', 'Check the stand invoice'),
          filter('auditor_note', 'isNotEmpty'),
          filter('auditor_note', 'isEmpty'),
          'q=invoice',
          'sort=auditor_note:asc',
        ]) {
          const answer = await listing(query)
          expect(answer.titles, query).toEqual([])
          expect(answer.total, query).toBe(0)
        }
        for (const query of ['aggregate=amount:sum', 'groupBy=title']) {
          const answer = await listing(query)
          expect(answer.text, query).not.toContain('Spring fair 2027')
          expect(answer.text, query).not.toContain('4800')
        }
        // The note ends here, so the later steps read the line as before
        await sessions.use('odile')
        const cleared = await request.patch(`/api/tables/budgets/records/${fair}`, {
          data: { fields: { auditor_note: null } },
        })
        expect(cleared.status(), await cleared.text()).toBe(200)
      })

      await test.step("APP-TABLES-SHARE-043: an admin reads each share entry whole: the recipient, the level and the end date are in the record's history and the activity log", async () => {
        await sessions.use('hugo')
        const until = inDays(30)
        const changed = await postShare(request, fair, {
          email: ines.email,
          level: 'comment',
          expiresAt: until,
        })
        expect(changed.status()).toBe(200)
        await sessions.use('odile')
        const history = await (
          await request.get(`/api/tables/budgets/records/${fair}/history`)
        ).text()
        const feed = await (await request.get('/api/activity?action=share')).text()
        for (const text of [history, feed]) {
          expect(text).toContain(ines.email)
          expect(text).toContain('comment')
          expect(text).toContain(until.slice(0, 10))
        }
      })

      await test.step('APP-TABLES-SHARE-008: sharing her again changes the one share', async () => {
        await sessions.use('hugo')
        const again = await postShare(request, fair, { email: ines.email, level: 'edit' })
        expect(again.status()).toBe(200)
        expect(decodeOrThrow(recordShareResponseSchema)(await again.json()).share.id).toBe(
          inesShare
        )
      })

      await test.step('APP-TABLES-SHARE-006: at edit level she changes the title', async () => {
        await sessions.use('ines')
        const renamed = await request.patch(`/api/tables/budgets/records/${fair}`, {
          data: { fields: { title: 'Spring fair 2027 — Lyon' } },
        })
        expect(renamed.status()).toBe(200)
      })

      await test.step('APP-TABLES-SHARE-011: the share follows the sharer role', async () => {
        await sessions.use('odile')
        await adminSetRole(hugo.id, 'viewer')
        await sessions.use('ines')
        expect((await readBudget(request, fair)).status()).toBe(404)
        await sessions.use('odile')
        await adminSetRole(hugo.id, 'member')
        await sessions.use('ines')
        expect((await readBudget(request, fair)).status()).toBe(200)
      })

      await test.step('APP-TABLES-SHARE-013: the share follows the record into the trash and back', async () => {
        await sessions.use('hugo')
        expect((await request.delete(`/api/tables/budgets/records/${fair}`)).status()).toBe(204)
        await sessions.use('ines')
        expect((await readBudget(request, fair)).status()).toBe(404)
        await sessions.use('hugo')
        expect((await request.post(`/api/tables/budgets/records/${fair}/restore`)).status()).toBe(
          200
        )
        await sessions.use('ines')
        expect((await readBudget(request, fair)).status()).toBe(200)
      })

      await test.step('APP-TABLES-SHARE-010: the recipient leaves, and the row is gone', async () => {
        expect((await removeShare(request, fair, inesShare)).status()).toBe(204)
        expect((await readBudget(request, fair)).status()).toBe(404)
        const rows = await executeQuery('SELECT id FROM system.record_shares')
        expect(rows.rows).toHaveLength(0)
      })

      await test.step('APP-TABLES-SHARE-005: a level above the sharer access is refused', async () => {
        await sessions.use('clara')
        const tooHigh = await postShare(request, fair, { email: ines.email, level: 'edit' })
        expect(tooHigh.status()).toBe(400)
        expect(await tooHigh.json()).toMatchObject({
          error: 'share_level_too_high',
          message: 'You can only give the access you have.',
        })
        expect(
          await errorCode(await postShare(request, fair, { email: ines.email, level: 'full' }))
        ).toBe('share_level_too_high')
        expect(
          (await postShare(request, fair, { email: raphael.email, level: 'comment' })).status()
        ).toBe(201)
      })

      const catalogue =
        await test.step('APP-TABLES-SHARE-007: full access shares further and removes shares', async () => {
          await sessions.use('hugo')
          const id = await createBudget(request, { title: 'Winter catalogue 2027', amount: 2100 })
          await share(request, id, { email: ines.email, level: 'full' })
          await sessions.use('ines')
          const raphaelShare = await share(request, id, { email: raphael.email, level: 'view' })
          const listed = decodeOrThrow(recordShareListResponseSchema)(
            await (await request.get(sharesPath(id))).json()
          )
          expect(listed.canShare).toBe(true)
          expect(listed.shares).toHaveLength(2)
          await sessions.use('raphael')
          expect((await readBudget(request, id)).status()).toBe(200)
          expect((await request.get(sharesPath(id))).status()).toBe(404)
          expect(
            (await postShare(request, id, { email: clara.email, level: 'view' })).status()
          ).toBe(404)
          await sessions.use('ines')
          expect((await removeShare(request, id, raphaelShare)).status()).toBe(204)
          await sessions.use('raphael')
          expect((await readBudget(request, id)).status()).toBe(404)
          return id
        })

      await test.step('APP-TABLES-SHARE-009: an end date out of bounds is refused, and a past one ends the share', async () => {
        await sessions.use('hugo')
        for (const expiresAt of [inDays(-1), inDays(400)]) {
          const refused = await postShare(request, fair, {
            email: ines.email,
            level: 'view',
            expiresAt,
          })
          expect(await refused.json()).toMatchObject({
            error: 'share_expiry_invalid',
            message: 'Choose an end date after today and within a year.',
          })
        }
        const shareId = await share(request, fair, {
          email: ines.email,
          level: 'view',
          expiresAt: inDays(7),
        })
        await sessions.use('ines')
        expect((await readBudget(request, fair)).status()).toBe(200)
        await executeQuery(
          "UPDATE system.record_shares SET expires_at = now() - interval '1 minute' WHERE id = $1",
          [shareId]
        )
        expect((await readBudget(request, fair)).status()).toBe(404)
        expect(await receivedRecordIds(request)).not.toContain(fair)
      })

      await test.step('APP-TABLES-SHARE-015: a group share reaches its members as they are', async () => {
        await sessions.use('hugo')
        const studio = await createBudget(request, { title: 'Studio rent Q1', amount: 5400 })
        await sessions.use('odile')
        const finance = await groupId(request, 'finance')
        await request.post('/api/auth/organization/add-team-member', {
          data: { teamId: finance, userId: inesUser.id },
        })
        await sessions.use('hugo')
        await share(request, studio, { group: 'finance', level: 'comment' })
        await sessions.use('ines')
        expect((await readBudget(request, studio)).status()).toBe(200)
        const commented = await request.post(`/api/tables/budgets/records/${studio}/comments`, {
          data: { content: 'Finance has seen it.' },
        })
        expect(commented.status()).toBe(201)
        await sessions.use('raphael')
        expect((await readBudget(request, studio)).status()).toBe(404)
        await sessions.use('odile')
        await request.post('/api/auth/organization/remove-team-member', {
          data: { teamId: finance, userId: inesUser.id },
        })
        await sessions.use('ines')
        expect((await readBudget(request, studio)).status()).toBe(404)
      })

      const notFoundBytes =
        await test.step('APP-TABLES-SHARE-016: every dead or forbidden answer is the same 404', async () => {
          await sessions.use('hugo')
          const answers = [
            await bytesOf(removeShare(request, fair, '00000000-0000-4000-8000-000000000000')),
            await bytesOf(request.get(sharesPath('987654'))),
            await bytesOf(readBudget(request, '987654')),
          ]
          await sessions.use('raphael')
          answers.push(await bytesOf(request.get(sharesPath(catalogue))))
          answers.push(await bytesOf(readBudget(request, catalogue)))
          for (const answer of answers) expect(answer.status).toBe(404)
          expect(new Set(answers.map((a) => a.text)).size).toBe(1)
          return answers[0]
        })

      await test.step('APP-TABLES-SHARE-017: unknown and own addresses are refused, and a record holds 25 shares', async () => {
        await sessions.use('hugo')
        const unknown = await postShare(request, fair, {
          email: 'nobody@atelier-nord.example',
          level: 'view',
        })
        expect(unknown.status()).toBe(400)
        expect(await unknown.json()).toMatchObject({
          error: 'share_recipient_unknown',
          message: 'No one in this app has that address.',
        })
        expect(
          await errorCode(await postShare(request, fair, { email: HUGO.email, level: 'view' }))
        ).toBe('share_recipient_self')
        // The 25 come from Odile, so no one person's hourly ceiling is spent here
        await sessions.use('odile')
        const line = await createBudget(request, { title: 'Open studios 2027', amount: 900 })
        for (const group of groups.slice(0, 25)) {
          expect((await postShare(request, line, { group, level: 'view' })).status(), group).toBe(
            201
          )
        }
        const over = await postShare(request, line, { group: groups[25] as string, level: 'view' })
        expect(over.status()).toBe(409)
        expect(await errorCode(over)).toBe('share_limit_reached')
      })

      const audited =
        await test.step('APP-TABLES-SHARE-018: each share made, changed and removed is in the record activity', async () => {
          await sessions.use('hugo')
          const id = await createBudget(request, { title: 'Audit line', amount: 10 })
          const shareId = await share(request, id, { email: ines.email, level: 'view' })
          await postShare(request, id, { email: ines.email, level: 'edit' })
          await sessions.use('odile')
          expect((await removeShare(request, id, shareId)).status()).toBe(204)
          const entries = await executeQuery(
            `SELECT action, user_id FROM system.activity_logs
            WHERE table_name = 'budgets' AND record_id = $1 AND action IN ('share', 'unshare')
            ORDER BY created_at, id`,
            [id]
          )
          expect(entries.rows.map((row) => [row['action'], row['user_id']])).toEqual([
            ['share', hugo.id],
            ['share', hugo.id],
            ['unshare', odile.id],
          ])
          return id
        })

      await test.step('APP-TABLES-SHARE-019: a person shared with receives one mail, and none without notifying', async () => {
        await sessions.use('hugo')
        const made = await request.post(sharesPath(audited), {
          data: { email: ines.email, level: 'comment', page: '/budgets' },
        })
        expect(made.status()).toBe(201)
        const mail = await mailTo(mailpit, ines.email, 'Hugo Lambert shared “Audit line” with you')
        expect(mail.Text).toContain(
          'Hugo Lambert gave you access to “Audit line” in atelier-budgets: Can comment.'
        )
        expect(mail.Text).toMatch(
          new RegExp(`Open it: https?://[^\\s]+/budgets\\?record=${audited}`)
        )
        await postShare(request, audited, { email: raphael.email, level: 'view', notify: false })
        await request.post(sharesPath(audited), { data: { email: clara.email, level: 'view' } })
        await mailTo(mailpit, clara.email, 'Hugo Lambert shared “Audit line” with you')
        expect(await mailpit.searchMessages(`to:${raphael.email}`)).toHaveLength(0)
      })

      await test.step('APP-TABLES-SHARE-023: a share never opens the table export', async () => {
        expect((await request.get('/api/tables/budgets/export')).status()).toBe(200)
        await sessions.use('ines')
        expect((await readBudget(request, audited)).status()).toBe(200)
        expect((await request.get('/api/tables/budgets/export')).status()).toBe(404)
      })

      await test.step('APP-TABLES-SHARE-014 and APP-TABLES-SHARE-002: with sharing off every share stops and every shares route answers 404, and turning it back on starts with none', async () => {
        // Boot B: the same data, sharing off
        await startServerWithSchema(budgetsApp({ extraGroups: groups }))
        await sessions.use('ines')
        expect((await readBudget(request, audited)).status()).toBe(404)
        expect(await receivedRecordIds(request)).toEqual([])
        for (const person of ['hugo', 'odile'] as const) {
          await sessions.use(person)
          expect(
            (await postShare(request, fair, { email: ines.email, level: 'view' })).status()
          ).toBe(404)
          expect(await bytesOf(request.get(sharesPath(audited)))).toEqual(notFoundBytes)
        }
        // Boot A again: the shares are gone
        await startServerWithSchema(sharingOn)
        await sessions.use('hugo')
        expect(await sharesOf(request, audited)).toEqual([])
      })

      await test.step('APP-TABLES-SHARE-012: deleting an account deletes the shares it made and received', async () => {
        await share(request, audited, { email: ines.email, level: 'view' })
        await sessions.use('clara')
        await share(request, audited, { email: raphael.email, level: 'view' })
        await sessions.use('odile')
        for (const userId of [hugo.id, raphaelUser.id]) {
          expect(
            (await request.post('/api/auth/admin/remove-user', { data: { userId } })).status()
          ).toBe(200)
        }
        const left = await executeQuery(
          'SELECT count(*) AS n FROM system.record_shares WHERE shared_by = $1 OR recipient_user_id = $2',
          [hugo.id, raphaelUser.id]
        )
        expect(Number(left.rows[0]?.['n'])).toBe(0)
        await sessions.use('ines')
        expect((await readBudget(request, audited)).status()).toBe(404)
      })

      await test.step('APP-TABLES-SHARE-005 and APP-TABLES-SHARE-017: comment is refused to a sharer who may not comment, and past 30 shares in an hour a sharer waits', async () => {
        // Boot C: the same data, reviewers may not comment.
        await startServerWithSchema(
          budgetsApp({ ...SHARING, extraGroups: groups, reviewerComments: false, sheetShare: true })
        )
        await sessions.use('odile')
        const line = await createBudget(request, { title: 'Spring fair 2028', amount: 5100 })
        await share(request, line, { email: ines.email, level: 'view' })
        await sessions.use('clara')
        // APP-TABLES-SHARE-020: Clara, who may share but neither comment nor change the line, is offered view alone,
        // and may remove Odile's share to Inès but not change its level
        const claraSheet = await openBudgetSheet(page, 'Spring fair 2028')
        await claraSheet.getByRole('button', { name: 'Share', exact: true }).click()
        const claraDialog = page.getByRole('dialog', { name: 'Share “Spring fair 2028”' })
        await expect(
          claraDialog.getByLabel('Access', { exact: true }).getByRole('option')
        ).toHaveText(['Can view'])
        const odilesShare = claraDialog
          .getByRole('list', { name: 'People with access' })
          .getByRole('listitem')
          .filter({ hasText: INES.name })
        await expect(
          odilesShare.getByRole('combobox', { name: `Access for ${INES.name}` })
        ).toBeDisabled()
        await expect(odilesShare.getByRole('button', { name: 'Remove' })).toBeEnabled()
        expect(
          await errorCode(await postShare(request, line, { email: ines.email, level: 'comment' }))
        ).toBe('share_level_too_high')
        // Clara has stored two shares this hour (steps 005 and 012); a refused
        // one counts for nothing, so 28 more reach her ceiling of 30
        for (let i = 0; i < 28; i += 1) {
          const answered = await postShare(request, line, {
            group: 'finance',
            level: 'view',
            expiresAt: inDays(10 + i),
          })
          expect(answered.status(), `change ${i + 1}`).toBeLessThan(300)
        }
        const tooMany = await postShare(request, line, { group: 'finance', level: 'view' })
        expect(tooMany.status()).toBe(429)
        expect(Number(tooMany.headers()['retry-after'])).toBeGreaterThan(0)
      })

      await test.step("APP-TABLES-SHARE-035: a change through a share stays inside the sharer's row rule, and is recorded as the recipient's", async () => {
        // Boot D: the projects app, with the studio chat's channels and
        // messages beside it, on a fresh database; its sessions are its own
        const chatTables = (channelsApp().tables ?? []).map((table, i) => ({ ...table, id: i + 2 }))
        await startServerWithSchema(
          { ...projectsApp(), tables: [...(projectsApp().tables ?? []), ...chatTables] },
          { freshDatabase: true }
        )
        crew = await keptTeam(page, {
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          adminSetRole,
        })
        await crew.as('hugo')
        const made = await request.post('/api/tables/projects/records', {
          data: { fields: { title: 'Lyon stand', status: 'active' } },
        })
        const project = String(((await made.json()) as { id: string | number }).id)
        expect(
          (
            await request.post(`/api/tables/projects/records/${project}/shares`, {
              data: { email: INES.email, level: 'edit', notify: false },
            })
          ).status()
        ).toBe(201)
        await crew.as('ines')
        expect(
          (
            await request.patch(`/api/tables/projects/records/${project}`, {
              data: { fields: { status: 'archived' } },
            })
          ).status()
        ).toBe(404)
        expect(
          (
            await request.patch(`/api/tables/projects/records/${project}`, {
              data: { fields: { title: 'Lyon stand, final' } },
            })
          ).status()
        ).toBe(200)
        const after = await executeQuery('SELECT status, updated_by FROM projects WHERE id = $1', [
          Number(project),
        ])
        expect(after.rows[0]).toMatchObject({ status: 'active', updated_by: crew.ids.ines })
      })

      await test.step('APP-TABLES-SHARE-047: a record read through a share carries no unread count and no embedded related records', async () => {
        // Boot D: Hugo shares the Lyon channel with Clara, whose own role reads messages but not channels
        await crew.as('odile')
        const topic = await request.post('/api/tables/topics/records', {
          data: { fields: { name: 'Stands' } },
        })
        expect(topic.status(), await topic.text()).toBe(201)
        const stands = Number(((await topic.json()) as { id: string | number }).id)
        const channel = await request.post('/api/tables/channels/records', {
          data: { fields: { name: 'Lyon fair', topic: stands } },
        })
        expect(channel.status(), await channel.text()).toBe(201)
        const lyon = String(((await channel.json()) as { id: string | number }).id)
        const posted = await request.post('/api/tables/messages/records', {
          data: { fields: { body: 'Stand plan is in.', channel: Number(lyon), topic: stands } },
        })
        expect(posted.status(), await posted.text()).toBe(201)
        const plan = String(((await posted.json()) as { id: string | number }).id)
        await crew.as('hugo')
        const hugoSees = await fieldsOf(await request.get(`/api/tables/channels/records/${lyon}`))
        expect(hugoSees['unreadCount']).toBe(1)
        const made = await request.post(`/api/tables/channels/records/${lyon}/shares`, {
          data: { email: CLARA.email, level: 'view', notify: false },
        })
        expect(made.status(), await made.text()).toBe(201)
        await crew.as('clara')
        const clarasView = await fieldsOf(await request.get(`/api/tables/channels/records/${lyon}`))
        const listed = await request.get('/api/tables/channels/records')
        expect(listed.status()).toBe(200)
        expect(clarasView['name']).toBe('Lyon fair')
        expect(clarasView).not.toHaveProperty('unreadCount')
        const listedText = await listed.text()
        expect(listedText).toContain('Lyon fair')
        expect(listedText).not.toContain('unreadCount')
        await crew.as('hugo')
        expect(
          await (await request.get(`/api/tables/channels/records/${lyon}?expand=topic`)).json()
        ).toHaveProperty(['_expanded', 'topic', 'fields', 'name'], 'Stands')
        await crew.as('clara')
        const herChannel = (await (
          await request.get(`/api/tables/channels/records/${lyon}?expand=topic`)
        ).json()) as Record<string, unknown>
        expect(herChannel).toHaveProperty(['fields', 'name'], 'Lyon fair')
        expect(herChannel).not.toHaveProperty('_expanded')
        expect(
          await (await request.get('/api/tables/channels/records?expand=topic')).text()
        ).not.toContain('_expanded')
        expect(
          await (await request.get(`/api/tables/messages/records/${plan}?expand=topic`)).json()
        ).toHaveProperty(['_expanded', 'topic', 'fields', 'name'], 'Stands')
      })

      await test.step('APP-TABLES-SHARE-032: the bounds hold under concurrent requests: one share per recipient, 25 per record, 30 per hour, and never a 500', async () => {
        // Boot E: a masked card, an admin-only note, admin-only suppliers and
        // thirty crews, on a fresh database; Noé and Lou join for the chain
        const crews = Array.from({ length: 30 }, (_, i) => `crew-${String(i + 1).padStart(2, '0')}`)
        await startServerWithSchema(
          budgetsApp({
            ...SHARING,
            extraGroups: ['design', ...crews],
            cardMask: true,
            adminNote: true,
            suppliers: true,
            marginFormula: true,
            plans: true,
          }),
          { freshDatabase: true }
        )
        crew = await keptTeam(
          page,
          {
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            createAuthenticatedViewer,
            adminSetRole,
          },
          [NOE, LOU]
        )
        await crew.as('odile')
        const bounded = await createBudget(request, SPRING_FAIR)
        const twice = await Promise.all([
          postShare(request, bounded, { email: INES.email, level: 'view' }),
          postShare(request, bounded, { email: INES.email, level: 'view' }),
        ])
        expect(twice.map((r) => r.status()).toSorted()).toEqual([200, 201])
        const [a, b] = await Promise.all(
          twice.map(async (r) => decodeOrThrow(recordShareResponseSchema)(await r.json()).share.id)
        )
        expect(a).toBe(b)
        for (const group of crews.slice(0, 23)) {
          expect((await postShare(request, bounded, { group, level: 'view' })).status()).toBe(201)
        }
        const racing = await Promise.all(
          crews.slice(23, 28).map((group) => postShare(request, bounded, { group, level: 'view' }))
        )
        expect(racing.map((r) => r.status()).toSorted()).toEqual([201, 409, 409, 409, 409])
        const held = await executeQuery(
          "SELECT count(*) AS n FROM system.record_shares WHERE table_name = 'budgets' AND record_id = $1",
          [bounded]
        )
        expect(Number(held.rows[0]?.['n'])).toBe(25)
      })

      await test.step('APP-TABLES-SHARE-041: a formula over a field the recipient may not read is not shown to her', async () => {
        await crew.as('odile')
        const line = await createBudget(request, {
          ...SPRING_FAIR,
          title: 'Margin line',
          margin_value: 1200,
        })
        expect(Number((await fieldsOf(await readBudget(request, line)))['margin_ratio'])).toBe(0.25)
        await crew.as('hugo')
        await share(request, line, { email: RAPHAEL.email, level: 'view' })
        await crew.as('raphael')
        const text = await (await readBudget(request, line)).text()
        expect(text).toContain('Margin line')
        for (const hidden of ['margin_ratio', 'margin_value', '0.25'])
          expect(text).not.toContain(hidden)
      })

      await test.step('APP-TABLES-SHARE-045: a file of a shared record reaches the recipient neither in the answer nor as bytes', async () => {
        await crew.as('hugo')
        const upload = await request.post('/api/buckets/plans/files', {
          multipart: {
            file: {
              name: 'lille-stand-plan.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('Stand C4, 2 by 3 metres'),
            },
          },
        })
        expect(upload.status()).toBeLessThan(300)
        const key = String(((await upload.json()) as { key: string }).key)
        const line = await createBudget(request, {
          ...SPRING_FAIR,
          title: 'Plan line',
          stand_plan: key,
        })
        await share(request, line, { email: RAPHAEL.email, level: 'edit' })
        const fileUrl = `/api/buckets/plans/files/${encodeURIComponent(key)}`
        await crew.as('raphael')
        const text = await (await readBudget(request, line)).text()
        expect(text).toContain('Plan line')
        expect(text).not.toContain('stand_plan')
        const bytes = await bytesOf(request.get(fileUrl))
        expect(bytes.status).toBe(404)
        expect(bytes.text).not.toContain('Stand C4')
      })

      await test.step('APP-TABLES-SHARE-025: a value the recipient would read masked is masked to her, even when the sharer reads it whole', async () => {
        await crew.as('hugo')
        const carded = await createBudget(request, { ...SPRING_FAIR, payment_card: CARD })
        expect((await fieldsOf(await readBudget(request, carded)))['payment_card']).toBe(CARD)
        await share(request, carded, { email: INES.email, level: 'view' })
        await crew.as('ines')
        expect((await fieldsOf(await readBudget(request, carded)))['payment_card']).toBe(
          MASKED_CARD
        )
        const listed = await (await request.get('/api/tables/budgets/records')).text()
        expect(listed).toContain(MASKED_CARD)
        expect(listed).not.toContain(CARD)
      })

      await test.step("APP-TABLES-SHARE-028: a field neither person may read never reaches the recipient's bytes", async () => {
        await crew.as('odile')
        const noted = await createBudget(request, {
          ...SPRING_FAIR,
          margin_note: 'Keep thirty-seven percent',
        })
        await share(request, noted, { email: INES.email, level: 'edit' })
        await crew.as('ines')
        const bodies = [
          await (await readBudget(request, noted)).text(),
          await (await request.get('/api/tables/budgets/records')).text(),
          await (
            await request.patch(`/api/tables/budgets/records/${noted}`, {
              data: { fields: { amount: 5100 } },
            })
          ).text(),
        ]
        for (const text of bodies) {
          expect(text).toContain('Spring fair 2027')
          for (const forbidden of [
            'margin_note',
            'Keep thirty-seven percent',
            'cost_centre',
            'EV-12',
            'FR7630006000011234567890189',
          ]) {
            expect(text, forbidden).not.toContain(forbidden)
          }
        }
      })

      await test.step('APP-TABLES-SHARE-029: a share never reaches a table the recipient cannot read', async () => {
        await crew.as('odile')
        const supplierOf = async (name: string, city: string) => {
          const made = await request.post('/api/tables/suppliers/records', {
            data: { fields: { name, city } },
          })
          expect(made.status()).toBe(201)
          return String(((await made.json()) as { id: string | number }).id)
        }
        const moulin = await supplierOf('Moulin Bertrand', 'Lyon')
        const vidal = await supplierOf('Atelier Vidal', 'Nantes')
        const linked = await createBudget(request, { ...SPRING_FAIR, supplier: Number(moulin) })
        await share(request, linked, { email: INES.email, level: 'view' })
        await crew.as('ines')
        const read = await readBudget(request, linked)
        const text = await read.text()
        expect(read.status()).toBe(200)
        expect(text).not.toContain('Moulin Bertrand')
        expect(text).not.toContain('Lyon')
        expect(
          ((await read.json()) as { fields: Record<string, unknown> }).fields
        ).not.toHaveProperty('supplier_city')
        await crew.as('odile')
        await postShare(request, linked, { email: INES.email, level: 'edit' })
        await crew.as('ines')
        const relinked = await request.patch(`/api/tables/budgets/records/${linked}`, {
          data: { fields: { supplier: Number(vidal) } },
        })
        expect(relinked.status()).toBe(404)
        expect(await relinked.text()).not.toContain('Nantes')
        await crew.as('odile')
        expect((await fieldsOf(await readBudget(request, linked)))['supplier_city']).toBe('Lyon')
      })

      await test.step('APP-TABLES-SHARE-027: every door answers a recipient at each level what the share opens there, and otherwise what it answers a person with no share', async () => {
        await crew.as('hugo')
        const fair = await createBudget(request, SPRING_FAIR)
        const rank = { view: 1, comment: 2, edit: 3, full: 4 } as const
        const matrix = SHARE_DOORS.filter((door) => door.coverage === 'matrix')
        for (const level of ['view', 'comment', 'edit', 'full'] as const) {
          await crew.as('hugo')
          expect(
            (await postShare(request, fair, { email: INES.email, level })).status()
          ).toBeLessThan(300)
          const comment = await request.post(`/api/tables/budgets/records/${fair}/comments`, {
            multipart: {
              content: `Hugo's note while Inès holds ${level}`,
              files: STAND_QUOTE_FILE,
            },
          })
          expect(comment.status()).toBe(201)
          const { commentId, attachmentId } = commentAndFileOf(await comment.json())
          const other = await postShare(request, fair, { group: 'finance', level: 'view' })
          expect(other.status()).toBeLessThan(300)
          const otherShare = decodeOrThrow(recordShareResponseSchema)(await other.json()).share.id
          const fill = (path: string) =>
            path
              .replaceAll('{id}', fair)
              .replaceAll('{comment}', commentId)
              .replaceAll('{attachment}', attachmentId)
              .replaceAll('{share}', otherShare)
              .replaceAll('{entry}', '00000000-0000-4000-8000-0000000000e1')
          for (const door of matrix) {
            const send = door.send!
            const path = fill(send.path)
            const json =
              send.json === undefined ? undefined : JSON.parse(fill(JSON.stringify(send.json)))
            await crew.as('ines')
            const hers = await knock(request, { route: door.route, path, json, form: send.form })
            await crew.as('raphael')
            const his = await knock(request, { route: door.route, path, json, form: send.form })
            const where = `${door.route} at ${level}`
            const opens =
              door.opens !== 'never' && door.opens !== 'own' && rank[level] >= rank[door.opens]
            if (opens) {
              expect.soft(hers.status, where).toBe(door.openStatus)
            } else if (door.opens === 'own') {
              expect.soft(hers.status, where).toBe(404)
            } else {
              expect.soft(hers.status, where).toBe(his.status)
              expect.soft(hers.text, where).toBe(his.text)
            }
          }
        }
      })

      await test.step("APP-TABLES-SHARE-026: an admin reads a record's share and unshare entries in the activity log, and no one else does", async () => {
        await crew.as('hugo')
        const line = await createBudget(request, { title: 'Autumn fair 2027', amount: 3900 })
        const shareId = await share(request, line, { email: INES.email, level: 'view' })
        expect((await removeShare(request, line, shareId)).status()).toBe(204)
        type Feed = { activities: ReadonlyArray<{ action: string; recordId: string }> }
        const shareEntries = async () => {
          const feed = await request.get('/api/activity?tableName=budgets&pageSize=100')
          expect(feed.status(), await feed.text()).toBe(200)
          return ((await feed.json()) as Feed).activities
            .filter((a) => a.action === 'share' || a.action === 'unshare')
            .filter((a) => String(a.recordId) === line)
            .map((a) => a.action)
        }
        await crew.as('odile')
        expect(await shareEntries()).toEqual(['unshare', 'share'])
        expect((await request.get('/api/activity?action=share')).status()).toBe(200)
        await crew.as('hugo')
        expect(await shareEntries()).toEqual([])
        const his = await (await request.get('/api/activity?tableName=budgets&pageSize=100')).text()
        expect(his).not.toContain(INES.email)
      })

      await test.step('APP-TABLES-SHARE-034: a chain of shares holds only while every link does, a fourth share is refused, and no one takes over a share made upstream', async () => {
        await crew.as('hugo')
        const chained = await createBudget(request, SPRING_FAIR)
        await share(request, chained, { email: INES.email, level: 'full' })
        await crew.as('ines')
        await share(request, chained, { email: RAPHAEL.email, level: 'edit' })
        const raphaelEdits = async () => {
          await crew.as('raphael')
          return (
            await request.patch(`/api/tables/budgets/records/${chained}`, {
              data: { fields: { amount: 4700 } },
            })
          ).status()
        }
        expect(await raphaelEdits()).toBe(200)
        await crew.as('hugo')
        await postShare(request, chained, { email: INES.email, level: 'view' })
        expect(await raphaelEdits()).toBe(404)
        expect((await readBudget(request, chained)).status()).toBe(200)
        await crew.as('hugo')
        await postShare(request, chained, { email: INES.email, level: 'full' })
        await crew.as('odile')
        await adminSetRole(crew.ids.hugo, 'viewer')
        for (const person of ['ines', 'raphael'] as const) {
          await crew.as(person)
          expect((await readBudget(request, chained)).status(), person).toBe(404)
        }
        await crew.as('odile')
        await adminSetRole(crew.ids.hugo, 'member')
        await crew.as('raphael')
        expect((await readBudget(request, chained)).status()).toBe(200)
        await crew.as('ines')
        await postShare(request, chained, { email: RAPHAEL.email, level: 'full' })
        await crew.as('raphael')
        await share(request, chained, { email: NOE.email, level: 'full' })
        await crew.as('noe')
        expect((await readBudget(request, chained)).status()).toBe(200)
        const fourth = await postShare(request, chained, { email: LOU.email, level: 'view' })
        expect(fourth.status()).toBe(400)
        expect(await fourth.json()).toMatchObject({
          error: 'share_chain_too_long',
          message: 'This record has been passed on too many times to share it further.',
        })
        await crew.as('lou')
        expect((await readBudget(request, chained)).status()).toBe(404)
        await crew.as('raphael')
        const takeover = await postShare(request, chained, { email: INES.email, level: 'view' })
        expect(takeover.status()).toBe(409)
        expect(await errorCode(takeover)).toBe('share_exists')
        await crew.as('hugo')
        const hers = (await sharesOf(request, chained)).find(
          (s) => s.recipient.kind === 'user' && s.recipient.email === INES.email
        )
        expect(hers?.sharedBy.name).toBe(HUGO.name)
        expect(hers?.level).toBe('full')
        expect((await removeShare(request, chained, String(hers?.id))).status()).toBe(204)
        for (const person of ['ines', 'raphael', 'noe'] as const) {
          await crew.as(person)
          expect((await readBudget(request, chained)).status(), person).toBe(404)
        }
      })

      await test.step("APP-TABLES-SHARE-033: erasing a recipient's account deletes the share entries that named her", async () => {
        await crew.as('hugo')
        const erased = await createBudget(request, { title: 'Erasure check 2027', amount: 10 })
        const shareId = await share(request, erased, { email: INES.email, level: 'view' })
        expect((await removeShare(request, erased, shareId)).status()).toBe(204)
        const naming = async () =>
          Number(
            (
              await executeQuery(
                "SELECT count(*) AS n FROM system.activity_logs WHERE action IN ('share', 'unshare') AND changes::text LIKE '%' || $1 || '%'",
                [INES.email]
              )
            ).rows[0]?.['n']
          )
        expect(await naming()).toBeGreaterThan(0)
        await crew.as('odile')
        const removed = await request.post('/api/auth/admin/remove-user', {
          data: { userId: crew.ids.ines },
        })
        expect(removed.status()).toBe(200)
        expect(await naming()).toBe(0)
      })

      await test.step('APP-TABLES-SHARE-031: a share checks its level and end date before it looks the address up, and past ten unknown addresses in an hour the sharer waits, whatever address she types next', async () => {
        await crew.as('hugo')
        const guessed = await createBudget(request, { title: 'Guessing check 2027', amount: 20 })
        expect(
          await errorCode(
            await postShare(request, guessed, {
              email: 'ghost@atelier-nord.example',
              level: 'view',
              expiresAt: inDays(-1),
            })
          )
        ).toBe('share_expiry_invalid')
        await crew.as('clara')
        expect(
          await errorCode(
            await postShare(request, guessed, {
              email: 'ghost@atelier-nord.example',
              level: 'edit',
            })
          )
        ).toBe('share_level_too_high')
        await crew.as('hugo')
        for (let i = 1; i <= 10; i += 1) {
          const answered = await postShare(request, guessed, {
            email: `guess-${i}@atelier-nord.example`,
            level: 'view',
          })
          expect(await errorCode(answered), `guess ${i}`).toBe('share_recipient_unknown')
        }
        const eleventh = await postShare(request, guessed, {
          email: 'guess-11@atelier-nord.example',
          level: 'view',
        })
        // Inès is erased by now: Raphaël is the address an account holds
        const known = await postShare(request, guessed, { email: RAPHAEL.email, level: 'view' })
        for (const answered of [eleventh, known]) {
          expect(answered.status()).toBe(429)
          expect(Number(answered.headers()['retry-after'])).toBeGreaterThan(0)
        }
        expect(await eleventh.text()).toBe(await known.text())
        expect(await sharesOf(request, guessed)).toEqual([])
      })

      await test.step('APP-TABLES-SHARE-032: past 30 shares in an hour, concurrent requests take one slot each, and one is asked to wait', async () => {
        await crew.as('odile')
        const catalogue = await createBudget(request, {
          title: 'Winter catalogue 2027',
          amount: 2100,
        })
        await crew.as('clara')
        const burst = await Promise.all(
          Array.from({ length: 31 }, (_, i) =>
            postShare(request, catalogue, {
              group: 'finance',
              level: 'view',
              expiresAt: inDays(10 + i),
            })
          )
        )
        const statuses = burst.map((r) => r.status())
        expect(statuses.filter((status) => status === 429)).toHaveLength(1)
        expect(statuses.filter((status) => status < 300)).toHaveLength(30)
      })

      await test.step("APP-TABLES-SHARE-030: a comment-level share opens the approved comments and the recipient's own, never a moderation decision", async () => {
        // Boot F: comments wait for an admin's approval, on a fresh database
        await startServerWithSchema(budgetsApp({ ...SHARING, moderated: true }), {
          freshDatabase: true,
        })
        crew = await keptTeam(
          page,
          {
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            createAuthenticatedViewer,
            adminSetRole,
          },
          [],
          { ines: inesF }
        )
        await crew.as('odile')
        const line = await createBudget(request, SPRING_FAIR)
        const comments = `/api/tables/budgets/records/${line}/comments`
        await crew.as('clara')
        const pending = await request.post(comments, {
          data: { content: 'Pending: the stand is too small.' },
        })
        expect(((await pending.json()) as { status: string }).status).toBe('pending')
        const pendingId = String(((await pending.json()) as { comment: { id: string } }).comment.id)
        await crew.as('odile')
        await share(request, line, { email: inesF.email, level: 'comment' })
        await crew.as('ines')
        const listed = await request.get(comments)
        expect(listed.status()).toBe(200)
        expect(await listed.text()).not.toContain('Pending: the stand is too small.')
        expect((await request.get(`${comments}/${pendingId}`)).status()).toBe(404)
        expect(
          (
            await request.patch(`${comments}/${pendingId}`, { data: { status: 'approved' } })
          ).status()
        ).toBe(404)
        await crew.as('odile')
        expect(await (await request.get(comments)).text()).toContain(
          'Pending: the stand is too small.'
        )
        await crew.as('ines')
        const mine = await request.post(comments, {
          data: { content: 'Could we see the floor plan?' },
        })
        const mineId = String(((await mine.json()) as { comment: { id: string } }).comment.id)
        expect(
          (
            await request.patch(`${comments}/${mineId}`, {
              data: { content: 'Could we see the floor plan, please?' },
            })
          ).status()
        ).toBe(200)
        expect((await request.delete(`${comments}/${mineId}`)).status()).toBeLessThan(300)
      })

      await test.step("APP-TABLES-SHARE-036: a record's label reaches the mail's subject on one line, whatever separator it holds", async () => {
        await crew.as('hugo')
        const separated = await createBudget(request, {
          title: 'Spring\u0085fair Lyon 2027',
          amount: 4800,
        })
        const made = await request.post(sharesPath(separated), {
          data: { email: inesF.email, level: 'view', page: '/budgets' },
        })
        expect(made.status()).toBe(201)
        const mail = await mailTo(
          mailpit,
          inesF.email,
          'Hugo Lambert shared “Spring fair Lyon 2027” with you'
        )
        for (const separator of ['\r', '\n', '\u0085', ' ', ' ']) {
          expect(mail.Subject.includes(separator)).toBe(false)
        }
      })

      await test.step("APP-TABLES-SHARE-024: a share opens a record the recipient's own row rule hides, on the single read, the list and the update alike", async () => {
        // Boot G: private notes, each kept to its author by the row rule, on a fresh database
        await startServerWithSchema(notesApp(), { freshDatabase: true })
        await createAuthenticatedMember(INES)
        await sessions.keep('notes-ines')
        const mine = await request.post('/api/tables/notes/records', {
          data: { fields: { title: 'My onboarding list' } },
        })
        expect(mine.status()).toBe(201)
        await createAuthenticatedMember(HUGO)
        await sessions.keep('notes-hugo')
        const created = await request.post('/api/tables/notes/records', {
          data: { fields: { title: 'Pricing ideas' } },
        })
        const pricing = String(((await created.json()) as { id: string | number }).id)
        await sessions.use('notes-ines')
        expect((await request.get(`/api/tables/notes/records/${pricing}`)).status()).toBe(404)
        await sessions.use('notes-hugo')
        const made = await request.post(`/api/tables/notes/records/${pricing}/shares`, {
          data: { email: INES.email, level: 'edit', notify: false },
        })
        expect(made.status(), await made.text()).toBe(201)
        await sessions.use('notes-ines')
        expect((await request.get(`/api/tables/notes/records/${pricing}`)).status()).toBe(200)
        const listed = (await (await request.get('/api/tables/notes/records')).json()) as {
          records: ReadonlyArray<{ fields: { title?: string } }>
        }
        expect(listed.records.map((r) => String(r.fields.title)).toSorted()).toEqual([
          'My onboarding list',
          'Pricing ideas',
        ])
        const changed = await request.patch(`/api/tables/notes/records/${pricing}`, {
          data: { fields: { title: 'Pricing ideas, reviewed' } },
        })
        expect(changed.status(), await changed.text()).toBe(200)
        await sessions.use('notes-hugo')
        const hugoReads = await request.get(`/api/tables/notes/records/${pricing}`)
        expect(((await hugoReads.json()) as { fields: { title?: string } }).fields.title).toBe(
          'Pricing ideas, reviewed'
        )
      })

      await test.step("APP-TABLES-SHARE-040: shared records obey the list's own filter, sort and paging, as one list with the recipient's own records", async () => {
        for (const title of ['Hugo — Lyon fair', 'Hugo — Lille fair']) {
          const made = await request.post('/api/tables/notes/records', {
            data: { fields: { title } },
          })
          const id = String(((await made.json()) as { id: string | number }).id)
          expect(
            (
              await request.post(`/api/tables/notes/records/${id}/shares`, {
                data: { email: INES.email, level: 'view', notify: false },
              })
            ).status()
          ).toBe(201)
        }
        await sessions.use('notes-ines')
        expect(
          (
            await request.post('/api/tables/notes/records', {
              data: { fields: { title: 'Ines — booth sketch' } },
            })
          ).status()
        ).toBe(201)
        const titles = async (query: string) =>
          (
            (await (await request.get(`/api/tables/notes/records?${query}`)).json()) as {
              records: ReadonlyArray<{ fields: { title?: string } }>
            }
          ).records.map((r) => String(r.fields.title))
        const fair = encodeURIComponent(
          JSON.stringify({ and: [{ field: 'title', operator: 'contains', value: 'fair' }] })
        )
        expect((await titles(`filter=${fair}`)).toSorted()).toEqual([
          'Hugo — Lille fair',
          'Hugo — Lyon fair',
        ])
        const all = [
          'Hugo — Lille fair',
          'Hugo — Lyon fair',
          'Ines — booth sketch',
          'My onboarding list',
          'Pricing ideas, reviewed',
        ]
        expect(await titles('sort=title:asc')).toEqual(all)
        const pages = await Promise.all(
          [0, 2, 4].map((offset) => titles(`sort=title:asc&limit=2&offset=${offset}`))
        )
        expect(pages.flat()).toEqual(all)
      })

      const bootH: { team?: Awaited<ReturnType<typeof keptTeam>> } = {}

      await test.step('APP-TABLES-SHARE-046: the roads outside the table routes answer a recipient as they answer a person with no share', async () => {
        // Boot H: spawned, since MCP_ENABLED is read at boot; a fresh database and its own sessions.
        // It also carries the list, board, gallery and calendar page for the next step.
        await startServerWithSchema(budgetsApp({ ...SHARING, aiClients: true, views: true }), {
          mode: 'spawn',
          freshDatabase: true,
          env: { MCP_ENABLED: 'true' },
        })
        const team = await keptTeam(page, {
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          adminSetRole,
        })
        bootH.team = team
        await team.as('hugo')
        const fair = await createBudget(request, SPRING_FAIR)
        await share(request, fair, { email: INES.email, level: 'edit' })
        await ai.seedResponse('read', 'Reading budget lines.')
        const knockOutside = async (who: 'ines' | 'raphael') => {
          await team.as(who)
          const markup = await (await request.get('/budgets')).text()
          const search = await bytesOf(request.get('/api/command-search?q=Spring'))
          const presence = await bytesOf(request.get('/api/realtime/presence?table=budgets'))
          const agent = await request.post('/api/agents/budget-helper/execute', {
            data: { action: 'record.read', table: 'budgets', recordId: fair },
          })
          const key = await createApiKey({ name: `mcp-${who}` })
          await mcpClient.connect('http', asApiKey(key.key))
          const tools = JSON.stringify(await mcpClient.listTools())
          const listTool = /"name":"([a-z0-9_-]*budgets_list)"/.exec(tools)?.[1]
          const mcp =
            listTool === undefined
              ? 'no list tool'
              : JSON.stringify(await mcpClient.callToolRaw(listTool, {}))
          return {
            markup,
            search,
            presence,
            agent: { status: agent.status(), text: await agent.text() },
            mcp,
          }
        }

        // WHEN: Inès, then Raphaël, use every outside road
        const hers = await knockOutside('ines')
        const his = await knockOutside('raphael')

        // THEN: the page's markup holds nothing of the line, and every other road answers her as it answers him
        expect(hers.markup).not.toContain('EV-12')
        expect(hers.markup).not.toContain('4800')
        expect(hers.search).toEqual(his.search)
        expect(hers.presence).toEqual(his.presence)
        expect(hers.agent.status).toBe(his.agent.status)
        expect(hers.agent.text).not.toContain('Spring fair 2027')
        expect(hers.mcp).not.toContain('Spring fair 2027')
        expect(hers.mcp.replaceAll(/"id":"?[^",}]*"?/g, '')).toBe(
          his.mcp.replaceAll(/"id":"?[^",}]*"?/g, '')
        )
      })

      await test.step("APP-TABLES-SHARE-048: in this part a share reaches a page's table and record sheet only: a list, a board, a gallery and a calendar show the recipient nothing of the shared record", async () => {
        const team = bootH.team!
        await team.as('hugo')
        const summer = await createBudget(request, {
          title: 'Summer fair 2027',
          amount: 3900,
          fair_date: new Date().toISOString().slice(0, 10),
          stage: 'planned',
        })
        await share(request, summer, { email: INES.email, level: 'view' })
        const summerOnPage = page.getByText('Summer fair 2027', { exact: true })
        await page.goto('/budget-views')
        for (const island of VIEW_ISLANDS) {
          await waitForIslandReady(page, `[data-island="${island}"]`)
        }
        await expect.poll(() => summerOnPage.count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(4)
        await team.as('ines')
        await page.goto('/budget-views')
        await page.waitForLoadState('load')
        await expect(page.locator('[data-island]')).toHaveCount(0)
        await expect(summerOnPage).toHaveCount(0)
        expect(await page.content()).not.toContain('Summer fair 2027')
      })

      await test.step('APP-TABLES-SHARE-049: on a fresh database, a share outlives its table renamed under its id, and an unshared record still answers 404', async () => {
        await startServerWithSchema(budgetsApp(SHARING), { freshDatabase: true })
        await makeTeam({
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          createAuthenticatedViewer,
          signIn,
          adminSetRole,
        })
        const renamedFair = await createBudget(request, SPRING_FAIR)
        const catalogue = await createBudget(request, {
          title: 'Winter catalogue 2027',
          amount: 2100,
        })
        await share(request, renamedFair, { email: INES.email, level: 'view' })
        const { pages: _pages, ...renamed } = budgetsApp(SHARING)
        await startServerWithSchema({
          ...renamed,
          tables: (renamed.tables ?? []).map((table) =>
            table.id === 1 ? { ...table, name: 'expenses' } : table
          ),
        })
        await as({ signIn }, INES)
        const read = await request.get(`/api/tables/expenses/records/${renamedFair}`)
        expect(read.status(), await read.text()).toBe(200)
        expect((await fieldsOf(read))['title']).toBe('Spring fair 2027')
        const listed = await request.get('/api/tables/expenses/records')
        expect(listed.status()).toBe(200)
        const { records } = (await listed.json()) as {
          records: ReadonlyArray<{ fields: { title?: string } }>
        }
        expect(records.map((record) => record.fields.title)).toEqual(['Spring fair 2027'])
        const received = decodeOrThrow(receivedRecordShareListResponseSchema)(
          await (await request.get('/api/shares')).json()
        ).shares
        expect(received.map((s) => [s.table, s.recordId])).toEqual([['expenses', renamedFair]])
        expect((await request.get(`/api/tables/expenses/records/${catalogue}`)).status()).toBe(404)
      })

      await test.step('APP-TABLES-SHARE-003: share rules wider than allowed are refused at load', async () => {
        await expect(startServerWithSchema(budgetsApp({ share: 'all' }))).rejects.toThrow(
          /budgets[\s\S]*permissions\.share[\s\S]*cannot be 'all'/
        )
        await expect(
          startServerWithSchema(budgetsApp({ share: ['member', 'viewer'] }))
        ).rejects.toThrow(/budgets[\s\S]*permissions\.share[\s\S]*'viewer'[\s\S]*permissions\.read/)
        await expect(startServerWithSchema(budgetsApp({ sheetShare: true }))).rejects.toThrow(
          /budget-record[\s\S]*share[\s\S]*budgets[\s\S]*permissions\.share/
        )
      })
    }
  )

  // REGRESSION-SPLIT: dialect — APP-TABLES-SHARE-REGRESSION runs in-process on PostgreSQL; the bounds are a correctness property proven on SQLite too, which needs a spawned server
  test(
    'APP-TABLES-SHARE-REGRESSION-2: on SQLite the share bounds hold under concurrent requests',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      adminSetRole,
    }) => {
      const groups = Array.from({ length: 30 }, (_, i) => `crew-${String(i + 1).padStart(2, '0')}`)
      await startServerWithSchema(budgetsApp({ ...SHARING, extraGroups: groups }), {
        mode: 'spawn',
        databaseEngine: 'sqlite',
      })
      const team = await keptTeam(page, {
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        adminSetRole,
      })

      await test.step('APP-TABLES-SHARE-044: on SQLite the bounds hold under concurrent requests as on PostgreSQL', async () => {
        await team.as('odile')
        const fair = await createBudget(request, SPRING_FAIR)
        const twice = await Promise.all([
          postShare(request, fair, { email: INES.email, level: 'view' }),
          postShare(request, fair, { email: INES.email, level: 'view' }),
        ])
        expect(twice.map((r) => r.status()).toSorted()).toEqual([200, 201])
        for (const group of groups.slice(0, 23)) {
          expect((await postShare(request, fair, { group, level: 'view' })).status()).toBe(201)
        }
        const racing = await Promise.all(
          groups.slice(23, 28).map((group) => postShare(request, fair, { group, level: 'view' }))
        )
        expect(racing.map((r) => r.status()).toSorted()).toEqual([201, 409, 409, 409, 409])
        expect(await sharesOf(request, fair)).toHaveLength(25)
      })
    }
  )
})
