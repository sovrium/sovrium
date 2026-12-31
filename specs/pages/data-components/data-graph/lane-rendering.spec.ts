/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `layout: 'lanes'` — the `graph` component's SECOND layout, and
 * the console's Processes lens.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-graph.md
 * Schema: src/domain/models/app/pages/components/component-types/data/graph/
 * Wire:   src/domain/models/api/admin/organisation/graph.ts
 *
 * ─── WHY A SEPARATE FILE FROM `column-rendering.spec.ts` ───────────────────
 *
 * Lanes is its own story: the two layouts share a component but not a configuration, not a DOM
 * contract and not a reason to exist. So it has its own spec file.
 *
 * ─── THE ONE THING THIS FILE IS BUILT AROUND ───────────────────────────────
 *
 * A lane is a PATH, not a star. The producer emits one `step` edge per action,
 * the first from the automation node and every later one from the PREVIOUS
 * step (`organisation-graph-projection.ts` -> `stepEdgesFor`):
 *
 *     automation:invoice-run -> step:invoice-run:0 -> :1 -> :2
 *
 * So a station's position is recovered by WALKING that chain, and there is no
 * ordering field on the wire to recover it from instead. A one-action
 * automation makes a path of length 1, which is indistinguishable from a star
 * and from any ordering whatsoever — which is why `invoice-run` below has
 * THREE actions, named so that alphabetical order is not chain order. With
 * fewer, or with names that sort into the chain, a walk bug and an
 * emission-order bug would pass identically.
 *
 * ─── AND WHY THE NODE IDS ARE READ RATHER THAN WRITTEN ─────────────────────
 *
 * The same rule `column-rendering.spec.ts` follows: `[data-graph-lane]` is
 * keyed by node id, and those ids are the projection's own. Each test reads the
 * graph first and locates nodes by the `kind` + `label` a config author
 * actually knows. The read answering 200 is also the positive control on every
 * test here — an assertion about a drawing made from a graph means nothing if
 * no graph was served.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphResponseSchema } from '@/domain/models/api/admin/organisation/graph'
import { test, expect } from '@/specs/fixtures'
import type { AdminOrganisationGraphResponse } from '@/domain/models/api/admin/organisation/graph'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Graph Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

/**
 * Dropping the pause ledger is the one degradation an E2E caller can drive deterministically, and
 * it is the fault this file needs: it makes the wire OMIT `state` rather than report a wrong one.
 * The same step as in `empty-and-degraded-reads.spec.ts`.
 */
const DROP_PAUSE_LEDGER = 'DROP TABLE system.automation_pauses'

/**
 * The Processes lens, written once.
 *
 * `sortBy: 'label'` on the SPINE and nothing on the stations, which is the
 * declaration's whole shape in one line: lanes have no order of their own so
 * they are given one, and stations already have theirs from the edges.
 */
const LANES_COMPONENT = {
  type: 'graph' as const,
  props: { id: 'org-processes' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  layout: 'lanes' as const,
  lanes: {
    kinds: ['automation'],
    label: 'Mechanism',
    sortBy: 'label',
    stations: { kinds: ['step'], label: 'Trigger → steps → writes' },
  },
  selection: { mode: 'single' as const, reach: 'downstream' as const },
  label: 'What each automation does, in order',
  emptyMessage: 'No process to map.',
}

/**
 * A human label far longer than the identity gutter can hold.
 *
 * An automation's `label` becomes its lane node's `detail`, and a real one easily runs past the
 * gutter (`Notification — New gallery submission` is 37 characters). This one is deliberately
 * longer, so the overrun is unambiguous at any font the runner happens to resolve; the test asserts
 * the overrun as its own premise rather than assuming it.
 */
const LONG_LANE_DETAIL = 'Notification — New newsletter subscriber'

/** One code action, spelled the way the automations schema wants it. */
const action = (name: string) => ({
  name,
  type: 'code' as const,
  operator: 'runTypescript' as const,
  props: { code: 'async function execute() {}' },
})

/**
 * An instance whose automations exercise every claim this file makes.
 *
 * Three deliberate choices, each of which a simpler fixture would have made a
 * test vacuous:
 *
 *  - **`invoice-run` has THREE actions**, named so that their chain order
 *    (`sendReminder`, `archiveRun`, `notifyOps`) is NOT their alphabetical
 *    order. A renderer sorting station labels lands on archive/notify/send and
 *    fails; a renderer walking the edges does not.
 *  - **The automations are DECLARED out of alphabetical order**, so the spine's
 *    `sortBy: 'label'` has something to do. Drawn in source order the lanes
 *    would read stale-cleanup, invoice-run, nightly-digest.
 *  - **One is `enabled: false` and one gets paused at runtime**, so `active`,
 *    `paused` and `disabled` are all three present in one drawing. On a single
 *    state, "the state reaches the DOM" is true of every implementation.
 */
const buildProcessesApp = (component: Record<string, unknown> = LANES_COMPONENT) => ({
  name: 'graph-lane-app',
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
      name: 'stale-cleanup',
      enabled: false,
      trigger: { type: 'cron' as const, expression: '0 4 * * *' },
      actions: [action('purgeStale')],
    },
    {
      name: 'invoice-run',
      trigger: { type: 'cron' as const, expression: '0 3 * * *' },
      actions: [action('sendReminder'), action('archiveRun'), action('notifyOps')],
    },
    {
      name: 'nightly-digest',
      trigger: { type: 'cron' as const, expression: '0 5 * * *' },
      actions: [action('buildDigest')],
    },
  ],
  pages: [
    {
      id: 'organisation',
      name: 'organisation',
      path: '/organisation',
      meta: { lang: 'en-US', title: 'Organisation', description: 'What each mechanism does' },
      components: [component],
    },
  ],
})

/**
 * The same instance, with `invoice-run` carrying a label the gutter cannot hold.
 *
 * A VARIANT rather than an edit to `buildProcessesApp`, because that fixture is
 * shared by the eight tests above and a second line of text under one lane's
 * name would change what every one of them reads.
 */
const buildLongLabelApp = () => {
  const base = buildProcessesApp()
  return {
    ...base,
    automations: base.automations.map((automation) =>
      automation.name === 'invoice-run' ? { ...automation, label: LONG_LANE_DETAIL } : automation
    ),
  }
}

/**
 * Read the graph, assert it answered, and decode it.
 *
 * The `expect` PREFIX IS LOAD-BEARING: `check-progress.ts` flags a non-`.fixme()` `@spec` test
 * whose body contains no literal `expect(`, and a helper named `readGraph` would hide the status
 * assertion from that scan.
 */
const expectGraphRead = async (
  request: APIRequestContext
): Promise<AdminOrganisationGraphResponse> => {
  const response = await request.get(GRAPH_ENDPOINT)
  expect(response.status()).toBe(200)
  return decodeOrThrow(adminOrganisationGraphResponseSchema)(await response.json())
}

/** Find a node's published id by the two things a config author actually knows. */
const nodeId = (
  graph: AdminOrganisationGraphResponse,
  kind: string,
  label: string
): string | undefined => graph.nodes.find((n) => n.kind === kind && n.label === label)?.id

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-LANE-RENDERING: one row per mechanism, followed by the steps it runs', () => {
  test(
    'APP-PAGES-GRAPH-033: layout lanes draws one lane per admitted node, and no column anywhere',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: three automations, declared out of alphabetical order, drawn as
      // a lanes graph whose spine sorts by label
      await startServerWithSchema(buildProcessesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: an admin opens the page
      await page.goto('/organisation')

      // THEN: the component mounts as an island, exactly as the layered layout
      // does — the layout changes the placement, not the hybrid contract
      await expect(page.locator('[data-component-type="graph"]')).toBeVisible()
      await expect(page.locator('[data-island="graph"]')).toHaveCount(1)
      await expect(page.locator('[data-graph-drawing]')).toBeVisible()

      // AND: one lane per automation, SORTED by label rather than left in the
      // order the endpoint emitted — which is `stale-cleanup` first
      const lanes = page.locator('[data-graph-lane]')
      await expect(lanes).toHaveCount(3)
      await expect(lanes.nth(0)).toHaveAttribute(
        'data-graph-lane',
        String(nodeId(graph, 'automation', 'invoice-run'))
      )
      await expect(lanes.nth(1)).toHaveAttribute(
        'data-graph-lane',
        String(nodeId(graph, 'automation', 'nightly-digest'))
      )
      await expect(lanes.nth(2)).toHaveAttribute(
        'data-graph-lane',
        String(nodeId(graph, 'automation', 'stale-cleanup'))
      )

      // AND: both headings are drawn, so a reader knows which half is which
      await expect(page.locator('[data-graph-lane-label]')).toHaveText('Mechanism')
      await expect(page.locator('[data-graph-station-label]')).toHaveText(
        'Trigger → steps → writes'
      )

      // AND: NO column and NO band. This is the discriminating half of the
      // test: a renderer that ignored `layout` entirely and fell through to the
      // layered path would draw an empty drawing with zero columns and pass
      // every assertion above about lanes only if it also drew lanes — but a
      // renderer that drew BOTH, or that kept the column scaffolding around the
      // lanes, would pass everything above and fail here.
      await expect(page.locator('[data-graph-column]')).toHaveCount(0)
      await expect(page.locator('[data-graph-band]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GRAPH-034: each lane holds exactly its OWN stations, in the order the edge chain puts them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an automation whose three actions run sendReminder -> archiveRun
      // -> notifyOps, and a one-action automation beside it
      await startServerWithSchema(buildProcessesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // The chain exists on the wire as edges and nowhere else — no node
      // carries an index — so this is the fact the drawing has to recover.
      const laneId = nodeId(graph, 'automation', 'invoice-run')
      expect(graph.edges.filter((e) => e.kind === 'step' && e.from === laneId)).toHaveLength(1)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the three stations sit in CHAIN order under their lane. Read off
      // `data-graph-station`, not off DOM position, so the assertion names the
      // position the renderer claims rather than the order it happened to paint
      // in — two things a walk bug can disagree about.
      const lane = page.locator(`[data-graph-lane="${laneId}"]`)
      const stations = lane.locator('[data-graph-station]')
      await expect(stations).toHaveCount(3)
      await expect(lane.locator('[data-graph-station="0"]')).toContainText('sendReminder')
      await expect(lane.locator('[data-graph-station="1"]')).toContainText('archiveRun')
      await expect(lane.locator('[data-graph-station="2"]')).toContainText('notifyOps')

      // AND: alphabetical order is archiveRun, notifyOps, sendReminder — so a
      // renderer that sorted labels instead of walking edges fails the three
      // assertions above rather than passing them by coincidence. Stated here
      // because it is the whole reason those three action names were chosen.

      // AND: the one-action automation holds ITS station and nothing else. A
      // renderer that put every `step` node on every lane would satisfy every
      // assertion above and fail this one.
      const digestLane = page.locator(
        `[data-graph-lane="${String(nodeId(graph, 'automation', 'nightly-digest'))}"]`
      )
      await expect(digestLane.locator('[data-graph-station]')).toHaveCount(1)
      await expect(digestLane.locator('[data-graph-station="0"]')).toContainText('buildDigest')
      await expect(digestLane).not.toContainText('sendReminder')
    }
  )

  test(
    'APP-PAGES-GRAPH-035: a lane state reaches the drawing and tells active, paused and disabled apart',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one automation disabled in CONFIG, and one paused at RUNTIME —
      // two different mechanisms the wire collapses into one `state` field, and
      // an operator has to be able to tell which is which, because only one of
      // them is undone from the console.
      await startServerWithSchema(buildProcessesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(
        (await page.request.post('/api/admin/automations/nightly-digest/pause')).status()
      ).toBe(200)
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders that instance
      await page.goto('/organisation')

      // THEN: all three states reach the DOM, each naming itself. The wire's own
      // word is published verbatim — `state` is an OPEN string on this
      // component, so a renderer mapping it to a platform vocabulary would be
      // the endpoint's words leaking into the drawing.
      const laneNode = (label: string) =>
        page.locator(`[data-graph-node="${String(nodeId(graph, 'automation', label))}"]`)
      await expect(laneNode('invoice-run')).toHaveAttribute('data-graph-node-state', 'active')
      await expect(laneNode('nightly-digest')).toHaveAttribute('data-graph-node-state', 'paused')
      await expect(laneNode('stale-cleanup')).toHaveAttribute('data-graph-node-state', 'disabled')

      // AND: a station carries NO state, because the wire gives it none. This
      // keeps "absent means the wire said nothing" a real distinction rather
      // than one only lane nodes happen to exercise.
      const firstStation = page
        .locator(`[data-graph-lane="${String(nodeId(graph, 'automation', 'invoice-run'))}"]`)
        .locator('[data-graph-station="0"]')
      await expect(firstStation).not.toHaveAttribute('data-graph-node-state', /.*/)
    }
  )

  test(
    'APP-PAGES-GRAPH-036: an unreadable pause ledger leaves the state ABSENT — a lane is not drawn as healthy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a healthy read first, so the assertion below cannot pass on a
      // drawing that never carried a state at all
      await startServerWithSchema(buildProcessesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const healthy = await expectGraphRead(page.request)
      expect(healthy.degraded).toEqual([])
      const laneId = String(nodeId(healthy, 'automation', 'invoice-run'))
      await page.goto('/organisation')
      await expect(page.locator(`[data-graph-node="${laneId}"]`)).toHaveAttribute(
        'data-graph-node-state',
        'active'
      )

      // WHEN: the ledger the automation state is read from stops existing. The
      // producer then OMITS `state` entirely rather than defaulting it, exactly
      // so that "this automation is running" and "this read could not tell" do
      // not share a spelling.
      await executeQuery([DROP_PAUSE_LEDGER])
      const degraded = await expectGraphRead(page.request)
      expect(degraded.degraded).toContain('automation-state')
      expect(degraded.nodes.find((n) => n.id === laneId)?.state).toBeUndefined()
      await page.reload()

      // THEN: the attribute is ABSENT, never `active`. A renderer that defaulted
      // it would re-collapse the distinction the producer went out of its way to
      // keep, and an operator would read a healthy lane over an outage.
      await expect(page.locator(`[data-graph-node="${laneId}"]`)).not.toHaveAttribute(
        'data-graph-node-state',
        /.*/
      )

      // AND: the drawing still renders — a lane whose state is unknown is still
      // a lane, and its steps are still what the operator came to read
      await expect(page.locator('[data-graph-lane]')).toHaveCount(3)

      // AND: the unreadable source names itself beside the drawing, which is
      // what makes the absent attribute legible rather than merely quiet
      await expect(page.locator('[data-graph-degraded]')).toContainText('automation-state')
      await expect(page.locator('[data-graph-empty]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GRAPH-037: layout lanes declaring no lanes renders the empty state, and the app still boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: `layout: 'lanes'` and no `lanes` key. Relating a layout VALUE to
      // a sibling key's presence needs a per-branch refinement hook
      // `buildComponentUnion` does not have, so this is NOT a refusal — and the
      // platform's existing answer to "declared nothing to draw" is the empty
      // state, which is what `layout: 'layered'` with no `columns` does.
      const { lanes: _dropped, ...withoutLanes } = LANES_COMPONENT
      await startServerWithSchema(buildProcessesApp(withoutLanes), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the app BOOTED — the half this test exists to pin, since a
      // decoder that refused the shape would fail at `startServerWithSchema`
      // above and never reach here
      await expect(page.locator('[data-component-type="graph"]')).toBeVisible()

      // AND: the declared message, in place of a drawing
      await expect(page.locator('[data-graph-empty]')).toHaveText('No process to map.')
      await expect(page.locator('[data-graph-drawing]')).toHaveCount(0)
      await expect(page.locator('[data-graph-lane]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-GRAPH-038: the twin carries the chain as text — each row names its lane and the station it reaches next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the lanes drawing over three automations
      await startServerWithSchema(buildProcessesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)

      // WHEN: the page renders
      await page.goto('/organisation')

      // THEN: the twin renders, unchanged in SHAPE from the layered layout —
      // this is the property worth pinning. Because the `step` edges run
      // automation -> step -> step, a node's direct successors ARE its next
      // station, so the twin's existing `Reaches` column expresses a lane with
      // no structural change at all.
      const twin = page.locator('[data-graph-twin]')
      await expect(twin).toBeVisible()

      // One row per DRAWN node: three lanes plus five stations
      await expect(twin.locator('[data-graph-twin-row]')).toHaveCount(8)

      // The lane node's row reaches its FIRST station
      const laneRow = twin.locator(
        `[data-graph-twin-row="${String(nodeId(graph, 'automation', 'invoice-run'))}"]`
      )
      await expect(laneRow).toContainText('sendReminder')

      // A station's row names the LANE it belongs to — the twin's group cell is
      // what tells a reader which mechanism a bare action name belongs to, and
      // without it the eight rows are an undifferentiated list
      const stationRow = twin.locator(
        `[data-graph-twin-row="${String(nodeId(graph, 'step', 'archiveRun'))}"]`
      )
      await expect(stationRow).toContainText('invoice-run')

      // AND: it reaches the NEXT station and not the lane's first one, which is
      // the assertion that distinguishes a chain from a star
      await expect(stationRow).toContainText('notifyOps')
      await expect(stationRow).not.toContainText('sendReminder')

      // AND: the last station reaches nothing. A chain has an end, and a twin
      // that looped or repeated would show one here.
      const lastRow = twin.locator(
        `[data-graph-twin-row="${String(nodeId(graph, 'step', 'notifyOps'))}"]`
      )
      await expect(lastRow).not.toContainText('sendReminder')
      await expect(lastRow).not.toContainText('archiveRun')
    }
  )

  test(
    'APP-PAGES-GRAPH-039: selecting a lane marks its whole chain and dims every other lane',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: selection declared downstream, over a three-station lane and a
      // one-station lane — so "the reach set" and "this lane" are different
      // sets and the test can tell them apart
      await startServerWithSchema(buildProcessesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const laneId = String(nodeId(graph, 'automation', 'invoice-run'))
      await page.goto('/organisation')

      // WHEN: the reader selects the lane node with the keyboard, which is the contract the layered
      // layout carries — the selection machinery is shared and this proves it works in the lanes
      // layout
      await page.locator(`[data-graph-node="${laneId}"]`).focus()
      await page.keyboard.press('Enter')

      // THEN: the lane is selected and all three of its stations are reached.
      // Downstream of a lane node is its entire chain, because that is what the
      // chain IS — so this is also the strongest available check that the
      // reach walk and the station walk agree.
      await expect(page.locator(`[data-graph-node="${laneId}"]`)).toHaveAttribute(
        'data-graph-selected',
        'true'
      )
      for (const stationLabel of ['sendReminder', 'archiveRun', 'notifyOps']) {
        await expect(
          page.locator(`[data-graph-node="${String(nodeId(graph, 'step', stationLabel))}"]`)
        ).toHaveAttribute('data-graph-reached', 'true')
      }

      // AND: another lane and its station are DIMMED. Without this half, a
      // renderer that marked every node as reached would pass everything above.
      await expect(
        page.locator(`[data-graph-node="${String(nodeId(graph, 'automation', 'nightly-digest'))}"]`)
      ).toHaveAttribute('data-graph-dimmed', 'true')
      await expect(
        page.locator(`[data-graph-node="${String(nodeId(graph, 'step', 'buildDigest'))}"]`)
      ).toHaveAttribute('data-graph-dimmed', 'true')
    }
  )

  test(
    'APP-PAGES-GRAPH-042: a lane sub-line longer than the gutter is held inside it, never drawn across the station track',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an automation whose human label is far longer than the identity
      // gutter can hold. `detail` is unbounded on the wire — `isMinLength(1)`
      // and no maximum — so no length here is a misconfiguration the platform
      // could have refused; the drawing has to survive it.
      await startServerWithSchema(buildLongLabelApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const graph = await expectGraphRead(page.request)
      const laneId = String(nodeId(graph, 'automation', 'invoice-run'))

      // The wire really carried it. Without this the test would pass happily on
      // a lane that simply has no sub-line to overrun.
      expect(graph.nodes.find((node) => node.id === laneId)?.detail).toBe(LONG_LANE_DETAIL)

      // WHEN: the page renders
      await page.goto('/organisation')
      await expect(page.locator(`[data-graph-lane="${laneId}"]`)).toBeVisible()

      // THEN: measure what is actually PAINTED in the station track.
      //
      // Hit testing, and not `getBBox()`: both `getBBox()` and `getBoundingClientRect()` report a
      // clipped text's FULL geometry (a clip is a paint operation, not a geometry one). Hit testing
      // is the one primitive here that respects a clip, and it answers the question the operator
      // actually has: is there ink over the station box or is there not.
      const painted = await page.evaluate(
        ({ id, detail }) => {
          const lane = document.querySelector(`[data-graph-node="${id}"]`)
          const track = document.querySelector(
            `[data-graph-lane="${id}"] [data-graph-station="0"] rect`
          )
          if (lane === null || track === null) throw new Error('lane or first station not drawn')
          const subLine = Array.from(lane.querySelectorAll('text')).find(
            (node) => node.textContent === detail
          )
          if (subLine === undefined) throw new Error('the sub-line was not drawn at all')

          // The UNCLIPPED box, which is what makes the premise below checkable.
          const box = subLine.getBoundingClientRect()
          const trackLeft = track.getBoundingClientRect().left
          const middle = box.top + box.height / 2
          const from = Math.ceil(trackLeft + 1)
          const to = Math.floor(box.right - 1)
          const columns = Array.from(
            { length: Math.max(0, to - from + 1) },
            (_, step) => from + step
          )

          // Only text belonging to the LANE IDENTITY counts as a collision. A
          // station's own label legitimately paints inside its own box.
          const inked = columns.filter((x) =>
            document
              .elementsFromPoint(x, middle)
              .some((node) => node.tagName === 'text' && lane.contains(node))
          )
          return { right: box.right, trackLeft, sampled: columns.length, inked: inked.length }
        },
        { id: laneId, detail: LONG_LANE_DETAIL }
      )

      // The PREMISE, asserted rather than assumed: this string really is too
      // long for the gutter, so the assertion under it is not vacuous. A future
      // font or gutter width that made it fit would fail HERE, loudly, rather
      // than turning the test green while checking nothing.
      expect(painted.right).toBeGreaterThan(painted.trackLeft)
      expect(painted.sampled).toBeGreaterThan(0)

      // AND: not one pixel column of the gutter's text paints over the track.
      expect(painted.inked).toBe(0)

      // AND: the string was HIDDEN, not shortened — the whole point of clipping
      // rather than truncating. It is still the node's full text, and the
      // pointer affordance still carries it end to end.
      await expect(page.locator(`[data-graph-node="${laneId}"]`)).toContainText(LONG_LANE_DETAIL)
      await expect(page.locator(`[data-graph-node="${laneId}"] title`)).toContainText(
        LONG_LANE_DETAIL
      )
    }
  )

  test(
    'APP-PAGES-GRAPH-LANE-REGRESSION: an operator reads what each automation does, in order, and which ones are not running',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the Processes lens over an instance with a three-step mechanism,
      // a paused one and a disabled one
      await startServerWithSchema(buildProcessesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect(
        (await page.request.post('/api/admin/automations/nightly-digest/pause')).status()
      ).toBe(200)
      const graph = await expectGraphRead(page.request)
      const laneId = String(nodeId(graph, 'automation', 'invoice-run'))
      await page.goto('/organisation')

      await test.step('APP-PAGES-GRAPH-033: one lane per mechanism, sorted, and no columns', async () => {
        await expect(page.locator('[data-island="graph"]')).toHaveCount(1)
        await expect(page.locator('[data-graph-lane]')).toHaveCount(3)
        await expect(page.locator('[data-graph-lane]').nth(0)).toHaveAttribute(
          'data-graph-lane',
          laneId
        )
        await expect(page.locator('[data-graph-column]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-GRAPH-034: the stations follow the chain, not the alphabet', async () => {
        const lane = page.locator(`[data-graph-lane="${laneId}"]`)
        await expect(lane.locator('[data-graph-station="0"]')).toContainText('sendReminder')
        await expect(lane.locator('[data-graph-station="1"]')).toContainText('archiveRun')
        await expect(lane.locator('[data-graph-station="2"]')).toContainText('notifyOps')
      })

      await test.step('APP-PAGES-GRAPH-035: the three states are tellable apart', async () => {
        await expect(page.locator(`[data-graph-node="${laneId}"]`)).toHaveAttribute(
          'data-graph-node-state',
          'active'
        )
        await expect(
          page.locator(
            `[data-graph-node="${String(nodeId(graph, 'automation', 'nightly-digest'))}"]`
          )
        ).toHaveAttribute('data-graph-node-state', 'paused')
        await expect(
          page.locator(
            `[data-graph-node="${String(nodeId(graph, 'automation', 'stale-cleanup'))}"]`
          )
        ).toHaveAttribute('data-graph-node-state', 'disabled')
      })

      await test.step('APP-PAGES-GRAPH-038: the twin carries the same chain as text', async () => {
        const twin = page.locator('[data-graph-twin]')
        await expect(twin.locator('[data-graph-twin-row]')).toHaveCount(8)
        await expect(
          twin.locator(`[data-graph-twin-row="${String(nodeId(graph, 'step', 'archiveRun'))}"]`)
        ).toContainText('notifyOps')
      })

      await test.step('APP-PAGES-GRAPH-039: selecting a mechanism lights its chain alone', async () => {
        await page.locator(`[data-graph-node="${laneId}"]`).focus()
        await page.keyboard.press('Enter')
        await expect(
          page.locator(`[data-graph-node="${String(nodeId(graph, 'step', 'notifyOps'))}"]`)
        ).toHaveAttribute('data-graph-reached', 'true')
        await expect(
          page.locator(`[data-graph-node="${String(nodeId(graph, 'step', 'buildDigest'))}"]`)
        ).toHaveAttribute('data-graph-dimmed', 'true')
      })

      await test.step('APP-PAGES-GRAPH-037: the same page declaring no lanes says so', async () => {
        const { lanes: _dropped, ...withoutLanes } = LANES_COMPONENT
        await startServerWithSchema(buildProcessesApp(withoutLanes), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-graph-empty]')).toHaveText('No process to map.')
        await expect(page.locator('[data-graph-lane]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-GRAPH-042: a lane sub-line longer than the gutter is held inside it, never drawn across the station track', async () => {
        await startServerWithSchema(buildLongLabelApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const longGraph = await expectGraphRead(page.request)
        const longLaneId = String(nodeId(longGraph, 'automation', 'invoice-run'))
        await page.goto('/organisation')
        await expect(page.locator(`[data-graph-lane="${longLaneId}"]`)).toBeVisible()

        const painted = await page.evaluate(
          ({ id, detail }) => {
            const lane = document.querySelector(`[data-graph-node="${id}"]`)
            const track = document.querySelector(
              `[data-graph-lane="${id}"] [data-graph-station="0"] rect`
            )
            if (lane === null || track === null) throw new Error('lane or first station not drawn')
            const subLine = Array.from(lane.querySelectorAll('text')).find(
              (node) => node.textContent === detail
            )
            if (subLine === undefined) throw new Error('the sub-line was not drawn at all')

            const box = subLine.getBoundingClientRect()
            const trackLeft = track.getBoundingClientRect().left
            const middle = box.top + box.height / 2
            const from = Math.ceil(trackLeft + 1)
            const to = Math.floor(box.right - 1)
            const columns = Array.from(
              { length: Math.max(0, to - from + 1) },
              (_, step) => from + step
            )
            const inked = columns.filter((x) =>
              document
                .elementsFromPoint(x, middle)
                .some((node) => node.tagName === 'text' && lane.contains(node))
            )
            return { right: box.right, trackLeft, sampled: columns.length, inked: inked.length }
          },
          { id: longLaneId, detail: LONG_LANE_DETAIL }
        )

        expect(painted.right).toBeGreaterThan(painted.trackLeft)
        expect(painted.sampled).toBeGreaterThan(0)
        expect(painted.inked).toBe(0)
        await expect(page.locator(`[data-graph-node="${longLaneId}"]`)).toContainText(
          LONG_LANE_DETAIL
        )
      })

      await test.step('APP-PAGES-GRAPH-036: LAST, because it is destructive — an unread ledger is not a healthy lane', async () => {
        // Re-boot: back to the processes app — this step drops the ledger, so it runs after every other app
        await startServerWithSchema(buildProcessesApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const fresh = await expectGraphRead(page.request)
        const freshLaneId = String(nodeId(fresh, 'automation', 'invoice-run'))
        await executeQuery([DROP_PAUSE_LEDGER])
        await page.goto('/organisation')
        await expect(page.locator(`[data-graph-node="${freshLaneId}"]`)).not.toHaveAttribute(
          'data-graph-node-state',
          /.*/
        )
        await expect(page.locator('[data-graph-degraded]')).toContainText('automation-state')
        await expect(page.locator('[data-graph-lane]')).toHaveCount(3)
      })
    }
  )
})
