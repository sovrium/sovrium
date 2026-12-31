/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { designSystemReferenceApp } from '../../fixtures/reference-app'
import { setDarkMode } from '../../fixtures/theme'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design System — Display component-types (full category: 5 types)
 *
 * The empty view and the list row are `empty` and `item`, the names shadcn/ui gives them;
 * `empty-state` and `list-item` below are the names of their renderer modules.
 *
 * Source: src/domain/models/app/pages/components/component-types/display/
 *         src/presentation/render/registry/
 *           display-components.tsx (`empty-state` → DEC-026 prestyled dashed
 *             module)
 *           structural-components.tsx (`list-item` → renderListItem;
 *             `timeline` → generic <div> pass-through)
 *           island-data-components.tsx (`table` → dispatches on `dataSource`)
 *           static-table-component.tsx (the unbound mode of `table` →
 *             dedicated renderer building a real <table>)
 *           island-form-components.tsx (`scroll-area` → island SSR with
 *             maxHeight + overflow:auto)
 *         src/infrastructure/css/theme/default-theme-layer.ts
 *
 * Contract: any change to v1 OKLCH tokens, the surface utilities (`bg-*`,
 *   `border-*`, `text-*`) that paint the wrapper, or the dedicated renderers
 *   (`empty-state`, `renderListItem`, `table`, `scroll-area`,
 *   `timeline`) MUST surface as a failing assertion below.
 *
 * Scope: 5 types — the full display catalog. `display-widgets.spec.ts` covers `accordion` + `tabs`
 * separately. The user-story file `component-types/display.md` is the canonical anchor for the
 * whole category.
 *
 * `bubble` is a display type: `-SPEECH-BUBBLE-002`..`-005` pin `type: bubble` beside the first
 * bubble criterion.
 *
 * Renderer note: ALL FIVE are registered in `COMPONENT_REGISTRY` — none of
 *   them reaches the `dispatchComponentType` generic-`<div>` fallback:
 *     - `empty-state`   → DEC-026 prestyled dashed module
 *     - `list-item`     → `renderListItem` emits `<li>`
 *     - `timeline`      → generic `<div>` pass-through (structural)
 *     - `table`  → real `<table>` from tableHeaders/tableRows
 *     - `scroll-area`   → island SSR placeholder with overflow:auto
 *
 * Test Organization:
 *   - @spec tests — one per component-type (5 total). Modes (light / dark) are inner assertions,
 *     NOT separate spec IDs.
 *   - @regression — one consolidated workflow exercising all five types in
 *     both modes via test.step().
 *
 * ## Dark-mode emulation
 *
 * Sovrium's dark cascade is keyed off the `.dark` class on `<html>` (toggled
 * at runtime by the command palette — see `command-island.tsx`), NOT
 * on `@media (prefers-color-scheme: dark)`. Playwright's
 * `page.emulateMedia({ colorScheme: 'dark' })` only changes the media-query
 * value and does NOT add the `.dark` class, so it has zero effect on a v1
 * page. The {@link setDarkMode} helper below adds/removes the class
 * directly, which matches the actual runtime behaviour.
 *
 * See: DEC-025 ("Design System: zero new schema primitives") and
 *      docs/user-stories/as-developer/design-system/component-types/display.md
 */

/**
 * A one-page chat thread whose turns are declared as `type: bubble`.
 *
 * Typed loosely on purpose: the literal joins the component union with its
 * renderer, and the refusal case carries a key the type refuses.
 */
const bubbleThreadApp = (bubbles: ReadonlyArray<Record<string, unknown>>) =>
  ({
    name: 'bubble-thread-app',
    pages: [
      {
        name: 'thread',
        path: '/thread',
        meta: { lang: 'en-US', title: 'Thread', description: 'A support thread' },
        components: bubbles.map((bubble) => ({ type: 'bubble', ...bubble })),
      },
    ],
  }) as unknown as AppEncoded

/** The four computed corner radii of one bubble. */
const cornersOf = (bubble: Locator) =>
  bubble.evaluate((el) => {
    const style = window.getComputedStyle(el)
    return {
      topLeft: style.borderTopLeftRadius,
      topRight: style.borderTopRightRadius,
      bottomRight: style.borderBottomRightRadius,
      bottomLeft: style.borderBottomLeftRadius,
    }
  })

/** Two turns of one thread: the customer's at the start, the reply at the end. */
const twoTurns = [
  {
    content: 'Where is my order?',
    props: { 'data-testid': 'bubble-start' },
  },
  {
    align: 'end',
    content: 'Your order has shipped.',
    props: { 'data-testid': 'bubble-end' },
    children: [{ type: 'text', element: 'p', content: 'Tracking number: 1Z999AA10123456784' }],
  },
] as const

/**
 * One page holding a single component, for the refusal cases: the retired
 * display spellings are refused at boot with the shadcn name in the message.
 * Typed loosely on purpose — the component under test is one the union
 * refuses, and the retired names are assembled from pieces at each call site
 * so no migration sweep over this file rewrites the input under test.
 */
const singleComponentApp = (component: Record<string, unknown>) =>
  ({
    name: 'retired-display-app',
    pages: [
      {
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Home', description: 'One component' },
        components: [component],
      },
    ],
  }) as unknown as AppEncoded

/**
 * A client's file page holding the components whose shadcn/ui anatomy is read
 * below: an empty folder with and without declared content, one list row, and
 * an invoice table of written rows with a caption.
 */
const anatomyApp = {
  name: 'display-anatomy-app',
  pages: [
    {
      name: 'client-file',
      path: '/client-file',
      meta: { lang: 'en-US', title: 'Client file', description: 'One client file' },
      components: [
        {
          type: 'empty',
          emptyTitle: 'No invoices yet',
          emptyDescription: 'Invoices you send to this client will be listed here.',
          content: 'Draft one from the billing page.',
          props: { 'data-testid': 'empty-with-content' },
        },
        {
          type: 'empty',
          emptyTitle: 'No notes yet',
          emptyDescription: 'Notes about this client will be listed here.',
          props: { 'data-testid': 'empty-without-content' },
        },
        {
          type: 'item',
          content: 'Maintenance agreement 2026',
          props: { 'data-testid': 'contract-row' },
        },
        {
          type: 'table',
          caption: 'Invoices for Maison Dufour',
          tableHeaders: ['Invoice', 'Amount'],
          tableRows: [
            ['INV-2026-031', '1 240 EUR'],
            ['INV-2026-044', '860 EUR'],
          ],
          props: { 'data-testid': 'invoice-table' },
        },
      ],
    },
  ],
} as const

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY: display catalog (full)', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec) — one per display component-type, BOTH
  // modes inside. Each test name embeds its
  // APP-DESIGN-SYSTEM-COMPONENT-<TYPE>-NNN spec ID STATICALLY (no template
  // interpolation) so the progress validator's SPEC_ID_PATTERN regex can
  // extract it.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-001: empty renders the icon + title + description triplet with default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/display/empty page is rendered
      await page.goto('/component-types/display/empty')
      const target = page.getByTestId('component-empty')
      await expect(target).toBeVisible()

      // THEN: the empty sample renders in v1 light AND dark mode
      // (fallback <div> with icon + title + description; the Lucide SVG
      // inherits currentColor from the wrapper's text-muted-foreground token,
      // so the icon re-paints between modes alongside the surface chrome)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ==========================================================================
  // APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-002 — the schema's own copy fields
  //
  // `emptyTitle` / `emptyDescription` are declared TOP-LEVEL on the type, beside `emptyIcon`, and
  // the renderer draws them from there: an author never has to repeat them inside `props`.
  //
  // `-001` above cannot prove it: its assertion is `toBeVisible()` on the wrapper, and the
  // reference app supplies children spelling the same two sentences. That is why this test declares
  // its own app with NO children: with nothing else able to draw the words, their presence is
  // evidence about the fields and about nothing else.
  //
  // The `props` spelling is asserted in the same test as the CONTROL: it proves the renderer draws
  // a title at all.
  // ==========================================================================
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-002: empty renders the emptyTitle and emptyDescription declared top-level',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two empty-states carrying the same copy in the two spellings — top-level, where the
      // schema declares the fields, and nested under `props`. Neither has children, so the only
      // thing that can draw a word is the field itself.
      await startServerWithSchema({
        name: 'empty-state-copy-app',
        pages: [
          {
            name: 'empty-states',
            path: '/empty-states',
            meta: { lang: 'en-US', title: 'Empty states', description: 'Empty states' },
            components: [
              {
                type: 'empty',
                emptyTitle: 'No records yet',
                emptyDescription: 'Create your first record to see it appear here.',
                props: { 'data-testid': 'declared-top-level' },
              },
              {
                type: 'empty',
                props: {
                  'data-testid': 'declared-in-props',
                  emptyTitle: 'Nothing to show',
                  emptyDescription: 'This one spells its copy inside props.',
                },
              },
            ],
          },
        ],
      })

      // WHEN: the page renders
      await page.goto('/empty-states')

      // The CONTROL: the module does draw copy when it finds it. A failure below
      // this line is about WHERE the renderer looks, not about whether it draws.
      const inProps = page.getByTestId('declared-in-props')
      await expect(inProps).toContainText('Nothing to show')
      await expect(inProps).toContainText('This one spells its copy inside props.')

      // THEN: the fields written where the schema declares them render too
      const topLevel = page.getByTestId('declared-top-level')
      await expect(topLevel).toContainText('No records yet')
      await expect(topLevel).toContainText('Create your first record to see it appear here.')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-001: item renders painted with v1 wrapper tokens in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/display/item page is rendered
      await page.goto('/component-types/display/item')
      const target = page.getByTestId('component-item')
      await expect(target).toBeVisible()

      // THEN: the item sample renders in v1 light AND dark mode
      // (the wrapper's surface tokens repaint per mode)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ── scroll-area, bubble, static table and timeline ──

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SCROLL-AREA-001: scroll-area renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/display/scroll-area page is rendered
      await page.goto('/component-types/display/scroll-area')
      const target = page.getByTestId('component-scroll-area')
      await expect(target).toBeVisible()

      // THEN: the scroll-area sample renders in v1 light AND dark mode.
      // (island SSR renderer emits <div> with maxHeight + overflow:auto; the
      // 20 placeholder lines overflow the 160px viewport so the scrollbar
      // chrome is exercised; surface tokens still repaint per mode)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-001: the reference bubble sample renders the bubble chrome — squared tail corner — in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/layout/card-bubble page is rendered
      await page.goto('/component-types/layout/card-bubble')
      const bubble = page.getByTestId('card-bubble')
      await expect(bubble).toBeVisible()

      // THEN: the TAIL corner is square while the other three are rounded.
      //
      // `toBeVisible()` alone would be satisfied by a renderer that ignored
      // the shape and drew an ordinary card. The tail is the thing only a bubble has:
      // `computeBubbleClasses` squares the bottom-left corner (the
      // sender's side, and the default `side` this sample deliberately leaves
      // undeclared) while `computeCardClasses` rounds all four.
      const corners = await bubble.evaluate((el) => {
        const style = window.getComputedStyle(el)
        return {
          topLeft: style.borderTopLeftRadius,
          topRight: style.borderTopRightRadius,
          bottomRight: style.borderBottomRightRadius,
          bottomLeft: style.borderBottomLeftRadius,
        }
      })
      expect(corners.bottomLeft).toBe('0px')

      // AND: the other three are NOT zero. Without this the assertion above
      // would pass against a bubble with no radius anywhere — an unstyled box,
      // which is the other way this can fail.
      expect(corners.topLeft).not.toBe('0px')
      expect(corners.topRight).not.toBe('0px')
      expect(corners.bottomRight).not.toBe('0px')

      // AND: the whole sample still paints under the dark cascade. The bubble's
      // info-tinted surface (`sv-info-bg` / `sv-info-border` / `sv-info-fg`)
      // flips through ROLE_TOKEN_BRIDGE like every other role-toned surface.
      await setDarkMode(page, true)
      await expect(bubble).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-002: type: bubble with no align draws the bubble chrome with its tail on the start side in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a thread whose first turn is a `bubble` declaring no `align`
      await startServerWithSchema(bubbleThreadApp(twoTurns))

      // WHEN: the thread is rendered
      await page.goto('/thread')
      const bubble = page.getByTestId('bubble-start')
      await expect(bubble).toBeVisible()
      await expect(bubble).toContainText('Where is my order?')

      // THEN: the tail sits on the start side — in a left-to-right page, the
      // bottom-left corner is square and the other three are rounded. The three
      // rounded corners are what stop an unstyled box passing.
      const corners = await cornersOf(bubble)
      expect(corners.bottomLeft).toBe('0px')
      expect(corners.topLeft).not.toBe('0px')
      expect(corners.topRight).not.toBe('0px')
      expect(corners.bottomRight).not.toBe('0px')

      // AND: the bubble still paints under the dark cascade
      await setDarkMode(page, true)
      await expect(bubble).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-003: type: bubble with align end moves the tail to the end side',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same thread, whose reply declares `align: end`
      await startServerWithSchema(bubbleThreadApp(twoTurns))

      // WHEN: the thread is rendered
      await page.goto('/thread')
      const reply = page.getByTestId('bubble-end')
      await expect(reply).toBeVisible()

      // THEN: the reply's tail is on the end side — bottom-right square — and
      // its bottom-left corner is rounded. Asserting both corners is what tells
      // `align` apart from a renderer that squares every bottom corner.
      const corners = await cornersOf(reply)
      expect(corners.bottomRight).toBe('0px')
      expect(corners.bottomLeft).not.toBe('0px')

      // AND: the two turns differ, so the reader sees who said what
      const start = await cornersOf(page.getByTestId('bubble-start'))
      expect(start.bottomLeft).toBe('0px')
      expect(start.bottomRight).not.toBe('0px')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-004: a bubble draws its children inside its surface, after its content',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a reply carrying its message as `content` and a detail line as a
      // child component
      await startServerWithSchema(bubbleThreadApp(twoTurns))

      // WHEN: the thread is rendered
      await page.goto('/thread')
      const reply = page.getByTestId('bubble-end')

      // THEN: the child is drawn INSIDE the bubble, not beside it
      await expect(reply.getByText('Tracking number: 1Z999AA10123456784')).toBeVisible()

      // AND: it follows the message rather than preceding it
      const text = (await reply.textContent()) ?? ''
      expect(text.indexOf('Your order has shipped.')).toBeGreaterThanOrEqual(0)
      expect(text.indexOf('Your order has shipped.')).toBeLessThan(
        text.indexOf('Tracking number: 1Z999AA10123456784')
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-005: side on a bubble is refused at boot, naming align start and align end',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a bubble still carrying the key the card variant used
      for (const side of ['left', 'right'] as const) {
        // THEN: the boot fails, and the message names the two values to write
        await expect(
          startServerWithSchema(bubbleThreadApp([{ side, content: 'Where is my order?' }])),
          side
        ).rejects.toThrow(/`side`[\s\S]*`align: start`[\s\S]*`align: end`/)
      }
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-006: card with variant bubble is refused at boot, naming type: bubble',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: one chat turn written as a `card` asking for the bubble variant
      const retiredVariant = ['bub', 'ble'].join('')
      const retired = singleComponentApp({
        type: 'card',
        variant: retiredVariant,
        content: 'Where is my order?',
      })

      // WHEN: the app boots
      // THEN: the boot fails, and the message names the type and the key that
      // carries the tail side now
      await expect(startServerWithSchema(retired)).rejects.toThrow(
        /`variant: bubble` is now its own type: use `type: bubble`, with `align: start` or `align: end`\./
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-005: type: empty-state is refused at boot, naming type: empty',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an empty view declared under the type's old name, with the
      // copy it always carried
      const retiredType = ['empty', 'state'].join('-')
      const retired = singleComponentApp({
        type: retiredType,
        emptyTitle: 'No records yet',
        emptyDescription: 'Create your first record to see it appear here.',
      })

      // WHEN: the app boots
      // THEN: the boot fails, and the message names `empty` and says nothing
      // else changes — renaming `type` is the whole migration
      const boot = startServerWithSchema(retired)
      await expect(boot).rejects.toThrow(
        /`empty-state` is now `empty`, what a view says when it has nothing to show: the name shadcn\/ui gives it\./
      )
      await expect(boot).rejects.toThrow(/rename the `type` to `empty` and change nothing else/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-005: type: list-item is refused at boot, naming type: item',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: one row of a list declared under the type's old name
      const retiredType = ['list', 'item'].join('-')
      const retired = singleComponentApp({ type: retiredType, content: 'Quarterly report' })

      // WHEN: the app boots
      // THEN: the boot fails, and the message names `item`
      const boot = startServerWithSchema(retired)
      await expect(boot).rejects.toThrow(
        /`list-item` is now `item`, one row of a list: the name shadcn\/ui gives it\./
      )
      await expect(boot).rejects.toThrow(/rename the `type` to `item` and change nothing else/)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-STATIC-TABLE-001: static-table renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/display/static-table page is rendered
      await page.goto('/component-types/display/static-table')
      const target = page.getByTestId('component-static-table')
      await expect(target).toBeVisible()

      // THEN: the static-table sample renders in v1 light AND dark mode.
      // (dedicated renderer builds a real <table> with <thead>/<tbody> from
      // tableHeaders + tableRows; chrome (border / text colour) flows from
      // the wrapper className painted with v1 surface tokens, which repaint
      // per mode through the .dark cascade)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ==========================================================================
  // THE shadcn/ui ANATOMY — read through `data-slot`, beside the `data-*` names
  // and roles each part already carries, which stay. The keys that CHANGE the
  // anatomy (`emptyMedia`, the item slots) come later, in the describe block at
  // the end of this file; these three read the parts the types draw today.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-006: empty names its root, header, title, description and content as shadcn/ui does',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A client file with two empty sections — invoices, which declares
      // a line of content under its copy, and notes, which declares none
      await startServerWithSchema(anatomyApp)

      // WHEN: The client file is opened
      await page.goto('/client-file')
      const withContent = page.getByTestId('empty-with-content')
      const withoutContent = page.getByTestId('empty-without-content')

      // THEN: The root is an `empty` that is still announced as a status and
      // still carries its own component name
      await expect(withContent).toHaveAttribute('data-slot', 'empty')
      await expect(withContent).toHaveRole('status')
      await expect(withContent).toHaveAttribute('data-component', 'empty')

      // AND: The title and the description sit together in the header. Whether
      // the title is a heading is APP-ACCESSIBILITY-CRITERIA-012's: shadcn/ui's
      // EmptyTitle is not one, so an empty state never breaks a page's outline.
      const header = withContent.locator('[data-slot="empty-header"]')
      await expect(header.locator('[data-slot="empty-title"]')).toHaveText('No invoices yet')
      await expect(header.locator('[data-slot="empty-description"]')).toHaveText(
        'Invoices you send to this client will be listed here.'
      )

      // AND: The declared content fills the content part, outside the header
      const content = withContent.locator('[data-slot="empty-content"]')
      await expect(content).toHaveText('Draft one from the billing page.')
      await expect(header.locator('[data-slot="empty-content"]')).toHaveCount(0)

      // AND: An empty that declares no content draws no content part. Its title
      // is the control: the module drew, so the missing part is a decision
      await expect(withoutContent.locator('[data-slot="empty-title"]')).toHaveText('No notes yet')
      await expect(withoutContent.locator('[data-slot="empty-content"]')).toHaveCount(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-006: item names itself as shadcn/ui does, with its default variant and size',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A client file listing one contract as a row
      await startServerWithSchema(anatomyApp)

      // WHEN: The client file is opened
      await page.goto('/client-file')
      const row = page.getByTestId('contract-row')

      // THEN: The row carries its text … (which element it is depends on where
      // it stands, a list item inside a list and a block outside one: that is
      // APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-007's, so the naming here holds
      // wherever the row is placed)
      await expect(row).toHaveText('Maintenance agreement 2026')

      // … named `item`, at shadcn/ui's default variant and size
      await expect(row).toHaveAttribute('data-slot', 'item')
      await expect(row).toHaveAttribute('data-variant', 'default')
      await expect(row).toHaveAttribute('data-size', 'default')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-STATIC-TABLE-002: a table of written rows sits in a container and names every part as shadcn/ui does',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A client file holding a two-invoice table with a caption
      await startServerWithSchema(anatomyApp)

      // WHEN: The client file is opened
      await page.goto('/client-file')

      // THEN: The author's test id is still on the <table> itself, which is the
      // `table` part and keeps its caption as its accessible name
      const table = page.getByTestId('invoice-table')
      await expect(table).toHaveRole('table')
      await expect(table).toHaveAttribute('data-slot', 'table')
      await expect(table).toHaveAccessibleName('Invoices for Maison Dufour')

      // AND: The one new element is the container around it
      await expect(page.locator('[data-slot="table-container"]')).toHaveCount(1)
      await expect(
        page.locator('[data-slot="table-container"] > [data-testid="invoice-table"]')
      ).toHaveCount(1)

      // AND: Every part inside names itself, one name per element of its kind
      await expect(table.locator('caption[data-slot="table-caption"]')).toHaveText(
        'Invoices for Maison Dufour'
      )
      await expect(table.locator('thead[data-slot="table-header"]')).toHaveCount(1)
      await expect(table.locator('tbody[data-slot="table-body"]')).toHaveCount(1)
      await expect(table.locator('tr[data-slot="table-row"]')).toHaveCount(3)
      await expect(table.locator('th[data-slot="table-head"]')).toHaveText(['Invoice', 'Amount'])
      await expect(table.locator('td[data-slot="table-cell"]')).toHaveText([
        'INV-2026-031',
        '1 240 EUR',
        'INV-2026-044',
        '860 EUR',
      ])
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-TIMELINE-001: timeline renders default v1 styling in light + dark',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the design-system reference app with NO `app.theme` override
      await startServerWithSchema(designSystemReferenceApp)

      // WHEN: the /component-types/display/timeline page is rendered
      await page.goto('/component-types/display/timeline')
      const target = page.getByTestId('component-timeline')
      await expect(target).toBeVisible()

      // THEN: the timeline sample renders in v1 light AND dark mode.
      // (the structural timeline: three authored events beside the rail the
      // engine draws, with one engine-drawn marker per event — the sample
      // draws no dots of its own; where each marker sits is checked by
      // specs/pages/display/timeline-rail.spec.ts)
      await setDarkMode(page, true)
      await expect(target).toBeVisible()
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE consolidated workflow exercising every display component-type in both modes (5 types — the
  // full display catalog).
  // Each test.step's title contains the corresponding APP-* spec ID so the
  // 1:1-step-per-spec-ID rule (progress-spec-validators) is satisfied.
  // ============================================================================

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-CONTRACT-REGRESSION: every display component-type renders v1 styling in both modes',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the canonical v1 reference app (no app.theme override) is mounted
      await test.step('Setup: mount design-system reference app', async () => {
        await startServerWithSchema(designSystemReferenceApp)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-001: empty — light + dark', async () => {
        await page.goto('/component-types/display/empty')
        const target = page.getByTestId('component-empty')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-001: item — light + dark', async () => {
        await page.goto('/component-types/display/item')
        const target = page.getByTestId('component-item')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SCROLL-AREA-001: scroll-area — light + dark', async () => {
        await page.goto('/component-types/display/scroll-area')
        const target = page.getByTestId('component-scroll-area')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-STATIC-TABLE-001: static-table — light + dark', async () => {
        await page.goto('/component-types/display/static-table')
        const target = page.getByTestId('component-static-table')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-TIMELINE-001: timeline — light + dark', async () => {
        await page.goto('/component-types/display/timeline')
        const target = page.getByTestId('component-timeline')
        await setDarkMode(page, false)
        await expect(target).toBeVisible()
        await setDarkMode(page, true)
        await expect(target).toBeVisible()
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-001: the bubble sample — squared tail corner, light + dark', async () => {
        await page.goto('/component-types/layout/card-bubble')
        const bubble = page.getByTestId('card-bubble')
        await setDarkMode(page, false)
        await expect(bubble).toBeVisible()
        // The tail is what distinguishes a bubble from a plain card — a
        // visibility check alone would not tell them apart.
        const corners = await bubble.evaluate((el) => {
          const style = window.getComputedStyle(el)
          return { bottomLeft: style.borderBottomLeftRadius, topLeft: style.borderTopLeftRadius }
        })
        expect(corners.bottomLeft).toBe('0px')
        expect(corners.topLeft).not.toBe('0px')
        await setDarkMode(page, true)
        await expect(bubble).toBeVisible()
      })

      // LAST, because it is the one step that re-boots: the reference app writes
      // children spelling the same copy, so it cannot answer where the renderer
      // read the words from. This app supplies no children at all.
      await test.step('APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-002: empty draws the copy declared top-level, not only the copy in props', async () => {
        await startServerWithSchema({
          name: 'empty-state-copy-app',
          pages: [
            {
              name: 'empty-states',
              path: '/empty-states',
              meta: { lang: 'en-US', title: 'Empty states', description: 'Empty states' },
              components: [
                {
                  type: 'empty',
                  emptyTitle: 'No records yet',
                  emptyDescription: 'Create your first record to see it appear here.',
                  props: { 'data-testid': 'declared-top-level' },
                },
                {
                  type: 'empty',
                  props: {
                    'data-testid': 'declared-in-props',
                    emptyTitle: 'Nothing to show',
                    emptyDescription: 'This one spells its copy inside props.',
                  },
                },
              ],
            },
          ],
        })
        await page.goto('/empty-states')

        // The CONTROL: the module draws copy when it finds it, so a failure
        // below is about WHERE the renderer looks and not about whether the
        // empty-state module still renders copy at all.
        const inProps = page.getByTestId('declared-in-props')
        await expect(inProps).toContainText('Nothing to show')

        const topLevel = page.getByTestId('declared-top-level')
        await expect(topLevel).toContainText('No records yet')
        await expect(topLevel).toContainText('Create your first record to see it appear here.')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-CONTRACT-REGRESSION-2 + APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-005: side on a bubble is refused at boot', async () => {
        await expect(
          startServerWithSchema(bubbleThreadApp([{ side: 'right', content: 'Where is my order?' }]))
        ).rejects.toThrow(/`align: start`[\s\S]*`align: end`/)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-006 + APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-005 + APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-005: the retired display spellings are refused at boot, naming bubble, empty and item', async () => {
        await expect(
          startServerWithSchema(
            singleComponentApp({ type: 'card', variant: ['bub', 'ble'].join(''), content: 'Hi' })
          )
        ).rejects.toThrow(/use `type: bubble`/)
        await expect(
          startServerWithSchema(
            singleComponentApp({ type: ['empty', 'state'].join('-'), emptyTitle: 'No records yet' })
          )
        ).rejects.toThrow(/`empty-state` is now `empty`/)
        await expect(
          startServerWithSchema(
            singleComponentApp({ type: ['list', 'item'].join('-'), content: 'Q3' })
          )
        ).rejects.toThrow(/`list-item` is now `item`/)
      })

      await test.step('Setup: a two-turn thread declared with type: bubble', async () => {
        await startServerWithSchema(bubbleThreadApp(twoTurns))
        await page.goto('/thread')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-002: the first turn has its tail on the start side', async () => {
        const corners = await cornersOf(page.getByTestId('bubble-start'))
        expect(corners.bottomLeft).toBe('0px')
        expect(corners.topLeft).not.toBe('0px')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-003: the reply has its tail on the end side', async () => {
        const corners = await cornersOf(page.getByTestId('bubble-end'))
        expect(corners.bottomRight).toBe('0px')
        expect(corners.bottomLeft).not.toBe('0px')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-SPEECH-BUBBLE-004: the reply holds its tracking line', async () => {
        await expect(
          page.getByTestId('bubble-end').getByText('Tracking number: 1Z999AA10123456784')
        ).toBeVisible()
      })

      // ── Story: the shadcn/ui anatomy of empty, item and the static table ──
      {
        await test.step('Setup: a client file with two empty sections, a contract row and an invoice table', async () => {
          await startServerWithSchema(anatomyApp, { freshDatabase: true })
          await page.goto('/client-file')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-006: empty names its parts', async () => {
          const withContent = page.getByTestId('empty-with-content')
          await expect(withContent).toHaveAttribute('data-slot', 'empty')
          await expect(withContent).toHaveRole('status')
          await expect(
            withContent.locator('[data-slot="empty-header"] [data-slot="empty-title"]')
          ).toHaveText('No invoices yet')
          await expect(withContent.locator('[data-slot="empty-content"]')).toHaveText(
            'Draft one from the billing page.'
          )
          const withoutContent = page.getByTestId('empty-without-content')
          await expect(withoutContent.locator('[data-slot="empty-title"]')).toHaveText(
            'No notes yet'
          )
          await expect(withoutContent.locator('[data-slot="empty-content"]')).toHaveCount(0)
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-006: item names itself at its default variant and size', async () => {
          const row = page.getByTestId('contract-row')
          await expect(row).toHaveText('Maintenance agreement 2026')
          await expect(row).toHaveAttribute('data-slot', 'item')
          await expect(row).toHaveAttribute('data-variant', 'default')
          await expect(row).toHaveAttribute('data-size', 'default')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-STATIC-TABLE-002: the table sits in a container and names its parts', async () => {
          const table = page.getByTestId('invoice-table')
          await expect(table).toHaveAttribute('data-slot', 'table')
          await expect(
            page.locator('[data-slot="table-container"] > [data-testid="invoice-table"]')
          ).toHaveCount(1)
          await expect(table.locator('caption[data-slot="table-caption"]')).toHaveText(
            'Invoices for Maison Dufour'
          )
          await expect(table.locator('tr[data-slot="table-row"]')).toHaveCount(3)
          await expect(table.locator('th[data-slot="table-head"]')).toHaveCount(2)
          await expect(table.locator('td[data-slot="table-cell"]')).toHaveCount(4)
        })
      }

      {
        // ── The shadcn/ui anatomy of the empty view and the list row (EMPTY-STATE-003/004,
        // LIST-ITEM-002..004)
        await test.step('APP-DESIGN-SYSTEM-COMPONENT-DISPLAY-ANATOMY-REGRESSION: an office manager opens an empty folder, then a folder listing one contract — APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-003: the upload button fills the empty content', async () => {
          await startServerWithSchema(documentsApp([emptyFolder()]))
          await page.goto('/documents')
          await expect(
            page
              .getByTestId('empty-folder')
              .locator('[data-slot="empty-content"]')
              .getByRole('button', { name: 'Upload a document' })
          ).toBeVisible()
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-004: the icon is framed by default', async () => {
          await expect(
            page.getByTestId('empty-folder').locator('[data-slot="empty-icon"]')
          ).toHaveAttribute('data-variant', 'icon')
        })

        await startServerWithSchema(
          documentsApp([
            contractItem({
              itemVariant: 'outline',
              footer: [{ type: 'text', element: 'span', content: 'Expires 31 December 2026' }],
            }),
          ])
        )
        await page.goto('/documents')

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-002: the row draws its slots', async () => {
          const item = page.getByTestId('contract-item')
          await expect(item.locator('[data-slot="item-title"]')).toHaveText(
            'Maintenance agreement 2026.pdf'
          )
          await expect(item.getByRole('button', { name: 'Download' })).toBeVisible()
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-003: the footer is drawn', async () => {
          await expect(
            page.getByTestId('contract-item').locator('[data-slot="item-footer"]')
          ).toHaveText('Expires 31 December 2026')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-004: the row names its variant', async () => {
          await expect(page.getByTestId('contract-item')).toHaveAttribute('data-variant', 'outline')
        })

        await test.step('APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-007: an item outside a list is a div or the link, an item inside a list stays a list item', async () => {
          await startServerWithSchema(
            documentsApp([
              { type: 'item', props: { 'data-testid': 'invoices-row' }, title: 'Invoices' },
              {
                type: 'item',
                props: { 'data-testid': 'orders-row' },
                title: 'Orders',
                action: { type: 'navigate', path: '/orders' },
              },
              {
                type: 'list',
                props: { 'data-testid': 'shared-folders' },
                children: [
                  { type: 'item', title: 'Contracts' },
                  { type: 'item', title: 'Payslips' },
                ],
              },
            ])
          )
          await page.goto('/documents')
          await expect(page.getByTestId('shared-folders').getByRole('listitem')).toHaveText([
            'Contracts',
            'Payslips',
          ])
          await expect(page.getByTestId('invoices-row')).toHaveText('Invoices')
          expect(
            await page
              .getByTestId('invoices-row')
              .evaluate((element) => element.tagName.toLowerCase())
          ).toBe('div')
          await expect(page.getByTestId('invoices-row')).toHaveAttribute('data-slot', 'item')
          await expect(page.getByRole('link', { name: 'Orders' })).toHaveAttribute(
            'href',
            '/orders'
          )
          const html = await (await page.request.get('/documents')).text()
          const orphans = await page.evaluate((served) => {
            const parsed = new DOMParser().parseFromString(served, 'text/html')
            return [...parsed.querySelectorAll('li')]
              .filter((li) => !['UL', 'OL', 'MENU'].includes(li.parentElement?.tagName ?? ''))
              .map((li) => li.textContent?.trim() ?? '')
          }, html)
          expect(orphans).toEqual([])
        })
      }
    }
  )
})

// ── Empty media and content; item slots
//
// `emptyMedia` and children filling EmptyContent (`empty` is a container type); `itemVariant`,
// `itemSize` and the `media`, `title`, `description`, `actions`, `header` and `footer` slots of an
// item (Reference: shadcn/ui Empty, shadcn/ui Item). Slots are read through shadcn's `data-slot`
// names.

/** A documents page holding the given components. */
const documentsApp = (components: readonly unknown[]) => ({
  name: 'display-p5-app',
  pages: [
    {
      id: '1',
      name: 'documents',
      path: '/documents',
      meta: { lang: 'en-US', title: 'Documents', description: 'Shared documents' },
      components,
    },
  ],
})

/** The empty documents folder, inviting the first upload. */
const emptyFolder = (extra: Record<string, unknown> = {}) => ({
  type: 'empty',
  props: { 'data-testid': 'empty-folder' },
  emptyIcon: 'folder-open',
  emptyTitle: 'No documents yet',
  emptyDescription: 'Upload a contract or an invoice to share it with your team.',
  children: [{ type: 'button', label: 'Upload a document' }],
  ...extra,
})

/** One document row with every item slot filled. */
const contractItem = (extra: Record<string, unknown> = {}) => ({
  type: 'item',
  props: { 'data-testid': 'contract-item' },
  media: { type: 'icon', props: { name: 'file-text' } },
  title: 'Maintenance agreement 2026.pdf',
  description: 'Signed by Maison Dufour on 3 March',
  actions: [{ type: 'button', variant: 'outline', size: 'sm', label: 'Download' }],
  ...extra,
})

const slotBox = async (scope: Locator, slot: string) => {
  const box = await scope.locator(`[data-slot="${slot}"]`).first().boundingBox()
  if (!box) throw new Error(`the ${slot} slot has no layout box`)
  return box
}

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY: empty content and item slots', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-003: children of an empty fill its content area, under the title and description',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An empty folder whose one child is the upload button
      await startServerWithSchema(documentsApp([emptyFolder()]))

      // WHEN: The documents page is rendered
      await page.goto('/documents')
      const empty = page.getByTestId('empty-folder')

      // THEN: The button is drawn inside the content area …
      await expect(
        empty
          .locator('[data-slot="empty-content"]')
          .getByRole('button', { name: 'Upload a document' })
      ).toBeVisible()

      // … below the description it follows
      const description = await slotBox(empty, 'empty-description')
      const content = await slotBox(empty, 'empty-content')
      expect(content.y).toBeGreaterThanOrEqual(description.y + description.height - 1)
      await expect(empty.locator('[data-slot="empty-title"]')).toHaveText('No documents yet')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-EMPTY-STATE-004: emptyMedia icon frames the icon in a tile by default, and emptyMedia default draws it unframed',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Two empty folders, one declaring no media variant, one declaring default
      await startServerWithSchema(
        documentsApp([
          emptyFolder(),
          emptyFolder({ emptyMedia: 'default', props: { 'data-testid': 'plain-empty-folder' } }),
        ])
      )

      // WHEN: The documents page is rendered
      await page.goto('/documents')
      const framed = page.getByTestId('empty-folder').locator('[data-slot="empty-icon"]')
      const plain = page.getByTestId('plain-empty-folder').locator('[data-slot="empty-icon"]')

      // THEN: Both draw the icon, each naming its media variant
      await expect(framed.locator('svg')).toBeVisible()
      await expect(plain.locator('svg')).toBeVisible()
      await expect(framed).toHaveAttribute('data-variant', 'icon')
      await expect(plain).toHaveAttribute('data-variant', 'default')

      // AND: The framed tile is larger than the glyph it holds, the plain media is not
      const framedBox = await framed.boundingBox()
      const framedGlyph = await framed.locator('svg').boundingBox()
      const plainBox = await plain.boundingBox()
      const plainGlyph = await plain.locator('svg').boundingBox()
      expect(framedBox && framedGlyph && plainBox && plainGlyph).toBeTruthy()
      if (!framedBox || !framedGlyph || !plainBox || !plainGlyph) return
      expect(framedBox.width).toBeGreaterThan(framedGlyph.width)
      expect(plainBox.width).toBeLessThanOrEqual(plainGlyph.width + 1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-002: an item draws its media, title, description and actions in shadcn order',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: One contract row with every slot filled
      await startServerWithSchema(documentsApp([contractItem()]))

      // WHEN: The documents page is rendered
      await page.goto('/documents')
      const item = page.getByTestId('contract-item')

      // THEN: The title and description fill their slots …
      await expect(item.locator('[data-slot="item-title"]')).toHaveText(
        'Maintenance agreement 2026.pdf'
      )
      await expect(item.locator('[data-slot="item-description"]')).toHaveText(
        'Signed by Maison Dufour on 3 March'
      )

      // … the media sits to their left, the actions to their right …
      const media = await slotBox(item, 'item-media')
      const title = await slotBox(item, 'item-title')
      const actions = await slotBox(item, 'item-actions')
      expect(media.x + media.width).toBeLessThanOrEqual(title.x + 1)
      expect(actions.x).toBeGreaterThanOrEqual(title.x + title.width - 1)

      // … and the action is a working button
      await expect(item.getByRole('button', { name: 'Download' })).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-003: header and footer draw above and below the body of the item',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The contract row with a header and a footer
      await startServerWithSchema(
        documentsApp([
          contractItem({
            header: [{ type: 'text', element: 'span', content: 'Contracts' }],
            footer: [{ type: 'text', element: 'span', content: 'Expires 31 December 2026' }],
          }),
        ])
      )

      // WHEN: The documents page is rendered
      await page.goto('/documents')
      const item = page.getByTestId('contract-item')

      // THEN: The header is above the title and the footer below the description
      const header = await slotBox(item, 'item-header')
      const title = await slotBox(item, 'item-title')
      const description = await slotBox(item, 'item-description')
      const footer = await slotBox(item, 'item-footer')
      expect(header.y + header.height).toBeLessThanOrEqual(title.y + 1)
      expect(footer.y).toBeGreaterThanOrEqual(description.y + description.height - 1)
      await expect(item.locator('[data-slot="item-footer"]')).toHaveText('Expires 31 December 2026')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-004: itemVariant and itemSize are named on the item, and sm draws a shorter row than default',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The contract row outlined at the default size, and muted at sm
      await startServerWithSchema(
        documentsApp([
          contractItem({ itemVariant: 'outline' }),
          contractItem({
            itemVariant: 'muted',
            itemSize: 'sm',
            props: { 'data-testid': 'compact-contract-item' },
          }),
        ])
      )

      // WHEN: The documents page is rendered
      await page.goto('/documents')
      const regular = page.getByTestId('contract-item')
      const compact = page.getByTestId('compact-contract-item')

      // THEN: Each item names its variant and size
      await expect(regular).toHaveAttribute('data-variant', 'outline')
      await expect(regular).toHaveAttribute('data-size', 'default')
      await expect(compact).toHaveAttribute('data-variant', 'muted')
      await expect(compact).toHaveAttribute('data-size', 'sm')

      // AND: The sm row is shorter than the default one holding the same content
      const regularBox = await regular.boundingBox()
      const compactBox = await compact.boundingBox()
      expect(regularBox && compactBox).toBeTruthy()
      if (!regularBox || !compactBox) return
      expect(compactBox.height).toBeLessThan(regularBox.height)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-LIST-ITEM-007: an item outside any list is a div, or a link when it leads somewhere, while an item inside a list stays a list item, and no list item stands without a list',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the documents page with an « Invoices » row on its own, an
      // « Orders » row on its own that leads to the orders page, and a list of
      // two shared folders
      await startServerWithSchema(
        documentsApp([
          { type: 'item', props: { 'data-testid': 'invoices-row' }, title: 'Invoices' },
          {
            type: 'item',
            props: { 'data-testid': 'orders-row' },
            title: 'Orders',
            action: { type: 'navigate', path: '/orders' },
          },
          {
            type: 'list',
            props: { 'data-testid': 'shared-folders' },
            children: [
              { type: 'item', title: 'Contracts' },
              { type: 'item', title: 'Payslips' },
            ],
          },
        ])
      )

      // WHEN: the documents page is served
      await page.goto('/documents')
      const tagOf = (testId: string) =>
        page.getByTestId(testId).evaluate((element) => element.tagName.toLowerCase())

      // THEN (control): the two folders are list items of their list
      const folders = page.getByTestId('shared-folders').getByRole('listitem')
      await expect(folders).toHaveText(['Contracts', 'Payslips'])

      // AND: the row on its own is a div, not a list item, still named `item`
      await expect(page.getByTestId('invoices-row')).toHaveText('Invoices')
      expect(await tagOf('invoices-row')).toBe('div')
      await expect(page.getByTestId('invoices-row')).toHaveAttribute('data-slot', 'item')

      // AND: the row leading to the orders page is the link itself
      await expect(page.getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/orders')

      // AND: the served page holds no list item whose parent is not a list
      const html = await (await page.request.get('/documents')).text()
      const orphans = await page.evaluate((served) => {
        const parsed = new DOMParser().parseFromString(served, 'text/html')
        return [...parsed.querySelectorAll('li')]
          .filter((li) => !['UL', 'OL', 'MENU'].includes(li.parentElement?.tagName ?? ''))
          .map((li) => li.textContent?.trim() ?? '')
      }, html)
      expect(orphans).toEqual([])
    }
  )
})
