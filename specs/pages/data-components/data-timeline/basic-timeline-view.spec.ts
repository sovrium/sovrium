/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expectLegibleOnOwnFill } from '@/specs/admin/_legibility-probes'
import { test, expect } from '@/specs/fixtures'
import { expectTokenBound } from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Basic Timeline View
 *
 * Source: docs/user-stories/as-developer/pages/data-components/data-timeline/basic-timeline-view.md
 * Source: src/domain/models/app/pages/components/component-types/display/timeline/index.ts
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-BASIC-TIMELINE-VIEW
 *
 * ## The type these specs drive
 *
 * `timeline` is one type whose `dataSource` decides the shape. Every config below declares `type:
 * 'timeline'` WITH a `dataSource`, which is what mounts the Gantt island.
 *
 * Two attribute facts the assertions here and in the sibling specs depend on:
 *
 * - `data-island` is `timeline`: the registry key follows the component type.
 * - `data-component` / `data-component-type` are `data-timeline`: they name the rendered SURFACE,
 *   which specs and stylesheet rules address.
 *
 * A `timeline` WITHOUT a `dataSource` is a structural rail and mounts nothing; declaring both
 * `children` and `dataSource` is refused outright (`CLI-VALIDATE-032`, in
 * `specs/cli/config-validation.spec.ts`).
 */

/** A delivery plan an admin may reschedule and a member may only read. */
const resizableApp = {
  name: 'timeline-resizable-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'phases',
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'start_date', type: 'date' },
        { id: 3, name: 'end_date', type: 'date' },
      ],
    },
  ],
  pages: [
    {
      name: 'phase-resize',
      path: '/phases/resize',
      meta: { lang: 'en-US', title: 'Phases', description: 'Delivery phases' },
      access: { require: 'authenticated' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'phases' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            defaultZoom: 'week',
            resizable: true,
          },
        },
      ],
    },
  ],
} as const

const seedPhases = [
  `INSERT INTO phases (name, "start_date", "end_date") VALUES ('Site survey', '2026-04-01', '2026-04-10')`,
]

/**
 * Pixels per day on the drawn axis, read from two ticks' own instants
 * (`data-timeline-tick` holds epoch milliseconds) and their positions, so the
 * drag below moves a known number of days whatever width the axis chose.
 */
const pixelsPerDay = async (page: Page): Promise<number> => {
  const ticks = page.locator('[data-timeline-tick]')
  await expect(ticks.nth(1)).toBeVisible()
  const [a, b] = [ticks.nth(0), ticks.nth(1)]
  const [ta, tb] = [
    Number(await a.getAttribute('data-timeline-tick')),
    Number(await b.getAttribute('data-timeline-tick')),
  ]
  const [ba, bb] = [await a.boundingBox(), await b.boundingBox()]
  if (!ba || !bb) throw new Error('an axis tick has no layout box')
  return (bb.x - ba.x) / ((tb - ta) / 86_400_000)
}

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const TIMELINE_PRIMARY = ['--color-primary', '--primary'] as const
const TIMELINE_PRIMARY_FOREGROUND = ['--color-primary-foreground', '--primary-foreground'] as const
const TIMELINE_MUTED_FOREGROUND = ['--color-muted-foreground', '--muted-foreground'] as const

/**
 * No visible axis date lies under the "Today" badge (APP-PAGES-TIMELINE-019).
 * The badge sits in the axis row, so it can land on a date and leave a sliver
 * of it showing beside it; a date it covers must be hidden. Polled, because
 * the island clears the axis after it has laid out.
 */
const expectNoAxisDateUnderTodayBadge = async (
  timeline: ReturnType<Page['locator']>
): Promise<void> => {
  const badge = timeline.locator('[data-timeline-today]').getByText('Today', { exact: true })
  const axis = timeline.locator('[data-testid="time-axis"]')
  await expect(badge).toBeVisible()
  await expect
    .poll(
      async () => {
        const box = await badge.boundingBox()
        if (!box) throw new Error('the Today badge has no layout box')
        return axis.locator('[data-timeline-tick]').evaluateAll(
          (ticks, b) =>
            ticks
              .filter((tick) => {
                if (getComputedStyle(tick).visibility === 'hidden') return false
                const r = tick.getBoundingClientRect()
                return (
                  r.left < b.x + b.width &&
                  b.x < r.right &&
                  r.top < b.y + b.height &&
                  b.y < r.bottom
                )
              })
              .map((tick) => tick.textContent),
          box
        )
      },
      { message: 'an axis date shows under the Today badge' }
    )
    .toEqual([])
}

/**
 * APP-PAGES-TIMELINE-020 … -027 — a renovation firm's plan (DEC-1529), one boot
 * for every Gantt criterion:
 *
 * - `tasks` declares date dependencies on `blocked_by`, so its timeline draws
 *   them with no `dependencyField`. The vendor crane booking is hidden from
 *   members by a row rule; it ends after Structural design and is Inspection's
 *   predecessor, so the critical path an admin sees (Site survey, crane,
 *   Inspection) differs from a member's (Inspection alone), and a hidden
 *   record can be seen to take no part in hers.
 * - `phases` holds a one-day kick-off and an end-only go-live: milestones.
 * - `jobs` spans March and April for the summary bar; `estimate` is read by
 *   admins only.
 * - `bookings` spans one ISO week for utilization, one lane per person.
 */
const planApp = {
  name: 'renovation-plan',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'starts_on', type: 'date' as const },
        { id: 3, name: 'ends_on', type: 'date' as const },
        {
          id: 4,
          name: 'blocked_by',
          type: 'relationship' as const,
          relatedTable: 'tasks',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        { id: 5, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'] as readonly string[] },
      rowLevelPermissions: {
        read: {
          when: { field: 'region', operator: 'neq' as const, value: 'vendor' },
          exemptRoles: ['admin'] as readonly string[],
        },
      },
      dateDependencies: { start: 'starts_on', end: 'ends_on', predecessors: 'blocked_by' },
    },
    {
      id: 2,
      name: 'phases',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'starts_on', type: 'date' as const },
        { id: 3, name: 'ends_on', type: 'date' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'jobs',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'single-line-text' as const },
        { id: 3, name: 'starts_on', type: 'date' as const },
        { id: 4, name: 'ends_on', type: 'date' as const },
        { id: 5, name: 'estimate', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin', 'member'] as readonly string[],
        fields: [{ field: 'estimate', read: ['admin'] as readonly string[] }],
      },
    },
    {
      id: 4,
      name: 'bookings',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'single-line-text' as const },
        { id: 3, name: 'starts_on', type: 'date' as const },
        { id: 4, name: 'ends_on', type: 'date' as const },
        { id: 5, name: 'hours_per_day', type: 'integer' as const },
        { id: 6, name: 'daily_capacity', type: 'integer' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'plan-tasks',
      path: '/plan/tasks',
      meta: { lang: 'en-GB', title: 'Tasks', description: 'The renovation tasks' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'tasks' },
          props: {
            startField: 'starts_on',
            endField: 'ends_on',
            labelField: 'title',
            defaultZoom: 'week',
            showDependencies: true,
            criticalPath: true,
          },
        },
      ],
    },
    {
      name: 'plan-milestones',
      path: '/plan/milestones',
      meta: { lang: 'en-GB', title: 'Milestones', description: 'The phases and milestones' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'phases' },
          props: {
            startField: 'starts_on',
            endField: 'ends_on',
            labelField: 'name',
            milestones: true,
          },
        },
      ],
    },
    {
      name: 'plan-phases',
      path: '/plan/phases',
      meta: { lang: 'en-GB', title: 'Phases', description: 'The phases, without milestones' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'phases' },
          props: { startField: 'starts_on', endField: 'ends_on', labelField: 'name' },
        },
      ],
    },
    {
      name: 'plan-jobs-sum',
      path: '/plan/jobs-sum',
      meta: { lang: 'en-GB', title: 'Estimates', description: 'Estimated days per month' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'jobs' },
          props: {
            startField: 'starts_on',
            endField: 'ends_on',
            labelField: 'title',
            groupBy: 'owner',
            defaultZoom: 'month',
            summary: { function: 'sum', field: 'estimate' },
          },
        },
      ],
    },
    {
      name: 'plan-jobs-count',
      path: '/plan/jobs-count',
      meta: { lang: 'en-GB', title: 'Jobs', description: 'Jobs running per month' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'jobs' },
          props: {
            startField: 'starts_on',
            endField: 'ends_on',
            labelField: 'title',
            groupBy: 'owner',
            defaultZoom: 'month',
            summary: { function: 'count' },
          },
        },
      ],
    },
    {
      name: 'plan-bookings',
      path: '/plan/bookings',
      meta: { lang: 'en-GB', title: 'Bookings', description: 'Who is booked this week' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'bookings' },
          props: {
            startField: 'starts_on',
            endField: 'ends_on',
            labelField: 'title',
            groupBy: 'owner',
            defaultZoom: 'week',
            summary: {
              function: 'utilization',
              field: 'hours_per_day',
              capacityField: 'daily_capacity',
            },
          },
        },
      ],
    },
  ],
} as const

const PLAN_ROWS = [
  `INSERT INTO tasks (id, title, "starts_on", "ends_on", region) VALUES (10, 'Site survey', '2026-03-02', '2026-03-06', 'site'), (11, 'Structural design', '2026-03-09', '2026-03-20', 'office'), (12, 'Permit filing', '2026-03-09', '2026-03-11', 'office'), (13, 'Permit follow-up', '2026-03-12', '2026-03-13', 'office'), (14, 'Vendor crane booking', '2026-03-09', '2026-03-25', 'vendor'), (15, 'Inspection', '2026-03-26', '2026-03-27', 'site')`,
  `UPDATE tasks SET "blocked_by" = 10 WHERE id IN (11, 12, 14)`,
  `UPDATE tasks SET "blocked_by" = 12 WHERE id = 13`,
  `UPDATE tasks SET "blocked_by" = 14 WHERE id = 15`,
  `INSERT INTO phases (id, name, "starts_on", "ends_on") VALUES (20, 'Kick-off', '2026-05-04', '2026-05-04'), (21, 'Build', '2026-05-05', '2026-05-22'), (22, 'Go-live', NULL, '2026-05-29')`,
  `INSERT INTO jobs (id, title, owner, "starts_on", "ends_on", estimate) VALUES (30, 'Survey', 'Ada', '2026-03-10', '2026-03-20', 5), (31, 'Design', 'Ada', '2026-03-25', '2026-04-05', 8), (32, 'Build', 'Bo', '2026-04-06', '2026-04-20', 13)`,
  `INSERT INTO bookings (id, title, owner, "starts_on", "ends_on", hours_per_day, daily_capacity) VALUES (40, 'Audit', 'Ada', '2026-03-02', '2026-03-06', 8, 8), (41, 'Workshop', 'Ada', '2026-03-04', '2026-03-08', 4, 8), (42, 'Docs', 'Bo', '2026-03-02', '2026-03-08', 4, 8), (43, 'Migration', 'Dee', '2026-03-02', '2026-03-08', 6, 8), (44, 'Leave cover', 'Cy', '2026-03-03', '2026-03-04', 6, 0)`,
]

/** Every connector drawn, as `from:to` pairs, sorted. */
const connectorPairs = (page: Page): Promise<string[]> =>
  page
    .locator('[data-timeline-dependency]')
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-timeline-dependency') ?? '').sort()
    )

/** The ids of the records (or the pairs of the connectors) marked on the critical path. */
const criticalMarks = (page: Page, attribute: string): Promise<string[]> =>
  page
    .locator(`[data-timeline-critical="true"][${attribute}]`)
    .evaluateAll(
      (nodes, name) => nodes.map((node) => node.getAttribute(name) ?? '').sort(),
      attribute
    )

/** The text of each summary cell of a row, keyed by its period. */
const summaryRow = (row: ReturnType<Page['locator']>): Promise<Record<string, string>> =>
  row
    .locator('[data-timeline-summary-cell]')
    .evaluateAll((cells) =>
      Object.fromEntries(
        cells.map((cell) => [
          cell.getAttribute('data-period') ?? '',
          (cell.textContent ?? '').trim(),
        ])
      )
    )

/** The plan with one page's timeline props replaced, for the refusals. */
const planWithProps = (pageName: string, props: Record<string, unknown>) => ({
  ...planApp,
  pages: planApp.pages.map((entry) =>
    entry.name === pageName ? { ...entry, components: [{ ...entry.components[0], props }] } : entry
  ),
})

/** One April project as SQL values, running four days from `day`. */
const plannedProject = (name: string, day: number, team: string) =>
  `('${name}', '2026-04-${String(day).padStart(2, '0')}', '2026-04-${String(day + 3).padStart(2, '0')}', '${team}')`

/** 120 Engineering projects entered first, then 6 Design projects, all in April. */
const DELIVERY_PLAN_INSERT = `INSERT INTO projects (name, "start_date", "end_date", team) VALUES ${[
  ...Array.from({ length: 120 }, (_, i) =>
    plannedProject(`Service migration ${i + 1}`, (i % 25) + 1, 'Engineering')
  ),
  plannedProject('Brand refresh', 2, 'Design'),
  plannedProject('Icon set', 5, 'Design'),
  plannedProject('Onboarding screens', 9, 'Design'),
  plannedProject('Pricing page', 12, 'Design'),
  plannedProject('Email templates', 16, 'Design'),
  plannedProject('Style guide', 20, 'Design'),
].join(', ')}`

/** `2026-01-01` plus `offset` days, as an ISO date. */
const dayFrom2026 = (offset: number): string =>
  new Date(Date.UTC(2026, 0, 1 + offset)).toISOString().slice(0, 10)

/** One project as SQL values, starting `offset` days into 2026 and running `length` days. */
const portfolioProject = (name: string, offset: number, length: number, team: string) =>
  `('${name}', '${dayFrom2026(offset)}', '${dayFrom2026(offset + length)}', '${team}')`

/**
 * A portfolio of 2,400 projects in one statement, well past the timeline's
 * bound: 2,300 Engineering and 60 Design projects starting through 2026, then
 * 40 Research projects that all start in 2027, after every other project.
 * Read in start-date order up to a bound, the Research lane is the one whose
 * items all fall past it.
 */
const PORTFOLIO_INSERT = `INSERT INTO projects (name, "start_date", "end_date", team) VALUES ${[
  ...Array.from({ length: 2300 }, (_, i) =>
    portfolioProject(`Service migration ${i + 1}`, i % 330, 5, 'Engineering')
  ),
  ...Array.from({ length: 60 }, (_, i) =>
    portfolioProject(`Brand study ${i + 1}`, (i * 5) % 330, 8, 'Design')
  ),
  ...Array.from({ length: 40 }, (_, i) =>
    portfolioProject(`Field research ${i + 1}`, 400 + i, 10, 'Research')
  ),
].join(', ')}`

/**
 * The portfolio's timeline on two pages: `/portfolio` offers no control over
 * it, `/portfolio/search` puts a search box on the timeline's channel.
 */
const portfolioApp = {
  name: 'project-portfolio',
  tables: [
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'start_date', type: 'date' },
        { name: 'end_date', type: 'date' },
        {
          name: 'team',
          type: 'single-select',
          options: ['Engineering', 'Design', 'Research'],
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'portfolio',
      path: '/portfolio',
      meta: { lang: 'en-US', title: 'Portfolio', description: 'Project portfolio' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'projects' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            groupBy: 'team',
          },
        },
      ],
    },
    {
      name: 'portfolio-search',
      path: '/portfolio/search',
      meta: { lang: 'en-US', title: 'Find a project', description: 'Search the portfolio' },
      components: [
        {
          type: 'search-input',
          publishes: { bindTo: 'portfolio', param: 'q' },
          placeholder: 'Search projects...',
        },
        {
          type: 'timeline',
          dataSource: { table: 'projects', bindTo: 'portfolio', sharedFilter: {} },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            groupBy: 'team',
          },
        },
      ],
    },
  ],
} as const

/** The number a "Showing N of M items" line prints, commas and all, as a number. */
const shownNumber = (printed: string | undefined): number =>
  Number((printed ?? '').replace(/,/g, ''))

/** A delivery plan grouped by team, every project readable by anyone. */
const deliveryPlanLanesApp = {
  name: 'delivery-plan-lanes',
  tables: [
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'start_date', type: 'date' },
        { name: 'end_date', type: 'date' },
        { name: 'team', type: 'single-select', options: ['Engineering', 'Design'] },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'delivery-plan',
      path: '/plan',
      meta: { lang: 'en-US', title: 'Plan', description: 'Delivery plan' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'projects' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            groupBy: 'team',
          },
        },
      ],
    },
  ],
} as const

/**
 * A renovation plan laned by crew, where which crew works a site is for
 * admins only: a member reads every job, never its crew.
 */
const crewPlanApp = {
  name: 'crew-plan',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'jobs',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'start_date', type: 'date' as const },
        { name: 'end_date', type: 'date' as const },
        { name: 'crew', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'], fields: [{ field: 'crew', read: ['admin'] }] },
    },
  ],
  pages: [
    {
      name: 'crew-plan',
      path: '/jobs',
      meta: { lang: 'en-US', title: 'Jobs', description: 'Renovation jobs by crew' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'jobs' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            groupBy: 'crew',
          },
        },
      ],
    },
  ],
} as const

/** 24 May jobs, three crews of eight. */
const CREW_JOBS_INSERT = `INSERT INTO jobs (name, "start_date", "end_date", crew) VALUES ${Array.from(
  { length: 24 },
  (_, i) =>
    `('Kitchen refit ${i + 1}', '2026-05-${String(i + 1).padStart(2, '0')}', '2026-05-${String(i + 3).padStart(2, '0')}', '${['Harbour crew', 'Mill crew', 'Quarry crew'][i % 3]}')`
).join(', ')}`

/**
 * Two plans with jobs not yet scheduled: a small site plan, and the 2,400
 * project portfolio (`PORTFOLIO_INSERT`). A job with no start date cannot be
 * drawn on a time axis.
 */
const unscheduledApp = {
  name: 'unscheduled-work',
  tables: [
    {
      name: 'site_jobs',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'start_date', type: 'date' },
        { name: 'end_date', type: 'date' },
      ],
      permissions: { read: 'all' },
    },
    ...portfolioApp.tables,
  ],
  pages: [
    {
      name: 'site-plan',
      path: '/site',
      meta: { lang: 'en-US', title: 'Site plan', description: 'Site jobs' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'site_jobs' },
          props: { startField: 'start_date', endField: 'end_date', labelField: 'name' },
        },
      ],
    },
    portfolioApp.pages[0],
  ],
} as const

/**
 * A field-service plan laned by technician, a free-text field: 80
 * technicians, one visit each, their names in mixed case.
 */
const technicianPlanApp = {
  name: 'technician-plan',
  tables: [
    {
      name: 'visits',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'start_date', type: 'date' },
        { name: 'end_date', type: 'date' },
        { name: 'technician', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'technician-plan',
      path: '/visits',
      meta: { lang: 'en-US', title: 'Visits', description: 'Visits by technician' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'visits' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            groupBy: 'technician',
          },
        },
      ],
    },
  ],
} as const

/** 80 technicians, half of their names lower-case: `Tech 01`, `tech 02`, … */
const TECHNICIANS = Array.from(
  { length: 80 },
  (_, i) => `${i % 2 === 0 ? 'Tech' : 'tech'} ${String(i + 1).padStart(2, '0')}`
)

/** A project portfolio laned by client, a relationship to the clients table. */
const clientPortfolioApp = {
  name: 'client-portfolio',
  tables: [
    {
      name: 'clients',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'start_date', type: 'date' },
        { name: 'end_date', type: 'date' },
        {
          name: 'client',
          type: 'relationship',
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'client-portfolio',
      path: '/clients/portfolio',
      meta: { lang: 'en-US', title: 'Portfolio', description: 'Projects by client' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'projects' },
          props: {
            startField: 'start_date',
            endField: 'end_date',
            labelField: 'name',
            groupBy: 'client',
          },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-BASIC-TIMELINE-VIEW: Basic Timeline View', () => {
  test(
    'APP-PAGES-TIMELINE-001: a timeline with a dataSource renders records as horizontal bars on a time axis',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A page with a record-bound timeline (`timeline` + `dataSource`) over a projects table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
              { name: 'end_date', type: 'date' },
              {
                name: 'team',
                type: 'single-select',
                options: ['Engineering', 'Design', 'Marketing'],
              },
              {
                name: 'status',
                type: 'status',
                options: [
                  { value: 'planned', color: '#94A3B8' },
                  { value: 'active', color: '#3B82F6' },
                  { value: 'completed', color: '#22C55E' },
                ],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'project-timeline',
            path: '/projects/timeline',
            meta: { lang: 'en-US', title: 'Timeline', description: 'Project timeline' },
            components: [
              {
                type: 'timeline',
                dataSource: { table: 'projects' },
                props: {
                  startField: 'start_date',
                  endField: 'end_date',
                  labelField: 'name',
                  defaultZoom: 'month',
                },
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO projects (name, \"start_date\", \"end_date\", team, status) VALUES ('Website Redesign', '2026-04-01', '2026-04-21', 'Design', 'active')",
        "INSERT INTO projects (name, \"start_date\", \"end_date\", team, status) VALUES ('API Migration', '2026-04-07', '2026-04-28', 'Engineering', 'planned')",
      ])

      // WHEN: Navigating to the timeline page
      await page.goto('/projects/timeline')

      // THEN: Records render as horizontal bars on a time axis
      const timelineBars = page.locator('[data-testid="timeline-bar"]')
      await expect(timelineBars).toHaveCount(2)
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TIMELINE-002: record with only startField renders as a point/diamond marker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A timeline with a record that has a start date but no end date
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
              { name: 'end_date', type: 'date' },
              {
                name: 'status',
                type: 'status',
                options: [
                  { value: 'planned', color: '#94A3B8' },
                  { value: 'active', color: '#3B82F6' },
                  { value: 'completed', color: '#22C55E' },
                ],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'project-timeline',
            path: '/projects/timeline',
            meta: { lang: 'en-US', title: 'Timeline', description: 'Project timeline' },
            components: [
              {
                type: 'timeline',
                dataSource: { table: 'projects' },
                props: {
                  startField: 'start_date',
                  endField: 'end_date',
                  labelField: 'name',
                },
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO projects (name, \"start_date\", \"end_date\", status) VALUES ('Sprint Review', '2026-04-15', NULL, 'planned')",
      ])

      // WHEN: Navigating to the timeline page
      await page.goto('/projects/timeline')

      // THEN: The record without an end date renders as a diamond/point marker
      const pointMarker = page.locator('[data-testid="timeline-point"]')
      await expect(pointMarker).toHaveCount(1)
      await expect(pointMarker).toBeVisible()
    }
  )

  test(
    'APP-PAGES-TIMELINE-003: labelField renders the record field value as a label on each bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A timeline with labelField: 'name' configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
              { name: 'end_date', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'project-timeline',
            path: '/projects/timeline',
            meta: { lang: 'en-US', title: 'Timeline', description: 'Project timeline' },
            components: [
              {
                type: 'timeline',
                dataSource: { table: 'projects' },
                props: {
                  startField: 'start_date',
                  endField: 'end_date',
                  labelField: 'name',
                },
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO projects (name, \"start_date\", \"end_date\") VALUES ('Q2 Launch Campaign', '2026-04-01', '2026-04-30')",
      ])

      // WHEN: Navigating to the timeline page
      await page.goto('/projects/timeline')

      // THEN: The bar displays the project name as a label
      const bar = page.locator('[data-testid="timeline-bar"]').first()
      await expect(bar).toContainText('Q2 Launch Campaign')
    }
  )

  test(
    'APP-PAGES-TIMELINE-004: groupBy organizes records into swimlanes with lane headers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A timeline with groupBy: 'team' configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
              { name: 'end_date', type: 'date' },
              {
                name: 'team',
                type: 'single-select',
                options: ['Engineering', 'Design', 'Marketing'],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'project-timeline',
            path: '/projects/timeline',
            meta: { lang: 'en-US', title: 'Timeline', description: 'Project timeline' },
            components: [
              {
                type: 'timeline',
                dataSource: { table: 'projects' },
                props: {
                  startField: 'start_date',
                  endField: 'end_date',
                  labelField: 'name',
                  groupBy: 'team',
                },
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO projects (name, \"start_date\", \"end_date\", team) VALUES ('Backend Refactor', '2026-04-01', '2026-04-14', 'Engineering')",
        "INSERT INTO projects (name, \"start_date\", \"end_date\", team) VALUES ('Brand Refresh', '2026-04-07', '2026-04-21', 'Design')",
        "INSERT INTO projects (name, \"start_date\", \"end_date\", team) VALUES ('Search Optimization', '2026-04-10', '2026-04-25', 'Engineering')",
      ])

      // WHEN: Navigating to the timeline page
      await page.goto('/projects/timeline')

      // THEN: Records are grouped into swimlanes with visible lane headers
      await expect(page.getByText('Engineering')).toBeVisible()
      await expect(page.getByText('Design')).toBeVisible()
      const swimlanes = page.locator('[data-testid="timeline-swimlane"]')
      await expect(swimlanes).toHaveCount(2)
    }
  )

  // A lane is a group the server knows, not a group of the rows the browser
  // happens to hold. The plan below holds more projects than one page of the
  // records API, and the Design team's projects were all entered last, so a
  // timeline drawn from one page has no Design lane at all. Within the
  // engine's bound a timeline draws every item and no "Showing" line; a lane
  // shows its label and no count (DEC-1761 A1).
  test(
    'APP-PAGES-TIMELINE-028: a timeline holding more records than one page, within the engine bound, draws every lane and every item the database counts, with no line, and a lane header shows its label without a count',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a delivery plan grouped by team, 120 Engineering projects
      // entered first and 6 Design projects entered after them, all in April
      await startServerWithSchema(deliveryPlanLanesApp)
      await executeQuery(DELIVERY_PLAN_INSERT)

      // WHEN: a visitor opens the plan
      await page.goto('/plan')

      // THEN: one lane per team the database holds, the late Design lane included
      const { rows } = await executeQuery(
        'SELECT team, COUNT(*) AS n FROM projects GROUP BY team ORDER BY team'
      )
      const counted = Object.fromEntries(rows.map((row) => [String(row.team), Number(row.n)]))
      expect(counted).toEqual({ Design: 6, Engineering: 120 })
      const lanes = page.locator('[data-testid="timeline-swimlane"]')
      await expect(lanes).toHaveCount(2)
      const designLane = page.locator('[data-timeline-lane="Design"]')
      await expect(designLane).toBeVisible()

      // THEN: every item the database counts is drawn, in its own lane
      await expect(designLane.locator('[data-testid="timeline-bar"]')).toHaveCount(
        Number(counted['Design'])
      )
      await expect(
        page.locator('[data-timeline-lane="Engineering"] [data-testid="timeline-bar"]')
      ).toHaveCount(Number(counted['Engineering']))
      await expect(designLane.getByText('Style guide')).toBeVisible()

      // THEN: a lane header names its team and carries no count
      await expect(designLane.locator(':scope > div').first()).toHaveText('Design')

      // THEN: every item is drawn, so no line says some are not
      await expect(page.getByText(/Showing [\d,]+ of [\d,]+ items/)).toHaveCount(0)
    }
  )

  // A timeline reads its items in start-date order up to a bound the engine sets, and says so past
  // it: a line with the true total, counted by the database, never a silent cut and never the whole
  // table (DEC-1761 A1). The bound's value is the engine's: the portfolio is seeded well past it,
  // and the spec reads the line, never a literal.
  test(
    'APP-PAGES-TIMELINE-029: past the engine bound, a timeline draws every lane, as many bars as its line says, and a line "Showing N of M items" whose M is the database count, with "Narrow the filter to see the rest." only where the page offers a search',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a portfolio of 2,400 projects in three teams, the 40 Research
      // projects all starting after every other project
      await startServerWithSchema(portfolioApp)
      await executeQuery(PORTFOLIO_INSERT)
      const { rows: totalRows } = await executeQuery('SELECT COUNT(*) AS n FROM projects')
      const total = Number(totalRows[0]?.n)
      const { rows: teamRows } = await executeQuery(
        'SELECT DISTINCT team FROM projects ORDER BY team'
      )
      const teams = teamRows.map((row) => String(row.team))
      expect(total).toBe(2400)
      expect(teams).toEqual(['Design', 'Engineering', 'Research'])

      // WHEN: a visitor opens the portfolio, which offers no search
      await page.goto('/portfolio')

      // THEN: one line says how many items are drawn, of the database's total
      const line = page.getByText(/Showing [\d,]+ of [\d,]+ items/)
      await expect(line).toBeVisible()
      const printed = /Showing ([\d,]+) of ([\d,]+) items/.exec((await line.textContent()) ?? '')
      const shown = shownNumber(printed?.[1])
      expect(shownNumber(printed?.[2])).toBe(total)
      expect(shown).toBeGreaterThan(0)
      expect(shown).toBeLessThan(total)

      // THEN: exactly as many bars are drawn as the line says
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(shown)

      // THEN: every lane the database groups is drawn, the Research lane too,
      // with its label, no bar and no count
      await expect(page.locator('[data-testid="timeline-swimlane"]')).toHaveCount(teams.length)
      const researchLane = page.locator('[data-timeline-lane="Research"]')
      await expect(researchLane).toBeVisible()
      await expect(researchLane.locator(':scope > div').first()).toHaveText('Research')
      await expect(researchLane.locator('[data-testid="timeline-bar"]')).toHaveCount(0)

      // THEN: no sentence points at a filter this page does not offer
      await expect(page.getByText('Narrow the filter to see the rest.')).toHaveCount(0)

      // WHEN: the same portfolio is opened on the page with a search box
      await page.goto('/portfolio/search')

      // THEN: the line carries the same total and the sentence pointing at the search
      await expect(page.getByText(/Showing [\d,]+ of [\d,]+ items/)).toContainText(
        `of ${total.toLocaleString('en-US')} items`
      )
      await expect(page.getByText('Narrow the filter to see the rest.')).toBeVisible()
    }
  )

  // A reader who may not read the field a timeline lanes by sees it unlaned:
  // every item, in no lane, and nothing naming a lane. A lane's title, and how
  // many lanes there are, would tell her the values she may not read
  // (DEC-1761 A2).
  test(
    'APP-PAGES-TIMELINE-030: a reader who may not read the field a timeline lanes by sees every item the database counts, in no lane, and nothing on the page names a value of that field',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: 24 renovation jobs by three crews, whose crew only an admin may read
      await startServerWithSchema(crewPlanApp)
      await executeQuery(CREW_JOBS_INSERT)
      const { rows } = await executeQuery('SELECT COUNT(*) AS n FROM jobs')
      const jobs = Number(rows[0]?.n)
      expect(jobs).toBe(24)

      // AND (control): an admin's timeline has one lane per crew
      await createAuthenticatedAdmin({ email: 'rose@crews.example' })
      await page.goto('/jobs')
      await expect(page.locator('[data-testid="timeline-swimlane"]')).toHaveCount(3)
      await expect(page.locator('[data-timeline-lane="Mill crew"]')).toBeVisible()

      // WHEN: a member, who may not read which crew works a job, opens it
      await signOut()
      await createAuthenticatedMember({ email: 'yann@crews.example' })
      await page.goto('/jobs')

      // THEN: every job is drawn
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(jobs)
      await expect(page.getByText('Kitchen refit 24')).toBeVisible()

      // THEN: in no lane, and nothing names a crew
      await expect(page.locator('[data-testid="timeline-swimlane"]')).toHaveCount(0)
      const content = await page.content()
      for (const crew of ['Harbour crew', 'Mill crew', 'Quarry crew']) {
        expect(content).not.toContain(crew)
      }
    }
  )

  // A job with no start date has no place on a time axis. The timeline reads,
  // counts and lanes only the items it can draw, so its line never reports as
  // missing an item it could not have drawn (DEC-1761 A2).
  test(
    'APP-PAGES-TIMELINE-031: a timeline counts only the records that have a start date: within the bound it draws every one and no line, past it the line total is the database count of dated records',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a site plan of 30 scheduled jobs and 4 not yet scheduled
      await startServerWithSchema(unscheduledApp)
      await executeQuery(
        `INSERT INTO site_jobs (name, "start_date", "end_date") VALUES ${[
          ...Array.from(
            { length: 30 },
            (_, i) =>
              `('Roof inspection ${i + 1}', '2026-06-${String(i + 1).padStart(2, '0')}', '2026-06-${String(i + 1).padStart(2, '0')}')`
          ),
          "('Gutter quote', NULL, NULL)",
          "('Skylight survey', NULL, NULL)",
          "('Chimney sweep', NULL, NULL)",
          "('Insulation check', NULL, NULL)",
        ].join(', ')}`
      )
      const { rows: siteRows } = await executeQuery(
        'SELECT COUNT("start_date") AS dated, COUNT(*) AS n FROM site_jobs'
      )
      expect(Number(siteRows[0]?.dated)).toBe(30)
      expect(Number(siteRows[0]?.n)).toBe(34)

      // WHEN: the site manager opens the site plan
      await page.goto('/site')

      // THEN: every scheduled job is drawn, and no line says some are missing
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(30)
      await expect(page.getByText(/Showing [\d,]+ of [\d,]+ items/)).toHaveCount(0)

      // GIVEN: the 2,400 project portfolio, and 7 projects not yet scheduled
      await executeQuery(PORTFOLIO_INSERT)
      await executeQuery(
        `INSERT INTO projects (name, team) VALUES ${Array.from(
          { length: 7 },
          (_, i) => `('Unscheduled bid ${i + 1}', 'Research')`
        ).join(', ')}`
      )
      const { rows: portfolioRows } = await executeQuery(
        'SELECT COUNT("start_date") AS dated FROM projects'
      )
      const dated = Number(portfolioRows[0]?.dated)
      expect(dated).toBe(2400)

      // WHEN: a visitor opens the portfolio
      await page.goto('/portfolio')

      // THEN: the line's total is the number of projects that have a start date
      const line = page.getByText(/Showing [\d,]+ of [\d,]+ items/)
      await expect(line).toBeVisible()
      const printed = /Showing ([\d,]+) of ([\d,]+) items/.exec((await line.textContent()) ?? '')
      expect(shownNumber(printed?.[2])).toBe(dated)
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(
        shownNumber(printed?.[1])
      )
    }
  )

  // A lane field with open values can hold thousands of values. The timeline
  // draws the engine's first lanes in the field's list order (case ignored, as
  // a list sorts text) and says how many there are, as a board does with its
  // columns; the bound's value is the engine's (DEC-1761 A2).
  test.fixme(
    'APP-PAGES-TIMELINE-032: a timeline laned by a field with open values draws its first lanes in the order a list sorts that field, ignoring case, and past the engine lane bound a line "Showing N of M lanes" whose M is the database count of distinct values',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: 80 technicians, one June visit each, their names in mixed case
      await startServerWithSchema(technicianPlanApp)
      await executeQuery(
        `INSERT INTO visits (name, "start_date", "end_date", technician) VALUES ${TECHNICIANS.map(
          (technician, i) =>
            `('Boiler service ${i + 1}', '2026-06-${String((i % 28) + 1).padStart(2, '0')}', '2026-06-${String((i % 28) + 1).padStart(2, '0')}', '${technician}')`
        ).join(', ')}`
      )
      const { rows } = await executeQuery('SELECT COUNT(DISTINCT technician) AS n FROM visits')
      expect(Number(rows[0]?.n)).toBe(80)

      // WHEN: the dispatcher opens the plan
      await page.goto('/visits')

      // THEN: a line says how many lanes are drawn, of the database's 80
      const line = page.getByText(/Showing [\d,]+ of [\d,]+ lanes/)
      await expect(line).toBeVisible()
      const printed = /Showing ([\d,]+) of ([\d,]+) lanes/.exec((await line.textContent()) ?? '')
      const shown = shownNumber(printed?.[1])
      expect(shownNumber(printed?.[2])).toBe(80)
      expect(shown).toBeGreaterThan(0)
      expect(shown).toBeLessThan(80)

      // THEN: the lanes drawn are the first technicians in list order, case ignored
      const listOrder = [...TECHNICIANS].sort((a, b) =>
        a.toLowerCase() === b.toLowerCase()
          ? a < b
            ? -1
            : 1
          : a.toLowerCase() < b.toLowerCase()
            ? -1
            : 1
      )
      const drawn = await page
        .locator('[data-testid="timeline-swimlane"]')
        .evaluateAll((lanes) => lanes.map((lane) => lane.getAttribute('data-timeline-lane')))
      expect(drawn).toEqual(listOrder.slice(0, shown))
    }
  )

  // A lane the server counts but whose items all fall past the bound is still
  // drawn, titled as it would be if it held items: over a relationship, the
  // linked record's label, never its stored key (DEC-1761 A2).
  test(
    'APP-PAGES-TIMELINE-033: past the engine bound, a lane over a relationship whose items all fall past the bound is titled with the linked record label, as a lane holding items is, never with its stored key',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two clients with 1,200 projects through 2026, and Nordwind
      // Logistics, whose 30 projects all start in 2027
      await startServerWithSchema(clientPortfolioApp)
      await executeQuery(
        "INSERT INTO clients (name) VALUES ('Halden Foods'), ('Brightwater Clinics'), ('Nordwind Logistics')"
      )
      const { rows: clientRows } = await executeQuery('SELECT id, name FROM clients ORDER BY id')
      const idOf = (name: string) => String(clientRows.find((row) => String(row.name) === name)?.id)
      await executeQuery(
        `INSERT INTO projects (name, "start_date", "end_date", client) VALUES ${[
          ...Array.from({ length: 1200 }, (_, i) =>
            portfolioProject(
              `Store rollout ${i + 1}`,
              i % 330,
              4,
              i % 2 === 0 ? idOf('Halden Foods') : idOf('Brightwater Clinics')
            ).replace(/'(\d+)'\)$/, '$1)')
          ),
          ...Array.from({ length: 30 }, (_, i) =>
            portfolioProject(
              `Depot audit ${i + 1}`,
              400 + i,
              6,
              idOf('Nordwind Logistics')
            ).replace(/'(\d+)'\)$/, '$1)')
          ),
        ].join(', ')}`
      )

      // WHEN: the account manager opens the portfolio
      await page.goto('/clients/portfolio')

      // THEN: past the bound, a lane is drawn for each client, Nordwind's with no bar
      await expect(page.getByText(/Showing [\d,]+ of 1,230 items/)).toBeVisible()
      const lanes = page.locator('[data-testid="timeline-swimlane"]')
      await expect(lanes).toHaveCount(3)

      // AND (control): a lane holding items is titled with its client's name
      await expect(lanes.filter({ hasText: 'Store rollout' }).first()).toContainText(
        /Halden Foods|Brightwater Clinics/
      )

      // THEN: the lane with no item is titled Nordwind Logistics, not its key
      const empty = lanes.filter({ hasNot: page.locator('[data-testid="timeline-bar"]') })
      await expect(empty).toHaveCount(1)
      await expect(empty.locator(':scope > div').first()).toHaveText('Nordwind Logistics')
    }
  )

  test(
    'APP-PAGES-TIMELINE-005: colorField colors bars based on field value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A timeline with colorField: 'status' configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'projects',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'start_date', type: 'date' },
              { name: 'end_date', type: 'date' },
              {
                name: 'status',
                type: 'status',
                options: [
                  { value: 'planned', color: '#94A3B8' },
                  { value: 'active', color: '#3B82F6' },
                  { value: 'completed', color: '#22C55E' },
                ],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'project-timeline',
            path: '/projects/timeline',
            meta: { lang: 'en-US', title: 'Timeline', description: 'Project timeline' },
            components: [
              {
                type: 'timeline',
                dataSource: { table: 'projects' },
                props: {
                  startField: 'start_date',
                  endField: 'end_date',
                  labelField: 'name',
                  colorField: 'status',
                },
              },
            ],
          },
        ],
      })

      await executeQuery([
        "INSERT INTO projects (name, \"start_date\", \"end_date\", status) VALUES ('Infrastructure Setup', '2026-04-01', '2026-04-10', 'completed')",
        "INSERT INTO projects (name, \"start_date\", \"end_date\", status) VALUES ('Feature Development', '2026-04-11', '2026-04-25', 'active')",
        "INSERT INTO projects (name, \"start_date\", \"end_date\", status) VALUES ('Launch Preparation', '2026-04-20', '2026-04-30', 'planned')",
      ])

      // WHEN: Navigating to the timeline page
      await page.goto('/projects/timeline')

      // THEN: Each bar is colored based on its status field value
      const bars = page.locator('[data-testid="timeline-bar"]')
      await expect(bars).toHaveCount(3)
      // Bars should have distinct colors reflecting their status
      const completedBar = bars.filter({ hasText: 'Infrastructure Setup' })
      const activeBar = bars.filter({ hasText: 'Feature Development' })
      const plannedBar = bars.filter({ hasText: 'Launch Preparation' })
      await expect(completedBar).toHaveAttribute('data-color-status', 'completed')
      await expect(activeBar).toHaveAttribute('data-color-status', 'active')
      await expect(plannedBar).toHaveAttribute('data-color-status', 'planned')
    }
  )

  // ==========================================================================
  // GANTT AFFORDANCES — the today rule, dependency connectors, resize handles
  //
  // A timeline shows where today is, which task waits on which, and lets a reader who may write
  // change a bar's length.
  //
  // Like every other timeline mapping (`startField`, `groupBy`, …), `showToday` (default TRUE),
  // `showDependencies`, `dependencyField` and `resizable` are authored in the OPEN `props` record.
  // The today rule is a line with a `Today` tag at the axis; a dependency is a connector between
  // two bars; a resizable bar has a handle at each end.
  //
  // The two READ-ONLY affordances come first. Resize needs a write path, and has its own contract
  // below.
  // ==========================================================================

  /**
   * A window that straddles the current date, so the today rule has somewhere to land. Computed
   * rather than hard-coded: a fixed 2026 window drifts out of range, where no marker is drawn, and
   * the criterion would then fail on a correct timeline.
   *
   * UTC and a ±20 day span, so no timezone offset can move a boundary across it.
   */
  const DAY_MS = 24 * 60 * 60 * 1000
  const isoDay = (offsetDays: number): string =>
    new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10)

  const straddlingApp = {
    name: 'timeline-today-app',
    tables: [
      {
        name: 'phases',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'start_date', type: 'date' },
          { name: 'end_date', type: 'date' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'phase-timeline',
        path: '/phases/timeline',
        meta: { lang: 'en-US', title: 'Phases', description: 'Delivery phases' },
        components: [
          {
            type: 'timeline',
            dataSource: { table: 'phases' },
            props: { startField: 'start_date', endField: 'end_date', labelField: 'name' },
          },
        ],
      },
      {
        // The same data with the marker explicitly switched off — the control
        // that keeps the positive assertion from passing on a rule that is
        // always drawn.
        name: 'phase-timeline-plain',
        path: '/phases/timeline-plain',
        meta: { lang: 'en-US', title: 'Phases', description: 'Delivery phases' },
        components: [
          {
            type: 'timeline',
            dataSource: { table: 'phases' },
            props: {
              startField: 'start_date',
              endField: 'end_date',
              labelField: 'name',
              showToday: false,
            },
          },
        ],
      },
    ],
  } as const

  const STRADDLING_ROWS = [
    `INSERT INTO phases (name, "start_date", "end_date") VALUES ('Site survey', '${isoDay(-20)}', '${isoDay(-5)}')`,
    `INSERT INTO phases (name, "start_date", "end_date") VALUES ('Cabling', '${isoDay(-2)}', '${isoDay(20)}')`,
  ]

  test(
    'APP-PAGES-TIMELINE-006: a today marker is drawn on the axis by default, and showToday: false removes it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two phases whose combined span straddles the current date, on a
      // timeline that declares nothing about the marker — `showToday` defaults
      // to true, so "nothing declared" is the shape most authors will have.
      await startServerWithSchema(straddlingApp)
      await executeQuery(STRADDLING_ROWS)

      // WHEN: the timeline renders
      await page.goto('/phases/timeline')
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()

      // THEN: a today marker is drawn.
      const marker = page.locator('[data-timeline-today]')
      await expect(marker).toHaveCount(1)
      await expect(marker).toBeVisible()

      // AND: it lands INSIDE the plotted span rather than at an edge. A rule
      // pinned to 0% or 100% would satisfy a presence check while telling the
      // reader nothing true about where today is; the seeded window puts today
      // roughly halfway, so the marker must be clear of both ends.
      const shell = page.locator('[data-component="data-timeline"]')
      const markerBox = await marker.boundingBox()
      const shellBox = await shell.boundingBox()
      if (!markerBox || !shellBox) throw new Error('today marker or timeline has no layout box')
      const position = (markerBox.x + markerBox.width / 2 - shellBox.x) / shellBox.width
      expect(position, 'the today marker is pinned to the left edge').toBeGreaterThan(0.1)
      expect(position, 'the today marker is pinned to the right edge').toBeLessThan(0.95)

      // AND: the same data with `showToday: false` draws no marker at all.
      await page.goto('/phases/timeline-plain')
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
      await expect(page.locator('[data-timeline-today]')).toHaveCount(0)
    }
  )

  const dependencyApp = {
    name: 'timeline-dependencies-app',
    tables: [
      {
        name: 'phases',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'start_date', type: 'date' },
          { name: 'end_date', type: 'date' },
          // The predecessor reference. `DataTimelineSchema` documents
          // `dependencyField` as "an array of predecessor record IDs"; a plain
          // text field holding one id is the single-predecessor case of that
          // shape, and is what an author reaches for first.
          { name: 'depends_on', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'phase-dependencies',
        path: '/phases/dependencies',
        meta: { lang: 'en-US', title: 'Phases', description: 'Delivery phases' },
        components: [
          {
            type: 'timeline',
            dataSource: { table: 'phases' },
            props: {
              startField: 'start_date',
              endField: 'end_date',
              labelField: 'name',
              showDependencies: true,
              dependencyField: 'depends_on',
            },
          },
        ],
      },
    ],
  } as const

  const DEPENDENCY_ROWS = [
    `INSERT INTO phases (name, "start_date", "end_date") VALUES ('Site survey', '2026-04-01', '2026-04-10')`,
    `INSERT INTO phases (name, "start_date", "end_date") VALUES ('Cabling', '2026-04-14', '2026-04-24')`,
    `INSERT INTO phases (name, "start_date", "end_date") VALUES ('Handover', '2026-04-26', '2026-04-30')`,
    `UPDATE phases SET "depends_on" = CAST((SELECT id FROM phases WHERE name = 'Site survey') AS TEXT) WHERE name = 'Cabling'`,
  ]

  test(
    'APP-PAGES-TIMELINE-007: showDependencies draws a connector from each record to its predecessor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three phases, of which exactly ONE names a predecessor. Cabling
      // follows Site survey; Handover names nobody. One link and two unlinked
      // bars is the smallest fixture that can tell "draws the declared
      // dependency" apart from "draws a connector between every adjacent pair".
      await startServerWithSchema(dependencyApp)
      await executeQuery(DEPENDENCY_ROWS)

      // WHEN: the timeline renders
      await page.goto('/phases/dependencies')
      await expect(page.locator('[data-testid="timeline-bar"]').first()).toBeVisible()

      // THEN: exactly one connector is drawn — the one the data declares.
      const connectors = page.locator('[data-timeline-dependency]')
      await expect(connectors).toHaveCount(1)
      await expect(connectors.first()).toBeVisible()

      // AND: it names both ends, so a reader can tell WHICH pair it links
      // rather than only that some connector exists.
      const surveyId = await page
        .locator('[data-testid="timeline-bar"]')
        .filter({ hasText: 'Site survey' })
        .getAttribute('data-timeline-item')
      const cablingId = await page
        .locator('[data-testid="timeline-bar"]')
        .filter({ hasText: 'Cabling' })
        .getAttribute('data-timeline-item')
      expect(surveyId, 'the Site survey bar carries no record id').not.toBeNull()
      await expect(connectors.first()).toHaveAttribute(
        'data-timeline-dependency',
        `${String(surveyId)}:${String(cablingId)}`
      )
    }
  )

  // ── Resize ──────────────────────────────────────────────────────────────
  //
  // Resize is a WRITE, not markup: a dragged handle commits a new date through
  // the records API. The contract:
  //
  //   - SNAP: a released handle commits a whole number of days — the nearest
  //     day boundary to where it was dropped — and the bar repaints at that
  //     day, so what the reader sees on release is what was saved.
  //   - CLAMP: an end handle never crosses its bar's start (nor a start handle
  //     its end); the shortest bar is one day.
  //   - PERMISSION: handles are drawn only for a reader the table lets update
  //     AND whose role may write the dragged date field. Everyone else reads
  //     the same bars with no handle, and a system-source timeline never has
  //     one (`APP-PAGES-TIMELINE-SYSTEM-006`).

  test(
    'APP-PAGES-TIMELINE-008: a writer drags a bar end handle and the new end snaps to a whole day and is saved',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a plan of one phase, 1 → 10 April, and an admin — a reader the
      // table lets update
      await startServerWithSchema(resizableApp)
      await executeQuery(seedPhases)
      await createAuthenticatedAdmin({ email: 'planner@delivery.example' })

      // WHEN: she opens the plan
      await page.goto('/phases/resize')
      const bar = page.locator('[data-testid="timeline-bar"]').first()
      await expect(bar).toBeVisible()

      // THEN: the bar carries one handle at each end
      await expect(bar.locator('[data-timeline-resize-handle="start"]')).toHaveCount(1)
      const endHandle = bar.locator('[data-timeline-resize-handle="end"]')
      await expect(endHandle).toHaveCount(1)

      // WHEN: she drags the end handle 3.4 days to the right and releases
      const perDay = await pixelsPerDay(page)
      const handleBox = await endHandle.boundingBox()
      if (!handleBox) throw new Error('the end handle has no layout box')
      const y = handleBox.y + handleBox.height / 2
      await page.mouse.move(handleBox.x + handleBox.width / 2, y)
      await page.mouse.down()
      await page.mouse.move(handleBox.x + handleBox.width / 2 + perDay * 3.4, y, { steps: 12 })
      await page.mouse.up()

      // THEN: the new end is saved as the nearest whole day — 13 April, not a
      // fraction of the 14th — and the start is untouched
      await expect
        .poll(async () => {
          const reread = await page.request.get('/api/tables/phases/records')
          const body = (await reread.json()) as {
            records: readonly { fields: Record<string, unknown> }[]
          }
          return body.records[0]?.fields
        })
        .toMatchObject({ start_date: '2026-04-01', end_date: '2026-04-13' })

      // AND: the bar painted on release is the bar the saved record draws — the
      // snapped day, not wherever the pointer stopped
      const painted = await bar.boundingBox()
      await page.reload()
      const reloaded = await page.locator('[data-testid="timeline-bar"]').first().boundingBox()
      if (!painted || !reloaded) throw new Error('the bar has no layout box')
      expect(Math.abs(painted.width - reloaded.width)).toBeLessThan(2)
    }
  )

  test(
    'APP-PAGES-TIMELINE-016: a reader the table does not let update sees no resize handle and cannot change the dates',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same plan, opened by a member — she may read the phases but
      // not update them
      await startServerWithSchema(resizableApp)
      await executeQuery(seedPhases)
      await createAuthenticatedMember({ email: 'observer@delivery.example' })

      // WHEN: she opens the plan
      await page.goto('/phases/resize')
      const bar = page.locator('[data-testid="timeline-bar"]').first()

      // THEN: the bar is drawn — the POSITIVE CONTROL that the timeline read
      // succeeded, so the absence below is about the handles, not the bar
      await expect(bar).toBeVisible()
      await expect(bar).toContainText('Site survey')

      // ...and it carries no resize handle at either end
      await expect(bar.locator('[data-timeline-resize-handle]')).toHaveCount(0)

      // AND: dragging the bar's trailing edge changes nothing that is saved
      const box = await bar.boundingBox()
      if (!box) throw new Error('the timeline bar has no layout box')
      const y = box.y + box.height / 2
      await page.mouse.move(box.x + box.width - 2, y)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width + 120, y, { steps: 10 })
      await page.mouse.up()
      const reread = await page.request.get('/api/tables/phases/records')
      const body = (await reread.json()) as {
        records: readonly { fields: Record<string, unknown> }[]
      }
      expect(body.records[0]?.fields).toMatchObject({
        start_date: '2026-04-01',
        end_date: '2026-04-10',
      })
    }
  )

  test(
    'APP-PAGES-TIMELINE-020: a timeline over a table with date dependencies draws one connector per predecessor link, with no dependencyField',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the renovation tasks, linked through their date dependencies, and Ines, an admin
      await startServerWithSchema(planApp)
      await executeQuery(PLAN_ROWS)
      await createAuthenticatedAdmin({ email: 'ines@renovation.example' })

      // WHEN: she opens the task timeline, which names no dependencyField
      await page.goto('/plan/tasks')
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(6)

      // THEN: one connector is drawn per link, from the predecessor to the task that follows it
      expect(await connectorPairs(page)).toEqual(['10:11', '10:12', '10:14', '12:13', '14:15'])
    }
  )

  test(
    'APP-PAGES-TIMELINE-021: a predecessor the reader may not read draws no connector and shows no label or date, while the link keeps its key on the record that names it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Theo, a member, whom a row rule keeps from the vendor crane booking
      await startServerWithSchema(planApp)
      await executeQuery(PLAN_ROWS)
      await createAuthenticatedMember({ email: 'theo@renovation.example' })

      // WHEN: he opens the task timeline
      await page.goto('/plan/tasks')
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(5)

      // THEN (control): the links between tasks he reads are drawn
      expect(await connectorPairs(page)).toEqual(['10:11', '10:12', '12:13'])

      // AND: Inspection is drawn, with no connector from its hidden predecessor
      await expect(
        page.locator('[data-testid="timeline-bar"]').filter({ hasText: 'Inspection' })
      ).toBeVisible()
      await expect(page.locator('[data-timeline-item="14"]')).toHaveCount(0)

      // AND: the crane booking's label and dates are nowhere in his page, and no connector names it
      const html = await page.content()
      expect(html).not.toContain('Vendor crane booking')
      expect(html).not.toContain('"14:15"')
      expect(html).not.toContain('data-timeline-dependency="14:')

      // WHEN: he reads the tasks through the records API
      const response = await page.request.get('/api/tables/tasks/records')
      expect(response.status()).toBe(200)
      const list = (await response.json()) as {
        records: { id: string; fields: Record<string, unknown> }[]
      }

      // THEN (control): Inspection is listed, and its link keeps the key it stores,
      // the documented rule for a link to a single record
      const inspection = list.records.find((record) => record.id === '15')
      expect(inspection?.fields.blocked_by).toBe('14')

      // AND: the crane booking itself is not listed, and its label and dates are in no answer
      expect(list.records.map((record) => record.id)).not.toContain('14')
      const body = JSON.stringify(list)
      expect(body).not.toContain('Vendor crane booking')
      expect(body).not.toContain('2026-03-25')
    }
  )

  test(
    'APP-PAGES-TIMELINE-022: with milestones, a record starting and ending on one day, or ending with no start, is drawn as a diamond on its end date, and without the key nothing changes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a one-day kick-off, an eighteen-day build and a go-live with an end and no start
      await startServerWithSchema(planApp)
      await executeQuery(PLAN_ROWS)
      await createAuthenticatedMember({ email: 'theo@renovation.example' })

      // WHEN: Theo opens the milestones timeline
      await page.goto('/plan/milestones')
      await expect(page.locator('[data-timeline-item="21"]')).toBeVisible()

      // THEN: the kick-off and the go-live are milestones, never bars
      for (const id of ['20', '22']) {
        const item = page.locator(`[data-timeline-item="${id}"]`)
        await expect(item).toHaveAttribute('data-timeline-milestone', 'true')
        await expect(item).toHaveAttribute('data-slot', 'timeline-milestone')
      }
      await expect(page.locator('[data-timeline-milestone]')).toHaveCount(2)
      await expect(
        page.locator('[data-timeline-milestone]').filter({ hasText: 'Go-live' })
      ).toBeVisible()

      // AND: the build stays a bar
      await expect(page.locator('[data-timeline-item="21"]')).toHaveAttribute(
        'data-slot',
        'timeline-bar'
      )

      // AND: the go-live sits right of the build, on its end date
      const build = await page.locator('[data-timeline-item="21"]').boundingBox()
      const goLive = await page.locator('[data-timeline-item="22"]').boundingBox()
      expect(goLive?.x ?? -Infinity).toBeGreaterThan(
        (build?.x ?? Infinity) + (build?.width ?? 0) - 1
      )

      // WHEN (control): he opens the same phases without milestones
      await page.goto('/plan/phases')
      await expect(page.locator('[data-timeline-item="21"]')).toBeVisible()

      // THEN: no milestone is drawn, the kick-off is a one-day bar and the go-live is left out
      await expect(page.locator('[data-timeline-milestone]')).toHaveCount(0)
      await expect(page.locator('[data-timeline-item="20"]')).toHaveAttribute(
        'data-slot',
        'timeline-bar'
      )
      await expect(page.locator('[data-timeline-item="22"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-TIMELINE-023: the critical path marks the chain from the record ending last back through each predecessor ending latest, over the records the reader sees',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: Inspection ends last and follows the crane booking, which follows the survey;
      // the structural design and the permits end earlier
      await startServerWithSchema(planApp)
      await executeQuery(PLAN_ROWS)
      await createAuthenticatedAdmin({ email: 'ines@renovation.example' })

      // WHEN: Ines, an admin, opens the task timeline
      await page.goto('/plan/tasks')
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(6)

      // THEN: the survey, the crane booking and the inspection are on the critical path
      expect(await criticalMarks(page, 'data-timeline-item')).toEqual(['10', '14', '15'])
      expect(await criticalMarks(page, 'data-timeline-dependency')).toEqual(['10:14', '14:15'])

      // AND: the structural design and the permits are not
      for (const id of ['11', '12', '13']) {
        await expect(page.locator(`[data-timeline-item="${id}"]`)).not.toHaveAttribute(
          'data-timeline-critical',
          'true'
        )
      }

      // WHEN: Theo, a member who may not read the crane booking, opens it
      await page.context().clearCookies()
      await createAuthenticatedMember({ email: 'theo@renovation.example' })
      await page.goto('/plan/tasks')
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(5)

      // THEN: his path is the inspection alone: it has no predecessor he sees
      expect(await criticalMarks(page, 'data-timeline-item')).toEqual(['15'])
      expect(await criticalMarks(page, 'data-timeline-dependency')).toEqual([])
    }
  )

  test(
    'APP-PAGES-TIMELINE-024: a summary draws one value per period of the zoom for each lane and for the whole timeline, and a period no record overlaps is an empty cell',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: Ada's survey (5) in March and design (8) across March and April, and
      // Bo's build (13) in April
      await startServerWithSchema(planApp)
      await executeQuery(PLAN_ROWS)
      await createAuthenticatedAdmin({ email: 'ines@renovation.example' })

      // WHEN: Ines opens the estimates timeline, which sums the estimate per month
      await page.goto('/plan/jobs-sum')
      const total = page.locator('[data-timeline-summary="timeline"]')
      await expect(total).toBeVisible()

      // THEN: the whole timeline sums 13 in March and 21 in April
      expect(await summaryRow(total)).toEqual({ '2026-03-01': '13', '2026-04-01': '21' })

      // AND: each lane sums its own records, Bo's March left empty
      const lane = (owner: string) =>
        page.locator(`[data-timeline-lane="${owner}"] [data-timeline-summary="lane"]`)
      expect(await summaryRow(lane('Ada'))).toEqual({ '2026-03-01': '13', '2026-04-01': '8' })
      expect(await summaryRow(lane('Bo'))).toEqual({ '2026-03-01': '', '2026-04-01': '13' })

      // WHEN: she opens the jobs timeline, which counts the jobs running per month
      await page.goto('/plan/jobs-count')
      await expect(page.locator('[data-timeline-summary="timeline"]')).toBeVisible()

      // THEN: two jobs run in March and two in April, one of each lane in April
      expect(await summaryRow(page.locator('[data-timeline-summary="timeline"]'))).toEqual({
        '2026-03-01': '2',
        '2026-04-01': '2',
      })
      expect(await summaryRow(lane('Ada'))).toEqual({ '2026-03-01': '2', '2026-04-01': '1' })
      expect(await summaryRow(lane('Bo'))).toEqual({ '2026-03-01': '', '2026-04-01': '1' })
    }
  )

  test(
    'APP-PAGES-TIMELINE-025: a utilization summary gives each lane the share of its capacity its records take in each period, marked over, high or ok, and unavailable without capacity',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: one week of bookings at 8 hours of capacity a day: Ada takes 60 hours,
      // Dee 42, Bo 28, and Cy has no capacity
      await startServerWithSchema(planApp)
      await executeQuery(PLAN_ROWS)
      await createAuthenticatedMember({ email: 'theo@renovation.example' })

      // WHEN: Theo opens the bookings timeline
      await page.goto('/plan/bookings')
      const cell = (owner: string) =>
        page.locator(
          `[data-timeline-lane="${owner}"] [data-timeline-summary="lane"] [data-timeline-summary-cell][data-period="2026-03-02"]`
        )
      await expect(cell('Ada')).toBeVisible()

      // THEN: each lane shows its share of the week, rounded half up, with its level
      const expected = [
        ['Ada', '107%', 'over'],
        ['Dee', '75%', 'high'],
        ['Bo', '50%', 'ok'],
      ] as const
      for (const [owner, share, level] of expected) {
        await expect(cell(owner)).toHaveText(share)
        await expect(cell(owner)).toHaveAttribute('data-utilization', level)
      }

      // AND: Cy, with no capacity, is unavailable and shows no share
      await expect(cell('Cy')).toHaveAttribute('data-utilization', 'unavailable')
      await expect(cell('Cy')).toHaveText('')

      // AND: utilization is drawn per lane only
      await expect(page.locator('[data-timeline-summary="timeline"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-TIMELINE-026: a summary reading a field the reader may not read is not drawn for her, and her page does not name the field, while a count summary is',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the jobs, whose estimate only admins read, and Theo, a member
      await startServerWithSchema(planApp)
      await executeQuery(PLAN_ROWS)
      await createAuthenticatedMember({ email: 'theo@renovation.example' })

      // WHEN (control): he opens the jobs timeline, which counts
      await page.goto('/plan/jobs-count')

      // THEN: the count summary is drawn for him
      await expect(page.locator('[data-timeline-summary="timeline"]')).toBeVisible()

      // WHEN: he opens the estimates timeline, which sums the estimate
      await page.goto('/plan/jobs-sum')
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(3)

      // THEN: no summary is drawn, and his page names no estimate
      await expect(page.locator('[data-timeline-summary]')).toHaveCount(0)
      expect(await page.content()).not.toContain('estimate')
    }
  )

  test(
    'APP-PAGES-TIMELINE-027: a summary missing its field, reading a field that is not a number, a utilization without capacity or lanes, and a critical path without dependencies are refused when the config is read, naming the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      const jobs = { startField: 'starts_on', endField: 'ends_on', groupBy: 'owner' }

      // GIVEN/WHEN: a sum naming no field / THEN: refused
      await expect(
        startServerWithSchema(
          planWithProps('plan-jobs-sum', { ...jobs, summary: { function: 'sum' } })
        )
      ).rejects.toThrow('Page "plan-jobs-sum": a timeline summary of sum needs a field')

      // GIVEN/WHEN: a sum over the title / THEN: refused
      await expect(
        startServerWithSchema(
          planWithProps('plan-jobs-sum', { ...jobs, summary: { function: 'sum', field: 'title' } })
        )
      ).rejects.toThrow(
        'Page "plan-jobs-sum": a timeline summary reads "title", which is not a number field of table "jobs"'
      )

      // GIVEN/WHEN: a utilization with no capacity field / THEN: refused
      await expect(
        startServerWithSchema(
          planWithProps('plan-bookings', {
            ...jobs,
            summary: { function: 'utilization', field: 'hours_per_day' },
          })
        )
      ).rejects.toThrow(
        'Page "plan-bookings": a timeline utilization needs a capacityField and a groupBy'
      )

      // GIVEN/WHEN: a critical path with no dependencies drawn / THEN: refused
      await expect(
        startServerWithSchema(
          planWithProps('plan-tasks', {
            startField: 'starts_on',
            endField: 'ends_on',
            criticalPath: true,
          })
        )
      ).rejects.toThrow('Page "plan-tasks": a timeline\'s criticalPath needs showDependencies')

      // AND (control): the plan as declared boots
      await startServerWithSchema(planApp)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying basic timeline view components work together
  // Generated from 5 @spec tests - covers: bars, points, labels, swimlanes, colors
  // ============================================================================

  test(
    'APP-PAGES-TIMELINE-BASIC-REGRESSION: user can verify full basic timeline view workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      await test.step('Setup: Start server with timeline page and seed data', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'projects',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'start_date', type: 'date' },
                { name: 'end_date', type: 'date' },
                {
                  name: 'team',
                  type: 'single-select',
                  options: ['Engineering', 'Design', 'Marketing'],
                },
                {
                  name: 'status',
                  type: 'status',
                  options: [
                    { value: 'planned', color: '#94A3B8' },
                    { value: 'active', color: '#3B82F6' },
                    { value: 'completed', color: '#22C55E' },
                  ],
                },
                // Carries the predecessor id `-007` links on. Adding the field
                // changes no bar count, so the five original steps are untouched.
                { name: 'depends_on', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'project-timeline',
              path: '/projects/timeline',
              meta: { lang: 'en-US', title: 'Timeline', description: 'Project timeline' },
              components: [
                {
                  type: 'timeline',
                  dataSource: { table: 'projects' },
                  props: {
                    startField: 'start_date',
                    endField: 'end_date',
                    labelField: 'name',
                    groupBy: 'team',
                    colorField: 'status',
                    defaultZoom: 'month',
                    showDependencies: true,
                    dependencyField: 'depends_on',
                  },
                },
              ],
            },
          ],
        })

        await executeQuery([
          "INSERT INTO projects (name, \"start_date\", \"end_date\", team, status) VALUES ('Website Redesign', '2026-04-01', '2026-04-21', 'Design', 'active')",
          "INSERT INTO projects (name, \"start_date\", \"end_date\", team, status) VALUES ('API Migration', '2026-04-07', '2026-04-28', 'Engineering', 'planned')",
          "INSERT INTO projects (name, \"start_date\", \"end_date\", team, status) VALUES ('Sprint Review', '2026-04-15', NULL, 'Engineering', 'completed')",
          "UPDATE projects SET \"depends_on\" = CAST((SELECT id FROM projects WHERE name = 'Website Redesign') AS TEXT) WHERE name = 'API Migration'",
        ])
      })

      await test.step('APP-PAGES-TIMELINE-001: Records render as horizontal bars on time axis', async () => {
        await page.goto('/projects/timeline')
        const bars = page.locator('[data-testid="timeline-bar"]')
        await expect(bars).toHaveCount(2)
        await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
      })

      await test.step('APP-PAGES-TIMELINE-002: Point event renders as diamond marker', async () => {
        const pointMarker = page.locator('[data-testid="timeline-point"]')
        await expect(pointMarker).toHaveCount(1)
      })

      await test.step('APP-PAGES-TIMELINE-003: Label field displays on bars', async () => {
        const bars = page.locator('[data-testid="timeline-bar"]')
        await expect(bars.first()).toContainText('Website Redesign')
      })

      await test.step('APP-PAGES-TIMELINE-004: GroupBy creates swimlanes with headers', async () => {
        // exact: true so the swimlane header for "Design" is not confused with
        // the bar label "Website Redesign" (which contains the substring).
        await expect(page.getByText('Engineering', { exact: true })).toBeVisible()
        await expect(page.getByText('Design', { exact: true })).toBeVisible()
      })

      await test.step('APP-PAGES-TIMELINE-005: ColorField colors bars by status', async () => {
        const activeBar = page
          .locator('[data-testid="timeline-bar"]')
          .filter({ hasText: 'Website Redesign' })
        await expect(activeBar).toHaveAttribute('data-color-status', 'active')
      })

      await test.step('APP-PAGES-TIMELINE-006: a today marker is drawn on the axis by default, and showToday: false removes it', async () => {
        // This fixture plots April 2026, so the current date falls OUTSIDE the
        // drawn span. That is the other half of the criterion: a rule for a date
        // the axis does not cover would be a lie about where today is, so none
        // is drawn. The in-range case needs a window computed at run time and
        // lives in the @spec test.
        await expect(page.locator('[data-timeline-today]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-TIMELINE-007: showDependencies draws a connector from each record to its predecessor', async () => {
        const connectors = page.locator('[data-timeline-dependency]')
        await expect(connectors).toHaveCount(1)
        const fromId = await page
          .locator('[data-testid="timeline-bar"]')
          .filter({ hasText: 'Website Redesign' })
          .getAttribute('data-timeline-item')
        await expect(connectors.first()).toHaveAttribute(
          'data-timeline-dependency',
          new RegExp(`^${String(fromId)}:`)
        )
      })

      // A SECOND boot, because the criterion is a COMPARISON between two zoom
      // settings and the app above declares one page at one zoom. Two pages over
      // the same rows is the smallest shape that can disagree with itself.
      //
      // `projects` is carried forward verbatim and `phases` declared after it:
      // table identity is POSITIONAL, so introducing `phases` at index 0 would
      // read as `projects` renamed with every column dropped, and the migration
      // guard would refuse the boot.
      await test.step('APP-PAGES-TIMELINE-009: the time axis scales to the declared default zoom', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'projects',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'start_date', type: 'date' },
                { name: 'end_date', type: 'date' },
                {
                  name: 'team',
                  type: 'single-select',
                  options: ['Engineering', 'Design', 'Marketing'],
                },
                {
                  name: 'status',
                  type: 'status',
                  options: [
                    { value: 'planned', color: '#94A3B8' },
                    { value: 'active', color: '#3B82F6' },
                    { value: 'completed', color: '#22C55E' },
                  ],
                },
                { name: 'depends_on', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              name: 'phases',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'starts', type: 'datetime' },
                { name: 'ends', type: 'datetime' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: (['day', 'year'] as const).map((zoom, i) => ({
            id: String(i + 1),
            name: `zoom-${zoom}`,
            path: `/zoom-${zoom}`,
            meta: { lang: 'en-US', title: zoom, description: 'Timeline' },
            components: [
              {
                type: 'timeline' as const,
                // Every display binding rides in `props` — a root-level
                // `startField` is an unknown key and is silently dropped.
                props: {
                  'data-testid': 'tl',
                  defaultZoom: zoom,
                  startField: 'starts',
                  endField: 'ends',
                },
                dataSource: { table: 'phases' },
              },
            ],
          })),
        })

        const today = new Date().toISOString().split('T')[0]
        await executeQuery(
          `INSERT INTO phases (title, starts, ends) VALUES ('Build', '${today} 00:00:00', '${today} 23:00:00')`
        )

        const ticks = async (): Promise<number> =>
          page.getByTestId('tl').locator('[data-timeline-tick], [data-axis-tick]').count()

        // Waited on the AXIS, not on `tl`: `data-testid` sits on the SSR
        // placeholder, so the host is visible before the island has fetched, and
        // `.count()` is one-shot. Waiting on the host reads 0 on both pages —
        // equal, which is exactly what this step is looking for.
        await page.goto('/zoom-day')
        await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
        const atDay = await ticks()

        await page.goto('/zoom-year')
        await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
        const atYear = await ticks()

        // An axis with no ticks would make the comparison vacuously equal.
        expect(atDay, 'the timeline drew no axis ticks').toBeGreaterThan(0)
        expect(atDay, 'day and year zoom drew the same axis').not.toBe(atYear)
      })

      // The same two tables again, in the same order, so the reboot is not read
      // as a rename; only the page changes, to a month-zoom French calendar.
      await test.step('APP-PAGES-TIMELINE-010: the time axis labels read in the page language', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              name: 'projects',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'start_date', type: 'date' },
                { name: 'end_date', type: 'date' },
                {
                  name: 'team',
                  type: 'single-select',
                  options: ['Engineering', 'Design', 'Marketing'],
                },
                {
                  name: 'status',
                  type: 'status',
                  options: [
                    { value: 'planned', color: '#94A3B8' },
                    { value: 'active', color: '#3B82F6' },
                    { value: 'completed', color: '#22C55E' },
                  ],
                },
                { name: 'depends_on', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              name: 'phases',
              fields: [
                { name: 'title', type: 'single-line-text' },
                { name: 'starts', type: 'datetime' },
                { name: 'ends', type: 'datetime' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'admissions',
              path: '/admissions',
              meta: {
                lang: 'fr-FR',
                title: 'Admissions',
                description: 'Calendrier des admissions',
              },
              components: [
                {
                  type: 'timeline',
                  props: {
                    'data-testid': 'tl',
                    defaultZoom: 'month',
                    startField: 'starts',
                    endField: 'ends',
                  },
                  dataSource: { table: 'phases' },
                },
              ],
            },
          ],
        })
        await executeQuery(
          "INSERT INTO phases (title, starts, ends) VALUES ('Dépôt des dossiers', '2026-03-02 09:00:00', '2026-03-27 18:00:00')"
        )

        await page.goto('/admissions')
        await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
        const labelled = await page
          .getByTestId('tl')
          .locator('[data-timeline-tick]')
          .evaluateAll((nodes) =>
            nodes.map((node) => {
              const instant = new Date(Number(node.getAttribute('data-timeline-tick')))
              return {
                text: node.textContent ?? '',
                french: instant.toLocaleDateString('fr-FR', { month: 'short' }),
                english: instant.toLocaleDateString('en-US', { month: 'short' }),
              }
            })
          )
        expect(labelled.length, 'the timeline drew no axis ticks').toBeGreaterThan(0)
        for (const tick of labelled) {
          expect(tick.text, `tick "${tick.text}"`).toContain(tick.french)
          expect(tick.text, `tick "${tick.text}"`).not.toContain(tick.english)
        }
      })

      {
        const { timeline, tag } =
          await test.step('APP-PAGES-TIMELINE-TODAY-REGRESSION: a reader finds today on a plan without the tag hiding a task', async () => {
            await startServerWithSchema(deliveryPlanApp, { freshDatabase: true })
            await executeQuery(DELIVERY_PLAN_ROWS)
            await page.goto('/delivery-plan')
            const timeline = page.locator('[data-component="data-timeline"]')
            const tag = timeline.getByText('Today', { exact: true })
            await expect(tag).toBeVisible()

            return { timeline, tag }
          })

        await test.step('APP-PAGES-TIMELINE-011: the Today tag never covers the label of a bar that starts today', async () => {
          const tagBox = await tag.boundingBox()
          const labelBox = await timeline
            .locator('[data-testid="timeline-bar"]')
            .filter({ hasText: 'Assembly kick-off' })
            .getByText('Assembly kick-off', { exact: true })
            .boundingBox()
          if (!tagBox || !labelBox)
            throw new Error('the Today tag or the bar label has no layout box')
          expect(overlaps(tagBox, labelBox)).toBe(false)
        })

        await test.step('APP-PAGES-TIMELINE-012: the Today tag sits in the time axis row, centred on the today rule', async () => {
          const tagBox = await tag.boundingBox()
          const axisBox = await timeline.locator('[data-testid="time-axis"]').boundingBox()
          const ruleBox = await timeline.locator('[data-timeline-today]').boundingBox()
          if (!tagBox || !axisBox || !ruleBox) {
            throw new Error('the Today tag, the time axis or the today rule has no layout box')
          }
          expect(tagBox.y).toBeGreaterThanOrEqual(axisBox.y - 1)
          expect(tagBox.y + tagBox.height).toBeLessThanOrEqual(axisBox.y + axisBox.height + 1)
          expect(
            Math.abs(tagBox.x + tagBox.width / 2 - (ruleBox.x + ruleBox.width / 2))
          ).toBeLessThanOrEqual(2)
        })
      }

      {
        await test.step('APP-PAGES-TIMELINE-GROUPBY-REGRESSION: a reader finds each project lane of a plan by its name', async () => {
          await startServerWithSchema(projectPlanApp, { freshDatabase: true })
          await executeQuery(PROJECT_PLAN_ROWS)
          await page.goto('/plan')
        })

        await test.step('APP-PAGES-TIMELINE-013: lanes named by project', async () => {
          const lanes = page.locator('[data-testid="timeline-swimlane"]')
          await expect(lanes.filter({ hasText: 'Harbor website' })).toHaveCount(1)
          await expect(lanes.filter({ hasText: 'Northwind rollout' })).toHaveCount(1)
        })
      }

      {
        await test.step('APP-PAGES-TIMELINE-PERMISSION-REGRESSION: a timeline shows nothing of a table its visitor may not read', async () => {
          await startServerWithSchema(plansApp, { freshDatabase: true })
          await createAuthenticatedMember({ email: 'omar@plans.example' })
        })

        await test.step('APP-PAGES-TIMELINE-014: a timeline over a table the visitor may not read renders nothing of that table', async () => {
          const html = await (await page.request.get('/plans')).text()
          expect(html.match(/data-island="timeline"/g) ?? []).toHaveLength(1)
          expect(html).not.toContain('layoff_wave_starts_on')
          expect(html).not.toContain('workstream_codename')
        })
      }

      {
        await test.step('APP-PAGES-TIMELINE-HIDDEN-FIELD-REGRESSION: a member reads a deal timeline that names no field she may not read', async () => {
          await startServerWithSchema(timelineHiddenFieldApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, risk_band, close_on, audit_on, amount) VALUES ('Harbor renewal', 'Prospect', 'Escalated to legal', '2026-11-03', '2026-12-01', 48000)"
          )
          await createAuthenticatedMember({
            email: 'theo@pipeline.example',
            password: 'MemberPass123!',
          })
        })

        await test.step('APP-PAGES-TIMELINE-015: a timeline over a readable table carries neither the name nor the options of a field its reader may not read', async () => {
          const memberProps = await timelineIslandPropsOf(page)
          expect(memberProps).toContain('"table":"deals"')
          expect(memberProps).not.toContain('risk_band')
          expect(memberProps).not.toContain('Escalated to legal')
          expect(memberProps).not.toContain('Low exposure')
        })
      }

      {
        await test.step('APP-PAGES-TIMELINE-RESIZE-REGRESSION: a plan of one phase, read by a member, then by an admin', async () => {
          await startServerWithSchema(resizableApp, { freshDatabase: true })
          await executeQuery(seedPhases)
          await createAuthenticatedMember({ email: 'observer@delivery.example' })
        })

        await test.step('APP-PAGES-TIMELINE-016: a reader the table does not let update sees no resize handle', async () => {
          await page.goto('/phases/resize')
          const bar = page.locator('[data-testid="timeline-bar"]').first()
          await expect(bar).toContainText('Site survey')
          await expect(bar.locator('[data-timeline-resize-handle]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-TIMELINE-008: a writer drags a bar end handle and the new end snaps to a whole day and is saved', async () => {
          await createAuthenticatedAdmin({ email: 'planner@delivery.example' })
          await page.goto('/phases/resize')
          const endHandle = page
            .locator('[data-testid="timeline-bar"]')
            .first()
            .locator('[data-timeline-resize-handle="end"]')
          await expect(endHandle).toHaveCount(1)
          const perDay = await pixelsPerDay(page)
          const box = await endHandle.boundingBox()
          if (!box) throw new Error('the end handle has no layout box')
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
          await page.mouse.move(x, y)
          await page.mouse.down()
          await page.mouse.move(x + perDay * 3.4, y, { steps: 12 })
          await page.mouse.up()
          await expect
            .poll(async () => {
              const body = (await (
                await page.request.get('/api/tables/phases/records')
              ).json()) as {
                records: readonly { fields: Record<string, unknown> }[]
              }
              return body.records[0]?.fields
            })
            .toMatchObject({ start_date: '2026-04-01', end_date: '2026-04-13' })
        })
      }

      await test.step('APP-PAGES-TIMELINE-017: the parts carry the shadcn/ui names', async () => {
        await startServerWithSchema(anatomyPlanApp, { freshDatabase: true })
        await executeQuery(ANATOMY_PLAN_ROWS)
        await createAuthenticatedAdmin({ email: 'foreman@workshop.example' })
        await page.goto('/workshop-plan')
        const timeline = page.locator('[data-component="data-timeline"]')
        await expect(timeline.locator('[data-testid="timeline-bar"]')).toHaveCount(3)
        await expect(timeline).toHaveAttribute('data-slot', 'timeline')
        await expect(timeline.locator('[data-slot="timeline-row"]')).toHaveCount(3)
        await expect(timeline.locator('[data-slot="timeline-bar"]')).toHaveCount(3)
        await expect(timeline.locator('[data-testid="time-axis"]')).toHaveAttribute(
          'data-slot',
          'timeline-axis'
        )
        await expect(timeline.locator('[data-timeline-today]')).toHaveAttribute(
          'data-slot',
          'timeline-today'
        )
        await expect(timeline.locator('[data-timeline-resize-handle]').first()).toHaveAttribute(
          'data-slot',
          'timeline-handle'
        )
      })

      await test.step('APP-PAGES-TIMELINE-018: a bar with no colour field is primary, and every label reads against its bar', async () => {
        const bar = page.locator('[data-testid="timeline-bar"]').first()
        await expectTokenBound(bar, 'background-color', TIMELINE_PRIMARY)
        await expectTokenBound(bar, 'color', TIMELINE_PRIMARY_FOREGROUND)
        await expectLegibleOnOwnFill(
          page,
          '[data-component="data-timeline"]',
          'ownFill',
          'the workshop plan'
        )
      })

      await test.step('APP-PAGES-TIMELINE-019: the today rule is primary with a badge over no axis date, the axis is muted', async () => {
        const timeline = page.locator('[data-component="data-timeline"]')
        const rule = timeline.locator('[data-timeline-today]')
        await expectTokenBound(rule, 'background-color', TIMELINE_PRIMARY)
        await expect(rule.getByText('Today', { exact: true })).toHaveAttribute('data-slot', 'badge')
        await expectNoAxisDateUnderTodayBadge(timeline)
        await expectTokenBound(
          timeline.locator('[data-testid="time-axis"]'),
          'color',
          TIMELINE_MUTED_FOREGROUND
        )
      })

      {
        const lane = (owner: string) =>
          page.locator(`[data-timeline-lane="${owner}"] [data-timeline-summary="lane"]`)
        const weekCell = (owner: string) =>
          lane(owner).locator('[data-timeline-summary-cell][data-period="2026-03-02"]')

        await test.step('APP-PAGES-TIMELINE-GANTT-REGRESSION: a renovation plan read by an admin, then by a member a row rule keeps from one task', async () => {
          await startServerWithSchema(planApp, { freshDatabase: true })
          await executeQuery(PLAN_ROWS)
          await createAuthenticatedAdmin({ email: 'ines@renovation.example' })
        })

        await test.step('APP-PAGES-TIMELINE-020: a timeline over a table with date dependencies draws one connector per predecessor link', async () => {
          await page.goto('/plan/tasks')
          await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(6)
          expect(await connectorPairs(page)).toEqual(['10:11', '10:12', '10:14', '12:13', '14:15'])
        })

        await test.step('APP-PAGES-TIMELINE-023: the critical path runs from the record ending last back through each predecessor ending latest', async () => {
          expect(await criticalMarks(page, 'data-timeline-item')).toEqual(['10', '14', '15'])
          expect(await criticalMarks(page, 'data-timeline-dependency')).toEqual(['10:14', '14:15'])
        })

        await test.step('APP-PAGES-TIMELINE-022: a one-day or end-only record is a milestone on its end date, and without the key nothing changes', async () => {
          await page.goto('/plan/milestones')
          await expect(page.locator('[data-timeline-item="21"]')).toHaveAttribute(
            'data-slot',
            'timeline-bar'
          )
          for (const id of ['20', '22']) {
            await expect(page.locator(`[data-timeline-item="${id}"]`)).toHaveAttribute(
              'data-slot',
              'timeline-milestone'
            )
          }
          await page.goto('/plan/phases')
          await expect(page.locator('[data-timeline-item="21"]')).toBeVisible()
          await expect(page.locator('[data-timeline-milestone]')).toHaveCount(0)
          await expect(page.locator('[data-timeline-item="22"]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-TIMELINE-024: a summary draws one value per period for each lane and for the whole timeline', async () => {
          await page.goto('/plan/jobs-sum')
          const total = page.locator('[data-timeline-summary="timeline"]')
          await expect(total).toBeVisible()
          expect(await summaryRow(total)).toEqual({ '2026-03-01': '13', '2026-04-01': '21' })
          expect(await summaryRow(lane('Bo'))).toEqual({ '2026-03-01': '', '2026-04-01': '13' })
        })

        await test.step('APP-PAGES-TIMELINE-021: a predecessor the reader may not read draws no connector and shows no label or date, while the link keeps its key on the record that names it', async () => {
          await page.context().clearCookies()
          await createAuthenticatedMember({ email: 'theo@renovation.example' })
          await page.goto('/plan/tasks')
          await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(5)
          expect(await connectorPairs(page)).toEqual(['10:11', '10:12', '12:13'])
          expect(await criticalMarks(page, 'data-timeline-item')).toEqual(['15'])
          const html = await page.content()
          expect(html).not.toContain('Vendor crane booking')
          expect(html).not.toContain('data-timeline-dependency="14:')
          const listed = (await (await page.request.get('/api/tables/tasks/records')).json()) as {
            records: { id: string; fields: Record<string, unknown> }[]
          }
          expect(listed.records.find((record) => record.id === '15')?.fields.blocked_by).toBe('14')
          expect(JSON.stringify(listed)).not.toContain('Vendor crane booking')
        })

        await test.step('APP-PAGES-TIMELINE-025: a utilization summary gives each lane its share of capacity, with its level', async () => {
          await page.goto('/plan/bookings')
          await expect(weekCell('Ada')).toHaveText('107%')
          await expect(weekCell('Ada')).toHaveAttribute('data-utilization', 'over')
          await expect(weekCell('Dee')).toHaveAttribute('data-utilization', 'high')
          await expect(weekCell('Cy')).toHaveAttribute('data-utilization', 'unavailable')
          await expect(page.locator('[data-timeline-summary="timeline"]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-TIMELINE-026: a summary over a field the member may not read is not drawn, a count is', async () => {
          await page.goto('/plan/jobs-count')
          await expect(page.locator('[data-timeline-summary="timeline"]')).toBeVisible()
          await page.goto('/plan/jobs-sum')
          await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(3)
          await expect(page.locator('[data-timeline-summary]')).toHaveCount(0)
          expect(await page.content()).not.toContain('estimate')
        })

        await test.step('APP-PAGES-TIMELINE-027: a summary without its field or over a non-number, a utilization without capacity, and a critical path without dependencies are refused', async () => {
          const jobs = { startField: 'starts_on', endField: 'ends_on', groupBy: 'owner' }
          await expect(
            startServerWithSchema(
              planWithProps('plan-jobs-sum', { ...jobs, summary: { function: 'sum' } })
            )
          ).rejects.toThrow('Page "plan-jobs-sum": a timeline summary of sum needs a field')
          await expect(
            startServerWithSchema(
              planWithProps('plan-jobs-sum', {
                ...jobs,
                summary: { function: 'sum', field: 'title' },
              })
            )
          ).rejects.toThrow(
            'Page "plan-jobs-sum": a timeline summary reads "title", which is not a number field of table "jobs"'
          )
          await expect(
            startServerWithSchema(
              planWithProps('plan-bookings', {
                ...jobs,
                summary: { function: 'utilization', field: 'hours_per_day' },
              })
            )
          ).rejects.toThrow(
            'Page "plan-bookings": a timeline utilization needs a capacityField and a groupBy'
          )
          await expect(
            startServerWithSchema(
              planWithProps('plan-tasks', {
                startField: 'starts_on',
                endField: 'ends_on',
                criticalPath: true,
              })
            )
          ).rejects.toThrow('Page "plan-tasks": a timeline\'s criticalPath needs showDependencies')
        })
      }

      // ── Story: APP-PAGES-TIMELINE-028, no lane and no item is cut within the bound ──
      {
        await test.step('APP-PAGES-TIMELINE-028: a timeline holding more records than one page, within the engine bound, draws every lane and every item the database counts, with no line, and a lane header shows its label without a count', async () => {
          await startServerWithSchema(deliveryPlanLanesApp, { freshDatabase: true })
          await executeQuery(DELIVERY_PLAN_INSERT)
          await page.goto('/plan')
          const { rows } = await executeQuery(
            'SELECT team, COUNT(*) AS n FROM projects GROUP BY team ORDER BY team'
          )
          const counted = Object.fromEntries(rows.map((row) => [String(row.team), Number(row.n)]))
          expect(counted).toEqual({ Design: 6, Engineering: 120 })
          await expect(page.locator('[data-testid="timeline-swimlane"]')).toHaveCount(2)
          const designLane = page.locator('[data-timeline-lane="Design"]')
          await expect(designLane).toBeVisible()
          await expect(designLane.locator('[data-testid="timeline-bar"]')).toHaveCount(
            Number(counted['Design'])
          )
          await expect(
            page.locator('[data-timeline-lane="Engineering"] [data-testid="timeline-bar"]')
          ).toHaveCount(Number(counted['Engineering']))
          await expect(designLane.getByText('Style guide')).toBeVisible()
          await expect(designLane.locator(':scope > div').first()).toHaveText('Design')
          await expect(page.getByText(/Showing [\d,]+ of [\d,]+ items/)).toHaveCount(0)
        })
      }

      // ── Story: APP-PAGES-TIMELINE-029, past the bound a line says how many are drawn ──
      {
        await test.step('APP-PAGES-TIMELINE-029: past the engine bound, a timeline draws every lane, as many bars as its line says, and a line "Showing N of M items" whose M is the database count, with "Narrow the filter to see the rest." only where the page offers a search', async () => {
          await startServerWithSchema(portfolioApp, { freshDatabase: true })
          await executeQuery(PORTFOLIO_INSERT)
          const { rows: totalRows } = await executeQuery('SELECT COUNT(*) AS n FROM projects')
          const total = Number(totalRows[0]?.n)
          const { rows: teamRows } = await executeQuery(
            'SELECT DISTINCT team FROM projects ORDER BY team'
          )
          const teams = teamRows.map((row) => String(row.team))
          expect(total).toBe(2400)
          expect(teams).toEqual(['Design', 'Engineering', 'Research'])
          await page.goto('/portfolio')
          const line = page.getByText(/Showing [\d,]+ of [\d,]+ items/)
          await expect(line).toBeVisible()
          const printed = /Showing ([\d,]+) of ([\d,]+) items/.exec(
            (await line.textContent()) ?? ''
          )
          const shown = shownNumber(printed?.[1])
          expect(shownNumber(printed?.[2])).toBe(total)
          expect(shown).toBeGreaterThan(0)
          expect(shown).toBeLessThan(total)
          await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(shown)
          await expect(page.locator('[data-testid="timeline-swimlane"]')).toHaveCount(teams.length)
          const researchLane = page.locator('[data-timeline-lane="Research"]')
          await expect(researchLane).toBeVisible()
          await expect(researchLane.locator(':scope > div').first()).toHaveText('Research')
          await expect(researchLane.locator('[data-testid="timeline-bar"]')).toHaveCount(0)
          await expect(page.getByText('Narrow the filter to see the rest.')).toHaveCount(0)
          await page.goto('/portfolio/search')
          await expect(page.getByText(/Showing [\d,]+ of [\d,]+ items/)).toContainText(
            `of ${total.toLocaleString('en-US')} items`
          )
          await expect(page.getByText('Narrow the filter to see the rest.')).toBeVisible()
        })
      }

      // ── Story: APP-PAGES-TIMELINE-030, a lane field the reader may not read leaves her timeline unlaned ──
      {
        await test.step('APP-PAGES-TIMELINE-030: a reader who may not read the field a timeline lanes by sees every item the database counts, in no lane, and nothing on the page names a value of that field', async () => {
          await startServerWithSchema(crewPlanApp, { freshDatabase: true })
          await executeQuery(CREW_JOBS_INSERT)
          const { rows } = await executeQuery('SELECT COUNT(*) AS n FROM jobs')
          const jobs = Number(rows[0]?.n)
          expect(jobs).toBe(24)
          await createAuthenticatedAdmin({ email: 'rose@crews.example' })
          await page.goto('/jobs')
          await expect(page.locator('[data-testid="timeline-swimlane"]')).toHaveCount(3)
          await expect(page.locator('[data-timeline-lane="Mill crew"]')).toBeVisible()
          await signOut()
          await createAuthenticatedMember({ email: 'yann@crews.example' })
          await page.goto('/jobs')
          await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(jobs)
          await expect(page.getByText('Kitchen refit 24')).toBeVisible()
          await expect(page.locator('[data-testid="timeline-swimlane"]')).toHaveCount(0)
          const content = await page.content()
          for (const crew of ['Harbour crew', 'Mill crew', 'Quarry crew']) {
            expect(content).not.toContain(crew)
          }
        })
      }

      // ── Story: APP-PAGES-TIMELINE-031, only the records with a start date are read and counted ──
      {
        await test.step('APP-PAGES-TIMELINE-031: a timeline counts only the records that have a start date: within the bound it draws every one and no line, past it the line total is the database count of dated records', async () => {
          await startServerWithSchema(unscheduledApp, { freshDatabase: true })
          await executeQuery(
            `INSERT INTO site_jobs (name, "start_date", "end_date") VALUES ${[
              ...Array.from(
                { length: 30 },
                (_, i) =>
                  `('Roof inspection ${i + 1}', '2026-06-${String(i + 1).padStart(2, '0')}', '2026-06-${String(i + 1).padStart(2, '0')}')`
              ),
              "('Gutter quote', NULL, NULL)",
              "('Skylight survey', NULL, NULL)",
              "('Chimney sweep', NULL, NULL)",
              "('Insulation check', NULL, NULL)",
            ].join(', ')}`
          )
          await page.goto('/site')
          await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(30)
          await expect(page.getByText(/Showing [\d,]+ of [\d,]+ items/)).toHaveCount(0)
          await executeQuery(PORTFOLIO_INSERT)
          await executeQuery(
            `INSERT INTO projects (name, team) VALUES ${Array.from(
              { length: 7 },
              (_, i) => `('Unscheduled bid ${i + 1}', 'Research')`
            ).join(', ')}`
          )
          const { rows } = await executeQuery('SELECT COUNT("start_date") AS dated FROM projects')
          const dated = Number(rows[0]?.dated)
          expect(dated).toBe(2400)
          await page.goto('/portfolio')
          const line = page.getByText(/Showing [\d,]+ of [\d,]+ items/)
          await expect(line).toBeVisible()
          const printed = /Showing ([\d,]+) of ([\d,]+) items/.exec(
            (await line.textContent()) ?? ''
          )
          expect(shownNumber(printed?.[2])).toBe(dated)
          await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(
            shownNumber(printed?.[1])
          )
        })
      }

      // ── Story: APP-PAGES-TIMELINE-033, a lane over a relationship is titled by the linked record ──
      {
        await test.step('APP-PAGES-TIMELINE-033: past the engine bound, a lane over a relationship whose items all fall past the bound is titled with the linked record label, as a lane holding items is, never with its stored key', async () => {
          await startServerWithSchema(clientPortfolioApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO clients (name) VALUES ('Halden Foods'), ('Brightwater Clinics'), ('Nordwind Logistics')"
          )
          const { rows: clientRows } = await executeQuery(
            'SELECT id, name FROM clients ORDER BY id'
          )
          const idOf = (name: string) =>
            String(clientRows.find((row) => String(row.name) === name)?.id)
          await executeQuery(
            `INSERT INTO projects (name, "start_date", "end_date", client) VALUES ${[
              ...Array.from({ length: 1200 }, (_, i) =>
                portfolioProject(
                  `Store rollout ${i + 1}`,
                  i % 330,
                  4,
                  i % 2 === 0 ? idOf('Halden Foods') : idOf('Brightwater Clinics')
                ).replace(/'(\d+)'\)$/, '$1)')
              ),
              ...Array.from({ length: 30 }, (_, i) =>
                portfolioProject(
                  `Depot audit ${i + 1}`,
                  400 + i,
                  6,
                  idOf('Nordwind Logistics')
                ).replace(/'(\d+)'\)$/, '$1)')
              ),
            ].join(', ')}`
          )
          await page.goto('/clients/portfolio')
          await expect(page.getByText(/Showing [\d,]+ of 1,230 items/)).toBeVisible()
          const lanes = page.locator('[data-testid="timeline-swimlane"]')
          await expect(lanes).toHaveCount(3)
          await expect(lanes.filter({ hasText: 'Store rollout' }).first()).toContainText(
            /Halden Foods|Brightwater Clinics/
          )
          const empty = lanes.filter({ hasNot: page.locator('[data-testid="timeline-bar"]') })
          await expect(empty).toHaveCount(1)
          await expect(empty.locator(':scope > div').first()).toHaveText('Nordwind Logistics')
        })
      }
    }
  )

  /**
   * `defaultZoom` draws the same axis at all five of its values.
   *
   * The key is bounded to five literals and lifted onto the island by the props builder, and the
   * axis reads it.
   *
   * A key that is lifted but never read would look like a wired feature in every search for its
   * name, so the criterion compares two axes.
   *
   * `day` and `year` must produce different axes. A single-value assertion would pass on an axis
   * that ignored the key and happened to look right at one setting.
   */
  test(
    'APP-PAGES-TIMELINE-009: should scale the time axis to the declared default zoom',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same rows drawn twice, at the narrowest and widest zoom
      await startServerWithSchema({
        name: 'timeline-zoom-app',
        tables: [
          {
            name: 'phases',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'starts', type: 'datetime' },
              { name: 'ends', type: 'datetime' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: (['day', 'year'] as const).map((zoom, i) => ({
          id: String(i + 1),
          name: `zoom-${zoom}`,
          path: i === 0 ? '/' : `/${zoom}`,
          meta: { lang: 'en-US', title: zoom, description: 'Timeline' },
          components: [
            {
              type: 'timeline' as const,
              // Every display binding rides in `props`, which is the one thing
              // a timeline does differently from every other record view. A
              // root-level `startField` is an unknown key: silently dropped by
              // the props bag's own rules, and refused by the closed struct.
              props: {
                'data-testid': 'tl',
                defaultZoom: zoom,
                startField: 'starts',
                endField: 'ends',
              },
              dataSource: { table: 'phases' },
            },
          ],
        })),
      })
      const today = new Date().toISOString().split('T')[0]
      await executeQuery(
        `INSERT INTO phases (title, starts, ends) VALUES ('Build', '${today} 00:00:00', '${today} 23:00:00')`
      )

      /** How many ticks the time axis draws. */
      const ticks = async (): Promise<number> =>
        page.getByTestId('tl').locator('[data-timeline-tick], [data-axis-tick]').count()

      // WHEN: the day-zoom page is read.
      //
      // Waited on the AXIS, not on `tl`. `data-testid` sits on the SSR placeholder, so
      // `getByTestId('tl')` is visible before the island has fetched — and `ticks()` ends in
      // `.count()`, which is one-shot and does not retry. Waiting on the host would read 0 on both
      // pages, two equal counts for the wrong reason.
      await page.goto('/')
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
      const atDay = await ticks()

      // AND: the year-zoom page
      await page.goto('/year')
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()
      const atYear = await ticks()

      // THEN: the axis drew something at all — an axis with no ticks would make
      // the comparison below vacuously equal
      expect(atDay, 'the timeline drew no axis ticks').toBeGreaterThan(0)

      // AND: the two zooms disagree. A pair of equal counts is exactly what a key that is lifted
      // and never read produces.
      expect(atDay, 'day and year zoom drew the same axis').not.toBe(atYear)
    }
  )

  /**
   * The axis labels follow the page's language.
   *
   * Every tick carries its own instant in `data-timeline-tick`, so the
   * assertion reads each label against the month name that very instant has
   * in French and in US English — whatever span or step the axis chose. French
   * month abbreviations are lower-case and US ones capitalised, so the two can
   * never be mistaken for each other.
   */
  test(
    'APP-PAGES-TIMELINE-010: the time axis labels read in the page language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a month-zoom timeline of admission phases on a French page
      await startServerWithSchema({
        name: 'timeline-locale-app',
        tables: [
          {
            name: 'phases',
            fields: [
              { name: 'title', type: 'single-line-text' },
              { name: 'starts', type: 'datetime' },
              { name: 'ends', type: 'datetime' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'admissions',
            path: '/',
            meta: { lang: 'fr-FR', title: 'Admissions', description: 'Calendrier des admissions' },
            components: [
              {
                type: 'timeline',
                props: {
                  'data-testid': 'tl',
                  defaultZoom: 'month',
                  startField: 'starts',
                  endField: 'ends',
                },
                dataSource: { table: 'phases' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        "INSERT INTO phases (title, starts, ends) VALUES ('Dépôt des dossiers', '2026-03-02 09:00:00', '2026-03-27 18:00:00')"
      )

      // WHEN: the reader opens the calendar
      await page.goto('/')
      await expect(page.locator('[data-testid="time-axis"]')).toBeVisible()

      // THEN: the axis drew ticks — an empty axis would make every check below
      // vacuous
      const ticks = page.getByTestId('tl').locator('[data-timeline-tick]')
      const labelled = await ticks.evaluateAll((nodes) =>
        nodes.map((node) => {
          const instant = new Date(Number(node.getAttribute('data-timeline-tick')))
          return {
            text: node.textContent ?? '',
            french: instant.toLocaleDateString('fr-FR', { month: 'short' }),
            english: instant.toLocaleDateString('en-US', { month: 'short' }),
          }
        })
      )
      expect(labelled.length, 'the timeline drew no axis ticks').toBeGreaterThan(0)

      // AND: every label names its month in French, never in US English
      for (const tick of labelled) {
        expect(tick.text, `tick "${tick.text}"`).toContain(tick.french)
        expect(tick.text, `tick "${tick.text}"`).not.toContain(tick.english)
      }
    }
  )

  /**
   * APP-PAGES-TIMELINE-011 / -012 — where the Today tag sits.
   *
   * A delivery plan whose first row starts on the run date: the one bar a
   * reader looking for today most wants to read. The rows are sorted by name so
   * that bar is the first row, next to the time axis the tag sits in. The other two
   * tasks put today about a third of the way along the axis, clear of both ends.
   * Every date is computed from the run date, so the plan always straddles it.
   */
  const TODAY_DAY_MS = 24 * 60 * 60 * 1000
  const planDay = (offsetDays: number): string =>
    new Date(Date.now() + offsetDays * TODAY_DAY_MS).toISOString().slice(0, 10)

  const deliveryPlanApp = {
    name: 'timeline-today-tag-app',
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'name', type: 'single-line-text' },
          { name: 'start_date', type: 'date' },
          { name: 'end_date', type: 'date' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'delivery-plan',
        path: '/delivery-plan',
        meta: { lang: 'en-US', title: 'Delivery plan', description: 'Workshop delivery plan' },
        components: [
          {
            type: 'timeline',
            dataSource: { table: 'tasks', sort: [{ field: 'name', direction: 'asc' }] },
            props: { startField: 'start_date', endField: 'end_date', labelField: 'name' },
          },
        ],
      },
    ],
  } as const

  const DELIVERY_PLAN_ROWS = [
    `INSERT INTO tasks (name, "start_date", "end_date") VALUES ('Assembly kick-off', '${planDay(0)}', '${planDay(10)}')`,
    `INSERT INTO tasks (name, "start_date", "end_date") VALUES ('Budget review', '${planDay(-14)}', '${planDay(-4)}')`,
    `INSERT INTO tasks (name, "start_date", "end_date") VALUES ('Commissioning', '${planDay(12)}', '${planDay(28)}')`,
  ]

  type Box = {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  const overlaps = (a: Box, b: Box): boolean =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

  test(
    'APP-PAGES-TIMELINE-011: the Today tag never covers the label of a bar that starts today',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a delivery plan whose first row, Assembly kick-off, starts today
      await startServerWithSchema(deliveryPlanApp)
      await executeQuery(DELIVERY_PLAN_ROWS)

      // WHEN: the reader opens the plan
      await page.goto('/delivery-plan')
      const timeline = page.locator('[data-component="data-timeline"]')
      const tag = timeline.getByText('Today', { exact: true })
      await expect(tag).toBeVisible()
      const kickOffLabel = timeline
        .locator('[data-testid="timeline-bar"]')
        .filter({ hasText: 'Assembly kick-off' })
        .getByText('Assembly kick-off', { exact: true })
      await expect(kickOffLabel).toBeVisible()

      // THEN: the tag and the label of the bar starting today do not overlap
      const tagBox = await tag.boundingBox()
      const labelBox = await kickOffLabel.boundingBox()
      if (!tagBox || !labelBox) throw new Error('the Today tag or the bar label has no layout box')
      expect(overlaps(tagBox, labelBox), 'the Today tag covers the Assembly kick-off label').toBe(
        false
      )

      // AND: it covers no other bar label either
      for (const name of ['Budget review', 'Commissioning']) {
        const box = await timeline.getByText(name, { exact: true }).boundingBox()
        if (!box) throw new Error(`the ${name} label has no layout box`)
        expect(overlaps(tagBox, box), `the Today tag covers the ${name} label`).toBe(false)
      }
    }
  )

  test(
    'APP-PAGES-TIMELINE-012: the Today tag sits in the time axis row, centred on the today rule',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same delivery plan, straddling the run date
      await startServerWithSchema(deliveryPlanApp)
      await executeQuery(DELIVERY_PLAN_ROWS)

      // WHEN: the reader opens the plan
      await page.goto('/delivery-plan')
      const timeline = page.locator('[data-component="data-timeline"]')
      const axis = timeline.locator('[data-testid="time-axis"]')
      const rule = timeline.locator('[data-timeline-today]')
      const tag = timeline.getByText('Today', { exact: true })
      await expect(axis).toBeVisible()
      await expect(tag).toBeVisible()

      const tagBox = await tag.boundingBox()
      const axisBox = await axis.boundingBox()
      const ruleBox = await rule.boundingBox()
      if (!tagBox || !axisBox || !ruleBox) {
        throw new Error('the Today tag, the time axis or the today rule has no layout box')
      }

      // THEN: the tag sits vertically inside the time axis row, where the
      // dates it is one of are written
      expect(tagBox.y, 'the Today tag starts above the time axis').toBeGreaterThanOrEqual(
        axisBox.y - 1
      )
      expect(
        tagBox.y + tagBox.height,
        'the Today tag ends below the time axis'
      ).toBeLessThanOrEqual(axisBox.y + axisBox.height + 1)

      // AND: it still names the rule — centred on it, not parked in a corner
      const tagCentre = tagBox.x + tagBox.width / 2
      const ruleCentre = ruleBox.x + ruleBox.width / 2
      expect(
        Math.abs(tagCentre - ruleCentre),
        'the Today tag drifted off the today rule'
      ).toBeLessThanOrEqual(2)
    }
  )

  // ── A lane grouped by a relationship names the related row (APP-PAGES-TIMELINE-013)
  //
  // A lane header names the related record, never its id: the timeline reads the `_display` label
  // the records API carries for a relationship with a `displayField` (DEC-175), as the grid's group
  // headers do.
  const projectPlanApp = {
    name: 'project-plan',
    tables: [
      {
        name: 'projects',
        permissions: { read: 'all' },
        fields: [{ name: 'name', type: 'single-line-text' }],
      },
      {
        name: 'tasks',
        permissions: { read: 'all' },
        fields: [
          { name: 'title', type: 'single-line-text' },
          { name: 'start_date', type: 'date' },
          { name: 'end_date', type: 'date' },
          {
            name: 'project',
            type: 'relationship',
            relatedTable: 'projects',
            relationType: 'many-to-one',
            displayField: 'name',
          },
        ],
      },
    ],
    pages: [
      {
        name: 'plan',
        path: '/plan',
        meta: { lang: 'en-US', title: 'Plan', description: 'Tasks by project' },
        components: [
          {
            type: 'timeline',
            dataSource: { table: 'tasks' },
            props: {
              startField: 'start_date',
              endField: 'end_date',
              labelField: 'title',
              groupBy: 'project',
            },
          },
        ],
      },
    ],
  } as const

  const PROJECT_PLAN_ROWS = [
    "INSERT INTO projects (name) VALUES ('Harbor website'), ('Northwind rollout')",
    "INSERT INTO tasks (title, start_date, end_date, project) VALUES ('Wireframes', '2026-04-01', '2026-04-10', 1)",
    "INSERT INTO tasks (title, start_date, end_date, project) VALUES ('Data migration', '2026-04-06', '2026-04-20', 2)",
  ]

  test(
    'APP-PAGES-TIMELINE-013: a timeline grouped by a relationship with a display field names each lane by the related row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two tasks in two projects, the plan grouped by project
      await startServerWithSchema(projectPlanApp)
      await executeQuery(PROJECT_PLAN_ROWS)

      // WHEN: the reader opens the plan
      await page.goto('/plan')
      const lanes = page.locator('[data-testid="timeline-swimlane"]')

      // THEN (control): one lane per project
      await expect(lanes).toHaveCount(2)

      // THEN: each lane is headed by its project's name, not its id
      await expect(lanes.filter({ hasText: 'Harbor website' })).toHaveCount(1)
      await expect(lanes.filter({ hasText: 'Northwind rollout' })).toHaveCount(1)
    }
  )

  // ── A timeline over a table its visitor may not read ──────────────────────
  //
  // A timeline mounts an island whose props are written into the page. Over a
  // table the records API refuses its visitor, it must render nothing of that
  // table — as a grid does: no island, no field name. A timeline over
  // a readable table on the same page is the control that the island would
  // otherwise be there.

  test(
    'APP-PAGES-TIMELINE-014: a timeline over a table the visitor may not read renders nothing of that table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a delivery plan every signed-in person may read, and a plan of
      // restructuring workstreams only an admin may read, on one page
      await startServerWithSchema(plansApp)
      await createAuthenticatedMember({ email: 'omar@plans.example' })

      // AND: the records API lists the delivery plan to Omar, a member, and
      // refuses him the restructuring plan
      expect((await page.request.get('/api/tables/deliveries/records')).status()).toBe(200)
      expect((await page.request.get('/api/tables/restructuring/records')).status()).toBe(404)

      // WHEN: Omar opens the plans page
      const html = await (await page.request.get('/plans')).text()

      // THEN: the delivery timeline mounts, its fields in its props
      expect(html.match(/data-island="timeline"/g) ?? []).toHaveLength(1)
      expect(html).toContain('dispatch_on')

      // AND: no field of the restructuring table is named anywhere in the page
      expect(html).not.toContain('layoff_wave_starts_on')
      expect(html).not.toContain('layoff_wave_ends_on')
      expect(html).not.toContain('workstream_codename')
    }
  )

  // ── The timeline on the shadcn/ui anatomy (APP-PAGES-TIMELINE-017 to -019)
  //
  // A workshop plan a foreman may reschedule, straddling the run date so the today rule is drawn,
  // with no colour field: every bar takes the default fill, the primary colour, with its label in
  // the primary foreground. A second page colours the same bars by status in two light hues, to
  // hold every label readable whatever fill it sits on.
  const anatomyPlanApp = {
    name: 'timeline-anatomy-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'jobs',
        permissions: {
          read: ['admin', 'member'],
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'start_date', type: 'date' },
          { id: 3, name: 'end_date', type: 'date' },
          {
            id: 4,
            name: 'status',
            type: 'single-select',
            options: [
              { value: 'Booked', color: '#fde68a' },
              { value: 'Confirmed', color: '#bfdbfe' },
            ],
          },
        ],
      },
    ],
    pages: [
      {
        name: 'workshop-plan',
        path: '/workshop-plan',
        meta: { lang: 'en-US', title: 'Workshop plan', description: 'Jobs in the workshop' },
        access: { require: 'authenticated' },
        components: [
          {
            type: 'timeline',
            dataSource: { table: 'jobs', sort: [{ field: 'name', direction: 'asc' }] },
            props: {
              startField: 'start_date',
              endField: 'end_date',
              labelField: 'name',
              resizable: true,
            },
          },
        ],
      },
      {
        name: 'workshop-plan-by-status',
        path: '/workshop-plan/by-status',
        meta: { lang: 'en-US', title: 'Workshop plan', description: 'Jobs by status' },
        access: { require: 'authenticated' },
        components: [
          {
            type: 'timeline',
            dataSource: { table: 'jobs', sort: [{ field: 'name', direction: 'asc' }] },
            props: {
              startField: 'start_date',
              endField: 'end_date',
              labelField: 'name',
              colorField: 'status',
            },
          },
        ],
      },
    ],
  } as const

  const ANATOMY_PLAN_ROWS = [
    `INSERT INTO jobs (name, "start_date", "end_date", status) VALUES ('Boiler service', '${planDay(-12)}', '${planDay(-3)}', 'Confirmed')`,
    `INSERT INTO jobs (name, "start_date", "end_date", status) VALUES ('Roof repair', '${planDay(-2)}', '${planDay(9)}', 'Booked')`,
    `INSERT INTO jobs (name, "start_date", "end_date", status) VALUES ('Window fitting', '${planDay(11)}', '${planDay(24)}', 'Booked')`,
  ]

  test(
    'APP-PAGES-TIMELINE-017: should name the timeline parts as the shadcn/ui anatomy does, beside the names they already had',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a workshop plan of three jobs straddling today, opened by a
      // foreman the table lets update — so the plan draws rows, bars, the axis,
      // the today rule and the resize handles
      await startServerWithSchema(anatomyPlanApp)
      await executeQuery(ANATOMY_PLAN_ROWS)
      await createAuthenticatedAdmin({ email: 'foreman@workshop.example' })

      // WHEN: he opens the plan
      await page.goto('/workshop-plan')
      const timeline = page.locator('[data-component="data-timeline"]')
      const bars = timeline.locator('[data-testid="timeline-bar"]')
      await expect(bars).toHaveCount(3)

      // THEN: the timeline names itself as the shadcn part
      await expect(timeline).toHaveAttribute('data-slot', 'timeline')

      // AND: each job's track is a timeline row
      await expect(timeline.locator('[data-slot="timeline-row"]')).toHaveCount(3)

      // AND: each bar is a timeline bar beside the test id and item id it had
      for (const index of [0, 1, 2]) {
        await expect(bars.nth(index)).toHaveAttribute('data-slot', 'timeline-bar')
        await expect(bars.nth(index)).toHaveAttribute('data-timeline-item', /.+/)
      }

      // AND: the axis is the timeline axis, keeping its zoom
      const axis = timeline.locator('[data-testid="time-axis"]')
      await expect(axis).toHaveAttribute('data-slot', 'timeline-axis')
      await expect(axis).toHaveAttribute('data-timeline-zoom', /.+/)

      // AND: the today rule is the timeline today part
      await expect(timeline.locator('[data-timeline-today]')).toHaveAttribute(
        'data-slot',
        'timeline-today'
      )

      // AND: every resize handle the foreman is given is a timeline handle,
      // keeping the edge it moves
      const handles = timeline.locator('[data-timeline-resize-handle]')
      expect(await handles.count(), 'the foreman is drawn no handle').toBeGreaterThan(0)
      for (const handle of await handles.all()) {
        await expect(handle).toHaveAttribute('data-slot', 'timeline-handle')
        await expect(handle).toHaveAttribute('data-timeline-resize-handle', /^(start|end)$/)
      }
    }
  )

  test(
    'APP-PAGES-TIMELINE-018: should draw a bar with no colour field in the primary colour with its label in the primary foreground, and keep every bar label readable against its bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the workshop plan, read by a member
      await startServerWithSchema(anatomyPlanApp)
      await executeQuery(ANATOMY_PLAN_ROWS)
      await createAuthenticatedMember({ email: 'apprentice@workshop.example' })

      // WHEN: she opens the plan, whose timeline declares no colour field
      await page.goto('/workshop-plan')
      const bars = page.locator('[data-testid="timeline-bar"]')
      await expect(bars).toHaveCount(3)

      // THEN: every bar is filled in the primary colour, its label written in
      // the primary foreground
      for (const index of [0, 1, 2]) {
        await expectTokenBound(bars.nth(index), 'background-color', TIMELINE_PRIMARY)
        await expectTokenBound(bars.nth(index), 'color', TIMELINE_PRIMARY_FOREGROUND)
      }

      // AND: every label reads against its own bar at 4.5:1 or better
      const plain = await expectLegibleOnOwnFill(
        page,
        '[data-component="data-timeline"]',
        'ownFill',
        'the workshop plan'
      )
      expect(plain, 'no bar label was measured').toBeGreaterThanOrEqual(3)

      // WHEN: she opens the same plan coloured by status, in two light hues
      await page.goto('/workshop-plan/by-status')
      await expect(page.locator('[data-testid="timeline-bar"]')).toHaveCount(3)

      // THEN: every label still reads against the author's colour it sits on
      const coloured = await expectLegibleOnOwnFill(
        page,
        '[data-component="data-timeline"]',
        'ownFill',
        'the workshop plan by status'
      )
      expect(coloured, 'no bar label was measured').toBeGreaterThanOrEqual(3)
    }
  )

  test(
    'APP-PAGES-TIMELINE-019: should draw the today rule in the primary colour with its tag as a badge that covers no axis date, and the axis dates in the muted foreground',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the workshop plan, straddling today, read by a member
      await startServerWithSchema(anatomyPlanApp)
      await executeQuery(ANATOMY_PLAN_ROWS)
      await createAuthenticatedMember({ email: 'apprentice@workshop.example' })

      // WHEN: she opens the plan
      await page.goto('/workshop-plan')
      const timeline = page.locator('[data-component="data-timeline"]')
      const rule = timeline.locator('[data-timeline-today]')
      await expect(rule).toHaveCount(1)

      // THEN: the today rule is a line painted in the primary colour
      await expectTokenBound(rule, 'background-color', TIMELINE_PRIMARY)

      // AND: its tag is a badge, still reading "Today"
      const tag = rule.getByText('Today', { exact: true })
      await expect(tag).toBeVisible()
      await expect(tag).toHaveAttribute('data-slot', 'badge')

      // AND: no axis date shows under the badge — a date it lands on is hidden
      await expectNoAxisDateUnderTodayBadge(timeline)

      // AND: the axis dates are written in the muted foreground
      const axis = timeline.locator('[data-testid="time-axis"]')
      await expectTokenBound(axis, 'color', TIMELINE_MUTED_FOREGROUND)
      await expectTokenBound(
        axis.locator('[data-timeline-tick]').first(),
        'color',
        TIMELINE_MUTED_FOREGROUND
      )
    }
  )
})

/**
 * Two timelines on one page (APP-PAGES-TIMELINE-014): `deliveries` is readable
 * by every signed-in person, `restructuring` by an admin alone. The field
 * names of the restricted table appear nowhere else in the app.
 */
const plansApp = {
  name: 'plans',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deliveries',
      fields: [
        { name: 'route', type: 'single-line-text' },
        { name: 'dispatch_on', type: 'date' },
        { name: 'arrive_on', type: 'date' },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'restructuring',
      fields: [
        { name: 'workstream_codename', type: 'single-line-text' },
        { name: 'layoff_wave_starts_on', type: 'date' },
        { name: 'layoff_wave_ends_on', type: 'date' },
      ],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'plans',
      path: '/plans',
      meta: { lang: 'en-US', title: 'Plans', description: 'Team plans' },
      components: [
        {
          type: 'timeline',
          dataSource: { table: 'deliveries' },
          props: { startField: 'dispatch_on', endField: 'arrive_on', labelField: 'route' },
        },
        {
          type: 'timeline',
          dataSource: { table: 'restructuring' },
          props: {
            startField: 'layoff_wave_starts_on',
            endField: 'layoff_wave_ends_on',
            labelField: 'workstream_codename',
          },
        },
      ],
    },
  ],
} as const

/**
 * A timeline over a readable table names no field its reader may not read
 * (`APP-PAGES-TIMELINE-015`). It colours each deal by its risk band, which only
 * an admin may read. For a member the bars are drawn uncoloured.
 */
const timelineHiddenFieldApp = {
  name: 'deal-timeline',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'stage', type: 'single-select' as const, options: ['Prospect', 'Won'] },
        {
          name: 'risk_band',
          type: 'single-select' as const,
          options: [
            { value: 'Low exposure', color: '#22C55E' },
            { value: 'Escalated to legal', color: '#EF4444' },
          ],
        },
        { name: 'close_on', type: 'date' as const },
        { name: 'audit_on', type: 'date' as const },
        { name: 'amount', type: 'integer' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'risk_band', read: ['admin'] },
          { field: 'audit_on', read: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Open deals' },
      components: [
        {
          type: 'timeline' as const,
          dataSource: { table: 'deals' },
          props: {
            startField: 'close_on',
            endField: 'close_on',
            labelField: 'name',
            colorField: 'risk_band',
          },
        },
      ],
    },
  ],
} as const

/** The island props a page hands its reader, decoded. */
const timelineIslandPropsOf = async (page: Page): Promise<string> => {
  const html = await (await page.request.get('/pipeline')).text()
  return [...html.matchAll(/data-island-props="([^"]*)"/g)]
    .map((match) => (match[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
    .join(' ')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-BASIC-TIMELINE-VIEW: a timeline names no field its reader may not read', () => {
  test(
    'APP-PAGES-TIMELINE-015: a timeline over a readable table carries neither the name nor the options of a field its reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a deal pipeline every member reads, whose risk band and audit
      // date only an admin may read
      await startServerWithSchema(timelineHiddenFieldApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, risk_band, close_on, audit_on, amount) VALUES ('Harbor renewal', 'Prospect', 'Escalated to legal', '2026-11-03', '2026-12-01', 48000)"
      )

      // AND (control): an admin's page carries the risk band's options
      await createAuthenticatedAdmin({ email: 'ines@pipeline.example', password: 'AdminPass123!' })
      expect(await timelineIslandPropsOf(page)).toContain('Escalated to legal')

      // AND (control): the records API hands a member the deal without its risk band
      await createAuthenticatedMember({
        email: 'theo@pipeline.example',
        password: 'MemberPass123!',
      })
      const records = await (await page.request.get('/api/tables/deals/records')).json()
      expect(records.records[0].fields.name).toBe('Harbor renewal')
      expect(records.records[0].fields.risk_band).toBeUndefined()

      // WHEN: the member opens the pipeline page
      const memberProps = await timelineIslandPropsOf(page)

      // THEN: the island still mounts with the deals' table...
      expect(memberProps).toContain('"table":"deals"')

      // AND: carries neither the name nor the options of a field the member
      // may not read
      expect(memberProps).not.toContain('risk_band')
      expect(memberProps).not.toContain('Escalated to legal')
      expect(memberProps).not.toContain('Low exposure')
    }
  )
})
