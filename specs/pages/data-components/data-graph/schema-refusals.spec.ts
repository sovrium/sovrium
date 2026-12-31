/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for what a mis-declared `graph` meets at BOOT.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-graph.md
 * Schema: src/domain/models/app/pages/components/component-types/data/graph/schema.ts
 *
 * Every refusal here but one is carried by the SCHEMA alone. The exception is APP-PAGES-GRAPH-041 —
 * `columns` beside `lanes` — which is a cross-key rule the schema cannot carry and which lives in
 * `component-xor-rules.ts`.
 *
 * What this file additionally needs is the RENDERER: each regression ends by
 * booting a VALID graph and watching it draw, and that control is the only
 * thing keeping the refusals from passing vacuously. A component that failed to
 * boot under EVERY configuration would satisfy this file top to bottom without
 * it.
 *
 * ─── WHY APP-PAGES-GRAPH-031 USES `radial` ────────────────────────────────
 *
 * The layout enum is closed because the renderer enumerates the layouts, and a value it cannot draw
 * is refused at boot naming the value. `radial` is a layout that is genuinely not drawn; without
 * this pin a widening could silently open the enum to any string.
 *
 * ─── WHY THERE IS NO `@ts-expect-error` ANYWHERE HERE ──────────────────────
 *
 * Every invalid shape below is TYPE-VALID and schema-REFUSED, which is the only
 * honest way to write a refusal spec: `@ts-expect-error` would suppress a real
 * type error and leave a config referencing a shape AppSchema cannot describe.
 * `endpoint: ''` is a string; `layout: 'radial'` and `sortDirection: 'descending'`
 * reach the decoder because the encoded page-component type is deliberately
 * wide. Each fails at DECODE, which is where an author meets it.
 *
 * ─── AND WHAT IS NOT REFUSED ───────────────────────────────────────────────
 *
 * The app schema is not `strictKeys`, so an unrecognised key — `rowsKey`, the
 * word an author reaching for the shared rows-list vocabulary would write — is
 * silently STRIPPED rather than refused. That is a platform-wide property, not
 * a graph one, and it is pinned in `schema.test.ts` beside the schema so this
 * file's list is not mistaken for covering it.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Graph Admin' }

const GRAPH_ENDPOINT = '/api/admin/organisation/graph'

/** A graph that boots, with one key replaced per scenario. */
const VALID_GRAPH = {
  type: 'graph' as const,
  props: { id: 'org-map' },
  dataSource: { system: { endpoint: GRAPH_ENDPOINT } },
  layout: 'layered' as const,
  columns: [
    { kinds: ['person', 'agent'], label: 'Principals', groupBy: 'kind' },
    {
      kinds: ['role', 'team', 'open'],
      label: 'Grant sources',
      sortBy: 'level',
      sortDirection: 'desc' as const,
    },
    {
      kinds: ['table', 'page', 'form', 'bucket', 'agent-resource'],
      label: 'Resources',
      groupBy: 'family',
    },
  ],
  selection: { mode: 'single' as const, reach: 'downstream' as const },
  publishes: { bindTo: 'org-selection', param: 'node' },
  legend: true,
  label: 'How access reaches each resource',
  emptyMessage: 'No configuration to map.',
}

/**
 * The same graph drawn as LANES — the Processes lens.
 *
 * Its own valid shape, not a variant of `VALID_GRAPH`: the two layouts read
 * different keys and declaring both is the thing APP-PAGES-GRAPH-041 refuses,
 * so a constant carrying `columns` AND `lanes` could not be the control for
 * anything.
 */
const VALID_LANES_GRAPH = {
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

const appWith = (component: Record<string, unknown>) => ({
  name: 'graph-refusal-app',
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
  /**
   * ONE mechanism, so the lanes control below has a lane to draw.
   *
   * Not decoration. `VALID_LANES_GRAPH` declares `lanes.kinds: ['automation']`,
   * and an app with no `automations` emits no `automation` node — so the spine
   * admits nothing, the projection answers `empty`, and the positive control
   * asserting a visible `[data-graph-lane]` could not pass under ANY correct
   * renderer. The layered control beside it is unaffected: none of
   * `VALID_GRAPH`'s three columns admits `automation` or `step`, so these nodes
   * are simply not drawn there.
   */
  automations: [
    {
      name: 'invoice-run',
      trigger: { type: 'cron' as const, expression: '0 3 * * *' },
      actions: [
        {
          name: 'sendReminder',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: { code: 'async function execute() {}' },
        },
      ],
    },
  ],
  pages: [
    {
      id: 'organisation',
      name: 'organisation',
      path: '/organisation',
      meta: { lang: 'en-US', title: 'Organisation', description: 'How access reaches things' },
      components: [component],
    },
  ],
})

/** The valid graph with one column replaced, keeping the other two intact. */
const withFirstColumn = (column: Record<string, unknown>) => ({
  ...VALID_GRAPH,
  columns: [column, VALID_GRAPH.columns[1], VALID_GRAPH.columns[2]],
})

test.describe('US-PAGES-DATA-COMPONENTS-DATA-GRAPH-SCHEMA-REFUSALS: a mis-declared graph is met at boot, not at render', () => {
  test(
    'APP-PAGES-GRAPH-025: an empty columns array is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `columns: []` — a drawing with nowhere to place a node. Absence
      // already means "declare none and render the empty state", so the empty
      // array has no reading of its own.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders,
      // which is the whole point: the author meets this at `sovrium validate`.
      const boot = startServerWithSchema(appWith({ ...VALID_GRAPH, columns: [] }))

      // THEN: refused, naming the key
      await expect(boot).rejects.toThrow(/columns/)
    }
  )

  test(
    'APP-PAGES-GRAPH-026: a column with an empty kinds list is refused rather than read as "admit nothing"',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: `kinds: []` on one column. Unlike a single axis there is no
      // "admit everything" reading to fall back on here — a column that
      // excludes every kind is a filter an author wrote by mistake.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders.
      const boot = startServerWithSchema(
        appWith(withFirstColumn({ kinds: [], label: 'Principals' }))
      )

      // THEN: refused, naming the offending key
      await expect(boot).rejects.toThrow(/kinds/)
    }
  )

  test(
    'APP-PAGES-GRAPH-027: a column with kinds and no label is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: half a column. The accessible twin groups its rows BY COLUMN, so
      // an unnamed column is an unnamed group — a heading a screen-reader user
      // meets with nothing in it. This is the `matrix` flag rule (`field` and
      // `label` are each meaningless alone) applied to a whole column, and it
      // is the one place this schema departs from its sibling's
      // optional-everywhere axis.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders.
      const boot = startServerWithSchema(appWith(withFirstColumn({ kinds: ['person', 'agent'] })))

      // THEN: refused, naming the missing half
      await expect(boot).rejects.toThrow(/label/)
    }
  )

  test(
    'APP-PAGES-GRAPH-028: an empty endpoint is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a binding whose endpoint is the empty string. Type-valid — it is
      // a string — and meaningless: an empty path resolves against the page's
      // own URL, so the drawing would try to read the HTML document as a graph.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders.
      const boot = startServerWithSchema(
        appWith({ ...VALID_GRAPH, dataSource: { system: { endpoint: '' } } })
      )

      // THEN: refused, naming where it sits rather than only that something was
      // wrong
      await expect(boot).rejects.toThrow(/endpoint/)
    }
  )

  test(
    'APP-PAGES-GRAPH-029: a DB-table dataSource is refused rather than decoding and drawing nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the binding every other data component accepts, on one that
      // cannot use it. A graph needs to know which rows are NODES, which are
      // EDGES, and which two columns of an edge row address a node; nothing in
      // a `tables[]` declaration says any of that, so admitting this arm would
      // advertise a capability, pass decode, and draw an empty canvas.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders.
      const boot = startServerWithSchema(
        appWith({ ...VALID_GRAPH, dataSource: { table: 'invoices' } })
      )

      // THEN: refused. `invoices` is a REAL declared table in this config, so
      // the refusal is about the SHAPE rather than about an unknown name —
      // which is the distinction that would otherwise make this test pass for
      // the wrong reason.
      await expect(boot).rejects.toThrow(/system/)
    }
  )

  test(
    'APP-PAGES-GRAPH-030: a publishes carrying bindTo and no param is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: half a publisher — `publishes: { bindTo: 'org-selection' }`.
      // `SharedFilterPublisherSchema` requires both keys, and it is right to: there is no
      // defensible default for `param`, and guessing the component's id would publish
      // `?org-selection=` to an endpoint reading something else — a filter that validates and
      // narrows nothing.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders.
      const boot = startServerWithSchema(
        appWith({ ...VALID_GRAPH, publishes: { bindTo: 'org-selection' } })
      )

      // THEN: refused, naming the missing half
      await expect(boot).rejects.toThrow(/param/)
    }
  )

  test(
    'APP-PAGES-GRAPH-031: a layout the renderer cannot draw is refused at boot, naming the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a layout outside the set. `radial` is what an author reaching past the two drawn
      // layouts would most plausibly write, and the renderer enumerates no such thing.
      //
      // The pair below is the whole assertion: `lanes` is ACCEPTED and `radial` is not, so a
      // decoder that had quietly opened `layout` to any string could not pass both halves.
      // WHEN: the server is asked to boot that configuration. The refusal
      // happens OFFLINE, at decode — no port is bound and nothing renders.
      const boot = startServerWithSchema(appWith({ ...VALID_GRAPH, layout: 'radial' }))

      // THEN: refused, naming the value
      await expect(boot).rejects.toThrow(/radial/)

      // AND: `lanes` is NOT refused — the control that keeps this test from passing on an enum that
      // refuses everything.
      await startServerWithSchema(appWith(VALID_LANES_GRAPH))
    }
  )

  test(
    'APP-PAGES-GRAPH-040: a lanes declaration with no station track is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a spine with a heading and kinds, and nothing to draw along it.
      // A lanes drawing with no stations is a list of automation names, which
      // is what `list` is for — so `stations` is REQUIRED once `lanes` exists,
      // exactly as `columns[].label` is required once a column does.
      // WHEN: the server is asked to boot it
      const boot = startServerWithSchema(
        appWith({
          ...VALID_LANES_GRAPH,
          lanes: { kinds: ['automation'], label: 'Mechanism' },
        })
      )

      // THEN: refused, naming the missing half
      await expect(boot).rejects.toThrow(/stations/)
    }
  )

  test(
    'APP-PAGES-GRAPH-041: a graph declaring both columns and lanes is refused at boot, naming both keys',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: both layouts' declarations on one component. `layout` says which
      // one is READ, so the other would render nothing and say nothing — an
      // author who wrote a full three-column partition would find none of it on
      // a page that otherwise looks correct, with no symptom pointing at the
      // cause. That is `component-xor-rules.ts`'s own criterion for refusing a
      // pair rather than leaving one inert.
      //
      // A cross-key relation is not expressible in the schema — `buildComponentUnion` composes
      // every branch from a fields record and has no per-branch refinement hook — so it belongs in
      // the key-pair table, beside `timeline`'s children/dataSource.
      // WHEN: the server is asked to boot it
      const boot = startServerWithSchema(
        appWith({ ...VALID_LANES_GRAPH, columns: VALID_GRAPH.columns })
      )

      // THEN: refused, and the message names BOTH keys — an author has to be
      // told which one to drop, and a message naming only the loser reads as
      // though the winner were at fault.
      await expect(boot).rejects.toThrow(/columns/)
      await expect(boot).rejects.toThrow(/lanes/)
    }
  )

  test(
    'APP-PAGES-GRAPH-032: a closed-set value outside its set is refused wherever one is declared',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: ONE mechanism — a closed set refusing a value it does not hold —
      // asserted at each of the three places this component declares one. They
      // share a test because they are the same refusal, and splitting them
      // would read as three rules where there is one.
      // WHEN / THEN: each is refused OFFLINE, at decode.

      // `selection.reach`: a direction the renderer cannot walk
      await expect(
        startServerWithSchema(
          appWith({ ...VALID_GRAPH, selection: { mode: 'single', reach: 'sideways' } })
        )
      ).rejects.toThrow(/sideways/)

      // `selection.mode`: `multiple` is not merely unbuilt, it is UNDEFINED —
      // two selected nodes leave the reach set ambiguous between the union and
      // the intersection of their reaches
      await expect(
        startServerWithSchema(
          appWith({ ...VALID_GRAPH, selection: { mode: 'multiple', reach: 'downstream' } })
        )
      ).rejects.toThrow(/multiple/)

      // `sortDirection`: the SHARED `SortDirectionSchema`, reused rather than a
      // graph-specific fourth enum
      await expect(
        startServerWithSchema(
          appWith(
            withFirstColumn({
              kinds: ['person', 'agent'],
              label: 'Principals',
              sortDirection: 'descending',
            })
          )
        )
      ).rejects.toThrow(/descending/)
    }
  )

  test(
    'APP-PAGES-GRAPH-REFUSAL-REGRESSION: every mis-declaration is met at boot, and the valid config beside it still draws',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('APP-PAGES-GRAPH-025: an empty columns array', async () => {
        await expect(
          startServerWithSchema(appWith({ ...VALID_GRAPH, columns: [] }))
        ).rejects.toThrow(/columns/)
      })

      await test.step('APP-PAGES-GRAPH-026: a column admitting nothing', async () => {
        await expect(
          startServerWithSchema(appWith(withFirstColumn({ kinds: [], label: 'Principals' })))
        ).rejects.toThrow(/kinds/)
      })

      await test.step('APP-PAGES-GRAPH-027: half a column', async () => {
        await expect(
          startServerWithSchema(appWith(withFirstColumn({ kinds: ['person', 'agent'] })))
        ).rejects.toThrow(/label/)
      })

      await test.step('APP-PAGES-GRAPH-028: an empty endpoint', async () => {
        await expect(
          startServerWithSchema(
            appWith({ ...VALID_GRAPH, dataSource: { system: { endpoint: '' } } })
          )
        ).rejects.toThrow(/endpoint/)
      })

      await test.step('APP-PAGES-GRAPH-029: a DB-table binding', async () => {
        await expect(
          startServerWithSchema(appWith({ ...VALID_GRAPH, dataSource: { table: 'invoices' } }))
        ).rejects.toThrow(/system/)
      })

      await test.step('APP-PAGES-GRAPH-030: half a publisher', async () => {
        await expect(
          startServerWithSchema(appWith({ ...VALID_GRAPH, publishes: { bindTo: 'org-selection' } }))
        ).rejects.toThrow(/param/)
      })

      await test.step('APP-PAGES-GRAPH-031: a layout the renderer cannot draw', async () => {
        await expect(
          startServerWithSchema(appWith({ ...VALID_GRAPH, layout: 'radial' }))
        ).rejects.toThrow(/radial/)
      })

      await test.step('APP-PAGES-GRAPH-040: a lane spine with no station track', async () => {
        await expect(
          startServerWithSchema(
            appWith({ ...VALID_LANES_GRAPH, lanes: { kinds: ['automation'], label: 'Mechanism' } })
          )
        ).rejects.toThrow(/stations/)
      })

      await test.step('APP-PAGES-GRAPH-032: a value outside a closed set', async () => {
        await expect(
          startServerWithSchema(
            appWith({ ...VALID_GRAPH, selection: { mode: 'single', reach: 'sideways' } })
          )
        ).rejects.toThrow(/sideways/)
      })

      await test.step('the valid config beside them boots and draws', async () => {
        // The control that makes all eight refusals mean something. Without it,
        // a graph that failed to boot under EVERY config would pass this file
        // top to bottom — the exact vacuity a refusal-only spec invites.
        await startServerWithSchema(appWith(VALID_GRAPH), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/organisation')
        await expect(page.locator('[data-component-type="graph"]')).toBeVisible()
        await expect(page.locator('[data-graph-drawing]')).toBeVisible()
      })

      {
        await test.step('APP-PAGES-GRAPH-REFUSAL-REGRESSION-2: the lanes mis-declarations are met at boot, and a valid lanes config still draws — APP-PAGES-GRAPH-040: a lane spine with no station track', async () => {
          await expect(
            startServerWithSchema(
              appWith({
                ...VALID_LANES_GRAPH,
                lanes: { kinds: ['automation'], label: 'Mechanism' },
              }),
              { freshDatabase: true }
            )
          ).rejects.toThrow(/stations/)
        })

        await test.step('APP-PAGES-GRAPH-041: both layouts declared at once', async () => {
          const boot = startServerWithSchema(
            appWith({ ...VALID_LANES_GRAPH, columns: VALID_GRAPH.columns })
          )
          await expect(boot).rejects.toThrow(/columns/)
          await expect(boot).rejects.toThrow(/lanes/)
        })

        await test.step('the valid lanes config beside them boots and draws', async () => {
          // The same control the first regression carries, and needed here for the same reason: two
          // refusals about `lanes` would both pass on a build that did not admit the layout at all.
          await startServerWithSchema(appWith(VALID_LANES_GRAPH), { adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/organisation')
          await expect(page.locator('[data-component-type="graph"]')).toBeVisible()
          await expect(page.locator('[data-graph-drawing]')).toBeVisible()
          await expect(page.locator('[data-graph-lane]').first()).toBeVisible()
        })
      }
    }
  )
})
