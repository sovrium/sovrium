/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `$record.<field>` in a component's TYPED fields
 *
 * User Story: US-PAGES-DESIGN-CONSOLE-RECORD-REFS-IN-ROW-TEMPLATES
 *
 * Source: src/presentation/render/resolve/record-substitution.ts — `substituteRecordInComponent`
 * Source: src/domain/models/app/pages/record-reference-validation.ts — family 14
 * Source: src/presentation/render/resolve/specimen-subject-resolver.ts
 *
 * ─── ONE DECLARATION, ONE ROW EACH ─────────────────────────────────────────
 *
 * `specimen.subject` already turns ninety kit pages into one by taking its type
 * from the ROUTE. The axis this file adds is the other one: a card INDEX, where
 * a single declaration draws one specimen per row of a read endpoint. Both are
 * the same trade — the count becomes a property of the data rather than of the
 * config — and the second is what a `/ui-kit` landing page is made of.
 *
 * ─── WHAT THIS PINS ────────────────────────────────────────────────────────
 *
 * `substituteRecordInComponent` fills `$record.*` in the TYPED fields of a component
 * (`specimen.subject.type`, `swatch.token`, `badge.foreground`) as in its `props`, `content`,
 * `dataSource` filters and `children`. A field it missed would reach the browser as the text
 * `$record.type`: the failure mode that looks most like success.
 *
 * `$record.` reaches every string LEAF, as `$param` does (`route-param-props-resolver.ts`), so a
 * typed field added later is covered by omission rather than by remembering. `-018` and `-022` are
 * the counterpart decode rules that make the reach safe: a reference with no record-binding
 * ancestor, and an axis with no subject, are both refused at BOOT rather than shipped as literal
 * text.
 *
 * ─── THE ONE THING A READER OF THIS FILE MUST NOT COPY ─────────────────────
 *
 * A specimen is addressable TWO ways and the choice belongs to the renderer,
 * not to the spec. Read {@link drawingOf} before adding an assertion about what
 * a row drew: a page-wide count of `[data-component="<type>"]` is a proxy for
 * the per-row claim rather than the claim, and it breaks in two directions —
 * when a renderer publishes its own name, and when the catalogue draws the same type twice.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Console Admin' }

/**
 * Two catalogued types nobody could confuse, both of which the catalogue DRAWS.
 *
 * Read off `GET /api/admin/schema/component-types`, which publishes every type
 * the registry knows — so the index below is one declaration over a set the
 * config never enumerates.
 *
 * Chosen for a second reason, and it is the one the assertions turn on: they
 * sit on OPPOSITE sides of the `nameSpecimen` contract, so between them they
 * cover both of its branches. See {@link drawingOf}.
 */
const RICH_TYPE = 'table'
const PLAIN_TYPE = 'badge'

/**
 * The element that IS the drawing of `type`, inside the row that named it.
 *
 * ─── TWO WAYS TO ADDRESS A SPECIMEN, AND THE CHOICE IS NOT OURS ────────────
 *
 * `nameSpecimen` (`specimen-subject-resolver.ts`) stamps `data-component: <the
 * subject>` onto the drawn root — but only when that root does not already
 * publish one, and it returns early when it does. The early return is
 * deliberate: overwriting would mint a second element claiming a name the
 * renderer already owns. So each catalogued type falls on one side or the
 * other, decided by its renderer:
 *
 *  - {@link PLAIN_TYPE} `badge` — drawn as a `container` of four badges, which
 *    publishes nothing, so the stamp lands and `[data-component="badge"]` IS
 *    the specimen. The STAMPED branch.
 *  - {@link RICH_TYPE} `table` — the island mount host publishes
 *    `data-component="data-table"` itself (`island-data-components.tsx`), so
 *    the stamp is dropped by design. The SELF-NAMING branch, and it is reached
 *    through `data-island` instead.
 *
 * `data-island` rather than the `data-component="data-table"` spelling: `data-island` is the
 * registry key and FOLLOWS the type; the two `data-component*` markers name the rendered surface
 * and do NOT. Keying on `data-island` binds this file to the half that moves WITH the type, so the
 * next rename carries it along.
 *
 * ─── SCOPED TO THE ROW, NEVER COUNTED ACROSS THE DOCUMENT ──────────────────
 *
 * `[data-component="<type>"]` at `toHaveCount(1)` page-wide would be a proxy for the per-row claim
 * rather than the claim, and it is false the moment the catalogue draws a type twice: the `preview`
 * type carries the specimen `subject: { type: 'badge', option: 'badgeVariant', value: 'outline' }`,
 * whose drawing takes the badge stamp through this same call. On the page below
 * `[data-component="badge"]` resolves to TWO, not one, for a reason that has nothing to do with
 * what `-017` claims. A row scope is immune to the catalogue growing, which is the property a card
 * index needs.
 */
const drawingOf = (page: Page, type: string) =>
  page
    .getByTestId(`type-card-${type}`)
    .locator(type === RICH_TYPE ? `[data-island="${type}"]` : `[data-component="${type}"]`)

/**
 * No `$record.` reference reached the reader UNRESOLVED.
 *
 * ─── THE DISTINCTION THIS DRAWS IS THE POINT, NOT A NARROWING ──────────────
 *
 * A bare "the document must not contain the substring `$record.`" would be UNSOUND — on this page
 * and on any page carrying a data-bound `list`. It conflates two opposite things:
 *
 *  - a reference that FAILED to resolve server-side and shipped as literal
 *    text — the defect this whole file exists to catch, and the one the header
 *    calls "the failure mode that looks most like success"; and
 *  - a reference that is MEANT to survive into the document, because its
 *    resolution belongs to the CLIENT. A `list` island's `itemTemplate` is
 *    serialized into `data-island-props` for the browser to expand per item.
 *    A `$record.` in there is the contract WORKING.
 *
 * The catalogue draws a `list` specimen, so `/kit` carries THREE such occurrences — `$record.name`,
 * `$record.role`, `$record.status` — every one inside `data-island-props`, none in visible text.
 *
 * ─── TWO CHECKS, BECAUSE NEITHER ALONE IS ENOUGH ───────────────────────────
 *
 * The VISIBLE-TEXT check is the criterion in the reader's terms and the one
 * that is legible six months from now. It is not sufficient on its own: a
 * failed substitution can land in an attribute (`href`, a `data-testid`) and
 * never become text.
 *
 * The MARKUP check covers that, over the document with every
 * `data-island-props` value removed — so it still sees a reference that leaked
 * into any other attribute, while the one serialized channel is excluded by
 * name rather than by weakening the match.
 *
 * What this deliberately does NOT catch: an OUTER row's reference wrongly
 * serialized into a nested island's props, which would look identical to a
 * legitimate inner template. Distinguishing those needs the expected template
 * to be named, which is a per-fixture claim rather than a blanket one — and
 * `-024` already pins nested-prop substitution directly.
 */
const expectNoUnresolvedRecordRefs = async (page: Page): Promise<void> => {
  const leak = await page.evaluate(() => {
    const html = document.documentElement.outerHTML
    return {
      inMarkup: html.replace(/data-island-props="[^"]*"/g, '').includes('$record.'),
      inText: (document.body.innerText || '').includes('$record.'),
    }
  })
  expect(leak.inText, 'an unresolved $record. reference is visible to the reader').toBe(false)
  expect(
    leak.inMarkup,
    'an unresolved $record. reference reached the document outside data-island-props'
  ).toBe(false)
}

/** The card index: ONE specimen declaration, one drawing per catalogued type. */
const kitIndexApp = {
  name: 'record-refs-kit-index',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'kit',
      name: 'kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'Every component type, as cards' },
      components: [
        {
          type: 'list',
          props: { id: 'type-cards' },
          dataSource: {
            system: { endpoint: '/api/admin/schema/component-types', rowsKey: 'items' },
          },
          children: [
            {
              type: 'specimen',
              subject: { type: '$record.type' },
              props: { 'data-testid': 'type-card-$record.type' },
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A row set whose values are NOT component types.
 *
 * `/api/admin/roles` returns one row per role the app knows (`admin`, `member`,
 * `viewer`), needs no seeding, and names nothing the catalogue can draw — so
 * every row's resolved subject is undrawable. That is the shape `-019` is about:
 * a value that only turns out to be wrong once a row supplies it.
 */
const undrawableRowsApp = {
  name: 'record-refs-undrawable',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'roles',
      name: 'roles',
      path: '/roles',
      meta: { lang: 'en-US', title: 'Roles', description: 'Roles, drawn as specimens' },
      components: [
        {
          type: 'list',
          props: { id: 'role-cards' },
          dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' } },
          children: [
            {
              type: 'text',
              props: { 'data-testid': 'role-label-$record.name' },
              content: 'Role: $record.name',
            },
            { type: 'specimen', subject: { type: '$record.name' } },
          ],
        },
      ],
    },
  ],
} as const

/** One page carrying the given components, and nothing that binds a record. */
const bare = (components: readonly unknown[]) => ({
  name: 'record-refs-unbound',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'Kit' },
      components,
    },
  ],
})

/**
 * A variant matrix from ONE declaration: one cell per value of `button`'s own
 * variant axis, read off `GET /api/admin/schema/component-types/button`.
 *
 * Seven variants by three sizes is twenty-one cells, and writing them out is
 * the ninety-page problem one axis down — which is why the axis is named beside
 * the subject rather than baked into a component literal.
 */
const variantMatrixApp = {
  name: 'record-refs-variant-matrix',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'matrix',
      name: 'matrix',
      path: '/matrix',
      meta: { lang: 'en-US', title: 'Matrix', description: 'Every variant of one type' },
      components: [
        {
          type: 'list',
          props: { id: 'variant-cells' },
          dataSource: {
            system: {
              endpoint: '/api/admin/schema/component-types/button',
              rowsKey: 'variants',
            },
          },
          children: [
            {
              type: 'specimen',
              subject: { type: 'button', variant: '$record.value' },
              props: { 'data-testid': 'cell-$record.value' },
            },
          ],
        },
      ],
    },
  ],
} as const

/** The design tokens, flattened to rows — real names AND real colour values. */
const tokenTableApp = {
  name: 'record-refs-token-table',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'tokens',
      name: 'tokens',
      path: '/tokens',
      meta: { lang: 'en-US', title: 'Tokens', description: 'Every token, as a row' },
      components: [
        {
          type: 'list',
          props: { id: 'token-rows' },
          dataSource: {
            system: {
              endpoint: '/api/admin/design-system/tokens',
              rowsKey: 'items',
              query: { flat: '1' },
            },
          },
          children: [
            {
              type: 'swatch',
              token: '$record.path',
              label: '$record.path',
              props: { 'data-testid': 'swatch-row' },
            },
            {
              type: 'badge',
              variant: 'contrast',
              foreground: '$record.value',
              background: '#ffffff',
              props: { 'data-testid': 'contrast-row' },
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DESIGN-CONSOLE-RECORD-REFS-IN-ROW-TEMPLATES: a row supplies a component’s typed fields', () => {
  test(
    'APP-PAGES-DESIGN-PRIMITIVES-017: should draw one specimen per row, each of the type ITS OWN row names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: One specimen declaration under a rows binding over the catalogue
      await startServerWithSchema(kitIndexApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The index is opened
      await page.goto('/kit')

      // THEN: Each card is addressable by its own row, which is what a fixed
      // island shape cannot mint and what keeps a console page on a builder.
      // The testid is minted from `$record.type`, so its presence is already
      // the substitution having run.
      await expect(page.getByTestId(`type-card-${RICH_TYPE}`)).toBeVisible()
      await expect(page.getByTestId(`type-card-${PLAIN_TYPE}`)).toBeVisible()

      // AND — THE PER-ROW CLAIM. Each row holds the drawing of the type ITS OWN
      // row named, and the two rows drew different things.
      //
      // Both halves are needed and neither is sufficient. A page that drew one
      // hardcoded specimen satisfies either positive alone; a page that drew
      // BOTH types in EVERY row satisfies both positives together, and is
      // precisely a config that ignored the row. The cross-negatives below are
      // what separate "one declaration resolved per row" from "one declaration
      // drew the whole catalogue everywhere", which is the claim's real risk.
      //
      // See {@link drawingOf} for why the two types are reached through two
      // different attributes — a difference the renderers impose, not a
      // preference.
      await expect(drawingOf(page, RICH_TYPE)).toHaveCount(1)
      await expect(drawingOf(page, PLAIN_TYPE)).toHaveCount(1)
      await expect(
        page.getByTestId(`type-card-${PLAIN_TYPE}`).locator(`[data-island="${RICH_TYPE}"]`),
        `the ${PLAIN_TYPE} row drew a ${RICH_TYPE}`
      ).toHaveCount(0)
      await expect(
        page.getByTestId(`type-card-${RICH_TYPE}`).locator(`[data-component="${PLAIN_TYPE}"]`),
        `the ${RICH_TYPE} row drew a ${PLAIN_TYPE}`
      ).toHaveCount(0)

      // AND: No reference reaches the reader UNRESOLVED. This page mounts a
      // `list` specimen, whose `itemTemplate` legitimately carries `$record.`
      // into `data-island-props` for the browser to expand — so the assertion
      // has to tell a server-side failure from a client-side contract, which
      // is what {@link expectNoUnresolvedRecordRefs} is for.
      await expectNoUnresolvedRecordRefs(page)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-018: should refuse at BOOT a $record reference with no row to resolve it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A specimen naming a row field, with nothing above it that binds a
      // row
      // WHEN: The server is asked to start on it
      // THEN: It refuses, NAMING the field. The substitution runs as a
      // row is expanded from its template, so here it resolves to nothing and
      // the literal text reaches the browser — a page that looks built rather
      // than one that fails.
      await expect(
        startServerWithSchema(bare([{ type: 'specimen', subject: { type: '$record.type' } }]))
      ).rejects.toThrow(/\$record\.type[\s\S]*no record-binding ancestor/)

      // AND: The same answer for any other typed field, because the rule reads
      // string LEAVES rather than a list of keys — which is the only shape that
      // does not silently stop covering each field added after it.
      await expect(
        startServerWithSchema(bare([{ type: 'swatch', token: '$record.path' }]))
      ).rejects.toThrow(/\$record\.path/)

      // AND — THE POSITIVE CONTROL: the identical reference boots under a rows
      // binding. Without it, every refusal above passes against a build that
      // refuses `$record.` everywhere, which would make the feature impossible
      // rather than guarded.
      await startServerWithSchema(kitIndexApp, { adminBootstrap: ADMIN })
      expect((await page.request.get('/api/health')).status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-019: should report an undrawable resolved subject in ITS OWN row, not 404 the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A rows binding whose values name no component type at all
      await startServerWithSchema(undrawableRowsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The page is requested
      const response = await page.request.get('/roles')

      // THEN: It answers 200. A `$param` subject that names no drawable type is
      // the page's own 404, because a URL segment is one fact about one request
      // — but a row is one of many, and blanking an index because its eleventh
      // row is undrawable loses the ten that were fine.
      expect(response.status()).toBe(200)

      await page.goto('/roles')

      // AND: The rows around it still render, which is what "not 404" has to
      // mean concretely — the page is not merely a 200 with nothing in it.
      await expect(page.getByTestId('role-label-admin')).toBeVisible()
      await expect(page.getByTestId('role-label-member')).toBeVisible()

      // AND: The undrawable subject is REPORTED where it sits, through the
      // catalogue's existing refusal state rather than a new vocabulary.
      await expect(page.locator('[data-design-specimen-state]')).not.toHaveCount(0)

      // AND: Nothing was drawn for it. Without this half the assertion above
      // passes against a frame that both reported and drew.
      await expect(page.locator('[data-component="admin"]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-020: should let a swatch and a contrast badge take their values from the row too',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The flattened token listing, with one swatch and one badge per row
      await startServerWithSchema(tokenTableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The table is opened
      await page.goto('/tokens')

      // THEN: Many rows rendered, not one. `-017` proves the reach for
      // `specimen`; this proves the rule is about string LEAVES rather than
      // about one component's one field — which is the difference between a
      // fix and a special case.
      expect(await page.getByTestId('swatch-row').count()).toBeGreaterThan(1)
      expect(await page.getByTestId('contrast-row').count()).toBeGreaterThan(1)

      // AND: Each swatch is captioned with its own token's path, so the value
      // came from the row rather than from the declaration
      await expect(page.getByTestId('swatch-row').first()).not.toContainText('$record.')

      // AND: A badge states a measured ratio, which it cannot do unless its
      // `foreground` resolved to a real colour out of the row
      await expect(page.getByTestId('contrast-row').first()).toContainText(/\d\.\d{1,2}\s*:\s*1/)

      // AND: No reference survives into the document at all
      await expectNoUnresolvedRecordRefs(page)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-021: should draw one cell per axis value, and refuse an unknown one in place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: One specimen declaration whose VARIANT comes from the row
      await startServerWithSchema(variantMatrixApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The matrix is opened
      await page.goto('/matrix')

      // THEN: One cell per variant the type declares, each addressable by its
      // own value — twenty-one cells from one declaration is the whole point,
      // and a page that drew a single button satisfies neither half.
      await expect(page.getByTestId('cell-destructive')).toBeVisible()
      await expect(page.getByTestId('cell-ghost')).toBeVisible()

      // AND: Each cell is drawn IN its variant, not merely labelled with it.
      // Without this the criterion passes against a page that drew seven
      // identical default buttons under seven different testids.
      const drawn = page.getByTestId('cell-destructive').locator('[data-component="button"]')
      await expect(drawn).toHaveCount(1)
      await expect(drawn).not.toHaveAttribute('class', /^$/)
      expect(await page.getByTestId('cell-destructive').innerHTML()).not.toEqual(
        await page.getByTestId('cell-ghost').innerHTML()
      )

      // AND: No reference survives into the document
      await expectNoUnresolvedRecordRefs(page)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-022: should refuse at BOOT an axis with no subject to apply it to',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A subject naming an axis but no TYPE
      // WHEN: The server is asked to start on it
      // THEN: It refuses, by a cross-field rule, which is why the assertion names a sentence rather
      // than a decoder shape.
      //
      // ─── WHY THIS IS NOT A FIELD-LEVEL `Missing key` ──────────────────────
      //
      // `subject.type` is optional beside `subject.component` — the operator's own template, drawn
      // by name — because a subject naming a template legitimately has none.
      //
      // With both optional, "exactly one of these" is a cross-field rule (`validateSpecimen`,
      // `design-console-component-validation.ts`), and the refusal is that rule's own sentence.
      //
      // The SENTENCE is asserted rather than the bare fact of throwing, and
      // that is load-bearing rather than fussy: `startServerWithSchema` rejects
      // for any boot failure whatever — a port collision, a migration, a typo
      // elsewhere in the fixture — so `rejects.toThrow()` alone would pass
      // against a build that had never heard of a specimen.
      await expect(
        startServerWithSchema(bare([{ type: 'specimen', subject: { variant: 'destructive' } }]))
      ).rejects.toThrow(/neither 'component' nor 'subject'[\s\S]*nothing to draw/)

      // AND: An axis on a subject declared BESIDE a written-out component is
      // refused too — by the mutual-exclusion rule that already governs the two
      // authoring forms, one layer above the axis.
      await expect(
        startServerWithSchema(
          bare([
            {
              type: 'specimen',
              component: { type: 'badge' },
              subject: { type: 'button', variant: 'destructive' },
            },
          ])
        )
      ).rejects.toThrow(/mutually exclusive/)

      // AND — THE POSITIVE CONTROL: the same axis beside a NAMED subject boots.
      // Without it the refusal above passes against a build that refuses every
      // axis, which would make the feature impossible rather than guarded.
      await startServerWithSchema(
        bare([{ type: 'specimen', subject: { type: 'button', variant: 'destructive' } }])
      )
      expect((await page.request.get('/api/health')).status()).toBe(200)
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
//
// Numbered `-REGRESSION-4` because the family already has a `-REGRESSION` (the
// four primitives on one page), a `-REGRESSION-2` (the motion page) and a
// `-REGRESSION-3` (the routed kit page), and one ID may name only one test.
//
// ─── THE REFUSAL RUNS FIRST ─────────────────────────────────────────────────
//
// `-018` boots servers that must FAIL, so it runs before the one page the other
// three share is booted: a refusal asserted after a live server is a refusal
// that may have been answered by the wrong process.
/**
 * A token ladder: one declaration, one bar per row, each bar drawn AT the width
 * its own row measures.
 *
 * `/api/admin/design-system/tokens?group=spacing` publishes `{ path, value, … }`
 * per declared spacing token, so the width belongs to the row and nothing else
 * on the page knows it. There is no arithmetic in a config page and no class
 * that could be composed per row, so `style` is the only place the value can
 * land — and `props.style` is a nested object.
 */
const tokenLadderApp = {
  name: 'record-refs-token-ladder',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  design: { spacing: { gap: '8px', section: '64px' } },
  pages: [
    {
      id: 'ladder',
      name: 'ladder',
      path: '/ladder',
      meta: { lang: 'en-US', title: 'Ladder', description: 'Spacing, drawn at its own width' },
      components: [
        {
          type: 'list',
          props: { id: 'spacing-bars' },
          dataSource: {
            system: {
              endpoint: '/api/admin/design-system/tokens?group=spacing',
              rowsKey: 'items',
            },
          },
          children: [
            {
              type: 'container',
              element: 'div',
              props: {
                'data-testid': 'bar-$record.leaf',
                style: { width: '$record.value', height: '4px' },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

test(
  'APP-PAGES-DESIGN-PRIMITIVES-024: should substitute `$record.*` into a NESTED prop leaf, at parity with `$param`',
  { tag: ['@spec', '@domain:pages'] },
  async ({ page, startServerWithSchema, signIn }) => {
    // A row value reaches the NESTED leaves of `props`, not its top level alone. Missed, `style: {
    // width: '$record.value' }` would reach the browser as the literal text and the bar would draw
    // at its default width — the failure mode that looks most like success.
    //
    // `$param` reaches every string LEAF for the reason this file's header gives, and its own
    // module says why: "enumerating the keys a route value is useful in means the pass silently
    // stops covering each new one, which is a gap that fails exactly the way the thing it guards
    // does: in silence." `$record` follows the same rule.
    //
    // GIVEN: An admin over an app declaring two spacing tokens an order of
    // magnitude apart
    await startServerWithSchema(tokenLadderApp, { adminBootstrap: ADMIN })
    await signIn({ email: ADMIN.email, password: ADMIN.password })

    // WHEN: The ladder is opened
    await page.goto('/ladder')

    // THEN: Both rows drew — the positive control, without which the widths
    // below could be measuring nothing
    await expect(page.getByTestId('bar-gap')).toBeVisible()
    await expect(page.getByTestId('bar-section')).toBeVisible()

    // AND: Each bar is AT the width its own row carries. Rounded, because a
    // layout may sub-pixel; exact enough that a literal `$record.value` (which
    // is not a length, so the bar keeps its default width) cannot pass.
    const widthOf = async (testId: string) =>
      Math.round((await page.getByTestId(testId).boundingBox())?.width ?? -1)
    expect(await widthOf('bar-gap')).toBe(8)
    expect(await widthOf('bar-section')).toBe(64)

    // AND: the two DIFFER, which is what separates a per-row substitution from
    // one value applied to every bar
    expect(await widthOf('bar-gap')).not.toBe(await widthOf('bar-section'))
  }
)

/**
 * The same shape over a DATABASE table — a row a visitor can write.
 *
 * The theme groups validate their own values (a spacing token holding `url(...)` never reaches the
 * facet at all), so `-024` needs no guard there. It does here: a page may bind a row template to
 * any table and write any of its fields into a style, and a table field is the one row value an
 * operator does not author.
 */
const userStyledApp = {
  name: 'record-refs-style-guard',
  tables: [
    {
      name: 'bars',
      fields: [
        { name: 'label', type: 'single-line-text' as const },
        { name: 'width', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'bars',
      name: 'bars',
      path: '/bars',
      meta: { lang: 'en-US', title: 'Bars', description: 'Rows drawn at their own width' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'user-bars' },
          dataSource: { table: 'bars' },
          children: [
            {
              type: 'container' as const,
              element: 'div' as const,
              props: {
                'data-testid': 'bar-$record.label',
                style: { width: '$record.width', height: '4px' },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

test(
  'APP-PAGES-DESIGN-PRIMITIVES-025: should keep a record-supplied style value from smuggling an external reference into a declaration',
  { tag: ['@spec', '@domain:pages'] },
  async ({ page, startServerWithSchema, executeQuery }) => {
    // `-024` lets ROW data reach a CSS declaration. For a theme token that is harmless — every
    // group validates its own values, and a spacing token holding `url(...)` never reaches the
    // facet. For a TABLE row it is not: a page may bind a row template to any table, and a table
    // field is the one row value an operator does not author.
    //
    // The guard has the shape of the one a level up: `validateTailwindClassList` refuses `url(`,
    // `image-set(`, `attr(` and `expression(` inside a `className`, for exactly this reason. A
    // style value cannot introduce a selector, but `url(` in one is still a request to a third
    // party made on the reader's behalf from a value the operator never saw.
    //
    // GIVEN: A page drawing one bar per row at the row's own width
    await startServerWithSchema(userStyledApp)

    // AND: two rows — one ordinary, one carrying an external reference
    await executeQuery([
      "INSERT INTO bars (label, width) VALUES ('ok', '8px')",
      "INSERT INTO bars (label, width) VALUES ('hostile', 'url(https://example.invalid/x.png)')",
    ])

    // WHEN: The page is served
    const html = await (await page.request.get('/bars')).text()

    // THEN: Both rows drew — the positive control. The guard must drop the
    // DECLARATION, not the element: losing a whole row to one bad value leaves
    // an operator with nothing to look at and no idea why.
    expect(html).toContain('bar-ok')
    expect(html).toContain('bar-hostile')

    // AND: the ordinary value survived, so the guard is not simply refusing
    // every record-supplied style
    expect(html).toContain('8px')

    // AND: the external reference is not in the bytes
    expect(html).not.toContain('example.invalid')
    expect(html).not.toContain('url(')
  }
)

// ============================================================================

test(
  'APP-PAGES-DESIGN-PRIMITIVES-REGRESSION-4: an author can index a component kit from one declaration',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema, signIn, executeQuery }) => {
    await test.step('APP-PAGES-DESIGN-PRIMITIVES-018: a reference with no row is refused at boot', async () => {
      await expect(
        startServerWithSchema(bare([{ type: 'specimen', subject: { type: '$record.type' } }]))
      ).rejects.toThrow(/\$record\.type[\s\S]*no record-binding ancestor/)
    })

    await startServerWithSchema(kitIndexApp, { adminBootstrap: ADMIN })
    await signIn({ email: ADMIN.email, password: ADMIN.password })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-017: one declaration draws one specimen per row', async () => {
      await page.goto('/kit')
      await expect(page.getByTestId(`type-card-${PLAIN_TYPE}`)).toBeVisible()
      await expect(drawingOf(page, RICH_TYPE)).toHaveCount(1)
      await expect(drawingOf(page, PLAIN_TYPE)).toHaveCount(1)
      await expect(
        page.getByTestId(`type-card-${PLAIN_TYPE}`).locator(`[data-island="${RICH_TYPE}"]`),
        `the ${PLAIN_TYPE} row drew a ${RICH_TYPE}`
      ).toHaveCount(0)
      await expectNoUnresolvedRecordRefs(page)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-019: an undrawable row is reported in place', async () => {
      await startServerWithSchema(undrawableRowsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await page.request.get('/roles')).status()).toBe(200)
      await page.goto('/roles')
      await expect(page.getByTestId('role-label-admin')).toBeVisible()
      await expect(page.locator('[data-design-specimen-state]')).not.toHaveCount(0)
      await expect(page.locator('[data-component="admin"]')).toHaveCount(0)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-022: an axis with no subject is refused at boot', async () => {
      // The cross-field rule's own sentence, not a decoder shape — see `-022`
      // itself for why no field-level `Missing key` fires.
      await expect(
        startServerWithSchema(bare([{ type: 'specimen', subject: { variant: 'destructive' } }]))
      ).rejects.toThrow(/neither 'component' nor 'subject'[\s\S]*nothing to draw/)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-021: one cell per axis value, drawn IN it', async () => {
      await startServerWithSchema(variantMatrixApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/matrix')
      await expect(page.getByTestId('cell-destructive')).toBeVisible()
      expect(await page.getByTestId('cell-destructive').innerHTML()).not.toEqual(
        await page.getByTestId('cell-ghost').innerHTML()
      )
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-020: a swatch and a badge take their values from the row', async () => {
      await startServerWithSchema(tokenTableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/tokens')
      expect(await page.getByTestId('swatch-row').count()).toBeGreaterThan(1)
      await expect(page.getByTestId('contrast-row').first()).toContainText(/\d\.\d{1,2}\s*:\s*1/)
      await expectNoUnresolvedRecordRefs(page)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-024: a $record reference reaches a NESTED prop leaf', async () => {
      await startServerWithSchema(tokenLadderApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/ladder')

      // Both rows drew — the positive control, without which the widths below
      // could be measuring nothing.
      await expect(page.getByTestId('bar-gap')).toBeVisible()
      await expect(page.getByTestId('bar-section')).toBeVisible()

      // Each bar is AT the width its own row carries. A literal `$record.value`
      // is not a length, so the bar would keep its default width and neither
      // number below could hold.
      const widthOf = async (testId: string) =>
        Math.round((await page.getByTestId(testId).boundingBox())?.width ?? -1)
      expect(await widthOf('bar-gap')).toBe(8)
      expect(await widthOf('bar-section')).toBe(64)
      expect(await widthOf('bar-gap')).not.toBe(await widthOf('bar-section'))
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-025: a record-supplied style value cannot smuggle an external reference in', async () => {
      await startServerWithSchema(userStyledApp)
      await executeQuery([
        "INSERT INTO bars (label, width) VALUES ('ok', '8px')",
        "INSERT INTO bars (label, width) VALUES ('hostile', 'url(https://example.invalid/x.png)')",
      ])
      const html = await (await page.request.get('/bars')).text()

      // Both rows drew: the guard drops the DECLARATION, not the element —
      // losing a whole row to one bad value leaves an operator with nothing to
      // look at and no idea why.
      expect(html).toContain('bar-ok')
      expect(html).toContain('bar-hostile')
      // And the ordinary value survived, so the guard is not refusing every
      // record-supplied style.
      expect(html).toContain('8px')
      expect(html).not.toContain('example.invalid')
      expect(html).not.toContain('url(')
    })
  }
)
