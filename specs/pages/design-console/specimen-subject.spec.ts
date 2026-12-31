/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `specimen.subject` — a specimen that NAMES its subject
 *
 * User Story: US-PAGES-DESIGN-CONSOLE-SPECIMEN-SUBJECT
 *
 * Source: src/domain/models/app/pages/components/component-types/specialty/specimen.ts,
 *         src/domain/models/app/design/design-console-component-validation.ts
 *
 * ─── ONE PAGE, NOT NINETY ──────────────────────────────────────────────────
 *
 * `specimen.component` holds a component LITERAL, so one declaration draws one
 * type — and a per-type kit route would need one page per catalogued type.
 * There is no `$param` substitution into a component's `type`, because that
 * `type` is the discriminant the union decodes on. So a specimen may instead
 * NAME its subject, and the engine draws its own catalogue specimen for it.
 *
 * Every criterion below therefore contrasts TWO URLs against ONE config: a
 * single-URL assertion passes identically against a page that hardcoded its
 * subject, which is the whole thing this field exists to avoid.
 */

/** A rich type and a plain one — two drawings nobody could confuse. */
const RICH_TYPE = 'table'
const PLAIN_TYPE = 'badge'

/**
 * The element that IS the drawing of `type`, inside `container`.
 *
 * ─── A SPECIMEN IS ADDRESSABLE TWO WAYS, AND THE RENDERER DECIDES WHICH ────
 *
 * `nameSpecimen` (`specimen-subject-resolver.ts`) stamps `data-component: <the
 * subject>` on the drawn root — but ONLY when that root does not already
 * publish one, returning early when it does. The early return is deliberate:
 * overwriting would mint a second element claiming a name the renderer owns.
 * So each type falls on one side, not by our choice:
 *
 *  - {@link PLAIN_TYPE} `badge` — drawn as a `container` of four badges, which
 *    publishes nothing, so the stamp lands. The STAMPED branch.
 *  - {@link RICH_TYPE} `table` — the island mount host publishes
 *    `data-component="data-table"` itself (`island-data-components.tsx`), so
 *    the stamp is DROPPED by design. Reached through `data-island` instead.
 *
 * `data-island` and not the `data-component="data-table"` spelling: `data-island` is the registry
 * key and FOLLOWS the type, the two `data-component*` markers name the rendered surface and do NOT.
 * Keying on `data-island` binds this file to the half that moves WITH the type, so the next rename
 * carries it along.
 *
 * ─── WHY THIS IS A HELPER ──────────────────────────────────────────────────
 *
 * Several assertions of this file read a drawing, in both polarities.
 *
 * An assertion of `toHaveCount(0)` on a stamp nothing emits passes whether or not the page drew a
 * table, so "the other type is NOT drawn" would assert nothing. Routing every site — both types,
 * both polarities — through one function is what makes the negatives discriminate, and leaves
 * exactly one place to change if `badge`'s renderer ever publishes its own name too.
 */
const drawingIn = (container: Locator, type: string): Locator =>
  container.locator(type === RICH_TYPE ? `[data-island="${type}"]` : `[data-component="${type}"]`)

/**
 * A type an AUTHOR may never point a `specimen` at — the DECODE-time refusal.
 *
 * `form`'s bound modes emit a live submit control — the control ADR-022 A3
 * clause 2 names — so a config naming it as a subject is refused before a
 * process listens (`SPECIMEN_REFUSED_TYPES`, which holds `form` and `specimen`
 * and nothing else).
 */
const REFUSED_TYPE = 'form'

/**
 * A type the catalogue documents but does NOT DRAW — the RENDER-time refusal.
 *
 * ─── WHY THIS IS NOT `form` ────────────────────────────────────────────────
 *
 * `form` is refused to an author by name, but its BARE mode carries no action and no submit path —
 * the shape ADR-022 A3 clause 1 names in so many words — so the catalogue draws that, and
 * `/kit/form` is a drawing rather than a refusal. The two properties are separate, and each
 * criterion below names the one it is actually about.
 *
 * `dialog` opens as a modal over the whole page and makes the rest of the
 * document inert while it is open, so it has no resting appearance to put in a
 * preview frame: the catalogue itself refuses it, with `not-previewable`
 * (`overlayRefusal`, `catalog-specimens/interaction.ts`). It is the type `schema-endpoints.spec.ts`
 * names as its own `UNDRAWN_TYPE`.
 */
const UNDRAWN_TYPE = 'dialog'

const buildApp = (components: readonly unknown[], path = '/kit/:type') => ({
  name: 'design-console-subject-app',
  pages: [
    {
      name: 'Kit',
      path,
      meta: { lang: 'en-US', title: 'Kit', description: 'One page per component type' },
      components,
    },
  ],
})

/** The one page every criterion below boots: a routed subject, nothing else. */
const routedKit = () =>
  buildApp([
    {
      type: 'specimen',
      subject: { type: '$param.type' },
      showSnippet: true,
      props: { 'data-testid': 'kit' },
    },
  ])

test.describe('US-PAGES-DESIGN-CONSOLE-SPECIMEN-SUBJECT: one kit page serving every component type', () => {
  test(
    'APP-PAGES-DESIGN-PRIMITIVES-013: should draw the type the ROUTE names, so one page serves two different types',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One page whose specimen names its subject from the route
      await startServerWithSchema(routedKit())

      // WHEN: The page is opened at one type
      await page.goto(`/kit/${RICH_TYPE}`)

      // THEN: The engine's own specimen for THAT type is drawn — the row the
      // catalogue already serves, with the illustrative props each type needs
      // to be a specimen OF something. Re-deriving those per page is how a kit
      // ends up documenting markup the app does not emit: rendered bare, a
      // `select` is an empty box.
      const kit = page.getByTestId('kit')
      await expect(drawingIn(kit, RICH_TYPE)).toHaveCount(1)

      // AND: The other type is NOT drawn. Without this half, the assertion
      // above passes against a page that drew every catalogued type at once.
      await expect(drawingIn(kit, PLAIN_TYPE)).toHaveCount(0)

      // WHEN: The SAME page is opened at the other type
      await page.goto(`/kit/${PLAIN_TYPE}`)

      // THEN: The drawing follows the route. This is the criterion: one config,
      // two URLs, two subjects. A page that hardcoded its subject satisfies
      // every assertion above and fails here.
      await expect(drawingIn(kit, PLAIN_TYPE)).toHaveCount(1)
      await expect(drawingIn(kit, RICH_TYPE)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-014: should 404 a segment naming no drawable type, rather than drawing nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same one-page kit
      await startServerWithSchema(routedKit())

      // THE POSITIVE CONTROL FIRST. A 404 for an unknown type is byte-identical
      // to a 404 for "this page was never served", so a known type must answer
      // 200 in this same session before any refusal below says anything at all.
      expect((await page.request.get(`/kit/${RICH_TYPE}`)).status()).toBe(200)

      // WHEN: A segment that names no catalogued type is requested
      // THEN: The page 404s rather than rendering an empty frame. Both halves
      // matter: a mistyped URL that silently rendered SOME page makes a broken
      // link look live, and an empty frame leaves a reader believing the type
      // has no specimen rather than no existence.
      expect((await page.request.get('/kit/buton')).status()).toBe(404)

      // AND: A type the catalogue documents but does not DRAW gets the same
      // answer. The refusal is about the preview FRAME, so reaching the type
      // through a URL does not make it drawable — and 404 rather than an
      // explanatory page, for the anti-enumeration reason every route parser
      // here gives.
      expect((await page.request.get(`/kit/${UNDRAWN_TYPE}`)).status()).toBe(404)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-015: should draw a subject named by LITERAL exactly as one named by route',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page naming its subject outright — the form an author uses on
      // a hand-built kit page rather than a routed one
      await startServerWithSchema(
        buildApp(
          [
            {
              type: 'specimen',
              subject: { type: RICH_TYPE },
              showSnippet: true,
              props: { 'data-testid': 'named' },
            },
            {
              type: 'specimen',
              component: { type: PLAIN_TYPE, content: 'Written out' },
              props: { 'data-testid': 'written' },
            },
          ],
          '/kit'
        )
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The named subject draws the engine's specimen for that type
      await expect(drawingIn(page.getByTestId('named'), RICH_TYPE)).toHaveCount(1)

      // AND: A written-out component still draws beside it, unchanged. The two
      // forms are alternatives on one component rather than two components, so `subject` leaves
      // what `component` does alone.
      await expect(drawingIn(page.getByTestId('written'), PLAIN_TYPE)).toHaveCount(1)
      await expect(page.getByTestId('written')).toContainText('Written out')
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-016: should refuse at BOOT a specimen that draws two things, nothing, or a subject that resolves to nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A specimen declaring BOTH ways of saying what it draws
      // WHEN: The server is asked to start on it
      // THEN: It refuses. There is no defensible precedence between them, so
      // guessing would silently discard one — along with the snippet projected
      // from it, which is the reader's copy-paste.
      await expect(
        startServerWithSchema(
          buildApp([
            { type: 'specimen', component: { type: PLAIN_TYPE }, subject: { type: RICH_TYPE } },
          ])
        )
      ).rejects.toThrow(/mutually exclusive/)

      // AND: One declaring NEITHER is refused too — the same defect read from
      // the other end, and a frame with nothing in it.
      await expect(startServerWithSchema(buildApp([{ type: 'specimen' }]))).rejects.toThrow(
        /nothing to draw/
      )

      // AND: A literal naming no catalogued type is refused. `buton` is a typo
      // the catalogue can see, and the alternative to seeing it is a kit page
      // with a hole in it.
      await expect(
        startServerWithSchema(buildApp([{ type: 'specimen', subject: { type: 'buton' } }]))
      ).rejects.toThrow(/not a catalogued component type/)

      // AND: A literal naming a type a specimen may never draw is refused by
      // NAME exactly as it is by value — the refusal is about the frame, not
      // about how the type was reached.
      await expect(
        startServerWithSchema(buildApp([{ type: 'specimen', subject: { type: REFUSED_TYPE } }]))
      ).rejects.toThrow(/not about how the type was reached/)

      // AND: A `$param` naming a segment the page's path never declares is
      // refused. It would resolve to nothing on EVERY url rather than failing
      // on one, which is the silence a decode-time rule exists to break.
      await expect(
        startServerWithSchema(
          buildApp([{ type: 'specimen', subject: { type: '$param.kind' } }], '/kit/:type')
        )
      ).rejects.toThrow(/declares no ":kind" segment/)

      // AND — THE POSITIVE CONTROL, narrowed to what the five refusals claim: a
      // config identical but for the subject boots. Without it every assertion
      // above passes against a build that refuses every specimen, or one whose
      // boot fails for a reason of its own.
      await startServerWithSchema(routedKit())

      // The refused configs never reach this point, so a live server IS the
      // discriminating fact — and asking the health endpoint rather than the
      // page keeps the control clear of the renderer, which is `-013`'s claim.
      expect((await page.request.get('/api/health')).status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-023: should report a refused type in place, not 404, once the PAGE has vouched for the segment',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // ─── THE OTHER POLARITY OF `-014`, AND WHY IT IS NOT A CONTRADICTION ───
      //
      // `-014` 404s `/kit/form` on a page that says nothing about which segments
      // it serves. With nothing else to go on, the only authority on "is this URL
      // real" is the specimen — and a specimen that cannot draw the named type
      // has no page to show.
      //
      // A page declaring `params` has said which URLs it serves, and THAT
      // statement is the authority. `form` is a catalogued type, so
      // `/kit/form` is one of this page's URLs whatever any single component can
      // draw; the specimen reports its refusal where it stands, exactly as it
      // does for one row of an index. Without this rule, adding a specimen to a
      // page would silently narrow which URLs the page serves — and
      // `ADMIN-DESIGN-SYSTEM-093`, which requires a documentation page for every
      // catalogued type INCLUDING the two the catalogue refuses to draw, could
      // never be satisfied by a config page at all.
      //
      // GIVEN: The routed kit, now vouching for its own segment.
      //
      // The set is a TABLE rather than the component catalogue, because the
      // catalogue read is admin-gated and this criterion is about the primitive,
      // not about the console. What matters is only that the declared set
      // contains a drawable type and a refused one.
      await startServerWithSchema({
        ...buildApp([
          {
            type: 'specimen',
            subject: { type: '$param.type' },
            props: { 'data-testid': 'kit' },
          },
        ]),
        tables: [
          {
            id: 1,
            name: 'served_types',
            permissions: { read: 'all' },
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'Kit',
            path: '/kit/:type',
            meta: { lang: 'en-US', title: 'Kit', description: 'One page per component type' },
            params: {
              type: {
                system: { endpoint: '/api/tables/served_types/records', rowsKey: 'records' },
                valueKey: 'name',
              },
            },
            components: [
              {
                type: 'specimen',
                subject: { type: '$param.type' },
                props: { 'data-testid': 'kit' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        `INSERT INTO served_types (name) VALUES ('${RICH_TYPE}'), ('${UNDRAWN_TYPE}')`
      )

      // THE CONTROL FIRST: a drawable type still draws
      await page.goto(`/kit/${RICH_TYPE}`)
      await expect(drawingIn(page.getByTestId('kit'), RICH_TYPE)).toHaveCount(1)

      // WHEN: A catalogued type the catalogue REFUSES to draw is requested
      const refused = await page.request.get(`/kit/${UNDRAWN_TYPE}`)

      // THEN: 200 — the page said this segment is one of its own
      expect(refused.status()).toBe(200)

      // AND: the refusal is reported where the drawing would have been, so the
      // reader learns the type exists and why it is not drawn — rather than
      // meeting a 404 that says the type does not exist
      //
      // The state is one of the catalogue's THREE refusal reasons, not the
      // word `refused`. That vocabulary is `no-renderer | not-previewable |
      // needs-data-source` (`catalog-specimens/index.ts`, each value documented
      // with the reason it is distinct), it is what the renderer stamps, and other criteria pin
      // literals from it — `ADMIN-DESIGN-SYSTEM-SCHEMA-015` reads `not-previewable` off {@link
      // UNDRAWN_TYPE} and `needs-data-source` off `record-field`. `refused` is the API summary
      // row's boolean-shaped GATE (`componentTypeSummary.specimenState`), a different field for a
      // different job; asserting it here would require the renderer to stop saying WHICH kind of
      // refusal this is, which is the one thing the attribute exists to say. Matched as the set
      // rather than as one literal, exactly as `ADMIN-DESIGN-SYSTEM-106` matches a refused card, so
      // this criterion pins the REPORTING and leaves the catalogue free to re-classify one type.
      await page.goto(`/kit/${UNDRAWN_TYPE}`)
      await expect(page.getByTestId('kit')).toHaveAttribute(
        'data-design-specimen-state',
        /not-previewable|no-renderer|needs-data-source/
      )
      await expect(page.getByTestId('kit').locator('[data-component]')).toHaveCount(0)

      // AND — THE HALF THAT KEEPS THE PAGE'S VOUCH FROM MEANING "everything".
      // A segment the source does not supply still 404s, so the declaration
      // widened the answer for a REFUSED type and for nothing else.
      expect((await page.request.get('/kit/buton')).status()).toBe(404)
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
//
// Numbered `-REGRESSION-3` because the family already has a `-REGRESSION` (the
// four primitives on one page) and a `-REGRESSION-2` (the motion page), and one
// ID may name only one test.
//
// ─── THE REFUSALS RUN FIRST ─────────────────────────────────────────────────
//
// `-016`'s configs are refused before a process listens, so running them first
// leaves nothing behind; running them last would tear down the server the
// routed steps depend on.
// ============================================================================

test(
  'APP-PAGES-DESIGN-PRIMITIVES-REGRESSION-3: one config page documents every component type',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema, executeQuery }) => {
    await test.step('APP-PAGES-DESIGN-PRIMITIVES-016: Refuse a specimen that draws two things, nothing, or an unresolvable subject', async () => {
      await expect(
        startServerWithSchema(
          buildApp([
            { type: 'specimen', component: { type: PLAIN_TYPE }, subject: { type: RICH_TYPE } },
          ])
        )
      ).rejects.toThrow(/mutually exclusive/)
      await expect(startServerWithSchema(buildApp([{ type: 'specimen' }]))).rejects.toThrow(
        /nothing to draw/
      )
      await expect(
        startServerWithSchema(buildApp([{ type: 'specimen', subject: { type: 'buton' } }]))
      ).rejects.toThrow(/not a catalogued component type/)
      await expect(
        startServerWithSchema(buildApp([{ type: 'specimen', subject: { type: REFUSED_TYPE } }]))
      ).rejects.toThrow(/not about how the type was reached/)
      await expect(
        startServerWithSchema(
          buildApp([{ type: 'specimen', subject: { type: '$param.kind' } }], '/kit/:type')
        )
      ).rejects.toThrow(/declares no ":kind" segment/)
    })

    await startServerWithSchema(routedKit())

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-013: Draw the type the route names, on one config', async () => {
      const kit = page.getByTestId('kit')
      await page.goto(`/kit/${RICH_TYPE}`)
      await expect(drawingIn(kit, RICH_TYPE)).toHaveCount(1)
      await expect(drawingIn(kit, PLAIN_TYPE)).toHaveCount(0)
      await page.goto(`/kit/${PLAIN_TYPE}`)
      await expect(drawingIn(kit, PLAIN_TYPE)).toHaveCount(1)
      await expect(drawingIn(kit, RICH_TYPE)).toHaveCount(0)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-014: 404 a segment naming no drawable type', async () => {
      expect((await page.request.get(`/kit/${RICH_TYPE}`)).status()).toBe(200)
      expect((await page.request.get('/kit/buton')).status()).toBe(404)
      expect((await page.request.get(`/kit/${UNDRAWN_TYPE}`)).status()).toBe(404)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-015: Draw a subject named by literal beside one written out', async () => {
      await emptyAppTables(executeQuery)
      await startServerWithSchema(
        buildApp(
          [
            {
              type: 'specimen',
              subject: { type: RICH_TYPE },
              showSnippet: true,
              props: { 'data-testid': 'named' },
            },
            {
              type: 'specimen',
              component: { type: PLAIN_TYPE, content: 'Written out' },
              props: { 'data-testid': 'written' },
            },
          ],
          '/kit'
        )
      )
      await page.goto('/kit')
      await expect(drawingIn(page.getByTestId('named'), RICH_TYPE)).toHaveCount(1)
      await expect(drawingIn(page.getByTestId('written'), PLAIN_TYPE)).toHaveCount(1)
      await expect(page.getByTestId('written')).toContainText('Written out')
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-023: Report a refused type in place once the PAGE has vouched for the segment', async () => {
      // The other polarity of `-014` above, and it needs a page that DECLARES
      // which segments it serves — so it reboots onto one. The declared set is a
      // TABLE rather than the component catalogue because the catalogue read is
      // admin-gated and this criterion is about the primitive.
      await emptyAppTables(executeQuery)
      await startServerWithSchema({
        ...buildApp([
          { type: 'specimen', subject: { type: '$param.type' }, props: { 'data-testid': 'kit' } },
        ]),
        tables: [
          {
            id: 1,
            name: 'served_types',
            permissions: { read: 'all' },
            fields: [{ name: 'name', type: 'single-line-text' }],
          },
        ],
        pages: [
          {
            name: 'Kit',
            path: '/kit/:type',
            meta: { lang: 'en-US', title: 'Kit', description: 'One page per component type' },
            params: {
              type: {
                system: { endpoint: '/api/tables/served_types/records', rowsKey: 'records' },
                valueKey: 'name',
              },
            },
            components: [
              {
                type: 'specimen',
                subject: { type: '$param.type' },
                props: { 'data-testid': 'kit' },
              },
            ],
          },
        ],
      })
      await executeQuery(
        `INSERT INTO served_types (name) VALUES ('${RICH_TYPE}'), ('${UNDRAWN_TYPE}')`
      )

      // The control first: a drawable type still draws.
      await page.goto(`/kit/${RICH_TYPE}`)
      await expect(drawingIn(page.getByTestId('kit'), RICH_TYPE)).toHaveCount(1)

      // 200, not 404 — the page said this segment is one of its own — and the
      // refusal is reported where the drawing would have been, as one of the
      // catalogue's three reasons rather than the word `refused`.
      expect((await page.request.get(`/kit/${UNDRAWN_TYPE}`)).status()).toBe(200)
      await page.goto(`/kit/${UNDRAWN_TYPE}`)
      await expect(page.getByTestId('kit')).toHaveAttribute(
        'data-design-specimen-state',
        /not-previewable|no-renderer|needs-data-source/
      )
      await expect(page.getByTestId('kit').locator('[data-component]')).toHaveCount(0)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-032: Draw a named components[] template on its own, with the config that declared it', async () => {
      // TWO templates, because the discriminator at the foot of this step is the
      // whole claim: a resolver that ignored the subject's name and drew
      // whichever template it found first passes everything above it.
      await emptyAppTables(executeQuery)
      await startServerWithSchema({
        name: 'subject-component-regression-app',
        components: [
          {
            name: 'site-header',
            type: 'container',
            children: [{ type: 'text', element: 'h2', content: 'Loud Wordmark' }],
          },
          {
            name: 'site-footer',
            type: 'container',
            children: [{ type: 'text', element: 'p', content: 'Quiet Footer' }],
          },
        ],
        pages: [
          {
            name: 'Kit',
            path: '/kit',
            meta: { lang: 'en-US', title: 'Kit', description: 'Templates' },
            components: [
              {
                type: 'specimen',
                subject: { component: 'site-header' },
                showSnippet: true,
                props: { 'data-testid': 'drawn' },
              },
            ],
          },
        ],
      })
      await page.goto('/kit')

      // Read as CONTENT, not visibility: an empty frame is visible and
      // documents nothing.
      await expect(page.getByTestId('drawn')).toContainText('Loud Wordmark')

      // The snippet beside it is the template's OWN declaration, children
      // included — a block naming the template and showing none of it copies to
      // config the author never wrote.
      const snippet = page.getByTestId('drawn').locator('[data-design-config]')
      await expect(snippet).toHaveCount(1)
      await expect(snippet).toContainText('site-header')
      await expect(snippet).toContainText('Loud Wordmark')

      // Scoped to the frame rather than the body, deliberately: `showSnippet`
      // puts copyable config into the DOM, so a body-wide sweep would be
      // catching a payload rather than a rendering failure.
      await expect(page.getByTestId('drawn')).not.toContainText('Quiet Footer')
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-033: Resolve the drawn template’s own $t: keys', async () => {
      // A SEPARATE boot, and `showSnippet` is deliberately off. The snippet
      // legitimately carries the raw `$t:` key as copyable config, so the
      // absence assertion below and a DOM-resident copy payload are structurally incompatible: with
      // the snippet on, this step fails on the payload rather than on the rendering.
      await emptyAppTables(executeQuery)
      await startServerWithSchema({
        name: 'subject-component-i18n-regression-app',
        languages: {
          default: 'en',
          supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
          translations: { en: { 'nav.services': 'Services' } },
        },
        components: [
          {
            name: 'site-header',
            type: 'container',
            children: [{ type: 'text', element: 'h2', content: '$t:nav.services' }],
          },
        ],
        pages: [
          {
            name: 'Kit',
            path: '/kit',
            meta: { lang: 'en-US', title: 'Kit', description: 'Templates' },
            components: [
              {
                type: 'specimen',
                subject: { component: 'site-header' },
                props: { 'data-testid': 'drawn' },
              },
            ],
          },
        ],
      })
      await page.goto('/kit')

      // The RESOLVED string is drawn, and the key is nowhere in the frame — two
      // separate claims, because a renderer printing BOTH satisfies the first.
      await expect(page.getByTestId('drawn')).toContainText('Services')
      await expect(page.getByTestId('drawn')).not.toContainText('$t:nav.services')
    })
  }
)

// ============================================================================
// THE OPERATOR'S OWN TEMPLATE AS A SUBJECT (`subject.component`)
//
// `subject.type` names something the ENGINE draws. These name something the
// OPERATOR declared — a `components[]` template, drawn on its own rather than
// found inside whichever page happens to embed it.
//
// Two criteria, because the lookup and the LANGUAGE it resolves in are separate failures: a
// specimen can draw the right template and print raw `$t:` keys.
// ============================================================================

test(
  'APP-PAGES-DESIGN-PRIMITIVES-032: should draw a named `components[]` template on its own, with the config that declared it',
  { tag: ['@spec', '@domain:pages'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: An app declaring TWO reusable templates and a page that names ONE
    // of them as a specimen subject — never embedding it, which is the whole
    // point: without a specimen, reviewing a shared header means finding a page
    // that happens to use it and reading around everything else on that page.
    //
    // ─── THE SECOND TEMPLATE IS THE TEST, NOT SCENERY ────────────────────────
    //
    // The discriminator at the foot of this test sweeps for `Quiet Footer`, and on a ONE-template
    // fixture that string would exist nowhere in the app — so the sweep could not fail whatever the
    // resolver did.
    //
    // `site-footer` is declared and never named, so a resolver that ignored the
    // subject's name and drew whichever template it found first fails that sweep.
    await startServerWithSchema({
      name: 'subject-component-app',
      components: [
        {
          name: 'site-header',
          type: 'container',
          children: [{ type: 'text', element: 'h2', content: 'Loud Wordmark' }],
        },
        {
          name: 'site-footer',
          type: 'container',
          children: [{ type: 'text', element: 'p', content: 'Quiet Footer' }],
        },
      ],
      pages: [
        {
          name: 'Kit',
          path: '/kit',
          meta: { lang: 'en-US', title: 'Kit', description: 'Templates' },
          components: [
            {
              type: 'specimen',
              subject: { component: 'site-header' },
              showSnippet: true,
              props: { 'data-testid': 'drawn' },
            },
          ],
        },
      ],
    })

    // WHEN: The page carrying the specimen is opened
    await page.goto('/kit')

    // THEN: The template's own content is drawn — read as CONTENT and not as
    // visibility, because an empty frame is visible and documents nothing.
    await expect(page.getByTestId('drawn')).toContainText('Loud Wordmark')

    // AND: The snippet beside it is the template's OWN declaration, children
    // included. A block naming the template and showing none of it copies to
    // config the author never wrote — which is what the specimen serialiser
    // produces for a template, since it omits `children` at the root.
    const snippet = page.getByTestId('drawn').locator('[data-design-config]')
    await expect(snippet).toHaveCount(1)
    await expect(snippet).toContainText('site-header')
    await expect(snippet).toContainText('Loud Wordmark')

    // AND — THE DISCRIMINATOR. A resolver that ignored the name and drew whatever it found first
    // would pass everything above. `site-footer` is declared and never named, so its text must
    // appear nowhere in the drawn frame.
    //
    // Scoped to the frame rather than the body, deliberately: `showSnippet` puts
    // the drawn template's own config into the DOM as copyable text, so a
    // body-wide sweep would be catching a payload rather than a rendering
    // failure the day the snippet grew. Same rule `-064` records next door.
    // That the second template really exists needs no assertion of its own:
    // `startServerWithSchema` decodes the whole config and REJECTS a malformed
    // one, so a `site-footer` that had failed to decode would have failed the
    // boot at the top of this test rather than quietly making the sweep vacuous.
    await expect(page.getByTestId('drawn')).not.toContainText('Quiet Footer')
  }
)

test(
  'APP-PAGES-DESIGN-PRIMITIVES-033: should resolve the drawn template’s own `$t:` keys, leaving the page around it alone',
  { tag: ['@spec', '@domain:pages'] },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: A template whose text comes from a lookup, which is what every real config does. A
    // design surface printing lookup keys is not showing the operator their component; it is
    // showing the renderer's failure to resolve it.
    await startServerWithSchema({
      name: 'subject-component-i18n-app',
      languages: {
        default: 'en',
        supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
        translations: { en: { 'nav.services': 'Services' } },
      },
      components: [
        {
          name: 'site-header',
          type: 'container',
          children: [{ type: 'text', element: 'h2', content: '$t:nav.services' }],
        },
      ],
      pages: [
        {
          name: 'Kit',
          path: '/kit',
          meta: { lang: 'en-US', title: 'Kit', description: 'Templates' },
          components: [
            {
              type: 'specimen',
              subject: { component: 'site-header' },
              props: { 'data-testid': 'drawn' },
            },
          ],
        },
      ],
    })

    // WHEN: The page carrying the specimen is opened
    await page.goto('/kit')

    // THEN: The RESOLVED string is drawn
    await expect(page.getByTestId('drawn')).toContainText('Services')

    // AND: The key itself is nowhere in the drawn specimen. `toContainText`
    // above is satisfied by a renderer that printed BOTH — the key and a
    // resolution beside it — so the absence is a separate claim.
    //
    // Scoped to the specimen rather than the body: a `showSnippet` block would
    // legitimately carry the raw key as copyable config, and a body-wide
    // absence sweep and a DOM-resident copy payload are structurally
    // incompatible.
    await expect(page.getByTestId('drawn')).not.toContainText('$t:nav.services')
  }
)
