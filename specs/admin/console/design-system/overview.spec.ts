/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  buildLoudlyThemedApp,
  LOUD_BACKGROUND_HEX,
  LOUD_FOREGROUND_HEX,
  LOUD_PRIMARY_HEX,
} from '@/specs/admin/_theme-probes'
import { bootAndSignInConsole, consolePath } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the OVERVIEW page of the design-system console
 *
 * User Story: US-ADMIN-DESIGN-SYSTEM-OVERVIEW Source:
 * src/admin/config/pages/design-system/overview.ts
 *
 * ─── WHAT THIS FILE OWNS --
 *
 * `console.spec.ts` keeps the claims about the section's INFORMATION ARCHITECTURE; a page's own
 * CONTENT is asserted in the page's file. So `-001`, `-045` and `-059` (the sidebar row and its
 * children) stay with the console, and the criteria that read what the Overview itself says live
 * here.
 *
 * ─── WHAT THE CRITERIA DIVIDE BETWEEN THEM --
 *
 * - `-047` one row under `Pages` per destination, and no census strip.
 *
 * - `-075` WHICH KEYS this app declared, which it inherited, and which it left undeclared — three
 *   states, not two.
 *
 * - `-078` the copyable text really copies, each payload in the form it is pasted in.
 *
 * - `-113` names what the share link exposes.
 *
 * - `-114` the share link and the CLI block are copyable, with no island.
 *
 * - `-115` the section says HTTP and the CLI are the paths, and implies no MCP resource.
 *
 * The hand-over — the share link, the export documents and the CLI block — is one `Share and
 * export` section at the foot of this page, split into an active-link half and a `From the
 * terminal` half. `-054` in `console.spec.ts` asserts it has exactly ONE home in the section,
 * which is an information-architecture claim.
 *
 * The fixture is duplicated from `console.spec.ts` rather than imported, which is this
 * directory's established shape: every design-system spec file boots its own app so that a change
 * made for one page cannot silently retune another page's oracle.
 */

const ADMIN = {
  email: 'design-overview-admin@example.com',
  password: 'AdminPass123!',
  name: 'Design Overview Admin',
}

/** The section root, which is also the Overview page. */
const CONSOLE_ROOT = consolePath('design-system')
const OVERVIEW_PATH = CONSOLE_ROOT

/**
 * The four SECTION pages, each pairing its route with the `h1` it renders.
 *
 * `-047` reads them as the destinations the Overview has to link, one ROW each
 * under a `Pages` heading, and follows one of them to prove a row lands on a
 * rendered page. They are a rule-separated list — name, one line about the page, a
 * preview of what it holds, a chevron — which is the same anatomy the Components index
 * uses. Four, because the fifth page IS this one. The fixture declares templates, a
 * brand and a voice, so all four exist on it.
 */
const SECTION_PAGES = [
  { slug: 'foundations', title: 'Foundations', path: `${CONSOLE_ROOT}/foundations` },
  { slug: 'components', title: 'Components', path: `${CONSOLE_ROOT}/components` },
  { slug: 'brand', title: 'Brand', path: `${CONSOLE_ROOT}/brand` },
  { slug: 'voice', title: 'Voice', path: `${CONSOLE_ROOT}/voice` },
] as const

/**
 * The `[data-code-copy-scope]` a chip sits inside — the ancestor the platform's
 * delegated copy handler looks for from the clicked button.
 *
 * `ancestor-or-self` and not a descendant lookup: the scope WRAPS the chip, and
 * a chip that is itself the scope is equally valid markup.
 */
const copyScopeOf = (chip: Locator): Locator =>
  chip.locator('xpath=ancestor-or-self::*[@data-code-copy-scope]')

/** The text the platform's copy handler would put on the clipboard for a chip. */
const copyPayloadOf = async (chip: Locator): Promise<string> =>
  (await copyScopeOf(chip).locator('[data-copy-target]').innerText()).trim()

/** The computed-style spelling of a `#rrggbb` colour, for comparing paints. */
const hexToRgb = (hex: string): string =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`

/** The two exports the console has to make reachable. */
const EXPORT_PATHS = {
  markdown: '/api/admin/design-system.md',
  json: '/api/admin/design-system.json',
} as const

/** Text carried by the app's own reusable component, so the Components card has a subject. */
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
 * The mint confirmation, addressed the way the console actually names it: the button of
 * a real `alertdialog`, labelled `Create the link` rather than anything containing
 * "publish" — the edit-affordance sweep refuses a button named `/publish/i`. The dialog
 * TITLE asks it, which is where the plain word belongs.
 */
const shareConfirm = (page: Page) =>
  page
    .getByRole('alertdialog', { name: /publish this design system\?/i })
    .getByRole('button', { name: 'Create the link' })

/**
 * One row of the share list.
 *
 * The rows are config-rendered and each carries `data-design-share` stamped with its
 * own id, which is what `share.spec.ts` reads.
 */
const shareRows = (page: Page) => page.locator('[data-design-share]')

test.describe('US-ADMIN-CONSOLE-DESIGN-SYSTEM-OVERVIEW: the console Overview summarises the system', () => {
  test(
    'ADMIN-DESIGN-SYSTEM-047: should list the section pages on the Overview as rows that each say what the page holds',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the Overview
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The admin opens the Overview
      await page.goto(OVERVIEW_PATH)

      // ─── NO CENSUS STRIP --
      //
      // A strip of at-a-glance figures — colours, font families, principles, zones,
      // type steps — answers no question an operator arrives with. `-075` says which
      // keys this app declared, inherited and left undeclared, and
      // `API-ADMIN-DESIGN-SYSTEM-013` pins the figures at the export, which is where a
      // number that has to agree with a document belongs.
      //
      // The strip's absence is ASSERTED rather than merely un-checked, so a build that
      // drew one would not land silently.
      await expect(
        page.getByTestId('design-system-summary'),
        'the withdrawn census strip is back on the Overview'
      ).toHaveCount(0)

      // THEN: One row under `Pages` per destination below the Overview,
      // each a link that lands. Each row also says in one line what the page
      // holds, because a list of bare nouns tells a reader nothing about which one
      // answers their question.
      for (const section of SECTION_PAGES) {
        const row = page.getByTestId(`design-system-card-${section.slug}`)
        await expect(row).toBeVisible()
        await expect(row.getByRole('link').first()).toHaveAttribute('href', section.path)
        const line = ((await row.innerText()) ?? '').replace(section.title, '').trim()
        expect(line.length, `the ${section.slug} row says nothing about the page`).toBeGreaterThan(
          20
        )
      }

      // AND — EXACTLY THESE. There is no UI kit page and no `For agents` page, and a
      // row pointing at either would be a link into a 404 from the section's front
      // page. Counted rather than merely not-asserted: an extra row is invisible to the
      // loop above.
      await expect(
        page.locator('[data-testid^="design-system-card-"]'),
        'the Pages list is not the section pages this app has'
      ).toHaveCount(SECTION_PAGES.length)
      await expect(page.getByTestId('design-system-card-agents')).toHaveCount(0)
      await expect(page.getByTestId('design-system-card-ui-kit')).toHaveCount(0)

      // AND: Following one lands on a rendered page — a row linking to a 404
      // satisfies every assertion above
      await page.getByTestId('design-system-card-components').getByRole('link').first().click()
      await expect(page).toHaveURL(new RegExp(`${CONSOLE_ROOT}/components$`))
      await expect(page.getByRole('heading', { name: 'Components' }).first()).toBeVisible()
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-075: should tell the Overview reader which keys this app declared, which it inherited and which it left undeclared',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app that declares SOME of the system and not the rest —
      // principles, writing rules and one colour role, but no type scale and
      // no logo. A one-sided fixture cannot catch either degenerate build: a
      // list that marks everything declared, and one that marks nothing.
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The admin opens the Overview
      await page.goto(OVERVIEW_PATH)

      // THEN — THE POSITIVE CONTROL: the Overview RENDERED, so an absence
      // asserted below is an absence on a live page rather than on a 404.
      //
      // The Pages list is the control, and `-047` owns it.
      await expect(page.getByTestId('design-system-summary')).toHaveCount(0)
      await expect(page.getByTestId(`design-system-card-${SECTION_PAGES[0]?.slug}`)).toBeVisible()

      // AND — THE CLAIM, WHICH IS A THREE-WAY ONE.
      //
      // A key the platform SUPPLIES — the colour roles, the type steps, the spacing
      // ladder — is answered, working and needs nothing; a key nobody supplies is a
      // gap. Marking both "not declared" would tell an author they have twelve problems
      // when they have three, which is worse than saying nothing, because it is
      // confidently wrong.
      //
      // The three states are three badges.
      const coverage = page.getByTestId('design-system-coverage')
      await expect(coverage).toBeVisible()

      const row = (name: string) => coverage.locator(`[data-design-coverage="${name}"]`)
      const stateOf = (name: string) => row(name).getAttribute('data-design-coverage-state')

      // AND: This fixture puts rows in ALL THREE states, which is what stops a
      // build that answers one word everywhere from passing.
      for (const name of ['principles', 'writing-rules', 'color-scheme', 'color-roles']) {
        await expect(row(name), `no coverage row for ${name}`).toHaveAttribute(
          'data-design-coverage-state',
          'declared'
        )
      }
      for (const name of ['type-scale', 'spacing']) {
        await expect(row(name), `no coverage row for ${name}`).toHaveAttribute(
          'data-design-coverage-state',
          'inherited'
        )
      }
      await expect(row('logo'), 'no coverage row for logo').toHaveAttribute(
        'data-design-coverage-state',
        'not-declared'
      )

      // AND — NO ROW CARRIES A FOURTH WORD, and every row carries one. A
      // tri-state read off a free string drifts into a fourth value the day
      // someone adds a case; the vocabulary is closed here.
      const states = await coverage
        .locator('[data-design-coverage]')
        .evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute('data-design-coverage-state') ?? 'MISSING')
        )
      expect(states.length, 'the coverage list is empty').toBeGreaterThan(0)
      expect(
        [...new Set(states)].filter(
          (state) => !['declared', 'inherited', 'not-declared'].includes(state)
        ),
        'a coverage row reports a state outside the three'
      ).toEqual([])

      // ─── NO TALLY IS ASSERTED --
      //
      // The section prints no headline figure to reconcile with the rows: the question
      // an author arrives with is the coverage list, and the counts that have to agree
      // with a document are pinned at the export. The rows above ARE the criterion, and
      // they are asserted exhaustively (every row's state, the closed three-word
      // vocabulary, and the two controls below).

      // AND — THE HALF THAT MAKES AN UNDECLARED ROW USEFUL: it names the key
      // that would declare it, as a link.
      //
      // ADR-022 keeps this console read-only, so the affordance is navigation
      // to the key's documentation rather than a control that writes it, and
      // `-003` sweeps this page for verb-named buttons. A row reading only
      // "not declared" would tell an author they have a gap and not what to
      // write — the failure `-041`'s "no logo declared" avoids on Brand.
      const action = row('logo').getByRole('link')
      await expect(action, 'the undeclared row offers no way forward').toHaveCount(1)
      await expect(action).toContainText('design.logo')

      // AND — THE LINK LEADS SOMEWHERE. The article lives in the published
      // manual on sovrium.com, the same address `-264` asserts for the Not
      // configured cards on Brand and Voice. A relative `/en/docs/...` href is
      // prefixed by the mount into `/_admin/en/docs/...`, which the console
      // answers with 404 — a gap link that 404s is worse than no link, because
      // it tells the author the documentation does not exist.
      //
      // Every gap link on the ledger is read, not only `logo`'s: the pairing is
      // one node per key, so one right href says nothing about the others.
      const gapHrefs = await coverage
        .locator('[data-design-coverage-doc]')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href')))
      expect(gapHrefs.length, 'the ledger rendered no gap link to read').toBeGreaterThan(0)
      for (const href of gapHrefs) {
        expect(href, `a coverage gap links to ${href}`).toMatch(
          /^https:\/\/sovrium\.com\/en\/docs\/[a-z0-9-]+$/
        )
      }

      // AND — THE TWO CONTROLS against a list that prints an action on every
      // row. A part the app declared has nothing to offer, and — the clause a boolean
      // could not express — neither does an INHERITED one: the platform already
      // answered it, so pointing at documentation for a key the reader does not need to
      // write is the same noise in a different place.
      await expect(row('principles').getByRole('link')).toHaveCount(0)
      await expect(
        row('spacing').getByRole('link'),
        'an inherited key is being offered as a gap to fill'
      ).toHaveCount(0)
      expect(await stateOf('spacing')).toBe('inherited')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-078: should copy each payload of Share and export in the form it is pasted in',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in against the console app
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The admin opens the Overview
      await page.goto(OVERVIEW_PATH)

      // THEN — THE POSITIVE CONTROL: the section that promises copying is here.
      //
      // Located by its heading rather than only by a testid. A testid the build does
      // not emit would fail in the CONTROL and report "the section is missing" when the
      // section is present and inert.
      await expect(page.getByRole('heading', { name: /share and export/i })).toBeVisible()
      const exportChip = page.getByTestId('design-system-overview-export')
      const commandChip = page.getByTestId('design-system-cli')
      await expect(exportChip).toBeVisible()
      await expect(commandChip).toBeVisible()

      // AND — THE CLAIM. `-070` establishes that the affordance is MARKUP: a
      // `[data-code-copy-scope]` ancestor, a `[data-copy-code]` button and a
      // `[data-copy-target]` payload, all driven by the delegated `copyCodeScript`
      // every page already carries.
      for (const chip of [exportChip, commandChip]) {
        await expect(copyScopeOf(chip)).toHaveCount(1)
        await expect(copyScopeOf(chip).locator('[data-copy-code]')).toHaveCount(1)
        await expect(copyScopeOf(chip).locator('[data-copy-target]')).toHaveCount(1)
      }

      // AND — WHAT EACH ONE COPIES, decided rather than left to the build.
      //
      // The two are different KINDS of thing and one rule would get one of them
      // wrong. The command copies the whole runnable string INCLUDING the config
      // file it reads — the page prints `sovrium design-system app.ts`, and a command
      // pasted without its argument fails at the first prompt, which is the worst place
      // to learn a copy button was approximate. The export chip copies the PATH only:
      // it renders as `GET /api/…` because a reader needs the verb, but `GET ` pasted
      // into a browser bar, a fetch call or an agent brief is broken in all three.
      const commandPayload = await copyPayloadOf(commandChip)
      expect(commandPayload).toContain('sovrium design-system')
      expect(
        commandPayload,
        'the copied command has no config file, so it fails when pasted'
      ).toMatch(/sovrium design-system\s+\S+/)

      const exportPayload = await copyPayloadOf(exportChip)
      expect(exportPayload).toBe(EXPORT_PATHS.markdown)
      expect(exportPayload, 'the display verb reached the clipboard').not.toMatch(/^GET\b/)

      // AND: The export chip stays a LINK — it is a place a reader can go, and
      // `-003` sweeps this page for anything that navigates by button
      await expect(exportChip).toHaveAttribute('href', EXPORT_PATHS.markdown)

      // AND — THE BOUND `-070` sets: no island pays for a write the platform already
      // performs
      await expect(copyScopeOf(exportChip).locator('[data-island]')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-113: should name what a share link hands over, and list each active link with its date and a revoke control',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in against the console app
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The Overview is opened and its Share and export section is read
      await page.goto(OVERVIEW_PATH)
      const share = page.getByTestId('design-system-share')
      await expect(share).toBeVisible()

      // THEN: Both documents are named, so a reader knows the link is not just
      // a picture of their palette
      await expect(share, 'the section does not name the markdown brief').toContainText(
        /markdown|brief/i
      )
      await expect(share, 'the section does not name the token document').toContainText(
        /token|json/i
      )

      // AND: It states the access rule rather than leaving it to be discovered —
      // an unlisted link, no account, revocable here
      await expect(share).toContainText(/unlisted|only through an active link|revocab/i)

      // ─── THE ROW CANNOT CARRY THE URL, AND THAT IS THE DESIGN ────────────
      //
      // No row carries the pasteable link: the table stores a SHA-256 digest of the
      // token and no plaintext column, so once the mint response has been read the URL
      // exists nowhere on the server. Two criteria forbid it —
      // `ADMIN-DESIGN-SYSTEM-030` asserts no re-listing ever carries the token or its
      // digest, and `-117` pins the list row's key set to exactly `id` and `createdAt`.
      //
      // What the design DOES guarantee is asserted here, and it is the whole of what an
      // operator needs to audit a credential: the link appears in the list the moment
      // it is minted, identified without being re-derivable, dated, and revocable from
      // the row that lists it.

      // AND — THE LIST IS EMPTY UNTIL A LINK EXISTS. Asserted first because a
      // panel that rendered a row over zero shares would make every clause
      // below pass without a share ever being created.
      await expect(shareRows(page)).toHaveCount(0)

      // AND — NOTHING IS SHOWING A URL YET. The span the mint fills declares
      // `empty:hidden`, so before the first mint it must be in the document and
      // out of the layout. This is the clause that makes the `toBeVisible()`
      // below a barrier rather than a formality: without it, an assertion that
      // the URL "becomes visible" would pass on a span that was visible all
      // along.
      await expect(
        page.getByTestId('design-system-share-url'),
        'the share URL region is visible before anything was minted, so the barrier below proves nothing'
      ).toBeHidden()

      // WHEN: A link is minted from the section
      //
      // Two gestures, not one: the mint button opens a disclosure naming what
      // the link hands over, and `-029` requires that disclosure to be read
      // BEFORE anything is minted. Driving it by testid rather than by name is
      // deliberate — both controls are legitimately called "Create…", and a
      // name match would click the outer one twice and mint nothing.
      await page.getByTestId('design-system-share-mint').click()
      await shareConfirm(page).click()

      // THEN: The URL is shown ONCE, here, and it is pasteable — a display string with an ellipsis
      // in it is a link that 404s for whoever it was sent to
      //
      // ─── THE BARRIER IS THE TEXT --
      //
      // The address arrives from the mint's own `POST`, so it is written a round trip AFTER the
      // click, and something has to wait for it.
      //
      // `toBeVisible()` is the first clause: the span declares `empty:hidden`, so while empty it is
      // hidden, and this is the cheapest observation that the section is not silently painting an
      // empty box.
      //
      // The text assertion is the second clause and the load-bearing one: it is the auto-retrying
      // wait, and it pins the SHAPE of the address rather than pinning it after the fact on a
      // captured string. Neither replaces the other.
      //
      // Platform twin: `APP-PAGES-INTERACTIVE-ACTION-EFFECTS-012`, in
      // `specs/pages/interactivity/interactive-patterns/action-onsuccess-client-state-effects.spec.ts`,
      // which pins the same guarantee on a plain `text` child with its own no-display control.
      const minted = page.getByTestId('design-system-share-url')
      await expect(
        minted,
        'the share URL is not visible after minting — or an empty:hidden region is painting an empty box'
      ).toBeVisible()
      await expect(minted, 'the mint does not show the link it just created').toHaveText(
        /\/s\/design-system\/[0-9a-f]{16,}/
      )
      const url = (await minted.innerText()).trim()
      expect(url, 'the minted link is shown truncated').not.toContain('…')

      // AND — THE ROW APPEARS, and identifies the link WITHOUT re-deriving it. A
      // credential an operator cannot see in a list is one they cannot audit;
      // one they can read back off the list is one the digest was pointless for.
      const row = shareRows(page)
      await expect(row).toHaveCount(1)
      await expect(row, 'the row does not identify the link at all').toContainText(/[0-9a-f]{4}/)
      await expect(row, 'the row states no creation date').toContainText(/\d/)
      expect(
        (await row.innerText()).includes(url.split('/').at(-1) ?? 'never'),
        'the whole token is readable off the list row'
      ).toBe(false)

      // AND: it is revocable from the row that lists it
      await expect(
        row.getByRole('button', { name: /revoke/i }),
        'an active share link cannot be revoked from the row that lists it'
      ).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-114: should offer the CLI block as copyable text without an island, and the share URL only where it is minted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the Overview
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)
      await page.goto(OVERVIEW_PATH)

      // WHEN: The copyable region of Share and export is read
      // THEN: It is the proven markup-only contract — one scope, one button,
      // one target. This section's whole job is handing something over, and a
      // reader who must hand-select a command out of a paragraph has to
      // proofread what they pasted.
      const cli = page.getByTestId('design-system-copy-cli')
      await expect(cli, 'design-system-copy-cli is absent').toBeVisible()
      await expect(cli.locator('[data-code-copy-scope]')).toHaveCount(1)
      await expect(cli.locator('[data-copy-code]')).toHaveCount(1)
      await expect(cli.locator('[data-copy-target]')).toHaveCount(1)

      // AND: The copy target is the real payload, not a second hand-kept copy
      await expect(cli.locator('[data-copy-target]')).toContainText('sovrium design-system')

      // AND — NO ISLAND. The contract exists so a read-only console gains a copy
      // affordance without gaining a client component.
      await expect(cli.locator('[data-island]')).toHaveCount(0)

      // ─── THE SHARE LINK IS THE EXCEPTION, AND IT IS ONE BY DESIGN --
      //
      // There is no `design-system-copy-share-link` scope beside the CLI one: the
      // server stores a digest and no plaintext, so there is no pasteable URL to
      // server-render into a copy target on any request after the mint. The URL is
      // handed over exactly once, in the mint response, which is a WRITE — and `-054`
      // places that write in an island deliberately.
      //
      // So the bound this criterion defends: the copy affordance is an island ONLY
      // where a write already put one, and nowhere else on the page.
      await expect(
        page.getByTestId('design-system-copy-share-link'),
        'a server-rendered share-link copy scope cannot carry a real token'
      ).toHaveCount(0)

      await page.getByTestId('design-system-share-mint').click()
      await shareConfirm(page).click()

      // AND: where the URL IS handed over, it is inside the mint island and it
      // is the whole link.
      //
      // Waited for on the TEXT rather than on visibility — see `-113`.
      const minted = page.getByTestId('design-system-share-url')
      await expect(minted).toHaveText(/^(https?:\/\/|\/)\S+$/)
      const url = (await minted.innerText()).trim()
      expect(url, 'the minted link is shown truncated').not.toContain('…')

      // AND: the CLI block beside it still mounts nothing — minting a link must
      // not turn its neighbour into a client component
      await expect(cli.locator('[data-island]')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-115: should offer HTTP and the CLI as the paths, and imply no MCP resource anywhere',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed in against the console app
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The Overview is swept for the paths it offers an agent
      await page.goto(OVERVIEW_PATH)

      // ─── THE CLAIM IS AN ABSENCE --
      //
      // A reader wiring an agent would take a description of what MCP can do as "there
      // is a resource here", and a section headed "hand this to an agent" is exactly
      // where such a sentence would appear.
      //
      // So the absence is asserted, with the positive control that stops an absence
      // assertion passing on a blank page.

      // THEN — THE POSITIVE CONTROL: the two paths that DO exist are offered.
      // Without this, every clause below is satisfied by a section that renders
      // nothing at all.
      const share = page.getByTestId('design-system-share')
      await expect(share).toBeVisible()
      await expect(page.getByTestId('design-system-cli')).toContainText('sovrium design-system')
      await expect(page.getByTestId('design-system-export-markdown')).toHaveAttribute(
        'href',
        EXPORT_PATHS.markdown
      )

      // AND — THE ABSENCE. No MCP resource URI is offered anywhere on the page:
      // not as a copy payload, not as a link, not as a code block. An agent
      // reads this document over HTTP with its session, or from CLI output
      // checked into the repo.
      const mcpMentions = await page
        .locator('[data-copy-target], code, a[href]')
        .evaluateAll((nodes) =>
          nodes
            .map((node) => (node.getAttribute('href') ?? node.textContent ?? '').trim())
            .filter((value) => /mcp:\/\/|mcp\s+resource/i.test(value))
        )
      expect(
        mcpMentions,
        `the console offers an MCP resource it does not have: ${mcpMentions.join(', ')}`
      ).toEqual([])
    }
  )

  // ==========================================================================
  // @regression — one boot, the Overview read the way an operator reads it
  //
  // Coverage is COLLECTIVE across a file's regression tests, and this file has
  // one: the steps below are the @spec criteria above, in the order a reader
  // meets them on the page — the Pages list first, then what this app declared, and
  // finally the hand-over section at the foot.
  // ==========================================================================
  test(
    'ADMIN-DESIGN-SYSTEM-273: should answer 404 on the retired UI kit and its per-type pages, and offer no UI kit row anywhere in the section',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into a console whose section is fully populated
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // THE POSITIVE CONTROL: this admin is served the section. An absent route and a
      // refused one look alike to a stranger, so "absent" is only a claim when the same
      // caller is let into its neighbours.
      expect((await page.request.get(`${CONSOLE_ROOT}/foundations`)).status()).toBe(200)

      // WHEN: A component catalogue's index and one of its per-type pages are requested
      const index = await page.request.get(`${CONSOLE_ROOT}/ui-kit`)
      const typePage = await page.request.get(`${CONSOLE_ROOT}/ui-kit/button`)

      // THEN: Both answer 404 — the engine's component catalogue is documented
      // by `sovrium docs`, not by the operator's console
      expect(index.status()).toBe(404)
      expect(typePage.status()).toBe(404)

      // AND: Neither the Overview's list nor the sidebar's Design system list
      // offers a row for it — while both still offer Foundations, so the
      // absence is read on lists that rendered
      await page.goto(OVERVIEW_PATH)
      await expect(page.getByTestId('design-system-card-foundations')).toBeVisible()
      await expect(page.getByTestId('design-system-card-ui-kit')).toHaveCount(0)
      await expect(page.getByTestId('data-nav-design-system-foundations')).toHaveCount(1)
      await expect(page.getByTestId('data-nav-design-system-ui-kit')).toHaveCount(0)
    }
  )

  test(
    "ADMIN-DESIGN-SYSTEM-274: should point once, from the Overview, at where the engine's component catalogue is documented",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin on the Overview
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The admin opens the Overview
      await page.goto(OVERVIEW_PATH)
      await expect(page.getByRole('heading', { name: /design system/i }).first()).toBeVisible()

      // THEN: It names the one command that documents every component the
      // engine can draw — exactly once. Once, because the console's subject is the
      // operator's app: a pointer repeated on every page would make the engine's
      // catalogue the section's subject again.
      const main = page.locator('main')
      await expect(main.getByText('sovrium docs components')).toHaveCount(1)

      // AND: No other section page repeats it
      for (const section of SECTION_PAGES) {
        await page.goto(section.path)
        await expect(page.locator('main').getByText('sovrium docs components')).toHaveCount(0)
      }
    }
  )

  test(
    "ADMIN-DESIGN-SYSTEM-281: should preview the Brand row with the serving app's own mark and name, never Sovrium's",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A customer's app — a people-facing name distinct from its
      // identifier, a brand (principles) so the Brand row exists, and NO logo.
      // The name shares no letter pair with "Sovrium" or "S", so a tile still
      // hard-coding the engine's identity cannot pass by coincidence.
      const customerApp = {
        ...buildConsoleApp(),
        name: 'atelier-fauve-crm',
        displayName: 'Atelier Fauve',
      }
      await bootAndSignInConsole({ startServerWithSchema, signIn }, customerApp, ADMIN)

      // WHEN: The operator opens the Overview
      await page.goto(OVERVIEW_PATH)
      const brandRow = page.getByTestId('design-system-card-brand')
      await expect(brandRow).toBeVisible()

      // THEN: The preview draws the app's mark through the same engine-filled
      // tile the sidebar head and the login card draw (`data-app-mark`) — with
      // no logo declared, the monogram of the display name.
      const mark = brandRow.locator('[data-app-mark]')
      await expect(mark, 'the Brand preview draws no app-mark tile').toHaveCount(1)
      await expect(mark).toHaveAttribute('data-app-mark', 'monogram')
      await expect(mark).toHaveText('AF')

      // AND: Beside it, the app's own name — the wordmark a header would carry.
      await expect(brandRow).toContainText('Atelier Fauve')

      // AND: Nothing on the row says Sovrium. The Overview is a mirror of the
      // operator's system; the engine's name in it reads as the customer's
      // brand having been replaced by ours.
      await expect(brandRow).not.toContainText('Sovrium')

      // WHEN: The same app declares a logo
      await bootAndSignInConsole(
        { startServerWithSchema, signIn },
        {
          ...customerApp,
          design: {
            ...customerApp.design,
            logo: { src: '/logos/atelier-fauve-mark.svg', alt: 'Atelier Fauve' },
          },
        },
        ADMIN
      )
      await page.goto(OVERVIEW_PATH)

      // THEN: The tile draws the logo instead of the letters — the tile follows
      // the declaration rather than printing a monogram unconditionally.
      const logoMark = page.getByTestId('design-system-card-brand').locator('[data-app-mark]')
      await expect(logoMark).toHaveAttribute('data-app-mark', 'logo')
      await expect(logoMark.locator('img[src="/logos/atelier-fauve-mark.svg"]')).toHaveCount(1)
      await expect(page.getByTestId('design-system-card-brand')).not.toContainText('Sovrium')
    }
  )

  // -- PREVIEWS FROM THE APP'S OWN VALUES
  //
  // Each Pages row carries a small drawing of what is on the other side of its chevron,
  // made from what the app declares. A preview that is the same on every app previews
  // nothing.
  //
  // Each preview is addressed by `[data-design-overview-preview="<slug>"]` inside its
  // row, so an assertion on it cannot be satisfied by the row's name or blurb. --

  test(
    "ADMIN-DESIGN-SYSTEM-290: should preview Foundations with filled swatches of the app's own colours, declared ones first",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app declaring three loud colours, in this order
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The operator opens the Overview
      await page.goto(OVERVIEW_PATH)
      const preview = page
        .getByTestId('design-system-card-foundations')
        .locator('[data-design-overview-preview="foundations"]')
      await expect(preview).toBeVisible()

      // THEN: The preview draws swatches, each naming the token it paints
      const swatches = preview.locator('[data-design-preview-swatch]')
      expect(await swatches.count(), 'the Foundations preview draws no swatch').toBeGreaterThan(2)

      // AND: The first ones are the app's DECLARED colours, in the order the
      // app declares them — not Sovrium's neutral ramp
      const tokens = await swatches.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-design-preview-swatch'))
      )
      expect(tokens.slice(0, 3)).toEqual(['background', 'foreground', 'primary'])

      // AND: Each swatch is FILLED with the colour it names — never an empty
      // box with a label in the app's primary
      const painted = await swatches.evaluateAll((nodes) =>
        nodes.map((node) => {
          const box = node.getBoundingClientRect()
          return {
            fill: globalThis.getComputedStyle(node).backgroundColor,
            area: box.width * box.height,
          }
        })
      )
      for (const [index, swatch] of painted.entries()) {
        expect(swatch.area, `swatch ${index} has no surface`).toBeGreaterThan(0)
        expect(swatch.fill, `swatch ${index} is an empty box`).not.toBe('rgba(0, 0, 0, 0)')
      }
      expect(painted.slice(0, 3).map((swatch) => swatch.fill)).toEqual(
        [LOUD_BACKGROUND_HEX, LOUD_FOREGROUND_HEX, LOUD_PRIMARY_HEX].map(hexToRgb)
      )
    }
  )

  test(
    "ADMIN-DESIGN-SYSTEM-291: should preview Components with the app's first declared template, never an invented crumb",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An app whose one template is a header carrying a wordmark
      await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)

      // WHEN: The operator opens the Overview
      await page.goto(OVERVIEW_PATH)
      const preview = page
        .getByTestId('design-system-card-components')
        .locator('[data-design-overview-preview="components"]')
      await expect(preview).toBeVisible()

      // THEN: The preview draws or names the app's own first template
      await expect(preview).toContainText(/site-header|Loud Wordmark/)

      // AND: Nothing in it comes from the console's own vocabulary, such as "Records /
      // Invoices", which this app has neither of
      await expect(preview).not.toContainText('Invoices')
      await expect(preview).not.toContainText('Records')
    }
  )

  test(
    "ADMIN-DESIGN-SYSTEM-292: should preview Voice with the app's first preferred line, else its first personality trait, else its not-declared state",
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      const voicePreview = () =>
        page
          .getByTestId('design-system-card-voice')
          .locator('[data-design-overview-preview="voice"]')
      const STOCK_SENTENCE = 'Reads as a fact, not as a claim.'
      const base = buildConsoleApp()

      // GIVEN: An app whose voice declares a preferred line
      await bootAndSignInConsole({ startServerWithSchema, signIn }, base, ADMIN)

      // WHEN: The operator opens the Overview
      await page.goto(OVERVIEW_PATH)

      // THEN: The preview prints the first `prefer` line, not a stock sentence
      await expect(voicePreview()).toContainText('Lead a CTA with its verb.')
      await expect(voicePreview()).not.toContainText(STOCK_SENTENCE)

      // GIVEN: The same voice with no `prefer` lines
      const { prefer: _prefer, ...withoutPrefer } = base.design.voice
      await bootAndSignInConsole(
        { startServerWithSchema, signIn },
        { ...base, design: { ...base.design, voice: withoutPrefer } },
        ADMIN
      )
      await page.goto(OVERVIEW_PATH)

      // THEN: The preview falls back to the first personality trait
      await expect(voicePreview()).toContainText('warm')
      await expect(voicePreview()).not.toContainText(STOCK_SENTENCE)

      // GIVEN: A voice declaring only a pronoun and tone — neither list
      const { personality: _personality, ...toneOnly } = withoutPrefer
      await bootAndSignInConsole(
        { startServerWithSchema, signIn },
        { ...base, design: { ...base.design, voice: toneOnly } },
        ADMIN
      )
      await page.goto(OVERVIEW_PATH)

      // THEN: The preview states that nothing it could quote is declared —
      // never a sentence the app did not write
      await expect(voicePreview()).toHaveAttribute('data-design-preview-state', 'undeclared')
      await expect(voicePreview()).not.toContainText(STOCK_SENTENCE)
      await expect(voicePreview()).not.toContainText('warm')
    }
  )

  test(
    'ADMIN-DESIGN-SYSTEM-OVERVIEW-REGRESSION: an operator reads the Overview, sees what is theirs, and hands the system over from its foot',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await test.step('Setup: boot a loudly-themed app and sign in as admin', async () => {
        await bootAndSignInConsole({ startServerWithSchema, signIn }, buildConsoleApp(), ADMIN)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-047: the Overview lists every section page and links it', async () => {
        await page.goto(OVERVIEW_PATH)

        // No census strip — see the `@spec` twin. Its absence is checked here too, so
        // the walkthrough reddens if one is drawn.
        await expect(page.getByTestId('design-system-summary')).toHaveCount(0)

        for (const section of SECTION_PAGES) {
          await expect(
            page.getByTestId(`design-system-card-${section.slug}`).getByRole('link').first()
          ).toHaveAttribute('href', section.path)
        }
      })

      await test.step('ADMIN-DESIGN-SYSTEM-078: the Share and export payloads copy in the form each is pasted in', async () => {
        const exportChip = page.getByTestId('design-system-overview-export')
        const commandChip = page.getByTestId('design-system-cli')

        for (const chip of [exportChip, commandChip]) {
          await expect(copyScopeOf(chip).locator('[data-copy-code]')).toHaveCount(1)
          await expect(copyScopeOf(chip).locator('[data-copy-target]')).toHaveCount(1)
        }
        expect(await copyPayloadOf(commandChip)).toMatch(/sovrium design-system\s+\S+/)
        expect(await copyPayloadOf(exportChip)).toBe(EXPORT_PATHS.markdown)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-075: the Overview says which keys are declared, inherited and undeclared', async () => {
        const coverage = page.getByTestId('design-system-coverage')
        await expect(coverage).toBeVisible()
        const row = (name: string) => coverage.locator(`[data-design-coverage="${name}"]`)

        // All three states from one fixture — a list that answered one word
        // everywhere passes none of these
        await expect(row('principles')).toHaveAttribute('data-design-coverage-state', 'declared')
        await expect(row('spacing')).toHaveAttribute('data-design-coverage-state', 'inherited')
        await expect(row('logo')).toHaveAttribute('data-design-coverage-state', 'not-declared')

        // An undeclared key names itself as a link; a declared and an inherited
        // one offer nothing to click
        await expect(row('logo').getByRole('link')).toContainText('design.logo')
        // and the link reaches the published manual, never a path under /_admin
        await expect(row('logo').getByRole('link')).toHaveAttribute(
          'href',
          /^https:\/\/sovrium\.com\/en\/docs\/[a-z0-9-]+$/
        )
        await expect(row('principles').getByRole('link')).toHaveCount(0)
        await expect(row('spacing').getByRole('link')).toHaveCount(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-114: the CLI is copyable markup with no island', async () => {
        const cli = page.getByTestId('design-system-copy-cli')
        await expect(cli.locator('[data-copy-target]')).toHaveCount(1)
        await expect(cli.locator('[data-copy-code]')).toHaveCount(1)
        await expect(cli.locator('[data-island]')).toHaveCount(0)
        await expect(page.getByTestId('design-system-copy-share-link')).toHaveCount(0)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-113: a minted link is shown once, then listed dated and revocable', async () => {
        const share = page.getByTestId('design-system-share')
        await expect(share).toBeVisible()
        await expect(share).toContainText(/markdown|brief/i)
        await expect(shareRows(page)).toHaveCount(0)

        await page.getByTestId('design-system-share-mint').click()
        await shareConfirm(page).click()
        // Auto-retrying: the address lands a round trip after the click, and
        // nothing on this span holds until it does — see the `-113` @spec.
        const minted = page.getByTestId('design-system-share-url')
        await expect(minted).toHaveText(/\/s\/design-system\/[0-9a-f]{16,}/)
        const url = (await minted.innerText()).trim()
        expect(url).not.toContain('…')

        const row = shareRows(page)
        await expect(row).toHaveCount(1)
        await expect(row.getByRole('button', { name: /revoke/i })).toHaveCount(1)
        expect((await row.innerText()).includes(url.split('/').at(-1) ?? 'never')).toBe(false)
      })

      await test.step('ADMIN-DESIGN-SYSTEM-115: HTTP and the CLI are offered, and no MCP resource is', async () => {
        await expect(page.getByTestId('design-system-cli')).toContainText('sovrium design-system')
        const mcp = await page
          .locator('[data-copy-target], code, a[href]')
          .evaluateAll((nodes) =>
            nodes
              .map((node) => (node.getAttribute('href') ?? node.textContent ?? '').trim())
              .filter((value) => /mcp:\/\/|mcp\s+resource/i.test(value))
          )
        expect(mcp).toEqual([])
      })

      await test.step('ADMIN-DESIGN-SYSTEM-274: the Overview points once at sovrium docs components', async () => {
        await page.goto(OVERVIEW_PATH)
        await expect(page.locator('main').getByText('sovrium docs components')).toHaveCount(1)
      })

      await test.step("ADMIN-DESIGN-SYSTEM-281: the Brand row previews the app's own mark, never Sovrium's", async () => {
        const brandRow = page.getByTestId('design-system-card-brand')
        await expect(brandRow.locator('[data-app-mark]')).toHaveAttribute(
          'data-app-mark',
          'monogram'
        )
        await expect(brandRow).not.toContainText('Sovrium')
      })

      await test.step('ADMIN-DESIGN-SYSTEM-273: the UI kit is retired', async () => {
        expect((await page.request.get(`${CONSOLE_ROOT}/ui-kit`)).status()).toBe(404)
        expect((await page.request.get(`${CONSOLE_ROOT}/ui-kit/button`)).status()).toBe(404)
        await expect(page.getByTestId('design-system-card-ui-kit')).toHaveCount(0)
      })

      await test.step("ADMIN-DESIGN-SYSTEM-290 + ADMIN-DESIGN-SYSTEM-291 + ADMIN-DESIGN-SYSTEM-292: the Pages previews draw the app's own colours, templates and voice", async () => {
        await page.goto(OVERVIEW_PATH)
        const swatches = page
          .getByTestId('design-system-card-foundations')
          .locator('[data-design-overview-preview="foundations"] [data-design-preview-swatch]')
        const tokens = await swatches.evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute('data-design-preview-swatch'))
        )
        expect(tokens.slice(0, 3)).toEqual(['background', 'foreground', 'primary'])
        const components = page
          .getByTestId('design-system-card-components')
          .locator('[data-design-overview-preview="components"]')
        await expect(components).toContainText(/site-header|Loud Wordmark/)
        await expect(components).not.toContainText('Invoices')
        const voice = page
          .getByTestId('design-system-card-voice')
          .locator('[data-design-overview-preview="voice"]')
        await expect(voice).toContainText('Lead a CTA with its verb.')
        await expect(voice).not.toContainText('Reads as a fact, not as a claim.')
      })
    }
  )
})
