/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `matrix` unhappy reads.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-matrix.md
 * Wire:   src/domain/models/api/admin/organisation/graph.ts
 *
 * The four states are the arms of `MatrixView` (`matrix-projection.ts`), told apart by geometry and
 * by the read's outcome.
 *
 * ─── WHY THESE ARE FOUR STATES AND NOT ONE ─────────────────────────────────
 *
 * The bound endpoint carries a REQUIRED `degraded[]`, and its own schema
 * records why: a source that could not be resolved leaves the graph MISSING
 * that contribution rather than empty, and a missing `team_member` read
 * silently turns "Lea Fontaine bridges Sales and Office" into "nobody bridges
 * anything" — a finding that quietly disappears.
 *
 * A matrix inherits that hazard, so:
 *
 *   empty     no admitted rows (or columns) at all  -> `emptyMessage`, no grid
 *   sparse    rows, but no edge matching `cell.kind` -> the GRID, every cell empty
 *   degraded  the read named an unresolved source    -> the grid it HAS, plus the names
 *   refused   the read did not succeed for us        -> no grid claiming zero grants
 *
 * Flattening any two of them into "nothing to show" reads calm where the truth
 * is a gap, which is the single failure this file exists to prevent. `sparse`
 * is the one most easily lost: a resource nobody has been granted is a FINDING,
 * and drawing it as a blank page hides it.
 *
 * ─── EVERY STATE IS REACHED WITHOUT MOCKING, AND THAT IS NOT INCIDENTAL ────
 *
 * `page.route` cannot help here, and reaching for it is the trap. The read runs
 * SERVER-SIDE on the render path — that is the whole design of this component —
 * so a browser-side intercept never sees it, and a spec built on one would
 * assert against the healthy body while believing it had substituted another.
 *
 * So: `empty` is a config with no resources of the admitted kind; `sparse` is
 * an agent-only instance, whose `agent-resource` rows carry `trigger` edges and
 * never a `grant`; `degraded` drops the pause ledger the third source reads;
 * `refused` is an ordinary member, to whom the admin-tier route answers 404.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Matrix Admin' }
const MEMBER = { email: 'member@example.com', password: 'MemberPass123!', name: 'Matrix Member' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'
const EMPTY_MESSAGE = 'No grants declared.'

/**
 * The pause ledger the third source reads, dropped to degrade it.
 *
 * `DROP TABLE` is the portable fault: it needs no network seam, no injected
 * failure mode and no build flag, and it produces exactly the shape the wire
 * documents — one named source, the other two intact. The PG spelling is used
 * because `startServerWithSchema` defaults to `databaseEngine: 'postgres'`;
 * the SQLite mirror flattens the same table to `system_automation_pauses`, so
 * a dialect-parameterised version of this file would have to branch.
 */
const DROP_PAUSE_LEDGER = 'DROP TABLE system.automation_pauses'

const MATRIX_COMPONENT = {
  type: 'matrix' as const,
  props: { id: 'org-matrix' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  rows: { kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'], groupBy: 'family' },
  columns: { kinds: ['role', 'team', 'open'], sortBy: 'level', sortDirection: 'desc' as const },
  cell: { from: 'edges', kind: 'grant', glyph: 'quadrant' as const, opsField: 'ops' },
  label: 'Who can do what to what',
  emptyMessage: EMPTY_MESSAGE,
}

const organisationPageWith = (component: Record<string, unknown>) => ({
  id: 'organisation',
  name: 'organisation',
  path: '/organisation',
  meta: { lang: 'en-US', title: 'Organisation', description: 'Who can do what to what' },
  components: [component],
})

/** The healthy instance: a table with real grants, so the grid has cells to draw. */
const buildPopulatedApp = () => ({
  name: 'matrix-degraded-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [{ name: 'engineer', level: 80 }],
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      permissions: {
        read: ['engineer'],
        create: ['engineer'],
        update: ['engineer'],
        delete: ['engineer'],
      },
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
    },
  ],
  automations: [
    {
      name: 'deal-won-invoice',
      label: 'Raise an invoice when a deal is won',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'noop',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() { return { ok: true } }' },
        },
      ],
    },
  ],
  pages: [organisationPageWith(MATRIX_COMPONENT)],
})

/**
 * The same instance, drawing an axis that admits NOTHING.
 *
 * `forms` is the one resource family this config declares none of, so a row
 * axis admitting only `form` resolves to zero rows — the grid has no geometry
 * to draw, which is what `emptyMessage` is for. Config-only, and it stays true
 * however the projection evolves: a kind with no declared instances produces no
 * nodes by construction.
 */
const buildNoRowsApp = () => {
  const base = buildPopulatedApp()
  return {
    ...base,
    pages: [organisationPageWith({ ...MATRIX_COMPONENT, rows: { kinds: ['form'] } })],
  }
}

/**
 * An instance whose ROWS resolve and whose CELLS do not.
 *
 * `agents` produce `agent-resource` nodes — admitted by `rows.kinds` — whose
 * edges are `trigger`, never `grant`. So the axis has a row and the declared
 * `cell.kind` matches nothing on it: exactly the sparse shape, reached through
 * real configuration rather than a substituted body.
 */
const buildAgentOnlyApp = () => ({
  name: 'matrix-agent-only-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }] as const,
    roles: [{ name: 'engineer', level: 80 }],
  },
  agents: [
    {
      name: 'assistant',
      role: 'member' as const,
      systemPrompt: 'You answer questions about this instance.',
    },
  ],
  pages: [organisationPageWith({ ...MATRIX_COMPONENT, rows: { kinds: ['agent-resource'] } })],
})

const expectGraphRead = async (
  request: APIRequestContext
): Promise<AdminOrganisationGraphResponse> => {
  const response = await request.get(GRAPH_ENDPOINT)
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminOrganisationGraphResponseSchema)(await response.json())
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-MATRIX-EMPTY-AND-DEGRADED: an empty grid and a broken read do not look the same', () => {
  test(
    'APP-PAGES-MATRIX-018: an axis admitting nothing renders the empty message and no grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance that declares no forms, and a matrix whose row axis
      // admits `form` alone — a healthy read that resolves no geometry
      await startServerWithSchema(buildNoRowsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      expect(graph.nodes.filter((node) => node.kind === 'form')).toHaveLength(0)
      expect(graph.degraded).toEqual([])

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the author's own sentence, instead of the grid
      await expect(page.locator('[data-matrix-empty]')).toHaveText(EMPTY_MESSAGE)
      await expect(page.locator('[data-matrix-grid]')).toHaveCount(0)

      // AND: nothing claims a source failed. Empty is the quiet honest state,
      // and dressing it as a degradation would be the same lie in reverse.
      await expect(page.locator('[data-matrix-degraded]')).toHaveCount(0)

      // AND: the SAME instance with the full row axis draws a grid. Without
      // this control the assertions above pass against a matrix that renders
      // its empty state unconditionally.
      await startServerWithSchema(buildPopulatedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')
      await expect(page.locator('[data-matrix-grid]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MATRIX-019: rows with no matching edge render the grid with empty cells, not the empty state',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance whose only admitted resource is an agent.
      // `agent-resource` is an admitted row kind, but an agent's edges are
      // `trigger` — so the row axis resolves and `cell.kind: grant` matches
      // nothing on it.
      await startServerWithSchema(buildAgentOnlyApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const agentResource = graph.nodes.find((node) => node.kind === 'agent-resource')
      expect(agentResource, 'the fixture graph draws an agent-resource row').toBeDefined()
      expect(
        graph.edges.filter((edge) => edge.kind === 'grant' && edge.to === agentResource?.id)
      ).toHaveLength(0)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: a GRID, because there are axes to draw. "No cells" and "no rows"
      // are different answers, and collapsing them would hide a resource that
      // nobody has been granted — which is a finding, not a blank.
      await expect(page.locator('[data-matrix-grid]')).toBeVisible()
      await expect(page.locator(`[data-matrix-row="${agentResource?.id ?? ''}"]`)).toHaveCount(1)
      await expect(page.locator('[data-matrix-empty]')).toHaveCount(0)

      // AND: every drawn cell is empty — the row exists and reaches nothing
      await expect(page.locator('[data-matrix-cell]')).not.toHaveCount(0)
      await expect(page.locator('[data-matrix-cell][data-matrix-glyph]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MATRIX-020: a degraded read names each unresolved source instead of reading as empty',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a healthy instance, confirmed healthy FIRST — the baseline that
      // makes the degraded assertion a change rather than a coincidence
      await startServerWithSchema(buildPopulatedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const healthy = await expectGraphRead(page.request)
      expect(healthy.degraded).toEqual([])

      // WHEN: the pause ledger the third source reads is dropped, so that
      // source alone cannot resolve, and the page is rendered again
      await executeQuery([DROP_PAUSE_LEDGER])
      const degraded = await expectGraphRead(page.request)
      expect(degraded.degraded).toContain('automation-state')
      await page.goto('/organisation')

      // THEN: the source is NAMED. A generic "some data is missing" would leave
      // an operator unable to tell which half of the grid to distrust.
      await expect(page.locator('[data-matrix-degraded]')).toBeVisible()
      await expect(page.locator('[data-matrix-degraded]')).toContainText('automation-state')

      // AND: what WAS resolved is still drawn. Degradation is partial by
      // definition, and hiding the resolved half turns an incomplete answer
      // into no answer.
      await expect(page.locator('[data-matrix-grid]')).toBeVisible()

      // AND: `emptyMessage` is NOT shown. This is the assertion that keeps the
      // two states apart: a renderer answering every unhappy read with the
      // empty sentence would pass -018 and fail here.
      await expect(page.getByText(EMPTY_MESSAGE)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-MATRIX-021: a read the caller is refused does not draw a grid claiming zero grants',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: a signed-in member. The bound endpoint is admin-tier and answers
      // 404 to everybody else (S1 anti-enumeration), so the render-path read
      // fails outright rather than returning an empty graph.
      await startServerWithSchema(buildPopulatedApp(), { adminBootstrap: ADMIN })
      await signUp({ email: MEMBER.email, password: MEMBER.password, name: MEMBER.name })
      await signIn({ email: MEMBER.email, password: MEMBER.password })

      // WHEN: they open the page
      await page.goto('/organisation')

      // THEN: no grid, and no "no grants declared" either. The instance HAS
      // grants; saying it has none because this caller could not read them is
      // the exact lie the `degraded` contract exists to refuse.
      await expect(page.locator('[data-matrix-grid]')).toHaveCount(0)
      await expect(page.getByText(EMPTY_MESSAGE)).toHaveCount(0)
      await expect(page.locator('[data-matrix-degraded]')).toBeVisible()

      // AND: the admin on the SAME server sees the grid — the control that
      // distinguishes "refused for this caller" from "this component renders
      // nothing for anybody"
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/organisation')
      await expect(page.locator('[data-matrix-grid]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-MATRIX-DEGRADED-REGRESSION: the four reads stay tellable apart from each other',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: an instance with real grants and one automation
      await startServerWithSchema(buildPopulatedApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('healthy: the grid, and no notice of any kind', async () => {
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-grid]')).toBeVisible()
        await expect(page.locator('[data-matrix-empty]')).toHaveCount(0)
        await expect(page.locator('[data-matrix-degraded]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-MATRIX-021: refused — no grid, and no claim of zero grants', async () => {
        await signUp({ email: MEMBER.email, password: MEMBER.password, name: MEMBER.name })
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-grid]')).toHaveCount(0)
        await expect(page.getByText(EMPTY_MESSAGE)).toHaveCount(0)
      })

      await test.step('APP-PAGES-MATRIX-020: degraded — the grid it has, plus the name of what failed', async () => {
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery([DROP_PAUSE_LEDGER])
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-grid]')).toBeVisible()
        await expect(page.locator('[data-matrix-degraded]')).toContainText('automation-state')
        await expect(page.getByText(EMPTY_MESSAGE)).toHaveCount(0)
      })

      await test.step('APP-PAGES-MATRIX-018: empty — the sentence, and no grid', async () => {
        await startServerWithSchema(buildNoRowsApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-empty]')).toHaveText(EMPTY_MESSAGE)
        await expect(page.locator('[data-matrix-grid]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-MATRIX-019: sparse — axes without cells still draw a grid', async () => {
        await startServerWithSchema(buildAgentOnlyApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-matrix-grid]')).toBeVisible()
        await expect(page.locator('[data-matrix-empty]')).toHaveCount(0)
        await expect(page.locator('[data-matrix-cell][data-matrix-glyph]')).toHaveCount(0)
      })
    }
  )
})
