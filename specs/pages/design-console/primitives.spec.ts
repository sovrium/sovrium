/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectBoxShadowDrawn,
  expectTokenBound,
  expectTokenNotBound,
  expectTokenValue,
} from '@/specs/fixtures/token-contract'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the page components a design system is documented with
 *
 * User Story: US-PAGES-DESIGN-CONSOLE-PRIMITIVES
 *
 * Source: src/domain/models/app/pages/components/component-types/specialty/specimen.ts,
 *         .../layout/card.ts (`variant: scoped` | `specimen`),
 *         .../interactive/badge.ts (`variant: contrast`),
 *         .../display/swatch.ts (the public type, and `variant: curve`)
 *
 * ─── PLATFORM COMPONENTS, NOT ADMIN FURNITURE ───────────────────────────────
 *
 * These live in `specs/pages/` and are booted on an ORDINARY app's page rather
 * than inside the admin console, because that is what they are: page component
 * types any config may declare. The design-system console is their
 * first consumer, not their owner. A spec that could only run inside the
 * console would stop covering them the day the console changed shape — and
 * would leave the platform capability with no coverage of its own.
 *
 * ─── EACH ASSERTION NAMES A VALUE THE RENDERER HAD TO COMPUTE ───────────────
 *
 * They exist to REPORT facts about the design system, so every criterion
 * below asserts a computed value — a hex conversion, a ratio, a provenance
 * layer — rather than that an element appeared. `expect(locator).toBeVisible()`
 * on a swatch passes against a renderer that draws an empty box, which is
 * exactly the failure these components exist to prevent elsewhere.
 */

/** The background role a `--background` swatch documents (the `--color-*` theme variable first). */
const BACKGROUND_TOKENS = ['--color-background', '--background'] as const

/** A card's surface binds the card role. */
const CARD_TOKENS = ['--color-card', '--card'] as const

/**
 * Asserts the swatch node itself paints the background role, and that the role
 * resolves to `expected` right now — so the paint follows the live cascade.
 */
async function expectSwatchPaints(swatch: Locator, expected: string): Promise<void> {
  await expectTokenValue(swatch, BACKGROUND_TOKENS, expected)
  await expectTokenBound(swatch, 'background-color', BACKGROUND_TOKENS)
}

/**
 * A card's drawn chrome, read off boxes: how many of its four edges carry a
 * border, and how far in from its inner left edge its first child starts (its
 * padding as a reader sees it — the left edge, because a text child's own
 * half-leading moves its top).
 */
async function cardChrome(card: Locator): Promise<{ edges: number; inset: number }> {
  return card.evaluate((element) => {
    const box = element as HTMLElement
    const edges = [
      box.clientTop,
      box.clientLeft,
      box.offsetHeight - box.clientHeight - box.clientTop,
      box.offsetWidth - box.clientWidth - box.clientLeft,
    ].filter((width) => width > 0).length
    const first = element.firstElementChild?.getBoundingClientRect()
    const left = element.getBoundingClientRect().left + box.clientLeft
    // An EMPTY card has no child to measure from; its client box then holds
    // nothing but its padding, so that height is the padding it draws.
    return {
      edges,
      inset: first === undefined ? box.clientHeight : Math.round(first.left - left),
    }
  })
}

/** A ramp step declared with a value the renderer cannot have guessed. */
const RAMP_OKLCH = 'oklch(0.62 0.08 140)'

/** Ink and ground that pass AA comfortably, so the grade is unambiguous. */
const PASSING_INK = '#1a1a1a'
const PASSING_GROUND = '#ffffff'

/** Ink and ground far too close to pass — the negative half of the badge. */
const FAILING_INK = '#a8b4a0'
const FAILING_GROUND = '#c2cbbc'

/**
 * An easing the platform does not ship, so a `swatch variant: curve` plotting
 * it can only have read the config.
 */
const REGRESSION_CURVE = 'cubic-bezier(0.05, 0.7, 0.1, 1)'

/** The class the operator puts on every button, so its provenance layer is unmistakable. */
const OPERATOR_BUTTON_CLASS = 'rounded-none'

/**
 * A marker an author writes on a scoped card, to prove that "bare" means "no
 * CARD RECIPE" and not "no classes at all".
 *
 * Deliberately not a Tailwind utility: the claim is that the author's own class
 * channel survives the recipe's removal, which is a fact about the class
 * attribute, and a real utility would additionally paint something and muddy
 * the geometry assertions beside it.
 */
const SCOPED_AUTHOR_CLASS = 'operator-scope-probe'

const buildApp = (components: readonly unknown[]) => ({
  name: 'design-console-primitives-app',
  design: {
    ramps: { brand: { '500': RAMP_OKLCH } },
    components: { button: { parts: { root: OPERATOR_BUTTON_CLASS } } },
  },
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'Design console primitives' },
      components,
    },
  ],
})

/**
 * A swatch over a ROLE token — one the cascade actually carries.
 *
 * `--background` is emitted as a custom property by the compiler and re-declared
 * under the dark scheme; a `design.ramps` step is NOT emitted at all, which is
 * why `source` exists and why `literal` remains the default.
 *
 * `colorScheme: 'system'` is declared and is load-bearing: the dark cascade is
 * a CLASS on `<html>`, not a `prefers-color-scheme` media query, and the
 * no-FOUC bootstrap that puts it there is emitted only for an app that opted
 * in. Without it the OS preference reaches the stylesheet through nothing at
 * all, and the swatch below would be measuring the light value twice.
 */
const cascadeSwatchApp = {
  name: 'record-refs-cascade-swatch',
  design: {
    colorScheme: 'system',
    colors: { background: '#ff0000' },
    darkColors: { background: '#001133' },
  },
  pages: [
    {
      id: 'swatches',
      name: 'swatches',
      path: '/swatches',
      meta: { lang: 'en-US', title: 'Swatches', description: 'One role token' },
      components: [
        {
          type: 'swatch',
          token: '--background',
          source: 'cascade',
          props: { 'data-testid': 'live-swatch' },
        },
        {
          type: 'swatch',
          token: '--background',
          props: { 'data-testid': 'frozen-swatch' },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-DESIGN-CONSOLE-PRIMITIVES: documenting a design system in config', () => {
  test(
    'APP-PAGES-DESIGN-PRIMITIVES-002: should print a token’s value in both notations, resolved from the ramp',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A swatch naming a ramp step the app declares, asking for both
      // notations
      await startServerWithSchema(
        buildApp([
          {
            type: 'swatch',
            token: 'brand-500',
            label: 'Brand',
            showHex: true,
            showOklch: true,
            props: { 'data-testid': 'swatch' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const swatch = page.getByTestId('swatch')

      // THEN: The caption is the one declared, not the raw token name
      await expect(swatch).toContainText('Brand')

      // AND: The oklch notation is the DECLARED value, resolved through the
      // ramp. This is what separates "drew a swatch" from "resolved a token":
      // the renderer cannot produce this string without reading `design.ramps`.
      await expect(swatch).toContainText(RAMP_OKLCH)

      // AND: The hex conversion of that same colour is printed beside it — a
      // six-digit hex, which the declared oklch is not
      await expect(swatch).toContainText(/#[0-9a-f]{6}/i)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-003: should print NEITHER notation unless it is asked for',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The same token with both flags left off.
      //
      // THE NEGATIVE CONTROL for `-002`: without it, that criterion passes
      // against a renderer that prints both notations unconditionally, and the
      // two flags would be inert config nobody could tell was inert.
      await startServerWithSchema(
        buildApp([{ type: 'swatch', token: 'brand-500', props: { 'data-testid': 'swatch' } }])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const swatch = page.getByTestId('swatch')

      // THEN: The swatch is drawn — the positive half, so the absences below
      // mean "not printed" rather than "not rendered"
      await expect(swatch).toBeVisible()
      await expect(swatch).toContainText('brand-500')

      // AND: Neither notation appears
      await expect(swatch).not.toContainText(RAMP_OKLCH)
      await expect(swatch).not.toContainText(/#[0-9a-f]{6}/i)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-026: should paint a `source: cascade` swatch on its own node, from the live variable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // A swatch reading the cascade paints the node that carries the author's own props, from the
      // variable itself. A foundations panel needs both halves: the swatch a spec can address is
      // the swatch a reader sees, and its colour follows the page into the dark scheme.
      //
      // GIVEN: An app declaring a role colour in both schemes
      await startServerWithSchema(cascadeSwatchApp)

      // WHEN: The page is read in the default scheme
      await page.goto('/swatches')
      const live = page.getByTestId('live-swatch')

      // THEN: The node carrying the author's own props IS the painted one. A
      // nested chip satisfies "a colour is on the page" and leaves every
      // addressable assertion measuring a transparent box.
      await expect(live).toBeVisible()
      await expectSwatchPaints(live, '#ff0000')

      // WHEN: The same page is read in the dark scheme
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/swatches')

      // THEN: The swatch followed the cascade, because it is painted from the
      // variable rather than from a value frozen when the HTML was built
      await expectSwatchPaints(live, '#001133')

      // AND — THE DEFAULT DID NOT MOVE. A ramp step has no custom property to
      // read, so `literal` stays the default and the swatch beside it keeps
      // resolving once. Without this half, `-026` could be satisfied by making
      // every swatch cascade, which would paint an unresolvable `var()` on every ramp swatch.
      await expect(page.getByTestId('frozen-swatch')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-005: should draw the component AND the literal that produced it, from one declaration',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A specimen of a button, asking for the snippet
      await startServerWithSchema(
        buildApp([
          {
            type: 'specimen',
            component: { type: 'button', label: 'Save changes' },
            showSnippet: true,
            props: { 'data-testid': 'specimen' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const specimen = page.getByTestId('specimen')

      // THEN: The component is drawn AS a component — a real button, not an
      // image of one
      await expect(specimen.getByRole('button', { name: 'Save changes' })).toBeVisible()

      // AND: The snippet beside it is projected from the SAME declaration, so
      // it names the type and the label the reader can see above it. This is
      // the criterion the whole component exists for: a kit page that wrote the
      // example twice would drift on the first edit.
      const snippet = specimen.locator('pre, code').first()
      await expect(snippet).toContainText('button')
      await expect(snippet).toContainText('Save changes')
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-006: should attribute each part’s classes to the layer that contributed them',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A specimen of the one type this app has restyled, asking for
      // provenance and naming the part
      await startServerWithSchema(
        buildApp([
          {
            type: 'specimen',
            component: { type: 'button', label: 'Save' },
            annotations: [{ part: 'root', label: 'The button itself' }],
            showProvenance: true,
            props: { 'data-testid': 'specimen' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')
      const specimen = page.getByTestId('specimen')

      // THEN: The callout names the part in the vocabulary `design.components`
      // uses, so anatomy and styling read as one language
      await expect(specimen).toContainText('The button itself')

      // AND: The operator's own class is attributed to the operator's layer.
      // Naming the CLASS and not just the layer is what makes this a
      // provenance badge rather than a label: a badge saying "app" with no
      // class beside it cannot be wrong.
      await expect(specimen).toContainText(OPERATOR_BUTTON_CLASS)

      // AND: Sovrium's own recipe is reported as a separate, earlier layer —
      // the question a merged class string cannot answer
      await expect(specimen).toContainText(/default|Sovrium/i)

      // AND: The drawn button actually carries the operator's class, so the
      // badge describes the element rather than describing the config
      await expect(specimen.getByRole('button', { name: 'Save' })).toHaveClass(
        new RegExp(OPERATOR_BUTTON_CLASS)
      )
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-007: should refuse at BOOT a specimen carrying a write path, naming the decision',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A config asking a specimen to draw a form — a live submit
      // control inside a preview frame
      // WHEN: The server is asked to start on it
      // THEN: It refuses, and says which decision it is refusing under.
      // Startup rejection IS the readback: a page that silently drew nothing
      // would leave an author believing their kit was complete, which is why
      // this is a decode-time refusal rather than a render-time skip.
      await expect(
        startServerWithSchema(buildApp([{ type: 'specimen', component: { type: 'form' } }]))
      ).rejects.toThrow(/preview frame may carry no write path/)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-008: should refuse a write path nested inside the drawn component',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: The same hazard one level down, wrapped in a card
      // WHEN: The server is asked to start on it
      // THEN: It refuses identically. A top-level-only check passes this and
      // ships a working submit button onto a read-only page — the hazard is
      // the FRAME, not the outermost element.
      await expect(
        startServerWithSchema(
          buildApp([
            {
              type: 'specimen',
              component: {
                type: 'card',
                children: [{ type: 'form' }],
              },
            },
          ])
        )
      ).rejects.toThrow(/preview frame may carry no write path/)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-009: should boot the same page when the specimen draws a type it MAY draw',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A config identical to the two refused ones but for the type the
      // specimen draws — THE POSITIVE CONTROL for them, deliberately narrowed to
      // what those two actually claim. They assert that boot is REFUSED, and
      // without a config identical but for the refused type they pass against a
      // build that refuses every specimen — or against one whose boot fails for
      // a reason of its own.
      //
      // It asserts BOOT and not rendering on purpose. Whether a specimen draws
      // anything is `-005` and `-006`'s claim; folding it in here would make
      // the control red for a reason unrelated to the refusal it controls for.
      // WHEN: The server is asked to start on it
      await startServerWithSchema(
        buildApp([
          {
            type: 'specimen',
            component: { type: 'card', children: [{ type: 'button', label: 'Fine' }] },
          },
        ])
      )

      // THEN: A server is listening. The two refused configs never reach this
      // point, so a live server IS the discriminating fact — and asking the
      // health endpoint rather than the page keeps the control clear of the
      // specimen RENDERER, which is `-005`'s claim.
      expect((await page.request.get('/api/health')).status()).toBe(200)
    }
  )

  // ══════════════════════════════════════════════════════════════════════════
  // THE CAPABILITIES THAT REACH A RENDERER THROUGH `variant`
  //
  // A scope, a stage, a contrast verdict and a drawn token are published on types an app already
  // has. A scope and a stage are `card` modes, a contrast verdict is a `badge` mode, and drawing a
  // token is the `swatch` type.
  //
  // These criteria are kept SEPARATE from the specimen ones above because they
  // reach their renderer bodies through a different dispatch: the card and
  // badge renderers branch on `variant`, where the registry is keyed by `type`
  // and cannot. Each therefore carries a discriminating control — a plain card,
  // a status badge — so a renderer ignoring `variant` fails rather than passing
  // on the positive case alone.
  // ══════════════════════════════════════════════════════════════════════════

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-034: should scope the operator design to a `card` declaring `variant: scoped`, and to no other card',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page with a scoped card and an ORDINARY card beside it, each
      // holding a child
      await startServerWithSchema(
        buildApp([
          {
            type: 'card',
            variant: 'scoped',
            props: { 'data-testid': 'scoped-card' },
            children: [{ type: 'text', content: 'Subject', props: { 'data-testid': 'inside' } }],
          },
          {
            type: 'card',
            props: { 'data-testid': 'plain-card' },
            children: [{ type: 'text', content: 'Chrome', props: { 'data-testid': 'beside' } }],
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The scoped card marks its own boundary
      const scoped = page.getByTestId('scoped-card')
      await expect(scoped).toHaveAttribute('data-design-app-scope', /.*/)

      // AND: Its children are INSIDE that boundary. A card that emitted the
      // attribute beside its children rather than around them would satisfy the
      // assertion above and scope nothing, a real risk because the variant branch builds its own
      // element.
      await expect(scoped.getByTestId('inside')).toBeVisible()

      // AND — THE DISCRIMINATING CONTROL: an ordinary card carries NO scope.
      // Without this the whole criterion passes against a renderer that stamped
      // the attribute on every card, which would silently make every card in
      // every app a design boundary.
      await expect(page.getByTestId('plain-card')).not.toHaveAttribute('data-design-app-scope')
      await expect(page.getByTestId('beside')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-038: should draw a `card` declaring `variant: scoped` as a BARE boundary, carrying none of the card surface',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a scoped card, plus the two cards whose chrome is NOT changing —
      // an ordinary one and a `variant: specimen` one
      await startServerWithSchema(
        buildApp([
          {
            type: 'card',
            variant: 'scoped',
            props: { 'data-testid': 'scoped-card', className: SCOPED_AUTHOR_CLASS },
            children: [{ type: 'text', content: 'Subject', props: { 'data-testid': 'inside' } }],
          },
          {
            type: 'card',
            props: { 'data-testid': 'plain-card' },
            children: [{ type: 'text', content: 'Chrome' }],
          },
          {
            type: 'card',
            variant: 'specimen',
            props: { 'data-testid': 'specimen-card' },
            children: [{ type: 'text', content: 'Drawn' }],
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The scoped card is still the boundary, still around its children.
      // Everything below narrows what it may PAINT; none of it may cost the
      // boundary itself, which is the whole reason the variant exists.
      const scoped = page.getByTestId('scoped-card')
      await expect(scoped).toHaveAttribute('data-design-app-scope', /.*/)
      await expect(scoped.getByTestId('inside')).toBeVisible()

      // AND: it paints NONE of the card surface. This is the point of the
      // criterion. The card ground, the ring colour and the radius are
      // re-declared INSIDE a design scope, so a scoped card painting the card
      // recipe would frame the documented app's own preview in the documented
      // app's own colours — a raised, ringed, padded box nobody authored and no config can switch
      // off.
      //
      // Read as what a reader sees: no border edge, no ring, no inset before
      // its child, and no card-role surface. (A radius is invisible without a
      // ring or a ground, so it is covered by those two.)
      const scopedChrome = await cardChrome(scoped)
      expect(scopedChrome.edges, 'the scoped card draws a border').toBe(0)
      expect(scopedChrome.inset, 'the scoped card pads its child').toBe(0)
      await expectBoxShadowDrawn(scoped, false, { message: 'the scoped card draws a ring' })
      await expectTokenNotBound(scoped, 'background-color', CARD_TOKENS)

      // AND: the author's own class still reaches the element. "Bare" is the
      // absence of the RECIPE, not of the author channel — a renderer that dropped `className`
      // altogether would satisfy every assertion above and silently make the boundary unstylable.
      await expect(scoped).toHaveClass(new RegExp(SCOPED_AUTHOR_CLASS))

      // AND — THE POSITIVE CONTROL, load-bearing: an ordinary card DOES carry
      // the surface, as shadcn's card root draws it — the card ground, a faint
      // ring where an older recipe drew a border, and padding. Without it the
      // absence assertions above pass on any page whose stylesheet failed to
      // load, which is the one way this criterion could pass without the card being bare.
      const plain = page.getByTestId('plain-card')
      const plainChrome = await cardChrome(plain)
      expect(plainChrome.inset, 'an ordinary card does not pad its child').toBeGreaterThan(0)
      await expectBoxShadowDrawn(plain, true, { message: 'an ordinary card draws no ring' })
      await expectTokenBound(plain, 'background-color', CARD_TOKENS)

      // AND — THE SCOPE OF THE RULE: `specimen` keeps its chrome, and so does `bubble` (which
      // paints its own recipe, asserted by the radius specs). Only `scoped` is bare. A reader who
      // generalised this criterion to "card variants are unstyled" would strip the stage the
      // console draws every component on.
      const specimen = page.getByTestId('specimen-card')
      const specimenChrome = await cardChrome(specimen)
      expect(specimenChrome.inset, 'the specimen card lost its padding').toBeGreaterThan(0)
      await expectBoxShadowDrawn(specimen, true, { message: 'the specimen card lost its ring' })
      await expectTokenBound(specimen, 'background-color', CARD_TOKENS)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-035: should give a `card` declaring `variant: specimen` a stage around its children, passing the authored identity through untouched',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A specimen card carrying the identity attributes an author
      // writes in `props`, and an ordinary card beside it
      await startServerWithSchema(
        buildApp([
          {
            type: 'card',
            variant: 'specimen',
            props: {
              'data-testid': 'specimen-card',
              'data-design-specimen': 'button',
              'data-design-specimen-state': 'hover',
            },
            children: [{ type: 'button', label: 'Drawn', props: { 'data-testid': 'drawn' } }],
          },
          { type: 'card', props: { 'data-testid': 'plain-card' } },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The stage exists and the drawing is INSIDE it. The stage is the
      // point of the variant: it makes the drawing one addressable element,
      // separable from any caption beside it.
      const stage = page.getByTestId('specimen-card').locator('[data-specimen-stage]')
      await expect(stage).toHaveCount(1)
      await expect(stage.getByTestId('drawn')).toBeVisible()

      // AND: The IDENTITY attributes reach the DOM verbatim. The engine is
      // deliberately ignorant of what is being drawn — these are authored in
      // config and passed through — so a renderer that consumed or rewrote them
      // would break every console page that reads them back, with the stage
      // still present and this criterion still green without the assertion.
      const card = page.getByTestId('specimen-card')
      await expect(card).toHaveAttribute('data-design-specimen', 'button')
      await expect(card).toHaveAttribute('data-design-specimen-state', 'hover')

      // AND — THE DISCRIMINATING CONTROL: an ordinary card gets no stage.
      await expect(page.getByTestId('plain-card').locator('[data-specimen-stage]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-036: should state the contrast ratio and the verdict on a `badge` declaring `variant: contrast`, both ways round',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Two contrast badges — one pair that passes AA and one that does
      // not — plus a `variant: status` badge, the OTHER member of the same mode
      // axis
      await startServerWithSchema(
        buildApp([
          {
            type: 'badge',
            variant: 'contrast',
            foreground: PASSING_INK,
            background: PASSING_GROUND,
            props: { 'data-testid': 'passing' },
          },
          {
            type: 'badge',
            variant: 'contrast',
            foreground: FAILING_INK,
            background: FAILING_GROUND,
            props: { 'data-testid': 'failing' },
          },
          {
            type: 'badge',
            variant: 'status',
            status: 'Live',
            props: { 'data-testid': 'status' },
          },
        ])
      )

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The passing pair is graded a pass, and the badge PRINTS a ratio
      // rather than only carrying a verdict attribute. A verdict with no number
      // beside it is a claim a reader cannot check, which is the state this
      // component exists to remove.
      const passing = page.getByTestId('passing')
      await expect(passing).toHaveAttribute('data-contrast', 'pass')
      await expect(passing).toContainText(/\d+(\.\d+)?/)

      // AND: The failing pair SAYS SO rather than rendering nothing. A badge
      // that only appeared on success would leave a reader unable to tell a
      // failure from a badge that never rendered.
      await expect(page.getByTestId('failing')).toHaveAttribute('data-contrast', 'fail')

      // AND — THE DISCRIMINATING CONTROL: a `variant: status` badge is graded
      // nothing at all. The two modes share one field bag, so a renderer that
      // reached the contrast body for every badge would satisfy both assertions
      // above and turn every status pill in every app into a contrast verdict.
      const status = page.getByTestId('status')
      await expect(status).not.toHaveAttribute('data-contrast')
      await expect(status).toContainText('Live')
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-037: should draw a token with `swatch`, plotting an easing one as a static SVG that mounts no island',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page drawing a colour token and an easing token through the
      // public `swatch` type, on an app declaring both — plus a SECOND page
      // carrying a `select`, which is an island
      const declaredCurve = 'cubic-bezier(0.05, 0.7, 0.1, 1)'
      await startServerWithSchema({
        name: 'public-swatch-app',
        design: {
          ramps: { brand: { '500': RAMP_OKLCH } },
          motion: { easings: { swoop: declaredCurve } },
        },
        pages: [
          {
            name: 'Kit',
            path: '/kit',
            meta: { lang: 'en-US', title: 'Kit', description: 'Public swatch type' },
            components: [
              {
                type: 'swatch',
                token: 'brand-500',
                showOklch: true,
                props: { 'data-testid': 'colour' },
              },
              {
                type: 'swatch',
                variant: 'curve',
                token: 'swoop',
                showValue: true,
                props: { 'data-testid': 'curve' },
              },
            ],
          },
          {
            // The POSITIVE CONTROL for the island assertion below, on its own
            // page so it cannot contaminate the swatch page's own markup. A
            // `select` is in `ISLAND_COMPONENT_TYPES`, so this page is proof
            // that the app CAN mount an island and that a zero count on /kit
            // therefore means something.
            name: 'Island',
            path: '/island',
            meta: { lang: 'en-US', title: 'Island', description: 'A page that does mount one' },
            components: [
              {
                type: 'select',
                options: [{ value: 'a', label: 'A' }],
                props: { 'data-testid': 'picker' },
              },
            ],
          },
        ],
      })

      // WHEN: The kit page is opened
      await page.goto('/kit')

      // THEN: The colour swatch prints the value RESOLVED from the ramp step —
      // not the token name it was given, which is what a swatch that had
      // stopped reading `design` would print.
      await expect(page.getByTestId('colour')).toContainText(RAMP_OKLCH)

      // AND: The curve variant DRAWS. A cubic path is the whole output; a
      // renderer that fell through to the colour body would print a name and
      // paint a transparent chip, satisfying nothing here.
      await expect(page.locator('[data-testid="curve"] path[d*="C"]')).toHaveCount(1)
      await expect(page.getByTestId('curve')).toContainText(declaredCurve)

      // AND: The page mounts NO island. This is the assertion that keeps the
      // curve a static SVG: a chart library on this path would arrive as an
      // island chunk, and every page documenting a duration would start paying
      // for it. Islands are the only route by which a charting bundle reaches
      // the browser, so zero islands is the observable form of "no charting library here".
      await expect(page.locator('[data-island]')).toHaveCount(0)

      // AND — THE POSITIVE CONTROL: the sibling page DOES mount one. Without
      // it the assertion above passes against a build that had stopped
      // emitting island markers everywhere, which would report success at
      // exactly the moment the measurement stopped working.
      await page.goto('/island')
      await expect(page.locator('[data-island]')).not.toHaveCount(0)
    }
  )

  // ─── THE TOKEN NAME IS SHADCN'S (ADR-045 D5/D6) ─────────────────────────────
  //
  // A swatch reads `--primary`, the name shadcn and every stylesheet in the
  // app use, against `design.colors` first (the operator's value), then the
  // shadcn defaults (`-039`); a retired `--sv-*` spelling is refused at boot,
  // naming its replacement (`-040`).

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-039: should resolve a shadcn custom-property name on a `swatch` and a contrast `badge`, the operator’s value first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app that retunes three shadcn roles, and a page drawing them
      // by shadcn's names — plus three roles it leaves at the default, from the
      // three families a reader documents (`--muted-foreground`, `--chart-1`,
      // `--sidebar-primary`)
      await startServerWithSchema({
        ...buildApp([
          {
            type: 'swatch',
            token: '--primary',
            showHex: true,
            contrastAgainst: '--background',
            props: { 'data-testid': 'primary-swatch' },
          },
          {
            type: 'swatch',
            token: '--muted-foreground',
            showHex: true,
            props: { 'data-testid': 'muted-swatch' },
          },
          {
            type: 'swatch',
            token: '--chart-1',
            showHex: true,
            props: { 'data-testid': 'chart-swatch' },
          },
          {
            type: 'swatch',
            token: '--sidebar-primary',
            showHex: true,
            props: { 'data-testid': 'sidebar-swatch' },
          },
          {
            type: 'badge',
            variant: 'contrast',
            foreground: '--foreground',
            background: '--background',
            props: { 'data-testid': 'role-contrast' },
          },
        ]),
        design: {
          ...buildApp([]).design,
          colors: { primary: '#2563eb', background: '#ffffff', foreground: '#0a0a0a' },
        },
      })

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: `--primary` prints the OPERATOR's value, not the shadcn default
      // (`oklch(0.205 0 0)`, `#171717`). A resolver that read only the defaults
      // would draw a swatch of a colour the app never paints.
      const primary = page.getByTestId('primary-swatch')
      await expect(primary).toContainText(/#2563eb/i)

      // AND: `contrastAgainst: --background` resolves too, and the ratio it
      // prints is the one between the two operator values — #2563eb on #ffffff
      // is 5.17:1. A ratio with an unresolved operand would print nothing.
      await expect(primary).toContainText('5.17:1')

      // AND: a role the operator left alone prints shadcn's default, one per
      // family: the muted ink (`oklch(0.52 0 0)`, the accessibility floor), the first chart colour, and
      // the sidebar's primary (`oklch(0.205 0 0)`)
      await expect(page.getByTestId('muted-swatch')).toContainText(/#696969/i)
      await expect(page.getByTestId('chart-swatch')).toContainText(/#d4d4d4/i)
      await expect(page.getByTestId('sidebar-swatch')).toContainText(/#171717/i)

      // AND: the contrast badge measures `--foreground` on `--background`
      // rather than reporting the pair unmeasurable — #0a0a0a on #ffffff
      await expect(page.getByTestId('role-contrast')).toHaveAttribute('data-contrast', 'pass')
      await expect(page.getByTestId('role-contrast')).toContainText('19.80:1')
    }
  )

  test(
    'APP-PAGES-DESIGN-PRIMITIVES-040: should refuse a retired `--sv-*` token name on a `swatch` or a contrast `badge`, naming the shadcn replacement',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // The refusal follows the retired-value pattern of
      // `design.radius.DEFAULT`: it names the offending token, the
      // replacement, and why the old name is gone rather than renamed.

      // GIVEN: A swatch naming the retired spelling of the page ground
      // WHEN: The app boots
      // THEN: It is refused, naming the token and shadcn's name for it
      await expect(
        startServerWithSchema(buildApp([{ type: 'swatch', token: '--sv-bg', showHex: true }]))
      ).rejects.toThrow(/--sv-bg[\s\S]*--background/)

      // AND: the same refusal reaches a swatch's `contrastAgainst` and a
      // contrast badge's operands, which are token names too
      await expect(
        startServerWithSchema(
          buildApp([{ type: 'swatch', token: '--primary', contrastAgainst: '--sv-bg' }]),
          { freshDatabase: true }
        )
      ).rejects.toThrow(/--sv-bg[\s\S]*--background/)
      await expect(
        startServerWithSchema(
          buildApp([
            { type: 'badge', variant: 'contrast', foreground: '--sv-fg', background: '#ffffff' },
          ]),
          { freshDatabase: true }
        )
      ).rejects.toThrow(/--sv-fg[\s\S]*--foreground/)

      // AND — THE POSITIVE CONTROL: the same page with shadcn's names, a ramp
      // step and a literal operand boots and draws. Without it the refusals
      // above pass against a build that refused every swatch.
      await startServerWithSchema(
        buildApp([
          {
            type: 'swatch',
            token: '--primary',
            contrastAgainst: '--background',
            props: { 'data-testid': 'shadcn-swatch' },
          },
          { type: 'swatch', token: 'brand-500', props: { 'data-testid': 'ramp-swatch' } },
          {
            type: 'badge',
            variant: 'contrast',
            foreground: '--foreground',
            background: '#ffffff',
            props: { 'data-testid': 'literal-contrast' },
          },
        ]),
        { freshDatabase: true }
      )
      await page.goto('/kit')
      await expect(page.getByTestId('shadcn-swatch')).toContainText('--primary')
      await expect(page.getByTestId('ramp-swatch')).toContainText('brand-500')
      await expect(page.getByTestId('literal-contrast')).toHaveAttribute('data-contrast', 'pass')
    }
  )
})

// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying the four console components and the four public-kit shapes work
// together. Generated from the 13 @spec tests above — see each for its full criterion.
//
// ─── THE TWO REFUSALS RUN FIRST, AND THAT IS NOT COSMETIC ───────────────────
//
// `-007` and `-008` need a boot that FAILS, which cannot share a server with
// the steps that need one running. Their configs are refused before a process
// listens, so running them first leaves nothing behind (`-040` joins them for
// the same reason); running them last
// would tear down the server every later step depends on.
// ============================================================================

test(
  'APP-PAGES-DESIGN-PRIMITIVES-REGRESSION: an author can document a design system on one page',
  { tag: ['@regression', '@domain:pages'] },
  async ({ page, startServerWithSchema }) => {
    await test.step('APP-PAGES-DESIGN-PRIMITIVES-007: Refuse a specimen carrying a write path', async () => {
      await expect(
        startServerWithSchema(buildApp([{ type: 'specimen', component: { type: 'form' } }]))
      ).rejects.toThrow(/preview frame may carry no write path/)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-008: Refuse a write path nested inside the drawing', async () => {
      await expect(
        startServerWithSchema(
          buildApp([
            {
              type: 'specimen',
              component: { type: 'card', children: [{ type: 'form' }] },
            },
          ])
        )
      ).rejects.toThrow(/preview frame may carry no write path/)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-040: Refuse a retired `--sv-*` token name, naming the shadcn replacement', async () => {
      await expect(
        startServerWithSchema(buildApp([{ type: 'swatch', token: '--sv-bg', showHex: true }]))
      ).rejects.toThrow(/--sv-bg[\s\S]*--background/)
      await expect(
        startServerWithSchema(
          buildApp([
            { type: 'badge', variant: 'contrast', foreground: '--sv-fg', background: '#ffffff' },
          ])
        )
      ).rejects.toThrow(/--sv-fg[\s\S]*--foreground/)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-009: Boot the page when the specimen draws a legal type', async () => {
      // The positive control for the two refusals AND the setup for every step
      // below: one page carrying the specimen and the four public-kit shapes
      // that reach a renderer body through `variant`, plus a plain `card` and
      // `badge` as the controls that keep those from passing on a renderer that
      // ignores `variant`.
      const consolidated = buildApp([
        { type: 'text', content: 'Chrome', props: { 'data-testid': 'outside' } },
        // ── PUBLIC KIT ──────────────────────────────────────────
        {
          type: 'card',
          variant: 'scoped',
          props: { 'data-testid': 'scoped-card', className: SCOPED_AUTHOR_CLASS },
          children: [{ type: 'text', content: 'Subject', props: { 'data-testid': 'inside' } }],
        },
        { type: 'card', props: { 'data-testid': 'plain-card' } },
        {
          type: 'card',
          variant: 'specimen',
          props: { 'data-testid': 'specimen-card', 'data-design-specimen': 'button' },
          children: [{ type: 'button', label: 'Drawn', props: { 'data-testid': 'drawn' } }],
        },
        {
          type: 'badge',
          variant: 'contrast',
          foreground: PASSING_INK,
          background: PASSING_GROUND,
          props: { 'data-testid': 'kit-contrast' },
        },
        {
          type: 'badge',
          variant: 'status',
          status: 'Live',
          props: { 'data-testid': 'kit-status' },
        },
        {
          type: 'swatch',
          token: 'brand-500',
          showOklch: true,
          props: { 'data-testid': 'kit-colour' },
        },
        {
          type: 'swatch',
          variant: 'curve',
          token: 'swoop',
          showValue: true,
          props: { 'data-testid': 'kit-curve' },
        },
        // ── THE NOTATION FLAGS, AND THE SPECIMEN ──────────────────────────
        // `kit-colour` above draws a swatch; these two carry the FLAGS, which
        // is a different question: one asks for both notations and one asks for
        // neither, so a renderer printing them unconditionally fails the second
        // rather than passing both.
        {
          type: 'swatch',
          token: 'brand-500',
          label: 'Brand',
          showHex: true,
          showOklch: true,
          props: { 'data-testid': 'swatch' },
        },
        { type: 'swatch', token: 'brand-500', props: { 'data-testid': 'bare-swatch' } },
        // The FAILING half of the contrast verdict. `kit-contrast` above is the
        // passing one; a badge that only rendered on success would satisfy that
        // step alone and leave a reader unable to tell a failure from a badge
        // that never rendered.
        {
          type: 'badge',
          variant: 'contrast',
          foreground: FAILING_INK,
          background: FAILING_GROUND,
          props: { 'data-testid': 'fails' },
        },
        {
          type: 'specimen',
          component: { type: 'button', label: 'Save changes' },
          annotations: [{ part: 'root', label: 'The button itself' }],
          showSnippet: true,
          showProvenance: true,
          props: { 'data-testid': 'specimen' },
        },
      ])

      await startServerWithSchema({
        ...consolidated,
        // `swoop` is what the `variant: curve` swatch above resolves. Without
        // it the plot would have no curve to draw and `-037`'s step would fail
        // for a reason that says nothing about the swatch.
        design: { ...consolidated.design, motion: { easings: { swoop: REGRESSION_CURVE } } },
        pages: [
          ...consolidated.pages,
          {
            // The positive control for `-037`'s island assertion, on a page of
            // its own so it cannot put an island marker on `/kit`.
            name: 'Island',
            path: '/island',
            meta: { lang: 'en-US', title: 'Island', description: 'A page that does mount one' },
            components: [
              {
                type: 'select',
                options: [{ value: 'a', label: 'A' }],
                props: { 'data-testid': 'picker' },
              },
            ],
          },
        ],
      })

      expect((await page.request.get('/api/health')).status()).toBe(200)

      // The page every step below reads. `startServerWithSchema` starts a
      // server and does not navigate, so without this the browser is still on
      // `about:blank` and every DOM assertion after this step fails on "element
      // not found" — a failure that says nothing about the components. Each of
      // the @spec tests above opens `/kit` for itself; this is the one place
      // the consolidated run can do it once.
      await page.goto('/kit')
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-002: Print a token in both notations', async () => {
      const swatch = page.getByTestId('swatch')
      await expect(swatch).toContainText('Brand')
      await expect(swatch).toContainText(RAMP_OKLCH)
      await expect(swatch).toContainText(/#[0-9a-f]{6}/i)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-003: Print neither notation unless asked', async () => {
      const bare = page.getByTestId('bare-swatch')
      await expect(bare).toContainText('brand-500')
      await expect(bare).not.toContainText(RAMP_OKLCH)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-005: Draw the component and its own literal', async () => {
      const specimen = page.getByTestId('specimen')
      await expect(specimen.getByRole('button', { name: 'Save changes' })).toBeVisible()
      const snippet = specimen.locator('pre, code').first()
      await expect(snippet).toContainText('button')
      await expect(snippet).toContainText('Save changes')
    })

    await test.step("APP-PAGES-DESIGN-PRIMITIVES-006: Attribute each part's classes to its layer", async () => {
      const specimen = page.getByTestId('specimen')
      await expect(specimen).toContainText('The button itself')
      await expect(specimen).toContainText(OPERATOR_BUTTON_CLASS)
      await expect(specimen.getByRole('button', { name: 'Save changes' })).toHaveClass(
        new RegExp(OPERATOR_BUTTON_CLASS)
      )
    })

    // ── The capabilities that dispatch on `variant` ────────────────────────

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-034: Scope the design to a `card` variant scoped, and to no other card', async () => {
      const scoped = page.getByTestId('scoped-card')
      await expect(scoped).toHaveAttribute('data-design-app-scope', /.*/)
      await expect(scoped.getByTestId('inside')).toBeVisible()
      // The control: an ordinary card is not a boundary.
      await expect(page.getByTestId('plain-card')).not.toHaveAttribute('data-design-app-scope')
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-038: Draw the scoped card as a bare boundary, and no other card', async () => {
      const scoped = page.getByTestId('scoped-card')
      const scopedChrome = await cardChrome(scoped)
      expect(scopedChrome.edges).toBe(0)
      expect(scopedChrome.inset).toBe(0)
      await expectBoxShadowDrawn(scoped, false)
      await expectTokenNotBound(scoped, 'background-color', CARD_TOKENS)
      // Bare of the RECIPE, not of the author's own class.
      await expect(scoped).toHaveClass(new RegExp(SCOPED_AUTHOR_CLASS))
      // The control: an ordinary card still carries the surface, which is also
      // what proves the stylesheet reached this page at all.
      const plainChrome = await cardChrome(page.getByTestId('plain-card'))
      expect(plainChrome.inset).toBeGreaterThan(0)
      await expectBoxShadowDrawn(page.getByTestId('plain-card'), true)
      await expectTokenBound(page.getByTestId('plain-card'), 'background-color', CARD_TOKENS)
      // And `specimen` keeps the card's ground, ring and padding.
      const specimen = page.getByTestId('specimen-card')
      expect((await cardChrome(specimen)).inset).toBeGreaterThan(0)
      await expectBoxShadowDrawn(specimen, true)
      await expectTokenBound(specimen, 'background-color', CARD_TOKENS)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-035: Stage a `card` variant specimen, passing its identity through', async () => {
      const card = page.getByTestId('specimen-card')
      const stage = card.locator('[data-specimen-stage]')
      await expect(stage).toHaveCount(1)
      await expect(stage.getByTestId('drawn')).toBeVisible()
      await expect(card).toHaveAttribute('data-design-specimen', 'button')
      // The control: an ordinary card gets no stage.
      await expect(page.getByTestId('plain-card').locator('[data-specimen-stage]')).toHaveCount(0)
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-036: Grade a `badge` variant contrast, and grade no other badge', async () => {
      const graded = page.getByTestId('kit-contrast')
      await expect(graded).toHaveAttribute('data-contrast', 'pass')
      await expect(graded).toContainText(/1[5-9]\.\d\d:1|2[01]\.\d\d:1/)
      await expect(graded).toContainText('AA')
      // The failing pair SAYS SO rather than rendering nothing.
      await expect(page.getByTestId('fails')).toContainText(/fail/i)
      // The control: the other mode on the same axis is graded nothing.
      await expect(page.getByTestId('kit-status')).not.toHaveAttribute('data-contrast')
    })

    await test.step('APP-PAGES-DESIGN-PRIMITIVES-037: Draw a token with `swatch`, plotting an easing one with no island', async () => {
      await expect(page.getByTestId('kit-colour')).toContainText(RAMP_OKLCH)
      await expect(page.locator('[data-testid="kit-curve"] path[d*="C"]')).toHaveCount(1)
      await expect(page.getByTestId('kit-curve')).toContainText(REGRESSION_CURVE)

      // The curve is a static SVG: this page mounts nothing at all…
      await expect(page.locator('[data-island]')).toHaveCount(0)

      // …and the sibling page proves the measurement still works. Leaving on
      // `/island` is safe: `-026` reboots and navigates for itself, and it is
      // the only step after this one.
      await page.goto('/island')
      await expect(page.locator('[data-island]')).not.toHaveCount(0)
    })

    // LAST, and it reboots: `source: cascade` is only observable on an app
    // declaring the role in BOTH schemes, and the whole claim is that the swatch
    // follows the cascade rather than a value frozen when the HTML was built —
    // which needs a second navigation under a different `prefers-color-scheme`.
    // Every step above reads `/kit` on the first server, so this one runs after
    // all of them.
    await test.step('APP-PAGES-DESIGN-PRIMITIVES-026: Paint a cascade swatch on its own node, from the live variable', async () => {
      await startServerWithSchema(cascadeSwatchApp)

      await page.goto('/swatches')
      const live = page.getByTestId('live-swatch')

      // The node carrying the author's own props IS the painted one — a nested
      // chip would leave every addressable assertion measuring a transparent box.
      await expect(live).toBeVisible()
      await expectSwatchPaints(live, '#ff0000')

      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/swatches')
      await expectSwatchPaints(live, '#001133')

      // And the DEFAULT did not move: a ramp step has no custom property to
      // read, so `literal` stays the default. Without this half the criterion is
      // satisfied by making every swatch cascade, which paints an unresolvable
      // `var()` on every ramp swatch.
      await expect(page.getByTestId('frozen-swatch')).toBeVisible()
      await page.emulateMedia({ colorScheme: null })
    })

    // Reboots too: the operator's own value for a shadcn variable is the claim.
    await test.step('APP-PAGES-DESIGN-PRIMITIVES-039: Resolve a shadcn custom-property name, the operator’s value first', async () => {
      await startServerWithSchema({
        ...buildApp([
          {
            type: 'swatch',
            token: '--primary',
            showHex: true,
            contrastAgainst: '--background',
            props: { 'data-testid': 'primary-swatch' },
          },
          {
            type: 'swatch',
            token: '--muted-foreground',
            showHex: true,
            props: { 'data-testid': 'muted-swatch' },
          },
        ]),
        design: {
          ...buildApp([]).design,
          colors: { primary: '#2563eb', background: '#ffffff' },
        },
      })

      await page.goto('/kit')
      await expect(page.getByTestId('primary-swatch')).toContainText(/#2563eb/i)
      await expect(page.getByTestId('primary-swatch')).toContainText('5.17:1')
      await expect(page.getByTestId('muted-swatch')).toContainText(/#696969/i)
    })
  }
)
