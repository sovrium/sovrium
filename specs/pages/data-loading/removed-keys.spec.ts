/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, createTempConfigFile } from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the keys the engine now owns: each one is refused by
 * `sovrium validate` and at `sovrium start`, naming the key, what replaced it
 * and the line to delete.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/removed-keys.md
 *   → US-PAGES-DATA-LOADING-REMOVED-KEYS
 * Decision: DEC-1674 (ADR-039 D2r)
 *
 * The refusals span four surfaces (a data source, an action's `onSuccess`, `comments`, `sidebar`),
 * so they have a file of their own.
 *
 * The keys are typed loosely (`as unknown as AppEncoded`, or written as text)
 * because the configs below are refused on purpose: the typed config has none of these keys.
 *
 * Boots: validation criteria boot nothing. Each `start` criterion boots twice
 * in process: the refused config (which must not boot) and the same config
 * without the key (the control that the refusal is about that key).
 */

// ─── The workshop ───────────────────────────────────────────────────────────

/** The jobs table every config below reads. */
const jobsTable = {
  id: 1,
  name: 'jobs',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'status', type: 'single-select', options: ['open', 'done'] },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
}

/** A table whose records take comments, for the `comments` thread. */
const ticketsTable = {
  id: 2,
  name: 'tickets',
  fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
  permissions: { read: 'all', create: 'all', comment: 'all' },
  comments: { threading: true, moderation: 'auto' },
}

const meta = (title: string) => ({ lang: 'en-GB', title, description: `${title} of the workshop` })

/** One page of the workshop holding `components`. */
const workshopPage = (name: string, components: readonly Record<string, unknown>[]) => ({
  name,
  path: `/${name}`,
  meta: meta(name),
  components,
})

/** A workshop app with the given pages. */
const workshop = (
  pages: readonly Record<string, unknown>[],
  extra: Record<string, unknown> = {}
) => ({
  name: 'workshop-removed-keys',
  tables: [jobsTable, ticketsTable],
  pages,
  ...extra,
})

/** The jobs grid, with `dataSource` extended by `source`. */
const jobsGrid = (source: Record<string, unknown> = {}) => ({
  type: 'table',
  props: { id: 'jobs-grid' },
  dataSource: { table: 'jobs', ...source },
  columns: [{ field: 'title', label: 'Job' }],
})

/** The workshop's sidebar, with the given extra keys. */
const sidebar = (keys: Record<string, unknown> = {}) => ({
  type: 'sidebar',
  ...keys,
  groups: [
    {
      label: 'Workshop',
      items: [
        { label: 'Jobs', href: '/jobs' },
        { label: 'Tickets', href: '/tickets' },
      ],
    },
  ],
})

/** The ticket's comment thread, with the given extra keys. */
const thread = (keys: Record<string, unknown> = {}) => ({
  type: 'comments',
  table: 'tickets',
  recordId: '1',
  ...keys,
})

/** A button adding a job, its `onSuccess` extended by `success`. */
const addJobButton = (success: Record<string, unknown> = {}) => ({
  type: 'button',
  content: 'Add a job',
  action: {
    type: 'fetch',
    method: 'POST',
    url: '/api/tables/jobs/records',
    body: { title: 'Sand the oak worktop' },
    onSuccess: { type: 'toast', message: 'Job added', ...success },
  },
})

/** A codeless automation closing every open job, and the button that runs it. */
const closeJobsAutomation = {
  name: 'close-open-jobs',
  trigger: { type: 'manual' },
  actions: [
    {
      name: 'closeJobs',
      type: 'record',
      operator: 'update',
      props: {
        table: 'jobs',
        filter: { conditions: [{ field: 'status', operator: 'equals', value: 'open' }] },
        data: { status: 'done' },
      },
    },
  ],
}

const closeJobsButton = (success: Record<string, unknown> = {}) => ({
  type: 'button',
  content: 'Close every open job',
  action: {
    type: 'automation',
    name: 'close-open-jobs',
    onSuccess: { toast: { message: 'Jobs closed', variant: 'success' }, ...success },
  },
})

/** Validate a config written as JSON. */
const validateJson = async (config: unknown) =>
  captureCliCommand('validate', [await createTempConfigFile(JSON.stringify(config), 'json')])

/** How many times `sentence` occurs in `text`. */
const occurrences = (text: string, sentence: string): number => text.split(sentence).length - 1

// The opening words of each sentence DEC-1674 fixes.
const DATA_SOURCE_REFRESH = '`dataSource.refreshMode` has been removed'
const TABLE_POLL = '`dataSource.pollIntervalMs` has been removed from a table source'
const SYSTEM_REFRESH = '`refreshMode` has been removed from a `system` read'
const REFETCH = '`onSuccess.refetch` has been removed'
const COMMENTS_REFRESH = '`refreshMode` has been removed from `comments`'
const CLIENT_NAV = '`clientSideNavigation` has been removed from `sidebar`'
const TRACK_NAV = '`trackNavigation` has been removed from `sidebar`'

/** The team directory reading the accounts endpoint, its `system` read extended by `system`. */
const teamDirectory = (system: Record<string, unknown> = {}) => ({
  name: 'team-directory',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'team',
      path: '/team',
      meta: meta('Team'),
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'team-grid' },
          dataSource: {
            system: { endpoint: '/api/admin/users', rowsKey: 'users', idKey: 'id', ...system },
          },
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'role', label: 'Role' },
          ],
        },
      ],
    },
  ],
})

const ADMIN = { email: 'ines.morel@atelier-nord.example', password: 'Admin123!', name: 'Inès' }

test.describe('US-PAGES-DATA-LOADING-REMOVED-KEYS: the keys the engine now owns are refused by name', () => {
  test(
    'APP-PAGES-REMOVED-KEYS-001: validate refuses refreshMode on a data source whatever its value, one finding per occurrence, naming the replacement and the line to delete',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a workshop config written in YAML whose three data sources still
      // carry `refreshMode`: live, polled, and the old default written out
      const configPath = await createTempConfigFile(
        `name: workshop-removed-keys
tables:
  - id: 1
    name: jobs
    fields:
      - { id: 1, name: title, type: single-line-text }
    permissions: { read: all }
pages:
  - name: jobs
    path: /jobs
    meta: { lang: en-GB, title: Jobs, description: Jobs of the workshop }
    components:
      - type: table
        dataSource: { table: jobs, refreshMode: realtime }
        columns: [{ field: title, label: Job }]
      - type: list
        dataSource: { table: jobs, refreshMode: none }
        listDisplay:
          itemTemplate: { title: $record.title }
      - type: kpi
        label: Jobs
        dataSource: { table: jobs, refreshMode: realtime }
        kpiAggregate: { function: count }
`,
        'yaml'
      )

      // WHEN: the config is validated
      const result = await captureCliCommand('validate', [configPath])

      // THEN: it is refused with one finding per occurrence, each at its own path
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('3 problems')
      expect(occurrences(result.stderr, DATA_SOURCE_REFRESH)).toBe(3)
      for (const index of [0, 1, 2]) {
        expect(result.stderr).toContain(`at pages[0].components[${index}].dataSource`)
      }

      // AND: each finding says what replaced the key and which line to delete
      expect(result.stderr).toContain('now follows it live for every signed-in reader')
      expect(result.stderr).toContain('Delete the `refreshMode` line.')

      // AND: an author who relied on a keyless grid editing in place is told how to keep it
      expect(result.stderr).toContain(
        'A `table` with no `columns` no longer edits in place: declare its columns, with `editable: true` on those to edit.'
      )
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-002: start refuses a data source carrying refreshMode and starts nothing, while the same app without it boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the jobs page, its grid still declaring `refreshMode: realtime`
      const legacy = workshop([workshopPage('jobs', [jobsGrid({ refreshMode: 'realtime' })])])

      // WHEN: the app is started
      // THEN: nothing starts, and the refusal names the key and its replacement
      await expect(startServerWithSchema(legacy as unknown as AppEncoded)).rejects.toThrow(
        /`dataSource\.refreshMode` has been removed[\s\S]*Delete the `refreshMode` line/
      )

      // AND (control): the same app without the key boots and draws the grid
      await startServerWithSchema(
        workshop([workshopPage('jobs', [jobsGrid()])]) as unknown as AppEncoded
      )
      await page.goto('/jobs')
      await expect(page.getByRole('columnheader', { name: 'Job' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-003: validate refuses pollIntervalMs on a data source bound to a table, and accepts it on a system read',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a grid over the jobs table still pacing a poll it no longer has
      const tableSource = workshop([workshopPage('jobs', [jobsGrid({ pollIntervalMs: 10_000 })])])

      // WHEN: it is validated
      const refused = await validateJson(tableSource)

      // THEN: the interval is refused, naming the line and where it still applies
      expect(refused.exitCode).toBe(1)
      expect(refused.stderr).toContain(TABLE_POLL)
      expect(refused.stderr).toContain('Delete the `pollIntervalMs` line')
      expect(refused.stderr).toContain('`pollIntervalMs` stays on a `system` read')

      // AND (control): a system read pacing its endpoint with the same key validates
      const systemRead = await validateJson(teamDirectory({ pollIntervalMs: 10_000 }))
      expect(systemRead.exitCode, systemRead.stderr).toBe(0)
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-004: validate refuses refreshMode inside a system read and a KPI system read, saying pollIntervalMs alone now polls and how to keep the 30-second default',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the team directory polling through `refreshMode: poll` with no
      // interval, beside a KPI tile counting accounts the same way
      const directory = teamDirectory({ refreshMode: 'poll' })
      const withTile = {
        ...directory,
        pages: [
          {
            ...directory.pages[0],
            components: [
              ...directory.pages[0]!.components,
              {
                type: 'kpi',
                props: { label: 'Accounts' },
                dataSource: {
                  system: {
                    endpoint: '/api/admin/users',
                    valuePath: 'total',
                    refreshMode: 'poll',
                    pollIntervalMs: 15_000,
                  },
                },
              },
            ],
          },
        ],
      }

      // WHEN: it is validated
      const result = await validateJson(withTile)

      // THEN: both are refused at their system read, each naming what replaced the key
      expect(result.exitCode).toBe(1)
      expect(occurrences(result.stderr, SYSTEM_REFRESH)).toBe(2)
      expect(result.stderr).toContain('at pages[0].components[0].dataSource.system')
      expect(result.stderr).toContain('at pages[0].components[1].dataSource.system')
      expect(result.stderr).toContain('`pollIntervalMs` alone now re-reads the endpoint')
      expect(result.stderr).toContain('write `pollIntervalMs: 30000`')
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-005: a system read with pollIntervalMs and no refreshMode reads its endpoint again on that interval, so a change made elsewhere shows without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: the team directory pacing its system read at one second, with no
      // `refreshMode`, open in the admin's browser beside a colleague's account
      await startServerWithSchema(
        teamDirectory({ pollIntervalMs: 1000 }) as unknown as AppEncoded,
        { adminBootstrap: ADMIN }
      )
      const { user } = await signUp({
        email: 'lea.martin@atelier-nord.example',
        password: 'LeaMartin2026!',
        name: 'Léa Martin',
      })
      await signIn(ADMIN)
      const reads: string[] = []
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/api/admin/users') reads.push(request.url())
      })
      await page.goto('/team')
      const row = page
        .getByTestId('team-grid')
        .getByRole('row')
        .filter({ hasText: 'lea.martin@atelier-nord.example' })
      await expect(row).toContainText('member')
      const readsAtLoad = reads.length

      // WHEN: her role changes without the page doing anything
      const changed = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: user.id, role: 'viewer' },
      })
      expect(changed.ok()).toBe(true)

      // THEN: the endpoint is read again on its interval and the new role shows
      await expect.poll(() => reads.length - readsAtLoad, { timeout: 10_000 }).toBeGreaterThan(1)
      await expect(row).toContainText('viewer')
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-006: validate refuses refetch in a fetch action and an automation action onSuccess, an empty list included, while reload still validates',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the jobs page whose add button re-reads the grid by name, whose
      // automation button re-reads it too, and whose second add button names
      // an empty list
      const legacy = workshop(
        [
          workshopPage('jobs', [
            jobsGrid(),
            addJobButton({ refetch: 'jobs-grid' }),
            closeJobsButton({ refetch: ['jobs-grid'] }),
            addJobButton({ refetch: [] }),
          ]),
        ],
        { automations: [closeJobsAutomation] }
      )

      // WHEN: it is validated
      const result = await validateJson(legacy)

      // THEN: each of the three is refused by the removal's sentence, at its own path
      expect(result.exitCode).toBe(1)
      expect(occurrences(result.stderr, REFETCH)).toBe(3)
      expect(result.stderr).toContain('at pages[0].components[1].action.onSuccess')
      expect(result.stderr).toContain('at pages[0].components[2].action.onSuccess')
      expect(result.stderr).toContain('at pages[0].components[3].action.onSuccess')
      expect(result.stderr).toContain(
        'refreshes every element of the page that reads what it changed'
      )
      expect(result.stderr).toContain('Delete the `refetch` line')
      expect(result.stderr).not.toContain('At least one')

      // AND (control): the same buttons asking for `reload: true` validate
      const reloading = await validateJson(
        workshop(
          [workshopPage('jobs', [jobsGrid(), addJobButton(), closeJobsButton({ reload: true })])],
          { automations: [closeJobsAutomation] }
        )
      )
      expect(reloading.exitCode, reloading.stderr).toBe(0)
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-007: start refuses an onSuccess carrying refetch and starts nothing, while the same app without it boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the jobs page whose add button still names the grid to re-read
      const legacy = workshop([
        workshopPage('jobs', [jobsGrid(), addJobButton({ refetch: 'jobs-grid' })]),
      ])

      // WHEN: the app is started
      // THEN: nothing starts, and the refusal names the key and its replacement
      await expect(startServerWithSchema(legacy as unknown as AppEncoded)).rejects.toThrow(
        /`onSuccess\.refetch` has been removed[\s\S]*Delete the `refetch` line/
      )

      // AND (control): the same app without the key boots and draws the button
      await startServerWithSchema(
        workshop([workshopPage('jobs', [jobsGrid(), addJobButton()])]) as unknown as AppEncoded
      )
      await page.goto('/jobs')
      await expect(page.getByRole('button', { name: 'Add a job' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-008: validate refuses refreshMode on a comments thread, saying an open thread now follows its record live',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the ticket page, its thread still asking to follow in real time
      const legacy = workshop([workshopPage('tickets', [thread({ refreshMode: 'realtime' })])])

      // WHEN: it is validated
      const result = await validateJson(legacy)

      // THEN: the key is refused at the thread, naming what replaced it
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(COMMENTS_REFRESH)
      expect(result.stderr).toContain('at pages[0].components[0]')
      expect(result.stderr).toContain('an open thread now follows its record live')
      expect(result.stderr).toContain('Delete the `refreshMode` line.')
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-009: start refuses a comments thread carrying refreshMode and starts nothing, while the same thread without it boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the ticket page, its thread still polling
      const legacy = workshop([workshopPage('tickets', [thread({ refreshMode: 'poll' })])])

      // WHEN: the app is started
      // THEN: nothing starts, and the refusal names the key
      await expect(startServerWithSchema(legacy as unknown as AppEncoded)).rejects.toThrow(
        /`refreshMode` has been removed from `comments`/
      )

      // AND (control): the same thread without the key boots and draws its form
      await startServerWithSchema(
        workshop([workshopPage('tickets', [thread()])]) as unknown as AppEncoded
      )
      await executeQuery("INSERT INTO tickets (title) VALUES ('Lefort kitchen')")
      await page.goto('/tickets')
      await expect(page.locator('[data-component-type="comments"]')).toBeAttached()
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-010: validate refuses clientSideNavigation on a sidebar whether true or false, naming data-no-spa for a link that must load in full',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: two pages, one sidebar opting out of in-page navigation and one
      // writing the default out
      const legacy = workshop([
        workshopPage('jobs', [sidebar({ clientSideNavigation: false }), jobsGrid()]),
        workshopPage('tickets', [sidebar({ clientSideNavigation: true })]),
      ])

      // WHEN: it is validated
      const result = await validateJson(legacy)

      // THEN: both are refused, each at its sidebar
      expect(result.exitCode).toBe(1)
      expect(occurrences(result.stderr, CLIENT_NAV)).toBe(2)
      expect(result.stderr).toContain('at pages[0].components[0]')
      expect(result.stderr).toContain('at pages[1].components[0]')

      // AND: the sentence names what the engine now does, the line, and the per-link opt-out
      expect(result.stderr).toContain('without reloading the document')
      expect(result.stderr).toContain('Delete the `clientSideNavigation` line.')
      expect(result.stderr).toContain('`data-no-spa`')
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-011: start refuses a sidebar carrying clientSideNavigation and starts nothing, while the same sidebar without it boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the jobs page, its sidebar still opting out
      const legacy = workshop([
        workshopPage('jobs', [sidebar({ clientSideNavigation: false }), jobsGrid()]),
      ])

      // WHEN: the app is started
      // THEN: nothing starts, and the refusal names the key
      await expect(startServerWithSchema(legacy as unknown as AppEncoded)).rejects.toThrow(
        /`clientSideNavigation` has been removed from `sidebar`/
      )

      // AND (control): the same sidebar without the key boots and draws its entries
      await startServerWithSchema(
        workshop([workshopPage('jobs', [sidebar(), jobsGrid()])]) as unknown as AppEncoded
      )
      await page.goto('/jobs')
      await expect(page.getByRole('link', { name: 'Tickets' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-012: validate refuses trackNavigation on a sidebar, naming the event a script of your own dispatches',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the jobs page, its sidebar still asking to track the address
      const legacy = workshop([
        workshopPage('jobs', [sidebar({ trackNavigation: true }), jobsGrid()]),
      ])

      // WHEN: it is validated
      const result = await validateJson(legacy)

      // THEN: the key is refused at the sidebar, naming what replaced it
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain(TRACK_NAV)
      expect(result.stderr).toContain('at pages[0].components[0]')
      expect(result.stderr).toContain('Delete the `trackNavigation` line.')
      expect(result.stderr).toContain('`sovrium:navigated`')
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-013: start refuses a sidebar carrying trackNavigation and starts nothing, while the same sidebar without it boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the jobs page, its sidebar still tracking the address
      const legacy = workshop([
        workshopPage('jobs', [sidebar({ trackNavigation: true }), jobsGrid()]),
      ])

      // WHEN: the app is started
      // THEN: nothing starts, and the refusal names the key
      await expect(startServerWithSchema(legacy as unknown as AppEncoded)).rejects.toThrow(
        /`trackNavigation` has been removed from `sidebar`/
      )

      // AND (control): the same sidebar without the key boots and marks the current entry
      await startServerWithSchema(
        workshop([workshopPage('jobs', [sidebar(), jobsGrid()])]) as unknown as AppEncoded
      )
      await page.goto('/jobs')
      await expect(page.getByRole('link', { name: 'Jobs' })).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'APP-PAGES-REMOVED-KEYS-014: a removed key is refused the same way in a $ref partial, reported under the partial file, and in a TypeScript config',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: an app whose jobs page lives in a partial, its grid still live by key
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-removed-keys-'))
      await mkdir(join(dir, 'config', 'pages'), { recursive: true })
      await writeFile(
        join(dir, 'app.yaml'),
        `name: workshop-removed-keys
tables:
  - id: 1
    name: jobs
    fields:
      - { id: 1, name: title, type: single-line-text }
    permissions: { read: all }
pages:
  - $ref: ./config/pages/jobs.yaml
`,
        'utf-8'
      )
      await writeFile(
        join(dir, 'config', 'pages', 'jobs.yaml'),
        `name: jobs
path: /jobs
meta: { lang: en-GB, title: Jobs, description: Jobs of the workshop }
components:
  - type: table
    dataSource:
      table: jobs
      refreshMode: realtime
    columns: [{ field: title, label: Job }]
`,
        'utf-8'
      )

      // WHEN: it is validated
      const fromPartial = await captureCliCommand('validate', ['app.yaml'], { cwd: dir })

      // THEN: the finding is grouped under the partial that holds the line
      expect(fromPartial.exitCode).toBe(1)
      expect(fromPartial.stderr).toContain('config/pages/jobs.yaml')
      expect(fromPartial.stderr).toContain(DATA_SOURCE_REFRESH)
      expect(fromPartial.stderr).toContain('at pages[0].components[0].dataSource')

      // GIVEN: the same app written as a TypeScript config, its sidebar tracking the address
      const tsConfig = await createTempConfigFile(
        `export default ${JSON.stringify(
          workshop([workshopPage('jobs', [sidebar({ trackNavigation: true }), jobsGrid()])]),
          null,
          2
        )}
`,
        'ts'
      )

      // WHEN: it is validated
      const fromTypeScript = await captureCliCommand('validate', [tsConfig])

      // THEN: it is refused by the same sentence
      expect(fromTypeScript.exitCode).toBe(1)
      expect(fromTypeScript.stderr).toContain(TRACK_NAV)
    }
  )

  // ─── Regression ───────────────────────────────────────────────────────────

  test(
    'APP-PAGES-REMOVED-KEYS-REGRESSION: a workshop written for the previous version is refused key by key, then boots and polls its endpoint once the keys are deleted',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: the workshop as it was written for the previous version
      const legacy = workshop(
        [
          workshopPage('jobs', [
            sidebar({ clientSideNavigation: false, trackNavigation: true }),
            jobsGrid({ refreshMode: 'poll', pollIntervalMs: 10_000 }),
            addJobButton({ refetch: 'jobs-grid' }),
            closeJobsButton({ refetch: ['jobs-grid'] }),
          ]),
          workshopPage('tickets', [sidebar(), thread({ refreshMode: 'realtime' })]),
        ],
        { automations: [closeJobsAutomation] }
      )
      const validation = await validateJson(legacy)

      await test.step('APP-PAGES-REMOVED-KEYS-001: refreshMode on a data source is refused with its sentence', async () => {
        expect(validation.exitCode).toBe(1)
        expect(validation.stderr).toContain(DATA_SOURCE_REFRESH)
        expect(validation.stderr).toContain('Delete the `refreshMode` line.')
      })

      await test.step('APP-PAGES-REMOVED-KEYS-003: pollIntervalMs on a table source is refused', async () => {
        expect(validation.stderr).toContain(TABLE_POLL)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-004: refreshMode inside a system read is refused', async () => {
        const result = await validateJson(teamDirectory({ refreshMode: 'poll' }))
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain(SYSTEM_REFRESH)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-006: refetch is refused in both onSuccess shapes', async () => {
        expect(occurrences(validation.stderr, REFETCH)).toBe(2)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-008: refreshMode on comments is refused', async () => {
        expect(validation.stderr).toContain(COMMENTS_REFRESH)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-010: clientSideNavigation is refused, naming data-no-spa', async () => {
        expect(validation.stderr).toContain(CLIENT_NAV)
        expect(validation.stderr).toContain('`data-no-spa`')
      })

      await test.step('APP-PAGES-REMOVED-KEYS-012: trackNavigation is refused', async () => {
        expect(validation.stderr).toContain(TRACK_NAV)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-014: a TypeScript config is refused the same way', async () => {
        const tsConfig = await createTempConfigFile(
          `export default ${JSON.stringify(legacy)}\n`,
          'ts'
        )
        const result = await captureCliCommand('validate', [tsConfig])
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain(TRACK_NAV)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-002: start refuses the legacy workshop', async () => {
        await expect(startServerWithSchema(legacy as unknown as AppEncoded)).rejects.toThrow(
          /`dataSource\.refreshMode` has been removed/
        )
      })

      await test.step('APP-PAGES-REMOVED-KEYS-007: start refuses refetch', async () => {
        await expect(
          startServerWithSchema(
            workshop([
              workshopPage('jobs', [jobsGrid(), addJobButton({ refetch: 'jobs-grid' })]),
            ]) as unknown as AppEncoded
          )
        ).rejects.toThrow(/`onSuccess\.refetch` has been removed/)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-009: start refuses refreshMode on comments', async () => {
        await expect(
          startServerWithSchema(
            workshop([
              workshopPage('tickets', [thread({ refreshMode: 'poll' })]),
            ]) as unknown as AppEncoded
          )
        ).rejects.toThrow(/`refreshMode` has been removed from `comments`/)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-011: start refuses clientSideNavigation', async () => {
        await expect(
          startServerWithSchema(
            workshop([
              workshopPage('jobs', [sidebar({ clientSideNavigation: false })]),
            ]) as unknown as AppEncoded
          )
        ).rejects.toThrow(/`clientSideNavigation` has been removed from `sidebar`/)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-013: start refuses trackNavigation', async () => {
        await expect(
          startServerWithSchema(
            workshop([
              workshopPage('jobs', [sidebar({ trackNavigation: true })]),
            ]) as unknown as AppEncoded
          )
        ).rejects.toThrow(/`trackNavigation` has been removed from `sidebar`/)
      })

      await test.step('APP-PAGES-REMOVED-KEYS-005: the cleaned directory polls its system read with pollIntervalMs alone', async () => {
        await startServerWithSchema(
          teamDirectory({ pollIntervalMs: 1000 }) as unknown as AppEncoded,
          { adminBootstrap: ADMIN }
        )
        await signUp({
          email: 'lea.martin@atelier-nord.example',
          password: 'LeaMartin2026!',
          name: 'Léa Martin',
        })
        await signIn(ADMIN)
        const reads: string[] = []
        page.on('request', (request) => {
          if (new URL(request.url()).pathname === '/api/admin/users') reads.push(request.url())
        })
        await page.goto('/team')
        await expect(page.getByTestId('team-grid')).toContainText('lea.martin@atelier-nord.example')
        const readsAtLoad = reads.length
        await expect.poll(() => reads.length - readsAtLoad, { timeout: 10_000 }).toBeGreaterThan(1)
      })
    }
  )
})
