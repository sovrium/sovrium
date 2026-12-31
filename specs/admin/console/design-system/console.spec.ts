/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  APP_SCOPE,
  buildLoudlyThemedApp,
  computedBackground,
  computedShellBackground,
  expectOperatorPageStillThemed,
  LOUD_BACKGROUND_HEX,
  LOUD_BACKGROUND_RGB,
  LOUD_FOREGROUND_HEX,
  LOUD_PRIMARY_HEX,
  resolvedToken,
  resolvedTokenOn,
} from '@/specs/admin/_theme-probes'
import {
  expectFixedThroughContentScroll,
  moveMouseOver,
  openSidebarGroup,
  paintOf,
} from '@/specs/admin/console/_helpers'
import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the Design System console — its information architecture
 *
 * User Story: US-ADMIN-CONSOLE-DESIGN-SYSTEM-CONSOLE
 *
 * What the SECTION is lives here; what one PAGE says is in that page's file. The
 * Overview's sidebar row and its children are console claims (`-001`, `-045`, `-059`);
 * its summary figures, coverage list and quick-copy chips are in `overview.spec.ts`.
 *
 * ONE surface:
 *
 * /_admin/design-system[/:page] the console SECTION, in Sovrium chrome — five pages,
 * navigated from the sidebar, each drawing the operator's design system FLAT in its own
 * document
 *
 * ─── ONE SCHEME AXIS --
 *
 * Chrome and specimens share one scheme: the shared stored preference
 * (`localStorage.theme` / `html.dark`), set from the account menu. `?scheme=dark|light`
 * is a DEEP LINK that sets that one axis — chrome and scope together, for that request,
 * persisting nothing. `-118` and `-062` hold that a half-dark page is unreachable.
 *
 * ─── ONE HOST FOR THE CONTENT --
 *
 * There is no standalone preview route: a second host for the same content is a second
 * place for the scheme, the rail and the specimen bounds to disagree. The sweeps of
 * `-004` and `-007` carry an explicit population FLOOR so they cannot shrink to a
 * sample that lets an unguarded page ship.
 *
 * ─── FIVE PAGES, THREE OF THEM CONDITIONAL --
 *
 * The row is `Design system` inside the sidebar's `Design` group, with five children —
 * Overview, Foundations, Components, Brand, Voice — and Components, Brand and Voice
 * each exist only where the app declares templates, the identity half of `design`, and
 * a voice. An undeclared one answers 404 like an unknown path. The engine's own
 * component catalogue ships in `sovrium docs components`, never here.
 *
 * ─── NO IFRAME, A SCOPE --
 *
 * The operator's design system renders FLAT, in the console document, on every page: a
 * specimen inside a nested scrolling document is not how a reader reads a design
 * system. The boundary is a SCOPE: a subtree marked `[data-design-app-scope]` under
 * which the operator's token layer is re-emitted. `ADMIN-DESIGN-SYSTEM-058` asserts
 * that the scope wears the operator's design, and every other assertion rests on it.
 *
 * ─── TWO TRAPS THIS FILE IS BUILT TO AVOID --
 *
 * 1. **Never assert the console's `body` background.** It computes to `rgba(0, 0, 0,
 *    0)` — the console puts no background utility on `body`, so the assertion is
 *    vacuously true forever. See `_theme-probes.ts` for the full channel description.
 *
 * 2. **Every isolation assertion carries a positive control.** "The chrome is not red"
 *    is satisfied by a build where theming broke entirely; "an anonymous caller gets
 *    404" is satisfied by a route that does not exist. Each spec below asserts the
 *    affirmative half first.
 *
 * A third trap: **an absence asserted on a page that 404s passes.** Every page's
 * assertions therefore open by proving the page RENDERED before any absence is claimed
 * on it.
 *
 * ─── ON SNAPSHOTS --
 *
 * No snapshot assertion: structure is asserted through roles and headings, and
 * appearance through computed style — which is the instrument that actually
 * distinguishes whose theme is painting what.
 */

/**
 * Turn the wheel over the page's specimens and report who took it: whether the
 * shell's scrolling column moved, and which ancestors between the specimens and
 * that column moved instead. Exactly one region scrolls when the column moved
 * and nothing between moved.
 */
async function wheelOverSpecimens(
  page: Page
): Promise<{ columnMoved: boolean; nestedScrollers: readonly string[] }> {
  const surface = page.locator(`${APP_SCOPE} ${PREVIEW_SURFACE}`).first()
  const scrollTops = () =>
    surface.evaluate((element) => {
      const chain: { name: string; top: number }[] = []
      for (let node = element.parentElement; node !== null; node = node.parentElement) {
        chain.push({ name: `${node.tagName.toLowerCase()}#${node.id}`, top: node.scrollTop })
        if (node.id === 'admin-surface-content') break
      }
      return chain
    })
  await surface.hover()
  const before = await scrollTops()
  await page.mouse.wheel(0, 300)
  await expect.poll(async () => JSON.stringify(await scrollTops())).not.toBe(JSON.stringify(before))
  const after = await scrollTops()
  const moved = after.filter((entry, index) => entry.top !== before[index]?.top)
  return {
    columnMoved: moved.some((entry) => entry.name.endsWith('#admin-surface-content')),
    nestedScrollers: moved
      .filter((entry) => !entry.name.endsWith('#admin-surface-content'))
      .map((entry) => entry.name),
  }
}

/** The sidebar's current row is marked by the muted surface role. */
const MUTED_SURFACE_TOKENS = ['--color-muted', '--muted'] as const

const ADMIN = {
  email: 'admin@example.com',
  password: 'AdminPass123!',
  name: 'Design Console Admin',
}

/** The section root, which is also the Overview page. */
const CONSOLE_ROOT = '/_admin/design-system'
const OVERVIEW_PATH = CONSOLE_ROOT
const AGENTS_PATH = `${CONSOLE_ROOT}/agents`

/**
 * The name of the section itself — the word the breadcrumb states on every
 * page, and the Overview page's own `h1`.
 */
const SECTION_LABEL = 'Design system'

/**
 * The five SECTION pages, each pairing its route with the `h1` it renders.
 *
 * The title is what `003` and `008` read for their positive control; see {@link
 * expectConsolePageRendered}.
 */
const SECTION_PAGES = [
  { slug: 'foundations', title: 'Foundations', path: `${CONSOLE_ROOT}/foundations` },
  { slug: 'components', title: 'Components', path: `${CONSOLE_ROOT}/components` },
  { slug: 'brand', title: 'Brand', path: `${CONSOLE_ROOT}/brand` },
  { slug: 'voice', title: 'Voice', path: `${CONSOLE_ROOT}/voice` },
] as const

/**
 * The section pages EVERY app has. Foundations is the app's resolved tokens,
 * which an app declaring nothing still has by inheritance; Components, Brand and
 * Voice each exist only where the app declares what they draw (templates, the
 * identity half of `design`, a voice), and 404 everywhere else.
 */
const UNCONDITIONAL_SECTION_PAGES = SECTION_PAGES.filter(
  (section) => section.slug === 'foundations'
)

/** The section pages that exist only where the app declares their subject. */
const DECLARED_SECTION_PAGES = SECTION_PAGES.filter((section) => section.slug !== 'foundations')

/** The Overview, whose own name IS the section name. */
const OVERVIEW_PAGE = { path: OVERVIEW_PATH, title: SECTION_LABEL } as const

/**
 * The one page that draws NO app scope at all. It carries the share link and the CLI
 * block in its own `Share and export` section; `-113`, `-114` and `-115` in
 * `overview.spec.ts` read them there.
 */
const FRAMELESS_PAGES = [OVERVIEW_PAGE] as const

/** Every console page, in sidebar order, paired with the `h1` it renders. */
const CONSOLE_PAGES = [
  OVERVIEW_PAGE,
  ...SECTION_PAGES.map(({ path, title }) => ({ path, title })),
] as const

/** Every console page path, in sidebar order. */
const ALL_CONSOLE_PAGES: readonly string[] = CONSOLE_PAGES.map((consolePage) => consolePage.path)

/**
 * Addresses of a component catalogue the section does not serve.
 *
 * The engine's component catalogue ships in `sovrium docs components`; it is nothing
 * specific to the operator's app. Two addresses stand for the whole family, asserted
 * 404 for an admin as well as for a stranger.
 */
const RETIRED_KIT_ROUTES: readonly string[] = [
  `${CONSOLE_ROOT}/ui-kit`,
  `${CONSOLE_ROOT}/ui-kit/button`,
  `${CONSOLE_ROOT}/ui-kit/data-table`,
]

/**
 * ROUTES THE SECTION DOES NOT SERVE, kept so their absence is a tested fact rather than
 * an assumption.
 *
 * Nothing links to these paths, so no other assertion would turn red if a surface were
 * mounted there. They are asserted 404 **for an admin as well as for a stranger**,
 * which is the only form in which "there is no such route" is testable: 404 for an
 * anonymous caller is what a guarded live route already returns.
 *
 * Four families: the page-level previews, the per-category component catalogs, the
 * field catalogs, and `/agents`.
 */
const RETIRED_ROUTES: readonly string[] = [
  AGENTS_PATH,
  ...RETIRED_KIT_ROUTES,
  `${CONSOLE_ROOT}/preview/foundations`,
  `${CONSOLE_ROOT}/preview/ui-kit`,
  `${CONSOLE_ROOT}/preview/app-components`,
  `${CONSOLE_ROOT}/preview/brand`,
  `${CONSOLE_ROOT}/preview/voice`,
  `${CONSOLE_ROOT}/preview/components/form-controls`,
  `${CONSOLE_ROOT}/preview/components/data`,
  `${CONSOLE_ROOT}/preview/components/structural`,
  `${CONSOLE_ROOT}/preview/components/layout`,
  `${CONSOLE_ROOT}/preview/fields/text`,
]

/**
 * The five sidebar children, as `{ name, href }`. `name` is the testid suffix
 * under the established `data-nav-{key}-{name}` convention
 * (`admin-sidebar-data-groups.tsx`).
 *
 * Exactly these five under an open `Design system` row, in this order:
 * Overview, Foundations, Components, Brand, Voice — on an app declaring
 * component templates, a brand and a voice, which `buildConsoleApp` does. `-045`
 * asserts the count, so a sixth cannot arrive unnoticed.
 */
const SIDEBAR_CHILDREN = [
  { name: 'overview', label: /design system/i, href: OVERVIEW_PATH },
  { name: 'foundations', label: /foundations/i, href: `${CONSOLE_ROOT}/foundations` },
  { name: 'components', label: /components/i, href: `${CONSOLE_ROOT}/components` },
  { name: 'brand', label: /brand/i, href: `${CONSOLE_ROOT}/brand` },
  { name: 'voice', label: /voice/i, href: `${CONSOLE_ROOT}/voice` },
] as const

/**
 * The ONE scheme control a design-system page carries: the Light, Dark and
 * System radio items of the operator's account menu in the console sidebar.
 *
 * ─── WHERE IT LIVES --
 *
 * The theme has one home, the account menu (`-073` in `foundations.spec.ts` owns that
 * criterion and asserts that the header has none). `-003` only needs the control as the
 * positive control of its read-only sweep, so it opens the menu the same way
 * `-073` does: by the menu's own testid, because a design-system page may draw
 * dropdown-menu SPECIMENS inside the app scope and document order is not a
 * sentence about which menu is the operator's.
 */
const accountMenuTrigger = (page: Page) =>
  page
    .getByTestId('operator-menu')
    .and(page.getByRole('button'))
    .or(page.getByTestId('operator-menu').getByRole('button'))
    .first()

/** The three scheme choices of the open account menu. */
const SCHEME_CHOICE_NAMES = ['Light', 'Dark', 'System'] as const

/**
 * The element that is GENUINELY PAINTED in the operator's background — inside
 * the app scope on a console page.
 *
 * A resolved custom property proves the cascade carries a value; a painted
 * element proves something actually uses it. This one is painted by the UTILITY
 * CLASSES `bg-background text-foreground` (`design-system-preview-surface.ts`),
 * which is what makes it the right probe rather than merely a convenient one —
 * see {@link expectTwoSubtrees}.
 */
const PREVIEW_SURFACE = '[data-testid="preview-surface"]'

/**
 * THE ASSERTION THE FLAT PAGES LIVE ON: the specimen wears the operator's design.
 *
 * ─── WHY IT READS PAINT AND NOT THE ROLE VARIABLES --
 *
 * A wrapper that re-declares only the role variables reads back PERFECTLY on every such
 * probe and paints every utility class STALE, because `default-theme-layer.ts` declares
 * `--color-primary: var(--primary)` at `:root`, where the role variable resolves once
 * and then inherits as a literal. A spec asserting `--background` inside the scope
 * would go green against exactly that implementation. So the oracle is a PAINTED
 * element.
 *
 * ─── AND THE CLAIM IS FIDELITY, NOT DIVERGENCE (DEC-126) --
 *
 * Under the design cascade the operator's `theme` REPLACES the reference key by key in
 * the console stylesheet, so `--color-background` is byte-identical at `:root` and
 * inside the scope by construction. What is asserted is that the specimen wears the
 * operator's design EXACTLY AS DECLARED, with no reference value standing in for a
 * token they set.
 *
 * ─── AND WHY THE FIXTURE IS DELIBERATELY GARISH --
 *
 * The claim presupposes the operator's value cannot be reached by inheriting. On a real
 * app it often can: an app whose primary IS the platform default gives a scope
 * resolving nothing the same reading as a scope resolving correctly.
 * `buildLoudlyThemedApp` declares pure red, blue and magenta for exactly this reason.
 */
const expectOperatorDesignDrawn = async (
  page: Page,
  operatorBackgroundRgb: string
): Promise<void> => {
  // THE SCOPE EXISTS AND RENDERED. Every assertion below is about a subtree;
  // all of them pass vacuously if there is no subtree.
  await expect(page.locator(APP_SCOPE)).toHaveCount(1)
  await expect(page.locator(`${APP_SCOPE} ${PREVIEW_SURFACE}`)).toBeVisible()

  // THE CLAIM — the specimen wears the operator's DECLARED value, exactly.
  //
  // Read off an element styled by a utility class rather than by a role `var()`
  // directly, for the reason the header gives: a wrapper re-declaring only
  // the role variables reads back perfectly on every such probe and paints stale.
  expect(
    await computedBackground(page, `${APP_SCOPE} ${PREVIEW_SURFACE}`),
    'the specimen is not wearing the operator’s declared background'
  ).toBe(operatorBackgroundRgb)

  // AND — NO REFERENCE FALLBACK. The alias the utility resolves through carries
  // a value, so the paint above came from a resolved token rather than from a
  // browser default that happens to match.
  //
  // ─── WHY NOT A DIVERGENCE --
  //
  // Under the cascade (DEC-126) the operator's `theme` replaces the reference key by
  // key in the console stylesheet, so `--color-background` is byte-identical inside and
  // outside the scope BY CONSTRUCTION.
  //
  // What the scope guarantees is what is asserted here: a specimen is drawn with the
  // operator's design exactly as declared, with no reference value standing in for a
  // token they set. The scope also does three mechanical jobs — it carries their
  // `components[]` into the candidate corpus, it is an input of
  // `precompiledStampOf(app)` (a generic pre-compiled stylesheet is served only to an
  // app whose stamp equals it, so a scoped console is never handed the operator's
  // file), and it anchors the specimens — none of which is a claim about divergence.
  const scopeAlias = await resolvedTokenOn(page, APP_SCOPE, '--color-background')
  expect(scopeAlias, 'the scope resolves no --color-background at all').not.toBe('')

  // AND: The chrome is not transparent — a console that painted nothing would
  // satisfy a same-value assertion for the worst possible reason. `body` is the
  // trap here and is never read; see `_theme-probes.ts`.
  expect(await computedShellBackground(page)).not.toBe('rgba(0, 0, 0, 0)')
}

/**
 * How many controls of `role` the page draws OUTSIDE the app scope.
 *
 * ─── "OUTSIDE THE SCOPE" IS A FACT ABOUT AN ANCESTOR, NOT A SELECTOR ────────
 *
 * The obvious encoding — `page.locator('body :not(SCOPE):not(SCOPE *)')`
 * chained to `getByRole` — cannot express it. A chained `getByRole` returns
 * DESCENDANTS of every matched element, and every ANCESTOR of the scope
 * (`main`, the page body, the panel card) is itself neither the scope nor
 * inside it, so it matches "chrome" and drags the scope's own controls back in
 * through the chain. The selector could only be right if the scope were a direct child
 * of `<body>`, which it is not and cannot be — it renders inside the console shell.
 *
 * So the ancestry is tested directly, with the same `closest()` idiom the
 * inertness sweep uses, which is a stricter statement of the same sentence.
 */
const controlsOutsideScope = (page: Page, role: 'textbox' | 'combobox'): Promise<number> =>
  page
    .getByRole(role)
    .evaluateAll(
      (elements, scope) => elements.filter((element) => element.closest(scope) === null).length,
      APP_SCOPE
    )

/**
 * The sidebar's `Design` group label — the ONE control between the console's
 * navigation and the design-system pages.
 *
 * Each named group folds behind its label (DEC-1689 point 10), so the label is
 * a button carrying `aria-expanded`: the group holding the current page opens
 * on arrival, every other one is shut until its label is pressed. The pages
 * are the group's own rows: there is no "Design system" disclosure inside the
 * group re-opening the list the label has just opened. Scoped to the `Console`
 * landmark and `exact`, because on a console about design the page body
 * carries controls named after design too.
 */
const sidebarDesignToggle = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Console' })
    .getByRole('button', { name: 'Design', exact: true })

/**
 * Open the sidebar's `Design` group, pressing its label only when it is shut,
 * and wait for the section's first row.
 */
const openSidebarDesignGroup = async (page: Page): Promise<void> => {
  await openSidebarGroup(page, 'Design')
  await expect(page.getByTestId('data-nav-design-system-overview')).toBeVisible()
}

/**
 * The positive control every absence assertion on a console page opens with: this page
 * RENDERED, and it rendered as itself, inside the design system.
 *
 * Two claims:
 *
 * 1. **The `h1` is this page's OWN name.** An exact match on the page's own title, so
 *    Brand rendering the Voice body fails it.
 *
 * 2. **The trail places it under the design system.** Section membership is a
 *    NAVIGATION fact, and the breadcrumb is the element that states it —
 *    `aria-current="page"` marks this page's crumb, and the trail ahead of it names the
 *    section. A page mounted under the wrong section keeps its own `h1` and fails here.
 *
 * Neither clause reads the eyebrow, deliberately: whether the section name is ALSO
 * restated above the `h1` is a presentation choice this criterion has no business
 * forcing.
 *
 * ─── THE TRAIL IS THE CONSOLE'S OWN, NEVER WHICHEVER ONE THE PAGE DREW --
 *
 * A console that documents an app's components may draw a breadcrumb specimen in a page
 * body, so a document can hold two trails. The one meant here is the SHELL's — the one
 * in the console chrome (`config/components/shell.ts`), which every page gets from
 * `withShell` and which no page body can produce, because a drawn specimen renders
 * inside the page content and never inside the topbar. That is a containment fact about
 * the console frame rather than a name a page can collide with.
 */
const expectConsolePageRendered = async (page: Page, title: string): Promise<void> => {
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()

  // `getByRole`, not the testid: the console's trail has to BE a navigation landmark
  // named "Breadcrumb", and reading it by test hook alone would let that decay
  // silently. The topbar only says WHICH one.
  const breadcrumb = page
    .getByTestId('design-system-topbar')
    .getByRole('navigation', { name: 'Breadcrumb' })
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(title)
  await expect(breadcrumb).toContainText(SECTION_LABEL)
}
/** The two components the collapse fixture declares: one short, one tall. */
const LIGHT_COMPONENT = 'site-header'
const HEAVY_COMPONENT = 'site-trust-band'

/**
 * Text carried by the HEAVY component's own children.
 *
 * The signal for drawn-versus-collapsed, and deliberately the component's
 * RENDERED content rather than a structural hook: a card that is collapsed
 * has not rendered its children, and one that is expanded has. That reading
 * holds whatever markup the disclosure ends up using.
 */
const HEAVY_COMPONENT_CONTENT = 'Trusted by teams'

/**
 * Asserts the page draws the component's specimen: at least one width frame,
 * and every frame's document carrying the component's own rendered words.
 *
 * A width frame draws its specimen in an IFRAME of that width — the only way
 * a responsive variant answers the frame rather than the browser — so the
 * words are read inside each frame's own document. Each frame is one width of
 * the same specimen; a frame missing the words did not render at that width.
 */
const expectSpecimenFramesDraw = async (page: Page, words: string): Promise<void> => {
  const documents = page.locator(
    '[data-design-viewport-frame] iframe[data-design-viewport-document]'
  )
  await expect(documents.first()).toBeAttached()
  for (const document_ of await documents.all()) {
    await expect(document_.contentFrame().locator('body')).toContainText(words)
  }
}

/**
 * An app declaring a SECOND, taller reusable component.
 *
 * `buildConsoleApp` declares one, which cannot distinguish "the page collapses
 * the heavy card" from "the page collapses everything" or from "the page draws
 * everything". Two components with different shapes is the smallest fixture
 * where a collapse is observable as a CHOICE.
 */
const buildCollapsibleComponentsApp = () => {
  const base = buildConsoleApp()
  return {
    ...base,
    components: [
      ...base.components,
      {
        name: HEAVY_COMPONENT,
        type: 'container' as const,
        children: [
          { type: 'text' as const, element: 'p' as const, content: HEAVY_COMPONENT_CONTENT },
          { type: 'text' as const, element: 'p' as const, content: 'One config file' },
          { type: 'text' as const, element: 'p' as const, content: 'On your own infrastructure' },
        ],
      },
    ],
  }
}

/** A SECOND tall template, so the index offers more than one way in. */
const SECOND_HEAVY_COMPONENT = 'site-footer'

/**
 * An app declaring THREE templates: one short, two tall.
 *
 * `buildCollapsibleComponentsApp` declares one heavy template, so an index built
 * from it offers exactly one link into the sub-route — and a sweep over one
 * address cannot tell "the index links the names this app declares" from "the
 * index links one name that happens to be right". Two heavy templates is the
 * smallest fixture in which the set of ways in is a SET.
 *
 * The third name is deliberately a plausible operator template rather than a
 * test-shaped one, because an index can read plausibly and point nowhere.
 */
const buildTwoWaysInApp = () => {
  const base = buildCollapsibleComponentsApp()
  return {
    ...base,
    components: [
      ...base.components,
      {
        name: SECOND_HEAVY_COMPONENT,
        type: 'container' as const,
        children: [
          { type: 'text' as const, element: 'p' as const, content: 'Self-hosted, always' },
          { type: 'text' as const, element: 'p' as const, content: 'One config file' },
          { type: 'text' as const, element: 'p' as const, content: 'Business Source License 1.1' },
        ],
      },
    ],
  }
}

/** The two halves of a responsive header, each the only one of its kind. */
const DESKTOP_CLUSTER = '[class~="lg:flex"]'
const MOBILE_DISCLOSURE = '[class~="lg:hidden"]'

/**
 * The address one viewport frame actually loaded, read from inside it.
 *
 * Deliberately the framed document's own `location.href` rather than the
 * `src` attribute on the `<iframe>`. Three reasons, and the first is the one
 * that matters: a hard-coded path would make every 404 assertion below pass
 * against a route that was never built, while reading the live address fails loudly
 * when there is no frame. It is also absolute, so an anonymous context with no
 * `baseURL` can use it. And it is what the browser RESOLVED, so a relative `src` that
 * resolved somewhere unintended is visible here and invisible in the attribute.
 */
const framedDocumentUrl = (page: Page, label: string): Promise<string> =>
  page
    .frameLocator(`[data-design-viewport-frame="${label}"] iframe`)
    .locator('body')
    .evaluate(() => window.location.href)

/**
 * What each viewport frame shows of its document, read in one pass (`-243`,
 * `-284`).
 *
 * `widthShown` and `heightShown` are the on-screen size over the document's
 * own size, on each axis: 1 for a frame drawn at full size, below 1 for a frame
 * scaled to fit its column. Equal on both axes means the whole document is in
 * view; a frame cut at the bottom shows less of its height than of its width.
 * `x` is the frame's left edge, for the shared-edge half of `-243`.
 */
const readFrameBoxes = (
  nodes: readonly Element[]
): { widthShown: number; heightShown: number; x: number }[] =>
  nodes.map((node) => {
    const element = node as HTMLIFrameElement
    const box = element.getBoundingClientRect()
    const documentElement = element.contentDocument?.documentElement
    const innerWidth = element.contentWindow?.innerWidth ?? Number.POSITIVE_INFINITY
    const innerHeight = documentElement?.scrollHeight ?? Number.POSITIVE_INFINITY
    return {
      widthShown: box.width / innerWidth,
      heightShown: box.height / innerHeight,
      x: Math.round(box.x),
    }
  })

/** A template binding a choice control to a table field, and its own words (`-279`). */
const BOUND_FILTER_COMPONENT = 'company-filter-bar'
const BOUND_FILTER_WORDS = 'Filter companies by sector'
const BOUND_FILTER_OPTIONS = ['Aerospace', 'Biotechnology', 'Logistics'] as const

/** The three widths the Components detail page stacks, in the order it draws them. */
const FRAME_WIDTHS = [
  { label: 'desktop', width: 1280 },
  { label: 'tablet', width: 768 },
  { label: 'mobile', width: 375 },
] as const

/**
 * An app whose `site-header` has a REAL breakpoint — the fixture the viewport
 * frames exist for.
 *
 * `buildConsoleApp`'s header is one `h2`, which has no layout at any width, so
 * against it "the frame re-rendered at 375" and "the frame did nothing" are the
 * same picture. This one mirrors the shape a public website commonly ships: a desktop
 * cluster that is `hidden` below `lg` and `flex` at `lg+`, and a disclosure that is the
 * exact inverse. Tailwind's `lg` is 1024, so 1280 sits above it while 768 and 375 both
 * sit below — which is what lets ONE fixture answer all three frames.
 *
 * The two halves are located by their utility class rather than by a testid,
 * deliberately: a testid would be a marker this fixture invented, and what the
 * criterion is about is whether a real `lg:` rule fired. Each selector matches
 * exactly one element in this header, which the specs assert before reading it.
 */
const buildResponsiveComponentApp = () => {
  const base = buildConsoleApp()
  return {
    ...base,
    components: [
      {
        name: 'site-header',
        type: 'container' as const,
        guidance: { usage: HEADER_USAGE },
        children: [
          {
            type: 'container' as const,
            props: { className: 'hidden items-center gap-5 lg:flex' },
            children: [
              { type: 'text' as const, element: 'span' as const, content: HEADER_WORDMARK },
            ],
          },
          {
            type: 'container' as const,
            props: { className: 'relative lg:hidden' },
            children: [{ type: 'text' as const, element: 'span' as const, content: 'Menu' }],
          },
        ],
      },
    ],
  }
}

/**
 * The console app plus a companies table, and a template binding a `select` to
 * that table's single-select field beside its own words (`-279`).
 *
 * The table is real and its field really is a choice field, so the binding is
 * valid config the operator app accepts at boot. What the frame does with it is
 * the criterion: the framed document carries no tables at all.
 */
const buildBoundFilterApp = () => {
  const base = buildConsoleApp()
  return {
    ...base,
    tables: [
      ...base.tables,
      {
        id: 2,
        name: 'companies',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          {
            id: 2,
            name: 'industry',
            type: 'single-select' as const,
            options: [...BOUND_FILTER_OPTIONS],
          },
        ],
      },
    ],
    components: [
      ...base.components,
      {
        name: BOUND_FILTER_COMPONENT,
        type: 'container' as const,
        children: [
          { type: 'text' as const, element: 'p' as const, content: BOUND_FILTER_WORDS },
          {
            type: 'select' as const,
            props: { id: 'industry-filter', label: 'Industry' },
            optionsFrom: { table: 'companies', field: 'industry' },
          },
        ],
      },
    ],
  }
}

/**
 * A KPI card whose words are all `$` variables, and the samples the pages give
 * them (`-282`, `-283`).
 *
 * The card's four variables are supplied three different ways, so one fixture
 * answers every arm of "where does a specimen's sample come from":
 *
 *  - `label`, `value` and `cta` are supplied by BOTH embedding pages. The first
 *    page in `pages[]` declaration order wins, which is why the embedding page
 *    is placed BEFORE the base app's own home page and the second one after
 *    it: a build taking the last page, or the alphabetically first, prints
 *    `Revenue this quarter` and is caught.
 *  - `caption` is supplied by no page at all, so its sample is its own name,
 *    without the `$`.
 *
 * `cta` sits in a `button` rather than a `text`, so the props table's Type
 * column has two values to tell apart rather than one repeated four times.
 */
const SAMPLED_COMPONENT = 'kpi-card'
const SAMPLED_VARS = [
  { prop: 'label', type: 'text', sample: 'Projects delivered in 2026' },
  { prop: 'value', type: 'text', sample: '61' },
  { prop: 'caption', type: 'text', sample: 'caption' },
  { prop: 'cta', type: 'button', sample: 'Open the report' },
] as const
/**
 * The props table's three columns, read off each header's ACCESSIBLE NAME.
 *
 * A reader may sort any grid whose rows compare, this ledger included, so each
 * header holds a sort control whose glyph (`↕` at rest) is `aria-hidden` and
 * part of the header's text but never of its name. The name is what the
 * criterion is about, exactly as `decisions-register.spec.ts` reads its
 * columns; the count beside it stops a fourth column hiding past the end.
 */
const PROPS_COLUMNS = ['Prop', 'Type', 'Sample'] as const
const expectPropsColumns = async (table: Locator): Promise<void> => {
  const headers = table.getByRole('columnheader')
  await expect(headers).toHaveCount(PROPS_COLUMNS.length)
  for (const [index, name] of PROPS_COLUMNS.entries()) {
    await expect(headers.nth(index)).toHaveAccessibleName(name, { ignoreCase: false })
  }
}
const LATER_PAGE_LABEL = 'Revenue this quarter'
/** Any `$` variable of the template, as it would leak if left unsubstituted. */
const UNSUBSTITUTED_VAR = /\$(label|value|caption|cta)\b/
/**
 * A LIGHT template — two nodes, under `isHeavyTemplate`'s threshold — so the
 * index draws it inline. The KPI card above is heavy (five nodes), and the
 * index collapses a heavy template to a row with no specimen, so the inline
 * arm of `-282` is read on this one.
 */
const LIGHT_SAMPLED_COMPONENT = 'kpi-figure'
const LIGHT_SAMPLE = 'Delivered on time'

const buildSampledComponentApp = () => {
  const base = buildConsoleApp()
  return {
    ...base,
    components: [
      {
        name: SAMPLED_COMPONENT,
        type: 'card' as const,
        guidance: { usage: 'One headline figure, with what it counts and where to read more.' },
        props: { className: 'flex flex-col gap-1 p-4' },
        children: [
          { type: 'text' as const, element: 'span' as const, content: '$label' },
          { type: 'text' as const, element: 'span' as const, content: '$value' },
          { type: 'text' as const, element: 'span' as const, content: '$caption' },
          { type: 'button' as const, content: '$cta' },
        ],
      },
      {
        name: LIGHT_SAMPLED_COMPONENT,
        type: 'container' as const,
        children: [{ type: 'text' as const, element: 'span' as const, content: '$label' }],
      },
    ],
    pages: [
      {
        id: '10',
        name: 'kpis',
        path: '/kpis',
        components: [
          {
            component: SAMPLED_COMPONENT,
            vars: { label: 'Projects delivered in 2026', value: '61', cta: 'Open the report' },
          },
          { component: LIGHT_SAMPLED_COMPONENT, vars: { label: LIGHT_SAMPLE } },
        ],
      },
      ...base.pages.filter((declared) => declared.name !== 'about'),
      {
        id: '11',
        name: 'revenue',
        path: '/revenue',
        components: [
          {
            component: SAMPLED_COMPONENT,
            vars: { label: LATER_PAGE_LABEL, value: '€ 184 300', cta: 'See the pipeline' },
          },
        ],
      },
    ],
  }
}

/**
 * Names this app does NOT declare — absent from its index, refused by its route.
 *
 * The first four are not arbitrary. They are templates of Sovrium's OWN console chrome.
 * An index listing them would read correctly on the standalone `src/admin` preview —
 * where the console IS the app being documented — and be wrong on every other app,
 * because the sub-route's `:name` domain resolves the app the console is MOUNTED on.
 *
 * The fifth is the generic control: a name no app anywhere declares, so the
 * refusals cannot be read as a statement about those four in particular.
 */
const FOREIGN_COMPONENT_NAMES: readonly string[] = [
  'console-topbar',
  'console-data-page-header',
  'console-empty-state-card',
  'console-audit-row',
  'no-such-component-anywhere',
]

/** The shape of a link into one component's own page, wherever the console is mounted. */
const COMPONENT_DETAIL_HREF = /\/design-system\/components\/([^/?#]+)$/

/**
 * The component names a rendered index currently offers a way INTO, deduplicated.
 *
 * Read off the DOM rather than written down: an index and a route can each hold their
 * own idea of which names exist, and the only way a spec can catch that is to take one
 * side from the page and the other from the app.
 */
const linkedComponentNames = async (page: Page): Promise<readonly string[]> => {
  const hrefs = await page
    .locator('a[href]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
  return [
    ...new Set(
      hrefs.flatMap((href) => {
        const matched = COMPONENT_DETAIL_HREF.exec(href)
        return matched === null ? [] : [decodeURIComponent(matched[1] ?? '')]
      })
    ),
  ]
}

/** The two exports the Overview has to make reachable. */
const EXPORT_PATHS = {
  markdown: '/api/admin/design-system.md',
  json: '/api/admin/design-system.json',
} as const

/** Text carried by the app's own reusable component, so the Components page has something to draw. */
const HEADER_WORDMARK = 'Loud Wordmark'
const HEADER_USAGE = 'One per page, always the first child of the page container.'

/**
 * The loudly-themed app, plus the things a preview must NOT leak: a declared
 * env var and a table carrying a real record — and the things the pages exist to
 * render: a reusable component with usage guidance, and a second page that embeds it so
 * a usage count is a real number rather than a placeholder.
 */
const buildConsoleApp = () => {
  const base = buildLoudlyThemedApp('design-system-console-app')
  return {
    ...base,
    env: [{ key: 'STRIPE_KEY', description: 'Payment provider key', required: false }],
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      },
    ],
    components: [
      {
        name: 'site-header',
        type: 'container' as const,
        guidance: { usage: HEADER_USAGE },
        children: [{ type: 'text' as const, element: 'h2' as const, content: HEADER_WORDMARK }],
      },
    ],
    pages: [
      ...base.pages,
      {
        id: '2',
        name: 'about',
        path: '/about',
        components: [{ component: 'site-header' }],
      },
    ],
    design: {
      colors: {
        background: LOUD_BACKGROUND_HEX,
        foreground: LOUD_FOREGROUND_HEX,
        primary: LOUD_PRIMARY_HEX,
      },
      principles: ['Restraint over ornament', 'Colour is spent on error, and nowhere else'],
      voice: {
        personality: ['warm', 'direct', 'never condescending'],
        pronoun: 'tu',
        prefer: ['Lead a CTA with its verb.'],
        avoid: ['No exclamation marks in product chrome.'],
        tone: {
          empty: 'Say what this is, then the one next action.',
          error: 'State the constraint, then offer two ways forward. Never accuse.',
          destructive: 'Name what is deleted, how many, and whether it is reversible.',
        },
      },
      colorRoles: { primary: { usage: 'Primary CTA fill only.', pairsWith: 'foreground' } },
      zones: [
        { pattern: '/*', zone: 'marketing' },
        { pattern: '/about', zone: 'product' },
      ],
    },
  }
}

/**
 * The translation key the operator's component looks up, and the two strings
 * behind it.
 *
 * `$t:` lookups resolve against the RENDERING app's translations. The console
 * app is built by `buildDashboardSurfaceApp`, which pins
 * `OPERATOR_CONSOLE_LANGUAGES` — English, `detectBrowser: false`, and
 * DELIBERATELY no `translations` payload — while ALSO spreading the operator's
 * `components` so the Components page has something to draw. Without the operator's
 * table, the two together would print raw keys.
 *
 * The FRENCH string is the guard rail. Merging the operator's whole `languages` block
 * into the console would resolve the keys and hand the console a second locale it must
 * never wear — the hazard `OPERATOR_CONSOLE_LANGUAGES`' own doc comment warns about by
 * name. So the merge has to reach the `en` TABLE without widening `supported`.
 */
const NAV_KEY = '$t:nav.manifesto'
const NAV_EN = 'Manifesto'
const NAV_FR = 'Manifeste'

/**
 * The residue an UNRESOLVED lookup leaves — and it is NOT the whole `$t:` form.
 *
 * Against this fixture an unresolved specimen renders the bare `nav.manifesto`: the
 * renderer strips the `$t:` sentinel and then has no table to look the key up in, so
 * what reaches the page is the key without its marker. An assertion written against
 * `$t:` alone would therefore pass and prove nothing here. Both forms are swept; this
 * one is the clause that can actually fail.
 */
const NAV_KEY_BARE = 'nav.manifesto'

/**
 * The console app with a translated component — the shape every real operator app has.
 *
 * `buildConsoleApp` declares a component whose text is a LITERAL, so a Components-page
 * assertion on it passes against a renderer with no translation table at all.
 *
 * A SEPARATE fixture rather than `languages` added to `buildConsoleApp`,
 * deliberately: declaring `languages` changes the operator app's own page
 * ROUTING (locale prefixes), and several specs in this file assert on
 * `/about`. Widening the shared fixture to test i18n would silently re-point
 * assertions that have nothing to do with it.
 */
const buildTranslatedComponentApp = () => {
  const base = buildConsoleApp()
  return {
    ...base,
    name: 'design-system-translated-app',
    languages: {
      default: 'en',
      fallback: 'en',
      supported: [
        { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      ],
      translations: {
        en: { 'nav.manifesto': NAV_EN },
        fr: { 'nav.manifesto': NAV_FR },
      },
    },
    components: [
      {
        name: 'site-header',
        type: 'container' as const,
        children: [{ type: 'text' as const, element: 'h2' as const, content: NAV_KEY }],
      },
    ],
  }
}

/** The dark background this app declares, and the rgb a browser reports for it. */
const DECLARED_DARK_BACKGROUND_HEX = '#001133'
const DECLARED_DARK_BACKGROUND_RGB = 'rgb(0, 17, 51)'

/**
 * The console app with a colour scheme it DECLARED for itself, and a dark
 * palette to go with it. Both declarations are load-bearing.
 *
 * **`colorScheme`**, because `?scheme=dark` sets it on the generated preview
 * app, and that is what emits the shared no-FOUC head script. An app declaring
 * no scheme of its own gets no script at all on the LIGHT request, so the
 * light half of `ADMIN-DESIGN-SYSTEM-056` would be asserting that a document
 * with no scheme logic in it renders light — true, and about nothing.
 *
 * **`darkColors`**, because without it the two schemes PAINT IDENTICALLY.
 * `buildConsoleApp` declares `background: #ff0000` and no dark palette, so the preview
 * surface reports `rgb(255, 0, 0)` in both schemes and "the dark request repainted" is
 * unfalsifiable on that channel. A spec whose positive control cannot distinguish its
 * two states is not measuring the thing it names.
 */
const buildDeclaredSchemeApp = () => {
  const base = buildConsoleApp()
  return {
    ...base,
    design: {
      ...base.design,
      colorScheme: 'light' as const,
      darkColors: { background: DECLARED_DARK_BACKGROUND_HEX },
    },
  }
}

/** An app declaring NOTHING about design — the common case. */
const buildBareApp = () => ({
  name: 'design-system-bare-console-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
})

test.describe('US-ADMIN-CONSOLE-DESIGN-SYSTEM-CONSOLE: the design system, rendered in the console', () => {
  test(
    "ADMIN-DESIGN-SYSTEM-001: should list the design-system pages as the sidebar's Design group, its Overview routing to the console overview",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into the console
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The admin opens the console's home and opens the sidebar's
      // Design group by its label
      await page.goto('/_admin')
      await openSidebarDesignGroup(page)

      // THEN: The section's Overview is a row of the Design group, inside the
      // console's ONE navigation landmark — a row rendered anywhere else in the
      // sidebar would satisfy a bare visibility check — and it is a link
      const row = page
        .getByRole('navigation', { name: 'Console' })
        .getByTestId('data-nav-design-system-overview')
      await expect(row).toBeVisible()
      await expect(row).toHaveRole('link')
      await expect(row).toHaveAttribute('href', OVERVIEW_PATH)

      // AND: Nothing sits between the label and the pages. The group label
      // says `Design`; a "Design system" disclosure inside it would only re-ask the
      // question the label has just answered.
      await expect(page.getByTestId('data-nav-design-system')).toHaveCount(0)
      await expect(
        page
          .getByRole('navigation', { name: 'Console' })
          .getByRole('button', { name: 'Design system' })
      ).toHaveCount(0)

      // AND: It is not in the Developers group as well. Asserting only the
      // arrival would be satisfied by a build that registered the row twice.
      await expect(page.getByTestId('developer-nav-design-system')).toHaveCount(0)

      // WHEN: The Overview row is followed
      await row.click()

      // THEN: The Overview page loads
      await expect(page).toHaveURL(new RegExp(`${CONSOLE_ROOT}$`))
      await expect(page.getByRole('heading', { name: /design system/i }).first()).toBeVisible()
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-045: should open the Design group onto its five pages when its label is pressed, and mark the one being read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into the console, on its home page — outside the
      // section, where the Design group arrives shut behind its label
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await expect(sidebarDesignToggle(page)).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByTestId('data-nav-design-system-overview')).toBeHidden()

      // WHEN: The admin presses the Design label
      //
      // The rows are STATIC — five known pages, not a DB-backed object list —
      // and they are the group's own rows, drawn under its label.
      await openSidebarDesignGroup(page)
      await expect(sidebarDesignToggle(page)).toHaveAttribute('aria-expanded', 'true')

      // THEN: All five pages are revealed, each routing to its own page
      for (const child of SIDEBAR_CHILDREN) {
        const link = page.getByTestId(`data-nav-design-system-${child.name}`)
        await expect(link).toBeVisible()
        await expect(link).toHaveAttribute('href', child.href)
        await expect(link).toHaveText(child.label)
      }

      // AND: There are EXACTLY five — no UI kit row, and no "No items."
      // placeholder from a list that was fetched instead of declared
      await expect(page.locator('[data-testid^="data-nav-design-system-"]')).toHaveCount(
        SIDEBAR_CHILDREN.length
      )

      // WHEN: One of them is followed
      await page.getByTestId('data-nav-design-system-brand').click()

      // THEN: That page loads, AND the sidebar says which one is being read.
      await expect(page).toHaveURL(new RegExp(`${CONSOLE_ROOT}/brand$`))
      await expect(page.getByTestId('data-nav-design-system-brand')).toHaveAttribute(
        'aria-current',
        'page'
      )

      // AND: Exactly one row is current — a build that marked the whole group
      // would satisfy the assertion above
      await expect(
        page.locator('[data-testid^="data-nav-design-system-"][aria-current]')
      ).toHaveCount(1)

      // AND: The group arrives open on the page it now holds, so the operator
      // never re-opens it
      await expect(sidebarDesignToggle(page)).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('data-nav-design-system-voice')).toBeVisible()
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-305: should open the sidebar on the section that holds a component’s own page, and mark Components as the row being read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into a console whose app declares a component
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── A PAGE INSIDE A ROW --
      //
      // `-045` follows a sidebar row to one of the five pages it names. A component's
      // own page — `/components/<name>` — is named by none of them: it is a page INSIDE
      // the Components row, and that row has to claim it, or the sidebar says the
      // reader is nowhere at all.
      //
      // WHEN: The component's page is opened by its address — a deep link, the way a
      // teammate's message or a bookmark arrives, with no row clicked
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)

      // THEN: The sidebar's Design group arrives open — it holds the current
      // page — its rows on screen before anything is pressed
      await expect(sidebarDesignToggle(page)).toHaveAttribute('aria-expanded', 'true')

      // AND: Its pages are its own rows — no disclosure inside the group left
      // shut over them
      await expect(page.getByTestId('data-nav-design-system')).toHaveCount(0)
      await expect(page.getByTestId('data-nav-design-system-components')).toBeVisible()

      // AND: Components is the row being read — the page is inside it
      await expect(page.getByTestId('data-nav-design-system-components')).toHaveAttribute(
        'aria-current',
        'page'
      )

      // AND: It is the ONLY current row. The Overview's address is the section
      // root, which every sibling starts with, so a prefix match there would
      // mark Overview on every design-system page — two rows current, and the
      // assertion above satisfied by a build that marked the whole sub-tree.
      await expect(
        page.locator('[data-testid^="data-nav-design-system-"][aria-current]')
      ).toHaveCount(1)
      await expect(page.getByTestId('data-nav-design-system-overview')).not.toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: The Overview itself is opened
      await page.goto(CONSOLE_ROOT)

      // THEN (control): Overview is current there and Components is not — the
      // prefix reach runs from a row down into its own pages, never sideways
      await expect(page.getByTestId('data-nav-design-system-overview')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(
        page.locator('[data-testid^="data-nav-design-system-"][aria-current]')
      ).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-306: should title every design-system tab with the host app’s name, and a component’s own page with the component’s name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into a console whose host declares no
      // `displayName`, so `$app.label` is its slug title-cased
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── WHY THE TAB NAMES THE APP, THEN THE PAGE --
      //
      // Every other console tab names the app first, and a component's tab names the
      // component, as its address does — otherwise three open component tabs could not
      // be told apart.
      for (const [path, title] of [
        [CONSOLE_ROOT, 'Design System Console App — Design system'],
        [`${CONSOLE_ROOT}/foundations`, 'Design System Console App — Foundations'],
        [`${CONSOLE_ROOT}/components`, 'Design System Console App — Components'],
        [`${CONSOLE_ROOT}/components/site-header`, 'Design System Console App — site-header'],
      ] as const) {
        // WHEN: Each page is requested
        const served = await (await page.request.get(path)).text()

        // THEN: The server's head names the host and then the page — read off
        // the body, so a literal `$app.label` or `$param.name` a client repaint
        // covered would still fail here
        expect(served, path).toContain(`<title>${title}</title>`)
        expect(served, path).not.toContain('$app.')
        expect(served, path).not.toContain('$param.')

        // AND: So does the tab the operator holds
        await page.goto(path)
        await expect(page).toHaveTitle(title)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-314: should draw every design-system page title at the size every other console page title is drawn at',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into the console, on a page outside the design
      // system whose title is drawn — Profile names itself in a visible `h1`
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      const profileTitle = page.getByRole('heading', { level: 1 })
      await expect(profileTitle).toBeVisible()

      // The yardstick is read off a live page rather than pinned as a number:
      // the theme's type scale decides the pixels, and one size across the
      // console is the claim, not which size it is
      const yardstick = await profileTitle.evaluate((node) => {
        const style = getComputedStyle(node)
        return { fontSize: style.fontSize, fontWeight: style.fontWeight }
      })

      for (const [path, title] of [
        [CONSOLE_ROOT, 'Design system'],
        [`${CONSOLE_ROOT}/foundations`, 'Foundations'],
        [`${CONSOLE_ROOT}/components`, 'Components'],
      ] as const) {
        // WHEN: A design-system page is opened
        await page.goto(path)
        const heading = page.getByRole('heading', { level: 1, name: title, exact: true })
        await expect(heading, path).toBeVisible()

        // THEN: Its title is drawn at the same size and weight as Profile's, as on
        // every other console page
        const drawn = await heading.evaluate((node) => {
          const style = getComputedStyle(node)
          return { fontSize: style.fontSize, fontWeight: style.fontWeight }
        })
        expect(drawn, `${path} draws its title at the console's one title size`).toEqual(yardstick)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-059: should read the five design-system pages as the Design group’s own rows, the one being read marked by a surface',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin reading one of the design-system pages, so the Design
      // group arrives open
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(`${CONSOLE_ROOT}/brand`)

      // ─── THE PAGES ARE THE GROUP'S ROWS --
      //
      // They sit at the same level and in the same shape as every other group's rows.
      // What a reader needs is to tell which group they belong to and which one is
      // being read: containment, and a marked current row.
      //
      // WHEN: The Design group is read
      const group = page
        .getByRole('navigation', { name: 'Console' })
        .locator('[data-slot="sidebar-group"][data-sidebar-group="Design"]')
      await expect(group).toHaveCount(1)

      // THEN: All five pages live in that ONE group — the claim is containment
      for (const child of SIDEBAR_CHILDREN) {
        await expect(
          group.getByTestId(`data-nav-design-system-${child.name}`),
          `${child.name} sits outside the Design group`
        ).toBeVisible()
      }
      await expect(group.locator('[data-testid^="data-nav-design-system-"]')).toHaveCount(
        SIDEBAR_CHILDREN.length
      )

      // AND: No nested list sits between the heading and them — they are not
      // a sub-tree of some row of the group
      await expect(group.locator('[data-slot="sidebar-menu-sub"]')).toHaveCount(0)
      await expect(page.getByTestId('design-system-nav-children')).toHaveCount(0)

      // AND: The current page is marked by a surface, not only by the
      // `aria-current` `-045` already asserts. A group in which the row being
      // read looks identical to its siblings leaves the reader to guess.
      const current = group.locator('[aria-current="page"]')
      await expect(current).toHaveCount(1)
      await expectTokenBound(current, 'background-color', MUTED_SURFACE_TOKENS)
      await expectTokenNotBound(
        group.getByTestId('data-nav-design-system-voice'),
        'background-color',
        MUTED_SURFACE_TOKENS
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-058: should draw every section’s specimens with the operator’s declared design, in both schemes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app that declares a light palette AND a dark one, so the
      // dark half below has something to repaint TO.
      //
      // `buildDeclaredSchemeApp` rather than `buildConsoleApp` because
      // `buildConsoleApp` declares `background: #ff0000` and no dark palette, so both
      // schemes paint `rgb(255, 0, 0)` and "the dark request repainted the scope" is
      // unfalsifiable. A spec whose control cannot distinguish its two states is not
      // measuring the thing it names.
      await startServerWithSchema(buildDeclaredSchemeApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Each section page is opened in turn.
      //
      // Every page separately, because the scope is emitted per page: a page
      // that wired its wrapper differently, or that never merged the operator's
      // candidates into its stylesheet, is invisible to a single-page check.
      for (const section of SECTION_PAGES) {
        await page.goto(section.path)
        await expectConsolePageRendered(page, section.title)

        // THEN: The specimens wear the operator's declared design — asserted on
        // PAINT rather than on a role variable, for the reason the helper gives.
        await expectOperatorDesignDrawn(page, LOUD_BACKGROUND_RGB)

        // AND: No document boundary is doing the work. The scope must be a
        // real cascade scope; an iframe would satisfy every paint assertion
        // above while putting the operator's design in a document of its own.
        await expect(page.locator('iframe')).toHaveCount(0)
      }

      // WHEN: A section is asked for the dark scheme.
      //
      // ─── "IN BOTH SCHEMES" IS A FIDELITY CLAIM (DEC-126) ─────────────────
      //
      // Under the cascade the operator's `theme` replaces the reference key by key, so
      // chrome and scope resolve the SAME value by construction. The claim is that the
      // specimen wears the operator's DECLARED dark value — not the reference's, and
      // not their light one. The control below is what keeps it falsifiable.
      await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)
      await expectConsolePageRendered(page, 'Foundations')

      // THEN: The specimen paints the operator's declared DARK value.
      //
      // Re-running the whole helper rather than re-asserting one colour is
      // deliberate: its no-fallback clause is the half a dark implementation is
      // most likely to get wrong, because a scope that stops re-declaring in
      // dark reads back plausibly on every role-variable probe.
      await expectOperatorDesignDrawn(page, DECLARED_DARK_BACKGROUND_RGB)

      // AND: The scope genuinely moved, rather than the app having one colour
      // for both schemes — the control that stops the line above from passing
      // on a fixture whose two schemes are the same colour
      expect(DECLARED_DARK_BACKGROUND_RGB).not.toBe(LOUD_BACKGROUND_RGB)

      // AND: The operator's own page is unaffected in the same session — the
      // control that rules out "theming broke everywhere" as the explanation
      // for every absence above
      await expectOperatorPageStillThemed(page)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-002: should carry the operator’s declared design into every console page, and the reference only where they declared nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose `design.colors` re-points three role tokens loudly
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── THE OPERATOR'S DESIGN REACHES THE CHROME (DEC-126) --
      //
      // The operator's `theme`, `typeScale`, `density`, `components`, `ramps`, `scales`
      // and `colorRoles` REPLACE the reference key by key in the console stylesheet.
      // `zones`, `logo`, `voice` and `imagery` stay the reference's, because those
      // describe Sovrium's own surfaces rather than the design being documented.
      //
      // WHEN: Every console page is opened — the frameless Overview included.
      for (const consolePage of CONSOLE_PAGES) {
        await page.goto(consolePage.path)
        await expectConsolePageRendered(page, consolePage.title)

        // THEN: The chrome resolves the OPERATOR's role tokens.
        //
        // `COLOR_TO_SV_TOKEN` maps the three authored keys onto `--background` /
        // `--foreground` / `--primary`, and the console resolves its whole chrome
        // through those. Their values reaching the document root is what the
        // cascade IS.
        expect(await resolvedToken(page, '--background')).toBe(LOUD_BACKGROUND_HEX)
        expect(await resolvedToken(page, '--foreground')).toBe(LOUD_FOREGROUND_HEX)
        expect(await resolvedToken(page, '--primary')).toBe(LOUD_PRIMARY_HEX)
      }

      // AND — THE HALF THE CASCADE DID NOT TAKE, which is what stops this
      // criterion from being "everything is the operator's".
      //
      // A key the operator declared NOTHING for still resolves, and to the
      // reference's value: replacement is key by key, so an undeclared token is
      // not blanked. Without this clause the assertions above are satisfied by
      // a build that dropped the reference layer entirely and left every
      // undeclared token unresolved — which paints an unstyled console and is a
      // different failure with the same green.
      await page.goto(`${CONSOLE_ROOT}/foundations`)
      expect(
        await resolvedToken(page, '--border'),
        'an undeclared token resolves to nothing — the reference layer is gone rather than overlaid'
      ).not.toBe('')

      // AND: The specimens wear the declared design exactly — the affirmative
      // half, owned by `-058` on every page and re-run here on one so a leak
      // and a scope that resolves nothing stay distinguishable.
      await expectOperatorDesignDrawn(page, LOUD_BACKGROUND_RGB)

      // AND: The operator's own page is unaffected in the same session
      await expectOperatorPageStillThemed(page)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-003: should offer no edit affordance on any of the six console pages',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the design-system console
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Every page of the section is opened and its affordances are
      // enumerated
      for (const consolePage of CONSOLE_PAGES) {
        await page.goto(consolePage.path)

        // THEN — WHAT THE PAGE CONTAINS. Asserted first so the three absence
        // assertions below cannot pass vacuously: a page that 404'd also has
        // no textbox. It asserts the page's OWN name rather than the section's — see
        // `expectConsolePageRendered`.
        await expectConsolePageRendered(page, consolePage.title)

        // AND — THE A2 BOUNDARY, READ BY SCOPE.
        //
        // This surface is authorised only while it has no edit affordance and no write
        // endpoint. Reading the design system is observability; changing it is
        // authoring, and authoring happens in the config file. A theme editor here
        // would be exactly the config-editing plane the self-hosted product
        // deliberately omits.
        //
        // ─── WHY ONLY THE CONTROL COUNT IS SCOPED --
        //
        // The specimens are the app's own controls, drawn in this document, so a count
        // of zero textboxes over the whole page would count pictures. The `form` and
        // forbidden-verb clauses below are page-wide; only the control count is read in
        // the chrome, which is where a config editor would actually arrive.
        //
        // ADR-022 A2 forbids CONFIG-EDITING AFFORDANCES, not `<input>` elements. A
        // specimen input that belongs to no form, submits nowhere and is bound to no
        // writing island is a picture of a control drawn by the real renderer — which
        // is the console's entire contract. Substituting styled `<div>`s would make the
        // console lie about what the app renders.
        expect(
          await controlsOutsideScope(page, 'textbox'),
          `${consolePage.title}: an edit affordance appeared in the console chrome`
        ).toBe(0)
        expect(await controlsOutsideScope(page, 'combobox')).toBe(0)
      }

      // AND — THE TWO PAGE-WIDE CLAUSES.
      //
      // A scope is a styling boundary, not an authorisation boundary, and
      // treating it as one is how a "specimen" Publish button would ship.
      //
      // ─── THE VERB MATCH STAYS A SUBSTRING, DELIBERATELY ────────────────
      //
      // `set` is a substring of `Settings`, `Asset` and `Offset`, so false positives
      // will come. Anchoring to whole words would remove them — and would also stop
      // matching `Autosave`, `Republish` and `Overwrite`-style compounds. For a
      // predicate whose failure mode is "a write control shipped on a read-only
      // console", over-matching is the correct bias: a false positive fails loudly and
      // is fixed by renaming a specimen, while a false negative is a silent
      // authorisation hole. Rename the specimen.
      for (const consolePage of CONSOLE_PAGES) {
        await page.goto(consolePage.path)
        await expect(page.locator('form')).toHaveCount(0)
        await expect(
          page.getByRole('button', { name: /save|set|apply|edit|update|reset|publish/i })
        ).toHaveCount(0)
      }

      // AND — THE ONE CHROME CONTROL THE PAGE DOES CARRY, AND WHY IT DOES NOT
      // BREACH A2.
      //
      // The scheme choice lives in the operator's account menu: three `menuitemradio`
      // items, Light, Dark and System, in the sidebar CHROME, outside the app scope,
      // which is precisely where every clause above says an edit affordance would
      // arrive. Its presence deserves a stated verdict rather than a silent pass.
      //
      // Measured against each clause: a radio item is neither a `textbox` nor
      // a `combobox`, so the two scoped counts are unaffected; its names do not
      // match the verb regex (`toggle`, `light`, `dark` and `system` are not in
      // the set, and deliberately not added: a scheme is not a config value);
      // it sits in no `form`; and it is not inside the scope, so the inertness
      // sweep does not reach it.
      //
      // The substantive point, not the mechanical one: A2 forbids CONFIG
      // EDITING. A scheme choice changes how the reader's own browser renders
      // this page. It touches no app config. Reading a design system in the
      // scheme you read everything else in is reading, not authoring.
      //
      // ASSERTED, not merely argued, and as a POSITIVE CONTROL rather than a
      // second absence. Every clause above is a count of zero, and a page that
      // failed to draw the choice satisfies all of them for the wrong reason.
      // So the menu is OPENED on a page whose counts were just taken, its
      // three radios are present and outside the scope, and with the menu open
      // the form and write-verb counts still read zero.
      await page.goto(`${CONSOLE_ROOT}/foundations`)
      await accountMenuTrigger(page).click()
      for (const name of SCHEME_CHOICE_NAMES) {
        const choice = page.getByRole('menuitemradio', { name, exact: true })
        await expect(
          choice,
          `the ${name} scheme choice is absent, so the A2 tolerance asserted above is untested`
        ).toBeVisible()
        expect(
          await choice.evaluate((element) => element.closest('[data-design-app-scope]') === null),
          `the ${name} scheme choice rendered INSIDE the app scope`
        ).toBe(true)
      }
      await expect(page.locator('form')).toHaveCount(0)
      await expect(
        page.getByRole('button', { name: /save|set|apply|edit|update|reset|publish/i })
      ).toHaveCount(0)

      // AND — INERTNESS, WHICH IS WHAT STOPS THE SCOPING FROM BEING A LOOPHOLE.
      //
      // Scoping alone says a control is ALLOWED because of where it sits. That
      // is a positional argument, and a genuinely wired control would satisfy
      // it by sitting in the right wrapper. This clause tests the property the
      // invariant actually means: every control inside the scope submits
      // nowhere.
      //
      // Four ways a control acquires a submission target, all closed:
      // an ancestor `form`; a `form=` attribute pointing at one elsewhere in
      // the document (which needs no ancestry at all, and is the one a reader
      // checking indentation would miss); a `formaction`; and `type="submit"`.
      //
      // A composed-form footer — `Cancel` and `Create invoice` — passes the verb clause
      // on its labels alone. This is the clause that makes those two buttons
      // non-submitting DECORATION rather than a form that happens to be politely named.
      for (const consolePage of CONSOLE_PAGES) {
        await page.goto(consolePage.path)
        const wired = await page
          .locator(
            `${APP_SCOPE} input, ${APP_SCOPE} textarea, ${APP_SCOPE} select, ${APP_SCOPE} button`
          )
          .evaluateAll((elements) =>
            elements
              .filter((element) => {
                const control = element as HTMLInputElement | HTMLButtonElement
                return (
                  element.closest('form') !== null ||
                  control.form !== null ||
                  element.hasAttribute('formaction') ||
                  element.getAttribute('type')?.toLowerCase() === 'submit'
                )
              })
              .map(
                (element) =>
                  `${element.tagName.toLowerCase()}[${element.getAttribute('type') ?? 'default'}]`
              )
          )
        expect(wired, `${consolePage.title}: a specimen control has a submission target`).toEqual(
          []
        )
      }

      // AND — THE CONTROL THAT KEEPS ALL OF THE ABOVE FROM BEING VACUOUS.
      //
      // `expectConsolePageRendered` proves the page is not a 404. It does not
      // prove the section drew anything of the operator's, and an empty app
      // scope satisfies every absence above for the worst possible reason. The page
      // that draws the operator's own material is Components — the fixture's
      // `site-header` template, inside the app scope.
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expect(
        page.locator(APP_SCOPE).getByText(HEADER_WORDMARK).first(),
        'the Components page drew no template, so every no-edit-affordance count above is vacuous'
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-004: should answer anonymous and non-admin callers with 404 on every console page and every component page, and refuse the retired preview and UI kit routes to an admin too',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut, createAuthenticatedMember }) => {
      // GIVEN: The console mounted behind `requireAdminTier`
      const app = buildConsoleApp()
      await startServerWithSchema(app, { adminBootstrap: ADMIN })

      // ─── THE SWEPT POPULATION --
      //
      // The five console pages (Overview, Foundations, Components, Brand, Voice — the
      // fixture declares templates, a brand and a voice, so all five exist) plus every
      // component page. The addresses the section does not serve are asserted 404 for
      // an admin too: an absent route and a guarded one look the same to a stranger, so
      // "there is no such route" is only testable against a caller who would be let in.
      //
      // The component pages are derived from the fixture's own `components[]`, because
      // that is exactly what the route's `:name` domain resolves (`usageFacet`,
      // `subject: component`), so this sweep holds no second list of names.
      const componentPages = app.components.map(
        (component) => `${CONSOLE_ROOT}/components/${component.name}`
      )
      const guarded = [...ALL_CONSOLE_PAGES, ...componentPages]
      expect(
        ALL_CONSOLE_PAGES.length,
        'the console-page population collapsed to a token sample'
      ).toBeGreaterThanOrEqual(5)
      expect(
        componentPages.length,
        'the fixture declares no reusable component, so the component-page family is unswept'
      ).toBeGreaterThan(0)
      expect(
        RETIRED_ROUTES.length,
        'the retired-route list emptied, so nothing proves the routes are gone'
      ).toBeGreaterThanOrEqual(10)

      // THE POSITIVE CONTROL FIRST. A 404 for "this route does not exist" is
      // byte-identical to a 404 for "you may not have this" — that
      // indistinguishability is the entire point of the anti-enumeration rule,
      // and it means the refusals below pass trivially against a server that
      // never mounted the routes. Proving an admin gets 200 is what turns them
      // from a tautology into a statement about authorisation.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      for (const path of guarded) {
        expect((await page.request.get(path)).status(), `admin GET ${path}`).toBe(200)
      }

      // AND — THE ABSENT ROUTES, ASSERTED WHILE THE ADMIN SESSION IS STILL LIVE, WHICH
      // IS THE ONLY MOMENT AT WHICH THE ASSERTION MEANS ANYTHING.
      //
      // An absent route and a guarded route are indistinguishable to a stranger: both
      // answer 404. The claim "there is no such route" is therefore only testable
      // against a caller who WOULD be allowed in — and it sits inside this spec rather
      // than in one of its own precisely because the admin-200 control above is what
      // gives it its meaning. A build that mounted a surface there would satisfy every
      // other assertion in this file, since nothing links to one.
      for (const path of RETIRED_ROUTES) {
        expect(
          (await page.request.get(path)).status(),
          `retired route still served to an admin: ${path}`
        ).toBe(404)
      }
      await signOut()

      // WHEN: An anonymous caller requests the live ones
      // THEN: 404 everywhere — a guard applied to the section root but not to
      // its pages, or to the pages but not to the component pages under one of them,
      // leaks the surface
      for (const path of guarded) {
        expect((await page.request.get(path)).status(), `anonymous GET ${path}`).toBe(404)
      }

      // WHEN: A signed-in MEMBER requests them
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member',
      })

      // THEN: Still 404, never 403
      for (const path of guarded) {
        expect((await page.request.get(path)).status(), `member GET ${path}`).toBe(404)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-005: should render a complete console section for an app declaring no design at all — its Overview and Foundations, and nothing it has no subject for',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with no `design` block and no `theme` block.
      //
      // THIS IS THE COMMON CASE AND THE MOST USEFUL ONE. The app inherited
      // `V1_TOKEN_LAYER`, so it HAS a design system — and inheritance is
      // precisely what an author cannot see by reading their own config. An
      // empty console here is a defect, not a faithful reflection.
      await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Overview is opened
      await page.goto(OVERVIEW_PATH)

      // THEN: It is a real landing page, not an empty shell — and it draws no
      // app scope, because the Overview summarises rather than shows
      await expect(page.getByRole('heading', { name: /design system/i }).first()).toBeVisible()
      await expect(page.locator(APP_SCOPE)).toHaveCount(0)
      for (const section of UNCONDITIONAL_SECTION_PAGES) {
        await expect(page.getByTestId(`design-system-card-${section.slug}`)).toBeVisible()
      }

      // AND: It lists no page the app has nothing for. A bare app declares no
      // template, no brand and no voice, so a row for any of them would lead to
      // a page with nothing on it.
      for (const section of DECLARED_SECTION_PAGES) {
        await expect(page.getByTestId(`design-system-card-${section.slug}`)).toHaveCount(0)
      }

      // AND: Every page it does have renders, each drawing its own app scope.
      // The claim is that each page is individually complete, so a build that
      // rendered the Overview and left Foundations blank for a bare app is
      // caught: a scope with no painted surface in it fails.
      for (const section of UNCONDITIONAL_SECTION_PAGES) {
        await page.goto(section.path)
        await expect(page.locator(APP_SCOPE)).toHaveCount(1)
        await expect(page.locator(`${APP_SCOPE} ${PREVIEW_SURFACE}`)).toBeVisible()
      }

      // AND: The pages it has no subject for answer 404, as an unknown path
      // does — never an empty page
      for (const section of DECLARED_SECTION_PAGES) {
        expect((await page.request.get(section.path)).status(), section.path).toBe(404)
      }

      // AND: The foundations page shows real INHERITED tokens, not blanks.
      // `--background`, `--foreground` and `--border` are roles every app gets for
      // free, so a resolved non-empty value inside the scope distinguishes
      // "inherited the platform system" from "rendered an empty shell because
      // the config was empty".
      //
      // Read ON THE SCOPE and not at `:root`: at the root these resolve to the
      // CONSOLE's own values on any build whatsoever, so a root probe here
      // would report success against a scope that emits nothing at all. That
      // is the same substitution `-058` exists to forbid, in its cheapest
      // possible disguise.
      await page.goto(`${CONSOLE_ROOT}/foundations`)
      expect(await resolvedTokenOn(page, APP_SCOPE, '--background')).not.toBe('')
      expect(await resolvedTokenOn(page, APP_SCOPE, '--foreground')).not.toBe('')
      expect(await resolvedTokenOn(page, APP_SCOPE, '--border')).not.toBe('')

      // AND: An app declaring nothing still gets a scope whose utilities
      // resolve — the bare app's whole point is that inheritance reaches it
      expect(await computedBackground(page, `${APP_SCOPE} ${PREVIEW_SURFACE}`)).not.toBe(
        'rgba(0, 0, 0, 0)'
      )
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-006: should move the whole section to dark when one is requested with ?scheme=dark, chrome included',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the console, on an app that paints its two schemes
      // differently — `buildConsoleApp` declares no dark palette, so under it
      // "the scope flipped" is unfalsifiable on the paint channel
      await startServerWithSchema(buildDeclaredSchemeApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(CONSOLE_ROOT)

      // Record the chrome's own token AND its painted background BEFORE
      // anything is toggled, so the "nothing else moved" assertions compare
      // against a real measurement rather than against an assumed constant.
      const chromeBackgroundBefore = await resolvedToken(page, '--background')
      expect(chromeBackgroundBefore).not.toBe('')
      await page.goto(`${CONSOLE_ROOT}/foundations`)
      const chromePaintedBefore = await computedShellBackground(page)
      expect(await computedBackground(page, `${APP_SCOPE} ${PREVIEW_SURFACE}`)).toBe(
        LOUD_BACKGROUND_RGB
      )

      // WHEN: The section page is requested in the dark scheme
      await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)

      // THEN: The SCOPE repainted to the operator's declared dark value.
      //
      // Asserted on paint and not on a class name: the scheme arm is a
      // server-rendered wrapper class, and a wrapper carrying the right class while
      // resolving nothing is exactly the failure `-058` catalogues.
      await expectConsolePageRendered(page, 'Foundations')
      expect(await computedBackground(page, `${APP_SCOPE} ${PREVIEW_SURFACE}`)).toBe(
        DECLARED_DARK_BACKGROUND_RGB
      )

      // AND — THE CHROME MOVED WITH IT.
      //
      // There is one axis. `?scheme=` is a deep link, and it sets that SAME axis: a
      // dark specimen arrives with a dark console around it, or the section is half
      // dark (`-118`).
      expect(
        await computedShellBackground(page),
        'a dark specimen was requested and the chrome stayed light — the section is half dark'
      ).not.toBe(chromePaintedBefore)

      // AND: The scope and the chrome agree. Asserted as "both moved" rather than as a
      // shared value, because the two subtrees legitimately paint different colours —
      // the operator's dark background is not the console's.
      expect(await computedBackground(page, `${APP_SCOPE} ${PREVIEW_SURFACE}`)).toBe(
        DECLARED_DARK_BACKGROUND_RGB
      )

      // AND: The chrome's own token moved with it, so the repaint is the theme
      // layer resolving rather than one element being painted over.
      expect(await resolvedToken(page, '--background')).not.toBe(chromeBackgroundBefore)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-062: should repaint the chrome and the specimen together, so the section never renders half dark',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose two schemes paint measurably differently
      await startServerWithSchema(buildDeclaredSchemeApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── ONE AXIS, NOT TWO --
      //
      // The console scheme and the specimen scheme are one axis, whatever moved it: the
      // stored preference and `?scheme=` are both live on one page, and a page where
      // they could disagree would paint light cards on a dark shell.
      const setStoredTheme = (value: string): Promise<void> =>
        page.evaluate((theme) => globalThis.localStorage.setItem('theme', theme), value)

      const scopeBackground = (): Promise<string> =>
        computedBackground(page, `${APP_SCOPE} ${PREVIEW_SURFACE}`)

      // `localStorage` is written directly, and that is SETUP rather than an
      // assertion. How an operator moves the axis is `-073`'s criterion; this spec's
      // claim is about what both halves of the document do once the axis has moved,
      // whichever input moved it. Every assertion below reads PAINT.

      // THE BASELINE, MEASURED FROM EMPTY STORAGE, and taken first so neither
      // state below is compared against an assumed constant. Playwright's
      // profile stores nothing, so this is the one state in which a half-dark page is
      // invisible.
      await page.goto(`${CONSOLE_ROOT}/foundations`)
      // Asserted before the first measurement, so a page with no scope fails by
      // NAME rather than as a ten-second timeout inside `getComputedStyle`. A
      // spec whose RED reads as an infrastructure timeout misdirects whoever
      // has to make it green.
      await expect(page.locator(APP_SCOPE)).toHaveCount(1)
      const chromeLight = await computedShellBackground(page)
      expect(await scopeBackground()).toBe(LOUD_BACKGROUND_RGB)

      // WHEN: The one axis is moved to dark
      await setStoredTheme('dark')
      await page.reload()

      // THEN: Chrome AND scope are both dark. Asserted as PAINT on both, so a
      // build that moved one and not the other fails here rather than looking
      // plausible in a screenshot of either half.
      //
      // The chrome is asserted as "not what it was", never as a literal: it
      // paints SOVRIUM's dark background, and the operator's dark background is
      // a different colour — which is the point of two subtrees and the reason
      // "both are dark" cannot be phrased as "both are the same".
      const chromeDark = await computedShellBackground(page)
      expect(chromeDark, 'the console chrome ignored the stored dark theme').not.toBe(chromeLight)
      expect(
        await scopeBackground(),
        'the chrome went dark and the specimens stayed light — this is the reported defect'
      ).toBe(DECLARED_DARK_BACKGROUND_RGB)

      // WHEN: The axis goes back to light
      await setStoredTheme('light')
      await page.reload()

      // THEN: Both return together. Without this, every dark assertion above is
      // satisfied by a build that is simply always dark.
      expect(await scopeBackground()).toBe(LOUD_BACKGROUND_RGB)
      expect(
        await computedShellBackground(page),
        'the chrome did not follow the scheme back to light — the axes have split again'
      ).toBe(chromeLight)

      // AND — THE MIXED STATE IS UNREACHABLE, WHICH IS THE WHOLE CLAIM.
      //
      // `?scheme=` is a deep link, and it only sets the SAME axis — so a dark specimen
      // arrives with a dark console around it.
      //
      // Asserted UNCONDITIONALLY on both halves. Guarding the chrome assertion behind
      // "if the scope went dark" would assert nothing at all in the failure state this
      // spec exists for: a scope that stayed light would skip the check and pass.
      await setStoredTheme('light')
      await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)
      expect(await scopeBackground(), 'a dark deep link left the specimens light').toBe(
        DECLARED_DARK_BACKGROUND_RGB
      )
      expect(
        await computedShellBackground(page),
        'a query darkened the specimens and left the chrome light — two axes again'
      ).toBe(chromeDark)

      // AND: The mirror case, which is the cell an `html.dark`-only
      // implementation makes unrepresentable and a reviewer is least likely to
      // open — a light deep link arriving at a console stored in dark.
      await setStoredTheme('dark')
      await page.goto(`${CONSOLE_ROOT}/foundations?scheme=light`)
      expect(await scopeBackground()).toBe(LOUD_BACKGROUND_RGB)
      expect(
        await computedShellBackground(page),
        'a light deep link lightened the specimens and left the chrome dark'
      ).toBe(chromeLight)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-056: should let ?scheme win for one request while a stored theme wins when no scheme is asked for, on the one axis',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose two schemes paint measurably differently.
      //
      // The app DECLARES `theme.colorScheme: 'light'`. That declaration is
      // documentation the console SHOWS; it is not an input to what the console PAINTS,
      // which resolves the stored preference and then the system's.
      //
      // It is also the only console fixture declaring a `darkColors` palette, so it is
      // the only one on which "the dark state repainted" is falsifiable at all.
      // `buildConsoleApp` paints `#ff0000` in both schemes.
      await startServerWithSchema(buildDeclaredSchemeApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── WHICH INPUT WINS --
      //
      // `?scheme=` beats a stored preference, because a deep link an operator was SENT
      // has to show them what the sender saw; whatever it sets, the chrome moves with
      // it, which `-062` and `-118` pin. With no query, the stored preference wins over
      // the app's declared scheme.
      const isDarkDocument = (): Promise<boolean> =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      const setStoredTheme = (value: string): Promise<void> =>
        page.evaluate((stored) => window.localStorage.setItem('theme', stored), value)

      // THE POSITIVE CONTROL.
      //
      // Playwright opens every context with an EMPTY `localStorage`, so the
      // shared script falls through to the system preference, which is light in
      // this runner. An assertion made only there is evaluated where it cannot fail.
      //
      // Measuring both states from empty storage first is what makes every WHEN
      // below mean something — without it, "the dark request painted dark" is
      // satisfied by a build where the scheme never worked at all.
      const scopeSurface = `${APP_SCOPE} ${PREVIEW_SURFACE}`

      await page.goto(CONSOLE_ROOT)
      await page.evaluate(() => window.localStorage.removeItem('theme'))

      await page.goto(`${CONSOLE_ROOT}/foundations`)
      expect(await isDarkDocument()).toBe(false)
      const lightBackground = await computedBackground(page, scopeSurface)
      const lightChrome = await computedShellBackground(page)

      await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)
      expect(await isDarkDocument()).toBe(true)
      const darkBackground = await computedBackground(page, scopeSurface)
      const darkChrome = await computedShellBackground(page)

      // The two states genuinely paint differently, at the two values this app
      // declared. Both named, because the fixture owns both: a bare `not.toBe`
      // would also be satisfied by a dark request that painted some third
      // colour by accident.
      expect(lightBackground).toBe(LOUD_BACKGROUND_RGB)
      expect(darkBackground).toBe(DECLARED_DARK_BACKGROUND_RGB)

      // AND — THE CHROME MOVED TOO, which is what makes every scope assertion
      // below a statement about ONE axis rather than two agreeing by luck. The
      // chrome's own two backgrounds are captured here and compared throughout;
      // they are Sovrium's colours, not the operator's, so they are never
      // asserted as literals.
      expect(darkChrome, 'the chrome did not follow ?scheme= — the axes are split').not.toBe(
        lightChrome
      )

      // WHEN: The operator has a stored theme preference — which any operator
      // whose own site ships a `theme-toggle` has, because the site and the
      // console are the SAME ORIGIN and the toggle writes `localStorage.theme`
      // (`page-body-scripts.tsx`) — and follows a link asking for dark
      await setStoredTheme('light')
      await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)

      // THEN: The REQUEST wins, for this request only. `?scheme=` is a deep
      // link, not a preference: a link an operator was SENT has to show them
      // what the sender saw, whatever a different document on the same origin
      // happens to have stored.
      //
      // Asserted on the repaint — the `dark` class and two measured backgrounds
      // — and never on a printed token value or on `scheme=dark` appearing in a
      // link's `href`. Both of those are satisfied by a document that rendered
      // light while describing itself as dark, which is precisely the failure
      // being caught.
      expect(await isDarkDocument()).toBe(true)
      expect(await computedBackground(page, scopeSurface)).toBe(darkBackground)
      expect(
        await computedShellBackground(page),
        'the query darkened the specimen and left the chrome light — the section is half dark'
      ).toBe(darkChrome)

      // AND: It persisted NOTHING. A deep link that wrote the preference would
      // leave an operator's console in a scheme they never chose, days after
      // clicking a link someone sent them — and it would make the assertion
      // below untestable, since the next navigation would carry the query's
      // value in storage.
      expect(
        await page.evaluate(() => window.localStorage.getItem('theme')),
        '?scheme= overwrote the operator’s stored preference'
      ).toBe('light')

      // WHEN: The stored preference is DARK and no scheme is asked for
      await setStoredTheme('dark')
      await page.goto(`${CONSOLE_ROOT}/foundations`)

      // THEN — WITH NO QUERY.
      //
      // The STORED preference wins, and it moves both halves. A `theme.colorScheme`
      // declaration is no instruction about the console; it describes the operator's
      // app, and the console is Sovrium's surface for reading it.
      expect(await isDarkDocument()).toBe(true)
      expect(
        await computedBackground(page, scopeSurface),
        'a stored dark theme left the specimens light — this is the reported defect'
      ).toBe(darkBackground)
      expect(await computedShellBackground(page)).toBe(darkChrome)

      // WHEN: The stored preference goes back to light, still with no query
      await setStoredTheme('light')
      await page.goto(`${CONSOLE_ROOT}/foundations`)

      // THEN: Both halves return together. This is the control that stops the
      // dark assertions above from passing on a build that is simply always
      // dark — the failure mode a one-directional test cannot see.
      expect(await isDarkDocument()).toBe(false)
      expect(await computedBackground(page, scopeSurface)).toBe(lightBackground)
      expect(await computedShellBackground(page)).toBe(lightChrome)

      // AND — `?scheme=light` IS THE SAME MECHANISM IN THE OTHER DIRECTION,
      // and it is asserted because the dark direction alone is satisfied by an
      // implementation that only knows how to ADD `.dark`. An operator sent a
      // light deep link while reading their console in dark must get light.
      await setStoredTheme('dark')
      await page.goto(`${CONSOLE_ROOT}/foundations?scheme=light`)
      expect(await isDarkDocument()).toBe(false)
      expect(await computedBackground(page, scopeSurface)).toBe(lightBackground)
      expect(await computedShellBackground(page)).toBe(lightChrome)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-007: should leak no table data and no env value into any console page, the Components one included',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app with a declared env var and a table carrying a record
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Confidential Contact Name' },
      })

      // ─── THE SWEPT POPULATION --
      //
      // Every console page: the four section pages plus the Overview, which reads the export to
      // count what the app declared and so touches the same data path an operator's record would
      // travel down.
      const swept = [...ALL_CONSOLE_PAGES]
      expect(
        swept.length,
        'the confidentiality sweep collapsed to a token sample of pages'
      ).toBeGreaterThanOrEqual(5)

      // WHEN: Every console page's HTML is fetched
      // THEN: None carries operator data.
      //
      // A2's confidentiality bound. The pages are generated from
      // the `design` key — a design system describes how an app LOOKS, not what
      // is in it. A specimen table populated from real rows would turn a
      // documentation surface into an unaudited data viewer.
      //
      // The Components page is the sharp case. The other pages are composed by the
      // console out of primitives it controls; that one renders the OPERATOR'S OWN
      // `components[]`, and an operator is free to declare a component with a
      // `dataSource`. Rendering it faithfully and rendering it safely are in tension,
      // and the bound wins.
      //
      // Read off the HTML rather than the DOM, deliberately: a value that
      // reaches the response and is then hidden by CSS has already left the
      // server, and the two-scheme swatch blocks (`-010`) mean this surface now
      // ships markup that is deliberately not visible. An assertion on visible
      // text would stop seeing exactly the class of leak that matters.
      for (const path of swept) {
        const body = await (await page.request.get(path)).text()
        expect(body, `${path} leaked a record`).not.toContain('Confidential Contact Name')
        expect(body, `${path} leaked an env key`).not.toContain('STRIPE_KEY')
        expect(body).not.toContain('sk_live')
      }

      // AND: The positive control — the pages DID render the design system, so
      // the absences above cannot be satisfied by empty responses
      const foundations = await (await page.request.get(`${CONSOLE_ROOT}/foundations`)).text()
      expect(foundations.length).toBeGreaterThan(0)
      expect(foundations).toContain(LOUD_BACKGROUND_HEX)

      // AND: The Components page genuinely drew the operator's component — the
      // absence above must not be satisfied by a page that refused to render
      // `components[]` at all, which is the cheapest way to pass a leak sweep
      // and the exact failure this control exists for
      const components = await (await page.request.get(`${CONSOLE_ROOT}/components`)).text()
      expect(components).toContain(HEADER_WORDMARK)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-008: should draw the operator’s system flat on every section page, embedding no document anywhere in the console',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the design-system console
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Every console page is opened
      // THEN: NOT ONE embeds a document: a specimen inside a nested scrolling document
      // is not a design system a reader can read, and N frames is N full page renders.
      //
      // Asserted on `iframe`, `frame` and `object` together. A build embedding through
      // another primitive would satisfy a bare `iframe` count while changing nothing a
      // reader experiences.
      for (const path of ALL_CONSOLE_PAGES) {
        await page.goto(path)
        await expect(page.locator('iframe, frame, object[data]')).toHaveCount(0)
      }

      // WHEN: Each SECTION page is opened
      // THEN: It draws exactly one app scope, and the scope is not empty.
      //
      // A page showing the wrong section's content draws exactly one scope too, so the
      // pairing is asserted on the CONTENT. Each page's own rail-or-heading anchor is
      // what distinguishes Brand from Voice.
      for (const section of SECTION_PAGES) {
        await page.goto(section.path)
        await expectConsolePageRendered(page, section.title)
        await expect(page.locator(APP_SCOPE)).toHaveCount(1)
        await expect(page.locator(`${APP_SCOPE} ${PREVIEW_SURFACE}`)).toBeVisible()
      }

      // AND: The page ABOUT the design system draws no scope at all — it summarises,
      // links and hands over the exports. It is not a page OF the system, and a scope
      // on it would be the operator's theme painting a page that is not showing their
      // app.
      for (const framelessPage of FRAMELESS_PAGES) {
        await page.goto(framelessPage.path)
        await expectConsolePageRendered(page, framelessPage.title)
        await expect(page.locator(APP_SCOPE)).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-009: should render the declared voice, principles and tone in the voice section',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a full guidance layer
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Voice page of the console is opened.
      await page.goto(`${CONSOLE_ROOT}/voice`)

      // THEN: The rules a reader must follow are on the page as readable prose.
      //
      // This is the half of the console that the token previews cannot carry:
      // an operator who can see every colour and still not know that this app
      // never uses exclamation marks has not been shown its design system.
      await expect(page.getByText('Restraint over ornament')).toBeVisible()
      await expect(page.getByText('No exclamation marks in product chrome.')).toBeVisible()
      await expect(
        page.getByText('State the constraint, then offer two ways forward. Never accuse.')
      ).toBeVisible()

      // AND: The five tone moments are labelled, so a reader can tell which
      // instruction governs which situation rather than reading a flat list
      await expect(page.getByText(/empty/i).first()).toBeVisible()
      await expect(page.getByText(/destructive/i).first()).toBeVisible()

      // NOTE — Colour roles are an IDENTITY fact, not a writing rule, so they are on
      // the Brand page along with the logo, the imagery rules and the zone map; `-051`
      // asserts them there. Per-ZONE voice overrides are here — `-044`.
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-046: should scroll the framed section into view from the On-this-page rail and mark which one is being read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on Foundations — ten anchored token families, and the longest
      // railed page in the section.
      //
      // The criterion belongs to the rail MECHANISM — following an entry brings its
      // section into view, and the rail says which section is being read — and a
      // mechanism-level claim is not owned by any one page. This criterion loads a
      // page, scrolls it, and waits for the scroll to settle; running it on every
      // railed page would re-prove one mechanism at several times the price, while
      // `-116` establishes — cheaply, by attribute presence — that the mechanism has
      // something to work on everywhere.
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(`${CONSOLE_ROOT}/voice`)

      // THEN: A rail of in-page anchors is present, one per section of the
      // page it accompanies
      const rail = page.getByTestId('design-system-rail')
      await expect(rail).toBeVisible()
      const entries = rail.getByRole('link')
      expect(await entries.count()).toBeGreaterThan(3)

      // The claim is the OUTCOME — "following the rail brings that section into view" —
      // and says nothing about the mechanism, so it holds whatever implements it.
      const last = entries.last()
      const targetId = await last.getAttribute('href')
      expect(targetId).toMatch(/^#/)
      const target = page.locator(`[id="${(targetId ?? '#').slice(1)}"]`)

      // The target is inside the app scope — a rail that scrolled to a chrome
      // element of the same name would satisfy every assertion below
      await expect(page.locator(`${APP_SCOPE} [id="${(targetId ?? '#').slice(1)}"]`)).toHaveCount(1)

      // The positive control: the target section EXISTS, and starts well below the
      // fold. Without it, "the section is near the top after the click" is satisfied by
      // a page whose content is one screen tall and never scrolled at all.
      const before = await target.evaluate((el) => el.getBoundingClientRect().top)
      expect(before).toBeGreaterThan(400)

      // WHEN: The rail entry is followed
      await last.click()

      // THEN: That section is brought to the top of the viewport
      await expect
        .poll(async () => target.evaluate((el) => el.getBoundingClientRect().top))
        .toBeLessThan(200)

      // AND: The rail says which section is being read — a rail that scrolls
      // but never reflects position is a table of contents, not a rail
      await expect(last).toHaveAttribute('aria-current', 'true')
      await expect(rail.locator('[aria-current="true"]')).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-074: should carry an On-this-page rail on Foundations, whose entries are that page’s own sections',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in against the console app
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Foundations page is opened
      await page.goto(`${CONSOLE_ROOT}/foundations`)
      await expectConsolePageRendered(page, 'Foundations')

      // THEN — THE POSITIVE CONTROL: the rail MECHANISM already works.
      //
      // `-046` proves it on Voice — entries scroll, and the rail marks which
      // section is being read. So this criterion is not about building a rail;
      // it is about which pages earn one, and Foundations is the longest token
      // page in the console.
      const rail = page.getByTestId('design-system-rail')
      await expect(rail).toBeVisible()

      // AND — THE CLAIM: the entries are THIS page's sections, all of them.
      //
      // ─── WHY THE LIST IS DERIVED --
      //
      // WHICH sections Foundations heads, how many, and in what order is `-072`'s
      // subject entirely. What this criterion is for is that the page carries a rail at
      // all, that the rail indexes THAT page rather than being a list kept by hand
      // beside it, and that following an entry lands somewhere real.
      //
      // So the expected titles are READ OFF THE PAGE, from the same population `-072`
      // counts: the level-2 headings inside the preview surface, which on this page are
      // exactly the anchored sections' headings. A region added, renamed or reordered
      // needs no edit here.
      //
      // It is not a tautology. The rail and the headings are two independent
      // renderings, and the sibling railed pages build their entries from bound records
      // rather than from the list they head. A rail that indexes a stale set, or that
      // misses a section added beside it, is a live failure mode and this clause is
      // what catches it.
      const entries = rail.getByRole('link')
      const titles = (await entries.allInnerTexts()).map((title) => title.trim())

      // The surface is AWAITED before its headings are read. `allInnerTexts()`
      // resolves against whatever is in the DOM at that instant and does not
      // retry, so reading it before the surface has settled returns an empty
      // list — which the floor below would report as "Foundations drew no
      // regions", a false red naming the wrong defect.
      const surface = page.getByTestId('preview-surface')
      await expect(surface).toBeVisible()
      const sections = (await surface.getByRole('heading', { level: 2 }).allInnerTexts()).map(
        (heading) => heading.trim()
      )

      // THE POSITIVE CONTROL FIRST, because the claim below is an equality and
      // two empty lists are equal. A Foundations that rendered no regions, or
      // a rail that rendered no entries, would satisfy the comparison while
      // proving nothing. The floor is deliberately a magnitude rather than a count, so
      // that it does not itself rot the next time the region list is revised.
      expect(sections.length, 'Foundations drew no regions to index').toBeGreaterThan(3)
      expect(await entries.count(), 'the rail drew no entries').toBeGreaterThan(3)

      // AND — THE EQUALITY, in order. The rail is this page's own table of
      // contents, entry for entry. Order is part of the claim: a rail listing
      // the right sections in the wrong sequence walks a reader backwards
      // through a page whose order `-072` argues for.
      expect(titles, `the rail indexes ${titles.join(', ')} over ${sections.join(', ')}`).toEqual(
        sections
      )

      // AND — THE CONTROL against a rail of dead links, which is what an entry
      // list decays into and which looks identical to a working one until it
      // is followed. Each entry must name an id that exists, inside the
      // operator's own scope.
      for (const entry of await entries.all()) {
        const href = await entry.getAttribute('href')
        expect(href, 'a rail entry is not an anchor').toMatch(/^#./)
        await expect(
          page.locator(`${APP_SCOPE} [id="${(href ?? '#').slice(1)}"]`),
          `the rail points at a missing section: ${href}`
        ).toHaveCount(1)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-087: should carry an On-this-page rail on Brand, whose entries anchor its four sections',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring a mark, colour roles and zones, so all four
      // Brand sections have something to anchor
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Brand page is opened
      await page.goto(`${CONSOLE_ROOT}/brand`)
      await expectConsolePageRendered(page, 'Brand')

      // THEN — THE POSITIVE CONTROL: the sections are there to be indexed
      await expect(page.getByTestId('design-system-color-roles')).toBeVisible()
      await expect(page.getByTestId('design-system-zones')).toBeVisible()

      // AND — THE CLAIM. Brand is the second-longest page in the console, and it
      // carries a rail.
      const rail = page.getByTestId('design-system-rail')
      await expect(rail).toBeVisible()

      const entries = rail.getByRole('link')
      const titles = (await entries.allInnerTexts()).map((title) => title.trim())
      for (const section of ['The mark', 'Colour roles', 'Imagery', 'Zones']) {
        expect(titles, `the rail has no entry for ${section}`).toContain(section)
      }

      // AND — THE CONTROL against a rail of four dead links. `railEntriesFor`
      // has no `brand` arm, so adding `brand` to `RAILED_PREVIEW_SECTIONS`
      // alone yields an empty entry list beside a page still sized to carry an
      // index — room bought for a rail that never renders. The arm and the membership
      // go together, which is what this clause pins. (`ADMIN-DESIGN-SYSTEM-112` owns
      // that room.)
      expect(await entries.count()).toBeGreaterThan(3)
      for (const entry of await entries.all()) {
        const href = await entry.getAttribute('href')
        expect(href, 'a rail entry is not an anchor').toMatch(/^#./)
        await expect(
          page.locator(`${APP_SCOPE} [id="${(href ?? '#').slice(1)}"]`),
          `the rail points at a missing section: ${href}`
        ).toHaveCount(1)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-079: should constrain a component specimen to a chosen width, and say that a width is all it constrains',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // The width the narrowest chip promises, and the one number this
      // criterion owns. Every other measurement below is stated against it or
      // against the page's own geometry — see the control.
      const MOBILE_FRAME_PX = 375

      // GIVEN: An admin signed in against an app declaring a reusable component
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components page is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN — THE POSITIVE CONTROL: the component is drawn, and drawn at the
      // full width of the column it was given.
      //
      // Anchored on the marker `-050` pins rather than on the frame hook: a control
      // resting on the hook would report "nothing renders" when the page renders fine
      // and merely cannot be narrowed.
      //
      // ─── RELATIVE, NOT AN ABSOLUTE FLOOR --
      //
      // A pixel floor that fails when the page around it grows a column is measuring
      // the chrome, not the claim.
      //
      // So "full width" is asserted as what it means: the card fills its
      // container. That survives any chrome this console grows or drops, and
      // still catches what the floor existed to catch — a specimen drawn in a
      // sliver of the space it was handed.
      const card = page.locator('[data-design-component="site-header"]')
      await expect(card).toBeVisible()
      await expect(card).toContainText(HEADER_WORDMARK)
      const unconstrained = await card.evaluate((element) => {
        const parent = element.parentElement
        const style = globalThis.getComputedStyle(parent as Element)
        return {
          width: element.getBoundingClientRect().width,
          available:
            (parent as Element).getBoundingClientRect().width -
            Number.parseFloat(style.paddingLeft) -
            Number.parseFloat(style.paddingRight),
        }
      })
      expect(
        unconstrained.width,
        'the specimen is drawn in a sliver of the column it was given'
      ).toBeGreaterThanOrEqual(unconstrained.available - 1)

      // AND — THE SECOND HALF OF THAT CONTROL, because filling a container
      // proves nothing about a container that collapsed: 0 fills 0. The card
      // must also start out WIDER than the narrowest frame this criterion goes
      // on to constrain it to, or there is no narrowing left to demonstrate and
      // every assertion below passes on a page that renders nothing wide.
      expect(
        unconstrained.width,
        'the content column collapsed, so constraining a width demonstrates nothing'
      ).toBeGreaterThan(MOBILE_FRAME_PX)

      // AND — THE CLAIM: three width chips, as LINKS.
      //
      // Links and not controls, for the reason `schemeLinks` already gives:
      // ADR-022 asserts this console's read-only bound as the absence of
      // verb-named buttons (`-003`), and `?viewport=` is a REQUEST parameter,
      // so the state is in the URL, shareable, and constrains the render
      // server-side rather than resizing anything in the browser.
      const chips = page.getByTestId('design-system-viewport')
      await expect(chips).toBeVisible()
      for (const label of [/Desktop\D+1280/, /Tablet\D+768/, /Mobile\D+375/]) {
        await expect(chips.getByRole('link', { name: label })).toHaveCount(1)
      }

      // WHEN: The narrowest is followed
      await chips.getByRole('link', { name: /Mobile\D+375/ }).click()
      await expect(page).toHaveURL(/viewport=375/)

      // THEN: The specimen is drawn in a 375px-wide frame
      const frame = page.locator('[data-design-viewport-frame]').first()
      await expect(frame).toBeVisible()
      const narrow = await frame.evaluate((element) => element.getBoundingClientRect().width)
      expect(Math.abs(narrow - MOBILE_FRAME_PX)).toBeLessThan(5)

      // AND — THAT THE CONSTRAINT BIT AT ALL, stated as the comparison it is
      // rather than as two numbers that happen to differ. Unconstrained the
      // card filled its column; constrained it is a 375px frame. `?viewport=`
      // NARROWS, and this is the clause that would catch a build where the
      // frame is always 375 because the column is always 375.
      expect(narrow, 'the viewport chip narrowed nothing').toBeLessThan(unconstrained.width)

      // AND: The chip in force says so — a set of links that never reflects
      // which one is active is a filter with no state
      await expect(chips.locator('[aria-current="true"]')).toHaveCount(1)
      await expect(chips.locator('[aria-current="true"]')).toContainText('375')

      // AND — THE CLAUSE THIS CRITERION EXISTS FOR, and it is not decoration.
      //
      // A chip labelled `Mobile · 375` promises a mobile RENDERING, and a
      // server-side width constraint cannot deliver one. Tailwind's responsive
      // variants are MEDIA queries: they answer the browser viewport, not the
      // width of the box a component is drawn in. A header carrying `hidden
      // items-center gap-5 lg:flex xl:gap-6`, inside a 375px frame on a 1280px browser,
      // keeps the DESKTOP layout and scrolls sideways instead of collapsing to a mobile
      // one.
      //
      // So the constraint is honest as long as it is DISCLOSED. Undisclosed, an
      // operator reads a squeezed desktop nav as proof their responsive design is
      // broken, which is the well-formed, confident and wrong class this console exists
      // to remove.
      //
      // Asserted by testid rather than by wording, like `-057`'s disclosure.
      await expect(page.getByTestId('design-system-viewport-note')).toBeVisible()

      // AND: The frame scrolls rather than clipping, which is the behaviour the
      // note describes
      const overflow = await frame.evaluate(
        (element) => globalThis.getComputedStyle(element).overflowX
      )
      expect(['auto', 'scroll']).toContain(overflow)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-080: should name the routes a component is embedded on, and copy the $ref that places it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose reusable component is embedded by a page — the
      // console fixture embeds `site-header` on `/about`
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components page is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN — THE POSITIVE CONTROL: the count is there. `usageLine` counts `pages[]`
      // rather than writing a number down, and `-050` pins it.
      const card = page.locator('[data-design-component="site-header"]')
      await expect(card).toContainText(/Used on \d+ page/)

      // AND — THE FIRST CLAIM: the count opens into the ROUTES.
      //
      // "Used on 38 pages" tells an author an edit is expensive and not what it
      // reaches. The routes are already computed — `referencesIn` walks each
      // page recursively to produce that very count — so naming them is another
      // projection of a list the surface already holds, and it answers the
      // question the count only raises.
      const routes = card.locator('[data-design-usage-route]')
      expect(await routes.count()).toBeGreaterThan(0)
      expect(await routes.allInnerTexts()).toContain('/about')

      // AND — THE SECOND CLAIM: what an author takes away is the line that
      // PLACES the template, copyable through the contract `-070` established —
      // no island, no second handler. The button says so in as many words.
      const scope = card.locator('[data-code-copy-scope]')
      await expect(scope).toHaveCount(1)
      await expect(scope.locator('[data-copy-code]')).toHaveCount(1)
      await expect(scope.locator('[data-copy-target]')).toHaveCount(1)
      await expect(card.locator('[data-island]')).toHaveCount(0)
      await expect(scope.getByRole('button', { name: /copy \$ref/i })).toBeVisible()

      // AND: What it copies is exactly the reference a page writes to place
      // this template — the full-syntax `$ref` (`ComponentReferenceSchema`), the
      // one form whose key names what it is. Not the template's own config, which
      // the author already has in `app.ts`, and not its rendered markup.
      const copied = (await scope.locator('[data-copy-target]').innerText()).trim()
      expect(copied).toBe('$ref: site-header')
      expect(copied, 'the template body reached the clipboard').not.toContain(HEADER_WORDMARK)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-275: should group the Components gallery by kind, each tile naming its template and its usage',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring three templates of three kinds — a page section
      // (the console fixture's `site-header`, a container), a card, and a
      // breadcrumb trail — and no form template at all.
      //
      // ─── THE KIND IS READ OFF THE TEMPLATE'S ROOT TYPE ──────────────────────
      //
      // A template declares no kind of its own, and a key for one would be a
      // second place to say what the root type already says. So the gallery
      // derives it: a `card` root is a Card, a `form` root a Form, a root from
      // the navigation family (breadcrumb, navigation-menu, pagination …) is
      // Navigation, a root from the data family (table, list, chart, kanban …)
      // is a Data view, and anything else — a container, a section, a hero — is
      // a Page section.
      const base = buildConsoleApp()
      await startServerWithSchema(
        {
          ...base,
          components: [
            ...base.components,
            {
              name: 'plan-card',
              type: 'card' as const,
              children: [{ type: 'text' as const, element: 'h3' as const, content: 'Team plan' }],
            },
            {
              name: 'page-trail',
              type: 'breadcrumb' as const,
              derive: 'path' as const,
            },
          ],
          pages: [
            ...base.pages,
            {
              id: '3',
              name: 'pricing',
              path: '/pricing',
              components: [{ component: 'page-trail' }, { component: 'plan-card' }],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components page is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN: Each template sits under the heading of its kind — read as
      // "this tile is inside the group headed X", so a flat list with the kind
      // printed on each tile does not satisfy it.
      const group = (kind: string) =>
        page.locator('section, [role="region"]', {
          has: page.getByRole('heading', { name: kind, exact: true }),
        })
      await expect(
        group('Page sections').locator('[data-design-component="site-header"]')
      ).toHaveCount(1)
      await expect(group('Cards').locator('[data-design-component="plan-card"]')).toHaveCount(1)
      await expect(group('Navigation').locator('[data-design-component="page-trail"]')).toHaveCount(
        1
      )

      // AND: A kind the app has no template of draws no empty heading
      await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Data views', exact: true })).toHaveCount(0)

      // AND: Each tile names its template and how many pages use it, and offers
      // the one thing an author takes from it — the `$ref` that places it
      for (const [name, pages] of [
        ['site-header', 'Used on 1 page'],
        ['plan-card', 'Used on 1 page'],
        ['page-trail', 'Used on 1 page'],
      ] as const) {
        const tile = page.locator(`[data-design-component="${name}"]`)
        await expect(tile).toContainText(name)
        await expect(tile).toContainText(pages)
        await expect(tile.getByRole('button', { name: /copy \$ref/i })).toHaveCount(1)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-276: should answer 404 on the Components pages, and list no Components row, for an app declaring no template',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The console fixture with its one template removed — a brand and
      // a voice stay declared, so the section itself is fully populated
      const { components: _declared, ...withoutTemplates } = buildConsoleApp()
      const withoutTemplatesApp = {
        ...withoutTemplates,
        pages: withoutTemplates.pages.filter((one) => one.path !== '/about'),
      }
      await startServerWithSchema(withoutTemplatesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: the section serves this admin. A 404 below
      // would otherwise be indistinguishable from a console that is not there.
      await page.goto(OVERVIEW_PATH)
      await expect(page.getByTestId('design-system-card-brand')).toBeVisible()
      expect((await page.request.get(`${CONSOLE_ROOT}/brand`)).status()).toBe(200)

      // WHEN: The Components pages are requested by address
      const index = await page.request.get(`${CONSOLE_ROOT}/components`)
      const detail = await page.request.get(`${CONSOLE_ROOT}/components/site-header`)

      // THEN: Both answer 404 — the same answer as a path that never existed,
      // never a page saying there is nothing to show
      expect(index.status()).toBe(404)
      expect(detail.status()).toBe(404)

      // AND: Neither the Overview's Pages list nor the sidebar offers the row —
      // while both still offer Brand, so the absence is not an empty list
      await expect(page.getByTestId('data-nav-design-system-brand')).toHaveCount(1)
      await expect(page.getByTestId('design-system-card-components')).toHaveCount(0)
      await expect(page.getByTestId('data-nav-design-system-components')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-081: should show a heavy component collapsed on the index and draw it in full behind a bookmarkable link',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // ─── THE CRITERION IS THE UX, NOT THE URL ───────────────────────────
      //
      // Two halves, and nothing about where the expanded card lives: the index
      // shows the heavy component collapsed, and a bookmarkable link opens it
      // drawn. Whether that address is a query on the index or a sub-route of
      // its own is an implementation choice, and pinning either here would make
      // a re-homing of the page read as a behavioural regression.
      //
      // Bookmarkable is asserted rather than assumed — the link's own `href` is
      // followed from a cold navigation, so the affordance is a real address
      // that works on its own rather than a click handler that happens to work
      // while the index is on screen. That is `-003`'s rule read at the one
      // place a disclosure would be tempted to break it.

      // GIVEN: An app declaring a light component and a tall one
      await startServerWithSchema(buildCollapsibleComponentsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components page is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN — THE POSITIVE CONTROL: an ordinary component is DRAWN.
      //
      // Measured as its RENDERED CONTENT reaching the card, not as a frame hook, so a
      // failure here never reports "nothing renders" when the real finding is that
      // nothing collapses.
      await expect(page.locator(`[data-design-component="${LIGHT_COMPONENT}"]`)).toContainText(
        HEADER_WORDMARK
      )

      // AND — THE FIRST HALF. A page drawing every component at full height puts
      // the fourth below three screenfuls of the first three, and a footer's own
      // specimen is taller than the viewport. The index collapses the heavy card
      // to a single row carrying its name, its usage, and a way in.
      const collapsed = page.locator(`[data-design-component="${HEAVY_COMPONENT}"]`)
      await expect(collapsed).toBeVisible()
      await expect(collapsed).toContainText(HEAVY_COMPONENT)
      await expect(collapsed).toContainText(/Used on \d+ page|embedded by no page/)
      await expect(collapsed).not.toContainText(HEAVY_COMPONENT_CONTENT)

      // AND: The way in is a LINK — this console navigates, it does not toggle
      // state a reader cannot bookmark (`-003`)
      const expand = collapsed.getByRole('link', { name: /Expand/i })
      await expect(expand).toHaveCount(1)
      await expect(expand, 'the way in is not an address').toHaveAttribute('href', /\S/)
      const href = (await expand.getAttribute('href')) ?? ''
      const indexUrl = page.url()

      // AND — THE SECOND HALF: the address DRAWS it. Followed COLD rather than
      // clicked, so what is measured is the address and not the click: a
      // handler that expanded the card in place would satisfy a click and fail
      // here, which is the distinction `-003` exists to make. Resolved against
      // the current URL so a root-relative and a document-relative `href` are
      // read the same way — the shape of the address is not this spec's
      // business.
      //
      // Measured with the same content signal the positive control used, so
      // both halves are read the same way.
      await page.goto(new URL(href, indexUrl).toString())
      // Read off the DRAWN SPECIMEN — every width frame the page draws — and
      // never off the card's copy payload: that payload is the `$ref` that
      // places the component (`-080`), so a template's own words must not be
      // found there, and a check on the card would pass on a copy target alone.
      await expectSpecimenFramesDraw(page, HEAVY_COMPONENT_CONTENT)

      // AND: it is somewhere ELSE. Asserted as a difference and never as a
      // shape — a query on the index, a sub-route of its own, or anything
      // else is legal; this is only the claim that the link led away.
      expect(page.url()).not.toBe(indexUrl)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-133: should open every component page its index offers a way into, and refuse a name this app does not declare',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // ─── THE CRITERION, AND WHY IT IS NOT `-081` AGAIN ──────────────────
      //
      // `-081` proves ONE way in is a real address. This proves EVERY way in
      // is, and that the index offers no way into a template this app does not
      // have. Those are different claims, and neither implies the other: an index whose
      // links come from one source and a route whose domain comes from another can
      // satisfy `-081` on the single link that happens to overlap and still be a page
      // of dead ends.
      //
      // So neither side of the comparison is written down here. The linked set
      // is read off the RENDERED index; the admissible set is the fixture's own
      // `components[]`, which is what the route's `:name` domain resolves. A
      // spec that hard-coded either one could not catch the two disagreeing.

      // GIVEN: An app declaring three templates — one drawn, two collapsed —
      // so the index offers more than one way in
      const app = buildTwoWaysInApp()
      const declared = app.components.map((component) => component.name)
      await startServerWithSchema(app, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components index is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN — THE POSITIVE CONTROL, and it is doing real work here: every
      // assertion below is over a set read off this page, so a page that failed
      // to render would satisfy all of them with an empty sweep. The heavier
      // half of the control is the floor on the link count itself, further
      // down — this one only proves the templates reached the page at all.
      await expect(page.locator(`[data-design-component="${LIGHT_COMPONENT}"]`)).toContainText(
        HEADER_WORDMARK
      )

      // AND — THE FIRST CLAIM: every way in the index offers actually opens.
      //
      // The `href` is requested as the page wrote it, resolved against the
      // index's own URL, rather than rebuilt from a name. What is under test is
      // the address a reader would follow, and a spec that reconstructed the
      // path would pass against an index whose links were prefixed wrongly.
      const linked = await linkedComponentNames(page)
      const indexUrl = page.url()
      expect(
        linked.length,
        'the index offers no way into any component, so every claim below sweeps an empty set'
      ).toBeGreaterThan(1)

      const hrefs = await page
        .locator('a[href]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
      for (const href of hrefs.filter((candidate) => COMPONENT_DETAIL_HREF.test(candidate))) {
        const target = new URL(href, indexUrl).toString()
        expect(
          (await page.request.get(target)).status(),
          `the index links a component page that does not open: ${href}`
        ).toBe(200)
      }

      // AND — THE SECOND CLAIM: the names the index offers are names this app declares.
      // Four links beside four real templates can look right by coincidence, so the
      // assertion is on the NAMES and never on how many.
      const foreign = linked.filter((name) => !declared.includes(name))
      expect(
        foreign,
        `the index offers a way into a template this app does not declare: ${foreign.join(', ')}`
      ).toEqual([])

      // AND — THE THIRD CLAIM: the route serves the whole declared set, not
      // merely the subset the index happens to link today. The rail names every
      // declared template (`-082`), so a route family narrower than the
      // declaration is a dead end waiting for the first rail entry to link out.
      expect(declared.length, 'the fixture declares nothing to sweep').toBeGreaterThan(2)
      for (const name of declared) {
        expect(
          (await page.request.get(`${CONSOLE_ROOT}/components/${name}`)).status(),
          `a declared template has no page of its own: ${name}`
        ).toBe(200)
      }

      // AND — THE FOURTH CLAIM: a name this app does not declare is refused,
      // and is not offered. Both halves matter and neither implies the other —
      // a page can link a name the route refuses, and a route can admit a name nothing
      // links (which would be an unaudited surface). 404 rather than an empty card, and
      // rather than 403: "you have no such template" reads the same to a stranger as
      // "there is no such route", which is the anti-enumeration rule this console is
      // held to.
      for (const name of FOREIGN_COMPONENT_NAMES) {
        expect(
          (await page.request.get(`${CONSOLE_ROOT}/components/${name}`)).status(),
          `a component page opened for a template this app does not declare: ${name}`
        ).toBe(404)
        expect(linked, `the index offers a way into a foreign template: ${name}`).not.toContain(
          name
        )
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-082: should navigate between components from a column carried by the index and by every component page alike',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in against the console app
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components page is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN — THE POSITIVE CONTROL, which is what stops this being satisfied
      // by a page that failed to render: the components themselves are here
      await expect(page.locator('[data-design-component="site-header"]')).toBeVisible()

      // AND — THE CLAIM. It is a NAVIGATION property: without it the Components tree is
      // reachable only downwards. The index is a list of rows and every row opens a
      // component's own page, so a reader deep in one component needs a way back to its
      // siblings that is not the browser's back button.
      //
      // ─── WHY A COLUMN AND NOT A RAIL --
      //
      // A rail is an in-page anchor index: its entries are `#fragments` into the page
      // it sits on, so on the INDEX it could offer the sibling list exactly where that
      // list is already fully visible, and nothing one component deep. The navigation
      // column is bound to the same `components[]` rows the cards read, its entries are
      // ROUTES, and it is carried by the index and by each component page alike.
      const column = page.getByTestId('design-system-nav-column')
      await expect(column).toBeVisible()

      // AND: Its entries are the declared components, by name — not the
      // sections of the page, which is what every other index in this console
      // lists and what a copied implementation would produce here.
      const entries = column.locator('[data-testid^="design-system-component-nav-"]')
      expect(await entries.count(), 'the column names no component').toBeGreaterThan(0)
      await expect(
        entries.filter({ hasText: 'site-header' }),
        'the column does not name the declared component'
      ).toHaveCount(1)

      // AND — THE CONTROL THAT SEPARATES A COLUMN FROM A RAIL. Every entry is a ROUTE
      // into a component's own page. An `#anchor` here would be the rail wearing a new
      // testid: it would satisfy every assertion above and still leave the tree
      // reachable only downwards.
      const targets = await entries.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('href') ?? '')
      )
      for (const target of targets) {
        expect(target, 'a column entry is an in-page anchor, not a route').not.toMatch(/^#/)
        expect(target, `a column entry does not address a component page: ${target}`).toMatch(
          /\/components\/[^/#?]+$/
        )
      }

      // AND — THE CONTROL AGAINST A COLUMN OF DEAD LINKS, which is what a
      // column built from a hard-coded list rather than from `components[]`
      // produces. Followed rather than inspected: a route that resolves is the claim,
      // and only a navigation proves it.
      await entries.filter({ hasText: 'site-header' }).click()
      await expect(page).toHaveURL(/\/components\/site-header$/)
      await expect(
        page.locator('[data-design-component="site-header"]'),
        'the column entry led to a page that draws no component'
      ).toBeVisible()

      // AND — THE HALF A RAIL COULD NOT REACH, which is this criterion's reason for
      // existing: one component deep, the set is still here.
      const deepColumn = page.getByTestId('design-system-nav-column')
      await expect(deepColumn).toBeVisible()
      await expect(
        deepColumn.locator('[data-testid^="design-system-component-nav-"]'),
        'the column emptied on the page where getting back out matters most'
      ).toHaveCount(targets.length)

      // AND: The component being read is marked, exactly once. A column that
      // never says where you are is a list of links, not a navigation — and
      // `visibility.record` gating the marked row against `$param.name` is what
      // makes it exactly one rather than none or all.
      await expect(
        deepColumn.locator('[data-testid^="design-system-component-nav-"][aria-current="page"]')
      ).toHaveCount(1)
      await expect(
        deepColumn.locator('[data-testid^="design-system-component-nav-"][aria-current="page"]')
      ).toContainText('site-header')

      // AND: The way back UP is in the column too. The breadcrumb names the
      // section; this names the column's own root, which is the index a reader
      // deep in one component is trying to return to.
      const overviewRow = deepColumn.getByTestId('design-system-nav-column-overview')
      await expect(overviewRow).toBeVisible()
      await overviewRow.click()
      await expect(page).toHaveURL(/\/components$/)
      await expectConsolePageRendered(page, 'Components')

      // AND — THE BOUND: this is ONE section's column, not a shell fixture. The
      // Overview is the section's frameless page and carries none, so a build
      // that mounted the column in the shared chrome fails here.
      await page.goto(OVERVIEW_PATH)
      await expect(
        page.getByTestId('design-system-nav-column'),
        'the navigation column leaked into the shared chrome'
      ).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-050: should render each declared reusable component on its own, beside its usage guidance',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring one reusable component, embedded by name on a
      // page, carrying its own `guidance`
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components page is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN: The component is DRAWN, on its own, INSIDE the app scope.
      //
      // A shared header exists in the config exactly once and appears in the product
      // only ever embedded inside a page, so reviewing it means finding a page that
      // happens to use it and reading around everything else on that page. Here it is
      // rendered by the same renderer, under the same theme, and nothing else.
      //
      // The scope qualifier is load-bearing rather than decorative: this page
      // draws the OPERATOR's own components, so one rendered outside the scope
      // would be a real component drawn in Sovrium's palette — a picture of
      // something the operator will never see. It looks correct and documents
      // the wrong app.
      const specimen = page.locator(`${APP_SCOPE} [data-design-component="site-header"]`)
      await expect(specimen).toBeVisible()
      await expect(specimen).toContainText(HEADER_WORDMARK)

      // AND: It is named, so a reader can find it in `components[]`
      await expect(specimen).toContainText('site-header')

      // AND: Its `components[].guidance` sits beside it. A specimen with
      // no guidance is a picture; the rule is the half an author acts on.
      await expect(specimen).toContainText(HEADER_USAGE)

      // AND: The page says WHERE it is used. The whole point of reviewing a
      // shared component in isolation is knowing what an edit to it reaches —
      // `about` embeds it by reference, so the count is a real one.
      await expect(specimen).toContainText(/1 page|used on 1/i)

      // AND — THE COUNT. One declared component, one specimen. A page that
      // rendered every component-type it could find, or that rendered the
      // component once per embedding page, would satisfy every assertion
      // above.
      await expect(page.locator('[data-design-component]')).toHaveCount(1)
    }
  )

  test(
    "ADMIN-DESIGN-SYSTEM-064: should resolve a component's translation keys on the Components page while the operator's locale table never repaints the console's own chrome",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An operator app whose reusable component takes its text from a
      // `$t:` lookup, as every real config does.
      await startServerWithSchema(buildTranslatedComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components page is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN: The specimen shows the RESOLVED English string.
      //
      // A design-system page whose specimens print lookup keys is not showing the
      // operator their component; it is showing them the renderer's failure to resolve
      // it, in a surface whose entire purpose is being an accurate picture of the
      // shipped thing.
      const specimen = page.locator(`${APP_SCOPE} [data-design-component="site-header"]`)
      await expect(specimen).toContainText(NAV_EN)

      // AND: The key itself is nowhere in the DRAWN SPECIMEN. `toContainText` above is
      // satisfied by a renderer that printed BOTH — the key and a resolution beside it
      // — so the absence is a separate claim.
      //
      // ─── SCOPED TO THE FRAME, NOT TO `body` --
      //
      // A copy payload has to be READABLE TEXT IN THE DOM to be copyable, so `body` may
      // legitimately hold the component's raw config, `nav.manifesto` included. An
      // absence sweep belongs on the surface whose defect it describes.
      //
      // `[data-design-viewport-frame]` is that surface: the card is header + routes +
      // frame + guidance, and only the frame holds rendered specimen content.
      // `[data-design-component]` would NOT work — `specimenHeader` emits the payload
      // INSIDE the card that carries it.
      //
      // This depends on the fixture declaring exactly ONE component. A second would be
      // collapsed under the ordinal rule (`-081`) and have no frame at all, which would
      // make the assertion vacuous rather than wrong.
      const frame = page.locator('[data-design-viewport-frame]')
      await expect(frame).toHaveCount(1)
      await expect(frame).not.toContainText(NAV_KEY_BARE)

      // The `$t:` form CANNOT fail at this scope — the renderer strips the
      // sentinel before printing, so a frame can never show one. `NAV_KEY_BARE`
      // above is the whole of the discriminating power here. Kept because a reader who
      // greps for `$t:` should find the criterion that owns it.
      await expect(frame).not.toContainText('$t:')

      // AND — THE FIRST HALF OF THE CONSTRAINT. The OPERATOR's locale table
      // does not reach Sovrium's own furniture. The console declares `en` and
      // `fr` with `detectBrowser: false`, precisely so an operator app cannot
      // repaint the chrome with ITS dictionary; `Manifeste` is a string from
      // the fixture's table and from nowhere in the console's, so a build that
      // merged the operator's whole `languages` block surfaces it here.
      //
      // ─── THIS IS NOT "THE CONSOLE IS ENGLISH" --
      //
      // An operator who chooses Français reads a French console, and
      // `ADMIN-DASHBOARD-DATA-NAV-028` is the criterion that says so. What is pinned
      // here is isolation: the console's language is ITS OWN, drawn from ITS OWN table.
      // The heading below reads `Components` here because no preference has been
      // expressed in this test and the console falls back to its declared default — not
      // because the console has no other language. The isolation this test guards is
      // generalised platform-side by `APP-LANGUAGES-057`, which clamps a persisted
      // preference to the `languages.supported` of the surface being rendered, in both
      // directions.
      await expect(page.locator('body')).not.toContainText(NAV_FR)
      await expect(page.getByRole('heading', { level: 1, name: 'Components' })).toBeVisible()

      // AND — THE SECOND HALF. No OTHER admin page changed. The merge has to be
      // scoped to this page's build; a fix applied to `buildDashboardSurfaceApp`
      // wholesale would satisfy every assertion above and quietly hand every
      // console page the operator's locale table.
      await page.goto('/_admin')
      await expect(page.locator('body')).not.toContainText(NAV_FR)

      // AND: That page still renders — an admin root that 404'd would satisfy
      // the absence above and prove nothing. This control is what the absence
      // is worth; the absence alone is cheap.
      await expect(page.getByTestId('developer-nav-env')).toHaveAttribute('href', '/_admin/env')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-054: should hand an agent the whole system from the Overview, the section having no second place to do it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into the console
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── WHAT THIS CRITERION READS --
      //
      // The PLACE of the hand-over in the section: the exports resolve, the CLI is
      // offered, the share island lives on ONE page, in the Overview's own `Share and
      // export` section.
      //
      // The one-place half is what makes this a console-level claim rather than a page
      // one: `overview.spec.ts` reads what the section SAYS (`-113`), what is copyable
      // (`-114`) and what it refuses to imply (`-115`); this reads that the section
      // offers it in exactly one place.

      // WHEN: The Overview is opened
      await page.goto(OVERVIEW_PATH)

      // THEN: Both exports are reachable as plain GET anchors.
      //
      // An operator could otherwise read every page of their design system and never
      // learn that the document behind it was downloadable, which is the one thing they
      // need in order to hand it to an AI.
      //
      // Anchors and not buttons — a button labelled "Export" would be a verb,
      // and `ADMIN-DESIGN-SYSTEM-003` sweeps this page for exactly that.
      const markdown = page.getByTestId('design-system-export-markdown')
      const json = page.getByTestId('design-system-export-json')
      await expect(markdown).toHaveAttribute('href', EXPORT_PATHS.markdown)
      await expect(json).toHaveAttribute('href', EXPORT_PATHS.json)

      // AND: Both resolve to the real documents. A link to a path that 404s
      // satisfies the two assertions above, and this page is where an operator
      // would least notice.
      const markdownResponse = await page.request.get(EXPORT_PATHS.markdown)
      expect(markdownResponse.status()).toBe(200)
      expect(markdownResponse.headers()['content-type']).toContain('text/markdown')
      const jsonResponse = await page.request.get(EXPORT_PATHS.json)
      expect(jsonResponse.status()).toBe(200)
      expect(jsonResponse.headers()['content-type']).toContain('application/json')

      // AND: The CLI is offered too, for the operator who never opens the
      // console — it reads the config file directly and needs no server. That half is
      // headed `From the terminal` and prints the two forms of the command against a
      // config file.
      await expect(page.getByTestId('design-system-cli')).toContainText('sovrium design-system')

      // AND: The share island lives HERE, in the same section, beside them.
      await expect(page.getByTestId('design-system-share-mint')).toBeVisible()

      // AND — THE ONE-PLACE HALF, which is the whole reason this criterion is a
      // console claim. `-004` proves there is no `/agents` route, and this proves the
      // affordance is not duplicated.
      const stale = await page.request.get(AGENTS_PATH)
      expect(stale.status(), 'the retired For agents page still answers an admin').toBe(404)
      for (const path of SECTION_PAGES.map((section) => section.path)) {
        await page.goto(path)
        await expect(
          page.getByTestId('design-system-share-mint'),
          `${path} mounts a second share island`
        ).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-055: should let a reader scroll one region through a whole section',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on a section page whose content is genuinely long
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── ONE SCROLLING REGION --
      //
      // The reader scrolls ONE region through a whole section.
      //
      // A nested scroll region inside a region that also scrolls sends the wheel to
      // whichever one the pointer happens to be over, and a reader who scrolls past it
      // never learns that two thirds of the foundations were below its fold. A
      // `max-h-[40rem] overflow-y-auto` wrapper is all it would take.
      //
      // WHEN: The Foundations page is opened and its scroll regions measured
      await page.goto(`${CONSOLE_ROOT}/foundations`)
      await expectConsolePageRendered(page, 'Foundations')
      await expect(page.locator(APP_SCOPE)).toHaveCount(1)

      // THE POSITIVE CONTROL. The content really is taller than any plausible fixed
      // height and "nothing nests a scrollbar" is a claim about the layout rather than
      // about a page that happens to be short.
      const contentHeight = await page
        .locator(APP_SCOPE)
        .evaluate((el) => el.getBoundingClientRect().height)
      expect(contentHeight).toBeGreaterThan(1200)

      // THEN: Nothing between the scrolling column and the specimens
      // introduces a second scroll region.
      //
      // `#admin-surface-content` is the shell's own scrolling column and is
      // excluded by name — it is THE region the reader scrolls, and the whole
      // point is that there is exactly one. Every ancestor below it must be
      // transparent to the wheel.
      //
      // Read as the reader meets it: a wheel turn over the specimens. A nested
      // scroll region catches the wheel before the column does, so it shows up
      // as an ancestor that moved while the column did not.
      const wheel = await wheelOverSpecimens(page)
      expect(wheel.nestedScrollers, 'a nested scroll region was reintroduced').toEqual([])
      expect(wheel.columnMoved, 'the wheel over the specimens did not scroll the column').toBe(true)

      // AND: The section really is read by scrolling the shell column — the
      // control that stops the assertion above being satisfied by a page whose
      // content all fits, in which case nesting a scrollbar would be invisible
      const columnScrollable = await page
        .locator('#admin-surface-content')
        .evaluate((el) => el.scrollHeight - el.clientHeight)
      expect(columnScrollable).toBeGreaterThan(0)

      // ─── AND THE OTHER HALF OF "ONE SCROLLING REGION": THE FIXED ONES ─────
      //
      // The same claim read from the other end. "Exactly one region scrolls" is only
      // worth having if the regions that do NOT scroll stay where the reader can reach
      // them: a brand row and an operator menu that travelled up with the page would
      // leave a reader deep into Foundations with no account menu and no way back.
      //
      // Three regions, and each is addressed the way a reader finds it rather
      // than by position in the tree: the identity row (the sidebar header's
      // link to the console home) and the operator menu (its trigger,
      // "Account") by their accessible names, the bar by the hook the shell
      // stamps for specs. `sidebar-version` is deliberately NOT among them — it carries
      // `empty:hidden` and this console declares no version, so it is
      // `display:none` here and would measure as a degenerate zero that never
      // moves whatever the sidebar does.
      //
      // No coordinate is written down. See `expectFixedThroughContentScroll`
      // for why, and for the two controls that stop this passing vacuously.
      await expectFixedThroughContentScroll(page, {
        regions: [
          {
            name: 'the sidebar identity row',
            locator: page.getByTestId('admin-sidebar').getByRole('link', { name: /Console home$/ }),
          },
          {
            name: 'the operator menu',
            // `disabled: false`: the SSR placeholder is a disabled button with the same
            // name that hydration replaces, so measuring it races its own detachment.
            locator: page
              .getByTestId('admin-sidebar')
              .getByRole('button', { name: 'Account', disabled: false }),
          },
          { name: 'the breadcrumb bar', locator: page.getByTestId('design-system-topbar') },
        ],
        moves: page.locator(APP_SCOPE),
      })

      // ─── AND NO SECOND HOST --
      //
      // A second host for the same content is a second place for the scheme, the rail
      // and the specimen bounds to disagree, so no `Open full page` link is offered.
      await expect(page.getByTestId('design-system-open-foundations')).toHaveCount(0)
      await expect(page.getByRole('link', { name: /Open full page/i })).toHaveCount(0)
    }
  )

  // -- THE VIEWPORT FRAMES RE-RENDER, RATHER THAN NARROWING
  //
  // A `@media` query has exactly one input, the viewport, and nothing inside a document
  // can change it. A box squeezed to 375 in the console's own document would still
  // answer the READER's browser at 1440. So `specimen.viewport` re-renders the subject
  // in a document of its own at the declared width.
  //
  // A frame document is no second host for the content: it is the inside of a frame,
  // linked from nothing, with no rail and no chrome, embeddable only by its own origin.
  // The one axis that genuinely crosses the boundary is the scheme, and `-242` is the
  // criterion that pins it. --

  test(
    'ADMIN-DESIGN-SYSTEM-240: should re-render each viewport frame in a document of its own, laid out at the width it is headed with',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose header has a real breakpoint, read through the console
      await startServerWithSchema(buildResponsiveComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Its component page is opened
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)

      // THEN: The three frames are three documents, each at its own width
      await expect(page.locator('[data-design-viewport-frame]')).toHaveCount(3)
      for (const { label, width } of FRAME_WIDTHS) {
        const selector = `[data-design-viewport-frame="${label}"] iframe`
        await expect(page.locator(selector), `${label} draws a document of its own`).toHaveCount(1)

        // The sharpest available assertion, and deliberately an equality rather
        // than a tolerance. `innerWidth` is the number every `@media` rule in
        // the subject is compared against, so this IS the claim. It also catches two
        // ways a frame can be wrong: a `maxWidth: '100%'` would shrink 1280 to the
        // console column's width, and a frame that scrolled vertically would lose a
        // scrollbar's worth — which is why
        // `-243`'s "sized to its content" is a precondition of this number
        // being exact, and why the two go red together.
        const inner = await page
          .frameLocator(selector)
          .locator('body')
          .evaluate(() => window.innerWidth)
        expect(inner, `${label} lays out at ${width}`).toBe(width)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-241: should fire the subject’s own breakpoint, so the narrow frames draw the layout the wide one does not',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A header whose two halves are exact inverses across `lg` (1024)
      await startServerWithSchema(buildResponsiveComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Its component page is opened
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)

      /** Whether each half is laid out (drawn) inside one frame. */
      const halvesIn = async (
        label: string
      ): Promise<{ desktop: boolean; disclosure: boolean }> => {
        const framed = page.frameLocator(`[data-design-viewport-frame="${label}"] iframe`)
        // Asserted before being read: a selector that matched NOTHING would
        // make every comparison below compare two absences and pass.
        await expect(framed.locator(DESKTOP_CLUSTER), `${label} has one cluster`).toHaveCount(1)
        await expect(framed.locator(MOBILE_DISCLOSURE), `${label} has one disclosure`).toHaveCount(
          1
        )
        return {
          desktop: await framed.locator(DESKTOP_CLUSTER).isVisible(),
          disclosure: await framed.locator(MOBILE_DISCLOSURE).isVisible(),
        }
      }

      // THEN: Above the breakpoint the desktop cluster is laid out and the
      // disclosure is not
      const desktop = await halvesIn('desktop')
      expect(desktop.desktop, '1280 lays out the desktop cluster').toBe(true)
      expect(desktop.disclosure, '1280 hides the disclosure').toBe(false)

      // AND — THE INVERSE. Below it, exactly the other way round. Each frame is the
      // other's positive control: a build that drew one layout everywhere satisfies
      // neither pair, and a build that drew nothing fails the count assertions above.
      for (const label of ['tablet', 'mobile'] as const) {
        const narrow = await halvesIn(label)
        expect(narrow.desktop, `${label} hides the desktop cluster`).toBe(false)
        expect(narrow.disclosure, `${label} lays out the disclosure`).toBe(true)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-242: should render every framed document in the console’s own scheme, whether that scheme was deep-linked or stored',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The component page, read with nothing stored
      await startServerWithSchema(buildResponsiveComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)
      await page.evaluate(() => globalThis.localStorage.removeItem('theme'))

      /** Is every framed document dark, and is the hosting one? */
      const darkness = async (): Promise<{ host: boolean; framed: readonly boolean[] }> => ({
        host: await page.evaluate(() => document.documentElement.classList.contains('dark')),
        framed: await Promise.all(
          FRAME_WIDTHS.map(({ label }) =>
            page
              .frameLocator(`[data-design-viewport-frame="${label}"] iframe`)
              .locator('body')
              .evaluate(() => document.documentElement.classList.contains('dark'))
          )
        ),
      })

      // THEN — THE CONTROL FIRST, because it is what makes the two dark arms
      // falsifiable. Without it a frame hard-coded to dark satisfies both.
      await page.reload()
      const light = await darkness()
      expect(light.host, 'the console is light with nothing stored').toBe(false)
      expect(light.framed, 'every frame is light with nothing stored').toEqual([
        false,
        false,
        false,
      ])

      // WHEN: The scheme is deep-linked — a link an operator was SENT
      await page.goto(`${CONSOLE_ROOT}/components/site-header?scheme=dark`)
      // THEN: The frames darken with the chrome. This is `-062`'s "the section
      // never renders half dark" read one document further in: a light frame
      // inside a dark console is the same defect wearing an `<iframe>`.
      const deepLinked = await darkness()
      expect(deepLinked.host, 'a dark deep link darkens the chrome').toBe(true)
      expect(deepLinked.framed, 'a dark deep link darkens every frame').toEqual([true, true, true])

      // WHEN: The scheme is STORED instead, and nothing is asked for
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)
      await page.evaluate(() => globalThis.localStorage.setItem('theme', 'dark'))
      await page.reload()

      // THEN: The frames follow. This arm is the one `-118` exists for — the
      // state Playwright's empty profile never enters on its own, and the state
      // an operator who has ever used the toggle is permanently in. A frame
      // reading `?scheme=` alone would pass the arm above and fail here.
      const stored = await darkness()
      expect(stored.host, 'a stored dark scheme darkens the chrome').toBe(true)
      expect(stored.framed, 'a stored dark scheme darkens every frame').toEqual([true, true, true])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-243: should size each frame to its content and share one left edge across the three',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The component page
      await startServerWithSchema(buildResponsiveComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: It is opened
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)
      const frames = page.locator('[data-design-viewport-frame] iframe')
      await expect(frames).toHaveCount(3)

      // THEN: Nothing is cut off. An `<iframe>` defaults to 150px and does not
      // grow with its document, so a frame that is merely inserted clips the
      // subject. A clipped specimen shows the top-left corner of a component and calls
      // it the component.
      //
      // Read as a RATIO rather than as two heights, because a frame may be
      // drawn scaled to fit its column (`-284`): a 1280 document shown at 66 %
      // is 66 % as tall on screen as it is inside. What must hold at any scale
      // is that the frame shows as much of the document's height as of its
      // width — a frame cut at the bottom shows less of one than of the other.
      const boxes = await frames.evaluateAll(readFrameBoxes)
      for (const [index, box] of boxes.entries()) {
        expect(
          box.heightShown,
          `${FRAME_WIDTHS[index]?.label} shows its whole subject`
        ).toBeGreaterThanOrEqual(box.widthShown - 0.01)
      }

      // AND — ONE LEFT EDGE. Everything is locked to
      // the left, so that it can be compared. Three widths centred in
      // one column start at three different origins, so the reader compares
      // them against three different left edges — the one thing a stack of
      // widths exists to make easy. Asserted because an `<iframe>` is a replaced
      // element with its own default alignment, so the property has to be set rather
      // than inherited.
      expect(new Set(boxes.map((box) => box.x)).size, 'the three frames share a left edge').toBe(1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-244: should serve the framed document to the operator who may read the page, to nobody else, and let no other origin embed it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The component page, with every request it makes recorded
      await startServerWithSchema(buildResponsiveComponentApp(), { adminBootstrap: ADMIN })
      const requests: { method: string; url: string }[] = []
      page.on('request', (request) => {
        requests.push({ method: request.method(), url: request.url() })
      })

      // WHEN: The page is opened and the document its mobile frame loaded is
      // then asked for directly, three ways — as the admin who may read it, for
      // a name this app does not declare, and (in `-245`) with no session.
      //
      // The frame's address is read OFF THE PAGE rather than written here. A
      // hard-coded path would make every 404 assertion below pass against a route that
      // was never built, whereas reading the live address fails loudly when there is no
      // frame.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)
      const frameUrl = new URL(await framedDocumentUrl(page, 'mobile'))

      // THEN — THE POSITIVE CONTROL. An admin gets the document.
      const served = await page.request.get(frameUrl.toString())
      expect(served.status(), 'an admin may read the framed document').toBe(200)

      // AND: No other origin may embed it. The platform default is
      // `frame-ancestors 'none'` + `X-Frame-Options: DENY`, which would block
      // the frame outright, so this route is the first consumer of the
      // per-route override in `security-headers.ts`. `'self'` rather than a
      // blanket relaxation: the console is the only page entitled to frame it.
      const headers = served.headers()
      const framing = `${headers['content-security-policy'] ?? ''} ${headers['x-frame-options'] ?? ''}`
      expect(framing, 'this origin may frame it').toMatch(/frame-ancestors[^;]*'self'|SAMEORIGIN/i)
      expect(framing, 'and no other may').not.toMatch(/frame-ancestors[^;]*\*/)

      // AND: A name this app does not declare is refused, on the frame route as
      // on the page route (`-133`'s property, one document in).
      const stranger = new URL(frameUrl.toString())
      stranger.pathname = stranger.pathname.replace(/site-header$/, 'admin-sidebar')
      expect(
        (await page.request.get(stranger.toString())).status(),
        'a name this app does not declare is refused'
      ).toBe(404)

      // AND: Every request the page made was a same-origin GET — `-023`'s
      // clause-3 property, extended to the frame documents.
      const { origin } = frameUrl
      expect(
        requests.filter((request) => request.method !== 'GET'),
        'no non-GET leaves a page drawing framed specimens'
      ).toEqual([])
      expect(
        requests.filter((request) => !request.url.startsWith(origin)),
        'no cross-origin request leaves it either'
      ).toEqual([])
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-245: should refuse the framed document to an anonymous caller, with the 404 the page itself answers',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, browser, startServerWithSchema, signIn }) => {
      // GIVEN: The frame's address, learned as an admin — for the reason `-244`
      // records, and it is the whole of why this negative is not vacuous.
      await startServerWithSchema(buildResponsiveComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)
      const frameUrl = await framedDocumentUrl(page, 'mobile')

      // WHEN: A caller with no session asks for the same document
      const anonymous = await browser.newContext()
      const refused = await anonymous.request.get(frameUrl)
      await anonymous.close()

      // THEN: 404, never 403 and never the document. The framed document is a
      // second way into the operator's design system, and a read surface that
      // answers differently from the page that frames it is a read surface
      // nobody audited. 404 rather than 403 for the reason every console route
      // already gives: 403 confirms the address exists.
      expect(refused.status(), 'an anonymous caller may not read the framed document').toBe(404)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-279: should draw a component that binds a choice control to a table in every viewport frame, offering none of that table’s options',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // ─── WHY THIS SHAPE OF COMPONENT, AND WHAT THE FRAME MAY NOT SAY ────
      //
      // A reusable template whose tree carries a `select` reading its choices
      // from a table field (`optionsFrom`) is an ordinary operator component, a filter
      // bar over a CRM's companies for one. The framed document is built from the
      // operator's app with NO tables at all (no data reaches a frame, ADR-022 A2), so
      // the control's binding names a table that frame does not know. That must degrade
      // to a control with no choices; it must never take the whole frame document down
      // with it.
      //
      // The sibling text is the positive control: it is the component's own words, and
      // it has no reason to be missing from a frame unless the frame failed.

      // GIVEN: An app declaring a companies table with a single-select field,
      // and a template binding a select to that field beside its own words
      await startServerWithSchema(buildBoundFilterApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const frameResponses: { status: number; framing: string }[] = []
      page.on('response', (response) => {
        if (response.url().includes(`/component-frame/${BOUND_FILTER_COMPONENT}`)) {
          const headers = response.headers()
          frameResponses.push({
            status: response.status(),
            framing: `${headers['content-security-policy'] ?? ''} ${headers['x-frame-options'] ?? ''}`,
          })
        }
      })

      // WHEN: The admin opens that component's own page
      await page.goto(`${CONSOLE_ROOT}/components/${BOUND_FILTER_COMPONENT}`)

      // THEN: Each frame document is served — 200, frameable by this origin and
      // by no other. Read off the responses the page itself received, so the
      // three frames are each accounted for rather than one re-requested.
      await expect
        .poll(() => frameResponses.length, { message: 'one framed document per width' })
        .toBeGreaterThanOrEqual(FRAME_WIDTHS.length)
      for (const response of frameResponses) {
        expect(response.status, 'the framed document is served').toBe(200)
        expect(response.framing, 'this origin may frame it').toMatch(
          /frame-ancestors[^;]*'self'|SAMEORIGIN/i
        )
        expect(response.framing, 'and no other may').not.toMatch(/frame-ancestors[^;]*\*/)
        expect(response.framing, 'never the platform refusal').not.toMatch(
          /frame-ancestors\s+'none'/
        )
      }

      // AND: Every width frame draws the component's own words
      await expectSpecimenFramesDraw(page, BOUND_FILTER_WORDS)

      // AND: The bound control renders, and offers nothing it read from the
      // table — the frame carries no data, so it has no choices to show.
      for (const document_ of await page
        .locator('[data-design-viewport-frame] iframe[data-design-viewport-document]')
        .all()) {
        const body = document_.contentFrame().locator('body')
        await expect(body).toContainText('Industry')
        for (const option of BOUND_FILTER_OPTIONS) {
          await expect(body, `the frame offers no "${option}"`).not.toContainText(option)
        }
      }
    }
  )

  // -- SAMPLES, PROPS AND SCALE
  //
  // Three things a reader of one template page needs: specimens that print a sample
  // rather than their own `$` variables, a table of the props the template takes, and a
  // 1280 frame shown whole rather than cut at the column's right edge. --

  test(
    'ADMIN-DESIGN-SYSTEM-282: should draw every specimen on the sample data the first embedding page gives it, so no $ variable reaches the page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A KPI card whose words are all variables, supplied by two pages
      // and, for one variable, by none
      await startServerWithSchema(buildSampledComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The Components index is opened
      await page.goto(`${CONSOLE_ROOT}/components`)
      await expectConsolePageRendered(page, 'Components')

      // THEN: The index's inline specimen reads the first page's words. Read
      // on the LIGHT template: the index draws a heavy one as a row with no
      // specimen, and a sample nobody draws proves nothing
      const inline = page.locator(
        `${APP_SCOPE} [data-design-component="${LIGHT_SAMPLED_COMPONENT}"] [data-specimen-stage]`
      )
      await expect(inline).toBeVisible()
      await expect(inline).toContainText(LIGHT_SAMPLE)
      // AND: No variable reaches the specimen unsubstituted
      await expect(inline).not.toContainText(UNSUBSTITUTED_VAR)

      // WHEN: The template's own page is opened
      await page.goto(`${CONSOLE_ROOT}/components/${SAMPLED_COMPONENT}`)

      // THEN: The same holds one document further in, in each of the three
      // viewport frames — each frame is a document of its own, rendered by its
      // own route, so the index being right says nothing about them
      const documents = page.locator(
        '[data-design-viewport-frame] iframe[data-design-viewport-document]'
      )
      await expect(documents).toHaveCount(3)
      for (const document_ of await documents.all()) {
        const body = document_.contentFrame().locator('body')
        for (const { prop, sample } of SAMPLED_VARS) {
          await expect(body, `a frame draws ${prop} as "${sample}"`).toContainText(sample)
        }
        await expect(body).not.toContainText(LATER_PAGE_LABEL)
        await expect(body).not.toContainText(UNSUBSTITUTED_VAR)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-283: should list a template’s props on its page, one row per variable with its type and its sample',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A KPI card taking four variables, three in text and one in a
      // button
      await startServerWithSchema(buildSampledComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Its page is opened
      await page.goto(`${CONSOLE_ROOT}/components/${SAMPLED_COMPONENT}`)

      // THEN: A props table heads its columns Prop, Type, Sample. It is the
      // section's ledger (the library's data-table block), read by role as the
      // Foundations ledgers are, inside the section that names the template
      const section = page.locator(
        `${APP_SCOPE} [data-design-component-props="${SAMPLED_COMPONENT}"]`
      )
      await section.scrollIntoViewIfNeeded()
      const table = section.getByRole('table')
      await expect(table).toBeVisible()
      await expectPropsColumns(table)

      // AND: One row per variable the template references, in the order the
      // template reads them — four, so a table listing the component's
      // children, or every page's vars, is caught by the count
      const rows = table.getByRole('row').filter({ has: page.getByRole('cell') })
      await expect(rows).toHaveCount(SAMPLED_VARS.length)
      for (const [index, { prop, type, sample }] of SAMPLED_VARS.entries()) {
        // The prop is named as an author writes it in `vars`, without the `$`
        await expect(rows.nth(index).getByRole('cell')).toHaveText([prop, type, sample])
      }

      // AND: Nothing in the table prints a variable unsubstituted
      await expect(table).not.toContainText(UNSUBSTITUTED_VAR)

      // WHEN: The reader sorts by Prop from its header
      const propHeader = table.getByRole('columnheader', { name: 'Prop', exact: true })
      await propHeader.click()

      // THEN: The rows reorder by prop name, and the header says so
      await expect(propHeader).toHaveAttribute('aria-sort', 'ascending')
      const sortedProps = SAMPLED_VARS.map(({ prop }) => prop).toSorted()
      for (const [index, prop] of sortedProps.entries()) {
        await expect(rows.nth(index).getByRole('cell').first()).toHaveText(prop)
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-284: should scale each viewport frame to fit its column and state the scale, none wider than the column',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A header with a real breakpoint, in a window narrower than the
      // widest frame — Playwright's default 1280 leaves the column well under
      // 1280, so the desktop frame cannot be drawn at full size
      await startServerWithSchema(buildResponsiveComponentApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Its page is opened
      await page.goto(`${CONSOLE_ROOT}/components/site-header`)
      await expect(page.locator('[data-design-viewport-frame] iframe')).toHaveCount(3)

      for (const { label, width } of FRAME_WIDTHS) {
        const wrapper = page.locator(`[data-design-viewport-frame="${label}"]`)
        const geometry = await wrapper.evaluate((node) => {
          const frame = node.querySelector('iframe') as HTMLIFrameElement
          const column = node.parentElement as HTMLElement
          const columnStyle = getComputedStyle(column)
          const box = frame.getBoundingClientRect()
          return {
            innerWidth: frame.contentWindow?.innerWidth ?? 0,
            contentHeight: frame.contentDocument?.documentElement.scrollHeight ?? 0,
            frameWidth: box.width,
            frameHeight: box.height,
            wrapperHeight: node.getBoundingClientRect().height,
            wrapperScrolls: node.scrollWidth > node.clientWidth,
            columnWidth:
              column.clientWidth -
              Number.parseFloat(columnStyle.paddingLeft) -
              Number.parseFloat(columnStyle.paddingRight),
          }
        })

        // THEN: The document keeps its declared width, so its media queries
        // still answer 1280, 768 and 375 — scaling is visual only
        expect(geometry.innerWidth, `${label} still lays out at ${width}`).toBe(width)

        // AND: On screen the frame is no wider than its column, and nothing
        // scrolls sideways to reach the rest of it
        expect(geometry.frameWidth, `${label} fits its column`).toBeLessThanOrEqual(
          geometry.columnWidth + 1
        )
        expect(geometry.wrapperScrolls, `${label} has no horizontal scrollbar`).toBe(false)

        // AND: The heading states the scale the frame is drawn at, and the
        // number is the real one
        const scale = geometry.frameWidth / width
        const heading = page.locator(`#viewport-${label}`)
        const stated = (await heading.innerText()).match(/shown at\s*(\d+)\s*%/i)
        expect(stated, `${label} states its scale`).not.toBeNull()
        expect(
          Math.abs(Number(stated?.[1]) - Math.round(scale * 100)),
          `${label} states the scale it is drawn at`
        ).toBeLessThanOrEqual(1)

        // AND: Nothing is cut at the bottom — the frame shows the whole
        // document at that scale, and its wrapper is exactly as tall as that
        expect(
          Math.abs(geometry.frameHeight - geometry.contentHeight * scale),
          `${label} shows its whole height at its scale`
        ).toBeLessThanOrEqual(2)
        expect(
          Math.abs(geometry.wrapperHeight - geometry.frameHeight),
          `${label}'s wrapper is the scaled height, with no blank band under it`
        ).toBeLessThanOrEqual(2)
      }

      // AND: The desktop frame really is scaled in this window — without it,
      // a build drawing everything at 100 % would pass every assertion above
      // by fitting nothing it needed to
      const desktopWidth = await page
        .locator('[data-design-viewport-frame="desktop"] iframe')
        .evaluate((node) => node.getBoundingClientRect().width)
      expect(desktopWidth, 'the 1280 frame is drawn below 1280').toBeLessThan(1280)
    }
  )

  // -- REGRESSION TEST (@regression)
  //
  // Split with `-REGRESSION-2` below, which carries the walkthrough of the section. No
  // snapshot assertion: structure is asserted through roles and counts, appearance
  // through computed style. --
  test(
    'ADMIN-DESIGN-SYSTEM-116: should make every railed page section visible to the scroll-spy, not only addressable by the rail',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the console
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: Each page that carries a rail is opened
      // THEN: Its anchored regions carry `data-design-section` as well as `id`.
      //
      // ─── TWO ATTRIBUTES ON ONE ELEMENT --
      //
      // The rail addresses sections by `id`; the scroll-spy finds them by
      // `[data-design-section]`. `-074`, `-087` and `-096` each assert that every rail
      // entry RESOLVES, and none of them asserts the spy can see what it is meant to
      // mark. An attribute pairing is the kind of thing a refactor drops from one
      // builder without any rail entry ceasing to resolve — so those three would all
      // stay green while the spy went blind on one page. This is the only criterion
      // that would notice.
      for (const path of [
        `${CONSOLE_ROOT}/foundations`,
        `${CONSOLE_ROOT}/brand`,
        `${CONSOLE_ROOT}/voice`,
      ]) {
        await page.goto(path)

        const entries = page.locator('[data-design-rail-entry]')
        const targets = await entries.evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute('data-design-rail-entry') ?? '')
        )
        expect(targets.length, `${path} draws no rail, so this proves nothing`).toBeGreaterThan(0)

        for (const target of targets) {
          // The element the rail points at is the element the spy must find.
          await expect(
            page.locator(`#${target}[data-design-section]`),
            `${path}: section '${target}' is addressable but invisible to the scroll-spy`
          ).toHaveCount(1)
        }
      }
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-118: should render the Components gallery entirely in the stored scheme, tiles and specimens included, with no query at all',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An operator whose console is set to dark, and no query anywhere
      await startServerWithSchema(buildDeclaredSchemeApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── THE SETUP IS THE SPEC --
      //
      // Playwright's profile carries no stored theme, so chrome and scope agree in the
      // state a plain test enters. A page half dark lives in the other one:
      // `localStorage.theme` is written BEFORE the page is opened, and no `?scheme=` is
      // used anywhere, because adding a query would hide the disagreement by supplying
      // the axis the page was missing.
      //
      // ─── AND THE ORACLE IS A COMPARISON, NEVER A LITERAL --
      //
      // Asserting each dark value `not.toBe(LOUD_BACKGROUND_RGB)` — the operator's
      // declared red — would be VACUOUS in every direction that matters: a card
      // painting a surface token rather than the background token never paints it.
      //
      // So the light state is measured FIRST, from empty storage, and every dark
      // assertion is "this value MOVED". That is the only form in which "the page went
      // dark" is falsifiable without hard-coding a palette the theme layer owns.
      //
      // ─── READ OFF THE COMPONENTS GALLERY --
      //
      // It is the page that draws a grid of cards around the operator's own specimens,
      // one tile per template: every PAINTED tile must move, and the scoped preview
      // surface inside it must move as well. A tile with no background in either scheme
      // cannot be false about "kept its light paint" and is filtered out, with a floor
      // proving the filter left something to read.
      const stampedCards = page.locator('[data-design-component]')
      const cardBackgrounds = (): Promise<readonly string[]> =>
        stampedCards.evaluateAll((nodes) => [
          ...new Set(
            nodes
              .map((node) => globalThis.getComputedStyle(node).backgroundColor)
              // Fully transparent ONLY. A partially transparent background is
              // still paint, still scheme-dependent, and still has to move.
              .filter((background) => background !== 'rgba(0, 0, 0, 0)')
          ),
        ])
      const specimenBackground = (): Promise<string> =>
        computedBackground(page, `${APP_SCOPE} [data-testid="preview-surface"]`)

      // WHEN: The gallery is opened with NOTHING stored, the baseline the dark state is
      // measured against
      await page.goto(`${CONSOLE_ROOT}/components`)
      await page.evaluate(() => globalThis.localStorage.removeItem('theme'))
      await page.reload()
      await expect(page.locator(APP_SCOPE)).toHaveCount(1)

      // THE POSITIVE CONTROL, IN TWO PARTS. The gallery drew cards, and it drew
      // specimen canvases inside them. Every assertion below is about a set of
      // elements; all of them pass vacuously over an empty set, and an empty gallery is
      // exactly the state a partly-built page is in.
      //
      // Two parts because the measured set is now FILTERED, and a filter that
      // empties its own input is how an oracle goes quiet without ever failing.
      // The first floor says the gallery drew cards at all; the second says at least
      // one of them PAINTS, which is what makes "it kept its light paint" answerable.
      // Without the second, a build that turned every card transparent would leave
      // `unmoved` empty over an empty set and this criterion would green on the very
      // regression it exists to report.
      expect(
        await stampedCards.count(),
        'the gallery drew no tiles, so this proves nothing'
      ).toBeGreaterThan(0)
      const cardsLight = await cardBackgrounds()
      expect(
        cardsLight.length,
        'every card on the page is transparent, so "it kept its light paint" is unfalsifiable'
      ).toBeGreaterThan(0)
      const shellLight = await computedShellBackground(page)
      const specimenLight = await specimenBackground()

      // WHEN: The operator's console is stored dark — and still no query
      await page.evaluate(() => globalThis.localStorage.setItem('theme', 'dark'))
      await page.reload()

      // THEN: The shell is dark.
      const shellDark = await computedShellBackground(page)
      expect(shellDark, 'the console shell did not honour the stored theme').not.toBe(shellLight)

      // AND — THE CARDS. A grid of near-white cards is what an operator would see.
      //
      // Read as a SET across every card, not on a sample: a partial repaint that moved
      // some and not others is exactly the thing a sample would miss. The comparison is
      // against the LIGHT set: any card whose background is unchanged from light is a
      // card that did not follow the scheme.
      const cardsDark = await cardBackgrounds()
      const unmoved = cardsDark.filter((background) => cardsLight.includes(background))
      expect(
        unmoved,
        'a card kept its light background on a dark shell — this is the reported defect'
      ).toEqual([])

      // AND: The specimens INSIDE the cards, one layer below. A card repainted dark
      // around a specimen still painted light would look fixed at a glance and be the
      // same defect one level in.
      expect(
        await specimenBackground(),
        'the preview surface stayed light inside a dark shell'
      ).not.toBe(specimenLight)

      // WHEN: The stored theme goes back to light, still with no query
      await page.evaluate(() => globalThis.localStorage.setItem('theme', 'light'))
      await page.reload()

      // THEN: Everything returns together — the control that stops every dark
      // assertion above passing on a page that is simply always dark
      expect(await computedShellBackground(page)).toBe(shellLight)
      expect(await cardBackgrounds()).toEqual(cardsLight)
      expect(await specimenBackground()).toBe(specimenLight)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-REGRESSION: an admin reads the declared voice rules and moves the whole section to dark with one control',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, browser }) => {
      test.setTimeout(95_000)

      await test.step('Setup: boot a loudly-themed app and sign in as admin', async () => {
        await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('ADMIN-DESIGN-SYSTEM-009: the voice section carries the declared rules', async () => {
        await page.goto(`${CONSOLE_ROOT}/voice`)
        await expect(page.getByText('Restraint over ornament')).toBeVisible()
        await expect(page.getByText('No exclamation marks in product chrome.')).toBeVisible()
        await expect(page.getByText(/destructive/i).first()).toBeVisible()
      })

      await test.step('ADMIN-DESIGN-SYSTEM-306: every tab names the host app, and a component’s page names the component', async () => {
        for (const [path, title] of [
          [`${CONSOLE_ROOT}/foundations`, 'Design System Console App — Foundations'],
          [`${CONSOLE_ROOT}/components/site-header`, 'Design System Console App — site-header'],
        ] as const) {
          const served = await (await page.request.get(path)).text()
          expect(served, path).toContain(`<title>${title}</title>`)
          expect(served, path).not.toContain('$app.')
          expect(served, path).not.toContain('$param.')
        }
        await page.goto(`${CONSOLE_ROOT}/components/site-header`)
        await expect(page).toHaveTitle('Design System Console App — site-header')
      })

      // One axis: the chrome MOVES with the specimen, and comes back.
      await test.step('ADMIN-DESIGN-SYSTEM-006: ?scheme=dark moves the whole section, chrome included', async () => {
        await page.goto(`${CONSOLE_ROOT}/foundations`)
        const chromeBefore = await resolvedToken(page, '--background')
        expect(chromeBefore).not.toBe('')

        await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)
        expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
          true
        )
        expect(
          await resolvedToken(page, '--background'),
          'the chrome did not follow the requested scheme'
        ).not.toBe(chromeBefore)

        // Nothing persisted: the query is a deep link, so reopening without it
        // returns the console to the operator's own (here: unstored) scheme
        await page.goto(`${CONSOLE_ROOT}/foundations`)
        expect(await resolvedToken(page, '--background')).toBe(chromeBefore)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-314: should draw every design-system page title at the size every other console page title is drawn at', async () => {
        // On the same boot: Profile's visible title is the yardstick, read live
        await page.goto('/_admin/profile')
        const profileTitle = page.getByRole('heading', { level: 1 })
        await expect(profileTitle).toBeVisible()
        const yardstick = await profileTitle.evaluate((node) => {
          const style = getComputedStyle(node)
          return { fontSize: style.fontSize, fontWeight: style.fontWeight }
        })
        for (const [path, title] of [
          [CONSOLE_ROOT, 'Design system'],
          [`${CONSOLE_ROOT}/foundations`, 'Foundations'],
          [`${CONSOLE_ROOT}/components`, 'Components'],
        ] as const) {
          await page.goto(path)
          const heading = page.getByRole('heading', { level: 1, name: title, exact: true })
          await expect(heading, path).toBeVisible()
          const drawn = await heading.evaluate((node) => {
            const style = getComputedStyle(node)
            return { fontSize: style.fontSize, fontWeight: style.fontWeight }
          })
          expect(drawn, `${path} draws its title at the console's one title size`).toEqual(
            yardstick
          )
        }
      })

      // ── Story: ADMIN-DESIGN-SYSTEM-REGRESSION-3 ──
      {
        await test.step('ADMIN-DESIGN-SYSTEM-REGRESSION-3: a scheme deep link wins for one request, and an operator’s stored scheme wins the rest of the time — Setup: boot an app with two measurable schemes and sign in as admin', async () => {
          await startServerWithSchema(buildDeclaredSchemeApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DESIGN-SYSTEM-056: ?scheme wins for its request; a stored theme wins with no query', async () => {
          const isDarkDocument = (): Promise<boolean> =>
            page.evaluate(() => document.documentElement.classList.contains('dark'))
          const scopeSurface = `${APP_SCOPE} ${PREVIEW_SURFACE}`

          await page.goto(CONSOLE_ROOT)
          await page.evaluate(() => window.localStorage.removeItem('theme'))

          await page.goto(`${CONSOLE_ROOT}/foundations`)
          const lightBackground = await computedBackground(page, scopeSurface)
          const lightChrome = await computedShellBackground(page)
          expect(lightBackground).toBe(LOUD_BACKGROUND_RGB)

          await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)
          const darkBackground = await computedBackground(page, scopeSurface)
          const darkChrome = await computedShellBackground(page)
          expect(darkBackground).toBe(DECLARED_DARK_BACKGROUND_RGB)
          expect(darkChrome).not.toBe(lightChrome)

          // The query beats a stored preference, and takes the chrome with it
          await page.evaluate(() => window.localStorage.setItem('theme', 'light'))
          await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)
          expect(await isDarkDocument()).toBe(true)
          expect(await computedBackground(page, scopeSurface)).toBe(darkBackground)
          expect(await computedShellBackground(page)).toBe(darkChrome)
          expect(await page.evaluate(() => window.localStorage.getItem('theme'))).toBe('light')

          // With NO query the stored preference wins
          await page.evaluate(() => window.localStorage.setItem('theme', 'dark'))
          await page.goto(`${CONSOLE_ROOT}/foundations`)
          expect(await isDarkDocument()).toBe(true)
          expect(await computedBackground(page, scopeSurface)).toBe(darkBackground)
          expect(await computedShellBackground(page)).toBe(darkChrome)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-118: the Components gallery renders entirely in the stored scheme, tiles included', async () => {
          await page.goto(`${CONSOLE_ROOT}/components`)
          await page.evaluate(() => window.localStorage.removeItem('theme'))
          await page.reload()

          // The gallery's tiles, PAINTED ones only — a tile with no background in
          // either scheme cannot move. Full reasoning on `-118`.
          const stamped = page.locator('[data-design-component]')
          const cards = (): Promise<readonly string[]> =>
            stamped.evaluateAll((nodes) => [
              ...new Set(
                nodes
                  .map((node) => globalThis.getComputedStyle(node).backgroundColor)
                  .filter((background) => background !== 'rgba(0, 0, 0, 0)')
              ),
            ])

          // Both floors, for the reason `-118` gives: the gallery drew tiles, and
          // at least one of them paints — a filter that empties its input would
          // otherwise leave the assertion below true over an empty set.
          expect(await stamped.count()).toBeGreaterThan(0)
          const cardsLight = await cards()
          expect(cardsLight.length).toBeGreaterThan(0)
          const shellLight = await computedShellBackground(page)

          await page.evaluate(() => window.localStorage.setItem('theme', 'dark'))
          await page.reload()

          expect(await computedShellBackground(page)).not.toBe(shellLight)
          expect(
            (await cards()).filter((background) => cardsLight.includes(background)),
            'a card kept its light background on a dark shell'
          ).toEqual([])
        })
      }

      // ── Story: ADMIN-DESIGN-SYSTEM-REGRESSION-4 ──
      {
        await test.step('ADMIN-DESIGN-SYSTEM-REGRESSION-4: an admin runs a pointer down four console pages and no link answers with an underline', async () => {
          // GIVEN: The console app, as the @spec above boots it
          await startServerWithSchema(buildConsoleApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DESIGN-SYSTEM-145: a standalone link answers a hover with colour, never with a rule', async () => {
          for (const path of [
            `${CONSOLE_ROOT}/foundations`,
            `${CONSOLE_ROOT}/brand`,
            `${CONSOLE_ROOT}/voice`,
            `${CONSOLE_ROOT}/components`,
          ]) {
            await page.goto(path)
            const link = page.locator('a[data-component-type="link"]').first()
            await expect(link).toBeVisible()
            const rest = await paintOf(link)
            await moveMouseOver(page, link)
            const hovered = await paintOf(link)
            expect(hovered.textDecorationLine, `${path} underlines its first link`).toBe('none')
            expect(hovered, `${path} answers a hover with nothing`).not.toEqual(rest)
          }
        })
      }

      // ── Story: ADMIN-DESIGN-SYSTEM-REGRESSION-5 ──
      {
        /** Whether one half is laid out (drawn) inside one frame. */
        const drawn = async (label: string, selector: string): Promise<boolean> =>
          page
            .frameLocator(`[data-design-viewport-frame="${label}"] iframe`)
            .locator(selector)
            .isVisible()

        const { requests } =
          await test.step('ADMIN-DESIGN-SYSTEM-REGRESSION-5: an admin reads one component at three widths and sees three real layouts, in the scheme they are already reading in', async () => {
            await startServerWithSchema(buildResponsiveComponentApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            const requests: { method: string; url: string }[] = []
            page.on('request', (request) => {
              requests.push({ method: request.method(), url: request.url() })
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto(`${CONSOLE_ROOT}/components/site-header`)
            return { requests }
          })

        await test.step('ADMIN-DESIGN-SYSTEM-240: each frame is a document of its own at its stated width', async () => {
          await expect(page.locator('[data-design-viewport-frame]')).toHaveCount(3)
          for (const { label, width } of FRAME_WIDTHS) {
            const selector = `[data-design-viewport-frame="${label}"] iframe`
            await expect(page.locator(selector)).toHaveCount(1)
            expect(
              await page
                .frameLocator(selector)
                .locator('body')
                .evaluate(() => window.innerWidth),
              `${label} lays out at ${width}`
            ).toBe(width)
          }
        })

        await test.step('ADMIN-DESIGN-SYSTEM-241: the breakpoint fires, so the narrow frames are not the wide one', async () => {
          expect(await drawn('desktop', DESKTOP_CLUSTER), '1280 lays out the cluster').toBe(true)
          expect(await drawn('desktop', MOBILE_DISCLOSURE), '1280 hides the disclosure').toBe(false)
          expect(await drawn('mobile', DESKTOP_CLUSTER), '375 hides the cluster').toBe(false)
          expect(await drawn('mobile', MOBILE_DISCLOSURE), '375 lays out the disclosure').toBe(true)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-243: nothing is clipped, and the three share a left edge', async () => {
          const boxes = await page
            .locator('[data-design-viewport-frame] iframe')
            .evaluateAll(readFrameBoxes)
          for (const box of boxes) {
            expect(box.heightShown).toBeGreaterThanOrEqual(box.widthShown - 0.01)
          }
          expect(new Set(boxes.map((box) => box.x)).size).toBe(1)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-284: the 1280 frame is scaled to fit its column, and says at what scale', async () => {
          const wrapper = page.locator('[data-design-viewport-frame="desktop"]')
          const geometry = await wrapper.evaluate((node) => {
            const frame = node.querySelector('iframe') as HTMLIFrameElement
            return {
              innerWidth: frame.contentWindow?.innerWidth ?? 0,
              frameWidth: frame.getBoundingClientRect().width,
              columnWidth: node.clientWidth,
              scrolls: node.scrollWidth > node.clientWidth,
            }
          })
          expect(geometry.innerWidth).toBe(1280)
          expect(geometry.frameWidth).toBeLessThan(1280)
          expect(geometry.frameWidth).toBeLessThanOrEqual(geometry.columnWidth + 1)
          expect(geometry.scrolls).toBe(false)
          const stated = (await page.locator('#viewport-desktop').innerText()).match(
            /shown at\s*(\d+)\s*%/i
          )
          expect(
            Math.abs(Number(stated?.[1]) - Math.round((geometry.frameWidth / 1280) * 100))
          ).toBeLessThanOrEqual(1)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-242: a stored scheme reaches every framed document', async () => {
          // The stored arm rather than the deep link: it is the state an operator
          // who has ever touched the toggle is permanently in, and the one `-118`
          // was written for. The deep link stays in the `@spec` arm.
          await page.evaluate(() => globalThis.localStorage.setItem('theme', 'dark'))
          await page.reload()
          expect(
            await page.evaluate(() => document.documentElement.classList.contains('dark')),
            'the chrome went dark'
          ).toBe(true)
          for (const { label } of FRAME_WIDTHS) {
            expect(
              await page
                .frameLocator(`[data-design-viewport-frame="${label}"] iframe`)
                .locator('body')
                .evaluate(() => document.documentElement.classList.contains('dark')),
              `${label} went dark with it`
            ).toBe(true)
          }
        })

        await test.step('ADMIN-DESIGN-SYSTEM-244: the page stays same-origin and GET-only, and only this origin may frame it', async () => {
          const frameUrl = new URL(await framedDocumentUrl(page, 'mobile'))
          const served = await page.request.get(frameUrl.toString())
          expect(served.status()).toBe(200)
          const headers = served.headers()
          expect(
            `${headers['content-security-policy'] ?? ''} ${headers['x-frame-options'] ?? ''}`
          ).toMatch(/frame-ancestors[^;]*'self'|SAMEORIGIN/i)

          const { origin } = frameUrl
          expect(requests.filter((request) => request.method !== 'GET')).toEqual([])
          expect(requests.filter((request) => !request.url.startsWith(origin))).toEqual([])
        })

        await test.step('ADMIN-DESIGN-SYSTEM-245: an anonymous caller is refused with 404', async () => {
          const frameUrl = await framedDocumentUrl(page, 'mobile')
          const anonymous = await browser.newContext()
          const refused = await anonymous.request.get(frameUrl)
          await anonymous.close()
          expect(refused.status()).toBe(404)
        })

        await test.step('ADMIN-DESIGN-SYSTEM-279: a template binding a choice control to a table draws in every frame, offering none of its options', async () => {
          await startServerWithSchema(buildBoundFilterApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          const frameStatuses: number[] = []
          page.on('response', (response) => {
            if (response.url().includes(`/component-frame/${BOUND_FILTER_COMPONENT}`))
              frameStatuses.push(response.status())
          })
          await page.goto(`${CONSOLE_ROOT}/components/${BOUND_FILTER_COMPONENT}`)
          await expect.poll(() => frameStatuses.length).toBeGreaterThanOrEqual(FRAME_WIDTHS.length)
          expect(frameStatuses.every((status) => status === 200)).toBe(true)
          await expectSpecimenFramesDraw(page, BOUND_FILTER_WORDS)
          for (const document_ of await page
            .locator('[data-design-viewport-frame] iframe[data-design-viewport-document]')
            .all()) {
            for (const option of BOUND_FILTER_OPTIONS) {
              await expect(document_.contentFrame().locator('body')).not.toContainText(option)
            }
          }
        })

        await test.step('ADMIN-DESIGN-SYSTEM-282: a specimen is drawn on the sample data the first embedding page gives it', async () => {
          await startServerWithSchema(buildSampledComponentApp(), {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto(`${CONSOLE_ROOT}/components`)
          const inline = page.locator(
            `${APP_SCOPE} [data-design-component="${LIGHT_SAMPLED_COMPONENT}"] [data-specimen-stage]`
          )
          await expect(inline).toContainText(LIGHT_SAMPLE)
          await expect(inline).not.toContainText(UNSUBSTITUTED_VAR)
          await page.goto(`${CONSOLE_ROOT}/components/${SAMPLED_COMPONENT}`)
          const documents = page.locator(
            '[data-design-viewport-frame] iframe[data-design-viewport-document]'
          )
          await expect(documents).toHaveCount(3)
          for (const document_ of await documents.all()) {
            const body = document_.contentFrame().locator('body')
            await expect(body).toContainText(SAMPLED_VARS[0].sample)
            await expect(body).not.toContainText(LATER_PAGE_LABEL)
            await expect(body).not.toContainText(UNSUBSTITUTED_VAR)
          }
        })

        await test.step('ADMIN-DESIGN-SYSTEM-283: the template page lists its props with their type and sample', async () => {
          // The section sits under three viewport frames, and its table is a
          // display island that mounts when the reader comes near it
          const section = page.locator(
            `${APP_SCOPE} [data-design-component-props="${SAMPLED_COMPONENT}"]`
          )
          await section.scrollIntoViewIfNeeded()
          const table = section.getByRole('table')
          await expectPropsColumns(table)
          const rows = table.getByRole('row').filter({ has: page.getByRole('cell') })
          await expect(rows).toHaveCount(SAMPLED_VARS.length)
          for (const [index, { prop, type, sample }] of SAMPLED_VARS.entries()) {
            await expect(rows.nth(index).getByRole('cell')).toHaveText([prop, type, sample])
          }
          const propHeader = table.getByRole('columnheader', { name: 'Prop', exact: true })
          await propHeader.click()
          await expect(propHeader).toHaveAttribute('aria-sort', 'ascending')
          const sortedProps = SAMPLED_VARS.map(({ prop }) => prop).toSorted()
          for (const [index, prop] of sortedProps.entries()) {
            await expect(rows.nth(index).getByRole('cell').first()).toHaveText(prop)
          }
        })
      }
    }
  )

  // ==========================================================================
  // SPLIT REGRESSION SIBLING (@regression) — the new section
  //
  // Coverage is COLLECTIVE across a file's regression tests, so this sibling and the
  // one above together stand for the file.
  //
  // Two boots: the loudly-themed app for twelve of the thirteen, and the bare
  // app for `005`, whose assertion is meaningless against a config that
  // declares a design system.
  // ==========================================================================
  // REGRESSION-SPLIT: suite-perf 85 s on CI alone — folded with the other four stories the test would reach about 132 s
  test(
    'ADMIN-DESIGN-SYSTEM-REGRESSION-2: an admin walks the design-system section from the sidebar and hands the whole thing to an agent',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signOut, executeQuery }) => {
      await test.step('Setup: boot a loudly-themed app and sign in as admin', async () => {
        await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      await test.step('ADMIN-DESIGN-SYSTEM-001: the Design group lists the design-system pages, its Overview routing to the Overview', async () => {
        await page.goto('/_admin')
        await openSidebarDesignGroup(page)
        await expect(page.getByTestId('developer-nav-design-system')).toHaveCount(0)
        await expect(page.getByTestId('data-nav-design-system')).toHaveCount(0)
        const row = page.getByTestId('data-nav-design-system-overview')
        await expect(row).toHaveAttribute('href', OVERVIEW_PATH)
        await row.click()
        await expect(page).toHaveURL(new RegExp(`${CONSOLE_ROOT}$`))
      })

      await test.step('ADMIN-DESIGN-SYSTEM-045: the group holds the five pages and marks the current one', async () => {
        // Inside the section the Design group arrives open: it holds the page.
        await expect(sidebarDesignToggle(page)).toHaveAttribute('aria-expanded', 'true')
        await openSidebarDesignGroup(page)
        for (const child of SIDEBAR_CHILDREN) {
          await expect(page.getByTestId(`data-nav-design-system-${child.name}`)).toHaveAttribute(
            'href',
            child.href
          )
        }
        await page.getByTestId('data-nav-design-system-brand').click()
        await expect(page.getByTestId('data-nav-design-system-brand')).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('ADMIN-DESIGN-SYSTEM-059: the five pages are the Design group’s own rows', async () => {
        const group = page
          .getByRole('navigation', { name: 'Console' })
          .locator('[data-slot="sidebar-group"][data-sidebar-group="Design"]')
        await expect(group.locator('[data-testid^="data-nav-design-system-"]')).toHaveCount(
          SIDEBAR_CHILDREN.length
        )
        await expect(group.locator('[data-slot="sidebar-menu-sub"]')).toHaveCount(0)
        await expectTokenBound(
          group.locator('[aria-current="page"]'),
          'background-color',
          MUTED_SURFACE_TOKENS
        )
      })

      await test.step('ADMIN-DESIGN-SYSTEM-305: a component’s own page opens the sidebar on Components', async () => {
        await page.goto(`${CONSOLE_ROOT}/components/site-header`)
        await expect(sidebarDesignToggle(page)).toHaveAttribute('aria-expanded', 'true')
        await expect(page.getByTestId('data-nav-design-system-components')).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(
          page.locator('[data-testid^="data-nav-design-system-"][aria-current]')
        ).toHaveCount(1)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-008: the system draws flat on every section page, and nothing is embedded anywhere', async () => {
        for (const path of ALL_CONSOLE_PAGES) {
          await page.goto(path)
          await expect(page.locator('iframe, frame, object[data]')).toHaveCount(0)
        }
        for (const framelessPage of FRAMELESS_PAGES) {
          await page.goto(framelessPage.path)
          await expectConsolePageRendered(page, framelessPage.title)
          await expect(page.locator(APP_SCOPE)).toHaveCount(0)
        }
        for (const section of SECTION_PAGES) {
          await page.goto(section.path)
          await expectConsolePageRendered(page, section.title)
          await expect(page.locator(APP_SCOPE)).toHaveCount(1)
        }
        // `-004`'s step below is where the absent paths are asserted gone, against an
        // ADMIN, which is the only caller for whom "absent" is distinguishable from
        // "guarded".
        await expect(page.locator('iframe, frame, object[data]')).toHaveCount(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-058 + ADMIN-DESIGN-SYSTEM-002: the operator’s declared design, on every section page', async () => {
        // DEC-126: the operator's role tokens REACH the chrome by design, key by key.
        for (const section of SECTION_PAGES) {
          await page.goto(section.path)
          expect(await resolvedToken(page, '--background')).toBe(LOUD_BACKGROUND_HEX)
          await expectOperatorDesignDrawn(page, LOUD_BACKGROUND_RGB)
        }
        await expectOperatorPageStillThemed(page)
      })

      // ─── WHAT THIS STEP CAN AND CANNOT MEASURE, ON THIS FIXTURE --
      //
      // This regression boots `buildConsoleApp`, which declares `background: #ff0000`
      // and NO `darkColors`. The operator's `theme` replaces the console's (DEC-126),
      // so scope AND chrome paint `rgb(255, 0, 0)` in BOTH schemes BY CONSTRUCTION, and
      // "it repainted" is unfalsifiable here.
      //
      // What this fixture is uniquely able to say is that an operator who declared a
      // palette and no dark counterpart is not dragged into Sovrium's dark — scope AND
      // chrome — while the scheme arm itself demonstrably lands.
      //
      // "It MOVES when a dark palette is declared" is asserted on the fixture that can
      // express it, `buildDeclaredSchemeApp`: `-006`, the `-062` @spec, and
      // `-REGRESSION-3`.
      await test.step('ADMIN-DESIGN-SYSTEM-062: the scheme arm lands and a palette-less app is not dragged into dark, chrome included', async () => {
        await page.goto(`${CONSOLE_ROOT}/foundations`)
        const chromeLight = await computedShellBackground(page)
        // The non-vacuity floor: every assertion below compares against this
        // value, so a shell that painted nothing would make all of them hold.
        expect(chromeLight).not.toBe('rgba(0, 0, 0, 0)')
        expect(await computedBackground(page, `${APP_SCOPE} ${PREVIEW_SURFACE}`)).toBe(
          LOUD_BACKGROUND_RGB
        )

        await page.goto(`${CONSOLE_ROOT}/foundations?scheme=dark`)
        // THE SCHEME ARM LANDED — read on the document rather than on a colour,
        // which is what keeps the two assertions below meaning something: they
        // say "and nothing was repainted", not "and nothing happened".
        expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
          true
        )
        expect(
          await computedShellBackground(page),
          'the console’s dark arm repainted the chrome — an operator who declared a palette and no dark counterpart was dragged into Sovrium’s dark'
        ).toBe(chromeLight)
        expect(
          await computedBackground(page, `${APP_SCOPE} ${PREVIEW_SURFACE}`),
          'the console’s dark arm reached the app scope — an app with no dark palette was repainted'
        ).toBe(LOUD_BACKGROUND_RGB)

        // The stored preference moves the SAME axis with no query at all — the input
        // this regression is the only one to exercise on a section page. Read the same
        // way: the class lands, and the declared palette survives it.
        await page.evaluate(() => window.localStorage.setItem('theme', 'dark'))
        await page.goto(`${CONSOLE_ROOT}/foundations`)
        expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(
          true
        )
        expect(await computedShellBackground(page)).toBe(chromeLight)

        // Cleared before the next step: `localStorage` outlives a navigation
        // AND a `startServerWithSchema` reboot, so a stored theme left behind
        // here reaches every step below and fails them against a correct build
        await page.evaluate(() => window.localStorage.removeItem('theme'))
      })

      await test.step('ADMIN-DESIGN-SYSTEM-055: one scroll region through the section', async () => {
        await page.goto(`${CONSOLE_ROOT}/foundations`)
        const contentHeight = await page
          .locator(APP_SCOPE)
          .evaluate((el) => el.getBoundingClientRect().height)
        expect(contentHeight).toBeGreaterThan(1200)
        const wheel = await wheelOverSpecimens(page)
        expect(wheel.nestedScrollers).toEqual([])
        expect(wheel.columnMoved).toBe(true)
        // The scroll claim, and the absence of an `Open full page` link: a link
        // pointing at a 404 is worse than no link.
        await expect(page.getByTestId('design-system-open-foundations')).toHaveCount(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-046: the rail scrolls the anchored section into view', async () => {
        // This step follows its owning spec, `-046`, onto the page where the whole
        // criterion is read.
        await page.goto(`${CONSOLE_ROOT}/voice`)
        const rail = page.getByTestId('design-system-rail')
        const last = rail.getByRole('link').last()
        const targetId = (await last.getAttribute('href')) ?? '#'
        const target = page.locator(`${APP_SCOPE} [id="${targetId.slice(1)}"]`)
        expect(await target.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(400)
        await last.click()
        await expect
          .poll(async () => target.evaluate((el) => el.getBoundingClientRect().top))
          .toBeLessThan(200)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-074: Foundations carries a rail of its own sections, and none of them is a dead link', async () => {
        await page.goto(`${CONSOLE_ROOT}/foundations`)
        const rail = page.getByTestId('design-system-rail')
        await expect(rail).toBeVisible()

        // Derived, not enumerated, for the reason the `@spec` gives at length:
        // which sections Foundations heads is `-072`'s claim, and a copy of
        // that list kept here would let the two contradict each other.
        const entries = rail.getByRole('link')
        const titles = (await entries.allInnerTexts()).map((title) => title.trim())
        const surface = page.getByTestId('preview-surface')
        await expect(surface).toBeVisible()
        const sections = (await surface.getByRole('heading', { level: 2 }).allInnerTexts()).map(
          (heading) => heading.trim()
        )

        expect(sections.length, 'Foundations drew no regions to index').toBeGreaterThan(3)
        expect(titles).toEqual(sections)

        for (const entry of await entries.all()) {
          const href = (await entry.getAttribute('href')) ?? '#'
          await expect(
            page.locator(`${APP_SCOPE} [id="${href.slice(1)}"]`),
            `the rail points at a missing section: ${href}`
          ).toHaveCount(1)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-050: each reusable component is drawn on its own with its guidance', async () => {
        await page.goto(`${CONSOLE_ROOT}/components`)
        const specimen = page.locator(`${APP_SCOPE} [data-design-component="site-header"]`)
        await expect(specimen).toContainText(HEADER_WORDMARK)
        await expect(specimen).toContainText(HEADER_USAGE)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-080: a component names its routes and copies the $ref that places it', async () => {
        await page.goto(`${CONSOLE_ROOT}/components`)
        const card = page.locator(`${APP_SCOPE} [data-design-component="site-header"]`)
        expect(await card.locator('[data-design-usage-route]').allInnerTexts()).toContain('/about')
        await expect(card.locator('[data-code-copy-scope] [data-copy-code]')).toHaveCount(1)
        expect(
          (await card.locator('[data-code-copy-scope] [data-copy-target]').innerText()).trim()
        ).toBe('$ref: site-header')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-079: the viewport chips constrain the render, and say what they do not', async () => {
        const chips = page.getByTestId('design-system-viewport')
        await expect(chips.getByRole('link', { name: /Mobile\D+375/ })).toHaveCount(1)
        await chips.getByRole('link', { name: /Mobile\D+375/ }).click()
        await expect(page).toHaveURL(/viewport=375/)

        const width = await page
          .locator('[data-design-viewport-frame]')
          .first()
          .evaluate((element) => element.getBoundingClientRect().width)
        expect(width).toBeGreaterThan(370)
        expect(width).toBeLessThan(380)
        await expect(page.getByTestId('design-system-viewport-note')).toBeVisible()
      })

      await test.step('ADMIN-DESIGN-SYSTEM-087: Brand carries a rail whose four entries anchor real sections', async () => {
        await page.goto(`${CONSOLE_ROOT}/brand`)
        const rail = page.getByTestId('design-system-rail')
        await expect(rail).toBeVisible()

        const entries = rail.getByRole('link')
        expect((await entries.allInnerTexts()).map((title) => title.trim())).toContain('The mark')
        for (const entry of await entries.all()) {
          const href = (await entry.getAttribute('href')) ?? '#'
          await expect(
            page.locator(`${APP_SCOPE} [id="${href.slice(1)}"]`),
            `the rail points at a missing section: ${href}`
          ).toHaveCount(1)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-082: a column crosses between components from the index and from a component page alike', async () => {
        await page.goto(`${CONSOLE_ROOT}/components`)
        await expect(page.getByTestId('design-system-nav-column')).toBeVisible()
        const entry = page
          .getByTestId('design-system-nav-column')
          .locator('[data-testid^="design-system-component-nav-"]')
          .filter({ hasText: 'site-header' })
        await expect(entry).toHaveCount(1)

        // A ROUTE and not an in-page anchor, which is the whole of why this
        // criterion rests on the column rather than on the rail beside it:
        // followed, it opens the component's own page — and the column is
        // still there when it does, marking the one being read.
        await entry.click()
        await expect(page).toHaveURL(/\/components\/site-header$/)
        await expect(
          page
            .getByTestId('design-system-nav-column')
            .locator('[data-testid^="design-system-component-nav-"][aria-current="page"]')
        ).toHaveCount(1)

        // The bound: the column belongs to the section, not to the shared
        // chrome. The Overview is the section's frameless page and has none.
        await page.goto(OVERVIEW_PATH)
        await expect(page.getByTestId('design-system-nav-column')).toHaveCount(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-116: a railed page section is visible to the scroll-spy', async () => {
        await page.goto(`${CONSOLE_ROOT}/foundations`)
        const target = await page
          .locator('[data-design-rail-entry]')
          .first()
          .evaluate((node) => node.getAttribute('data-design-rail-entry') ?? '')
        await expect(page.locator(`#${target}[data-design-section]`)).toHaveCount(1)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-054: the Overview offers both exports, the CLI and the share link, and the retired page offers none', async () => {
        await page.goto(OVERVIEW_PATH)
        await expect(page.getByTestId('design-system-export-markdown')).toHaveAttribute(
          'href',
          EXPORT_PATHS.markdown
        )
        await expect(page.getByTestId('design-system-export-json')).toHaveAttribute(
          'href',
          EXPORT_PATHS.json
        )
        await expect(page.getByTestId('design-system-cli')).toContainText('sovrium design-system')
        await expect(page.getByTestId('design-system-share-mint')).toBeVisible()
        expect((await page.request.get(EXPORT_PATHS.markdown)).status()).toBe(200)
        expect((await page.request.get(AGENTS_PATH)).status()).toBe(404)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-003: no edit affordance on any of the six pages', async () => {
        for (const consolePage of CONSOLE_PAGES) {
          await page.goto(consolePage.path)
          await expectConsolePageRendered(page, consolePage.title)
          // Scoped to the chrome for the same reason the `@spec` twin is: flat
          // specimens draw real controls, and a page-wide count would assert that the
          // page drew nothing. The `form` and verb clauses below
          // stay page-wide, exactly as they do there.
          expect(await controlsOutsideScope(page, 'textbox')).toBe(0)
          await expect(page.locator('form')).toHaveCount(0)
          await expect(
            page.getByRole('button', { name: /save|set|apply|edit|update|reset|publish/i })
          ).toHaveCount(0)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-007: no table data or env value on any console page', async () => {
        await page.request.post('/api/tables/contacts/records', {
          data: { name: 'Confidential Contact Name' },
        })
        for (const path of ALL_CONSOLE_PAGES) {
          const body = await (await page.request.get(path)).text()
          expect(body, path).not.toContain('Confidential Contact Name')
          expect(body, path).not.toContain('STRIPE_KEY')
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-004: the retired routes 404 for an admin, then everything 404s for a stranger', async () => {
        // The admin half FIRST, while the session is still live: to a stranger an
        // absent route and a guarded one are the same 404, so this is the only moment
        // at which "there is no such route" is a testable claim
        for (const path of RETIRED_ROUTES) {
          expect((await page.request.get(path)).status(), `retired: ${path}`).toBe(404)
        }
        await signOut()
        for (const path of ALL_CONSOLE_PAGES) {
          expect((await page.request.get(path)).status(), path).toBe(404)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-005: a bare app still gets a complete section', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(buildBareApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(OVERVIEW_PATH)
        await expect(page.locator(APP_SCOPE)).toHaveCount(0)

        // "Not an empty shell" is carried by the Pages list, which is what the
        // Overview still offers a bare app. The ABSENCE of a census strip is asserted
        // here too.
        await expect(page.getByTestId('design-system-summary')).toHaveCount(0)
        for (const section of UNCONDITIONAL_SECTION_PAGES) {
          await expect(page.getByTestId(`design-system-card-${section.slug}`)).toBeVisible()
        }
        for (const section of DECLARED_SECTION_PAGES) {
          await expect(page.getByTestId(`design-system-card-${section.slug}`)).toHaveCount(0)
          expect((await page.request.get(section.path)).status(), section.path).toBe(404)
        }
        for (const section of UNCONDITIONAL_SECTION_PAGES) {
          await page.goto(section.path)
          await expect(page.locator(APP_SCOPE)).toHaveCount(1)
        }
        await page.goto(`${CONSOLE_ROOT}/foundations`)
        expect(await resolvedTokenOn(page, APP_SCOPE, '--background')).not.toBe('')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-276: an app declaring no template has no Components pages and no Components row', async () => {
        await emptyAppTables(executeQuery)
        const { components: _declared, ...withoutTemplates } = buildConsoleApp()
        await startServerWithSchema(
          {
            ...withoutTemplates,
            pages: withoutTemplates.pages.filter((one) => one.path !== '/about'),
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(OVERVIEW_PATH)
        await expect(page.getByTestId('design-system-card-brand')).toBeVisible()
        expect((await page.request.get(`${CONSOLE_ROOT}/components`)).status()).toBe(404)
        expect((await page.request.get(`${CONSOLE_ROOT}/components/site-header`)).status()).toBe(
          404
        )
        await expect(page.getByTestId('design-system-card-components')).toHaveCount(0)
      })

      // LAST, because it reboots onto a THIRD config. The translated fixture
      // declares `languages`, which changes the operator app's own page
      // routing, so every step above runs against the config it was written
      // for and this one runs against its own.
      await test.step('ADMIN-DESIGN-SYSTEM-064: a component’s translation keys resolve, and the operator’s locale table never repaints the chrome', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(buildTranslatedComponentApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(`${CONSOLE_ROOT}/components`)
        await expect(
          page.locator(`${APP_SCOPE} [data-design-component="site-header"]`)
        ).toContainText(NAV_EN)
        // Scoped to the frame for the reason the `@spec` twin records: the
        // card's copy payload sits in the body by design.
        await expect(page.locator('[data-design-viewport-frame]')).not.toContainText(NAV_KEY_BARE)
        // Still `body` on purpose — this half guards Sovrium's own CHROME
        // against the operator's locale table, so narrowing it to the specimen
        // would destroy the thing it exists to catch. It is NOT a claim that
        // the console is English (see the @spec twin's own note): `Manifeste` is the
        // OPERATOR's word, and the console never draws it in any language.
        await expect(page.locator('body')).not.toContainText(NAV_FR)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-081: a heavy component is collapsed on the index and drawn behind a bookmarkable link', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(buildCollapsibleComponentsApp(), { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(`${CONSOLE_ROOT}/components`)

        const collapsed = page.locator(`[data-design-component="${HEAVY_COMPONENT}"]`)
        await expect(collapsed).not.toContainText(HEAVY_COMPONENT_CONTENT)

        // The `href` is followed cold rather than clicked, and no URL shape is
        // read: the criterion is that the way in is a bookmarkable ADDRESS, not
        // where that address points.
        const expand = collapsed.getByRole('link', { name: /Expand/i })
        await expect(expand).toHaveAttribute('href', /\S/)
        await page.goto(new URL((await expand.getAttribute('href')) ?? '', page.url()).toString())
        await expectSpecimenFramesDraw(page, HEAVY_COMPONENT_CONTENT)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-275: the Components gallery groups templates by kind', async () => {
        await emptyAppTables(executeQuery)
        const base = buildConsoleApp()
        await startServerWithSchema(
          {
            ...base,
            components: [
              ...base.components,
              {
                name: 'plan-card',
                type: 'card' as const,
                children: [{ type: 'text' as const, element: 'h3' as const, content: 'Team plan' }],
              },
            ],
          },
          { adminBootstrap: ADMIN }
        )
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(`${CONSOLE_ROOT}/components`)
        const group = (kind: string) =>
          page.locator('section, [role="region"]', {
            has: page.getByRole('heading', { name: kind, exact: true }),
          })
        await expect(
          group('Page sections').locator('[data-design-component="site-header"]')
        ).toHaveCount(1)
        await expect(group('Cards').locator('[data-design-component="plan-card"]')).toHaveCount(1)
        await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toHaveCount(0)
      })

      // LAST, and on its own config: the two-heavy fixture is what makes the
      // set of ways in a set. `-081` proves one link is a real address; this
      // proves every link is one, and that none of them names a template this
      // app does not declare.
      await test.step('ADMIN-DESIGN-SYSTEM-133: every way into a component page opens, and a foreign name is refused', async () => {
        const app = buildTwoWaysInApp()
        await emptyAppTables(executeQuery)
        await startServerWithSchema(app, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(`${CONSOLE_ROOT}/components`)

        const linked = await linkedComponentNames(page)
        const indexUrl = page.url()
        expect(linked.length, 'the index offers no way into any component').toBeGreaterThan(1)

        for (const name of linked) {
          expect(
            (
              await page.request.get(
                new URL(`${CONSOLE_ROOT}/components/${name}`, indexUrl).toString()
              )
            ).status(),
            `the index links a component page that does not open: ${name}`
          ).toBe(200)
        }

        const declared = new Set(app.components.map((component) => component.name))
        expect(linked.filter((name) => !declared.has(name))).toEqual([])

        for (const name of FOREIGN_COMPONENT_NAMES) {
          expect(
            (await page.request.get(`${CONSOLE_ROOT}/components/${name}`)).status(),
            `a component page opened for an undeclared template: ${name}`
          ).toBe(404)
        }
      })
    }
  )

  // -- THE ONE RULE THAT IS SECTION-WIDE
  //
  // Nothing in the design system underlines on hover. Where a hover effect is needed,
  // it acts on the background or on the colour of the text.
  //
  // ─── THE PROSE EXEMPTION --
  //
  // Inline links INSIDE PROSE keep the underline. There is no `link` component inside a
  // paragraph on these pages — it is an authored, standalone affordance by
  // construction, and a prose link is produced by the markdown path, which applies none
  // of these recipes. This criterion therefore states the rule for the links that
  // exist.
  //
  // The second half of this criterion is "something still changes" and not merely "the
  // underline is gone". --

  // ─── TWO WAYS THE SECOND HALF CAN MISREAD --
  //
  // 1. A LINK BELOW THE FOLD. `moveMouseOver` puts the pointer at the element's
  //    VIEWPORT coordinates, so the shared helper scrolls the link into view first: a
  //    link that was never hovered reads exactly like a link that answers a pointer
  //    with nothing.
  //
  // 2. THE RAIL'S CURRENT ENTRY. An entry carrying `aria-current` ALREADY wears the
  //    foreground colour, so a hover that only shifts the ink changes nothing on it.
  //    Every entry lifts a band behind it as well.
  //
  // This criterion reads the pair — no rule under the word AND something still changes
  // — rather than only asserting the underline is gone. Deleting the underline and
  // stopping would fail it.
  test(
    'ADMIN-DESIGN-SYSTEM-145: should drop the hover underline on a standalone console link while still answering the hover',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An operator on the console
      await startServerWithSchema(buildConsoleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const offenders: string[] = []
      const inert: string[] = []
      let probed = 0

      // WHEN: Each of the four pages is walked, and the pointer is put over every
      // authored link on it
      for (const path of [
        `${CONSOLE_ROOT}/foundations`,
        `${CONSOLE_ROOT}/brand`,
        `${CONSOLE_ROOT}/voice`,
        `${CONSOLE_ROOT}/components`,
      ]) {
        await page.goto(path)
        const links = page.locator('a[data-component-type="link"]')
        const count = await links.count()
        expect(count, `${path} drew no authored link, so it proves nothing`).toBeGreaterThan(0)

        for (let index = 0; index < count; index += 1) {
          const link = links.nth(index)
          if (!(await link.isVisible())) continue
          if (await link.evaluate((element) => Boolean(element.closest('p')))) continue
          const name = (await link.innerText()).trim().slice(0, 32)
          const rest = await paintOf(link)
          await moveMouseOver(page, link)
          const hovered = await paintOf(link)
          probed += 1

          // THEN — NO RULE UNDER THE WORD.
          if (hovered.textDecorationLine !== 'none')
            offenders.push(
              `${path}: "${name}" (text-decoration-line ${hovered.textDecorationLine})`
            )

          // AND — THE HOVER STILL SAYS SOMETHING. The underline is REPLACED, not
          // removed: a link that answers a pointer with nothing is a worse affordance
          // than one that answers it with an underline.
          if (hovered.color === rest.color && hovered.background === rest.background)
            inert.push(`${path}: "${name}"`)
        }
      }

      // AND — THE POINTER WAS ACTUALLY PUT OVER SOMETHING
      expect(probed, 'no standalone link was hovered on any of the four pages').toBeGreaterThan(0)
      expect(offenders, `standalone links underline on hover: ${offenders.join('; ')}`).toEqual([])
      expect(inert, `standalone links answer a hover with nothing: ${inert.join('; ')}`).toEqual([])
    }
  )
})
