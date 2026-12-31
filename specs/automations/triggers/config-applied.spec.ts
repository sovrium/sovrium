/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mergeTests } from '@playwright/test'
import {
  countRunsByName,
  countRunsByNameAndStatus,
  expect,
  getLatestRunByName,
} from '@/specs/fixtures'
import { test as reloadTest } from '@/specs/fixtures/config-reload'
import { test as groupTest } from '@/specs/fixtures/process-group'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the `config-applied` trigger
 *
 * Source story: docs/user-stories/as-developer/automations/triggers/config-applied.md
 * Schema: src/domain/models/app/automations/trigger/config-applied.ts
 *
 * A studio's site announces each publication: an automation started by
 * `config-applied` writes a line to a publication log. The test boots the
 * site, boots it again on the same database with the same configuration (a
 * restart), then with an edited page (a deploy), and reads the log. A webhook
 * automation writing to the same log is the timing control: once its line is
 * there, any run the boot would have started is there too.
 *
 * APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-007 to -013 need what one in-process
 * server cannot show: several engine processes over one PostgreSQL database
 * (`startProcessGroup`) and a running server whose config file is edited
 * (`startReloadableServer`). Their regression is the split below the first:
 * those fixtures never share a test with `startServerWithSchema`.
 */

const test = mergeTests(groupTest, reloadTest)

test.use({ serverMode: 'inprocess' })

const STUDIO_SECRET = 'sk-studio-live-2c7f1e'

const studioSite = (aboutTitle: string) => ({
  name: 'atelier-marceau',
  env: [
    {
      key: 'NEWSLETTER_API_KEY',
      description: 'Key of the newsletter service',
      required: true,
    },
  ],
  tables: [
    {
      id: 1,
      name: 'publish_log',
      fields: [
        { id: 1, name: 'source', type: 'single-line-text' as const },
        { id: 2, name: 'version', type: 'single-line-text' as const },
        { id: 3, name: 'previous_version', type: 'single-line-text' as const },
        { id: 4, name: 'pages', type: 'long-text' as const },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-GB', title: 'Atelier Marceau', description: 'Furniture made to order' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Atelier Marceau' }],
    },
    {
      name: 'about',
      path: '/about',
      meta: { lang: 'en-GB', title: aboutTitle, description: 'Who makes the furniture' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: aboutTitle },
        { type: 'text' as const, content: 'Three cabinetmakers in Lyon since 1987.' },
      ],
    },
  ],
  automations: [
    {
      name: 'announce-publication',
      trigger: { type: 'config-applied' as const },
      actions: [
        {
          name: 'log',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'publish_log',
            data: {
              source: '{{trigger.data.source}}',
              version: '{{trigger.data.version}}',
              previous_version: '{{trigger.data.previousVersion}}',
              pages: '{{trigger.data.pages}}',
            },
          },
        },
      ],
    },
    {
      name: 'ping',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'log',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'publish_log', data: { source: 'ping' } },
        },
      ],
    },
  ],
})

const siteEnv = { NEWSLETTER_API_KEY: STUDIO_SECRET }

interface LogLine {
  readonly source: string
  readonly version: string | null
  readonly previous_version: string | null
  readonly pages: string | null
}

const logLines = async (executeQuery: ExecuteQueryFn): Promise<readonly LogLine[]> =>
  (
    await executeQuery(
      `SELECT source, version, previous_version, pages FROM publish_log ORDER BY id`
    )
  ).rows as LogLine[]

/** Post the control webhook and wait for its line: every run started before it has logged too. */
const settle = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  pings: number
): Promise<void> => {
  await request.post('/api/automations/ping/webhook', { data: {} })
  await expect
    .poll(async () => (await logLines(executeQuery)).filter((l) => l.source === 'ping').length)
    .toBe(pings)
}

/** `settle`, against the server at `url` (a process of a group, a reloadable server). */
const settleOn = async (
  request: APIRequestContext,
  url: string,
  executeQuery: ExecuteQueryFn,
  pings: number
): Promise<void> => {
  await request.post(`${url}/api/automations/ping/webhook`, { data: {} })
  await expect
    .poll(async () => (await logLines(executeQuery)).filter((l) => l.source === 'ping').length)
    .toBe(pings)
}

/** The publication lines, the control's pings left out. */
const publications = async (executeQuery: ExecuteQueryFn): Promise<readonly LogLine[]> =>
  (await logLines(executeQuery)).filter((l) => l.source !== 'ping')

/** The site whose announcement waits twenty seconds for the newsletter service first. */
const withSlowAnnouncement = (site: ReturnType<typeof studioSite>) => ({
  ...site,
  automations: site.automations.map((automation) =>
    automation.name === 'announce-publication'
      ? {
          ...automation,
          actions: [
            {
              name: 'letNewsletterSettle',
              type: 'delay' as const,
              operator: 'wait' as const,
              props: { duration: '20s' },
            },
            ...automation.actions,
          ],
        }
      : automation
  ),
})

/**
 * The same site with the about page's `meta` keys written in another order:
 * other bytes in the file, the same configuration to every checksum.
 */
const reordered = (site: ReturnType<typeof studioSite>) => ({
  ...site,
  pages: site.pages.map((page) =>
    page.name === 'about'
      ? {
          components: page.components,
          meta: {
            description: page.meta.description,
            title: page.meta.title,
            lang: page.meta.lang,
          },
          path: page.path,
          name: page.name,
        }
      : page
  ),
})

/** A run as the database holds it, by id. */
const runRow = async (
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<{ readonly status: string; readonly error: string | null } | undefined> =>
  (await executeQuery(`SELECT status, error FROM system.automation_runs WHERE id = $1`, [runId]))
    .rows[0] as { readonly status: string; readonly error: string | null } | undefined

/**
 * Leave the database as a process stopped between queuing an announcement and
 * starting it leaves it: the run `queued`, and its mark kept beside it, for
 * the configuration the database recorded last. No fixture can stop a process
 * between those two statements, so the spec writes that state itself.
 */
const queueAnnouncementLeftByACrash = async (executeQuery: ExecuteQueryFn): Promise<string> => {
  const [latest] = (
    await executeQuery(
      `SELECT version, previous_version FROM system.config_applies ORDER BY generation DESC LIMIT 1`
    )
  ).rows as { readonly version: string; readonly previous_version: string }[]
  if (latest === undefined) throw new Error('no configuration was recorded')
  const triggerData = {
    version: latest.version,
    previousVersion: latest.previous_version,
    source: 'start',
    files: [],
    pages: ['/about'],
    appliedAt: new Date().toISOString(),
  }
  const [queued] = (
    await executeQuery(
      `INSERT INTO system.automation_runs (automation_id, status, trigger_data, created_at)
       SELECT id, 'queued', $1::jsonb, now() FROM system.automation_definitions
       WHERE name = 'announce-publication'
       RETURNING id`,
      [JSON.stringify(triggerData)]
    )
  ).rows as { readonly id: string }[]
  if (queued === undefined) throw new Error('the announcement was not queued')
  await executeQuery(
    `INSERT INTO system.config_apply_runs (run_id, version, queued_at) VALUES ($1, $2, now())`,
    [queued.id, latest.version]
  )
  return queued.id
}

/** How many queued announcements still wait for a process to start them. */
const marksLeft = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  Number(
    (await executeQuery(`SELECT COUNT(*)::int AS count FROM system.config_apply_runs`)).rows[0]
      ?.count ?? 0
  )

test.describe('US-AUTOMATIONS-TRIGGERS-CONFIG-APPLIED: Config Applied Trigger', () => {
  // ============================================================================
  // @spec tests — one per acceptance criterion
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-001: the first start of a configuration starts the automation once, from start, with its version and no previous one, and a restart on the same configuration starts nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's site, started for the first time
      await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
      await settle(request, executeQuery, 1)

      // THEN: one publication line, from start, with a version and no previous one
      const first = (await logLines(executeQuery)).filter((l) => l.source !== 'ping')
      expect(first).toHaveLength(1)
      expect(first[0]?.source).toBe('start')
      expect(first[0]?.version).toMatch(/^[0-9a-f]{8,}$/)
      expect(first[0]?.previous_version ?? '').toBe('')

      // WHEN: the site restarts on the same database with the same configuration
      await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
      await settle(request, executeQuery, 2)

      // THEN: no second publication line, and one run of the automation in all
      expect((await logLines(executeQuery)).filter((l) => l.source !== 'ping')).toHaveLength(1)
      expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-002: a start on an edited configuration starts the automation once, naming the version it replaced and the path of the page that changed, and not the paths of the pages that did not',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's site, started once
      await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
      await settle(request, executeQuery, 1)
      const [published] = (await logLines(executeQuery)).filter((l) => l.source !== 'ping')

      // WHEN: a new configuration renaming the about page is deployed and started
      await startServerWithSchema(studioSite('Our workshop in Lyon'), { env: siteEnv })
      await settle(request, executeQuery, 2)

      // THEN: a second publication line names the version it replaced
      const lines = (await logLines(executeQuery)).filter((l) => l.source !== 'ping')
      expect(lines).toHaveLength(2)
      const [, republished] = lines
      expect(republished?.source).toBe('start')
      expect(republished?.version).not.toBe(published?.version)
      expect(republished?.previous_version).toBe(published?.version)
      // AND: the changed page's path, and not the unchanged home page's
      expect(republished?.pages ?? '').toContain('/about')
      expect(republished?.pages ?? '').not.toMatch(/(^|[^a-z])\/(?![a-z])/)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-003: what a run receives names the versions, the source and the changed paths, and never the configuration itself nor a variable value',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's site, whose environment holds the newsletter key
      await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
      await settle(request, executeQuery, 1)

      // WHEN: the run the start began is read back
      const run = await getLatestRunByName(executeQuery, 'announce-publication')
      const received = JSON.stringify(run.triggerData)

      // THEN (control): it carries the source and the version
      expect(received).toContain('start')
      expect(received).toContain('version')

      // AND: none of the page copy, the configuration's structure or the key
      expect(received).not.toContain('Three cabinetmakers in Lyon')
      expect(received).not.toContain('publish_log')
      expect(received).not.toContain('NEWSLETTER_API_KEY')
      expect(received).not.toContain(STUDIO_SECRET)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-004: a start on the same configuration with a variable value changed, even to a page title, starts nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's site, started once
      await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
      await settle(request, executeQuery, 1)

      // WHEN: the newsletter key is rotated and the site starts again
      await startServerWithSchema(studioSite('About the workshop'), {
        env: { NEWSLETTER_API_KEY: 'sk-studio-live-9a41d0' },
      })
      await settle(request, executeQuery, 2)

      // AND: it is set to a value that reads like the site's title, and the site starts again
      await startServerWithSchema(studioSite('About the workshop'), {
        env: { NEWSLETTER_API_KEY: 'Atelier Marceau' },
      })
      await settle(request, executeQuery, 3)

      // THEN: the configuration is the same one, announced once
      expect((await logLines(executeQuery)).filter((l) => l.source !== 'ping')).toHaveLength(1)
      expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-005: going back to a configuration the database has seen before starts nothing, so each configuration is announced once',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's site, started on its first configuration, then
      // on an edited one, as a rolling deploy does on one database
      await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
      await settle(request, executeQuery, 1)
      await startServerWithSchema(studioSite('Our workshop in Lyon'), { env: siteEnv })
      await settle(request, executeQuery, 2)

      // THEN (control): each configuration was announced once
      expect((await logLines(executeQuery)).filter((l) => l.source !== 'ping')).toHaveLength(2)

      // WHEN: a process still on the first configuration starts again, then
      // one on the edited configuration
      await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
      await settle(request, executeQuery, 3)
      await startServerWithSchema(studioSite('Our workshop in Lyon'), { env: siteEnv })
      await settle(request, executeQuery, 4)

      // THEN: neither is announced again
      expect((await logLines(executeQuery)).filter((l) => l.source !== 'ping')).toHaveLength(2)
      expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-006: a start whose listening automation waits twenty seconds is ready at once, and the automation finishes afterwards',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: the studio's site, whose announcement waits twenty seconds
      // for the newsletter service before it writes its line
      const site = studioSite('About the workshop')
      const slowSite = {
        ...site,
        automations: site.automations.map((automation) =>
          automation.name === 'announce-publication'
            ? {
                ...automation,
                actions: [
                  {
                    name: 'letNewsletterSettle',
                    type: 'delay' as const,
                    operator: 'wait' as const,
                    props: { duration: '20s' },
                  },
                  ...automation.actions,
                ],
              }
            : automation
        ),
      }

      // WHEN: the site starts for the first time
      const startedAt = Date.now()
      await startServerWithSchema(slowSite, { env: siteEnv })
      const readyAfter = Date.now() - startedAt

      // THEN: it is ready well before the twenty seconds have passed
      expect(readyAfter).toBeLessThan(10_000)
      // AND: it answers a request while the announcement is still waiting
      expect((await request.post('/api/automations/ping/webhook', { data: {} })).status()).toBe(200)

      // AND: the announcement finishes afterwards, once
      await expect
        .poll(
          async () => (await logLines(executeQuery)).filter((l) => l.source === 'start').length,
          { timeout: 60_000 }
        )
        .toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-007: a second process starting on the configuration another process on the same database already announced starts nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startProcessGroup, executeQuery }) => {
      // GIVEN: the studio's site running in two processes, A then B, on one database
      const {
        processes: [a, b],
      } = await startProcessGroup(studioSite('About the workshop'), { env: siteEnv })

      // WHEN: both processes have answered a request
      await settleOn(request, a!.url, executeQuery, 1)
      await settleOn(request, b!.url, executeQuery, 2)

      // THEN: the configuration was announced once, by the process that applied it first
      const lines = await publications(executeQuery)
      expect(lines).toHaveLength(1)
      expect(lines[0]?.source).toBe('start')
      expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-008: during a rolling deploy on one database, each configuration is announced once, however many processes start on it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startProcessGroup, executeQuery }) => {
      // GIVEN: process A on the site as published, then process B on the edited site
      const group = await startProcessGroup(studioSite('About the workshop'), {
        env: siteEnv,
        processes: [{}, { app: studioSite('Our workshop in Lyon') }],
      })
      const [a, b] = group.processes
      await settleOn(request, a!.url, executeQuery, 1)
      await settleOn(request, b!.url, executeQuery, 2)

      // THEN: two publications, the second naming the first as the version it replaced
      const [first, second] = await publications(executeQuery)
      expect(second?.previous_version).toBe(first?.version)
      expect(second?.pages ?? '').toContain('/about')

      // WHEN: one more process starts on the configuration A runs, as the deploy rolls on
      const c = await group.addProcess({ app: studioSite('About the workshop') })
      await settleOn(request, c.url, executeQuery, 3)

      // THEN: nothing is announced again: each configuration once for the database
      expect(await publications(executeQuery)).toHaveLength(2)
      expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-009: a reload that takes an edited file starts the automation once, from reload, naming the file and the page that changed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startReloadableServer, executeQuery }) => {
      // GIVEN: the studio's site started from its config file, watched
      const server = await startReloadableServer(studioSite('About the workshop'), {
        env: siteEnv,
      })
      await settleOn(request, server.url, executeQuery, 1)
      const [published] = await publications(executeQuery)

      // WHEN: the file is saved with the about page renamed
      await server.reloadSchema(studioSite('Our workshop in Lyon'))
      await settleOn(request, server.url, executeQuery, 2)

      // THEN: a second publication, from reload, naming the version it replaced
      const lines = await publications(executeQuery)
      expect(lines).toHaveLength(2)
      expect(lines[1]?.source).toBe('reload')
      expect(lines[1]?.previous_version).toBe(published?.version)
      expect(lines[1]?.pages ?? '').toContain('/about')
      // AND: the run names the config file whose content changed
      const run = await getLatestRunByName(executeQuery, 'announce-publication')
      expect((run.triggerData as { readonly files?: readonly string[] }).files).toEqual([
        'app.json',
      ])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-010: a reload whose listening automation waits twenty seconds serves the new configuration at once, and the automation finishes afterwards',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startReloadableServer, executeQuery }) => {
      test.setTimeout(120_000)
      // GIVEN: the studio's site started from its config file, announced once
      const server = await startReloadableServer(studioSite('About the workshop'), {
        env: siteEnv,
      })
      await settleOn(request, server.url, executeQuery, 1)

      // WHEN: the file is saved with an edited page and an announcement that waits twenty seconds
      const savedAt = Date.now()
      await server.reloadSchema(withSlowAnnouncement(studioSite('Our workshop in Lyon')))

      // THEN: the new configuration serves well before the twenty seconds have passed
      expect(Date.now() - savedAt).toBeLessThan(10_000)
      expect(await (await request.get(`${server.url}/about`)).text()).toContain(
        'Our workshop in Lyon'
      )
      // AND: the announcement is not written yet
      expect(await publications(executeQuery)).toHaveLength(1)

      // AND: it finishes afterwards, once
      await expect
        .poll(async () => (await publications(executeQuery)).filter((l) => l.source === 'reload'), {
          timeout: 60_000,
        })
        .toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-011: a reload of a file whose bytes changed but whose configuration did not starts nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startReloadableServer, executeQuery }) => {
      // GIVEN: the studio's site started from its config file, announced once
      const server = await startReloadableServer(studioSite('About the workshop'), {
        env: siteEnv,
      })
      await settleOn(request, server.url, executeQuery, 1)

      // WHEN: the file is saved with the about page's keys in another order
      await server.reloadSchema(reordered(studioSite('About the workshop')))
      await settleOn(request, server.url, executeQuery, 2)

      // THEN: nothing is announced
      expect(await publications(executeQuery)).toHaveLength(1)
      expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(1)

      // WHEN (control): the file is saved with the about page renamed
      await server.reloadSchema(studioSite('Our workshop in Lyon'))
      await settleOn(request, server.url, executeQuery, 3)

      // THEN (control): that one is announced
      expect(await publications(executeQuery)).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-012: an announcement a crashed process queued and never started is started once, by the next process to start',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startProcessGroup, executeQuery }) => {
      // GIVEN: the studio's site in two processes on one database, announced once
      const group = await startProcessGroup(studioSite('About the workshop'), { env: siteEnv })
      const [a, b] = group.processes
      await settleOn(request, a!.url, executeQuery, 1)

      // AND: process A crashes after queuing an announcement and before starting it
      await a!.crash()
      const queued = await queueAnnouncementLeftByACrash(executeQuery)

      // WHEN: process B keeps serving, then a new process C starts
      await settleOn(request, b!.url, executeQuery, 2)
      expect((await runRow(executeQuery, queued))?.status).toBe('queued')
      const c = await group.addProcess()

      // THEN: C starts the queued announcement, which writes its line
      await expect.poll(async () => (await runRow(executeQuery, queued))?.status).toBe('completed')
      await settleOn(request, c.url, executeQuery, 3)
      expect(await publications(executeQuery)).toHaveLength(2)
      expect(await marksLeft(executeQuery)).toBe(0)

      // WHEN: one more process starts
      const d = await group.addProcess()
      await settleOn(request, d.url, executeQuery, 4)

      // THEN: the announcement is not started a second time
      expect(await publications(executeQuery)).toHaveLength(2)
      expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-013: an announcement cut in the middle by a crash is left to its crashed process while its hold is live, then closed as interrupted once the hold lapses, and is not started again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startProcessGroup, executeQuery }) => {
      // The crashed process's hold on the run lapses up to a minute after the crash
      test.setTimeout(150_000)
      // GIVEN: process A on the site as published, then process B on an edited site
      // whose announcement waits twenty seconds before it writes its line
      const slowEdit = withSlowAnnouncement(studioSite('Our workshop in Lyon'))
      const group = await startProcessGroup(studioSite('About the workshop'), {
        env: siteEnv,
        processes: [{}, { app: slowEdit }],
      })
      const [a, b] = group.processes
      await settleOn(request, a!.url, executeQuery, 1)
      await expect
        .poll(() => countRunsByNameAndStatus(executeQuery, 'announce-publication', 'running'))
        .toBe(1)
      const cut = await getLatestRunByName(executeQuery, 'announce-publication')

      // WHEN: B crashes while its announcement waits, and a new process starts on the edited site
      await b!.crash()
      const c = await group.addProcess({ app: slowEdit })
      await settleOn(request, c.url, executeQuery, 2)

      // THEN: C's start leaves the announcement alone: B's hold on it is still live,
      // and C cannot tell a crashed process from a live one still working on it
      expect((await runRow(executeQuery, cut.id))?.status).toBe('running')
      // AND: once B's hold lapses, about a minute after the crash, the announcement
      // is closed as interrupted
      await expect
        .poll(async () => (await runRow(executeQuery, cut.id))?.status, { timeout: 90_000 })
        .toBe('failed')
      expect((await runRow(executeQuery, cut.id))?.error).toBe(
        'Interrupted: the server stopped during this run'
      )
      // AND: it is not started again: no announcement runs, and its line was never written
      expect(await countRunsByNameAndStatus(executeQuery, 'announce-publication', 'running')).toBe(
        0
      )
      expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(2)
      expect(await publications(executeQuery)).toHaveLength(1)
    }
  )

  // ============================================================================
  // @regression test — the file's one workflow, folded in as criteria turn GREEN
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-REGRESSION: a studio publishes its site, restarts it, then publishes an edit, and its automation announces each publication once',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      test.setTimeout(120_000)

      // The slow announcement runs first, on its own database: it is finished
      // before the next boot replaces its server
      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-006: A slow automation does not hold the start', async () => {
        const site = studioSite('About the workshop')
        const slowSite = {
          ...site,
          automations: site.automations.map((automation) =>
            automation.name === 'announce-publication'
              ? {
                  ...automation,
                  actions: [
                    {
                      name: 'letNewsletterSettle',
                      type: 'delay' as const,
                      operator: 'wait' as const,
                      props: { duration: '20s' },
                    },
                    ...automation.actions,
                  ],
                }
              : automation
          ),
        }
        const startedAt = Date.now()
        await startServerWithSchema(slowSite, { env: siteEnv })
        expect(Date.now() - startedAt).toBeLessThan(10_000)
        await expect
          .poll(
            async () => (await logLines(executeQuery)).filter((l) => l.source === 'start').length,
            { timeout: 60_000 }
          )
          .toBe(1)
      })

      // GIVEN: the studio's site, started for the first time on a fresh database
      await startServerWithSchema(studioSite('About the workshop'), {
        env: siteEnv,
        freshDatabase: true,
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-001: First start announces, a restart does not', async () => {
        await settle(request, executeQuery, 1)
        // Restarting on the same configuration is the subject of this step
        await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
        await settle(request, executeQuery, 2)
        expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-003: The run never receives the configuration', async () => {
        const run = await getLatestRunByName(executeQuery, 'announce-publication')
        expect(JSON.stringify(run.triggerData)).not.toContain(STUDIO_SECRET)
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-002: An edited configuration announces the changed page', async () => {
        await startServerWithSchema(studioSite('Our workshop in Lyon'), { env: siteEnv })
        await settle(request, executeQuery, 3)
        const lines = (await logLines(executeQuery)).filter((l) => l.source !== 'ping')
        expect(lines).toHaveLength(2)
        expect(lines[1]?.pages ?? '').toContain('/about')
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-004: A variable value changed, even to a page title, is no new configuration', async () => {
        await startServerWithSchema(studioSite('Our workshop in Lyon'), {
          env: { NEWSLETTER_API_KEY: 'Atelier Marceau' },
        })
        await settle(request, executeQuery, 4)
        expect((await logLines(executeQuery)).filter((l) => l.source !== 'ping')).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-005: Going back to a configuration seen before announces nothing', async () => {
        await startServerWithSchema(studioSite('About the workshop'), { env: siteEnv })
        await settle(request, executeQuery, 5)
        expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(2)
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 53s — run alone, the first regression takes 22 s over six boots and this one 31 s over six process boots, a watched server and a twenty-second announcement; folded, one test would hold thirteen boots, past the review threshold of nine, and `startProcessGroup` never shares a test with `startServerWithSchema`. This one also waits up to a minute for a crashed process's hold on its run to lapse (step 013), so it runs about 90 s
  test(
    'APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-REGRESSION-2: a studio deploys its site across several processes and edits it under watch, and each configuration is announced once',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startProcessGroup, startReloadableServer, executeQuery }) => {
      test.setTimeout(180_000)

      // GIVEN: the studio's site running in two processes, A then B, on one database
      const group = await startProcessGroup(studioSite('About the workshop'), { env: siteEnv })
      const [a, b] = group.processes

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-007: A second process on the same configuration announces nothing', async () => {
        await settleOn(request, a!.url, executeQuery, 1)
        await settleOn(request, b!.url, executeQuery, 2)
        expect(await publications(executeQuery)).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-008: A rolling deploy announces each configuration once', async () => {
        const c = await group.addProcess({ app: studioSite('Our workshop in Lyon') })
        await settleOn(request, c.url, executeQuery, 3)
        const d = await group.addProcess({ app: studioSite('About the workshop') })
        await settleOn(request, d.url, executeQuery, 4)
        const lines = await publications(executeQuery)
        expect(lines).toHaveLength(2)
        expect(lines[1]?.previous_version).toBe(lines[0]?.version)
      })

      const slowEdit = withSlowAnnouncement(studioSite('The Lyon workshop'))
      const e = await group.addProcess({ app: slowEdit })
      await expect
        .poll(() => countRunsByNameAndStatus(executeQuery, 'announce-publication', 'running'))
        .toBe(1)
      const cut = await getLatestRunByName(executeQuery, 'announce-publication')
      await e.crash()
      const queued = await queueAnnouncementLeftByACrash(executeQuery)
      const f = await group.addProcess({ app: slowEdit })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-013: An announcement cut by a crash is closed as interrupted once its hold lapses, not started again', async () => {
        expect((await runRow(executeQuery, cut.id))?.status).toBe('running')
        await expect
          .poll(async () => (await runRow(executeQuery, cut.id))?.status, { timeout: 90_000 })
          .toBe('failed')
        expect((await runRow(executeQuery, cut.id))?.error).toBe(
          'Interrupted: the server stopped during this run'
        )
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-012: A queued announcement left by a crash is started by the next process', async () => {
        await expect
          .poll(async () => (await runRow(executeQuery, queued))?.status)
          .not.toBe('queued')
        expect(await marksLeft(executeQuery)).toBe(0)
        await settleOn(request, f.url, executeQuery, 5)
        expect(await countRunsByName(executeQuery, 'announce-publication')).toBe(4)
      })

      // A watched server on a database of its own: the reload path
      const server = await startReloadableServer(studioSite('About the workshop'), {
        env: siteEnv,
      })
      await settleOn(request, server.url, executeQuery, 1)

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-011: A save no checksum sees announces nothing', async () => {
        await server.reloadSchema(reordered(studioSite('About the workshop')))
        await settleOn(request, server.url, executeQuery, 2)
        expect(await publications(executeQuery)).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-009: A reload of an edited file announces it from reload', async () => {
        await server.reloadSchema(studioSite('Our workshop in Lyon'))
        await settleOn(request, server.url, executeQuery, 3)
        const lines = await publications(executeQuery)
        expect(lines[1]?.source).toBe('reload')
        expect(lines[1]?.pages ?? '').toContain('/about')
        const run = await getLatestRunByName(executeQuery, 'announce-publication')
        expect((run.triggerData as { readonly files?: readonly string[] }).files).toEqual([
          'app.json',
        ])
      })

      await test.step('APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-010: A slow announcement does not hold the reload', async () => {
        const savedAt = Date.now()
        await server.reloadSchema(withSlowAnnouncement(studioSite('The Lyon workshop')))
        expect(Date.now() - savedAt).toBeLessThan(10_000)
        expect(await publications(executeQuery)).toHaveLength(2)
        await expect
          .poll(
            async () => (await publications(executeQuery)).filter((l) => l.source === 'reload'),
            { timeout: 60_000 }
          )
          .toHaveLength(2)
      })
    }
  )
})
