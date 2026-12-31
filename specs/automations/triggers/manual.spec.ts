/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, test } from '@/specs/fixtures'
import { recordToasts } from '@/specs/fixtures/in-flight'
import { asApiKey } from '@/specs/fixtures/mcp'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Manual Trigger
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-MANUAL
 *
 * The manual trigger enables admin-initiated workflow execution via button or API.
 * It supports optional label, requiredRole, and inputSchema.
 */

/** A run as the runs API reads it, polled until it has completed. */
const expectRunToComplete = async (request: APIRequestContext, runId: string) => {
  await expect
    .poll(
      async () =>
        (
          (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
            readonly status?: string
          }
        ).status,
      { timeout: 40_000 }
    )
    .toBe('completed')
  return (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
    readonly status: string
    readonly steps: readonly { readonly name: string; readonly output?: unknown }[]
  }
}

/** A workshop's site with no sign-in: a waiting list its two buttons add to. */
const openWorkshopSite = {
  name: 'atelier-waitlist',
  tables: [
    {
      id: 1,
      name: 'waitlist',
      fields: [{ id: 1, name: 'email', type: 'email', unique: true }],
      permissions: { create: 'all' },
    },
    {
      id: 2,
      name: 'welcome_letters',
      fields: [{ id: 1, name: 'email', type: 'email' }],
    },
  ],
  automations: [{ name: 'join-once' }, { name: 'join-twice', retry: { maxAttempts: 2 } }].map(
    (automation) => ({
      ...automation,
      trigger: { type: 'manual', label: 'Join the waiting list' },
      actions: [
        { name: 'join', table: 'waitlist' },
        { name: 'letter', table: 'welcome_letters' },
      ].map(({ name, table }) => ({
        name,
        type: 'record',
        operator: 'create',
        props: { table, data: { email: '{{trigger.data.email}}' } },
      })),
    })
  ),
  pages: [
    {
      name: 'home',
      path: '/',
      components: ['join-once', 'join-twice'].map((name) => ({
        type: 'button',
        content: 'Join the waiting list',
        action: { type: 'automation', name, await: true },
      })),
    },
  ],
} as never

/** What a press answers about its run. */
type PressedRun = {
  readonly status: string
  readonly error?: string
}

/** Press one of the site's buttons with `email`, as its page sends it. */
const pressOpenButton = async (
  request: APIRequestContext,
  automation: string,
  email: string
): Promise<PressedRun> => {
  const answer = await request.post(`/api/automations/${automation}/form-action`, {
    data: { inputData: { email } },
  })
  expect(answer.status(), await answer.text()).toBe(200)
  return (await answer.json()) as PressedRun
}

/** The addresses `table` holds, in alphabetical order. */
const storedAddresses = async (
  executeQuery: (sql: string) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>,
  table: 'waitlist' | 'welcome_letters'
) =>
  (await executeQuery(`SELECT email FROM ${table} ORDER BY email`)).rows.map((row) => row['email'])

// ─── The places of a page that hold a button (018 to 026) ─────────────────────

/** A button a page draws, and the automation it starts. */
type DeskButton = { readonly label: string; readonly automation: string }

/** One place of the desk's page: the button everybody is shown there, and the one kept for the manager. */
type DeskPlace = {
  readonly shown: DeskButton
  readonly kept: DeskButton
  /** The button that opens the overlay holding them, when one does. */
  readonly opener?: string
}

/** The places of the print shop's page, each holding two buttons. */
const DESK_PLACES = {
  cardAction: {
    shown: { label: 'Print the day sheet', automation: 'print-day-sheet' },
    kept: { label: 'Reopen the till', automation: 'reopen-till' },
  },
  cardFooter: {
    shown: { label: 'Count the float', automation: 'count-float' },
    kept: { label: 'Write off the gap', automation: 'write-off-gap' },
  },
  itemActions: {
    shown: { label: 'Ask for a proof', automation: 'ask-for-proof' },
    kept: { label: 'Skip the proof', automation: 'skip-proof' },
  },
  itemFooter: {
    shown: { label: 'Reserve the paper', automation: 'reserve-paper' },
    kept: { label: 'Release the paper', automation: 'release-paper' },
  },
  sheetFooter: {
    shown: { label: 'Call the courier', automation: 'call-courier' },
    kept: { label: 'Cancel the courier', automation: 'cancel-courier' },
    opener: 'Open the delivery',
  },
  dialogFooter: {
    shown: { label: 'Ask for a quote', automation: 'ask-for-quote' },
    kept: { label: 'Accept at a loss', automation: 'accept-at-loss' },
    opener: 'Open the quote',
  },
  footerContainer: {
    shown: { label: 'Order more ink', automation: 'order-ink' },
    kept: { label: 'Empty the ink store', automation: 'empty-ink-store' },
  },
} as const satisfies Readonly<Record<string, DeskPlace>>

/** The dialog only the manager's button opens. */
const YEAR_END: DeskButton = { label: 'Close the books', automation: 'close-year' }

/** The row action of the column kept for whoever administers the accounts. */
const ROW_ERASE: DeskButton = { label: 'Erase the order', automation: 'erase-order' }

const KEPT_FOR_THE_MANAGER = { visibility: { roles: ['admin'] } }

/** A button that starts its automation, waits for it, and says when it is done. */
const deskButton = ({ label, automation }: DeskButton) => ({
  type: 'button' as const,
  content: label,
  action: {
    type: 'automation' as const,
    name: automation,
    await: true,
    onSuccess: { toast: { variant: 'success' as const, message: `${label}: done` } },
  },
})

/** Both buttons of a place: the one everybody is shown, and the manager's. */
const bothButtons = ({ shown, kept }: DeskPlace) => [
  deskButton(shown),
  { ...deskButton(kept), ...KEPT_FOR_THE_MANAGER },
]

/** A line of text, the body of a card, a sheet or a dialog. */
const line = (content: string) => ({ type: 'text' as const, content })

/** Where each automation of the desk writes its name, whoever started it. */
const JOURNAL = {
  id: 1,
  name: 'journal',
  fields: [{ id: 1, name: 'entry', type: 'single-line-text' as const }],
  permissions: { read: ['admin'], create: 'all' as const },
}

/** An automation that writes its own name in the journal. */
const journalling = (name: string) => ({
  name,
  trigger: { type: 'manual' as const },
  actions: [
    {
      name: 'note',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'journal', data: { entry: name } },
    },
  ],
})

/**
 * A print shop's page, open to its visitors: one place of each kind that holds
 * buttons, each with a button for everybody and one for the manager alone.
 * Every automation writes its own name in the journal, so what ran is read there.
 */
const printShopDesk = {
  name: 'print-shop-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    JOURNAL,
    {
      id: 2,
      name: 'orders',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
  automations: [
    ...Object.values(DESK_PLACES).flatMap(({ shown, kept }) => [shown, kept]),
    YEAR_END,
    ROW_ERASE,
  ].map(({ automation }) => journalling(automation)),
  pages: [
    {
      name: 'desk',
      path: '/desk',
      access: 'all' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Front desk' },
        {
          type: 'card' as const,
          title: 'Today',
          children: [line('Three orders to hand over')],
          action: deskButton(DESK_PLACES.cardAction.shown),
        },
        {
          type: 'card' as const,
          title: 'Till',
          children: [line('Closed at noon')],
          action: { ...deskButton(DESK_PLACES.cardAction.kept), ...KEPT_FOR_THE_MANAGER },
          footer: bothButtons(DESK_PLACES.cardFooter),
        },
        {
          type: 'item' as const,
          children: [line('200 wedding invitations')],
          actions: bothButtons(DESK_PLACES.itemActions),
          footer: bothButtons(DESK_PLACES.itemFooter),
        },
        {
          type: 'button' as const,
          content: DESK_PLACES.sheetFooter.opener,
          action: { action: 'openSheet' as const, component: 'delivery' },
        },
        {
          type: 'sheet' as const,
          props: { id: 'delivery' },
          title: 'Delivery',
          children: [line('Two parcels for Lyon')],
          footer: bothButtons(DESK_PLACES.sheetFooter),
        },
        {
          type: 'button' as const,
          content: DESK_PLACES.dialogFooter.opener,
          action: { action: 'openDialog' as const, component: 'quote' },
        },
        {
          type: 'dialog' as const,
          props: { id: 'quote' },
          title: 'Quote',
          children: [line('500 leaflets, folded')],
          footer: bothButtons(DESK_PLACES.dialogFooter),
        },
        {
          type: 'card' as const,
          title: 'Ink',
          children: [line('Cyan is low')],
          footer: [
            {
              type: 'container' as const,
              children: bothButtons(DESK_PLACES.footerContainer),
            },
          ],
        },
        {
          type: 'button' as const,
          content: 'Open the year end',
          action: { action: 'openDialog' as const, component: 'year-end' },
          ...KEPT_FOR_THE_MANAGER,
        },
        {
          type: 'dialog' as const,
          props: { id: 'year-end' },
          title: 'Year end',
          children: [line('Nothing can be changed after this'), deskButton(YEAR_END)],
        },
      ],
    },
    {
      name: 'orders',
      path: '/orders',
      access: 'authenticated' as const,
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Orders' },
        {
          type: 'table' as const,
          dataSource: { table: 'orders' },
          columns: [
            { field: 'title' },
            {
              type: 'actions' as const,
              label: 'Manage',
              capability: 'administer-accounts' as const,
              actions: [
                {
                  label: ROW_ERASE.label,
                  action: { type: 'automation' as const, name: ROW_ERASE.automation },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

type DeskFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'signIn' | 'signOut' | 'createAuthenticatedAdmin' | 'executeQuery'
> &
  Pick<ServerFixtures, 'createAuthenticatedMember'> & { readonly page: Page }

const MANAGER = { email: 'margaux@printshop.example', password: 'TestPassword123!' }
const ASSISTANT = { email: 'nora@printshop.example', password: 'TestPassword123!' }

/** Start the print shop's desk with one order on it, and its two accounts, nobody signed in. */
const startDesk = async (
  config: Parameters<ServerFixtures['startServerWithSchema']>[0],
  {
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
    signOut,
    executeQuery,
  }: DeskFixtures
): Promise<void> => {
  await startServerWithSchema(config, { freshDatabase: true })
  await executeQuery("INSERT INTO orders (title) VALUES ('Menus for Chez Lucette')")
  await createAuthenticatedAdmin(MANAGER)
  await createAuthenticatedMember(ASSISTANT)
  await signOut()
}

/** The automations that ran since `after` others had, in order, as the journal keeps them. */
const ranOnTheDesk = async (
  executeQuery: DeskFixtures['executeQuery'],
  after = 0
): Promise<readonly unknown[]> =>
  (await executeQuery('SELECT entry FROM journal ORDER BY id')).rows
    .map((row: Record<string, unknown>) => row['entry'])
    .slice(after)

/** Press the button the page draws, and answer what the page sent and was answered. */
const pressDrawn = async (
  page: Page,
  { label, automation }: DeskButton
): Promise<{ readonly status: number; readonly sent: unknown }> => {
  const answering = page.waitForResponse((response) =>
    response.url().endsWith(`/api/automations/${automation}/form-action`)
  )
  await page.getByRole('button', { name: label, exact: true }).first().click()
  const answer = await answering
  return { status: answer.status(), sent: answer.request().postDataJSON() }
}

/** The press a page sent, sent again by the reader of `page`, is answered as a name nobody declared. */
const expectAnsweredAsUnknown = async (
  page: Page,
  automation: string,
  sent: unknown
): Promise<void> => {
  const press = (name: string) =>
    page.request.post(`/api/automations/${name}/form-action`, { data: sent })
  const unknown = await press('no-such-automation')
  const answer = await press(automation)
  expect(unknown.status()).toBe(404)
  expect(answer.status(), `${automation}: ${await answer.text()}`).toBe(404)
  expect(await answer.json()).toEqual(await unknown.json())
}

/** The page its reader was served carries neither the button nor the name of what it starts. */
const expectNotDrawn = async (page: Page, { label, automation }: DeskButton): Promise<void> => {
  const carried = await page.content()
  expect(carried).not.toContain(label)
  expect(carried).not.toContain(automation)
}

/** Load the desk, and open the overlay holding the place's buttons when there is one. */
const openPlace = async (page: Page, place: DeskPlace): Promise<void> => {
  await page.goto('/desk')
  if (place.opener === undefined) return
  await page.getByRole('button', { name: place.opener, exact: true }).click()
}

/**
 * One place of the desk's page, read by the manager, a visitor and a member in
 * turn: each presses what her page draws there, and nothing else.
 */
const expectPressFollowsThePage = async (
  { page, signIn, signOut, executeQuery }: DeskFixtures,
  place: DeskPlace
): Promise<void> => {
  const { shown, kept } = place
  const before = (await ranOnTheDesk(executeQuery)).length

  // The manager's page draws both buttons, and both run
  await signIn(MANAGER)
  await openPlace(page, place)
  const manager = await pressDrawn(page, kept)
  expect(manager.status, kept.label).toBe(200)
  await openPlace(page, place)
  expect((await pressDrawn(page, shown)).status, shown.label).toBe(200)
  expect(await ranOnTheDesk(executeQuery, before)).toEqual([kept.automation, shown.automation])

  // A visitor's page, then a member's, draws the first alone: it runs, and the
  // press the manager's page sent for the other is not hers to send
  await signOut()
  for (const reader of ['visitor', 'member'] as const) {
    if (reader === 'member') await signIn(ASSISTANT)
    const already = (await ranOnTheDesk(executeQuery)).length
    await openPlace(page, place)
    expect((await pressDrawn(page, shown)).status, `${reader}: ${shown.label}`).toBe(200)
    await expectNotDrawn(page, kept)
    await expectAnsweredAsUnknown(page, kept.automation, manager.sent)
    expect(await ranOnTheDesk(executeQuery, already), reader).toEqual([shown.automation])
  }
  await signOut()
}

/** The places whose two buttons one walk of the desk presses. */
const WALKED_PLACES: readonly DeskPlace[] = [
  DESK_PLACES.cardAction,
  DESK_PLACES.cardFooter,
  DESK_PLACES.itemActions,
  DESK_PLACES.itemFooter,
  DESK_PLACES.sheetFooter,
  DESK_PLACES.dialogFooter,
  DESK_PLACES.footerContainer,
]

/** What the manager's page sent for the buttons kept for her, by the automation each starts. */
type SentPresses = Readonly<Record<string, unknown>>

/** The manager, signed in once, presses every button kept for her: each runs, once. */
const pressAllAsTheManager = async ({
  page,
  signIn,
  executeQuery,
}: DeskFixtures): Promise<SentPresses> => {
  await signIn(MANAGER)
  const sent: Record<string, unknown> = {}
  const press = async (button: DeskButton): Promise<void> => {
    const pressed = await pressDrawn(page, button)
    expect(pressed.status, button.label).toBe(200)
    sent[button.automation] = pressed.sent
  }
  for (const place of WALKED_PLACES) {
    await openPlace(page, place)
    await press(place.kept)
  }
  await page.goto('/desk')
  await page.getByRole('button', { name: 'Open the year end' }).click()
  await press(YEAR_END)
  await page.goto('/orders')
  await press(ROW_ERASE)
  expect(await ranOnTheDesk(executeQuery)).toEqual([
    ...WALKED_PLACES.map(({ kept }) => kept.automation),
    YEAR_END.automation,
    ROW_ERASE.automation,
  ])
  return sent
}

/**
 * The reader of `page` presses what the desk draws her in every place, and is
 * answered each of the manager's presses as an unknown name.
 */
const pressAllAsAnotherReader = async (
  { page, executeQuery }: DeskFixtures,
  sent: SentPresses
): Promise<void> => {
  const already = (await ranOnTheDesk(executeQuery)).length
  for (const place of WALKED_PLACES) {
    await openPlace(page, place)
    expect((await pressDrawn(page, place.shown)).status, place.shown.label).toBe(200)
  }
  await page.goto('/desk')
  await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()
  for (const button of [...WALKED_PLACES.map(({ kept }) => kept), YEAR_END]) {
    await expectNotDrawn(page, button)
  }
  for (const [automation, press] of Object.entries(sent)) {
    await expectAnsweredAsUnknown(page, automation, press)
  }
  expect(await ranOnTheDesk(executeQuery, already)).toEqual(
    WALKED_PLACES.map(({ shown }) => shown.automation)
  )
}

/** Three buttons, by who their automation says may start it. */
const STARTERS = {
  managers: { label: 'Send the payroll', automation: 'send-payroll' },
  signedIn: { label: 'Log my hours', automation: 'log-hours' },
  everybody: { label: 'Call me back', automation: 'call-me-back' },
} as const satisfies Readonly<Record<string, DeskButton>>

/** A desk whose page draws the three buttons to every reader. */
const declaredStartersDesk = {
  ...printShopDesk,
  automations: (
    [
      [STARTERS.managers, ['admin']],
      [STARTERS.signedIn, 'authenticated'],
      [STARTERS.everybody, 'all'],
    ] as const
  ).map(([{ automation }, trigger]) => ({
    ...journalling(automation),
    permissions: { trigger },
  })),
  pages: [
    {
      name: 'desk',
      path: '/desk',
      access: 'all' as const,
      components: Object.values(STARTERS).map(deskButton),
    },
  ],
}

/** A desk whose orders carry a button field, started by managers though its trigger asks for a member. */
const rowButtonDesk = {
  ...printShopDesk,
  tables: [
    JOURNAL,
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'refund',
          type: 'button' as const,
          label: 'Refund',
          action: 'automation' as const,
          automation: 'refund-order',
        },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
  ],
  automations: [
    {
      ...journalling('refund-order'),
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      permissions: { trigger: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      access: 'authenticated' as const,
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'orders' },
          columns: [{ field: 'title' }, { field: 'refund' }],
        },
      ],
    },
  ],
}

/**
 * On {@link rowButtonDesk}, a manager who becomes a member: `refund-order` asks
 * for a member, and only managers are among its starters. A replay is a new start.
 */
const expectFormerManagerReplaysNothing = async ({
  page,
  signIn,
  createAuthenticatedAdmin,
}: DeskFixtures): Promise<void> => {
  const former = { email: 'yasmine@printshop.example', password: 'TestPassword123!' }
  const { user } = await createAuthenticatedAdmin(former)
  const started = await page.request.post('/api/automations/refund-order/trigger', { data: {} })
  expect(started.status(), await started.text()).toBe(200)
  const { id } = (await started.json()) as { readonly id: string }
  const replay = (run: string) =>
    page.request.post(`/api/automations/runs/${run}/replay`, { data: {} })
  // Control: while she is a manager, her run may be replayed
  expect((await replay(id)).status()).toBe(200)

  // The manager makes her a member
  await signIn(MANAGER)
  const changed = await page.request.post('/api/auth/admin/set-role', {
    data: { userId: user.id, role: 'member' },
  })
  expect(changed.status(), await changed.text()).toBe(200)

  // She still reads her run, and may start it over no more than she may start it
  await signIn(former)
  expect((await page.request.get(`/api/automations/runs/${id}`)).status()).toBe(200)
  const unknown = await replay(crypto.randomUUID())
  const refused = await replay(id)
  expect(unknown.status()).toBe(404)
  expect(refused.status(), await refused.text()).toBe(404)
  expect(await refused.json()).toEqual(await unknown.json())
}

/** Three buttons drawn to everybody: each reader starts what its automation lets her start. */
const expectDeclaredStartersAlonePress = async (desk: DeskFixtures): Promise<void> => {
  const { page, signIn, executeQuery } = desk

  // GIVEN: a page open to visitors drawing three buttons to everybody, whose automations may
  // be started by the managers, by everybody signed in, and by everybody
  await startDesk(declaredStartersDesk, desk)
  const pressAll = async (): Promise<readonly number[]> => {
    await page.goto('/desk')
    const statuses: number[] = []
    for (const button of Object.values(STARTERS)) {
      statuses.push((await pressDrawn(page, button)).status)
    }
    return statuses
  }

  // WHEN: a visitor, a member and the manager each press the three
  // THEN: each starts what its automation lets her start, and the rest is refused
  expect(await pressAll(), 'a visitor').toEqual([404, 404, 200])
  await expectAnsweredAsUnknown(page, STARTERS.managers.automation, { inputData: {} })
  await signIn(ASSISTANT)
  expect(await pressAll(), 'a member').toEqual([404, 200, 200])
  await expectAnsweredAsUnknown(page, STARTERS.managers.automation, { inputData: {} })
  await signIn(MANAGER)
  expect(await pressAll(), 'the manager').toEqual([200, 200, 200])

  // AND: nothing refused ran
  const { managers, signedIn, everybody } = STARTERS
  expect(await ranOnTheDesk(executeQuery)).toEqual([
    everybody.automation,
    signedIn.automation,
    everybody.automation,
    managers.automation,
    signedIn.automation,
    everybody.automation,
  ])
}

/** A row's button: pressed by a member, then by the manager its automation is kept for. */
const expectDeclaredStartersAlonePressARow = async (desk: DeskFixtures): Promise<void> => {
  const { page, signIn, executeQuery } = desk

  // GIVEN: orders with a button field, whose automation asks for a member and is started by managers alone
  await startDesk(rowButtonDesk, desk)
  const press = () => page.request.post('/api/tables/orders/records/1/buttons/refund')

  // WHEN: a member presses it on an order she may change
  await signIn(ASSISTANT)
  const refused = await press()

  // THEN: she is answered as an unknown button is, and nothing ran
  expect(refused.status(), await refused.text()).toBe(404)
  expect(await ranOnTheDesk(executeQuery)).toEqual([])

  // WHEN: the manager presses it
  await signIn(MANAGER)
  const answered = await press()

  // THEN: it runs once
  expect(answered.status(), await answered.text()).toBe(200)
  expect(await ranOnTheDesk(executeQuery)).toEqual(['refund-order'])
}

test.describe('US-AUTOMATIONS-TRIGGERS-MANUAL: Manual Trigger', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-001: manual trigger creates admin-invokable workflow via button or API',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation with a manual trigger that exports data
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'export_log',
            fields: [
              { id: 1, name: 'triggered_by', type: 'single-line-text' },
              { id: 2, name: 'timestamp', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'export-all-data',
            trigger: {
              type: 'manual',
              label: 'Export All Data',
              requiredRole: 'admin',
            },
            actions: [
              {
                name: 'logExport',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'export_log',
                  data: {
                    triggered_by: 'manual',
                    timestamp: '2026-01-01T00:00:00Z',
                  },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Admin invokes the automation via API
      const response = await request.post('/api/automations/export-all-data/trigger', {
        data: {},
      })
      expect(response.ok()).toBeTruthy()

      // THEN: The automation executes and creates a log record
      const logRes = await request.get('/api/tables/export_log/records')
      const logs = await logRes.json()
      expect(logs.records).toHaveLength(1)
      expect(logs.records[0].fields['triggered_by']).toBe('manual')
      expect(logs.records[0].fields.timestamp).toBeTruthy()

      // AND: The manual trigger creates a persisted run row (canary for the manual trigger family)
      expect(await countRunsByName(executeQuery, 'export-all-data')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-002: manual trigger supports optional label and requiredRole',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Two manual automations with different requiredRole settings
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'action-log',
            fields: [{ id: 1, name: 'action', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'admin-only-action',
            trigger: {
              type: 'manual',
              label: 'Admin Only',
              requiredRole: 'admin',
            },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'action-log', data: { action: 'admin-action' } },
              },
            ],
          },
          {
            name: 'member-action',
            trigger: {
              type: 'manual',
              label: 'Member Data Export',
              requiredRole: 'member',
            },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'action-log', data: { action: 'member-action' } },
              },
            ],
          },
        ],
      })

      // WHEN: A member tries to invoke the admin-only automation
      await createAuthenticatedMember()
      const adminRes = await request.post('/api/automations/admin-only-action/trigger', {
        data: {},
      })

      // THEN: Access is denied for the member (S1 anti-enumeration — hide admin-only trigger from non-admin)
      expect(adminRes.status()).toBe(404)

      // WHEN: The member invokes the member-accessible automation
      const memberRes = await request.post('/api/automations/member-action/trigger', {
        data: {},
      })

      // THEN: It succeeds
      expect(memberRes.ok()).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-003: manual trigger defaults requiredRole to admin when omitted',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: A manual trigger without explicit requiredRole
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'cache-log',
            fields: [{ id: 1, name: 'action', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'clear-cache',
            trigger: {
              type: 'manual',
              label: 'Clear Cache',
              // requiredRole deliberately omitted — should default to 'admin'
            },
            actions: [
              {
                name: 'log',
                type: 'record',
                operator: 'create',
                props: { table: 'cache-log', data: { action: 'cache-cleared' } },
              },
            ],
          },
        ],
      })

      // WHEN: A member attempts to invoke the automation
      await createAuthenticatedMember()
      const memberRes = await request.post('/api/automations/clear-cache/trigger', {
        data: {},
      })

      // THEN: Access denied — default role is admin (S1 anti-enumeration — hide admin-only trigger from non-admin)
      expect(memberRes.status()).toBe(404)

      // WHEN: An admin invokes the automation
      await createAuthenticatedAdmin()
      const adminRes = await request.post('/api/automations/clear-cache/trigger', {
        data: {},
      })

      // THEN: Admin succeeds
      expect(adminRes.ok()).toBeTruthy()
    }
  )

  // A bookkeeping desk: one automation members may start, one whose manual
  // trigger admits members but whose `permissions.trigger` narrows it to
  // admins, one left at the admin default, and a webhook nobody starts by hand.
  const bookkeepingDesk = {
    name: 'cabinet-roussel',
    auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
    automations: [
      {
        name: 'file-expense-note',
        trigger: { type: 'manual' as const, label: 'File an expense note', requiredRole: 'member' },
        actions: [
          {
            name: 'mark_expense',
            type: 'state' as const,
            operator: 'set' as const,
            props: { key: 'expense_filed', value: 'true' },
          },
        ],
      },
      {
        name: 'publish-price-list',
        trigger: {
          type: 'manual' as const,
          label: 'Publish the price list',
          requiredRole: 'member',
        },
        permissions: { trigger: ['admin'] },
        actions: [
          {
            name: 'mark_prices',
            type: 'state' as const,
            operator: 'set' as const,
            props: { key: 'prices_published', value: 'true' },
          },
        ],
      },
      {
        name: 'close-books',
        trigger: { type: 'manual' as const, label: 'Close the month' },
        actions: [
          {
            name: 'mark_closed',
            type: 'state' as const,
            operator: 'set' as const,
            props: { key: 'books_closed', value: 'true' },
          },
        ],
      },
      {
        name: 'stripe-payments',
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'mark_payment',
            type: 'state' as const,
            operator: 'set' as const,
            props: { key: 'payment_seen', value: 'true' },
          },
        ],
      },
    ],
  }

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-004: the trigger route refuses a member an automation whose trigger permission names only admins, though its manual trigger admits members',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      // GIVEN: the bookkeeping desk, and a member signed in
      await startServerWithSchema(bookkeepingDesk)
      await createAuthenticatedMember({ email: 'lea@cabinet-roussel.test' })

      // WHEN: the member starts the price list, narrowed to admins
      const narrowed = await request.post('/api/automations/publish-price-list/trigger', {
        data: {},
      })

      // THEN: the route answers the 404 an unknown automation gets, and no run starts
      expect(narrowed.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'publish-price-list')).toBe(0)

      // AND (control): the same member starts the expense note, which nothing narrows
      const open = await request.post('/api/automations/file-expense-note/trigger', { data: {} })
      expect(open.ok()).toBe(true)
      expect(await countRunsByName(executeQuery, 'file-expense-note')).toBe(1)

      // WHEN: an admin starts the price list
      await createAuthenticatedAdmin({ email: 'marc@cabinet-roussel.test' })
      const byAdmin = await request.post('/api/automations/publish-price-list/trigger', {
        data: {},
      })

      // THEN: it runs
      expect(byAdmin.ok()).toBe(true)
      expect(await countRunsByName(executeQuery, 'publish-price-list')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-005: the MCP road neither offers nor runs for a member an automation whose trigger permission names only admins',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedMember, createApiKey }) => {
      // GIVEN: the bookkeeping desk with the MCP server on, and a member holding an API key
      await startServerWithSchema(bookkeepingDesk, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedMember({ email: 'lea@cabinet-roussel.test' })
      const memberKey = await createApiKey({ name: 'lea-assistant' })
      await mcpClient.connect('http', asApiKey(memberKey.key))

      // WHEN: the member's client lists its tools
      const offered = (await mcpClient.listTools()).tools
        .map((tool) => tool.name)
        .filter((name) => name.startsWith('cabinet-roussel_automation_'))

      // THEN: the expense note is offered (control) and the narrowed price list is not
      expect(offered).toEqual(['cabinet-roussel_automation_file-expense-note'])

      // WHEN: the client calls the price list by name anyway
      const narrowed = await mcpClient.callToolRaw(
        'cabinet-roussel_automation_publish-price-list',
        {}
      )

      // THEN: the call is refused as the direct trigger route refuses it
      expect('error' in narrowed).toBe(true)

      // AND (control): calling the expense note runs
      const open = await mcpClient.callToolRaw('cabinet-roussel_automation_file-expense-note', {})
      expect('error' in open).toBe(false)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-006: the automation listing answers a member only the manual automations she may start, and an admin every automation',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the bookkeeping desk
      await startServerWithSchema(bookkeepingDesk)
      const listedNames = async (): Promise<readonly string[]> => {
        const response = await request.get('/api/automations')
        expect(response.status()).toBe(200)
        const listing = (await response.json()) as ReadonlyArray<{ readonly name: string }>
        return listing.map((automation) => automation.name).sort()
      }

      // WHEN: a member lists the automations
      await createAuthenticatedMember({ email: 'lea@cabinet-roussel.test' })

      // THEN: she reads the one automation she may start — not the price list
      // narrowed to admins, not the admin-default close, not the webhook
      expect(await listedNames()).toEqual(['file-expense-note'])

      // WHEN: an admin lists them
      await createAuthenticatedAdmin({ email: 'marc@cabinet-roussel.test' })

      // THEN: the admin reads all four
      expect(await listedNames()).toEqual([
        'close-books',
        'file-expense-note',
        'publish-price-list',
        'stripe-payments',
      ])
    }
  )

  // A warehouse desk (APP-AUTOMATION-TRIGGER-MANUAL-007/-008): an operator
  // asks for a restock by hand, and the automation files the request, copying
  // the warehouse from every path a manual run can read it at — the input,
  // the flattened data, the raw body — so one row shows which paths resolved.
  const restockDesk = {
    name: 'entrepot-lebrun',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'restock_requests',
        fields: [
          { id: 1, name: 'input_warehouse', type: 'single-line-text' as const },
          { id: 2, name: 'input_sku', type: 'single-line-text' as const },
          { id: 3, name: 'data_warehouse', type: 'single-line-text' as const },
          { id: 4, name: 'body_warehouse', type: 'single-line-text' as const },
          { id: 5, name: 'wrapped_body_warehouse', type: 'single-line-text' as const },
        ],
      },
    ],
    automations: [
      {
        name: 'request-restock',
        trigger: {
          type: 'manual' as const,
          label: 'Request a restock',
          requiredRole: 'admin',
          inputSchema: { warehouse: { type: 'string' }, sku: { type: 'string' } },
        },
        actions: [
          {
            name: 'file',
            type: 'record' as const,
            operator: 'create' as const,
            props: {
              table: 'restock_requests',
              data: {
                input_warehouse: '{{trigger.input.warehouse}}',
                input_sku: '{{trigger.input.sku}}',
                data_warehouse: '{{trigger.data.warehouse}}',
                body_warehouse: '{{trigger.data.body.warehouse}}',
                wrapped_body_warehouse: '{{trigger.data.body.input.warehouse}}',
              },
            },
          },
        ],
      },
    ],
  }

  interface RestockRequestRow {
    readonly input_warehouse: string | null
    readonly input_sku: string | null
    readonly data_warehouse: string | null
    readonly body_warehouse: string | null
    readonly wrapped_body_warehouse: string | null
  }

  const listRestockRequests = async (
    request: APIRequestContext
  ): Promise<readonly RestockRequestRow[]> => {
    const response = await request.get('/api/tables/restock_requests/records')
    expect(response.status()).toBe(200)
    const body = (await response.json()) as {
      readonly records: readonly { readonly fields: RestockRequestRow }[]
    }
    expect(body.records).toHaveLength(1)
    return body.records.map((row) => row.fields)
  }

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-007: a run started over the trigger endpoint reads the posted body at trigger.input, and still at trigger.data',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a warehouse desk whose restock automation files the request it
      // was given, reading the warehouse at every path a manual run offers
      await startServerWithSchema(restockDesk)
      await createAuthenticatedAdmin({ email: 'nadia@entrepot-lebrun.test' })

      // WHEN: an operator starts it over the API with a bare JSON body
      const started = await request.post('/api/automations/request-restock/trigger', {
        data: { warehouse: 'north', sku: 'FLR-204' },
      })
      expect(started.ok(), await started.text()).toBe(true)

      // THEN: the body is the run's input, as the manual documents
      const [filed] = await listRestockRequests(request)
      expect(filed?.input_warehouse).toBe('north')
      expect(filed?.input_sku).toBe('FLR-204')

      // AND: the other paths read it too
      expect(filed?.data_warehouse).toBe('north')
      expect(filed?.body_warehouse).toBe('north')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-008: a body whose only key is an input object hands that object to trigger.input',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same warehouse desk
      await startServerWithSchema(restockDesk)
      await createAuthenticatedAdmin({ email: 'nadia@entrepot-lebrun.test' })

      // WHEN: a client that wraps its arguments posts them under `input`
      const started = await request.post('/api/automations/request-restock/trigger', {
        data: { input: { warehouse: 'south', sku: 'CHR-118' } },
      })
      expect(started.ok(), await started.text()).toBe(true)

      // THEN: the wrapped object is the run's input, not `{ input: { … } }`
      const [filed] = await listRestockRequests(request)
      expect(filed?.input_warehouse).toBe('south')
      expect(filed?.input_sku).toBe('CHR-118')

      // AND: the raw body is still at trigger.data.body, wrapper included
      expect(filed?.wrapped_body_warehouse).toBe('south')
    }
  )

  // A quote desk (APP-AUTOMATION-TRIGGER-MANUAL-009): the input reaches a
  // code step's inputData through `{{trigger.input.*}}`.
  const quoteDesk = {
    name: 'entrepot-lebrun',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations: [
      {
        name: 'quote-restock',
        trigger: { type: 'manual', label: 'Quote a restock', requiredRole: 'admin' },
        actions: [
          {
            name: 'quote',
            type: 'code',
            operator: 'runTypescript',
            props: {
              inputData: {
                warehouse: '{{trigger.input.warehouse}}',
                quantity: '{{trigger.input.quantity}}',
              },
              code: 'async function execute(context: CodeContext) { return { quote: context.inputData.warehouse + ":" + context.inputData.quantity } }',
            },
          },
        ],
      },
    ],
  } as const

  test(
    "APP-AUTOMATION-TRIGGER-MANUAL-009: a code step's inputData reads trigger.input in a run started over the trigger endpoint",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a desk whose restock quote is computed by a code step, handed the
      // warehouse and quantity it was asked for through its inputData
      await startServerWithSchema(quoteDesk)
      await createAuthenticatedAdmin({ email: 'nadia@entrepot-lebrun.test' })

      // WHEN: an operator starts it over the API with a bare JSON body
      const started = await request.post('/api/automations/quote-restock/trigger', {
        data: { warehouse: 'north', quantity: 12 },
      })
      expect(started.ok(), await started.text()).toBe(true)
      const runId = ((await started.json()) as { id: string }).id

      // THEN: the code step received the posted values through trigger.input
      const run = await request.get(`/api/automations/runs/${runId}`)
      expect(run.status()).toBe(200)
      const { steps } = (await run.json()) as {
        steps: { name: string; status: string; output?: { quote?: string } }[]
      }
      expect(steps.find((step) => step.name === 'quote')).toMatchObject({
        status: 'completed',
        output: { quote: 'north:12' },
      })
    }
  )

  // The same firm's supplier accounts: each holds an API token nobody reads
  // back, and a maintenance automation an admin starts to refresh them, whose
  // manual trigger names the token among the fields its run reads as stored.
  const supplierTokensTable = {
    id: 2,
    name: 'supplier_accounts',
    fields: [
      { id: 1, name: 'supplier', type: 'single-line-text' as const },
      { id: 2, name: 'api_token', type: 'single-line-text' as const, writeOnly: true },
    ],
    permissions: {
      read: ['member', 'admin'],
      create: ['admin'],
      update: ['admin'],
      delete: ['admin'],
    },
  }

  const refreshSupplierTokens = {
    name: 'refresh-supplier-tokens',
    trigger: {
      type: 'manual' as const,
      label: 'Refresh supplier tokens',
      requiredRole: 'admin',
      revealWriteOnly: ['supplier_accounts.api_token'],
    },
    actions: [
      {
        name: 'readAccounts',
        type: 'record' as const,
        operator: 'list' as const,
        props: { table: 'supplier_accounts', limit: 10 },
      },
    ],
  }

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-010: an automation whose manual trigger reveals a write-only field refuses a starter without its role on the trigger route and over MCP, and starts no run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the supplier desk with one account and its token stored, the
      // expense note members may start beside it, the MCP server on, and a
      // member — who may read the accounts — signed in
      await startServerWithSchema(
        {
          name: 'cabinet-roussel',
          auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
          tables: [supplierTokensTable],
          automations: [refreshSupplierTokens, bookkeepingDesk.automations[0]!],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await executeQuery(
        "INSERT INTO supplier_accounts (id, supplier, api_token) VALUES (1, 'Papeterie Morel', 'tok_live_M4rQ7vXc2Lp9')"
      )
      await createAuthenticatedMember({ email: 'lea@cabinet-roussel.test' })

      // WHEN: the member starts the refresh over the trigger route
      const byMember = await request.post('/api/automations/refresh-supplier-tokens/trigger', {
        data: {},
      })

      // THEN: she is answered the 404 an unknown automation gets, and no run starts
      expect(byMember.status()).toBe(404)
      expect(await countRunsByName(executeQuery, 'refresh-supplier-tokens')).toBe(0)

      // WHEN: her MCP client lists its tools, then calls the refresh by name anyway
      const memberKey = await createApiKey({ name: 'lea-assistant' })
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const offered = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      const called = await mcpClient.callToolRaw(
        'cabinet-roussel_automation_refresh-supplier-tokens',
        {}
      )

      // THEN: it is neither offered nor run (CONTROL: the expense note she may
      // start is offered, so the listing reached her)
      expect(offered).toContain('cabinet-roussel_automation_file-expense-note')
      expect(offered).not.toContain('cabinet-roussel_automation_refresh-supplier-tokens')
      expect('error' in called).toBe(true)
      expect(await countRunsByName(executeQuery, 'refresh-supplier-tokens')).toBe(0)

      // WHEN: an admin starts it (CONTROL: the automation exists and runs)
      await createAuthenticatedAdmin({ email: 'marc@cabinet-roussel.test' })
      const byAdmin = await request.post('/api/automations/refresh-supplier-tokens/trigger', {
        data: {},
      })

      // THEN: it runs, once
      expect(byAdmin.ok(), await byAdmin.text()).toBe(true)
      expect(await countRunsByName(executeQuery, 'refresh-supplier-tokens')).toBe(1)
    }
  )

  /** The firm's public origin, under a name nothing resolves (-011). */
  const OWN_ORIGIN = 'https://cabinet-roussel.invalid'

  /**
   * A nightly job that starts the token refresh through the app's own trigger
   * route, with the API key it is handed: a request to the app's own origin,
   * answered in-process (-011).
   */
  const nightlyRefreshViaOwnOrigin = {
    name: 'nightly-refresh',
    trigger: { type: 'webhook' as const, method: 'POST' as const },
    actions: [
      {
        name: 'startRefresh',
        type: 'http' as const,
        operator: 'post' as const,
        props: {
          url: `${OWN_ORIGIN}/api/automations/refresh-supplier-tokens/trigger`,
          headers: { 'x-api-key': '{{trigger.data.key}}' },
          body: {},
          timeout: 10_000,
        },
      },
    ],
  }

  // A carrier desk (APP-AUTOMATION-TRIGGER-MANUAL-012, -013): an integration
  // books shipping labels over the trigger endpoint. The carrier accepts one
  // booking at a time (`concurrency: { limit: 1 }`), each taking five seconds;
  // the end-of-day manifest is one slow step of twelve seconds. Both outlast
  // the time a request is held open (8 s under the default 10 s idle guard).
  const carrierDesk = {
    name: 'carrier-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    automations: [
      {
        name: 'book-label',
        trigger: { type: 'manual' as const, label: 'Book a label' },
        concurrency: { limit: 1 },
        actions: [
          {
            name: 'book',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              timeout: 30_000,
              code: 'async function execute() { await new Promise((resolve) => setTimeout(resolve, 5000)); return { booked: true } }',
            },
          },
        ],
      },
      {
        name: 'close-manifest',
        trigger: { type: 'manual' as const, label: 'Close the day manifest' },
        actions: [
          {
            name: 'close',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: {
              timeout: 30_000,
              code: "async function execute() { await new Promise((resolve) => setTimeout(resolve, 12000)); return { manifest: 'MAN-2026-11-10' } }",
            },
          },
        ],
      },
    ],
  }

  // The carrier desk's day-close page (APP-AUTOMATION-TRIGGER-MANUAL-014, -015):
  // the same twelve-second manifest closing, pressed from a page. One button
  // waits for the run (`await: true`), the other only for its start. The
  // manifests page (-016) presses it from a table row, awaited too, its success
  // moving the dispatcher back to the day-close page.
  const carrierDayClosePage = {
    ...carrierDesk,
    tables: [
      {
        name: 'manifests',
        permissions: { read: 'all' as const },
        fields: [{ name: 'day', type: 'single-line-text' as const }],
      },
    ],
    pages: [
      {
        name: 'manifests',
        path: '/manifests',
        meta: { lang: 'en-GB', title: 'Manifests', description: 'The carrier day manifests' },
        components: [
          {
            type: 'table' as const,
            props: { id: 'manifests-grid', 'aria-label': 'Manifests' },
            dataSource: { table: 'manifests' },
            columns: [
              { field: 'day', label: 'Day' },
              {
                type: 'actions' as const,
                label: 'Actions',
                actions: [
                  {
                    label: 'Close day',
                    action: {
                      type: 'automation' as const,
                      name: 'close-manifest',
                      await: true,
                      inputData: { day: '$record.day' },
                      onSuccess: {
                        toast: { message: 'Manifest closed', variant: 'success' as const },
                        navigate: '/day-close',
                      },
                      onError: {
                        toast: {
                          message: 'The manifest could not be closed',
                          variant: 'error' as const,
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        name: 'day-close',
        path: '/day-close',
        meta: { lang: 'en-GB', title: 'Day close', description: 'Close the carrier day' },
        components: [
          {
            type: 'button' as const,
            content: 'Close the day manifest',
            props: { id: 'close-manifest-btn' },
            action: {
              type: 'automation' as const,
              name: 'close-manifest',
              await: true,
              onSuccess: { toast: { message: 'Manifest closed', variant: 'success' as const } },
              onError: {
                toast: { message: 'The manifest could not be closed', variant: 'error' as const },
              },
            },
          },
          {
            type: 'button' as const,
            content: 'Start closing the manifest',
            props: { id: 'start-close-btn' },
            action: {
              type: 'automation' as const,
              name: 'close-manifest',
              onSuccess: { toast: { message: 'Closing started', variant: 'success' as const } },
            },
          },
        ],
      },
    ],
  }

  // A public origin turns on the cross-site check of the sign-in routes, so
  // every request of -011 carries the app's own origin, as a browser on it would.
  test.describe('started on the public origin', () => {
    test.use({ extraHTTPHeaders: { origin: OWN_ORIGIN } })

    test(
      "APP-AUTOMATION-TRIGGER-MANUAL-011: the audit entry of a revealing start names the road it came through: api for the trigger route, mcp for an MCP tool, automation for an automation's request to the app's own origin, naming that automation and its run",
      { tag: ['@spec', '@domain:automations'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        mcpClient,
        createAuthenticatedAdmin,
        createApiKey,
      }) => {
        // GIVEN: the supplier desk on its public origin, with the MCP server on,
        // the token refresh, and the nightly job that starts it through the app's
        // own trigger route; an admin holding an API key for that job
        await startServerWithSchema(
          {
            name: 'cabinet-roussel',
            auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
            tables: [supplierTokensTable],
            automations: [refreshSupplierTokens, nightlyRefreshViaOwnOrigin],
          },
          { env: { MCP_ENABLED: 'true', BASE_URL: OWN_ORIGIN } }
        )
        await executeQuery(
          "INSERT INTO supplier_accounts (id, supplier, api_token) VALUES (1, 'Papeterie Morel', 'tok_live_M4rQ7vXc2Lp9')"
        )
        const { user: admin } = await createAuthenticatedAdmin({
          email: 'marc@cabinet-roussel.test',
        })
        const nightlyKey = await createApiKey({ name: 'nightly-refresh' })

        // WHEN: the admin starts the refresh on the trigger route
        const byRoute = await request.post('/api/automations/refresh-supplier-tokens/trigger', {
          data: {},
        })
        expect(byRoute.ok(), await byRoute.text()).toBe(true)
        const routeRunId = ((await byRoute.json()) as { id: string }).id

        // AND: from her MCP client
        await mcpClient.connect('http', asApiKey(nightlyKey.key))
        const byMcp = await mcpClient.callToolRaw(
          'cabinet-roussel_automation_refresh-supplier-tokens',
          {}
        )
        expect('error' in byMcp).toBe(false)

        // AND: the nightly job starts it through the app's own origin with her key
        const nightly = await request.post('/api/automations/nightly-refresh/webhook', {
          data: { key: nightlyKey.key },
        })
        expect(nightly.status()).toBe(200)

        // THEN (CONTROL): the refresh ran three times
        expect(await countRunsByName(executeQuery, 'refresh-supplier-tokens')).toBe(3)

        // AND: the audit trail holds one reveal per start, each by the admin
        const audit = await request.get(
          `/api/admin/audit-log?action=${encodeURIComponent('automation.run.write_only_revealed')}`
        )
        expect(audit.status()).toBe(200)
        const { items } = (await audit.json()) as {
          readonly items: readonly {
            readonly actor: { readonly id: string | null }
            readonly resource: { readonly id: string }
            readonly transport: string
            readonly metadata?: Readonly<Record<string, unknown>>
          }[]
        }
        expect(items).toHaveLength(3)
        expect(items.every((entry) => entry.actor.id === admin.id)).toBe(true)

        // AND: the route start says api, and names no calling automation
        const fromRoute = items.find((entry) => entry.resource.id === routeRunId)
        expect(fromRoute?.transport).toBe('api')
        expect(fromRoute?.metadata?.['calledBy']).toBeUndefined()

        // AND: the MCP start says mcp
        const others = items.filter((entry) => entry.resource.id !== routeRunId)
        expect(others.map((entry) => entry.transport).toSorted()).toEqual(['automation', 'mcp'])

        // AND: the nightly start says automation, and names the job and its run
        const nightlyRun = await executeQuery(
          "SELECT r.id FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'nightly-refresh'"
        )
        const fromAutomation = others.find((entry) => entry.transport === 'automation')
        expect(fromAutomation?.metadata?.['calledBy']).toEqual({
          automation: 'nightly-refresh',
          runId: nightlyRun.rows[0]?.['id'],
        })
      }
    )
  })

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-012: a trigger whose run waits behind the concurrency limit past the request budget answers 202 with the run id and its status, one that ends in time still answers 200, and every run completes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(90_000)
      // GIVEN: the carrier desk, its label booking one at a time, five seconds each
      await startServerWithSchema(carrierDesk)
      await createAuthenticatedAdmin({ email: 'ines@transports-morel.test' })

      // WHEN: the integration books three labels at once over the trigger endpoint
      const triggers = await Promise.all(
        ['PKG-4410', 'PKG-4411', 'PKG-4412'].map((parcel) =>
          request.post('/api/automations/book-label/trigger', {
            data: { parcel },
            timeout: 30_000,
          })
        )
      )

      // THEN: every request got an answer: none was cut by the idle guard
      const answers = await Promise.all(
        triggers.map(async (answer) => ({
          status: answer.status(),
          body: (await answer.json()) as Readonly<Record<string, unknown>>,
        }))
      )
      // AND: the first booking ended in time and answers with its result
      const finished = answers.filter((answer) => answer.status === 200)
      expect(finished.length).toBeGreaterThanOrEqual(1)
      for (const answer of finished) {
        expect(answer.body['status']).toBe('completed')
        expect(typeof answer.body['id']).toBe('string')
      }
      // AND: a booking still waiting its turn or running when the budget ran out
      // answers that it was accepted, with the run to follow and nothing else
      const accepted = answers.filter((answer) => answer.status === 202)
      expect(accepted.length).toBeGreaterThanOrEqual(1)
      expect(finished.length + accepted.length).toBe(3)
      for (const answer of accepted) {
        expect(Object.keys(answer.body).sort()).toEqual(['runId', 'status'])
        expect(['queued', 'running']).toContain(answer.body['status'])
        expect(typeof answer.body['runId']).toBe('string')
      }

      // AND: each accepted run goes on in the background and is read to completion
      for (const answer of accepted) {
        const run = await expectRunToComplete(request, String(answer.body['runId']))
        expect(run.steps.find((step) => step.name === 'book')?.output).toEqual({ booked: true })
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-013: a trigger whose run is still running when the request budget runs out answers 202 before the idle guard would cut it, and the run completes with its output',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(90_000)
      // GIVEN: the carrier desk, whose manifest closing takes twelve seconds
      await startServerWithSchema(carrierDesk)
      await createAuthenticatedAdmin({ email: 'ines@transports-morel.test' })

      // WHEN: the integration closes the day manifest over the trigger endpoint
      const sentAt = Date.now()
      const answer = await request.post('/api/automations/close-manifest/trigger', {
        data: {},
        timeout: 30_000,
      })
      const answeredAfterMs = Date.now() - sentAt

      // THEN: it is answered 202, inside the 10-second idle guard, while the run runs
      expect(answer.status(), await answer.text()).toBe(202)
      expect(answeredAfterMs).toBeLessThan(10_000)
      const body = (await answer.json()) as { readonly runId: string; readonly status: string }
      expect(body.status).toBe('running')
      expect(typeof body.runId).toBe('string')

      // AND: the run ends on its own, its output kept in the run history
      const run = await expectRunToComplete(request, body.runId)
      expect(run.steps.find((step) => step.name === 'close')?.output).toEqual({
        manifest: 'MAN-2026-11-10',
      })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-014: a page press whose run is still running when the request budget runs out answers 202 with the run id before the idle guard would cut it, and the run completes with its output',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(90_000)
      // GIVEN: the carrier desk's day-close page, whose button closes the day
      // manifest, a run of twelve seconds
      await startServerWithSchema(carrierDayClosePage)
      await createAuthenticatedAdmin({ email: 'ines@transports-morel.test' })

      // WHEN: the press reaches the page press route, as the page's script sends it
      const sentAt = Date.now()
      const answer = await request.post('/api/automations/close-manifest/form-action', {
        data: { inputData: {} },
        timeout: 30_000,
      })
      const answeredAfterMs = Date.now() - sentAt

      // THEN: it is answered 202, inside the 10-second idle guard, while the run runs
      expect(answer.status(), await answer.text()).toBe(202)
      expect(answeredAfterMs).toBeLessThan(10_000)
      const body = (await answer.json()) as Readonly<Record<string, unknown>>
      expect(Object.keys(body).sort()).toEqual(['runId', 'status'])
      expect(body['status']).toBe('running')

      // AND: the run ends on its own, its output kept in the run history
      const run = await expectRunToComplete(request, String(body['runId']))
      expect(run.steps.find((step) => step.name === 'close')?.output).toEqual({
        manifest: 'MAN-2026-11-10',
      })
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-015: an awaited automation button whose run outlasts the request budget reads that the run goes on in the background, is given back, and shows neither its onSuccess nor its onError, while a fire-and-forget button still shows its onSuccess once the start is accepted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: the day-close page in English, its admin signed in
      await startServerWithSchema(carrierDayClosePage)
      await createAuthenticatedAdmin({ email: 'ines@transports-morel.test' })
      await page.goto('/day-close')
      const close = page.getByRole('button', { name: 'Close the day manifest' })
      await expect(close).toBeEnabled()
      const toasts = await recordToasts(page)

      // WHEN: the dispatcher presses the awaited button, whose run takes twelve seconds
      await close.click()

      // THEN: before the run ends, the page says it started and goes on in the background
      await expect(page.getByText('Started. It finishes in the background.')).toBeVisible({
        timeout: 11_000,
      })

      // AND: the button is given back, no longer busy
      await expect(close).toBeEnabled()
      await expect(close).not.toHaveAttribute('aria-busy', 'true')

      // AND: neither the success nor the failure it declares was shown, since
      // the run has reached neither yet
      expect(await toasts()).not.toContain('Manifest closed')
      expect(await toasts()).not.toContain('The manifest could not be closed')

      // AND: the run completes in the background, and still neither is shown
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                "SELECT r.status FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'close-manifest'"
              )
            ).rows.map((row) => row['status']),
          { timeout: 40_000 }
        )
        .toEqual(['completed'])
      expect(await toasts()).not.toContain('Manifest closed')

      // WHEN: the dispatcher presses the fire-and-forget button on the same automation
      await page.getByRole('button', { name: 'Start closing the manifest' }).click()

      // THEN: its success shows once the start is accepted
      await expect
        .poll(async () => (await toasts()).includes('Closing started'), { timeout: 11_000 })
        .toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-016: an awaited automation row action whose run outlasts the request budget reads that the run goes on in the background, and neither shows its onSuccess, follows its navigate, nor shows its onError',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: the manifests page in English, one manifest on it, its admin signed in
      await startServerWithSchema(carrierDayClosePage)
      await executeQuery("INSERT INTO manifests (id, day) VALUES (100, '2026-11-10')")
      await createAuthenticatedAdmin({ email: 'ines@transports-morel.test' })
      await page.goto('/manifests')
      const closeDay = page.getByRole('button', { name: 'Close day' })
      await expect(closeDay).toBeEnabled()
      const toasts = await recordToasts(page)

      // WHEN: the dispatcher presses the row's awaited action, whose run takes twelve seconds
      await closeDay.click()

      // THEN: before the run ends, the page says it started and goes on in the background
      await expect(page.getByText('Started. It finishes in the background.')).toBeVisible({
        timeout: 11_000,
      })

      // AND: the dispatcher stays on the manifests page, since the success it
      // declares (a move to the day-close page) has not happened
      await expect(page).toHaveURL(/\/manifests$/)

      // AND: neither the success nor the failure it declares was shown
      expect(await toasts()).not.toContain('Manifest closed')
      expect(await toasts()).not.toContain('The manifest could not be closed')

      // AND: the run completes in the background, and still neither is shown
      // nor the move made
      await expect
        .poll(
          async () =>
            (
              await executeQuery(
                "SELECT r.status FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'close-manifest'"
              )
            ).rows.map((row) => row['status']),
          { timeout: 40_000 }
        )
        .toEqual(['completed'])
      expect(await toasts()).not.toContain('Manifest closed')
      await expect(page).toHaveURL(/\/manifests$/)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-017: in an app with no sign-in, a press whose write is refused because another record holds the value reads Resource not found as the run error, with and without a retry policy, and what the run may write does not change',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a workshop site with no sign-in, whose two buttons put an address
      // on a waiting list and prepare a welcome letter; one tries each write
      // twice. Anyone may add to the list and nobody may read it, no caller may
      // touch the letters, and Camille's address is already on the list
      await startServerWithSchema(openWorkshopSite)
      await executeQuery("INSERT INTO waitlist (email) VALUES ('camille.roux@example.org')")

      // THEN (control): the visitor may neither read the list nor add a letter
      const readList = await request.get('/api/tables/waitlist/records')
      expect(readList.ok()).toBe(false)
      const addLetter = await request.post('/api/tables/welcome_letters/records', {
        data: { fields: { email: 'lucas.petit@example.org' } },
      })
      expect(addLetter.ok()).toBe(false)

      // WHEN (control): she gives each button an address nobody gave
      const joined = [
        await pressOpenButton(request, 'join-once', 'lucas.petit@example.org'),
        await pressOpenButton(request, 'join-twice', 'nora.klein@example.org'),
      ]

      // THEN (control): both runs complete and both of their writes are stored,
      // the letter included, which the visitor could not have added herself
      expect(joined.map((run) => run.status)).toEqual(['completed', 'completed'])
      expect(await storedAddresses(executeQuery, 'waitlist')).toEqual([
        'camille.roux@example.org',
        'lucas.petit@example.org',
        'nora.klein@example.org',
      ])
      expect(await storedAddresses(executeQuery, 'welcome_letters')).toEqual([
        'lucas.petit@example.org',
        'nora.klein@example.org',
      ])

      // WHEN: she gives each button Camille's address
      const once = await pressOpenButton(request, 'join-once', 'camille.roux@example.org')
      const twice = await pressOpenButton(request, 'join-twice', 'camille.roux@example.org')

      // THEN: each run reads Resource not found, tried once or twice
      expect([once.error, twice.error]).toEqual(['Resource not found', 'Resource not found'])

      // AND: the reason is nowhere in either answer
      expect(JSON.stringify([once, twice])).not.toMatch(
        /unique|constraint|duplicate|failed to create/i
      )

      // AND: nothing more was stored
      expect(await storedAddresses(executeQuery, 'waitlist')).toHaveLength(3)
      expect(await storedAddresses(executeQuery, 'welcome_letters')).toHaveLength(2)
    }
  )

  // ── A press is answered where the page draws its button (018 to 028) ─────────

  test(
    "APP-AUTOMATION-TRIGGER-MANUAL-018: a button placed as a card's action runs for the readers the page draws it for, and is answered to a member and a visitor it is not drawn for as an unknown name",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page open to visitors, with a button for everybody and one for the manager in a card's action
      await startDesk(printShopDesk, desk)

      // WHEN: the manager, a visitor and a member each press what they are drawn, and the last two send the manager's press again
      // THEN: what is drawn runs, and the rest is answered as an unknown name and runs nothing, as expectPressFollowsThePage asserts
      await expectPressFollowsThePage(desk, DESK_PLACES.cardAction)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-MANUAL-019: a button in a card's footer runs for the readers the page draws it for, and is answered to a member and a visitor it is not drawn for as an unknown name",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page open to visitors, with a button for everybody and one for the manager in a card's footer
      await startDesk(printShopDesk, desk)

      // WHEN: the manager, a visitor and a member each press what they are drawn, and the last two send the manager's press again
      // THEN: what is drawn runs, and the rest is answered as an unknown name and runs nothing, as expectPressFollowsThePage asserts
      await expectPressFollowsThePage(desk, DESK_PLACES.cardFooter)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-MANUAL-020: a button among an item's actions runs for the readers the page draws it for, and is answered to a member and a visitor it is not drawn for as an unknown name",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page open to visitors, with a button for everybody and one for the manager in an item's actions
      await startDesk(printShopDesk, desk)

      // WHEN: the manager, a visitor and a member each press what they are drawn, and the last two send the manager's press again
      // THEN: what is drawn runs, and the rest is answered as an unknown name and runs nothing, as expectPressFollowsThePage asserts
      await expectPressFollowsThePage(desk, DESK_PLACES.itemActions)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-MANUAL-021: a button in an item's footer runs for the readers the page draws it for, and is answered to a member and a visitor it is not drawn for as an unknown name",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page open to visitors, with a button for everybody and one for the manager in an item's footer
      await startDesk(printShopDesk, desk)

      // WHEN: the manager, a visitor and a member each press what they are drawn, and the last two send the manager's press again
      // THEN: what is drawn runs, and the rest is answered as an unknown name and runs nothing, as expectPressFollowsThePage asserts
      await expectPressFollowsThePage(desk, DESK_PLACES.itemFooter)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-MANUAL-022: a button in a sheet's footer runs for the readers the page draws it for, and is answered to a member and a visitor it is not drawn for as an unknown name",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page open to visitors, with a button for everybody and one for the manager in a sheet's footer
      await startDesk(printShopDesk, desk)

      // WHEN: the manager, a visitor and a member each press what they are drawn, and the last two send the manager's press again
      // THEN: what is drawn runs, and the rest is answered as an unknown name and runs nothing, as expectPressFollowsThePage asserts
      await expectPressFollowsThePage(desk, DESK_PLACES.sheetFooter)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-MANUAL-023: a button in a dialog's footer runs for the readers the page draws it for, and is answered to a member and a visitor it is not drawn for as an unknown name",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page open to visitors, with a button for everybody and one for the manager in a dialog's footer
      await startDesk(printShopDesk, desk)

      // WHEN: the manager, a visitor and a member each press what they are drawn, and the last two send the manager's press again
      // THEN: what is drawn runs, and the rest is answered as an unknown name and runs nothing, as expectPressFollowsThePage asserts
      await expectPressFollowsThePage(desk, DESK_PLACES.dialogFooter)
    }
  )

  test(
    "APP-AUTOMATION-TRIGGER-MANUAL-024: a button in a container inside a card's footer runs for the readers the page draws it for, and is answered to a member and a visitor it is not drawn for as an unknown name",
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: the same two buttons in a container inside a card's footer
      await startDesk(printShopDesk, desk)

      // WHEN: the manager, a visitor and a member each press what they are drawn, and the last two send the manager's press again
      // THEN: what is drawn runs, and the rest is answered as an unknown name and runs nothing, as expectPressFollowsThePage asserts
      await expectPressFollowsThePage(desk, DESK_PLACES.footerContainer)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-025: a row action in a column kept for whoever administers the accounts runs for her, and is answered to a member the table draws no such column for as an unknown name',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a table of orders whose column of actions is drawn for whoever administers the accounts
      await startDesk(printShopDesk, desk)

      // WHEN: the manager presses the action on an order's row
      await signIn(MANAGER)
      await page.goto('/orders')
      const { status, sent } = await pressDrawn(page, ROW_ERASE)

      // THEN: it runs once
      expect(status).toBe(200)
      expect(await ranOnTheDesk(executeQuery)).toEqual([ROW_ERASE.automation])

      // WHEN: a member opens the same table, and sends the manager's press again
      await signIn(ASSISTANT)
      await page.goto('/orders')
      await expect(page.getByRole('cell', { name: 'Menus for Chez Lucette' })).toBeVisible()

      // THEN: her table has no such action, her press is answered as an unknown
      // name whether or not it names the row, and nothing more ran
      await expectNotDrawn(page, ROW_ERASE)
      await expectAnsweredAsUnknown(page, ROW_ERASE.automation, sent)
      await expectAnsweredAsUnknown(page, ROW_ERASE.automation, { inputData: {} })
      expect(await ranOnTheDesk(executeQuery)).toEqual([ROW_ERASE.automation])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-026: a button in a dialog runs for the reader the page draws an opening button for, and is answered to a member and a visitor whose page has no way to open it as an unknown name',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a dialog everybody could read, opened by a button drawn for the manager alone
      await startDesk(printShopDesk, desk)

      // WHEN: the manager opens it and presses its button
      await signIn(MANAGER)
      await page.goto('/desk')
      await page.getByRole('button', { name: 'Open the year end' }).click()
      const { status, sent } = await pressDrawn(page, YEAR_END)

      // THEN: it runs once
      expect(status).toBe(200)
      expect(await ranOnTheDesk(executeQuery)).toEqual([YEAR_END.automation])

      // WHEN: a visitor, then a member, opens the page and sends the manager's press again
      // THEN: neither page carries the dialog, and nothing more ran
      await signOut()
      for (const reader of ['visitor', 'member'] as const) {
        if (reader === 'member') await signIn(ASSISTANT)
        await page.goto('/desk')
        await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()
        await expectNotDrawn(page, YEAR_END)
        await expectAnsweredAsUnknown(page, YEAR_END.automation, sent)
        expect(await ranOnTheDesk(executeQuery), reader).toEqual([YEAR_END.automation])
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-027: a page button whose automation declares who may start it runs for those alone: a role list, everybody signed in, or everybody',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: a page open to visitors drawing three buttons to everybody, whose automations may
      // be started by the managers, by everybody signed in, and by everybody
      // WHEN: a visitor, a member and the manager each press the three
      // THEN: each starts what its automation lets her start, the rest is refused and never ran
      await expectDeclaredStartersAlonePress(desk)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-028: a button field whose automation declares who may start it runs for those alone, though its trigger asks for a lower role',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: orders with a button field, whose automation asks for a member and is started by managers alone
      // WHEN: a member, then the manager, press it on an order she may change
      // THEN: the member is answered as an unknown button is and nothing ran, the manager's press runs once
      await expectDeclaredStartersAlonePressARow(desk)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-029: a person the automation no longer names among its starters still reads the run she started, and replaying it is answered as an unknown run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
      executeQuery,
    }) => {
      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      // GIVEN: an automation asking for a member and started by managers alone
      await startDesk(rowButtonDesk, desk)

      // WHEN: a manager starts it, then becomes a member and replays her run
      // THEN: she reads the run and may not replay it, as expectFormerManagerReplaysNothing asserts
      await expectFormerManagerReplaysNothing(desk)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-MANUAL-REGRESSION: user can complete full manual trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      createApiKey,
      mcpClient,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signIn,
      signOut,
      executeQuery,
      page,
    }) => {
      // The bookkeeping desk, plus an admin-default export that writes a log row.
      await startServerWithSchema(
        {
          ...bookkeepingDesk,
          tables: [
            {
              id: 1,
              name: 'action_log',
              fields: [{ id: 1, name: 'action', type: 'single-line-text' as const }],
            },
            supplierTokensTable,
          ],
          automations: [
            ...bookkeepingDesk.automations,
            refreshSupplierTokens,
            {
              name: 'admin-export',
              trigger: { type: 'manual' as const, label: 'Export Data' },
              actions: [
                {
                  name: 'log',
                  type: 'record' as const,
                  operator: 'create' as const,
                  props: { table: 'action_log', data: { action: 'exported' } },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember({ email: 'lea@cabinet-roussel.test' })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-004: the trigger route refuses the narrowed automation to a member', async () => {
        const narrowed = await request.post('/api/automations/publish-price-list/trigger', {
          data: {},
        })
        expect(narrowed.status()).toBe(404)
        const open = await request.post('/api/automations/file-expense-note/trigger', { data: {} })
        expect(open.ok()).toBe(true)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-003: defaults requiredRole to admin', async () => {
        const res = await request.post('/api/automations/admin-export/trigger', { data: {} })
        expect(res.status()).toBe(404)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-006: the member lists only what she may start', async () => {
        const listing = (await (await request.get('/api/automations')).json()) as ReadonlyArray<{
          readonly name: string
        }>
        expect(listing.map((automation) => automation.name)).toEqual(['file-expense-note'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-005: the MCP road neither offers nor runs it', async () => {
        const memberKey = await createApiKey({ name: 'lea-assistant' })
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const offered = (await mcpClient.listTools()).tools
          .map((tool) => tool.name)
          .filter((name) => name.startsWith('cabinet-roussel_automation_'))
        expect(offered).toEqual(['cabinet-roussel_automation_file-expense-note'])
        const narrowed = await mcpClient.callToolRaw(
          'cabinet-roussel_automation_publish-price-list',
          {}
        )
        expect('error' in narrowed).toBe(true)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-010: a revealing automation refuses the member on the route and over MCP', async () => {
        const byMember = await request.post('/api/automations/refresh-supplier-tokens/trigger', {
          data: {},
        })
        expect(byMember.status()).toBe(404)
        const called = await mcpClient.callToolRaw(
          'cabinet-roussel_automation_refresh-supplier-tokens',
          {}
        )
        expect('error' in called).toBe(true)
      })

      await createAuthenticatedAdmin({ email: 'marc@cabinet-roussel.test' })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-001: manual trigger invokable via API', async () => {
        const res = await request.post('/api/automations/admin-export/trigger', { data: {} })
        expect(res.ok()).toBeTruthy()
        const logRes = await request.get('/api/tables/action_log/records')
        const logs = await logRes.json()
        expect(logs.records.length).toBeGreaterThanOrEqual(1)
        expect(logs.records[0].fields.action).toBe('exported')
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-002: supports label and requiredRole', async () => {
        // Label is UI-facing — verified in schema; requiredRole covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-REGRESSION-2: an admin still starts the narrowed automation and lists everything', async () => {
        const byAdmin = await request.post('/api/automations/publish-price-list/trigger', {
          data: {},
        })
        expect(byAdmin.ok()).toBe(true)
        const listing = (await (await request.get('/api/automations')).json()) as ReadonlyArray<{
          readonly name: string
        }>
        expect(listing.map((automation) => automation.name).sort()).toEqual([
          'admin-export',
          'close-books',
          'file-expense-note',
          'publish-price-list',
          'refresh-supplier-tokens',
          'stripe-payments',
        ])
        const revealing = await request.post('/api/automations/refresh-supplier-tokens/trigger', {
          data: {},
        })
        expect(revealing.ok()).toBe(true)
      })

      // ── Story 3: a warehouse desk reads the input of a run started over the API
      const filedFor = async (sku: string) => {
        const listed = (await (
          await request.get('/api/tables/restock_requests/records')
        ).json()) as { readonly records: readonly { readonly fields: RestockRequestRow }[] }
        return listed.records.map((row) => row.fields).find((row) => row.input_sku === sku)
      }

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-007 + APP-AUTOMATION-TRIGGER-MANUAL-008: Boot the warehouse desk', async () => {
        await startServerWithSchema(restockDesk, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'nadia@entrepot-lebrun.test' })
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-007: a bare body is the run input, and still trigger.data', async () => {
        const started = await request.post('/api/automations/request-restock/trigger', {
          data: { warehouse: 'north', sku: 'FLR-204' },
        })
        expect(started.ok()).toBe(true)
        const filed = await filedFor('FLR-204')
        expect(filed?.input_warehouse).toBe('north')
        expect(filed?.data_warehouse).toBe('north')
        expect(filed?.body_warehouse).toBe('north')
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-008: a sole input envelope is unwrapped, the raw body kept', async () => {
        const started = await request.post('/api/automations/request-restock/trigger', {
          data: { input: { warehouse: 'south', sku: 'CHR-118' } },
        })
        expect(started.ok()).toBe(true)
        const filed = await filedFor('CHR-118')
        expect(filed?.input_warehouse).toBe('south')
        expect(filed?.wrapped_body_warehouse).toBe('south')
      })

      await test.step("APP-AUTOMATION-TRIGGER-MANUAL-009: a code step's inputData reads trigger.input", async () => {
        await startServerWithSchema(quoteDesk, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'nadia@entrepot-lebrun.test' })
        const started = await request.post('/api/automations/quote-restock/trigger', {
          data: { warehouse: 'north', quantity: 12 },
        })
        expect(started.ok()).toBe(true)
        const runId = ((await started.json()) as { id: string }).id
        const run = (await (await request.get(`/api/automations/runs/${runId}`)).json()) as {
          steps: { name: string; output?: { quote?: string } }[]
        }
        expect(run.steps.find((step) => step.name === 'quote')?.output?.quote).toBe('north:12')
      })

      await test.step("APP-AUTOMATION-TRIGGER-MANUAL-011: a revealing start's audit entry names its road: api, mcp, or automation with the automation and its run", async () => {
        // A public origin turns on the cross-site check of the sign-in routes:
        // from here on, every request carries the app's own origin.
        await page.context().setExtraHTTPHeaders({ origin: OWN_ORIGIN })
        await startServerWithSchema(
          {
            name: 'cabinet-roussel',
            auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
            tables: [supplierTokensTable],
            automations: [refreshSupplierTokens, nightlyRefreshViaOwnOrigin],
          },
          { env: { MCP_ENABLED: 'true', BASE_URL: OWN_ORIGIN }, freshDatabase: true }
        )
        await executeQuery(
          "INSERT INTO supplier_accounts (id, supplier, api_token) VALUES (1, 'Papeterie Morel', 'tok_live_M4rQ7vXc2Lp9')"
        )
        await createAuthenticatedAdmin({ email: 'marc@cabinet-roussel.test' })
        const nightlyKey = await createApiKey({ name: 'nightly-refresh' })
        const byRoute = await request.post('/api/automations/refresh-supplier-tokens/trigger', {
          data: {},
        })
        const routeRunId = ((await byRoute.json()) as { id: string }).id
        await mcpClient.connect('http', asApiKey(nightlyKey.key))
        await mcpClient.callToolRaw('cabinet-roussel_automation_refresh-supplier-tokens', {})
        const nightly = await request.post('/api/automations/nightly-refresh/webhook', {
          data: { key: nightlyKey.key },
        })
        expect(nightly.status()).toBe(200)
        const audit = await request.get(
          `/api/admin/audit-log?action=${encodeURIComponent('automation.run.write_only_revealed')}`
        )
        const { items } = (await audit.json()) as {
          readonly items: readonly {
            readonly resource: { readonly id: string }
            readonly transport: string
            readonly metadata?: Readonly<Record<string, unknown>>
          }[]
        }
        expect(items.find((entry) => entry.resource.id === routeRunId)?.transport).toBe('api')
        expect(items.map((entry) => entry.transport).toSorted()).toEqual([
          'api',
          'automation',
          'mcp',
        ])
        const fromAutomation = items.find((entry) => entry.transport === 'automation')
        expect(fromAutomation?.metadata?.['calledBy']).toMatchObject({
          automation: 'nightly-refresh',
        })
      })

      // ── Story 4: a carrier desk whose runs outlast the request
      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-012 + APP-AUTOMATION-TRIGGER-MANUAL-013 + APP-AUTOMATION-TRIGGER-MANUAL-014 + APP-AUTOMATION-TRIGGER-MANUAL-015 + APP-AUTOMATION-TRIGGER-MANUAL-016: Boot the carrier desk, its day-close and manifests pages', async () => {
        await startServerWithSchema(carrierDayClosePage, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'ines@transports-morel.test' })
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-012: a run queued past the budget answers 202, one in time 200', async () => {
        const answers = await Promise.all(
          ['PKG-4410', 'PKG-4411', 'PKG-4412'].map(async (parcel) => {
            const answer = await request.post('/api/automations/book-label/trigger', {
              data: { parcel },
              timeout: 30_000,
            })
            return {
              status: answer.status(),
              body: (await answer.json()) as Readonly<Record<string, unknown>>,
            }
          })
        )
        const finished = answers.filter((answer) => answer.status === 200)
        const accepted = answers.filter((answer) => answer.status === 202)
        expect(finished.length).toBeGreaterThanOrEqual(1)
        expect(accepted.length).toBeGreaterThanOrEqual(1)
        expect(finished.length + accepted.length).toBe(3)
        for (const answer of finished) expect(answer.body['status']).toBe('completed')
        for (const answer of accepted) {
          expect(Object.keys(answer.body).sort()).toEqual(['runId', 'status'])
          expect(['queued', 'running']).toContain(answer.body['status'])
          const run = await expectRunToComplete(request, String(answer.body['runId']))
          expect(run.steps.find((step) => step.name === 'book')?.output).toEqual({ booked: true })
        }
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-013: a run still running answers 202 inside the idle guard', async () => {
        const sentAt = Date.now()
        const answer = await request.post('/api/automations/close-manifest/trigger', {
          data: {},
          timeout: 30_000,
        })
        expect(answer.status(), await answer.text()).toBe(202)
        expect(Date.now() - sentAt).toBeLessThan(10_000)
        const body = (await answer.json()) as { readonly runId: string; readonly status: string }
        expect(body.status).toBe('running')
        const run = await expectRunToComplete(request, body.runId)
        expect(run.steps.find((step) => step.name === 'close')?.output).toEqual({
          manifest: 'MAN-2026-11-10',
        })
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-014: a page press still running answers 202 inside the idle guard', async () => {
        const sentAt = Date.now()
        const answer = await request.post('/api/automations/close-manifest/form-action', {
          data: { inputData: {} },
          timeout: 30_000,
        })
        expect(answer.status(), await answer.text()).toBe(202)
        expect(Date.now() - sentAt).toBeLessThan(10_000)
        const body = (await answer.json()) as Readonly<Record<string, unknown>>
        expect(Object.keys(body).sort()).toEqual(['runId', 'status'])
        expect(body['status']).toBe('running')
        const run = await expectRunToComplete(request, String(body['runId']))
        expect(run.steps.find((step) => step.name === 'close')?.output).toEqual({
          manifest: 'MAN-2026-11-10',
        })
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-015: an awaited button past the budget reads that the run goes on, a fire-and-forget one shows its onSuccess', async () => {
        await page.goto('/day-close')
        const close = page.getByRole('button', { name: 'Close the day manifest' })
        await expect(close).toBeEnabled()
        const toasts = await recordToasts(page)
        await close.click()
        await expect(page.getByText('Started. It finishes in the background.')).toBeVisible({
          timeout: 11_000,
        })
        await expect(close).toBeEnabled()
        await expect(close).not.toHaveAttribute('aria-busy', 'true')
        expect(await toasts()).not.toContain('Manifest closed')
        expect(await toasts()).not.toContain('The manifest could not be closed')
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  "SELECT r.status FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'close-manifest'"
                )
              ).rows.every((row) => row['status'] === 'completed'),
            { timeout: 40_000 }
          )
          .toBe(true)
        expect(await toasts()).not.toContain('Manifest closed')
        await page.getByRole('button', { name: 'Start closing the manifest' }).click()
        await expect
          .poll(async () => (await toasts()).includes('Closing started'), { timeout: 11_000 })
          .toBe(true)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-016: an awaited row action past the budget reads that the run goes on, and neither shows its outcome nor follows its navigate', async () => {
        await executeQuery("INSERT INTO manifests (id, day) VALUES (100, '2026-11-10')")
        await page.goto('/manifests')
        const closeDay = page.getByRole('button', { name: 'Close day' })
        await expect(closeDay).toBeEnabled()
        const toasts = await recordToasts(page)
        await closeDay.click()
        await expect(page.getByText('Started. It finishes in the background.')).toBeVisible({
          timeout: 11_000,
        })
        await expect(page).toHaveURL(/\/manifests$/)
        expect(await toasts()).not.toContain('Manifest closed')
        expect(await toasts()).not.toContain('The manifest could not be closed')
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  "SELECT r.status FROM system.automation_runs r JOIN system.automation_definitions d ON d.id = r.automation_id WHERE d.name = 'close-manifest'"
                )
              ).rows.every((row) => row['status'] === 'completed'),
            { timeout: 40_000 }
          )
          .toBe(true)
        expect(await toasts()).not.toContain('Manifest closed')
        await expect(page).toHaveURL(/\/manifests$/)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-017: with no sign-in, a refused press reads Resource not found, and what the run may write does not change', async () => {
        await startServerWithSchema(openWorkshopSite, { freshDatabase: true })
        await executeQuery("INSERT INTO waitlist (email) VALUES ('camille.roux@example.org')")
        expect((await request.get('/api/tables/waitlist/records')).ok()).toBe(false)
        const joined = [
          await pressOpenButton(request, 'join-once', 'lucas.petit@example.org'),
          await pressOpenButton(request, 'join-twice', 'nora.klein@example.org'),
        ]
        expect(joined.map((run) => run.status)).toEqual(['completed', 'completed'])
        const once = await pressOpenButton(request, 'join-once', 'camille.roux@example.org')
        const twice = await pressOpenButton(request, 'join-twice', 'camille.roux@example.org')
        expect([once.error, twice.error]).toEqual(['Resource not found', 'Resource not found'])
        expect(JSON.stringify([once, twice])).not.toMatch(
          /unique|constraint|duplicate|failed to create/i
        )
        expect(await storedAddresses(executeQuery, 'waitlist')).toHaveLength(3)
        expect(await storedAddresses(executeQuery, 'welcome_letters')).toEqual([
          'lucas.petit@example.org',
          'nora.klein@example.org',
        ])
      })

      const desk = {
        page,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        signOut,
        executeQuery,
      }

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-018 + APP-AUTOMATION-TRIGGER-MANUAL-019 + APP-AUTOMATION-TRIGGER-MANUAL-020 + APP-AUTOMATION-TRIGGER-MANUAL-021 + APP-AUTOMATION-TRIGGER-MANUAL-022 + APP-AUTOMATION-TRIGGER-MANUAL-023 + APP-AUTOMATION-TRIGGER-MANUAL-024: a button kept for the manager runs for her alone, in a card, an item, a sheet and a dialog', async () => {
        await startDesk(printShopDesk, desk)
        const sent = await pressAllAsTheManager(desk)
        await signOut()
        await pressAllAsAnotherReader(desk, sent)
        await signIn(ASSISTANT)
        await pressAllAsAnotherReader(desk, sent)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-025 + APP-AUTOMATION-TRIGGER-MANUAL-026: a member is drawn neither the column kept from her nor the dialog nothing opens, and naming no row changes nothing', async () => {
        await page.goto('/orders')
        await expect(page.getByRole('cell', { name: 'Menus for Chez Lucette' })).toBeVisible()
        await expectNotDrawn(page, ROW_ERASE)
        for (const { automation } of [ROW_ERASE, YEAR_END]) {
          await expectAnsweredAsUnknown(page, automation, { inputData: {} })
        }
        const ran = await ranOnTheDesk(executeQuery)
        expect(ran.filter((entry) => entry === ROW_ERASE.automation)).toHaveLength(1)
        expect(ran.filter((entry) => entry === YEAR_END.automation)).toHaveLength(1)
        await signOut()
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-027: a page button runs for those its automation says may start it: a role list, everybody signed in, or everybody', async () => {
        await expectDeclaredStartersAlonePress(desk)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-028: a button field runs for those its automation says may start it, though its trigger asks for a lower role', async () => {
        await expectDeclaredStartersAlonePressARow(desk)
      })

      await test.step('APP-AUTOMATION-TRIGGER-MANUAL-029: a person the automation no longer names among its starters reads the run she started, and may not replay it', async () => {
        await expectFormerManagerReplaysNothing(desk)
      })
    }
  )
})
