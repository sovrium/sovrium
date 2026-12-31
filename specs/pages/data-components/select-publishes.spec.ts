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
import type { Page } from '@playwright/test'

/**
 * Pick one option of a config `select`.
 *
 * The control is an ISLAND — a combobox trigger plus a listbox — not a native
 * `<select>`, so `selectOption` throws "Element is not a <select> element" and
 * the test would fail on its DRIVING rather than on the behaviour under test.
 */
const pick = async (page: Page, name: string, option: string): Promise<void> => {
  await page.getByRole('combobox', { name }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the shared-filter PUBLISHER half.
 *
 * Source: src/domain/models/app/pages/components/data-source-publishers.ts — `SharedFilterPublisherSchema`
 * Source: src/domain/models/app/pages/components/component-types/form-controls/select.ts — `publishes`
 *
 * `bindTo` + `sharedFilter` describes a component that CONSUMES a published param bag; `publishes`
 * declares what a control CONTRIBUTES to one. Without it a config author could declare a subscriber
 * and have no way to declare what it listens to.
 *
 * ONE CHANNEL, MANY CONTRIBUTORS. `publishes.bindTo` names the CHANNEL, not the control's own id,
 * because a directory may drive ONE grid from TWO selectors and a subscriber's `bindTo` names a
 * single channel. `-002` is the assertion that pins it: both params must arrive in the SAME
 * request, which a one-publisher-per-subscriber design could not produce.
 *
 * WHICH ASSERTIONS DISCRIMINATE. `-001` is a positive control — the selects render and resolve
 * their options — and it must keep passing so an implementation cannot satisfy `-002` by replacing
 * the controls with something else. `-002` and `-003` are the ones that can only pass with a
 * publisher.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Console Admin' }

/**
 * A bounded `toPass` window. The default is the whole test timeout, so an unbounded window would
 * turn a missing publisher into a three-minute failure.
 */
const MERGE_WINDOW = { timeout: 8000 }

/** Captured `/api/admin/roles` request URLs, newest last. */
const captureRoleReads = (page: Page): string[] => {
  const seen: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/admin/roles')) seen.push(request.url())
  })
  return seen
}

/**
 * A directory driven by two sibling filters on ONE channel.
 *
 * The grid names the channel, not either control: that is what lets a second
 * filter be added without touching the grid, and what makes both params arrive
 * in one request.
 */
/** One page carrying whatever channel wiring the refusal case is about. */
const withComponents = (components: readonly unknown[]) =>
  ({
    name: 'shared-filter-refusal-app',
    // `as const` on the WHOLE object: without it `auth.strategies` widens to
    // `{ type: string }[]` and no longer matches the discriminated tuple the
    // app schema declares.
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    pages: [
      {
        id: 'roles',
        name: 'roles',
        path: '/roles',
        meta: { lang: 'en-US', title: 'Roles', description: 'Roles directory' },
        components,
      },
    ],
  }) as const

/** A select contributing one param to the `roles-filter` channel. */
const publisher = (id: string, param: string) => ({
  type: 'select',
  props: { id, label: id },
  options: [{ value: 'x', label: 'X' }],
  publishes: { bindTo: 'roles-filter', param },
})

const publisherApp = {
  name: 'select-publishes-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'roles',
      name: 'roles',
      path: '/roles',
      meta: { lang: 'en-US', title: 'Roles', description: 'Roles directory' },
      components: [
        {
          type: 'select',
          props: { id: 'tier-filter', label: 'Filter by tier' },
          options: [
            { value: 'admin', label: 'Admin' },
            { value: 'member', label: 'Member' },
          ],
          publishes: { bindTo: 'roles-filter', param: 'tier' },
        },
        {
          type: 'select',
          props: { id: 'state-filter', label: 'Filter by state' },
          options: [
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived' },
          ],
          publishes: { bindTo: 'roles-filter', param: 'state' },
        },
        {
          type: 'table',
          props: { id: 'roles-grid', 'aria-label': 'Roles' },
          dataSource: {
            system: {
              endpoint: '/api/admin/roles',
              rowsKey: 'roles',
              idKey: 'name',
              bindTo: 'roles-filter',
              sharedFilter: {},
            },
          },
          columns: [{ field: 'name', label: 'Name' }],
        },
      ],
    },
  ],
} as const

/**
 * An audit log that hides reads by its own static query (`reads=false`), with a
 * "Show reads" switch publishing `reads` on the grid's channel. Turned off, a
 * switch publishes an empty value, which must leave the static value standing:
 * no `reads` at all is the endpoint's "everything", reads included.
 */
const auditReadsApp = {
  name: 'switch-keeps-static-query-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'audit',
      name: 'audit',
      path: '/audit',
      meta: { lang: 'en-US', title: 'Audit log', description: 'Who did what' },
      components: [
        {
          type: 'switch',
          props: { 'data-testid': 'show-reads', label: 'Show reads' },
          publishes: { bindTo: 'audit-filter', param: 'reads' },
        },
        {
          type: 'table',
          props: { id: 'audit-grid', 'aria-label': 'Audit log' },
          dataSource: {
            system: {
              endpoint: '/api/admin/audit-log',
              rowsKey: 'items',
              idKey: 'id',
              query: { reads: 'false' },
              bindTo: 'audit-filter',
              sharedFilter: { params: ['reads'] },
            },
          },
          columns: [{ field: 'action', label: 'Action' }],
        },
      ],
    },
  ],
} as const

/** Captured `/api/admin/audit-log` request URLs, newest last. */
const captureAuditReads = (page: Page): string[] => {
  const seen: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/admin/audit-log') seen.push(request.url())
  })
  return seen
}

/** The `reads` param of every captured audit read, `null` where none was sent. */
const readsParams = (urls: readonly string[]): readonly (string | null)[] =>
  urls.map((url) => new URL(url).searchParams.get('reads'))

// ============================================================================
// More controls publish (DEC-610): a choice, a toggle, a range, a period and a
// search box each narrow a table-bound grid through a CONDITION on the channel.
//
// The deals are seeded so every control keeps a different set:
//
//   stage = lead            → Globex pilot, Initech audit
//   stage in (won, lost)    → Acme renewal, Umbrella expansion
//   hot = true              → Acme renewal, Initech audit
//   amount <= 40000         → every deal but Umbrella expansion
//   closing in this month   → Acme renewal, Globex pilot
//   full text "Initech"     → Initech audit
// ============================================================================

const DEALS = {
  id: 1,
  name: 'deals',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    {
      id: 2,
      name: 'stage',
      type: 'single-select',
      options: [{ value: 'lead' }, { value: 'won' }, { value: 'lost' }],
    },
    { id: 3, name: 'amount', type: 'number' },
    { id: 4, name: 'closing', type: 'date' },
    { id: 5, name: 'hot', type: 'checkbox' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
} as const

/** `YYYY-MM-DD` of day `day` in the month `offset` months from now. */
const dayOfMonth = (offset: number, day: number): string => {
  const now = new Date()
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, day))
  return date.toISOString().slice(0, 10)
}

const dealRows = (): string[] => [
  `INSERT INTO deals (id, title, stage, amount, closing, hot) VALUES (100, 'Acme renewal', 'won', 12000, '${dayOfMonth(0, 10)}', TRUE)`,
  `INSERT INTO deals (id, title, stage, amount, closing, hot) VALUES (101, 'Globex pilot', 'lead', 3000, '${dayOfMonth(0, 20)}', FALSE)`,
  `INSERT INTO deals (id, title, stage, amount, closing, hot) VALUES (102, 'Initech audit', 'lead', 800, '${dayOfMonth(-1, 15)}', TRUE)`,
  `INSERT INTO deals (id, title, stage, amount, closing, hot) VALUES (103, 'Umbrella expansion', 'lost', 45000, '${dayOfMonth(1, 5)}', FALSE)`,
]

const EVERY_DEAL = ['Acme renewal', 'Globex pilot', 'Initech audit', 'Umbrella expansion']

const PIPELINE_GRID = {
  type: 'table',
  props: { id: 'deals-grid', 'data-testid': 'deals-grid' },
  dataSource: { table: 'deals', bindTo: 'deals', sharedFilter: {} },
  columns: [
    { field: 'title', label: 'Title' },
    { field: 'stage', label: 'Stage' },
  ],
}

/** A pipeline page holding `controls` above the deals grid. */
const pipelineApp = (controls: readonly unknown[]) =>
  ({
    name: 'control-publishers-app',
    tables: [DEALS],
    pages: [
      {
        name: 'pipeline',
        path: '/pipeline',
        meta: { lang: 'en-GB', title: 'Pipeline', description: 'Deals narrowed by controls' },
        components: [...controls, PIPELINE_GRID],
      },
    ],
  }) as const

/** Record titles visible in the deals grid, header and add-row excluded. */
const dealTitles = (page: Page) =>
  page
    .getByTestId('deals-grid')
    .getByRole('row')
    .evaluateAll((rows) =>
      rows
        // The empty-state row is one cell spanning every column: not a record.
        .filter(
          (row) =>
            !row.hasAttribute('data-add-row') &&
            row.querySelector('td') !== null &&
            row.querySelector('td[colspan]') === null
        )
        .map((row) => row.querySelector('td')?.textContent?.trim() ?? '')
    )

/** Every control criterion starts from the whole pipeline — the positive control. */
const openPipeline = async (page: Page): Promise<void> => {
  await page.goto('/pipeline')
  await expect.poll(() => dealTitles(page), MERGE_WINDOW).toEqual(EVERY_DEAL)
}

/**
 * A `deals` channel fed by a search box (`q`) and a period picker publishing
 * its ends as `from` and `to`, with a grid consuming `params` from it.
 */
const rangeParamsApp = (params: readonly string[]) => {
  const app = pipelineApp([
    {
      type: 'search-input',
      props: { 'aria-label': 'Search deals' },
      placeholder: 'Search deals',
      publishes: { bindTo: 'deals', param: 'q' },
    },
    {
      type: 'date-range-picker',
      label: 'Closing',
      presets: ['this-month'],
      publishes: { bindTo: 'deals', params: { from: 'from', to: 'to' } },
    },
  ])
  return {
    ...app,
    pages: [
      {
        ...app.pages[0],
        components: [
          app.pages[0].components[0],
          app.pages[0].components[1],
          {
            ...PIPELINE_GRID,
            dataSource: { table: 'deals', bindTo: 'deals', sharedFilter: { params } },
          },
        ],
      },
    ],
  }
}

/** Validate a config written to a temp file, then remove it. */
const validateConfig = async (config: unknown) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-range-params-'))
  const path = join(dir, 'app.yaml')
  await writeFile(path, JSON.stringify(config), 'utf-8')
  try {
    return await captureCliCommand('validate', [path])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A Stage select publishing `stage` on the deals channel, mirrored in the page address. */
const STAGE_PUBLISHER = {
  type: 'native-select',
  props: { id: 'stage-filter', label: 'Stage' },
  emptyOption: { label: 'Every stage' },
  publishes: { bindTo: 'deals', param: 'stage', url: true },
  options: [
    { label: 'Lead', value: 'lead' },
    { label: 'Won', value: 'won' },
    { label: 'Lost', value: 'lost' },
  ],
}

/** A « Hot deals only » switch publishing `hot` in the page address. */
const HOT_PUBLISHER = {
  type: 'switch',
  props: { 'data-testid': 'hot-only', label: 'Hot deals only' },
  publishes: { bindTo: 'deals', param: 'hot', url: true },
}

/**
 * The pipeline under a « More filters » popover whose panel holds `controls`,
 * the grid subscribed to the deals channel for `params`.
 */
const popoverPipelineApp = <C>(controls: readonly C[], params: readonly string[]) => ({
  ...pipelineApp([]),
  pages: [
    {
      ...pipelineApp([]).pages[0],
      components: [
        {
          type: 'popover',
          children: [{ type: 'button', props: { label: 'More filters' } }, ...controls],
        },
        {
          ...PIPELINE_GRID,
          dataSource: { table: 'deals', bindTo: 'deals', sharedFilter: { params } },
        },
      ],
    },
  ],
})

/** The panel holding the Stage select (APP-PAGES-SHARED-FILTER-PUBLISH-019). */
const popoverStageApp = popoverPipelineApp([STAGE_PUBLISHER], ['stage'])

/** The panel holding the « Hot deals only » switch (APP-PAGES-SHARED-FILTER-PUBLISH-020). */
const popoverHotApp = popoverPipelineApp([HOT_PUBLISHER], ['hot'])

/**
 * One panel holding both, so the regression walks 019 and 020 on a single
 * boot.
 */
const popoverFiltersApp = popoverPipelineApp([STAGE_PUBLISHER, HOT_PUBLISHER], ['stage', 'hot'])

test.describe('US-PAGES-DATA-COMPONENTS-SELECT-PUBLISHES: shared-filter publisher', () => {
  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-001: both publishers render beside the grid they drive',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: two filter selects and the grid that subscribes to their channel
      await startServerWithSchema(publisherApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the directory is opened
      await page.goto('/roles')

      // THEN: the controls and the grid are all present. A positive control: it must keep passing
      // so an implementation cannot satisfy the rest by replacing the controls with something else.
      await expect(page.locator('#tier-filter')).toBeVisible()
      await expect(page.locator('#state-filter')).toBeVisible()
      await expect(page.locator('#roles-grid')).toBeVisible()
    }
  )

  test(
    "APP-PAGES-SHARED-FILTER-PUBLISH-002: a publisher's selection reaches the subscribed grid's request",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the directory, with its reads under observation
      await startServerWithSchema(publisherApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const reads = captureRoleReads(page)
      await page.goto('/roles')
      await expect(page.locator('#roles-grid')).toBeVisible()

      // WHEN: the operator picks a tier
      await pick(page, 'Filter by tier', 'Admin')

      // THEN: the grid re-reads with the publisher's param merged in. The key
      // is the declared `param`, NOT the control's id — guessing the id would
      // publish `?tier-filter=` to an endpoint that reads `?tier=`, a filter
      // that validates and quietly narrows nothing.
      await expect(async () => {
        expect(reads.some((url) => url.includes('tier=admin'))).toBe(true)
      }).toPass(MERGE_WINDOW)
      expect(reads.some((url) => url.includes('tier-filter='))).toBe(false)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-003: two publishers on one channel merge into ONE request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the directory under observation
      await startServerWithSchema(publisherApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const reads = captureRoleReads(page)
      await page.goto('/roles')
      await expect(page.locator('#roles-grid')).toBeVisible()

      // WHEN: both filters are set
      await pick(page, 'Filter by tier', 'Admin')
      await pick(page, 'Filter by state', 'Active')

      // THEN: ONE read carries BOTH keys. This is what the channel exists for,
      // and what a design keying the channel off the publisher's own id could
      // not express — a subscriber's `bindTo` names a single publisher.
      await expect(async () => {
        expect(
          reads.some((url) => url.includes('tier=admin') && url.includes('state=active'))
        ).toBe(true)
      }).toPass(MERGE_WINDOW)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-004: a channel that could never work is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: two controls contributing the SAME key to one channel. Each
      // emit overwrites the other and which survives is whichever the operator
      // touched last — no defensible precedence.
      await expect(
        startServerWithSchema(withComponents([publisher('a', 'tier'), publisher('b', 'tier')]))
      ).rejects.toThrow(/two shared-filter publishers contributing "tier"/)

      // ...and a subscriber consuming a key its channel never publishes, which
      // merges nothing, forever, in silence
      await expect(
        startServerWithSchema(
          withComponents([
            publisher('a', 'tier'),
            {
              type: 'table',
              props: { id: 'roles-grid' },
              dataSource: {
                system: {
                  endpoint: '/api/admin/roles',
                  rowsKey: 'roles',
                  idKey: 'name',
                  bindTo: 'roles-filter',
                  sharedFilter: { params: ['state'] },
                },
              },
              columns: [{ field: 'name' }],
            },
          ])
        )
      ).rejects.toThrow(/consuming "state" from channel "roles-filter"/)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-005: a toggle group publishes its pressed item as a condition, and releasing it restores every record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a single-choice toggle group of stages on the `deals` channel
      await startServerWithSchema(
        pipelineApp([
          {
            type: 'toggle-group',
            props: { 'data-testid': 'stages' },
            options: [
              { value: 'lead', label: 'Lead' },
              { value: 'won', label: 'Won' },
            ],
            publishes: { bindTo: 'deals', field: 'stage', operator: 'eq' },
          },
        ])
      )
      await executeQuery(dealRows())
      await openPipeline(page)

      // WHEN: the reader presses Lead
      await page.getByTestId('stages').getByText('Lead', { exact: true }).click()

      // THEN: the grid keeps the two leads
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Globex pilot', 'Initech audit'])

      // WHEN: the reader presses Lead again, leaving nothing pressed
      await page.getByTestId('stages').getByText('Lead', { exact: true }).click()

      // THEN: the condition is withdrawn and every deal is back
      await expect.poll(() => dealTitles(page), MERGE_WINDOW).toEqual(EVERY_DEAL)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-006: a multiple toggle group publishes every pressed item, which an `in` condition reads as any of them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a multiple toggle group of stages publishing `stage in (…)`
      await startServerWithSchema(
        pipelineApp([
          {
            type: 'toggle-group',
            toggleType: 'multiple',
            props: { 'data-testid': 'stages' },
            options: [
              { value: 'lead', label: 'Lead' },
              { value: 'won', label: 'Won' },
              { value: 'lost', label: 'Lost' },
            ],
            publishes: { bindTo: 'deals', field: 'stage', operator: 'in' },
          },
        ])
      )
      await executeQuery(dealRows())
      await openPipeline(page)

      // WHEN: the reader presses Won, then Lost
      await page.getByTestId('stages').getByText('Won', { exact: true }).click()
      await page.getByTestId('stages').getByText('Lost', { exact: true }).click()

      // THEN: the grid keeps the deals in EITHER stage — the last item pressed
      // alone would leave Umbrella only
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Acme renewal', 'Umbrella expansion'])
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-007: a switch contributes its condition while on, comparing the declared `value`, and withdraws it when turned off',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an "Only leads" switch publishing `stage eq lead` while on
      await startServerWithSchema(
        pipelineApp([
          {
            type: 'switch',
            props: { 'data-testid': 'only-leads', label: 'Only leads' },
            publishes: { bindTo: 'deals', field: 'stage', operator: 'eq', value: 'lead' },
          },
        ])
      )
      await executeQuery(dealRows())
      await openPipeline(page)
      const toggle = page.getByTestId('only-leads').getByRole('switch')

      // WHEN: the reader turns the switch on
      await toggle.click()

      // THEN: only the leads remain
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Globex pilot', 'Initech audit'])

      // WHEN: the reader turns it off
      await toggle.click()

      // THEN: off is not "stage eq false" — the condition is gone and every
      // deal is back
      await expect.poll(() => dealTitles(page), MERGE_WINDOW).toEqual(EVERY_DEAL)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-008: a pressed toggle with no `value` compares its field with true',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a "Hot deals" toggle publishing `hot eq <true>` while pressed
      await startServerWithSchema(
        pipelineApp([
          {
            type: 'toggle',
            props: { 'data-testid': 'hot', 'aria-label': 'Hot deals' },
            publishes: { bindTo: 'deals', field: 'hot', operator: 'eq' },
          },
        ])
      )
      await executeQuery(dealRows())
      await openPipeline(page)

      // WHEN: the reader presses the toggle
      await page.getByRole('button', { name: 'Hot deals' }).click()

      // THEN: the two hot deals remain
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Acme renewal', 'Initech audit'])
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-009: a slider publishes an upper bound once its value is set',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a maximum-amount slider from 0 to 50 000 in steps of 5 000,
      // resting at 50 000, publishing `amount lte <value>`
      await startServerWithSchema(
        pipelineApp([
          {
            type: 'slider',
            props: { 'data-testid': 'max-amount', 'aria-label': 'Maximum amount' },
            min: 0,
            max: 50_000,
            step: 5000,
            defaultValue: 50_000,
            publishes: { bindTo: 'deals', field: 'amount', operator: 'lte' },
          },
        ])
      )
      await executeQuery(dealRows())
      await openPipeline(page)

      // WHEN: the reader moves the slider down two steps, to 40 000
      const slider = page.getByTestId('max-amount').getByRole('slider')
      await slider.focus()
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')

      // THEN: the deal above 40 000 leaves the grid
      await expect(slider).toHaveAttribute('aria-valuenow', '40000')
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Acme renewal', 'Globex pilot', 'Initech audit'])
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-010: a date range picker publishes its period as two conditions on one date field, both ends included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a closing-date range picker on the `deals` channel, offering
      // the this-month preset
      await startServerWithSchema(
        pipelineApp([
          {
            type: 'date-range-picker',
            props: { 'data-testid': 'closing' },
            label: 'Closing',
            presets: ['this-month'],
            publishes: { bindTo: 'deals', field: 'closing' },
          },
        ])
      )
      await executeQuery(dealRows())
      await openPipeline(page)

      // WHEN: the reader picks this month
      const picker = page.getByTestId('closing')
      await picker.locator('[data-date-range-trigger]').click()
      await picker.locator('[data-date-range-preset="this-month"]').click()

      // THEN: the deals closing this month remain — last month's and next
      // month's are cut by the two ends
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Acme renewal', 'Globex pilot'])
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-011: a date range picker with `params` publishes the first and last day as two request params',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a period picker publishing its ends as `from` and `to`, and the
      // deals grid consuming both
      await startServerWithSchema({
        ...pipelineApp([]),
        pages: [
          {
            ...pipelineApp([]).pages[0],
            components: [
              {
                type: 'date-range-picker',
                props: { 'data-testid': 'period' },
                label: 'Period',
                presets: ['this-month'],
                publishes: { bindTo: 'period', params: { from: 'from', to: 'to' } },
              },
              {
                ...PIPELINE_GRID,
                dataSource: {
                  table: 'deals',
                  bindTo: 'period',
                  sharedFilter: { params: ['from', 'to'] },
                },
              },
            ],
          },
        ],
      })
      await executeQuery(dealRows())
      const reads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/deals/records')) reads.push(request.url())
      })
      await openPipeline(page)

      // WHEN: the reader picks this month
      const picker = page.getByTestId('period')
      await picker.locator('[data-date-range-trigger]').click()
      await picker.locator('[data-date-range-preset="this-month"]').click()

      // THEN: one read carries both ends of the month under the declared keys
      const first = dayOfMonth(0, 1)
      const last = dayOfMonth(1, 0)
      await expect(async () => {
        expect(
          reads.some((url) => url.includes(`from=${first}`) && url.includes(`to=${last}`))
        ).toBe(true)
      }).toPass(MERGE_WINDOW)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-012: a search box publishing `q` narrows the grid by full-text search, combined with a condition on the same channel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a search box publishing its query as `q` and a stage toggle
      // group, both on the `deals` channel
      await startServerWithSchema(
        pipelineApp([
          {
            type: 'search-input',
            props: { 'data-testid': 'search', 'aria-label': 'Search deals' },
            placeholder: 'Search deals',
            publishes: { bindTo: 'deals', param: 'q' },
          },
          {
            type: 'toggle-group',
            props: { 'data-testid': 'stages' },
            options: [
              { value: 'lead', label: 'Lead' },
              { value: 'won', label: 'Won' },
            ],
            publishes: { bindTo: 'deals', field: 'stage', operator: 'eq' },
          },
        ])
      )
      await executeQuery(dealRows())
      await openPipeline(page)

      // WHEN: the reader types "audit"
      // (the only search box on the page)
      await page.getByRole('searchbox').fill('audit')

      // THEN: the grid keeps the one deal the search matches
      await expect.poll(() => dealTitles(page), MERGE_WINDOW).toEqual(['Initech audit'])

      // WHEN: the reader also presses Won
      await page.getByTestId('stages').getByText('Won', { exact: true }).click()

      // THEN: the search and the condition hold together — no won deal
      // matches "audit", so the grid is empty rather than showing Acme
      await expect.poll(() => dealTitles(page), MERGE_WINDOW).toEqual([])
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-013: a search box declaring neither `scope: page` nor `publishes`, or both, is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a box that searches nothing — no pages, no channel
      // THEN: the boot is refused, naming the two ways to say what it searches
      await expect(
        startServerWithSchema(pipelineApp([{ type: 'search-input', placeholder: 'Search' }]))
      ).rejects.toThrow(/search-input.*(scope: page|`scope`).*publishes/is)

      // AND: a box that would search pages AND publish to a channel is
      // refused too — the page shell renders its own results and publishes
      // nothing, so the channel would never hear from it
      await expect(
        startServerWithSchema(
          pipelineApp([
            {
              type: 'search-input',
              scope: 'page',
              publishes: { bindTo: 'deals', param: 'q' },
            },
          ])
        )
      ).rejects.toThrow(/search-input.*scope.*publishes/is)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-014: a search box with `scope: subscribers` is refused at load, naming `publishes`',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the id-based search box and the grid naming it in `bindTo`
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-subscribers-'))
      const path = join(dir, 'app.yaml')
      const app = pipelineApp([
        { type: 'search-input', scope: 'subscribers', props: { id: 'deal-search' } },
      ])
      await writeFile(
        path,
        JSON.stringify({
          ...app,
          pages: [
            {
              ...app.pages[0],
              components: [
                app.pages[0].components[0],
                { ...PIPELINE_GRID, dataSource: { table: 'deals', bindTo: 'deal-search' } },
              ],
            },
          ],
        }),
        'utf-8'
      )

      try {
        // WHEN: the config is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])

        // THEN: refused, naming the box's scope and `publishes` as the
        // replacement
        expect(exitCode).not.toBe(0)
        expect(stdout).not.toContain('Valid configuration')
        expect(stderr).toContain('["pages"][0]["components"][0]["scope"]')
        expect(stderr).toContain('`scope: subscribers` has been removed')
        expect(stderr).toContain('`publishes: { bindTo: <channel>, param: q }`')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-015: a channel holding a search box publishing `q` and a date range picker publishing `params` lets a subscriber consume `q`, `from` and `to` — the period ends count as published keys',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: one `deals` channel fed by a search box (`q`) and a period
      // picker publishing its two ends as `from` and `to`, and a grid
      // consuming all three by name
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-range-params-'))
      const path = join(dir, 'app.yaml')
      const app = pipelineApp([
        {
          type: 'search-input',
          props: { 'aria-label': 'Search deals' },
          placeholder: 'Search deals',
          publishes: { bindTo: 'deals', param: 'q' },
        },
        {
          type: 'date-range-picker',
          label: 'Closing',
          presets: ['this-month'],
          publishes: { bindTo: 'deals', params: { from: 'from', to: 'to' } },
        },
      ])
      await writeFile(
        path,
        JSON.stringify({
          ...app,
          pages: [
            {
              ...app.pages[0],
              components: [
                app.pages[0].components[0],
                app.pages[0].components[1],
                {
                  ...PIPELINE_GRID,
                  dataSource: {
                    table: 'deals',
                    bindTo: 'deals',
                    sharedFilter: { params: ['q', 'from', 'to'] },
                  },
                },
              ],
            },
          ],
        }),
        'utf-8'
      )

      try {
        // WHEN: the config is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])

        // THEN: it is accepted — `from` and `to` are keys the channel
        // publishes, through the picker's `params`, beside the box's `q`
        expect(stderr).not.toContain('which publishes only')
        expect(stdout).toContain('Valid configuration')
        expect(exitCode).toBe(0)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    "APP-PAGES-SHARED-FILTER-PUBLISH-016: a subscriber consuming a key no publisher on the channel offers is still refused when the channel holds a date range picker, and the refusal lists the picker's two keys among the published ones",
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the same channel, and a grid asking for `stage`, which neither
      // the search box nor the period picker publishes
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-range-params-'))
      const path = join(dir, 'app.yaml')
      const app = pipelineApp([
        {
          type: 'search-input',
          props: { 'aria-label': 'Search deals' },
          placeholder: 'Search deals',
          publishes: { bindTo: 'deals', param: 'q' },
        },
        {
          type: 'date-range-picker',
          label: 'Closing',
          presets: ['this-month'],
          publishes: { bindTo: 'deals', params: { from: 'from', to: 'to' } },
        },
      ])
      await writeFile(
        path,
        JSON.stringify({
          ...app,
          pages: [
            {
              ...app.pages[0],
              components: [
                app.pages[0].components[0],
                app.pages[0].components[1],
                {
                  ...PIPELINE_GRID,
                  dataSource: {
                    table: 'deals',
                    bindTo: 'deals',
                    sharedFilter: { params: ['q', 'stage'] },
                  },
                },
              ],
            },
          ],
        }),
        'utf-8'
      )

      try {
        // WHEN: the config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [path])

        // THEN: refused, naming the missing key, and the published keys it
        // lists are the three the channel really offers
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('consuming "stage" from channel "deals"')
        expect(stderr).toContain('"q"')
        expect(stderr).toContain('"from"')
        expect(stderr).toContain('"to"')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-017: a switch publishing a param in the page address keeps its state across a reload — on again, with its value back in the request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a "Hot deals only" switch publishing `hot` on the deals channel,
      // mirrored in the page address, and the grid consuming that param
      await startServerWithSchema({
        ...pipelineApp([]),
        pages: [
          {
            ...pipelineApp([]).pages[0],
            components: [
              {
                type: 'switch',
                props: { 'data-testid': 'hot-only', label: 'Hot deals only' },
                publishes: { bindTo: 'deals', param: 'hot', url: true },
              },
              {
                ...PIPELINE_GRID,
                dataSource: { table: 'deals', bindTo: 'deals', sharedFilter: { params: ['hot'] } },
              },
            ],
          },
        ],
      })
      await executeQuery(dealRows())
      const reads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/deals/records')) reads.push(request.url())
      })
      await page.goto('/pipeline')
      const toggle = page.getByTestId('hot-only').getByRole('switch')
      await expect(toggle).toHaveAttribute('aria-checked', 'false')

      // WHEN: the reader turns the switch on
      await toggle.click()

      // THEN: the value is in the page address and in the grid's request
      await expect(page).toHaveURL(/[?&]deals\.hot=true(&|$)/)
      await expect(async () => {
        expect(reads.some((url) => url.includes('hot=true'))).toBe(true)
      }).toPass(MERGE_WINDOW)

      // WHEN: the reader reloads the page
      reads.length = 0
      await page.reload()

      // THEN: the switch is on again, and the grid asks with the value again
      await expect(page.getByTestId('hot-only').getByRole('switch')).toHaveAttribute(
        'aria-checked',
        'true'
      )
      await expect(async () => {
        expect(reads.some((url) => url.includes('hot=true'))).toBe(true)
      }).toPass(MERGE_WINDOW)

      // WHEN: the reader turns it off
      await page.getByTestId('hot-only').getByRole('switch').click()

      // THEN: the value leaves the page address
      await expect(page).not.toHaveURL(/deals\.hot=/)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-018: a switch turned off on a system grid leaves the grid’s static query value in the request instead of dropping the param',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an audit log hiding reads by its static `reads=false`, under a
      // "Show reads" switch publishing `reads` on the grid's channel
      await startServerWithSchema(auditReadsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const reads = captureAuditReads(page)
      await page.goto('/audit')
      const toggle = page.getByTestId('show-reads').getByRole('switch')
      await expect(page.locator('#audit-grid')).toBeVisible()

      // THEN: the first read carries the static value
      await expect(async () => {
        expect(readsParams(reads)).toContain('false')
      }).toPass(MERGE_WINDOW)

      // WHEN: the operator turns the switch on
      await toggle.click()

      // THEN: the published value replaces the static one
      await expect(async () => {
        expect(readsParams(reads).at(-1)).toBe('true')
      }).toPass(MERGE_WINDOW)

      // WHEN: the operator turns it off again
      reads.length = 0
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'false')

      // THEN: the grid reads again with the static value back, never with the
      // param dropped, which the endpoint would read as "reads included"
      await expect(async () => {
        expect(reads.length).toBeGreaterThan(0)
        expect(readsParams(reads)).toEqual(reads.map(() => 'false'))
      }).toPass(MERGE_WINDOW)
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-019: a select publishing a param in the page address from inside a popover panel narrows the grid from the address and shows the address’s value when the panel opens, as one drawn on the page does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a « More filters » popover whose panel holds a Stage select
      // publishing `stage` on the deals channel, mirrored in the page address
      await startServerWithSchema(popoverStageApp)
      await executeQuery(dealRows())
      const reads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/deals/records')) reads.push(request.url())
      })

      // WHEN: a reader opens a shared address naming the won deals
      await page.goto('/pipeline?deals.stage=won')

      // THEN: the address reaches the grid's request before the panel is opened
      await expect(async () => {
        expect(reads.some((url) => url.includes('stage=won'))).toBe(true)
      }).toPass(MERGE_WINDOW)

      // WHEN: the reader opens the panel holding the Stage select
      await page.getByRole('button', { name: 'More filters', exact: true }).click()

      // THEN: the select shows the choice in force, not its empty choice
      await expect(page.getByRole('combobox', { name: 'Stage' })).toHaveValue('won')

      // AND: a reload keeps it
      await page.reload()
      await page.getByRole('button', { name: 'More filters', exact: true }).click()
      await expect(page.getByRole('combobox', { name: 'Stage' })).toHaveValue('won')
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-020: a switch publishing a param in the page address from inside a popover panel narrows the grid from the address and shows itself on when the panel opens, as one drawn on the page does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a « More filters » popover whose panel holds a « Hot deals only »
      // switch publishing `hot` on the deals channel, mirrored in the page address
      await startServerWithSchema(popoverHotApp)
      await executeQuery(dealRows())
      const reads: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/tables/deals/records')) reads.push(request.url())
      })

      // WHEN: a reader opens a shared address naming the hot deals
      await page.goto('/pipeline?deals.hot=true')

      // THEN: the address reaches the grid's request before the panel is opened
      await expect(async () => {
        expect(reads.some((url) => url.includes('hot=true'))).toBe(true)
      }).toPass(MERGE_WINDOW)

      // WHEN: the reader opens the panel holding the switch
      await page.getByRole('button', { name: 'More filters', exact: true }).click()

      // THEN: the switch is on, not off
      await expect(page.getByTestId('hot-only').getByRole('switch')).toHaveAttribute(
        'aria-checked',
        'true'
      )

      // AND: a reload keeps both: the grid asks with the value, the switch is on
      reads.length = 0
      await page.reload()
      await expect(async () => {
        expect(reads.some((url) => url.includes('hot=true'))).toBe(true)
      }).toPass(MERGE_WINDOW)
      await page.getByRole('button', { name: 'More filters', exact: true }).click()
      await expect(page.getByTestId('hot-only').getByRole('switch')).toHaveAttribute(
        'aria-checked',
        'true'
      )
    }
  )

  // A two-thumb slider picks a band, so its one-value publisher would
  // drop an end; it takes the range publisher a period picker takes, as two
  // conditions on one field, both ends included.
  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-021: a two-thumb slider publishes its band as two conditions on one number field, both ends included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal-amount band from 0 to 48 000 in steps of 3 000, resting on
      // the whole scale, publishing on the deals channel
      await startServerWithSchema(
        pipelineApp([
          {
            type: 'slider',
            props: { 'data-testid': 'amount-band', label: 'Amount' },
            min: 0,
            max: 48_000,
            step: 3000,
            defaultValue: [0, 48_000],
            publishes: { bindTo: 'deals', field: 'amount' },
          },
        ])
      )
      await executeQuery(dealRows())
      await openPipeline(page)
      const thumbs = page.getByTestId('amount-band').getByRole('slider')
      await expect(thumbs).toHaveCount(2)

      // WHEN: the reader raises the low end one step, to 3 000
      await thumbs.nth(0).focus()
      await page.keyboard.press('ArrowRight')

      // THEN: the 800 deal leaves the grid, and the 3 000 one stays: the low end is included
      await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '3000')
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Acme renewal', 'Globex pilot', 'Umbrella expansion'])

      // WHEN: she lowers the high end one step, to 45 000
      await thumbs.nth(1).focus()
      await page.keyboard.press('ArrowLeft')

      // THEN: the 45 000 deal stays: the high end is included
      await expect(thumbs.nth(1)).toHaveAttribute('aria-valuenow', '45000')
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Acme renewal', 'Globex pilot', 'Umbrella expansion'])

      // WHEN: she lowers it one more step, to 42 000
      await page.keyboard.press('ArrowLeft')

      // THEN: the 45 000 deal leaves the grid too
      await expect
        .poll(() => dealTitles(page), MERGE_WINDOW)
        .toEqual(['Acme renewal', 'Globex pilot'])
    }
  )

  test(
    'APP-PAGES-SHARED-FILTER-PUBLISH-REGRESSION: two config selects drive one subscribed grid on a shared channel, merging both params into one request, and an unworkable channel is refused at boot',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      await startServerWithSchema(publisherApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const reads = captureRoleReads(page)

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-001: both publishers render beside the grid', async () => {
        await page.goto('/roles')
        await expect(page.locator('#tier-filter')).toBeVisible()
        await expect(page.locator('#state-filter')).toBeVisible()
        await expect(page.locator('#roles-grid')).toBeVisible()
      })

      await test.step("APP-PAGES-SHARED-FILTER-PUBLISH-002: a publisher's selection reaches the read", async () => {
        await pick(page, 'Filter by tier', 'Admin')
        await expect(async () => {
          expect(reads.some((url) => url.includes('tier=admin'))).toBe(true)
        }).toPass(MERGE_WINDOW)
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-003: both selections merge into ONE read', async () => {
        await pick(page, 'Filter by state', 'Active')
        await expect(async () => {
          expect(
            reads.some((url) => url.includes('tier=admin') && url.includes('state=active'))
          ).toBe(true)
        }).toPass(MERGE_WINDOW)
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-004: a duplicated param is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'shared-filter-refusal-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              id: 'roles',
              name: 'roles',
              path: '/roles',
              meta: { lang: 'en-US', title: 'Roles', description: 'Roles directory' },
              components: [
                {
                  type: 'select',
                  props: { id: 'a', label: 'A' },
                  options: [{ value: 'x', label: 'X' }],
                  publishes: { bindTo: 'roles-filter', param: 'tier' },
                },
                {
                  type: 'select',
                  props: { id: 'b', label: 'B' },
                  options: [{ value: 'x', label: 'X' }],
                  publishes: { bindTo: 'roles-filter', param: 'tier' },
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/two shared-filter publishers contributing "tier"/)
      })

      // GIVEN: one app with one pipeline page per control, each control above
      // its own grid on the `deals` channel, and a period page publishing params
      const controls: Record<string, Record<string, unknown>> = {
        stages: {
          type: 'toggle-group',
          props: { 'data-testid': 'stages' },
          options: [
            { value: 'lead', label: 'Lead' },
            { value: 'won', label: 'Won' },
          ],
          publishes: { bindTo: 'deals', field: 'stage', operator: 'eq' },
        },
        'any-stage': {
          type: 'toggle-group',
          toggleType: 'multiple',
          props: { 'data-testid': 'stages' },
          options: [
            { value: 'won', label: 'Won' },
            { value: 'lost', label: 'Lost' },
          ],
          publishes: { bindTo: 'deals', field: 'stage', operator: 'in' },
        },
        switch: {
          type: 'switch',
          props: { 'data-testid': 'only-leads', label: 'Only leads' },
          publishes: { bindTo: 'deals', field: 'stage', operator: 'eq', value: 'lead' },
        },
        toggle: {
          type: 'toggle',
          props: { 'aria-label': 'Hot deals' },
          publishes: { bindTo: 'deals', field: 'hot', operator: 'eq' },
        },
        slider: {
          type: 'slider',
          props: { 'data-testid': 'max-amount' },
          min: 0,
          max: 50_000,
          step: 5000,
          defaultValue: 50_000,
          publishes: { bindTo: 'deals', field: 'amount', operator: 'lte' },
        },
        closing: {
          type: 'date-range-picker',
          props: { 'data-testid': 'closing' },
          label: 'Closing',
          presets: ['this-month'],
          publishes: { bindTo: 'deals', field: 'closing' },
        },
        search: {
          type: 'search-input',
          placeholder: 'Search deals',
          publishes: { bindTo: 'deals', param: 'q' },
        },
      }
      const base = pipelineApp([])
      await startServerWithSchema(
        {
          ...base,
          pages: [
            ...Object.entries(controls).map(([key, control]) => ({
              ...base.pages[0],
              name: `pipeline-${key}`,
              path: `/pipeline/${key}`,
              components: [control, PIPELINE_GRID],
            })),
            {
              ...base.pages[0],
              name: 'pipeline-hot-switch',
              path: '/pipeline/hot-switch',
              components: [
                {
                  type: 'switch',
                  props: { 'data-testid': 'hot-only', label: 'Hot deals only' },
                  publishes: { bindTo: 'deals', param: 'hot', url: true },
                },
                {
                  ...PIPELINE_GRID,
                  dataSource: {
                    table: 'deals',
                    bindTo: 'deals',
                    sharedFilter: { params: ['hot'] },
                  },
                },
              ],
            },
            {
              ...base.pages[0],
              name: 'pipeline-period',
              path: '/pipeline/period',
              components: [
                {
                  type: 'date-range-picker',
                  props: { 'data-testid': 'period' },
                  label: 'Period',
                  presets: ['this-month'],
                  publishes: { bindTo: 'period', params: { from: 'from', to: 'to' } },
                },
                {
                  ...PIPELINE_GRID,
                  dataSource: {
                    table: 'deals',
                    bindTo: 'period',
                    sharedFilter: { params: ['from', 'to'] },
                  },
                },
              ],
            },
          ],
        },
        { freshDatabase: true }
      )
      await executeQuery(dealRows())
      const open = async (key: string): Promise<void> => {
        await page.goto(`/pipeline/${key}`)
        await expect.poll(() => dealTitles(page), MERGE_WINDOW).toEqual(EVERY_DEAL)
      }

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-005: a toggle group narrows to its pressed item', async () => {
        await open('stages')
        await page.getByTestId('stages').getByText('Lead', { exact: true }).click()
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Globex pilot', 'Initech audit'])
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-006: a multiple toggle group narrows to any pressed item', async () => {
        await open('any-stage')
        await page.getByTestId('stages').getByText('Won', { exact: true }).click()
        await page.getByTestId('stages').getByText('Lost', { exact: true }).click()
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Acme renewal', 'Umbrella expansion'])
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-007: a switch narrows while on', async () => {
        await open('switch')
        const toggle = page.getByTestId('only-leads').getByRole('switch')
        await toggle.click()
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Globex pilot', 'Initech audit'])
        await toggle.click()
        await expect.poll(() => dealTitles(page), MERGE_WINDOW).toEqual(EVERY_DEAL)
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-017: a switch mirrored in the address is on again after a reload', async () => {
        await open('hot-switch')
        await page.getByTestId('hot-only').getByRole('switch').click()
        await expect(page).toHaveURL(/[?&]deals\.hot=true(&|$)/)
        await page.reload()
        const toggle = page.getByTestId('hot-only').getByRole('switch')
        await expect(toggle).toHaveAttribute('aria-checked', 'true')
        await toggle.click()
        await expect(page).not.toHaveURL(/deals\.hot=/)
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-008: a pressed toggle compares with true', async () => {
        await open('toggle')
        await page.getByRole('button', { name: 'Hot deals' }).click()
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Acme renewal', 'Initech audit'])
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-009: a slider publishes an upper bound', async () => {
        await open('slider')
        await page.getByTestId('max-amount').getByRole('slider').focus()
        await page.keyboard.press('ArrowLeft')
        await page.keyboard.press('ArrowLeft')
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Acme renewal', 'Globex pilot', 'Initech audit'])
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-010: a period narrows by its two ends', async () => {
        await open('closing')
        await page.getByTestId('closing').locator('[data-date-range-trigger]').click()
        await page.getByTestId('closing').locator('[data-date-range-preset="this-month"]').click()
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Acme renewal', 'Globex pilot'])
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-011: a period publishes its ends as params', async () => {
        const reads: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/tables/deals/records')) reads.push(request.url())
        })
        await open('period')
        await page.getByTestId('period').locator('[data-date-range-trigger]').click()
        await page.getByTestId('period').locator('[data-date-range-preset="this-month"]').click()
        await expect(async () => {
          expect(
            reads.some(
              (url) =>
                url.includes(`from=${dayOfMonth(0, 1)}`) && url.includes(`to=${dayOfMonth(1, 0)}`)
            )
          ).toBe(true)
        }).toPass(MERGE_WINDOW)
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-012: a search box narrows by full text', async () => {
        await open('search')
        await page.getByRole('searchbox').fill('audit')
        await expect.poll(() => dealTitles(page), MERGE_WINDOW).toEqual(['Initech audit'])
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-013: a box that searches nothing is refused', async () => {
        await expect(
          startServerWithSchema(pipelineApp([{ type: 'search-input', placeholder: 'Search' }]))
        ).rejects.toThrow(/search-input.*publishes/is)
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-014: an id-based search box is refused on validate', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-subscribers-'))
        const path = join(dir, 'app.yaml')
        await writeFile(
          path,
          JSON.stringify(
            pipelineApp([{ type: 'search-input', scope: 'subscribers', props: { id: 's' } }])
          ),
          'utf-8'
        )
        try {
          const { exitCode, stderr } = await captureCliCommand('validate', [path])
          expect(exitCode).not.toBe(0)
          expect(stderr).toMatch(/`scope: subscribers` has been removed.*`publishes/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step("APP-PAGES-SHARED-FILTER-PUBLISH-015: a period picker's params count as published keys", async () => {
        const { exitCode, stdout } = await validateConfig(rangeParamsApp(['q', 'from', 'to']))
        expect(stdout).toContain('Valid configuration')
        expect(exitCode).toBe(0)
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-016: a key nobody publishes is still refused', async () => {
        const { exitCode, stderr } = await validateConfig(rangeParamsApp(['q', 'stage']))
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('consuming "stage" from channel "deals"')
        expect(stderr).toContain('"from"')
        expect(stderr).toContain('"to"')
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-018: a switch turned off on a system grid keeps the static query value', async () => {
        await startServerWithSchema(auditReadsApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const auditReads = captureAuditReads(page)
        await page.goto('/audit')
        const toggle = page.getByTestId('show-reads').getByRole('switch')
        await expect(async () => {
          expect(readsParams(auditReads)).toContain('false')
        }).toPass(MERGE_WINDOW)
        await toggle.click()
        await expect(async () => {
          expect(readsParams(auditReads).at(-1)).toBe('true')
        }).toPass(MERGE_WINDOW)
        auditReads.length = 0
        await toggle.click()
        await expect(async () => {
          expect(auditReads.length).toBeGreaterThan(0)
          expect(readsParams(auditReads)).toEqual(auditReads.map(() => 'false'))
        }).toPass(MERGE_WINDOW)
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-019: a select in a popover panel narrows from the address and shows its value when the panel opens', async () => {
        await startServerWithSchema(popoverFiltersApp, { freshDatabase: true })
        await executeQuery(dealRows())
        const dealReads: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/tables/deals/records')) dealReads.push(request.url())
        })
        await page.goto('/pipeline?deals.stage=won')
        await expect(async () => {
          expect(dealReads.some((url) => url.includes('stage=won'))).toBe(true)
        }).toPass(MERGE_WINDOW)
        await page.getByRole('button', { name: 'More filters', exact: true }).click()
        await expect(page.getByRole('combobox', { name: 'Stage' })).toHaveValue('won')
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-020: a switch in a popover panel narrows from the address and shows itself on when the panel opens', async () => {
        const dealReads: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/tables/deals/records')) dealReads.push(request.url())
        })
        await page.goto('/pipeline?deals.hot=true')
        await expect(async () => {
          expect(dealReads.some((url) => url.includes('hot=true'))).toBe(true)
        }).toPass(MERGE_WINDOW)
        await page.getByRole('button', { name: 'More filters', exact: true }).click()
        await expect(page.getByTestId('hot-only').getByRole('switch')).toHaveAttribute(
          'aria-checked',
          'true'
        )
      })

      await test.step('APP-PAGES-SHARED-FILTER-PUBLISH-021: a two-thumb slider narrows by its band, both ends included', async () => {
        await startServerWithSchema(
          pipelineApp([
            {
              type: 'slider',
              props: { 'data-testid': 'amount-band', label: 'Amount' },
              min: 0,
              max: 48_000,
              step: 3000,
              defaultValue: [0, 48_000],
              publishes: { bindTo: 'deals', field: 'amount' },
            },
          ]),
          { freshDatabase: true }
        )
        await executeQuery(dealRows())
        await openPipeline(page)
        const thumbs = page.getByTestId('amount-band').getByRole('slider')
        await expect(thumbs).toHaveCount(2)
        await thumbs.nth(0).focus()
        await page.keyboard.press('ArrowRight')
        await expect(thumbs.nth(0)).toHaveAttribute('aria-valuenow', '3000')
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Acme renewal', 'Globex pilot', 'Umbrella expansion'])
        await thumbs.nth(1).focus()
        await page.keyboard.press('ArrowLeft')
        await expect(thumbs.nth(1)).toHaveAttribute('aria-valuenow', '45000')
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Acme renewal', 'Globex pilot', 'Umbrella expansion'])
        await page.keyboard.press('ArrowLeft')
        await expect
          .poll(() => dealTitles(page), MERGE_WINDOW)
          .toEqual(['Acme renewal', 'Globex pilot'])
      })
    }
  )
})
